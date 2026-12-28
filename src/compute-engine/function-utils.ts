import { ruleWildcardNames } from './boxed-expression/pattern-utils.js';
import {
  isHiddenAfterCall,
  valueIsHidden,
} from './boxed-expression/hidden-values.js';
import {
  isConstructedQuotation,
  isConstructedRule,
  deferFormula,
  formulaBinder,
  parameterFormula,
  isParameterRead,
  requestedParameters,
  formulaReadNames,
  formulaVariableNames,
  canonicalRequestOperand,
  captureFormulaRequest,
  formulaSpecs,
  isFormulaClause,
  isFormulaHead,
  isQuotationPosition,
  isSolverHead,
  readsFormulaName,
  quotationRequests,
  solverDomain,
  spliceNestedFormulas,
  atIndexes,
  heldValues,
  holdsFunction,
  isFunctionOfCaller,
  namesOfCaller,
  renameCapturingIndexes,
  solverVariables,
  unscopedFormulaVariables,
  variableItems,
  pendingFormula,
  carryParameterPath,
  bindAndRestore,
  restoreOfNestedFormulas,
  callOfFormulaName,
  callsFormulaName,
  hasFormulaRequests,
  carryParameterFormula,
  renamedParameterRead,
  preserveConstruction,
  quotationArgument,
  rewriteQuotedOperand,
  isFormulaWithoutVariable,
} from './boxed-expression/quotation.js';
import {
  activeQuotationOperands,
  formulaReads,
} from './boxed-expression/quotation-operands.js';
import {
  isLiteralUnitOperand,
  quotationOperator,
  isForcedOperand,
} from './boxed-expression/operand-evaluation.js';
import { cacheOff } from '../common/cache-switches.js';
import { lookupRecord } from './scoped-registry.js';
import { MathJsonSymbol } from '../math-json.js';
import {
  debugStatementHook,
  debugStatementResultHook,
  invokeDebugHook,
  invokeDebugHookAsync,
  isDebugHookFailure,
  sourceOfOffsets,
} from '../common/debug-hook.js';
import type { EpsilDebugStatement } from './types-debug.js';
import {
  isThenable,
  CancellationError,
  checkAllocation,
  checkDeadline,
  budgetCauseOf,
  isTimeoutCancellation,
  withPauseSuspended,
  type DeadlineFrame,
  type PauseClock,
} from '../common/interruptible.js';
import { cmp, sameSyntactic } from './boxed-expression/compare.js';
import {
  bindingInContext,
  callableBindingInContext,
  unresolvedFreeHome,
  evaluateInOwnBindings,
  rebindToBindings,
  isBinderVariable,
  readsActivation,
  rewriteWithBinders,
  sameBindingDef,
  boundVariableNames,
  boundVariableNamesInOperand,
  shadowedKey,
  calledParameterValue,
  parameterActivationValue,
  withCallableBinding,
  type CopiedNode,
} from './boxed-expression/binders.js';
import {
  holdsArgumentAsWritten,
  isHeldParameter,
  markHeldParameter,
  registerHeldArgument,
  suspendedFramesOf,
} from './boxed-expression/held-argument-reads.js';
import {
  binderBoundAt,
  declaredBinders,
  flatBoundIndexAt,
  mapOwnIndexClause,
  matchCaseCaptureNames,
  ownIndexClause,
  ownIndexClauseAt,
  type OwnIndexClause,
  pointVariableNames,
  resultVariableNames,
  setBuilderVariables,
  someOwnIndexClause,
} from './boxed-expression/binding-sites.js';
import { hasAsyncOnlyApplication } from './boxed-expression/async-only-descendants.js';
import { exactSizeWithin } from './boxed-expression/exact-size.js';
import { readsNoVariable } from './boxed-expression/kind-compare.js';
import { serialize as serializeLatex } from './latex-syntax/latex-syntax.js';
import type {
  DictionaryInterface,
  BoxedDefinition,
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  EvaluateOptions,
  Expression,
  ExpressionInput,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
  ParameterRecord,
} from './global-types.js';
import type { EffectHandlers } from './types-effects.js';
import { runWithEvaluationEffects } from './effects-registry.js';
import { withEpsilRun } from './epsil-run-fields.js';
import { containedWriteErrorValue } from './contained-writes.js';
import {
  isStackOverflow,
  recursionLimitError,
} from './engine-runtime-state.js';
import {
  isSymbol,
  isFunction,
  isDictionary,
  isString,
  isNumber,
  isAbsentSymbol,
  isExpression,
  sym,
  isFreeName,
  isFreeCallHead,
  isObject,
  isMutableArray,
  isObjectOrArray,
  freeBinding,
  readBinding,
} from './boxed-expression/type-guards.js';
import {
  adoptLazyView,
  canHoldLazyView,
  canonicalizedLazyViewsIn,
  carryLazyViewContexts,
  hasLazyViewRecord,
  isAdoptedLazyView,
  pointVariables,
  inLazyViewContext,
  inScopeContext,
  isLazyCallbackView,
  lazyViewActivationOf,
  lazyViewRecordSerial,
  noteOwnNames,
  readsActivatedName,
  shareLazyViewRecord,
  wasCanonicalizedIn,
} from './boxed-expression/lazy-view-context.js';
import {
  mapToValues,
  nearestBindCall,
} from './boxed-expression/pending-values.js';
import { hasListingEffect } from './boxed-expression/listed-element.js';
import {
  isAssignedLocal,
  markAssignedParameter,
  markLocalBinding,
} from './boxed-expression/declared-local.js';
import {
  functionLiteralBoundNames,
  functionLiteralDeclaredSignature,
  functionLiteralReturnMarker,
  functionLiteralParameterName,
  functionLiteralParameterNames,
  functionLiteralParameterType,
  ANONYMOUS_SLOT_NAMES,
  freeAnonymousSlots,
  mapSlotOperands,
  LOOP_OPERATORS,
  isDestructuringParameter,
  isUnknownTypedParameter,
  isRestParameter,
  capturedSymbols,
  markFunctionLiteralParameter,
  markListReceivingParameter,
  copyListReceivingParameter,
  asLocalFunction,
  isFunctionLiteralParameter,
  localFunctionSource,
  markFunctionLiteralCaptures,
  mentionsQuantifiedVariable,
  restParameterIndex,
  restParameterSymbol,
  resolveFunctionLiteralTypes,
  isConformanceImplementation,
  isOptionalParameter,
  optionalParameterDefault,
  optionalParameterTarget,
  parseTypeOperand,
  requiredParameterCount,
  resolvedTypeOperand,
} from './boxed-expression/function-literal.js';
import {
  collectTuplePattern,
  declarationReadsOuterNames,
  statementDeclaredNames,
  tuplePatternNames,
  typedStatement,
} from './boxed-expression/tuple-pattern.js';
import {
  isActivatedDefinition,
  callFrameBodyOf,
  chainContains,
  activationOnLinks,
  activationRecordOf,
  activationValuesOf,
  activationCodeOf,
  activationView,
  isCallVariablesScope,
  savedVariable,
  savedVariablesScope,
  definingActivation,
  functionValueTemplateOf,
  isValueFreeScope,
  registerCallFrame,
  registerFunctionValueScope,
  scopeActivation,
  scopeActivationTemplate,
  writtenScopeOf,
} from './boxed-expression/ambient-chain.js';
import { isErrorTypedOperand } from './boxed-expression/error-typed-operand.js';
import { assignedNamesOf } from './boxed-expression/type-test-narrowing.js';
import {
  withExactRead,
  acceptsAbsentOrNaNValueAt,
  hasComponentArm,
  pointArity,
} from './collection-utils.js';
import {
  GENERIC_DEFAULT_MESSAGE,
  NESTED_DEFAULT_MESSAGE,
  SYMBOL_DEFAULT_MESSAGE,
  boxParameterDefault,
  isConstantSymbolDefault,
  laterLiteralConstantDefault,
  literalSymbolNames,
  markSignatureMarkerOperand,
  literalParameterDefault,
  typeHasParameterDefault,
  uncanonicalParameterDefault,
} from './boxed-expression/parameter-defaults.js';
import {
  implicitVariableCandidatesAsWritten,
  isFormulaValue,
  isLibraryDefinition,
} from './boxed-expression/implicit-variable-rule.js';
import {
  errorValue,
  isFrozenArgument,
  withErrorFrames,
} from './boxed-expression/error-value.js';
import { callbackSlots } from './boxed-expression/callback-slots.js';
import { canonicalFailureOf } from './boxed-expression/canonical-failure.js';
import { withSeparateCanonicalReads } from './boxed-expression/transient-canonical.js';
import {
  listRecursionPlan,
  evaluateListRecursion,
} from './boxed-expression/recursive-list-builder.js';
import {
  beginProvisionalCapture,
  endProvisionalCapture,
  provisionalLiteral,
  setProvisionalLiteral,
  type ProvisionalCapture,
} from './boxed-expression/provisional-application.js';
import { heldConstantValue } from './boxed-expression/held-constants.js';
import {
  hasReplacedReads,
  valueReadsOf,
  withValueReads,
} from './boxed-expression/literal-reads.js';
import type { ValueReads } from './boxed-expression/literal-reads.js';
import { selectionOverValues } from './boxed-expression/literal-selection.js';
import {
  isLibraryOperator,
  isShadowOf,
  libraryLookupOverride,
} from './library-shadowing.js';
import {
  isSubstitutedPairList,
  readDomainsByElements,
} from './boxed-expression/element-domains.js';
import { isScratchBinding } from './scratch-scopes.js';
import { isTransitivelyPure } from './boxed-expression/transitive-purity.js';
import {
  boundValueIsExactSource,
  isExactRealLiteral,
  visitWithoutIteration,
} from './boxed-expression/constraint-subject.js';
import { appliesJumpFunction, JUMP_FUNCTIONS } from './jump-functions.js';
import {
  exactArgumentSourceOf,
  exactArgumentValueOf,
  hasExactSourceEntries,
  setExactArgumentSource,
} from './boxed-expression/exact-argument-source.js';
import { installRebuiltLiteral } from './boxed-expression/literal-installation.js';
import {
  effectContractErrorValue,
  functionLiteralParameterSignature,
  isEffectContractError,
  presentedValueType,
} from './boxed-expression/effects-inference.js';
import { isTestedAtRead } from './boxed-expression/store-admission.js';
import {
  effectsOf,
  isPureBesideUndefinedCalls,
} from './boxed-expression/effects-of.js';
import { readsOtherBindings } from './boxed-expression/names-read.js';
import { isOperatorDef } from './boxed-expression/definition-guards.js';
import { releaseKeptEagerSourceValues } from './boxed-expression/eager-source-values.js';
import {
  asyncEvaluationOf,
  beginAsyncStatement,
  beginTopLevelEvaluation,
  copyContextStack,
  deadlineFrameOf,
  mergeDeadlineFrames,
} from './boxed-expression/evaluation-epoch.js';
import {
  isInferredTypedParameter,
  markInferredTypeOperand,
} from './boxed-expression/inferred-annotations.js';
import {
  memoDepsStillValid,
  sameHiddenDeps,
  snapshotMemoDeps,
  type MemoDeps,
} from './boxed-expression/collection-element-memo.js';
import { beginStoreGuard } from './boxed-expression/store-guard.js';
import { notePendingCallScope } from './pending-call-scopes.js';
import {
  forgetBodyScopeApplied,
  noteBodyScopeApplied,
  noteCallFrame,
  staticBindingIn,
  staticParentOf,
  staticViewDiverges,
} from './static-typing-view.js';
import { isPureComputedEffects } from '../common/type/effects.js';
import type {
  FunctionSignature,
  NamedElement,
  ParameterDefault,
  Type,
} from '../common/type/types.js';
import { hasRecordField } from '../common/type/types.js';
import { parseType } from '../common/type/parse.js';
import {
  isPolymorphicType,
  readTypeVariablesAsBounds,
} from '../common/type/instantiate.js';
import {
  GENERIC_ANNOTATION_COVERAGE_MESSAGE,
  GENERIC_PARTIAL_APPLICATION_MESSAGE,
  INVALID_SIGNATURE_MARKER_MESSAGE,
  TYPE_VARIABLE_INTRODUCTION_MESSAGE,
  isTypeCompatibilityError,
  typeCompatibilityErrorValue,
  withoutFailedElementCheck,
} from './boxed-expression/type-compatibility-error.js';
import { substituteDeclaredBounds } from './boxed-expression/generic-instantiation.js';
import {
  cannotHoldAList,
  isArrayType,
  isObjectType,
  isSubtype,
  resolveTypeReference,
  widen,
} from '../common/type/subtype.js';
import { typeToString } from '../common/type/serialize.js';
import {
  collectionElementType,
  DECLARED_MISSING_MESSAGE,
  declaredTypeNamesMissing,
  hasKindArm,
  isGroupedTypeText,
  returnTypeText,
  signatureArms,
  signatureEffects,
  stripNumericRanges,
} from '../common/type/utils.js';
import { kindTypeNames } from './boxed-expression/value-kinds.js';
import { declaredTypeMayHoldMatrix } from './boxed-expression/matrix-operand.js';
import {
  cacheNumericTuple,
  readCachedNumericTuple,
} from './boxed-expression/numeric-tuple-source.js';
import { _BoxedValueDefinition } from './boxed-expression/boxed-value-definition.js';
import { recordTypeProvenance } from './boxed-expression/type-provenance.js';
import { sharedEvaluationStarts } from './boxed-expression/shared-evaluation-memo.js';
import {
  enterLiteralBody,
  exitLiteralBody,
  recordProgramDeclaration,
} from './statement-position.js';

// Lazy reference to `validateArguments` (from `boxed-expression/validate.ts`).
// A static import would create a cycle: `validate.ts → utils.ts →
// boxed-operator-definition.ts → function-utils.ts`. Injected once by
// `boxed-expression/init-lazy-refs.ts` at engine load. The type is written
// inline (not `import type`) so madge does not detect a type-only cycle.
type ValidateArgumentsFn = (
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  signature: Type,
  lazy?: boolean,
  threadable?: boolean,
  stripMissing?: undefined,
  internals?: {
    listElementCheck?: boolean;
    dictionaryEntryCheck?: boolean;
    lazyListElementCheck?: boolean;
    readsComputedViews?: boolean | ((index: number) => boolean);
    literalApplication?: boolean;
    mapElement?: boolean;
  }
) => ReadonlyArray<Expression> | null;

/** The options of `validateArguments` for the evaluated arguments of a
 * function literal: a list with an element that the element type of its
 * parameter refuses is refused, as when the call is boxed
 * (`listElementRefuted()`, `boxed-expression/validate.ts`), and so is a
 * view of such a list, such as `Reverse([2, 1.5])` or `Map(y ↦ y/2, [1, 2])`
 * at `list<integer>` (`ValidateArgumentsInternals.lazyListElementCheck` and
 * `readsComputedViews`). The fields of a dictionary are read too
 * (`dictionaryEntryCheck`): a field with no value yet is admitted when its
 * type can fit, as when the call is boxed. */
const LITERAL_ARGUMENT_CHECKS = {
  listElementCheck: true,
  dictionaryEntryCheck: true,
  lazyListElementCheck: true,
  readsComputedViews: true,
} as const;

/** The checks `checks`, for the arguments of an application with the
 * options `options`. A function that holds its arguments
 * (`ApplyOptions.holdArguments`) receives an argument that is not
 * evaluated: a view there is not read, because the read would evaluate its
 * source. An application that holds only some arguments keeps the check,
 * so that an evaluated argument is checked as in a function without `hold`.
 * The check then also reads a held argument at a parameter typed as a list,
 * but only a view that runs no computation (`readsElementsWithoutComputing()`,
 * `validate.ts`: a `Range`, or a `Reverse`, `Take` or `Drop` of a list): the
 * read gives the values of its elements and has no effect. A view that
 * computes its elements (`Map`, `Filter`) is read only at the position of an
 * argument that is not held (`holdsArgumentAt()`, `restIndex` is the
 * position of the rest parameter or `-1`): the read would compute a held
 * argument, and the `List` of its elements would replace it. */
function argumentChecks<T extends object>(
  checks: T,
  options: ApplyOptions | undefined,
  restIndex: number
): T & {
  lazyListElementCheck?: boolean;
  readsComputedViews?: boolean | ((index: number) => boolean);
} {
  const held = options?.holdArguments;
  if (held === true)
    return {
      ...checks,
      lazyListElementCheck: false,
      readsComputedViews: false,
    };
  if (Array.isArray(held) && held.some((x) => x === true))
    return {
      ...checks,
      readsComputedViews: (index: number) =>
        !holdsArgumentAt(options, index, restIndex),
    };
  return checks;
}

/** Whether the application with `options` holds its argument at position
 * `argIndex`: every argument for `holdArguments: true`, and the argument of a
 * held parameter for a list of flags (`ApplyOptions.holdArguments`).
 * `restIndex` is the position of the rest parameter, or `-1`: each argument
 * after it has the flag of the rest parameter. */
function holdsArgumentAt(
  options: ApplyOptions | undefined,
  argIndex: number,
  restIndex: number
): boolean {
  const held = options?.holdArguments;
  if (held === undefined || held === false) return false;
  if (held === true) return true;
  const param = restIndex >= 0 && argIndex > restIndex ? restIndex : argIndex;
  return held[param] === true;
}

/** The options of `validateArguments` for the evaluated arguments of the
 * application of a function literal to all its arguments: a free name at a
 * parameter declared `broadcastable<T>` gets the type `T`, and at the
 * application to one element of a map (`ApplyOptions.mapElement`) another
 * symbol there gets no type (`ValidateArgumentsInternals.literalApplication`
 * and `mapElement`, `boxed-expression/validate.ts`). */
const LITERAL_APPLICATION_CHECKS = {
  ...LITERAL_ARGUMENT_CHECKS,
  literalApplication: true,
} as const;
const MAP_ELEMENT_CHECKS = {
  ...LITERAL_ARGUMENT_CHECKS,
  literalApplication: true,
  mapElement: true,
} as const;

// Lazy reference to `openNumericalOperands` (`library/calculus.ts`, which
// imports this module). Injected by that module.
export type OpenNumericalOperandsFn = (
  expr: Expression,
  valueOf: (
    name: string,
    def: BoxedDefinition | undefined
  ) => Expression | undefined,
  usedNames: ReadonlyArray<Expression>,
  binds: (node: Expression, names: readonly string[]) => readonly string[],
  /** The values that are the arguments, as written, of `hold` parameters. */
  heldValues: ReadonlySet<Expression>
) =>
  | {
      opened: Expression;
      close: (substituted: Expression) => Expression;
      /** Whether the substitution must not rename the variable that `node`
       * binds: the written variable of a numerical operator. */
      keepsVariable: (node: Expression) => boolean;
      /** `after` is `before` in a copy of a node around it, made to rename the
       * variable of that node. */
      copied: (before: Expression, after: Expression) => void;
    }
  | undefined;

let _openNumericalOperands: OpenNumericalOperandsFn | undefined;
export function _setOpenNumericalOperands(fn: OpenNumericalOperandsFn): void {
  _openNumericalOperands = fn;
}

let _validateArguments: ValidateArgumentsFn | undefined;
export function _setValidateArguments(fn: ValidateArgumentsFn): void {
  _validateArguments = fn;
}

/** `failedDictionaryCouldFit()` of `boxed-expression/validate.ts`, set the
 * same way. */
type FailedDictionaryCouldFitFn = (
  x: Expression & DictionaryInterface,
  param: Type
) => boolean;
let _failedDictionaryCouldFit: FailedDictionaryCouldFitFn | undefined;
export function _setFailedDictionaryCouldFit(
  fn: FailedDictionaryCouldFitFn
): void {
  _failedDictionaryCouldFit = fn;
}

// Lazy reference to `declaredArgumentUndecided` (from
// `boxed-expression/boxed-function.ts`, which imports this module). Injected
// once by `boxed-expression/init-lazy-refs.ts` at engine load.
type ArgumentUndecidedFn = (
  declared: Type,
  ops: ReadonlyArray<Expression>
) => boolean;

let _declaredArgumentUndecided: ArgumentUndecidedFn | undefined;
export function _setDeclaredArgumentUndecided(fn: ArgumentUndecidedFn): void {
  _declaredArgumentUndecided = fn;
}

// Lazy reference to `foldReplacedValue` (from
// `boxed-expression/replaced-formula.ts`, which imports `utils.ts`, which
// imports this module). Injected by `boxed-expression/init-lazy-refs.ts`.
type FoldReplacedValueFn = (
  before: Expression,
  after: Expression
) => Expression;

let _foldReplacedValue: FoldReplacedValueFn | undefined;
export function _setFoldReplacedValue(fn: FoldReplacedValueFn): void {
  _foldReplacedValue = fn;
}

/**
 * The inert `Apply` nodes that a function literal answers when the type of an
 * argument does not decide an annotation of the author, so the application
 * waits for a later evaluation to check the value. A route that calls the
 * literal by name replaces such a node with the call by that name
 * (`apply()`, `applyFunctionLiteral`, `boxed-expression/boxed-function.ts`).
 *
 * The set also holds the `ApplyWhole` node that the element of a map waits
 * as (`ApplyOptions.mapElement`). `isUndecidedLiteralApplication` does not
 * match it: the element of a map is not replaced by a call by name, which
 * would map a list value again.
 */
const UNDECIDED_APPLICATIONS = new WeakSet<Expression>();

/** True when `result` is the inert application that `literal` itself answers
 * for an argument whose type does not decide an annotation. An inner literal
 * can answer such a node as the value of the body of `literal`: that is a
 * value of `literal`, and the call of `literal` does not wait. A literal that
 * is not canonical (the implementation of a protocol member) is applied
 * through a canonical copy (`makeLambda()`), and that copy is the head of the
 * node: `CANONICAL_COPY_SOURCES` gives the literal it was made from. */
export function isUndecidedLiteralApplication(
  result: Expression | undefined,
  literal: Expression
): boolean {
  if (
    result === undefined ||
    !UNDECIDED_APPLICATIONS.has(result) ||
    !isFunction(result, 'Apply')
  )
    return false;
  const head = result.op1;
  return head === literal || CANONICAL_COPY_SOURCES.get(head) === literal;
}

/** The literal that each canonical copy made by `makeLambda()` comes from,
 * for a literal that was not canonical. */
const CANONICAL_COPY_SOURCES = new WeakMap<Expression, Expression>();

/***
 * ### THEORY OF OPERATIONS
 *
 * The body of a `["Function"]` expression is a `["Block"]` expression,
 * which is scoped. The function arguments are declared in that scope as well.
 *
 * Some expressions with anonymous parameters (e.g. `["Add", "_", 1]`)
 * are rewritten to a `["Function"]` expression with anonymous parameters
 * (e.g. `["Function", ["Block", ["Add", "_", 1]], "_"]`).
 *
 *
 * #### DURING CANONICALIZATION (in canonicalFunctionLiteralArguments())
 *
 * 1/ If not a `["Function"]` expression, the expression is rewritten
 *    to a `["Function"]` expression with anonymous parameters
 * 2/ A `Block` scope is created
 * 3/ The function parameters are declared in the Block's scope
 * 4/ The function body is canonicalized in the context of the scope.
 *    The Block's localScope captures the defining scope as its parent.
 *
 *
 * #### DURING EVALUATION (executing the result of makeLambda())
 *
 * 1/ The arguments are evaluated in the **calling** scope
 * 2/ A call frame is created per call, with parent = the **defining**
 *    scope (`definingScopeOf()`: the activation that the function value
 *    keeps, or the scope the literal was boxed in), giving true lexical
 *    scoping
 * 3/ The frame is an activation of the body scope: it holds the static
 *    definition of each parameter and of each local of the body, with the
 *    values of this call (`holdBodyLocals()`)
 * 4/ The body is evaluated in the context of the frame. A nested scoped
 *    expression (Sum, Product, a Block) reads a parameter on the
 *    activation links from the evaluation in progress; the scopes of the
 *    body are not changed
 * 5/ The occurrences of the parameters that the result still names are
 *    replaced with their values (`bindingKeyedSubs()`). A function value
 *    of the result keeps the activation it was made in
 *    (`captureNestedLocals()`), and is not rebuilt
 * 6/ The frame is popped
 * 7/ The result is returned
 *
 */

/**
 * From an expression, return a predicate function, which can be used to filter.
 */
export function predicate(
  _expr: Expression
): (...args: Expression[]) => boolean {
  // Expression-backed predicates are not implemented; the conservative
  // fallback rejects every candidate.
  return () => false;
}

/**
 * From an expression, create an ordering function, which can be used to sort.
 */
export function order(
  _expr: Expression
): (a: Expression, b: Expression) => -1 | 0 | 1 {
  // Expression-backed comparators are not implemented. Use the canonical
  // expression order as the fallback.
  return (a: Expression, b: Expression) => {
    const c = cmp(a, b);
    if (c === '=') return 0;
    if (c === '<' || c === '<=') return -1;
    return 1;
  };
}

/**
 * Given an expression, rewrite it to a symbol or canonical Function form.
 *
 * - symbol (no change):
 *      "Sin"
 *     -> "Sin"
 *
 * - built-in function:
 *      ["BuiltinFunction", "Sin"]
 *     -> "Sin"
 *
 * - parenthesized expression:
 *      ["Delimiter", ["Add", "_", 1], "'()'"]
 *     -> ["Function", ["Block", ["Add", "_", 1]], "_"]
 *
 * - explicit parameters (adding a block to serve as a scope for the arguments):
 *      ["Function", ["Add", "x", 1], "x"]
 *      -> ["Function", ["Block", ["Add", "x", 1]], "x"]
 *
 *
 * - single anonymous parameters:
 *      ["Add", "_", 1]
 *      -> ["Function", ["Block", ["Add", "_", 1]], "_"]
 *
 * - multiple anonymous parameters:
 *      ["Add", "_1", "_2"]
 *      -> ["Function", ["Block", ["Add", "_1", "_2"]], "_1", "_2"]
 *
 *
 */
/**
 * The written (non-canonical) form of the canonical function literal `x`,
 * when `x` was canonicalized from a `["Function", body, ...params]` literal
 * whose parameters are all unannotated, and `undefined` otherwise.
 *
 * The canonical body of such a literal reads each parameter as a possible
 * number, so it may have folded `x/x` to `1`, and it types its result from
 * that reading. A binder over elements that are not numbers must not apply
 * that body: the parameter takes the element type, and the body is
 * canonicalized again from this written form with that type, as an inline
 * literal is. For the values of a VALUE KIND
 * (`Map(f, [ResidueClass(2, 4), ResidueClass(3, 4)])`, with `f` boxed before
 * the call) the folded body gave a wrong value
 * (`docs/plans/2026-10-26-value-kinds.md`, section 4.2, decision B). For rows
 * (`Scan([[1, 2], [3, 4]], f, 0)` with `f = (a, t) ↦ a + t`) the body typed
 * the running sum as a number, so the scan was typed as a list of numbers.
 *
 * `scope` is the lexical scope in which `x` was canonicalized. The written
 * form must be canonicalized again in that scope, not in the scope of the
 * caller: a free name of the body (`k` in `x ↦ k·x`) is then bound to the
 * definition that `x` reads, also when the scope of the caller declares
 * another `k`. `reads` holds the definitions that the names of the written
 * form had in that scope: a constant that is declared again there has
 * another definition now. `bindWrittenLiteral()` applies both rules.
 */
export function writtenUntypedFunctionLiteral(
  x: Expression
): WrittenLiteral | undefined {
  // The map keeps only the written operands. The non-canonical `Function`
  // expression is built here, when a caller asks for it, because few
  // literals boxed before a call are applied to elements that are not
  // numbers.
  const written = WRITTEN_UNTYPED_LITERALS.get(x);
  if (written === undefined) return undefined;
  return {
    literal: x.engine._fn('Function', [...written.ops], { canonical: false }),
    scope: written.scope,
    reads: written.reads,
  };
}

/** The result of `writtenUntypedFunctionLiteral()`. */
export type WrittenLiteral = {
  readonly literal: Expression;
  readonly scope: Scope;
  readonly reads: ValueReads | undefined;
};

const WRITTEN_UNTYPED_LITERALS = new WeakMap<
  Expression,
  {
    ops: ReadonlyArray<Expression>;
    scope: Scope;
    reads: ValueReads | undefined;
  }
>();

/**
 * `annotated`, the written form `written` of the canonical literal `x` with
 * types given to its parameters, with each name bound as in `x`.
 *
 * It is returned not canonical, for the caller to canonicalize in the
 * current scope, when each name binds there as in `x`. Otherwise it is
 * canonicalized here, in the scope where `x` was boxed and with the constants
 * that `x` read (`withValueReads()`), as `Apply` of `x` reads them:
 * - the current scope is another scope, and a name can bind in another way
 *   (`bindsAsInCurrentScope()`): `x ↦ k·x` boxed where `k = 1`, and used in a
 *   scope that declares another `k = 2`, reads `k = 1`;
 * - a constant was declared again in the scope where `x` was boxed: `x ↦ c·x`
 *   boxed after `const c = 1` reads 1 after a later `const c = 10`.
 */
export function bindWrittenLiteral(
  ce: ComputeEngine,
  x: Expression,
  written: WrittenLiteral,
  annotated: Expression
): Expression {
  const { literal, scope, reads } = written;
  if (
    !hasReplacedReads(ce, scope, reads) &&
    (scope === ce.context.lexicalScope || bindsAsInCurrentScope(ce, x, literal))
  )
    return annotated;
  return withValueReads(
    ce,
    scope,
    reads,
    () => false,
    () => {
      const result = ce._inScope(scope, () => annotated.canonical);
      // The type of a symbol is resolved by name: derive the signature while
      // the names are bound as `x` reads them.
      void result.type;
      return result;
    }
  );
}

export function canonicalFunctionLiteral(
  expr: Expression | undefined,
  options?: {
    params?: ReadonlyArray<Expression>;
    /** Types INFERRED for bare parameters, by name, bound as inferred types
     * when the body is canonicalized (see `canonicalFunctionLiteralArguments`).
     * Read only for a raw `["Function", …]` literal. */
    inferredParamTypes?: ReadonlyMap<string, Type>;
    /** See `canonicalFunctionLiteralArguments()`. Read only for a raw
     * `["Function", …]` literal. */
    declaredParamTypes?: ReadonlyMap<string, Type>;
    /** True when a raw `["Function", …]` literal stands for a bare body
     * with a bound variable, as the LaTeX parser writes the body of
     * `\lim_{x \to 0}`. Its parameters are then bound variables
     * (`canonicalFunctionLiteralArguments()`). A body that is not a literal
     * is read so when the caller names its variables (`params`, the
     * integrand of `Integrate`). Without `params`, the body is canonicalized
     * in the scope of the caller before its variables are known, so the
     * reading of `x(2)` is already made there. */
    liftedBody?: boolean;
  }
): Expression | undefined {
  if (!expr) return undefined;

  //
  // 0/ A string literal is never a function. Without this guard a string
  //    falls through to the shorthand path below and becomes a constant
  //    nullary function `() ↦ "s"`, so e.g. `Map("nf", [1,2,3])` would map to
  //    `["nf","nf","nf"]` instead of being rejected.
  //
  if (isString(expr)) return undefined;

  //
  // 1/ Canonical function literal
  //
  if (expr.operator === 'Function' && expr.isCanonical) return expr;

  //
  // 2/ If a symbol, e.g. "Sin", return unchanged
  //    When evaluating, the type of the symbol need to be checked to
  //    make sure it's a function
  //
  //    Exception: the BARE wildcard `_` is the identity-function shorthand
  //    (`Map(_, xs)` ≡ `Map(x ↦ x, xs)`). It falls through to the shorthand
  //    path below, which turns it into `(_1) ↦ _1`. Only the bare `_`
  //    qualifies: `_1`/`_2`/… are positional parameters of an ENCLOSING
  //    shorthand, and a named wildcard is a pattern variable — neither is an
  //    identity function.
  //
  //    A raw symbol with no definition is a free name: its canonical form
  //    records the scope it is boxed in, from which a callback reads its
  //    definition when it is applied (`callableBindingInContext()`). Boxing
  //    declares no name, so the canonical form writes nothing.
  if (isSymbol(expr) && !isSymbol(expr, '_')) {
    const symbol: Expression = expr;
    return !symbol.isCanonical &&
      symbol.engine._resolveOnlyDepth === 0 &&
      symbol.engine.lookupDefinition(sym(symbol)!) === undefined
      ? symbol.canonical
      : symbol;
  }

  //
  // 3/ `BuiltinFunction`, e.g. ["BuiltinFunction", "Sin"]
  //    This operator is just a "tag" indicating the nature of the
  //    symbol.
  //
  if (isFunction(expr, 'BuiltinFunction')) return expr.op1;

  //
  // 3b/ A qualified name, e.g. ["Module", "Floor"]: its canonical form is
  //    the symbol bound to the library definition (or an error when the
  //    name is not in the library), which is a function operand as the
  //    bare symbol is in step 2.
  //
  if (isFunction(expr, 'Module')) return expr.canonical;

  //
  // 4/ Parenthesized expression, e.g. ["Delimiter", ["Sin", "_"], "'()'"]
  //
  if (isFunction(expr, 'Delimiter')) {
    // If the expression is a sequence, we need to extract the first
    // element
    const exprOp1 = expr.op1;
    if (isFunction(exprOp1, 'Sequence')) {
      if (exprOp1.nops === 1) {
        expr = exprOp1;
      } else {
        return canonicalFunctionLiteral(
          expr.engine._fn('Block', exprOp1.ops, { canonical: false }),
          options
        );
      }
    }

    return canonicalFunctionLiteral(
      isFunction(expr) ? expr.op1 : undefined,
      options
    );
  }

  //
  // 5/ Function expression
  //
  // If this is a function literal, split the body and the parameters
  // For example, `["Function", ["Add", "x", 1], "x"]`
  if (isFunction(expr, 'Function'))
    return canonicalFunctionLiteralOperands(expr.engine, expr.ops, {
      inferredParamTypes: options?.inferredParamTypes,
      declaredParamTypes: options?.declaredParamTypes,
      liftedBody: options?.liftedBody,
    });

  //
  // 5.5/ An expression that DENOTES a function without being a literal — a
  //      qualified protocol member `Comparable.compare` (which is
  //      `Field(Comparable, "compare")`), `InverseFunction(f)`,
  //      `Derivative(f, n)` — is a function VALUE, exactly like the symbol
  //      case 2: return it unchanged and let application reach the value
  //      through evaluation (`makeLambda` routes it through `Apply`).
  //      Without this gate the shorthand path below reads it as a lambda
  //      BODY and turns its free symbols into parameters, so
  //      `Map(Comparable.compare, xs)` bound each ELEMENT to `Comparable`
  //      and mapped `Field(element, "compare")` — an absence marker per
  //      element. Same predicate as `apply()`'s symbolic-application gate,
  //      so the two tiers agree — plus its syntactic sibling for a RAW
  //      operand (a lazy operator's held callback), whose type still reads
  //      `unknown` and cannot answer the type-based predicate.
  //
  if (
    denotesFunction(expr) ||
    isQualifiedProtocolMember(expr) ||
    isRawFunctionValuedApplication(expr)
  )
    return expr;

  //
  // 6/ Shorthand function literal,
  // e.g. `["Add", "_", 1]` or `["Add", "x", 1]`
  //
  console.assert(expr.operator !== 'Function');

  const ce = expr.engine;
  let [body, params] = anonymousParameters(expr);
  // The slots of an operand that the caller names a lifted body (`ND(_^2, 1)`)
  // are bound variables. Any other slot receives an argument.
  const argumentSlots = params.length > 0 && options?.liftedBody !== true;

  if (params.length === 0) {
    // There are no wildcards

    // The caller knows the intended parameter list (`Integrate` passes its
    // integration variables): build the literal from the RAW body with those
    // parameters, so body occurrences bind to them through the normal §6.1
    // pre-declare mechanism in `canonicalFunctionLiteralArguments`. Inferring
    // parameters from the body's unknowns and swapping the parameter list
    // afterwards is NOT equivalent: the inferred parameters are declared in
    // the body scope and the body's occurrences bound to them, so the swap
    // leaves those occurrences bound to discarded parameters (Tycho item
    // 178(a): a parsed `∫_{-x}^{x} cos(x) dn` compared `isSame` false
    // against `ce.box()` of its own `.json`, because the body's `x` stayed
    // bound to a discarded inferred parameter while the bounds' `x` bound
    // the engine's). Wildcard parameters win over caller-supplied ones: a
    // body using `_` names its own parameters.
    if (options?.params !== undefined && options.params.length > 0)
      return canonicalFunctionLiteralArguments(ce, [body, ...options.params], {
        liftedBody: true,
      });

    // Check if we have some unknowns
    // We'll need the canonical form of the expression, so we'll create a block if necessary
    const explicitBlock = body.operator === 'Block';
    const written = body;
    if (!explicitBlock) body = ce.function('Block', [body]);
    else body = body.canonical;
    // A bare expression of UNKNOWN type is a callee the engine cannot read
    // as a lambda body: it is returned as a function VALUE, like the
    // expressions of step 5.5 (`isHeldCallee`). The test runs on the
    // canonical expression, inside the block built for it: the raw operand
    // of a lazy operator reads `unknown` whatever it is, so step 5.5 could
    // not answer for it either, and an expression that DENOTES a function
    // once canonical (`g(f)` for a two-parameter `g`, a partial application
    // typed as a function) is a function value here as well. The callee is
    // returned CANONICAL, bound in the caller's scope — not the raw operand,
    // whose type still reads `unknown` to the consumer of the callback
    // (`Map(g(0), xs)` for `g := (a, b) ↦ "s"` typed its result from the
    // source, as a list of integers), and not the statement of the block,
    // whose symbols are bound in the block's own scope. A `Block` the author
    // wrote is a literal body and is never a callee.
    if (
      !explicitBlock &&
      isFunction(body) &&
      body.nops === 1 &&
      (isHeldCallee(body.op1, options?.liftedBody) || denotesFunction(body.op1))
    )
      return written.canonical;
    // A slot name (`_`, `_1`…`_9`) is never a parameter here: the body has
    // no free slot (`anonymousParameters` found none), so each slot it still
    // mentions belongs to a nested literal or to the stage of a nested
    // `Pipe`, as in `10 + Pipe(ys, _ * 2)`.
    const unknowns = body.unknowns.filter((x) => !ANONYMOUS_SLOT_NAMES.has(x));
    if (unknowns.length > 0) {
      params = unknowns.map((x) => ce.symbol(x, { canonical: false }));
      // Note: we assume the order of parameters is the order in
      // which they appear in the expression.
    }
  }

  return canonicalFunctionLiteralArguments(ce, [body, ...params], {
    liftedBody: true,
    argumentSlots,
  });
}

/**
 * Rebuild an INLINE function-literal operand with its unannotated parameters
 * wrapped in `["Typed", param, type]`, from the operand's RAW structure.
 *
 * This is the shared rewrite of the per-application element-type inference
 * (`docs/TYPE-SYSTEM.md`): a call site
 * that knows what a callback's parameter will be bound to annotates the
 * literal it passes, so the literal behaves EXACTLY like the hand-annotated
 * spelling — the body scope declares the parameter with that type, every
 * type-reading gate sees it, and a violated annotation is a loud error
 * (ruling 2, "annotation-as-contract").
 *
 * Returns the rewritten RAW literal, or `undefined` when nothing is rewritten.
 * The result is NEVER canonicalized here: the caller substitutes it into the
 * operand array and the normal canonicalization
 * (`canonicalFunctionLiteralArguments` and its §6.1 pre-declare mechanism)
 * derives the body from raw structure, which is what preserves capture. A
 * scope-graft of an already-bound body is the closure-capture bug factory.
 *
 * Declines, all v1 scope exclusions:
 * - a SYMBOL operand (`Filter(xs, f)`) — a named literal may be SHARED, and
 *   one application site must not retype it for every other. Deliberately
 *   discriminated on the RAW operand: `canonicalFunctionLiteral` LIFTS a
 *   symbol into a literal, so the canonical operand cannot tell the two
 *   spellings apart;
 * - a string, and any operand that is not `Function`-headed (the shorthand
 *   `_ > 5` lifts to a literal only later);
 * - an operand that is already CANONICAL — its raw structure is gone;
 * - a literal with no explicit parameter list, and any parameter that is
 *   already annotated (an author's annotation is never overwritten). The
 *   exception is an annotation `unknown`, or a transparent alias of it: it
 *   is read as a bare parameter (`isUnknownTypedParameter()`), so the slot
 *   type replaces it.
 */
export function annotateFunctionLiteralParams(
  ce: ComputeEngine,
  op: ExpressionInput,
  paramTypes: ReadonlyArray<Type | undefined>
): Expression | undefined {
  const raw = ce.expr(op, { form: 'raw' });
  if (raw.isCanonical) return undefined;
  if (!isFunction(raw, 'Function')) return undefined;

  const ops = raw.ops;
  // `["Function", body]` has no explicit parameter list: its parameters, if
  // any, are the anonymous wildcards the body mentions, which the shorthand
  // path derives later.
  if (ops.length < 2) return undefined;

  let rewritten = false;
  const params = ops.slice(1).map((operand, i) => {
    const t = paramTypes[i];
    // An inferred type can hold the marker `missing` (the element type
    // `tuple<string, missing>` of `{"a" -> Missing}`), which an annotation
    // may not name (`declaredTypeNamesMissing()`): the parameter stays bare,
    // and the body types it from its uses.
    if (t === undefined || declaredTypeNamesMissing(t)) return operand;
    // A parameter with a default value is annotated inside its `Optional`
    // wrapper, and keeps its default operand.
    const optional = isFunction(operand, 'Optional') ? operand : undefined;
    const written = optional?.op1 ?? operand;
    // A parameter annotated `unknown` is a bare parameter, and takes the
    // type of the slot as a bare one does.
    const param = isUnknownTypedParameter(written) ? written.op1 : written;
    // Not a bare symbol: an already-annotated parameter, or an error.
    if (!isSymbol(param)) return operand;
    rewritten = true;
    // The same normalized spelling `normalizeTypedParameter` produces (a
    // string type operand), so the rebuilt literal behaves exactly like the
    // hand-written one; the mark is what keeps the two apart when the
    // literal is printed.
    const typeOperand = resolvedTypeOperand(ce, typeToString(t), t);
    markInferredTypeOperand(typeOperand);
    const typed = ce._fn('Typed', [param, typeOperand], { canonical: false });
    return optional === undefined
      ? typed
      : ce._fn('Optional', [typed, ...optional.ops.slice(1)], {
          canonical: false,
        });
  });
  if (!rewritten) return undefined;

  return ce._fn('Function', [ops[0], ...params], { canonical: false });
}

/**
 * The function literal `literal` with each untyped parameter that the
 * declared function type `declared` types with a value kind, or with a type
 * that can hold a matrix, annotated with that type, as a `Typed` parameter
 * is (`annotateFunctionLiteralParams()`).
 * `literal` is the MathJSON or the boxed value of a declaration
 * (`ce.declare('g', { signature, evaluate: literal })`) or of an assignment
 * to a symbol declared with a function type. A canonical literal is read
 * from its written form (`writtenUntypedFunctionLiteral()`). The result is
 * not canonical, except for a canonical literal whose names do not all bind
 * in the current scope as in the literal (`bindWrittenLiteral()`): the result
 * is then canonicalized in the scope where the literal was boxed, so that a
 * free name of its body keeps the binding of the boxed literal.
 *
 * The body of an untyped parameter is canonicalized with the parameter
 * `unknown`, which folds `x/x` to `1` before a call can pass a kind value.
 * Typed by the declaration (`(real | umeasurement) -> …`,
 * `(residue) -> residue`), the parameter holds a possible kind value, and
 * the body keeps `x/x` (`docs/plans/2026-10-26-value-kinds.md`, section
 * 4.2, decision B).
 *
 * An untyped parameter is a number, so the product `a·b − b·a` is sorted
 * to `a·b − a·b`. Typed by the declaration (`(matrix, matrix) -> matrix`),
 * the parameters can hold matrices, and the products keep their written
 * order (`declaredTypeMayHoldMatrix()` in `matrix-operand.ts`).
 *
 * Only the parameters whose declared type has a kind arm or can hold a
 * matrix are annotated: the other parameters keep the reading of an
 * untyped parameter. The annotation is marked as inferred, so the literal
 * prints as written. `undefined` when no parameter is annotated: `declared`
 * is not a signature or an intersection of signatures, or no parameter type
 * has a kind arm or can hold a matrix, or the literal has no parameter list
 * or annotates its parameters itself.
 */
export function declarationTypedFunctionLiteral(
  ce: ComputeEngine,
  literal: unknown,
  declared: Type
): Expression | undefined {
  let input: ExpressionInput;
  // The written form of a canonical literal.
  let written: WrittenLiteral | undefined = undefined;
  if (Array.isArray(literal) && literal[0] === 'Function')
    input = literal as unknown as ExpressionInput;
  else if (isExpression(literal) && isFunction(literal, 'Function')) {
    const x = literal as Expression;
    if (x.isCanonical) {
      written = writtenUntypedFunctionLiteral(x);
      if (written === undefined) return undefined;
      input = written.literal;
    } else input = x;
  } else return undefined;
  const arms = signatureArms(declared);
  if (arms === undefined) return undefined;
  // An overloaded signature (`((residue) -> residue) & ((integer) ->
  // integer)`) has one body for every arm, so a parameter is typed with the
  // union of its types in the arms that have it (`integer | residue`): the
  // body must keep `x/x` for the kind arm and still accept the others.
  const arity = Math.max(...arms.map((arm) => arm.args?.length ?? 0));
  if (arity === 0) return undefined;
  const kinds = kindTypeNames(ce);
  const types: (Type | undefined)[] = [];
  for (let i = 0; i < arity; i++) {
    const atI = arms.flatMap((arm) =>
      arm.args?.[i] === undefined ? [] : [arm.args[i].type]
    );
    types.push(
      atI.some((t) => hasKindArm(t, kinds) || declaredTypeMayHoldMatrix(t))
        ? widen(...atI)
        : undefined
    );
  }
  if (types.every((t) => t === undefined)) return undefined;
  const annotated = annotateFunctionLiteralParams(ce, input, types);
  // A free name of the body binds as it did when the literal was boxed, as
  // for a callback (`annotateCallbacksFromContextualSolve()` in `box.ts`).
  if (annotated === undefined || written === undefined) return annotated;
  return bindWrittenLiteral(ce, literal as Expression, written, annotated);
}

/**
 * True when canonicalizing `written`, the written form of the canonical
 * function literal `fn`, in the current scope binds each name as `fn` binds
 * it.
 *
 * The written form of a literal boxed before a call or a declaration is
 * canonicalized again in the current scope
 * (`annotateCallbacksFromContextualSolve()` in `box.ts`,
 * `declarationTypedFunctionLiteral()`) when that scope is the one where the
 * literal was boxed, or when this function returns `true`; otherwise it is
 * canonicalized again in the scope where it was boxed
 * (`bindWrittenLiteral()`). Two tests, with the
 * parameters of `fn` left out:
 * - each symbol of the body of `fn`, and the operator of each application,
 *   is bound in `fn` to the definition that a lookup of its name in the
 *   current scope returns;
 * - each name of `written` that the body of `fn` does not hold, because
 *   canonicalization removed it (`Subtract` becomes `Add`), is a name of
 *   the library in the current scope. A library name that the first scope
 *   declared again is not removed by canonicalization, so the first test
 *   reads it.
 *
 * A name bound inside the body (the parameter of a nested literal, a local
 * of a `Block`) is not visible in the current scope, and an application
 * whose operator has no operator definition (a function held by a variable)
 * cannot be compared: both give `false`, so the caller canonicalizes the
 * literal again in the scope where it was boxed.
 */
function bindsAsInCurrentScope(
  ce: ComputeEngine,
  fn: Expression,
  written: Expression
): boolean {
  if (!isFunction(fn, 'Function') || fn.nops < 2) return false;
  if (!isFunction(written, 'Function') || written.nops !== fn.nops)
    return false;
  const params = new Set<string>();
  for (const p of fn.ops.slice(1)) {
    if (!isSymbol(p)) return false;
    params.add(p.symbol);
  }
  const current = (name: string): object | undefined => {
    const def = ce.lookupDefinition(name);
    if (def === undefined) return undefined;
    return 'value' in def ? def.value : def.operator;
  };
  // The names of the canonical body whose binding is the current one.
  const checked = new Set<string>();
  for (const x of fn.ops[0].subexpressions) {
    if (isSymbol(x)) {
      if (params.has(x.symbol)) continue;
      const own = x.valueDefinition ?? x.operatorDefinition;
      if (own === undefined || own !== current(x.symbol)) return false;
      checked.add(x.symbol);
    } else if (isFunction(x)) {
      const own = x.operatorDefinition;
      if (own === undefined || own !== current(x.operator)) return false;
      checked.add(x.operator);
    }
  }
  for (const x of written.ops[0].subexpressions) {
    const name = isSymbol(x)
      ? x.symbol
      : isFunction(x)
        ? x.operator
        : undefined;
    if (name === undefined || params.has(name) || checked.has(name)) continue;
    if (!isLibraryDefinition(ce, name, current(name))) return false;
  }
  return true;
}

/**
 * Canonicalize the operands of a `["Function", …]` literal — the body followed
 * by its parameter list.
 *
 * This is `canonicalFunctionLiteralArguments` plus the anonymous-parameter
 * rule, and it is what every route that canonicalizes a *user-written*
 * `Function` literal must use (the `Function` operator's own `canonical`
 * handler, and `canonicalFunctionLiteral` for a function-slot operand).
 * Callers that synthesize a closure from a body and a known binder list (a
 * `Match` arm, `D`) deliberately use `canonicalFunctionLiteralArguments`
 * directly: their body's `_` is not a parameter.
 *
 * The rule: in `["Function", body]` — no explicit parameter list — anonymous
 * parameters used by the body (`_`, `_1`, …) ARE the parameter list, exactly
 * as in the shorthand spelling, so `["Function", ["Add", "_", 1]]` and
 * `["Add", "_", 1]` denote the same lambda. Without it the literal becomes a
 * NULLARY function that never binds its argument (`() ↦ _ + 1`), and
 * `Filter(xs, ["Function", ["Less", "_", 10]])` throws instead of filtering.
 *
 * This form is also the engine's OWN serialization: `toMathJson()` emits a
 * wildcard-parameter lambda by DROPPING the parameter list (see the `Function`
 * case of `serializePrettyJsonFunction`), so `["Function", ["Greater", "_1", 5]]`
 * has to round-trip back to the unary lambda it came from.
 *
 * A body with no wildcard keeps the literal nullary — `["Function", 42]` and
 * `["Function", ["Add", "x", 1]]` are thunks, not unary functions.
 *
 * Regressed in 0e8c11b9, which replaced `canonicalFunctionExpression` (it
 * derived the wildcard parameters from the body) with
 * `canonicalFunctionLiteral`, whose `Function` branch forwarded the operands
 * unchanged.
 */
/** The declared types of the bare parameters of a literal (the names of
 * `names` with no annotation in `annotated`), from the declared signature of
 * the name it is assigned to. In its body, a parameter declared
 * `broadcastable<T>` is a `T`, as for an annotation. `undefined` when there
 * is none. */
function declaredSignatureHints(
  declared: ReadonlyMap<string, Type> | undefined,
  names: ReadonlyArray<string>,
  annotated: ReadonlyMap<string, Type>
): ReadonlyMap<string, Type> | undefined {
  if (declared === undefined) return undefined;
  const result = new Map<string, Type>();
  for (const [name, t] of declared)
    if (names.includes(name) && !annotated.has(name))
      result.set(name, broadcastableElement(t) ?? t);
  return result.size > 0 ? result : undefined;
}

export function canonicalFunctionLiteralOperands(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options?: {
    inferredParamTypes?: ReadonlyMap<string, Type>;
    /** See `canonicalFunctionLiteralArguments()`. */
    declaredParamTypes?: ReadonlyMap<string, Type>;
    /** See `canonicalFunctionLiteralArguments()`. */
    liftedBody?: boolean;
  }
): Expression | undefined {
  // A parameter annotated `unknown` is a bare parameter: remove the
  // annotation first, so that the written form recorded below is the one of
  // a literal with no annotation (`writtenUntypedFunctionLiteral()`).
  if (ops.slice(1).some((x) => isUnknownTypedParameter(x)))
    ops = ops.map((x, i) => (i > 0 && isUnknownTypedParameter(x) ? x.op1 : x));
  if (ops.length === 1) {
    const [body, params] = anonymousParameters(ops[0]);
    if (params.length > 0)
      return canonicalFunctionLiteralArguments(ce, [body, ...params], options);
  }
  const result = canonicalFunctionLiteralArguments(ce, ops, options);
  // A literal with explicit parameters, none of them annotated, keeps its
  // written form: see `writtenUntypedFunctionLiteral()`.
  if (
    result !== undefined &&
    ops.length > 1 &&
    !ops.every((x) => x.isCanonical) &&
    ops.slice(1).every((x) => isSymbol(x))
  )
    WRITTEN_UNTYPED_LITERALS.set(result, {
      ops,
      scope: ce.context.lexicalScope,
      reads: valueReadsOf(
        ce,
        [ops[0]],
        new Set(ops.slice(1).map((x) => sym(x)!))
      ),
    });
  return result;
}

/**
 * The anonymous ("wildcard") parameters `_`, `_1`, … `_9` that `expr` uses, in
 * index order, together with the body in which the bare `_` has been
 * normalized to `_1`. The parameter list is empty when the expression uses no
 * wildcard — the caller then decides what the parameters are (the shorthand
 * path falls back to the body's unknowns; the `["Function", body]` path keeps
 * the literal nullary).
 */
export function anonymousParameters(
  expr: Expression
): [body: Expression, params: Expression[]] {
  // Replace '_' with '_1'. The substitution is NOT canonicalized: a
  // canonical substitute is canonicalized in the CALLER's lexical scope,
  // which auto-declares `_1` there with the type the body infers for it.
  // The stray declaration outlived the lift: after `xs |> _^2` the global
  // scope held `_1: number`, and the next lift of `Take(_, 2)` bound its
  // parameter to that declaration, put an `incompatible-type` error in the
  // body, and threw in `makeLambda`. The body is canonicalized by
  // `canonicalFunctionLiteralArguments`, inside the literal's own scope,
  // where the parameters are declared.
  //
  // Only the FREE slots count (`freeAnonymousSlots`): a slot inside a nested
  // shorthand literal, or declared by a nested literal's parameter list, is
  // that literal's own parameter. Before this, a whole-tree scan gave
  // `["Function", ["Add", "_1", [["Function", ["Multiply", "_1", "_2"]], 2, 3]]]`
  // the two parameters `_1`, `_2` instead of one (GitHub issue #381).
  //
  // The rename follows the same rule: it does not rename a `_` that a
  // nested literal binds, because a nested literal may declare `_` as an
  // explicit parameter next to `_1`, and renaming its `_` would give it two
  // parameters named `_1`.
  const slots = freeAnonymousSlots(expr);
  // A nested literal that declares `_1` but not `_` can use the outer `_`:
  // in `["Function", ["Apply", ["Function", ["Add", "_1", "_"], "_1"], 2]]`,
  // the inner `_` is the outer parameter. Renaming it to `_1` would make it
  // the inner parameter instead (the literal applied to 5 gave 4, not 7). In
  // that case the outer parameter keeps the name `_`, which is a valid
  // parameter name, in the first position. The other slots (`_2`, …) follow
  // it in index order, as they do after a rename.
  //
  // When `_1` is a slot of the outer literal too, as in
  // `_1(4) + (_1 => _(9))(cos)`, both names are the outer parameter, which
  // then gets a name that is not in the body.
  const captured = slots.has('_') && renameIsCaptured(expr);
  let body = expr;
  const params: Expression[] = [];
  if (captured) {
    let name = '_';
    if (slots.delete('_1')) {
      name = 'slot';
      while (expr.has(name)) name += '_1';
      body = renameSlots(expr, new Set(['_', '_1']), name);
    }
    params.push(expr.engine.symbol(name, { canonical: false }));
  } else if (slots.has('_')) {
    body = renameSlots(expr, new Set(['_']), '_1');
    slots.add('_1');
  }

  for (let i = 1; i < 10; i++)
    if (slots.has(`_${i}`))
      params.push(body.engine.symbol(`_${i}`, { canonical: false }));

  return [body, params];
}

/** True if renaming `_` to `_1` (`renameSlots()`) would rename a `_` that
 * is inside a nested literal which declares `_1` (and not `_`), or inside the
 * scope of a loop whose index is `_1`: the renamed symbol would then refer to the
 * parameter of the nested literal or to the loop variable, not to the
 * enclosing parameter. A loop binds its index in the condition of its
 * clause, in the later clauses and in the body (`freeAnonymousSlots()`):
 * in `[_ + _1 for _1 in xs]` the `_` is the enclosing parameter. The walk
 * enters the same nodes as `renameSlots()`. */
function renameIsCaptured(expr: Expression, insideBinderOf1 = false): boolean {
  if (isSymbol(expr, '_')) return insideBinderOf1;
  if (!isFunction(expr)) return false;
  if ((expr as { _numericStore?: unknown })._numericStore !== undefined)
    return false;
  if (expr.operator === 'Function') {
    if (expr.nops < 2) return false;
    const bound = functionLiteralBoundNames(expr.ops.slice(1));
    if (bound.includes('_')) return false;
    return renameIsCaptured(
      expr.ops[0],
      insideBinderOf1 || bound.includes('_1')
    );
  }
  if (LOOP_OPERATORS.has(expr.operator)) {
    let inside = insideBinderOf1;
    for (const clause of expr.ops.slice(1)) {
      if (!isFunction(clause, 'Element')) {
        if (renameIsCaptured(clause, inside)) return true;
        continue;
      }
      const [index, ...rest] = clause.ops;
      if (rest[0] !== undefined && renameIsCaptured(rest[0], inside))
        return true;
      // From here on, `_` is the loop variable, which is not renamed.
      if (isSymbol(index, '_')) return false;
      if (!isFunction(index, 'Tuple') && renameIsCaptured(index, inside))
        return true;
      if (isSymbol(index, '_1')) inside = true;
      for (const x of rest.slice(1))
        if (renameIsCaptured(x, inside)) return true;
    }
    return expr.nops > 0 && renameIsCaptured(expr.ops[0], inside);
  }
  if (isPipeWithStage(expr))
    return renameIsCaptured(expr.ops[0], insideBinderOf1);
  // The operator of a call is a slot too: `_(4)`.
  let captured = insideBinderOf1 && expr.operator === '_';
  mapSlotOperands(expr, (x) => {
    captured ||= renameIsCaptured(x, insideBinderOf1);
    return x;
  });
  return captured;
}

/** True for `Pipe(value, stage)`. Its stage takes its slots (`_`,
 * `_1`…`_9`) from the piped value, so a slot in the stage is not a slot of
 * an enclosing shorthand literal (`freeAnonymousSlots`). */
function isPipeWithStage(expr: Expression): boolean {
  return isFunction(expr, 'Pipe') && expr.nops === 2;
}

/** A raw copy of `expr` in which each slot of `names` (`_`, `_1`) is
 * renamed `to` where it is free, also where it is the operator of a call:
 * `_(4)` becomes `_1(4)`. The walk reads the slots as `freeAnonymousSlots()`
 * does. A nested `Function` literal with no parameter list takes its own
 * slots, so it is not entered. A nested literal with a parameter list, and a
 * loop whose index is a symbol, keep the names that they bind. A destructuring
 * pattern is not entered: its `_` skips a component (`mapSlotOperands()`).
 * The stage of a `Pipe` is not entered: its slots are the piped value.
 * Unchanged subtrees are shared, not copied. */
function renameSlots(
  expr: Expression,
  names: ReadonlySet<string>,
  to: string
): Expression {
  if (names.size === 0) return expr;
  if (isSymbol(expr))
    return names.has(expr.symbol)
      ? expr.engine.symbol(to, { canonical: false })
      : expr;
  if (!isFunction(expr)) return expr;
  if ((expr as { _numericStore?: unknown })._numericStore !== undefined)
    return expr;
  const rebuild = (
    e: Expression & FunctionInterface,
    operator: string,
    ops: readonly Expression[]
  ): Expression =>
    operator === e.operator && ops.every((x, i) => x === e.ops[i])
      ? e
      : e.engine.function(operator, ops, { form: 'raw' });

  if (expr.operator === 'Function') {
    if (expr.nops < 2) return expr;
    const [body, ...params] = expr.ops;
    const bound = functionLiteralBoundNames(params);
    const free = new Set([...names].filter((x) => !bound.includes(x)));
    return rebuild(expr, 'Function', [renameSlots(body, free, to), ...params]);
  }
  if (isPipeWithStage(expr))
    return rebuild(expr, 'Pipe', [
      renameSlots(expr.ops[0], names, to),
      expr.ops[1],
    ]);
  if (LOOP_OPERATORS.has(expr.operator) && expr.nops > 0) {
    // An index is bound in the condition of its clause, in the later clauses
    // and in the body, not in the collection of its clause.
    let free: ReadonlySet<string> = names;
    const clauses = expr.ops.slice(1).map((clause) => {
      if (!isFunction(clause, 'Element')) return renameSlots(clause, free, to);
      const [index, collection, ...conditions] = clause.ops;
      const ops: Expression[] = [];
      const outer = free;
      if (isSymbol(index))
        free = new Set([...free].filter((x) => x !== index.symbol));
      ops.push(
        isSymbol(index) || isFunction(index, 'Tuple')
          ? index
          : renameSlots(index, outer, to)
      );
      if (collection !== undefined)
        ops.push(renameSlots(collection, outer, to));
      ops.push(...conditions.map((x) => renameSlots(x, free, to)));
      return rebuild(clause, 'Element', ops);
    });
    return rebuild(expr, expr.operator, [
      renameSlots(expr.ops[0], free, to),
      ...clauses,
    ]);
  }
  return rebuild(
    expr,
    names.has(expr.operator) ? to : expr.operator,
    mapSlotOperands(expr, (x) => renameSlots(x, names, to))
  );
}

/** Assuming that ops has the following form:
 * - body
 * - ...params
 * return a canonical function literal (["Function", body, ...params]) where
 * body is potentially wrapped in a Block expression and the arguments are
 * declared in the scope of the body.
 */
export function canonicalFunctionLiteralArguments(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  options?: {
    /** Types INFERRED for bare parameters, by name. Such a parameter is
     * declared in the body scope with that type as an INFERRED type (a use
     * may still widen it, and, unlike an annotation, nothing is enforced at
     * apply time); a parameter not in the map starts `unknown`. An annotated
     * parameter is never affected. This is how a fold types its accumulator
     * to the fixpoint of its seed and its combiner's result
     * (`canonicalFoldCombiner`, `library/collections.ts`). */
    inferredParamTypes?: ReadonlyMap<string, Type>;
    /** The types that the declared signature of the name the literal is
     * assigned to gives its bare parameters, by name
     * (`declaredSignatureParameterTypes()`, `library/core.ts`). They type the
     * parameters as `inferredParamTypes` does, and they are the declared
     * types that the reading of a LaTeX point in the body sees
     * (`markListReceivingParameter()`, read by `readsListParameter()` in
     * `library/core.ts`): with `f` declared
     * `(real) -> unknown`, `(t, t^2)` in `f(t) := (t, t^2)` is a `Tuple`. */
    declaredParamTypes?: ReadonlyMap<string, Type>;
    /** True when the literal stands for a body with bound variables (the
     * integrand of `Integrate`, the body of a `Limit`), not for a literal the
     * user wrote. Its parameters are bound variables: `x(2)` in the body
     * stays the product `2x`, as it does for the index of a `Sum`
     * (`_isLiftedBodyParameter`). */
    liftedBody?: boolean;
    /** True when the parameters of a lifted body are the slots of a shorthand
     * function, which receive the arguments of a call
     * (`_isArgumentParameter`). */
    argumentSlots?: boolean;
    /** True for the second boxing of a body (see `typesToBoxAgain()`): the
     * body is not boxed a third time. */
    secondBoxing?: boolean;
  }
): Expression | undefined {
  if (ops.length === 0) return undefined;
  const rawOps = ops;
  // The outermost literal being boxed holds `startingTypes` until it
  // returns. A body whose first boxing was discarded in it starts at the
  // types that boxing found and is boxed once, unless the caller gives types.
  if (!literalBoxingActive)
    try {
      literalBoxingActive = true;
      return canonicalFunctionLiteralArguments(ce, ops, options);
    } finally {
      literalBoxingActive = false;
      startingTypes = undefined;
    }
  const known =
    options?.secondBoxing === true || options?.inferredParamTypes
      ? undefined
      : startingTypes?.get(ops[0]);
  if (known !== undefined)
    return canonicalFunctionLiteralArguments(ce, ops, {
      ...options,
      inferredParamTypes: known,
      secondBoxing: true,
    });

  // The signature string `"() -> unknown"` as the only parameter operand
  // states only that the literal has no parameter: the reading of
  // `["Function", body]` would take the free slots of the body as the
  // parameters (`canonicalFunctionLiteralOperands`), and the Epsil parser
  // writes `function f() { map(_ + 1, xs) }` so. It desugars to the body
  // alone, so it is dropped here, before the E2 pre-pass, which would count
  // it as a parameter against a full-signature marker in the body slot
  // (`function f() pure { … }`).
  if (
    ops.length === 2 &&
    isString(ops[1]) &&
    ops[1].string.replace(/\s+/g, '') === '()->unknown'
  )
    ops = [ops[0]];

  // ── The E2 pre-pass (generic-literals design §2.3), ordered FIRST ──────────
  //
  // A full-signature marker in the body slot is the literal's contract
  // of record. It has to be read BEFORE the parameter operands are normalized:
  // a hand-authored E2 (and the M2 lowering) may carry `["Typed", x, "'T'"]`
  // parameters, and `T` is not a declared type name — type resolution would
  // fail on it below. Under the erasure ruling (G1) those annotations are
  // redundant anyway: the marker states the parameter types, and quantified
  // positions are erased so the body canonicalizes exactly as an untyped
  // literal's does.
  const erased = eraseGenericParameters(ce, ops);
  let genericMarker = false;
  if (erased !== undefined) {
    // A well-formedness violation is reported in place; otherwise continue with
    // the erased operands.
    if (erased.error !== undefined) return erased.error;
    ops = erased.ops!;
    genericMarker = erased.generic === true;
  }

  // Signature-string sugar (typed-literals design §3.2/§10):
  // `["Function", body, "'(n: integer) -> complex'"]` desugars into the
  // structural form — each named argument becomes a `["Typed", name, type]`
  // parameter and a non-`unknown` result becomes the body's return-type
  // ascription. Applied only when the single parameter operand is a string
  // parsing to a signature type with every argument named, no variadic
  // marker and no optional argument without a default value (an argument
  // with a default, `k: number = 2`, becomes an `Optional` parameter);
  // anything else falls through to the standard expected-a-symbol error —
  // except a string that IS signature-shaped and fails to parse as a type,
  // which reports the type parser's own diagnostic (see
  // `signatureStringError`) rather than blaming the operand.
  if (ops.length === 2 && isString(ops[1])) {
    // A `where` clause IS accepted here (generic-literals design §2.2, E1):
    // the string parses to a signature carrying `typeParams` and desugars into
    // the E2 form — bare symbols at the quantified positions (erasure, G1) and
    // the full signature as the body's ascription — which then re-enters this
    // function and takes the E2 pre-pass above.
    const desugared = desugarSignatureString(ce, ops[0], ops[1].string);
    if (desugared?.error !== undefined)
      return ce._fn('Function', [ops[0], desugared.error]);
    if (desugared !== undefined)
      return canonicalFunctionLiteralArguments(ce, desugared.ops!, options);
  }

  // Parameters: a bare symbol (inferred type) or an annotated parameter
  // `["Typed", symbol, type]`. Anything else is an error. An annotated
  // parameter keeps its `Typed` wrapper, normalized so the type operand is a
  // string (mirroring how `Declare` keeps its type operand raw), except a
  // parameter annotated `unknown` (or an alias of it), which becomes the
  // bare symbol.
  // An annotated parameter `["Typed", symbol, type]`, checked and normalized.
  // Used for a parameter and for the parameter inside an `Optional` wrapper.
  const typedParameter = (x: Expression & FunctionInterface): Expression => {
    // `Typed(k, "number?")` is the spelling of an optional parameter in a
    // signature, not a type: the type parser refuses it, and the parameter
    // was read as unannotated, so the `?` had no effect. A parameter of a
    // literal is optional when it has a default value, `Optional(k, 2)`.
    const text = isString(x.op2) ? x.op2.string.trim() : undefined;
    if (text !== undefined && text.endsWith('?'))
      return ce.error(
        [
          'invalid-parameter-annotation',
          'write `Optional(k, default)` for an optional parameter',
        ],
        x.toString()
      );
    const normalized = normalizeTypedParameter(ce, x);
    // A `where` clause on a PARAMETER annotation is a rank-2 spelling, and
    // stays rejected (G6, §2.2): a type variable enters a literal only
    // through a whole-signature clause.
    const t = functionLiteralParameterType(normalized);
    if (t !== undefined && isPolymorphicType(t))
      return ce.error(TYPE_VARIABLE_INTRODUCTION_MESSAGE, x.toString());
    // A parameter annotation is not the top-level signature of a
    // definition, so a default value of a parameter in it
    // (`Typed(f, "(number, number = 2) -> number")`) would never be used.
    if (t !== undefined && typeHasParameterDefault(t))
      return ce.error(NESTED_DEFAULT_MESSAGE, x.toString());
    // A parameter may not be declared with the marker `missing`: `Missing`
    // is a result only (`declaredTypeNamesMissing()`).
    if (t !== undefined && declaredTypeNamesMissing(t))
      return ce.error(
        ['invalid-type-annotation', DECLARED_MISSING_MESSAGE],
        x.toString()
      );
    // A parameter declared `unknown`, or a transparent alias of it, is a
    // parameter with no declaration (user decision 2026-10-30, recorded
    // with GitHub issue #488). The annotation is removed here, so every
    // later step sees a bare parameter: the body can narrow its type
    // (`t[1]` makes `t` an indexed collection), and a collection argument
    // is bound whole, as for `t`.
    if (isUnknownTypedParameter(normalized)) return x.op1;
    return normalized;
  };

  // The names of every parameter of the literal, read from the operands as
  // written. A default value may not name one of them.
  const writtenParameterNames = new Set<string>();
  for (const x of ops.slice(1)) {
    const target = isFunction(x, 'Optional') ? x.op1 : x;
    for (const name of functionLiteralParameterNames(target))
      writtenParameterNames.add(name);
  }

  // A parameter with a default value, `["Optional", param, default]`.
  // `param` is a symbol or an annotated symbol: a rest parameter or a
  // destructuring pattern cannot have a default. The default operand is
  // canonicalized here, in the scope where the literal is written, and must
  // be a constant that a signature can hold (`literalParameterDefault()`): a
  // number, a string, a boolean, `[]`, `{}`, or a constant symbol
  // (`isConstantSymbolDefault()`: a constant — a library constant or a
  // symbol declared constant — or a symbol that the annotation of the
  // parameter lists, `mode: symbol<Auto> = Auto`), or a top-level constant
  // with a literal value that the program declares later, whose value is
  // the default (`laterLiteralConstantDefault()`). The
  // symbol is checked before the default is canonicalized, so that a
  // refused symbol is not declared. Its
  // check against the parameter type happens after the body is
  // canonicalized, when the type that the body infers for a bare parameter
  // is known.
  const optionalParameter = (x: Expression & FunctionInterface): Expression => {
    // `Optional(k)` with no default would bind `k` to nothing when the
    // argument is left out, which needs rules of its own.
    if (x.nops < 2) return ce.error('missing', x.toString());
    if (x.nops > 2) return ce.error('unexpected-argument', x.ops[2].toString());
    const inner = x.op1;
    let target: Expression;
    if (isSymbol(inner)) target = inner;
    else if (isFunction(inner, 'Typed') && isSymbol(inner.op1)) {
      target = typedParameter(inner);
      if (isFunction(target, 'Error')) return target;
    } else return ce.error('expected-a-symbol', inner.toString());
    // `Nothing` and `Missing` are not values a call can receive in place of
    // an argument: `Nothing` is the value of an empty block, not an argument
    // value, and `Missing` is a result only. A default that names a parameter
    // of this literal is refused (see `writtenParameterNames`).
    const name = sym(x.op2);
    if (name === 'Nothing' || name === 'Missing')
      return ce.error(
        [
          'expected-a-literal-default',
          `\`${name}\` is not a default value; write a constant such as \`0\` or \`[]\`, or define a second function without this parameter`,
        ],
        x.toString()
      );
    if (name !== undefined && writtenParameterNames.has(name))
      return ce.error(
        [
          'expected-a-literal-default',
          'a default value cannot name a parameter',
        ],
        x.toString()
      );
    // A top-level constant with a literal value that the program declares
    // after this statement (user decision D7): the default is its value, so
    // a call made before the `const` statement runs gets it too.
    const later =
      name !== undefined
        ? laterLiteralConstantDefault(
            ce,
            name,
            functionLiteralParameterType(target)
          )
        : undefined;
    if (
      later === undefined &&
      name !== undefined &&
      name !== 'True' &&
      name !== 'False' &&
      !isConstantSymbolDefault(ce, name, functionLiteralParameterType(target))
    )
      return ce.error(
        ['expected-a-literal-default', SYMBOL_DEFAULT_MESSAGE],
        x.toString()
      );
    const defaultOp = later ?? x.op2.canonical;
    if (literalParameterDefault(defaultOp) === undefined)
      return ce.error(
        [
          'expected-a-literal-default',
          isSymbol(defaultOp)
            ? SYMBOL_DEFAULT_MESSAGE
            : 'a default value is a number, a string, a boolean, `[]` or `{}`',
        ],
        x.toString()
      );
    return ce._fn('Optional', [target, defaultOp], { canonical: false });
  };

  let seenOptional = false;
  const params = ops.slice(1).map((x, i) => {
    // The parameters with a default value come after the required ones, and
    // a rest parameter cannot follow one: a call that leaves out an argument
    // would otherwise not know which parameter is left out.
    if (isFunction(x, 'Optional')) {
      seenOptional = true;
      return optionalParameter(x);
    }
    if (seenOptional)
      return ce.error(
        [
          'expected-a-symbol',
          isFunction(x, 'Spread')
            ? 'a function with a rest parameter has no default values: drop the default or the rest parameter'
            : 'a required parameter cannot follow a parameter with a default value',
        ],
        x.toString()
      );
    if (isSymbol(x)) return x;
    // A REST parameter — `["Spread", symbol]`, spelled `(a, ...rest) => …` in
    // Epsil. It binds one name to a `Tuple` of every argument from its own
    // position onwards, so it is only meaningful as the LAST operand of the
    // parameter list: a rest parameter anywhere else would leave the
    // parameters after it with no argument to take. It also has to hold
    // exactly one symbol — there is no name to bind otherwise — and it carries
    // no type annotation (`["Typed", ["Spread", …], …]` reaches the
    // `expected-a-symbol` fallback at the end of this list).
    if (isFunction(x, 'Spread')) {
      if (i !== ops.length - 2)
        return ce.error('unexpected-argument', x.toString());
      if (x.nops !== 1 || !isSymbol(x.op1))
        return ce.error('expected-a-symbol', x.toString());
      return x;
    }
    // A DESTRUCTURING parameter — a raw `["Tuple", …]` pattern, spelled
    // `((p, q)) => …` in Epsil. It counts as one parameter and binds its leaf
    // names; the pattern operand is kept RAW (`isDestructuringParameter`).
    if (isDestructuringParameter(x)) {
      const bad = illFormedPatternLeaf(x);
      if (bad !== undefined) return ce.error('expected-a-symbol', bad);
      return x;
    }
    if (isFunction(x, 'Typed') && isSymbol(x.op1)) return typedParameter(x);
    return ce.error('expected-a-symbol', x.toString());
  });

  // Collect the declared types of annotated parameters so they are visible
  // during body canonicalization (the §6.1 pre-declare mechanism). A
  // destructuring pattern contributes every leaf name it binds — each is an
  // ordinary parameter as far as the body is concerned, and each must shadow a
  // library constant of the same spelling exactly as a named parameter does.
  const shadowNames: string[] = [];
  const shadowTypes = new Map<string, Type>();
  for (const param of params) {
    const names = functionLiteralParameterNames(param);
    if (names.length === 0) continue;
    shadowNames.push(...names);
    const t = functionLiteralParameterType(param);
    if (t !== undefined)
      shadowTypes.set(names[0], broadcastableElement(t) ?? t);
    // A rest parameter has no annotation, but its value is always a `List`
    // of the trailing arguments: its count is data, the property of a
    // collection (`docs/plans/2026-11-29-tuple-as-value.md`, D7). Declare it
    // as `list` in the body. The type `list` does not say that the list is
    // finite, so `Length(rest)` is typed `integer | infinity`; a list type
    // of one dimension (`list<any^?>`) would not hold a rest list whose
    // arguments are lists (`[[1, 2]]` is a matrix).
    else if (isFunction(param, 'Spread')) shadowTypes.set(names[0], 'list');
  }

  // A body-slot return-type ascription `["Typed", body, type]` is normalized
  // per §4.2: the `Typed` wrapper moves INSIDE the Block, wrapping the last
  // statement, so the body slot stays a scoped Block.
  let bodyOp = ops[0];
  let returnTypeOp: Expression | undefined;
  if (isFunction(bodyOp, 'Typed')) {
    returnTypeOp = normalizeTypeOperand(ce, bodyOp.op2);
    // A polytype in the body slot is ALWAYS a full signature (§2.2), and a
    // well-formed one was already recognized — and its quantified parameter
    // positions erased — by the E2 pre-pass above. Anything polymorphic still
    // arriving here is not a single signature (an overload INTERSECTION with a
    // generic arm), which is not a shape a literal can implement.
    if (
      !genericMarker &&
      isString(returnTypeOp) &&
      isPolytypeString(ce, returnTypeOp.string)
    )
      return ce._fn('Function', [
        ce.error(INVALID_SIGNATURE_MARKER_MESSAGE, returnTypeOp.string),
        ...params,
      ]);
    bodyOp = bodyOp.op1;
  }

  // If the body is not scoped, we need to create a new scope
  // and add the parameters to it.
  // `["Function", ["Add", "_", 1], "_"]`
  // becomes `["Function", ["Block", ["Add", "_", 1]], "_"]`
  //
  // The body is canonicalized here. While it is, the parameter names are pushed
  // onto the engine's shadowed-parameter stack so a parameter named like a
  // constant (`i`, `e`, ...) resolves to the parameter, not the constant —
  // `Function(2·i, i)` stays `(i) ↦ 2·i` instead of becoming `(i) ↦ 2i`. The
  // shadowing only blocks the constant substitution; the parameter is still
  // auto-declared as an ordinary local in the body scope, so the closure-capture
  // machinery is unaffected. Annotated parameters additionally carry their
  // declared type so the auto-declaration uses that type (see §6.1).
  // An inferred hint applies to a BARE parameter only: an annotation is the
  // author's contract and is never replaced by an inference.
  const inferredHints =
    options?.inferredParamTypes !== undefined
      ? new Map(
          [...options.inferredParamTypes].filter(
            ([name]) => shadowNames.includes(name) && !shadowTypes.has(name)
          )
        )
      : undefined;
  const declaredHints = declaredSignatureHints(
    options?.declaredParamTypes,
    shadowNames,
    shadowTypes
  );
  ce._pushShadowedParameters(
    shadowNames,
    shadowTypes.size > 0 ? shadowTypes : undefined,
    inferredHints !== undefined && inferredHints.size > 0
      ? inferredHints
      : undefined,
    undefined,
    true,
    options?.liftedBody === true,
    declaredHints,
    options?.argumentSlots === true
  );
  // A rest parameter is a finite `List`: `Count` and `Length` of it are
  // typed `integer` (`markRestParameter()`, D11 of
  // `docs/plans/2026-11-29-tuple-as-value.md`).
  const restNames = params.filter((p) => isFunction(p, 'Spread'));
  if (restNames.length > 0)
    ce._noteRestParameters(
      new Set(restNames.flatMap((p) => functionLiteralParameterNames(p)))
    );
  // A parameter declared with a union type can be narrowed by a type test in
  // the body, when the body never assigns it (`type-test-narrowing.ts`).
  if (
    !bodyOp.isCanonical &&
    [...shadowTypes.values()].some(
      (t) => typeof t === 'object' && t.kind === 'union'
    )
  )
    ce._noteAssignedNames(assignedNamesOf(bodyOp));
  // What a first boxing of the body that is discarded must leave as it was
  // (`typesToBoxAgain()`): the entries of the unit environments and the
  // requirements on the parameters of the enclosing literals.
  const firstBoxing =
    options?.secondBoxing === true || bodyOp.isCanonical
      ? undefined
      : {
          marks: ce._boxingState.journalMarks(),
          restore: ce._saveParameterRequirements(),
        };
  let boxAgain: Map<string, Type> | undefined;
  // Collect the juxtapositions the body reads as multiplication only because
  // their leading symbol has no function definition yet — see
  // `boxed-expression/provisional-application.ts`.
  beginProvisionalCapture();
  let captured: ProvisionalCapture | undefined;
  let block: Expression;
  let shadowedDefs: ReadonlyMap<string, BoxedDefinition> = new Map();
  let record: ParameterRecord | undefined;
  // The body is not in a branch, also when the literal is written in one:
  // a `Declare` at the own level of the body declares a local of the body
  // (`enterLiteralBody()`, `statement-position.ts`).
  enterLiteralBody();
  const build = (): Expression => {
    if (returnTypeOp === undefined) {
      if (isFunction(bodyOp, 'Block')) {
        // The canonical form of the body depends on the parameter frame
        // pushed above, so the read neither takes nor gives the canonical
        // forms of the reads outside this literal
        // (`withSeparateCanonicalReads()`). Otherwise, a raw block met again
        // in the same read (the fold refinement canonicalizes the same raw
        // combiner once per step, with another inferred accumulator type)
        // got the canonical form of the first step.
        let b = withSeparateCanonicalReads(() => bodyOp.canonical);
        // `get canonical` short-circuits on an invalid expression (a `Block`
        // containing an `Error` node) and returns it unbound — and therefore
        // unscoped. Rebuild it from its statements so `Block`
        // canonicalization runs and creates the scope the parameter
        // declarations below rely on. An EMPTY block is canonical and scoped
        // as it is (`canonicalBlock`), so it never reaches this rebuild.
        if (!b.isScoped) b = ce.function('Block', [...bodyOp.ops]);
        return b;
      }
      return ce.function('Block', [bodyOp]);
    }
    // Wrap the body Block's last statement in the return-type ascription.
    const statements: Expression[] = isFunction(bodyOp, 'Block')
      ? [...bodyOp.ops]
      : [bodyOp];
    if (statements.length === 0) statements.push(ce.Nothing);
    const lastIdx = statements.length - 1;
    // The ascription takes the offsets of the statement it wraps: a debugger
    // stops at a statement that carries them.
    const wrapped = statements[lastIdx];
    statements[lastIdx] = ce._fn('Typed', [wrapped, returnTypeOp], {
      canonical: false,
      metadata:
        wrapped.sourceOffsets === undefined
          ? undefined
          : { sourceOffsets: wrapped.sourceOffsets },
    });
    return ce.function('Block', statements);
  };
  try {
    // A second boxing reads none of the canonical forms of the discarded
    // one (`withSeparateCanonicalReads()`).
    block =
      options?.secondBoxing === true
        ? withSeparateCanonicalReads(build)
        : build();
    // Read the bindings the body's bare-parameter references auto-declared
    // (and shared) while the frame is still on the stack — the parameter
    // declarations below adopt them.
    shadowedDefs = ce._currentShadowedParameterDefs();
    record = ce._currentParameterRecord();
    if (firstBoxing !== undefined)
      boxAgain = typesToBoxAgain(params, shadowedDefs, record, block);
  } finally {
    exitLiteralBody();
    captured = endProvisionalCapture(boxAgain === undefined);
    ce._popShadowedParameters();
  }

  // A use changed the type of a bare parameter from a number type to
  // another type: the nodes built before that use read the parameter as a
  // number (`A·B − B·A` cancels to `0`). This boxing is discarded, and the
  // body is boxed once more from its raw operands, each such parameter
  // starting at its final type.
  if (boxAgain !== undefined) {
    ce._boxingState.undoJournalsTo(firstBoxing!.marks);
    firstBoxing!.restore();
    (startingTypes ??= new WeakMap()).set(rawOps[0], boxAgain);
    return canonicalFunctionLiteralArguments(ce, rawOps, {
      ...options,
      inferredParamTypes: new Map([
        ...(options?.inferredParamTypes ?? []),
        ...boxAgain,
      ]),
      secondBoxing: true,
    });
  }

  // The body has no scope when the `canonical` handler of `Block` threw: the
  // engine then logs the exception and boxes the block NON-canonical, with no
  // scope. The literal cannot declare its parameters without that scope, so
  // throw the exception of the handler again: the caller gets the original
  // message, not a failure on the missing scope. Through `ce.box()`, the
  // `Function` operator's own catch then logs that message and boxes the
  // literal non-canonical, as for any other failed `canonical` handler.
  const blockScope = block.isScoped ? block.localScope : undefined;
  if (blockScope === undefined) {
    const failure = canonicalFailureOf(block);
    if (failure !== undefined) throw failure.error;
    throw new Error(
      `The body of the function literal could not be canonicalized: ${block.toString()}`
    );
  }
  // Declare the arguments in the scope of the body of the function, for any
  // parameter that was not already auto-declared during body canonicalization
  // (e.g. a parameter unreferenced in the body). Annotated parameters get
  // their declared type, non-inferred.
  for (const param of params) {
    for (const name of functionLiteralParameterNames(param)) {
      if (blockScope.bindings.has(name)) continue;
      // A destructuring pattern's leaves carry no annotation of their own, so
      // they are always declared with the inferred `unknown` type below.
      const t = isDestructuringParameter(param)
        ? undefined
        : functionLiteralParameterType(param);
      // A parameter whose first reference sat in a NESTED Block scope (an `if`
      // branch, a loop body, the body of a nested function literal)
      // auto-declared its shared binding there, not here. Adopt that binding as
      // the parameter's: it is the one every body occurrence resolves to, and
      // the one that carries the type evidence inference wrote (e.g. `cs[j]` ⇒
      // `cs: indexed_collection`). Declaring a fresh binding instead severs the
      // signature from the body's evidence, and — for a parameter named after
      // a library constant — the parameter-repair rewrite below re-boxes the
      // body occurrences, which turns a nested `i` back into the imaginary
      // unit.
      // An ANNOTATED parameter's shared binding already carries the declared
      // type: the first reference creates it with that type, non-inferred (see
      // the annotated branch of the shadowed-parameter resolution in
      // `engine-expression-entrypoints.ts`).
      const shared = shadowedDefs.get(name);
      if (shared !== undefined) blockScope.bindings.set(name, shared);
      else if (t !== undefined)
        ce.declare(name, { inferred: false, type: t }, blockScope);
      else
        ce.declare(
          name,
          { inferred: true, type: inferredHints?.get(name) ?? 'unknown' },
          blockScope
        );
    }
  }

  // Re-bind parameter occurrences that were canonicalized OUTSIDE this Block.
  //
  // Canonicalizing an already-canonical body is a no-op, so a body that was
  // bound before the literal was built keeps those bindings — and its
  // parameter occurrences then denote whatever the enclosing scope had, not
  // this literal's parameters. The shorthand route does exactly that: `Pipe`
  // is lazy and takes `.canonical` of its right operand, so `x |> Map(f, _)`
  // binds `_1` in the CALLER's scope before `Map(f, _1)` is wrapped into
  // `(_1) ↦ Map(f, _1)`. The parameter then looks like a free variable, and
  // anything keyed on binding — the post-evaluation substitution in
  // `makeLambda`, symbol equality — cannot see it is the parameter.
  //
  // Rebinding is scoped to the names this literal binds, so nothing else in
  // the body moves.
  // Record the binding of each parameter as a parameter binding
  // (`markFunctionLiteralParameter()`): a call of a parameter named `Return`
  // is then not read as the `Return` statement.
  const parameterDefs = new Set<BoxedValueDefinition>();
  const parameterBindings = new Map<BoxedValueDefinition, BoxedDefinition>();
  for (const param of params)
    for (const name of functionLiteralParameterNames(param)) {
      const binding = blockScope.bindings.get(name);
      if (binding !== undefined && 'value' in binding) {
        markFunctionLiteralParameter(ce, binding.value);
        markListReceivingParameter(
          binding.value,
          options?.liftedBody === true,
          shadowTypes.get(name) ?? declaredHints?.get(name),
          shadowTypes.get(name)
        );
        parameterDefs.add(binding.value);
        parameterBindings.set(binding.value, binding);
      }
    }
  // The default value of a parameter must fit the parameter type: the
  // annotation, or, for a bare parameter, the type that the body's uses
  // inferred (`(x, k = "a") => x * k` is refused, because `Multiply` needs a
  // number). A default that does not fit makes the parameter the error
  // `incompatible-type`, as an argument of the wrong type is.
  params.forEach((param, i) => {
    const defaultOp = optionalParameterDefault(param);
    if (defaultOp === undefined) return;
    const d = literalParameterDefault(defaultOp);
    if (d === undefined) return;
    const name = functionLiteralParameterName(param);
    const binding = blockScope.bindings.get(name);
    const type =
      functionLiteralParameterType(param) ??
      (binding !== undefined && 'value' in binding
        ? (record?.requirements.get(binding.value)?.type.type ??
          binding.value.type.type)
        : undefined);
    if (type === undefined) return;
    // A symbol that the annotation lists (`mode: symbol<Auto> = Auto`) fits
    // it: it was checked before the default was canonicalized.
    if (d.kind === 'symbol' && literalSymbolNames(type).includes(d.name))
      return;
    // A constant whose type is `unknown` until its value is computed (`const
    // c = f(1)`, checked before the program runs) may fit: the call that
    // the default completes checks it, as it checks the same argument
    // written out.
    if (d.kind === 'symbol' && defaultOp.type.isUnknown) return;
    if (!defaultOp.type.matches(type))
      params[i] = ce.typeError(type, defaultOp.type, defaultOp);
  });
  // The rebinding of the body is a step of the boxing of the literal: a use
  // of a parameter that it boxes records its requirement as a use of the
  // body did.
  // The frame of a function literal always has a record
  // (`_pushShadowedParameters()`).
  console.assert(record !== undefined, 'A function literal has a record');
  const closing = record!;
  for (const param of params) {
    if (functionLiteralParameterType(param) !== undefined) continue;
    for (const name of functionLiteralParameterNames(param)) {
      const binding = blockScope.bindings.get(name);
      if (!binding || !('value' in binding) || !isAssignedLocal(binding.value))
        continue;
      const value = binding.value;
      // A use describes the incoming argument, not every later value of a
      // written parameter. Without assignment inference its contract is unknown.
      value._setType(() => ce.type('unknown'));
      value._fixedInitializationType = true;
      value.inferredType = false;
      // The value of the parameter after the assignment can be a list, so
      // an operator that maps over lists reads it as a possible collection
      // (`isTopTypedBlockLocal`, `collection-utils.ts`).
      markAssignedParameter(value);
      closing.requirements.delete(value);
      ce._noteStateEvent({
        kind: 'inference',
        valueType: true,
        widening: true,
      });
    }
  }
  block = ce._withClosingLiteral(parameterDefs, closing, () =>
    rebindParameters(block, params)
  );

  // The boxing of the literal is complete: what the uses of each parameter
  // required is written on its definition, once (decision D18 of
  // `docs/plans/2026-11-11-bound-once-spec.md`). The definitions were made
  // by this boxing and belong to the literal, so the write has no rollback
  // record; one state event follows it (below). The cause of the use that last changed
  // the requirement is the provenance of the type (`_typeProvenance`), as
  // for an inference written on a definition.
  let typeChanged = false;
  let allCreated = true;
  let widening = false;
  let allScratch = true;
  for (const [value, { type, cause }] of closing.requirements) {
    // A definition that already has the type (the body of a literal boxed
    // again, which keeps its scope) is not written: the write would replace
    // its `BoxedType` and move its `_writeVersion`, which the memos of the
    // elements of a lazy collection read (`collection-element-memo.ts`).
    if (value._fixedInitializationType) continue;
    const current = value.type;
    if (
      current.type === type.type ||
      (typeof current.type === 'object' &&
        typeof type.type === 'object' &&
        current.toString() === type.toString() &&
        isSubtype(current.type, type.type) &&
        isSubtype(type.type, current.type))
    )
      continue;
    if (!isSubtype(type.type, current.type)) widening = true;
    value._setType(() => type);
    value.inferredType = true;
    typeChanged = true;
    if (!closing.created.has(value)) allCreated = false;
    if (!isScratchBinding(ce, parameterBindings.get(value) ?? value))
      allScratch = false;
    if (cause !== undefined) {
      cause.expr ??= ce._fn(
        cause.operator,
        cause.ops.map((o: ExpressionInput) => ce.expr(o, { form: 'raw' })),
        { canonical: false }
      );
      recordTypeProvenance(value, {
        type,
        kind: 'inferred',
        axis: 'type',
        cause: cause.expr,
      });
    }
  }
  // One state event for the literal when a write changed a type: a type
  // cached on another node during the boxing (the recursive call of a
  // function whose signature is derived from a copy of the literal) can
  // depend on the type of a parameter before the literal is complete, and
  // its cache is keyed on the versions that the event advances. Cache keys
  // that hold the definitions they read (decision D17 of
  // `docs/plans/2026-11-11-bound-once-spec.md`) would remove this event.
  // A narrowing made when no evaluation that keeps its result in the memo
  // of shared evaluations started since the boxing started does not advance
  // the evaluation version (`parameter`, `noteStateEvent`): no result of
  // the memo can have read the types of these parameters.
  if (typeChanged)
    ce._noteStateEvent({
      kind: 'inference',
      valueType: true,
      widening,
      ...(allScratch ? { scratch: true } : {}),
      ...(!widening &&
      allCreated &&
      sharedEvaluationStarts() === closing.memoStarts
        ? { parameter: true }
        : {}),
    });
  const literal = ce._fn('Function', [
    block,
    ...bindParameterOperands(ce, block, params),
  ]);

  // Resolve the annotations NOW, while the scope that declares any
  // user-declared type name they use is still current: the literal can escape
  // it (assigned outward, returned, stored in a collection) and its type
  // operands are TEXT, which no longer resolves from where a later reader
  // stands. See `RESOLVED_TYPE_OPERANDS` (`function-literal.ts`).
  resolveFunctionLiteralTypes(literal);

  // Record the occurrences of the body that read a symbol from outside the
  // literal (`markFunctionLiteralCaptures()`): when the body is evaluated
  // they read the value that the symbol has at that time, so their type now
  // does not bound the value that a call reads.
  if (isFunction(literal)) markFunctionLiteralCaptures(literal.ops[0]);

  // Definition order must not change semantics. If the body froze a
  // juxtaposition as multiplication only because its leading symbol had no
  // function definition at this moment, keep the RAW operands so the literal
  // can be re-derived when that symbol gains one
  // (`repairProvisionalDependents`).
  // The literal may also be a RE-canonicalization of one already built (the
  // `Function` operator's canonical handler runs a second time, on the
  // literal's own operands): its body is then the very `Block` recorded the
  // first time round, and the raw operands to re-derive from are the ones
  // recorded with it.
  // A juxtaposition read as a product because its leading symbol holds a
  // value (`captured.follows`) is kept the same way: a later definition of
  // that symbol as a function makes it an application.
  const provisional =
    captured?.heads !== undefined || captured?.follows !== undefined
      ? {
          ops,
          heads: captured.heads ?? new Set<string>(),
          ...(captured.follows !== undefined
            ? { follows: captured.follows }
            : {}),
          scope: ce.context.lexicalScope,
          reads: valueReadsOf(ce, ops),
        }
      : provisionalLiteral(ops[0]);

  if (provisional !== undefined) {
    setProvisionalLiteral(literal, provisional);
    setProvisionalLiteral(block, provisional);
  }

  return literal;
}

/** While a literal is boxed (the outermost one makes it): for the raw body
 * operand of a literal whose first boxing was discarded, the types its
 * parameters start at in a second boxing (`typesToBoxAgain()`). */
let startingTypes: WeakMap<object, ReadonlyMap<string, Type>> | undefined;

/** True while a literal is boxed. The map `startingTypes` is made at the
 * first discarded boxing, which few literals have, not at each literal. */
let literalBoxingActive = false;

/**
 * The bare parameters of a literal (no annotation, not a rest or
 * destructuring parameter) that the first boxing of its body must box again,
 * with the type each starts at in the second boxing, and `undefined` when
 * there is none. Such a parameter is one of:
 *
 * - a parameter whose recorded type was a number type at a use
 *   (`ParameterRequirement.numeric`) and is another type at the end;
 * - a parameter that no use proved scalar, whose type at the end can hold a
 *   matrix (`declaredTypeMayHoldMatrix()`), in a body that has a product. A
 *   product built before the use that gave that type read the parameter as
 *   a number and was sorted: in `(Transpose(a)·Transpose(b) − Transpose(b)·
 *   Transpose(a), Determinant(a), Determinant(b))` the two products became
 *   the same, and the commutator `0`. The body is boxed again also when the
 *   use came first and no product was sorted: the second boxing gives the
 *   same value.
 */
function typesToBoxAgain(
  params: ReadonlyArray<Expression>,
  defs: ReadonlyMap<string, BoxedDefinition>,
  record: ParameterRecord | undefined,
  body: Expression
): Map<string, Type> | undefined {
  let result: Map<string, Type> | undefined;
  let bodyHasProduct: boolean | undefined;
  for (const param of params) {
    const target = optionalParameterTarget(param);
    if (!isSymbol(target)) continue;
    const def = defs.get(target.symbol);
    if (def === undefined || !('value' in def)) continue;
    const requirement = record?.requirements.get(def.value);
    if (requirement === undefined) continue;
    const t = requirement.type.type;
    if (t === 'never' || isSubtype(t, 'number')) continue;
    if (
      requirement.numeric !== true &&
      (requirement.numeric === false ||
        !declaredTypeMayHoldMatrix(t) ||
        !(bodyHasProduct ??= hasProduct(body)))
    )
      continue;
    (result ??= new Map()).set(target.symbol, t);
  }
  return result;
}

/** Does `x` have a `Multiply`, `Divide` or `Power` node: an operation whose
 * canonical form depends on whether its operands can be matrices? A node
 * that `x` shares in several places is read once. */
function hasProduct(x: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (!isFunction(e) || seen.has(e)) return false;
    seen.add(e);
    if (
      e.operator === 'Multiply' ||
      e.operator === 'Divide' ||
      e.operator === 'Power'
    )
      return true;
    return e.ops.some(visit);
  };
  return visit(x);
}

/**
 * The first leaf of a destructuring parameter pattern that is not a binding
 * position, rendered for a diagnostic, or `undefined` when the pattern is
 * well formed.
 *
 * A pattern in PARAMETER position is a BINDING pattern, not a `match` pattern:
 * its leaves are names (`_` discards a position) and nested patterns. A literal
 * or an expression leaf — `((1, q)) => …` — has nothing to bind, so it is
 * rejected rather than read as a value to match against.
 */
function illFormedPatternLeaf(pattern: Expression): string | undefined {
  if (!isFunction(pattern, 'Tuple')) return undefined;
  for (const el of pattern.ops) {
    if (isFunction(el, 'Tuple')) {
      const bad = illFormedPatternLeaf(el);
      if (bad !== undefined) return bad;
      continue;
    }
    if (!isSymbol(el)) return el.toString();
  }
  return undefined;
}

/**
 * Make each PARAMETER OPERAND denote the binding the body `Block` declares for
 * it — step 5 of the binder discipline
 * (`docs/SCOPING-MODEL.md`), for the one binder
 * that is not definition-driven.
 *
 * What arrived there differed by route, exactly as it did for `Series` and
 * `Integrate` before their migration: the parse and `ce.box` routes leave the
 * parameter RAW (a symbol with no definition), while
 * `ce.function('Function', [body, ce.symbol('x')])` hands over a symbol
 * carrying the CALLER's binding — a binding that has nothing to do with this
 * literal and, for a caller-assigned `x`, holds a value.
 *
 * Afterwards the literal has exactly ONE binding for the parameter, referenced
 * from both the parameter operand and the body's occurrences. That is what
 * makes the "two live bindings at once" state (`Limit`'s migration attempt,
 * §Stages 5–8 round) detectable rather than silent: a second binder declaring
 * the parameter in ITS scope would show up here as a parameter operand that no
 * longer matches the body.
 */
function bindParameterOperands(
  ce: ComputeEngine,
  block: Expression,
  params: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  const scope = block.localScope;
  if (!scope) return params;
  const bindLeaf = (leaf: Expression): Expression => {
    if (isFunction(leaf, 'Tuple'))
      return ce._fn('Tuple', leaf.ops.map(bindLeaf), { canonical: false });
    const name = sym(leaf);
    if (name === undefined || name === '_') return leaf;
    return ce._bindingSymbol(name, scope) ?? leaf;
  };
  const bindParam = (param: Expression): Expression => {
    // A parameter with a default value binds through the parameter inside
    // its `Optional` wrapper; the default operand is not a parameter, and
    // keeps the binding of the scope where the literal is written.
    if (isFunction(param, 'Optional')) {
      const inner = bindParam(param.op1);
      return inner === param.op1
        ? param
        : ce._fn('Optional', [inner, param.op2], { canonical: false });
    }
    // A destructuring pattern binds through its LEAVES: each is pointed at the
    // Block's own binding, the same repair the named-parameter branch below
    // makes, so `staticParameterBinding` can read a leaf's definition straight
    // off the operand.
    if (isDestructuringParameter(param)) return bindLeaf(param);
    const name = functionLiteralParameterName(param);
    if (!name) return param;
    // Inline value-def check (`isValueDef` lives in `utils.ts`, which this
    // module cannot import).
    const binding = scope.bindings.get(name);
    if (binding === undefined || !('value' in binding)) return param;
    const def = (binding as { value: BoxedValueDefinition }).value;
    // A REST parameter's name lives on the symbol INSIDE its `Spread` wrapper,
    // exactly as an annotated parameter's lives inside its `Typed` wrapper, so
    // both read and rebuild that inner operand rather than the wrapper.
    const restSym = restParameterSymbol(param);
    const site = restSym ?? (isFunction(param, 'Typed') ? param.op1 : param);
    if (
      (site as { valueDefinition?: BoxedValueDefinition }).valueDefinition ===
      def
    )
      return param;
    // Built on the Block's OWN binding rather than by name: `ce.symbol()` would
    // short-circuit to the interned constant for a parameter named after one
    // (`Pi`, `e`, `i`, ...) and hand back something that is not this
    // parameter at all.
    const bound = ce._bindingSymbol(name, scope);
    if (bound === undefined) return param;
    if (restSym !== undefined)
      return ce._fn('Spread', [bound], { canonical: false });
    if (!isFunction(param, 'Typed')) return bound;
    return ce._fn('Typed', [bound, param.op2], { canonical: false });
  };
  return params.map(bindParam);
}

/** Point every occurrence of this literal's parameter names at the binding the
 * body Block declares for them. See the call site for why an already-canonical
 * body can arrive bound elsewhere.
 *
 * EVERY parameter, named as well as anonymous. The invariant is that a
 * parameter occurrence in the body denotes THIS literal's parameter — and
 * nothing else about the body moves, because only the names this literal binds
 * are targets and only occurrences that resolve elsewhere are touched.
 *
 * This used to be restricted to the anonymous placeholders (`_`, `_1`, …)
 * produced by the shorthand/pipe desugaring, because widening it broke three
 * things. All three were the same latent defect rather than a reason to keep
 * the restriction, and are fixed: `Integrate` handed the antiderivative
 * machinery a body still bound to the literal's Block while that machinery
 * minted the integration variable in the caller's scope (`liftIntegrand`,
 * `library/calculus.ts`), and a BINDING SITE held raw by a lazy operator must
 * not be canonicalized (the raw-occurrence rule of `rebindToBindings`).
 *
 * The walk itself is `rebindToBindings` (`binders.ts`), shared with the binder
 * mechanism's post-phase: this is the same repair, for the one binder that is
 * not definition-driven. */
function rebindParameters(
  block: Expression,
  params: ReadonlyArray<Expression>
): Expression {
  const scope = block.localScope;
  if (!scope) return block;

  const names: string[] = [];
  for (const param of params) {
    for (const name of functionLiteralParameterNames(param)) {
      if (names.includes(name)) continue;
      // Inline value-def check (`isValueDef` lives in `utils.ts`, which this
      // module cannot import).
      const binding = scope.bindings.get(name);
      if (binding !== undefined && 'value' in binding) names.push(name);
    }
  }
  if (names.length === 0) return block;

  // The replacement symbols are built on the Block's OWN bindings
  // (`_bindingSymbol`), not resolved by name: `ce.symbol()` binds against the
  // current lexical scope — the enclosing one — and, for a parameter named
  // after a library constant, short-circuits to the constant even inside the
  // Block's scope. The rewrite itself still runs in that scope, so a node it
  // rebuilds canonicalizes where its operands are bound. `skipRootBinds`: the
  // Block's own bindings ARE the rebind targets, so the root must not shadow
  // them; a nested binder that re-binds one of these names owns its
  // occurrences (`shadowed`).
  const ce = block.engine;
  const targets = new Map<string, Expression>();
  for (const name of names) {
    const bound = ce._bindingSymbol(name, scope);
    if (bound !== undefined) targets.set(name, bound);
  }
  return ce._inScope(scope, () =>
    rebindToBindings(block, scope, targets, { skipRootBinds: true })
  );
}

/**
 * The full signature a `Function` literal's body-slot marker declares
 * (`["Function", ["Typed", body, "'(x: T) -> T where T'"], "x"]`, or the
 * ground `"'(x: number) -> number'"`), or `undefined` when the body slot
 * carries no such marker.
 *
 * The decomposition predicate of `functionLiteralDeclaredSignature`, read
 * BEFORE canonicalization: an UNGROUPED signature spelling is the literal's own
 * contract; a grouped one (`"'((number) -> number)'"`) is an ordinary
 * return-type ascription and never reaches the well-formedness check below.
 *
 * Deliberately narrower than `isPolytypeString`: only a single SIGNATURE is a
 * shape a literal can implement. An overload intersection with a generic arm
 * parses as a polytype too, and is left for the return-slot rejection.
 */
function bodySlotSignature(
  ce: ComputeEngine,
  body: Expression | undefined
):
  | { sig?: FunctionSignature; operand?: Expression; error?: Expression }
  | undefined {
  // Both marker shapes `functionLiteralReturnMarker` reads: the authoring form
  // `["Typed", body, sig]` in the body slot, and the CANONICAL form, where the
  // marker has moved INSIDE the Block and wraps its last statement. A
  // hand-authored canonical-form literal reaches this route too, and the reader
  // downstream (`functionLiteralDeclaredSignature`) recognizes it as the
  // contract — so it must take the same well-formedness and erasure pass.
  const marker = isFunction(body, 'Block') ? body.ops[body.nops - 1] : body;
  if (!isFunction(marker, 'Typed')) return undefined;
  const op = marker.op2;
  if (op === undefined) return undefined;
  const s = isString(op) ? op.string : sym(op);
  // `->` is a necessary condition for a signature spelling: the cheap gate that
  // keeps an ordinary `-> real` ascription off the resolver-parse path.
  if (s === undefined || !s.includes('->')) return undefined;
  if (isGroupedTypeText(s)) return undefined;
  let t: Type;
  try {
    // An operand that was resolved where it was written keeps that type
    // (`resolvedTypeOperand()`); otherwise the text is parsed here.
    t = parseTypeOperand(op) ?? parseType(s, ce._typeResolver);
  } catch (e) {
    // The text IS signature-shaped (ungrouped, with an arrow), so the failure
    // is the author's contract not parsing — not "this is not a marker".
    // Swallowing it here dropped the whole ascription silently (an Epsil
    // `function f<U>(x: U) -> tr<U, U>` typed as `(unknown) -> unknown`).
    return { error: signatureStringError(ce, s, e) };
  }
  if (typeof t === 'string' || t.kind !== 'signature') return undefined;
  // A parameter of the signature may not name the marker `missing`
  // (`declaredTypeNamesMissing()`).
  if (declaredTypeNamesMissing(t))
    return {
      error: ce.error(
        ['invalid-type-annotation', DECLARED_MISSING_MESSAGE],
        `"${s}"`
      ),
    };
  return { sig: t, operand: op };
}

/**
 * The return ascription of a literal that is rebuilt from the body of
 * another one with only the parameters at the positions `kept`: the residual
 * of a partial application, or the literal that is left when the arguments
 * of the `bind` parameters are put in the body. `statement` is the last
 * statement of the body of the original literal, and `restIndex` is the
 * position of its rest parameter, or `-1`.
 *
 * A whole-signature marker states one argument per fixed parameter and a
 * variadic argument for the rest parameter (§2.3), so the marker of the new
 * literal keeps the arguments at the positions `kept` only, with the effects
 * and the result of the original marker. Another ascription (`-> real`) is
 * kept as it is. `undefined` when the statement has no ascription.
 */
function ascriptionForParameters(
  ce: ComputeEngine,
  statement: Expression,
  kept: ReadonlyArray<number>,
  restIndex: number
): Expression | undefined {
  if (!isFunction(statement, 'Typed')) return undefined;
  const marker = bodySlotSignature(ce, statement);
  if (marker?.sig === undefined) return statement.op2;
  const sig = marker.sig;
  const args = sig.args ?? [];
  const optArgs = sig.optArgs ?? [];
  const keptArgs = kept.filter((i) => i < args.length).map((i) => args[i]);
  const keptOptArgs = kept
    .filter((i) => i >= args.length && i < args.length + optArgs.length)
    .map((i) => optArgs[i - args.length]);
  const keepsRest = restIndex >= 0 && kept.includes(restIndex);
  const { args: _a, optArgs: _o, variadicArg, variadicMin, ...rest } = sig;
  const newSig: FunctionSignature = {
    ...rest,
    ...(keptArgs.length > 0 ? { args: keptArgs } : {}),
    ...(keptOptArgs.length > 0 ? { optArgs: keptOptArgs } : {}),
    ...(keepsRest && variadicArg !== undefined ? { variadicArg } : {}),
    ...(keepsRest && variadicMin !== undefined ? { variadicMin } : {}),
  };
  return resolvedTypeOperand(ce, typeToString(newSig), newSig);
}

/**
 * The body `block` of a literal with `ascription` as the type operand of its
 * last statement, when that statement is a `Typed` with another operand
 * (`ascriptionForParameters()`). The new block keeps the scope of `block`.
 */
function withAscription(
  block: Expression,
  ascription: Expression | undefined
): Expression {
  if (ascription === undefined || !isFunction(block, 'Block')) return block;
  const last = block.ops[block.nops - 1];
  if (!isFunction(last, 'Typed') || last.op2.isSame(ascription)) return block;
  const ce = block.engine;
  // Each new node keeps the form of the node it replaces: a body that holds
  // an error is structural, not canonical (`rewriteWithBinders()`).
  const rebuild = (
    node: Expression,
    ops: ReadonlyArray<Expression>,
    scope?: Scope
  ): Expression => {
    const metadata =
      node.sourceOffsets === undefined
        ? undefined
        : { sourceOffsets: node.sourceOffsets };
    return node.isCanonical
      ? ce._fn(node.operator, ops, { scope, metadata })
      : ce.function(node.operator, ops, {
          form: 'structural',
          scope,
          metadata,
        });
  };
  const statement = rebuild(last, [last.op1, ascription]);
  return rebuild(
    block,
    [...block.ops.slice(0, -1), statement],
    block.localScope
  );
}

/**
 * The error expression for a signature-string annotation — the E1 sugar's
 * parameter-slot string or the E2 body-slot marker — that is signature-shaped
 * but does not parse as a type. A Document row also uses it for a stated
 * formal type that does not parse.
 *
 * A structured `TypeVariableError` code (`generic-alias-arity`,
 * `variance-violation`, …) becomes the error's own code, so the real cause
 * survives; anything else the type parser rejects is reported as
 * `invalid-type-annotation` carrying the type parser's message. The code is
 * also the head of a `TypeVariableError`'s message, so it is stripped from the
 * detail rather than repeated.
 */
export function signatureStringError(
  ce: ComputeEngine,
  signature: string,
  e: unknown
): Expression {
  const err = e as { code?: string; rawMessage?: string };
  let detail = err.rawMessage ?? (e instanceof Error ? e.message : String(e));
  if (err.code !== undefined && detail.startsWith(`${err.code}: `))
    detail = detail.slice(err.code.length + 2);
  return ce.error(
    [err.code ?? 'invalid-type-annotation', detail],
    `"${signature}"`
  );
}

/**
 * The E2 pre-pass (generic-literals design §2.3): validate a full-signature
 * marker in the body slot and ERASE the parameter annotations it quantifies.
 *
 * Returns `undefined` when there is no such marker (the overwhelmingly common
 * case — one `isFunction(_, 'Typed')` test), `{ error }` when the marker is not
 * well-formed, and `{ ops, generic }` with the erased operands otherwise.
 *
 * A GROUND marker (`"'(x: number) -> number'"`) takes the well-formedness half
 * only — it quantifies nothing, so there is nothing to erase. It is checked
 * because it is a contract of record just as a quantified one is (ruled
 * 2026-08-04): an arity mismatch means the author wrote a signature that the
 * literal cannot implement, and the "returns a function" reading has its own
 * spelling (a GROUPED marker), which never reaches here.
 *
 * **Well-formedness.** The marker is the literal's contract of record, not a
 * cosmetic mirror, so its shape is checked: a signature with exactly as many
 * arguments as the literal has parameters, whose optional arguments are the
 * parameters with a default value (each with the literal's default), and
 * with a variadic argument only for a rest parameter. **Positional mapping is authoritative** — the marker's argument
 * NAMES are cosmetic, the literal's operand names stay the names of record
 * (the `docs/EFFECTS-MODEL.md` mirror rule).
 *
 * **Erasure (G1).** A parameter whose marker argument type mentions a
 * quantified variable loses its own `Typed` annotation and becomes a bare
 * symbol, so the body canonicalizes exactly as an untyped literal's does and no
 * type variable ever becomes the type of a symbol (the §4.2 ground invariant).
 * A GROUND annotation at a ground marker position is kept and enforced as
 * usual; a ground annotation at a quantified position is dropped in favour of
 * the marker (single source of truth) — but only once it is known to COVER the
 * variable's bound (§2.4 rule 4). The declaration boundary cannot answer that
 * question on this route: it reads the literal's parameters AFTER erasure, by
 * which point a contradicting annotation no longer exists.
 */
function eraseGenericParameters(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
):
  | { ops?: ReadonlyArray<Expression>; error?: Expression; generic?: boolean }
  | undefined {
  const marker = bodySlotSignature(ce, ops[0]);
  if (marker === undefined) return undefined;

  const params = ops.slice(1);
  if (marker.error !== undefined)
    return { error: ce._fn('Function', [marker.error, ...params]) };
  const sig = marker.sig!;

  const args = sig.args ?? [];
  // A REST parameter is the one variadic shape a marker may state, and it MUST
  // state it: the marker mirrors the parameter list, so `(a, ...rest) => …`
  // carries `(…, any*) -> R` with one positional entry per FIXED parameter and
  // the variadic tail standing for the rest parameter. Without this the Epsil
  // lowering of `function h<T>(x: T, ...rest) -> T { … }` either had to spell
  // the rest parameter as an ordinary slot — which typed `h` as fixed-arity
  // binary, so `h(1)` reported a missing argument and `h(1, 2, 3)` an
  // unexpected one — or be rejected here as ill-formed.
  const restAt = restParameterIndex(params);
  const fixedCount = restAt < 0 ? params.length : restAt;
  const markerIsVariadic = sig.variadicArg !== undefined;
  const literalIsVariadic = restAt >= 0;
  // An optional argument of the marker states a parameter with a default
  // value (`(x: T, k: number = 2) -> T where T`). Each one must have a
  // default, and the parameter of the literal at the same position must be
  // an `Optional` parameter with the same default. A required argument of
  // the marker matches a parameter without a default, or a parameter with
  // a default: the Epsil lowering of `function g<T>(x: T, k: number = 2)`
  // writes the marker `(x: T, k: number) -> T where T`, and the default is
  // carried into the marker below. A literal default that is not a valid
  // default value is reported by the parameter check that follows this
  // pre-pass.
  const optArgs = sig.optArgs ?? [];
  const slots = [...args, ...optArgs];
  const optionalMatches = optArgs.every((a, j) => {
    const op = optionalParameterDefault(params[args.length + j]);
    if (a.default === undefined || op === undefined) return false;
    const d = uncanonicalParameterDefault(op);
    return d === undefined || sameParameterDefault(d, a.default);
  });
  if (
    !optionalMatches ||
    requiredParameterCount(params) > args.length ||
    markerIsVariadic !== literalIsVariadic ||
    slots.length !== fixedCount
  )
    return {
      error: ce._fn('Function', [
        ce.error(INVALID_SIGNATURE_MARKER_MESSAGE, typeToString(sig)),
        ...params,
      ]),
    };

  // The defaults of the marker are those of its optional arguments; a
  // default in a deeper position (a parameter of a parameter's type) is
  // refused as in any other signature that is not top-level.
  if (
    slots.some((a) => typeHasParameterDefault(a.type)) ||
    (sig.variadicArg !== undefined &&
      typeHasParameterDefault(sig.variadicArg.type)) ||
    typeHasParameterDefault(sig.result) ||
    (sig.typeParams?.some((p) => typeHasParameterDefault(p.bound)) ?? false)
  )
    return {
      error: ce._fn('Function', [
        ce.error(NESTED_DEFAULT_MESSAGE, typeToString(sig)),
        ...params,
      ]),
    };

  // The marker becomes the declared signature of the literal, so a
  // parameter with a default that the marker lists as a required argument
  // would lose its default. Such an argument becomes an optional argument
  // with the literal's default, and the marker is written again.
  //
  // The new marker keeps the argument names of the marker, as a marker that
  // already lists its defaults does, so a named call uses the same names
  // whichever way the marker is written. One exception: a default can be a
  // symbol, and a signature refuses a default that names one of its own
  // arguments (`(a: T, d: number = d)` does not parse). An argument whose
  // name is the name of a symbol default takes the name of the literal's
  // parameter at its position (`(a: T, d: number) -> T` on the parameters
  // `x, Optional(k, d)` becomes `(a: T, k: number = d) -> T`). When that
  // parameter has no single name (a wildcard `_` or `_1`, or a destructuring
  // pattern), or when its name is already the name of another argument, the
  // argument has no name.
  //
  // When a default is a symbol that names a parameter of the literal
  // (`x, Optional(k, x)`), the marker is not written again: the parameter
  // check that follows reports that default as the only error.
  let body = ops[0];
  let markerOperand: Expression | undefined;
  const required = requiredParameterCount(params);
  const literalNames = new Set<string>();
  for (const p of params)
    for (const name of functionLiteralParameterNames(
      optionalParameterTarget(p)
    ))
      literalNames.add(name);
  if (required < args.length) {
    const promoted = args.slice(required).map((a, i) => {
      const op = optionalParameterDefault(params[required + i]);
      const d = op === undefined ? undefined : uncanonicalParameterDefault(op);
      return d === undefined ? undefined : { ...a, default: d };
    });
    const symbolDefaults = new Set<string>();
    for (const a of [...promoted, ...optArgs])
      if (a?.default?.kind === 'symbol') symbolDefaults.add(a.default.name);
    if (
      promoted.every((a) => a !== undefined) &&
      ![...symbolDefaults].some((name) => literalNames.has(name))
    ) {
      const keptNames = new Set<string>();
      for (const a of [...slots, sig.variadicArg])
        if (a?.name !== undefined && !symbolDefaults.has(a.name))
          keptNames.add(a.name);
      const named = (a: NamedElement, i: number): NamedElement => {
        if (a.name === undefined || !symbolDefaults.has(a.name)) return a;
        const name = functionLiteralParameterName(params[i]);
        if (name === '' || /^_\d*$/.test(name) || keptNames.has(name))
          return { type: a.type, ...(a.default ? { default: a.default } : {}) };
        return { ...a, name };
      };
      const newSig: FunctionSignature = {
        ...sig,
        args: args.slice(0, required).map((a, i) => named(a, i)),
        optArgs: [...promoted, ...optArgs].map((a, i) =>
          named(a, required + i)
        ),
      };
      if (sig.variadicArg !== undefined)
        newSig.variadicArg = named(sig.variadicArg, restAt);
      if (required === 0) delete newSig.args;
      markerOperand = resolvedTypeOperand(ce, typeToString(newSig), newSig);
    }
  }

  // The marker is well-formed: the `Typed` operator accepts the defaults of
  // its parameters, in both marker shapes (the canonical shape is a `Typed`
  // statement inside the body Block, canonicalized with that Block). The
  // operand that is marked is always a new string written into the body: an
  // operand that the author holds could be used again in another `Typed`,
  // which must still refuse a default.
  if (markerOperand === undefined && marker.operand !== undefined) {
    const text = isString(marker.operand)
      ? marker.operand.string
      : sym(marker.operand);
    if (text !== undefined && text.includes('='))
      markerOperand = ce.string(text);
  }
  if (markerOperand !== undefined) {
    body = replaceSignatureMarkerOperand(ce, body, markerOperand);
    markSignatureMarkerOperand(markerOperand);
  }

  // A GROUND marker quantifies nothing: the well-formedness check above is the
  // whole pre-pass for it, and every parameter annotation stays.
  if (!isPolymorphicType(sig))
    return { ops: body === ops[0] ? ops : [body, ...params], generic: false };

  // §2.4 rule 4 (CONTRAVARIANT): a ground annotation at a quantified position
  // must accept every instantiation the clause admits — `bound <: annotation`.
  // `substituteDeclaredBounds` leaves an UNBOUNDED variable alone; its
  // kind-level reading is `any`, so supply that bound explicitly (as
  // `acceptsGenericFunctionLiteral` does at the declaration boundary).
  const bounded = (sig.typeParams ?? []).map((p) =>
    p.bound === undefined ? { ...p, bound: 'any' as Type } : p
  );

  let erased = false;
  let coverageError: Expression | undefined;
  const newParams = params.map((p, i) => {
    // A parameter with a default value is read inside its `Optional`
    // wrapper. Its default is checked against the parameter's type, and the
    // type of a quantified position is known only at a call, so a default
    // there is refused.
    if (
      coverageError === undefined &&
      isOptionalParameter(p) &&
      slots[i] !== undefined &&
      mentionsQuantifiedVariable(slots[i].type, sig)
    ) {
      coverageError = ce.error(GENERIC_DEFAULT_MESSAGE, p.toString());
      return p;
    }
    if (!isFunction(p, 'Typed') || !isSymbol(p.op1)) return p;
    if (!mentionsQuantifiedVariable(slots[i].type, sig)) return p;
    const annotation = functionLiteralParameterType(p);
    if (
      coverageError === undefined &&
      annotation !== undefined &&
      !isSubtype(substituteDeclaredBounds(bounded, slots[i].type), annotation)
    )
      coverageError = ce.error(
        GENERIC_ANNOTATION_COVERAGE_MESSAGE,
        p.toString()
      );
    erased = true;
    return p.op1;
  });
  if (coverageError !== undefined)
    return { error: ce._fn('Function', [coverageError, ...params]) };
  return erased || body !== ops[0]
    ? { ops: [body, ...newParams], generic: true }
    : { ops, generic: true };
}

/** `body`, the body operand of a function literal with a full-signature
 * marker, with the type operand of the marker replaced by `operand`. The
 * marker is `["Typed", body, signature]` in the body slot, or, in the
 * canonical shape, the `Typed` last statement of the body Block. */
function replaceSignatureMarkerOperand(
  ce: ComputeEngine,
  body: Expression,
  operand: Expression
): Expression {
  if (isFunction(body, 'Block')) {
    const last = body.ops[body.nops - 1];
    if (!isFunction(last, 'Typed')) return body;
    return ce._fn(
      'Block',
      [
        ...body.ops.slice(0, -1),
        ce._fn('Typed', [last.op1, operand], { canonical: false }),
      ],
      { canonical: false }
    );
  }
  if (!isFunction(body, 'Typed')) return body;
  return ce._fn('Typed', [body.op1, operand], { canonical: false });
}

/** True when two parameter default values are the same value. */
function sameParameterDefault(
  a: ParameterDefault,
  b: ParameterDefault
): boolean {
  if (a.kind === 'value')
    return b.kind === 'value' && Object.is(a.value, b.value);
  if (a.kind === 'symbol') return b.kind === 'symbol' && a.name === b.name;
  return a.kind === b.kind;
}

/** Desugar a signature-string `Function` parameter (typed-literals design
 * §3.2 sugar) into structural operands `{ ops: [body, ...params] }`, or
 * `undefined` when the string is not a fully-named, non-variadic signature
 * type whose optional arguments all have a default value, or `{ error }`
 * when it is signature-shaped but does not parse. An argument with a default
 * (`k: number = 2`) becomes `["Optional", ["Typed", k, "number"], 2]`. An
 * `unknown`/`any` argument or result type stays unannotated; an explicit
 * `Typed` body ascription is kept over the signature's result type.
 *
 * The `typeToString` round-trips below re-serialize a type that was just
 * resolved, which DISCARDS the resolution of a user-declared type name (a
 * `TypeReference` serializes to its bare name) — the hazard the
 * operator-definition signature had (`boxed-operator-definition.ts`,
 * "assembled as a Type OBJECT, never as a string that is re-parsed"). It is
 * safe HERE only because the text goes straight back into
 * `canonicalFunctionLiteralArguments`, which parses it again with the
 * resolver and records the resolution against the operand node
 * (`RESOLVED_TYPE_OPERANDS`, `function-literal.ts`) while the name is still in
 * the type registry. A type name resolves to the record that the reading scope
 * sees, and a rollback of the registry removes a name (the Epsil static
 * pre-pass, a failed sum-type declaration). Do not move this serialization to
 * a place that can run after such a rollback, or in another scope. */
function desugarSignatureString(
  ce: ComputeEngine,
  body: Expression,
  signature: string
): { ops?: Expression[]; error?: Expression } | undefined {
  let type: Type;
  try {
    type = parseType(signature);
  } catch {
    // The signature may name a user-declared type; retry with the engine's
    // resolver (second, so the memo-cached parse carries the common case).
    try {
      type = parseType(signature, ce._typeResolver);
    } catch (e) {
      // A string that is not signature-shaped is not a signature the author
      // failed to write — it falls through to the parameter-name reading and
      // its `expected-a-symbol` error. One that IS (an ungrouped arrow, the
      // same gate `bodySlotSignature` uses) reports why it did not parse,
      // instead of blaming the operand for not being a symbol.
      if (!signature.includes('->') || isGroupedTypeText(signature))
        return undefined;
      return { error: signatureStringError(ce, signature, e) };
    }
  }
  if (typeof type === 'string' || type.kind !== 'signature') return undefined;
  // An optional argument with a default value (`k: number = 2`) desugars to
  // a parameter with a default, `["Optional", param, default]`. An optional
  // argument without a default (`k: number?`) and a variadic argument have
  // no parameter spelling in a literal.
  if (type.variadicArg) return undefined;
  if (type.optArgs?.some((a) => a.default === undefined)) return undefined;
  const args = [...(type.args ?? []), ...(type.optArgs ?? [])];
  if (args.some((a) => !a.name)) return undefined;

  const isWide = (t: Type): boolean => t === 'unknown' || t === 'any';
  // A `where` clause (E1, generic-literals design §2.3): an argument whose
  // type mentions a quantified variable produces a BARE parameter symbol —
  // erasure (G1) — since the marker ascribed onto the body states its type and
  // no type variable may become the type of a symbol. Ground-typed arguments
  // keep their `Typed` marker and are enforced as usual.
  const generic = isPolymorphicType(type);
  // The parameter symbols are built RAW: a canonical `ce.symbol(name)` reads a
  // library constant of that spelling, and `ce.symbol('i')` is not a symbol at
  // all but the imaginary-unit number literal — which the parameter reading
  // below then rejects with `expected-a-symbol`. A raw symbol is also what
  // every other parameter-building route produces (`anonymousParameters`,
  // `annotateFunctionLiteralParams`), so the desugared operands are
  // indistinguishable from the hand-written structural spelling.
  const paramSymbol = (name: string): Expression =>
    ce.symbol(name, { canonical: false });
  const params = args.map((a) => {
    const param =
      isWide(a.type) || (generic && mentionsQuantifiedVariable(a.type, type))
        ? paramSymbol(a.name!)
        : ce._fn(
            'Typed',
            [
              paramSymbol(a.name!),
              resolvedTypeOperand(ce, typeToString(a.type), a.type),
            ],
            { canonical: false }
          );
    return a.default === undefined
      ? param
      : ce._fn('Optional', [param, boxParameterDefault(ce, a.default)], {
          canonical: false,
        });
  });
  let newBody = body;
  if (generic) {
    // A `where` clause is the ONLY record the literal keeps of its type
    // variables, so the full signature is ascribed unconditionally — unlike the
    // result-type cases below, a body-slot ascription does not get to win here
    // and silently drop the clause (it stays, as an inner statement ascription).
    newBody = ce._fn(
      'Typed',
      [body, resolvedTypeOperand(ce, typeToString(type), type)],
      {
        canonical: false,
      }
    );
  } else if (isFunction(body, 'Typed')) {
    // The body's own ascription wins over the signature string's result.
  } else if (signatureEffects(type) !== undefined) {
    // Arrow-level effects are PRESERVED onto the constructed signature
    // (`docs/EFFECTS-MODEL.md`, "Epsil surface"), so the FULL signature is
    // ascribed — regardless of `isWide(type.result)`, since the wide-result
    // convention keeps the return inferred downstream.
    newBody = ce._fn(
      'Typed',
      [body, resolvedTypeOperand(ce, typeToString(type), type)],
      {
        canonical: false,
      }
    );
  } else if (!isWide(type.result))
    // `returnTypeText`, not `typeToString`: a result that is itself a signature
    // has to stay GROUPED here, or the marker it builds re-reads as the
    // literal's OWN contract (`functionLiteralDeclaredSignature`) instead of
    // the return type the signature string declared.
    newBody = ce._fn(
      'Typed',
      [body, resolvedTypeOperand(ce, returnTypeText(type.result), type.result)],
      {
        canonical: false,
      }
    );
  return { ops: [newBody, ...params] };
}

/** Normalize a `Typed` type operand (a string literal or a type-name symbol)
 * to a string literal, so a type-name symbol such as `real` is not
 * auto-declared as a variable. */
function normalizeTypeOperand(
  ce: ComputeEngine,
  t: Expression | undefined
): Expression {
  if (!t) return ce.string('unknown');
  // An operand that is already a string is returned as the SAME node: the
  // inference mark of a parameter annotation is keyed on it (see
  // `isInferredTypedParameter`, `boxed-expression/inferred-annotations.ts`).
  // The node keeps the metadata it carries
  // (source offsets, verbatim LaTeX); nothing reads a type operand's
  // metadata, so this changes no behavior.
  if (isString(t)) return t;
  const s = sym(t);
  return s !== undefined ? ce.string(s) : t;
}

/**
 * The annotated parameters of a literal, `["Typed", symbol, type]` (also
 * inside an `Optional` wrapper), whose type does not resolve where the
 * literal was boxed. A type name can resolve only later, where the literal
 * is applied: a clause variable `T` of a conformance is solved when the
 * member runs.
 */
function unresolvedTypedParameters(
  params: ReadonlyArray<Expression>
): Expression[] {
  const result: Expression[] = [];
  for (const p of params) {
    const target = optionalParameterTarget(p);
    if (
      isFunction(target, 'Typed') &&
      isString(target.op2) &&
      functionLiteralParameterType(target) === undefined
    )
      result.push(target);
  }
  return result;
}

/**
 * The return marker of the literal `expr`, `["Typed", statement, type]`
 * ({@link functionLiteralReturnMarker}), when its type does not resolve
 * where the literal was boxed, as for a parameter
 * ({@link unresolvedTypedParameters}). After `import all`, the parser leaves
 * an unknown name of a return type to the engine.
 */
function unresolvedReturnMarker(expr: Expression): Expression | undefined {
  const marker = functionLiteralReturnMarker(expr);
  if (marker === undefined || !isString(marker.op2)) return undefined;
  return parseTypeOperand(marker.op2) === undefined ? marker : undefined;
}

/**
 * The error of the first annotation of `annotations`, each a `Typed` node
 * ({@link unresolvedTypedParameters}, {@link unresolvedReturnMarker}), whose
 * type does not parse in the current scope either, with the message of the
 * type parser (``Unknown type `Nope` ``), as for the type of a `Declare`.
 * Read as no annotation, a parameter would admit every argument and a return
 * type every value.
 */
function unresolvedAnnotationError(
  ce: ComputeEngine,
  annotations: ReadonlyArray<Expression>
): Expression | undefined {
  for (const p of annotations) {
    if (!isFunction(p) || !isString(p.op2)) continue;
    const text = p.op2.string;
    try {
      parseType(text, ce._typeResolver);
    } catch (e) {
      return signatureStringError(ce, text, e);
    }
  }
  return undefined;
}

/** Rebuild an annotated parameter `["Typed", symbol, type]` with its type
 * operand normalized to a string literal. */
function normalizeTypedParameter(
  ce: ComputeEngine,
  param: Expression
): Expression {
  if (!isFunction(param)) return param;
  return ce._fn('Typed', [param.op1, normalizeTypeOperand(ce, param.op2)], {
    canonical: false,
  });
}

/**
 * The declared type to bind an annotated parameter's fresh-scope binding with
 * (`inferred: false`), or `undefined` to fall back to the historical inferred
 * binding (`{ value, inferred: true }`).
 *
 * Only strict mode attaches a declared type — that is where step 4/step 3
 * validation runs, so a provably-wrong value has already been rejected. The
 * value is nonetheless bound under the declared type only when it is provably
 * compatible: an `unknown`/`any`/symbolic value passes validation as "not
 * provably wrong", but binding it under a narrower fixed type would trip the
 * value-definition covariant check (`value.type.matches(declaredType)`), which
 * throws. Falling back to inferred there keeps the historical symbolic
 * beta-reduction (e.g. an undeclared-symbol argument).
 */
function typedBinding(
  ce: ComputeEngine,
  param: Expression,
  value: Expression
): Type | undefined {
  if (!ce.strict) return undefined;
  const t = functionLiteralParameterType(param);
  if (t === undefined) return undefined;
  return value.type.matches(t) ? t : undefined;
}

/**
 * Canonicalize `expr` with the shorthand-lambda placeholders it mentions
 * (`_`, `_1`…`_9`) bound to FRESH, valueless locals. A placeholder inside a
 * nested `Function` literal is that literal's own parameter and is not
 * pre-declared here (`freeAnonymousSlots`).
 *
 * `Pipe` is lazy, so it canonicalizes its held right operand in the CALLER's
 * scope — before `canonicalFunctionLiteral` wraps `Map(f, _1)` into
 * `(_1) ↦ Map(f, _1)`. A placeholder is a parameter of that literal and must
 * shadow a same-named global, in particular its VALUE: with a global
 * `_1 := 7`, `Map`'s canonical handler saw a non-collection source operand,
 * declined (`checkCollectionOperand`), and `[1,2,3] |> Map(k ↦ k², _1)`
 * returned an unevaluated `Map`.
 *
 * The placeholders are PRE-DECLARED in a throwaway scope rather than left to
 * auto-declaration. `_pushShadowedParameters` alone does not shadow here:
 * its untyped branch deliberately reuses an existing non-constant binding
 * (that IS the valued global), and its typed branch auto-declares into the
 * current lexical scope — the very scope the global lives in. The throwaway
 * scope is `noAutoDeclare`, so a genuine free variable in the operand still
 * auto-declares in the caller's scope exactly as before; only the
 * placeholders are intercepted.
 *
 */
export function canonicalWithFreshPlaceholders(expr: Expression): Expression {
  // When `expr` is itself a literal (a pipe stage), its own slot parameters
  // are pre-declared too, so the body of the literal is read, not the
  // literal: `freeAnonymousSlots` does not report the names a literal binds.
  const names = [
    ...freeAnonymousSlots(
      isFunction(expr, 'Function') && expr.nops > 0 ? expr.ops[0] : expr
    ),
  ];
  if (names.length === 0) return expr.canonical;
  const ce = expr.engine;
  const scope: Scope = {
    parent: ce.context.lexicalScope,
    bindings: new Map(),
    noAutoDeclare: true,
  };
  for (const name of names)
    ce._declareSymbolValue(name, { type: 'unknown', inferred: true }, scope);
  return ce._inScope(scope, () => expr.canonical);
}

/**
 * How an application treats an argument whose value is — or embeds — an
 * `Error`. See `docs/LANGUAGE-MODEL.md`
 *
 * - `'bubble'` (the default): error is the absorbing element of strict
 *   evaluation, so the application evaluates to that error value and the body
 *   never runs.
 * - `'bind'`: the error is an ordinary value, bound to the parameter. Reserved
 *   for the non-strict OBSERVERS — the `Match` case guards and bodies, which
 *   have already decided on the error subject and are the rescue construct.
 */
export type ErrorArgPolicy = 'bubble' | 'bind';

/**
 * The arguments `args` with an `incompatible-type` error in place of each
 * dictionary that holds an error and whose valid entries do not fit the
 * parameter of `signature`. The validation of the arguments gives back an
 * invalid argument with no check of its type, and the body of a function
 * literal runs for such a dictionary (`isFrozenArgument()`).
 */
function checkFailedDictionaries(
  ce: ComputeEngine,
  args: ReadonlyArray<Expression>,
  signature: Type
): ReadonlyArray<Expression> {
  if (args.every((x) => x.isValid || !isDictionary(x))) return args;
  const paramAt = (sig: Type, i: number): Type | undefined => {
    if (typeof sig === 'string' || sig.kind !== 'signature') return undefined;
    const params = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
    const t = (params[i] ?? sig.variadicArg)?.type;
    return t === undefined ? undefined : (broadcastableElement(t) ?? t);
  };
  const ground = readTypeVariablesAsBounds(signature);
  return args.map((x, i) => {
    if (x.isValid || !isDictionary(x)) return x;
    const param = paramAt(ground, i);
    if (param === undefined || _failedDictionaryCouldFit?.(x, param) !== false)
      return x;
    return ce.typeError(paramAt(signature, i) ?? param, x.type, x);
  });
}

/** The first argument that is — or embeds — an `Error`, as its error value.
 * A plain loop: this runs on every application. */
function firstErrorArg(
  args: ReadonlyArray<Expression>
): Expression | undefined {
  for (const a of args) {
    const err = errorValue(a);
    if (err !== undefined) return err;
  }
  return undefined;
}

/**
 * A function-valued expression that is not itself a `Function` literal
 * DENOTES a function (e.g. `Derivative(f, n)`, `InverseFunction(f)`, a
 * qualified protocol member `Comparable.compare` — which is
 * `Field(Comparable, "compare")`); it cannot be beta-reduced and must reach
 * its function value through evaluation. Letting the shorthand-lambda path
 * treat such an expression as a lambda BODY would substitute the argument
 * for its free symbol (`Apply(InverseFunction(f), 2)` → `InverseFunction(2)`;
 * `Map(Comparable.compare, xs)` → each element read as the base of a `Field`
 * access), or, for `Derivative(f, n)` whose `derivative()` representation is
 * the self-applied lambda `Apply(Derivative(f, n), _)`, re-evaluate the inner
 * `Derivative`, regenerating the same lambda and recursing forever (stack
 * overflow). Wildcards (`_`, `_1`…`_9`) mark a genuine shorthand body, so an
 * expression containing one is NOT gated here and still beta-reduces. (The
 * `lazy` attribute was considered as the gate and rejected: laziness governs
 * whether operands are evaluated, not whether the expression is
 * function-valued.)
 *
 * Consulted by `apply()` (stay symbolic, as `Apply(fn, args)`) and by
 * `canonicalFunctionLiteral` (return the expression unchanged instead of
 * running the shorthand path), so the application tier and the
 * canonicalization tier agree on which expressions are function VALUES.
 */
function denotesFunction(e: Expression | undefined | null): boolean {
  return (
    isFunction(e) &&
    e.operator !== 'Function' &&
    e.type.matches('function') &&
    freeAnonymousSlots(e).size === 0
  );
}

/**
 * A function application whose result type is UNKNOWN is held as a callee:
 * `g(f)` for an undeclared `g`, `xs[1]` for a list of unknown elements,
 * `Filter(IsEven)` with its collection operand missing. The engine cannot
 * tell whether such an expression is a function, so it does not read it as
 * a shorthand function literal over its free symbols. Doing so answered
 * `Apply(g(f), x)` with `g(x)` — the lambda `f ↦ g(f)` applied to `x` — and
 * the answer changed once `g` got a value, because `g(f)` is then a
 * (curried) function and `Apply(g(f), x)` is `g(f, x)`. Instead the
 * application stays `Apply(g(f), x)` and evaluates once the callee has a
 * value (GitHub issue #426).
 *
 * A derivative, a series or an integral of a function with no variable written
 * (`D(j ↦ a·j)`), alone or in an expression with no other free name, is held
 * too: its free names are coefficients. Read as a shorthand literal,
 * `D(j ↦ a·j)` applied to 3 would put 3 in place of `a`, and `D(j ↦ 2j)`
 * applied to 3 would lose the 3 (`isFormulaWithoutVariable()`). This does not
 * apply to a lifted body (`liftedBody`: the operand of `Limit` or `ND`), which
 * is a formula in its variable and not a callee.
 *
 * The shorthand literal keeps every other callee of a KNOWN non-function type:
 * `Apply(x + 1, 2)` is `3` because `x + 1` is a `number`, and `Apply(3, 5)`
 * is `3`. A body with a wildcard (`_`, `_1`…) is a shorthand literal
 * whatever its type. A `Block` is never a callee: it is the body of a
 * literal.
 *
 * Consulted where {@link denotesFunction} is: by `apply()` and by
 * `canonicalFunctionLiteral` (on the canonical body, since a raw operand of
 * a lazy operator reads `unknown` whatever it is).
 */
function isHeldCallee(
  e: Expression | undefined | null,
  liftedBody = false
): boolean {
  if (!isFunction(e) && !isDictionary(e)) return false;
  return (
    e.operator !== 'Function' &&
    e.operator !== 'Block' &&
    ((isFunction(e) && e.type.isUnknown) ||
      (!liftedBody && isFormulaWithoutVariable(e))) &&
    freeAnonymousSlots(e).size === 0
  );
}

/**
 * A `Field(⟨symbol⟩, ⟨string⟩)` expression whose base names a protocol with
 * that FUNCTION member — the qualified protocol member `Comparable.compare`,
 * which evaluates to the protocol-dispatching function literal.
 *
 * This is {@link denotesFunction}'s syntactic sibling, needed because a lazy
 * operator's held operand arrives RAW (`Map` holds its callback), where every
 * type still reads `unknown` and the type-based predicate cannot answer.
 * Recognition is registry-keyed, never scope-keyed — matching what `Field`'s
 * own evaluation does (`protocolOfSymbol`, engine-protocols.ts), including
 * its guard: a base symbol that HOLDS a value is that value, and `Field`
 * reads the value's field, not the protocol. (Checked by name via `lookup`,
 * not `.canonical`, so an undeclared protocol name is not auto-declared as a
 * side effect of asking.)
 */
function isQualifiedProtocolMember(e: Expression): boolean {
  if (!isFunction(e, 'Field')) return false;
  const base = sym(e.op1);
  const member = isString(e.op2) ? e.op2.string : undefined;
  if (base === undefined || member === undefined) return false;
  const ce = e.engine;
  if (
    lookupRecord(ce._protocolRegistry, base, ce)?.members[member]?.kind !==
    'function'
  )
    return false;
  const def = lookup(base, ce.context.lexicalScope);
  if (def !== undefined && 'value' in def && def.value.value !== undefined)
    return false;
  return true;
}

/**
 * The operators whose application always gives a function value
 * (`InverseFunction(f)` is the inverse of `f`, `Derivative(f, n)` its
 * `n`-th derivative). This is {@link denotesFunction}'s syntactic sibling for
 * a RAW operand, such as the held callback of a lazy operator, whose type
 * reads `unknown` and cannot answer the type-based predicate. Without it,
 * `Map(InverseFunction(Sin), xs)` was read as a shorthand literal with no
 * parameter and refused. (CE-129)
 */
function isRawFunctionValuedApplication(e: Expression): boolean {
  return (
    isFunction(e) &&
    (e.operator === 'InverseFunction' ||
      e.operator === 'Derivative' ||
      e.operator === 'Composition') &&
    freeAnonymousSlots(e).size === 0
  );
}

/**
 * Options accepted by {@link apply} and the lambda {@link makeLambda} builds.
 *
 * `holdArguments` is how a `hold` function (an Epsil `hold f(e) = …`, i.e. a
 * user-defined function whose operator definition is `lazy`) reaches its
 * body: the arguments are bound to the parameters AS WRITTEN — canonical and
 * bound in the caller's scope, but not evaluated — instead of being evaluated
 * first. Reading such a parameter in the body then evaluates the argument
 * expression there (call-by-name); a structural operator such as `Head` sees
 * the expression itself. The flag is set by the multi-clause selector for a
 * `hold` definition (`selectAndApply`, multi-clause.ts) and for a `lazy`
 * operator whose `evaluate` is a function literal: an ordinary application
 * always evaluates its arguments first.
 *
 * An array holds only some arguments: one flag per PARAMETER position, `true`
 * for a held parameter (an Epsil `function f(hold e, n)`). A rest parameter's
 * flag applies to every argument it collects. The other arguments are
 * evaluated, as in an ordinary application (`holdsArgumentAt()`). Any check
 * that applies to the whole application, such as the decision to skip the
 * application memo, reads an array as "some arguments are held".
 */
export type ApplyOptions = Partial<EvaluateOptions> & {
  holdArguments?: boolean | ReadonlyArray<boolean>;
  /**
   * The application is one element of the map of a `broadcastable<T>`
   * parameter (`ApplyWhole`). An argument with no value whose type does not
   * decide its parameter makes it wait, as an `ApplyWhole`, only at a
   * parameter that maps one rank (`oneRankParamIndexes`); at any other
   * parameter the body is applied (`docs/ERROR-MODEL.md`, "A symbolic
   * argument whose type does not decide").
   */
  mapElement?: boolean;
  /**
   * Under `.N()`, the written arguments behind the (approximated) `args`,
   * one per argument position, `undefined` where there is none to record
   * (`exactArgumentSources`). The activation of a plain parameter records
   * its entry (`exact-argument-source.ts`), and a jump in the body re-reads
   * the exact value from it when the float is near the jump.
   */
  exactSources?: ReadonlyArray<Expression | undefined>;
  /**
   * The names of the literal's BOUND-VARIABLE parameters (an Epsil `hold
   * mySum(body, bind i, n)`; `ClauseAttributes.bind` in `multi-clause.ts`).
   * Each must be applied to a SYMBOL — the variable the caller names — and is
   * SUBSTITUTED into the body rather than bound to a value: `Sum(body, i, 1,
   * n)` becomes `Sum(body, k, 1, n)` for `mySum(k^2, k, 3)`, so the binder
   * inside the body re-canonicalizes with the caller's symbol as its index
   * and its rebinding of that symbol in the other (held) arguments is the
   * binder's own. Only meaningful with `holdArguments`.
   */
  bindParameters?: readonly string[];
  /**
   * The names that the caller passed at the bound-variable parameters
   * (`bindParameters`), on the application of the literal that is left
   * without these parameters. Each one is the variable of the formula of the
   * call, not an unknown of the caller, so a recursion that passes it on is
   * not declined for that (`SymbolicRecursion`).
   */
  boundVariables?: ReadonlySet<string>;
  /**
   * Run the body statements with `evaluateStatementsAsync()`, so that the
   * application returns a `Promise` that yields between time slices and
   * honors the abort signal. Set by every asynchronous application route,
   * together with the `_effects`, `_contextStack` and `_precisionWindow` of
   * that evaluation: the call of a named function (`boxed-function.ts`), the
   * `evaluateAsync` handlers of `Apply`, `ApplyWhole` and `Pipe`
   * (`library/core.ts`), and the multi-clause selector
   * (`selectAndApplyAwaiting`, `multi-clause.ts`). With the flag, `apply()`
   * answers a `Promise` for a function literal, a composition, a symbol
   * callee, and a callee that `makeLambda` applies through an `Apply` call
   * (an expression that `canonicalFunctionLiteral` does not change into a
   * literal). The application of a
   * function literal declines to await (it is synchronous) when an argument
   * has a free symbol. When another application of the same literal with
   * awaited statements is suspended and this one is not in its call frame,
   * this one starts when that one ends (`blockingAsyncApplication()`).
   */
  awaitStatements?: boolean;
  /**
   * The breadcrumb of the call, for the error a surplus argument produces:
   * `operator` is the head the caller applied (the name a literal is held
   * by, or `Apply`), and `firstArgumentIndex` the 1-based operand position
   * of the first argument at that head (`1` for `h(1, 2, 3)`, `2` for
   * `Apply(h, 1, 2, 3)`, whose first operand is the callee). The literal
   * does not know the head it is applied through, so the caller supplies
   * it; without it the error carries no frame.
   */
  arityFrame?: { operator: string; firstArgumentIndex: number };
};

/**
 * The written arguments to record on the activations of a call under
 * `.N()` (`ApplyOptions.exactSources`), one per operand of `ops`, or
 * `undefined` at a position with nothing to record.
 *
 * A recorded argument is evaluated again, exactly, from inside the
 * function, when a jump in the body needs its exact value
 * (`exactRealValueOf`, `boxed-expression/constraint-subject.ts`). So it
 * must be pure (the re-read repeats no effect) and must resolve the same
 * from inside the function, where a name can be a parameter of the callee:
 * - an exact number literal is itself;
 * - a symbol is read now, in the caller's frame: the source its own
 *   activation records (a parameter of the caller passed on, `f2 := x ↦
 *   f(x) + 1`), its exact value when it holds one (a global `y`), the
 *   expression it holds when that expression has the properties of the
 *   next rule, or the symbol itself for a constant such as `Pi`;
 * - an expression with no free symbol that reads no variable
 *   (`(25! − 1)/24!`, `Sum(1/k, k, 1, n)` with a literal `n`) is itself
 *   when it is transitively pure;
 * - a pure expression that reads a variable (`x − 1` in a recursive call)
 *   is itself with the source of each symbol in its place: the recorded
 *   argument of a parameter, the exact value of a variable
 *   (`exactSourceOfComputed`); with the symbol in place, the re-read in
 *   the callee would read a parameter of the callee of the same name;
 * - anything else is not recorded: the body then reads the float.
 * Nothing is evaluated here: the cost of an exact evaluation is paid only
 * by a re-read near a jump.
 *
 * The caller has evaluated every argument before it records them, and a
 * source is read again later still. So when an argument is not pure, it
 * may have assigned a variable that another argument read
 * (`g(x/3, Block(x := 5, 1))`), and no source that reads a variable is
 * recorded: only a source whose symbols are constants.
 *
 * The application of a function literal with a one-statement body also
 * reads these sources: when one of them differs from its approximated
 * argument, it puts the sources in the body in place of the parameters
 * and approximates the result (`applyWrittenArguments` in `makeLambda`).
 */
export function exactArgumentSources(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression | undefined> {
  const pure = ops.map((op) => isTransitivelyPure(op));
  const sources = ops.map((op, i) => exactArgumentSource(ce, op, pure[i]));
  if (pure.every((p) => p)) return sources;
  return sources.map((source, i) =>
    source === undefined ||
    readsVariable(ce, ops[i]) ||
    readsVariable(ce, source)
      ? undefined
      : source
  );
}

/**
 * True when a call records its written arguments (`exactArgumentSources`):
 * under `.N()`, or when an activation of the current scopes records an
 * entry (`hasExactSourceEntries`), so that the recursive call of a body
 * that runs exactly passes on an entry computed from the caller's.
 */
export function recordsWrittenArguments(
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): boolean {
  return (
    numericApproximation === true ||
    hasExactSourceEntries(ce.context.lexicalScope)
  );
}

/** The symbols that are their own value and are not declared as constants. A
 * recorded argument can hold them (`[1/3, Missing]`). A recursion over
 * `Missing` is still symbolic for `containsFreeSymbol()`: `Missing − 1` is
 * `Missing`, so it never reaches its base case. */
const UNIT_VALUES: ReadonlySet<string> = new Set(['Nothing', 'Missing']);

/**
 * True when `expr` reads a symbol that is not a constant: a variable, a
 * parameter, or a name with no definition here (the index of a `Sum`).
 */
function readsVariable(ce: ComputeEngine, expr: Expression): boolean {
  return expr.symbols.some((s) => {
    if (UNIT_VALUES.has(s)) return false;
    const def = ce.lookupDefinition(s);
    return def === undefined || !('value' in def) || !def.value.isConstant;
  });
}

/** The source of one written argument `op` (`exactArgumentSources`);
 * `pure` tells whether `op` is transitively pure. */
function exactArgumentSource(
  ce: ComputeEngine,
  op: Expression,
  pure: boolean
): Expression | undefined {
  if (isNumber(op)) return isExactRealLiteral(op) ? op : undefined;
  if (isSymbol(op)) {
    const def = ce.lookupDefinition(op.symbol);
    if (def === undefined || !('value' in def)) return undefined;
    const recorded = exactArgumentSourceOf(def.value, ce.context.lexicalScope);
    if (recorded !== undefined) return recorded;
    const value = ce._getSymbolValue(op.symbol);
    if (value !== undefined && isExactRealLiteral(value)) return value;
    // A value that is an expression is recorded as an expression written
    // in place of the symbol would be (the last rule below).
    if (
      value !== undefined &&
      isFunction(value) &&
      !containsFreeSymbol(value, UNIT_VALUES) &&
      isTransitivelyPure(value)
    )
      return value;
    // A constant whose value is not an exact literal (`Pi`, whose stored
    // value is a float held until `.N()`) is its own exact source: it is
    // pure, and it means the same from inside the function.
    return def.value.isConstant ? op : undefined;
  }
  if (!isFunction(op) && !isDictionary(op)) return undefined;
  if (!pure || containsFreeSymbol(op, UNIT_VALUES)) return undefined;
  // A source is read again from inside the callee, where the name of a
  // parameter or a local of the caller can be a parameter of the callee:
  // with `k := x ↦ h(x + 1)`, the source `x + 1` read in `h` added 1 to
  // the `x` of `h`. So an operand that reads such a name records the
  // values of its variables in their place. An operand that reads only
  // global variables is recorded as it is.
  return readsActivationVariable(ce, op)
    ? exactSourceOfComputed(ce, op, { requireEntry: false })
    : op;
}

/**
 * True when `expr` reads a parameter or a local of a running user
 * function: a symbol whose value definition an activation on the current
 * scopes holds (`activationRecordOf`).
 */
function readsActivationVariable(ce: ComputeEngine, expr: Expression): boolean {
  const scope = ce.context.lexicalScope;
  return expr.symbols.some((s) => {
    const def = ce.lookupDefinition(s);
    return (
      def !== undefined &&
      'value' in def &&
      activationRecordOf(def.value, scope) !== undefined
    );
  });
}

/**
 * The exact expression behind the value of `expr` in the current scope,
 * when `expr` computes from a parameter or a local whose activation
 * records an exact source (`exact-argument-source.ts`), or `undefined`.
 *
 * A body that can iterate keeps the float of its argument, and a jump
 * re-reads the recorded argument near the jump (`exactRealValueOf`,
 * `boxed-expression/constraint-subject.ts`). A value computed from the
 * parameter had no entry: the argument `x − 1` of a recursive call, the
 * local `y := x`, the parameter after `x := x − 10`. So the jump read the
 * float: with `r := x ↦ Block(If(x < 30, Return(Floor(2x))), r(x − 1))`,
 * `r((25! − 1)/(2·24!) + 18).N()` was 59, where the value is 58. The entry
 * of such a value is `expr` with each recorded source in place of its
 * symbol: `(25! − 1)/(2·24!) + 18 − 1`.
 *
 * `expr` is a symbol or applies library operators that are not scoped
 * (`isCheapWrittenArgument`), and it is transitively pure, as a recorded
 * argument is. Each symbol in it is a constant or has an exact source: the
 * entry of its activation, or its value when that is an exact real number.
 * So the result reads no variable, and means the same in another frame and
 * after the variables change. With `requireEntry`, `undefined` when no
 * symbol has an entry that differs from its bound value
 * (`boundValueIsExactSource`): the value of `expr` is then exact already,
 * or there is no exact value to read, and an assignment pays nothing more.
 * `undefined` too when the result is outside the bounds of
 * `MAX_COMPUTED_SOURCE_NODES` and `MAX_COMPUTED_SOURCE_DIGITS`.
 *
 * With `userCalls`, `expr` can also call functions of the program. Only the
 * variables in the arguments of such a call are replaced: the body can read a
 * variable, and the function can be assigned, so the caller must test that
 * neither changed before it reads the result.
 */
export function exactSourceOfComputed(
  ce: ComputeEngine,
  expr: Expression,
  {
    requireEntry = true,
    userCalls = false,
  }: { requireEntry?: boolean; userCalls?: boolean } = {}
): Expression | undefined {
  if (
    isFunction(expr) || isDictionary(expr)
      ? !isCheapWrittenArgument(expr, userCalls)
      : !isSymbol(expr)
  )
    return undefined;
  const scope = ce.context.lexicalScope;
  // With no prototype, a parameter named `constructor` is not already a key.
  const substitution: Record<string, Expression> = Object.create(null);
  let readsEntry = false;
  for (const name of expr.symbols) {
    if (UNIT_VALUES.has(name)) continue;
    const def = ce.lookupDefinition(name);
    if (def === undefined || !('value' in def)) return undefined;
    const entry = exactArgumentSourceOf(def.value, scope);
    if (entry !== undefined) {
      // An entry that reads a variable (`a + 10⁻³⁰` for a global `a`) is
      // not passed on: the body can assign the variable before the new
      // entry is read again, and `Floor(y)` for `y := x + 1` would then
      // read the new value of `a`.
      if (readsVariable(ce, entry)) return undefined;
      substitution[name] = entry;
      if (!boundValueIsExactSource(def.value.value, entry)) readsEntry = true;
      continue;
    }
    // The rules of a symbol argument (`exactArgumentSource`). A held
    // expression that reads a variable is not substituted, as an entry
    // that reads one is not.
    const value = def.value.value;
    if (
      value !== undefined &&
      (isExactRealLiteral(value) ||
        (isFunction(value) &&
          !containsFreeSymbol(value, UNIT_VALUES) &&
          !readsVariable(ce, value) &&
          isTransitivelyPure(value)))
    )
      substitution[name] = value;
    else if (!def.value.isConstant) return undefined;
  }
  if ((requireEntry && !readsEntry) || !isTransitivelyPure(expr))
    return undefined;
  // Each substituted source is within the bounds, so the substitution
  // folds numbers of a bounded size only.
  const source = expr.subs(substitution);
  return exactSizeWithin(source) ? source : undefined;
}

/**
 * The exact value to put in place of the parameter `def` of the call frame
 * `frame` in the value of the call; `undefined` when the value that the
 * parameter holds is used.
 *
 * A lazy collection or a function that a call gives is evaluated after the
 * call has ended, when the argument that the call recorded cannot be read
 * (`exact-argument-source.ts`). With the float of the argument in it, a jump
 * reads that float: with `f := p ↦ Map(k ↦ Floor(k·p), [1, 2])`,
 * `f((25! − 1)/24!).N()` was `[25, 50]`, where the value is `[24, 49]`. The
 * caller tests that the value of the call applies a jump function and cannot
 * iterate (`readsExactParameters()`).
 */
function exactParameterValue(
  ce: ComputeEngine,
  def: BoxedValueDefinition,
  frame: Scope
): Expression | undefined {
  const source = exactArgumentSourceOf(def, frame);
  if (
    source === undefined ||
    boundValueIsExactSource(def.storedValue, source) ||
    !isCheapWrittenArgument(source)
  )
    return undefined;
  const value = exactArgumentValueOf(def, frame);
  // The variables of the value can change before it is read.
  return value === undefined ||
    !value.isValid ||
    readsVariable(ce, value) ||
    !exactSizeWithin(value, true)
    ? undefined
    : value;
}

/**
 * True when the value `result` of a call, which names the parameters
 * `params`, can have the exact value of its parameters in their place
 * (`exactParameterValue()`): it applies a jump function, and it does not
 * iterate on a value.
 */
function readsExactParameters(
  ce: ComputeEngine,
  result: Expression,
  params: ReadonlyArray<string>
): boolean {
  if (!appliesJumpFunction(ce, result)) return false;
  const bound = visitWithoutIteration(
    result,
    (name) => {
      if (params.includes(name)) return true;
      const def = ce.lookupDefinition(name);
      if (def === undefined) return true;
      if (!('value' in def)) return false;
      const value = def.value.value;
      // A list can hold a function.
      return value === undefined || isNumber(value);
    },
    true
  );
  return bound !== undefined;
}

/**
 * True when the approximated argument `arg` is the written argument
 * `source` itself. Two number literals must also be both exact or both
 * inexact: `isSame()` is true for an exact rational and the float of the
 * same value. Coordinates of a numeric tuple are compared the same way.
 */
function isSameWritten(source: Expression, arg: Expression): boolean {
  if (isNumber(source) && isNumber(arg) && source.isExact !== arg.isExact)
    return false;
  if (!source.isSame(arg)) return false;
  if (
    !isFunction(source, 'Tuple') ||
    !isFunction(arg, 'Tuple') ||
    !isLibraryOperator(source, 'Tuple') ||
    !isLibraryOperator(arg, 'Tuple')
  )
    return true;
  const written = source.ops;
  const approximated = arg.ops;
  if (!written.every(isNumber) || !approximated.every(isNumber)) return true;
  return written.every(
    (coordinate, i) => coordinate.isExact === approximated[i].isExact
  );
}

/**
 * True when a second approximation of the written argument `source` costs
 * little: `source` is a number or a symbol, or it applies library
 * operators only, and none of them is a scoped operator (a `Sum`, a
 * `Product`, a loop). The caller of an application under `.N()` has
 * approximated the argument already, so an application that puts `source`
 * in the body (`applyWrittenArguments` in `makeLambda`) approximates it a
 * second time: with `f := x ↦ Sin(x)`, `f(Sum(1/k, k, 1, 10000)).N()` took
 * two times as long as `Sin(Sum(1/k, k, 1, 10000)).N()`. An application
 * with an argument for which this is false takes the ordinary route, which
 * binds the approximation and re-reads the exact argument only near a jump
 * (`exact-argument-source.ts`). The same test tells whether the body of a
 * literal is short enough to evaluate synchronously on the asynchronous
 * route.
 *
 * With `userCalls`, a call of a function of the program is accepted too, for a
 * caller that does not approximate `source` a second time.
 */
function isCheapWrittenArgument(
  source: Expression,
  userCalls = false
): boolean {
  const isCheap = (x: Expression) => isCheapWrittenArgument(x, userCalls);
  if (isDictionary(source)) return source.values.every(isCheap);
  if (!isFunction(source)) return true;
  if (source.isScoped) return false;
  const def = source.operatorDefinition;
  const isUserCall =
    def === undefined
      ? source.valueDefinition !== undefined
      : def.isUserFunctionDefinition;
  if (isUserCall ? !userCalls : def === undefined) return false;
  return source.ops.every(isCheap);
}

/**
 * Under `.N()`, the values to bind to the parameters of a user function
 * whose body applies a jump function (`JUMP_FUNCTIONS`) and cannot iterate
 * (`isStraightLineJumpBody`): at each position where the written argument
 * (`ApplyOptions.exactSources`) is not its approximation, costs little
 * (`isCheapWrittenArgument`) and has an exact real value, that value;
 * elsewhere the approximated argument `args`.
 *
 * The numeric request applies to the value of the function, not to one of
 * its statements. Only the last statement of a body takes the request
 * (`resultStatementRequest`), and a jump in it re-reads the exact argument
 * near the jump (`exact-argument-source.ts`). A jump in another statement
 * runs exactly, and with the parameter bound to the float it read that
 * float: with `f := x ↦ Block(If(x > 1, Return(Floor(x))), 0)`,
 * `f((25! − 1)/24!).N()` was 25, the floor of the float, where the value
 * of the function is 24. A local that holds the parameter
 * (`Block(y := x, Floor(y))`) records no written argument, and gave 25 as
 * well. With the exact value bound, every statement reads it, and the
 * application approximates the result.
 *
 * The approximation is kept when the body applies no jump function, when
 * an argument costs much to evaluate exactly (a `Sum`), and when the body
 * can iterate: far from a jump the float gives the same value at the
 * working precision, and an exact rational that goes through a loop or a
 * recursion can double in size at each step (`z := 4z(1 − z)` eighteen
 * times took 52 s, where the float took 14 ms). A jump in a statement of
 * such a body that runs exactly re-reads the written argument when its
 * operand reads the parameter (`readsApproximatedParameter`,
 * `boxed-expression/constraint-subject.ts`). A local that holds a value
 * computed from the parameter, a parameter that the body assigned, and the
 * parameter of a recursive call whose argument computes from the parameter
 * have an entry of their own (`exactSourceOfComputed`).
 */
function exactBoundArguments(
  ce: ComputeEngine,
  body: Expression,
  args: Expression[],
  options: ApplyOptions | undefined
): Expression[] {
  const sources = options?.exactSources;
  if (
    options?.numericApproximation !== true ||
    sources === undefined ||
    sources.length !== args.length
  )
    return args;
  const candidate = (i: number): Expression | undefined => {
    const source = sources[i];
    if (
      source === undefined ||
      isLibraryOperator(source, 'Tuple') ||
      isSameWritten(source, args[i])
    )
      return undefined;
    // A source is evaluated again here, after the caller evaluated every
    // argument. It reads a variable only when no argument can have assigned
    // one (`exactArgumentSources`).
    return isCheapWrittenArgument(source) ? source : undefined;
  };
  if (!args.some((_, i) => candidate(i) !== undefined)) return args;
  if (!isStraightLineJumpBody(ce, body)) return args;
  return args.map((arg, i) => {
    const source = candidate(i);
    if (source === undefined) return arg;
    const value = source.evaluate();
    return isExactRealLiteral(value) ? value : arg;
  });
}

/**
 * True when the function body `body` applies a jump function
 * (`JUMP_FUNCTIONS`) and runs each of its nodes at most once: every
 * application in it is a `Block`, a `Return`, or a library operator that is
 * not scoped, and no symbol in it names a user function or holds an
 * expression, which could hold one (a list of functions). So it has no loop
 * (`Loop` is scoped, `While` and `For` have no definition), no function
 * literal, no recursion and no call of another user function, which could
 * iterate on an exact argument. A library operator that takes a function
 * (`Map(Floor, L)`) applies it a bounded number of times.
 */
function isStraightLineJumpBody(ce: ComputeEngine, body: Expression): boolean {
  let jump = false;
  const pending: Expression[] = [body];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (isSymbol(node)) {
      const def = ce.lookupDefinition(node.symbol);
      if (def === undefined) continue;
      if ('operator' in def && def.operator.isUserFunctionDefinition)
        return false;
      // A value that is an expression can be or hold a function
      // (`L := [y ↦ …]`, applied as `Apply(At(L, 1), x)`).
      if ('value' in def && isFunction(def.value.value)) return false;
      continue;
    }
    if (!isFunction(node) || node._numericStore !== undefined) continue;
    if (JUMP_FUNCTIONS.has(node.operator)) jump = true;
    if (node.operator !== 'Block' && node.operator !== 'Return') {
      const def = node.operatorDefinition;
      if (def === undefined || def.isUserFunctionDefinition || node.isScoped)
        return false;
    }
    pending.push(...node.ops);
  }
  return jump;
}

/**
 * The application `steps[0](steps[1](… steps[n-1](...args)))` of a
 * composition, as an unevaluated canonical expression. The last step takes
 * all the arguments, every other step the single result of the one after it
 * (Wolfram's `Composition[f, g, h][x, y]` is `f[g[h[x, y]]]`). A symbol step
 * is called by name, so a library head or a user function dispatches as in a
 * direct call; any other step (a function literal, a held callee) is applied
 * with `Apply`. Shared by `apply()` and the compilers, which lower the nested
 * call and so agree with the interpreter by construction.
 *
 * The call of a symbol step is boxed against the definition that the step
 * was boxed with (`callableBindingInContext`, `callableApplication`), as
 * the application of a symbol is in `makeLambda`. A definition of the same
 * name in the scope where the composition is applied (a block local `f`)
 * does not replace the function that the step names.
 */
export function composedApplication(
  ce: ComputeEngine,
  steps: ReadonlyArray<Expression>,
  args: ReadonlyArray<Expression>
): Expression {
  let value: ReadonlyArray<Expression> = args;
  let result: Expression | undefined;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    const name = sym(step);
    if (name !== undefined) {
      result = callableApplication(
        ce,
        name,
        [...value],
        callableBindingInContext(ce, name, ownCallableBinding(step), step),
        step
      );
    } else result = ce.function('Apply', [step, ...value]);
    value = [result];
  }
  return result ?? ce.function('Identity', [...args]);
}

/** The definition a symbol `step` was boxed with, in the form that
 * `callableBindingInContext` reads, or `undefined` when it has none. */
function ownCallableBinding(step: Expression): BoxedDefinition | undefined {
  return step.valueDefinition !== undefined
    ? { value: step.valueDefinition }
    : step.operatorDefinition !== undefined
      ? { operator: step.operatorDefinition }
      : undefined;
}

/**
 * True when each symbol step of the composition `fn` names, in the current
 * scope, the definition that `composedApplication` calls: the definition the
 * step was boxed with (`callableBindingInContext`). A compiler resolves a
 * call by its name in the scope of the compilation, so when a definition of
 * the same name hides the one the step names (a composition made with a
 * global `f`, compiled inside a scope that declares another `f`), the
 * compiled call would not call the function that the interpreter calls.
 * The compilers decline such a composition.
 */
export function compositionStepsResolveHere(fn: Expression): boolean {
  if (!isFunction(fn)) return true;
  const ce = fn.engine;
  return fn.ops.every((step) => {
    const name = sym(step);
    if (name === undefined) return true;
    return (
      callableBindingInContext(ce, name, ownCallableBinding(step), step) ===
      ce.lookupDefinition(name)
    );
  });
}

/**
 * The value of `call`, an application that `apply()` makes on the
 * asynchronous route (`ApplyOptions.awaitStatements`), as a `Promise`, as
 * for a function literal on that route. The call is evaluated with
 * `evaluateAsync`, so an operator that has only an `evaluateAsync` handler
 * is evaluated, with the abort signal, the effect handlers, the
 * evaluation-context stack and the precision window of the enclosing
 * evaluation, as each statement of a body is (`evaluateStatementsAsync`).
 * The `Promise` is typed as an `Expression` because `apply()` and the
 * function that `makeLambda` returns answer one on that route only.
 */
function awaitedApplication(
  call: Expression,
  options: ApplyOptions
): Expression {
  return call.evaluateAsync({
    signal: options.signal,
    numericApproximation: options.numericApproximation,
    _effects: options._effects,
    _contextStack: options._contextStack,
    _precisionWindow: options._precisionWindow,
  }) as unknown as Expression;
}

/**
 * Apply arguments to an expression which is either:
 * - a `["Function"]` expression
 * - the symbol for a function, e.g. `Sin`.
 *
 * When the literal DECLINES the application — it is not unrolled because it
 * re-entered itself with a symbolic argument (`SymbolicRecursion`), or a
 * strict engine was handed an invalid collection argument — the answer is
 * `declined` when the caller supplies one (the application as the caller
 * wrote it, `R(3, x, y)`, for a symbol bound to a literal), and otherwise an
 * inert `Apply` of the literal. A body that evaluates to an error value does
 * NOT decline: that error is the answer (`bodyResultValue`).
 *
 * An application that waits because the type of an argument does not decide an
 * annotation of the literal (`isUndecidedLiteralApplication`) has the same
 * answer: `declined` when the caller supplies one, otherwise the inert `Apply`.
 *
 * `lambdaCell` keeps the function that calls a function literal
 * (`makeLambda()`) between the calls of one caller (`literalApplier()`).
 * Without it, each call makes that function again.
 */
export function apply(
  fn: Expression,
  args: ReadonlyArray<Expression>,
  options?: ApplyOptions,
  errorPolicy: ErrorArgPolicy = 'bubble',
  declined?: Expression,
  lambdaCell?: LambdaCell
): Expression {
  // Rung 2: applying something that IS an error bubbles it (`err(x)`), as does
  // applying a function literal to an error argument.
  //
  // A bare SYMBOL callee is deliberately excluded here: it is dispatched below
  // through `ce.function(sym, args).evaluate()`, where the direct-call route
  // decides — bubbling for a user function, freezing for a built-in operator
  // (`err |> Sin` must stay `Sin(err)`, exactly like `Sin(err)`; operators are
  // rung 3). That is what keeps `x |> f` ≡ `f(x)` for every callee.
  if (errorPolicy === 'bubble' && !isSymbol(fn)) {
    const err = errorValue(fn) ?? firstErrorArg(args);
    if (err !== undefined) return err;
  }

  // `Composition(f, g)` applied is the nested call `f(g(…args))`, each step
  // through its own head (`composedApplication`). Under `.N()` the caller
  // has approximated the arguments already, and the approximation can lose
  // the exact value that a step reads (the float of `(25! − 1)/24!` is the
  // integer 25, so its `Floor` is 25, not 24). So the nested call takes the
  // written argument (`ApplyOptions.exactSources`) at each position where
  // one is recorded, and the approximated argument elsewhere. A recorded
  // source is pure (`exactArgumentSources`), so evaluating it again repeats
  // no effect. The application of a function literal uses a costly source
  // only through the activation of its parameter, which re-reads it near a
  // jump of the body; a composition has no activation, so it always uses
  // the source, at the cost of a second approximation of that argument.
  //
  // A composition with a free anonymous slot (`Composition(Sin, _)`) is not
  // a composition value: as for any other expression with a free slot, it
  // is the shorthand of a function of `_` (`_ ↦ Composition(Sin, _)`), and
  // it is applied below through `makeLambda`.
  if (isFunction(fn, 'Composition') && freeAnonymousSlots(fn).size === 0) {
    const sources = options?.exactSources;
    const callArgs =
      options?.numericApproximation === true &&
      sources !== undefined &&
      sources.length === args.length
        ? args.map((arg, i) => sources[i] ?? arg)
        : args;
    const call = composedApplication(fn.engine, fn.ops, callArgs);
    // On the asynchronous route (`awaitStatements`), the nested call is
    // awaited (`awaitedApplication`), so a step that has only an
    // `evaluateAsync` handler is evaluated.
    if (options?.awaitStatements) return awaitedApplication(call, options);
    return call.evaluate(
      options?.numericApproximation ? { numericApproximation: true } : undefined
    );
  }

  if (denotesFunction(fn) || isHeldCallee(fn))
    return fn.engine._fn('Apply', [fn, ...args]);

  if (isFunction(fn, 'Apply') && denotesFunction(fn.op1))
    return fn.engine._fn('Apply', [fn.op1, ...args]);

  const lambda =
    lambdaCell === undefined
      ? makeLambda(fn, errorPolicy)
      : (lambdaCell.lambda ??= makeLambda(fn, errorPolicy));
  const result = lambda?.(args, options);
  // An application with awaited statements (`awaitStatements`) answers a
  // `Promise`, which gives `undefined` when the application declines.
  if (isThenable(result))
    return (result as unknown as Promise<Expression | undefined>).then(
      (value) =>
        (isUndecidedLiteralApplication(value, fn) ? declined : undefined) ??
        value ??
        declined ??
        fn.engine.withEvaluationContext(options, () =>
          fn.engine.function('Apply', [fn, ...args])
        )
    ) as unknown as Expression;
  if (result)
    return isUndecidedLiteralApplication(result, fn)
      ? (declined ?? result)
      : result;
  return declined ?? fn.engine.function('Apply', [fn, ...args]);
}

/**
 * The positions of the parameters of the signature `sig` that map one rank:
 * declared `broadcastable<T>` where `T` can hold a list
 * (`slotMapsOneRank` in `boxed-expression/boxed-function.ts`). An element
 * of such a map binds whole, so an element with no value whose type does
 * not decide `T` makes the application wait (`ApplyOptions.mapElement`).
 */
function oneRankParamIndexes(sig: Type): number[] {
  if (typeof sig === 'string' || sig.kind !== 'signature') return [];
  const slots = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  return slots.flatMap(({ type }, i) =>
    typeof type === 'object' &&
    type.kind === 'broadcastable' &&
    !cannotHoldAList(type.elements)
      ? [i]
      : []
  );
}

/** The function that calls a function literal (`makeLambda()`), kept between
 * the calls of `apply()` that one caller makes for one literal. */
type LambdaCell = { lambda?: ReturnType<typeof makeLambda> };

/**
 * A function that applies `fn` to arguments, with the answer of
 * `apply(fn, args, options)`.
 *
 * The function that calls a function literal (`makeLambda()`) is made at the
 * first call and kept for the later ones, as the definition of a named
 * function keeps it (`applicable()`). `apply()` alone makes it at each call,
 * and with it the signature of the literal: each call parses the type
 * annotations of the parameters again. Use this function when one literal is
 * applied many times, for example the constructor function of a type.
 */
export function literalApplier(
  fn: Expression
): (args: ReadonlyArray<Expression>, options?: ApplyOptions) => Expression {
  const cell: LambdaCell = {};
  return (args, options) => apply(fn, args, options, 'bubble', undefined, cell);
}

/**
 * The arguments `args` of a call of a function literal whose parameter
 * operands are `params`, with the default operand of each parameter with a
 * default value (`["Optional", k, 2]`) that the call leaves out appended.
 *
 * Only a full call is completed: one whose arguments cover every parameter
 * before the first parameter with a default. A call with fewer arguments is
 * a partial application, and is returned unchanged. An argument that the
 * call supplies is kept, also when it is absent (`Missing`, `NaN`): a
 * default fills only a parameter that the call leaves out.
 */
export function literalArgumentsWithDefaults(
  params: ReadonlyArray<Expression>,
  args: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (args.length < requiredParameterCount(params)) return args;
  if (args.length >= params.length) return args;
  const added: Expression[] = [];
  for (let i = args.length; i < params.length; i++) {
    const d = optionalParameterDefault(params[i]);
    if (d === undefined) break;
    added.push(d);
  }
  return added.length === 0 ? args : [...args, ...added];
}

/**
 * Evaluate a sequence of statements, handling Return/Break/Continue.
 *
 * `lastStatementOptions` is either nothing (an exact evaluation) or a
 * numeric-approximation request, and it applies to the LAST statement only.
 * The value of the last statement is the value of the sequence, so it can be
 * computed numerically: a jump in it (`Floor(x)`, `x < 25`) then reads the
 * exact argument behind a parameter bound to a float, as at the top level
 * (`exact-argument-source.ts`). The statements before it always run
 * exactly: an intermediate value that a later statement reads (`a := √2;
 * a^2`) must not be rounded on the way. The request is forwarded by the
 * application of a user function (`resultStatementRequest`, `makeLambda`)
 * and by a `Block` evaluated with a numeric request (`evaluateBlock`,
 * `library/control-structures.ts`).
 *
 * Used by both:
 * - `evaluateBlock` in control-structures.ts (Block evaluation handler)
 * - `makeLambda` below (iterates body.ops directly instead of calling
 *   body.evaluate(), because body is a Block whose _localScope has param
 *   bindings from canonicalization — declared with type 'unknown' but no
 *   value. If body.evaluate() were called, Block would push its _localScope
 *   as the eval context, and lookup() would find those stale bindings
 *   before reaching the freshScope where actual param values live.)
 *
 * With `program`, the statements belong to an explicit Program. Each
 * statement is its own top-level
 * evaluation. Each statement after the first then starts a new top-level
 * evaluation (`beginTopLevelEvaluation`, `evaluation-epoch.ts`), so that a
 * result of a call whose head had no value, stored by an earlier statement,
 * resolves its head again when a later statement reads it
 * (`EVALUATED_UNRESOLVED_CALLS`, `boxed-function.ts`). A statement can
 * start an `evaluateAsync()` that it does not await; that evaluation runs
 * its later parts after this loop has moved on, and keeps the number it
 * started with, which its context stack carries (`beginAsyncEvaluation`,
 * `evaluation-epoch.ts`).
 */
export function evaluateStatements(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  lastStatementOptions?: { numericApproximation: true },
  program = false
): Expression {
  noteStatementListScope(ce);
  const run: StatementRun = { scope: ce.context.lexicalScope };
  let result: Expression = ce.Nothing;
  const last = ops.length - 1;
  for (let i = 0; i <= last; i++) {
    const op = ops[i];
    if (program && i > 0) beginTopLevelEvaluation(ce);
    // Debugger pause point (see `common/debug-hook.ts`): only statements
    // that originated from source (carrying `sourceOffsets`) fire — the
    // hook may BLOCK. One comparison per statement when no debugger is
    // attached.
    if (debugStatementHook !== undefined && op.sourceOffsets !== undefined)
      invokeDebugHook(() => debugStatementHook!(op));
    // Evaluate the statement. `Break`/`Continue` are inert registered
    // operators and `Return` is unregistered, so a literal control-flow
    // statement evaluates to itself with its operand evaluated.
    let failure: unknown;
    let overLimit = false;
    let reportingFrame = ce._deadlineFrame;
    if (program) recordProgramDeclaration(op, ce._epsilBatchId);
    try {
      if (program) checkDeadline(ce._deadlineFrame);
      // The runner of the `compile` mode of `executeEpsil()`, if any, runs
      // the statement as compiled code or evaluates it.
      const runner = program ? ce._epsilStatementRunner : undefined;
      const evaluate = () =>
        ce._boxingState.asProgramStatement(() =>
          runner === undefined
            ? op.evaluate(i === last ? lastStatementOptions : undefined)
            : runner.run(op, i, () =>
                op.evaluate(i === last ? lastStatementOptions : undefined)
              )
        );
      result =
        program && ce._epsilStatementTimeLimitMs !== undefined
          ? ce.withTimeLimit(
              { ms: ce._epsilStatementTimeLimitMs, label: 'epsil:statement' },
              evaluate
            )
          : program
            ? evaluate()
            : op.evaluate(i === last ? lastStatementOptions : undefined);
      result = undecidedStatementIf(ce, ops, i, result) ?? result;
      // A statement can make a collection over the allocation limit of the
      // run with no check after it (the last act of a handler): the
      // statement, not the next one, gets the error (`AllocationBudget`).
      if (program) checkAllocation(ce._allocationFrame);
      // The `elementLimit` of the run: a value over it ends the run.
      const refused = program
        ? statementCheckValue(ce, op, i, result)
        : undefined;
      if (refused !== undefined) {
        result = refused;
        overLimit = true;
      }
    } catch (error) {
      if (!program || isDebugHookFailure(error)) throw error;
      failure = error;
      reportingFrame = ce._deadlineFrame;
      result = programFailureValue(ce, error);
    }
    // A `Break` or a `Continue` that reaches the program is an error, and
    // the next statements run.
    if (program) result = strayLoopControl(ce, result, 'program');
    try {
      // Before the hooks below, so that they receive the error of a function
      // that the statement made break a contract.
      if (result.operator !== 'Error')
        result = afterFunctionAssignment(ce, run, op) ?? result;
      // Post-statement debugger hook (break-on-error-value); same guard shape
      // as the pre-statement hook above.
      if (
        debugStatementResultHook !== undefined &&
        op.sourceOffsets !== undefined
      )
        invokeDebugHook(() => debugStatementResultHook!(op, result));
      // The Epsil interpreter's hook, with the same guard: it reports a
      // nested statement whose value is discarded and holds an error.
      if (
        ce._epsilStatementResultHook !== undefined &&
        (program || op.sourceOffsets !== undefined)
      )
        ce._epsilStatementResultHook(
          op,
          result,
          program ? i : undefined,
          failure
        );
    } finally {
      if (program && isTimeoutCancellation(failure))
        ce._deadlineFrame = reportingFrame;
    }
    // Short-circuit on a control-flow result — whether the statement was a
    // literal `Break`/`Continue`/`Return` or *evaluated to* one (e.g.
    // `If(cond, Break)`). The control-flow expression itself is the block's
    // value, so it propagates through nested blocks up to the enclosing
    // `Loop` (which consumes `Break`/`Continue`) or function application
    // (which unwraps `Return` — see `unwrapReturn`).
    //
    // An `Error` VALUE short-circuits the same way: a non-final statement's
    // value is nobody's, so a refusal that is the statement's value (a
    // mistyped write, a `const` reassignment, a readonly protocol-property
    // set) would otherwise VANISH and execution would continue past the
    // fault — `executeEpsil` already surfaces exactly these as
    // `runtime-error` diagnostics for top-level statements; inside a
    // function body or block the error value propagating out IS the
    // diagnostic channel. Top-level `Error` operator only: a still-symbolic
    // statement carrying an embedded error operand is an ordinary inert
    // value, not a fault.
    const h = result.operator;
    if (
      h === 'Return' ||
      h === 'Break' ||
      h === 'Continue' ||
      (!program && h === 'Error') ||
      (program && isTimeoutCancellation(failure)) ||
      (program && ce._epsilStatementRunner?.stopped === true) ||
      overLimit
    )
      break;
  }
  return statementListValue(ce, ops, result);
}

/** The error value of the top-level statement `op` (at index `i` of its
 * `Program`) when the check of the run (`ce._epsilStatementCheck`, the
 * `elementLimit` of `executeEpsil()`) refuses its value `result`, else
 * `undefined`. A statement whose value is already an error is not checked:
 * it keeps its error. */
function statementCheckValue(
  ce: ComputeEngine,
  op: Expression,
  i: number,
  result: Expression
): Expression | undefined {
  const check = ce._epsilStatementCheck;
  if (check === undefined || result.operator === 'Error') return undefined;
  return check(op, i, result);
}

function hasJump(x: Expression, inLoop: boolean): boolean {
  if (!isFunction(x)) return false;
  const h = x.operator;
  if (h === 'Function') return false;
  if (h === 'Return') return true;
  if ((h === 'Break' || h === 'Continue') && !inLoop) return true;
  const loop = inLoop || h === 'Loop' || h === 'ParallelLoop';
  return x.ops.some((op) => hasJump(op, loop));
}

/**
 * The `incompatible-type` error (a `boolean` expected, at the condition)
 * when the statement `ops[i]` of a list of statements is an `If` from source
 * (it has `sourceOffsets`: Epsil) used as a statement, and its value
 * `result` is held because the condition of the `If`, or of an `If` of its
 * `else if` chain, is neither `True` nor `False`. Otherwise `undefined`.
 *
 * The `If` is a statement when its value is discarded (it is not the last
 * statement), or when a branch would transfer control out of the list.
 * The evaluator checks effects for all uses, including initializers.
 *
 * The `If` of the chain whose condition is undecided is the one whose
 * branches the held value keeps: `evaluateIf()` rebuilds the held `If`
 * around the evaluated condition and the same branches.
 */
function undecidedStatementIf(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  i: number,
  result: Expression
): Expression | undefined {
  const op = ops[i];
  if (!isFunction(result, 'If') || op.sourceOffsets === undefined)
    return undefined;
  // The last statement of a function body is under the return-type
  // annotation `Typed` (`isBindingStatement()`).
  const stmt = isFunction(op, 'Typed') ? op.op1 : op;
  // The branches of an `if` statement are blocks; those of the conditional
  // expression `a if c else b` are not.
  if (!isFunction(stmt, 'If') || !isFunction(stmt.op2, 'Block'))
    return undefined;
  const heldOps = result.ops;
  let node: Expression | undefined = stmt;
  let cond: Expression | undefined;
  // The frames of the error, innermost first: argument 1 of the `If` whose
  // condition is undecided, then the else branch (argument 3) of each `If`
  // of the chain before it.
  const frames = [{ operator: 'If', index: 1 }];
  while (cond === undefined && isFunction(node, 'If')) {
    const ops: ReadonlyArray<Expression> = node.ops;
    if (
      ops.length === heldOps.length &&
      ops.every((x, k) => k === 0 || x === heldOps[k])
    )
      cond = ops[0];
    else {
      node = ops.length === 3 ? ops[2] : undefined;
      frames.push({ operator: 'If', index: 3 });
    }
  }
  if (cond === undefined) return undefined;
  if (i === ops.length - 1) {
    if (!heldOps.slice(1).some((arm) => hasJump(arm, false))) return undefined;
  }
  return withErrorFrames(ce.typeError('boolean', undefined, cond), frames);
}

/** Convert ordinary Program statement throws to values. Cancellation stops
 * the sequence; a spent deadline is hidden while its diagnostics are built. */
function programFailureValue(ce: ComputeEngine, error: unknown): Expression {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof CancellationError) {
    if (isTimeoutCancellation(error)) ce._deadlineFrame = undefined;
    const cause = [
      'timeout',
      'step-budget',
      'iteration-limit-exceeded',
      'recursion-depth-exceeded',
    ].includes(String(error.cause))
      ? String(error.cause)
      : budgetCauseOf(error);
    return ce._fn('Error', [ce.string(message), ce.string(cause)]);
  }
  if (error instanceof Error && error.name === 'ConstantAssignmentError') {
    const name = (error as Error & { constantName: string }).constantName;
    return ce.error(['constant-assignment', name]);
  }
  if (error instanceof Error && error.name === 'ReadOnlyImportError') {
    const name = (error as Error & { importName: string }).importName;
    return ce.error(['read-only-import', name]);
  }
  return (
    containedWriteErrorValue(ce, error) ?? ce._fn('Error', [ce.string(message)])
  );
}

/** A run of a list of statements: the scope where its statements run, and
 * the earlier statements of the run that assigned a function literal to a
 * symbol, with the symbol. */
type StatementRun = {
  scope: Scope;
  assigned?: { name: string; literal: Expression }[];
};

/**
 * Statement `op` of the run `run` of a list of statements has run. When
 * `op` assigns a function literal to a symbol `h`, the signature of each
 * function that an earlier statement of the run assigned, and whose literal
 * applies `h`, is derived again, and `op` is added to `run.assigned`.
 * Returns the error value of the statement when a function derived again
 * breaks a contract, else `undefined`.
 *
 * The signature of a user function is derived when its `Assign` runs. The
 * derivation reads the operator definition of each function that the body
 * calls with a parameter of the function (`wholeCollectionParameterType()`,
 * `boxed-expression/effects-inference.ts`): when the slot of the callee
 * takes a whole collection, the slot of the parameter takes one too. In
 * `Block(Assign(q, a ↦ h(a)), Assign(h, t ↦ Count(t)), q([1, 2]))`, `h` has
 * no operator definition when `Assign(q, …)` runs, so the slot of `a` is a
 * scalar slot, and `q([1, 2])` applied `q` to each element: `Count(1)` and
 * `Count(2)` are errors. Derived again after `Assign(h, …)`, the slot of
 * `a` takes the list whole, and the value is `2`, as with the two `Assign`
 * in the other order, and as with `ce.assign()`, whose definitions are
 * derived again by `repairProvisionalDependents()`.
 *
 * A function whose signature changed is a callee that changed too, so the
 * functions that call it are derived again (`r` in `r(x) = q(x)`), in
 * passes: each pass derives again the functions that apply a name whose
 * signature changed in the pass before. A function can be derived in more
 * than one pass, when two of its callees change in different passes. The
 * number of passes is at most the number of entries plus one, so a cycle of
 * calls whose signatures do not settle ends.
 *
 * Only a function with an inferred signature is derived again. A function
 * with a declared signature does not depend on its callees. A literal with
 * an annotated parameter has a signature derived from the type of the
 * literal when it is assigned (`_derivedSignature`), and it is not derived
 * again here: `Block(Assign(q, (a, n: number) ↦ h(a) + n), Assign(h, t ↦
 * Count(t)), q([1, 2], 1))` still applies `q` to each element. An `Assign`
 * that is not a statement of the list (inside an `If` or a nested `Block`)
 * is not seen either.
 *
 * When the new definition of a function breaks a contract (a callee with a
 * `scope` effect makes the body write outside a function that does not
 * declare it), the function keeps its previous definition, and the error
 * is the value of the statement, as when the `Assign` of the function runs
 * after the `Assign` of its callee.
 */
function afterFunctionAssignment(
  ce: ComputeEngine,
  run: StatementRun,
  op: Expression
): Expression | undefined {
  if (!isFunction(op, 'Assign') || op.nops !== 2) return undefined;
  const target = op.op1;
  const literal = op.op2;
  if (!isSymbol(target) || !isFunction(literal, 'Function')) return undefined;
  const assigned = run.assigned;
  const name = target.symbol;
  let error: Expression | undefined;
  if (
    assigned !== undefined &&
    assigned.some((e) => e.name !== name && appliedNames(e.literal).has(name))
  )
    error = ce._inScope(run.scope, () =>
      deriveCallerSignatures(ce, assigned, name)
    );
  (run.assigned ??= []).push({ name, literal });
  return error;
}

/**
 * Derive again the signature of each function of `assigned` whose literal
 * applies `callee`, then of each function whose literal applies a function
 * whose signature changed, in passes (see `afterFunctionAssignment()`).
 * Called in the scope of the run, where each name resolves to the
 * definition that the statements of the run installed. Returns the error
 * value of the first contract that a new definition breaks, else
 * `undefined`.
 */
function deriveCallerSignatures(
  ce: ComputeEngine,
  assigned: ReadonlyArray<{ name: string; literal: Expression }>,
  callee: string
): Expression | undefined {
  let firstError: Expression | undefined;
  let changed = new Set([callee]);
  for (let pass = 0; changed.size > 0 && pass <= assigned.length; pass++) {
    const next = new Set<string>();
    for (const entry of assigned) {
      const heads = appliedNames(entry.literal);
      let applies = false;
      for (const name of changed)
        if (name !== entry.name && heads.has(name)) applies = true;
      if (!applies) continue;
      const def = ce.lookupDefinition(entry.name);
      if (def === undefined || !isOperatorDef(def)) continue;
      const opDef = def.operator;
      const literal = opDef._lambdaLiteral;
      if (!opDef.inferredSignature || literal === undefined) continue;
      const before = opDef.signature.toString();
      // `_update()` writes the signature and the literal before it checks
      // the effects contract, so a throw leaves the definition partly
      // updated. The snapshot restores the fields that an update with only
      // `evaluate` can write (`_rederivationSnapshot()`), not the types of
      // the captured bindings that `_update()` records for the check of a
      // later call (`noteDefinitionCapturedTypes()`): those are the types
      // at the time of the failed update.
      const snapshot = opDef._rederivationSnapshot();
      try {
        installRebuiltLiteral(ce, opDef, literal);
      } catch (e) {
        opDef._restoreRederivationSnapshot(snapshot);
        if (isEffectContractError(e))
          firstError ??= effectContractErrorValue(ce, e);
        else if (isTypeCompatibilityError(e))
          firstError ??= typeCompatibilityErrorValue(ce, e);
        else throw e;
        continue;
      }
      ce._noteStateEvent({
        kind: 'binding-repair',
        ...(isScratchBinding(ce, opDef) ? { scratch: true } : {}),
      });
      if (opDef.signature.toString() !== before) next.add(entry.name);
    }
    changed = next;
  }
  return firstError;
}

/** The names of the operators that `literal` applies, computed once per
 * literal. The canonical literal of a statement is the same object on each
 * run of the statement. */
const APPLIED_NAMES = new WeakMap<Expression, ReadonlySet<string>>();

function appliedNames(literal: Expression): ReadonlySet<string> {
  let names = APPLIED_NAMES.get(literal);
  if (names !== undefined) return names;
  const found = new Set<string>();
  // An expression can share a subexpression in more than one place: each
  // node is visited once.
  const seen = new Set<Expression>();
  const visit = (expr: Expression): void => {
    if (!isFunction(expr) || seen.has(expr)) return;
    seen.add(expr);
    found.add(expr.operator);
    for (const x of expr.ops) visit(x);
  };
  visit(literal);
  names = found;
  APPLIED_NAMES.set(literal, names);
  return names;
}

/**
 * True when the statement `stmt` is an assignment or a declaration (also
 * under the return-type annotation `Typed` of a function body): a statement
 * with no value. A list of statements that ends with one has the value
 * `Nothing` (`statementListValue()`), not the value that the statement
 * binds.
 */
export function isBindingStatement(stmt: Expression): boolean {
  const last = isFunction(stmt, 'Typed') ? stmt.op1 : stmt;
  return last.operator === 'Assign' || last.operator === 'Declare';
}

/**
 * The value of a list of statements `ops` whose last evaluated statement
 * gave `result`. An assignment or a declaration is a statement with no
 * value, so a list whose last statement is an `Assign` or a `Declare` (also
 * under the return-type annotation `Typed` of a function body) has the
 * value `Nothing`: `Block(Assign(b, 2))` is `Nothing`. A control-flow value
 * (`Return`, `Break`, `Continue`) and an `Error` are kept.
 */
function statementListValue(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  result: Expression
): Expression {
  const h = result.operator;
  if (h === 'Return' || h === 'Break' || h === 'Continue' || h === 'Error')
    return result;
  const lastOp = ops[ops.length - 1];
  if (lastOp === undefined) return result;
  return isBindingStatement(lastOp) ? ce.Nothing : result;
}

/** The scopes in which a list of statements has run
 * (`noteStatementListScope()`). */
const STATEMENT_LIST_SCOPES = new WeakSet<Scope>();

/**
 * True when a statement list (a `Program`, a `Block`, or a function body)
 * has run in `scope` through the shared synchronous or asynchronous sequencer.
 */
function isStatementListScope(scope: Scope): boolean {
  return STATEMENT_LIST_SCOPES.has(scope);
}

/** Record the current lexical scope as one where a list of statements runs
 * (`isStatementListScope()`). */
function noteStatementListScope(ce: ComputeEngine): void {
  STATEMENT_LIST_SCOPES.add(ce.context.lexicalScope);
}

/**
 * The asynchronous twin of `evaluateStatements`: each statement is awaited
 * with `evaluateAsync`, so a statement holding an asynchronous-only
 * application (an operator with only an `evaluateAsync` handler) is
 * evaluated instead of staying inert. Same debugger hooks, same
 * short-circuit on a control-flow or `Error` value. A numeric-approximation
 * request reaches a statement on this route exactly when it reaches it on
 * the synchronous route: `numericApproximation` applies to the last
 * statement only (see `evaluateStatements`).
 *
 * With `program`, each statement after the first starts a new top-level
 * evaluation, as on the synchronous route: the statement runs on a copy of
 * `contextStack` that carries a new number (`beginAsyncStatement`,
 * `evaluation-epoch.ts`). The number of an asynchronous evaluation is
 * carried by its context stack, so the new number does not change the
 * number of another asynchronous evaluation that runs at the same time, nor
 * the number of an evaluation that an earlier statement started and did
 * not await.
 */
export async function evaluateStatementsAsync(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  signal?: AbortSignal,
  effects?: EffectHandlers,
  contextStack?: EvaluateOptions['_contextStack'],
  numericApproximation?: true,
  precisionWindow?: EvaluateOptions['_precisionWindow'],
  program = false
): Promise<Expression> {
  // Before the first `await`, so the current lexical scope is still the
  // scope of these statements.
  noteStatementListScope(ce);
  // The scope is read before the first `await`: after an `await`, the
  // current scope can be the scope of another evaluation.
  const run: StatementRun = { scope: ce.context.lexicalScope };
  let result: Expression = ce.Nothing;
  const last = ops.length - 1;
  for (let i = 0; i <= last; i++) {
    const op = ops[i];
    const stack =
      program && i > 0 && contextStack !== undefined
        ? beginAsyncStatement(contextStack)
        : contextStack;
    if (debugStatementHook !== undefined && op.sourceOffsets !== undefined)
      invokeDebugHook(() => debugStatementHook!(op));
    // The fields of the Epsil run in which the evaluation of the list
    // started (`AsyncEvaluation.epsilRun`). After an `await`, the engine
    // holds the fields outside the run: each part of this loop that reads
    // or writes them runs in `inRun()`, which puts them in place.
    const epsilRun = asyncEvaluationOf(stack)?.epsilRun;
    const inRun = <T>(fn: () => T): T => withEpsilRun(ce, epsilRun, fn);
    // The hooks of a debugger that follows a run of `executeEpsilAsync()`
    // (`ExecuteEpsilAsyncOptions.debug`): the run waits while a debugger
    // pauses. Each hook is called with the state of the run in place, at
    // every statement: work that it starts before its first `await` is a
    // part of the run, and work after that `await` is not.
    const debugHooks = inRun(() => ce._epsilDebugHooks);
    if (
      debugHooks?.beforeStatement !== undefined &&
      op.sourceOffsets !== undefined
    ) {
      const at = debugStatementOf(ce, op, stack, effects, precisionWindow);
      await invokeDebugHookAsync(
        () => inRun(() => debugHooks.beforeStatement!(at)),
        debugClockOf(ce, stack)
      );
    }
    // `effects` is the host capability registry the enclosing asynchronous
    // evaluation captured, and `contextStack` its evaluation-context stack
    // (which holds the block scope); each statement must run with the same
    // ones (for a statement of a program, a copy of the stack with the same
    // frames and a new number).
    let failure: unknown;
    let overLimit = false;
    let reportingFrame = ce._deadlineFrame;
    if (program) inRun(() => recordProgramDeclaration(op, ce._epsilBatchId));
    // In a debug run, the deadline check and the statement span are made
    // on the frame of the statement, which is on the pause clock of the run.
    // After an `await`, the frame on the engine is the frame outside the run,
    // and a span made on it would count the pauses of the run.
    const ownFrame =
      debugClockOf(ce, stack) === undefined
        ? undefined
        : statementFrameOf(ce, stack);
    const inOwnFrame = <T>(fn: () => T): T => {
      if (ownFrame === undefined) return fn();
      const outside = ce._deadlineFrame;
      ce._deadlineFrame = ownFrame;
      try {
        return fn();
      } finally {
        ce._deadlineFrame = outside;
      }
    };
    try {
      if (program) inOwnFrame(() => checkDeadline(ce._deadlineFrame));
      if (signal?.aborted)
        throw new CancellationError({ cause: signal.reason });
      const evaluateOp = () =>
        op.evaluateAsync({
          signal,
          numericApproximation: i === last ? numericApproximation : undefined,
          _effects: effects,
          _contextStack: stack,
          _precisionWindow: precisionWindow,
        });
      // The runner of the `compile` mode of `executeEpsilAsync()`, if any,
      // runs the statement as compiled code or evaluates it, with the
      // deadline frame of the statement on the engine when it starts. After
      // an `await` of an earlier statement, the frame on the engine is the
      // frame outside the run: the frame of the statement is the one its
      // context stack carries, merged with a span around this call (the
      // statement time limit), as `runWithEvaluationEffects()` merges them.
      // An evaluation that the runner starts after a wait reads the same
      // frame, as `evaluateOp()` reads it when it starts.
      const runner = program
        ? inRun(() => ce._epsilStatementRunner)
        : undefined;
      const evaluate =
        runner === undefined
          ? evaluateOp
          : () => {
              const frame = mergeDeadlineFrames(
                ce._deadlineFrame,
                deadlineFrameOf(stack)
              );
              const inFrame = <T>(fn: () => T): T => {
                const outside = ce._deadlineFrame;
                ce._deadlineFrame = frame;
                try {
                  return fn();
                } finally {
                  ce._deadlineFrame = outside;
                }
              };
              return inFrame(() =>
                runner.runAsync(op, i, () => inFrame(evaluateOp), signal)
              );
            };
      result = await inRun(() =>
        inOwnFrame(() =>
          program && ce._epsilStatementTimeLimitMs !== undefined
            ? (() => {
                let pending!: Promise<Expression>;
                ce.withTimeLimit(
                  {
                    ms: ce._epsilStatementTimeLimitMs!,
                    label: 'epsil:statement',
                  },
                  () => {
                    pending = evaluate();
                  }
                );
                return pending;
              })()
            : evaluate()
        )
      );
      result = undecidedStatementIf(ce, ops, i, result) ?? result;
      // As on the synchronous route: the statement gets the error of a
      // collection that it made over the allocation limit as its last act.
      // After the `await`, the frame on the engine is the frame outside the
      // run, and `_allocationFrame` is the frame of the run.
      if (program) checkAllocation(ce._allocationFrame);
      // As on the synchronous route.
      const value = result;
      const refused = program
        ? inRun(() => inOwnFrame(() => statementCheckValue(ce, op, i, value)))
        : undefined;
      if (refused !== undefined) {
        result = refused;
        overLimit = true;
      }
    } catch (error) {
      if (!program || signal?.aborted || isDebugHookFailure(error)) throw error;
      failure = error;
      reportingFrame = ce._deadlineFrame;
      result = inRun(() => programFailureValue(ce, error));
    }
    try {
      // The report of the statement, with the fields of the run in place.
      inRun(() => {
        // As on the synchronous route.
        if (program) result = strayLoopControl(ce, result, 'program');
        // Before the hooks, as on the synchronous route.
        if (result.operator !== 'Error')
          result = afterFunctionAssignment(ce, run, op) ?? result;
        if (
          debugStatementResultHook !== undefined &&
          op.sourceOffsets !== undefined
        )
          invokeDebugHook(() => debugStatementResultHook!(op, result));
        if (
          ce._epsilStatementResultHook !== undefined &&
          (program || op.sourceOffsets !== undefined)
        )
          ce._epsilStatementResultHook(
            op,
            result,
            program ? i : undefined,
            failure
          );
      });
      const debugHooks = inRun(() => ce._epsilDebugHooks);
      if (
        debugHooks?.afterStatement !== undefined &&
        op.sourceOffsets !== undefined
      ) {
        const at = debugStatementOf(ce, op, stack, effects, precisionWindow);
        const value = result;
        await invokeDebugHookAsync(
          () => inRun(() => debugHooks.afterStatement!(at, value)),
          debugClockOf(ce, stack)
        );
      }
    } finally {
      if (program && isTimeoutCancellation(failure))
        ce._deadlineFrame = reportingFrame;
    }
    const h = result.operator;
    if (
      h === 'Return' ||
      h === 'Break' ||
      h === 'Continue' ||
      (!program && h === 'Error') ||
      (program && isTimeoutCancellation(failure)) ||
      (program && inRun(() => ce._epsilStatementRunner?.stopped === true)) ||
      overLimit
    )
      break;
  }
  return statementListValue(ce, ops, result);
}

/**
 * The statement `op` of an asynchronous statement list, as the debug hooks
 * of `executeEpsilAsync()` receive it (`EpsilDebugStatement`). `stack`,
 * `effects` and `precisionWindow` are those of the evaluation of `op`:
 * `inScope()` puts them in place, because when the hook runs, after an
 * `await`, the engine can hold those of another evaluation.
 */
function debugStatementOf(
  ce: ComputeEngine,
  op: Expression,
  stack: EvaluateOptions['_contextStack'] | undefined,
  effects: EffectHandlers | undefined,
  precisionWindow: EvaluateOptions['_precisionWindow'] | undefined
): EpsilDebugStatement {
  // Read once, when the statement is reached: `depth` and `inScope()` use
  // the same stack, and a later `inScope()` does not read the engine's state
  // of another evaluation.
  const contexts = stack ?? ce._evalContextStack;
  // The same fallback as `evaluateAsync()` (`abstract-boxed-expression.ts`).
  const handlers = effects ?? ce._evaluationEffects ?? ce.effects;
  // A watch runs with the deadline frame of the statement, merged with the
  // frame around the call of `inScope()`, and the time it runs is running
  // time of the run of the statement, during a pause too
  // (`withPauseSuspended()`).
  const frame = statementFrameOf(ce, stack);
  const clock = debugClockOf(ce, stack);
  const source = sourceOfOffsets(ce._epsilStatementSources, op.sourceOffsets);
  return {
    statement: op,
    range: op.sourceOffsets!,
    sourceContent: source?.content,
    sourceUrl: source?.url,
    depth: contexts.length,
    callDepth: callFrameCount(contexts),
    inScope: <T>(fn: () => T): T =>
      withPauseSuspended(clock, () => {
        const outside = ce._deadlineFrame;
        ce._deadlineFrame = mergeDeadlineFrames(outside, frame);
        try {
          return runWithEvaluationEffects(
            ce,
            handlers,
            fn,
            contexts,
            precisionWindow
          );
        } finally {
          ce._deadlineFrame = outside;
        }
      }),
  };
}

/** The deadline frame of a statement of an asynchronous statement list:
 * the frame of its context stack `stack`, or else the frame on the engine.
 * After an `await`, the frame on the engine can be the frame outside the
 * run of the statement. */
function statementFrameOf(
  ce: ComputeEngine,
  stack: EvaluateOptions['_contextStack'] | undefined
): DeadlineFrame | undefined {
  return deadlineFrameOf(stack) ?? ce._deadlineFrame;
}

/** The pause clock to which the pauses of the debug hooks at a statement
 * go (`PauseClock`): the clock of the debug run of the statement's Epsil
 * run (`AsyncEvaluation.epsilRun`), when the frame of the statement is on
 * it, and none otherwise. */
function debugClockOf(
  ce: ComputeEngine,
  stack: EvaluateOptions['_contextStack'] | undefined
): PauseClock | undefined {
  // The debug run of the Epsil run of the statement: after an `await`, the
  // engine holds the fields outside the run.
  const clock = withEpsilRun(
    ce,
    asyncEvaluationOf(stack)?.epsilRun,
    () => ce._epsilDebugRun?.clock
  );
  return clock !== undefined && statementFrameOf(ce, stack)?.paused === clock
    ? clock
    : undefined;
}

/**
 * Unwrap a `["Return", value]` expression to its value at a function
 * application boundary. `evaluateStatements` propagates `Return` wrapped so
 * that it can escape nested blocks and loops; the function boundary is where
 * it is consumed. A `Break` or a `Continue` that reaches the boundary is an
 * error (`strayLoopControl()`).
 */
function unwrapReturn(
  ce: ComputeEngine,
  expr: Expression,
  keepsLoopControl: boolean
): Expression {
  const value =
    expr.operator === 'Return' && isFunction(expr)
      ? expr.ops.length > 0
        ? expr.op1
        : ce.Nothing
      : expr;
  return keepsLoopControl ? value : strayLoopControl(ce, value);
}

/**
 * The value of a statement list whose value `expr` leaves a function body
 * (`boundary` is `'function'`) or is the value of a statement of a
 * `Program` (`'program'`): a `Break` or a `Continue` there has no loop to
 * take it, so it is the error `control-outside-loop`, with the `Break` or
 * the `Continue` as its site. The payload of the error code is the operator
 * and `boundary`. A `Break` that left a function body would otherwise end a
 * loop of the caller, and one that reached the `Program` would end the
 * program. Any other value is returned unchanged.
 */
function strayLoopControl(
  ce: ComputeEngine,
  expr: Expression,
  boundary: 'function' | 'program' = 'function'
): Expression {
  const h = expr.operator;
  if ((h !== 'Break' && h !== 'Continue') || !isFunction(expr)) return expr;
  return ce.error(['control-outside-loop', h, boundary], expr.toString());
}

/** The function literals that apply the guard or the body of a case of a
 * `Match` (`markCaseClosure()`). */
const CASE_CLOSURES = new WeakSet<Expression>();

/**
 * Mark `closure`, a function literal that applies the guard or the body of
 * a case of a `Match`, and return it. A case is a branch, not a function:
 * a `Break` or a `Continue` in it leaves the application of the literal
 * unchanged, to the loop around the `Match` (`strayLoopControl()` does not
 * apply).
 */
export function markCaseClosure<T extends Expression | undefined>(
  closure: T
): T {
  if (closure !== undefined) CASE_CLOSURES.add(closure);
  return closure;
}

/**
 * Make the call frame `frame` an activation of `bodyScope`, the scope of the
 * body of the literal that it applies: the frame holds the binding of each
 * parameter and of each local of the body (its static definition), and the
 * value of each in this call. A parameter has the value of its argument
 * (`parameters`, with the value of each), a local starts with no value, and
 * the `Declare` statement of the local writes its value there.
 *
 * `body` is the body that is applied. Its scope stands for `bodyScope`
 * (`registerFunctionValueScope()`), and its locals can have other names than
 * those of `bodyScope` (`renameCapturingBinder()`).
 */
function holdBodyLocals(
  frame: Scope,
  bodyScope: Scope,
  body: Expression,
  parameters: ReadonlyMap<BoxedValueDefinition, Expression> = new Map()
): void {
  const values = new Map<object, unknown>(parameters);
  for (const [name, binding] of body.localScope!.bindings) {
    if (!isValueDefinitionHalf(binding)) continue;
    const def = binding.value as BoxedValueDefinition;
    if (def._blockLocal !== true || def._programVariable) continue;
    frame.bindings.set(name, binding);
    values.set(def, undefined);
  }
  registerCallFrame(
    frame,
    bodyScope,
    values,
    body,
    nearestBindCall(body.engine)
  );
}

/**
 * Bind a parameter in a call frame's `freshScope`. When the literal has a
 * static binding for the parameter (the binding of its body scope), the
 * frame holds that definition and `parameters` gets its value for this call
 * (`holdBodyLocals()`, `docs/SCOPING-MODEL.md`): two calls in progress
 * share the definition and keep their values in their own activations.
 * Otherwise the frame declares a binding of its own with the value.
 *
 * The static binding is read from the PARAMETER OPERAND, a live reference to
 * the binding of the body scope, not from `bodyScope.bindings`.
 *
 * Only strict mode declares with the declared type (`inferred: false`); see
 * `typedBinding` for why an `unknown`/`any`/symbolic value still falls back to
 * the historical inferred binding.
 */
function declareParameterActivation(
  ce: ComputeEngine,
  name: string,
  param: Expression,
  value: Expression,
  freshScope: Scope,
  bodyScope: Scope | undefined,
  parameters: Map<BoxedValueDefinition, Expression>
): void {
  // The frame holds the static definition of the parameter, and its value
  // in this call (`holdBodyLocals()`).
  const staticDef = staticParameterBinding(param, name, bodyScope);
  if (staticDef !== undefined) {
    parameters.set(staticDef, value);
    freshScope.bindings.set(name, { value: staticDef });
    return;
  }
  const pType = typedBinding(ce, param, value);
  // A parameter binding does not refuse an argument that holds a failed
  // element (`[1, Error(…)]` at a parameter declared `list<number>`): the
  // body reads the failed element as a value. Only a declared variable
  // refuses it (`withoutFailedElementCheck`). An argument can be a closure
  // that writes outside itself, so the binding is marked as a local.
  if (pType !== undefined)
    withoutFailedElementCheck(() =>
      ce.declare(
        name,
        markLocalBinding({ value, type: pType, inferred: false }),
        freshScope
      )
    );
  else
    ce.declare(name, markLocalBinding({ value, inferred: true }), freshScope);
}

/** True when `binding` is a definition with a value half (`isValueDef`
 * lives in `utils.ts`, which this module cannot import). */
function isValueDefinitionHalf(binding: object): binding is { value: object } {
  return (
    'value' in binding &&
    (binding as { value?: unknown }).value !== undefined &&
    typeof (binding as { value?: unknown }).value === 'object'
  );
}

/** One name a call frame binds for one parameter. */
type ParameterBinding = {
  name: string;
  /**
   * The node that carries the name's declared type and its static binding: the
   * parameter operand itself for a plain (or `Typed`) parameter, and the
   * pattern's leaf SYMBOL for a destructured position. `bindParameterOperands`
   * points both at the body Block's own binding, which is what lets
   * `staticParameterBinding` read the definition straight off the node.
   */
  site: Expression;
  value: Expression;
  /**
   * The position of the parameter in the literal's parameter list, for a
   * plain (not destructuring) parameter. The `site` of a parameter with a
   * default value is the node inside its `Optional` wrapper, so the
   * position cannot be found again by searching the list for `site`.
   */
  index?: number;
};

/**
 * Expand a call's (parameter, argument) pairs into the name-level bindings its
 * frame installs, destructuring each `((p, q))` pattern parameter against its
 * argument.
 *
 * Returns the `Error` value instead when a pattern does not match its
 * argument's shape. That is the SAME error `let (p, q) = v` produces for the
 * same mismatch — both routes go through `collectTuplePattern`, and neither has
 * a mismatch-specific error of its own.
 */
function parameterBindings(
  params: ReadonlyArray<Expression>,
  args: ReadonlyArray<Expression>
): { leaves: ParameterBinding[]; error?: undefined } | { error: Expression } {
  const leaves: ParameterBinding[] = [];
  for (let i = 0; i < args.length && i < params.length; i++) {
    const param = params[i];
    if (!isDestructuringParameter(param)) {
      const name = functionLiteralParameterName(param);
      // A REST parameter's site is the symbol inside its `Spread` wrapper:
      // that node carries the binding the literal's body declares for the
      // name, which is what `staticParameterBinding` reads off it. A
      // parameter with a default value is read inside its `Optional`
      // wrapper.
      const site = restParameterSymbol(param) ?? optionalParameterTarget(param);
      if (name) leaves.push({ name, site, value: args[i], index: i });
      continue;
    }
    const pairs: [name: string, value: Expression][] = [];
    const err = collectTuplePattern(param, args[i], pairs);
    if (err) return { error: err };
    const sites = patternLeafSites(param);
    for (const [name, value] of pairs)
      leaves.push({ name, site: sites.get(name) ?? param, value });
  }
  return { leaves };
}

/**
 * The written arguments `sources` of a call of a literal with a rest parameter
 * at `restIndex`, one for each parameter: the source of the rest parameter is
 * the `List` of the sources of the arguments `args` that it collects.
 *
 * A re-read of one element evaluates the whole list. So an argument with no
 * source, or whose exact value can cost much more than its approximation (a
 * `Sum`), stands as its value when it reads no variable. With any other one,
 * the rest parameter has no source.
 */
function collectedRestSource(
  ce: ComputeEngine,
  sources: ReadonlyArray<Expression | undefined> | undefined,
  args: ReadonlyArray<Expression>,
  restIndex: number
): ReadonlyArray<Expression | undefined> | undefined {
  if (sources === undefined) return undefined;
  const collected = args.slice(restIndex).map((arg, i) => {
    const source = sources[restIndex + i];
    if (
      source !== undefined &&
      (isNumber(source) ||
        (isCheapWrittenArgument(source) && exactSizeWithin(source)))
    )
      return source;
    return isString(arg) || readsNoVariable(arg) ? arg : undefined;
  });
  const isWritten = collected.some(
    (source, i) =>
      source !== undefined && !isSameWritten(source, args[restIndex + i])
  );
  return [
    ...sources.slice(0, restIndex),
    isWritten && collected.every((source) => source !== undefined)
      ? ce.function('List', collected as Expression[])
      : undefined,
  ];
}

/** The written component behind each name that a destructuring parameter
 * binds, when the written argument of the parameter is a tuple. */
function destructuredSources(
  params: ReadonlyArray<Expression>,
  sources: ReadonlyArray<Expression | undefined>
): Map<string, Expression> {
  const components: [name: string, source: Expression][] = [];
  for (const [i, param] of params.entries()) {
    const source = sources[i];
    if (source === undefined || !isDestructuringParameter(param)) continue;
    if (!isLibraryOperator(source, 'Tuple')) continue;
    const pairs: [name: string, source: Expression][] = [];
    if (collectTuplePattern(param, source, pairs) === null)
      components.push(...pairs);
  }
  return new Map(components);
}

/** Each name a destructuring pattern binds, mapped to the leaf symbol NODE
 * that binds it. */
function patternLeafSites(pattern: Expression): Map<string, Expression> {
  const sites = new Map<string, Expression>();
  const walk = (p: Expression): void => {
    if (isFunction(p, 'Tuple')) {
      for (const el of p.ops) walk(el);
      return;
    }
    const n = sym(p);
    if (n !== undefined && n !== '_' && !sites.has(n)) sites.set(n, p);
  };
  walk(pattern);
  return sites;
}

/** The literal's OWN binding for a parameter: the operand's, falling back to
 * the body scope's for a literal whose operand was never bound to it (a
 * hand-built `Function` node that skipped `bindParameterOperands`). */
function staticParameterBinding(
  param: Expression,
  name: string,
  bodyScope: Scope | undefined
): BoxedValueDefinition | undefined {
  // A parameter with a default value is read inside its `Optional` wrapper.
  param = optionalParameterTarget(param);
  const site =
    restParameterSymbol(param) ??
    (isFunction(param, 'Typed') ? param.op1 : param);
  const def = (site as { valueDefinition?: BoxedValueDefinition })
    .valueDefinition;
  if (def !== undefined) return def;
  const binding = bodyScope?.bindings.get(name);
  return binding !== undefined && 'value' in binding
    ? binding.value
    : undefined;
}

/**
 * If `expr` is a bare symbol bound to a user-defined function literal (an
 * operator definition created by `helper(x) = …`), return the underlying
 * `Function` literal so the function can escape its defining scope as a
 * first-class value. Otherwise return `expr`.
 *
 * Must be called while the defining call frame is still pushed, so the
 * operator definition is reachable via `lookupDefinition`.
 */
export function resolveEscapingLambda(
  ce: ComputeEngine,
  expr: Expression
): Expression {
  if (!isSymbol(expr)) return expr;
  const def = ce.lookupDefinition(expr.symbol);
  if (def && 'operator' in def) {
    const literal = (def.operator as { _lambdaLiteral?: Expression })
      ._lambdaLiteral;
    if (literal !== undefined) return literal;
  }
  return expr;
}

/**
 * The value `value` that an `Assign` is about to store, with each symbol that
 * reads a VARIABLE OF THE RUN — a parameter of a call being evaluated, or a
 * local of a block being evaluated — replaced with the value that variable
 * holds now.
 *
 * A plain value is copied at the assignment. An evaluated value can still
 * name such a variable: a held operand (`If(x > y, x, 0)` with `y` free
 * evaluates to `If(y < 3, x, 0)`, its condition read with `x = 3` and its
 * branches held). When the variable is assigned again before
 * the stored value is read, the stored value read the NEW value: with
 * `r := If(x > y, x, 0); x := 100; r` inside `x ↦ …` called with `3`, the
 * call gave `If(y < 3, 100, 0)`, the condition read with one value and the
 * branch with the other. And a block local that the value names leaves the
 * block with it, unbound (`If(y < 3, b, 0)`). The value stored now names
 * the value instead: `If(y < 3, 3, 0)`.
 *
 * Below, `Deferred` stands for a lazy call that can run its operand later.
 * Not replaced:
 * - A function literal, at the root or nested: a closure keeps the
 *   variable, and reads its last value, as a closure over a global or a
 *   block local of the enclosing scope does.
 * - A lazy collection that was evaluated: `assignedValue` lists it, and a lazy
 *   collection that reads a local keeps the activation it was made in
 *   (`lazy-view-context.ts`). One in a part that was not evaluated (a branch of an
 *   undecided `If`) is replaced: `If(c, [k*n for n in 1..3], 0)` stores the
 *   value of `k`.
 * - Inside an operator that binds names (`Sum`, `Product`, a `Block`), an
 *   occurrence of a name that operator binds, in an operand where it is in
 *   scope: there the name is the operator's own variable (`Sum(k·b, k =
 *   1..3)` with a run variable `k` keeps its index `k`). The other names in
 *   its operands are replaced, so `If(c, Sum(b·k, k = 1..3), 0)` stores the
 *   value of `b`, and so is the index in the bounds of its own `Limits`
 *   clause, which read the enclosing variable (`Sum(x, Limits(x, 1, x))`
 *   stores the upper bound `3`). A name bound by a binder stays bound in
 *   the binders nested in it. The value of a `D`, a `Series`, an indefinite
 *   `Integrate` or a `JacobianMatrix` is a function of its variables, so the
 *   node is taken at their values (`calculusAtArgument()`): with `x = 3`,
 *   `If(c, D(x^2, x), 0)` stores `If(c, EvaluateAt(x ↦ D(x^2, x), 3), 0)`.
 * - The target of a storing operator (`STORING_OPERATORS`: `Assign`,
 *   `AddTo`, `Declare`): a name, not a read, so `Assign(b, 4)` keeps
 *   `b`. The index of an element target is a read: `AddTo(At(L, k), 7)`
 *   stores the value of `k`.
 * - Written names in quotations and prepared rule patterns. For example, with `x = 7`,
 *   `r := Rule(x, x + 1)` stores `Rule(x, 7 + 1)`, which still replaces `x`.
 * - A variable with no value, and any other symbol (a global, a constant).
 * - A read after a write in explicitly held code. In
 *   `Deferred(Block(Assign(n, 7), n))`, running the body must read the new
 *   value of `n`. An undecided conditional cannot defer such a write.
 * - A name that the formula of a calculus operator or a solver writes, in the
 *   whole formula: with `c = 0`, `r := Limit(j ↦ {c := 5j; c·j}, 2)` stores the
 *   formula as it is written. The operator can evaluate its formula more than
 *   once.
 * - A symbol bound to a constant definition that is not the binding of its
 *   name in the current scope: the library `Pi` in a result that the engine
 *   built (`Sum(1/n², n, 1, ∞)` is `π²/6`) inside a block whose local is
 *   named `Pi`. The evaluation of such a symbol reads its own constant, not
 *   the local, so the stored value must keep it.
 *
 * The values of a dictionary are read like the operands of a list.
 *
 * `assignedValue` applies it, so every store of a plain value does: `Assign`
 * to a name, each leaf of a destructuring `Assign` or `Declare`, and
 * `Declare` with a value.
 *
 * With `only`, the variables replaced are the locals of `only.scope`, the
 * names of `only.locals` (`resultOverRunLocals()`), and a function literal
 * that is not a function value is walked too. A function value that a call which
 * was not made applies or reads (the function of an `Apply`) has the variables
 * `only.captured` of `only.scope` replaced with their values
 * (`functionOverScope()`). With `only.closing`, `value` is a function value and
 * its body is walked, as a part of the replacement `only.closing` in progress.
 *
 * `code` is the code that runs now and whose value is `value`: the right-hand
 * side of an assignment, or a `Rule` with its operands as written. A symbol with
 * no definition in a part of `value` that is a part of `code` (a branch of an
 * undecided `If`) reads the innermost binding of its name, also when it is a
 * parameter of the call. Any other part can come from the caller, where the same
 * name is not that parameter (`bindingInContext()`).
 */
export function snapshotRunVariables(
  ce: ComputeEngine,
  value: Expression,
  only?: {
    scope: Scope;
    locals: ReadonlyArray<string>;
    captured: ReadonlyArray<string>;
    closing?: ScopeClosing;
  },
  code?: Expression
): Expression {
  // A list with a numeric store holds numbers only, and a read of its
  // operands would box each one.
  if (
    (!isSymbol(value) && !isFunction(value) && !isDictionary(value)) ||
    isConstructedQuotation(value) ||
    value.isLazyCollection ||
    (isFunction(value) && value._numericStore !== undefined)
  )
    return value;
  // A list or a tuple of numbers, strings, booleans, records and tagged
  // values of such data (`_isValueData()`, decided once per node) names no
  // variable of the run: its only symbols are the library constants `True`
  // and `False`, and its only heads are the constructors of nominal types. The
  // walk below visits every element, and a loop that appends to a list
  // (`out = [...out, v]`) stores the whole list at each turn (CE-3494).
  if (isFunction(value) && value._isValueData()) return value;
  // The formula of a numerical operator is read in its variable, as in
  // `bindingKeyedSubs()`: with the local `c` that holds `x`,
  // `NIntegrate(x ↦ x + c, 0, 1)` is the integral of `2x`.
  const numerical =
    only?.closing === undefined
      ? openedNumericalOperands(value, runVariablesIn(ce, value, only))
      : undefined;
  if (numerical !== undefined) value = numerical.opened;
  const writesOf = namesWrittenBy();
  const writesOfFormula = namesWrittenBy({ inFunctions: true });
  // Check nested computations too. A write local to one deferred body
  // can affect later operands in that body alone.
  const anyWrite = holdsStore(value);
  // A variable of the run is a parameter of a function literal, whose value
  // a call holds, the variable of a loop or of another binder, whose value
  // an iteration holds, or a binding of the scope of a list of statements
  // being run (`isStatementListScope`: a `Block`, a function body).
  //
  // The value of the variable of the run that `name` (bound to `own`, the
  // definition the occurrence carries) reads now, or `undefined` when it does
  // not read one.
  // The occurrence was resolved to `binding` by the caller: a symbol by its
  // data binding (`bindingInContext`), the head of a call by its callable
  // binding (`callableBindingInContext`), which a later declaration of the
  // same name that is not the one the call was bound to cannot shadow.
  const runValue = (
    name: string,
    binding: BoxedDefinition | undefined,
    over: (held: Expression, def: BoxedValueDefinition) => Expression
  ): Expression | undefined => {
    if (binding === undefined || !('value' in binding)) return undefined;
    const def = binding.value;
    // `storedValue` does not test the value shield. The name stays a symbol, as
    // its evaluation gives: with `x := 5` hidden, `let a = u` for `u = x` holds
    // `x`.
    if (only === undefined && valueIsHidden(def)) return undefined;
    if (only !== undefined) {
      if (
        !only.locals.includes(name) ||
        only.scope.bindings.get(name) !== binding
      )
        return undefined;
    } else if (!isFunctionLiteralParameter(def) && !isBinderVariable(def)) {
      let scope: Scope | null = ce.context.lexicalScope;
      while (scope && scope.bindings.get(name) !== binding)
        scope = scope.parent;
      if (!scope || !isStatementListScope(scope)) return undefined;
    }
    // A variable whose value names the variable itself (`t := t + 1` with
    // `t` given no value first: its value is `t + 1`) is a symbol in that
    // value, and the stored value already reads it as one: replacing it
    // would add its value once more (`t + 2` would become `t + 3`). A symbol
    // of the caller with the same name is another variable: with `let k = c`
    // and `c = k + 1`, the local `k` of a result is replaced. A function value
    // that calls itself reads its own name in the activation that it keeps, so
    // it is put in place of the name as any other function value.
    const held = def.storedValue;
    if (held === undefined) return undefined;
    if (!keepsActivation(held) && readsDefinition(held, name, def))
      return undefined;
    return over(held, def);
  };
  // `held` with the variables `only.captured`, and the ones of the calls, the
  // blocks and the iterations that have ended, replaced in its functions.
  const closing: ScopeClosing = only?.closing ?? {
    scope: only?.scope,
    names: only?.captured ?? [],
    full: new Map(),
    withoutFormulas: new Map(),
    sizes: new Map(),
  };
  // A called function can occur both inside and outside Solve in one
  // branch. Inside Solve(f(x), x), a read of x in f is the unknown, even
  // when the enclosing call has a parameter x. Cache each version separately.
  const byVariables = new Map<string, ScopeClosing>();
  const overScope = (
    held: Expression,
    variables = formulaVariables
  ): Expression => {
    if (variables.size === 0) return functionOverScope(held, closing);
    const key = keyOf(variables);
    let context = byVariables.get(key);
    if (!context) {
      context = { ...closing, full: new Map(), variables };
      byVariables.set(key, context);
    }
    return functionOverScope(held, context);
  };
  // True when `held`, the value of the variable `def`, is a function whose names
  // are not the ones of the call that declares the variable.
  const isOfAnotherCall = (
    held: Expression,
    def: BoxedValueDefinition | undefined
  ): boolean =>
    isArgumentFunction(held, def) ||
    (def !== undefined &&
      capturedActivationOf(held) !== undefined &&
      !isMadeInCallOf(held, def, only?.scope ?? ce.context.lexicalScope));
  // The value `held` of the variable `def` in a call that was not made. A
  // function that is an argument of the call has the names of the caller, and
  // none of them is the variable of a calculus operator around it.
  const heldInCall = (
    held: Expression,
    def?: BoxedValueDefinition
  ): Expression => {
    if (isOfAnotherCall(held, def)) return overScope(held, NO_NAMES);
    const next = overScope(held);
    return def !== undefined && capturedActivationOf(held) !== undefined
      ? asLocalFunction(next)
      : next;
  };
  // `overScope()` with only the variables that hold a function replaced. In
  // the operand of a calculus operator, a name of a formula that is the variable
  // of the operator is that variable, and a name of a function is not
  // (`docs/SCOPING-MODEL.md`, "The arguments of a call"). The free names of
  // this function are the ones that the operator must not capture.
  const overScopeWithoutFormulas = (held: Expression): Expression =>
    functionOverScope(held, closing, false);
  // True while the walk is in a call that was not made: the application of a
  // function value, or an operation whose value is a scalar. A function in it
  // is used by the call. A function elsewhere (an element of a list, the value
  // of a branch) can be the value itself: it keeps its variables, which another
  // function can write.
  let inCall = only?.closing !== undefined;
  // The variables of the calculus operators around the node of the walk, less
  // the ones that a binder of another kind below the operator hides.
  let formulaVariables: ReadonlySet<string> = NO_NAMES;
  // The scope that the names with no definition at the node of the walk are
  // read from: the one of the innermost node around them that has a scope. The
  // operand `f` of `NIntegrate(f, 0, 1)` and the stages of a `Pipe` have no
  // definition, and the evaluation looks their names up. `undefined` where they
  // are not such reads: in a quotation, and in an argument of the call, whose
  // names are the ones of the caller.
  let unboundScope: Scope | undefined;
  const callArguments =
    only === undefined ? undefined : argumentsOf(only.scope);
  const unboundDefinition = (name: string): BoxedDefinition | undefined => {
    for (let s: Scope | null | undefined = unboundScope; s; s = s.parent) {
      const binding = s.bindings.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  };
  const unboundVariable = (name: string): BoxedValueDefinition | undefined => {
    const binding = unboundDefinition(name);
    return binding !== undefined && 'value' in binding
      ? binding.value
      : undefined;
  };
  // True while the walk is in a part of `code`, which keeps its operands as
  // written.
  let inCode = false;
  let codeNodes: ReadonlySet<Expression> | undefined;
  // True while the walk is in a `Rule` that was made (`isConstructedRule()`).
  let inMadeRule = false;
  // True when `value` is a `Rule` that is being made (`constructedRule()`).
  const isRule = value === code && isLibraryOperator(value, 'Rule');
  // `inCode` for the operands of `e`. Only a node with a raw operand can hold a
  // name with no definition, so the nodes of `code` are listed when the walk
  // meets the first one.
  const isInCode = (e: Expression & FunctionInterface): boolean => {
    if (code === undefined) return false;
    if (inCode || e === code) return true;
    // A read of the operands of a numeric store would box each number.
    if (e._numericStore !== undefined) return false;
    if (e.ops.every((op) => op.isCanonical)) return false;
    codeNodes ??= functionNodesOf(code);
    return codeNodes.has(e);
  };
  // The binding that a name of `code` with no definition reads. A value that has a
  // raw name of the caller cannot take the place of a parameter: a later
  // assignment, and the end of the call (`bindingKeyedSubs()`), read a raw name
  // by name, and would put a variable of this call in the argument. A `Rule` needs
  // its values now, in every case.
  const innermostBinding = (name: string): BoxedDefinition | undefined => {
    const binding = ce.lookupDefinition(name);
    if (
      value !== code &&
      binding !== undefined &&
      'value' in binding &&
      binding.value.storedValue !== undefined &&
      hasRawName(binding.value.storedValue)
    )
      return bindingInContext(ce, name, undefined);
    return binding;
  };
  // The function literals that are the formula of a calculus operator.
  const formulaLiterals = new Set<Expression>();
  const current = (
    s: Expression & { symbol: string },
    over: (held: Expression, def?: BoxedValueDefinition) => Expression
  ): Expression => {
    // The value of the name of a function keeps that function: it is not a
    // read of what the name holds now.
    if ((s as { _isFunctionValue?: boolean })._isFunctionValue) return s;
    if (only === undefined) {
      const constant = heldConstantValue(s);
      if (constant !== undefined) return over(constant);
    }
    // A free name (`isFreeName()`, `binding-unit.ts`) reads the binding
    // that its name resolves to, which is never a parameter of a call or the
    // variable of a binder (`freeBinding()`).
    const own =
      s.valueDefinition ??
      (s.operatorDefinition === undefined && !isFreeName(s)
        ? unboundVariable(s.symbol)
        : undefined);
    const definition = own ?? s.operatorDefinition;
    const binding = isFreeName(s)
      ? freeBinding(s)
      : inCode && definition === undefined
        ? innermostBinding(s.symbol)
        : bindingInContext(ce, s.symbol, definition);
    // An occurrence bound to a constant reads the value of its own
    // definition, whatever binding of the same name the scope chain holds
    // (the `isConstant` branch of `BoxedSymbol.evaluate()`). So a result
    // that the engine built with the library `Pi`, assigned in a block that
    // declares a local `Pi`, keeps the library constant. A binding that is an
    // activation of the occurrence's own definition (a constant block local
    // cloned for one run on the asynchronous route) is the same binding
    // (`sameBindingDef()`), and its value is read as before.
    if (
      own?.isConstant === true &&
      binding !== undefined &&
      'value' in binding &&
      !sameBindingDef(binding.value, own)
    )
      return s;
    // With `only`, the occurrence must be bound to the local itself: a value
    // made outside the block that names a global `y` keeps it, also when the
    // block declares a local `y`.
    if (
      only !== undefined &&
      (own === undefined ||
        binding === undefined ||
        !('value' in binding) ||
        !sameBindingDef(binding.value, own))
    )
      return s;
    // Without `only`, an occurrence bound to an outer variable is not a read
    // of the local that its name resolves to here: the outer `k` in the value
    // `k + 1` of `let k = k + 1` stays when `k = k + 1` stores `k + 2`.
    if (
      own !== undefined &&
      !isFreeName(s) &&
      binding !== undefined &&
      'value' in binding &&
      !sameBindingDef(binding.value, own)
    )
      return s;
    return runValue(s.symbol, binding, over) ?? s;
  };
  // The function value that the head of the call `e` reads now, or
  // `undefined` when the head is not a variable of the run.
  const headValue = (
    e: Expression & FunctionInterface,
    over: (
      held: Expression,
      def?: BoxedValueDefinition
    ) => Expression = heldInCall
  ): Expression | undefined => {
    if (only === undefined) {
      const constant = heldConstantValue(e);
      if (constant !== undefined) return over(constant);
    }
    const own =
      e.valueDefinition ??
      (e.operatorDefinition === undefined && !isFreeCallHead(e)
        ? unboundVariable(e.operator)
        : undefined);
    const headLocal =
      only === undefined ? undefined : only.scope.bindings.get(e.operator);
    if (
      only !== undefined &&
      (own === undefined ||
        headLocal === undefined ||
        !('value' in headLocal) ||
        !sameBindingDef(headLocal.value, own))
    )
      return undefined;
    return runValue(
      e.operator,
      callableBindingInContext(
        ce,
        e.operator,
        own !== undefined
          ? { value: own }
          : e.operatorDefinition !== undefined
            ? { operator: e.operatorDefinition }
            : undefined,
        e
      ),
      over
    );
  };
  // The values that the variables of the calculus node `e` hold: `e` binds
  // their names, and its value is read at them (`pointVariables()`).
  const pointValues = (
    e: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): ParameterSub[] => {
    const subs: ParameterSub[] = [];
    if (!isCalculusNodeWithVariable(e)) return subs;
    for (const { name, def } of pointVariables(e)) {
      if (shadowed?.has(name) || def.isConstant) continue;
      const binding = bindingInContext(ce, name, def);
      if (
        binding === undefined ||
        !('value' in binding) ||
        !sameBindingDef(binding.value, def)
      )
        continue;
      const held = runValue(name, binding, (value) => value);
      if (held !== undefined) subs.push([def, name, held, false]);
    }
    return subs;
  };
  const stateOf = calculusStateOf(value);
  const points = new Map<Expression, DerivativePoint>();
  // The node of `value` that each node of a renamed copy was made from.
  const renamedFrom = new Map<Expression, Expression>();
  // True while the walk is in a renamed copy of a held node: every node of the
  // copy is held, also one that the canonical form moved, which has no node in
  // `renamedFrom`.
  let inHeldCopy = false;
  // The names that are shadowed at the node of the walk only because held code
  // writes them before it. They capture no name of a value.
  let writtenAbove: ReadonlySet<string> = NO_NAMES;
  const stateAt = (e: Expression): CalculusState => {
    if (inHeldCopy) return 'held';
    let written = e;
    for (
      let before = renamedFrom.get(written);
      before !== undefined;
      before = renamedFrom.get(written)
    )
      written = before;
    return stateOf(written);
  };
  // The calculus node `e`, whose operands are now `ops`, taken at the values
  // of its variables, as the end of a call takes it (`bindingKeyedSubs()`).
  // `undefined` when `e` reads no variable of the run.
  const atPointValues = (
    e: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const subs = pointValues(e, shadowed);
    if (subs.length === 0) return undefined;
    // A name of a value that is the variable of a calculus operator around `e`
    // is that variable.
    const capturing = new Set(
      [...(shadowed ?? [])].filter(
        (name) => !formulaVariables.has(name) && !writtenAbove.has(name)
      )
    );
    const state = stateAt(e);
    if (state === 'unknown') return undefined;
    try {
      return calculusAtArgument(points, e, ops, subs, capturing, e, true);
    } catch (error) {
      if (!(error instanceof UnavoidableCapture)) throw error;
      return undefined;
    }
  };
  // One memo entry per node and set of shadowed names: a subexpression
  // shared by several operands is rewritten once per set.
  const memo = new Map<Expression, Map<string, Expression>>();
  const keyOf = (shadowed: ReadonlySet<string> | undefined) =>
    shadowed === undefined ? '' : [...shadowed].sort().join('\u001f');
  const scopeKeys = new Map<Scope | undefined, number>();
  const scopeKey = (): number => {
    let key = scopeKeys.get(unboundScope);
    if (key === undefined) scopeKeys.set(unboundScope, (key = scopeKeys.size));
    return key;
  };
  const closed = new Set<Expression>();
  const walk = (
    e: Expression,
    shadowed: ReadonlySet<string> | undefined,
    // True for the function literal that a prepared calculus node holds as
    // its formula: it is not a function value.
    isFormula = false
  ): Expression => {
    if (isSymbol(e)) {
      if (shadowed?.has(e.symbol)) return e;
      const result = current(e, inCall ? heldInCall : (held) => held);
      // A name of a rule with no value now (a function, a symbol) is bound here,
      // not where the rule is applied.
      if (isRule && result === e && !e.isCanonical) return e.canonical;
      if (result === e || e.isCanonical || shadowed === undefined)
        return result;
      // A binder with no scope that could not be renamed would capture a name
      // of the value: the name stays.
      for (const name of freeNamesOf(result))
        if (shadowed.has(name) && !formulaVariables.has(name))
          return isRule ? e.canonical : e;
      return result;
    }
    if (!isFunction(e) && !isDictionary(e)) return e;
    const inCodeAround = inCode;
    const inMadeRuleAround = inMadeRule;
    if (isFunction(e)) inCode = isInCode(e);
    if (only === undefined && isConstructedRule(e)) inMadeRule = true;
    const result = walkNode(e, shadowed, isFormula);
    inCode = inCodeAround;
    inMadeRule = inMadeRuleAround;
    return result;
  };
  // The function literal `e` of a `Rule` that is being made. The operands of
  // the rule are raw, and a raw literal is boxed where the rule is applied: its
  // names would be read there. The value of the literal keeps the scope of the
  // rule. A literal that names a wildcard of the pattern, or the variable of a
  // binder around it, has no value yet: it stays raw, with the values of its
  // other names in place, and so does a literal that a call of the replacement
  // uses, unless it writes a variable. A name that a raw literal writes stays a
  // name.
  const ruleLiteral = (
    e: Expression & FunctionInterface,
    shadowed: ReadonlySet<string> | undefined
  ): Expression => {
    if (![...freeNamesOf(e)].some((name) => shadowed?.has(name)))
      return captureAtCreation(ce, e.canonical) ?? e.canonical;
    const inCallAround = inCall;
    inCall = true;
    const result = walkParts(
      e,
      new Set([...(shadowed ?? []), ...writesOfFormula(e)]),
      false
    );
    inCall = inCallAround;
    return result;
  };
  const walkNode = (
    e: Expression & (FunctionInterface | DictionaryInterface),
    shadowed: ReadonlySet<string> | undefined,
    isFormula: boolean
  ): Expression => {
    // With `only`, the names that a `HoldValues` shielded stay symbols in
    // its value, wherever the value is in the result (`noteShieldedResult`).
    const shield = only === undefined ? undefined : SHIELDED_RESULTS.get(e);
    if (shield !== undefined)
      shadowed = new Set([...(shadowed ?? []), ...shield]);
    if (isFunction(e)) {
      // Each use of a stored rule writes the variable of the function.
      if (
        inMadeRule &&
        !isRule &&
        e.operator === 'Function' &&
        writesOfFormula(e).size > 0
      )
        return e;
      // With `only`, a literal that was not evaluated (a branch of an
      // undecided `If`) is no function value: its locals are replaced too
      // (`resultOverRunLocals()`). At an assignment, such a literal can be the
      // value itself, and is then a closure. In a call that was not made, it is
      // used by the call only.
      if (
        e.operator === 'Function' &&
        !isFormula &&
        ((only === undefined && !inCall) || keepsActivation(e))
      ) {
        if (!inCall)
          return isRule && !keepsActivation(e) ? ruleLiteral(e, shadowed) : e;
        const own = overScope(e);
        // A binder around the function would capture a name of a value: the
        // function keeps its variables, and reads them in its activation.
        if (own !== e && shadowed !== undefined) {
          const before = freeNamesOf(e);
          const closedNames = freeNamesOf(overScopeWithoutFormulas(e));
          for (const name of freeNamesOf(own))
            if (
              shadowed.has(name) &&
              !before.has(name) &&
              (!formulaVariables.has(name) || closedNames.has(name))
            )
              return e;
        }
        return own;
      }
      if (
        isRule &&
        inCall &&
        e.operator === 'Function' &&
        !isFormula &&
        writesOfFormula(e).size > 0
      )
        return ruleLiteral(e, shadowed);
      // An error is not evaluated again: the expression it holds says
      // where it failed, with the names the program wrote (`i <= m`).
      if (only !== undefined && e.operator === 'Error') return e;
      if (isConstructedQuotation(e)) return e;
      if (
        e.isLazyCollection &&
        (!isHeldView(e) || (only === undefined && STORED_VIEWS.has(e)))
      )
        return e;
      if (e._numericStore !== undefined) return e;
    }
    const unboundScopeAround = unboundScope;
    if (callArguments?.has(e)) unboundScope = undefined;
    if (isFunction(e) && e.localScope !== undefined)
      unboundScope = e.localScope;
    const written = isFunction(e) ? writtenVariables(e) : NO_NAMES;
    const variablesAround = formulaVariables;
    // A name of the argument `c` in `Factor(x^2 - c, x)` is the variable `x`.
    if (written.size > 0 && POLYNOMIAL_OPERATORS.has(e.operator))
      formulaVariables = new Set([...variablesAround, ...written]);
    const result = walkParts(
      e,
      written.size === 0
        ? shadowed
        : new Set([...(shadowed ?? []), ...written]),
      isFormula
    );
    formulaVariables = variablesAround;
    unboundScope = unboundScopeAround;
    return result;
  };
  const walkParts = (
    e: Expression & (FunctionInterface | DictionaryInterface),
    shadowed: ReadonlySet<string> | undefined,
    isFormula: boolean
  ): Expression => {
    const inherited = inCall;
    const scopeAround = unboundScope;
    const variablesAround = formulaVariables;
    const writtenAround = writtenAbove;
    const key = `${inherited ? '1' : '0'}${inHeldCopy ? '1' : '0'}${inCode ? '1' : '0'}${scopeKey()}\u001e${keyOf(variablesAround)}\u001e${keyOf(writtenAbove)}\u001e${keyOf(shadowed)}`;
    const hit = memo.get(e)?.get(key);
    if (hit !== undefined) return hit;
    const isCalculus =
      isFunction(e) &&
      isFormulaHead(e.operator) &&
      isLibraryOperator(e, e.operator);
    if (isCalculus && isFunction(e.op1, 'Function')) formulaLiterals.add(e.op1);
    const holdsFormula = isCalculus || formulaLiterals.has(e);
    const ownVariables: ReadonlySet<string> = holdsFormula
      ? new Set([
          ...boundVariableNames(e),
          ...(isCalculus ? formulaVariableNames(e.operator, e.ops) : []),
        ])
      : NO_NAMES;
    // The names in each function that `over` puts in place that rename a variable
    // of `e`.
    const callerNames = new Map<Expression, ReadonlySet<string>>();
    // The variables of the operators in `e` around each part (`formulaVariablesIn()`).
    let variablesIn: ReadonlyMap<Expression, ReadonlySet<string>> | undefined;
    const over = (
      held: Expression,
      def?: BoxedValueDefinition,
      occurrence?: Expression
    ): Expression => {
      const next = heldInCall(held, def);
      if (isOfAnotherCall(held, def)) {
        if (ownVariables.size > 0)
          callerNames.set(next, freeNamesOfArgument(next));
        return next;
      }
      const isLocal = localFunctionSource(next) !== undefined;
      let variables = ownVariables;
      if (isLocal && occurrence) {
        variablesIn ??= formulaVariablesIn(e);
        const inner = variablesIn.get(occurrence);
        if (inner?.size) variables = new Set([...ownVariables, ...inner]);
      }
      if (variables.size === 0 || (next === held && !isLocal)) return next;
      // A solver holds raw calls, and so does another operator whose formula has
      // the value of a parameter. closeFormula inserts their functions before
      // the operand walk reaches them. A name left in place by the formula
      // belongs to the operator and must not cause it to rename its variable.
      if (
        isFunction(e) &&
        (isLocal || isSolverHead(e.operator)) &&
        isFunction(held, 'Function')
      ) {
        const kept = overScope(
          held,
          new Set([...variablesAround, ...variables])
        );
        const local = isLocal ? asLocalFunction(kept) : kept;
        // Another name than a variable of the formula is captured by a binder.
        const captured = [...freeNamesOf(local)].filter(
          (name) => !variables.has(name)
        );
        callerNames.set(
          local,
          new Set([...callerNamesOf(held, overScope), ...captured])
        );
        return local;
      }
      for (const name of freeNamesOf(next))
        if (ownVariables.has(name)) return overScopeWithoutFormulas(held);
      return next;
    };
    // True when a derivative below the operator `e` is taken at an argument of
    // the call that names a variable of `e`.
    let readsArgument = false;
    const valueAt = (sym: Expression & { symbol: string }) => {
      const value = current(sym, (held, def) => over(held, def, sym));
      return value === sym ? undefined : value;
    };
    const callValueAt = (app: Expression) => {
      const value = isFunction(app)
        ? headValue(app, (held, def) => over(held, def, app))
        : undefined;
      return value?.type.matches('function') ? value : undefined;
    };
    let renamed = isCalculus
      ? withFormulaNameCalled(e, (sym) => {
          const value = current(sym, (held) => held);
          return value === sym || shadowed?.has(sym.symbol) ? undefined : value;
        })
      : undefined;
    if (renamed !== undefined) renamedFrom.set(renamed, e);
    // The written variable of a numerical operator keeps its name.
    else if (numerical?.keepsVariable(e) !== true)
      renamed =
        isFunction(e) && !e.isCanonical && unboundScope !== undefined
          ? renameBinderCapturingValues(e, shadowed, valueAt, callValueAt)
          : atCapturingPoint(
              e,
              shadowed,
              valueAt,
              callValueAt,
              closed,
              callerNames,
              {
                copied: (before, after) => {
                  renamedFrom.set(after, before);
                  numerical?.copied(before, after);
                },
                // A name in the argument of a call is the variable of the
                // operator, and a name in the value of a local variable is not.
                pointValuesOf: (node, here) => {
                  const values: Expression[] = [];
                  for (const [def, , held] of pointValues(node, here)) {
                    if (!holdsFormula || !isFunctionLiteralParameter(def))
                      values.push(held);
                    else
                      for (const name of freeNamesOf(held))
                        if (ownVariables.has(name)) readsArgument = true;
                  }
                  return values;
                },
              }
            );
    // The new name of the variable is right for the local variable only: the
    // call declines, and is computed when the condition is decided.
    if (renamed !== undefined && readsArgument) throw new UnavoidableCapture();
    if (renamed !== undefined) {
      const inHeldCopyAround = inHeldCopy;
      inHeldCopy = stateAt(e) === 'held';
      const result = walk(renamed, shadowed, isFormula);
      inHeldCopy = inHeldCopyAround;
      let entry = memo.get(e);
      if (entry === undefined) memo.set(e, (entry = new Map()));
      entry.set(key, result);
      return result;
    }
    if (isDictionary(e)) {
      // The values of a dictionary are read like the operands of a list;
      // its keys are strings. Memoized like an application: a dictionary
      // shared under several keys is rewritten once.
      // The entries are built only when a value changed: a list of
      // records is stored whole at each turn of a loop that appends to it,
      // and boxing a pair for each field of each record was most of the
      // walk (CE-3494).
      const keys = e.keys;
      const values = keys.map((k) => e.get(k)!);
      const next = values.map((v) => walk(v, shadowed));
      const rebuilt = next.some((v, i) => v !== values[i])
        ? ce.function(
            'Dictionary',
            keys.map((k, i) =>
              ce.function('KeyValuePair', [ce.string(k), next[i]])
            )
          )
        : e;
      let entry = memo.get(e);
      if (entry === undefined) memo.set(e, (entry = new Map()));
      entry.set(key, rebuilt);
      return rebuilt;
    }
    // The names this operator binds shadow each operand where they are in
    // scope (`boundVariableNamesInOperand`), as in `rewriteWithBinders`: an
    // iterator clause's index is not in scope in an earlier clause (except
    // for the unordered clauses of `Sum` and `Product`), and the bounds of a
    // `Limits` clause (the collection of an `Element` clause) read the
    // ENCLOSING binding of the index (`ownIndexClauseAt`).
    // A deferred replacement can still be raw. Its iterator names are
    // visible in the clauses themselves before the binder has a scope.
    const held = !e.isCanonical && e.localScope === undefined;
    // The scope of a nested `Block` can hold the binding of a parameter of
    // the running call, which the `Block` does not bind (`valueBinderNames()`).
    const scoped = boundVariableNames(e);
    const own = valueBinderNames(e, scoped);
    const names = scoped.filter((name) => own.includes(name));
    const binders =
      held || names.length > 0
        ? declaredBinders(e, held ? 'pre' : 'post')
        : undefined;
    const binds =
      held && e.operator === 'Block'
        ? heldBoundNames(e)
        : held && binders
          ? [...binders.visibleFrom.keys()]
          : names;
    const shadowedIn = (i: number): ReadonlySet<string> | undefined => {
      if (binds.length === 0) return shadowed;
      let here = binds;
      if (held && binders) {
        const flat = flatBoundIndexAt(e, i, binders);
        here = binds.filter(
          (name) => name !== flat && binderBoundAt(binders, name, i)
        );
      } else if (binders)
        here = boundVariableNamesInOperand(e, i, binders).filter((name) =>
          names.includes(name)
        );
      if (here.length === 0) return shadowed;
      return new Set(shadowed ? [...shadowed, ...here] : here);
    };
    const ops = e.ops;
    // Explicitly held code can still run later. An ordered operand sees
    // writes in earlier operands, a loop can see a previous iteration,
    // and independent alternatives do not see each other's writes.
    const def = e.operatorDefinition;
    const order =
      IN_ORDER_OPERATORS.has(e.operator) ||
      STORING_OPERATORS.has(e.operator) ||
      e.valueDefinition !== undefined ||
      (def !== undefined && !def.lazy)
        ? 'in-order'
        : REPEATING_OPERATORS.has(e.operator)
          ? 'repeating'
          : 'apart';
    // `prefix[i]`: the writes of the operands before `i`, made in one pass.
    let prefix: ReadonlySet<string>[] | undefined;
    const writtenBefore = (i: number): ReadonlySet<string> => {
      if (i === 0 && isCalculus) return writesOfFormula(ops[0]);
      if (!anyWrite || order === 'apart') return NO_NAMES;
      if (order === 'repeating') return writesOf(e);
      if (prefix === undefined) {
        prefix = [NO_NAMES];
        for (let j = 0; j < ops.length; j++) {
          const w = writesOf(ops[j]);
          const last = prefix[j];
          prefix.push(
            w.size === 0 ? last : last.size === 0 ? w : new Set([...last, ...w])
          );
        }
      }
      // The branches of an `If` follow its condition, not each other.
      return prefix[e.operator === 'If' ? Math.min(i, 1) : i];
    };
    const keep = (
      names: ReadonlySet<string> | undefined,
      written: ReadonlySet<string>
    ): ReadonlySet<string> | undefined =>
      written.size === 0 ? names : new Set([...(names ?? []), ...written]);
    // The target of a storing operator: its name is not a read, and the
    // index of an element target (the `k` of `AddTo(At(L, k), 7)`) is read
    // before the write. Any other target is kept as is: the `n` of the
    // sequence definition `Assign(Subscript(a, n), …)` is its own index.
    const target = (
      t: Expression,
      names: ReadonlySet<string> | undefined
    ): Expression => {
      if (!isFunction(t, 'At') || t.nops === 0) return t;
      const base = target(t.ops[0], names);
      // The indices are read in order: a write in one precedes the next.
      let seen = names;
      const rest = t.ops.slice(1).map((o) => {
        const r = walk(o, seen);
        if (anyWrite) {
          const written = writesOf(o);
          seen = keep(seen, written);
          writtenAbove = new Set([...writtenAbove, ...written]);
        }
        return r;
      });
      if (base === t.ops[0] && rest.every((o, j) => o === t.ops[j + 1]))
        return t;
      return ce.function(t.operator, [base, ...rest], {
        form: t.isCanonical ? 'canonical' : 'raw',
      });
    };
    // A call whose HEAD reads a variable of the run that holds a function
    // value (`f(1)` with `f` a parameter) is part of the plain value: the
    // function held now is applied, `Apply(<value of f>, 1)`, so assigning
    // another function to `f` later does not change the stored value. A
    // head bound by an enclosing binder is that binder's variable.
    // With `only`, the head must be bound to the local itself: a call of a
    // function of an enclosing scope that a local declared later shadows
    // (`Deferred(h(b))` before `Declare(h, …)`) keeps its head.
    const head = shadowed?.has(e.operator) ? undefined : headValue(e);
    const isNumericalCalculus =
      NUMERICAL_CALCULUS.has(e.operator) && isLibraryOperator(e, e.operator);
    const isCall =
      inherited ||
      head !== undefined ||
      e.operator === 'Apply' ||
      isHeldView(e) ||
      isLibraryOperator(e, 'Pipe') ||
      isLibraryOperator(e, 'Reduce') ||
      isLibraryOperator(e, 'Fold') ||
      isNumericalCalculus ||
      isCalculus ||
      e.type.matches('scalar');
    let variablesBelow = variablesAround;
    if (holdsFormula)
      variablesBelow = new Set([...variablesAround, ...ownVariables]);
    else if (binds.some((name) => variablesAround.has(name)))
      variablesBelow = new Set(
        [...variablesAround].filter((name) => !binds.includes(name))
      );
    const scopeOfParts = readsUnboundNames(e) ? unboundScope : undefined;
    const next = ops.map((op, i) => {
      inCall = isCall;
      formulaVariables = variablesBelow;
      unboundScope = scopeOfParts;
      const writtenHere = writtenBefore(i);
      writtenAbove =
        writtenAround.size === 0 && writtenHere.size === 0
          ? NO_NAMES
          : new Set(
              [...writtenAround, ...writtenHere].filter(
                (name) => !binds.includes(name)
              )
            );
      if (isLiteralUnitOperand(e, i, op)) return op;
      // Pending formulas store raw syntax. Resolve an active operand in
      // the caller before its locals disappear, without running it.
      const snapshotValue = (
        value: Expression,
        unknowns: readonly string[] = []
      ) => {
        const bound = pendingFormula(e) ? value.canonical : value;
        const result = walk(
          bound,
          keep(keep(shadowedIn(i), writtenBefore(i)), new Set(unknowns))
        );
        return result === bound ? value : result;
      };
      const snapshotRequest = (
        request: Expression,
        bound?: readonly string[]
      ) => {
        if (pendingFormula(e) && isFunction(request)) {
          const arg = canonicalRequestOperand(request, bound ?? []);
          const value = snapshotValue(arg, bound);
          if (value === arg) return request;
          return captureFormulaRequest(
            request,
            ce.function(
              request.operator,
              [...request.ops.slice(0, -1), value],
              {
                form: 'raw',
              }
            )
          );
        }
        return snapshotValue(request, bound);
      };
      const quoted = rewriteQuotedOperand(
        e,
        i,
        op,
        snapshotRequest,
        snapshotValue
      );
      // `Limit(f, 2)` and `D(f)` take the function that `f` names. `D(f, x)` is
      // the derivative of `f(x)` (`withFormulaNameCalled()`).
      if (
        i === 0 &&
        quoted === op &&
        isCalculus &&
        (e.operator !== 'D' || e.ops.length === 1) &&
        isSymbol(op) &&
        !shadowed?.has(op.symbol)
      ) {
        const fn = current(op, over);
        if (fn !== op && isFunction(fn, 'Function')) return fn;
      }
      if (quoted !== undefined) return quoted;
      if (i === 0 && isNumericalCalculus && isSymbol(op)) {
        const formula = walk(op, keep(shadowedIn(0), writtenBefore(0)));
        // A symbol alone is read as the name of a function: the formula `x` is
        // `x ↦ x`.
        return formula !== op &&
          isSymbol(formula) &&
          !formula.isConstant &&
          !formula.type.matches('function')
          ? ce.function('Function', [formula, { sym: formula.symbol }])
          : formula;
      }
      if (i > 0 && pendingFormula(e)) return snapshotValue(op);
      if (i === 1 && isLibraryOperator(e, 'Rule'))
        return walk(op, keep(shadowed, ruleWildcardNames(e.op1)));
      // `Assign(b, 4)` keeps `b`, and `AddTo(b, 4)` too.
      if (i === 0 && STORING_OPERATORS.has(e.operator))
        return target(op, shadowedIn(0));
      const written = writtenBefore(i);
      const own = ownIndexClauseAt(e, i, binders);
      if (own !== undefined)
        return mapOwnIndexClause(
          op,
          own,
          keep(shadowed, written),
          keep(shadowedIn(i), written),
          (o, s) => walk(o, s)
        );
      return walk(
        op,
        keep(shadowedIn(i), written),
        i === 0 &&
          e.isCanonical &&
          (isQuotationPosition(e, 0) || isLibraryOperator(e, 'EvaluateAt'))
      );
    });
    inCall = inherited;
    formulaVariables = variablesAround;
    writtenAbove = writtenAround;
    unboundScope = scopeAround;
    const form = e.isCanonical
      ? 'canonical'
      : e.isStructural
        ? 'structural'
        : 'raw';
    const selected = selectionOverValues(e, next, shadowed);
    const result =
      selected ??
      (isCalculus ? atPointValues(e, next, shadowed) : undefined) ??
      (head !== undefined && head.type.matches('function')
        ? ce.function('Apply', [head, ...next], { form })
        : next.every((op, i) => op === ops[i])
          ? e
          : // Where a variable was the domain of an `Element` clause, its
            // value is read by its elements, not as a written range
            // (`substituteElement()`).
            (readDomainsByElements(e, next, isSubstitutedPairList) ??
            // The rebuilt application keeps the callable its head was bound
            // to: rebuilt in the current scope, `h(b)` would resolve `h` to a
            // different, inner `h` (`withCallableBinding`).
            withCallableBinding(e, () =>
              ce.function(e.operator, next, { form, scope: e.localScope })
            )));
    if (result !== e && selected === undefined) preserveConstruction(e, result);
    // A collection of the call keeps its activation while it still reads it.
    if (
      result !== e &&
      lazyViewActivationOf(e) !== undefined &&
      readsActivatedName(result)
    )
      shareLazyViewRecord(e, result);
    if (
      result !== e &&
      only === undefined &&
      shadowed === undefined &&
      result.isLazyCollection
    )
      STORED_VIEWS.add(result);
    let entry = memo.get(e);
    if (entry === undefined) memo.set(e, (entry = new Map()));
    entry.set(key, result);
    return result;
  };
  const result = walk(value, undefined, only?.closing !== undefined);
  return numerical === undefined ? result : numerical.close(result);
}

/** The lazy collections that an assignment made with the values of the variables
 * in place. A loop that appends to a list stores the whole list at each turn, and
 * does not walk them again. */
const STORED_VIEWS = new WeakSet<Expression>();

/** The variables of the run that `value` names when it holds a numerical
 * operator, for `openedNumericalOperands()`. `only` is the one of
 * `snapshotRunVariables()`. */
function runVariablesIn(
  ce: ComputeEngine,
  value: Expression,
  only: { scope: Scope; locals: ReadonlyArray<string> } | undefined
): ParameterSub[] {
  if (!value.has([...NUMERICAL_CALCULUS])) return [];
  const subs: ParameterSub[] = [];
  const seen = new Set<string>();
  const add = (scope: Scope, names: Iterable<string>): void => {
    const isStatementList = isStatementListScope(scope);
    for (const name of names) {
      const binding = scope.bindings.get(name);
      if (binding === undefined || seen.has(name)) continue;
      seen.add(name);
      if (!('value' in binding) || !value.has(name)) continue;
      const def = binding.value;
      if (
        only === undefined &&
        (valueIsHidden(def) ||
          !(
            isStatementList ||
            isFunctionLiteralParameter(def) ||
            isBinderVariable(def)
          ))
      )
        continue;
      const held = def.storedValue;
      if (held === undefined) continue;
      if (!keepsActivation(held) && readsDefinition(held, name, def)) continue;
      subs.push([def, name, held, false]);
    }
  };
  if (only !== undefined) add(only.scope, only.locals);
  else
    for (let s: Scope | null = ce.context.lexicalScope; s?.parent; s = s.parent)
      add(s, s.bindings.keys());
  return subs;
}

/** The arguments of the call whose frame is `scope`, less the symbols. */
function argumentsOf(scope: Scope): ReadonlySet<Expression> {
  const values = new Set<Expression>();
  for (const binding of scope.bindings.values()) {
    if (!('value' in binding) || !isFunctionLiteralParameter(binding.value))
      continue;
    const held = binding.value.storedValue;
    if (held !== undefined && isFunction(held)) values.add(held);
  }
  return values;
}

/** The result of `functionNodesOf()` for each expression: a constructor stores
 * each of its parts with the same code. */
const FUNCTION_NODES = new WeakMap<Expression, ReadonlySet<Expression>>();

/** The function expressions and the dictionaries of `code`, itself included. */
function functionNodesOf(code: Expression): ReadonlySet<Expression> {
  const known = FUNCTION_NODES.get(code);
  if (known !== undefined) return known;
  const nodes = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (nodes.has(e)) return;
    if (isDictionary(e)) {
      nodes.add(e);
      for (const value of e.values) visit(value);
    } else if (isFunction(e) && e._numericStore === undefined) {
      nodes.add(e);
      for (const op of e.ops) visit(op);
    }
  };
  visit(code);
  FUNCTION_NODES.set(code, nodes);
  return nodes;
}

/** True when `value` has a raw symbol. */
function hasRawName(value: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (isSymbol(e)) return !e.isCanonical;
    if (seen.has(e)) return false;
    seen.add(e);
    if (isDictionary(e)) return e.values.some(visit);
    return isFunction(e) && e._numericStore === undefined && e.ops.some(visit);
  };
  return visit(value);
}

/** True for a lazy collection that was not evaluated: it keeps no activation, or
 * only the one that the end of the call gave it (`adoptHeldLazyViews()`). */
function isHeldView(e: Expression): boolean {
  return (
    isFunction(e) &&
    e.isLazyCollection &&
    (lazyViewActivationOf(e) === undefined || isAdoptedLazyView(e))
  );
}

/** The lazy operators that evaluate their operands, or call the functions that
 * they are, and that `EVALUATING_OPERATORS` does not name. */
const TRANSFORMING_OPERATORS: ReadonlySet<string> = new Set([
  'Apart',
  'Cancel',
  'Dedup',
  'Distribute',
  'Evaluate',
  'Expand',
  'ExpandAll',
  'Factor',
  'PartialFraction',
  'Table',
  'Tabulate',
  'Together',
  'TrigExpand',
  'TrigReduce',
  'TrigToExp',
]);

/** The operators whose second operand is a variable that is not evaluated:
 * `Factor(x^2 - 1, x)`. */
const POLYNOMIAL_OPERATORS: ReadonlySet<string> = new Set([
  'Apart',
  'Cancel',
  'Factor',
  'PartialFraction',
]);

/** The heads of an iterator of `Table`, as `iteratorSpecOperands()` and
 * `isElementIterator()` read them (`library/collections.ts`). */
const TABLE_ITERATORS: ReadonlySet<string> = new Set([
  'Element',
  'Pair',
  'Sequence',
  'Triple',
  'Tuple',
]);

/** The names with no definition that the call `e` uses as variables of its own:
 * the variable of `Factor(x^2 - c, x)` and the index of `Table(i + c, (i, 2))`.
 * The call can be canonical: a lazy operator keeps its operands as written. */
function writtenVariables(
  e: Expression & FunctionInterface
): ReadonlySet<string> {
  const names = new Set<string>();
  const add = (variable: Expression | undefined): void => {
    if (isSymbol(variable) && !variable.isCanonical) names.add(variable.symbol);
  };
  if (POLYNOMIAL_OPERATORS.has(e.operator)) add(e.ops[1]);
  else if (e.operator === 'Table')
    for (const op of e.ops.slice(1)) {
      // The iterators `(i, n)` and `i in xs`. Another operand is a size.
      const spec = isFunction(op, 'Delimiter') ? op.op1 : op;
      if (isFunction(spec) && TABLE_ITERATORS.has(spec.operator)) add(spec.op1);
    }
  return names.size === 0 ? NO_NAMES : names;
}

/** True when the evaluation of `e` evaluates its operands, or the functions that
 * they are, so that a name with no definition in them is a read. `Hold(k)` keeps
 * the name. */
function readsUnboundNames(e: Expression & FunctionInterface): boolean {
  if (
    EVALUATING_OPERATORS.has(e.operator) ||
    NUMERICAL_CALCULUS.has(e.operator) ||
    TRANSFORMING_OPERATORS.has(e.operator)
  )
    return true;
  let def = e.operatorDefinition;
  if (def === undefined) {
    const found = e.engine.lookupDefinition(e.operator);
    if (found !== undefined && 'operator' in found) def = found.operator;
  }
  return def?.lazy !== true || callbackSlots(def).length > 0;
}

/** The variables `names` of the activation `scope` that `functionOverScope()`
 * replaces, and the functions that it made: with all the variables replaced
 * (`full`), and with only the ones that hold a function (`withoutFormulas`). A
 * function in progress has the value `undefined`. */
type ScopeClosing = {
  /** The variables of the formula that calls the function. */
  variables?: ReadonlySet<string>;
  /** `undefined` at an assignment: no scope ends. */
  scope: Scope | undefined;
  names: ReadonlyArray<string>;
  /** The names to replace of another activation than `scope`. By default, the
   * ones that no code can write any more (`fixedVariablesOf()`). */
  namesOf?: (scope: Scope) => ReadonlyArray<string>;
  full: Map<Expression, Expression | undefined>;
  withoutFormulas: Map<Expression, Expression | undefined>;
  /** `writtenSize()` of each node. */
  sizes: Map<Expression, number>;
};

/** The largest function (`writtenSize()`) that `functionOverScope()` makes.
 * Each call of a function holds a copy of it, so with functions that each call
 * the previous one twice, the size doubles at each function. */
const MAX_CLOSED_FUNCTION_SIZE = 5_000;

/** The number of nodes of `expr` as it is written: a shared node counts once
 * for each place. */
function writtenSize(expr: Expression, sizes: Map<Expression, number>): number {
  const known = sizes.get(expr);
  if (known !== undefined) return known;
  let size = 1;
  if (isDictionary(expr))
    for (const v of expr.values) size += writtenSize(v, sizes);
  else if (isFunction(expr) && expr._numericStore === undefined)
    for (const op of expr.ops) size += writtenSize(op, sizes);
  sizes.set(expr, size);
  return size;
}

/** The lazy operators whose value is the same with the call of a function literal
 * in an operand as with the call of the name of the function: they evaluate the
 * operand. Another lazy operator can read the operand as it is written:
 * `Hold(f(x))` keeps the name `f`. */
const EVALUATING_OPERATORS: ReadonlySet<string> = new Set([
  ...LOOP_OPERATORS,
  'Add',
  'And',
  'Assign',
  'AddTo',
  'Block',
  'Coalesce',
  'Condition',
  'Declare',
  'Dictionary',
  'Equal',
  'Filter',
  'Fold',
  'Function',
  'Greater',
  'GreaterEqual',
  'If',
  'Less',
  'LessEqual',
  'Limits',
  'List',
  'Map',
  'Multiply',
  'N',
  'NotEqual',
  'Or',
  'Pipe',
  'Product',
  'Reduce',
  'Set',
  'Simplify',
  'Sum',
  'Typed',
  'Which',
]);

/** True when the value of `expr` does not change when a function literal takes
 * the place of the function name `name`: no operator reads the name, or a call
 * of it, as it is written (`EVALUATING_OPERATORS`). A calculus operator takes a
 * call, and `D`, `Integrate` and `Series` do not take the bare name: `D(f, x)`
 * is the derivative of `f(x)` (`callsFormulaName()`). */
function acceptsFunctionLiteral(expr: Expression, name: string): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (seen.has(e)) return true;
    seen.add(e);
    if (isDictionary(e)) return e.values.every(visit);
    if (!isFunction(e) || e._numericStore !== undefined) return true;
    const isCalculus =
      (isFormulaHead(e.operator) && !isSolverHead(e.operator)) ||
      NUMERICAL_CALCULUS.has(e.operator);
    if (isCalculus) {
      if (
        callsFormulaName(e.operator) &&
        e.ops.some((op) => isSymbol(op, name))
      )
        return false;
    } else if (
      e.operatorDefinition?.lazy === true &&
      !EVALUATING_OPERATORS.has(e.operator) &&
      e.ops.some((op) => hasReferencedName(op, name))
    )
      return false;
    return e.ops.every(visit);
  };
  return visit(expr);
}

/** The variables of the calculus operators in `expr`, also of the numerical
 * ones, which take a function literal (`calculus`), and the names that the
 * other binders in `expr` bind (`other`). */
function boundVariablesIn(expr: Expression): {
  calculus: ReadonlySet<string>;
  other: ReadonlySet<string>;
} {
  const names = new Set<string>();
  const other = new Set<string>();
  const add = (more: Iterable<string>): void => {
    for (const name of more) names.add(name);
  };
  const formulaLiterals = new Set<Expression>();
  const seen = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isDictionary(e)) {
      e.values.forEach(visit);
      return;
    }
    if (!isFunction(e) || e._numericStore !== undefined) return;
    const variables = calculusVariablesOf(e);
    if (variables !== undefined) {
      add(variables);
      if (isFunction(e.op1, 'Function')) formulaLiterals.add(e.op1);
    } else if (!formulaLiterals.has(e))
      for (const name of boundVariableNames(e)) other.add(name);
    e.ops.forEach(visit);
  };
  visit(expr);
  return { calculus: names, other };
}

/** The variables of the calculus operator `e`, or `undefined` when `e` is
 * another expression. */
function calculusVariablesOf(e: Expression): string[] | undefined {
  if (!isFunction(e)) return undefined;
  const isFormula = isFormulaHead(e.operator);
  if (!isFormula && !NUMERICAL_CALCULUS.has(e.operator)) return undefined;
  if (!isLibraryOperator(e, e.operator)) return undefined;
  return [
    ...(isFormula ? formulaVariableNames(e.operator, e.ops) : []),
    ...boundVariableNames(e),
    ...(isFunction(e.op1, 'Function') ? boundVariableNames(e.op1) : []),
  ];
}

/**
 * True when `held`, the value of the variable `name`, cannot take the place of
 * `name` in the function `value`, because a calculus operator there has a
 * variable that `held` names. The substitution renames the variable, and then
 * the argument of a later call is not read in it: with `x` for `k`,
 * `z ↦ D(z·k·x, x)` applied to `x` is `2x^2`, and with the variable `x_1` it is
 * `x^2`. An operand that holds no name of `bound`, the parameters and the locals
 * of the function, does not read the argument.
 */
function renamesReadVariable(
  value: Expression,
  name: string,
  held: Expression,
  bound: ReadonlySet<string>
): boolean {
  const free = freeNamesOf(held);
  const locals = [...bound];
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (seen.has(e)) return false;
    seen.add(e);
    if (isDictionary(e)) return e.values.some(visit);
    if (!isFunction(e) || e._numericStore !== undefined) return false;
    if (
      calculusVariablesOf(e)?.some((v) => free.has(v)) === true &&
      hasReferencedName(e, name) &&
      hasReferencedName(e, locals)
    )
      return true;
    return e.ops.some(visit);
  };
  return visit(value);
}

const NUMERICAL_CALCULUS: ReadonlySet<string> = new Set([
  'NIntegrate',
  'NLimit',
  'ND',
]);

/**
 * `value`, a function value or a list, a tuple or a dictionary that holds some,
 * with each read of a variable of `closing` replaced with the value that the
 * variable holds. A function that does not reach the activation belongs to
 * another run and is kept.
 *
 * A variable stays when it has no value or when a binder would capture a name of
 * its value. So does the name of a function that calls itself, directly or
 * through another one: the function reads it in the activation that it keeps.
 * A function whose result would be larger than `MAX_CLOSED_FUNCTION_SIZE` is
 * kept.
 *
 * With `formulas` false, only the variables that hold a function, or a list, a
 * tuple or a dictionary of functions, are replaced.
 */
function functionOverScope(
  value: Expression,
  closing: ScopeClosing,
  formulas = true
): Expression {
  const { scope, names } = closing;
  const done = formulas ? closing.full : closing.withoutFormulas;
  if (done.has(value)) return done.get(value) ?? value;
  const closeOver = (v: Expression) => functionOverScope(v, closing, formulas);
  const ce = value.engine;
  if (isDictionary(value)) {
    const keys = value.keys;
    const values = keys.map((k) => value.get(k)!);
    const next = values.map(closeOver);
    const result = next.every((v, i) => v === values[i])
      ? value
      : ce.function(
          'Dictionary',
          keys.map((k, i) =>
            ce.function('KeyValuePair', [ce.string(k), next[i]])
          )
        );
    done.set(value, result);
    return result;
  }
  if (isFunction(value, 'List') || isFunction(value, 'Tuple')) {
    if (value._numericStore !== undefined || value._isValueData()) return value;
    const next = value.ops.map(closeOver);
    const result = next.every((v, i) => v === value.ops[i])
      ? value
      : ce._fn(value.operator, next);
    done.set(value, result);
    return result;
  }
  if (!isFunction(value, 'Function') || !keepsActivation(value)) return value;

  done.set(value, undefined);
  // A copy of a function that calls itself reads the function it was made from.
  const source = localFunctionSource(value);
  const isCopy = source !== undefined && !done.has(source);
  if (isCopy) done.set(source, undefined);
  let result: Expression = value;
  // From the inside to the outside, as the scopes end.
  for (let s = value.op1.localScope?.parent; s; s = s.parent) {
    const isClosing =
      scope !== undefined &&
      (s === scope || scopeActivationTemplate(s) === scope);
    result = isClosing
      ? closedOverVariables(result, scope, names, closing, formulas)
      : closedOverVariables(
          result,
          s,
          closing.namesOf?.(s) ?? fixedVariablesOf(ce, s, scope === undefined),
          closing,
          formulas
        );
  }
  if (isCopy) done.delete(source);
  done.set(value, result);
  return result;
}

/**
 * The function literal `fn` as its body can be written in the place of a call:
 * each variable of an activation that the current scope does not reach is
 * replaced with the value that it holds now. With
 * `function mk(a) { let v = a; z => z * v }`, the name `v` in the body of
 * `mk(2)` means nothing to the caller, or is another variable of the caller. A
 * variable that the current scope reaches keeps its name, and is read there.
 *
 * `variables` are the names that stay names: the variables of the operator
 * that holds the call, when the operand applies the literal itself. The end of
 * a call leaves such a name in the literal on purpose
 * (`snapshotRunVariables()`). A function called by its name has none.
 *
 * `undefined` when a variable to replace is still in the body: it has no value,
 * it holds a function that calls itself, a binder would capture a name of its
 * value, or the function would be too large. The call must then be evaluated.
 */
export function functionWithReachableNames(
  fn: Expression,
  variables: ReadonlySet<string> = NO_NAMES
): Expression | undefined {
  if (!isFunction(fn, 'Function') || !keepsActivation(fn)) return fn;
  const current = fn.engine.context.lexicalScope;
  const known = new Map<Scope, ReadonlyArray<string>>();
  const namesOf = (scope: Scope): ReadonlyArray<string> => {
    let names = known.get(scope);
    if (names === undefined) {
      names = unreachableVariables(current, scope);
      known.set(scope, names);
    }
    return names;
  };
  const unreachable = new Set<string>();
  for (let s = fn.op1.localScope?.parent; s; s = s.parent)
    for (const name of namesOf(s))
      if (!variables.has(name)) unreachable.add(name);
  if (unreachable.size === 0 || !hasReferencedName(fn, [...unreachable]))
    return fn;
  const result = functionOverScope(fn, {
    variables,
    scope: undefined,
    names: [],
    namesOf,
    full: new Map(),
    withoutFormulas: new Map(),
    sizes: new Map(),
  });
  // A name in the value of a variable is a name of the caller, also when it is
  // spelled as a variable: only an occurrence bound to the variable is left.
  let isComplete = true;
  const isLeft = (name: string, def: BoxedValueDefinition | undefined) => {
    if (def === undefined || !unreachable.has(name)) return;
    for (let s = fn.op1.localScope?.parent; s; s = s.parent) {
      const binding = s.bindings.get(name);
      if (
        binding !== undefined &&
        'value' in binding &&
        namesOf(s).includes(name) &&
        sameBindingDef(binding.value, def)
      )
        isComplete = false;
    }
  };
  rewriteWithBinders(
    result,
    (sym) => {
      isLeft(sym.symbol, sym.valueDefinition);
      return sym;
    },
    undefined,
    false,
    undefined,
    (app) => {
      isLeft(app.operator, app.valueDefinition);
      return undefined;
    }
  );
  return isComplete ? result : undefined;
}

/** The names of the variables of the activation `scope`, when the links from
 * the scope `current` do not reach it. */
function unreachableVariables(
  current: Scope | null | undefined,
  scope: Scope
): string[] {
  const values = activationValuesOf(scope);
  if (values === undefined || isCallVariablesScope(scope)) return [];
  if (chainContains(current, scope)) return [];
  const names: string[] = [];
  for (const [name, binding] of scope.bindings)
    if ('value' in binding && values.has(binding.value)) names.push(name);
  return names;
}

/** The function value `value` with each read of the variables `names` of the
 * activation `scope` replaced, as `functionOverScope()` describes. */
function closedOverVariables(
  value: Expression,
  scope: Scope,
  names: ReadonlyArray<string>,
  closing: ScopeClosing,
  formulas: boolean
): Expression {
  if (names.length === 0 || !hasReferencedName(value, [...names])) return value;
  const done = formulas ? closing.full : closing.withoutFormulas;
  const activation = activationValuesOf(scope);
  type Variable = { name: string; def: BoxedValueDefinition; held: Expression };
  const functions: Variable[] = [];
  const formulaVariables: Variable[] = [];
  for (const name of names) {
    const binding = scope.bindings.get(name);
    if (binding === undefined || !('value' in binding)) continue;
    if (!hasReferencedName(value, name)) continue;
    const def = binding.value;
    // The activation can be out of reach of the current scope.
    const held = activation?.has(def)
      ? (activation.get(def) as Expression | undefined)
      : def.storedValue;
    if (held === undefined) continue;
    // A function in progress.
    if (done.has(held) && done.get(held) === undefined) continue;
    if (!keepsActivation(held) && readsDefinition(held, name, def)) continue;
    (holdsFunction(held) ? functions : formulaVariables).push({
      name,
      def,
      held,
    });
  }
  let bound: ReturnType<typeof boundVariablesIn> | undefined;
  const functionSubs: ParameterSub[] = [];
  const formulaSubs: ParameterSub[] = [];
  if (formulas)
    for (const { def, name, held } of formulaVariables) {
      if (closing.variables?.has(name)) continue;
      bound ??= boundVariablesIn(value);
      if (
        bound.calculus.size === 0 ||
        !renamesReadVariable(value, name, held, bound.other)
      )
        formulaSubs.push([def, name, held, hasReferencedName(held, name)]);
    }
  // True when a formula in a function is read in the variable of an operator.
  let readsFormula = false;
  for (const { name, def, held } of functions) {
    if (!acceptsFunctionLiteral(value, name)) continue;
    const own = functionOverScope(held, closing, formulas);
    // A calculus operator in the body reads a formula in its variable, also a
    // formula that a function called by its name holds. The substitution would
    // rename the variable, so the walk of a result puts the function in place
    // (`snapshotRunVariables()`). The name of the function stays when the
    // function itself names the variable, or still reads a variable of the
    // activation, and when another binder binds the variable too: in
    // `x ↦ D(f(x), x) + x`, the parameter `x` is not the `x` of a formula.
    const { calculus, other } = (bound ??= boundVariablesIn(value));
    if (calculus.size > 0) {
      if (hasReferencedName(own, [...scope.bindings.keys()])) continue;
      const free = freeNamesOf(own);
      const variables = [...calculus].filter((name) => free.has(name));
      if (variables.length > 0) {
        if (!formulas || variables.some((name) => other.has(name))) continue;
        const written = freeNamesOf(functionOverScope(held, closing, false));
        if (variables.some((name) => written.has(name))) continue;
        readsFormula = true;
      }
    }
    functionSubs.push([
      def,
      name,
      isMadeInCallOf(held, def, scope) ? asLocalFunction(own) : own,
      hasReferencedName(own, name),
    ]);
  }
  const subs = [...functionSubs, ...formulaSubs];
  if (subs.length === 0) return value;
  let result = value;
  if (readsFormula) {
    const locals = subs.map(([, name]) => name);
    result = value.engine._inScope(scope, () =>
      snapshotRunVariables(value.engine, value, {
        scope,
        locals,
        captured: locals,
        closing,
      })
    );
  } else {
    const kept = new Set<Expression>();
    recordNodesOfOtherCalls(value, scope, writtenScopeOf(scope) ?? scope, kept);
    recordCopiesOf(value, functions, subs, kept);
    try {
      result = bindingKeyedSubs(value, subs, kept);
    } catch (e) {
      if (!(e instanceof UnavoidableCapture)) throw e;
    }
  }
  return writtenSize(result, closing.sizes) > MAX_CLOSED_FUNCTION_SIZE
    ? value
    : result;
}

/** Whether the function values `a` and `b` are made from one literal in one
 * activation: one is the other with some variables replaced. */
function isSameFunctionValue(a: Expression, b: Expression): boolean {
  const made = capturedActivationOf(a);
  return (
    made !== undefined &&
    made === capturedActivationOf(b) &&
    isFunction(a) &&
    isFunction(b) &&
    functionValueTemplateOf(a.op1.localScope!) ===
      functionValueTemplateOf(b.op1.localScope!)
  );
}

/** Record in `kept` each function in `value` that is a copy of one of the
 * `functions` that calls itself, and that reads no other variable of `subs`. The
 * copy reads its own name in the activation that it keeps. With the function in
 * the place of the name, a value that is evaluated again would grow each time. */
function recordCopiesOf(
  value: Expression,
  functions: ReadonlyArray<{ name: string; held: Expression }>,
  subs: ReadonlyArray<ParameterSub>,
  kept: Set<Expression>
): void {
  const visited = new Set<Expression>();
  const pending = [value];
  for (let e = pending.pop(); e; e = pending.pop()) {
    if (visited.has(e) || kept.has(e)) continue;
    visited.add(e);
    if (!isFunction(e) || e._numericStore !== undefined) continue;
    const own =
      localFunctionSource(e) !== undefined &&
      functions.find(({ held }) => isSameFunctionValue(e, held));
    if (
      own &&
      !subs.some(([, name]) => name !== own.name && hasReferencedName(e, name))
    )
      kept.add(e);
    else for (const op of e.ops) pending.push(op);
  }
}

/**
 * The names of the variables of the activation `scope` that no code can write
 * any more: the call, the block or the iteration has ended, and no function in
 * its code writes the variable. Such a function can be anywhere, for example in
 * a variable of the caller, so the test is on the code and not on the functions
 * in reach (`variablesWrittenByFunctions()`).
 *
 * At an assignment (`isAssignment`), the stored value can outlive a scope that is
 * still running, and no later step replaces its variables: a variable of such a
 * scope counts when its code has no assignment to it (the index of a loop, a
 * local with one value). At the end of a call, the scopes that are still running
 * replace their own variables when they end.
 */
function fixedVariablesOf(
  ce: ComputeEngine,
  scope: Scope,
  isAssignment: boolean
): string[] {
  const values = activationValuesOf(scope);
  const code = activationCodeOf(scope);
  if (values === undefined || code === undefined) return [];
  if (isCallVariablesScope(scope)) return [];
  const running = isRunning(ce, scope);
  if (running && !isAssignment) return [];
  const writes = writesIn(code);
  if (writes === 'any') return [];
  const written = running ? writes.all : writes.deferred;
  const names: string[] = [];
  for (const [name, binding] of scope.bindings)
    if ('value' in binding && values.has(binding.value) && !written.has(name))
      names.push(name);
  return names;
}

/** The operators that evaluate their operands during their own evaluation, so
 * that a write in an operand is made before the scope around them ends. */
const IMMEDIATE_OPERATORS: ReadonlySet<string> = new Set([
  'Block',
  'If',
  'Loop',
  'Assign',
  'AddTo',
  'Declare',
  'Return',
]);

type Writes =
  { all: ReadonlySet<string>; deferred: ReadonlySet<string> } | 'any';

const WRITES = new WeakMap<Expression, Writes>();

/**
 * The names in the target of each assignment in `code` (`all`), and of each one
 * that can run after the evaluation of `code` (`deferred`): an assignment in a
 * function, or in the operand of an operator that is not one of
 * `IMMEDIATE_OPERATORS`. The test is by spelling: an assignment to another
 * variable of the same name counts. The value is `'any'` when `code` holds
 * `Parse`, which evaluates a string: the string can assign any variable, or
 * define a function that does.
 */
function writesIn(code: Expression): Writes {
  const known = WRITES.get(code);
  if (known !== undefined) return known;
  if (hasReferencedName(code, 'Parse')) {
    WRITES.set(code, 'any');
    return 'any';
  }
  const all = new Set<string>();
  const written = new Set<string>();
  const seen = new Set<Expression>();
  const seenDeferred = new Set<Expression>();
  const visit = (e: Expression, deferred: boolean): void => {
    const done = deferred ? seenDeferred : seen;
    if (done.has(e)) return;
    done.add(e);
    if (isDictionary(e)) {
      for (const v of e.values) visit(v, true);
      return;
    }
    if (!isFunction(e) || e._numericStore !== undefined) return;
    if (e.operator === 'Assign' || e.operator === 'AddTo')
      for (const name of e.op1.symbols) {
        all.add(name);
        if (deferred) written.add(name);
      }
    const below = deferred || !IMMEDIATE_OPERATORS.has(e.operator);
    for (const op of e.ops) visit(op, below);
  };
  // The code is the node of the activation itself: a comprehension that has
  // ended has made its elements.
  if (isFunction(code)) for (const op of code.ops) visit(op, false);
  const result = { all, deferred: written };
  WRITES.set(code, result);
  return result;
}

type CalculusState = 'evaluated' | 'held' | 'unknown';

/**
 * Classify a call result on the first calculus query.
 * A held node or a derivative that stayed symbolic after evaluation
 * keeps the argument of the call as its point.
 *
 * An operator can share a subtree across roles. Visit it once per state
 * and treat conflicting occurrences as unknown.
 */
function calculusStateOf(
  root: Expression
): (node: Expression) => CalculusState {
  let states: Map<Expression, number>;
  const evaluated = 1;
  const held = 2;
  const unknown = 4;
  const visit = (e: Expression, state: number): void => {
    if (!isDictionary(e) && (!isFunction(e) || e._numericStore !== undefined))
      return;
    const seen = states.get(e) ?? 0;
    if ((seen & state) !== 0) return;
    states.set(e, seen | state);
    if (isDictionary(e)) {
      for (const key of e.keys) visit(e.get(key)!, state);
      return;
    }
    if (state === held) {
      for (const op of e.ops) visit(op, held);
      return;
    }
    // An attempted calculus operation can still contain its original formula.
    // Its raw operand role does not prove the formula was held.
    if (isCalculusNodeWithVariable(e) || e.operator === 'Series') return;
    const def = e.operatorDefinition;
    const roles = def?.operands?.(e.ops);
    const allEvaluated =
      def !== undefined &&
      roles === undefined &&
      (!def.lazy ||
        isLibraryOperator(e, 'Add') ||
        isLibraryOperator(e, 'Multiply'));
    e.ops.forEach((op, i) => {
      const role = roles?.[i];
      if (role !== undefined && role.kind !== 'value') visit(op, held);
      else if (allEvaluated || role !== undefined) visit(op, state);
      else visit(op, unknown);
    });
  };
  return (node) => {
    if (states === undefined) {
      states = new Map();
      visit(root, evaluated);
    }
    const state = states.get(node);
    if (state === evaluated) return 'evaluated';
    if (state === held) return 'held';
    return 'unknown';
  };
}

type DerivativePoint = {
  node: Expression;
  params: string[];
  values: Expression[];
};

/**
 * A derivative, Jacobian matrix, held series or held indefinite integral at the
 * arguments of the call, as `.subs()` writes it (`valueAtPoint()`, `boxed-function.ts`).
 * For example, the antiderivative in `t` at 2 is
 * `EvaluateAt(Function(Integrate(f, Limits(t)), t), 2)`. A definite
 * integral binds a dummy variable, so only its bounds and other free
 * names undergo substitution. Return the point form for a parameter and
 * `undefined` otherwise. `ops` are the operands of `app`
 * after the replacement of the other names. `written` is the node before
 * the capture-avoiding replacement renamed its variable (`app` itself when
 * it did not): its variable tells which parameter it is.
 *
 * A `D` binds its variables, so the replacement leaves the occurrences of
 * the variable in it. A `D` that the call did not evaluate (in a branch of
 * an `If` whose condition is undecided) then gave the derivative in
 * general: with `y` that holds `3` and `u` free, `(t) ↦ If(u > 0, D(y·t^2,
 * t), 0)` applied to `2` gave `If(0 < u, D(y·t^2, t), 0)`, which is `6t`
 * once `u` holds `1`, not `12`. It now gives `12` when the branch is taken,
 * as `(t) ↦ D(y·t^2, t)` applied to `2` does.
 *
 * A derivative that could not be computed also needs its point. Without
 * it, g(3) - g(2) cancels for g(t) = D(D(y*t^3), t) with y free. EvaluateAt
 * stops when applying the literal returns the same point again.
 *
 * A variable is a parameter when the scope around the `D` binds its name to
 * the parameter (`sameBindingDef`), and no binder between the root of the
 * value and the `D` binds it (`shadowed`). A parameter whose value is the
 * symbol of its own name (`f(t)` for `f(t) = …`) leaves the node as it is,
 * except when an assignment saves the value (`overSavedValues()`): the variable
 * of the program can change before the node is evaluated, so the node gets a
 * variable of its own (`overSavedVariables()`). With `atSymbols`, the node is
 * taken at that symbol, as at any other value. A derivative of the stored value
 * reads the symbol in its own variable: with `let r = if c { D(e, v) } else { 0 }`
 * and `v = 5`, `D(r, v)` for `w^3` and `w` is `6w` at 5.
 * A formula that another parameter holds is read in the variable
 * (`closeFormula`): `(t, s) ↦ If(u > 0, D(s·t^2, t), 0)` applied to `2` and
 * `t` gives `EvaluateAt(t ↦ D(t·t^2, t), 2)`, which is `12`. The parameter
 * of the literal is the variable of `ops`, renamed when a function that
 * another parameter holds has its name: `D(s(t)·t^2, t)`, with `z ↦ t·z` for
 * `s`, is a derivative in `t_1`. A renamed variable that is not a parameter
 * is taken at its old name (`atWrittenPoint`).
 */
function calculusAtArgument(
  points: Map<Expression, DerivativePoint>,
  app: Expression,
  ops: ReadonlyArray<Expression>,
  subs: ReadonlyArray<ParameterSub>,
  shadowed: ReadonlySet<string> | undefined,
  written: Expression = app,
  atSymbols = false
): Expression | undefined {
  if (
    !isFunction(app) ||
    !isFunction(written) ||
    !isLibraryOperator(app, app.operator) ||
    written.operator !== app.operator ||
    written.nops !== app.nops ||
    ops.length !== app.nops ||
    !ops.every((op) => op.isValid)
  )
    return undefined;
  const ce = app.engine;
  const params: string[] = [];
  const values: Expression[] = [];
  let saved: Map<string, Expression> | undefined;
  // Binding renames preserve the order of the variable declarations.
  // For an integral this includes implicit variables of the integrand
  // and excludes the dummy variables of definite limits.
  const variables = argumentVariables(written, ops[0]);
  if (variables === undefined) return undefined;
  const renamed = written === app ? variables : argumentVariables(app, ops[0]);
  if (renamed?.size !== variables.size) return undefined;
  const names = renamed.values();
  for (const name of variables) {
    const variable = names.next().value;
    if (variable === undefined) return undefined;
    if (shadowed?.has(name) === true) continue;
    // An assignment has saved the variable: it is no longer the one of the program.
    if (savedVariable(written.localScope?.parent, name) !== undefined) continue;
    const sub = pointSub(written, name, subs);
    if (sub === undefined) {
      // The replacement renamed the variable of the node, so that it does not
      // capture a name of a value. The node is taken at the old name. When a
      // binder around the node has the new name, that binder was renamed, and
      // the variable of the node with it.
      if (name === variable || shadowed?.has(variable) === true) continue;
      params.push(variable);
      values.push(ce.symbol(name));
      continue;
    }
    const value = sub[2];
    if (isSymbol(value) && value.symbol === variable) {
      if (atSymbols) {
        params.push(variable);
        values.push(value);
        continue;
      }
      // Only `overSavedValues()` gives the definition of a free name. The
      // variable that the assignment initializes has no value to save: the
      // derivative is an expression in it, as in a finite list.
      const def = value.valueDefinition;
      if (
        sub[4] !== undefined &&
        (def === undefined || !NEVER_INITIALIZED.has(def))
      )
        (saved ??= new Map()).set(variable, value);
      continue;
    }
    // The point goes below the binders around the node, which the
    // capture-avoiding replacement did not rename for it: a binder that
    // binds a free name of the point would capture it. With `t` free,
    // `(s) ↦ If(u > 0, (t ↦ D(s^2, s)), 0)` applied to `t` would give a
    // literal whose `t` is the point. The application declines.
    if (shadowed !== undefined && shadowed.size > 0)
      for (const free of freeNamesOf(value))
        if (shadowed.has(free)) throw new UnavoidableCapture();
    params.push(variable);
    values.push(value);
  }
  if (params.length === 0 && saved === undefined) return undefined;
  // Keep overlapping derivatives together. In D(D(s*t^2,t,s),t),
  // applying the inner derivative at s first hides its dependence on t
  // from the outer derivative. Move that point to the complete derivative.
  const inner = points.get(ops[0]);
  if (
    app.operator === 'D' &&
    inner !== undefined &&
    isFunction(inner.node, 'D') &&
    inner.node.ops.some(
      (v, i) => i > 0 && isSymbol(v) && params.includes(v.symbol)
    )
  ) {
    params.push(...inner.params);
    values.push(...inner.values);
    ops = [inner.node, ...ops.slice(1)];
  } else if (params.length > 0)
    ops = withReceivingNodes(points, app, ops, params, values);
  let node = ops.every((op, i) => op === app.ops[i])
    ? app
    : ce.function(app.operator, ops, { scope: app.localScope });
  if (saved !== undefined) node = overSavedVariables(node, saved);
  if (params.length === 0) return node;
  // Made where the node is written, the literal reads the parameters and the
  // locals around the node: the `x` of `x ↦ D(x, t)`, and the `u` of
  // `do { let u = j; D(u*t^2, t) }`. The variable of a call
  // (`callVariablesScope()`) is the parameter of the literal, also after the call
  // has ended.
  const around = app.localScope?.parent ?? undefined;
  const result = atPoint(node, params, values, around);
  if (app.operator === 'D' || receivesFormula(node))
    points.set(result, { node, params, values });
  return result;
}

/** Whether a parameter of the calculus node `node` can receive a formula when the
 * node is evaluated: the `x` of `D(x, t)`. */
export function receivesFormula(node: Expression): boolean {
  return pendingFormula(node) || parameterFormula(node) !== undefined;
}

/**
 * The operands `ops` of the calculus node `app`, with each node below that
 * receives a formula (`receivesFormula()`) as it was before it was taken at its
 * point. Its point is added to `params` and `values`, for the literal around `app`.
 *
 * The formula is read in the variables of both operators. In
 * `(t, u) ↦ (x ↦ D(D(x, t), u))` at `(5, 2)`, the `u` of the formula that `x`
 * receives is the variable of the outer `D`, which an inner
 * `EvaluateAt(t ↦ D(x, t), 5)` would hide.
 */
function withReceivingNodes(
  points: ReadonlyMap<Expression, DerivativePoint>,
  app: Expression & FunctionInterface,
  ops: ReadonlyArray<Expression>,
  params: string[],
  values: Expression[]
): ReadonlyArray<Expression> {
  if (points.size === 0) return ops;
  const added = new Map<string, Expression>();
  const formula = rewriteWithBinders(
    ops[0],
    (s) => s,
    undefined,
    false,
    undefined,
    (e) => {
      const inner = points.get(e);
      if (inner === undefined || !receivesFormula(inner.node)) return undefined;
      // The `s` of `D(D(s^2*t^2, t), s)` is a variable, and receives no formula.
      const waiting = parameterFormula(inner.node);
      if (
        waiting !== undefined &&
        !pendingFormula(inner.node) &&
        [...requestedParameters(waiting.raw)].every(
          (name) => params.includes(name) || inner.params.includes(name)
        )
      )
        return undefined;
      const agrees = inner.params.every((name, i) => {
        const known = added.get(name) ?? values[params.indexOf(name)];
        return known === undefined || known.isSame(inner.values[i]);
      });
      if (!agrees) return undefined;
      inner.params.forEach((name, i) => {
        if (!params.includes(name)) added.set(name, inner.values[i]);
      });
      return inner.node;
    }
  );
  if (formula === ops[0]) return ops;
  for (const [name, value] of added) {
    params.push(name);
    values.push(value);
  }
  // The node as written keeps its record of the formula.
  return [formula.isSame(app.op1) ? app.op1 : formula, ...ops.slice(1)];
}

/** The substitution of `subs` for the parameter that the variable `name` of the
 * calculus node `written` denotes. No binder around the node binds `name`. */
function pointSub(
  written: Expression,
  name: string,
  subs: ReadonlyArray<ParameterSub>
): ParameterSub | undefined {
  return subs.find(
    ([binding, param]) =>
      param === name &&
      binding !== undefined &&
      // A pending formula has no scope yet: the names that the binders around it
      // bind are the only ones to exclude.
      (pendingFormula(written) || isParameterAround(written, name, binding))
  );
}

/** Whether `calculusAtArgument()` takes the calculus node `written` at the value
 * of one of `subs`. `shadowed` holds the names bound around the node. */
function isTakenAtValue(
  written: Expression,
  subs: ReadonlyArray<ParameterSub>,
  shadowed: ReadonlySet<string> | undefined
): boolean {
  if (!isFunction(written)) return false;
  for (const name of argumentVariables(written, written.op1) ?? [])
    if (
      shadowed?.has(name) !== true &&
      savedVariable(written.localScope?.parent, name) === undefined &&
      pointSub(written, name, subs) !== undefined
    )
      return true;
  return false;
}

/**
 * The calculus node `node` in a scope where each name of `values` is a variable
 * that holds the value, a symbol, and is never assigned
 * (`savedVariablesScope()`).
 *
 * It is used in place of a point (`atPoint()`) for a value that is the symbol of
 * the same name. The value is then the node that the program writes, also when it
 * has no closed form: `Integrate(q(t), t)`, and not that integral at the point `t`.
 */
function overSavedVariables(
  node: Expression,
  values: ReadonlyMap<string, Expression>
): Expression {
  const own = node.localScope;
  if (!isFunction(node) || !own?.parent) return node;
  const bindings = new Map<string, BoxedDefinition>();
  for (const [name, value] of values)
    bindings.set(name, {
      value: new _BoxedValueDefinition(node.engine, name, { value }),
    });
  return calculusNodeIn(
    node,
    savedVariablesScope(own.parent, bindings, values)
  );
}

/**
 * A copy of the calculus node `node`, which has a scope, with `around` as the
 * scope around it. A formula that a parameter of the node receives later is
 * bound there too, so its name `t` is the `t` of `around`.
 */
function calculusNodeIn(
  node: Expression & FunctionInterface,
  around: Scope
): Expression {
  const own = node.localScope!;
  const scope: Scope = {
    ...own,
    parent: around,
    bindings: new Map(own.bindings),
  };
  const memo = new Map<Scope, Map<Expression, Expression>>();
  const copy = node.engine._fn(
    node.operator,
    node.ops.map((op) => rerootScopes(op, scope, memo, undefined, own)),
    { scope, metadata: { sourceOffsets: node.sourceOffsets } }
  );
  const bind = formulaBinder(node);
  if (bind) deferFormula(copy, (args, written = around) => bind(args, written));
  carryParameterFormula(node, copy, parameterFormula(node)?.raw, around);
  return copy;
}

/**
 * `value`, the value of the calculus operator whose scope is `own`, with each
 * `D`, `Series`, `Integrate` and `JacobianMatrix` left in it taken at the value
 * that its variable has around the operator.
 *
 * With `f(t) = integrate(2q(t), t)`, the evaluation makes the `Integrate(q(t), t)`
 * of `2·Integrate(q(t), t)` in the scope of the operator, which binds `t`. The value
 * is outside that scope: the `t` around the new node is the parameter of `f`. So
 * the node is moved to the scope around the operator, and `f(5)` is
 * `2·EvaluateAt(t ↦ Integrate(q(t), t), 5)`.
 *
 * It is taken at the value here, not at the end of the call: before the end of
 * the call, a caller's integral with the same spelling would cancel it in a
 * subtraction, and a sum over `t` would add equal terms. A variable of the
 * program that is not local to a call, a block or an iteration stays a symbol, as
 * in a closed form.
 */
export function calculusNodesAtValues(
  value: Expression,
  own: Scope
): Expression {
  const ce = value.engine;
  let scope: Scope | null | undefined = ce.context.lexicalScope;
  while (scope && scope !== own && scopeActivationTemplate(scope) !== own)
    scope = scope.parent;
  // The scope as written: a node that the caller passed is evaluated again in the
  // call that reads it, and its variable is not a parameter of that call.
  const around = own.parent;
  if (!scope || !around) return value;
  const isInside = (node: Expression): boolean => {
    let s = node.localScope?.parent;
    while (s && s !== scope && s !== own) s = s.parent;
    return s != null;
  };
  const points = new Map<Expression, DerivativePoint>();
  return rewriteWithBinders(
    value,
    (s) => s,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) => {
      if (!isFunction(node) || !isCalculusNodeWithVariable(node))
        return undefined;
      const moved = isInside(node) ? calculusNodeIn(node, around) : node;
      const subs = valuesAround(ce, moved, shadowed);
      if (isFunction(moved) && subs.length > 0)
        try {
          const point = calculusAtArgument(
            points,
            moved,
            moved.ops,
            subs,
            shadowed
          );
          if (point !== undefined) return point;
        } catch (e) {
          if (!(e instanceof UnavoidableCapture)) throw e;
        }
      return moved === node ? undefined : moved;
    }
  );
}

/** The value of each variable of the calculus node `node` that is a parameter, an
 * index or a local of a block around it, in the activation that is running. */
function valuesAround(
  ce: ComputeEngine,
  node: Expression,
  shadowed: ReadonlySet<string> | undefined
): ParameterSub[] {
  const subs: ParameterSub[] = [];
  for (const { name, def } of pointVariables(node)) {
    if (shadowed?.has(name)) continue;
    const isLocal = def._blockLocal === true && !def._programVariable;
    if (!isLocal && !isFunctionLiteralParameter(def) && !isBinderVariable(def))
      continue;
    const binding = bindingInContext(ce, name, def);
    if (binding === undefined || !('value' in binding)) continue;
    if (!sameBindingDef(binding.value, def) || valueIsHidden(binding.value))
      continue;
    const value = binding.value.storedValue;
    if (value !== undefined) subs.push([def, name, value, false]);
  }
  return subs;
}

/** The value of each variable of the calculus node `node`, by name
 * (`valuesAround()`). */
export function calculusPointValues(node: Expression): [string, Expression][] {
  return valuesAround(node.engine, node, undefined).map(([, name, value]) => [
    name,
    value,
  ]);
}

/**
 * True when the name `name` around the calculus node `app` denotes the parameter
 * `binding` (`sameBindingDef`): the first definition of `name` in the
 * scopes that enclose the scope of `app` (its parent and their parents).
 */
function isParameterAround(
  app: Expression,
  name: string,
  binding: BoxedValueDefinition
): boolean {
  for (let s = app.localScope?.parent; s != null; s = s.parent) {
    const def = s.bindings.get(name);
    if (def === undefined) continue;
    if ('value' in def && sameBindingDef(def.value, binding)) return true;
    // The variable of a call that was made with the variable of the call around
    // it: both are the same variable of the caller.
    if (!isCallVariablesScope(s)) return false;
  }
  return false;
}

/** True for a `D` or a `JacobianMatrix`: when its evaluation left it as it is, its
 * value is still read at the variables of the call. */
function isDerivative(e: Expression): boolean {
  return e.operator === 'D' || e.operator === 'JacobianMatrix';
}

/** A pending derivative or series chooses its variable after its requests run.
 * Retain possible points without choosing a variable for it. */
function argumentVariables(
  e: Expression,
  formula: Expression
): ReadonlySet<string> | undefined {
  if (
    (isFunction(e, 'D') || isFunction(e, 'Series')) &&
    e.nops === 1 &&
    pendingFormula(e)
  )
    return new Set(implicitVariableCandidatesAsWritten(formula));
  return resultVariableNames(e);
}

/** The operators whose value can be a function of a variable that they bind. */
export const OPERATORS_WITH_POINT = [
  'D',
  'Series',
  'Integrate',
  'JacobianMatrix',
];

/** True for a canonical derivative, series, indefinite integral or Jacobian matrix
 * with a variable. */
function isCalculusNodeWithVariable(e: Expression): boolean {
  if (!isFunction(e) || !e.isCanonical) return false;
  if (e.operator === 'Integrate' || e.operator === 'JacobianMatrix')
    return resultVariableNames(e) !== undefined;
  return (
    (e.operator === 'D' || e.operator === 'Series') &&
    (e.nops >= 2 || pendingFormula(e))
  );
}

/**
 * The value `result` of a call or of a block, with each occurrence of a
 * local of the current lexical scope (the call frame or the block scope)
 * replaced with the value that the local holds, as `snapshotRunVariables`
 * does for a stored value. The names of `except` (the parameters of a call,
 * which `bindingKeyedSubs` replaces) are left alone.
 *
 * A local has no value once its call or block has ended, so a result that
 * names one in a part that was not evaluated would read nothing later: with
 * `t` free, `function f(a) { let k = a^2; if t > 0 { k + 1 } else { 0 } }`
 * gives `If(0 < t, 26, 0)` for `f(5)`, not `If(0 < t, k + 1, 0)`. A
 * function literal of such a part is not a function value, and its
 * occurrences are replaced too: `If(c, x ↦ k + x, 0)` gives
 * `If(c, x ↦ 25 + x, 0)`.
 *
 * The function of a call that was not made names the values too, also the values
 * of the parameters: with `function g(c) { let f = z => z + c;
 * if t > 0 { f(1) } else { 0 } }`, `g(5)` is `If(0 < t, Apply(z ↦ z + 5, 1),
 * 0)`. The names of `keptInFunctions` are left alone in it, and so is a variable
 * that a function writes (`variablesWrittenByFunctions()`): the call reads the
 * value that the variable has when the call runs. The function can come from
 * another call that has ended, or from an iteration or a block inside this one:
 * it names their values too (`fixedVariablesOf()`).
 *
 * Left alone:
 * - Any other function value and a lazy collection that was evaluated: a closure
 *   reads the last value of a local that another closure writes, and a lazy
 *   collection keeps the activation it was made in.
 * - A local that the result can write (`mayWriteLocal()`):
 *   `If(c, Block(k += 1, k), 0)`, or a branch that calls a closure that
 *   writes `k`. Replacing the reads and not the write would give the old
 *   value of the local after the write.
 *
 * A part that the replacement changed is evaluated again, with the names it
 * still has kept as symbols (`foldReplacedValue()`): with
 * `function f() { let k = 0; D(k*sin(r), r) }`, `f()` is `0`, not `0cos(r)`.
 *
 * Must be called while the scope of the call or of the block is the current
 * lexical scope.
 */
export function resultOverRunLocals(
  ce: ComputeEngine,
  result: Expression,
  except: ReadonlyArray<string> = [],
  scope: Scope = ce.context.lexicalScope,
  keptInFunctions: ReadonlyArray<string> = []
): Expression {
  // The symbolic result of a calculus operator can be a local itself: with
  // the local `p`, `Integrate(p, (x, 0, 1))` is `p`.
  if (isSymbol(result)) {
    if (
      except.includes(result.symbol) ||
      SHIELDED_RESULTS.get(result)?.includes(result.symbol) === true
    )
      return result;
    const binding = scope.bindings.get(result.symbol);
    const own = result.valueDefinition;
    if (
      own === undefined ||
      binding === undefined ||
      !('value' in binding) ||
      !sameBindingDef(binding.value, own) ||
      isHiddenOutside(scope, binding.value)
    )
      return result;
    return binding.value.storedValue ?? result;
  }
  if (
    (!isFunction(result) && !isDictionary(result)) ||
    isConstructedQuotation(result) ||
    result.isLazyCollection
  )
    return result;
  const shielded = SHIELDED_RESULTS.get(result);
  const names: string[] = [];
  for (const [name, binding] of scope.bindings)
    if (
      'value' in binding &&
      !except.includes(name) &&
      shielded?.includes(name) !== true &&
      !isHiddenOutside(scope, binding.value)
    )
      names.push(name);
  const parameters = except.filter(
    (name) =>
      !keptInFunctions.includes(name) && shielded?.includes(name) !== true
  );
  const read = [...names, ...parameters];
  if (read.length === 0 || !hasReferencedName(result, read))
    return overEndedScopes(ce, result, scope);
  const locals = mayWriteLocal(result, scope, names)
    ? names.filter((name) => !mayWriteLocal(result, scope, [name]))
    : names;
  const written = variablesWrittenByFunctions(result, scope, read);
  const captured = read.filter((name) => !written.has(name));
  if (locals.length === 0 && captured.length === 0)
    return overEndedScopes(ce, result, scope);
  const replaced = snapshotRunVariables(ce, result, {
    scope,
    locals,
    captured,
  });
  return _foldReplacedValue?.(result, replaced) ?? replaced;
}

/** Whether `def`, which `scope` binds, is a variable of a scope around `scope` whose
 * value is hidden. The scope of a block can hold the binding of a variable that its
 * code reads: with `function g(x) { let f = n => if n <= 0 { x } else { f(n - 1) };
 * D(f(2), x) }`, the block `{ x }` holds the `x` of `g`. The name stays in the value
 * of the block, as its evaluation gives. A local of the block has its value in the
 * activation `scope`. */
function isHiddenOutside(scope: Scope, def: BoxedValueDefinition): boolean {
  return valueIsHidden(def) && activationValuesOf(scope)?.has(def) !== true;
}

/** The value `result` with the variables of the calls, the blocks and the
 * iterations that have ended replaced in the function of each call that was not
 * made. `scope` is the scope that ends, or the one that an element was made in. */
function overEndedScopes(
  ce: ComputeEngine,
  result: Expression,
  scope: Scope
): Expression {
  if (!isFunction(result) && !isDictionary(result)) return result;
  if (isFunction(result) && result._isValueData()) return result;
  if (!hasReferencedName(result, 'Function')) return result;
  return snapshotRunVariables(ce, result, { scope, locals: [], captured: [] });
}

/**
 * The names of `names`, variables of `scope`, that an assignment in `result`
 * writes, or an assignment in a function that a variable in reach holds: a
 * variable of `scope`, of a scope around it (a global can hold a writer), or of
 * the activation that a function in reach keeps. A function that reads such a
 * variable shares it with the writer. A function that keeps an activation
 * outside `scope` cannot write the variables of `scope`. In the others the test
 * is syntactic: an assignment to another variable of the same name counts. A
 * `Declare` makes its own variable and does not count.
 */
function variablesWrittenByFunctions(
  result: Expression,
  scope: Scope,
  names: ReadonlyArray<string>
): ReadonlySet<string> {
  const written = new Set<string>();
  const seen = new Set<Expression>();
  const seenOutside = new Set<Expression>();
  // The nodes to visit, and for each whether its code can write the variables of
  // `scope`. A worklist: each wrapper of a function adds an activation to the
  // chain, and a long chain would exhaust the stack of a recursive walk.
  const pending: [e: Expression, reaches: boolean][] = [];
  const add = (e: Expression, reaches: boolean): void => {
    const done = reaches ? seen : seenOutside;
    if (done.has(e)) return;
    done.add(e);
    pending.push([e, reaches]);
  };
  const visit = (e: Expression, reaches: boolean): void => {
    if (isDictionary(e)) {
      for (const v of e.values) add(v, reaches);
      return;
    }
    if (isMutableArray(e)) {
      // Machine cells cannot hold writers. Reading them would run a pending
      // host fetch even when the program never uses this array.
      if (e._storage !== 'expression') return;
      for (const cell of e.cells as ReadonlyArray<Expression>)
        add(cell, reaches);
      return;
    }
    if (isObject(e)) {
      for (const field of e._slots.values()) add(field, reaches);
      return;
    }
    if (!isFunction(e) || isConstructedQuotation(e)) return;
    if (e._numericStore !== undefined || e._isValueData()) return;
    if (keepsActivation(e)) {
      const parent = e.op1.localScope?.parent;
      addScopes(parent);
      reaches = chainContains(parent, scope);
    }
    if (reaches && (e.operator === 'Assign' || e.operator === 'AddTo'))
      for (const name of names) if (e.op1?.has(name)) written.add(name);
    for (const op of e.ops) add(op, reaches);
  };
  const seenScopes = new Set<Scope>();
  const addScopes = (from: Scope | null | undefined): void => {
    // The outermost scope is the library: it holds no function of a program.
    for (let s = from; s?.parent && !seenScopes.has(s); s = s.parent) {
      seenScopes.add(s);
      // `storedValue` reads the activation of the call in progress. The record
      // of `s` has the values of `s`, also when its call has ended.
      const values = activationValuesOf(s);
      for (const held of values?.values() ?? [])
        if (held !== undefined) add(held as Expression, true);
      const isActivation = s === scope || values !== undefined;
      for (const binding of s.bindings.values()) {
        if ('value' in binding) {
          // The walk reads no type: a global list can be large, and the types
          // of its elements are computed again after each assignment.
          const held = binding.value.storedValue;
          if (held !== undefined) add(held, isActivation);
        } else if (isActivation) {
          const literal = (binding.operator as { _lambdaLiteral?: Expression })
            ._lambdaLiteral;
          if (literal !== undefined) add(literal, true);
        }
      }
    }
  };
  add(result, true);
  addScopes(scope);
  for (let next = pending.pop(); next !== undefined; next = pending.pop())
    visit(next[0], next[1]);
  return written;
}

/**
 * The value `result` of the application of a function value, or of an element
 * of a lazy collection (`isElement`), with the parameters and the locals of the
 * calls and the blocks that made the function or the collection replaced with
 * their values. `from` is the activation that it keeps. With
 * `function g(x) { let k = 2; z => D(k*t, t) }`, the derivative is `k` in the
 * activation of `g`, and `g(3)(1)` is 2.
 *
 * A name stays when the reader of the value can resolve it: the call that
 * holds it is running, and the reader is evaluated in its scope. The
 * evaluation can read a local again (it pairs a list that a local holds with
 * the list of a bound), and the end of the call replaces it. An element can be
 * kept and read after the call, so its locals are always replaced. While the
 * reader can resolve them, the parameters of a running call stay, because its
 * end replaces them (`bindingKeyedSubs()`), and so does the index of a running
 * iteration, which replaces it in the complete element.
 *
 * The end of a call replaces its parameters in its result only, not in a local
 * function that the result calls by its name. With `function mk(a) { let r = n
 * => if n < 1 { a } else { n }; z => r(z) }`, the value of `mk(2)(q)` still
 * names `a` after `mk(2)` has ended, so the parameters are replaced here.
 *
 * Must be called while `from` is on the links from the current lexical scope.
 */
export function resultOverKeptLocals(
  ce: ComputeEngine,
  result: Expression,
  from: Scope | null | undefined,
  isElement = false
): Expression {
  for (let scope = from; scope; scope = scope.parent) {
    if (!isSymbol(result) && !isFunction(result) && !isDictionary(result))
      break;
    if (activationValuesOf(scope) === undefined) continue;
    const names: string[] = [];
    for (const [name, binding] of scope.bindings)
      if ('value' in binding) names.push(name);
    if (names.length === 0 || !hasReferencedName(result, names)) continue;
    const running = isRunning(ce, scope);
    const readable = running && isReadByCaller(ce, scope, isElement);
    if (readable && !isElement) continue;
    // A variable whose value is hidden (`withHiddenValues()`) is the variable
    // of an operator that the running call evaluates, and stays a symbol: with
    // `ap(f, v) = f(v)`, the operand of `PolynomialDegree(ap(t ↦ t, x³), x)` in
    // a function with a parameter `x` is `x³`, not the cube of the argument.
    const kept: string[] = [];
    for (const [name, binding] of scope.bindings)
      if (
        'value' in binding &&
        ((readable &&
          (isFunctionLiteralParameter(binding.value) ||
            isBinderVariable(binding.value))) ||
          (running && valueIsHidden(binding.value)) ||
          isHiddenAfterCall(binding.value))
      )
        kept.push(name);
    result = resultOverRunLocals(ce, result, kept, scope, kept);
  }
  return isElement && from ? overEndedScopes(ce, result, from) : result;
}

/** True when the call, the block or the iteration of the activation `scope` is
 * running. A read of a lazy collection is not a run of the scope that the
 * collection keeps. */
function isRunning(ce: ComputeEngine, scope: Scope): boolean {
  return ce._evalContextStack.some(
    (x) => x.lexicalScope === scope && x.name !== 'lazy-view'
  );
}

/** True when `scope` is on the links from the scope that reads the value of
 * the call on top of the evaluation-context stack, or that reads an element
 * (`isElement`). */
function isReadByCaller(
  ce: ComputeEngine,
  scope: Scope,
  isElement: boolean
): boolean {
  const stack = ce._evalContextStack;
  let i = stack.length - (isElement ? 1 : 2);
  while (i > 0 && stack[i].name === 'lazy-view') i -= 1;
  for (let s: Scope | null = stack[i]?.lexicalScope; s; s = s.parent)
    if (s === scope) return true;
  return false;
}

/** The values of a `HoldValues`, with the names it shielded
 * (`noteShieldedResult()`). */
const SHIELDED_RESULTS = new WeakMap<Expression, ReadonlyArray<string>>();

/**
 * Record that `result`, the value of a `HoldValues`, names the symbols of
 * `names` as symbols, and return it. When it is the value of a block or of a
 * call, the locals of these names keep their names
 * (`resultOverRunLocals()`): `Block(Declare(y, 'real', 3),
 * HoldValues(y + 1, y))` is `y + 1`.
 */
export function noteShieldedResult(
  result: Expression,
  names: ReadonlyArray<string>
): Expression {
  if (names.length === 0) return result;
  // Other expressions can share the node of a symbol: record a copy.
  if (isSymbol(result))
    result = (result as unknown as { _unshared(): Expression })._unshared();
  else if (!isFunction(result) && !isDictionary(result)) return result;
  SHIELDED_RESULTS.set(result, names);
  return result;
}

/** The operators that write the binding their first operand names. */
const STORING_OPERATORS: ReadonlySet<string> = new Set([
  'Assign',
  'AddTo',
  'Declare',
]);

/**
 * True when evaluating `expr` can write one of `names`, the locals of
 * `scope`: `expr` holds a storing operator (`STORING_OPERATORS`) whose target
 * names one of them (a symbol, a destructuring pattern, an element or a
 * field), or a function that can: a function literal or a function value
 * in `expr`, or in what a binding of `scope` named in `expr` holds: the
 * value of a local (`c` or `c()`, a list of closures `fs` read as
 * `fs[1]()`), or the literal of a function that `scope` defines
 * (`helper(x) = …`). A function of another scope cannot write a local of
 * this one except through such a function value. The test is syntactic and
 * errs on the side of `true`: a nested literal that assigns a local of its
 * own of the same name counts. A `Declare` in a function literal makes a variable
 * of that function, and does not count.
 *
 * A function value that is `expr`, or an element of a list, a tuple or a
 * dictionary that is `expr`, does not count: evaluating `expr` does not call
 * it.
 */
function mayWriteLocal(
  expr: Expression,
  scope: Scope,
  names: string[]
): boolean {
  const seen = new Set<Expression>();
  const seenInFunction = new Set<Expression>();
  // What the binding `name` of `scope` holds, if anything.
  const held = (name: string): Expression | undefined => {
    const binding = scope.bindings.get(name);
    if (binding === undefined) return undefined;
    return 'value' in binding
      ? binding.value.storedValue
      : (binding.operator as { _lambdaLiteral?: Expression })._lambdaLiteral;
  };
  const visit = (e: Expression | undefined, inFunction: boolean): boolean => {
    const done = inFunction ? seenInFunction : seen;
    if (e === undefined || done.has(e) || isConstructedQuotation(e))
      return false;
    done.add(e);
    if (isDictionary(e))
      return e.keys.some((k) => visit(e.get(k)!, inFunction));
    if (isSymbol(e)) return visit(held(e.symbol), inFunction);
    if (!isFunction(e)) return false;
    if (
      STORING_OPERATORS.has(e.operator) &&
      !(inFunction && e.operator === 'Declare') &&
      e.op1?.has(names) === true
    )
      return true;
    const below = inFunction || e.operator === 'Function';
    return (
      visit(held(e.operator), inFunction) ||
      e.ops.some((op) => visit(op, below))
    );
  };
  const seenData = new Set<Expression>();
  const visitData = (e: Expression): boolean => {
    if (seenData.has(e) || keepsActivation(e)) return false;
    seenData.add(e);
    if (isDictionary(e)) return e.keys.some((k) => visitData(e.get(k)!));
    if (isFunction(e, 'List') || isFunction(e, 'Tuple'))
      return e._numericStore === undefined && e.ops.some(visitData);
    return visit(e, false);
  };
  return visitData(expr);
}

/** The operators that evaluate each operand at most once, in order. */
const IN_ORDER_OPERATORS: ReadonlySet<string> = new Set([
  'Block',
  'If',
  'Hold',
]);

/** The operators that can evaluate an operand more than once: a write in
 * one evaluation precedes the reads of the next. */
const REPEATING_OPERATORS: ReadonlySet<string> = new Set([
  ...LOOP_OPERATORS,
  'Repeat',
  'Table',
  'Map',
  'Fold',
  'Reduce',
  'Sum',
  'Product',
  'Integrate',
  'NIntegrate',
]);

const NO_NAMES: ReadonlySet<string> = new Set();

/**
 * True when `expr` holds an `Assign` or an `AddTo` outside a function
 * literal, also in a `Hold`. A shared node is visited once.
 */
function holdsStore(expr: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if ((!isFunction(e) && !isDictionary(e)) || seen.has(e)) return false;
    seen.add(e);
    if (isDictionary(e)) return e.keys.some((k) => visit(e.get(k)!));
    if (e.operator === 'Function' || e._numericStore !== undefined)
      return false;
    if (e.operator === 'Assign' || e.operator === 'AddTo') return true;
    return e.ops.some(visit);
  };
  return visit(expr);
}

/**
 * A function that gives the names that evaluating an expression writes in
 * its own syntax: the variable of the target of an `Assign` or an `AddTo`
 * (`L` for `At(L, k)`, `p` for `Field(p, "a")`, each leaf of a destructuring
 * `Tuple`). A name that a binder of the expression binds around its write (a
 * local that a `Block` declares, an index) is not a write of the enclosing
 * variable.
 *
 * Not a write, because it does not run when the expression is evaluated: the
 * body of a function literal, and the operand of a `Hold` (except in a
 * `ReleaseHold(Hold(…))`). With `inFunctions`, the body of a function literal
 * counts, less the parameters of the literal: the formula of a calculus operator
 * is such a literal, and it can call the ones that it holds.
 *
 * Not followed: a function that the expression calls (`c()`, `helper(x)`,
 * `Map(c, L)`). Which variable such a function writes depends on its scope,
 * not on its name, so the reads after the call copy the value at the store,
 * even in held code. Memoize each expression for this snapshot.
 */
function namesWrittenBy({ inFunctions = false } = {}): (
  expr: Expression
) => ReadonlySet<string> {
  const memo = new Map<Expression, ReadonlySet<string>>();
  // The names of the variables that the target `t` of a storing operator
  // writes.
  const targetNames = (t: Expression, into: Set<string>): void => {
    if (isSymbol(t)) into.add(t.symbol);
    else if (isFunction(t, 'Tuple'))
      for (const op of t.ops) targetNames(op, into);
    // An element or a field target writes its collection or its object; a call
    // target `f(x)` defines `f` and writes no variable.
    else if (
      (isFunction(t, 'At') ||
        isFunction(t, 'Field') ||
        isFunction(t, 'Subscript')) &&
      t.nops > 0
    )
      targetNames(t.ops[0], into);
  };
  // The locals of the block `e` whose own initializer writes their name: the
  // initializer runs before the local exists, so it writes the variable around
  // the block. In `{ let c = do { c = 5; 1 }; c }`, the outer `c` becomes 5.
  const writtenByInitializers = (
    e: Expression & FunctionInterface
  ): ReadonlySet<string> => {
    if (e.operator !== 'Block') return NO_NAMES;
    const names = new Set<string>();
    for (const op of e.ops) {
      const statement = typedStatement(op);
      if (!isFunction(statement, 'Declare')) continue;
      if (!declarationReadsOuterNames(statement.ops)) continue;
      const own = statementDeclaredNames(statement);
      for (const x of statement.ops.slice(1)) {
        if (isDictionary(x) && isFunction(x.get('value'), 'Function')) continue;
        const written = writesOf(x);
        for (const n of own) if (written.has(n)) names.add(n);
      }
    }
    return names;
  };
  const writesOf = (e: Expression): ReadonlySet<string> => {
    if (!isFunction(e) && !isDictionary(e)) return NO_NAMES;
    const known = memo.get(e);
    if (known !== undefined) return known;
    const found = new Set<string>();
    const add = (names: ReadonlySet<string>) => {
      for (const n of names) found.add(n);
    };
    if (isDictionary(e)) for (const k of e.keys) add(writesOf(e.get(k)!));
    else if (isFunction(e)) {
      if (e.operator === 'ReleaseHold') {
        for (const op of e.ops)
          add(isFunction(op, 'Hold') ? writesOf(op.op1) : writesOf(op));
      } else if (
        (inFunctions || e.operator !== 'Function') &&
        e.operator !== 'Hold'
      ) {
        if (
          (e.operator === 'Assign' || e.operator === 'AddTo') &&
          e.op1 !== undefined
        )
          targetNames(e.op1, found);
        for (const op of e.ops) add(writesOf(op));
        const outer = writtenByInitializers(e);
        for (const n of valueBinderNames(e, boundVariableNames(e)))
          if (!outer.has(n)) found.delete(n);
      }
    }
    const result = found.size === 0 ? NO_NAMES : found;
    memo.set(e, result);
    return result;
  };
  return writesOf;
}

/** Find a referenced name in a value, including the values of a dictionary.
 * `has()` walks the values of a dictionary (its keys are strings, not
 * symbols), with one visited set for the whole value. */
function hasReferencedName(
  expr: Expression,
  names: string | string[]
): boolean {
  return expr.has(names);
}

/**
 * The call frames of an application that received a collection argument (a
 * list, a tuple, a range, …, not a string). A declared result of the called
 * function is judged with the broadcast allowance only in such a frame
 * (`callFrameBroadcastLengths()`, read by the `Typed` evaluate handler):
 * a function whose body maps over a list argument, or that maps over it at
 * a `broadcastable<T>` parameter, returns a list of results (with `h`
 * declared `(list) -> number` and assigned `t ↦ 2t`, `h([1, 2, 3])` is
 * `[2, 4, 6]`), while a function with no collection argument whose body
 * builds a list breaks its declared scalar result.
 *
 * Each frame maps to the evaluated arguments of its call: a list that is a
 * broadcast has one element per element of a list of an argument
 * (`callFrameBroadcastLengths()`).
 */
const COLLECTION_ARGUMENT_FRAMES = new WeakMap<
  Scope,
  ReadonlyArray<Expression>
>();

/** The lengths of `COLLECTION_ARGUMENT_FRAMES`, for each frame that a
 * check of a broadcast read: `'any'` when an argument is a collection whose
 * elements are not all known (a range, a set, a lazy collection). */
const BROADCAST_LENGTHS = new WeakMap<Scope, ReadonlySet<number> | 'any'>();

/**
 * The test of the length of a list that is the broadcast of the declared
 * result of the innermost function-application frame of `ce`, or `undefined`
 * when the frame received no collection argument, so that no list is a
 * broadcast there. A broadcast computes one result per element of a list of
 * an argument, at any depth (the rows of a matrix argument, the elements of
 * a row), so its length is the length of such a list: with `f` declared
 * `(list<real>) -> list<integer^2>`, `f([1, 2])` cannot be `[[1, 2]]` or
 * `[]` by broadcast. Outside any application, and in a frame with an
 * argument whose elements are not all known, every length passes.
 */
export function callFrameBroadcastLengths(
  ce: ComputeEngine
): ((length: number) => boolean) | undefined {
  const stack = ce._evalContextStack;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].name !== 'call') continue;
    const frame = stack[i].lexicalScope;
    const args = COLLECTION_ARGUMENT_FRAMES.get(frame);
    if (args === undefined) return undefined;
    return (length) => {
      let lengths = BROADCAST_LENGTHS.get(frame);
      if (lengths === undefined) {
        lengths = listLengthsOf(args);
        BROADCAST_LENGTHS.set(frame, lengths);
      }
      return lengths === 'any' || lengths.has(length);
    };
  }
  return () => true;
}

/** The lengths of the lists and tuples in `args`, at any depth, or `'any'`
 * when an argument holds another collection (a string is a scalar here). */
function listLengthsOf(
  args: ReadonlyArray<Expression>
): ReadonlySet<number> | 'any' {
  const lengths = new Set<number>();
  const visit = (e: Expression): boolean => {
    if (isFunction(e, 'List') || isFunction(e, 'Tuple')) {
      lengths.add(e.nops);
      return e.ops.every(visit);
    }
    return e.isCollection !== true || isString(e);
  };
  return args.every(visit) ? lengths : 'any';
}

/**
 * The call frames of the applications of function literals (`makeLambda`):
 * the scope that holds the parameters and the locals of the body of one
 * application, with the serial number of its creation. A frame stays in
 * this map after its call ends, because a function value that the call
 * returned keeps the frame in its chain. `holdsFrameSince` reads the serial
 * numbers.
 */
const CALL_FRAMES = new WeakMap<Scope, number>();

/** The serial number of the next frame added to `CALL_FRAMES`. */
let nextCallFrameSerial = 0;

function addCallFrame(frame: Scope): void {
  CALL_FRAMES.set(frame, nextCallFrameSerial++);
}

/**
 * Whether `result` holds a closure or another scoped node whose chain reads
 * a call frame with a serial number of `first` or more, that is a frame
 * that the application which started at `first` created, directly or in a
 * call that it made.
 *
 * Such a frame holds state of this application: a closure in the result
 * can write a parameter or a local of the frame
 * (`mk = n ↦ (() ↦ Block(n := n + 1, n))`). The application memo must not
 * keep such a result: two calls with the same arguments would then share
 * one closure, and thus one counter. With `wrap = m ↦ mk(m)`, the second
 * evaluation of `wrap(5)()` gave `7`, not `6`.
 */
function holdsFrameSince(result: Expression, first: number): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (seen.has(e)) return false;
    seen.add(e);
    if (isDictionary(e)) return e.values.some(visit);
    // A numeric store holds numbers only: reading its operands would
    // materialize them.
    if (!isFunction(e) || e._numericStore !== undefined) return false;
    if (e.localScope) {
      for (
        let s: Scope | null | undefined = e.localScope;
        s != null;
        s = s.parent
      ) {
        const serial = CALL_FRAMES.get(s);
        if (serial !== undefined && serial >= first) return true;
      }
    }
    return e.ops.some(visit);
  };
  return visit(result);
}

/**
 * Record in `kept` each function value, lazy collection or other scoped
 * node of `expr` that does not read the call with the frame `closureParent`
 * and the body scope `leaving`: its activation does not reach the frame, or
 * its chain reads neither scope. The operands of
 * a recorded node are not visited. The substitution of the parameters at
 * the end of the call leaves these nodes alone (`bindingKeyedSubs`).
 *
 * The body of a node that reads the call is searched: it can hold a closure
 * of another call, put there in place of a parameter of another frame. With `f = (n, g) ↦ Block(h := (m ↦ (y ↦ n
 * + m(y))), If(n = 0, h(g), f(n − 1, h(g))))`, the closure that the call
 * with `n = 0` returns reads `n` through the frame of `h`, and holds in
 * place of `m` the closure that the call with `n = 1` made. Both closures
 * are made from the same literal, so the `n` of each has the same binding.
 * Without the record, the substitution at the end of the call with `n = 0`
 * (`bindingKeyedSubs`) put `0` in place of the `n` of the other closure too,
 * and `f(1, y ↦ 0)(0)` gave `0`, not `1`.
 */
function recordNodesOfOtherCalls(
  expr: Expression,
  closureParent: Scope,
  leaving: Scope,
  kept: Set<Expression>,
  seen: Set<Expression> = new Set()
): void {
  if (isDictionary(expr)) {
    for (const [, value] of expr.entries)
      recordNodesOfOtherCalls(value, closureParent, leaving, kept, seen);
    return;
  }
  if (!isFunction(expr) || expr._numericStore !== undefined) return;
  if (seen.has(expr)) return;
  seen.add(expr);
  // A lazy collection whose activation does not reach the frame of the call
  // belongs to another call. One that reaches it is not searched.
  const viewActivation = lazyViewActivationOf(expr);
  if (viewActivation !== undefined) {
    if (!chainContains(viewActivation, closureParent)) kept.add(expr);
    return;
  }
  const body = expr.operator === 'Function' ? expr.op1 : expr;
  const scope = isFunction(body) ? body.localScope : undefined;
  // A function value whose activation does not reach the frame of the call
  // belongs to another call.
  if (keepsActivation(expr) && !chainContains(scope?.parent, closureParent)) {
    kept.add(expr);
    return;
  }
  // A node whose chain reads neither the body scope of the applied literal
  // nor the frame of the call does not read this call.
  if (
    scope &&
    !chainContains(scope.parent, leaving) &&
    !chainContains(scope.parent, closureParent)
  ) {
    kept.add(expr);
    return;
  }
  for (const op of expr.ops)
    recordNodesOfOtherCalls(op, closureParent, leaving, kept, seen);
}

/** One parameter's post-evaluation substitution: the literal's OWN binding for
 * it, its name, the value to substitute, and whether the ARGUMENT mentions the
 * name (see `bindingKeyedSubs`).
 *
 * `freeBinding` is the definition that a free name or a free call head of
 * that name (`isFreeName()`, `isFreeCallHead()`, `binding-unit.ts`)
 * resolved to when its value was captured. An occurrence of the name that
 * is free is replaced only when it resolves to this definition. A
 * substitution of the parameters of a call leaves it unset, and never
 * replaces a free
 * occurrence: a free name was boxed outside the literal, and it never
 * denotes a parameter. */
type ParameterSub = readonly [
  binding: BoxedValueDefinition | undefined,
  name: string,
  value: Expression,
  ambiguous: boolean,
  freeBinding?: BoxedDefinition,
];

/**
 * `expr` prepared for the substitution of `subs` when it holds a numerical
 * operator whose variable was chosen at boxing, and the walk that chooses the
 * variable again after the substitution (`openNumericalOperands()`,
 * `library/calculus.ts`). `undefined` when no formula of `subs` changes such an
 * operator.
 */
function openedNumericalOperands(
  expr: Expression,
  subs: ReadonlyArray<ParameterSub>,
  kept?: ReadonlySet<Expression>
): ReturnType<OpenNumericalOperandsFn> {
  if (
    _openNumericalOperands === undefined ||
    subs.length === 0 ||
    !expr.has(['NIntegrate', 'NLimit', 'ND'])
  )
    return undefined;
  const heldValues = new Set(
    subs
      .filter(
        ([binding, , value]) =>
          binding !== undefined && holdsArgumentAsWritten(binding, value)
      )
      .map(([, , value]) => value)
  );
  if (
    heldValues.size === 0 &&
    !subs.some(([, , value]) => isFormulaValue(value, false))
  )
    return undefined;
  return _openNumericalOperands(
    expr,
    (name, def) =>
      subs.find(
        ([binding, n]) =>
          n === name &&
          binding !== undefined &&
          def !== undefined &&
          'value' in def &&
          sameBindingDef(def.value, binding)
      )?.[2],
    subs.map(([, , value]) => value),
    parameterSubBinds(subs, kept),
    heldValues
  );
}

/**
 * The call `app` of `Latex` when a substitution replaces the parameters of a
 * `hold` application by their held arguments, `ops` being the operands after
 * the substitution. `heldValue` gives the argument that replaces a parameter.
 *
 * `Latex` reads a parameter of a `hold` function as written, and evaluates
 * any other operand. So the call gets the LaTeX of the argument, in a
 * `LatexTokens` node, which has no value and which the serializer writes
 * unchanged: with `hold f(e) = [Latex(e) for i in 1..2]`, the comprehension
 * that `f(a + 1)` returns runs after the call has ended, and its elements are
 * `a+1`.
 *
 * `undefined` when `app` is not such a call.
 */
function latexOfWrittenArguments(
  app: Expression,
  ops: ReadonlyArray<Expression>,
  heldValue: (sym: Expression & { symbol: string }) => Expression | undefined
): Expression | undefined {
  if (!isFunction(app, 'Latex') || !isLibraryOperator(app, 'Latex'))
    return undefined;
  const values = app.ops.map((x) => (isSymbol(x) ? heldValue(x) : undefined));
  if (values.every((value) => value === undefined)) return undefined;
  const ce = app.engine;
  return ce._fn(
    'Latex',
    ops.map((x, i) => {
      const value = values[i];
      return value === undefined
        ? x
        : ce._fn('LatexTokens', [ce.string(serializeLatex(value.json))]);
    }),
    { canonical: app.isCanonical }
  );
}

/**
 * Substitute by BINDING identity: rewrite an occurrence only when it resolves
 * to the given binding, whatever it is spelled.
 *
 * "Resolves to" is `sameBindingDef`, so a call frame's ACTIVATION of the
 * parameter counts as the parameter.
 *
 * `ambiguous` is the item-26 guard, and it is the one thing the two sides of an
 * activation are still distinguished for. When the argument itself mentions the
 * parameter's name, an occurrence bound on the ACTIVATION side may have been
 * bound by canonicalizing the ARGUMENT in-frame rather than by the body —
 * substituting it double-applies (`Apply(x ↦ x, Hold(raw x))` must stay
 * `Hold(x)`). An occurrence carrying the literal's own binding cannot have come
 * from the argument, so it stays substitutable even when ambiguous
 * (`Apply(w ↦ If(c, w, 0), w + 1)` = `If(c, w + 1, 0)`).
 *
 * Both halves skip an occurrence below a binder that binds the parameter's
 * name — a nested literal's parameter list, but also a scoped operator's
 * `localScope` (the parser leaves a `Sum`'s binding-site symbol raw). That
 * binder owns its occurrences, and the walker's `shadowed` set carries exactly
 * that. The RAW-name half needs the exclusion because it matches by name. The
 * binding-keyed half needs it too: usually a nested literal that re-binds the
 * name declares a DIFFERENT binding, so its occurrences do not match
 * (`(x ↦ (x ↦ x))(1)` keeps its inner binder), but the nested literal can be
 * THIS literal itself. A user function that calls itself from a lazy
 * operator's callback — `m(n) := Map(x ↦ If(x < 1, 0, m(x − 1)), [n])` —
 * evaluates the inner call to a held `Map` that holds the same callback
 * literal, whose parameter and body occurrences carry the same binding as the
 * frame being settled. Substituting into them rewrote the inner literal's
 * parameter list to `Typed(1, "number")` and gave an `expected-a-symbol`
 * error.
 *
 * The variables of a set-builder (`setBuilderVariables()`) shadow the walk
 * too, except in the domains of its memberships, which read the parameter
 * (the option `setBuilders` of `rewriteWithBinders`). A `Set` has no scope,
 * so its canonical variable `k` has the binding of a parameter `k`: without
 * the option, `k ↦ Set(k, Condition(k > 0))` applied to `5` gave
 * `Set(5, Condition(5 > 0))`.
 *
 * The substitution is capture-avoiding: a binder that binds a name free in a
 * value, and that holds an occurrence to replace, has that name renamed to a
 * fresh one first (`captureAvoidingBinderVisitor`). Without it, `y ↦ (x ↦
 * y^x)` applied to `x` gave `x ↦ x^x` (GitHub issue #489). When a correct
 * rename cannot be decided before the result runs, the substitution throws
 * `UnavoidableCapture`, and the application declines
 * (`declineUnavoidableCapture`).
 *
 * A parameter that the result writes is not substituted at all (the
 * written-parameter rule, `parameterWrites`). The substitution cannot
 * replace the target of the write, and a read of the parameter after the
 * write must give the written value, not the value of the argument; a
 * check at each write cannot decide this, because two sibling blocks of
 * the result can share the binding of the parameter, and a write in one
 * changes what a read in the other gives. So, when the result holds an
 * `Assign` or a `Declare` that writes the parameter `p`:
 *
 * - Every occurrence of `p` keeps the binding of the parameter. A function
 *   value of the result keeps the activation it was made in
 *   (`captureNestedLocals()`), which reaches the call frame, so it reads
 *   and writes the value of `p` in that frame.
 *   The function value then shares the binding of `p` across its
 *   applications:
 *   capturing a binding does not freeze its value, and a parameter reads
 *   the activation of its invocation, here the call that made the literal
 *   (`docs/SCOPING-MODEL.md`, "Callable resolution"). With `mk = n ↦ (() ↦
 *   Block(n := n + 1, n))`, `c = mk(5)` gives `6` for the first `c()` and
 *   `7` for the second, as the same closure does in JavaScript. A write of
 *   `p` outside every function value of the result (a statement of a
 *   held `Block` at the top of the result) would run after the frame is
 *   gone, so the application declines. So does a read of `p` outside every
 *   function value: it keeps the binding of the parameter, which has
 *   no frame after the call, and it resolves by name later. A lazy
 *   collection that keeps the activation it was made in counts as a
 *   function value here, with its callback: `n ↦ Map(x ↦ Block(n := n + x,
 *   n), [1, 2])` applied to `5` is a `Map` that lists as `[6, 8]`.
 *   A literal in an undecided branch keeps no activation. A write in it counts as a write outside every function
 *   value. A constructed quotation has no active reads or writes. A name
 *   in its syntax resolves when the caller releases it.
 * - A write or a read of `p` that denotes the parameter only by its name
 *   (a symbol with no binding, in held content) declines too, also inside
 *   a function value: such an occurrence finds no frame and resolves by
 *   name when it runs.
 *
 * `kept` holds the nodes of `expr` that do not read this call
 * (`recordNodesOfOtherCalls`): a closure that another call made, which
 * keeps the activation of that call. An occurrence of the parameter in such a
 * node denotes the parameter in that other frame, and is neither
 * substituted nor counted as a write or a read here. A literal that a
 * recursive application of the same literal makes holds occurrences with
 * the same binding as the parameter of this application: with
 * `h = (g, k) ↦ If(k = 0, g, h(x ↦ x + k, k − 1))`, the deepest call put its
 * `0` in place of the `k` of the closure that the call with `k = 1` made,
 * and `h(x ↦ x, 3)(100)` gave `100`, not `101`.
 *
 * With `areCallVariables`, `subs` are the variables that a call with `bind`
 * parameters binds. Each calculus node left in `expr` in such a variable is then
 * taken at its value: the evaluation of the node had no value for it.
 */
function bindingKeyedSubs(
  expr: Expression,
  subs: ReadonlyArray<ParameterSub>,
  kept?: ReadonlySet<Expression>,
  leavingCall = false,
  areCallVariables = false
): Expression {
  if (isConstructedQuotation(expr)) return expr;
  const substituted = subs.filter((sub) => {
    const writes = parameterWrites(expr, sub, kept);
    // A closure reads the collection from its call frame. A second copy in
    // its body would miss the value saved when a later program replaces a
    // function that the collection calls.
    if (
      leavingCall &&
      writes === READ_IN_CLOSURE &&
      sub[2].isLazyCollection &&
      !isPlainRange(sub[2])
    ) {
      // Substitution also protects a name of the caller from a calculus
      // variable, as for the t of map(x => x*t, xs) under nIntegrate(t => …).
      const { calculus } = boundVariablesIn(expr);
      if (calculus.size === 0 || !hasReferencedName(sub[2], [...calculus]))
        return false;
    }
    if ((writes & (WRITE_OUTSIDE_LITERAL | WRITE_IN_LITERAL)) === 0)
      return true;
    if (
      (writes &
        (WRITE_OUTSIDE_LITERAL | READ_OUTSIDE_LITERAL | MATCHED_BY_NAME)) !==
      0
    )
      throw new UnavoidableCapture();
    return false;
  });
  if (substituted.length === 0) return expr;
  const { visitSymbol, visitApplication, symbolValue, applicationValue } =
    parameterSubVisitors(substituted);
  const binds = parameterSubBinds(substituted, kept);
  expr = withParametersOfBindCalls(
    expr,
    symbolValue,
    applicationValue,
    binds,
    kept
  );
  const numerical = openedNumericalOperands(expr, substituted, kept);
  if (numerical !== undefined) expr = numerical.opened;
  const stateOf = calculusStateOf(expr);
  // Only combine points created by this substitution. A point already in
  // the formula can have a different binding for the same variable name.
  let points: Map<Expression, DerivativePoint> | undefined;
  // The nodes that the capture-avoiding replacement renamed, keyed by their
  // renames: the variable of a node as written tells which parameter it
  // is. A rename rebuilds the whole node, so each function node in it is
  // recorded, with the node at the same place before the rename.
  const avoidCapture = captureAvoidingBinderVisitor(
    expr,
    substituted,
    binds,
    kept,
    (app, capturing, shadowed) => {
      if (!isCalculusNodeWithVariable(app)) return false;
      const written = writtenNode(app);
      return (
        kept?.has(app) !== true &&
        kept?.has(written) !== true &&
        isReadAtParameters(app, written) &&
        isTakenAtValue(written, capturing, shadowed)
      );
    },
    () => freeNamesOfSubs()
  );
  const renamedFrom = new Map<Expression, Expression>();
  // The nodes `D(f, x)` by the node `D(f(x), x)` that takes their place, which is
  // then the node as written: a pending `Series(f, x)` has no point and no order.
  const calledFrom = new Map<Expression, Expression>();
  const renamedNodes = new Set<Expression>();
  const closed = new Set<Expression>();
  // Computed only when the walk reaches a binder or the formula of a calculus
  // operator.
  let free: ReadonlyArray<ReadonlySet<string>> | undefined;
  const freeNamesOfSubs = () => (free ??= substituted.map(freeNamesOfSub));
  let callerNames: Map<Expression, ReadonlySet<string>> | undefined;
  const visitBinder =
    avoidCapture === undefined
      ? undefined
      : (
          node: Expression,
          shadowed: ReadonlySet<string> | undefined
        ): Expression | undefined => {
          const written = node;
          if (kept?.has(node) !== true) {
            const called = withFormulaNameCalled(node, (sym) =>
              symbolValue(sym, shadowed)
            );
            if (called) {
              calledFrom.set(called, node);
              node = called;
            }
          }
          if (isFormulaHead(node.operator) && kept?.has(node) !== true)
            callerNames ??= new Map(
              freeNamesOfSubs().map((names, i) => [substituted[i][2], names])
            );
          const closing = kept?.has(node)
            ? undefined
            : closeFormula(
                node,
                shadowed,
                (sym) => symbolValue(sym, shadowed),
                (app) => applicationValue(app, shadowed),
                closed,
                callerNames
              );
          if (closing === 'captured') throw new UnavoidableCapture();
          if (numerical?.keepsVariable(node)) return undefined;
          const renamed = closing ?? avoidCapture(node, shadowed);
          if (renamed !== undefined)
            keepPendingFormulas(
              node,
              renamed,
              (before, after) => {
                renamedFrom.set(after, before);
                // The formula of the caller is read in the variable as written.
                if (!closing && pointVariableNames(before) === undefined)
                  carryParameterFormula(before, after);
                numerical?.copied(before, after);
              },
              renamedNodes
            );
          return renamed ?? (node === written ? undefined : node);
        };
  // The node as written, before every rename.
  const writtenNode = (app: Expression): Expression => {
    let node = app;
    for (let before = renamedFrom.get(node); before !== undefined;) {
      node = before;
      before = renamedFrom.get(node);
    }
    return node;
  };
  // Whether the value of the calculus node `app` is read at the values of the
  // parameters that are its variables. `written` is the node before every rename.
  const isReadAtParameters = (app: Expression, written: Expression) => {
    const state = stateOf(calledFrom.get(written) ?? written);
    return (
      state === 'held' ||
      (state === 'evaluated' && (areCallVariables || isDerivative(app)))
    );
  };
  const visitCall = (
    app: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const replaced = visitApplication(app, ops, shadowed);
    if (replaced !== undefined) return replaced;
    const latex = latexOfWrittenArguments(app, ops, (sym) => {
      const value = symbolValue(sym, shadowed);
      return value !== undefined && isHeldParameter(sym, value)
        ? value
        : undefined;
    });
    if (latex !== undefined) return latex;
    // Where a parameter was the domain of an `Element` clause, its value is
    // read by its elements, not as a written range (`substituteElement()`):
    // with `f = r ↦ Sum(x, Element(x, r, x > t))`, the undecided result of
    // `f([1, 5])` sums 1 and 5 once `t` has a value, not 1 to 5.
    const read = readDomainsByElements(app, ops, isSubstitutedPairList);
    if (read !== undefined) return read;
    if (isCalculusNodeWithVariable(app)) {
      const written = writtenNode(app);
      if (kept?.has(app) || kept?.has(written)) return undefined;
      const atParameters = isReadAtParameters(app, written);
      // A renamed variable needs its point in every state.
      if (!atParameters && written === app) return undefined;
      return calculusAtArgument(
        (points ??= new Map()),
        app,
        ops,
        atParameters ? substituted : [],
        shadowed,
        written
      );
    }
    return undefined;
  };
  const result = rewriteWithBinders(
    expr,
    visitSymbol,
    undefined,
    false,
    undefined,
    visitCall,
    visitBinder,
    binds,
    {
      setBuilders: true,
      capture: true,
      copied: keepWrittenFormulas(
        substituted.map(([, name]) => name),
        (sym) => symbolValue(sym, undefined)
      ),
    }
  );
  return numerical === undefined ? result : numerical.close(result);
}

/**
 * `value` with each occurrence of `variables`, variables of a call with `bind`
 * parameters, replaced by its value, also in a function value and in a lazy collection, or `value` itself
 * when a binder of it that cannot be renamed would capture a name of a value.
 */
export function withVariableValues(
  value: Expression,
  variables: ReadonlyArray<{
    name: string;
    definition: BoxedValueDefinition;
    value: Expression;
  }>
): Expression {
  if (variables.length === 0) return value;
  try {
    return bindingKeyedSubs(
      value,
      variables.map((v) => [v.definition, v.name, v.value, false]),
      undefined,
      false,
      true
    );
  } catch (e) {
    if (!(e instanceof UnavoidableCapture)) throw e;
    return value;
  }
}

/** A lazy collection with the values of the variables that it reads
 * (`viewOverSavedValues()`). */
export type SavedView = {
  view: Expression;
  /** True when the elements of `view` are the same at every later time: no
   * assignment, in the program or through a shared object, can change them.
   * An element that stays symbolic can still name a symbol with no value. */
  complete: boolean;
};

/** The most lazy collections, one the source of the other, that a complete
 * `SavedView` holds. A loop that replaces a long collection with a `map` of
 * itself adds one at each turn, and a read goes through all of them. */
const MAX_SAVED_VIEW_DEPTH = 4;

/**
 * The lazy collection `view`, which an assignment stores, with each variable
 * that its functions read replaced with the value that the variable holds
 * now: with `k = 3`, `Filter(1..oo, c ↦ c > k)` is `Filter(1..oo, c ↦ c > 3)`.
 * The caller has replaced the operands that are variables
 * (`withOperandValues()`, `library/core.ts`).
 *
 * A variable is read in the activation of the collection that reads it, so
 * the value of `g(3)` with `g(k) = filter(1..oo, c => c > k)` keeps `3`.
 *
 * A function that a `let` gives a name is a variable: its literal is
 * inserted, with the variables that it reads replaced too. These are read in
 * the scope of the function, not in the one of the collection: with `k = 1`
 * and `f = x => x + k`, a collection that calls `f` in a block with a local
 * `k` saves `f` with `1`.
 *
 * These stay as they are, and `complete` is false:
 * - every variable of a collection that has an effect: its function can
 *   write what it reads, also through a call. A collection that only draws
 *   random numbers is not one of these;
 * - an object or an array, in a source or in a value, is a reference, so a
 *   later write of its content is seen;
 * - a function defined with `function` is not inspected by the assignment.
 *   It makes the result incomplete only when it reads a variable;
 * - a variable that has no value, except one of `uninitialized`;
 * - a substitution that would let a binder capture a name of a value.
 *
 * `uninitialized` holds the variables that the assignment gives their first
 * value. A read of one is replaced with a symbol of the same name that never
 * has a value, so an element that reads it is the error
 * `read-before-initialization`, as it is in a collection that the assignment
 * lists. Left as it is, the read of `v` in `let v = map(x => x + v, 1..oo)`
 * would be a read of the collection itself, with no end (CE-3386). A variable
 * that is not required to have a value before a read, such as one that a
 * host declares with no value or that a host assignment declares
 * (`assignedValue()`, CE-3509), is read as a symbol with no value: the first
 * element is `v + 1`. This also
 * applies to a collection that has an effect, and to a function or a collection
 * that is the value of a variable that the function reads. It does not apply
 * to a function defined with `function`, to a `let` function that calls itself,
 * to a function or a collection held in a list or a tuple, or to a call `v(x)`
 * (CE-3507).
 *
 * `complete` is also false when a value inserted in a function is itself a
 * lazy collection other than a range, or when the collections are nested
 * deeper than `MAX_SAVED_VIEW_DEPTH`: each read would compute elements
 * again at each level.
 */
export function viewOverSavedValues(
  ce: ComputeEngine,
  view: Expression,
  uninitialized: ReadonlySet<BoxedValueDefinition>
): SavedView {
  const run = { active: new Set<Expression>(), uninitialized, found: 0 };
  const saved = savedView(ce, view, run);
  return saved.depth > MAX_SAVED_VIEW_DEPTH
    ? { view: saved.view, complete: false }
    : saved;
}

/**
 * `expr`, which is evaluated now, with the variables of each lazy collection
 * and of each function value in it that keeps an activation replaced with
 * their values in that activation. With `w = 7` and a collection made where
 * the local `w` is 5, `Sum(Map(x ↦ x·w, [1, 2]))` is
 * `Sum(Map(x ↦ x·5, [1, 2]))`: a consumer that reads the names of `expr` by
 * their spelling (the compiler) then reads the `w` of the collection.
 *
 * A value put in place can hold another collection, made in another call: it
 * gets the same replacement, up to a limit (`MAX_KEPT_VALUE_DEPTH`). `active` has
 * the nodes in progress, so that a function that calls itself stops, and `done`
 * the replacement of each node that is complete: the walk of `expr` meets the
 * collections below a collection before it, and again in its replacement.
 *
 * The result has the value of `expr` only until a variable changes, so `expr`
 * must have no effect.
 */
export function withKeptActivationValues(
  ce: ComputeEngine,
  expr: Expression,
  active: ReadonlySet<Expression> = new Set(),
  done: Map<Expression, Expression> = new Map()
): Expression {
  const uninitialized: ReadonlySet<BoxedValueDefinition> = new Set();
  return rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    (app) => {
      const known = done.get(app);
      if (known !== undefined) return known;
      if (active.has(app) || active.size >= MAX_KEPT_VALUE_DEPTH)
        return undefined;
      let saved: Expression;
      if (lazyViewActivationOf(app) !== undefined)
        saved = viewOverSavedValues(ce, app, uninitialized).view;
      else if (keepsActivation(app)) {
        const run = { active: new Set<Expression>(), uninitialized, found: 0 };
        saved = literalOverSavedValues(ce, app, run).expr;
      } else return undefined;
      let result = saved;
      if (readsActivatedName(saved)) {
        result = withKeptActivationValues(
          ce,
          saved,
          new Set([...active, app, saved]),
          done
        );
        if (result !== saved && readsActivatedName(result))
          shareLazyViewRecord(saved, result);
      }
      done.set(app, result);
      done.set(result, result);
      return result;
    },
    undefined,
    undefined,
    {
      keep: (node) =>
        isFunction(node) &&
        (node._numericStore !== undefined || node._isLiteralData()),
    }
  );
}

/** The limit of `active` in `withKeptActivationValues()`: each level adds at
 * most two nodes. */
const MAX_KEPT_VALUE_DEPTH = 32;

/** The state of one call of `viewOverSavedValues()`. */
type SavedViewRun = {
  /** The function literals in progress, so that a function that calls itself
   * stops. */
  active: Set<Expression>;
  /** The variables that the assignment gives their first value. */
  uninitialized: ReadonlySet<BoxedValueDefinition>;
  /** The number of reads of `uninitialized` found, in any function. */
  found: number;
};

/** The definitions that `neverInitializedSymbol()` made. */
const NEVER_INITIALIZED = new WeakSet<BoxedValueDefinition>();

/** The symbol `name` of the variable `def`, with a definition of its own that
 * never gets a value. When `def` must have a value before a read
 * (`_requiresInitialization`), each read is the error
 * `read-before-initialization`; otherwise each read is the symbol. */
function neverInitializedSymbol(
  ce: ComputeEngine,
  name: string,
  def: BoxedValueDefinition
): Expression {
  const own = new _BoxedValueDefinition(ce, name, {
    type: def.type,
    inferred: true,
  });
  own._requiresInitialization = def._requiresInitialization === true;
  NEVER_INITIALIZED.add(own);
  return ce._bindingSymbol(name, {
    parent: null,
    bindings: new Map([[name, { value: own }]]),
    noAutoDeclare: true,
  })!;
}

/** The complete result of `savedView()` for a collection that it made. A loop
 * that replaces a collection with a `map` of itself does not walk the chain of
 * the turns before again. */
const SAVED_DEPTH = new WeakMap<Expression, number>();

/** `viewOverSavedValues()` for one collection. `uninitializedOnly` is the one of
 * `overSavedValues()`. */
function savedView(
  ce: ComputeEngine,
  view: Expression,
  run: SavedViewRun,
  uninitializedOnly = false
): SavedView & { depth: number } {
  if (!isFunction(view) || !view.isLazyCollection || isPlainRange(view))
    return { view, complete: true, depth: 0 };
  const known = SAVED_DEPTH.get(view);
  if (known !== undefined) return { view, complete: true, depth: known };

  // The sources first: each one reads its variables in its own activation.
  let complete = true;
  let depth = 0;
  const hasEffect = hasListingEffect(view) && !onlyDrawsRandomNumbers(view);
  const sources = new Set<Expression>();
  const ops = view.ops.map((op) => {
    if (!hasEffect && isFunction(op, 'Function') && keepsActivation(op)) {
      const callback = literalOverSavedValues(ce, op, run, uninitializedOnly);
      complete &&= callback.complete;
      sources.add(callback.expr);
      return callback.expr;
    }
    if (!op.isLazyCollection) return op;
    const source = savedView(ce, op, run, uninitializedOnly);
    complete &&= source.complete;
    depth = Math.max(depth, source.depth);
    sources.add(source.view);
    return source.view;
  });
  let result: Expression = view;
  if (ops.some((op, i) => op !== view.ops[i])) {
    result = ce._fn(view.operator, ops, { scope: view.localScope });
    shareLazyViewRecord(view, result);
  }
  depth += 1;

  if (hasEffect && run.uninitialized.size === 0)
    return { view: result, complete: false, depth };

  const saved = inLazyViewContext(view, () =>
    overSavedValues(ce, result, sources, run, hasEffect || uninitializedOnly)
  );
  if (saved.expr !== result) {
    // The collection keeps its activation only when it still reads it.
    if (readsActivatedName(saved.expr)) shareLazyViewRecord(view, saved.expr);
    result = saved.expr;
  }
  complete &&= saved.complete && !hasEffect && !uninitializedOnly;
  if (complete) SAVED_DEPTH.set(result, depth);
  return { view: result, complete, depth };
}

/** `overSavedValues()` for a function literal, in the scope of its body. */
function literalOverSavedValues(
  ce: ComputeEngine,
  literal: Expression,
  run: SavedViewRun,
  uninitializedOnly = false
): { expr: Expression; complete: boolean } {
  if (run.active.has(literal)) return { expr: literal, complete: false };
  run.active.add(literal);
  try {
    return inBodyScope(ce, literal, () =>
      overSavedValues(ce, literal, new Set(), run, uninitializedOnly)
    );
  } finally {
    run.active.delete(literal);
  }
}

/** Run `fn` in the scope of the body of the function literal `literal`. */
function inBodyScope<T>(
  ce: ComputeEngine,
  literal: Expression,
  fn: () => T
): T {
  const scope = isFunction(literal) ? literal.op1.localScope : undefined;
  return scope === undefined ? fn() : inScopeContext(ce, scope, fn);
}

function onlyDrawsRandomNumbers(e: Expression): boolean {
  const effects = effectsOf(e);
  return (
    Array.isArray(effects) &&
    effects.length > 0 &&
    effects.every((label) => label === 'random')
  );
}

/** True for a lazy collection that computes each element from its bounds. */
function isPlainRange(e: Expression): boolean {
  return (
    (isFunction(e, 'Range') || isFunction(e, 'Linspace')) &&
    e.ops.every((op) => isNumber(op) || op.isConstant)
  );
}

/**
 * `expr`, a lazy collection or a function literal, with each variable that
 * it reads replaced with its value in the current context. The nodes of
 * `kept` are not read. With `uninitializedOnly`, only these are replaced: the
 * variables of `run.uninitialized`, and a variable whose value, a function or a
 * lazy collection, reads one of them.
 */
function overSavedValues(
  ce: ComputeEngine,
  expr: Expression,
  kept: Set<Expression>,
  run: SavedViewRun,
  uninitializedOnly = false
): { expr: Expression; complete: boolean } {
  let complete = true;
  const subs: ParameterSub[] = [];
  const bound = new Set<object>();
  const seen = new Set<unknown>();

  // The value to insert for a variable that holds `value`.
  const savedValue = (value: Expression): Expression => {
    if (isFunction(value, 'Function')) {
      const literal = literalOverSavedValues(ce, value, run, uninitializedOnly);
      complete &&= literal.complete;
      return literal.expr;
    }
    if (value.isLazyCollection && !isPlainRange(value)) {
      complete = false;
      // The collection can read the variable that the assignment initializes.
      if (run.uninitialized.size > 0)
        return savedView(ce, value, run, uninitializedOnly).view;
    } else if (holdsSharedValue(value)) complete = false;
    return value;
  };

  const save = (
    own: BoxedValueDefinition | undefined,
    name: string,
    value: Expression,
    binding: BoxedDefinition
  ): void => {
    const found = run.found;
    const saved = savedValue(value);
    if (uninitializedOnly && run.found === found) return;
    subs.push([own, name, saved, false, binding]);
  };

  const read = (
    name: string,
    own: BoxedValueDefinition | undefined,
    binding: BoxedDefinition | undefined
  ): void => {
    if (binding === undefined || seen.has(binding)) return;
    if ('value' in binding) {
      seen.add(binding);
      // The definition of the occurrence decides, not its name: the `v` of
      // `map(x => x + v, 1..oo)` in `let v = 5; do { let v = map(…) }` is the
      // outer variable.
      const def = own ?? binding.value;
      if (run.uninitialized.has(def)) {
        // Not complete: the listing of a finite collection reports the error.
        complete = false;
        run.found += 1;
        const symbol = neverInitializedSymbol(ce, name, def);
        subs.push([def, name, symbol, false, binding]);
        return;
      }
      if (binding.value.isConstant) return;
      const value = binding.value.storedValue;
      // A symbol with no value stays a symbol, and so does one whose value
      // names it (`t := t + 1` with `t` given no value first).
      if (value === undefined || readsDefinition(value, name, def)) {
        complete = false;
        return;
      }
      save(own ?? binding.value, name, value, binding);
      return;
    }
    const literal = binding.operator._lambdaLiteral;
    if (
      (binding as { _declaredByStatement?: boolean })._declaredByStatement ===
        true &&
      literal !== undefined
    ) {
      seen.add(binding);
      save(undefined, name, literal, binding);
      return;
    }
    seen.add(binding);
    if (
      isLibraryDefinition(ce, name, binding) ||
      binding.operator.lambda === undefined
    )
      return;
    if (literal === undefined || readsVariableValue(ce, literal))
      complete = false;
  };

  const resolve = (
    e: Expression,
    name: string,
    own: BoxedValueDefinition | BoxedOperatorDefinition | undefined
  ): void => {
    if (own !== undefined && bound.has(own)) return;
    // The value of the name of a function keeps that function.
    const held = e as {
      _isFunctionValue?: boolean;
      _callsFunctionValue?: boolean;
    };
    if (held._isFunctionValue || held._callsFunctionValue) return;
    // An occurrence bound to a constant reads its own definition, also under
    // a local of the same name.
    const bindingOfUse = e.valueDefinition;
    if (
      bindingOfUse?.isConstant === true &&
      !run.uninitialized.has(bindingOfUse)
    )
      return;
    // A read that an earlier assignment replaced stays an error. The variable
    // of the same name can have a value now.
    if (bindingOfUse !== undefined && NEVER_INITIALIZED.has(bindingOfUse)) {
      complete = false;
      return;
    }
    const free = isFreeName(e) || isFreeCallHead(e);
    read(
      name,
      e.valueDefinition,
      free ? freeBinding(e) : bindingInContext(ce, name, own)
    );
  };

  const visited = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (visited.has(e) || kept.has(e) || isConstructedQuotation(e)) return;
    visited.add(e);
    if (isObjectOrArray(e)) {
      complete = false;
      return;
    }
    // A closure in the body reads its variables in its own activation.
    if (e !== expr && keepsActivation(e)) {
      kept.add(e);
      if (readsVariableValue(ce, e)) complete = false;
      return;
    }
    if (isSymbol(e)) {
      resolve(e, e.symbol, e.valueDefinition ?? e.operatorDefinition);
      return;
    }
    if (isDictionary(e)) {
      e.values.forEach(visit);
      return;
    }
    if (!isFunction(e) || e._numericStore !== undefined || e._isLiteralData())
      return;
    for (const { name, def } of pointVariables(e))
      if (
        !bound.has(def) &&
        savedVariable(e.localScope?.parent, name) === undefined
      )
        read(name, def, bindingInContext(ce, name, def));
    noteOwnNames(e, bound);
    resolve(e, e.operator, e.valueDefinition ?? e.operatorDefinition);
    e.ops.forEach(visit);
  };
  visit(expr);

  if (subs.length === 0) return { expr, complete };
  try {
    return { expr: bindingKeyedSubs(expr, subs, kept), complete };
  } catch (e) {
    if (!(e instanceof UnavoidableCapture)) throw e;
    return { expr, complete: false };
  }
}

/** Whether an occurrence of `name` in `value` reads the definition `def`. An
 * occurrence with no definition that is not a free name or a free call head can
 * read it. */
function readsDefinition(
  value: Expression,
  name: string,
  def: BoxedValueDefinition
): boolean {
  if (!value.has(name)) return false;
  const visited = new Set<Expression>();
  const reads = (e: Expression): boolean => {
    const own = e.valueDefinition;
    if (own !== undefined) return sameBindingDef(own, def);
    return (
      e.operatorDefinition === undefined && !isFreeName(e) && !isFreeCallHead(e)
    );
  };
  const visit = (e: Expression): boolean => {
    if (visited.has(e)) return false;
    visited.add(e);
    if (isSymbol(e)) return e.symbol === name && reads(e);
    if (isDictionary(e)) return e.values.some(visit);
    if (!isFunction(e)) return false;
    return (e.operator === name && reads(e)) || e.ops.some(visit);
  };
  return visit(value);
}

/** Whether the function literal `literal` reads a variable, with a value or not,
 * or an object or an array, directly or in a function that it calls. */
function readsVariableValue(
  ce: ComputeEngine,
  literal: Expression,
  visited: Set<Expression> = new Set()
): boolean {
  const bound = new Set<object>();
  const visit = (e: Expression): boolean => {
    if (visited.has(e)) return false;
    visited.add(e);
    if (isObjectOrArray(e)) return true;
    if (isDictionary(e)) return e.values.some(visit);
    const call = isFunction(e);
    if (call && (e._numericStore !== undefined || e._isLiteralData()))
      return false;
    if (!call && !isSymbol(e)) return false;
    if (call) {
      if (pointVariables(e).some(({ def }) => !bound.has(def))) return true;
      noteOwnNames(e, bound);
    }
    const name = call ? e.operator : e.symbol;
    const own = e.valueDefinition ?? e.operatorDefinition;
    if (own === undefined || !bound.has(own)) {
      const binding =
        isFreeName(e) || isFreeCallHead(e)
          ? freeBinding(e)
          : bindingInContext(ce, name, own);
      if (binding !== undefined && 'value' in binding) {
        // A variable with no value counts: a later statement can give it one.
        if (!binding.value.isConstant) return true;
      } else if (
        binding !== undefined &&
        !isLibraryDefinition(ce, name, binding) &&
        binding.operator.lambda !== undefined
      ) {
        const callee = binding.operator._lambdaLiteral;
        if (callee === undefined || readsVariableValue(ce, callee, visited))
          return true;
      }
    }
    return call && e.ops.some(visit);
  };
  return inBodyScope(ce, literal, () => visit(literal));
}

/** Whether `value` is or holds an object or an array, whose content a later
 * statement can change, or a lazy collection or a function in a list, a tuple
 * or a dictionary. */
function holdsSharedValue(value: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (isObjectOrArray(e)) return true;
    if (isDictionary(e)) return e.values.some(visit);
    if (!isFunction(e) || e._numericStore !== undefined || e._isLiteralData())
      return false;
    if (seen.has(e)) return false;
    seen.add(e);
    if (e !== value && (e.operator === 'Function' || e.isLazyCollection))
      return !isPlainRange(e);
    return e.ops.some(visit);
  };
  return visit(value);
}

/** A bit of `parameterWrites`: a write outside every `Function` literal. */
const WRITE_OUTSIDE_LITERAL = 1;
/** A bit of `parameterWrites`: a write inside a `Function` literal. */
const WRITE_IN_LITERAL = 2;
/** A bit of `parameterWrites`: a read outside every `Function` literal. */
const READ_OUTSIDE_LITERAL = 4;
/** A bit of `parameterWrites`: a read or a write that denotes the parameter
 * only by its name. A `Function` literal that encloses it does not clear it. */
const MATCHED_BY_NAME = 8;
/** A read in a function value that keeps the activation of the call. */
const READ_IN_CLOSURE = 16;

/**
 * Where `expr` writes and reads the parameter of `sub`, as a set of bits:
 * `WRITE_OUTSIDE_LITERAL` for a write that no `Function` literal of `expr`
 * encloses, `WRITE_IN_LITERAL` for a write in a `Function` literal,
 * `READ_IN_CLOSURE` for a read in a closure,
 * `READ_OUTSIDE_LITERAL` for a read (a symbol occurrence, or a call whose
 * operator is the parameter) that no `Function` literal encloses, and
 * `MATCHED_BY_NAME` for a read or a write that denotes the parameter only by
 * its name, wherever it is. `0` when `expr` has no occurrence of the
 * parameter.
 *
 * A write is an `Assign` or a `Declare` whose target denotes the parameter:
 * the symbol of the parameter, a tuple pattern that holds it, or an indexed
 * target (`At`) or a field target (`Field`) whose collection is a write of
 * it. A read of the parameter in an index (`At(L, y)`) is not a write. The symbol denotes the parameter
 * when it has its name and its binding is the parameter's or an activation
 * of it (`sameBindingDef`); a symbol that has no binding (in a held
 * operand) denotes it by its name. The target of a canonical `Assign` or
 * `Declare` has no binding either, but it denotes the parameter as the
 * statement does, not by name. A held binder (a held `Block` whose
 * `Declare` makes the name a local, a held `Sum` with the index `y`) binds
 * the name by its syntax (`heldBoundNames`).
 *
 * An occurrence below a node that binds the name itself
 * (`parameterOwnBinding`) denotes another binding and does not count.
 *
 * The walk enters the values of a dictionary, as the substitution does
 * (`rewriteWithBinders`). It reads each node once: a result can share a
 * subexpression on many paths (a tuple that holds the previous tuple
 * twice), and without the memo the walk is exponential in the depth.
 */
function parameterWrites(
  expr: Expression,
  sub: ParameterSub,
  kept?: ReadonlySet<Expression>
): number {
  const [binding, name] = sub;
  // `0` when `def` (the binding of an occurrence of the name) is not the
  // parameter's, `MATCHED_BY_NAME` when the occurrence has no binding or
  // the parameter has none to compare, `BOUND` when the binding is the
  // parameter's or an activation of it.
  const BOUND = 1;
  const match = (def: BoxedValueDefinition | undefined): number => {
    if (def === undefined || binding === undefined) return MATCHED_BY_NAME;
    return sameBindingDef(def, binding) ? BOUND : 0;
  };
  const denotes = (sym: Expression & { symbol: string }): number =>
    sym.symbol !== name
      ? 0
      : match(
          (sym as { valueDefinition?: BoxedValueDefinition }).valueDefinition
        );
  // How the target of a write denotes the parameter, as `match` does. The
  // target of a canonical `Assign` or `Declare` has no binding: the write
  // finds it in the scope where it runs, so it denotes the parameter as the
  // statement does, not by name. The target of a held statement (it is
  // not canonical) denotes the parameter by name.
  const targetWrites = (target: Expression, canonical: boolean): number => {
    if (isSymbol(target)) {
      const matched = denotes(target);
      return canonical && matched === MATCHED_BY_NAME && binding !== undefined
        ? BOUND
        : matched;
    }
    if (isFunction(target, 'Tuple'))
      return target.ops.reduce(
        (bits, op) => bits | targetWrites(op, canonical),
        0
      );
    if (isFunction(target, 'At') || isFunction(target, 'Field'))
      return target.op1 === undefined ? 0 : targetWrites(target.op1, canonical);
    return target.has(name) ? BOUND : 0;
  };
  // The reads of the target of a write: the indexes of an `At` target
  // (`At(L, y)` reads `y`), not the names that it writes.
  const targetReads = (target: Expression): number => {
    if (isSymbol(target)) return 0;
    if (isFunction(target, 'Tuple'))
      return target.ops.reduce((bits, op) => bits | targetReads(op), 0);
    if (isFunction(target, 'At') || isFunction(target, 'Field'))
      return target.ops.reduce(
        (bits, op, i) => bits | (i === 0 ? targetReads(op) : walk(op)),
        0
      );
    return walk(target);
  };
  const ownBinding = parameterOwnBinding([sub]);
  const memo = new Map<Expression, number>();
  const walk = (e: Expression): number => {
    if (isSymbol(e)) {
      const matched = denotes(e);
      return matched === 0
        ? 0
        : READ_OUTSIDE_LITERAL | (matched & MATCHED_BY_NAME);
    }
    if (!isDictionary(e) && (!isFunction(e) || e._numericStore !== undefined))
      return 0;
    // A node that another call captured (see `bindingKeyedSubs`).
    if (kept?.has(e)) return 0;
    const known = memo.get(e);
    if (known !== undefined) return known;
    let result = 0;
    if (isDictionary(e)) {
      for (const key of e.keys) result |= walk(e.get(key)!);
    } else if (isFunction(e)) {
      const write =
        (isFunction(e, 'Assign') || isFunction(e, 'Declare')) &&
        e.op1 !== undefined;
      if (write) {
        const matched = targetWrites(e.op1, e.isCanonical);
        if (matched !== 0)
          result = WRITE_OUTSIDE_LITERAL | (matched & MATCHED_BY_NAME);
      }
      // A call whose operator is the parameter reads it, with the binding
      // rules of the substitution (`applicationValue`): a call with no
      // binding and no operator definition denotes the parameter by name.
      if (e.operator === name) {
        const def = e.valueDefinition;
        const matched =
          def === undefined && e.operatorDefinition !== undefined
            ? 0
            : match(def);
        if (matched !== 0)
          result |= READ_OUTSIDE_LITERAL | (matched & MATCHED_BY_NAME);
      }
      const own = ownBinding(e, name);
      if (own !== 'all') {
        // A held node has no scope: the operands where its index binds the
        // name are read from its syntax (`binderBoundAt`).
        const binders =
          own === 'none'
            ? undefined
            : declaredBinders(e, own === 'held' ? 'pre' : 'post');
        e.ops.forEach((op, i) => {
          const quoted = rewriteQuotedOperand(e, i, op, (request) => {
            result |= walk(request);
            return request;
          });
          if (quoted !== undefined) {
            // The substitution also replaces the names of a formula whose
            // variable no scope binds (`closeFormula()`).
            if (
              i === 0 &&
              unscopedFormulaVariables(e)?.includes(name) === false &&
              op.has(name)
            )
              result |= READ_OUTSIDE_LITERAL;
            return;
          }
          if (own === 'none') {
            result |= write && i === 0 ? targetReads(op) : walk(op);
            return;
          }
          const clause = ownIndexClauseAt(e, i, binders);
          if (
            clause === undefined ||
            !clause.names.includes(name) ||
            !isFunction(op)
          ) {
            const bound =
              own === 'held'
                ? binderBoundAt(binders, name, i)
                : boundVariableNamesInOperand(e, i, binders).includes(name);
            if (!bound) result |= walk(op);
            return;
          }
          // The operands of the clause that are outside the scope of its
          // index (its bounds, its collection) read the enclosing binding.
          op.ops.forEach((o, j) => {
            if (clause.outside(j)) result |= walk(o);
          });
        });
      }
      // A function value, or a lazy collection with its callback, keeps the
      // activation it was made in, which reaches the call frame (one that
      // does not is in `kept`), so an occurrence bound to the parameter
      // inside it reads and writes the frame. An occurrence matched by name
      // keeps its bit. A `Function` node outside both (a literal that the
      // call did not evaluate: a branch of an undecided `If`, a held
      // literal) keeps no activation, so a write in it stays a write
      // outside every function value.
      const closure = keepsActivation(e);
      if (closure || lazyViewActivationOf(e) !== undefined) {
        if (closure && (result & READ_OUTSIDE_LITERAL) !== 0)
          result |= READ_IN_CLOSURE;
        if ((result & WRITE_OUTSIDE_LITERAL) !== 0) result |= WRITE_IN_LITERAL;
        result &= ~(WRITE_OUTSIDE_LITERAL | READ_OUTSIDE_LITERAL);
      }
    }
    memo.set(e, result);
    return result;
  };
  return walk(expr);
}

/**
 * True when the scope entry `entry` of `name` holds the binding of the
 * parameter `name` of `subs` (`sameBindingDef`).
 */
function isParameterEntry(
  subs: ReadonlyArray<ParameterSub>,
  entry: BoxedDefinition | undefined,
  name: string
): boolean {
  return (
    entry !== undefined &&
    'value' in entry &&
    subs.some(
      ([binding, param]) =>
        param === name &&
        binding !== undefined &&
        sameBindingDef(entry.value, binding)
    )
  );
}

/**
 * True when the scope entry `entry` holds the binding of a parameter of a
 * `Function` literal. The body `Block` of a literal holds its own parameters
 * (bound by the literal) and the parameters of the enclosing literals that
 * it reads; neither is a binder of the `Block`, so neither is renamed.
 * `a ↦ Apply(v ↦ Map(j ↦ v[j] + a, …), Map(q ↦ a + q, …))` read `a_1`, free,
 * when the `a` of the callback counted as bound.
 */
function isEnclosingParameterEntry(
  entry: BoxedDefinition | undefined
): boolean {
  return (
    entry !== undefined &&
    'value' in entry &&
    isFunctionLiteralParameter(entry.value)
  );
}

/**
 * How `node` binds `name` itself, so that an occurrence of `name` below it
 * does not denote the parameter `name` of `subs`. `'all'`: in every
 * operand (a `Function` literal whose parameter list holds the name, a
 * `Block` that makes the name a local of the whole block). `'scope'`: in
 * the operands where the scope of `node` holds the name with a binding
 * that is not the parameter's (an index of a `Sum`, a local function); an
 * index binds its own clause and the later ones only, and the bounds of
 * its own clause are outside its scope (`boundVariableNamesInOperand`,
 * `ownIndexClauseAt`). `'held'`: like `'scope'`, for a node that is not
 * canonical (held content), which has no scope: an index of its clauses
 * binds the name, read from its syntax (`heldBoundNames`); and for a
 * `MatchCase`, canonical or not, whose capture binds the name in its guard
 * and its body (`matchCaseCaptureNames`). A held `Block`
 * whose `Declare` makes the name a local gives `'all'`. `'none'`: in no
 * operand. A scope entry that holds the binding of the parameter does not
 * bind the name (`parameterSubBinds`).
 */
function parameterOwnBinding(
  subs: ReadonlyArray<ParameterSub>
): (node: Expression, name: string) => 'all' | 'scope' | 'held' | 'none' {
  return (node, name) => {
    if (isFunction(node, 'Function')) {
      for (let i = 1; i < node.ops.length; i++)
        if (functionLiteralParameterNames(node.ops[i]).includes(name))
          return 'all';
    } else if (
      !node.isCanonical &&
      node.localScope === undefined &&
      heldBoundNames(node).includes(name)
    )
      return node.operator === 'Block' ? 'all' : 'held';
    // A canonical `MatchCase` has no scope either: a capture binds the name
    // in the guard and the body, read as for a held binder.
    if (matchCaseCaptureNames(node).includes(name)) return 'held';
    if (blockLocals(node).has(name)) return 'all';
    const entry = node.localScope?.bindings.get(name);
    if (entry !== undefined && !isParameterEntry(subs, entry, name))
      return 'scope';
    return 'none';
  };
}

/**
 * The hook of `bindingKeyedSubs` that gives the names that a node binds,
 * from the names of its scope (`boundVariableNames`).
 *
 * A scope entry that holds the binding of the parameter of `subs` with the
 * same name (`sameBindingDef`) does not bind the name: it holds the binding
 * of a parameter of an enclosing literal. Canonicalization puts it there
 * when a nested `Block` (the body of a nested literal, or an inner block of
 * the body) reads the parameter, and an occurrence below it still denotes
 * the parameter. When it counted as a binder, the substitution skipped the
 * occurrence, and a later read found another binding of the name: with
 * `F = (y, w) ↦ (x ↦ y^x)`, `F(x)(5)(y)` gave `y^y`, not `x^y`. An entry
 * that holds the binding of a parameter of any other literal does not bind
 * the name either (`isEnclosingParameterEntry`): that literal binds it at
 * its own `Function` node.
 *
 * A `Block` binds each local that it makes for all of its statements
 * (`blockLocalNames`), also when its scope does not hold the binding
 * of the local (a run of the block declares it again): a `Declare` of a
 * fresh local `y` in a nested block makes a local of that block, which the
 * substitution of the parameter `y` does not touch. A held `Block` (not
 * canonical) has no scope: it binds the targets of its `Declare`
 * statements (`heldBoundNames`), so `y ↦ Deferred(Block(Declare(y), y))`
 * applied to `5` keeps its block as it is. A held operator with binding
 * sites (`Sum`, `Product`, `Comprehension`, `Integrate`, …) has no scope
 * either: it binds the indexes of its clauses, read from its syntax
 * (`heldBoundNames`), each in the operands where the index is in scope
 * (`rewriteWithBinders`). So `k ↦ Deferred(Sum(k·y, Limits(k, 1, 3)))` applied
 * to `5` keeps its sum as it is, and `k ↦ Deferred(Sum(j·y, Limits(j, 1, k)))`
 * applied to `5` gives `Deferred(Sum(j·y, Limits(j, 1, 5)))`: the bounds of a
 * clause are outside the scope of its own index.
 *
 * A `Function` literal still binds each name of its parameter list. The
 * literal that is applied can be in the result (a user function that calls
 * itself from the callback of a lazy operator), and its parameter list and
 * its body then hold the parameter's own binding. They must keep it (see
 * `bindingKeyedSubs`).
 */
function parameterSubBinds(
  subs: ReadonlyArray<ParameterSub>,
  foreign?: ReadonlySet<Expression>
): (node: Expression, names: readonly string[]) => readonly string[] {
  return (node, names) => {
    // A node that another call captured binds every parameter for the
    // substitution (see `bindingKeyedSubs`).
    if (foreign?.has(node)) {
      const added = subs
        .map(([, name]) => name)
        .filter((name) => !names.includes(name));
      return added.length === 0 ? names : [...names, ...added];
    }
    if (isFunction(node, 'Function')) return names;
    const held = !node.isCanonical && node.localScope === undefined;
    const locals = held ? heldBoundNames(node) : blockLocalNames(node);
    const kept = names.filter(
      (name) =>
        locals.includes(name) ||
        !(
          isParameterEntry(subs, node.localScope?.bindings.get(name), name) ||
          isEnclosingParameterEntry(node.localScope?.bindings.get(name))
        )
    );
    const added = locals.filter((name) => !names.includes(name));
    return kept.length === names.length && added.length === 0
      ? names
      : [...kept, ...added];
  };
}

/** The two visitors of `bindingKeyedSubs` for `subs`: one for the symbol
 * occurrences of the parameters and one for their calls. `symbolValue` and
 * `applicationValue` are their tests, which build nothing: the value that
 * replaces the symbol, or the function value that replaces the operator of
 * the call, or `undefined` when the substitution keeps it. */
function parameterSubVisitors(subs: ReadonlyArray<ParameterSub>): {
  visitSymbol: (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ) => Expression;
  visitApplication: (
    app: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined;
  symbolValue: (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined;
  applicationValue: (
    app: Expression,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined;
} {
  const symbolValue = (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const def = (sym as { valueDefinition?: BoxedValueDefinition })
      .valueDefinition;
    const free = isFreeName(sym);
    for (const [binding, name, value, ambiguous, captured] of subs) {
      // A free name whose value was captured (`freeBinding` of the
      // substitution): it is replaced when it resolves to the captured
      // definition.
      if (
        free &&
        captured !== undefined &&
        sym.symbol === name &&
        shadowed?.has(name) !== true &&
        freeBinding(sym) === captured
      )
        return value;
      // Bound: it denotes this parameter — either the literal's own binding
      // or this frame's activation of it.
      if (
        def !== undefined &&
        binding !== undefined &&
        sameBindingDef(def, binding) &&
        (!ambiguous || def === binding) &&
        shadowed?.has(name) !== true
      )
        return value;
      // Raw: a lazy operator holds its operands unevaluated, so the body
      // source reaches here un-canonicalized and its parameter references
      // carry no binding at all (`Map`'s held body, a pipe's `_1` topic). An
      // unbound occurrence has nothing else it could denote inside this
      // frame, so the name is the whole answer — the same rule the equality
      // contract uses for a raw operand. A free name (`isFreeName()`,
      // `binding-unit.ts`) carries no binding but is not raw: it was boxed
      // outside the literal, and it never denotes a parameter.
      if (
        def === undefined &&
        !free &&
        sym.symbol === name &&
        shadowed?.has(name) !== true
      )
        return value;
    }
    return undefined;
  };
  // A call of a parameter that holds a function is an occurrence of the
  // parameter too, with the same two halves as a symbol: `f(x)` becomes
  // `Apply(value, x)`. Without it, `function g(f) { [f(x) for x in [1, 2]]
  // }` applied to `a ↦ a + 1` returned the lazy comprehension with the call
  // `f(x)`, which read `f` after the call frame was popped: its cells were
  // `f(1)` and `f(2)`.
  const applicationValue = (
    app: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const name = app.operator;
    if (shadowed?.has(name) === true) return undefined;
    const def = app.valueDefinition;
    // Several substitutions can have the name (the locals of nested scopes,
    // innermost first). A raw occurrence
    // matches by name alone, so the first substitution of that name, the
    // innermost local, decides: when its value is not a function, the call
    // is not a call of a function value and is kept, and an outer local of
    // the same name, which the inner one shadows, is not used. A bound
    // occurrence takes the first substitution whose binding matches.
    // A free call head (`isFreeCallHead()`) carries no binding but is not
    // raw: it never denotes a parameter. It is replaced only by a
    // substitution that captured the value of the definition that it
    // resolves to (`freeBinding` of the substitution).
    if (def === undefined && isFreeCallHead(app)) {
      const resolved = freeBinding(app);
      if (resolved === undefined) return undefined;
      for (const [, param, value, , captured] of subs)
        if (param === name && captured === resolved)
          return value.type.matches('function') ? value : undefined;
      return undefined;
    }
    const raw = def === undefined && app.operatorDefinition === undefined;
    for (const [binding, param, value, ambiguous, captured] of subs) {
      if (param !== name) continue;
      // `captured` is the function that a `let` gives the name.
      const bound =
        raw ||
        (captured !== undefined &&
          'operator' in captured &&
          captured.operator === app.operatorDefinition) ||
        (def !== undefined &&
          binding !== undefined &&
          sameBindingDef(def, binding) &&
          (!ambiguous || def === binding));
      if (!bound) continue;
      return value.type.matches('function') ? value : undefined;
    }
    return undefined;
  };
  // A symbol value is inserted as a copy (the same occurrence: its home
  // scope and its unit are kept, `_unshared()`). The node of the argument
  // is also an operand of the call, and the boxing of a closure in the
  // result marks its occurrences (`markFunctionLiteralCaptures()`): a mark
  // on the shared node changed the type of the call after its evaluation.
  const visitSymbol = (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression => {
    const value = symbolValue(sym, shadowed);
    if (value === undefined) return sym;
    return isSymbol(value)
      ? (value as unknown as { _unshared(): Expression })._unshared()
      : value;
  };
  const visitApplication = (
    app: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const value = applicationValue(app, shadowed);
    return value === undefined
      ? undefined
      : applyFunctionValue(value, app, ops);
  };
  return { visitSymbol, visitApplication, symbolValue, applicationValue };
}

/** True when `value`, the value of the variable `def`, is the argument of a call
 * and is a function, or a list, a tuple or a dictionary that holds one. */
function isArgumentFunction(
  value: Expression,
  def: BoxedValueDefinition | undefined
): boolean {
  return isFunctionLiteralParameter(def) && holdsFunction(value);
}

/**
 * True when `held`, the value of the local variable `def`, is a function that was
 * made in the call that declares the variable: a local function, and not an
 * argument with another name (`let f = h`) or a function that another call
 * made. `scope` is the scope of the variable, or a scope inside it.
 */
function isMadeInCallOf(
  held: Expression,
  def: BoxedValueDefinition,
  scope: Scope
): boolean {
  if (isFunctionLiteralParameter(def)) return false;
  const made = capturedActivationOf(held);
  if (made === undefined) return false;
  let declaring: Scope | null | undefined = scope;
  while (declaring && !holdsVariable(declaring, def))
    declaring = declaring.parent;
  return declaring ? callScopeOf(declaring) === callScopeOf(made) : false;
}

/** True when `def` is the definition of a variable of `scope`. */
function holdsVariable(scope: Scope, def: BoxedValueDefinition): boolean {
  for (const binding of scope.bindings.values())
    if ('value' in binding && binding.value === def) return true;
  return false;
}

/** The first scope, from `scope`, that is the frame of a call or that holds a
 * parameter of a function, or `undefined`. */
function callScopeOf(scope: Scope): Scope | undefined {
  for (let s: Scope | null | undefined = scope; s; s = s.parent) {
    if (callFrameBodyOf(s) !== undefined) return s;
    for (const binding of s.bindings.values())
      if ('value' in binding && isFunctionLiteralParameter(binding.value))
        return s;
  }
  return undefined;
}

/** The free names of the function `value`, the argument of a call: names of the
 * caller. A parameter of the function that made `value` is one, although the scope
 * of the body holds its binding (`valueBinderNames()`). In a local function, such a
 * name is the variable of a calculus operator that calls it
 * (`docs/SCOPING-MODEL.md`, "The arguments of a call"), and must not rename it. */
function freeNamesOfArgument(value: Expression): ReadonlySet<string> {
  return freeNamesOf(value, true, false, undefined, valueBinderNames);
}

/** The free names of the value of `sub`. */
function freeNamesOfSub([binding, , value]: ParameterSub): ReadonlySet<string> {
  return isArgumentFunction(value, binding)
    ? freeNamesOfArgument(value)
    : freeNamesOf(value);
}

/**
 * The `visitBinder` hook of `bindingKeyedSubs` that makes the substitution
 * capture-avoiding, or `undefined` when no value has a free name.
 *
 * A value can mention a name that a binder of `expr` binds. When an
 * occurrence of the parameter is below that binder, the substituted value
 * lands in its scope, and the binder captures the name of the value:
 * applying `y ↦ (x ↦ y^x)` to the free symbol `x` gave `x ↦ x^x`, and
 * applying the result to `y` gave `y^y`, not `x^y`. The hook renames the
 * bound name of such a binder to a fresh name before the walk descends
 * into it (`renameBoundVariables`), so the result is `x_1 ↦ x^(x_1)`.
 *
 * A binder is renamed only when both hold: it binds a name that is free in
 * the value of a parameter that is not shadowed at the binder, and the
 * subtree of the binder has an occurrence of that parameter which the
 * substitution replaces. Every other binder is kept as it is, with its
 * identity, so a value with no capture prints as before.
 *
 * A derivative whose variable is the parameter counts as an occurrence too
 * (`isAtValue`): the substitution takes it at the value (`calculusAtArgument()`),
 * which puts the value below the binder. With `t` replaced by `s`,
 * `Sum(s·D(t^3, t), s = 1..3)` is
 * `Sum(s_1·EvaluateAt(t ↦ D(t^3, t), s), s_1 = 1..3)`.
 *
 * The free names of the values and the names used in `expr` are computed
 * only when the walk reaches a binder, and once per substitution.
 *
 * The target of an `Assign` of a held block is a local of the block or not
 * depending on the scope where the block is released
 * (`heldBlockAssignTargets`). When such a target would capture a name of a
 * value, the hook throws `UnavoidableCapture`, and the application declines
 * (it stays unevaluated). So does a rename that `renameBoundVariables`
 * cannot do.
 */
function captureAvoidingBinderVisitor(
  expr: Expression,
  subs: ReadonlyArray<ParameterSub>,
  binds: (node: Expression, names: readonly string[]) => readonly string[],
  kept?: ReadonlySet<Expression>,
  isAtValue?: IsAtValue,
  freeNamesOfSubs: () => ReadonlyArray<ReadonlySet<string>> = () =>
    subs.map(freeNamesOfSub)
):
  | ((
      node: Expression,
      shadowed: ReadonlySet<string> | undefined
    ) => Expression | undefined)
  | undefined {
  if (subs.length === 0) return undefined;
  let free: ReadonlyArray<ReadonlySet<string>> | undefined;
  let used: Set<string> | undefined;
  // The function literals that are the formula of a calculus operator: their
  // parameter is the variable of the operator. The walk meets the operator
  // first.
  const formulas = new Set<Expression>();
  return (node, shadowed) => {
    const calculus =
      isFormulaHead(node.operator) && isLibraryOperator(node, node.operator);
    if (calculus && isFunction(node) && isFunction(node.op1, 'Function'))
      formulas.add(node.op1);
    const mathematical = calculus || formulas.has(node);
    // Nothing is substituted in a node that another call captured (see
    // `bindingKeyedSubs`), so no name of it needs a rename.
    if (kept?.has(node)) return undefined;
    // A local of a `Block` that an `Assign` or a `Declare` statement makes
    // is bound by the block too, although its scope does not hold its
    // binding when the block is not running (`blockLocalNames`). A node
    // that is not canonical, other than a `Function` literal, has no scope:
    // what it binds is read from its syntax (`heldBoundNames`).
    const block = isFunction(node, 'Function') ? node.ops[0] : node;
    const held = !(
      node.isCanonical ||
      node.localScope !== undefined ||
      isFunction(node, 'Function')
    );
    const bound = held
      ? new Set(heldBoundNames(node))
      : new Set([
          ...binds(node, boundVariableNames(node)),
          ...blockLocalNames(block),
        ]);
    // The target of an `Assign` of a held block may or may not be a local
    // of the block when it is released (`heldBlockAssignTargets`): when it
    // would capture, the application declines.
    const maybeBound = held ? heldBlockAssignTargets(node) : undefined;
    // The variable of a held `D`, `Series` or indefinite `Integrate` is free
    // (`pointVariableNames()`): the value of the node is a function of it.
    // A replacement of the variable inside the node gives an invalid node
    // or the value of another expression (`D(k^2, k)` with `k` replaced by
    // `3` is `D(9, 3)`), and a rename gives a function of another name. A
    // value that holds the name, put in the node, is captured by the
    // variable (`k ↦ Deferred(D(k·y, y))` applied to `y` would give
    // `D(y·y, y)`, whose value is `2y`, not `y`). In both cases the
    // application declines.
    const point = held ? pointVariableNames(node) : undefined;
    if (
      bound.size === 0 &&
      (maybeBound?.size ?? 0) === 0 &&
      point === undefined
    )
      return undefined;
    free ??= freeNamesOfSubs();
    // A sub that replaces the name `name` by the symbol `name` changes no
    // occurrence of the node, as `pointEntries()` (`boxed-function.ts`)
    // skips it: `(x ↦ Deferred(D(x^2, x)))(x)` keeps the held node.
    const isIdentity = (sub: ParameterSub, name: string) =>
      sub[1] === name && isSymbol(sub[2], name);
    const capturesIn = (name: string) => {
      const capturing = subs.filter(
        (sub, i) =>
          free![i].has(name) &&
          shadowed?.has(sub[1]) !== true &&
          !isIdentity(sub, name)
      );
      if (capturing.length === 0) return false;
      return (
        (isAtValue !== undefined &&
          capturesAtValue(
            node,
            capturing,
            shadowed,
            binds,
            name,
            mathematical,
            isAtValue
          )) ||
        substitutesIn(node, capturing, shadowed, binds, name, mathematical)
      );
    };
    for (const name of maybeBound ?? [])
      if (capturesIn(name)) throw new UnavoidableCapture();
    for (const name of point ?? []) {
      if (capturesIn(name)) throw new UnavoidableCapture();
      const replaced = subs.filter(
        (sub) =>
          sub[1] === name &&
          shadowed?.has(name) !== true &&
          !isIdentity(sub, name)
      );
      if (replaced.length > 0 && substitutesIn(node, replaced, shadowed, binds))
        throw new UnavoidableCapture();
    }
    const names: string[] = [];
    for (const name of bound) if (capturesIn(name)) names.push(name);
    if (names.length === 0) return undefined;
    used ??= namesIn([expr, ...subs.map(([, , value]) => value)]);
    if (!isLibraryOperator(node, 'Integrate')) {
      const renamed = renameBoundVariables(node, names, used);
      return renamed && callBoundNames(node).length > 0
        ? atWrittenPoint(node, renamed)
        : renamed;
    }
    // The differential and the parameter of the integrand denote the
    // same variable. Give them the same fresh name before descending.
    const chosen = new Map<string, string>();
    const renamed = renameBoundVariables(node, names, used, chosen);
    return renamed === undefined
      ? undefined
      : renameIntegrandParameters(renamed, names, used, chosen);
  };
}

/** Whether the substitution takes the calculus node `app`, below binders that
 * bind the names `shadowed`, at the value of one of `subs`. */
type IsAtValue = (
  app: Expression,
  subs: ReadonlyArray<ParameterSub>,
  shadowed: ReadonlySet<string> | undefined
) => boolean;

/**
 * True when the substitution of `subs` takes a calculus node below the binder
 * `node` at a value (`isAtValue`), where the name `capture` is bound.
 *
 * Throws `UnavoidableCapture` when the calculus node is taken at the argument of
 * a call, or reads one, and a calculus operator whose variable is `capture` is
 * around it, `node` or an operator below it: the name in the argument is that
 * variable. A
 * rename of `node` also renames the variable of the operator below it, so with
 * `c` replaced by `s`, `Sum(Integrate(s·D(c^3, c), s), s = 1..3)` would read
 * the `s` of the argument as a constant. A variable that an assignment saves
 * (`overSavedValues()`), and that is not a parameter, holds a name of the caller.
 */
function capturesAtValue(
  node: Expression,
  subs: ReadonlyArray<ParameterSub>,
  shadowed: ReadonlySet<string> | undefined,
  binds: (node: Expression, names: readonly string[]) => readonly string[],
  capture: string,
  mathematical: boolean,
  isAtValue: IsAtValue
): boolean {
  const args = subs.filter(
    ([binding, , , , saved]) =>
      saved === undefined || isFunctionLiteralParameter(binding)
  );
  let found = false;
  const atArgument = new Set<Expression>();
  const inFormula = new Set<Expression>();
  const addNodes = (e: Expression): void => {
    if (!isFunction(e) || inFormula.has(e)) return;
    inFormula.add(e);
    e.ops.forEach(addNodes);
  };
  rewriteWithBinders(
    node,
    (sym) => sym,
    shadowed,
    false,
    undefined,
    (app, _ops, here) => {
      if (here?.has(capture) !== true || !isAtValue(app, subs, here))
        return undefined;
      found = true;
      if (
        args.length > 0 &&
        (isAtValue(app, args, here) || substitutesIn(app, args, here, binds))
      )
        atArgument.add(app);
      return undefined;
    },
    (inner) => {
      if (
        inner !== node &&
        args.length > 0 &&
        isFunction(inner) &&
        isFormulaHead(inner.operator) &&
        isLibraryOperator(inner, inner.operator) &&
        (boundVariableNames(inner).includes(capture) ||
          boundVariableNames(inner.op1).includes(capture) ||
          formulaVariableNames(inner.operator, inner.ops).has(capture))
      )
        inner.ops.forEach(addNodes);
      return undefined;
    },
    binds
  );
  // Compared after the walk, which visits a shared node once.
  for (const app of atArgument)
    if (mathematical || inFormula.has(app)) throw new UnavoidableCapture();
  return found;
}

/** True when the substitution of `subs` in `node`, under the names
 * `shadowed`, replaces at least one occurrence. The walk is the walk of the
 * substitution (`rewriteWithBinders`), with the same shadowing rules, but
 * the visitors only test each occurrence and build nothing. The first
 * occurrence that the substitution replaces ends the walk: the visitor
 * throws `SUBSTITUTES`, which only this function catches. */
function substitutesIn(
  node: Expression,
  subs: ReadonlyArray<ParameterSub>,
  shadowed: ReadonlySet<string> | undefined,
  binds: (node: Expression, names: readonly string[]) => readonly string[],
  capture?: string,
  mathematical = false
): boolean {
  const { symbolValue, applicationValue } = parameterSubVisitors(subs);
  try {
    rewriteWithBinders(
      node,
      (sym, sh) => {
        if (symbolValue(sym, sh) !== undefined) throw SUBSTITUTES;
        return sym;
      },
      shadowed,
      false,
      undefined,
      (app, _ops, sh) => {
        if (applicationValue(app, sh) !== undefined) throw SUBSTITUTES;
        return undefined;
      },
      (inner, sh) => {
        // A nested formula in the variable `capture` splices the parameter
        // under its own binder, so an outer binder of that name cannot
        // capture it. An index can capture any other name of the value: the
        // `k` of `k*t` in `[D(k*t*p, t) for k in 1..2]`. The variable of an
        // outer calculus operator (`mathematical`) is the name of the value:
        // the `t` of `u*t` in `D(D(u*t*p, u), t)`.
        if (!capture || inner === node) return undefined;
        const formula = parameterFormula(inner);
        if (
          !formula ||
          (!mathematical &&
            !formulaReadNames(inner.operator, formula.raw).has(capture))
        )
          return undefined;
        const result = closeFormula(
          inner,
          sh,
          (sym) => symbolValue(sym, sh),
          (app) => applicationValue(app, sh),
          new Set()
        );
        return result === 'captured' ? undefined : result;
      },
      binds
    );
  } catch (e) {
    if (e === SUBSTITUTES) return true;
    throw e;
  }
  return false;
}

/** Thrown by the visitors of `substitutesIn` to end its walk. */
const SUBSTITUTES = { substitutes: true };

/**
 * The names that occur free in `expr`: the symbols and the operators of the
 * calls that no binder of `expr` binds.
 *
 * The scope of a `Block` also holds a binding for each free symbol of the
 * block that resolved to nothing when it was boxed: boxing declares it there
 * with no value and the type `unknown` (`placeholderBindings`). Such a
 * binding binds nothing, so an occurrence bound to it is free, although the
 * name is in the scope: the `x` of `t ↦ x`, boxed when no `x` is declared.
 * An occurrence bound to such a binding that is also below a real binder of
 * its name is then counted as free too. That can only cause a rename that is
 * not necessary, never a capture.
 *
 * With `pointVariables` set, a variable of a `D`, `Series` or indefinite
 * `Integrate` node (`pointVariableNames()`) that no binder above the node
 * binds is free too, as `subs()` reads it: the value of the node is a
 * function of the variable. The occurrences of the variable in the operands
 * of the node are still bound by the node.
 */
function freeNamesOf(
  expr: Expression,
  operators = true,
  pointVariables = false,
  onFree?: (sym: Expression & { symbol: string }) => void,
  bindsNames?: typeof valueBinderNames
): ReadonlySet<string> {
  const names = new Set<string>();
  const placeholders = placeholderBindings(expr);
  const isFree = (
    name: string,
    def: BoxedValueDefinition | undefined,
    shadowed: ReadonlySet<string> | undefined
  ) =>
    shadowed?.has(name) !== true ||
    (def !== undefined && placeholders.has(def));
  rewriteWithBinders(
    expr,
    (sym, shadowed) => {
      const def = (sym as { valueDefinition?: BoxedValueDefinition })
        .valueDefinition;
      if (isFree(sym.symbol, def, shadowed)) {
        names.add(sym.symbol);
        onFree?.(sym);
      }
      return sym;
    },
    undefined,
    false,
    undefined,
    (app, _ops, shadowed) => {
      if (operators && isFree(app.operator, app.valueDefinition, shadowed))
        names.add(app.operator);
      return undefined;
    },
    pointVariables
      ? (node, shadowed) => {
          for (const name of pointVariableNames(node) ?? [])
            if (shadowed?.has(name) !== true) names.add(name);
          return undefined;
        }
      : undefined,
    bindsNames
  );
  return names;
}

/**
 * The names of the caller in the function value `fn`, a local function: the free
 * names of the functions that it reads and that the call which declares them did
 * not make (an argument of the call). `close` gives such a function with the values
 * of its variables in place. A name that the body of `fn`, or of another local
 * function that it reads, writes is not a name of the caller: in a calculus
 * operator it is the variable (`docs/SCOPING-MODEL.md`, "The arguments of a call").
 */
function callerNamesOf(
  fn: Expression,
  close: (value: Expression) => Expression
): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const pending = [fn];
  for (let f = pending.pop(); f; f = pending.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    for (const name of freeNamesOfArgument(f)) {
      let scope = capturedActivationOf(f);
      while (scope && !scope.bindings.has(name))
        scope = scope.parent ?? undefined;
      const binding = scope?.bindings.get(name);
      if (!scope || !binding || !('value' in binding)) continue;
      const def = binding.value;
      const activation = activationValuesOf(scope);
      const held = activation?.has(def)
        ? (activation.get(def) as Expression | undefined)
        : def.storedValue;
      if (held === undefined || !holdsFunction(held)) continue;
      for (const value of heldValues(held)) {
        if (isMadeInCallOf(value, def, scope)) pending.push(value);
        else
          for (const free of freeNamesOfArgument(close(value))) names.add(free);
      }
    }
  }
  return names;
}

/**
 * The variables of the symbolic calculus operators and of the solvers in `expr` that
 * the name of a part denotes, for each part in the formula of one: in
 * `x ↦ m(1) + D(m(2), x)`, `x` for `m(2)` and none for `m(1)`. A binder below the
 * operator hides its variable. A node in several places has the variables that all of
 * them have.
 */
function formulaVariablesIn(
  expr: Expression
): ReadonlyMap<Expression, ReadonlySet<string>> {
  const result = new Map<Expression, ReadonlySet<string>>();
  const visit = (
    e: Expression,
    variables: ReadonlySet<string>,
    isFormula = false
  ): void => {
    const known = result.get(e);
    if (known) {
      const common = [...known].filter((name) => variables.has(name));
      if (common.length === known.size) return;
      variables = new Set(common);
    }
    result.set(e, variables);
    if (isDictionary(e)) {
      for (const value of e.values) visit(value, variables);
      return;
    }
    if (!isFunction(e) || e._numericStore !== undefined) return;
    const own = isFormulaHead(e.operator) ? calculusVariablesOf(e) : undefined;
    let below = variables;
    if (own) below = new Set([...variables, ...own]);
    else if (!isFormula && variables.size > 0) {
      const bound = valueBinderNames(e, boundVariableNames(e));
      if (bound.some((name) => variables.has(name)))
        below = new Set([...variables].filter((name) => !bound.includes(name)));
    }
    e.ops.forEach((op, i) => {
      if (own) visit(op, i === 0 ? below : variables, i === 0);
      else visit(op, below);
    });
  };
  visit(expr, NO_NAMES);
  return result;
}

/**
 * The bindings of the scopes of the `Block` nodes of `expr` that boxing
 * declared for a free symbol (`engine-expression-entrypoints.ts`): a value
 * binding with no value and an inferred type, which is not a parameter of a
 * function literal, and not a local of the block (a `Declare` local,
 * `blockLocalNames`). The same test as the captured symbols of a function
 * literal (`capturedSymbols()`, `boxed-expression/function-literal.ts`).
 */
function placeholderBindings(expr: Expression): Set<BoxedValueDefinition> {
  const result = new Set<BoxedValueDefinition>();
  const seen = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isDictionary(e)) {
      for (const key of e.keys) visit(e.get(key)!);
      return;
    }
    if (!isFunction(e)) return;
    if ((e as { _numericStore?: unknown })._numericStore !== undefined) return;
    const scope = e.localScope;
    if (e.operator === 'Block' && scope !== undefined) {
      const locals = new Set(blockLocalNames(e));
      for (const [name, b] of scope.bindings) {
        if (!locals.has(name) && isPlaceholderEntry(b))
          result.add((b as { value: BoxedValueDefinition }).value);
      }
    }
    for (const op of e.ops) visit(op);
  };
  visit(expr);
  return result;
}

/** True when the scope entry `entry` of a `Block` holds a binding that
 * boxing declared for a free symbol (`placeholderBindings`). */
function isPlaceholderEntry(entry: BoxedDefinition | undefined): boolean {
  if (entry === undefined || !('value' in entry)) return false;
  const def = entry.value;
  return (
    def.inferredType &&
    def.value === undefined &&
    def._blockLocal !== true &&
    (entry as { _declaredByStatement?: boolean })._declaredByStatement !==
      true &&
    !isFunctionLiteralParameter(def)
  );
}

/** Every name in `exprs`: the symbols, the operators and the bound names.
 * A node reached through several operands is read once. */
function namesIn(exprs: ReadonlyArray<Expression>): Set<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const visit = (e: Expression): void => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isSymbol(e)) names.add(e.symbol);
    else if (isDictionary(e)) for (const key of e.keys) visit(e.get(key)!);
    else if (isFunction(e)) {
      names.add(e.operator);
      for (const name of boundVariableNames(e)) names.add(name);
      // A store-backed list holds numbers only, and reading its `ops`
      // would box every element.
      if ((e as { _numericStore?: unknown })._numericStore !== undefined)
        return;
      for (const op of e.ops) visit(op);
    }
  };
  for (const e of exprs) visit(e);
  return names;
}

/**
 * The binder `node` with each of its bound names `names` renamed to a fresh
 * name, so that a substitution below the binder does not capture a free name
 * of a replacement. `Expression.subs()` calls it (`capturedNames()` in
 * `boxed-expression/boxed-function.ts` finds the names). The fresh name of
 * `k` is `k_1`, or `k_2` when `k_1` is used in `node` or in one of the
 * replacements `values`. The rename itself is the one that function
 * application uses (`renameBoundVariables`).
 *
 * `undefined` when a correct rename cannot be decided before the node runs:
 *
 * - the name is the target of an `Assign` of a `Block` that is not canonical
 *   (a held block), and not of a `Declare`: the `Assign` makes a local only
 *   when the name is not declared in the scope where the block is released
 *   (`heldBlockAssignTargets`). With `s` declared, `Deferred(Block(s := 3, y +
 *   s))` with `y` replaced by `s` must keep `s := 3` as a write of the
 *   declared `s`;
 * - the name is declared only by a `Declare` or an `Assign` in an operand
 *   with no scope of its own (a branch of an `If`): the later reads denote
 *   the local only when that branch runs (`blockLocals`);
 * - one of the other cases where `renameBoundVariables` throws
 *   `UnavoidableCapture`.
 */
export function renameCapturingBinder(
  node: Expression,
  names: ReadonlyArray<string>,
  values: ReadonlyArray<Expression>,
  readsFunctionBody: boolean
): Expression | undefined {
  const held = !(
    node.isCanonical ||
    node.localScope !== undefined ||
    isFunction(node, 'Function')
  );
  if (held) {
    const assigned = heldBlockAssignTargets(node);
    if (names.some((name) => assigned.has(name))) return undefined;
  }
  try {
    const used = namesIn([node, ...values]);
    const chosen = new Map<string, string>();
    const renamed = renameBoundVariables(node, names, used, chosen);
    if (!readsFunctionBody || renamed === undefined) return renamed;
    return renameIntegrandParameters(renamed, names, used, chosen);
  } catch (e) {
    if (e instanceof UnavoidableCapture) return undefined;
    throw e;
  }
}

/**
 * The node `renamed`, a binder whose bound names `names` were renamed
 * (`renameBoundVariables`), with each parameter of a `Function` literal
 * operand that is one of `names` renamed to the same fresh name (`chosen`).
 *
 * `subs()` reads a `Function` literal operand of a node with index variables
 * (the integrand of a definite `Integrate`) by its body, with the index
 * variables of the node as the bound names (`subsBinderView()`,
 * `boxed-function.ts`), and so does the evaluation of the node: the
 * parameters of the literal and the index variables are the same variables.
 * The rename of the node does not enter the literal, which binds the name
 * again. Without this step, `Integrate(j·x, Limits(x, 0, 1))` with `j`
 * replaced by `x` gave `Integrate(Function(x·x, x), Limits(x_1, 0, 1))`,
 * whose value is `x²`, not `x/2`.
 */
function renameIntegrandParameters(
  renamed: Expression,
  names: ReadonlyArray<string>,
  used: Set<string>,
  chosen: Map<string, string>
): Expression {
  if (!isFunction(renamed)) return renamed;
  let changed = false;
  const ops = renamed.ops.map((op) => {
    if (!isFunction(op, 'Function')) return op;
    const params = boundVariableNames(op).filter((name) =>
      names.includes(name)
    );
    if (params.length === 0) return op;
    const literal = renameBoundVariables(op, params, used, chosen);
    if (literal === undefined || literal === op) return op;
    changed = true;
    return literal;
  });
  if (!changed) return renamed;
  const ce = renamed.engine;
  if (renamed.isCanonical)
    return ce._fn(renamed.operator, ops, { scope: renamed.localScope });
  return ce.function(renamed.operator, ops, {
    form: renamed.isStructural ? 'structural' : 'raw',
  });
}

/** The values that a rewrite takes the calculus node `node` at, where `shadowed`
 * holds the names shadowed at `node`. */
type PointValuesOf = (
  node: Expression,
  shadowed: ReadonlySet<string> | undefined
) => ReadonlyArray<Expression>;

/**
 * The binder `node` with each bound name renamed to a fresh name that would
 * capture a free name of a value that a rewrite puts below it
 * (`renameCapturingBinder`), for the `visitBinder` hook of
 * `rewriteWithBinders`. `shadowed` holds the names shadowed at `node`, and
 * `valueAt` gives the value that the rewrite puts in place of a symbol that
 * no binder shadows, or `undefined` when it keeps the symbol. The calculus
 * operators use it when they read the formula that a symbol holds
 * (`withFormulaValues()`, `library/calculus.ts`): with `G := sin(x)`,
 * `Sum(G, Limits(x, 1, 3))` becomes `Sum(sin(x), Limits(x_1, 1, 3))`.
 *
 * `callValueAt`, when given, gives the function value that the rewrite puts
 * in place of the operator of a call that no binder shadows
 * (`callOfFunctionParameter()`, `library/calculus-formulas.ts`), or `undefined` when
 * it keeps the call. A free name of that value captures too: in
 * `w ↦ D(Sum(w(x), Limits(y, 1, 2)), x)` applied to `t ↦ t·y`, the index
 * `y` is renamed, and the `y` of the value stays the `y` of the caller.
 *
 * `undefined` when `node` binds no name that captures, and when the rename
 * cannot be decided before the node runs: the rewrite then puts the value
 * below the binder as it is.
 *
 * The names that `node` binds are the parameters of a `Function` literal
 * and the locals of its body, and the names that `valueBinderNames` gives
 * for another node. The walk below `node` reads the names that a nested
 * node binds with `valueBinderNames` too, and so does the rewrite: with the
 * `w` of `w ↦ D(Sum(Apply(u ↦ w(u), x), Limits(y, 1, 2)), x)` applied to
 * `t ↦ t·y`, the scope of the body of `u ↦ w(u)` holds the binding of the
 * parameter `w`, which does not shadow the call `w(u)`, and the index `y` is
 * renamed.
 *
 * `pointValuesOf`, when given, gives the values that the rewrite takes a
 * calculus node at: with `x` that holds `k`, the index of
 * `Sum(k·D(x^2, x), k = 1..2)` is renamed. `callerNames`, when given, gives the
 * free names of some values.
 */
export function renameBinderCapturingValues(
  node: Expression,
  shadowed: ReadonlySet<string> | undefined,
  valueAt: (sym: Expression & { symbol: string }) => Expression | undefined,
  callValueAt?: (app: Expression) => Expression | undefined,
  readsFunctionBody = false,
  pointValuesOf?: PointValuesOf,
  callerNames?: ReadonlyMap<Expression, ReadonlySet<string>>
): Expression | undefined {
  if (!isFunction(node)) return undefined;
  const bound =
    node.operator === 'Function'
      ? [...boundVariableNames(node), ...blockLocalNames(node.ops[0])]
      : valueBinderNames(node, boundVariableNames(node));
  if (bound.length === 0) return undefined;
  // Every value that the rewrite puts below `node`: the fresh names avoid
  // their names too.
  const values = new Map<Expression, ReadonlySet<string>>();
  const captured = new Set<string>();
  const note = (
    value: Expression | undefined,
    here: ReadonlySet<string>
  ): void => {
    if (value === undefined) return;
    let free = values.get(value);
    if (free === undefined) {
      free = callerNames?.get(value) ?? freeNamesOf(value);
      values.set(value, free);
    }
    for (const name of bound)
      if (here.has(name) && free.has(name)) captured.add(name);
  };
  rewriteWithBinders(
    node,
    (sym, here) => {
      if (here !== undefined && !here.has(sym.symbol)) note(valueAt(sym), here);
      return sym;
    },
    shadowed,
    false,
    undefined,
    callValueAt === undefined && pointValuesOf === undefined
      ? undefined
      : (app, _ops, here) => {
          if (here === undefined) return undefined;
          if (!here.has(app.operator)) note(callValueAt?.(app), here);
          for (const value of pointValuesOf?.(app, here) ?? [])
            note(value, here);
          return undefined;
        },
    undefined,
    valueBinderNames
  );
  if (captured.size === 0) return undefined;
  return renameCapturingBinder(
    node,
    [...captured],
    [...values.keys()],
    readsFunctionBody
  );
}

/**
 * The operands `raw` of a call of the calculus operator `head`, as written, with
 * each name of `names` replaced by its symbol: an index around the call that gets
 * another name. The variable of the call and the names bound below it keep their
 * name, except the variable of a nested `D`, `Series` or indefinite `Integrate`,
 * whose value is a function of it. `isOther`, when given, tells that a symbol or
 * a call does not denote the name that it is written with. `replace`, when given,
 * makes the copy of the new symbol `value` that takes the place of `sym`.
 */
function renameInFormula(
  head: string,
  raw: readonly Expression[],
  names: ReadonlyMap<string, Expression>,
  isOther?: (occurrence: Expression) => boolean,
  replace?: (sym: Expression, value: Expression) => Expression
): readonly Expression[] {
  if (names.size === 0) return raw;
  const memo = new Map<Expression, Map<string, Expression>>();
  const rename = (part: Expression, shadowed?: ReadonlySet<string>) =>
    rewriteWithBinders(
      part,
      (sym, here) => {
        const value = here?.has(sym.symbol) ? undefined : names.get(sym.symbol);
        if (value === undefined || isOther?.(sym)) return sym;
        return replace ? replace(sym, value) : value;
      },
      shadowed,
      false,
      memo,
      (app, ops, here) => {
        const value = names.get(app.operator);
        if (value === undefined || here?.has(app.operator) || isOther?.(app))
          return undefined;
        if (isSymbol(value))
          return app.engine.function(value.symbol, [...ops], { form: 'raw' });
        return value.type.matches('function')
          ? app.engine.function('Apply', [value, ...ops], { form: 'raw' })
          : undefined;
      },
      undefined,
      (inner, bound) => {
        const points = pointVariableNames(inner);
        return points === undefined
          ? formulaBinds(inner, bound)
          : valueBinderNames(inner, bound).filter((x) => !points.has(x));
      },
      { copied: carryParameterPath }
    );
  return mapWrittenOperands(head, raw, rename);
}

/**
 * The operands `raw` of the calculus operator `head`, as written, with each `D`,
 * `Series` and indefinite `Integrate` inside the formula taken at its variable when
 * that variable is one of `names`, which get values: `D(u^2*t*p, u)` becomes
 * `EvaluateAt(u => D(u^2*t*p, u), u)`. The value then replaces the last `u` only,
 * and a formula of the caller that is put in `p` is still read in the variable.
 */
function atReplacedVariables(
  head: string,
  raw: readonly Expression[],
  names: ReadonlyMap<string, Expression>
): readonly Expression[] {
  const memo = new Map<Expression, Map<string, Expression>>();
  return mapWrittenOperands(head, raw, (part, shadowed) =>
    rewriteWithBinders(
      part,
      (sym) => sym,
      shadowed,
      false,
      memo,
      undefined,
      // The literal hides its parameters, so the walk does not take the same
      // operator at a point again.
      (inner, here) => {
        if (!isLibraryOperator(inner)) return undefined;
        const points = [...(pointVariableNames(inner) ?? [])].filter(
          (name) => names.has(name) && !here?.has(name)
        );
        return points.length > 0 ? atIndexes(inner, points, points) : undefined;
      },
      formulaBinds,
      { copied: carryParameterPath }
    )
  );
}

/** The operands `raw` of the calculus operator `head`, as written, with each part
 * outside the names of its variables replaced by `rewrite`. `shadowed` holds the
 * variables for the formula, and is `undefined` for a bound, a point or an order,
 * which are outside the formula. */
function mapWrittenOperands(
  head: string,
  raw: readonly Expression[],
  rewrite: (part: Expression, shadowed?: ReadonlySet<string>) => Expression
): readonly Expression[] {
  const own = formulaVariableNames(head, raw);
  const specs = new Set(formulaSpecs(head, raw));
  return raw.map((op, i) => {
    if (i === 0) return rewrite(op, own);
    if (!specs.has(i)) return rewrite(op);
    if (!isFormulaClause(head, op)) return op;
    const ops = op.ops.map((x, j) => (j === 0 ? x : rewrite(x)));
    return ops.every((x, j) => x === op.ops[j])
      ? op
      : op.engine._fn(op.operator, ops, { canonical: op.isCanonical });
  });
}

/** The names of the values `values` that a variable or an index of the operands
 * `raw` of the calculus operator `head`, as written, would capture when
 * `renameInFormula()` puts the values in them, for each key of `values` whose
 * value has such a name. The variable of an operator
 * inside the formula does not capture a name of the value of a parameter, which is
 * read in that variable: with `m` replaced by `u`, `D(u*m, u)` is `D(u*u, u)`. The
 * names of a function are always names of the caller. */
function capturedInFormula(
  head: string,
  raw: readonly Expression[],
  values: ReadonlyMap<string, Expression>
): ReadonlyMap<string, ReadonlySet<string>> {
  const captured = new Map<string, Set<string>>();
  const free = new Map(
    [...values].map(([name, value]) => [name, freeNamesOf(value)])
  );
  const isInVariable = (sym: Expression & { symbol: string }): boolean =>
    isParameterRead(sym) &&
    values.get(sym.symbol)?.type.matches('function') !== true;
  const search = (
    binds: typeof formulaBinds,
    accept: (sym: Expression & { symbol: string }) => boolean
  ): void => {
    const note = (name: string, here: ReadonlySet<string> | undefined) => {
      if (here === undefined || here.has(name)) return;
      for (const x of free.get(name) ?? []) {
        if (!here.has(x)) continue;
        const names = captured.get(name);
        if (names) names.add(x);
        else captured.set(name, new Set([x]));
      }
    };
    const memo = new Map<Expression, Map<string, Expression>>();
    mapWrittenOperands(head, raw, (part, shadowed) =>
      rewriteWithBinders(
        part,
        (sym, here) => {
          if (accept(sym)) note(sym.symbol, here);
          return sym;
        },
        shadowed,
        false,
        memo,
        (app, _ops, here) => {
          note(app.operator, here);
          return undefined;
        },
        undefined,
        binds
      )
    );
  };
  search(formulaBinds, (sym) => !isInVariable(sym));
  search(
    (inner, names) =>
      isFormulaHead(inner.operator) && isLibraryOperator(inner)
        ? []
        : formulaBinds(inner, names),
    isInVariable
  );
  return captured;
}

/**
 * The function literal `fn` with a temporary name in place of each free
 * occurrence of a name of `names`, or `undefined` when the literal calls a
 * function by one of these names. The names in a quotation are replaced too, so that
 * a new name for the variable of the formula does not change them.
 * `originals` gets the symbol that each temporary name replaces. `avoid` holds
 * names and expressions that the temporary names must not occur in.
 */
function withTemporaryNames(
  fn: Expression,
  names: ReadonlySet<string>,
  originals: Map<string, Expression & { symbol: string }>,
  avoid: readonly (Expression | ReadonlySet<string>)[]
): Expression | undefined {
  if (!isFunction(fn, 'Function')) return undefined;
  const ce = fn.engine;
  let isCalled = false;
  const temporaryName = (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression => {
    if (!names.has(sym.symbol) || shadowed?.has(sym.symbol)) return sym;
    const known = [...originals].find(
      ([, original]) =>
        original.symbol === sym.symbol &&
        original.valueDefinition === sym.valueDefinition
    );
    if (known) return ce.symbol(known[0], { autoDeclare: false });
    const name = ce.temporaryName(
      sym.symbol,
      new Set(originals.keys()),
      ...avoid
    );
    originals.set(name, sym);
    return ce.symbol(name, { autoDeclare: false });
  };
  const result = rewriteWithBinders(
    fn,
    temporaryName,
    undefined,
    false,
    undefined,
    (app, _ops, shadowed) => {
      if (names.has(app.operator) && !shadowed?.has(app.operator))
        isCalled = true;
      return undefined;
    }
  );
  return isCalled ? undefined : result;
}

/** `bound` with the symbols `originals` in place of the temporary names that
 * `withTemporaryNames()` gave. A variable that would capture one of them gets
 * another name. */
function withOriginalNames(
  bound: Expression,
  originals: ReadonlyMap<string, Expression & { symbol: string }>
): Expression {
  const originalOf = (sym: Expression & { symbol: string }) =>
    originals.get(sym.symbol);
  const closed = new Set<Expression>();
  const apart = (node: Expression, shadowed: ReadonlySet<string> | undefined) =>
    atCapturingPoint(node, shadowed, originalOf, () => undefined, closed);
  // The variable of a `D`, a `Series` or an indefinite `Integrate` gets its name
  // before the literals around it. A new name for the parameter of `u => D(e, u)`
  // puts the `D` at that name in another literal with the parameter `u`, which
  // would capture the name again, with no end.
  const renamed = rewriteWithBinders(
    bound,
    (sym) => sym,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) =>
      pointVariableNames(node) === undefined ? undefined : apart(node, shadowed)
  );
  return rewriteWithBinders(
    renamed,
    (sym) => originalOf(sym) ?? sym,
    undefined,
    false,
    undefined,
    undefined,
    apart
  );
}

/**
 * The option `copied` of `rebindToBindings()` for a binder whose variables are
 * `bound`, each with the symbol bound to it. A copy of a calculus node keeps the
 * formula as written (`carryParameterFormula()`), with the variables bound too:
 * with `let k = 11`, the body of `[limit(k*t*p, t, 2) for k in 1..2]` is made
 * with the `k` of the program, then copied with the index. `accept` restricts a
 * name to part of the tree, as in `rebindToBindings()`.
 */
export function rebindWrittenFormulas(
  bound: ReadonlyMap<string, Expression>,
  accept?: (name: string) => boolean
): CopiedNode {
  return (node, copy, shadowed) => {
    const formula = parameterFormula(node);
    if (!formula) return;
    const names = new Map(
      [...bound].filter(
        ([name]) => !shadowed?.has(name) && accept?.(name) !== false
      )
    );
    const raw = renameInFormula(node.operator, formula.raw, names);
    carryParameterFormula(node, copy, raw);
  };
}

/**
 * The option `copied` of `rewriteWithBinders()` for a rewrite that replaces the
 * names `names` by values: `valueOf` gives the value of a bound symbol. A copy of
 * a calculus node keeps the formula as written (`carryParameterFormula()`), with
 * the same values in it: with `g(p) = (m => [limit(k*m*t*p, t, 2) for k in 1..2])(3)`,
 * the call of the literal puts 3 in the formula, which still waits for `p`.
 *
 * The copy gets no formula when every parameter of the formula has its value,
 * when a variable of the formula, or an index around the node, would capture a name
 * of a value (`capturedInFormula()`; an index of the formula gets another name),
 * and when the value of a name of the formula is not
 * known. A function literal is put in the formula with a temporary name in place of
 * a name that a variable captures, and the node that is bound later gets the name
 * of the caller back: in `(f => [limit(f(k*t*p), t, 2) for k in 1..2])(z => t*z)`,
 * the `t` of the literal is not the variable. A name of a value that is already in the formula can have the spelling
 * of a name of `names`: it is a name of the caller, and stays.
 *
 * The value of a `D`, a `Series` or an indefinite `Integrate` is a function of its
 * variable. Such an operator inside the formula is taken at the value of its
 * variable (`atReplacedVariables()`). When `node` is one, the copy gets no formula
 * when its variable gets a value here, or is bound around it: the index of a stored
 * list would then capture a name of an argument.
 */
export function keepWrittenFormulas(
  names: readonly string[],
  valueOf: (sym: Expression & { symbol: string }) => Expression | undefined
): CopiedNode {
  return (node, copy, shadowed) => {
    const formula = parameterFormula(node);
    if (!formula) return;
    for (const name of pointVariableNames(node) ?? [])
      if (names.includes(name) || shadowed?.has(name)) return;
    const head = node.operator;
    const isCallerName = (occurrence: Expression): boolean =>
      isSymbol(occurrence)
        ? isFreeName(occurrence) && valueOf(occurrence) === undefined
        : isFreeCallHead(occurrence);
    // The names of `names` that the formula reads. Nothing is replaced here: the
    // walk only calls the test with each occurrence.
    const waiting = new Set<string>();
    renameInFormula(
      head,
      formula.raw,
      new Map(
        names.filter((name) => !shadowed?.has(name)).map((name) => [name, node])
      ),
      (occurrence) => {
        if (!isCallerName(occurrence))
          waiting.add(
            isSymbol(occurrence) ? occurrence.symbol : occurrence.operator
          );
        return true;
      }
    );
    // The free symbols of the node have the bindings that the rewrite replaces.
    const values = new Map<string, Expression>();
    if (waiting.size > 0)
      freeNamesOf(node, false, false, (sym) => {
        if (!waiting.has(sym.symbol)) return;
        const value = valueOf(sym);
        if (value !== undefined) values.set(sym.symbol, value);
      });
    for (const name of waiting) {
      if (values.has(name)) continue;
      // A slot of a pipe stage is `_` in the formula and `_1` in the node.
      const symbol = formulaNameSymbol(node, name);
      const value = symbol && valueOf(symbol);
      if (value === undefined) return;
      values.set(name, value);
    }
    // With no parameter left to wait for, the copy is complete.
    if ([...requestedParameters(formula.raw)].every((x) => values.has(x)))
      return;
    if (shadowed !== undefined)
      for (const value of values.values())
        for (const name of freeNamesOf(value)) if (shadowed.has(name)) return;
    const variables = formulaReadNames(head, formula.raw);
    const written = atReplacedVariables(head, formula.raw, values);
    const renamed = renameCapturingIndexes(
      head,
      written,
      (sym) =>
        isSymbol(sym) && !variables.has(sym.symbol)
          ? values.get(sym.symbol)
          : undefined,
      shadowed
    );
    if (!renamed) return;
    const opened = [renamed, ...written.slice(1)];
    const originals = new Map<string, Expression & { symbol: string }>();
    for (const [name, captured] of capturedInFormula(head, opened, values)) {
      const value = withTemporaryNames(values.get(name)!, captured, originals, [
        ...opened,
        ...values.values(),
      ]);
      if (value === undefined) return;
      values.set(name, value);
    }
    const raw = renameInFormula(head, opened, values, isCallerName);
    carryParameterFormula(
      node,
      copy,
      raw,
      writtenScope(copy),
      originals.size > 0
        ? (bound) => withOriginalNames(bound, originals)
        : undefined
    );
  };
}

/**
 * Marks each formula of `after`, a copy of `before` with renamed variables,
 * that is pending in `before` (`pendingFormula()`): a rename can copy a
 * pending call without its mark, and its requests would then not run.
 * `visit` is called with each pair of nodes that the rename changed.
 */
function keepPendingFormulas(
  before: Expression,
  after: Expression,
  visit?: (before: Expression, after: Expression) => void,
  seen: Set<Expression> = new Set()
): void {
  if (before === after || seen.has(after)) return;
  if (isDictionary(before) && isDictionary(after)) {
    for (const key of after.keys) {
      const value = before.get(key);
      if (value !== undefined)
        keepPendingFormulas(value, after.get(key)!, visit, seen);
    }
    return;
  }
  if (
    !isFunction(before) ||
    !isFunction(after) ||
    before.operator !== after.operator ||
    before.nops !== after.nops
  )
    return;
  seen.add(after);
  visit?.(before, after);
  const bind = formulaBinder(before);
  if (bind && !pendingFormula(after) && !isBoundCopy(before, after))
    deferFormula(after, bind);
  after.ops.forEach((op, i) =>
    keepPendingFormulas(before.ops[i], op, visit, seen)
  );
}

/** Whether `after`, a copy of the pending formula `before`, binds its variable:
 * `closeFormula()` put the last value in the formula and bound it. A second
 * binding would give the formula a variable inside the first one: with
 * `g(p, q) = [D(D(p, q), t) for k in 1..1]`, the inner derivative of
 * `g(q^2*t^2, 5)` would not be taken at 5. */
function isBoundCopy(
  before: Expression & FunctionInterface,
  after: Expression & FunctionInterface
): boolean {
  return (
    boundVariableNames(after).length > boundVariableNames(before).length ||
    (isFunction(after.op1, 'Function') && !isFunction(before.op1, 'Function'))
  );
}

/**
 * The pending calculus node `node`, such as `D(f, x)`, with the call `f(x)` as its
 * formula, when `valueOf` gives a function for the name `f`
 * (`callOfFormulaName()`). A walk that puts the values in place then replaces the
 * head of the call. The function in place of the name would be another formula.
 * The node stays pending while its variable or its order must be computed.
 *
 * `undefined` for every other node, and when no parameter or local holds the
 * computed variable: `closeFormula()` cannot replace the head of the call then.
 */
function withFormulaNameCalled(
  node: Expression,
  valueOf: (sym: Expression & { symbol: string }) => Expression | undefined
): Expression | undefined {
  const bind = formulaBinder(node);
  if (!bind || !isFunction(node) || !isSymbol(node.op1)) return undefined;
  if (!callsFormulaName(node.operator)) return undefined;
  if (!valueOf(node.op1)?.type.matches('function')) return undefined;
  const formula = callOfFormulaName(node.operator, node.ops, valueOf);
  if (!formula) return undefined;
  const ops = [formula, ...node.ops.slice(1)];
  if (!hasFormulaRequests(node.operator, ops))
    return bind(ops, writtenScope(node));
  return deferFormula(
    node.engine._fn(node.operator, ops, { scope: node.localScope }),
    bind
  );
}

/** The scope where the calculus node `node` was written. A `Limit`, and an
 * `Integrate` whose limits name no variable, have no scope: the variable is the
 * parameter of the operand, a function literal. */
function writtenScope(node: Expression): Scope | undefined {
  const literal =
    isFunction(node, 'Limit') || isFunction(node, 'Integrate')
      ? node.op1
      : undefined;
  const scope =
    node.localScope ??
    (isFunction(literal, 'Function') ? literal.op1.localScope : undefined);
  return scope?.parent ?? undefined;
}

/**
 * The definition that `name`, written in the formula of the calculus node
 * `node`, denotes in the scope where the node was written, as a symbol bound
 * to it; `undefined` when it is not a parameter, a local or the variable of a
 * binder. A pending formula and a formula that is one name are kept as
 * written, so their symbols carry no binding.
 */
function formulaNameSymbol(
  node: Expression,
  name: string
): (Expression & { symbol: string }) | undefined {
  const ce = node.engine;
  const written = writtenScope(node);
  if (!written) return undefined;
  return activationSymbol(
    ce,
    name,
    activationOnLinks(ce.context.lexicalScope, written)
  );
}

/** The parameter, the local or the variable of a binder that `name` denotes
 * in the scope `from`, as a symbol bound to it; `undefined` when the name
 * denotes anything else. */
function activationSymbol(
  ce: ComputeEngine,
  name: string,
  from: Scope | null
): (Expression & { symbol: string }) | undefined {
  for (let scope = from; scope; scope = scope.parent) {
    const found = scope.bindings.get(name);
    if (found === undefined) continue;
    if (!readsActivation(found)) return undefined;
    const symbol = ce._bindingSymbol(name, scope);
    return symbol !== undefined && isSymbol(symbol) ? symbol : undefined;
  }
  return undefined;
}

/**
 * The calculus node `node` with the names of its formula replaced by the
 * values that `valueAt` and `callValueAt` give, for a formula that a walk of
 * the tree does not rewrite (`rewriteQuotedOperand()`):
 *
 * - the variables of the formula have no scope
 *   (`unscopedFormulaVariables()`): `Solve(cos(x) = a·x, x)`, or a pending
 *   `D(a·x^5, [x, n])`. The variables shadow the rewrite, and one that is a
 *   free name of a value is renamed: with `a` replaced by `x`, the equation
 *   is `cos(x_1) = x·x_1`, in the unknown `x_1`. The requests of a pending
 *   formula are kept: the walk of the caller rewrites them;
 * - the formula is one name, which the node keeps as written
 *   (`Integrate(p, (x, 0, 1))`): the name gets its binding here, and the walk
 *   of the caller replaces it.
 *
 * `undefined` when nothing changes, and `'captured'` when a variable must be
 * renamed and cannot be: a request supplies it, or the value of the node is a
 * function of it that cannot be taken at a point (a `JacobianMatrix`).
 * `closed` holds the nodes already done, so that a walk that visits the result
 * does not replace a name of a value.
 */
function closeFormula(
  node: Expression,
  shadowed: ReadonlySet<string> | undefined,
  valueAt: (sym: Expression & { symbol: string }) => Expression | undefined,
  callValueAt: (app: Expression) => Expression | undefined,
  closed: Set<Expression>,
  callerNames?: ReadonlyMap<Expression, ReadonlySet<string>>
): Expression | 'captured' | undefined {
  if (
    !isFunction(node) ||
    !isFormulaHead(node.operator) ||
    !node.isCanonical ||
    closed.has(node)
  )
    return undefined;
  const ce = node.engine;
  const head = node.operator;
  const bind = formulaBinder(node);
  const valueOf = (
    sym: Expression & { symbol: string }
  ): Expression | undefined => {
    const bound =
      sym.isCanonical || sym.valueDefinition !== undefined
        ? sym
        : formulaNameSymbol(node, sym.symbol);
    return bound && valueAt(bound);
  };
  // The canonical form can keep scalar coefficients for list pairing.
  // A symbolic argument that contributes the mathematical variable must
  // be spliced before the ordinary capture-avoiding substitution runs.
  const nestedValue = (param: Expression) => {
    if (!isSymbol(param) || shadowed?.has(param.symbol)) return undefined;
    const bound =
      param.valueDefinition !== undefined
        ? param
        : formulaNameSymbol(node, param.symbol);
    return bound && valueAt(bound);
  };
  // The formula of the operands `raw`, with another name for each index that
  // would capture a name of a value put below it.
  const withFreeIndexes = (
    raw: readonly Expression[]
  ): Expression | undefined => {
    const own = formulaReadNames(head, raw);
    return renameCapturingIndexes(
      head,
      raw,
      (param) =>
        isSymbol(param) && own.has(param.symbol)
          ? undefined
          : nestedValue(param),
      shadowed
    );
  };
  const template = parameterFormula(node);
  if (template) {
    const variables = formulaReadNames(head, template.raw);
    let changed = false;
    const opened = withFreeIndexes(template.raw);
    if (!opened) return 'captured';
    const insert = (request: Expression & FunctionInterface): Expression => {
      const param = quotationArgument(request);
      if (!isSymbol(param) || shadowed?.has(param.symbol)) return request;
      const value = valueOf(param);
      if (!value || ![...variables].some((name) => value.has(name)))
        return request;
      if (isFunctionOfCaller(value, variables)) return request;
      changed = true;
      return value;
    };
    const body = quotationRequests(opened, 'construct', insert, true).next()
      .value as Expression;
    const rest = template.raw.slice(1);
    const spliced = spliceNestedFormulas(head, [body, ...rest], nestedValue);
    if (changed || spliced !== body) {
      const operands = [spliced, ...rest];
      const written = writtenScope(node);
      const restore = restoreOfNestedFormulas(opened);
      const result = bindAndRestore(template.bind, restore)(operands, written);
      if (requestedParameters(operands).size > 0)
        carryParameterFormula(node, result, operands, written, restore);
      return result;
    }
  }
  // A pending formula: the values go in the operators below it first. The walk
  // of the caller puts the other values in it by name, so an index that would
  // capture a name of one gets another name here.
  if (bind) {
    const rest = node.ops.slice(1);
    const opened = withFreeIndexes(node.ops);
    if (!opened) return 'captured';
    const spliced = spliceNestedFormulas(head, [opened, ...rest], nestedValue);
    if (spliced !== node.op1) {
      const copy = deferFormula(
        ce._fn(head, [spliced, ...rest], { scope: node.localScope }),
        bindAndRestore(bind, restoreOfNestedFormulas(opened))
      );
      return (
        closeFormula(
          copy,
          shadowed,
          valueAt,
          callValueAt,
          closed,
          callerNames
        ) ?? copy
      );
    }
  }
  // The variable that a request supplies is known when its operand is a name
  // whose value is a symbol, as in `D(a·x^5, evaluate(v))` with `v` replaced
  // by `x`.
  let computed = false;
  const variables = unscopedFormulaVariables(node, (variable) => {
    if (isSymbol(variable)) return variable.symbol;
    if (!isForcedOperand(variable)) return undefined;
    computed = true;
    const arg = quotationArgument(variable as Expression & FunctionInterface);
    const name = isFunction(arg, 'Hold')
      ? arg.op1
      : isSymbol(arg)
        ? valueOf(arg)
        : undefined;
    return isSymbol(name) ? name.symbol : undefined;
  });
  if (variables === undefined) {
    const name = node.op1;
    if (bind || !isSymbol(name) || name.isCanonical || node.nops < 2)
      return undefined;
    if (isSolverHead(head) || head === 'JacobianMatrix') return undefined;
    if (shadowed?.has(name.symbol)) return undefined;
    if (boundVariableNames(node).includes(name.symbol)) return undefined;
    const symbol = formulaNameSymbol(node, name.symbol);
    if (symbol === undefined || valueAt(symbol) === undefined) return undefined;
    return ce._fn(head, [symbol, ...node.ops.slice(1)], {
      scope: node.localScope,
    });
  }

  // Each part that the rewrite must not enter is replaced by a raw symbol:
  // the requests, and a written name such as `y_i`.
  const kept = new Map<string, Expression>();
  const written = namesIn([node]);
  const keep = (part: Expression): Expression => {
    let i = kept.size;
    while (written.has(`KeptFormulaPart${i}`)) i += 1;
    const id = `KeptFormulaPart${i}`;
    written.add(id);
    kept.set(id, part);
    return ce.symbol(id, { canonical: false });
  };
  // A request supplies a part of the formula when it runs, and the variable
  // in that part is the written one.
  const requests: Expression[] = [];
  const keepRequest = (request: Expression): Expression => {
    requests.push(request);
    return keep(request);
  };
  let formula = node.op1;
  if (bind && readsFormulaName(head, node.ops)) {
    // The name supplies the formula, as a request does.
    formula = keepRequest(formula);
  } else if (bind) {
    formula = quotationRequests(formula, 'construct', keepRequest, true).next()
      .value as Expression;
    formula = rewriteWithBinders(
      formula,
      (sym) => sym,
      undefined,
      false,
      undefined,
      (app) => {
        if (app.isCanonical || !isFunction(app, 'Subscript')) return undefined;
        if (!isSymbol(app.op2)) return undefined;
        const index = formulaNameSymbol(node, app.op2.symbol);
        return isBinderVariable(index?.valueDefinition) ? undefined : keep(app);
      }
    );
  }

  const values = new Set<Expression>();
  // A value went below a nested binder that holds one of its free names and
  // was not renamed.
  let captured = false;
  const functionOf = (app: Expression): Expression | undefined => {
    if (app.isCanonical) return callValueAt(app);
    const symbol = formulaNameSymbol(node, app.operator);
    const value = symbol && valueAt(symbol);
    return value?.type.matches('function') ? value : undefined;
  };
  const replaced = (
    part: Expression,
    names: ReadonlySet<string> | undefined
  ): Expression => {
    const insert = (
      value: Expression,
      here: ReadonlySet<string> | undefined
    ): Expression => {
      values.add(value);
      if (here !== undefined && here.size > (names?.size ?? 0))
        for (const name of freeNamesOf(value))
          if (here.has(name) && !names?.has(name)) captured = true;
      return value;
    };
    return rewriteWithBinders(
      part,
      (sym, here) => {
        if (here?.has(sym.symbol)) return sym;
        const value = valueOf(sym);
        return value === undefined ? sym : insert(value, here);
      },
      names,
      false,
      undefined,
      (app, ops, here) => {
        if (here?.has(app.operator)) return undefined;
        const value = functionOf(app);
        if (value === undefined) return undefined;
        return ce.function('Apply', [insert(value, here), ...ops], {
          form: app.isCanonical ? 'canonical' : 'raw',
        });
      },
      (inner, here) => {
        const closing = closeFormula(
          inner,
          here,
          valueAt,
          callValueAt,
          closed,
          callerNames
        );
        if (closing === 'captured') {
          captured = true;
          return undefined;
        }
        if (closing !== undefined) return atWrittenPoint(inner, closing);
        return renameBinderCapturingValues(
          inner,
          here,
          valueOf,
          functionOf,
          isLibraryOperator(inner, 'Integrate')
        );
      },
      formulaBinds
    );
  };
  // A name that the formula writes does not have its value of now in the
  // formula.
  const assigned = namesWrittenBy({ inFunctions: true })(formula);
  const inFormula = (names: readonly string[]) =>
    new Set([...(shadowed ?? []), ...names, ...assigned]);

  let next = replaced(formula, inFormula(variables));
  // The collection of a domain is a value in the caller. Its condition is a
  // part of the formula: `Element(x, RealNumbers, x > a)`.
  if (isSolverHead(head))
    for (const spec of node.ops.slice(1))
      for (const item of variableItems(head, spec)) {
        const domain = solverDomain(item);
        if (domain === undefined) continue;
        replaced(domain.op2, shadowed);
        if (domain.nops === 3) replaced(domain.op3, inFormula(variables));
      }
  const fresh = new Map<string, string>();
  if (values.size > 0) {
    const used = namesIn([node, ...values]);
    // A function that a value calls is written in the formula later.
    for (const names of callerNames?.values() ?? [])
      for (const name of names) used.add(name);
    for (const value of values)
      for (const name of callerNames?.get(value) ?? freeNamesOf(value)) {
        if (!variables.includes(name) || fresh.has(name)) continue;
        let i = 1;
        while (used.has(`${name}_${i}`)) i += 1;
        used.add(`${name}_${i}`);
        fresh.set(name, `${name}_${i}`);
      }
  }
  const rename = (sym: Expression & { symbol: string }): Expression => {
    const id = fresh.get(sym.symbol);
    return id === undefined
      ? sym
      : ce.symbol(id, sym.isCanonical ? undefined : { canonical: false });
  };
  // The value of a nested `D`, `Series` or indefinite `Integrate` is a
  // function of its variable, so a rename of that variable enters the node:
  // `D(x^3, x)` becomes `D(x_1^3, x_1)`.
  const renamedPart = (part: Expression): Expression =>
    fresh.size === 0
      ? part
      : rewriteWithBinders(
          part,
          (sym, here) => (here?.has(sym.symbol) ? sym : rename(sym)),
          undefined,
          false,
          undefined,
          undefined,
          undefined,
          (inner, names) => {
            const points = pointVariableNames(inner);
            if (points === undefined) return formulaBinds(inner, names);
            // The scope of a canonical node holds the old name.
            if (inner.isCanonical && [...points].some((x) => fresh.has(x)))
              captured = true;
            return valueBinderNames(inner, names).filter((x) => !points.has(x));
          }
        );
  const freshVariables = inFormula(
    variables.map((name) => fresh.get(name) ?? name)
  );
  if (fresh.size > 0) {
    // A request whose operands are not all known values without free names
    // can supply the written variable.
    const closedRequest = (request: Expression): boolean =>
      !isSymbol(request) &&
      isFunction(request) &&
      request.ops.every((op) => {
        if (isNumber(op)) return true;
        const value = isSymbol(op) ? valueOf(op) : undefined;
        return value !== undefined && freeNamesOf(value, false).size === 0;
      });
    if (computed || head === 'JacobianMatrix' || !requests.every(closedRequest))
      return 'captured';
    next = replaced(renamedPart(formula), freshVariables);
  }
  if (kept.size > 0) {
    // A value that holds the name of a placeholder cannot be told from it.
    for (const name of namesIn([...values]))
      if (kept.has(name)) return 'captured';
    next = rewriteWithBinders(next, (sym) => kept.get(sym.symbol) ?? sym);
  }

  // The operands after the formula. The walk of the caller rewrites the
  // values in those of a pending formula, and not in those of a solver.
  const renamedSpec = (item: Expression): Expression => {
    if (isSymbol(item)) return rename(item);
    if (!isFunction(item)) return item;
    const domain = isSolverHead(head) ? solverDomain(item) : undefined;
    const name = item.op1;
    const ops = [
      isSymbol(name) ? rename(name) : name,
      ...item.ops.slice(1).map((x, i) => {
        if (!domain) return x;
        if (i === 0) return bind ? x : replaced(x, shadowed);
        const condition = renamedPart(x);
        return bind ? condition : replaced(condition, freshVariables);
      }),
    ];
    return ops.every((x, i) => x === item.ops[i])
      ? item
      : ce._fn(item.operator, ops, { canonical: item.isCanonical });
  };
  const specs = node.ops.slice(1).map((spec, i) => {
    if (bind && !formulaSpecIndexes(node).has(i + 1)) return spec;
    // The bounds and the order in a clause of a calculus operator are values
    // in the caller: only the first operand of the clause is renamed.
    const items =
      isSolverHead(head) || head === 'JacobianMatrix'
        ? variableItems(head, spec)
        : [spec];
    if (items[0] === spec) return renamedSpec(spec);
    const ops = items.map(renamedSpec);
    return ops.every((x, j) => x === items[j])
      ? spec
      : ce._fn(spec.operator, ops, { canonical: spec.isCanonical });
  });
  if (captured) return 'captured';
  const unchanged =
    next === node.op1 && specs.every((x, i) => x === node.ops[i + 1]);
  if (unchanged || values.size === 0) return undefined;
  const result = ce._fn(head, [next, ...specs], { scope: node.localScope });
  if (bind) deferFormula(result, bind);
  closed.add(result);
  return result;
}

/**
 * The call `node` of a solver or of `JacobianMatrix` with a scope that says
 * where it was written: an empty scope, whose parent is the current one. Its
 * formula is held as written, so its names carry no binding, and the
 * parameters of a function literal are declared after its body is
 * canonicalized, so they cannot be bound here. `formulaNameSymbol()` reads
 * the scope when a call, a block or an iteration ends. A call written
 * outside every block and function needs none: all its names are global.
 */
export function withWrittenScope(
  node: Expression,
  scope: Scope | undefined
): Expression {
  const ce = node.engine;
  const parent = ce.context.lexicalScope;
  if (!isFunction(node) || node.localScope !== undefined) return node;
  if (scope === undefined && ce.contextStack.length <= 2) return node;
  return ce._fn(node.operator, [...node.ops], {
    scope: scope ?? { parent, bindings: new Map() },
  });
}

/** The names that a node inside a formula binds: those of its scope or of its
 * syntax, and the variables of a nested formula. */
function formulaBinds(
  node: Expression,
  names: readonly string[]
): readonly string[] {
  const own = valueBinderNames(node, names);
  // A nested formula can be raw: read its variables from the syntax.
  // A call of a user function named `Solve` binds nothing.
  const solved = isLibraryOperator(node, node.operator)
    ? solverVariables(node)
        .filter((x) => isSymbol(x))
        .map((x) => x.symbol)
    : [];
  const points =
    solved.length > 0
      ? solved
      : (unscopedFormulaVariables(node) ?? pointVariableNames(node));
  return points === undefined ? own : [...new Set([...own, ...points])];
}

/** The positions of the operands of the pending formula `node` that write its
 * variables. */
function formulaSpecIndexes(
  node: Expression & FunctionInterface
): ReadonlySet<number> {
  const head = node.operator;
  return head === 'JacobianMatrix' || isSolverHead(head)
    ? new Set(node.ops.keys())
    : new Set(formulaSpecs(head, node.ops));
}

/**
 * A prepared binder `node` with its variables renamed, when a value that a
 * rewrite puts below it holds one of their names
 * (`renameBinderCapturingValues`). `undefined` when nothing is captured.
 *
 * The value of a `D`, a `Series` or an indefinite `Integrate` is a function
 * of its variable, so the renamed node is taken at the old name: with `m`
 * replaced by `x`, `D(m·x^2, x)` becomes
 * `EvaluateAt(x_1 ↦ D(m·x_1^2, x_1), x)`, which is `2x·x`.
 *
 * A formula whose names the rewrite does not reach is closed here too
 * (`closeFormula()`), with the nodes already done in `closed`. `copied` is
 * called with each node that the copy changed and its copy. `pointValuesOf` is the
 * one of `renameBinderCapturingValues()`.
 */
export function atCapturingPoint(
  node: Expression,
  shadowed: ReadonlySet<string> | undefined,
  valueAt: (sym: Expression & { symbol: string }) => Expression | undefined,
  callValueAt: (app: Expression) => Expression | undefined,
  closed: Set<Expression> = new Set(),
  callerNames?: ReadonlyMap<Expression, ReadonlySet<string>>,
  {
    copied,
    pointValuesOf,
  }: {
    copied?: (before: Expression, after: Expression) => void;
    pointValuesOf?: PointValuesOf;
  } = {}
): Expression | undefined {
  if (!node.isCanonical) return undefined;
  const closing = closeFormula(
    node,
    shadowed,
    valueAt,
    callValueAt,
    closed,
    callerNames
  );
  // The names stay when the variable of the formula cannot be renamed.
  if (closing === 'captured') return undefined;
  if (closing !== undefined) {
    if (copied) keepPendingFormulas(node, closing, copied);
    return atWrittenPoint(node, closing);
  }
  const renamed = renameBinderCapturingValues(
    node,
    shadowed,
    valueAt,
    callValueAt,
    isLibraryOperator(node, 'Integrate'),
    pointValuesOf,
    callerNames
  );
  if (renamed === undefined) return undefined;
  keepPendingFormulas(node, renamed, copied);
  return atWrittenPoint(node, renamed);
}

/**
 * The calculus node `node` with another name for its variable, which `rename`
 * gives when a function that the formula calls has a free name with the spelling of
 * the variable. `undefined` when `rename` gives none.
 *
 * A formula of the caller is read in the variable as written, so the values that
 * `valueAt` gives are put in the formula before the rename: with
 * `g(f, p) = limit(D(u*p + f(0), u), t, 2)`, the `u` of the argument `p` of
 * `g(z => u*z, u)` is the variable, and the one of the function is not.
 */
export function renamedApartFromCalls(
  node: Expression,
  shadowed: ReadonlySet<string> | undefined,
  valueAt: (sym: Expression & { symbol: string }) => Expression | undefined,
  callValueAt: (app: Expression) => Expression | undefined,
  rename: (node: Expression) => Expression | undefined
): Expression | undefined {
  if (rename(node) === undefined) return undefined;
  const closing = closeFormula(node, shadowed, valueAt, callValueAt, new Set());
  if (closing === 'captured') return undefined;
  const closed = closing ?? node;
  const renamed = rename(closed);
  if (renamed === undefined) return closing;
  keepPendingFormulas(closed, renamed);
  return atWrittenPoint(closed, renamed);
}

/**
 * The solver call `node` with another name for each unknown that is a free name
 * of a function that a parameter of the running call holds. That name is one of
 * the caller: with `g(f) = solve(f(x) == 3, x)`, the equation of `g(z => z + x)`
 * is `x_1 + x = 3`, in the unknown `x_1`. The function then takes the place of the
 * parameter, as in a call that is solved after the end of the running one.
 *
 * The scope of `node` says where it was written. The formula arguments of the
 * running call must already be in its operands: their names are the unknowns.
 *
 * `undefined` when no unknown needs another name, and `null` when one cannot get
 * it: the call then stays unevaluated.
 */
export function solverApartFromCallees(
  node: Expression
): Expression | null | undefined {
  const unknowns = new Set(solverVariables(node).flatMap((x) => sym(x) ?? []));
  const ce = node.engine;
  const callerNames = new Map<Expression, ReadonlySet<string>>();
  let isClosed = true;
  const ofCaller = (value: Expression | undefined) => {
    if (!value || !isFunctionOfCaller(value, unknowns)) return undefined;
    // The new name of an unknown must not be a name that a function called in the
    // equation reads.
    if (callerNames.size === 0 && isFunction(node))
      callerNames.set(node, namesOfCaller(node.op1));
    // The function can read a parameter of another call of the same function: with
    // `g(f, n) = g(z => f(z) + 1, n - 1)`, that `f` is not the one of this call.
    const closed = functionWithReachableNames(value);
    if (closed === undefined) {
      isClosed = false;
      return undefined;
    }
    // The names in the value of a name, and in the body of a function, that the
    // function reads are names of the caller too.
    callerNames.set(closed, namesOfCaller(value));
    return closed;
  };
  const closed = closeFormula(
    node,
    undefined,
    (parameter) => ofCaller(parameterActivationValue(ce, parameter)),
    (app) => ofCaller(calledParameterValue(ce, app)),
    new Set(),
    callerNames
  );
  if (!isClosed || closed === 'captured') return null;
  if (closed === undefined) return undefined;
  const isRenamed = solverVariables(closed).some((x) => !unknowns.has(sym(x)!));
  return isRenamed ? closed : undefined;
}

/** `renamed`, a copy of the calculus node `node`, or of the call `node` of a
 * function with `bind` parameters, with another name for its variable, taken at
 * the name that `node` has (`atCapturingPoint()`). */
function atWrittenPoint(node: Expression, renamed: Expression): Expression {
  const before = valueVariableNames(node);
  const after = valueVariableNames(renamed);
  const ce = node.engine;
  // An `i` that nothing binds around a call is not the variable of the call.
  const isPoint = (name: string) =>
    callBoundNames(node).length === 0 || isSymbol(ce.symbol(name), name);
  const moved = before.flatMap((name, i) =>
    after[i] === undefined || after[i] === name || !isPoint(name) ? [] : [i]
  );
  if (moved.length === 0) return renamed;
  return atPoint(
    renamed,
    moved.map((i) => after[i]),
    moved.map((i) => ce.symbol(before[i]))
  );
}

/** The first scope from `from` outwards that binds a name of `node`, or its
 * activation when a running call has one. An operand of a lazy operator can hold
 * a name with no binding yet, the `f` of `D(expand(f(1)*x), x)`, which is read in
 * that activation. A block around `node` that binds no name of it has no
 * activation when the call ends, so it is left out. */
function scopeReadBy(node: Expression, from: Scope): Scope {
  let scope = from;
  while (scope.parent && !node.has([...scope.bindings.keys()]))
    scope = scope.parent;
  return activationOnLinks(node.engine.context.lexicalScope, scope);
}

/** The calculus node `node`, a function of its variables `names`, taken at
 * `points`.
 *
 * `from`, when given, is the scope where `node` was written; it, or a scope
 * around it, binds `names`. The scopes of `node` are then copied onto the body
 * scope of the literal: around the node, a name of `names` is the parameter of
 * the literal, not that binding, also in a formula that a parameter of the node
 * receives later (`calculusNodeIn()`): the `x` of `EvaluateAt(t ↦ D(x, t), 5)`.
 * The value of a `D` is bound again on that chain (`symbolAround()`,
 * `boxed-expression/utils.ts`). */
export function atPoint(
  node: Expression,
  names: readonly string[],
  points: readonly Expression[],
  from?: Scope
): Expression {
  return node.engine.function('EvaluateAt', [
    literalAround(node, names, from),
    points.length === 1 ? points[0] : node.engine.function('Tuple', points),
  ]);
}

/** The function literal of the parameters `names` whose body is `node`, for
 * `atPoint()`, which describes `from`. */
function literalAround(
  node: Expression,
  names: readonly string[],
  from?: Scope
): Expression {
  const ce = node.engine;
  const make = () =>
    // A parameter can be named `i`, which `ce.symbol()` reads as a number.
    ce.function('Function', [node, ...names.map((name) => ({ sym: name }))]);
  // Made in `from`, the literal keeps the scopes between the renamed binder and
  // the node: the local `j` of `do { let j = 3; D(k*j*p, k) + p }`.
  let literal = from ? ce._inScope(scopeReadBy(node, from), make) : make();
  const block = isFunction(literal, 'Function') ? literal.op1 : undefined;
  const scope = block?.localScope;
  if (from && scope && isFunction(literal) && isFunction(block)) {
    // The boxing of the literal can bind a parameter in a copy of `node`.
    const copy = (op: Expression) =>
      op === node && isFunction(node) && node.localScope?.parent === from
        ? calculusNodeIn(node, scope)
        : rerootScopes(op, scope, new Map(), undefined, from);
    const body = ce._fn('Block', block.ops.map(copy), {
      scope,
      metadata: { sourceOffsets: block.sourceOffsets },
    });
    literal = ce._fn('Function', [body, ...literal.ops.slice(1)]);
    resolveFunctionLiteralTypes(literal);
    markFunctionLiteralCaptures(body);
  }
  return literal;
}

/** The names of the arguments at the `bind` parameters of `call`, when it is a
 * call of a function with `bind` parameters. */
function callBoundNames(call: Expression): readonly string[] {
  if (!isFunction(call)) return NO_CALL_NAMES;
  let def = call.operatorDefinition;
  if (def === undefined && !call.isCanonical) {
    const known = call.engine.lookupDefinition(call.operator);
    if (known !== undefined && 'operator' in known) def = known.operator;
  }
  if (
    def?.operands === undefined ||
    (def as { _isMultiClause?: boolean })._isMultiClause !== true
  )
    return NO_CALL_NAMES;
  const roles = def.operandRoles(call.ops);
  return call.ops.flatMap((op, i) =>
    roles?.[i] === 'bound' && isSymbol(op) ? [op.symbol] : []
  );
}

const NO_CALL_NAMES: readonly string[] = [];

/** The variables that the value of `node` can be a function of, although `node`
 * binds them: those of a calculus node (`pointVariableNames()`) or of a call of a
 * function with `bind` parameters (`callBoundNames()`). */
function valueVariableNames(node: Expression): readonly string[] {
  const calculus = pointVariableNames(node);
  return calculus ? [...calculus] : callBoundNames(node);
}

/** Whether an operand that the call `call` of a function with `bind` parameters
 * holds reads a name of `names` in the operand of an operator that keeps it as written
 * (`Expand(p*x)`), where a parameter of the function around the call cannot be
 * read (`heldUnreadCallerLocal()`), or in a `Latex`, which shows its operand. */
function readsUnbound(
  call: Expression & FunctionInterface,
  names: ReadonlySet<string>
): boolean {
  const ce = call.engine;
  const around = call.localScope?.parent ?? undefined;
  const bind = () => bindHeldOperands(ce, call, undefined);
  const bound = around ? ce._inScope(around, bind) : bind();
  const reads = (e: Expression): boolean => {
    for (const name of namesIn([e])) if (names.has(name)) return true;
    return false;
  };
  if (!isFunction(bound)) return false;
  const roles = call.operatorDefinition?.operandRoles(call.ops);
  return bound.ops.some((op, i) => {
    // `withArguments()` puts the other operands outside the literal.
    if (roles?.[i] === 'value' || roles?.[i] === 'bound') return false;
    if (heldUnreadNodes(op).some(({ node }) => reads(node))) return true;
    let found = false;
    eachNodeOnce(op, (e) => {
      if (!found && isLibraryOperator(e, 'Latex')) found = reads(e);
    });
    return found;
  });
}

/** The call `call` of a function with `bind` parameters as the application of a
 * literal of the parameters `names` to the names themselves, for
 * `withParametersOfBindCalls()`. */
function withArguments(
  call: Expression & FunctionInterface,
  names: readonly string[]
): Expression {
  const ce = call.engine;
  const around = call.localScope?.parent ?? undefined;
  const inScope = <T>(f: () => T): T => (around ? ce._inScope(around, f) : f());
  // An `i` that nothing binds around the call is the imaginary unit there. The
  // call binds it, so it is no parameter of the literal.
  const args: Expression[] = inScope(() =>
    names.map((name) => ce.symbol(name))
  ).filter((x, i) => isSymbol(x, names[i]));
  const parameters = args.map((x) => (isSymbol(x) ? x.symbol : ''));
  const lifted: string[] = [];
  const values: Expression[] = [];
  const roles = call.operatorDefinition?.operandRoles(call.ops);
  const used = namesIn([call]);
  let i = 1;
  // All of them, in the order written and before the names: an operand can assign
  // a value to the variable of the call.
  const ops = call.ops.map((op, k) => {
    if (roles?.[k] !== 'value') return op;
    while (used.has(`a_${i}`)) i += 1;
    const name = `a_${i}`;
    used.add(name);
    lifted.push(name);
    values.push(op);
    return ce.symbol(name);
  });
  const body =
    values.length === 0
      ? call
      : ce._fn(call.operator, ops, { scope: call.localScope });
  return ce.function('Apply', [
    literalAround(body, [...lifted, ...parameters], around),
    ...values,
    ...args,
  ]);
}

/** Call `visit` once for each function node of `expr`, itself included. */
function eachNodeOnce(
  expr: Expression,
  visit: (node: Expression) => void
): void {
  const seen = new Set<Expression>();
  const walk = (e: Expression): void => {
    if (seen.has(e)) return;
    seen.add(e);
    if (isDictionary(e)) e.values.forEach(walk);
    if (!isFunction(e) || e._numericStore !== undefined || e._isLiteralData())
      return;
    visit(e);
    e.ops.forEach(walk);
  };
  walk(expr);
}

/**
 * `expr`, in which a rewrite puts values in place of names, where each call of a
 * function with `bind` parameters that reads a parameter receives it as an
 * argument, when the value of the parameter has the name of a variable of the call.
 * `valueOf` gives the value of a symbol that is a parameter to replace, and
 * `callValueOf` the function value of the operator of a call.
 *
 * With `hold dd(e, bind v) = D(e, v)`, the `dd(k*p, k)` of
 * `[dd(k*p, k) for k in 1..2]` becomes `((p, k) => dd(k*p, k))(p, k)`. The
 * substitution then replaces the last `p` only, and an index `k` around the call
 * can get another name. The body of `dd` reads the parameter `p` as it does during
 * the call: a calculus operator reads the formula in its variable, and in any other
 * place the `k` of `k*t` is the one of the caller. With the value written in the
 * operand of `dd`, the two names could not be told apart.
 *
 * An operand that `dd` does not hold is evaluated around the call, where its names
 * are not the variables of the call, so it is an argument of the literal too.
 *
 * A call stays as written where the literal would give another value: the value of
 * a `hold` parameter has an effect, or a value reads the variable of a calculus operator
 * around the call, which has a number as its value when a `Limit` is computed, or
 * the call reads the parameter where a literal cannot give it (`readsUnbound()`).
 */
function withParametersOfBindCalls(
  expr: Expression,
  valueOf: (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined,
  callValueOf: (
    app: Expression,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined,
  binds?: (node: Expression, names: readonly string[]) => readonly string[],
  kept?: ReadonlySet<Expression>
): Expression {
  const calls = new Map<Expression, readonly string[]>();
  const calculus = new Map<Expression, readonly string[]>();
  eachNodeOnce(expr, (e) => {
    const names = callBoundNames(e);
    if (names.length > 0) calls.set(e, names);
    const variables = calculusVariablesOf(e);
    if (variables && variables.length > 0) calculus.set(e, variables);
  });
  if (calls.size === 0) return expr;
  // The variables of the calculus operators around each call.
  const around = new Map<Expression, Set<string>>();
  for (const [node, names] of calculus)
    eachNodeOnce(node, (e) => {
      if (!calls.has(e)) return;
      const known = around.get(e) ?? new Set<string>();
      for (const name of names) known.add(name);
      around.set(e, known);
    });
  const options = { setBuilders: true, capture: true };
  return rewriteWithBinders(
    expr,
    (sym) => sym,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) => {
      const own = calls.get(node);
      if (own === undefined || !isFunction(node) || !node.isCanonical)
        return undefined;
      if (kept?.has(node)) return undefined;
      // The variables of the call and of the calls in it.
      const variables = new Set(own);
      const read = new Set<string>();
      let keepsWritten = false;
      eachNodeOnce(node, (e) => {
        for (const name of calls.get(e) ?? []) variables.add(name);
      });
      const note = (
        name: string,
        value: Expression | undefined,
        held: boolean
      ) => {
        if (value === undefined || own.includes(name)) return;
        for (const x of freeNamesOf(value)) {
          if (!variables.has(x)) continue;
          read.add(name);
          // The argument of the literal is evaluated each time the literal is
          // applied. The value of a parameter that is not held is evaluated
          // already, and has no effect left.
          if (around.get(node)?.has(x) || (held && !value.isPure))
            keepsWritten = true;
        }
      };
      rewriteWithBinders(
        node,
        (sym, here) => {
          const value = valueOf(sym, here);
          const held = value !== undefined && isHeldParameter(sym, value);
          note(sym.symbol, value, held);
          return sym;
        },
        shadowed,
        false,
        undefined,
        (app, _ops, here) => {
          note(app.operator, callValueOf(app, here), false);
          return undefined;
        },
        undefined,
        binds,
        // The formula of a calculus operator below `node` is not an active read.
        { setBuilders: true }
      );
      if (read.size === 0 || keepsWritten || readsUnbound(node, read))
        return undefined;
      return withArguments(node, [...new Set([...read, ...own])]);
    },
    binds,
    options
  );
}

/**
 * The names that `node`, a node other than a `Function` literal, binds for
 * a rewrite that puts values below it (`renameBinderCapturingValues`),
 * where `names` are the names of its scope (`boundVariableNames`): the
 * hook `bindsNames` of `rewriteWithBinders`.
 *
 * A name of the scope that holds the binding of a parameter of a literal
 * (`isEnclosingParameterEntry`), or of the scope of a `Block` that holds a
 * binding that boxing made for a free symbol (`isPlaceholderEntry`), is not
 * bound by `node`: canonicalization puts such a binding in the scope of a
 * nested `Block` that reads the name, and an occurrence below it denotes
 * the binding outside. A `Block` binds the locals that its statements make
 * (`blockLocalNames`). A node that is not canonical (held content) has no
 * scope, and binds the names that its syntax binds (`heldBoundNames`): the
 * index of a held `Sum`, in the operands where the index is in scope. A
 * `Function` literal binds the names of its parameter list (`names`).
 */
export function valueBinderNames(
  node: Expression,
  names: readonly string[]
): readonly string[] {
  if (!isFunction(node) || node.operator === 'Function') return names;
  const held = !node.isCanonical && node.localScope === undefined;
  const locals = held ? heldBoundNames(node) : blockLocalNames(node);
  const isBlock = node.operator === 'Block';
  const kept = names.filter((name) => {
    const entry = node.localScope?.bindings.get(name);
    return (
      locals.includes(name) ||
      !(
        isEnclosingParameterEntry(entry) ||
        (isBlock && isPlaceholderEntry(entry))
      )
    );
  });
  const added = locals.filter((name) => !names.includes(name));
  return kept.length === names.length && added.length === 0
    ? names
    : [...kept, ...added];
}

/**
 * The names that a `Block` that is not canonical (a held block) may or may
 * not bind when it is released (`heldBlockAssignTargets`): the target of an
 * `Assign` statement that no `Declare` statement declares, and the target of
 * an `Assign` or a `Declare` in an operand of a statement (a branch of an
 * `If`). An empty set for every other node. `subsIfCaptureFree()`
 * (`boxed-expression/subs-capture-mode.ts`) declines when a replacement
 * below the block holds one of these names free.
 */
export function heldBlockUndecidedLocals(
  node: Expression
): ReadonlySet<string> {
  if (
    !isFunction(node, 'Block') ||
    node.isCanonical ||
    node.localScope !== undefined
  )
    return new Set();
  return heldBlockAssignTargets(node);
}

/**
 * The names that occur free in `expr`, as the capture-avoiding substitution
 * of function application reads them (`freeNamesOf`): the symbols and the
 * operators of the calls that no binder of `expr` binds. With `operators`
 * set to `false`, the operators of the calls are left out: `subs()`
 * replaces a symbol operand, not the name of a call.
 *
 * The variable of a `D`, `Series` or indefinite `Integrate` node is free
 * too, when no binder above the node binds it: `subs()` replaces it at a
 * point (`pointEntries()`, `boxed-expression/boxed-function.ts`). So
 * `Function(D(x·y², y), x)` has the free name `y`, and a replacement of `y`
 * by `x` renames the parameter `x`.
 */
export function freeNamesForSubs(
  expr: Expression,
  operators = true,
  onFree?: (sym: Expression & { symbol: string }) => void
): ReadonlySet<string> {
  return freeNamesOf(expr, operators, true, onFree);
}

/**
 * Whether each free name of the replacements `entries` has the same
 * definition (or none) in `scope` as in the current scope.
 */
export function sameNamesIn(
  ce: ComputeEngine,
  scope: Scope,
  entries: ReadonlyArray<{ free: ReadonlySet<string> }>
): boolean {
  const names = new Set(entries.flatMap((x) => [...x.free]));
  if (names.size === 0) return true;
  const here = [...names].map((n) => ce.lookupDefinition(n));
  return ce._inScope(scope, () =>
    [...names].every((n, i) => ce.lookupDefinition(n) === here[i])
  );
}

/**
 * The expression `value`, which a rewrite puts in a pending formula
 * (`pendingFormula()`, `operand-evaluation.ts`) written in the scope `home`. The
 * rewritten formula reads the names of its raw operands in `home`, and the names
 * of `value` are names of the current scope. So each free symbol of `value`
 * that has another definition in `home` is bound in the current scope. The rest
 * of `value` stays raw, because the operand of a `Hold` or a `Head` keeps its
 * syntax. `replaced` is the part of the formula that `value` replaces: its
 * unbound names are names of the formula, and stay as written in `value`. A name
 * of `replaced` that is bound was put there by an earlier step of the rewrite.
 *
 * The name of a call cannot be bound alone, so a value that calls a function
 * that `home` defines otherwise is made canonical in the current scope, unless it
 * also has a name of the formula that `home` defines otherwise.
 */
export function boundInCaller(
  home: Scope | null | undefined,
  value: Expression,
  replaced?: Expression
): Expression {
  const ce = value.engine;
  if (value.isCanonical || !home || home === ce.context.lexicalScope)
    return value;
  const other = [...freeNamesForSubs(value)].filter(
    (name) => !sameNamesIn(ce, home, [{ free: new Set([name]) }])
  );
  if (other.length === 0) return value;
  const own = new Set<string>();
  if (replaced !== undefined)
    freeNamesForSubs(replaced, true, (sym) => {
      if (!sym.isCanonical) own.add(sym.symbol);
    });
  const names = other.filter((name) => !own.has(name));
  if (names.length === 0) return value;
  const symbols = freeNamesForSubs(value, false);
  if (names.length === other.length && names.some((name) => !symbols.has(name)))
    return value.canonical;
  return value.subs(
    Object.fromEntries(names.map((name) => [name, ce.symbol(name)])),
    { canonical: false }
  );
}

/**
 * The names that the body of the function literal `expr` reads, or those of an
 * expression, without the operators of the calls. `onFree` is called with each
 * occurrence.
 *
 * A parameter of an enclosing literal is such a name, although the scope of the
 * body holds its binding (`valueBinderNames()`): with
 * `g(c) = { let f = z => z + c; … }`, `f` reads `c`. `freeNamesForSubs()` does
 * not give this `c`.
 */
export function namesReadIn(
  expr: Expression,
  onFree?: (sym: Expression & { symbol: string }) => void
): ReadonlySet<string> {
  return freeNamesOf(expr, false, true, onFree, valueBinderNames);
}

/**
 * The binder `node` with each of its bound names `names` renamed to a fresh
 * name that is not in `used` (`x` becomes `x_1`, or `x_2` when `x_1` is
 * used). The fresh names are added to `used`.
 *
 * `node` is a `Function` literal, whose parameters are declared in the scope
 * of its body `Block`, or a scoped operator (`Sum`, `Block`,
 * `Comprehension`, …), which declares its index or its variables in its own
 * scope. A `Block` (the body of a literal, or a scoped `Block`) also binds
 * the locals that its `Declare` statements make (`blockLocalNames`). Its
 * scope does not hold the binding of such a local when the block is not
 * running: a run of the block declares the local again.
 *
 * The renamed binder gets a NEW scope, a copy of that scope with the same
 * parent, in which each fresh name is declared with the type of the binding
 * it replaces (`unknown` for a local with no binding). The new scope gets
 * its own copy of the record of the locals, with the fresh names. The
 * original scope and its record are not changed: they belong to the
 * expression that every other copy of the binder shares.
 *
 * An occurrence is renamed when it denotes the binding of `node`: it resolves
 * to that binding (`sameBindingDef`), or it has no binding (a held operand
 * is not canonical) and the name is in scope in that operand. An occurrence
 * of a local with no binding in the scope denotes the local when it does not
 * resolve to the binding of the name outside the block. An occurrence below
 * a nested binder of the same name belongs to the nested binder and keeps its
 * name, and so does a symbol of the same name with another binding. The
 * occurrences are replaced by symbols bound to the new scope, so every other
 * symbol keeps its binding. In the bounds of a `Limits` clause and in the
 * collection of an `Element` clause, the index of the clause is not in
 * scope (`ownIndexClause()`, `binding-sites.ts`), so an occurrence there
 * with no binding keeps its name.
 *
 * A `Function` literal that is not canonical has no body scope: its names
 * are renamed by name, with raw symbols, also as the operator of a call.
 * Another node that is not canonical (a held `Sum` or `Block`) has no scope
 * either, and is renamed by name too (`renameHeldBinder`).
 *
 * Each scope below a renamed binder that has a scope is copied, with the
 * copy of the scope above it as its parent (`rerootScopes`), so that a name
 * looked up from a nested `Block` or `Sum` finds the fresh names.
 *
 * After a rename of a parameter of a `Function` literal, a named argument of
 * a call of the result must use the new name: with `G = y ↦ (x ↦ y + x)`,
 * `G(x)` is `x_1 ↦ x + x_1`, which accepts `NamedArgument("x_1", 2)` and
 * gives `argument-name-unknown` for `NamedArgument("x", 2)`, while the
 * result of `G(z)` accepts `x`.
 *
 * When a correct rename cannot be decided before the result runs, this
 * function throws `UnavoidableCapture`, and the application declines (it
 * stays unevaluated): for a local that only a `Declare` in an operand with
 * no scope declares (`blockLocals`), for a canonical binder with no scope,
 * for a fresh name with no binding, and for the body scope of a nested
 * literal that is being applied or that chains to the locals a closure
 * captured (`rerootScopes`).
 *
 * `chosen` maps a name to the fresh name that an earlier rename gave it: a
 * name in `chosen` gets that fresh name again, and a new fresh name is added
 * to `chosen`.
 */
function renameBoundVariables(
  node: Expression,
  names: ReadonlyArray<string>,
  used: Set<string>,
  chosen: Map<string, string> = new Map()
): Expression | undefined {
  const ce = node.engine;
  if (!isFunction(node)) return undefined;
  const isLiteral = node.operator === 'Function';
  const holder = isLiteral ? node.ops[0] : node;
  const scope = holder?.localScope;
  // The hook calls this function only for a node that binds a name
  // (`rewriteWithBinders`): a node other than a `Function` literal binds a
  // name only through its scope, so it has a scope here. A node with no
  // scope here would be renamed with no binding for its fresh names, and the
  // substitution would then be done into the original node, where the value
  // is captured: a wrong value with no sign of the failure. So the
  // application declines (`UnavoidableCapture`). No public input is known to
  // reach this branch: for a canonical node other than a `Function` literal,
  // the hook reads the bound names from the bindings of its scope
  // (`boundVariableNames`) and from the locals of a `Block` with a scope
  // (`blockLocalNames`), so a node with no scope binds no name, and the hook
  // returns before it calls this function.
  // A node that is not canonical (a held operand) has no scope either, and
  // binds by its syntax (`heldBoundNames`): it is renamed by name below.
  // A `MatchCase` binds each capture through the wildcard `_k` of its
  // pattern, which the rename by name does not reach, so its rename
  // declines too: with a free `k`, `j ↦ Deferred(Match(3, MatchCase(_k, k + j)))`
  // applied to `k` stays unevaluated.
  if (
    (!isLiteral &&
      node.isCanonical &&
      (holder === undefined || !isFunction(holder) || scope === undefined)) ||
    node.operator === 'MatchCase'
  )
    throw new UnavoidableCapture();

  // A name that `chosen` already maps keeps that fresh name, so that two
  // binders renamed one after the other give the same name the same fresh
  // name (`renameCapturingBinder`). A new fresh name is added to `chosen`.
  const fresh = new Map<string, string>();
  for (const name of names) {
    let id = chosen.get(name);
    if (id === undefined) {
      let i = 1;
      while (used.has(`${name}_${i}`)) i += 1;
      id = `${name}_${i}`;
      chosen.set(name, id);
    }
    used.add(id);
    fresh.set(name, id);
  }

  if (!isLiteral && scope === undefined) return renameHeldBinder(node, fresh);

  if (holder === undefined || !isFunction(holder) || scope === undefined) {
    return rewriteWithBinders(
      node,
      (sym, shadowed) => {
        const id = fresh.get(sym.symbol);
        return id === undefined || shadowed?.has(sym.symbol) === true
          ? sym
          : ce.symbol(id, { canonical: false });
      },
      undefined,
      true,
      undefined,
      // A call of a renamed parameter that holds a function: `f(y)` becomes
      // `f_1(y)`.
      (app, ops, shadowed) => {
        const id = fresh.get(app.operator);
        if (id === undefined || shadowed?.has(app.operator) === true)
          return undefined;
        return ce.function(id, [...ops], {
          form: app.isCanonical ? 'canonical' : 'raw',
        });
      }
    );
  }

  const locals = blockLocals(holder);
  const parameters = new Set(isLiteral ? boundVariableNames(node) : []);
  const newScope: Scope = {
    ...scope,
    bindings: new Map(scope.bindings),
  };
  // The variables of the binder, under their fresh names.
  if (scope.binderNames !== undefined)
    newScope.binderNames = new Set(
      [...scope.binderNames].map((name) => fresh.get(name) ?? name)
    );
  const targets = new Map<
    string,
    {
      old: BoxedValueDefinition | undefined;
      // The binding of the name outside the binder, for a local with no
      // binding in the scope (`old` is `undefined`).
      outer: BoxedValueDefinition | undefined;
      id: string;
      symbol: Expression;
    }
  >();
  for (const [name, id] of fresh) {
    const binding = scope.bindings.get(name);
    const old =
      binding !== undefined && 'value' in binding ? binding.value : undefined;
    let outer: BoxedValueDefinition | undefined;
    if (old === undefined && locals.has(name) && scope.parent !== null) {
      const def = ce._inScope(scope.parent, () => ce.lookupDefinition(name));
      if (def !== undefined && 'value' in def) outer = def.value;
    }
    newScope.bindings.delete(name);
    ce.declare(
      id,
      { type: old?.type ?? 'unknown', inferred: old?.inferredType ?? true },
      newScope
    );
    const def = newScope.bindings.get(id);
    if (parameters.has(name) && def !== undefined && 'value' in def) {
      markFunctionLiteralParameter(ce, def.value);
      if (old !== undefined) copyListReceivingParameter(old, def.value);
    }
    // The renamed local of a block is a local of the block too.
    if (
      old?._blockLocal === true &&
      !old._programVariable &&
      def !== undefined &&
      'value' in def
    )
      def.value._blockLocal = true;
    // `ce.declare` of a value definition (a `type`) makes a value binding,
    // so the symbol exists. Without it the binder could not be renamed, and
    // the substitution into the original binder would capture the value.
    // No public input is known to reach the decline: `ce.declare` makes a
    // value binding for every type, a function type included, and
    // `_bindingSymbol` returns a symbol for each value binding.
    const symbol = ce._bindingSymbol(id, newScope);
    if (symbol === undefined) throw new UnavoidableCapture();
    targets.set(name, { old, outer, id, symbol });
  }

  // `inScope` says whether a name of `node` is in scope in the operand: an
  // occurrence with no binding is renamed only there.
  const denotes = (
    name: string,
    def: BoxedValueDefinition | undefined,
    inScope: (name: string) => boolean
  ) => {
    const target = targets.get(name);
    if (target === undefined) return undefined;
    if (def === undefined) return inScope(name) ? target : undefined;
    if (target.old !== undefined)
      return sameBindingDef(def, target.old) ? target : undefined;
    // A local with no binding in the scope: in the block, the name denotes
    // the local, unless the occurrence resolves to the binding outside.
    if (!locals.has(name)) return undefined;
    return target.outer !== undefined && sameBindingDef(def, target.outer)
      ? undefined
      : target;
  };
  // True when the scope entry `entry` of `name` holds the binding that is
  // renamed (`sameBindingDef`). Canonicalization puts the binding of a
  // parameter of the literal in the scope of a nested `Block` that reads
  // it. Such an entry does not bind the name: an occurrence below it still
  // denotes the renamed binding, and is renamed too. This is the rule that
  // the substitution uses for the parameter it replaces
  // (`parameterSubBinds`). Without it, with `F = y ↦ (x ↦ Block(Block(y^x)))`,
  // `F(x)` gave `x_1 ↦ Block(Block(x^(x_2)))`: the occurrence kept the
  // name `x`, and the substitution of `y` renamed it a second time.
  const isRenamedEntry = (
    entry: BoxedDefinition | undefined,
    name: string
  ): boolean => {
    const old = targets.get(name)?.old;
    return (
      old !== undefined &&
      entry !== undefined &&
      'value' in entry &&
      sameBindingDef(entry.value, old)
    );
  };
  const renameBinds = (node: Expression, bound: readonly string[]) => {
    if (isFunction(node, 'Function')) return bound;
    const kept = bound.filter(
      (name) => !isRenamedEntry(node.localScope?.bindings.get(name), name)
    );
    return kept.length === bound.length ? bound : kept;
  };
  const rename = (e: Expression, inScope: (name: string) => boolean) => {
    const visible = (shadowed: ReadonlySet<string> | undefined) => {
      const names = new Map<string, Expression>();
      for (const [name, { symbol }] of targets)
        if (shadowed?.has(name) !== true && inScope(name))
          names.set(name, symbol);
      return names;
    };
    return rewriteWithBinders(
      e,
      (sym, shadowed) => {
        if (shadowed?.has(sym.symbol) === true) return sym;
        const def = (sym as { valueDefinition?: BoxedValueDefinition })
          .valueDefinition;
        return denotes(sym.symbol, def, inScope)?.symbol ?? sym;
      },
      undefined,
      false,
      undefined,
      // A call of a renamed parameter that holds a function: `f(t)` becomes
      // `f_1(t)`.
      (app, ops, shadowed) => {
        // A pending formula binds its variable, and has no scope that says so:
        // the `t` of `[Integrate(p, (t, 0, t)) for t in 1..2]` that is the
        // variable keeps its name, and the upper bound gets the new one.
        const bind = formulaBinder(app);
        if (bind && isFunction(app) && pointVariableNames(app) === undefined) {
          const names = visible(shadowed);
          const own = formulaVariableNames(app.operator, app.ops);
          if ([...own].some((name) => names.has(name))) {
            const copy = ce._fn(
              app.operator,
              [...renameInFormula(app.operator, app.ops, names)],
              { scope: app.localScope }
            );
            deferFormula(copy, bind);
            return copy;
          }
        }
        if (shadowed?.has(app.operator) === true) return undefined;
        const def = app.valueDefinition;
        if (def === undefined && app.operatorDefinition !== undefined)
          return undefined;
        // A free call head (`isFreeCallHead()`) is never a parameter.
        if (isFreeCallHead(app)) return undefined;
        const target = denotes(app.operator, def, inScope);
        if (target === undefined) return undefined;
        return ce.function(target.id, [...ops], {
          form: app.isCanonical ? 'canonical' : 'raw',
        });
      },
      // The variable of a nested `D`, `Series` or indefinite `Integrate`
      // (`pointVariableNames()`) is declared in the scope of that node, but
      // the value of the node is a function of the renamed name: the node is
      // renamed with the same fresh name (`chosen`). Without it,
      // `Function(D(x²y³, x, y), x_1)` was a constant function of `x_1`.
      // The parameters of the integrand of an `Integrate` are renamed too
      // (`renameIntegrandParameters`): an indefinite limit that names no
      // variable takes one of them. The walk visits the result again, so
      // a result that still has one of these variables would be renamed
      // again with no end: the rename then declines.
      // A formula of the caller that is put in the node later is read in the
      // variable as written, so a node that waits for one keeps its variable
      // and is taken at the renamed index (`atPoint()`).
      (node, shadowed) => {
        const point = valueVariableNames(node).filter(
          (name) =>
            targets.has(name) && shadowed?.has(name) !== true && inScope(name)
        );
        if (point.length === 0) return undefined;
        if (parameterFormula(node))
          return atPoint(
            node,
            point,
            point.map((name) => targets.get(name)!.symbol),
            outerScopeOf(node)
          );
        const renamed = renameBoundVariables(node, point, used, chosen);
        if (renamed === undefined) throw new UnavoidableCapture();
        const result = renameIntegrandParameters(renamed, point, used, chosen);
        const left = valueVariableNames(result);
        if (point.some((name) => left.includes(name)))
          throw new UnavoidableCapture();
        return result;
      },
      renameBinds,
      {
        copied: (node, copy, shadowed) => {
          const formula = parameterFormula(node);
          if (!formula) return;
          const names = visible(shadowed);
          // The formula of the caller is read in the parameters of the literal
          // too, under their new names: the `j` of `map(j => D(t*p*j, t), [t, 2])`.
          const raw = renameInFormula(
            node.operator,
            formula.raw,
            names,
            undefined,
            renamedParameterRead
          );
          carryParameterFormula(node, copy, raw);
        },
      }
    );
  };

  // Each scope below the binder is copied onto the scope above it in the
  // renamed binder, with its bindings and its record of the locals
  // (`rerootScopes`). Without the copy, the scope of a `Block` or a `Sum`
  // in the body keeps the original scope of the binder as its parent, where
  // the fresh names are not declared: a run of a nested block that assigns
  // a renamed local wrote it outside the binder.
  const rerootMemo = new Map<Scope, Map<Expression, Expression>>();
  // In a copy of a nested scope, an entry that holds the renamed binding
  // (`isRenamedEntry`) is replaced by the entry of the fresh name, which
  // the renamed occurrences below it denote.
  const rebind = (bindings: Map<string, BoxedDefinition>) => {
    for (const [name, { id }] of targets) {
      if (!isRenamedEntry(bindings.get(name), name)) continue;
      bindings.delete(name);
      const entry = newScope.bindings.get(id);
      if (entry !== undefined) bindings.set(id, entry);
    }
  };
  // The scopes nested in the body of a function value have the body scope
  // of its literal as their parent (`captureNestedLocals()`), not `scope`.
  // The renamed value has its own copies of them, on `newScope`.
  const template = bodyScopeTemplate(scope);
  if (functionValueTemplateOf(scope) !== undefined)
    registerFunctionValueScope(newScope, newScope);
  const reroot = (e: Expression) =>
    rerootScopes(e, newScope, rerootMemo, rebind, template);

  return ce._inScope(newScope, () => {
    if (isLiteral) {
      const all = () => true;
      const block = ce._fn(
        'Block',
        holder.ops.map((op) => reroot(rename(op, all))),
        { scope: newScope, metadata: { sourceOffsets: holder.sourceOffsets } }
      );
      const literal = ce._fn(
        'Function',
        [
          block,
          ...node.ops.slice(1).map((param) => reroot(rename(param, all))),
        ],
        { metadata: { sourceOffsets: node.sourceOffsets } }
      );
      resolveFunctionLiteralTypes(literal);
      markFunctionLiteralCaptures(block);
      return literal;
    }
    const binders = declaredBinders(holder, 'post');
    return ce.function(
      holder.operator,
      holder.ops.map((op, i) => {
        const here = boundVariableNamesInOperand(holder, i, binders);
        // The bounds of a `Limits` clause and the collection of an
        // `Element` clause read the binding outside the binder, not the
        // index of the clause: `mapOwnIndexClause` takes the index out of
        // the names in scope there.
        const own = ownIndexClauseAt(holder, i, binders);
        if (own !== undefined)
          return mapOwnIndexClause(op, own, undefined, new Set(here), (o, s) =>
            reroot(rename(o, (name) => s?.has(name) === true))
          );
        return reroot(
          rename(op, (name) => here.includes(name) || locals.has(name))
        );
      }),
      {
        form: holder.isCanonical
          ? 'canonical'
          : holder.isStructural
            ? 'structural'
            : 'raw',
        scope: newScope,
      }
    );
  });
}

/**
 * The names that the node `node`, which is not canonical (a held operand,
 * a deferred operand), binds by its syntax. Such a node has no scope, so
 * `boundVariableNames` does not see them. The names are:
 *
 * - for a `Block`, the targets of its `Declare` statements (a tuple pattern
 *   gives each of its names): when the held block is released and
 *   canonicalized, they are locals of the block (`canonicalBlock()`,
 *   `library/control-structures.ts`). The target of an `Assign` statement is
 *   a local only when the name is not visible in the scope where the block
 *   is released, which is not known here (`heldBlockAssignTargets`);
 * - for an operator with binding sites (`Sum`, `Product`, `Comprehension`,
 *   …), the indexes of its clauses (`declaredBinders()`,
 *   `binding-sites.ts`), except the variable of a `D`, the expansion
 *   variable of a `Series` and the variable of an indefinite integral,
 *   which the value of the node is a function of (`pointVariableNames()`).
 *   Such a variable is free: an occurrence of it denotes the name of the
 *   enclosing scope, and it is never renamed.
 *
 * A `Function` literal that is not canonical binds its parameters, which
 * `boundVariableNames` reads from its syntax already.
 */
function heldBoundNames(node: Expression): readonly string[] {
  if (!isFunction(node)) return [];
  if (node.operator === 'Block') return [...heldBlockTargets(node, 'Declare')];
  const binders = declaredBinders(node, 'pre');
  if (binders === undefined) return [];
  const free = pointVariableNames(node);
  return [...binders.visibleFrom.keys()].filter(
    (name) => free?.has(name) !== true
  );
}

/**
 * The targets of the `Declare` statements, or of the `Assign` statements, of
 * the `Block` `node`, which is not canonical: a tuple pattern gives each of
 * its names, and `Nothing` is not a name.
 */
function heldBlockTargets(
  node: Expression,
  statement: 'Assign' | 'Declare'
): Set<string> {
  const names = new Set<string>();
  if (!isFunction(node, 'Block')) return names;
  for (const op of node.ops) {
    const s = isFunction(op, 'Typed') ? op.op1 : op;
    if (!isFunction(s, statement)) continue;
    const target = s.op1;
    if (isSymbol(target)) names.add(target.symbol);
    else if (isFunction(target, 'Tuple'))
      for (const name of tuplePatternNames(target)) names.add(name);
  }
  names.delete('Nothing');
  return names;
}

/**
 * The targets of the `Assign` statements of the `Block` `node`, which is not
 * canonical (a held block), that are not also the target of a `Declare`
 * statement of the block.
 *
 * When the held block is released and canonicalized, such a target is a
 * local of the block only when the name is not visible in the scope where
 * the block is canonicalized; otherwise the `Assign` writes the variable
 * outside the block (`canonicalBlock()`, `library/control-structures.ts`).
 * That scope is not known before the release, so the substitution cannot
 * tell whether the name is bound by the block: with `s` declared,
 * `y ↦ Deferred(Block(Assign(s, 3), y + s))` applied to `s` must give a block
 * that, released, assigns the declared `s` and gives `6`. Renaming the
 * target to `s_1` gave `s + 3` and left `s` with no value; not renaming it
 * gives the wrong value when `s` is not declared. So the application
 * declines (`captureAvoidingBinderVisitor`).
 *
 * The targets of the `Assign` and `Declare` statements in an operand of a
 * statement (a branch of an `If`) are included too. When the block is
 * released, such an operand has no scope of its own, so its `Assign` or
 * `Declare` makes a local of the block when it runs, and only when it runs
 * (`blockLocals`). Which reads denote that local is thus not known before
 * the run: with `s` not declared, `y ↦ Deferred(Block(If(True, Assign(s, 3), 0),
 * y + s))` applied to `s` gave a block that, released, gives `6`, not
 * `s + 3`. The walk does not enter a nested `Block`, a `Function` literal, or
 * an operator with binding sites (`declaredBinders()`, `binding-sites.ts`):
 * the substitution visits each of them as a binder of its own.
 */
function heldBlockAssignTargets(node: Expression): Set<string> {
  const names = heldBlockTargets(node, 'Assign');
  if (isFunction(node, 'Block')) {
    const visit = (e: Expression): void => {
      if (!isFunction(e)) return;
      if (e.operator === 'Block' || e.operator === 'Function') return;
      if (declaredBinders(e, 'pre') !== undefined) return;
      if (e.operator === 'Assign' || e.operator === 'Declare') {
        const target = e.op1;
        if (isSymbol(target)) names.add(target.symbol);
        else if (isFunction(target, 'Tuple'))
          for (const name of tuplePatternNames(target)) names.add(name);
      }
      for (const op of e.ops) visit(op);
    };
    for (const op of node.ops) {
      const s = isFunction(op, 'Typed') ? op.op1 : op;
      if (isFunction(s, 'Assign') || isFunction(s, 'Declare')) {
        for (const value of s.ops.slice(1)) visit(value);
      } else visit(s);
    }
    names.delete('Nothing');
  }
  for (const name of heldBlockTargets(node, 'Declare')) names.delete(name);
  return names;
}

/**
 * The node `node`, which is not canonical and is not a `Function` literal,
 * with each name that is a key of `fresh` renamed to its value where the
 * name denotes a variable that `node` binds (`heldBoundNames`). The node
 * has no scope, so the occurrences are renamed by name, with raw symbols,
 * also as the operator of a call, and the node is rebuilt in its own form.
 *
 * A local of a `Block` is in scope in every statement. The index of a
 * clause is in scope in the operands before the first clause (the body),
 * and from its own clause on (`binderBoundAt()`, `binding-sites.ts`), but
 * not in the bounds of its own `Limits` clause or the collection of its own
 * `Element` clause (`ownIndexClauseAt()`). An occurrence below a nested
 * binder that has a scope and binds the same name belongs to that binder,
 * and keeps its name. A nested binder that is not canonical and binds the
 * same name is renamed with it, its binding site included, so the result
 * binds the same occurrences.
 */
function renameHeldBinder(
  node: Expression,
  fresh: ReadonlyMap<string, string>
): Expression {
  if (!isFunction(node)) return node;
  const ce = node.engine;
  const rename = (e: Expression, inScope: ReadonlySet<string> | undefined) =>
    rewriteWithBinders(
      e,
      (sym, shadowed) => {
        const id = fresh.get(sym.symbol);
        return id === undefined ||
          inScope?.has(sym.symbol) !== true ||
          shadowed?.has(sym.symbol) === true
          ? sym
          : ce.symbol(id, { canonical: false });
      },
      undefined,
      false,
      undefined,
      (app, ops, shadowed) => {
        const id = fresh.get(app.operator);
        if (
          id === undefined ||
          inScope?.has(app.operator) !== true ||
          shadowed?.has(app.operator) === true
        )
          return undefined;
        return ce.function(id, [...ops], {
          form: app.isCanonical ? 'canonical' : 'raw',
        });
      }
    );
  const isBlock = node.operator === 'Block';
  const binders = isBlock ? undefined : declaredBinders(node, 'pre');
  const ops = node.ops.map((op, i) => {
    const here = new Set(
      [...fresh.keys()].filter(
        (name) => isBlock || binderBoundAt(binders, name, i)
      )
    );
    const own = ownIndexClauseAt(node, i, binders);
    if (own !== undefined)
      return mapOwnIndexClause(op, own, undefined, here, rename, true);
    return rename(op, here);
  });
  if (ops.every((op, i) => op === node.ops[i])) return node;
  return ce.function(node.operator, ops, {
    form: node.isStructural ? 'structural' : 'raw',
  });
}

/**
 * `expr` with each scope of its canonical nodes replaced by a copy whose
 * parent is the copy of the scope of the nearest enclosing scoped node, and
 * `parent` for the outermost ones. A copy keeps the bindings of its scope
 * (the same definitions, so a symbol bound to one still denotes it). The
 * scopes of `expr` are not changed: they belong to the expression that
 * every other copy shares.
 *
 * `renameBoundVariables` calls it for the operands of a renamed binder,
 * which gets a new scope. A name is looked up through the chain of parents,
 * so a scope below the binder must chain to the new scope, where the fresh
 * names are declared, and not to the original one. A node that is not
 * canonical has no scope, and is kept. `memo` keeps a node that is reached
 * through several operands shared in the result.
 *
 * The body scope of a nested `Function` literal is copied like any other
 * scope, with all its bindings: the copy then binds what the original
 * binds, and its parent is the copy of the scope that the original chains
 * to. The body scope of a literal that is being applied
 * (`appliedBodyScopes`) is not copied, and the application declines
 * (`UnavoidableCapture`).
 *
 * `rebind`, when given, is called with the bindings of each copy before the
 * walk descends into it: the rename replaces there the entry of a renamed
 * binding by the entry of its fresh name.
 *
 * `from`, when given, is the original scope that `parent` copies. A scoped
 * node whose scope does not have `from` as its parent is not below the
 * renamed binder in the chain of scopes, and is kept with its scope: a
 * closure value that a `Sum` holds (the result of evaluating
 * `Block(a := 2, x ↦ a·x)`) chains to the scope of the block that made it,
 * where `a` is `2`, and a copy onto the scope of the `Sum` lost `a`. No
 * occurrence in such a node resolves to the renamed binding, so it needs no
 * fresh name.
 */
function rerootScopes(
  expr: Expression,
  parent: Scope,
  memo: Map<Scope, Map<Expression, Expression>>,
  rebind?: (bindings: Map<string, BoxedDefinition>) => void,
  from?: Scope
): Expression {
  if (!isFunction(expr) && !isDictionary(expr)) return expr;
  if (!expr.isCanonical) return expr;
  const hit = memo.get(parent)?.get(expr);
  if (hit !== undefined) return hit;
  if (isFunction(expr, 'Function')) {
    const own = expr.op1?.localScope;
    // A closure value whose body chains to the locals it captured is not
    // below the renamed binder (see `from` above), and is kept.
    if (own !== undefined && appliedBodyScopes.has(own))
      throw new UnavoidableCapture();
  }
  const ce = expr.engine;
  let result: Expression = expr;
  if (isDictionary(expr)) {
    let changed = false;
    const entries = expr.entries.map(([key, value]) => {
      const next = rerootScopes(value, parent, memo, rebind, from);
      changed ||= next !== value;
      return ce._fn('KeyValuePair', [ce.string(key), next]);
    });
    if (changed) result = ce.function('Dictionary', entries);
  } else if (
    isFunction(expr) &&
    expr.localScope !== undefined &&
    (from === undefined || expr.localScope.parent === from)
  ) {
    const own = expr.localScope;
    const scope: Scope = {
      ...own,
      parent,
      bindings: new Map(own.bindings),
    };
    rebind?.(scope.bindings);
    result = ce._fn(
      expr.operator,
      expr.ops.map((op) => rerootScopes(op, scope, memo, rebind, own)),
      { scope, metadata: { sourceOffsets: expr.sourceOffsets } }
    );
  } else if (
    isFunction(expr) &&
    expr.localScope === undefined &&
    expr.ops.length > 0
  ) {
    // A store-backed list holds numbers only, and reading its `ops` would
    // box every element.
    if ((expr as { _numericStore?: unknown })._numericStore === undefined) {
      const ops = expr.ops.map((op) =>
        rerootScopes(op, parent, memo, rebind, from)
      );
      if (ops.some((op, i) => op !== expr.ops[i]))
        result = ce._fn(expr.operator, ops, {
          metadata: { sourceOffsets: expr.sourceOffsets },
        });
    }
  }
  let byNode = memo.get(parent);
  if (byNode === undefined) {
    byNode = new Map();
    memo.set(parent, byNode);
  }
  byNode.set(expr, result);
  if (result === expr) return result;
  // Without its mark, the requests of a pending formula would not run.
  const bind = formulaBinder(expr);
  if (bind && !pendingFormula(result)) deferFormula(result, bind);
  const formula = parameterFormula(expr);
  if (formula) {
    // The formula as written can hold a canonical node, with a scope of its own:
    // the inner derivative of `D(p*D(k*u*p, u), t)`. The parent of that scope is
    // not the scope of `expr`, but another one made for the same call, so the
    // copies in `memo`, made for the scope of `expr`, are not used.
    const own = new Map<Scope, Map<Expression, Expression>>();
    const above = result.localScope ?? parent;
    const reroot = (op: Expression): Expression => {
      if (!isFunction(op)) return op;
      if (op.isCanonical)
        return rerootScopes(op, above, own, rebind, outerScopeOf(op) ?? from);
      const ops = op.ops.map(reroot);
      if (ops.every((x, i) => x === op.ops[i])) return op;
      const copy = ce.function(op.operator, ops, { form: 'raw' });
      carryParameterPath(op, copy);
      return copy;
    };
    carryParameterFormula(expr, result, formula.raw.map(reroot));
  }
  return result;
}

/** The parent of the first scope in `expr`. */
function outerScopeOf(expr: Expression): Scope | undefined {
  if (!isFunction(expr) || expr._numericStore !== undefined) return undefined;
  if (expr.localScope) return expr.localScope.parent ?? undefined;
  for (const op of expr.ops) {
    const scope = outerScopeOf(op);
    if (scope) return scope;
  }
  return undefined;
}

/**
 * The locals of the `Block` `node`, or `[]` when `node` is not a canonical
 * `Block`: the names that its `Declare` statements declare.
 */
function blockLocalNames(node: Expression | undefined): readonly string[] {
  return [...blockLocals(node)];
}

/**
 * The locals of the `Block` `node` (`blockLocalNames`). The canonicalization
 * of the block declares the target of each `Declare` statement in the scope
 * of the block before the statements (`canonicalBlock()`,
 * `library/control-structures.ts`), so the name denotes the local in the
 * whole block. A `Declare` of a tuple pattern declares each name of the
 * pattern.
 */
function blockLocals(node: Expression | undefined): ReadonlySet<string> {
  const result = new Set<string>();
  if (!isFunction(node, 'Block') || node.localScope === undefined)
    return result;
  for (const op of node.ops) {
    const s = isFunction(op, 'Typed') ? op.op1 : op;
    if (!isFunction(s, 'Declare')) continue;
    const target = s.op1;
    if (isSymbol(target)) result.add(target.symbol);
    else if (isFunction(target, 'Tuple'))
      for (const name of tuplePatternNames(target)) result.add(name);
  }
  return result;
}

/**
 * The call `app` of a name that holds the function `fn`, with the name
 * replaced by the function: `Apply(fn, ...ops)`, where `ops` are the
 * operands of `app` after a rewrite. It is canonical when `app` is.
 */
function applyFunctionValue(
  fn: Expression,
  app: Expression,
  ops: ReadonlyArray<Expression>
): Expression {
  return fn.engine.function('Apply', [fn, ...ops], {
    form: app.isCanonical ? 'canonical' : 'raw',
  });
}

/**
 * Thrown by an application of a user-function literal that is re-entered —
 * an application of the same literal is already on the evaluation stack —
 * with an argument that contains a free symbol, when its value contains a
 * free symbol too and is not one of its arguments or a part of one, or when
 * its body reaches the recursion limit. Caught by the outermost application
 * of that literal (`guardSymbolicRecursion`), or, in a mutual recursion, of
 * the literal that `symbolicRecursionTarget()` gives, which then declines, so
 * the whole application stays inert.
 *
 * A recursive definition is not unrolled symbolically: `R(i,x,y) :=
 * R(i-1,x,y) + 0.5·S(x,y,R(i-1,x,y))` with `x`, `y` free answers `R(3, x, y)`,
 * not a closed form. The closed form's size is inherent in such a definition
 * (each level embeds the previous one as many times as the body mentions it),
 * and entering the body once while leaving the inner self-calls inert would
 * answer neither a closed form nor a clean decline. The test is on the value
 * of the re-entered application, not on its arguments alone: a recursion
 * that passes a free symbol on but whose values hold none (`h(n, s) = if n =
 * 0 then 1 else h(n - 1, s)` with `h(1, p)`, or a count of the elements of
 * a list of names) is unrolled, and gives a value. A value that is one of the
 * arguments of the re-entered application, or a part of one
 * (`isPartOfArgument()`), does not grow from level to level, so it is
 * accepted too: `j(F, n) = if n = 0 then F else j(F, n - 1)` with `j(a, 1)`
 * gives `a`. So `R(8, x, y)` descends to its base case, and declines one
 * level above it, where the value is larger than the arguments.
 *
 * Any value is accepted when the re-entered application walks down an
 * argument: it receives a proper part of the argument of its caller at the
 * same position (`walksDownArgument()`). Such a recursion ends: a
 * differentiator whose rule for `sin(w)` is `cos(w) * d(w, v)` gives the
 * derivative of `sin(sin(x))`.
 *
 * A recursion that branches and carries a free symbol (`fib(n, s)`) runs each
 * different application once: the outermost application shares the values of
 * the equal ones (`SharedCalls`). Ground
 * arguments — numbers, strings, booleans, constants with a value, collections
 * and dictionaries of those, closed function literals — never throw here: a
 * recursive scanner over a literal list, or a string-building recursion,
 * recurses as before, and the pure-application memo makes the number-literal
 * route linear. The check is dynamic rather than a scan of the body for its
 * own name, so mutual recursion (`f` → `g` → `f`) is caught the same way.
 *
 * The variable of a call of a function with a `bind` parameter
 * (`ApplyOptions.boundVariables`) is not a free symbol in this test, in the
 * arguments or in the value: it is the variable of the formula that the call
 * receives, and the held arguments, which are substituted in the body, are
 * not tested either. With
 * `hold h(e, bind v, p, n) = if n > 0 { h(e, v, D(e, v), n - 1) } else { p }`,
 * `h(w^2, w, 0, 2)` gives `2w`. Another free symbol in an argument is tested
 * as above.
 *
 * Two boundaries. A `hold`/`bind` operator that gives its recursive call
 * another held argument is applied through a literal of a different structure
 * at each level (`invokeWithBoundVariables`), which the per-literal count
 * never sees twice, so such a recursion is not declined here — the recursion
 * limit (`ce.recursionLimit`) still ends it. And a `catch` between the re-entry
 * and the outermost application that does not let the signal through
 * (`rules.ts` treats any exception as "this rule failed") ends the recursion
 * at that point with a locally degraded answer rather than the clean
 * decline; the `canonical`-handler catches in `box.ts` let it through.
 *
 * Not an `Error`: it is control flow, and it must not be mistaken for a
 * failed evaluation by a handler that reports exceptions. Recognized by
 * `name`, never `instanceof`, across plugin-bundle boundaries.
 */
class SymbolicRecursion {
  readonly name = 'SymbolicRecursion';
  /** The structural hash of the literal whose application is abandoned. */
  constructor(readonly literal: number) {}
}

/**
 * Applications of each literal currently on the evaluation stack, keyed by
 * the literal's structural hash rather than its identity: a literal with a
 * function-typed parameter is rebuilt on every application (its inferred
 * type changes), so the object the outer and the inner application see is
 * not the same one, while its structure is. Entries are removed when the
 * outermost application exits, so the map never grows.
 */
const activeApplications = new Map<number, number>();

/**
 * Leave one application of the literal whose structural hash is `key` out
 * of `activeApplications`, and give the function that puts it back. A held
 * argument is evaluated so (`readHeldArgument()`): an application in it is
 * an application of the caller. With no running application of the literal
 * (an awaited application counts itself for its synchronous part only),
 * nothing changes. The call frame of the application is left out of
 * `insideAwaitedApplication()` by the read itself, on its context stack
 * (`suspendedFramesOf()`).
 */
function suspendApplicationCount(key: number): () => void {
  const count = activeApplications.get(key);
  if (count === undefined) return () => {};
  if (count <= 1) activeApplications.delete(key);
  else activeApplications.set(key, count - 1);
  return () => activeApplications.set(key, count);
}

/**
 * The number of applications that a `SymbolicRecursion` declined. Whether an
 * application declines depends on the applications that are running around it,
 * so a value computed while this number changed is not shared
 * (`SharedCalls`).
 */
let symbolicRecursionDeclines = 0;

/**
 * The literal of each call frame of a user-function
 * application, and the call frames of the applications that are re-entrant
 * with a free symbol in an argument. `symbolicRecursionTarget()` reads them.
 */
const callFrameLiterals = new WeakMap<Scope, Expression>();
const symbolicReentryFrames = new WeakSet<Scope>();

/**
 * The arguments of a user-function application, and those of the application
 * of the same literal that makes it, when `walksDownArgument()` can need them.
 */
interface FrameArguments {
  readonly args: ReadonlyArray<Expression>;
  readonly caller: FrameArguments | undefined;
}

/**
 * The arguments of the user-function application of each call frame, when one
 * of them can have a part (`isProperPart()`). `callerArguments()` reads them.
 */
const callFrameArguments = new WeakMap<Scope, FrameArguments>();

/**
 * The call frame of the innermost running application of the literal whose
 * structural hash is `literal`, in the evaluation contexts `contexts`: for a
 * recursive application, the one that makes it, directly or through other
 * functions. The frame of a hold application whose held argument is being
 * read is not one (`suspendedFramesOf()`).
 */
function callerFrame(
  literal: number,
  contexts: ReadonlyArray<{ lexicalScope: Scope; name?: string }>
): Scope | undefined {
  const suspended = suspendedFramesOf(contexts);
  for (let i = contexts.length - 1; i >= 0; i -= 1) {
    const { lexicalScope, name } = contexts[i];
    if (
      name === 'call' &&
      callFrameLiterals.get(lexicalScope)?.hash === literal &&
      suspended?.has(lexicalScope) !== true
    )
      return lexicalScope;
  }
  return undefined;
}

/**
 * The values of the recursive applications of a function literal, during one
 * outermost application of it. A body that makes the same call to itself
 * twice, such as `r(rest(l), x) + g(r(rest(l), x))`, then runs once for each
 * different call, not twice as often at each level.
 *
 * The application memo (`IComputeEngine._applicationMemo`) keeps values for
 * the life of the engine, for arguments that are numbers and a body that is
 * pure. This one serves the other recursive applications: the arguments can be
 * lists and expressions with symbols that have no value
 * (`isShareableArgument()`), and the body can call functions with no
 * definition (`isPureBesideUndefinedCalls()`). The record is valid under the
 * same conditions as a record of the application memo.
 *
 * The first recursive application makes the record and puts it on the call
 * frame of its caller; each recursive application puts it on its own call
 * frame. The end of the application removes it from the frame.
 */
interface SharedCalls {
  worldVersion: number;
  objectStoreEpoch: number;
  /** `undefined` when the applications of the literal are not shared: its
   * body is not pure, or its dependencies cannot be recorded. */
  deps: MemoDeps | undefined;
  /** The applications, by the hash of their arguments. */
  results: Map<number, SharedCall[]>;
  count: number;
}

interface SharedCall {
  /** The conditions of the evaluation, other than the arguments. */
  readonly request: string;
  readonly args: ReadonlyArray<Expression>;
  readonly value: Expression;
}

const callFrameSharedCalls = new WeakMap<Scope, SharedCalls>();

/** Record in `shared` the state that the values of the applications of
 * `literal` depend on, and drop the values computed in another state. */
function resetSharedCalls(shared: SharedCalls, literal: Expression): void {
  const ce = literal.engine;
  shared.worldVersion = ce._worldVersion;
  shared.objectStoreEpoch = ce._objectStoreEpoch;
  shared.deps =
    isFunction(literal) && isPureBesideUndefinedCalls(literal.op1)
      ? snapshotMemoDeps(literal, {
          dictionaryValues: true,
          rawStatements: true,
        })
      : undefined;
  shared.results.clear();
  shared.count = 0;
}

/** Can the values of the applications of `literal` be read from `shared` and
 * added to it now? Drops the values that are no longer valid. */
function refreshSharedCalls(shared: SharedCalls, literal: Expression): boolean {
  const ce = literal.engine;
  if (
    shared.worldVersion !== ce._worldVersion ||
    shared.objectStoreEpoch !== ce._objectStoreEpoch ||
    (shared.deps !== undefined && !memoDepsStillValid(literal, shared.deps))
  )
    resetSharedCalls(shared, literal);
  return shared.deps !== undefined;
}

/**
 * The record of the shared applications of `literal` for a recursive
 * application that the application with the call frame `caller` makes.
 * `undefined` when the caller applies another literal with the same structure,
 * which can read other variables.
 */
function sharedCallsFrom(
  caller: Scope,
  literal: Expression
): SharedCalls | undefined {
  if (callFrameLiterals.get(caller) !== literal) return undefined;
  let shared = callFrameSharedCalls.get(caller);
  if (shared === undefined) {
    shared = {
      worldVersion: -1,
      objectStoreEpoch: -1,
      deps: undefined,
      results: new Map(),
      count: 0,
    };
    callFrameSharedCalls.set(caller, shared);
  }
  return shared;
}

/**
 * Does `arg` have the same value each time it is an argument during one
 * outermost application? It is data, or an expression whose symbols are
 * constants, library functions or names with no value. A function literal, a
 * scoped expression, a call of a user function and a symbol with a value can
 * read a variable that changes from one application to the next. An object is
 * mutable. A dictionary is not shared, because `sameArguments()` does not see
 * the order of its entries, which `keys()` gives.
 *
 * The caller tests the effects of the argument: the body evaluates an argument
 * of a `hold` parameter at each read, and `random()` has another value then.
 */
function isShareableArgument(
  arg: Expression,
  visited: Set<Expression> = new Set()
): boolean {
  if (isNumber(arg) || isString(arg)) return true;
  if (isObjectOrArray(arg)) return false;
  if (visited.has(arg)) return true;
  visited.add(arg);
  const visit = (e: Expression) => isShareableArgument(e, visited);
  const appliesUserFunction = (e: Expression) => {
    const def = e.operatorDefinition as
      | { _lambdaLiteral?: Expression; _multiClauseFunction?: object }
      | undefined;
    return (
      def?._lambdaLiteral !== undefined ||
      def?._multiClauseFunction !== undefined
    );
  };
  if (isSymbol(arg)) {
    const def = arg.valueDefinition;
    if (def?.isConstant) return !isActivatedDefinition(def);
    return arg.value === undefined && !appliesUserFunction(arg);
  }
  if (!isFunction(arg)) return false;
  if (arg._isLiteralData()) return true;
  return (
    arg.localScope === undefined &&
    arg.operator !== 'Function' &&
    arg.valueDefinition?.value === undefined &&
    lazyViewActivationOf(arg) === undefined &&
    !appliesUserFunction(arg) &&
    arg.ops.every(visit)
  );
}

/**
 * Are `a` and `b` the same arguments? `isSame()` alone is not enough: the
 * exact `1/2` and the float `0.5` are the same number, but not the same
 * argument. The digest alone is not either: it reads a symbol by its name.
 *
 * A slice is compared as it is, not as the list of its elements: a body can
 * tell `Rest([1, 2])` from `[2]` (`head(u)`, or a pattern).
 */
function sameArguments(
  a: ReadonlyArray<Expression>,
  b: ReadonlyArray<Expression>
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (x, i) => x === b[i] || (x.digest === b[i].digest && x.isSame(b[i]))
    )
  );
}

function argumentsHash(args: ReadonlyArray<Expression>): number {
  return args.reduce((h, arg) => (Math.imul(h, 31) + arg.hash) | 0, 0);
}

function readSharedCall(
  shared: SharedCalls,
  request: string,
  args: ReadonlyArray<Expression>
): Expression | undefined {
  return shared.results
    .get(argumentsHash(args))
    ?.find((call) => call.request === request && sameArguments(call.args, args))
    ?.value;
}

function storeSharedCall(shared: SharedCalls, call: SharedCall): void {
  if (shared.count >= MAX_APPLICATION_MEMO_RESULTS) {
    shared.results.clear();
    shared.count = 0;
  }
  const hash = argumentsHash(call.args);
  const sameHash = shared.results.get(hash);
  if (sameHash === undefined) shared.results.set(hash, [call]);
  else sameHash.push(call);
  shared.count += 1;
}

/**
 * The structural hash of the literal whose outermost application declines
 * when an application of the literal `literal`, whose enclosing evaluation
 * contexts are `contexts`, gives a `SymbolicRecursion`: of `literal` and the
 * literals whose recursion overlaps it (a re-entrant application with a free
 * symbol in an argument inside the recursion of `literal`, and an outermost
 * application outside it), the one whose outermost application is the
 * outermost. In a mutual recursion `g` → `h` → `g` → `h`, the deepest
 * re-entry can be one of `h`, and the outermost application of `g` declines,
 * not the application of `h` in its body, which would give `x + h(3, x)`
 * for `g(4, x)`. The contexts of an application are the same on the
 * synchronous and the asynchronous route (`awaitBodyStatements`).
 */
function symbolicRecursionTarget(
  literal: number,
  contexts: ReadonlyArray<{ lexicalScope: Scope; name?: string }>
): number {
  // Only a `call` context is the frame of a running application: another
  // context can hold the frame of an application that has ended (the
  // activation of a lazy view, `inLazyViewContext()`), whose guard no
  // longer runs. A literal with no running application is never a target.
  const literals = contexts.map((c) => {
    if (c.name !== 'call') return undefined;
    const k = callFrameLiterals.get(c.lexicalScope)?.hash;
    if (k === undefined) return undefined;
    return (activeApplications.get(k) ?? 0) > 0 ||
      awaitedApplicationCount.has(k)
      ? k
      : undefined;
  });
  let target = literal;
  let start = literals.indexOf(literal);
  if (start < 0) return literal;
  // Extend the recursion of `target` (its frames from its outermost one) to
  // the recursion of each literal that has a re-entrant frame with a free
  // symbol in it and an outermost frame before it, until none is left. A
  // recursion that only encloses the one of `target` is independent: `h(1,
  // p)` with `h(n, s) = if n = 0 then length([r(1, s)]) else h(n - 1, s)`
  // gives `1` when `r(1, p)` declines alone.
  for (let j = start + 1; j < literals.length; j += 1) {
    const k = literals[j];
    if (k === undefined || !symbolicReentryFrames.has(contexts[j].lexicalScope))
      continue;
    const outermost = literals.indexOf(k);
    if (outermost < start) {
      target = k;
      start = outermost;
      j = start;
    }
  }
  return target;
}

/** Is `e` the error of the recursion limit, or a stack overflow, which
 * `wrapRecursion()` turns into that error? */
function isRecursionLimit(e: unknown): boolean {
  return (
    (e instanceof CancellationError &&
      e.cause === 'recursion-depth-exceeded') ||
    isStackOverflow(e)
  );
}

/**
 * The applications of a constructor function whose declared result is its
 * own type (`function P(r: real) -> P { (r, 2 * r) }`) that are running: the
 * result marker of the literal, the structural hash of the literal, and the
 * depth of the application in `activeApplications`.
 *
 * The body of such a function computes the payload, not a value of the type,
 * and the constructor checks the payload against the definition and tags it
 * (`installConstructorFunction()`). So, in that application, the result
 * check of the marker (the `Typed` handler) does not apply: a tuple payload
 * is never a value of the nominal type. The exemption is for that
 * application only, at its depth: the same literal can also be the value of
 * an ordinary function, whose result check applies, also in a call that the
 * body of the constructor makes.
 */
const payloadApplications: {
  marker: Expression;
  hash: number;
  depth: number;
}[] = [];

/** Apply `literal` with `f`, as the constructor function of a type whose
 * declared result is that type: `marker`, the result marker of the literal,
 * gives the payload in this application (`isPayloadMarkerOfApplication()`).
 * With no marker, `f` runs as it is. */
export function applyAsConstructorPayload<T>(
  literal: Expression,
  marker: Expression | undefined,
  f: () => T
): T {
  if (marker === undefined) return f();
  const hash = literal.hash;
  payloadApplications.push({
    marker,
    hash,
    depth: (activeApplications.get(hash) ?? 0) + 1,
  });
  try {
    return f();
  } finally {
    payloadApplications.pop();
  }
}

/** True when `marker`, the `Typed` result marker of a function literal, is
 * evaluated in an application that `applyAsConstructorPayload()` started,
 * and not in another application of the same literal nested in it. */
export function isPayloadMarkerOfApplication(marker: Expression): boolean {
  return payloadApplications.some(
    (x) =>
      x.marker === marker && (activeApplications.get(x.hash) ?? 0) === x.depth
  );
}

/**
 * The call frames of the applications whose statements are awaited
 * (`ApplyOptions.awaitStatements`) and have not ended, each with the
 * structural hash of its literal, and the number of such applications for
 * each hash.
 *
 * `activeApplications` counts an awaited application for its synchronous
 * part only (see `guardSymbolicRecursion`), so it does not see a recursive
 * application that the body of an awaited application starts in a later
 * time slice. That application runs on a copy of the context stack of its
 * caller, which holds the frame of each enclosing application. An
 * application is thus inside an awaited application of its own literal when
 * one of the frames of its context stack is in this map with the same hash
 * (`insideAwaitedApplication()`). A concurrent evaluation has its own
 * context stack, which does not hold these frames, so it does not see them.
 * The count only makes the test cheap when no awaited application of the
 * literal is in flight.
 */
const awaitedFrames = new WeakMap<Scope, number>();
const awaitedApplicationCount = new Map<number, number>();

/** Is one of the frames of `contexts` the call frame of an application of
 * the literal with the structural hash `literal` whose statements are
 * awaited (`awaitedFrames`)? The frame of a hold application whose held
 * argument the evaluation on `contexts` reads is not counted
 * (`suspendedFramesOf()`). */
function insideAwaitedApplication(
  literal: number,
  contexts: ReadonlyArray<{ lexicalScope: Scope }>
): boolean {
  if (!awaitedApplicationCount.has(literal)) return false;
  const suspended = suspendedFramesOf(contexts);
  return contexts.some(
    (c) =>
      awaitedFrames.get(c.lexicalScope) === literal &&
      suspended?.has(c.lexicalScope) !== true
  );
}

/** An application of a literal whose statements are awaited
 * (`ApplyOptions.awaitStatements`): its call frame, and a promise that is
 * settled when the application ends. */
type AsyncApplication = {
  frame: Scope;
  done: Promise<void>;
  finish: () => void;
};

/**
 * For each body scope, the applications of its literal whose statements are
 * awaited and have not ended, the most recent last.
 *
 * The applications of one body scope with awaited statements end in the
 * reverse order of their start. The application of a recursive call in the
 * body starts in the call frame of the most recent application and ends
 * before it: it can be suspended too. Another application (from a
 * concurrent evaluation, or from a call that the body starts without
 * waiting for the result, such as the elements of a broadcast) waits until
 * the most recent application ends (`blockingAsyncApplication()`), and is
 * then awaited too: with `h(n) = AsyncOnly(n)`, two overlapping
 * `h(1).evaluateAsync()` and `h(2).evaluateAsync()` both evaluate
 * `AsyncOnly`.
 *
 * The scope object is the key, not the structural hash of the literal: an
 * identical literal on another engine, or a second definition with the same
 * text on this one, has its own body scope and does not wait.
 */
const asyncInFlight = new WeakMap<object, AsyncApplication[]>();

/**
 * The most recent application of the literal whose body scope is
 * `bodyScope` with awaited statements, when an application that starts with
 * the evaluation contexts `contexts` must wait until it ends: it is not one
 * of the call frames of `contexts`. `undefined` when the application can
 * start now.
 */
function blockingAsyncApplication(
  bodyScope: Scope,
  contexts: ReadonlyArray<{ lexicalScope: Scope }>
): AsyncApplication | undefined {
  const inFlight = asyncInFlight.get(bodyScope);
  const last = inFlight?.[inFlight.length - 1];
  if (last === undefined) return undefined;
  return contexts.some((c) => c.lexicalScope === last.frame) ? undefined : last;
}

/**
 * On the asynchronous route (`ApplyOptions.awaitStatements`), an application
 * of the literal whose body scope is `bodyScope` that a suspended application
 * of the same literal blocks (`blockingAsyncApplication()`) waits until each
 * blocking application ends, and then starts again with `restart`. The answer
 * is a `Promise` of the value of `restart`, or `undefined` when no
 * application blocks this one and it can start now. An abort of
 * `options.signal` during the wait rejects the `Promise` with a
 * `CancellationError`.
 */
function afterBlockingApplications(
  ce: ComputeEngine,
  bodyScope: Scope,
  options: ApplyOptions,
  restart: () => Expression | undefined
): Expression | undefined {
  const {
    signal,
    _effects: effects,
    _contextStack: stack,
    _precisionWindow: precision,
  } = options;
  const contexts = stack ?? ce._evalContextStack;
  let blocking = blockingAsyncApplication(bodyScope, contexts);
  if (blocking === undefined) return undefined;
  const aborted = () => new CancellationError({ cause: signal!.reason });
  return (async () => {
    while (blocking !== undefined) {
      if (signal?.aborted) throw aborted();
      if (signal === undefined) await blocking.done;
      else {
        let onAbort: () => void = () => {};
        try {
          await Promise.race([
            blocking.done,
            new Promise<never>((_, reject) => {
              onAbort = () => reject(aborted());
              signal.addEventListener('abort', onAbort, { once: true });
            }),
          ]);
        } finally {
          signal.removeEventListener('abort', onAbort);
        }
      }
      blocking = blockingAsyncApplication(bodyScope, contexts);
    }
    return runWithEvaluationEffects(ce, effects!, restart, stack, precision);
    // The lambda is typed synchronous: a `Promise` comes back only for the
    // caller that set `awaitStatements`.
  })() as unknown as Expression;
}

/**
 * Run the statements of the body `body` of the literal `literal` in the call
 * frame `frame` on the asynchronous route (`ApplyOptions.awaitStatements`),
 * with each statement awaited (`evaluateStatementsAsync`), and answer the
 * value that `conclude` gives.
 *
 * The frame is already pushed on `stack`, the own copy of the context stack
 * of the application, which is the engine's stack on entry. Everything after
 * the first `await` runs with the registry of `options._effects` and with
 * `stack` in place of the engine's: other evaluations run in between. While
 * the statements run, the application is in flight (`asyncInFlight`) and its
 * frame is an awaited frame (`awaitedFrames`). `settle` reads the value of
 * the statements in the frame, `cleanup` pops the frame, and `conclude` runs
 * after.
 */
function awaitBodyStatements(
  ce: ComputeEngine,
  literal: Expression,
  body: Expression & FunctionInterface,
  frame: Scope,
  stack: ComputeEngine['_evalContextStack'],
  options: ApplyOptions,
  numericApproximation: true | undefined,
  settle: (statements: Expression) => void,
  cleanup: () => void,
  conclude: () => Expression
): Promise<Expression> {
  const { signal, _precisionWindow: precision } = options;
  const effects = options._effects!;
  const inContext = <T>(f: () => T): T =>
    runWithEvaluationEffects(ce, effects, f, stack, precision);
  const bodyScope = body.localScope!;
  let finish: () => void = () => {};
  const application: AsyncApplication = {
    frame,
    done: new Promise<void>((resolve) => (finish = resolve)),
    finish: () => finish(),
  };
  let applications = asyncInFlight.get(bodyScope);
  if (applications === undefined) {
    applications = [];
    asyncInFlight.set(bodyScope, applications);
  }
  applications.push(application);
  const key = literal.hash;
  awaitedFrames.set(frame, key);
  awaitedApplicationCount.set(key, (awaitedApplicationCount.get(key) ?? 0) + 1);
  return (async () => {
    try {
      try {
        const statements = await evaluateStatementsAsync(
          ce,
          body.ops,
          signal,
          effects,
          stack,
          numericApproximation,
          precision
        );
        inContext(() => settle(statements));
      } finally {
        inContext(cleanup);
      }
    } finally {
      const index = applications.lastIndexOf(application);
      if (index >= 0) applications.splice(index, 1);
      if (applications.length === 0) asyncInFlight.delete(bodyScope);
      awaitedFrames.delete(frame);
      const count = (awaitedApplicationCount.get(key) ?? 1) - 1;
      if (count > 0) awaitedApplicationCount.set(key, count);
      else awaitedApplicationCount.delete(key);
      application.finish();
    }
    return inContext(conclude);
  })();
}

/**
 * Does an evaluated argument contain a free symbol — a symbol occurrence,
 * not bound by a binder inside the argument, whose binding has no value? That
 * is the argument a recursive definition is not unrolled over.
 *
 * Deliberately not `expr.unknowns`: that resolves each name in the current
 * evaluation context, and inside the body of `R(i,x,y)` the caller's `x`
 * looks bound — to the frame's own parameter `x` — so every argument would
 * count as ground. A symbol node's `value` instead follows the binding the
 * node denotes (a foreign parameter activation is skipped;
 * `valueDefinitionInContext`, `binders.ts`); a constant without a stored
 * value (`True`) and the absence marker `Nothing` are values, not unknowns.
 * Names bound inside the argument
 * (a closed literal's parameters, a `Sum` index) are shadowed as the walk
 * descends, so a closed callback literal is ground; dictionary values are
 * walked like operands, since a dictionary is not a function node.
 */
function containsFreeSymbol(
  expr: Expression,
  shadowed?: ReadonlySet<string>,
  // Per-call memo of the answer for a function node under a given set of
  // shadowed names: an argument that shares its operands (the previous
  // result of the very function being applied, embedded once per mention of
  // the parameter) is walked once per node, not once per path — the same
  // hazard `rewriteWithBinders` guards against, and an evaluated argument is
  // exactly such a value.
  memo: Map<Expression, Map<string, boolean>> = new Map()
): boolean {
  if (isSymbol(expr)) {
    if (shadowed?.has(expr.symbol)) return false;
    // A constant (`True`, `False`, `π`) is a value whether or not it stores
    // one, and `Nothing` is the absence marker, not an unknown.
    if (expr.valueDefinition?.isConstant || expr.symbol === 'Nothing')
      return false;
    return expr.value === undefined;
  }
  if (!isFunction(expr) && !isDictionary(expr)) return false;
  // Written-out data (a list or tuple of numbers, strings and failed cells,
  // `_isLiteralData()`) holds no symbol. Its answer is decided once per node,
  // so a recursion that passes a long list to each call does not walk the
  // list again at each call.
  if (isFunction(expr) && expr._isLiteralData()) return false;
  // A dictionary and a function node are memoized alike: a shared dictionary
  // reached on several paths is walked once too.
  const key = shadowedKey(shadowed);
  const hit = memo.get(expr)?.get(key);
  if (hit !== undefined) return hit;
  let result: boolean;
  if (isDictionary(expr))
    result = expr.values.some((v) => containsFreeSymbol(v, shadowed, memo));
  else {
    // A bound name shadows the operands it is IN SCOPE in
    // (`boundVariableNamesInOperand`): an iterator clause's index does not
    // shadow an earlier clause's collection or guard, except in the
    // unordered clauses of `Sum` and `Product`.
    const binds = boundVariableNames(expr);
    // The clause ordering is read once per node, not once per operand.
    const binders =
      binds.length > 0 ? declaredBinders(expr, 'post') : undefined;
    result = expr.ops.some((op, i) => {
      const here =
        binders === undefined
          ? binds
          : boundVariableNamesInOperand(expr, i, binders);
      const inner =
        here.length > 0
          ? new Set(shadowed ? [...shadowed, ...here] : here)
          : shadowed;
      // The bounds of a `Limits` clause and the collection of an `Element`
      // clause are outside the scope of the clause's own index
      // (`ownIndexClause()`, `binding-sites.ts`).
      const own = ownIndexClauseAt(expr, i, binders);
      if (own !== undefined)
        return someOwnIndexClause(op, own, shadowed, inner, (o, s) =>
          containsFreeSymbol(o, s, memo)
        );
      return containsFreeSymbol(op, inner, memo);
    });
  }
  let byShadowing = memo.get(expr);
  if (byShadowing === undefined) {
    byShadowing = new Map();
    memo.set(expr, byShadowing);
  }
  byShadowing.set(key, result);
  return result;
}

/**
 * Is `value` one of the arguments `args` of an application, or a part of one:
 * an operand or a dictionary value, at any depth? The comparison is
 * structural (`isSame()`), so a symbol that a binder of the argument binds is
 * not the free symbol of the same name.
 *
 * An argument of a `hold` parameter is compared as written, because a second
 * evaluation would repeat its effects: the value `2x` is not a part of the
 * held argument `x + x`.
 *
 * With `byName`, symbols are compared by name (`sameSyntactic()`). Each call of
 * a function with a `bind` parameter binds its variable again, so the value
 * that an inner call gives and the argument can hold two bindings of one
 * variable.
 *
 * Two expressions that are `isSame()` have the same hash, and a node keeps
 * its hash, so only a node with the hash of `value` is compared. A node that
 * the arguments share is visited once.
 */
function isPartOfArgument(
  value: Expression,
  args: ReadonlyArray<Expression>,
  byName: boolean
): boolean {
  const hash = value.hash;
  const visited = new Set<Expression>();
  const pending = [...args];
  while (pending.length > 0) {
    const part = pending.pop()!;
    if (
      part.hash === hash &&
      (byName ? sameSyntactic(part, value) : part.isSame(value))
    )
      return true;
    const isDict = isDictionary(part);
    // Written-out data holds no symbol (see `containsFreeSymbol()`), and
    // `value` holds one.
    if (!isDict && (!isFunction(part) || part._isLiteralData())) continue;
    if (visited.has(part)) continue;
    visited.add(part);
    for (const x of isDict ? part.values : part.ops) pending.push(x);
  }
  return false;
}

/**
 * Is `value` a proper part of `whole`: an operand or a dictionary value at
 * any depth, or some of the operands of `whole` or of a part of it?
 *
 * Some of the operands are what a rest pattern or a slice gives:
 * - a function node with the operator of the part and fewer operands: `b + c`
 *   of `a + b + c`, or `[b, c]` of `[a, b, c]`;
 * - a list of operands of a part that is not a list: `[a, b]` (`tail(u)`) of
 *   `a + b`.
 *
 * The relation has no infinite descending chain: each step gives fewer
 * nodes, or changes an application into the list of its operands, and
 * nothing changes a list back. Only the size of the parts matters for this,
 * so symbols and call heads are compared by name (`sameSyntactic()`): a call
 * of a function with no definition can have another binding in the value of a
 * pattern variable than in the expression it is a part of.
 */
function isProperPart(value: Expression, whole: Expression): boolean {
  const hash = value.hash;
  const visited = new Set<Expression>();
  const pending: Expression[] = [whole];
  while (pending.length > 0) {
    const part = pending.pop()!;
    if (visited.has(part)) continue;
    visited.add(part);
    if (part !== whole && part.hash === hash && sameSyntactic(part, value))
      return true;
    if (isDictionary(part)) {
      for (const x of part.values) pending.push(x);
      continue;
    }
    if (!isFunction(part)) continue;
    if (
      isFunction(value) &&
      (part.operator === value.operator
        ? value.nops < part.nops
        : value.operator === 'List') &&
      hasOperands(part, value.ops)
    )
      return true;
    for (const x of part.ops) pending.push(x);
  }
  return false;
}

/**
 * The list of the elements of `expr` when `expr` is a slice (`Rest`, `Most`,
 * `Take`, `Drop` or `Slice`) of a written-out list, or a slice of such a
 * slice, and `expr` otherwise. The value of `rest(xs)` as an argument is the
 * application `Rest(xs)`, which holds the whole list: read by its operands, it
 * would be larger than `xs`.
 *
 * Nothing is evaluated, because `expr` can be an argument of a `hold`
 * parameter that the body never reads: a slice whose bound is not a written
 * integer, or whose list has a spread element, is given back as it is.
 */
function sliceAsList(expr: Expression): Expression {
  if (isFunction(expr, 'List')) return expr;
  const window = sliceWindow(expr);
  if (window === undefined) return expr;
  const { xs, from, to } = window;
  return expr.engine._fn('List', xs.slice(from, to));
}

/**
 * The elements of the list or the slice `expr` (`sliceAsList()`): those of the
 * written-out list `xs` from the index `from` to the index `to`, excluded. The
 * lists between a slice of a slice and `xs` are not made: a walk with
 * `rest(xs)` has a slice as deep as the walk at each level.
 */
function sliceWindow(
  expr: Expression
): { xs: ReadonlyArray<Expression>; from: number; to: number } | undefined {
  if (!isFunction(expr)) return undefined;
  const { operator } = expr;
  if (operator === 'List')
    return expr.ops.some((x) => isFunction(x, 'Spread'))
      ? undefined
      : { xs: expr.ops, from: 0, to: expr.nops };
  if (expr.nops === 0) return undefined;
  if (!['Rest', 'Most', 'Take', 'Drop', 'Slice'].includes(operator))
    return undefined;
  if (!isLibraryOperator(expr, operator)) return undefined;
  const list = sliceWindow(expr.op1);
  if (list === undefined) return undefined;
  // `Slice(xs, 2..3)` is `Slice(xs, 2, 3)`. The value of `2..3` is
  // `Range(2, 3, 1)`, with its step.
  const span = operator === 'Slice' && expr.nops === 2 ? expr.op2 : undefined;
  const written =
    span !== undefined &&
    isFunction(span, 'Range') &&
    (span.nops === 2 || (span.nops === 3 && span.op3.isSame(1))) &&
    isLibraryOperator(span, 'Range')
      ? span.ops.slice(0, 2)
      : expr.ops.slice(1);
  const bounds = written.map((x) => (isNumber(x) ? x.re : NaN));
  if (!bounds.every((k) => Number.isInteger(k))) return undefined;

  const n = list.to - list.from;
  let start = 0;
  let end = n;
  if (operator === 'Rest') start = 1;
  else if (operator === 'Most') end = Math.max(n - 1, 0);
  else if (operator === 'Slice') {
    if (bounds.length !== 2) return undefined;
    // The bounds are 1-based and inclusive, and a negative one counts from
    // the end.
    const [first, last] = bounds.map((k) => (k < 0 ? n + 1 + k : k));
    start = Math.max(first - 1, 0);
    end = Math.max(last, 0);
  } else {
    if (bounds.length !== 1) return undefined;
    // A negative count takes or drops from the end.
    const [k] = bounds;
    const m = Math.min(Math.abs(k), n);
    if (operator === 'Take') [start, end] = k >= 0 ? [0, m] : [n - m, n];
    else [start, end] = k >= 0 ? [m, n] : [0, n - m];
  }
  // The bounds are clamped as `Array.prototype.slice()` clamps them.
  end = Math.min(end, n);
  start = Math.min(start, end);
  return { xs: list.xs, from: list.from + start, to: list.from + end };
}

/** Are the expressions `xs` operands of `expr`, in any order? An expression
 * that occurs twice in `xs` must be two operands. */
function hasOperands(
  expr: Expression & FunctionInterface,
  xs: ReadonlyArray<Expression>
): boolean {
  if (xs.length > expr.nops) return false;
  const available = new Map<number, Expression[]>();
  for (const op of expr.ops) {
    const sameHash = available.get(op.hash);
    if (sameHash === undefined) available.set(op.hash, [op]);
    else sameHash.push(op);
  }
  return xs.every((x) => {
    const sameHash = available.get(x.hash);
    const i = sameHash?.findIndex((op) => sameSyntactic(op, x)) ?? -1;
    if (i < 0) return false;
    sameHash!.splice(i, 1);
    return true;
  });
}

/**
 * Does an application with the arguments `args` walk down an argument of
 * `caller`, the arguments of the application of the same literal that
 * makes it: is one of its arguments a proper part (`isProperPart()`) of the
 * argument of the caller at the same position?
 *
 * A recursion where one position gives a proper part at each call ends, and
 * the size of the first argument at that position bounds its depth. Its value
 * can still be large: a body that makes the same recursive call twice, such as
 * `r(rest(l), x) + sin(r(rest(l), x))`, doubles its written form at each level.
 * The two values are one shared expression, and the call runs once
 * (`SharedCalls`).
 *
 * The arguments are compared as lists (`sliceAsList()`), and also as they are:
 * an operand of a held `Rest([p, q])` is `[p, q]`, which is not a part of
 * `[q]`. The two comparisons together could go round for ever, from `[p, q]` to
 * `Rest([p, q])` and back. So an argument compared as it is must be a proper
 * part of the argument of every caller in the chain, not of the nearest one
 * only: each such step gives fewer nodes than all the steps before it. The
 * chain stops at an application whose arguments hold no free symbol, which is
 * never declined.
 *
 * A part of the argument at another position is not enough: with
 * `f(a, b) = f(part of b, b)`, each call has a part of an argument of its
 * caller, and the recursion has no end. A recursion where the position changes
 * from call to call can have no end either; it declines at the recursion
 * limit.
 */
function walksDownArgument(
  args: ReadonlyArray<Expression>,
  caller: FrameArguments | undefined
): boolean {
  if (caller === undefined) return false;
  return args.some((arg, i) => {
    const callerArg = caller.args[i];
    // An argument passed on unchanged is not a proper part of itself.
    if (callerArg === undefined || arg === callerArg) return false;
    const list = sliceAsList(arg);
    const callerList = sliceAsList(callerArg);
    if (isProperPart(list, callerList)) return true;
    if (list === arg && callerList === callerArg) return false;
    for (let c: FrameArguments | undefined = caller; c; c = c.caller)
      if (c.args[i] === undefined || !isProperPart(arg, c.args[i]))
        return false;
    return true;
  });
}

/**
 * Count the applications of `literal` on the stack around `fn`, and turn a
 * `SymbolicRecursion` raised for it inside the OUTERMOST application into a
 * decline (`undefined` — the application stays inert). See
 * `SymbolicRecursion`.
 */
function guardSymbolicRecursion(
  literal: Expression,
  fn: (
    params: ReadonlyArray<Expression>,
    options?: ApplyOptions
  ) => Expression | undefined
): (
  params: ReadonlyArray<Expression>,
  options?: ApplyOptions
) => Expression | undefined {
  const key = literal.hash;
  return (params, options) => {
    const depth = activeApplications.get(key) ?? 0;
    // An application inside an awaited application of the same literal
    // (`awaitedFrames`) is not the outermost one, whatever the count of
    // `activeApplications` is: the outermost application is the awaited
    // one, and it declines.
    const enclosed = insideAwaitedApplication(
      key,
      options?._contextStack ?? literal.engine._evalContextStack
    );
    activeApplications.set(key, depth + 1);
    try {
      // An application that answers a `Promise` (`awaitStatements`) is
      // counted for its synchronous part only: a count held while it is
      // suspended would make a concurrent application with a free symbol
      // in an argument (`f(y)` on this engine, or on another engine with an
      // identical literal, since the map is keyed by hash) throw instead of
      // staying inert. The applications its body makes in later time slices
      // find its frame on their context stack (`insideAwaitedApplication`).
      // A `SymbolicRecursion` that one of them raises rejects the `Promise`
      // of this application, and the outermost application declines.
      const result = fn(params, options);
      if (!enclosed && isThenable(result))
        return (result as unknown as Promise<Expression | undefined>).catch(
          (e: unknown) => {
            if (e instanceof SymbolicRecursion && e.literal === key) {
              symbolicRecursionDeclines += 1;
              return undefined;
            }
            throw e;
          }
        ) as unknown as Expression;
      return result;
    } catch (e) {
      if (
        e instanceof SymbolicRecursion &&
        e.literal === key &&
        depth === 0 &&
        !enclosed
      ) {
        symbolicRecursionDeclines += 1;
        return undefined;
      }
      throw e;
    } finally {
      if (depth === 0) activeApplications.delete(key);
      else activeApplications.set(key, depth);
    }
  };
}

/**
 * Thrown by the substitution of the parameter values into the result of an
 * application (`bindingKeyedSubs`) when it cannot decide, before the result
 * runs, how to substitute the values correctly: how to rename a binder of
 * the result so that the binder does not capture a name of a value, or how
 * to keep a parameter that the result writes. Caught by
 * `declineUnavoidableCapture` around the application, which then declines:
 * the application stays inert and gives no value, as for a
 * `SymbolicRecursion`. A wrong value, or an error for the user, is never the
 * answer. The cases are listed in the doc comments of `bindingKeyedSubs`,
 * `captureAvoidingBinderVisitor` and `renameBoundVariables`.
 *
 * The substitution runs after the body of the application, so a decline
 * does not undo what the body did: an assignment of the body to a symbol of
 * an enclosing scope stays done. Each evaluation of the inert application
 * runs the body again, and does it again.
 *
 * Not an `Error`: it is control flow, like `SymbolicRecursion`.
 */
class UnavoidableCapture {
  readonly name = 'UnavoidableCapture';
}

/**
 * The application `fn`, with an `UnavoidableCapture` that it raises turned
 * into a decline (`undefined`: the application stays inert). The signal is
 * caught by the application that raised it: an application in the body of
 * another one has its own wrapper, so only that inner application declines.
 * An application that answers a `Promise` (`awaitStatements`) declines when
 * the `Promise` is rejected with the signal.
 */
function declineUnavoidableCapture(
  fn: (
    params: ReadonlyArray<Expression>,
    options?: ApplyOptions
  ) => Expression | undefined
): (
  params: ReadonlyArray<Expression>,
  options?: ApplyOptions
) => Expression | undefined {
  return (params, options) => {
    try {
      const result = fn(params, options);
      if (isThenable(result))
        return (result as unknown as Promise<Expression | undefined>).catch(
          (e: unknown) => {
            if (e instanceof UnavoidableCapture) return undefined;
            throw e;
          }
        ) as unknown as Expression;
      return result;
    } catch (e) {
      if (e instanceof UnavoidableCapture) return undefined;
      throw e;
    }
  };
}

/**
 * Wrap a lambda so each invocation is counted against `recursionLimit`: a
 * runaway user-function recursion (`f(x) := … f(x-1) …` with no reachable base
 * case) throws a `CancellationError` (`cause: 'recursion-depth-exceeded'`)
 * instead of overflowing the native JS call stack with a `RangeError`.
 *
 * Each level of a recursion uses several kilobytes of the JavaScript stack
 * (about 4 KB for `f(n) := n f(n-1)`), and the size of the stack depends on
 * the host. The JavaScript stack can thus be full before the depth reaches
 * the limit: with a stack of about 1 MB (the Node default), `f(2)` used to
 * overflow at a depth of about 230, below the default limit of 256. Two
 * mechanisms give the same `CancellationError` in that case:
 * - `ce._enterRecursion()` throws it when less than 64 KB of the stack is
 *   free (`enterRecursion()`, `engine-runtime-state.ts`), so the `finally`
 *   blocks of every level have room to run;
 * - when the stack overflows anyway (a single level used more than 64 KB),
 *   the first application that the overflow reaches converts it, so the
 *   frames above see a cancellation, which every handler lets through, and
 *   not a native fault, which a built-in handler would turn into an
 *   `internal-error` value. A `RangeError` that is not a stack overflow is
 *   not converted.
 */
function wrapRecursion(
  ce: ComputeEngine,
  fn: (
    params: ReadonlyArray<Expression>,
    options?: ApplyOptions
  ) => Expression | undefined
): (
  params: ReadonlyArray<Expression>,
  options?: ApplyOptions
) => Expression | undefined {
  return (params, options) => {
    // An application that answers a `Promise` (`awaitStatements`) holds
    // its level of the counter for its synchronous part only, so the
    // counter does not see the depth of a recursion whose levels run in
    // later time slices. Each such level runs on a copy of the context
    // stack of its caller with a `call` frame for each enclosing
    // application, so the depth is the number of those frames.
    if (
      options?.awaitStatements === true &&
      callFrameCount(options._contextStack ?? ce._evalContextStack) >=
        ce.recursionLimit
    )
      throw recursionLimitError();
    const depth = ce._enterRecursion();
    try {
      // An application that answers a `Promise` (`awaitStatements`) holds
      // its level for its synchronous part only: the recursion limit guards
      // the synchronous call stack, and the applications its body makes in
      // later time slices enter and leave the recursion themselves.
      return fn(params, options);
    } catch (e) {
      if (isStackOverflow(e)) throw recursionLimitError();
      throw e;
    } finally {
      ce._exitRecursion(depth);
    }
  };
}

/** The number of user-function call frames (the contexts named `call`) on
 * an evaluation-context stack. */
function callFrameCount(
  stack: ReadonlyArray<{ name: undefined | string }>
): number {
  let count = 0;
  for (const context of stack) if (context.name === 'call') count += 1;
  return count;
}

/**
 * For the body scope of each function literal that is being applied, the
 * number of applications of that literal currently on the stack.
 */
const appliedBodyScopes = new WeakMap<Scope, { count: number }>();

/** Record an application of the literal whose body scope is `bodyScope`. */
function enterAppliedBodyScope(bodyScope: Scope): void {
  const entry = appliedBodyScopes.get(bodyScope);
  if (entry === undefined) appliedBodyScopes.set(bodyScope, { count: 1 });
  else entry.count += 1;
}

function exitAppliedBodyScope(bodyScope: Scope): void {
  const entry = appliedBodyScopes.get(bodyScope);
  if (entry === undefined) return;
  if (entry.count > 1) entry.count -= 1;
  else {
    appliedBodyScopes.delete(bodyScope);
    forgetBodyScopeApplied(bodyScope);
  }
}

/**
 * The parent of every call frame of the function literal whose body scope is
 * `bodyScope`: the activation that a function value keeps, or, for a literal
 * that is not a function value (held unevaluated in a lazy collection), the
 * activation of its defining scope on the links from the current lexical
 * scope (`activationOnLinks`), or that scope itself.
 *
 * A defining scope with no activation on the links (the literal sits in the
 * body of a callback that a lazy `Map` lowered, and the callback was never
 * applied) is a copy whose parent is the activation of the nearest enclosing
 * scope that has one. Its own parent is a template that holds no values, so
 * a parameter of the outer literal read in the body would stay free:
 * `Apply(s ↦ Sum(Map(v ↦ Apply(t ↦ Take(s, 2), v), …)), …)`.
 */
function definingScopeOf(ce: ComputeEngine, bodyScope: Scope): Scope | null {
  return definingActivation(ce.context.lexicalScope, bodyScope);
}

/**
 * The scope where the function literal `literal` was defined, or
 * `undefined` when `literal` is not a function literal with a scoped body.
 */
export function functionLiteralDefiningScope(
  literal: Expression | undefined
): Scope | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  const body = literal.op1;
  if (!isFunction(body) || !body.localScope) return undefined;
  return body.localScope.parent ?? undefined;
}

/**
 * The closure that the evaluation of the function literal `fn` creates, or
 * `undefined` when the literal is its own value: a function value, which
 * keeps the activation it was made in (`captureNestedLocals()`), evaluates
 * to itself. The `Function` handler calls it.
 */
export function captureAtCreation(
  ce: ComputeEngine,
  fn: Expression | undefined
): Expression | undefined {
  if (fn === undefined || keepsActivation(fn)) return undefined;
  return captureNestedLocals(ce, fn);
}

/**
 * True when `expr` is a function value that keeps the activation it was
 * made in: the scope of its body stands for the body scope of a literal
 * (`registerFunctionValueScope()`), and its parent is that activation. Such
 * a value evaluates to itself.
 */
function keepsActivation(expr: Expression): boolean {
  if (!isFunction(expr, 'Function')) return false;
  const scope = expr.op1.localScope;
  return scope !== undefined && functionValueTemplateOf(scope) !== undefined;
}

/** The activation that the function value `expr` keeps (`keepsActivation()`),
 * or `undefined` for another expression. */
export function capturedActivationOf(expr: Expression): Scope | undefined {
  if (!isFunction(expr, 'Function') || !keepsActivation(expr)) return undefined;
  return expr.op1.localScope?.parent ?? undefined;
}

/** The body scope of the literal that `scope` stands for: the body scope
 * of the literal a function value was made from, or `scope` itself. */
function bodyScopeTemplate(scope: Scope): Scope {
  return functionValueTemplateOf(scope) ?? scope;
}

/**
 * The activation of `scope` on the links from the current lexical scope
 * (`activationOnLinks()`). A scope that holds no values
 * (`markValueFreeScope()`) is never evaluated as a node, so it is on the links
 * only while an evaluation runs in it: when it is not, its activation is a
 * copy of it linked to the activation of its parent, when that one is on the
 * links. `scope` when there is none.
 *
 * With `let i = g(x => x + E)` in a function body, the literal is boxed in
 * the frame of the outer `i` (`withOuterNames()`), and the function value
 * keeps the activation of the body through that copy: `g` reads `E` when it
 * calls the value.
 */
function liveScopeOf(ce: ComputeEngine, scope: Scope): Scope {
  const active = activationOnLinks(ce.context.lexicalScope, scope);
  if (active !== scope || !isValueFreeScope(scope) || !scope.parent)
    return active;
  const parent = liveScopeOf(ce, scope.parent);
  return parent === scope.parent ? scope : scopeActivation(parent, scope);
}

/**
 * The names of `symbols`, the arguments at the `bind` parameters of the
 * function that is being called, that the call binds in its own scope. A host
 * can apply the literal with no call: then no variable is bound.
 */
function callVariableNames(
  ce: ComputeEngine,
  symbols: ReadonlyArray<Expression>
): string[] {
  const names = new Set<string>();
  for (const symbol of symbols)
    if (
      isSymbol(symbol) &&
      isBinderVariable(symbol.valueDefinition) &&
      bindingInContext(ce, symbol.symbol, symbol.valueDefinition) !== undefined
    )
      names.add(symbol.symbol);
  return [...names];
}

/**
 * A scope with the parent `parent` where each of `names` is the variable of
 * the call in progress (`callVariableNames()`).
 *
 * The caller's name can be the variable of a call around this one
 * (`hold outer(e, bind u) = dd(e, u)`), so the scopes above it hold these
 * variables too, for a function that outlives the calls. The walk ends at the
 * first binding of the name that is not the variable of a binder.
 */
function callVariablesScope(
  ce: ComputeEngine,
  parent: Scope | null,
  names: ReadonlyArray<string>
): Scope | null {
  const open = new Set(names);
  const activations: [activation: Scope, names: string[]][] = [];
  for (
    let s: Scope | null | undefined = ce.context.lexicalScope;
    s && open.size > 0;
    s = s.parent
  ) {
    const own: string[] = [];
    for (const name of open) {
      const binding = s.bindings.get(name);
      if (binding === undefined) continue;
      if ('value' in binding && isBinderVariable(binding.value)) own.push(name);
      else open.delete(name);
    }
    if (own.length > 0) activations.push([s, own]);
  }
  return activations.reduceRight<Scope | null>(
    (outer, [activation, own]) => activationView(activation, own, outer),
    parent
  );
}

/**
 * `block`, the body of a function whose `bind` parameters were replaced by
 * the variables of the call, on a scope whose chain resolves each of `names`
 * to the variable of the call (`callVariablesScope()`).
 *
 * A call frame chains to the scope where the function was defined, not to the
 * scope of the call. The value of a `D` of the body is an expression in its
 * variable, bound again by name on that chain when it leaves the `D`
 * (`rebindEscapingCurrentScope()`): with `hold dd(e, bind v) = D(e, v)`, the
 * `x` of the value of `dd(x^3, x)` must be the variable of the call, which the
 * end of the call then gives to the caller (`leavingBindScope()`,
 * `multi-clause.ts`). Without this scope it is a name of the scope of the
 * definition of `dd`.
 *
 * `names` leaves out the names that the body holds itself. An occurrence
 * of the body keeps its own binding, but the library makes symbols by name:
 * with `hold h(e, bind v) = factor(x^2 + 2x + 1) + e`, the `x` of the value of
 * `factor()` must not be the variable of the call `h(x^3, x)`. The value of a
 * `D` or of another call of the body then still finds the variable
 * (`symbolAround()`, `boxed-expression/utils.ts`).
 *
 * `template` is the body scope of the function as written: the scopes nested
 * in the body have it as their parent, so a function that the body makes
 * reaches the frame of the call, and this scope, through it.
 */
function withinCallVariables(
  ce: ComputeEngine,
  block: Expression,
  template: Scope,
  names: ReadonlyArray<string>
): Expression {
  const scope = block.localScope;
  if (!isFunction(block, 'Block') || scope === undefined || names.length === 0)
    return block;
  const parent = callVariablesScope(
    ce,
    definingScopeOf(ce, scope) ?? ce.context.lexicalScope,
    names
  );
  const bodyScope: Scope = { ...scope, parent };
  registerFunctionValueScope(bodyScope, template);
  return ce._fn('Block', block.ops, {
    canonical: block.isCanonical,
    scope: bodyScope,
    metadata: { sourceOffsets: block.sourceOffsets },
  });
}

/**
 * The function value that the evaluation of the function literal `fn`
 * makes when the scope it is written in is a block, a loop or a binder that
 * is being evaluated, or `undefined` when there is none. The value keeps the
 * activation of that scope (and, through its links, the activations it was
 * evaluated in): its body reads the locals of this run of the block and the
 * variables of this iteration of a binder (`renewIterationActivation()`),
 * also after the run ends. Two closures made by the same run share its
 * locals, and a write that follows the creation is visible to both.
 *
 * The value is the literal with a new body `Block`: the same operands, on a
 * new scope whose parent is the activation and that stands for the body
 * scope of the literal (`registerFunctionValueScope()`). The operands and
 * the scoped nodes nested in them are those of the literal. A rebuild of
 * the value (`subs()`, `simplify()`) keeps the scope of its body, so it
 * keeps the activation.
 */
export function captureNestedLocals(
  ce: ComputeEngine,
  fn: Expression | undefined
): Expression | undefined {
  if (fn === undefined || !isFunction(fn, 'Function')) return undefined;
  const block = fn.op1;
  if (!isFunction(block)) return undefined;
  const scope = block.localScope;
  if (!scope?.parent) return undefined;
  const live = liveScopeOf(ce, scope.parent);
  if (
    scopeActivationTemplate(live) === undefined &&
    callFrameBodyOf(live) === undefined
  )
    return undefined;
  const valueScope: Scope = { ...scope, parent: live };
  registerFunctionValueScope(valueScope, scope);
  const body = ce._fn('Block', block.ops, {
    scope: valueScope,
    metadata: { sourceOffsets: block.sourceOffsets },
  });
  return ce._fn('Function', [body, ...fn.ops.slice(1)], {
    metadata: { sourceOffsets: fn.sourceOffsets },
  });
}

/**
 * For the body of each function literal, the lazy callback views of the body
 * that a lazy operator of the body holds (see `heldLazyViewsOf`), or `null`
 * when it has none. Computed once per body.
 */
const HELD_LAZY_VIEWS = new WeakMap<
  Expression,
  ReadonlySet<Expression> | null
>();

/** Whether the operands of `expr` stay as they are written when `expr` is
 * evaluated: an operator with lazy operands, or a lazy collection that keeps
 * its source. */
function holdsItsOperands(expr: Expression): boolean {
  const def = expr.operatorDefinition;
  return def?.lazy === true || def?.collection?.isLazy !== undefined;
}

/**
 * The lazy callback views of the function body `body` that are an operand
 * of an operator of the body that holds its operands (`Dedup(Map(f, xs))`,
 * `Take(Map(f, xs), 2)`), or `null` when there is none. Such a view is not
 * evaluated when the body is, so it has no record (see
 * `adoptHeldLazyViews`). The walk does not go into a function literal (its
 * body is evaluated, and adopts its views, when it is applied) and goes
 * into the values of a dictionary.
 */
function heldLazyViewsOf(body: Expression): ReadonlySet<Expression> | null {
  const known = HELD_LAZY_VIEWS.get(body);
  if (known !== undefined) return known;
  let held: Set<Expression> | null = null;
  const seen = new Set<Expression>();
  const visit = (expr: Expression): void => {
    if (seen.has(expr)) return;
    seen.add(expr);
    if (isDictionary(expr)) {
      for (const key of expr.keys) visit(expr.get(key)!);
      return;
    }
    if (!isFunction(expr) || !canHoldLazyView(expr)) return;
    const holds = holdsItsOperands(expr);
    for (const op of expr.ops) {
      if (holds && isLazyCallbackView(op)) (held ??= new Set()).add(op);
      visit(op);
    }
  };
  visit(body);
  HELD_LAZY_VIEWS.set(body, held);
  return held;
}

/**
 * The value `result` that a call of the function whose body is `body`
 * returns, where each view of the call that was never evaluated and has no
 * record is replaced by a new node that has a record of this call
 * (`adoptLazyView`, `boxed-expression/lazy-view-context.ts`), on the context
 * stack `stack` of the call, whose frame is `frame`. Such a view is read
 * later, and was written in this call: it calls its callback in the context
 * of this call, as an evaluated view does. The views of the call are:
 *
 * - a held view of the body (`heldLazyViewsOf`). A new node is needed
 *   because the held node is a node of the function body, which every call
 *   of the function shares;
 * - a view canonicalized during this call (`wasCanonicalizedIn`), such as
 *   the `Map` of `ReleaseHold(Hold(Dedup(Map(f, xs))))`, which is not a
 *   node of the body.
 *
 * The nodes above a replaced node are rebuilt on their own scope, and keep
 * their own record. A view that the call did not make (the value of a
 * symbol that the body reads, made at the top level or in another call) is
 * kept.
 *
 * A view that reads a variable that a block of `result` declares
 * (`{ let d = 3; map(z => z * d, xs) }` in a branch of an undecided `If`) is
 * kept too: the block gives the variable its value when it runs, and the view
 * is read in that run.
 *
 * A body with no held view, in a call where each view that it canonicalized
 * has a record (the result of an evaluation, such as the view that the
 * evaluation of `Map(f, xs)` returns, gets one at once), costs two lookups.
 * Otherwise the walk goes into the operands of each node of `result` that
 * can hold a view (`canHoldLazyView`) and into the values of a dictionary,
 * once per node, and allocates only for a node that changes.
 */
function adoptHeldLazyViews(
  ce: ComputeEngine,
  result: Expression,
  body: Expression,
  stack: ReadonlyArray<ComputeEngine['_evalContextStack'][number]>,
  frame: Scope
): Expression {
  const held = heldLazyViewsOf(body);
  const canonicalized = canonicalizedLazyViewsIn(frame);
  if (held === null && !canonicalized) return result;
  const memo = new Map<Expression, Expression>();
  // The variables that the blocks of `result` declare. A block that was not
  // evaluated gives them a value later, in its own run.
  const declared = new Set<BoxedValueDefinition>();
  const readsDeclared = (e: Expression): boolean =>
    declared.size > 0 && readsOneOf(e, declared);
  const visit = (expr: Expression): Expression => {
    const known = memo.get(expr);
    if (known !== undefined) return known;
    let next = expr;
    if (isDictionary(expr)) {
      const keys = expr.keys;
      let values: Expression[] | undefined;
      keys.forEach((key, i) => {
        const value = expr.get(key)!;
        const v = visit(value);
        if (v !== value && values === undefined)
          values = keys.slice(0, i).map((k) => expr.get(k)!);
        values?.push(v);
      });
      if (values !== undefined)
        next = ce.function(
          'Dictionary',
          keys.map((key, i) =>
            ce._fn('KeyValuePair', [ce.string(key), values![i]])
          )
        );
    } else if (isFunction(expr) && canHoldLazyView(expr)) {
      let ops: Expression[] | undefined;
      if (expr.operator === 'Block')
        for (const binding of expr.localScope?.bindings.values() ?? [])
          if ('value' in binding) declared.add(binding.value);
      if (!bindsNames(expr))
        expr.ops.forEach((op, i) => {
          const v = visit(op);
          if (v !== op && ops === undefined) ops = expr.ops.slice(0, i);
          ops?.push(v);
        });
      const adopt =
        (held?.has(expr) === true ||
          (canonicalized &&
            isLazyCallbackView(expr) &&
            wasCanonicalizedIn(expr, frame))) &&
        !hasLazyViewRecord(expr) &&
        !readsDeclared(expr);
      if (ops !== undefined || adopt) {
        next = ce._fn(expr.operator, ops ?? [...expr.ops], {
          scope: expr.localScope,
        });
        shareLazyViewRecord(expr, next);
        if (adopt) adoptLazyView(next, stack);
      }
    }
    memo.set(expr, next);
    return next;
  };
  return visit(result);
}

/** Whether `expr` reads one of the variables `definitions`. */
function readsOneOf(
  expr: Expression,
  definitions: ReadonlySet<BoxedValueDefinition>
): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (isSymbol(e))
      return (
        e.valueDefinition !== undefined && definitions.has(e.valueDefinition)
      );
    if ((!isFunction(e) && !isDictionary(e)) || seen.has(e)) return false;
    seen.add(e);
    if (isDictionary(e)) return e.values.some(visit);
    if (e._numericStore !== undefined) return false;
    return (
      (e.valueDefinition !== undefined && definitions.has(e.valueDefinition)) ||
      e.ops.some(visit)
    );
  };
  return visit(expr);
}

/** Whether the node `expr` binds a name in its own scope (`binderNames`: the
 * index of a comprehension, of a `Sum` or of a loop). `expr` reads its
 * operands under its own activation, and its body in that scope, so a view
 * among them that reads such a name
 * (`Map(r ↦ r, Filter(t, f ↦ f = c))` in the body of a comprehension over
 * `c`) must be read in the context of its reader, not in the activation of
 * the call (`adoptHeldLazyViews`), where `c` has no value. */
function bindsNames(expr: Expression): boolean {
  const names = expr.localScope?.binderNames;
  return names !== undefined && names.size > 0;
}

/** For the body of each function literal, its function nodes. Computed
 * once per body, and only for a body whose call gives a lazy collection
 * with an effect (`freshBodyView`). */
const BODY_NODES = new WeakMap<Expression, ReadonlySet<Expression>>();

function bodyNodes(body: Expression): ReadonlySet<Expression> {
  const known = BODY_NODES.get(body);
  if (known !== undefined) return known;
  const nodes = new Set<Expression>();
  const visit = (expr: Expression): void => {
    if (!isFunction(expr) || nodes.has(expr)) return;
    nodes.add(expr);
    for (const op of expr.ops) visit(op);
  };
  visit(body);
  BODY_NODES.set(body, nodes);
  return nodes;
}

/**
 * The value `result` of a call of the function whose body is `body`, with a
 * new instance in place of a lazy collection with an effect that is a node
 * of the body (`function f(x) { [bump(i) for i in 1..2] }`: the
 * comprehension reads no parameter, and evaluates to itself). Without it,
 * every call gives the same instance, and its element memo (a random body)
 * or the memo of a listing gives the elements of an earlier call, with no
 * effect (CE-3190). The new instance keeps the scope and the record of the
 * node.
 */
function freshBodyView(
  ce: ComputeEngine,
  result: Expression,
  body: Expression
): Expression {
  if (
    !isFunction(result) ||
    !result.isLazyCollection ||
    !hasListingEffect(result) ||
    !bodyNodes(body).has(result)
  )
    return result;
  const fresh = ce._fn(result.operator, [...result.ops], {
    scope: result.localScope,
  });
  shareLazyViewRecord(result, fresh);
  return fresh;
}

/**
 * The binding of `name` on the scope chain from `start` that is the binding
 * `own`, or `undefined` when the chain has no such binding.
 */
function reachableFrom(
  start: Scope | null | undefined,
  name: string,
  own: BoxedValueDefinition
): BoxedValueDefinition | undefined {
  for (let s = start; s; s = s.parent) {
    const found = s.bindings.get(name);
    if (
      found !== undefined &&
      'value' in found &&
      sameBindingDef(found.value, own)
    )
      return found.value;
  }
  return undefined;
}

/**
 * The name of a binding of the caller's frames that the canonical held
 * argument `arg` stores into (the target of an `Assign` or an `AddTo` of the
 * library, or the variable of an element or a field that it stores), when
 * the callee cannot reach that binding from `captured`, the scope that it
 * was defined in. Else `undefined`.
 *
 * `inlineFrameLocals()` replaces each read of such a binding with its value
 * at the call, so the store would change nothing that the caller sees, and
 * the reads after it would give the value before the call.
 *
 * A store into an element or a field of an array or an object is not such a
 * store: it changes the array or the object in place, and the replacement
 * gives the callee the same array or object. A store into an element of a
 * list that a variable holds gives the variable a new list, and is.
 *
 * The target of an `Assign` is held, so its symbol has no binding: its name
 * is looked up from the innermost scope of `arg` that holds the store. A
 * binding that the argument declares itself (`do { let q = 5; q = q + 1 }`)
 * is then found first, and it is not of the caller's frames. The held
 * operand of another hold call inside the argument is not canonical, and is
 * not tested here: its names are bound when that call evaluates it.
 */
function callerLocalStore(
  ce: ComputeEngine,
  arg: Expression,
  captured: Scope | null | undefined
): string | undefined {
  // The binding that `sym` denotes at a store in `scope`.
  const bindingOf = (
    sym: Expression,
    scope: Scope | null | undefined
  ): BoxedValueDefinition | undefined => {
    if (!isSymbol(sym)) return undefined;
    if (sym.isCanonical) return sym.valueDefinition;
    for (let s = scope; s; s = s.parent) {
      const found = s.bindings.get(sym.symbol);
      if (found !== undefined)
        return 'value' in found ? found.value : undefined;
    }
    return undefined;
  };
  // Whether `sym` in `scope` is a binding of the caller's frames that the
  // callee cannot reach.
  const isCallerLocal = (
    sym: Expression,
    scope: Scope | null | undefined
  ): sym is Expression & { symbol: string } => {
    const own = bindingOf(sym, scope);
    if (own === undefined || !isSymbol(sym)) return false;
    if (reachableFrom(captured, sym.symbol, own) !== undefined) return false;
    return (
      reachableFrom(ce.context.lexicalScope, sym.symbol, own) !== undefined
    );
  };
  // Whether a value of type `t` is changed in place by a store into one of
  // its elements or fields.
  const isReference = (t: Type | undefined): boolean =>
    t !== undefined && (isArrayType(t) || isObjectType(t));
  // The type of the field that `step` (a `Field`) selects in a value of
  // type `t`, or `undefined` when it is not known.
  const fieldType = (
    t: Type | undefined,
    step: Expression
  ): Type | undefined => {
    if (t === undefined || !isFunction(step)) return undefined;
    const resolved = resolveTypeReference(t) ?? t;
    const key = isString(step.op2) ? step.op2.string : undefined;
    // Every entry of a dictionary has its value type: the type of a local
    // whose first value is a record of one widened field type
    // (`widenLocalType()`).
    if (
      key !== undefined &&
      typeof resolved === 'object' &&
      resolved.kind === 'dictionary'
    )
      return resolved.values;
    if (
      key === undefined ||
      typeof resolved !== 'object' ||
      resolved.kind !== 'record' ||
      !hasRecordField(resolved, key)
    )
      return undefined;
    return resolved.elements[key];
  };
  // The name of the variable whose store by the target `target` in `scope`
  // would be lost: `q` for `q`, `a` for `a[i]` when `a` holds a list, each
  // variable of a destructuring pattern. A store into an element or a field
  // stops at the first container on its path, from the variable, that is
  // changed in place (an array or an object): `m[1][2]` with `m` a list of
  // arrays changes the array, not `m`. A container that is not a variable
  // (`row(q)[1]`) is not a variable of the caller, and the names that
  // compute it are reads.
  const lostVariable = (
    target: Expression,
    scope: Scope | null | undefined
  ): string | undefined => {
    if (isSymbol(target))
      return isCallerLocal(target, scope) ? target.symbol : undefined;
    if (isFunction(target, 'Tuple') || isFunction(target, 'List')) {
      for (const op of target.ops) {
        const name = lostVariable(op, scope);
        if (name !== undefined) return name;
      }
      return undefined;
    }
    const path: (Expression & FunctionInterface)[] = [];
    let root = target;
    while (isFunction(root, 'At') || isFunction(root, 'Field')) {
      path.unshift(root);
      root = root.op1;
    }
    if (path.length === 0 || !isCallerLocal(root, scope)) return undefined;
    let t: Type | undefined = bindingOf(root, scope)?.type.type;
    // Each index of an `At` selects one level: `m[1][2]` is `At(m, 1, 2)`.
    for (const step of path) {
      const levels = step.operator === 'At' ? step.nops - 1 : 1;
      for (let k = 0; k < levels; k++) {
        if (isReference(t)) return undefined;
        t =
          step.operator === 'At'
            ? t === undefined
              ? undefined
              : collectionElementType(t)
            : fieldType(t, step);
      }
    }
    return root.symbol;
  };
  const seen = new Set<Expression>();
  const visit = (
    e: Expression,
    scope: Scope | null | undefined
  ): string | undefined => {
    if (!isFunction(e) || !e.isCanonical || seen.has(e)) return undefined;
    seen.add(e);
    const inner = e.localScope ?? scope;
    if (
      (e.operator === 'Assign' || e.operator === 'AddTo') &&
      isLibraryOperator(e)
    ) {
      const written = lostVariable(e.op1, inner);
      if (written !== undefined) return written;
    }
    for (const op of activeQuotationOperands(e) ?? e.ops) {
      const name = visit(op, inner);
      if (name !== undefined) return name;
    }
    return undefined;
  };
  return visit(arg, ce.context.lexicalScope);
}

/**
 * Substitute, in a HELD argument, every symbol bound in the CALLER's frames
 * that the callee cannot reach: a symbol whose live binding is found on the
 * current (caller's) scope chain but not on `captured` — the callee's
 * defining scope chain, which is what its call frame will chain to. The
 * substituted expression is that binding's value: for a hold parameter of the
 * calling function, the expression IT was handed (inlined recursively, so a
 * chain of forwarding hold functions collapses to the original argument); for
 * a `let` local, its stored value. A binding without a value (a valueless
 * declaration) is left as the symbol.
 *
 * Symbols shadowed by a binder inside the argument (`Sum(x^2, x, 1, n)`'s
 * `x`, the variable `k` of the set-builder `Set(k, Element(k, S))`) are
 * never touched — `rewriteWithBinders` reports them — and a symbol
 * whose binding is reachable from `captured` stays symbolic: that is the
 * ordinary case (`hold f(e) = e; f(a + 1)` keeps `a + 1`), and it is why this
 * is a substitution of FRAME-LOCALS only, not an evaluation. The recursion
 * is bounded by the set of the definitions being inlined on the current
 * path, so a frame-local whose value mentions itself cannot loop.
 *
 * The held operand of a call of another hold function inside the argument
 * (`mySum(mySum(q·j, j, 2), k, 2)` in a function with the local `q`) is
 * made canonical in the scope of the caller before this replacement
 * (`bindHeldOperands()`, called by `heldArgumentValue()`), so its symbols
 * have their bindings and are replaced as the other symbols of the argument.
 *
 * A symbol in an operand that a lazy operator of the library keeps as
 * written (`Expand(p·x)`) is not canonical and has no binding: it gets one
 * when the operator makes the operand canonical, in the callee's frame,
 * where the caller's locals are out of reach. Such a symbol is not
 * replaced: when one of them names a caller local with a value, the result
 * is the error `held-argument-reads-caller-local`
 * (`heldUnreadCallerLocal()`), not the argument with the name of the local
 * in it. This check runs only in the argument itself (`byName`).
 *
 * The inlined value of a definition does not depend on where it occurs, so
 * it is computed once per top-level call (`memo`), and a chain of locals
 * that each call the previous one twice is inlined in linear time. A value
 * whose computation stopped at a definition of the current path depends on
 * that path, and is not kept.
 */
function inlineFrameLocals(
  ce: ComputeEngine,
  expr: Expression,
  captured: Scope | null | undefined,
  visited: Set<BoxedValueDefinition> = new Set(),
  memo: Map<BoxedValueDefinition, Expression> = new Map(),
  cuts: { count: number } = { count: 0 },
  byName = true
): Expression {
  // The value of the caller-frame binding `own` of `name`, inlined, or
  // `undefined` when the name stays.
  const frameValue = (
    name: string,
    own: BoxedValueDefinition | undefined,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    if (shadowed?.has(name) || own === undefined) return undefined;
    if (reachableFrom(captured, name, own) !== undefined) return undefined;
    const live = reachableFrom(ce.context.lexicalScope, name, own);
    if (live === undefined) return undefined;
    if (visited.has(live)) {
      cuts.count += 1;
      return undefined;
    }
    const known = memo.get(live);
    if (known !== undefined) return known;
    const value = live.value;
    if (value === undefined) return undefined;
    // `visited` holds the definitions being inlined on the current path
    // only: a second occurrence of the same local beside this one is
    // inlined too.
    visited.add(live);
    const cutsBefore = cuts.count;
    try {
      const inlined = inlineFrameLocals(
        ce,
        value,
        captured,
        visited,
        memo,
        cuts,
        false
      );
      if (cuts.count === cutsBefore) memo.set(live, inlined);
      return inlined;
    } finally {
      visited.delete(live);
    }
  };
  // The value of the caller-frame binding that `name` finds first on the
  // current scope chain, inlined.
  const readByName = (
    name: string,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    for (
      let s: Scope | null | undefined = ce.context.lexicalScope;
      s;
      s = s.parent
    ) {
      const found = s.bindings.get(name);
      if (found !== undefined)
        return 'value' in found
          ? frameValue(name, found.value, shadowed)
          : undefined;
    }
    return undefined;
  };
  // A caller local below a node that is not canonical would stay in the
  // callee as a name that no scope of the callee binds: the call is an
  // error instead (`heldUnreadCallerLocal()`). Only in the argument itself
  // (`byName`): the value of a hold parameter of the caller was written in
  // another frame, where the name can denote another binding.
  if (byName) {
    const unreadLocal = heldUnreadCallerLocal(
      ce,
      heldUnreadNodes(expr),
      readByName
    );
    if (unreadLocal !== undefined) {
      const error = ce.error(['held-argument-reads-caller-local', unreadLocal]);
      HELD_STORE_ERRORS.add(error);
      return error;
    }
  }
  const closed = new Set<Expression>();
  const parameterValue = (
    name: string,
    own: BoxedValueDefinition | undefined,
    shadowed: ReadonlySet<string> | undefined
  ) =>
    isFunctionLiteralParameter(own)
      ? frameValue(name, own, shadowed)
      : undefined;
  return rewriteWithBinders(
    withParametersOfBindCalls(
      expr,
      (sym, shadowed) =>
        parameterValue(sym.symbol, sym.valueDefinition, shadowed),
      (app, shadowed) =>
        parameterValue(app.operator, app.valueDefinition, shadowed)
    ),
    (sym, shadowed) =>
      frameValue(sym.symbol, sym.valueDefinition, shadowed) ?? sym,
    undefined,
    false,
    new Map(),
    // A call whose head is such a binding (`g(k)` with `g` a local that
    // holds a function) applies its value.
    (app, ops, shadowed) => {
      const value = frameValue(app.operator, app.valueDefinition, shadowed);
      return value === undefined
        ? undefined
        : ce.function('Apply', [value, ...ops]);
    },
    (node, shadowed) =>
      atCapturingPoint(
        node,
        shadowed,
        (sym) => frameValue(sym.symbol, sym.valueDefinition, undefined),
        (app) => frameValue(app.operator, app.valueDefinition, undefined),
        closed
      ),
    undefined,
    { setBuilders: true, capture: true }
  );
}

/**
 * A node of a held argument that is not canonical (`heldUnreadNodes()`): the
 * operand of a canonical node that is not canonical (`p·x` in
 * `Expand(p·x)`). `enclosing` holds the names that the canonical nodes around
 * it declare.
 */
type HeldUnreadNode = { node: Expression; enclosing: ReadonlySet<string> };

/**
 * The name of a caller local that a node of `unread` reads, when `frameRead`
 * replaces that name; else `undefined`. `inlineFrameLocals()` replaces
 * nothing below such a node, so the callee would get the name of the local,
 * which no scope of the callee binds: `Expand(p·(x + 1)^2)` in a function
 * with the parameter `p` would expand the symbol `p`.
 *
 * A name is not such a read where a node around it binds or declares it:
 * `enclosing` at the node of `unread`, and below it the names that a node
 * binds in its operands: the locals of a `Block`, the variables of
 * `pointVariableNames()`, each name in a `bound` operand of a binder and the
 * `bind` arguments of a call of a hold function, the variables of a
 * set-builder (`setBuilderVariables()`) and the targets of the statements of
 * a scope (`heldStatementTargets()`), each in every operand; and the indexes
 * of the clauses of a binder in each spelling (`heldBoundNames()`), each in
 * the operands where it is in scope (`binderBoundAt()`), so not in a bound
 * of its own clause (`ownIndexClauseAt()`, `flatBoundIndexAt()`): the upper
 * bound `k` of `Sum(k, Limits(k, 1, k))` reads the enclosing `k`. Nor is a
 * name in an operand that `heldNotReadOperands()` skips (a target, a key, a
 * type), in a `bound` operand, in the key of an entry of a `Dictionary`, or
 * in quoted syntax or the operand of `Module`. The order of an
 * order pair in a `bound` operand (`p` in `D(p·x^3, [x, p])`) is a read: of
 * the pair, only its variable is bound.
 */
function heldUnreadCallerLocal(
  ce: ComputeEngine,
  unread: ReadonlyArray<HeldUnreadNode>,
  frameRead: HeldFrameRead
): string | undefined {
  // The operator definition of `e`.
  const operatorOf = (e: Expression): BoxedOperatorDefinition | undefined => {
    const def = ce.lookupDefinition(e.operator);
    return def !== undefined && 'operator' in def ? def.operator : undefined;
  };
  // Whether `op` is the definition of a hold function.
  const isHoldFunction = (op: BoxedOperatorDefinition | undefined) =>
    op?.lazy === true &&
    (op as { _isMultiClause?: boolean })._isMultiClause === true;
  const isScope = (x: Expression): boolean =>
    isFunction(x) &&
    (x.operator === 'Block' ||
      x.operator === 'Function' ||
      declaredBinders(x, 'pre') !== undefined);
  // The nodes already searched, each with the keys of the names hidden then.
  const visited = new Map<Expression, Set<string>>();
  // The first name read in `x` that `frameRead` replaces, with the names
  // `hidden` bound around `x`.
  const find = (
    x: Expression,
    hidden: ReadonlySet<string>,
    root: boolean
  ): string | undefined => {
    if (isSymbol(x)) {
      if (x.isCanonical || hidden.has(x.symbol)) return undefined;
      return frameRead(x.symbol, hidden) === undefined ? undefined : x.symbol;
    }
    if (!isFunction(x) || x.isCanonical || isLibraryOperator(x, 'Module'))
      return undefined;
    const key = shadowedKey(hidden);
    const keys = visited.get(x) ?? new Set<string>();
    if (keys.has(key)) return undefined;
    keys.add(key);
    visited.set(x, keys);
    // A limit clause has its own scope. The binder walk below checks the
    // bounds separately, after the requests in the caller's scope.
    const integral = isLibraryOperator(x, 'Integrate');
    const reads = integral
      ? formulaReads('Integrate', x.ops, 0, true, true)
      : activeQuotationOperands(x);
    if (reads !== undefined) {
      for (const arg of reads) {
        const name = find(arg, hidden, false);
        if (name !== undefined) return name;
      }
      if (!integral) return undefined;
    }
    if (!hidden.has(x.operator) && frameRead(x.operator, hidden) !== undefined)
      return x.operator;
    // The names that `x` binds or declares in its operands.
    const op = operatorOf(x);
    const roles =
      op?.bindingSites !== undefined || isHoldFunction(op)
        ? op?.operandRoles(x.ops)
        : undefined;
    // The names hidden in every operand: the locals of a `Block`, the
    // variables of a `D`, a `Series` or an indefinite integral, of a
    // set-builder, and the targets of the statements of a scope.
    const isBlock = x.operator === 'Block';
    const names = [
      ...(isBlock ? heldBoundNames(x) : []),
      ...(pointVariableNames(x) ?? []),
      ...(setBuilderVariables(x)?.names ?? []),
      ...(root || isScope(x) ? heldStatementTargets(x) : []),
    ];
    // The variable of each `bound` operand: the operand itself, or the first
    // operand of an order pair (`x` in `[x, p]` of `D(p·x^3, [x, p])`),
    // whose order reads the enclosing scope. Any other `bound` operand is
    // not read, and each of its names is hidden.
    const orderPairs = new Set<number>();
    const boundNames = (y: Expression): void => {
      if (isSymbol(y)) names.push(y.symbol);
      else if (isFunction(y)) for (const z of y.ops) boundNames(z);
    };
    x.ops.forEach((y, i) => {
      if (roles?.[i] !== 'bound') return;
      if (
        isFunction(y) &&
        (y.operator === 'List' || y.operator === 'Set') &&
        y.nops === 2 &&
        isSymbol(y.op1)
      ) {
        orderPairs.add(i);
        names.push(y.op1.symbol);
      } else boundNames(y);
    });
    const inner = names.length === 0 ? hidden : new Set([...hidden, ...names]);
    // The indexes of the clauses of a binder, each hidden in the operands
    // where it is in scope (`binderBoundAt()`), but not in a bound of its
    // own clause (`ownIndexClauseAt()`, `flatBoundIndexAt()`), which reads
    // the enclosing scope: in `Sum(k, Limits(k, 1, k))`, the upper bound is
    // the enclosing `k`.
    const binders = isBlock ? undefined : declaredBinders(x, 'pre');
    const indexes = isBlock ? [] : heldBoundNames(x);
    const hiddenAt = (
      i: number,
      outside: readonly string[] = []
    ): ReadonlySet<string> => {
      const flat = flatBoundIndexAt(x, i, binders);
      const here = indexes.filter(
        (name) =>
          binderBoundAt(binders, name, i) &&
          name !== flat &&
          !outside.includes(name)
      );
      return here.length === 0 ? inner : new Set([...inner, ...here]);
    };
    const skip = heldNotReadOperands(x);
    for (let i = integral ? 1 : 0; i < x.nops; i++) {
      if (skip?.has(i) === true) continue;
      const y = x.ops[i];
      let name: string | undefined;
      if (roles?.[i] === 'bound') {
        // The order of an order pair reads the enclosing scope.
        if (!orderPairs.has(i) || !isFunction(y)) continue;
        name = find(y.op2, hidden, false);
      } else if (
        x.operator === 'Dictionary' &&
        isFunction(y) &&
        (y.operator === 'Tuple' || y.operator === 'Pair') &&
        y.nops === 2
      ) {
        // The key of an entry of a dictionary is not a read.
        name = find(y.op2, inner, false);
      } else {
        const own = ownIndexClauseAt(x, i, binders);
        if (own !== undefined && isFunction(y) && !y.isCanonical) {
          for (let j = 0; j < y.nops && name === undefined; j++)
            name = find(
              y.ops[j],
              hiddenAt(i, own.outside(j) ? own.names : []),
              false
            );
        } else name = find(y, hiddenAt(i), false);
      }
      if (name !== undefined) return name;
    }
    return undefined;
  };
  for (const { node, enclosing } of unread) {
    const name = find(node, enclosing, true);
    if (name !== undefined) return name;
  }
  return undefined;
}

/**
 * The names that a statement in the node `e`, which is not canonical, can
 * make a local of a block or a definition of a scope: the target of each
 * `Declare`, `Assign` and `AddTo` (each name of a tuple or a list pattern)
 * and the name of each `DefineFunction`, at any depth in the scope of the
 * node. In a `Block` that is not canonical, such a name can denote a local
 * of the block where it is read, and an `Assign` makes a local only when the
 * name is not visible where the block is canonicalized
 * (`heldBlockAssignTargets()`), which is not known here. So each of these
 * names is hidden in the whole node (`heldUnreadCallerLocal()`).
 *
 * The walk does not enter a nested scope (a `Block`, a `Function` literal,
 * an operator with binding sites): a statement there makes a local of that
 * scope, which hides its own names.
 */
function heldStatementTargets(e: Expression): string[] {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const visit = (x: Expression): void => {
    if (!isFunction(x) || x.isCanonical || seen.has(x)) return;
    seen.add(x);
    if (
      x !== e &&
      (x.operator === 'Block' ||
        x.operator === 'Function' ||
        declaredBinders(x, 'pre') !== undefined)
    )
      return;
    if (
      x.operator === 'Declare' ||
      x.operator === 'Assign' ||
      x.operator === 'AddTo' ||
      x.operator === 'DefineFunction'
    ) {
      pattern(x.op1);
    }
    for (const op of x.ops) visit(op);
  };
  // The names of a target: a symbol, or a tuple or a list of targets.
  const pattern = (target: Expression): void => {
    if (isSymbol(target)) names.add(target.symbol);
    else if (isFunction(target, 'Tuple') || isFunction(target, 'List'))
      for (const op of target.ops) pattern(op);
  };
  visit(e);
  names.delete('Nothing');
  return [...names];
}

/** The operand index set `{0}`. */
const FIRST_OPERAND: ReadonlySet<number> = new Set([0]);

/** The empty operand index set. */
const NO_OPERAND: ReadonlySet<number> = new Set();

/** The operands of a `DefineFunction` that are not reads: the name and the
 * attributes (`heldNotReadOperands()`). */
const DEFINE_FUNCTION_NOT_READ: ReadonlySet<number> = new Set([0, 2]);

/** The operand index set `{1}`: the type of a `Typed`. */
const SECOND_OPERAND: ReadonlySet<number> = new Set([1]);

/**
 * The operands of the node `e`, which is not canonical, that are not reads,
 * when `e` is a store, a declaration or an entry of a dictionary;
 * `undefined` for every other node (`heldUnreadCallerLocal()`).
 *
 * - `Assign(target, value)` and `AddTo(target, value)`: the target.
 * - `Declare(name, …)`: each operand other than its attributes (a
 *   `Dictionary`): the name, and the type, which is not a value.
 * - `KeyValuePair(key, value)`: the key, which is a name in the attributes
 *   of a `Declare` (`{value: p}`).
 * - `Dictionary(entry, …)`, when each entry is a `KeyValuePair`: none.
 * - `DefineFunction(name, Function(…), attributes?)`, the `function`
 *   statement of a block: the name and the attributes.
 * - `Typed(value, type)`, the return type, the effect or the type
 *   parameters of a `function` statement, which ascribe its body: the type.
 */
function heldNotReadOperands(e: Expression): ReadonlySet<number> | undefined {
  if (!isFunction(e) || e.isCanonical) return undefined;
  if (e.operator === 'DefineFunction')
    return (e.nops === 2 || e.nops === 3) &&
      isSymbol(e.op1) &&
      isFunction(e.op2, 'Function') &&
      isLibraryOperator(e)
      ? DEFINE_FUNCTION_NOT_READ
      : undefined;
  if (e.operator === 'Typed')
    return e.nops === 2 && isLibraryOperator(e) ? SECOND_OPERAND : undefined;
  if (
    e.operator === 'Assign' ||
    e.operator === 'AddTo' ||
    e.operator === 'KeyValuePair'
  )
    return e.nops === 2 && isLibraryOperator(e) ? FIRST_OPERAND : undefined;
  if (e.operator === 'Dictionary')
    return e.ops.every((x) => isFunction(x, 'KeyValuePair')) &&
      isLibraryOperator(e)
      ? NO_OPERAND
      : undefined;
  if (e.operator !== 'Declare' || e.nops === 0 || !isLibraryOperator(e))
    return undefined;
  const result = new Set<number>();
  e.ops.forEach((x, i) => {
    if (!isFunction(x, 'Dictionary')) result.add(i);
  });
  return result;
}

/**
 * The value of the caller local `name` that `inlineFrameLocals()` would
 * replace, inlined, or `undefined` when the name stays: `shadowed` holds the
 * names that the nodes around the place bind or declare.
 */
type HeldFrameRead = (
  name: string,
  shadowed: ReadonlySet<string>
) => Expression | undefined;

/**
 * The nodes of the canonical expression `expr` that are not canonical and
 * can read a name: each operand of a canonical node that is not canonical
 * (the operand of `Expand`, of `ReplaceAll`, of another lazy operator of the
 * library), with the names that the canonical nodes around it declare (the
 * bindings of their scopes, the variables of a set-builder). The `bind`
 * operands of a call of a hold function, which stay as written
 * (`bindHeldOperands()`), are names. A quotation reads only active escapes.
 */
function heldUnreadNodes(expr: Expression): HeldUnreadNode[] {
  const unread: HeldUnreadNode[] = [];
  const seen = new Set<Expression>();
  const visit = (e: Expression, enclosing: ReadonlySet<string>): void => {
    if (!e.isCanonical && (isSymbol(e) || isFunction(e))) {
      unread.push({ node: e, enclosing });
      return;
    }
    // A dictionary is not a function node: its values are searched.
    if (isDictionary(e)) {
      if (seen.has(e)) return;
      seen.add(e);
      for (const value of e.values) visit(value, enclosing);
      return;
    }
    if (!isFunction(e) || e._numericStore !== undefined || e._isLiteralData())
      return;
    if (seen.has(e) || isLibraryOperator(e, 'Module')) return;
    seen.add(e);
    const reads = activeQuotationOperands(e);
    if (reads !== undefined) {
      for (const arg of reads) visit(arg, enclosing);
      return;
    }
    // A set-builder has no scope: its variables are names of its syntax.
    const declared = [
      ...(e.localScope?.bindings.keys() ?? []),
      ...(setBuilderVariables(e)?.names ?? []),
    ];
    const inner =
      declared.length === 0 ? enclosing : new Set([...enclosing, ...declared]);
    const def = e.operatorDefinition;
    const roles = isHoldFunctionDefinition(def)
      ? def!.operandRoles(e.ops)
      : undefined;
    // A `MatchCase` keeps its operands as written and binds the captures of
    // its pattern in its guard and its body, not in the pattern, where a
    // `Pin` reads the enclosing scope (`matchCaseCaptureNames()`).
    const captures = matchCaseCaptureNames(e);
    const inCase =
      captures.length === 0 ? inner : new Set([...inner, ...captures]);
    e.ops.forEach((x, i) => {
      if (roles?.[i] !== 'bound') visit(x, i > 0 ? inCase : inner);
    });
  };
  visit(expr, new Set());
  return unread;
}

/** Whether `def` is the definition of a hold function (a lazy definition in
 * clause storage). */
function isHoldFunctionDefinition(
  def: BoxedOperatorDefinition | undefined
): boolean {
  return (
    def?.lazy === true &&
    (def as { _isMultiClause?: boolean })._isMultiClause === true
  );
}

/**
 * The canonical expression `e` with the held operands of each call of a hold
 * function in it made canonical, at every depth. A hold function makes its
 * operands canonical when it is called (`selectClause()`,
 * `multi-clause.ts`), in the scope of its frame: here they are made
 * canonical before the call, in the scope that the call is written in
 * (`scope`, the innermost scope of a node of `e` around it, or the current
 * scope), so that a name of the caller in them has its binding, which
 * `inlineFrameLocals()` replaces as in the argument itself. A `bind`
 * operand stays as written: the callee binds it. The operands of a lazy
 * operator of the library stay as written (`heldUnreadCallerLocal()`).
 *
 * `hidden` holds the names that a scope around the place binds but that are
 * not in scope there (`boundVariableNamesInOperand()`: the index of a later
 * clause of a comprehension; `own`: the index of a clause in its own
 * bounds, `ownIndexClause()`). A held operand that mentions one of them
 * stays as written, because the scope would bind it to that index. This is
 * the simple sound version: such an operand that reads a caller local is
 * the error `held-argument-reads-caller-local` where the call alone would
 * give a value (`function f(ys) { id([x for x in id(ys), ys in [1]]) }`).
 */
function bindHeldOperands(
  ce: ComputeEngine,
  e: Expression,
  scope: Scope | undefined,
  hidden: ReadonlySet<string> = new Set(),
  memos: Map<string, BindHeldMemo> = new Map(),
  own?: OwnIndexClause
): Expression {
  const key = shadowedKey(hidden);
  let memoOf = memos.get(key);
  if (memoOf === undefined)
    memos.set(key, (memoOf = { canonical: new Map(), raw: new Map() }));
  const memo = memoOf.canonical;
  const raw = memoOf.raw;
  // A dictionary is not a function node: its values are walked, and it is
  // rebuilt when one of them changes, as `rewriteWithBinders()` does.
  if (isDictionary(e)) {
    const known = memo.get(e);
    if (known !== undefined) return known;
    const keys = e.keys;
    const values = keys.map((key) => e.get(key)!);
    const next = values.map((v) =>
      bindHeldOperands(ce, v, scope, hidden, memos)
    );
    const result = next.every((v, i) => v === values[i])
      ? e
      : ce.function(
          'Dictionary',
          keys.map((key, i) =>
            ce.function('KeyValuePair', [ce.string(key), next[i]])
          )
        );
    memo.set(e, result);
    return result;
  }
  if (
    !isFunction(e) ||
    !e.isCanonical ||
    e._numericStore !== undefined ||
    e._isLiteralData()
  )
    return e;
  const known = own === undefined ? memo.get(e) : undefined;
  if (known !== undefined) return known;
  const inner = e.localScope ?? scope;
  const def = e.operatorDefinition;
  const hold = isHoldFunctionDefinition(def);
  const roles = hold ? def!.operandRoles(e.ops) : undefined;
  // The names that `e` binds, and where each is in scope: an index of a
  // later clause of a comprehension is not in scope in an earlier clause.
  const names = e.localScope === undefined ? [] : boundVariableNames(e);
  const binders = names.length === 0 ? undefined : declaredBinders(e, 'post');
  // The names hidden at operand `i`: a name of `e` that is not in scope
  // there, the index of the clause `e` in its own bounds (`own`), and the
  // names hidden around `e` that `e` does not bind again in scope there.
  const hiddenAt = (i: number): ReadonlySet<string> => {
    const outside = own?.outside(i) === true ? own.names : [];
    if (names.length === 0 && outside.length === 0) return hidden;
    const visible =
      names.length === 0 ? [] : boundVariableNamesInOperand(e, i, binders);
    const result = new Set(hidden);
    for (const name of visible) result.delete(name);
    for (const name of names) if (!visible.includes(name)) result.add(name);
    for (const name of outside) result.add(name);
    return result.size === hidden.size &&
      [...result].every((name) => hidden.has(name))
      ? hidden
      : result;
  };
  // The canonical form that the call gives its operand: `selectClause()` and
  // then `heldArgumentValue()` each take `.canonical`, and the canonical
  // handler of an operator can return an operand as written
  // (`Numerator(p/x)` is the raw `p`).
  // A held operand that is shared, as written, by several calls (a graph that
  // a host builds) is bound once per scope (`raw`): its canonical form is a
  // new node at each `.canonical`, which `memo` would not find.
  // A held operand that mentions a hidden name stays as written: the scope
  // `inner` would bind that name to the index of `e` that is not in scope
  // there. A caller local in it is then the error of
  // `heldUnreadCallerLocal()`.
  const bind = (op: Expression, at: ReadonlySet<string>): Expression => {
    if (at.size > 0 && op.symbols.some((name) => at.has(name))) return op;
    let byScope = raw.get(op);
    const known = byScope?.get(inner);
    if (known !== undefined) return known;
    const canonical =
      inner === undefined
        ? op.canonical.canonical
        : ce._inScope(inner, () => op.canonical.canonical);
    const bound = bindHeldOperands(ce, canonical, inner, at, memos);
    if (byScope === undefined) raw.set(op, (byScope = new Map()));
    byScope.set(inner, bound);
    return bound;
  };
  let ops: Expression[] | undefined;
  e.ops.forEach((op, i) => {
    const at = hiddenAt(i);
    const clause =
      binders !== undefined && isFunction(op)
        ? ownIndexClause(e.operator, op, i, binders.boundAt)
        : undefined;
    // An escape computes its argument in the caller's scope. Bind that
    // argument now, leaving both the escape and its surrounding syntax intact.
    const bindRequest = (
      request: Expression,
      names: readonly string[] = []
    ) => {
      if (!isFunction(request)) return request;
      const offset = request.operator === 'Apply' ? 1 : 0;
      if (request.nops !== offset + 1) return request;
      const argument = request.ops[offset];
      const bound = bind(
        argument,
        names.length === 0 ? at : new Set([...at, ...names])
      );
      if (argument === bound) return request;
      return ce.function(
        request.operator,
        offset === 1 ? [request.op1, bound] : [bound],
        { form: 'raw' }
      );
    };
    let quoted = rewriteQuotedOperand(e, i, op, bindRequest, (value) =>
      bind(value, at)
    );
    // A pending formula keeps its operands raw, including ordinary
    // values such as a flat bound, limit point or series order.
    if (i > 0 && pendingFormula(e)) quoted ??= bind(op, at);
    if (i === 0 && isLibraryOperator(e, 'CanonicalForm')) {
      const head = quotationOperator(op);
      if (head === 'Hold') quoted = bind(op, at);
      if (head === 'Evaluate') quoted = bindRequest(op);
    }
    const next =
      quoted ??
      (hold && roles?.[i] !== 'bound' && !op.isCanonical
        ? bind(op, at)
        : bindHeldOperands(ce, op, inner, at, memos, clause));
    if (next !== op && ops === undefined) ops = e.ops.slice(0, i);
    ops?.push(next);
  });
  let result: Expression = e;
  if (ops !== undefined) {
    // The rebuilt call keeps the scope that its `bind` operands are bound
    // in, and its offsets.
    result = withCallableBinding(e, () =>
      ce.function(e.operator, ops!, { scope: e.localScope })
    );
    if (
      e.sourceOffsets !== undefined &&
      isFunction(result) &&
      result.sourceOffsets === undefined &&
      !ops.includes(result)
    )
      (result as { sourceOffsets?: [number, number] }).sourceOffsets =
        e.sourceOffsets;
  }
  if (own === undefined) memo.set(e, result);
  return result;
}

/** The results of `bindHeldOperands()` for one set of hidden names: by
 * canonical node, and by held operand as written and scope. */
type BindHeldMemo = {
  readonly canonical: Map<Expression, Expression>;
  readonly raw: Map<Expression, Map<Scope | undefined, Expression>>;
};

/**
 * The value that a `hold` application binds to a parameter for the held
 * argument `arg`: the argument as written, bound (`.canonical`), with each
 * symbol bound in the caller's frames that the callee cannot reach replaced
 * by its value (`inlineFrameLocals`). `captured` is the scope the literal
 * was defined in.
 *
 * An argument that stores into such a binding (`id(do { q = q + 1; q })` in
 * a function with the local `q`) is the error
 * `held-argument-writes-caller-local` instead: with the replacement, the
 * store would be lost. An error argument is the value of the call, so the
 * call is this error also when the body does not read the parameter.
 */
function heldArgumentValue(
  ce: ComputeEngine,
  arg: Expression,
  captured: Scope | null | undefined
): Expression {
  const canonical = bindHeldOperands(ce, arg.canonical, undefined);
  const written = callerLocalStore(ce, canonical, captured);
  if (written !== undefined) {
    const error = ce.error(['held-argument-writes-caller-local', written]);
    HELD_STORE_ERRORS.add(error);
    return error;
  }
  return inlineFrameLocals(ce, canonical, captured);
}

/** The errors that `heldArgumentValue()` gives for a held argument, each the
 * value of the call: `held-argument-writes-caller-local`, and
 * `held-argument-reads-caller-local` from `inlineFrameLocals()`. */
const HELD_STORE_ERRORS = new WeakSet<Expression>();

/**
 * The value of a call of a function literal when a captured symbol of its
 * body (`capturedSymbols()`) holds, at the time of the call, a value that
 * is not of the type the body was typed with: an `incompatible-type` error,
 * as a library operator gives for an operand of the wrong type. `undefined`
 * when each captured value is of its type.
 *
 * The type of the literal relies on the type of each captured symbol. A
 * free name of the body reads the binding that its name has in the scope
 * that the literal is written in, and an assignment of a value of another
 * type to that binding changes its type, and so the type of the literal.
 * But a value can reach a binding without changing its type: a host that
 * writes the value of a definition directly. Without this check,
 * the call then gave a value outside its static type.
 *
 * `capturedScope` is the scope the literal was defined in, the parent of
 * each call frame: the body reads a captured symbol there.
 * (User decision 2026-10-25, option (c) of CE-473 in `ROADMAP.md`.)
 */
function capturedValueMismatch(
  ce: ComputeEngine,
  fnExpr: Expression & FunctionInterface,
  capturedScope: Scope
): Expression | undefined {
  const mismatch = capturedValueMismatchEntry(fnExpr, capturedScope);
  if (mismatch === undefined) return undefined;
  return ce.typeError(
    mismatch.expected.type,
    mismatch.value.type,
    mismatch.value
  );
}

/**
 * True when `def` holds the function literal `value` under a declared
 * signature with a placeholder (`_signatureSkeleton`, a declared
 * `-> unknown` result), and the signature that `def` derives from `value`
 * is of the type `expected`.
 *
 * A function literal is stored without the declared types of its scalar
 * parameters, so its own type reads each such parameter as `unknown` and
 * can have a wider result: with `f` declared
 * `(real | signed_infinity | nan) -> unknown`, `f := x ↦ x + A cos(x) + d`
 * is stored with the type `(x: unknown) -> number`. The definition reports
 * the result under the declared parameters, `nan | real | signed_infinity`,
 * which is the type that `ce.assign()` accepted, and a body that reads `f`
 * is typed with it. The definition derives that signature again from the
 * stored literal when a symbol the literal reads changes type (`A` assigned
 * a complex value gives `-> number`), so such a change is still a mismatch.
 * The derivation is memoized on the definition, so this check does not box
 * the literal again on each call.
 * (`_deriveSignature()`, `boxed-expression/boxed-value-definition.ts`.)
 *
 * The check is relaxed only when `def.type` is that derivation: the
 * declared result is the placeholder `unknown` (a skeleton whose only
 * placeholder is a parameter keeps its declared result, which says nothing
 * about the value), the type is declared and not inferred (an inferred type
 * is the recorded type, not derived from the literal), and `value` is the
 * stored value that the derivation reads (not an assumed value).
 */
function derivedSignatureMatches(
  def: BoxedValueDefinition,
  value: Expression,
  expected: Expression['type']
): boolean {
  if (!isFunction(value, 'Function')) return false;
  const skeleton = def._signatureSkeleton;
  if (
    typeof skeleton !== 'object' ||
    skeleton.kind !== 'signature' ||
    skeleton.result !== 'unknown' ||
    def.inferredType ||
    def.storedValue !== value
  )
    return false;
  const derived = def.type;
  return (
    derived.matches(expected) ||
    derived.matches(stripNumericRanges(expected.type))
  );
}

/**
 * The first captured symbol of `fnExpr` whose value is not of the type the
 * body was typed with: its name, that type, and the value it holds. This is
 * the test of `capturedValueMismatch()`, with the evidence that a message
 * can name. `undefined` when each captured value is of its type.
 */
function capturedValueMismatchEntry(
  fnExpr: Expression & FunctionInterface,
  capturedScope: Scope
):
  | { name: string; expected: Expression['type']; value: Expression }
  | undefined {
  if (CALLER_CHECKED.has(fnExpr)) return undefined;
  const captured = capturedSymbols(fnExpr);
  if (captured.length === 0) return undefined;
  for (const { name, occurrence } of captured) {
    let binding: BoxedDefinition | undefined;
    for (let s: Scope | null | undefined = capturedScope; s; s = s.parent) {
      binding = s.bindings.get(name);
      if (binding !== undefined) break;
    }
    if (binding === undefined || !('value' in binding)) continue;
    const def = binding.value;
    // A constant has a library value that no host writes. A held symbol is
    // read as the symbol, not as its value.
    if (def.isConstant) continue;
    if (def.holdUntil !== 'evaluate' && def.holdUntil !== 'never') continue;
    const value = def.value;
    if (value === undefined || value.operator === 'Unevaluated') continue;
    // A value that the store admitted only because its type OVERLAPS the
    // declared type of the symbol (`storeAdmission()` in
    // `effects-inference.ts`) has a type outside the type the body was typed
    // with by design. It is not a mismatch here: the read of the symbol in
    // the body tests the evaluated value against the declared type
    // (`BoxedSymbol._testedRead()`) and gives the `incompatible-type` error
    // when the value is outside it. Example: with `a: real` and
    // `P: tuple<real, real> := (-sqrt(1 - a^2), a)`, a call of
    // `t ↦ P + (t, t)` gives a point when `a = 0.5` and the error when
    // `a = 5`. The value is skipped only when that read tests it
    // (`isTestedAtRead()`): a symbol whose type was inferred from its value
    // has no declared type to test against.
    if (isTestedAtRead(def, value)) continue;
    const expected = occurrence.type;
    // A value of type `unknown` (an expression whose type is not inferred
    // yet) gives no evidence of a mismatch. The ranges of a numeric type are
    // not compared: the type of a number value does not always carry its
    // value (the index `i` of `Sum(…, (i, 1, 3))` is typed `integer<1..3>`,
    // and the value `1` that it holds can be typed `integer`).
    //
    // The `missing` arms of the value's type are removed before the
    // comparison, at the top and in every element or component: a declared
    // type cannot name `missing`, and a value can still hold the marker (a
    // selection with no match gives `Missing` in a cell of a non-numeric
    // list). So `cd: list<color>` at `[Missing, Rgb(0, 1, 0)]` (type
    // `list<color | missing>`) is read by a function literal, as the store
    // check `matchesOrAbsent()` (`effects-inference.ts`) accepts it and as
    // the compile check `assertHeldValueType()` (`compile-inner.ts`) reads
    // it. The type compared is the type the value presents
    // (`presentedValueType()`): a value typed `missing` alone passes, and a
    // number held through a restriction is read as the literal it holds, as
    // in the store check and the compile check. ROADMAP CE-791.
    const present = presentedValueType(fnExpr.engine, value);
    if (
      expected.isUnknown ||
      present.isUnknown ||
      present.matches(expected) ||
      present.matches(stripNumericRanges(expected.type))
    )
      continue;
    if (derivedSignatureMatches(def, value, expected)) continue;
    return { name, expected, value };
  }
  return undefined;
}

/**
 * The function literals whose call is checked by its caller, with the
 * number of such calls running. The caller (a call of a named definition,
 * `withCallerCapturedCheck()`) compares the value of the call with the
 * static type of the call node, which describes a mapped or a partial
 * application too, so the literal does not refuse the call itself
 * (`capturedValueMismatch()`).
 */
const CALLER_CHECKED = new Map<Expression, number>();

/**
 * Run `f`, a call of the canonical function literal `literal` whose caller
 * checks the value against the static type of the call node, with the check
 * of the literal itself (`capturedValueMismatch()`) turned off for
 * `literal`. A `Promise` answer turns the check on again when it settles.
 */
export function withCallerCapturedCheck<T>(literal: Expression, f: () => T): T {
  CALLER_CHECKED.set(literal, (CALLER_CHECKED.get(literal) ?? 0) + 1);
  const release = () => {
    const n = (CALLER_CHECKED.get(literal) ?? 1) - 1;
    if (n <= 0) CALLER_CHECKED.delete(literal);
    else CALLER_CHECKED.set(literal, n);
  };
  let result: T;
  try {
    result = f();
  } catch (e) {
    release();
    throw e;
  }
  if (result instanceof Promise) {
    return result.finally(release) as unknown as T;
  }
  release();
  return result;
}

/**
 * True when a captured symbol of the canonical function literal `literal`
 * holds now a value that is not of the type the body was typed with
 * (`capturedValueMismatch()`), read in the scope the literal was defined in.
 */
export function capturedValueMismatchNow(literal: Expression): boolean {
  return capturedValueMismatchNowEntry(literal) !== undefined;
}

/**
 * The first captured symbol of the canonical function literal `literal`
 * that holds now a value that is not of the type the body was typed with:
 * its name, that type, and the value. This is the test of
 * `capturedValueMismatchNow()`, with the evidence that a message can name.
 */
export function capturedValueMismatchNowEntry(
  literal: Expression
):
  | { name: string; expected: Expression['type']; value: Expression }
  | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  const body = literal.ops[0];
  if (!body.isScoped || body.localScope === undefined) return undefined;
  const ce = literal.engine;
  const capturedScope =
    definingScopeOf(ce, body.localScope) ?? ce.context.lexicalScope;
  const fnExpr = literal as Expression & FunctionInterface;
  if (CALLER_CHECKED.has(fnExpr)) {
    // The check of the literal is off while its caller runs; ask it anyway.
    const n = CALLER_CHECKED.get(fnExpr)!;
    CALLER_CHECKED.delete(fnExpr);
    try {
      return capturedValueMismatchEntry(fnExpr, capturedScope);
    } finally {
      CALLER_CHECKED.set(fnExpr, n);
    }
  }
  return capturedValueMismatchEntry(fnExpr, capturedScope);
}

/** Whether the parameter `p` of a function literal is declared
 * `broadcastable<T>`. */
function isBroadcastable(p: Expression): boolean {
  const t = functionLiteralParameterType(p);
  return typeof t === 'object' && t.kind === 'broadcastable';
}

/** The body of a function literal, ready to be evaluated for one application:
 * the frame of the call is pushed (`makeLambda()`). */
class PreparedBody {
  constructor(
    readonly statements: ReadonlyArray<Expression>,
    /** The numeric request for the last statement, if it takes it. */
    readonly request: { numericApproximation: true } | undefined,
    /** Compute the result from the value of the statements, in the frame. */
    readonly settle: (value: Expression) => void,
    /** What the application throws for `error`, thrown by the body. Called
     * before `cleanup()`. */
    readonly failure: (error: unknown) => unknown,
    /** Pop the frame. */
    readonly cleanup: () => void,
    /** The value of the application, after `cleanup()`. */
    readonly conclude: () => Expression
  ) {}
}

function makeLambda(
  expr: Expression,
  errorPolicy: ErrorArgPolicy = 'bubble'
):
  | ((
      params: ReadonlyArray<Expression>,
      options?: ApplyOptions
    ) => Expression | undefined)
  | undefined {
  const ce = expr.engine;

  // If the expression is a symbol, interpret it as an operator
  if (isSymbol(expr)) {
    const sym = expr.symbol;
    return (args, options) => {
      const own =
        expr.valueDefinition !== undefined
          ? { value: expr.valueDefinition }
          : expr.operatorDefinition !== undefined
            ? { operator: expr.operatorDefinition }
            : undefined;
      const binding = callableBindingInContext(ce, sym, own, expr);
      // On the asynchronous route (`awaitStatements`), `applyNamedLiteral`
      // declines, and the call is awaited (`awaitedApplication`): an
      // operator that has only an `evaluateAsync` handler is evaluated, so
      // `1 |> f` is `f(1)` under `evaluateAsync()`.
      const answer = applyNamedLiteral(ce, sym, args, options, binding);
      if (answer !== undefined) return answer;
      const call = callableApplication(ce, sym, args, binding, expr);
      if (options?.awaitStatements) return awaitedApplication(call, options);
      return call.evaluate(options);
    };
  }

  const canonicalExpr = canonicalFunctionLiteral(expr);
  // The literal of a case of a `Match` passes a `Break` or a `Continue` to
  // the loop around the `Match` (`markCaseClosure()`).
  const keepsLoopControl =
    CASE_CLOSURES.has(expr) ||
    (canonicalExpr !== undefined && CASE_CLOSURES.has(canonicalExpr));
  // Not a function literal (e.g. a bare string or number): decline so callers
  // fall through to their symbolic `Apply(fn, args)` fallback instead of
  // throwing (`apply()` uses `makeLambda(fn)?.(...)`).
  if (!canonicalExpr) return undefined;

  if (canonicalExpr !== expr) CANONICAL_COPY_SOURCES.set(canonicalExpr, expr);
  expr = canonicalExpr;

  // An expression that DENOTES a function without being a literal (a
  // qualified protocol member `Comparable.compare`, `InverseFunction(f)`, …)
  // came back unchanged from `canonicalFunctionLiteral` (its case 5.5). It
  // cannot be beta-reduced here: apply it through `Apply`, whose strict
  // evaluation reduces the callee to its function value first (a qualified
  // member evaluates to the protocol-dispatching literal), then applies.
  if (expr.operator !== 'Function') {
    const fnExpr = expr;
    return (args, options) => {
      const call = ce.function('Apply', [fnExpr, ...args]);
      if (options?.awaitStatements) return awaitedApplication(call, options);
      return call.evaluate(options);
    };
  }

  console.assert(expr.operator === 'Function');
  console.assert(expr.isCanonical);

  // expr is a canonical Function expression — it satisfies FunctionInterface
  const fnExpr = expr as Expression & FunctionInterface;

  // Whether a call checks that the annotations of the literal resolve: the
  // conformance checks the annotations of its implementation literals.
  const copySource = CANONICAL_COPY_SOURCES.get(expr);
  const checksAnnotations = !(
    isConformanceImplementation(expr) ||
    (copySource !== undefined && isConformanceImplementation(copySource))
  );
  // The return marker whose type does not resolve yet (CE-2898).
  const unresolvedReturn = checksAnnotations
    ? unresolvedReturnMarker(fnExpr)
    : undefined;

  //
  // No parameters (nullary function). Extra arguments are ignored (historical
  // contract). Two cases:
  //
  if (fnExpr.ops.length === 1) {
    console.assert(fnExpr.ops[0] !== undefined);
    const onlyBody = fnExpr.ops[0];

    // (a) The body is not a scoped Block: there is no per-call local state to
    //     instantiate, so evaluate it directly (fast path for plain thunks and
    //     bare-expression bodies).
    if (!onlyBody.isScoped || !onlyBody.localScope)
      return wrapRecursion(ce, (_args, options) => {
        // A return type that does not resolve where the call is made either
        // makes the call an error, as on the parameterized `invoke` path.
        if (unresolvedReturn !== undefined) {
          const unknownType = unresolvedAnnotationError(ce, [unresolvedReturn]);
          if (unknownType !== undefined) return unknownType;
        }
        const value = onlyBody.evaluate(options);
        return keepsLoopControl ? value : strayLoopControl(ce, value);
      });

    // (b) The body IS a scoped Block: it may declare mutable locals (`let`)
    //     captured by an escaping closure — e.g. a counter factory
    //     `() => do { let count = 0; () => do { count = count + 1; count } }`.
    //     Those locals must live in a fresh per-call scope so separate
    //     invocations don't share state. Evaluate the block's statements in a
    //     fresh scope (parent = the defining scope), as the parameterized
    //     `invoke` path below does: a function value made in the body keeps
    //     that scope. Unlike `invoke`, arguments are ignored rather than
    //     arity-checked, preserving the nullary contract.
    const nullaryBody = onlyBody as Expression & FunctionInterface;
    const nullary = wrapRecursion(ce, (_args, options) => {
      if (unresolvedReturn !== undefined) {
        const unknownType = unresolvedAnnotationError(ce, [unresolvedReturn]);
        if (unknownType !== undefined) return unknownType;
      }
      // On the asynchronous route (`awaitStatements`), the statements are
      // awaited, as on the parameterized `invoke` path: an application that
      // another suspended application of this literal blocks waits until it
      // ends (see `asyncInFlight`), and then starts again.
      const awaiting =
        options?.awaitStatements === true && options._effects !== undefined;
      if (awaiting) {
        const waited = afterBlockingApplications(
          ce,
          nullaryBody.localScope!,
          options,
          () => nullary(_args, options)
        );
        if (waited !== undefined) return waited;
      }
      const bodyScope = bodyScopeTemplate(nullaryBody.localScope!);
      const capturedScope =
        definingScopeOf(ce, nullaryBody.localScope!) ?? ce.context.lexicalScope;
      const mismatch = capturedValueMismatch(ce, fnExpr, capturedScope);
      if (mismatch !== undefined) return mismatch;
      const freshScope: Scope = { parent: capturedScope, bindings: new Map() };
      addCallFrame(freshScope);
      // No frame reads this scope until it is pushed (`pending-call-scopes.ts`).
      notePendingCallScope(freshScope);
      enterAppliedBodyScope(bodyScope);
      noteBodyScopeApplied(ce, bodyScope);
      // The frame is an activation of the body scope: the `Declare`
      // statements of the body write the values of its locals there, as on
      // the parameterized `invoke` path.
      holdBodyLocals(freshScope, bodyScope, nullaryBody);
      noteCallFrame(freshScope, bodyScope);
      // An application whose statements are awaited puts its call frame on
      // its own copy of the evaluation-context stack, as on the
      // parameterized `invoke` path.
      const enclosingStack = ce._evalContextStack;
      const ownStack = awaiting ? copyContextStack(enclosingStack) : undefined;
      if (ownStack !== undefined) ce._evalContextStack = ownStack;
      // Named 'call': a function-application activation frame. The debugger's
      // statement hook uses this to delimit stack frames (one per
      // activation — nested unnamed Block/loop contexts group into it).
      ce.pushScope(freshScope, 'call');
      // The last statement of the body takes the numeric request itself
      // (see `resultStatementRequest`); the statements before it run
      // exactly.
      const statementRequest = resultStatementRequest(
        fnExpr,
        nullaryBody.ops,
        options
      );
      let result: Expression;
      const settle = (statements: Expression): void => {
        result = unwrapReturn(ce, statements, keepsLoopControl);
        result = resolveEscapingLambda(ce, result);
        // A held view of the body gets a record of this call.
        result = adoptHeldLazyViews(
          ce,
          result,
          nullaryBody,
          ce._evalContextStack,
          freshScope
        );
        result = freshBodyView(ce, result, nullaryBody);
        // The locals of the body that the result names get their values:
        // they have none once the call has ended.
        result = resultOverRunLocals(ce, result);
        result = resultOverKeptLocals(ce, result, freshScope.parent);
        if (options?.numericApproximation)
          result = result.evaluate({ numericApproximation: true });
      };
      const cleanup = (): void => {
        ce.popScope();
        exitAppliedBodyScope(bodyScope);
      };
      if (ownStack !== undefined) {
        const answer = awaitBodyStatements(
          ce,
          fnExpr,
          nullaryBody,
          freshScope,
          ownStack,
          options!,
          statementRequest?.numericApproximation,
          settle,
          cleanup,
          () => bodyResultValue(result)
        );
        // The part of the application before its first `await` ran with the
        // own stack of the application in place of the engine's.
        ce._evalContextStack = enclosingStack;
        // The lambda is typed synchronous: a `Promise` comes back only for
        // the caller that set `awaitStatements`.
        return answer as unknown as Expression;
      }
      try {
        settle(evaluateStatements(ce, nullaryBody.ops, statementRequest));
      } finally {
        cleanup();
      }
      return bodyResultValue(result!);
    });
    return nullary;
  }

  const [body, ...params] = fnExpr.ops;

  console.assert(body.isScoped);
  if (!body.localScope)
    throw new Error('Function body must be a scoped Block expression');

  // body is a Block (scoped) — safe to access .ops and .localScope
  const bodyFn = body as Expression & FunctionInterface;
  // The body scope of the literal, also for a function value, whose own body
  // scope stands for it and is read only for its parent: a call frame
  // applies it, and the scopes nested in the body have it as their parent.
  const bodyScope = bodyScopeTemplate(bodyFn.localScope!);

  // Apply-time enforcement (§6.4) is a strict-mode feature gated on the literal
  // carrying at least one annotated parameter — untyped literals skip it
  // entirely (zero overhead). Computed once; `ce.strict` is re-checked at
  // invocation time.
  const hasAnnotatedParam = params.some(
    (p) => functionLiteralParameterType(p) !== undefined
  );
  // The annotated parameters whose type does not resolve yet, and the return
  // marker in that case: each call reads them again, in its own scope.
  const unresolvedAnnotations = checksAnnotations
    ? [
        ...unresolvedTypedParameters(params),
        ...(unresolvedReturn !== undefined ? [unresolvedReturn] : []),
      ]
    : [];

  // The index of the REST parameter (`(a, ...rest) => …`), or `-1` when the
  // literal has none. Canonicalization guarantees there is at most one and
  // that it is the last operand, so this index is also the number of FIXED
  // parameters the call must supply before the rest parameter takes over.
  const restIndex = params.findIndex((p) => isRestParameter(p));

  // The number of parameters before the first parameter with a default value
  // (`["Optional", k, 2]`). A call with at least this many arguments is a
  // full call: `withDefaults` gives each parameter with a default that the
  // call leaves out its default operand, before the arguments are evaluated,
  // so the body always has every parameter bound. A call with fewer
  // arguments is a partial application (step 3 of `invoke`).
  const withDefaults = (
    args: ReadonlyArray<Expression>
  ): ReadonlyArray<Expression> => literalArgumentsWithDefaults(params, args);

  // A GENERIC literal has no annotated parameter to gate on — erasure removed
  // them — yet its polytype marker IS a contract, and an ANONYMOUS application
  // (`Apply(Function(…), …)`) never passes a symbol's boxed-definition seam
  // where the check would otherwise happen. So the apply-time validation gate
  // widens to the marker (§2.5): `fnExpr.type.type` is then the polytype, and
  // `_validateArguments` is already polytype-aware.
  const declaredSignature = functionLiteralDeclaredSignature(fnExpr);
  const isGenericLiteral =
    declaredSignature !== undefined &&
    (declaredSignature.typeParams?.length ?? 0) > 0;
  const validateApplication = hasAnnotatedParam || isGenericLiteral;
  // The checks of the arguments of a call read the parameters of the
  // signature and never its result, so they do not type the body. The
  // parameters are kept until the type generation moves
  // (`_typeCacheGeneration()`). That key is enough: the slots it does not
  // follow are those of the parameters with no annotation, and each check
  // below relaxes them; the annotated slots and the rest tail are fixed for
  // the literal. A literal with a full-signature marker states its parameters
  // in its type, and a read made while the type of the literal is being
  // computed gets what the type gives at that time.
  let parameterSignatureCell:
    { generation: number; signature: Type } | undefined;
  const parameterSignature = (): Type => {
    if (
      declaredSignature !== undefined ||
      (fnExpr as { _isTypeInFlight?: () => boolean })._isTypeInFlight?.()
    )
      return fnExpr.type.type;
    const generation = ce._typeCacheGeneration();
    if (parameterSignatureCell?.generation !== generation)
      parameterSignatureCell = {
        generation,
        signature:
          functionLiteralParameterSignature(fnExpr) ?? fnExpr.type.type,
      };
    return parameterSignatureCell.signature;
  };

  // A BARE parameter of a PARTIALLY annotated literal imposes NO constraint
  // (ruled 2026-08-09). The §6.4 gate above is all-or-nothing — one annotation
  // turns validation on for EVERY parameter — but a bare parameter's signature
  // slot is only whatever inference left there (`unknown` by default), which is
  // not a contract its author wrote. Validating against it rejects values that
  // are legitimately unconstrained: `nothing` is deliberately not a subtype of
  // `unknown`, so `Reduce(xs, (acc, n: integer) => acc + n)` errored with
  // `incompatible-type unknown nothing` on the sentinel a seedless fold used to
  // start from. So for VALIDATION ONLY, a bare parameter's slot is relaxed to
  // `any`; annotated parameters keep their exact enforcement, and the literal's
  // reported type is untouched.
  //
  // Skipped entirely when the literal carries a whole-signature marker (§2.5):
  // there the arrow IS the contract for every position, annotated operand or
  // not (a GENERIC literal's parameter annotations were erased — relaxing them
  // would silently disable its check).
  const bareParamIndexes =
    declaredSignature === undefined
      ? params.reduce<number[]>((acc, p, i) => {
          if (functionLiteralParameterType(p) === undefined) acc.push(i);
          return acc;
        }, [])
      : [];

  /** `t` with the argument slot of each parameter in `indexes` widened to
   * `any`. */
  const relaxParamSlots = (t: Type, indexes: ReadonlyArray<number>): Type => {
    if (indexes.length === 0) return t;
    if (typeof t === 'string' || t.kind !== 'signature') return t;
    // The slots of the parameters with a default value are in `optArgs`,
    // after the required ones: slot `i` of `optArgs` is the parameter at
    // position `args.length + i`.
    const args = t.args ?? [];
    const optArgs = t.optArgs ?? [];
    if (args.length + optArgs.length === 0) return t;
    let changed = false;
    const relax = (arg: NamedElement, i: number): NamedElement => {
      if (!indexes.includes(i)) return arg;
      changed = true;
      return { ...arg, type: 'any' as Type };
    };
    const relaxed = args.map(relax);
    const relaxedOpt = optArgs.map((arg, i) => relax(arg, args.length + i));
    // A signature rebuilt field-by-field must carry its adjuncts; the spread
    // does that (`typeParams`, `effects`).
    return changed
      ? {
          ...t,
          ...(t.args !== undefined ? { args: relaxed } : {}),
          ...(t.optArgs !== undefined ? { optArgs: relaxedOpt } : {}),
        }
      : t;
  };
  const relaxBareParams = (t: Type): Type =>
    relaxParamSlots(t, bareParamIndexes);

  // The parameters with no annotation that the author wrote: a bare parameter,
  // and a parameter annotated by element-type inference (`Filter(C, z ↦ …)`).
  // Only an annotation of the author makes a call wait for a later value
  // (step 4b below). The type that inference wrote is only a reading of the
  // current collection, and a function literal without an annotation applies
  // its body to a symbolic argument.
  //
  // The signature of a generic literal is a contract for every position: a
  // parameter that mentions a type variable has no annotation left to read, and
  // its slot in the signature is exempt from the check. The argument list of a
  // non-generic whole-signature marker is not a contract for a bare parameter.
  const unannotatedParamIndexes = isGenericLiteral
    ? []
    : params.reduce<number[]>((acc, p, i) => {
        if (
          functionLiteralParameterType(p) === undefined ||
          isInferredTypedParameter(optionalParameterTarget(p))
        )
          acc.push(i);
        return acc;
      }, []);
  const hasAuthorAnnotation =
    validateApplication && unannotatedParamIndexes.length < params.length;

  // The parameters annotated with a NUMERIC type (`x: number`, `n: integer`,
  // `t: real`). Two values that are not members of such a type are accepted
  // there:
  //
  // - The absent value `Missing`. A call with `Missing` at such a parameter
  //   is `Missing`, as an operator over `Missing` gives `Missing`, whatever
  //   the body: `f(x: number) = x + 1` and `(x: integer) ↦ [x]` answer
  //   `Missing` for `Missing` (`docs/ERROR-MODEL.md`, "`Missing` is a result
  //   only — user decision of 2026-11-02", which replaces the reading of
  //   2026-09-30 that `Missing` is bound as `NaN` there). A partial
  //   application binds it, and the validation is told to skip it
  //   (`acceptNaNAtNumericParams`).
  // - `NaN`, whatever the numeric type: it is what a numeric computation
  //   answers when it has no value (a restricted number whose condition
  //   fails, a read past the end of a list of numbers), and `f(n: integer)`
  //   must not refuse it where `f(n: number)` runs. `nan` is not a member
  //   of `integer` or `real` in the type lattice, so the validation is told
  //   to skip it (`acceptNaNAtNumericParams`). A number that is not `NaN` is
  //   still checked: `f(n: integer)` refuses `1.5`.
  //
  // At a parameter annotated as a point (a tuple of numbers, `pointArity()`)
  // a call with `Missing` is `Missing` too (`absentResultParamIndexes`).
  // A `NaN` point (a tuple whose coordinates are all `NaN`, the value of a
  // read past the end of a list of points) is accepted there, as `NaN` is
  // at a numeric parameter, and the body runs with it: with
  // `f = (p: tuple<real, real>) ↦ PointX(p)`, `f(At([(1, 2)], 5))` is
  // `NaN`. The scalar `NaN` is still refused there: it is not a point.
  // At a parameter annotated
  // with any other type (a list, a string) the absent value stays as it is,
  // and the validation refuses it with `incompatible-type` unless the
  // annotation has a `missing` member.
  //
  // The indexes are positions in `params`, which pair one to one with the
  // leading arguments and with the argument slots of the literal's
  // signature (`args`, then `optArgs`). A rest parameter takes no annotation, so it is never in the
  // list, and it is the last parameter, so it does not shift the others.
  // A parameter declared `broadcastable<T>` binds a value that is not a
  // collection as a `T`, so `NaN` and `Missing` are read at `T`.
  // The types are read once here, not at each call: reading one parses the
  // annotation of the parameter.
  const slotTypes: ReadonlyArray<Type | undefined> = params.map((p) => {
    const t = functionLiteralParameterType(p);
    return typeof t === 'object' && t.kind === 'broadcastable' ? t.elements : t;
  });
  const numericParamIndexes = slotTypes.reduce<number[]>((acc, t, i) => {
    if (t !== undefined && isSubtype(t, 'number')) acc.push(i);
    return acc;
  }, []);
  /** Whether a parameter is annotated as a record, a tuple or a dictionary,
   * or as a union with such an arm (`hasComponentArm()`). A `NaN` point of
   * the arity of a point arm is accepted there (`acceptsNaNPointAt()`): at
   * `tuple<real, real> | string`, the point `(NaN, NaN)` is accepted. So is
   * a record or a tuple with a `NaN` or absent component at a numeric
   * component of the annotation (`acceptsAbsentOrNaNTypeAt()`): at
   * `record{a: real}` and at `dictionary<real>`, the record `{a: NaN}` is
   * accepted. */
  const hasComponentParam = slotTypes.some(
    (t) => t !== undefined && hasComponentArm(t)
  );
  /** The parameters where `Missing` makes the call `Missing`: the numeric
   * parameters and the parameters annotated as a point. */
  const absentResultParamIndexes = slotTypes.reduce<number[]>((acc, t, i) => {
    if (
      t !== undefined &&
      (isSubtype(t, 'number') || pointArity(t) !== undefined)
    )
      acc.push(i);
    return acc;
  }, []);
  /** `t` with the slot of each numeric parameter whose argument in `values`
   * is `NaN` or `Missing`, of each point parameter whose argument is a
   * `NaN` point, and of each record or tuple parameter whose argument has a
   * `NaN` or absent component that the annotation accepts, widened to
   * `any`, so that the validation accepts that value. */
  const acceptNaNAtNumericParams = (
    t: Type,
    values: ReadonlyArray<Expression>
  ): Type => {
    if (numericParamIndexes.length === 0 && !hasComponentParam) return t;
    if (typeof t === 'string' || t.kind !== 'signature') return t;
    // Slot `i` of `optArgs` (the parameters with a default value) is the
    // parameter at position `args.length + i`.
    const args = t.args ?? [];
    const optArgs = t.optArgs ?? [];
    if (args.length + optArgs.length === 0) return t;
    let changed = false;
    const accept = (arg: NamedElement, i: number): NamedElement => {
      const v = values[i];
      if (v === undefined) return arg;
      // The admission that the validation at boxing and the type of a call
      // read too (`acceptsAbsentOrNaNTypeAt()`, `collection-utils.ts`).
      const slot = slotTypes[i];
      if (slot === undefined || !acceptsAbsentOrNaNValueAt(v, slot)) return arg;
      changed = true;
      return { ...arg, type: 'any' as Type };
    };
    const accepted = args.map(accept);
    const acceptedOpt = optArgs.map((arg, i) => accept(arg, args.length + i));
    return changed
      ? {
          ...t,
          ...(t.args !== undefined ? { args: accepted } : {}),
          ...(t.optArgs !== undefined ? { optArgs: acceptedOpt } : {}),
        }
      : t;
  };

  // The last statement of the body. When the literal has a return-type
  // ascription (§4.2 marker: the last Block statement wrapped in
  // `["Typed", stmt, type]`), a literal rebuilt with fewer parameters (a
  // curried literal, §6.5 point 3, or the literal left by the `bind`
  // parameters) takes it, with the arguments of a whole-signature marker
  // at its own parameters only (`ascriptionForParameters()`).
  const lastStatement = bodyFn.ops[bodyFn.ops.length - 1];

  const invokeWithBoundVariables = (
    args: ReadonlyArray<Expression>,
    options: ApplyOptions
  ): Expression | undefined => {
    const bound = new Set(options.bindParameters);
    const substitutions: Record<string, Expression> = {};
    const keptParams: Expression[] = [];
    // The position in the literal of each kept parameter.
    const keptPositions: number[] = [];
    const keptArgs: Expression[] = [];
    // Whether each kept parameter is held, for an application that holds
    // only some arguments: the positions of the kept parameters are not
    // those of the literal.
    const keptHeld: boolean[] = [];
    // The written argument behind each kept argument
    // (`ApplyOptions.exactSources`), at the position of that argument.
    const keptSources: (Expression | undefined)[] = [];
    for (let i = 0; i < params.length; i++) {
      const name = functionLiteralParameterName(params[i]);
      const arg = args[i];
      const held = holdsArgumentAt(options, i, restIndex);
      if (name !== undefined && bound.has(name)) {
        // No argument at a bound position (partial application) leaves the
        // parameter in place — nothing to substitute yet.
        if (arg === undefined) {
          keptParams.push(params[i]);
          keptPositions.push(i);
          keptHeld.push(held);
          continue;
        }
        substitutions[name] = arg;
        continue;
      }
      // A held argument is put in the body as the caller boxed it, with its
      // bindings: a binder of the body built around it binds the occurrences
      // of its variable there (`Sum(body, i, 1, n)` with `body` the caller's
      // `k^2`, and `i` the caller's `k`). A name bound in the caller's
      // frames, which the callee does not reach, is replaced by its value
      // (`heldArgumentValue()`), as for an application with no bound
      // variable. The argument of a parameter that is not held is kept, and
      // the application of the rest of the literal evaluates it.
      if (held && name !== undefined && arg !== undefined) {
        const value = heldArgumentValue(
          ce,
          arg,
          definingScopeOf(ce, bodyFn.localScope!) ?? ce.context.lexicalScope
        );
        // An argument that stores into a local of the caller is the value
        // of the call, as on the route with no bound variable.
        if (HELD_STORE_ERRORS.has(value)) return value;
        substitutions[name] = value;
        continue;
      }
      keptParams.push(params[i]);
      keptPositions.push(i);
      keptHeld.push(held);
      if (arg !== undefined) {
        keptArgs.push(arg);
        keptSources.push(options.exactSources?.[i]);
      }
    }
    if (Object.keys(substitutions).length === 0)
      return invoke(args, { ...options, bindParameters: undefined });
    // Substitute the caller's symbols for the bound parameters in the body —
    // EVERY occurrence of the name, binder positions and shadowed occurrences
    // included: `bind i` means "the name the body uses as a bound variable",
    // and in `Sum(body, i, 1, n)` that `i` is Sum's own index (Sum's binder
    // claims it at definition time, shadowing the parameter), which is
    // precisely the occurrence that must become the caller's `k`. Then
    // rebuild the literal without those parameters; canonicalizing it in the
    // CALLER's context (the current one) is where the body's binder
    // (`Sum(body, k, 1, n)`) declares the caller's `k`. A binder of the
    // body whose variable is substituted gets a copy of its scope in each
    // call: the scope declares the variable under its new name, with the
    // type of this call (`integer<1..n>` of a `Sum` index), and a later call
    // would read that declaration in a shared scope.
    //
    // Every other binder of the body that binds a name that is free in a
    // substituted value is renamed to a fresh name first
    // (`renameCapturingBinder`). Rebuilt around the value, such a binder
    // binds the occurrences of its variable there (D5 of
    // `docs/plans/2026-11-11-bound-once-spec.md`), and the value then reads
    // the binder's variable, not the caller's: with
    // `hold ss(body, bind i, n) = Sum(Sum(body, (j, 1, i)), (i, 1, n))`,
    // `ss(k * j, k, 2)` read the index `j` of the inner `Sum` in place of the
    // caller's `j`. A binder that cannot be renamed declines the application.
    const values = Object.values(substitutions);
    let free: ReadonlySet<string> | undefined;
    const substituted = Object.keys(substitutions);
    const paramNames = new Set(
      params.flatMap((p) => functionLiteralParameterNames(p))
    );
    // The names that the substitution gives to the variables of binders of
    // the body: the caller's symbols at the `bind` parameters.
    const bindTargets = new Set<string>();
    for (const name of bound) {
      const value = substitutions[name];
      if (value !== undefined && isSymbol(value)) bindTargets.add(value.symbol);
    }
    const variables = callVariableNames(
      ce,
      [...bound].flatMap((name) => substitutions[name] ?? [])
    );
    const copies = new WeakSet<Expression>();
    // The names of the symbols that the body itself holds.
    const writtenNames = new Set<string>();
    const newBody = rewriteWithBinders(
      body,
      (sym) => {
        const value = substitutions[sym.symbol];
        if (value === undefined) writtenNames.add(sym.symbol);
        return value ?? sym;
      },
      undefined,
      false,
      new Map(),
      // An occurrence that a binder of the body binds (the index `i` in
      // `[Latex(i) for i in 1..n]`) is a variable of the body there.
      (app, ops, shadowed) =>
        latexOfWrittenArguments(app, ops, (sym) =>
          shadowed?.has(sym.symbol) ? undefined : substitutions[sym.symbol]
        ),
      (node, shadowed) => {
        if (!isFunction(node) || copies.has(node)) return undefined;
        const held = !(
          node.isCanonical ||
          node.localScope !== undefined ||
          isFunction(node, 'Function')
        );
        const names = held ? heldBoundNames(node) : boundVariableNames(node);
        // A name whose binding in the scope of `node` stands for a binding
        // outside it (the binding of a parameter of an enclosing function,
        // `_shadowedParameterDef()`, or a binding that boxing made for a free
        // symbol) is not bound by `node` (`valueBinderNames`).
        const binds = valueBinderNames(node, names);
        if (names.length > 0) {
          free ??= new Set(values.flatMap((value) => [...freeNamesOf(value)]));
          // A parameter of the literal is not renamed: the scope of the body
          // binds it too, and its occurrences are substituted, or matched by
          // the kept parameter, by its name. A name that `node` does not bind
          // is not renamed either: a rename would make its reads read no
          // binding.
          const capturing = binds.filter(
            (name) =>
              !bound.has(name) && !paramNames.has(name) && free!.has(name)
          );
          // Only a binder whose subtree has a substituted parameter can
          // capture: every other one keeps its name.
          if (
            capturing.length > 0 &&
            node.symbols.some((s) => substituted.includes(s))
          ) {
            // The fresh name avoids every name of the body too: the
            // substitution replaces a parameter by its name everywhere, also
            // outside this binder (a parameter `j_1` and an index `j`).
            const renamed = renameCapturingBinder(
              node,
              capturing,
              [...values, body],
              false
            );
            if (renamed === undefined) throw new UnavoidableCapture();
            return renamed;
          }
        }
        // A binding that stands for a binding outside `node`, of a name that
        // a substitution makes the variable of a binder of the body, is left
        // out of the copy of the scope: the occurrences of the name below
        // `node` read that binder, as when the body reads a name of the
        // caller's scope (`Sum(do { body + q }, (i, 1, n))` with `i` replaced
        // by `q` reads the index `q`).
        const stale =
          node.localScope === undefined
            ? []
            : names.filter(
                (name) => bindTargets.has(name) && !binds.includes(name)
              );
        const isReplaced = (name: string) =>
          bound.has(name) && substitutions[name] !== undefined;
        // The scope of a `D` or of a `Sum` does not hold the name of the
        // parameter that is its variable: the name is read from its syntax.
        const bindsReplaced =
          node.localScope !== undefined &&
          [...(declaredBinders(node, 'post')?.visibleFrom.keys() ?? [])].some(
            isReplaced
          );
        if (
          node.localScope === undefined ||
          (stale.length === 0 && !bindsReplaced && !names.some(isReplaced))
        )
          return undefined;
        const bindings = new Map(node.localScope.bindings);
        for (const name of stale) bindings.delete(name);
        // Around the binder, the name of its variable is the variable of the
        // call. A `D` that the value of the call holds unevaluated is found
        // by it to be a derivative in that variable (`isParameterAround()`). A
        // binder of the body around this one that binds the same `bind`
        // parameter is nearer: in `v => D(e, v)`, the variable around the `D`
        // is the parameter of the function.
        const rebound = [...(shadowed ?? [])]
          .filter(isReplaced)
          .map((name) => sym(substitutions[name]));
        const outer = variables.filter((name) => !rebound.includes(name));
        const parent =
          !bindsReplaced || outer.length === 0
            ? node.localScope.parent
            : callVariablesScope(ce, node.localScope.parent, outer);
        const copy = ce._fn(node.operator, [...node.ops], {
          scope: { ...node.localScope, bindings, parent },
        });
        copies.add(copy);
        return copy;
      },
      // Only the calls of `Latex` read the shadowed names of this walk.
      valueBinderNames
    );
    // A whole-signature marker on the body states an argument for each
    // parameter of this literal: the reduced literal takes one with the
    // arguments of the kept parameters only (`ascriptionForParameters()`).
    // Otherwise its canonical form refuses the marker as ill-formed.
    const reducedBody = withAscription(
      newBody,
      ascriptionForParameters(ce, lastStatement, keptPositions, restIndex)
    );
    const reduced = ce.function('Function', [
      withinCallVariables(
        ce,
        reducedBody,
        bodyScope,
        variables.filter((name) => !writtenNames.has(name))
      ),
      ...keptParams,
    ]);
    const result = apply(reduced, keptArgs, {
      ...options,
      bindParameters: undefined,
      boundVariables: bindTargets,
      exactSources:
        options.exactSources !== undefined ? keptSources : undefined,
      ...(Array.isArray(options.holdArguments)
        ? { holdArguments: keptHeld.includes(true) ? keptHeld : false }
        : {}),
    });
    // An application of the reduced literal that waits on an ordinary
    // argument is an application of this literal to the arguments as the
    // caller gave them, so that the caller's `declined` answer (the named
    // call, `selectClause()` in multi-clause.ts) takes its place, rather than
    // an `Apply` of the reduced literal with the held body substituted.
    const undecided = (value: Expression | undefined) => {
      if (!isUndecidedLiteralApplication(value, reduced)) return value;
      const whole = ce._fn('Apply', [fnExpr, ...args]);
      UNDECIDED_APPLICATIONS.add(whole);
      return whole;
    };
    if (isThenable(result))
      return (result as unknown as Promise<Expression | undefined>).then(
        undecided
      ) as unknown as Expression;
    return undecided(result);
  };

  // The element function of a lazy `Map` under `.N()` is a literal whose
  // body is the numeric marker, `NumericApproximation(e)`
  // (`lazyMapNumericApproximation` and `lazyBroadcastMap` in
  // `collection-utils.ts`). An application of this literal gives the `.N()`
  // of `e` with the arguments AS WRITTEN in place of the parameters, so that
  // `Map(f, [v]).N()` is `[f(v).N()]`. The arguments are not evaluated
  // before they are put in `e`:
  // - an exact evaluation can be slow: with `H = Sum(1/k, k, 1, 6000)`, the
  //   exact value of `H` is a rational with thousands of digits, and
  //   `Sin(H).N()` reads `H` numerically;
  // - a numeric evaluation loses the exact structure that a function reads
  //   under `.N()`: `Sin(Pi).N()` is `0` (the float of π gives `1.2e-16` at
  //   machine precision), `Floor((25! − 1)/24!).N()` is `24` (the float of
  //   the argument is `25`), and `Numerator(v).N()` is the numerator of the
  //   exact `v`.
  // `markerBody` is `e`, or `undefined` when the body is not the marker.
  const markerOp = bodyFn.ops.length === 1 ? bodyFn.ops[0] : undefined;
  const markerBody =
    markerOp !== undefined &&
    isFunction(markerOp, 'NumericApproximation') &&
    markerOp.nops === 1
      ? markerOp.op1
      : undefined;

  /**
   * The value of an application of the literal with the numeric marker
   * (`markerBody` above): the `.N()` of the marker's operand, with each
   * argument as written in place of its parameter. `undefined` when the
   * application must take the ordinary route, which evaluates the
   * arguments exactly and binds them in a call frame: an application with
   * awaited arguments, or a substitution that is not safe
   * (`substitutedBody`).
   */
  const applyMarkerBody = (
    args: ReadonlyArray<Expression>,
    options: ApplyOptions | undefined,
    iterationStatements: ReadonlyArray<Expression> | undefined
  ): Expression | undefined => {
    if (markerBody === undefined || options?.awaitStatements) return undefined;
    // The substituted body is canonicalized and evaluated in a scope whose
    // parent is the scope where the literal was defined, as a call frame is
    // (and as in `applyWrittenArguments`). A function that the body calls
    // reads the locals of that scope only through this chain:
    // `Block(Declare(c, 'real', 5), DefineFunction(h, k ↦ c + k), Map(k ↦ h(k) + 1, [1, 2]))`
    // is `[7, 8]` with `evaluateAsync({ numericApproximation: true })`.
    const callerScope = ce.context.lexicalScope;
    const capturedScope =
      definingScopeOf(ce, bodyFn.localScope!) ?? callerScope;
    // A name that an argument reads (a symbol, or the function of a call
    // such as `h(1)`) is read by name in this scope too. When the scope
    // where the literal was defined binds such a name to another definition
    // than the one the argument is bound to, the ordinary route applies: its
    // call frame reads each argument in the scope of the caller. Evaluating
    // the body in the scope of the caller instead is not sound either: for
    // a lazy `Map` read after its `Block` returned, that is the scope of the
    // reader, where the locals of the block are free symbols. An argument
    // with no name (the elements of a list of numbers) costs no lookup.
    const switchScope = capturedScope !== callerScope;
    if (
      switchScope &&
      ce._inScope(capturedScope, () =>
        args.some((arg) => readsOtherBindings(ce, arg))
      )
    )
      return undefined;
    if (switchScope)
      ce.pushScope({ parent: capturedScope, bindings: new Map() });
    try {
      const applied = substitutedBody(
        markerBody,
        args,
        options,
        iterationStatements
      );
      // As the evaluate handler of `NumericApproximation` does.
      if (applied === undefined) return undefined;
      const value = bodyResultValue(applied.N());
      return keepsLoopControl ? value : strayLoopControl(ce, value);
    } finally {
      if (switchScope) ce.popScope();
    }
  };

  /**
   * `e`, an expression of the body, with each of `values` in place of its
   * parameter, canonical. `undefined` when the substitution is not safe, and
   * the application must then take the ordinary route, which binds the
   * arguments in a call frame:
   * - a parameter that is not a plain symbol (an annotated, destructuring
   *   or rest parameter), or a count of values that is not the count of
   *   parameters: the ordinary route validates, destructures and collects;
   * - a body or a value that is not pure: a value put in two places is
   *   evaluated two times, and an effect of the body belongs in a call
   *   frame;
   * - a value that has a symbol of `e`: the substitution could put it
   *   under a binder of `e` that has the same name (the index of a `Sum`);
   * - an application with held arguments, the statements of a loop, or an
   *   active debugger, which need the call frame.
   */
  const substitutedBody = (
    e: Expression,
    values: ReadonlyArray<Expression>,
    options: ApplyOptions | undefined,
    iterationStatements: ReadonlyArray<Expression> | undefined
  ): Expression | undefined => {
    if (
      iterationStatements !== undefined ||
      options?.holdArguments ||
      restIndex >= 0 ||
      validateApplication ||
      values.length !== params.length ||
      debugStatementHook !== undefined ||
      debugStatementResultHook !== undefined ||
      !isPureComputedEffects(effectsOf(body))
    )
      return undefined;
    const bodySymbols = new Set(e.symbols);
    const written = new Map<string, Expression>();
    for (let i = 0; i < params.length; i++) {
      // A parameter with a default value is read inside its `Optional`
      // wrapper; its value is the default when the call left it out.
      const param = optionalParameterTarget(params[i]);
      const value = values[i];
      if (!isSymbol(param) || !value.isPure) return undefined;
      if (value.symbols.some((s) => bodySymbols.has(s))) return undefined;
      written.set(param.symbol, value);
    }
    // A binder of `e` that binds the name of a parameter (`x ↦ D(x^2, x)`)
    // makes the substitution not safe: its occurrences are not replaced, but
    // the value of `D`, of `Series` or of an indefinite `Integrate` is an
    // expression in that name, which then denotes the parameter. The
    // substituted `D(x^2, x)` gave `2x` under `.N()`, not the derivative at
    // the argument. The call frame replaces such occurrences.
    let bindsParameter = false;
    const applied = rewriteWithBinders(e, (sym, shadowed) => {
      if (!shadowed?.has(sym.symbol)) return written.get(sym.symbol) ?? sym;
      if (written.has(sym.symbol)) bindsParameter = true;
      return sym;
    });
    if (bindsParameter) return undefined;
    return applied.canonical;
  };

  // The one statement of the body, when the body is a single expression
  // with no return-type ascription and no `Return`.
  const onlyStatement =
    bodyFn.ops.length === 1 &&
    !isFunction(bodyFn.ops[0], 'Typed') &&
    !isFunction(bodyFn.ops[0], 'Return')
      ? bodyFn.ops[0]
      : undefined;

  /**
   * The part of an application memo key that `args` give, or `undefined`
   * when the application is not memoized: an argument is not a number
   * literal, the application runs the statements of a loop, or the body is
   * not pure. Purity is read per application (see `invoke`). The part
   * says whether the assumptions are hidden right now, and spells `-0`
   * apart from `0`, which `JSON.stringify` would collapse. It also says
   * whether the statements are awaited and the body applies an operator
   * that has only an `evaluateAsync` handler (`asyncOnly`): the synchronous
   * route leaves such an application unevaluated, and its answer must not
   * be served to the asynchronous route, or the reverse.
   */
  /** The result marker of the literal (the `Typed` last statement of the
   *  body), or `undefined`. */
  const resultMarker = isFunction(bodyFn.ops[bodyFn.ops.length - 1], 'Typed')
    ? bodyFn.ops[bodyFn.ops.length - 1]
    : undefined;
  /** `C` when a call of a constructor function applies this literal and
   *  gives its payload (`isPayloadMarkerOfApplication()`): the same literal
   *  can be the value of an ordinary function too, whose result check makes
   *  another answer, and the two answers must not be confused. */
  const payloadKey = (): string =>
    resultMarker !== undefined && isPayloadMarkerOfApplication(resultMarker)
      ? 'C'
      : '';
  const applicationMemoArgs = (
    args: ReadonlyArray<Expression>,
    iterationStatements: ReadonlyArray<Expression> | undefined,
    asyncOnly = false
  ): string | undefined =>
    iterationStatements === undefined &&
    args.every((a) => isNumber(a)) &&
    isPureComputedEffects(effectsOf(body))
      ? `${asyncOnly ? 'A' : ''}${ce._factsHidden() ? 'H' : ''}${payloadKey()}|${args
          .map((a) => (Object.is(a.re, -0) ? '-0' : JSON.stringify(a.json)))
          .join('|')}`
      : undefined;

  /**
   * Under `.N()`, the value of an application whose written arguments
   * (`ApplyOptions.exactSources`, `exactArgumentSources`) are not all
   * equal to their approximations: the `.N()` of the body with the written
   * arguments in place of the parameters (`substitutedBody`). This is what
   * the element function of a lazy `Map` does (`applyMarkerBody`), so that
   * `f(v).N()`, `Apply(f, v).N()` and `Map(f, [v]).N()` agree. The caller
   * has approximated the arguments already, and an approximation loses the
   * exact structure that the body reads under `.N()`: at machine precision
   * the float of π gives `Sin(x)` the value `1.2e-16` where `Sin(Pi).N()`
   * is `0`, and the float of `(25! − 1)/24!` is the integer 25, whose
   * numerator is 25. `undefined` when the ordinary route applies:
   * - the request is exact, or no written argument is known;
   * - each written argument is the same as its approximation (an integer,
   *   a float): the ordinary route gives the same value, and it keeps the
   *   application memo;
   * - a value has a free symbol: the ordinary route does not unroll a
   *   recursion over it (`SymbolicRecursion`);
   * - a written argument costs much to approximate a second time
   *   (`isCheapWrittenArgument`);
   * - the body has more than one statement, or it applies this literal: a
   *   recursive body runs exactly in its call frame, and memoizes its exact
   *   value (`resultStatementRequest`);
   * - the substitution is not safe (`substitutedBody`);
   * - with `awaitStatements`, a body that is not short.
   * With `awaitStatements`, the answer is a `Promise`, as on the ordinary
   * route.
   */
  const applyWrittenArguments = (
    args: ReadonlyArray<Expression>,
    options: ApplyOptions | undefined,
    iterationStatements: ReadonlyArray<Expression> | undefined
  ): Expression | undefined => {
    const sources = options?.exactSources;
    if (
      options?.numericApproximation !== true ||
      onlyStatement === undefined ||
      sources === undefined ||
      sources.length !== args.length ||
      !sources.some((s, i) => s !== undefined && !isSameWritten(s, args[i]))
    )
      return undefined;
    const values = args.map((arg, i) => sources[i] ?? arg);
    if (values.some((v) => containsFreeSymbol(v))) return undefined;
    if (!sources.every((s) => s === undefined || isCheapWrittenArgument(s)))
      return undefined;
    if (appliesLiteral(onlyStatement, fnExpr)) return undefined;
    // The asynchronous route yields between time slices while the body
    // runs. The body is evaluated here synchronously, so it must be short:
    // it applies library operators only, and no scoped operator. It must
    // also apply no operator that has only an `evaluateAsync` handler,
    // which the synchronous evaluation leaves unevaluated.
    if (
      options.awaitStatements &&
      (!isCheapWrittenArgument(onlyStatement) ||
        hasAsyncOnlyApplication(onlyStatement, true))
    )
      return undefined;
    // The application memo, as on the ordinary route (`invoke`): a body
    // with no recursion that is called many times with the same exact
    // argument under `.N()` (`f(3/7)` in each term of a sum) is evaluated
    // once. The key is spelled from the written values, and it starts with
    // `W`, so it never matches an entry of an exact request (`E`) or of an
    // ordinary numeric request (`N`), whose arguments are the
    // approximations. No key is made when the substitution below can
    // decline for a reason that changes from one call to the next (held
    // arguments, the statements of a loop, an active debugger): an entry is
    // stored only after the substitution succeeded.
    const memoArgs =
      options.holdArguments ||
      debugStatementHook !== undefined ||
      debugStatementResultHook !== undefined
        ? undefined
        : applicationMemoArgs(values, iterationStatements);
    const memoKey =
      memoArgs === undefined
        ? undefined
        : `W${ce.precision}:${ce._requestedPrecision ?? ''}${memoArgs}`;
    const hit =
      memoKey === undefined
        ? undefined
        : validApplicationMemo(ce, fnExpr)?.results.get(memoKey);
    if (hit !== undefined) {
      const value = readCachedNumericTuple(hit);
      return options.awaitStatements
        ? (Promise.resolve(value) as unknown as Expression)
        : value;
    }
    // A body that evaluates a host operator that does not state
    // `pure: true`, or the handler of one that states it but changed state,
    // is not memoized (`host-handler-changes.ts`), nor a body that read a
    // provisional answer (`store-guard.ts`).
    const guard = beginStoreGuard();
    // The substituted body is canonicalized and evaluated in a scope whose
    // parent is the scope where the literal was defined, as a call frame
    // is: a name of the body that is not a parameter (a local of the
    // `Block` that made the literal, read after the `Block` returned)
    // resolves there, not in the scope of the caller.
    const capturedScope =
      definingScopeOf(ce, bodyFn.localScope!) ?? ce.context.lexicalScope;
    ce.pushScope({ parent: capturedScope, bindings: new Map() });
    // A result that reads a frame of a call made from here is not kept by
    // the memo (`holdsFrameSince`).
    const firstFrameSerial = nextCallFrameSerial;
    let result: Expression | undefined;
    try {
      result = substitutedBody(
        onlyStatement,
        values,
        options,
        iterationStatements
      )?.N();
    } finally {
      ce.popScope();
    }
    if (result === undefined) return undefined;
    result = bodyResultValue(result);
    if (!keepsLoopControl) result = strayLoopControl(ce, result);
    // A read of a sequence term that was stopped in this application is not
    // memoized, as on the ordinary route (`sequence-read-stops.ts`).
    // A re-entrant evaluation of a lazy collection node and a re-entrant
    // read of a signature are accepted, as on the ordinary route below.
    if (
      memoKey !== undefined &&
      result.isValid &&
      guard.movedOnly('lazyValueProvisional', 'reentrantSignature') &&
      // No frame was made: the walk is not needed.
      (nextCallFrameSerial === firstFrameSerial ||
        !holdsFrameSince(result, firstFrameSerial))
    )
      applicationMemoForStore(ce, fnExpr)?.results.set(
        memoKey,
        cacheNumericTuple(result)
      );
    // The lambda is typed synchronous: a `Promise` comes back only for the
    // caller that set `awaitStatements`.
    if (options.awaitStatements)
      return Promise.resolve(result) as unknown as Expression;
    return result;
  };

  // An application of the literal, up to the evaluation of the statements of
  // its body: the value of the application when it is decided before that (an
  // error argument, a memo hit, a `Promise`), and otherwise the body to
  // evaluate, with its frame pushed.
  const prepareInvocation = (
    args: ReadonlyArray<Expression>,
    options?: ApplyOptions,
    iterationStatements?: ReadonlyArray<Expression>
  ): Expression | PreparedBody | undefined => {
    if (options?.numericApproximation === true) args = args.map(withExactRead);
    args = withDefaults(args);
    // A parameter type or a return type that does not resolve where the call
    // is made either (a misspelled name) makes the call an error, also for a
    // parameter that the bound-variable route below removes.
    if (unresolvedAnnotations.length > 0) {
      const unknownType = unresolvedAnnotationError(ce, unresolvedAnnotations);
      if (unknownType !== undefined) return unknownType;
    }
    // BOUND-VARIABLE parameters (`bindParameters`) are eliminated first, by
    // substitution: the parameter is replaced in the body by the symbol the
    // caller passed (every occurrence of the name, inner binders included —
    // see `invokeWithBoundVariables`), and the reduced literal — without that
    // parameter — is applied to the remaining arguments under the same
    // options. The caller (`selectAndApply`) has already checked that each
    // such argument is a symbol.
    if (
      options?.bindParameters !== undefined &&
      options.bindParameters.length > 0
    )
      return invokeWithBoundVariables(args, options);

    // An application with awaited statements waits until the suspended
    // application of this literal that blocks it ends (see `asyncInFlight`),
    // and then starts again.
    if (
      options?.awaitStatements === true &&
      options._effects !== undefined &&
      iterationStatements === undefined
    ) {
      const waited = afterBlockingApplications(
        ce,
        bodyFn.localScope!,
        options,
        () => lambda(args, options)
      );
      if (waited !== undefined) return waited;
    }

    // The scope the literal was defined in — the parent of every call frame
    // (step 5), and the chain a held argument's symbols must be resolvable
    // through (`inlineFrameLocals`).
    const capturedScope =
      definingScopeOf(ce, bodyFn.localScope!) ?? ce.context.lexicalScope;

    // A captured symbol that holds a value of a type other than the one the
    // body was typed with makes the call an error (`capturedValueMismatch`).
    const mismatch = capturedValueMismatch(ce, fnExpr, capturedScope);
    if (mismatch !== undefined) return mismatch;

    // A `hold` application binds each argument as WRITTEN. `.canonical` is
    // value-safe — it binds structure (a held operand reaching here from the
    // box or parse route is still unbound) but does not substitute assigned
    // symbol values — so the parameter ends up bound to the caller's
    // expression, and reading it in the body evaluates it there.
    //
    // One class of symbol IS substituted: a CALLER-FRAME binding — a hold
    // parameter of the calling function, or a `let` local of its body — that
    // the callee could not otherwise resolve, because a call frame chains to
    // the callee's DEFINING scope, never to the caller's (step 5 below). With
    // `hold p1(e) = Head(e); hold p3(x) = p1(x)`, the argument `x` names
    // p3's frame binding; left as the symbol, p1 would read it in a chain
    // that has no `x` (`Head(e)` → `Symbol`, and evaluation only half
    // resolves). Inlining that binding's value — the expression p3 itself
    // was handed — makes forwarding a held argument mean the same expression,
    // which is what call-by-name promises. Bindings the callee CAN reach
    // through its own chain (a top-level `let a`, or a frame binding of an
    // enclosing function the callee was defined inside) stay symbolic, so
    // `hold f(e) = e; f(a + 1)` still binds `e` to `a + 1`, not to `4`.
    //
    // An evaluated argument that is a lazy collection keeps the activation it
    // was made in (`lazy-view-context.ts`): the callee reads it there.
    // `i` is the position of the argument: an application can hold only the
    // arguments of some parameters (`holdsArgumentAt()`).
    const argValue = (a: Expression, i: number): Expression => {
      if (holdsArgumentAt(options, i, restIndex))
        return heldArgumentValue(ce, a, capturedScope);
      return a.evaluate();
    };
    const argumentValues = (): Expression[] =>
      mapToValues(ce, args, argValue, (i) =>
        holdsArgumentAt(options, i, restIndex)
      );
    //
    // 1/ If there are more arguments than expected, exit
    //
    // A literal with a REST parameter has no upper arity: the surplus is what
    // the rest parameter collects (below, after the error check).
    // The first surplus argument is the value of the application, as an
    // error: `h(1, 2, 3)` for a two-parameter `h` is
    // `Error("unexpected-argument", "3")` with the frame `(h, 3)`, as a call
    // of a declared function reports it (`checkArity()` marks the surplus
    // operand, and the call frames it). A call of a symbol that holds a
    // literal is not checked against the literal's arity when it is boxed
    // (an inferred signature carries no constraint), so this is where the
    // surplus is found. A literal with NO parameter, including the shorthand
    // constant function (`Apply(3, 5)` is `3`), ignores its arguments: it
    // takes the nullary route above, not this one. See `docs/ERROR-MODEL.md`
    // §1.
    if (restIndex < 0 && args.length > params.length) {
      const frame = options?.arityFrame;
      return withErrorFrames(
        ce.error('unexpected-argument', args[params.length].toString()),
        frame === undefined
          ? []
          : [
              {
                operator: frame.operator,
                index: frame.firstArgumentIndex + params.length,
              },
            ]
      );
    }

    //
    // 2/ An argument that is — or embeds — an `Error` (rung 2 of the
    //    error-propagation design): the application evaluates to that error
    //    value, and the body never runs. Under the `'bind'` policy the caller
    //    is an observer that has already decided on the error (a `Match` case),
    //    so it is bound like any other value.
    //
    if (errorPolicy === 'bubble') {
      const err = firstErrorArg(args);
      if (err !== undefined) return err;
      // Not dead: `errorValue` does NOT descend into collection values, so an
      // argument like `[1, "a" + 1]` is invalid without yielding an error to
      // bubble. A `List` or `Set` literal whose only errors are failed cells
      // is a collection value (`isFrozenArgument()` is `false` for it): the
      // body runs with it, as a `Map` callback receives the inner list of
      // `[[1, "a" + 1], [3]]` and `(u) => 1` gives `1` for it. So is a
      // `Dictionary` with a failed entry. Any other invalid argument (a
      // `Tuple` with a failed coordinate) FREEZES the application
      // (`docs/ERROR-MODEL.md` §3), so the body does not run for it.
      if (ce.strict && args.some((x) => isFrozenArgument(x))) return undefined;
    }

    //
    // 2b/ A REST parameter collects every argument from its own position
    //     onwards into ONE `List` argument (empty when the call supplies
    //     none). After this collapse the call is an ordinary saturated
    //     `params.length`-ary one, so steps 3 to 5 need no rest-specific case.
    //     A call with fewer arguments than the FIXED parameters takes the
    //     currying path below instead, where the rest parameter is carried
    //     into the residual literal unchanged.
    //
    // The collapse itself happens in step 4, AFTER the arguments are
    // evaluated and checked: packing the raw trailing arguments first hid an
    // argument that only became an error when evaluated (`boom() |> ((...r)
    // => 42)` on the held pipe route ran the body), because the error check
    // does not look inside the packed arguments.
    const saturated =
      restIndex >= 0 ? args.length >= restIndex : args.length >= params.length;

    //
    // 3/ If there are fewer arguments than expected, curry the function
    //
    if (!saturated) {
      // G5 (§2.5): a GENERIC literal is not curried. The residual literal has
      // no honest type — a variable consumed by the supplied prefix occurs
      // nowhere in the remaining arrow, so the clause is unsolvable. Fires on
      // the polytype marker regardless of `hasAnnotatedParam`: erasure leaves a
      // generic literal with no annotated parameter at all, so the prefix
      // validation below never runs for one. (Measured before the guard: the
      // residual was built by re-attaching the FULL n-ary marker onto the
      // (n-k)-ary curried literal, whose §2.3 arity check then rejected it —
      // `(_1) => Error("A function-literal signature marker must be …")`,
      // an error buried in the body rather than a diagnostic on the call.)
      // Partial INSTANTIATION is the principled lift; recorded as future work.
      if (isGenericLiteral)
        return ce.error(GENERIC_PARTIAL_APPLICATION_MESSAGE, expr.toString());

      // A function that holds its arguments is not curried: its partial
      // application is the `missing` error of the first absent argument,
      // with the frame of that argument (as `unexpected-argument` above),
      // unless a supplied argument is already an error: step 2 above returns
      // that error first, and it is the value. The
      // residual below is an ordinary function literal: a call of it
      // evaluates its own argument, and the `Apply` in its body evaluates
      // the held prefix. So its value could differ from the full call: with
      // `hf(a, b) = Head(a)` held and `c := 3`, the full call `hf(c + 1, 0)`
      // is `Add`, and a call of the residual of `hf(c + 1)` with `0` was
      // `Integer`.
      //
      // This line gives the error for a `lazy` operator whose `evaluate` is
      // a function literal and whose signature is not declared. The other
      // held routes do not come here: a declared signature, and an Epsil
      // `hold` function (`selectAndApply` in `multi-clause.ts`), check the
      // arity of the call first, and put `Error("missing")` in the place of
      // the absent argument. The three routes give the same error value.
      if (options?.holdArguments) {
        const frame = options.arityFrame;
        return withErrorFrames(
          ce.error('missing'),
          frame === undefined
            ? []
            : [
                {
                  operator: frame.operator,
                  index: frame.firstArgumentIndex + args.length,
                },
              ]
        );
      }

      // Evaluate the supplied arguments in the calling scope
      let evaluatedKnownArgs = argumentValues();

      // An argument that only became an error when EVALUATED (`f(g(1))` with
      // `g(1)` failing) bubbles like a literal one — see step 2.
      if (errorPolicy === 'bubble') {
        const err = firstErrorArg(evaluatedKnownArgs);
        if (err !== undefined) return err;
      }

      // Validate the applied prefix against the declared parameter types
      // (§6.4/§6.5). On mismatch, return the inert application with the
      // error-marked arguments. This form is internal: each route that
      // calls a literal gives the error itself as the value of the call
      // (`refusedLiteralArgumentError` and `_refusedArgumentError`,
      // `boxed-expression/boxed-function.ts`; `docs/ERROR-MODEL.md`).
      if (ce.strict && hasAnnotatedParam && _validateArguments) {
        const fullSig = acceptNaNAtNumericParams(
          relaxBareParams(parameterSignature()),
          evaluatedKnownArgs
        );
        if (typeof fullSig !== 'string' && fullSig.kind === 'signature') {
          const prefixSig: Type = {
            kind: 'signature',
            // A parameter declared `broadcastable<T>` is checked by the full
            // call, which maps a list or a tuple there (`applyLiteralMaps`,
            // `library/core.ts`): the residual holds the argument whole.
            args: (fullSig.args ?? [])
              .slice(0, args.length)
              .map((p) =>
                typeof p.type === 'object' && p.type.kind === 'broadcastable'
                  ? { ...p, type: 'any' as Type }
                  : p
              ),
            // The arrow's `where` clause is an adjunct field: a signature
            // rebuilt field-by-field carries it (the rebuild invariant).
            ...(fullSig.typeParams !== undefined
              ? { typeParams: fullSig.typeParams }
              : {}),
            result: fullSig.result,
          };
          const validated = _validateArguments(
            ce,
            evaluatedKnownArgs,
            prefixSig,
            undefined,
            undefined,
            undefined,
            argumentChecks(LITERAL_ARGUMENT_CHECKS, options, restIndex)
          );
          if (validated !== null) {
            // Any invalid operand: mismatch — return the inert application.
            // A `List` or `Set` with a failed cell, or a `Dictionary` with a
            // failed entry that fits its parameter, is a value (see step 2).
            const checked = checkFailedDictionaries(ce, validated, prefixSig);
            if (checked.some((x) => isFrozenArgument(x)))
              return ce._fn('Apply', [fnExpr, ...checked]);
            // All valid: an operand was substituted (e.g. devolved); proceed
            // with the substituted arguments.
            evaluatedKnownArgs = [...validated];
          }
        }
      }

      // Generate unique parameter names for the remaining (unapplied)
      // params. A name must also differ from every symbol of the supplied
      // arguments: the residual passes them next to its own parameters, so
      // with `A = (x, y) ↦ x + y`, `A(_1)` would otherwise be
      // `(_1) ↦ Apply(A, _1, _1)`, which gives `4`, not `_1 + 2`, for `2`.
      // A name must also differ from every symbol of a default value: the
      // residual keeps the defaults of its parameters, and a default that
      // names one of them is refused (`(x, k = _1) => x * k` with no
      // argument would otherwise give `(_2, Optional(_1, _1))`).
      const unappliedParams = params.slice(args.length);
      const allSymbols = new Set([
        ...body.symbols,
        ...functionLiteralBoundNames(params),
        ...evaluatedKnownArgs.flatMap((arg) => arg.symbols),
        ...params.flatMap((p) => optionalParameterDefault(p)?.symbols ?? []),
      ]);
      const extraSymbols = unappliedParams.map((_, i) => {
        let name = `_${i + 1}`;
        let counter = 0;
        while (allSymbols.has(name)) name = `_${i + 1}_${counter++}`;
        allSymbols.add(name);
        return ce.symbol(name, { canonical: false });
      });

      // The curried literal's remaining params keep their annotations (§6.5
      // point 2): an unapplied `["Typed", p, T]` is re-wrapped around the fresh
      // symbol with its original (already-normalized) type operand.
      //
      // An unapplied DESTRUCTURING parameter becomes the single fresh symbol:
      // the residual re-applies the ORIGINAL literal, which does its own
      // destructuring, so the residual's parameter receives the tuple whole.
      //
      // An unapplied REST parameter stays a rest parameter in the residual:
      // its fresh symbol is re-wrapped in `Spread`, so the residual still has
      // no upper arity and still binds a tuple of whatever the saturating call
      // supplies.
      //
      // An unapplied parameter with a default value keeps its `Optional`
      // wrapper and its default operand in the residual: the residual of
      // `((x, k = 2) => x * k)()` is `(_1, Optional(_2, 2)) => Apply(lit, _1,
      // _2)`, so a call of the residual with one argument gives `k` its
      // default.
      //
      // An unapplied parameter declared `broadcastable<T>` becomes the bare
      // fresh symbol: the residual binds its argument whole (P1), and the
      // original literal maps once over all the arguments, so the curried
      // value equals the full call (`L(x: broadcastable<real>, y:
      // broadcastable<real>)` gives `L([1, 2])([10, 20])` `[11, 22]`, as
      // `L([1, 2], [10, 20])`, not a 2×2 list).
      const extras = unappliedParams.map((param, i) => {
        if (isRestParameter(param))
          return ce._fn('Spread', [extraSymbols[i]], { canonical: false });
        const target = optionalParameterTarget(param);
        const fresh =
          isFunction(target, 'Typed') && !isBroadcastable(param)
            ? ce._fn('Typed', [extraSymbols[i], target.op2], {
                canonical: false,
              })
            : extraSymbols[i];
        const d = optionalParameterDefault(param);
        return d === undefined
          ? fresh
          : ce._fn('Optional', [fresh, d], { canonical: false });
      });

      // The residual is DEFERRED for every body (`docs/EFFECTS-MODEL.md`,
      // "Currying / partial application"): it re-applies the ORIGINAL literal
      // to the prefix once the last argument arrives, so `(a, b) ↦ body`
      // applied to `1` becomes `(_1) ↦ Apply((a, b) ↦ body, 1, _1)`. The body
      // is not evaluated at partial application, for two reasons:
      //
      // - An effectful body would fire its effects at partial application,
      //   and again at saturation.
      // - A pure body evaluated with only the prefix is simplified before the
      //   remaining arguments are known, so the curried value could differ
      //   from the full call: with `M = (x, y) ↦ x·y`, `Apply(Apply(M, 0), ∞)`
      //   was `0`, but `Apply(M, 0, ∞)` is `NaN`. A block local that
      //   the body reads was also read at partial application, not at the
      //   call that supplies the last argument.
      //
      // Re-application, not a substitution of the prefix VALUES into the
      // body, keeps the body untouched, and the binding of the parameters
      // goes through the same scope machinery as a saturated call.
      //
      // The prefix ARGUMENTS are evaluated here (above): producing an operand
      // is not the body's effect, and eager operands are evaluated at the
      // call that supplies them.
      //
      // A fresh symbol standing for an unapplied REST parameter holds the
      // TUPLE of the trailing arguments, so it is passed on as `Spread(sym)`
      // — spliced back into an argument run by the enclosing call — rather
      // than as one tuple argument, which the original literal would have
      // collected into a tuple of a tuple.
      const deferred = ce._fn(
        'Apply',
        [
          fnExpr,
          ...evaluatedKnownArgs,
          ...unappliedParams.map((param, i) =>
            isRestParameter(param) ? extras[i] : extraSymbols[i]
          ),
        ],
        { canonical: false }
      );
      // The return ascription is not copied when the literal has a
      // parameter declared `broadcastable<T>`: a call can map there, and the
      // original literal checks the ascription in each cell.
      const returnTypeOp = params.some(isBroadcastable)
        ? undefined
        : ascriptionForParameters(
            ce,
            lastStatement,
            unappliedParams.map((_, i) => args.length + i),
            restIndex
          );
      return ce.function('Function', [
        returnTypeOp !== undefined
          ? ce._fn('Typed', [deferred, returnTypeOp], { canonical: false })
          : deferred,
        ...extras,
      ]);
    }

    // Under `.N()`, an application whose written arguments are not their
    // approximations puts the written arguments in its body
    // (`applyWrittenArguments`). This is tried before `applyMarkerBody`, which
    // reads `args`: for a literal with the numeric marker that is applied
    // under a numeric request (`N(Map(f, xs))` applies the element function of
    // `Map(f, xs).N()` in an `N`), `args` holds the approximations.
    const writtenValue = applyWrittenArguments(
      args,
      options,
      iterationStatements
    );
    if (writtenValue !== undefined) return writtenValue;

    // The element function of a lazy `Map` under `.N()` puts the arguments
    // as written in its body (`applyMarkerBody`).
    const markerValue = applyMarkerBody(args, options, iterationStatements);
    if (markerValue !== undefined) return markerValue;

    //
    // 4/ Evaluate arguments in the calling scope before switching context
    //
    // An argument that evaluates to an absent value (`At(L, 100)`) is passed
    // as it is, also at a parameter with a default.
    let evaluatedArgs: Expression[] = argumentValues();

    // An argument that only became an error when EVALUATED (`f(g(1))` with
    // `g(1)` failing) bubbles like a literal one — see step 2.
    if (errorPolicy === 'bubble') {
      const err = firstErrorArg(evaluatedArgs);
      if (err !== undefined) return err;
    }

    // Under `.N()`, a parameter of a body that applies a jump function is
    // bound to the exact value of its written argument when that value costs
    // little (`exactBoundArguments`).
    if (iterationStatements === undefined && !options?.holdArguments)
      evaluatedArgs = exactBoundArguments(ce, body, evaluatedArgs, options);

    // An absent value at a numeric or a point parameter makes the call
    // `Missing` (see `absentResultParamIndexes`). An error argument outranks
    // it (above).
    if (absentResultParamIndexes.some((k) => isAbsentSymbol(evaluatedArgs[k])))
      return ce.Missing;

    // The rest collapse announced in step 2b: the evaluated trailing
    // arguments become ONE `List` argument, so the binding below is an
    // ordinary `params.length`-ary one.
    const uncollapsedArgs = evaluatedArgs;
    if (restIndex >= 0)
      evaluatedArgs = [
        ...evaluatedArgs.slice(0, restIndex),
        ce.function('List', evaluatedArgs.slice(restIndex)),
      ];
    // The written arguments behind `evaluatedArgs`, one for each parameter
    const writtenSources =
      restIndex >= 0
        ? collectedRestSource(
            ce,
            options?.exactSources,
            uncollapsedArgs,
            restIndex
          )
        : options?.exactSources;

    //
    // 4b/ In strict mode, validate the evaluated arguments against the
    //     literal's declared parameter types (only when the literal carries at
    //     least one annotated parameter — untyped literals skip this entirely,
    //     §6.4). On mismatch, return the inert application carrying the
    //     error-marked arguments. This form is internal: each route that
    //     calls a literal (`Apply`, a named call, a mapped list cell) gives
    //     the error itself as the value of the call
    //     (`refusedLiteralArgumentError` and `_refusedArgumentError`,
    //     `boxed-expression/boxed-function.ts`; `docs/ERROR-MODEL.md`).
    //
    if (ce.strict && validateApplication && _validateArguments) {
      const signature = acceptNaNAtNumericParams(
        relaxBareParams(parameterSignature()),
        evaluatedArgs
      );
      const validated = _validateArguments(
        ce,
        evaluatedArgs,
        signature,
        undefined,
        undefined,
        undefined,
        argumentChecks(
          options?.mapElement === true
            ? MAP_ELEMENT_CHECKS
            : LITERAL_APPLICATION_CHECKS,
          options,
          restIndex
        )
      );
      if (validated !== null) {
        // Any invalid operand: mismatch — return the inert application.
        // A `List` or `Set` with a failed cell, or a `Dictionary` with a
        // failed entry that fits its parameter, is a value (see step 2).
        const checked = checkFailedDictionaries(ce, validated, signature);
        if (checked.some((x) => isFrozenArgument(x)))
          return ce._fn('Apply', [fnExpr, ...checked]);
        // All valid: an operand was substituted (e.g. devolved); proceed with
        // the substituted arguments.
        evaluatedArgs = [...validated];
      }
    }

    // An argument with no concrete value whose type does not show that it fits
    // the annotation of the author: the application waits, and a later
    // evaluation checks the value. With `h = (k: integer) ↦ 2k` and `m` with
    // no value, the result `2m` would hold no trace of the annotation, and
    // after `m := 1.5` it would give `3`, where `h(1.5)` is an
    // `incompatible-type` error. The inert form holds the arguments as the
    // call gave them, because a later application collects a rest parameter
    // again. Held arguments are expressions and not values, so they are not
    // checked here. (`docs/ERROR-MODEL.md`, "A symbolic argument whose type
    // does not decide".)
    //
    // The element of a map (`mapElement`) waits only for an argument at a
    // parameter that maps one rank (`broadcastable<T>` where `T` can hold a
    // list, `oneRankParamIndexes`), as `ApplyWhole`, which binds its
    // arguments whole when it is evaluated again: `Apply` would map a list
    // value at that parameter. Both routes of such a map (the eager loop and
    // the lazy `Map`) apply the literal with `ApplyWhole`, so they give the
    // same cell. At any other parameter, the element of a map applies the
    // body: with `h(k: broadcastable<integer>) = 2k` and `m` with no value,
    // `h([m, 1])` is `[2m, 2]`.
    const undecidedSignature = (): Type => {
      const sig = parameterSignature();
      // A held argument is an expression, not a value: its slot decides
      // nothing.
      if (options?.mapElement !== true)
        return relaxParamSlots(sig, [
          ...unannotatedParamIndexes,
          ...params.flatMap((_, i) =>
            holdsArgumentAt(options, i, restIndex) ? [i] : []
          ),
        ]);
      const oneRank = oneRankParamIndexes(sig);
      return relaxParamSlots(
        sig,
        params.flatMap((_, i) =>
          oneRank.includes(i) && !unannotatedParamIndexes.includes(i) ? [] : [i]
        )
      );
    };
    if (
      ce.strict &&
      hasAuthorAnnotation &&
      // An application that holds every argument never waits. One that
      // holds only some waits on an ordinary argument: the multi-clause
      // selector, its only source, gives `apply()` the named call as its
      // `declined` answer, which takes the place of the `Apply` below and
      // keeps the held arguments held.
      options?.holdArguments !== true &&
      _declaredArgumentUndecided?.(undecidedSignature(), evaluatedArgs)
    ) {
      const undecided = ce._fn(
        options?.mapElement === true ? 'ApplyWhole' : 'Apply',
        [fnExpr, ...uncollapsedArgs]
      );
      UNDECIDED_APPLICATIONS.add(undecided);
      return undecided;
    }

    // A pure literal over number-literal arguments: answer a memoized result
    // of the same application taken earlier in this evaluation (see
    // `IComputeEngine._applicationMemo`). Purity is read HERE, per
    // application, not when this wrapper was built — the wrapper is built
    // once per definition, and a callee the body applies may have been
    // redefined impure since (`effectsOf` is memoized, so the read is
    // cheap). The key carries the numeric-approximation flag — the exact
    // and the `.N()` answers differ — and spells `-0` apart from `0`, which
    // `JSON.stringify` would collapse. It also carries whether the
    // assumptions are hidden right now: a body that reads a symbol whose
    // value an `assume(x = …)` put in force answers differently inside a
    // fact-blind bracket, and the two answers must not be confused
    // (`docs/plans/2026-08-30-assumptions-memo-inventory.md`). Both keys,
    // the numeric key and the exact key, also carry the precision of the
    // engine and the digits that an enclosing `N(x, n)` requests: `N(x, n)`
    // computes at `n` digits with no reset of the engine
    // (`_withTransientPrecision`), thus the stamps of the memo do not
    // change, and a value computed at one precision must not be served at
    // another. The exact key needs them too: an exact evaluation can give a
    // float (a body `N(Pi)`), and the body of a function that a numeric
    // request applies runs through the exact route first.
    const precisionKey = `${ce.precision}:${ce._requestedPrecision ?? ''}`;
    // On the asynchronous route, does the body apply an operator that has
    // only an `evaluateAsync` handler, directly or through a helper
    // function (`hasAsyncOnlyApplication`)? The synchronous route leaves
    // such an application unevaluated. The application memo then keeps the
    // answers of the two routes apart (`applicationMemoArgs`), and the
    // list-recursion plan below, which runs its steps synchronously, is
    // not used.
    const asyncOnly =
      options?.awaitStatements === true && hasAsyncOnlyApplication(body, true);
    // A recorded written argument that is not its approximation
    // (`exactArgumentSources`) can change the value of the body near a
    // jump, so the key spells it too (`S`): a call `r(29.5)` that a float
    // wrote does not read the value of a call whose `29.5` stood for
    // `(25! − 1)/(2·24!) + 17`, and a tree recursion over such an argument
    // still reads its repeated calls from the memo. A source that reads a
    // variable (`a/2` for a global `a`) has another value after an
    // assignment to `a`, and the same text: no memo then.
    const baseMemoArgs = applicationMemoArgs(
      evaluatedArgs,
      iterationStatements,
      asyncOnly
    );
    const differing =
      baseMemoArgs === undefined || writtenSources === undefined
        ? []
        : writtenSources.filter(
            (s, i): s is Expression =>
              s !== undefined &&
              evaluatedArgs[i] !== undefined &&
              !isSameWritten(s, evaluatedArgs[i])
          );
    const memoArgs =
      differing.length === 0
        ? baseMemoArgs
        : differing.some((s) => readsVariable(ce, s))
          ? undefined
          : `${baseMemoArgs}S${writtenSources!
              .map((s) => (s === undefined ? '' : JSON.stringify(s.json)))
              .join('|')}`;
    const numeric = options?.numericApproximation === true;
    const memoKey =
      memoArgs === undefined
        ? undefined
        : `${numeric ? 'N' : 'E'}${precisionKey}${memoArgs}`;
    if (memoKey !== undefined) {
      const hit = validApplicationMemo(ce, fnExpr)?.results.get(memoKey);
      if (hit !== undefined) return readCachedNumericTuple(hit);
    }
    // The result is not memoized when the store guard refuses it
    // (`store-guard.ts`). For example, a read of a sequence term that is
    // stopped in this application (too many terms, or a recursion that is
    // too deep) declines the term for this read only, and a later
    // application can give the term (see `sequence-read-stops.ts`). A body
    // that evaluates a host operator that does not state `pure: true`, or
    // the handler of one that states it but changed state, is not memoized
    // either (`host-handler-changes.ts`).
    const guard = beginStoreGuard();

    // A recursive definition is not unrolled symbolically: a re-entrant
    // application with an argument that contains a free symbol, whose value
    // contains a free symbol too and is not a part of an argument, abandons
    // the outermost application of this literal, which stays inert, unless
    // the application walks down an argument of its caller (see
    // `SymbolicRecursion`; the value is tested in `conclude`). Ground
    // arguments never abandon anything. An application is re-entrant when an
    // application of this literal is still in its synchronous part
    // (`activeApplications`), or when it is inside an awaited application of
    // this literal, whose body runs in later time slices
    // (`insideAwaitedApplication`). Such an application that reaches the
    // recursion limit, a recursion with no base case (`u(x) := u(x)` with
    // `u(y)`), declines the same way: it gives no value.
    const reentrant =
      (activeApplications.get(fnExpr.hash) ?? 0) > 1 ||
      insideAwaitedApplication(
        fnExpr.hash,
        options?._contextStack ?? ce._evalContextStack
      );
    const symbolicReentry =
      reentrant && evaluatedArgs.some((a) => containsFreeSymbol(a));
    // The frame of the application that makes this one, read before the
    // frame of this one is pushed, and its arguments.
    const caller = reentrant
      ? callerFrame(fnExpr.hash, options?._contextStack ?? ce._evalContextStack)
      : undefined;
    const callerArgs =
      symbolicReentry && caller !== undefined
        ? callFrameArguments.get(caller)
        : undefined;
    // The signal of a decline, for the outermost application that
    // `symbolicRecursionTarget()` gives. `contexts` are the enclosing
    // contexts of this application.
    const symbolicRecursion = (
      contexts: ReadonlyArray<{ lexicalScope: Scope; name?: string }>
    ) => new SymbolicRecursion(symbolicRecursionTarget(fnExpr.hash, contexts));
    const boundVariables = options?.boundVariables;
    const abandons = (value: Expression): boolean =>
      symbolicReentry &&
      containsFreeSymbol(value, boundVariables) &&
      // `symbolicReentry` counts the variable of the call too: such a
      // recursion still declines at the recursion limit.
      (boundVariables === undefined ||
        evaluatedArgs.some((a) => containsFreeSymbol(a, boundVariables))) &&
      !isPartOfArgument(value, evaluatedArgs, boundVariables !== undefined) &&
      !walksDownArgument(evaluatedArgs, callerArgs);

    // The value of an equal recursive application, when the application memo
    // does not serve this one (see `SharedCalls`). The test of the value is
    // made again, because it reads the arguments of the caller.
    const shared =
      caller !== undefined &&
      memoKey === undefined &&
      iterationStatements === undefined &&
      debugStatementHook === undefined &&
      debugStatementResultHook === undefined &&
      !cacheOff('appmemo') &&
      !staticViewDiverges(ce)
        ? sharedCallsFrom(caller, fnExpr)
        : undefined;
    const sharedRequest =
      shared !== undefined &&
      refreshSharedCalls(shared, fnExpr) &&
      evaluatedArgs.every(
        (a) => isShareableArgument(a) && isPureBesideUndefinedCalls(a)
      ) &&
      writtenSources?.some(
        (s, i) => s !== undefined && !isSameWritten(s, evaluatedArgs[i])
      ) !== true
        ? [
            numeric ? 'N' : 'E',
            precisionKey,
            asyncOnly ? 'A' : '',
            ce._factsHidden() ? 'H' : '',
            payloadKey(),
            JSON.stringify(options?.holdArguments ?? false),
          ].join('|')
        : undefined;
    if (shared !== undefined && sharedRequest !== undefined) {
      const hit = readSharedCall(shared, sharedRequest, evaluatedArgs);
      if (hit !== undefined) {
        if (abandons(hit)) throw symbolicRecursion(ce._evalContextStack);
        return readCachedNumericTuple(hit);
      }
    }
    const declinesBefore = symbolicRecursionDeclines;

    // A list-producing recursion can run one ordinary call frame per step.
    // Analyze current bindings and effects here, after argument validation,
    // instead of changing the stored definition or trusting assignment-time
    // purity. Private step results never enter the application memo.
    if (
      iterationStatements === undefined &&
      !options?.holdArguments &&
      evaluatedArgs.length === params.length &&
      evaluatedArgs.every(isNumber) &&
      !asyncOnly &&
      debugStatementHook === undefined &&
      debugStatementResultHook === undefined
    ) {
      const plan = listRecursionPlan(fnExpr);
      if (plan !== undefined) {
        const result = evaluateListRecursion(
          plan,
          evaluatedArgs,
          (next, step) =>
            invoke(
              next,
              { ...options, numericApproximation: false },
              step === undefined ? bodyFn.ops : [step]
            )
        );
        return result !== undefined && numeric
          ? evaluateInOwnBindings(ce, result, { numericApproximation: true })
          : result;
      }
    }

    //
    // 5/ Create a fresh scope per call with parent = the defining scope.
    //    bodyFn.localScope.parent is the scope where the Function was defined.
    //    This gives true lexical scoping: the fresh scope chain is
    //    [fresh scope (params)] -> [defining scope] -> ...
    //    The calling scope is never in the chain. (`capturedScope` is
    //    computed at the top of `invoke`: the hold-argument inlining above
    //    needs it before any argument is bound.)
    //
    const freshScope: Scope = {
      parent: capturedScope,
      bindings: new Map(),
    };
    // The serial number of this frame: a result that reads this frame, or a
    // frame made after it, is not kept by the application memo
    // (`holdsFrameSince`).
    const firstFrameSerial = nextCallFrameSerial;
    addCallFrame(freshScope);
    callFrameLiterals.set(freshScope, fnExpr);
    if (shared !== undefined) callFrameSharedCalls.set(freshScope, shared);
    if (symbolicReentry) symbolicReentryFrames.add(freshScope);
    // No frame reads this scope until it is pushed (`pending-call-scopes.ts`).
    notePendingCallScope(freshScope);

    // Declare parameters in the fresh scope. Annotated parameters are declared
    // with their declared type, non-inferred (§6.4); bare parameters stay
    // inferred as before. A DESTRUCTURING parameter binds one name per pattern
    // leaf, taken from the matching component of its (tuple) argument; a shape
    // mismatch is an error value and the body never runs.
    const bound = parameterBindings(params, evaluatedArgs);
    if (bound.error !== undefined) return bound.error;
    const leaves = bound.leaves;
    const paramNames = leaves.map((l) => l.name);
    const parameterValues = new Map<BoxedValueDefinition, Expression>();
    for (const leaf of leaves)
      // Arguments were validated in step 4b, so a strict-mode typed binding
      // is known compatible.
      declareParameterActivation(
        ce,
        leaf.name,
        leaf.site,
        leaf.value,
        freshScope,
        bodyScope,
        parameterValues
      );
    holdBodyLocals(freshScope, bodyScope, bodyFn, parameterValues);
    // The written argument behind a plain parameter's activation, for the
    // exact re-read of a jump in the body (`ApplyOptions.exactSources`,
    // `exact-argument-source.ts`), or behind a name of a destructured one.
    if (writtenSources !== undefined) {
      const components = destructuredSources(params, writtenSources);
      for (const leaf of leaves) {
        const source =
          leaf.index === undefined
            ? components.get(leaf.name)
            : writtenSources[leaf.index];
        if (source === undefined) continue;
        const activation = freshScope.bindings.get(leaf.name);
        if (activation !== undefined && isValueDefinitionHalf(activation))
          setExactArgumentSource(freshScope, activation.value, source);
      }
    }

    // The body scope is being applied: the static view reads that
    // (`appliedBodyScopes`).
    enterAppliedBodyScope(bodyScope);
    noteBodyScopeApplied(ce, bodyScope);
    noteCallFrame(freshScope, bodyScope);

    // Are the statements awaited (`awaitStatements`)? An argument can have
    // a free symbol: a recursive application in the body finds the frame of
    // this application on its context stack (`awaitedFrames`) and abandons
    // this application, as on the synchronous route. An application that
    // another suspended application of this literal blocks waited at the
    // start of `invoke` (see `asyncInFlight`), so none blocks this one now;
    // the test is repeated, and a blocked application runs synchronously.
    const awaiting =
      options?.awaitStatements === true &&
      options._effects !== undefined &&
      iterationStatements === undefined &&
      blockingAsyncApplication(
        bodyFn.localScope!,
        options._contextStack ?? ce._evalContextStack
      ) === undefined;
    // An application whose statements are awaited puts its call frame on
    // its own copy of the evaluation-context stack, as the asynchronous
    // route of a named function does (`applyAwaiting`). The caller can start
    // another application on its stack while this one is suspended (the
    // elements of a broadcast): that one must not find the frame of this one
    // on its stack, which would read as a recursive call in this frame
    // (`blockingAsyncApplication()`), and a frame that it pushes must not
    // cover the frame of this one.
    const enclosingStack = ce._evalContextStack;
    const ownStack = awaiting ? copyContextStack(enclosingStack) : undefined;
    if (ownStack !== undefined) ce._evalContextStack = ownStack;

    // Push fresh scope and evaluate block contents directly.
    // We evaluate bodyFn.ops (the Block's children) rather than calling
    // body.evaluate() — see evaluateStatements JSDoc for why.
    // Named 'call': a function-application activation frame. The debugger's
    // statement hook uses this to delimit stack frames (one per
    // activation — nested unnamed Block/loop contexts group into it).
    // The views that this call makes are counted: when none was made, the
    // end of the call does not walk the substituted result.
    const viewSerial = lazyViewRecordSerial();
    if (args.some((a) => a.isCollection === true && !isString(a)))
      COLLECTION_ARGUMENT_FRAMES.set(freshScope, evaluatedArgs);
    // `cleanup` removes the entry: a function value that the body returns can
    // keep the frame, which must not keep the arguments too.
    if (evaluatedArgs.some((a) => isFunction(a) || isDictionary(a)))
      callFrameArguments.set(freshScope, {
        args: evaluatedArgs,
        caller: callerArgs,
      });
    ce.pushScope(freshScope, 'call');
    // The scope holds the values of the parameters: its pop must advance the
    // cache version (see `_bindsValues`).
    ce.context._bindsValues = true;
    // A held argument is an expression of the caller: while the body
    // evaluates it, the test of a recursion does not see this application,
    // so an application of this literal in the argument (`id(id(x + 1))`
    // with `hold id(e) = e`) is not a recursion (`held-argument-reads.ts`).
    // `cleanup` removes the records.
    const releaseHeldArguments = options?.holdArguments
      ? leaves
          .filter((leaf) =>
            leaf.index === undefined
              ? options.holdArguments === true
              : holdsArgumentAt(options, leaf.index, restIndex)
          )
          .map((leaf) => {
            const binding = freshScope.bindings.get(leaf.name);
            if (binding !== undefined && 'value' in binding)
              markHeldParameter(binding.value, leaf.value);
            return registerHeldArgument(leaf.value, {
              suspendCount: () => suspendApplicationCount(fnExpr.hash),
              frame: freshScope,
            });
          })
      : undefined;
    let result: Expression;
    // The numeric request, when the last statement of the body takes it
    // itself (see `resultStatementRequest`). A list-producing recursion
    // runs its private step statements exactly, whatever the request.
    const statementRequest =
      iterationStatements === undefined
        ? resultStatementRequest(fnExpr, bodyFn.ops, options)
        : undefined;
    // The exact answer of a numerically requested application, kept for
    // the memo (see the numeric pass below). There is none when the last
    // statement of the body took the numeric request itself.
    let exactResult: Expression | undefined = undefined;
    // What follows the statements runs the same on both routes: `settle` in
    // the frame, `cleanup` when the frame leaves, `conclude` after.
    const settle = (statements: Expression): void => {
      result = unwrapReturn(ce, statements, keepsLoopControl);

      // A function body whose final value is a *bare symbol* bound to a
      // user-defined function literal (`helper(x) = …`, which creates an
      // operator definition local to this call frame) must return that
      // function as a first-class value so it can escape the frame. The
      // operator definition is unreachable once the frame is popped, but its
      // stored literal (`_lambdaLiteral`) is a plain value. Resolve it here,
      // while the frame is still pushed and the definition is reachable.
      // (Built-in operators are not lambdas and are unaffected.)
      result = resolveEscapingLambda(ce, result);

      // A held view of the body gets a record of this call, before the
      // substitution below, which carries it.
      result = adoptHeldLazyViews(
        ce,
        result,
        body,
        ce._evalContextStack,
        freshScope
      );
      result = freshBodyView(ce, result, body);

      // Substitute unresolved parameter occurrences with their final values.
      // Match the literal's binding: a same-named free symbol from an argument
      // or a nested lambda denotes a different binding and must stay unchanged.
      // See docs/SCOPING-MODEL.md, "Symbol identity" and "Callable resolution".
      if (hasReferencedName(result, paramNames)) {
        // ONE binding per parameter — the literal's own, which the frame
        // holds with the value of this call (`declareParameterActivation`).
        // The raw-occurrence case is name-keyed — a raw symbol carries no
        // binding at all.
        //
        // The value substituted is the parameter's value when the call ends,
        // which the frame holds: the body may have assigned the parameter
        // (`a ↦ Block(Assign(a, [7, 8]), Map(u ↦ 2u, a))`), and the lazy
        // `Map` it returns reads `[7, 8]`, as `Reverse(a)` in the same place
        // does. The argument is the value only when the frame holds none.
        //
        // A result that is evaluated after the call takes the exact value of
        // a parameter that holds the float of its argument
        // (`exactParameterValue()`).
        const subs: ParameterSub[] = [];
        const readsExact =
          hasExactSourceEntries(freshScope) &&
          readsExactParameters(ce, result, paramNames);
        for (const leaf of leaves) {
          if (!hasReferencedName(result, leaf.name)) continue;
          const frame = freshScope.bindings.get(leaf.name);
          const def =
            frame !== undefined && 'value' in frame ? frame.value : undefined;
          const value =
            (readsExact && def !== undefined
              ? exactParameterValue(ce, def, freshScope)
              : undefined) ??
            def?.storedValue ??
            leaf.value;
          subs.push([
            staticParameterBinding(leaf.site, leaf.name, bodyScope),
            leaf.name,
            value,
            hasReferencedName(value, leaf.name),
          ]);
        }
        if (subs.length > 0) {
          // The function values and the scoped nodes of the result that
          // belong to other calls: the substitution leaves them alone.
          const keptNodes = new Set<Expression>();
          recordNodesOfOtherCalls(result, freshScope, bodyScope, keptNodes);
          const unsubstituted = result;
          result = bindingKeyedSubs(result, subs, keptNodes, true);
          // The substituted result keeps the creation context of each lazy
          // callback view. It is walked only when a view was made during
          // the call.
          if (lazyViewRecordSerial() !== viewSerial)
            carryLazyViewContexts(unsubstituted, result);
        }
      }

      // The locals of the body that the result names get their values
      // too: they have none once the call has ended.
      result = resultOverRunLocals(ce, result, paramNames);
      result = resultOverKeptLocals(ce, result, freshScope.parent);

      // Honor a numeric-approximation request (`N(f(2))`) by approximating
      // the (exactly-evaluated) result HERE, while the function's scope
      // frame is still pushed. Approximating after the frame is popped
      // would re-resolve free symbols in the *caller's* dynamic context,
      // breaking lexical scoping (see scope.test.ts "Dynamic scoping").
      //
      // In-frame, though, the pass must not re-resolve those symbols by NAME
      // either — that was Channel C of the name-capture defect: `let a = x + 1;
      // g(x) = a; N(g(5))` gave `6` while `g(5)` gave `x + 1`, because the
      // numeric pass looked `x` up again and found the frame's parameter. Every
      // occurrence that genuinely refers to a parameter has already been
      // replaced by its value (`bindingKeyedSubs`, above), so what remains
      // means its own binding and is resolved as such.
      if (numeric) {
        // When the body applies itself it ran EXACTLY (its statements
        // evaluate with no options, see `resultStatementRequest`), so the
        // exact answer of this application is in hand before the numeric
        // pass below and is memoized under the exact key as well. A
        // recursive body applies itself through the exact route whatever
        // the outer request was: `P(k)` requested numerically evaluates
        // `P(k-1)` exactly. Without this entry a run of numeric requests
        // `P(0)`, `P(1)`, … `P(n)` — the elements of a lazy comprehension
        // pulled one at a time — never found the previous element's exact
        // result and re-ran the recursion from the bottom at every element.
        // A body that does not apply itself gave the request to its last
        // statement, so its value is already numeric and no exact answer
        // exists.
        if (statementRequest === undefined) exactResult = result;
        result = evaluateInOwnBindings(ce, result, {
          numericApproximation: true,
        });
      }
    };
    const cleanup = (): void => {
      releaseHeldArguments?.forEach((release) => release());
      callFrameArguments.delete(freshScope);
      callFrameSharedCalls.delete(freshScope);
      ce.popScope();
      exitAppliedBodyScope(bodyScope);
    };
    const conclude = (store = true): Expression => {
      if (
        store &&
        memoKey !== undefined &&
        // A re-entrant evaluation of a lazy collection node (a node of the
        // body evaluated again by a recursive application) is not a
        // provisional answer here: it computes the full value of the node
        // in the scope of its own application. Only the memo of that node,
        // which keys on the node and not on the application, must not keep
        // it (`_memoizedLazyCollectionValue`). Refusing it would remove
        // this memo from every recursive function whose body holds such a
        // node.
        //
        // A re-entrant read of a signature is accepted too. The first
        // application of a recursive function reads the type of its body,
        // and that starts the derivation of the signature of the function;
        // the recursive call in the body reads that signature while it is
        // derived (`noteReentrantSignatureRead()`). The provisional answer
        // is a type of the derivation, which the derivation does not keep;
        // the values of the body are computed from the values of the
        // arguments. Refusing it would remove this memo from the first
        // application of every recursive function, so each level would be
        // computed again (`recursive-application-memo-across-evaluations.test.ts`).
        guard.movedOnly('lazyValueProvisional', 'reentrantSignature') &&
        // A result that holds state of this application is a new value at
        // each call (`holdsFrameSince`). Both entries are stored, so both
        // are tested.
        !holdsFrameSince(result, firstFrameSerial) &&
        (exactResult === undefined ||
          !holdsFrameSince(exactResult, firstFrameSerial))
      ) {
        // The exact entry is stored whether or not the numeric pass produced
        // a valid result: the exact answer is what a recursive body, which
        // applies itself exactly, looks up.
        const exactEntry = exactResult?.isValid ? exactResult : undefined;
        const resultEntry = result.isValid ? result : undefined;
        if (exactEntry !== undefined || resultEntry !== undefined) {
          const memo = applicationMemoForStore(ce, fnExpr);
          if (memo !== undefined) {
            if (exactEntry !== undefined)
              memo.results.set(`E${precisionKey}${memoArgs}`, exactEntry);
            if (resultEntry !== undefined)
              memo.results.set(
                memoKey,
                numeric ? cacheNumericTuple(resultEntry) : resultEntry
              );
          }
        }
      }
      const value = bodyResultValue(result);
      if (abandons(value)) throw symbolicRecursion(ce._evalContextStack);
      // The conditions are those of the application memo above.
      if (
        store &&
        shared !== undefined &&
        sharedRequest !== undefined &&
        result.isValid &&
        symbolicRecursionDeclines === declinesBefore &&
        guard.movedOnly('lazyValueProvisional', 'reentrantSignature') &&
        !holdsFrameSince(result, firstFrameSerial) &&
        !staticViewDiverges(ce) &&
        refreshSharedCalls(shared, fnExpr)
      )
        storeSharedCall(shared, {
          request: sharedRequest,
          args: evaluatedArgs,
          value: numeric ? cacheNumericTuple(value) : value,
        });
      return value;
    };

    // Await the statements (`awaiting`).
    if (ownStack !== undefined) {
      // Other evaluations run while the statements are awaited. A result
      // computed before one of them wrote a value the body reads must not
      // enter the memo, whose record is stamped at store time: the
      // dependencies of the literal are snapshotted now, and the store is
      // skipped when one of them, or a world stamp, moved during the wait.
      const depsBefore =
        memoKey === undefined && sharedRequest === undefined
          ? undefined
          : snapshotMemoDeps(fnExpr, {
              dictionaryValues: memoKey === undefined,
              rawStatements: memoKey === undefined,
            });
      const worldBefore = ce._worldVersion;
      const epochBefore = ce._objectStoreEpoch;
      const answer = awaitBodyStatements(
        ce,
        fnExpr,
        bodyFn,
        freshScope,
        ownStack,
        options!,
        statementRequest?.numericApproximation,
        settle,
        cleanup,
        () =>
          conclude(
            depsBefore !== undefined &&
              ce._worldVersion === worldBefore &&
              ce._objectStoreEpoch === epochBefore &&
              memoDepsStillValid(fnExpr, depsBefore)
          )
      );
      // The part of the application before its first `await` ran with the
      // own stack of the application in place of the engine's.
      ce._evalContextStack = enclosingStack;
      // The lambda is typed synchronous: a `Promise` comes back only for
      // the caller that set `awaitStatements`.
      if (!symbolicReentry) return answer as unknown as Expression;
      return answer.catch((e: unknown) => {
        throw isRecursionLimit(e) ? symbolicRecursion(ownStack) : e;
      }) as unknown as Expression;
    }

    return new PreparedBody(
      iterationStatements ?? bodyFn.ops,
      statementRequest,
      settle,
      (e) =>
        symbolicReentry && isRecursionLimit(e)
          ? symbolicRecursion(ce._evalContextStack)
          : e,
      cleanup,
      // The memo key of an application on the asynchronous route whose body
      // applies an asynchronous-only operator is the key of that route
      // (`asyncOnly`). An answer computed synchronously is not stored under
      // it.
      () => conclude(!asyncOnly)
    );
  };

  // The statements of the body run here and not in `prepareInvocation`: the
  // frame of that function is large, and it has left the JavaScript stack
  // when the body runs, so that a recursion can go deeper before the stack is
  // full (`EngineRuntimeState.enterRecursion()`).
  const invoke = (
    args: ReadonlyArray<Expression>,
    options?: ApplyOptions,
    iterationStatements?: ReadonlyArray<Expression>
  ): Expression | undefined => {
    const prepared = prepareInvocation(args, options, iterationStatements);
    if (!(prepared instanceof PreparedBody)) return prepared;
    try {
      prepared.settle(
        evaluateStatements(ce, prepared.statements, prepared.request)
      );
    } catch (e) {
      throw prepared.failure(e);
    } finally {
      prepared.cleanup();
    }
    return prepared.conclude();
  };

  // `invoke` applies `lambda` again when an application waited for another
  // one (see `asyncInFlight`), so that the recursion guards count it.
  const lambda = wrapRecursion(
    ce,
    guardSymbolicRecursion(fnExpr, declineUnavoidableCapture(invoke))
  );
  return lambda;
}

/**
 * The options the LAST statement of a function body is evaluated with under
 * a numeric-approximation request: the request itself when no statement of
 * the body applies the function again, nothing otherwise. The statements
 * before the last one always run exactly (`evaluateStatements`).
 *
 * The value of the body is the value of its last statement, so
 * `f(2000).N()` with `f(n) = Σ_{k=1}^{n} 1/k²` can sum floats the way
 * `Sum(1/k², k, 1, 2000).N()` does; summing two thousand exact rationals
 * and numericizing the result cost twenty times more, and the same body at
 * n = 400000 did not finish.
 *
 * The request is also what makes a jump in the last statement correct.
 * Under `.N()` a parameter is bound to the float of its argument, and a
 * jump (`Floor(x)`, `x < 25`) reads the exact argument again only when it is
 * evaluated with the request (`exact-argument-source.ts`). So with
 * `f := x ↦ Block(z := 1, Floor(x))`, `f((25! − 1)/24!).N()` is `24`: an
 * exact run of the last statement would floor the float `25`.
 *
 * The statements before the last one run exactly: an intermediate value
 * that a later statement reads (`a := √2; a^2`) must not be rounded on the
 * way, and `f(x).N()` must agree with `N(f(x))` on both evaluation routes
 * (`evaluateStatements`, `evaluateStatementsAsync`). An early `Return` in
 * one of them gives an exactly computed value, which the application then
 * numericizes. A jump in one of them reads the exact value of an argument
 * when the parameter is bound to it (`exactBoundArguments`), or when its
 * operand reads the parameter and the activation records the argument
 * (`readsApproximatedParameter`, `boxed-expression/constraint-subject.ts`).
 *
 * A self-recursive body runs exactly, and only its value is numericized.
 * The exact run gives the application memo an exact entry beside the
 * numeric one, which a later exact request, or a recursive application from
 * another request, is answered from
 * (`recursive-application-memo-across-evaluations.test.ts`). The recursion
 * depth is bounded by the call stack, so an exact run of a recursive body
 * costs little, and a float chain would gain nothing measurable (a harmonic
 * recursion of depth 120 takes 16 ms either way). The check reads the
 * definitions in force at application time, as `listRecursionPlan` does: a
 * reassigned name can make a body recursive, or not, after the literal was
 * stored.
 */
function resultStatementRequest(
  literal: Expression,
  ops: ReadonlyArray<Expression>,
  options: ApplyOptions | undefined
): { numericApproximation: true } | undefined {
  if (options?.numericApproximation !== true || ops.length === 0)
    return undefined;
  if (ops.some((op) => appliesLiteral(op, literal))) return undefined;
  return { numericApproximation: true };
}

/**
 * Whether `expr` applies or names the function literal `literal`, at any
 * depth: a symbol or an application whose definition in force holds the
 * literal. A user function is stored in one of three ways, and all three are
 * read: as the VALUE of a symbol (`ce.declare('f', 'function')` then
 * `ce.assign('f', literal)`), as an OPERATOR definition made from the literal
 * (`f(n) := …`, `DefineFunction`, `ce.assign('f', literal)` with no prior
 * declaration — the literal is its `_lambdaLiteral`), or as one CLAUSE of a
 * multi-clause operator definition (`f(0) := …; f(n) := …`), whose clause
 * records are under the key `multi-clause.ts` stores them at (that module
 * imports this one, so the records are read structurally here). A recursion
 * through another function (`even` applies `odd`, which applies `even`) is
 * not seen: the forwarded request then reaches the recursive body, which
 * costs the exact memo entry of its applications and nothing else.
 */
function appliesLiteral(
  expr: Expression,
  literal: Expression,
  seen = new Set<Expression>()
): boolean {
  if (seen.has(expr)) return false;
  seen.add(expr);
  if (isFunction(expr) || isSymbol(expr)) {
    // A call or a symbol boxed before the function was defined has no
    // definition of its own (a free name): it reads the definition that its
    // name resolves to now.
    const binding = readBinding(expr);
    if (
      binding !== undefined &&
      'value' in binding &&
      binding.value.value === literal
    )
      return true;
    const opDef = (
      binding !== undefined && 'operator' in binding
        ? binding.operator
        : undefined
    ) as
      | (BoxedOperatorDefinition & {
          _multiClauseFunction?: {
            clauses?: ReadonlyArray<{ literal: Expression }>;
          };
        })
      | undefined;
    if (opDef !== undefined) {
      if (opDef._lambdaLiteral === literal) return true;
      const clauses = opDef._multiClauseFunction?.clauses;
      if (clauses !== undefined && clauses.some((c) => c.literal === literal))
        return true;
    }
  }
  if (!isFunction(expr) || expr._numericStore !== undefined) return false;
  if (expr.operatorDefinition?.holdClass === 'quote') return false;
  return expr.ops.some((op) => appliesLiteral(op, literal, seen));
}

/**
 * How many results one function literal's application memo holds before it
 * is emptied and refilled. The memo lives for the engine's lifetime (see
 * `IComputeEngine._applicationMemo`), so without a bound it would grow with
 * every distinct argument tuple the literal is ever applied to. The bound
 * is per literal: a literal is the key of a `WeakMap`, so its results die
 * with it. Emptying the whole map, rather than evicting the oldest entry,
 * keeps a hit at one map read; a recursion that spans an emptying re-runs
 * at most one memo's worth of applications. One application can add TWO
 * entries — the exact result and the numerically requested one — so the
 * emptying leaves room for both.
 */
export const MAX_APPLICATION_MEMO_RESULTS = 4096;

/** How many records a function literal keeps for the states of the hidden
 * values other than the last one (`ApplicationMemo.otherStates`). A recursion
 * that hides `k` variables one at a time has up to `2^k` states: this keeps
 * all of them for four variables. */
const MAX_OTHER_STATES = 15;

type ApplicationMemo = NonNullable<
  ReturnType<NonNullable<ComputeEngine['_applicationMemo']>['get']>
>;

/**
 * The memo record of `fnExpr` when every stamp on it is still current: the
 * world version, the object-store epoch and the dependency snapshot
 * (`memoDepsStillValid`). `undefined` when there is no record or a stamp
 * moved; the record is then stale in its entirety, because every result in
 * it was computed under the same stamps. The snapshot includes which values
 * were hidden, so the record can be one of `otherStates`.
 *
 * The WORLD axis, not the semantic one: a plain value write moves `semantic`
 * but not `world`, and a write the entries do not depend on must not empty
 * the record — an assignment made between two element pulls of a lazy
 * collection would otherwise restart the recursion the memo exists for. A
 * write the entries DO depend on is caught per definition by
 * `memoDepsStillValid`, which reads one `_writeVersion` per value definition
 * the body reads (`collection-element-memo.ts`).
 */
function validApplicationMemo(
  ce: ComputeEngine,
  fnExpr: Expression
): ApplicationMemo | undefined {
  // An application evaluated inside a type computation reads the static
  // bindings (`static-typing-view.ts`): its parameters have no value there,
  // so its result is not the result of the call. The memo is not keyed on
  // the view, so it is neither read nor written while the view differs from
  // the bindings.
  if (staticViewDiverges(ce)) return undefined;
  const memo = cacheOff('appmemo')
    ? undefined
    : ce._applicationMemo?.get(fnExpr);
  if (memo === undefined) return undefined;
  const isCurrent = (record: ApplicationMemo): boolean =>
    record.worldVersion === ce._worldVersion &&
    record.objectStoreEpoch === ce._objectStoreEpoch &&
    memoDepsStillValid(fnExpr, record.deps as MemoDeps);
  return isCurrent(memo) ? memo : memo.otherStates?.find(isCurrent);
}

/**
 * The memo record of `fnExpr` to store a result into: the current one when
 * its stamps are still valid, otherwise a fresh record stamped now. A
 * record with no room left under `MAX_APPLICATION_MEMO_RESULTS` for the two
 * entries one call can add is emptied before the store. `undefined` when the
 * literal is not memoizable — its
 * dependencies cannot be snapshotted (a free name with no binding at all,
 * resolved dynamically at walk time).
 */
function applicationMemoForStore(
  ce: ComputeEngine,
  fnExpr: Expression
): ApplicationMemo | undefined {
  // See `validApplicationMemo()`: no store while the static view differs.
  if (staticViewDiverges(ce)) return undefined;
  ce._applicationMemo ??= new WeakMap();
  let memo = validApplicationMemo(ce, fnExpr);
  if (memo === undefined) {
    const deps = snapshotMemoDeps(fnExpr);
    if (deps === undefined) return undefined;
    // The new record replaces the one of the same hidden values.
    const last = ce._applicationMemo.get(fnExpr);
    const others = (
      last === undefined ? [] : [last, ...(last.otherStates ?? [])]
    ).filter(
      (record) =>
        record.worldVersion === ce._worldVersion &&
        record.objectStoreEpoch === ce._objectStoreEpoch &&
        !sameHiddenDeps(record.deps as MemoDeps, deps)
    );
    if (last !== undefined) last.otherStates = undefined;
    memo = {
      worldVersion: ce._worldVersion,
      objectStoreEpoch: ce._objectStoreEpoch,
      deps,
      results: new Map(),
      otherStates:
        others.length === 0 ? undefined : others.slice(0, MAX_OTHER_STATES),
    };
    ce._applicationMemo.set(fnExpr, memo);
  } else if (memo.results.size + 2 > MAX_APPLICATION_MEMO_RESULTS) {
    // The caller may insert two entries (the exact key and the numeric one),
    // so the bound is checked with room for both.
    memo.results.clear();
  }
  return memo;
}

/**
 * The value a function application answers with, given what its body
 * evaluated to.
 *
 * A valid result is the answer. A body that evaluated to an `Error` value —
 * or to a tree that embeds one reachable without crossing a selecting
 * operator or a collection literal — answers with that error: a user
 * function bubbles the error values its body produces, exactly as a library
 * operator does — "Error values propagate through ordinary function
 * application" (`docs/LANGUAGE-MODEL.md`), the rule `docs/ERROR-MODEL.md` §3
 * lays out. Any other invalid result is a frozen
 * container (`[1, <error>]`) or an undecided selection (`If(x == 4, 5,
 * <error>)`), and is the answer with its diagnostic in place.
 *
 * Nothing here DECLINES the application. Until 2026-09-03 an invalid result
 * declined it (`result.isValid ? result : undefined`), which left the call
 * inert: `len(5)` for `len := x ↦ Length(x)` answered `len(5)` where
 * `Length(5)` itself is the `incompatible-type` error, and an Epsil
 * function could never return the error values its body produced. The
 * model forbids an inert answer to a decided failure (§1).
 */
function bodyResultValue(result: Expression): Expression {
  if (result.isValid) return result;
  return errorValue(result) ?? result;
}

/**
 * The value of the application of the user function `name` to `args`,
 * computed without boxing the application, or `undefined` when the caller
 * must box it (`ce.function(name, args).evaluate(options)`).
 *
 * A named callback (`filter(1..5000, isEven)`) is applied once per element.
 * Boxing `isEven(n)` canonicalizes and validates a new node at each element,
 * and the evaluation of that node then walks the steps of the direct call
 * (broadcasts, absent operands, conformance) before it calls the operator
 * handler, which applies the function literal. For the applications below,
 * each of those steps does nothing, so the handler is called directly, in
 * the same evaluation bracket that `BoxedFunction.evaluate()` puts around
 * it (the effect registry, the evaluation depth, the numeric request):
 *
 * - the definition is an operator definition made from one function
 *   literal (`_lambdaLiteral`; not a definition by clauses, not a `hold`
 *   function), and its signature is the one inferred or derived from the
 *   literal: a signature declared on the name has checks of its own;
 * - the body of the literal is pure, so that an application can be done a
 *   second time by the boxed route with the same result;
 * - the literal has one parameter per argument and no rest parameter, and
 *   each argument is a number that is not `NaN`, or a string: such an
 *   argument cannot be broadcast, threaded, absent or an error;
 * - the request is an exact evaluation (no `numericApproximation`, no
 *   `materialization`, no other option).
 *
 * The literal still decides what it decides itself: the validation of its
 * annotated parameters, the recursion limit, the application memo. A result
 * that is not an ordinary value (no result, an invalid result such as the
 * refusal of an argument by an annotated parameter or an error that the
 * body gave, a lazy collection) is not used: the boxed route then makes the
 * application again and gives its own answer, with its own error frames.
 * The body is pure, so its second run has no visible effect.
 */
/** Box a call against the chosen lexical callable without changing the
 * environment in which its written arguments will later evaluate. */
export function callableApplication(
  ce: ComputeEngine,
  name: string,
  args: ReadonlyArray<Expression>,
  binding: BoxedDefinition | undefined,
  occurrence?: Expression
): Expression {
  if (binding === undefined) {
    // A free name that resolves to nothing from its home scope: the call is
    // boxed there (`unresolvedFreeHome()`).
    const home = unresolvedFreeHome(occurrence);
    return home === undefined
      ? ce.function(name, args)
      : ce._inScope(home, () => ce.function(name, args));
  }
  if (ce.lookupDefinition(name) === binding) return ce.function(name, args);
  const bindings = new Map([[name, binding]]);
  ce.pushScope({ parent: ce.context.lexicalScope, bindings });
  try {
    return ce.function(name, args);
  } finally {
    bindings.clear();
    ce.popScope();
  }
}

function applyNamedLiteral(
  ce: ComputeEngine,
  name: string,
  args: ReadonlyArray<Expression>,
  options: ApplyOptions | undefined,
  binding: BoxedDefinition | undefined
): Expression | undefined {
  if (
    options !== undefined &&
    !Object.entries(options).every(
      ([key, value]) =>
        (key === 'numericApproximation' || key === 'materialization') && !value
    )
  )
    return undefined;
  if (binding === undefined || !isOperatorDef(binding)) return undefined;
  const def = binding.operator as BoxedOperatorDefinition & {
    _isLambda?: boolean;
    _signatureSkeleton?: unknown;
  };
  const literal = def._lambdaLiteral;
  if (
    literal === undefined ||
    def._isLambda !== true ||
    !def.isUserFunctionDefinition ||
    def.lazy === true ||
    def.evaluate === undefined ||
    def._signatureSkeleton !== undefined ||
    !(def.inferredSignature || def._derivedSignature) ||
    !isFunction(literal, 'Function') ||
    literal.nops !== args.length + 1
  )
    return undefined;
  for (let i = 1; i < literal.nops; i++)
    if (isRestParameter(literal.ops[i])) return undefined;
  for (const arg of args) {
    if (isString(arg)) continue;
    if (!isNumber(arg) || arg.isNaN !== false) return undefined;
  }
  if (!isPureComputedEffects(effectsOf(literal.op1))) return undefined;

  const capturesEffects = ce._evaluationEffects === undefined;
  if (capturesEffects) ce._evaluationEffects = ce.effects;
  ce._evaluationDepth += 1;
  const enclosingNumericRequest = ce._numericRequest;
  ce._numericRequest = false;
  let result: Expression | undefined;
  try {
    result = def.evaluate(args, {
      engine: ce,
      numericApproximation: false,
      materialization: false,
      effects: ce._evaluationEffects ?? ce.effects,
    });
  } finally {
    ce._evaluationDepth -= 1;
    ce._numericRequest = enclosingNumericRequest;
    releaseKeptEagerSourceValues(ce);
    if (capturesEffects) ce._evaluationEffects = undefined;
  }
  if (result === undefined || !result.isValid || result.isLazyCollection)
    return undefined;
  return result;
}

/**
 * Return a lambda function, assuming a scoped environment has been
 * created and there is a single numeric argument
 */
export function makeLambdaN1(
  expr: Expression
): ((arg: number) => number) | undefined {
  const lambda = makeLambda(expr);
  if (!lambda) return undefined;
  return (arg) =>
    (lambda([expr.engine.number(arg)])?.valueOf() as number) ?? NaN;
}

/**
 * Given an expression such as:
 * - ["Function", ["Add", 1, "x"], "x"]
 * - ["Function", ["Divide", "_", 2]]
 * - ["Multiply, "_", 3]
 * - ["Add, "_1", "_2"]
 * - "Sin"
 *
 * return a JS function that can be called with arguments.
 */
export function applicable(
  fn: Expression
): (
  xs: ReadonlyArray<Expression>,
  options?: ApplyOptions
) => Expression | undefined {
  // A callee that IS an error — an `Error` node, or a tree embedding one
  // reachable without crossing a selecting operator or a collection literal
  // (a predicate the compatibility gate rejected at canonicalization arrives
  // here as `Error(incompatible-type, literal)`) — is not applicable: every
  // call answers `undefined`, so a consumer reports the callee's own
  // diagnostic (`invalidPredicateError` in `library/collections.ts`) instead
  // of reading an error VALUE as a per-element failure of a sound predicate.
  // The walk is `errorValue`, the same one `apply()` bubbles on, so a literal
  // whose only error sits under a selecting arm (`x ↦ If(x > 0, True,
  // Length(x))`) stays applicable and answers per call. This is the one
  // place the distinction is drawn: `makeLambda` no longer declines an
  // application whose BODY produced an error value (`bodyResultValue`),
  // which is what used to make an invalid callee answer `undefined` as a
  // side effect.
  if (errorValue(fn) !== undefined) return () => undefined;
  // A callee that is a symbol holding an error value (`w` after
  // `w := Ln("a")`, see `isErrorTypedOperand()`) is valid, but it cannot be
  // applied either. Each call gives the error of the symbol, read when the
  // call is made, as an element-valued failure: `Map(w, [1, 2]).at(1)` and
  // the elements of `Filter([1, 2], w)` are that error. (The evaluation of
  // such a lazy collection operator gives the error for the whole call
  // before it applies its callback: `heldErrorCallback()`,
  // `boxed-function.ts`.)
  const lambda =
    makeLambda(fn) ??
    ((xs: ReadonlyArray<Expression>, options?: ApplyOptions) =>
      fn.engine.function('Apply', [fn, ...xs]).evaluate(options));
  // A collection that the callback walks is not bounded by the preview
  // that applies the callback (`_withoutWalkBound()`).
  const ce = fn.engine;
  const apply = (xs: ReadonlyArray<Expression>, options?: ApplyOptions) =>
    ce._boundsWalk
      ? ce._withoutWalkBound(() => lambda(xs, options))
      : lambda(xs, options);
  if (!isErrorTypedOperand(fn)) return apply;
  return (xs, options) =>
    isErrorTypedOperand(fn) ? fn.evaluate() : apply(xs, options);
}

/**
 * Use `applicableN1()` when the function is known to be a function with a
 * single real argument that returns a real value.
 *
 * Unlike `apply()`, `applicableN1()` returns a function that can be called
 * with an argument.
 *
 */
export function applicableN1(fn: Expression): (x: number) => number {
  // The same guard as `applicable()`: a callee that is an error has no
  // numeric answer. Without it the closure would return the error VALUE and
  // the `NaN` below would come only from `re` defaulting on a non-number.
  if (errorValue(fn) !== undefined) return () => NaN;
  const lambda = makeLambda(fn);
  const ce = fn.engine;

  // The numeric value of the call: at an integer argument, an evaluation
  // keeps an exact form (`Sin(Cos(1))` for `Composition(Sin, Cos)` at 1),
  // whose `re` is NaN. A value that is not real is NaN, as in compiled code:
  // its real part alone would be a wrong value (`InverseFunction(Sin)` at 2
  // is π/2 − 1.317i, not π/2).
  const real = (y: Expression | undefined): number =>
    y === undefined || y.im !== 0 ? NaN : y.re;
  if (lambda) return (x) => real(lambda([ce.number(x)])?.N());

  return (x) => real(ce.function('Apply', [fn, ce.number(x)]).N());
}

/**
 * Given a string like "f(x,y)" return, ["f", ["x", "y"]]
 */
export function parseFunctionSignature(
  s: string
): [id: string, args: string[] | undefined] {
  const m = s.match(/(.+)\((.*)\)/);
  if (!m) return [s, undefined];
  const id = m[1];
  const args = m[2].split(',').map((x) => x.trim());
  return [id, args];
}

/** Lookup a definition matching a symbol in a lexical scope chain */
export function lookup(
  id: MathJsonSymbol,
  scope: Scope
): undefined | BoxedDefinition {
  console.assert(typeof id === 'string' && id.length > 0);
  // While the symbolic code of a library operator runs, a library name that
  // the program shadows reads the library definition
  // (`withLibraryBindings()`).
  const library = libraryLookupOverride<BoxedDefinition>(id, scope);
  if (library !== undefined) return library;
  // Inside a type computation, the scopes are read in the static view
  // (`static-typing-view.ts`): a call frame of a function literal does not
  // answer, and the body scope answers the bindings that the call took out
  // of it.
  let currentScope: Scope | null = scope;
  while (currentScope) {
    const def = staticBindingIn(currentScope, id, currentScope === scope);
    if (def) return def;

    currentScope = staticParentOf(currentScope);
  }
  return undefined;
}

/** Could this definition satisfy a function-application (operator) position?
 * An operator def always can; a value def can unless its declared type
 * PROVABLY excludes functions (a plain `number`, `string`, collection, …).
 * A value def with an indeterminate type (`unknown`/`any`/`value`) may hold a
 * function literal, so it can. (Inline property checks, not
 * `isValueDef`/`isOperatorDef` from `boxed-expression/utils`, to avoid a
 * dependency cycle.)
 */
export function isApplicableDef(def: BoxedDefinition): boolean {
  if ('operator' in def) return true;
  if ('value' in def) {
    const value = (def as { value: BoxedValueDefinition }).value;
    const t = value.type;
    const tt = t.type;
    if (t.isUnknown) return true;
    if (tt === 'any' || tt === 'value' || tt === 'unknown') return true;
    return t.matches('function');
  }
  return true;
}

/**
 * Lookup a definition for a symbol in FUNCTION-APPLICATION (operator)
 * position. Like {@link lookup}, but an inner binding that PROVABLY cannot be
 * applied — a value def whose type excludes functions, e.g. a user symbol
 * `N = 85` shadowing the built-in `N` operator — defers to an outer
 * applicable definition of the same name. A bare-symbol reference still
 * resolves to the inner value (`N + 1` is `86`); only the operator position
 * skips it (`N(x)` numericizes). If no applicable definition exists anywhere
 * in the chain, the innermost binding is returned unchanged so the ordinary
 * "not a function" diagnostics still apply.
 *
 * Pass `engine` from a CANONICALIZATION-time caller. A name introduced by the
 * construct being canonicalized — a function literal's parameter, a `Block`'s
 * `Declare`d local — shadows any same-named binding of the enclosing context,
 * and must do so in operator position as well as in value position. Its
 * binding may not exist yet when a call to it is canonicalized (the body of
 * `(g) ↦ g(2)` is canonicalized before its parameters are declared), and
 * without the engine the walk then escapes to the enclosing binding and caches
 * it on the node: `const g = (x) ↦ x + 1; const f = (g) ↦ g(2)` applied the
 * OUTER `g`, so `f(x ↦ 10x)` answered 3 instead of 20. Callers with no
 * canonicalization in progress (the compiler, `D`) omit it.
 */
export function lookupApplicable(
  id: MathJsonSymbol,
  scope: Scope,
  engine?: ComputeEngine
): undefined | BoxedDefinition {
  console.assert(typeof id === 'string' && id.length > 0);

  // `Module` is the operator of every qualified name (`["Module", "Pi"]`):
  // as a head, it always reads the definition of the system scope, the root
  // of the chain, whatever the program binds (a parameter, a block local, a
  // binder index, a declaration of the host). So no binding of a program
  // changes what a qualified name reads.
  if (id === 'Module') {
    let root: Scope = scope;
    while (root.parent) root = root.parent;
    const system = root.bindings.get(id);
    if (system !== undefined) return system;
  }

  // A shadowed name resolves to the binding the shadowing construct's own
  // references already created, if any; otherwise the walk below stops before
  // the scope enclosing that construct, so a binding from outside it is never
  // reached. Returning nothing leaves the head undeclared, which is exactly the
  // state it would be in with no enclosing binding of that name — the caller
  // then auto-declares it locally, as it already does for `(g) ↦ g(2)` written
  // where no outer `g` exists.
  let boundary: Scope | undefined;
  if (engine?._isShadowedParameter(id)) {
    boundary = engine._shadowedParameterBoundary(id);
    // A binder inside the construct that binds the same name (a
    // comprehension index named like the parameter) shadows the parameter
    // in its own scope. In `(f) ↦ [[f(x) for x in xs] for f in fs]` the call
    // `f(x)` is a call of the index, not of the parameter. The binder
    // records the names it binds on its scope (`binderNames`) before its
    // operands are canonicalized.
    for (let s: Scope | null = scope; s && s !== boundary; s = s.parent) {
      const def = s.binderNames?.has(id) ? s.bindings.get(id) : undefined;
      if (def !== undefined) return def;
    }
    const shadowed = engine._shadowedParameterDef(id);
    if (shadowed !== undefined) return shadowed;
  }

  // While the symbolic code of a library operator runs, a library name that
  // the program shadows reads the library definition
  // (`withLibraryBindings()`). A parameter being canonicalized still wins.
  if (boundary === undefined) {
    const library = libraryLookupOverride<BoxedDefinition>(id, scope);
    if (library !== undefined) return library;
  }

  let innermost: BoxedDefinition | undefined;
  let currentScope: Scope | null = scope;
  while (currentScope && currentScope !== boundary) {
    const def = currentScope.bindings.get(id);
    if (def) {
      if (isApplicableDef(def)) return def;
      innermost ??= def;
    }
    currentScope = currentScope.parent;
  }
  return innermost;
}

/**
 * True when `name`, the name of the qualified call
 * `["Apply", ["Module", name], …]` (the Epsil `std::name(…)`), is shadowed
 * in `scope`, where `library` is the definition of `name` in the system
 * scope. The answer is read before the arguments are canonicalized.
 *
 * The name is not shadowed when the lookup of a head (`lookupApplicable()`,
 * with the parameter shadows) gives `library`, or an extension or a copy of
 * it that keeps its handlers, or gives nothing for a name that is not a
 * parameter being canonicalized. The call is then the plain call
 * `[name, …args]`, built by the normal route. Otherwise it is the same call
 * bound to `library`, built by `ce._libraryCall()`.
 */
export function shadowsQualifiedName(
  ce: ComputeEngine,
  name: string,
  library: BoxedDefinition,
  scope: Scope
): boolean {
  const current = lookupApplicable(name, scope, ce);
  // A parameter of a function literal whose body is being canonicalized gets
  // its binding on its first reference, so the lookup gives nothing for a
  // parameter that the body has not named yet. It still shadows the library
  // name: with `function g(Floor) { std::floor(2.5) }`, a plain call
  // `Floor(2.5)` would be a call of the parameter.
  return current === undefined
    ? ce._isShadowedParameter(name)
    : isShadowOf(current, library);
}

/** True when `s` is a type string that parses to a POLYTYPE (a `where`
 * clause). Used to reject a generic annotation on a function literal (D7,
 * §4.1 of the type-variables design); a non-type string is not our business
 * and answers `false`. */
function isPolytypeString(ce: ComputeEngine, s: string): boolean {
  if (!s.includes('where')) return false;
  try {
    return isPolymorphicType(parseType(s, ce._typeResolver));
  } catch {
    return false;
  }
}

/**
 * The element type `T` of a parameter type `broadcastable<T>`, or
 * `undefined`. Every call of the body binds a `T` to such a parameter: a
 * collection maps, one `T` per call (P3 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`). The body reads the
 * parameter as a `T`: `x ↦ 2x` with `x: broadcastable<number>` has the
 * result `number`, and a field read (`f.geom` for `f: broadcastable<Fig>`)
 * is typed by the fields of `T`. The signature of the literal keeps
 * `broadcastable<T>`.
 */
function broadcastableElement(t: Type): Type | undefined {
  if (typeof t !== 'object' || t.kind !== 'broadcastable') return undefined;
  return t.elements;
}
