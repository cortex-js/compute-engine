import { openPolynomial } from '../boxed-expression/polynomial-value.js';
import {
  registerResultStorage,
  registerSymbolicServices,
  registerValueFamily,
} from './machine-alternatives.js';
import { rederiveReadersOfRedeclared } from './redeclaration.js';
import {
  isMultiPosition,
  selectionWrite,
  selectorError,
} from './selection-write.js';
import {
  getUnitDimension,
  parseUnitDSL,
  unitSymbols,
} from '../numerics/unit-data.js';
import { unitSpelling } from '../numerics/unit-aliases.js';
import {
  activeQuotationOperands,
  PIPE_RULE_TYPE,
} from '../boxed-expression/quotation-operands.js';
import {
  hasQuotationRequests,
  isFormulaHead,
  isConstructedQuotation,
  isConstructedRule,
  markConstructedRule,
  preserveConstruction,
  solverVariables,
} from '../boxed-expression/quotation.js';
import {
  formulaEvaluation,
  prepareQuotation,
  prepareQuotationAsync,
} from '../boxed-expression/prepare-quotation.js';
import { quotationOperator } from '../boxed-expression/operand-evaluation.js';
import {
  hasConstantAttribute,
  recordInitializerContract,
  tuplePatternLeafTypes,
} from './local-contract.js';
import { lookupRecord } from '../scoped-registry.js';
import {
  qualifiedProtocolKey,
  qualifiedProtocolRecord,
} from '../protocol-member-index.js';
import { noteOverlapAdmitted } from '../boxed-expression/store-admission.js';
import { installAnonymousCalleeDerivation } from '../boxed-expression/callee-type-derivation.js';
import {
  closedValueMayBeAbsent,
  mayHoldRestriction,
} from '../boxed-expression/conditional-value.js';
import {
  failedWalkErrorSince,
  incompleteWalkCount,
  takeBackIncompleteWalks,
} from '../boxed-expression/incomplete-walks.js';
import {
  runOperandSteps,
  runOperandStepsAsync,
  type OperandSteps,
} from './operand-steps.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import type { MathJsonExpression } from '../../math-json/types.js';
import { coalesceResultType, presentType } from '../../common/type/coalesce.js';
import type { PrecisionWindow } from '../types-kernel-evaluation.js';
import { joinLatex } from '../latex-syntax/tokenizer.js';
import {
  callbackArity,
  declaresPhrase,
} from '../boxed-expression/callback-arity.js';
import { textualForm } from '../boxed-expression/abstract-boxed-expression.js';
import { LITERAL_CONSTANT_WORDS } from '../boxed-expression/ascii-math.js';
import {
  effectsContractStateOf,
  recordEffectsTransition,
} from '../boxed-expression/effects-provenance.js';
import { serialize as serializeLatex } from '../latex-syntax/latex-syntax.js';

import {
  checkType,
  checkArity,
  devolveValueElements,
  expectsCharacterNotString,
  inferNumericArgs,
} from '../boxed-expression/validate.js';
import {
  implicitVariableCandidates,
  isLibraryDefinition,
} from '../boxed-expression/implicit-variable-rule.js';
import {
  collectTuplePattern,
  tuplePatternCellRoots,
  tuplePatternNames,
  tuplePatternPlaces,
} from '../boxed-expression/tuple-pattern.js';
import {
  isInBodyOrBranch,
  isProgramDeclaration,
  isProgramStatement,
  programInitializerOuter,
  priorProgramDeclaration,
  isInBranch,
  takePairedFunctionNames,
} from '../statement-position.js';
import {
  everyOperand,
  HELD_ROLE,
  OPAQUE_ROLE,
  RAW_ROLE,
  STATEMENT_ROLE,
  VALUE_ROLE,
} from './operand-roles.js';
import { instantiatedResultTypeOverActuals } from '../boxed-expression/generic-instantiation.js';
import {
  actualOfDescriptor,
  declaredSignatureRefusesOperand,
  typeHandlerContext,
} from '../boxed-expression/derive-application-type.js';
import {
  appliedLiteralResultType,
  curriedSignature,
} from '../boxed-expression/call-result-type.js';
import {
  deriveApplicationOf,
  describe,
  describeBoundSymbol,
  describeType,
  namesBoundAt,
  resolvesToSystemBinding,
} from '../boxed-expression/operand-descriptor.js';
import { canonicalForm } from '../boxed-expression/canonical.js';
import { symbolOfNameCall } from '../boxed-expression/computed-name.js';
import {
  isHeldParameter,
  lastHeldArgument,
} from '../boxed-expression/held-argument-reads.js';
import { stackReadsNames } from '../boxed-expression/evaluation-epoch.js';
import { canonicalArbitrary } from '../boxed-expression/arbitrary-constants.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  asBigint,
  asIndexInteger,
  asSmallInteger,
  toInteger,
} from '../boxed-expression/numerics.js';
import { MACHINE_PRECISION, SMALL_INTEGER } from '../numerics/numeric.js';
import type { BigNum } from '../numerics/types.js';
import {
  displayDigits,
  setDisplayDigits,
} from '../numeric-value/big-numeric-value.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { exactRealOperand } from '../boxed-expression/exact-operand.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { bitLength } from '../../big-decimal/utils.js';
import {
  addSequenceBaseCase,
  addSequenceRecurrence,
  addMultiIndexBaseCase,
  addMultiIndexRecurrence,
  containsSelfReference,
  extractIndexVariable,
  _hasPendingRecurrence,
} from '../sequence.js';

import {
  apply,
  canonicalFunctionLiteral,
  canonicalFunctionLiteralOperands,
  canonicalWithFreshPlaceholders,
  captureAtCreation,
  callFrameBroadcastLengths,
  exactArgumentSources,
  exactSourceOfComputed,
  recordsWrittenArguments,
  isPayloadMarkerOfApplication,
  literalArgumentsWithDefaults,
  noteShieldedResult,
  shadowsQualifiedName,
  snapshotRunVariables,
  solverApartFromCallees,
  withWrittenScope,
  viewOverSavedValues,
  atPoint,
  receivesFormula,
  type ApplyOptions,
  type SavedView,
} from '../function-utils.js';
import {
  assignedToCallVariable,
  replaceStoredValue,
  storedOutsideCalls,
  visitStoredActivations,
} from '../call-variables.js';
import {
  mapToValues,
  recordPendingValues,
} from '../boxed-expression/pending-values.js';
import {
  activationRecordOf,
  markValueFreeScope,
  scopeActivationTemplate,
} from '../boxed-expression/ambient-chain.js';
import { setExactValueSource } from '../boxed-expression/exact-argument-source.js';
import {
  isDeclaredLocal,
  markAssignedLocal,
  markLocalBinding,
  programVariableStatementsOf,
} from '../boxed-expression/declared-local.js';
import {
  isNodeScope,
  lazyViewActivationOf,
  shareLazyViewRecord,
} from '../boxed-expression/lazy-view-context.js';
import {
  freeAnonymousSlots,
  functionLiteralArity,
  functionLiteralDeclaredEffects,
  functionLiteralParameterNames,
  optionalParameterDefault,
  isListReceivingParameter,
  isUnknownParameterType,
  isWideParameterType,
  broadcastRestrictionLift,
  heldByRestrictions,
  literalBroadcastElements,
  literalMappedParameters,
} from '../boxed-expression/function-literal.js';

import { flatten, flattenSequence } from '../boxed-expression/flatten.js';
import { isTagConstructor } from '../boxed-expression/definition-guards.js';
import {
  hasListingEffect,
  listingCountUpperBound,
  listedBroadcastCells,
  listedBroadcastOperands,
  listedHostArguments,
  listedStoredValues,
  producesKeyed,
  producesSet,
} from '../boxed-expression/listed-element.js';
import {
  heldConstantValue,
  withConstantDeclaration,
} from '../boxed-expression/held-constants.js';
import { setStoredValueHook } from '../boxed-expression/stored-value-hook.js';

import { fromDigits } from '../numerics/strings.js';
import { MAX_RANDOM_ELEMENT_COUNT } from '../numerics/random.js';
import { rangeCount } from '../numerics/range-count.js';
import { exactArithmeticRange } from './range-closed-form.js';
import { randomCount } from './random-utils.js';
import { isRingConstant } from './ring-constructions.js';
import { RING_CONSTANTS } from '../latex-syntax/utils.js';
import {
  numericApproximationType,
  operandLiteralValue,
  quotientRingType,
  storedComponentTypeD,
} from './type-handlers.js';
import {
  settleTypeOperand,
  settleTypeText,
  settleTypeValue,
  settledTypeText,
  typeValue,
  typeValueOfType,
  typeValueReadsHere,
  typeValuesEqual,
  isPolytype,
  isValueForm,
  dynamicTypeTest,
} from './type-value-utils.js';
import { interval, literalIntervalEndpoints } from '../numerics/interval.js';
import {
  fieldAssignmentVerdict,
  fieldStoreRefusal,
  immutableCellAssignmentError,
  isFilterSelectorType,
  sortBy,
  objectLayoutOwnsField,
  objectFieldRefusal,
  objectFieldStoreTarget,
  storeObjectField,
  literalRange,
  joinCharacters,
  range,
  rangeLast,
} from './collections.js';
import {
  CancellationError,
  checkAllocation,
  checkDeadline,
  isTimeoutCancellation,
  throwIfCallerCancellation,
} from '../../common/interruptible.js';
import { typeToString } from '../../common/type/serialize.js';

import { randomExpression } from './random-expression.js';
import { canonicalInvisibleOperator } from '../boxed-expression/invisible-operator.js';
import {
  canonicalCallOrMultiply,
  decidedJuxtaposition,
  withHeadValue,
} from '../boxed-expression/undecided-juxtaposition.js';
import {
  collectionElementType,
  functionResult,
  isValidType,
  signatureArms,
  widen,
  containsSignatureArm,
  ascribedValueType,
  isGroupedTypeText,
  isNominalType,
  resolveTypeAlias,
  stripMissingFromType,
  stripNumericRanges,
  nestedBroadcastResultType,
  unionMembers,
  DECLARED_MISSING_MESSAGE,
  declaredTypeNamesMissing,
} from '../../common/type/utils.js';
import {
  COLLECTION_SHAPE_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
} from '../../common/type/primitive.js';
import { signatureParamsAreScalar } from '../boxed-expression/callback-broadcast-admission.js';
import {
  parseType,
  parseTypeParameterClause,
} from '../../common/type/parse.js';
import { canonicalMultiply } from '../boxed-expression/arithmetic-mul-div.js';
import { withoutExactNumericTuple } from '../boxed-expression/numeric-tuple-source.js';
import {
  bindHeldArguments,
  bindHeldName,
  bindHeldNames,
  heldOperandType,
} from './held-operand-type.js';
import {
  canonicalSolve,
  evaluateSolve,
  isRestrictedUnknown,
  solveForConstants,
  solveUnknownNames,
} from '../boxed-expression/solve-domain.js';
import { readCoefficientsOfCalls } from '../symbolic/derivative.js';
import { findRoot, findRootAsync, fitRecordType } from '../nonlinear-fit.js';
import {
  isImportView,
  namespaceMembers,
  resolvesToImportView,
} from '../import-views.js';
import { containedWriteErrorValue } from '../contained-writes.js';
import {
  BLOCK_DEFINITION,
  PROGRAM_DEFINITION,
  IMPORT_DEFINITION,
  EXPORT_DEFINITION,
  declareHasValue,
  declareIsConstant,
  programStatementWrites,
  elementRebindingFailure,
  isDeclaredForAssignment,
  lazyIncrementOf,
} from './control-structures.js';
// BoxedDictionary will be dynamically imported to avoid circular dependency
import type {
  IComputeEngine as ComputeEngine,
  BoxedDefinition,
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  Expression,
  OperandDescriptor,
  OperandStructure,
  TypeHandlerContext,
  ValueDefinition,
  SymbolDefinitions,
  DictionaryInterface,
  CanonicalForm,
  ProtocolMembersInput,
  Scope,
  Tri,
} from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import type { EffectHandlers } from '../types-effects.js';
import type { ArrayInterface, FunctionInterface } from '../types-expression.js';
import type {
  Type,
  TypeParameter,
  DeclarationOrigin,
  FunctionSignature,
  NamedElement,
} from '../../common/type/types.js';
import { hasRecordField, requiredFieldKeys } from '../../common/type/types.js';
import { referenceKey } from '../../common/type/reference.js';
import {
  cannotHoldAList,
  couldMatch,
  isSubtype,
  provablyDisjoint,
} from '../../common/type/subtype.js';
import {
  freeTypeVariables,
  isPolymorphicType,
  substituteTypeVariables,
} from '../../common/type/instantiate.js';
import type {
  BoxedRuleSet,
  RuleConditionFunction,
} from '../types-evaluation.js';
import type { BoxedSubstitution } from '../types-serialization.js';
import {
  operandReplaceOptions,
  type InternalReplaceOptions,
} from '../boxed-expression/rules.js';
import {
  ruleWildcardNames,
  wildcardName,
  wildcardType,
} from '../boxed-expression/pattern-utils.js';
import { canonical } from '../boxed-expression/canonical-utils.js';
import {
  beforeFunctionIsReplaced,
  bindingInContext,
  callableBindingInContext,
  definitionBeforeValue,
  evaluateInOwnBindings,
  markBlockInitializerFrame,
  markRefusedDeclaration,
  readsActivationHalf,
  replacedProgramConstant,
  rewriteWithBinders,
  withBorrowedBinding,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import {
  resultVariableNames,
  scopeForRebuild,
  withSetBuilderNames,
} from '../boxed-expression/binding-sites.js';
import { isTensorProductOperand } from '../boxed-expression/order.js';
import {
  isLibraryOperator,
  isQualifiedName,
  libraryFunction,
  markQualifiedName,
  shadowsLibraryName,
} from '../library-shadowing.js';
import { arityBounds } from '../boxed-expression/overload.js';
import { moduleOfName, registeredModuleScope } from '../module-registry.js';
import {
  admissionOf,
  concreteValueOf,
} from '../boxed-expression/value-membership.js';
import {
  isDictionary,
  isValueDef,
  isOperatorDef,
  isDefinedOperator,
  assignedVariableNames,
  withValueShield,
  withRandomSeedFrame,
  withDrawRollback,
  updateDef,
  boxBignumResult,
  awaitedOperandOptions,
  parseLatexString,
  reduceParseHeads,
  callsImpureHostOperator,
  formulaSymbols,
  withDecidedJuxtapositions,
  withBodiesReadingUnknowns,
} from '../boxed-expression/utils.js';
import {
  checkTypeConstructorNamespace,
  installConstructorFunction,
  isMintedConstructor,
  loosenMintedConstructor,
} from '../type-constructors.js';
import {
  ClauseDefinitionError,
  clauseListing,
  declaredSignatureOf,
  declareLocalClauseTarget,
  defineFunctionClause,
  canonInstallSkipped,
  isGenericClauseLiteral,
  isGenericTarget,
  noteCanonInstallSkipped,
  loosenForClauseDefinition,
  multiClauseState,
  type ClauseAttributes,
} from '../multi-clause.js';
import {
  canonInstallSkippedName,
  noteBodyReadBeforeInstall,
  noteCanonInstallSkippedName,
  noteEffectContractRefusal,
  noteSkippedGenericClause,
  singleClauseOrigin,
  type EffectContract,
} from '../clause-identity.js';
import {
  ascribeDeclaredParameterTypes,
  assertAssignable,
  assignFn,
  assignValueAsOperatorDef,
  declareSumType,
  // Called directly rather than through `ce.declareType()`: the redefinition
  // stamp is a STATEMENT-route concern and is deliberately absent from the
  // host API's options, which is what keeps host declarations unstamped.
  declareType,
  retireBindingRecord,
} from '../engine-declarations.js';
import type { SumTypeVariant } from '../engine-declarations.js';
import {
  RedefinitionError,
  isSameStatementReRegistration,
} from '../declaration-origin.js';
import {
  canonicalProtocolMember,
  declareConformance,
  declareProtocolImpl,
  evaluateProtocolMember,
  evaluateProtocolPropertyOperator,
  isProtocolDispatcher,
  pipedMemberCall,
  pipedMemberRequirements,
  pipedMemberTopicRule,
  pipedValueConforms,
  ProtocolDeclarationError,
  protocolMemberResultType,
  protocolNamedPropertyRefusal,
  protocolOfSymbol,
  protocolPropertyStore,
  protocolPropertyWriteRefusal,
  protocolsWithProperty,
  protocolPropertyResultType,
  typePrimitiveConformanceProblem,
} from '../engine-protocols.js';
import {
  errorValue,
  literalErrorValue,
} from '../boxed-expression/error-value.js';
import { walkInvariantApplicable } from '../boxed-expression/walk-invariant-values.js';
import {
  NESTED_DEFAULT_MESSAGE,
  forgetConstantDeclaration,
  installParameterDefaults,
  isSignatureMarkerOperand,
  noteConstantDeclaration,
  typeHasParameterDefault,
} from '../boxed-expression/parameter-defaults.js';
import {
  checkEffectContract,
  EffectContractError,
  effectContractErrorValue,
  isEffectContractError,
  signatureEffects,
  storeAdmission,
} from '../boxed-expression/effects-inference.js';
import {
  declaredTypeError,
  isDependentRebuildError,
  isTypeCompatibilityError,
  refusedValueError,
  typeCompatibilityErrorValue,
} from '../boxed-expression/type-compatibility-error.js';
import {
  blockStatementsOf,
  hasDefinedEffect,
  operatorDefinitionOf,
  shallowApplicationEffects,
  valueContainerCells,
} from '../boxed-expression/effects-of.js';
import {
  hasDeclaredEffectLabel,
  unionEffectSets,
} from '../../common/type/effects.js';
import {
  canEnumerateOperand,
  isEnumerableSource,
  isPointListReading,
  isTupleShapedType,
  zipLengthMismatch,
  isBroadcastableCollection,
  lazyBroadcastMapIfNeeded,
  zipBroadcast,
  countBeforeListing,
  operandOfOneWalk,
  isWalkableFiniteCollection,
  isWalkableWhenCounted,
  effectWalkLimit,
  impureCountIsReadByWalk,
  listedByOneWalk,
  listElementType,
  mayCarryDimensions,
  shapedBroadcastResultType,
  typeCouldBeCollection,
  withApproximatedInferredParams,
  withExactElements,
  withoutExactRead,
} from '../collection-utils.js';
import { validatedLiteralApplicationOperands } from '../boxed-expression/box.js';
import { selfCallSignatureOf } from '../boxed-expression/named-arguments.js';
import {
  annotateBroadcastErrors,
  broadcastableParamSlots,
  declaredBroadcastElement,
  operatorWholeCall,
  isUnresolvedMappableOperand,
  isPartialLiteralApplication,
  refusedLiteralArgumentError,
  wholeBoundRefusal,
  annotationRefusesOperand,
} from '../boxed-expression/boxed-function.js';
import {
  numericDerivativeOfApply,
  removableDerivativeOfApply,
  seriesDerivativeOfApply,
} from './calculus.js';
import {
  isNumber,
  isSymbol,
  isFunction,
  isDictionary as isDictionaryNode,
  isString,
  isCharacter,
  isMissingValue,
  isAbsentSymbol,
  hasInferredType,
  isMutableArray,
  isObject,
  sym,
} from '../boxed-expression/type-guards.js';
import {
  isSingleGraphemeCluster,
  narrowStringLiteralToCharacter,
} from '../boxed-expression/boxed-character.js';
import { splitGraphemeClusters } from '../../common/grapheme-splitter.js';
import { splitByPattern, replaceByPattern } from './regexp.js';
import {
  _BoxedValueDefinition,
  inferTypeFromValue,
  widenLocalType,
} from '../boxed-expression/boxed-value-definition.js';
import { reduceType } from '../../common/type/reduce.js';
import { smallCount } from '../boxed-expression/collection-count.js';
import { isEngineSubscriptHandler } from '../boxed-expression/host-handler-changes.js';
import { noteUncachedHostEvaluation } from '../boxed-expression/shared-evaluation-memo.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from '../boxed-expression/definition-restore-point.js';

// The exact integer when the double `value` is past 2^53 and cannot hold it.
function exactInteger(
  value: number,
  exact: bigint | undefined
): number | bigint {
  return exact !== undefined && !Number.isSafeInteger(value) ? exact : value;
}

/**
 * Literal narrowing at a typed declaration or assignment: the character a
 * string literal denotes when it is stored into a name whose declared
 * type expects a character and refuses a string. Returns `undefined` when no
 * narrowing applies, so every call site reads
 * `narrowDeclaredCharacter(...) ?? <its existing behavior>`.
 *
 * Epsil has no character literal — `"a"` is a string — so without this a
 * `character`-typed name could never be initialized or written from spelled-
 * out text (`let c: character = "a"`). This is the same conversion argument
 * validation performs at a `character` parameter, reached through the same two
 * helpers (`expectsCharacterNotString`, `narrowStringLiteralToCharacter`), so
 * the declaration and the call site cannot disagree about which literals
 * narrow or which declared types accept a narrowing.
 *
 * Keyed on the raw, unevaluated right-hand operand on purpose: only a
 * syntactic literal narrows. A symbol that happens to hold a one-cluster
 * string does not implicitly convert and must be written `CharacterFrom(s)`.
 * An empty or multi-cluster
 * literal narrows to nothing and falls through to the ordinary
 * `incompatible-type` declared-type diagnostic.
 */
/**
 * The absence markers: `Nothing` (the value of an empty block) and `Missing`
 * (an absent value with a position). They cannot be rebound: the engine
 * recognizes each one by its NAME in many places — an empty block evaluates
 * to `Nothing`, and arithmetic reads a `Missing` operand as absent
 * whatever it is bound to — so a user binding of one of these names could
 * never behave like the value it holds. A declaration, an assignment or a
 * function definition of one of them evaluates to the
 * `absence-marker-binding` error; the Epsil static pass reports every other
 * binding form (a parameter, a loop variable, a match pattern) as well.
 */
const ABSENCE_MARKERS: ReadonlySet<string> = new Set(['Nothing', 'Missing']);

/**
 * `Module` cannot be rebound either: it is the operator of every qualified
 * name (`["Module", "Pi"]`, the Epsil `std::pi`), and the engine reads it by
 * its name, so a user binding of `Module` would change what every qualified
 * name reads. A declaration, an assignment or a function definition of
 * `Module` defines nothing and evaluates to the `module-binding` error; the
 * Epsil static pass reports every other binding form as well.
 */
const MODULE_OPERATOR = 'Module';

/**
 * The variables of `expr` when it is a `D`, a `Series`, an indefinite
 * `Integrate` or a `JacobianMatrix`: a node whose value is a function of its
 * variables. Empty for any other node.
 */
function pointVariablesOf(expr: Expression): string[] {
  if (!isFunction(expr)) return [];
  if (expr.operator === 'JacobianMatrix')
    return [...(resultVariableNames(expr) ?? [])];
  const variables =
    expr.operator === 'D'
      ? expr.ops.slice(1)
      : expr.operator === 'Series'
        ? expr.ops.slice(1, 2)
        : expr.operator === 'Integrate'
          ? expr.ops
              .slice(1)
              .map((op) =>
                isFunction(op, 'Limits') &&
                isSymbol(op.ops[1], 'Nothing') &&
                isSymbol(op.ops[2], 'Nothing')
                  ? op.op1
                  : op
              )
          : [];
  return variables.flatMap((v) => (isSymbol(v) ? [v.symbol] : []));
}

/**
 * Whether `expr` contains a node of `pointVariablesOf()` on one of `names`.
 * A function literal in `expr` is a value with its own parameters, and is
 * not read: `x ↦ (x ↦ D(x^2, x))` at `3` is the inner literal.
 *
 * A node that is the same as one of `fromPoints` (and the nodes inside it)
 * is not read: it is a `D`, a `Series` or an `Integrate` that the caller
 * passed in a point, not a node of the body of the function.
 */
function hasPointNodeOf(
  expr: Expression,
  names: ReadonlySet<string>,
  fromPoints: ReadonlyArray<Expression> = [],
  visited: Set<Expression> = new Set()
): boolean {
  if (names.size === 0) return false;
  if (!isFunction(expr) || expr.operator === 'Function') return false;
  // A node shared by several parents (a value made by repeated
  // substitution is a DAG) is read once, and written-out data (a list of
  // numbers, a list stored as numbers) holds no `D`, `Series` or `Integrate`.
  if (visited.has(expr) || expr._isLiteralData()) return false;
  visited.add(expr);
  if (fromPoints.some((x) => x.isSame(expr))) return false;
  if (pointVariablesOf(expr).some((v) => names.has(v))) return true;
  return expr.ops.some((op) => hasPointNodeOf(op, names, fromPoints, visited));
}

/**
 * The `D`, `Series`, `Integrate` and `JacobianMatrix` nodes of the points
 * `points`. A value of a function at these points can contain them, and they do
 * not come from the body of the function (see `hasPointNodeOf()`).
 */
function pointNodesOf(points: ReadonlyArray<Expression>): Expression[] {
  return points.flatMap((p) =>
    ['D', 'Series', 'Integrate', 'JacobianMatrix'].flatMap((h) => [
      ...p.getSubexpressions(h),
    ])
  );
}

/**
 * Whether a part of `body` outside its `D`, `Series` and `Integrate` nodes can
 * give one of these nodes on a name of `names`: a variable whose value holds one,
 * or a call of a function of the program. That node is an expression in the
 * variable of the caller. With
 * `function k(x, y) { EvaluateAt(t => integrate(x, t) + y, 5) }`, the `t` of
 * `integrate(q(t), t)` given for `y` is not 5.
 */
function bringsPointNode(
  body: Expression,
  names: ReadonlySet<string>,
  visited: Set<Expression> = new Set()
): boolean {
  if (visited.has(body)) return false;
  visited.add(body);
  if (isSymbol(body)) {
    const value = body.value;
    return value !== undefined && hasPointNodeOf(value, names);
  }
  if (!isFunction(body) || body._isLiteralData()) return false;
  if (pointVariablesOf(body).some((v) => names.has(v))) return false;
  return (
    body.valueDefinition !== undefined ||
    body.operatorDefinition?.lambda !== undefined ||
    body.ops.some((op) => bringsPointNode(op, names, visited))
  );
}

/**
 * `value`, the value at `points` of a literal with the parameters `names`, with
 * each `D`, `Series` or `Integrate` of a parameter that is left in it taken at the
 * points. `undefined` when a node of the body `body` does not receive a formula
 * from a parameter around the literal (the value of a parameter can be in the
 * body: the `y` of `y => (x => EvaluateAt(t => integrate(x, t) + y, 5))`), or when
 * a node of `value` can come from the caller: from a variable or a call in the
 * body (`bringsPointNode()`), or from a point.
 *
 * With `function f(x) { EvaluateAt(t => integrate(x, t), 5) }`, `f(q(t))` is
 * `EvaluateAt(t ↦ Integrate(q(t), t), 5)`. The literal as written names `x`, which
 * has no value after the call.
 */
function receivedFormulasAt(
  value: Expression,
  body: Expression,
  names: ReadonlyArray<string>,
  points: ReadonlyArray<Expression>
): Expression | undefined {
  const nodes = pointNodesOf([body]);
  if (
    nodes.length === 0 ||
    !nodes.every(receivesFormula) ||
    bringsPointNode(body, new Set(names)) ||
    points.some((point) => hasPointNodeOf(point, new Set(names)))
  )
    return undefined;
  return rewriteWithBinders(
    value,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, ops, shadowed) => {
      if (!isFunction(app)) return undefined;
      const variables = [...new Set(pointVariablesOf(app))].filter(
        (v) => names.includes(v) && shadowed?.has(v) !== true
      );
      if (variables.length === 0) return undefined;
      const node = ops.every((op, i) => op === app.ops[i])
        ? app
        : app.engine._fn(app.operator, [...ops], { scope: app.localScope });
      return atPoint(
        node,
        variables,
        variables.map((v) => points[names.indexOf(v)])
      );
    }
  );
}

/**
 * Whether `expr` has an `Integrate` node that is not one of `fromPoints`
 * and is not inside one of them.
 */
function hasIntegrateNotFrom(
  expr: Expression,
  fromPoints: ReadonlyArray<Expression>
): boolean {
  if (!expr.has('Integrate')) return false;
  return expr
    .getSubexpressions('Integrate')
    .some((node) => !fromPoints.some((x) => x.isSame(node)));
}

/**
 * The argument counts that the callee `f` of an `EvaluateAt` takes:
 * `min` and `max` (`Infinity` with a rest parameter), and `slots`, the
 * number of parameter positions (a rest parameter is one). A function
 * literal gives its parameters (`functionLiteralArity()`). A named callee
 * gives its declared signature (`arityBounds()`), read from its operator
 * definition or from its type, so a user function and a symbol whose value
 * is a function literal count their arguments as a call of the name does.
 * `undefined` when the counts cannot be read (a signature with overloads, a
 * callee that is not a function): the points are then passed as written, as
 * `Apply` passes them.
 */
function calleeArity(
  f: Expression
): { min: number; max: number; slots: number } | undefined {
  if (isFunction(f, 'Function')) {
    // A parameter with a default value may be left out: the minimum is the
    // number of parameters before the first one.
    const { fixed, variadic, required } = functionLiteralArity(f);
    return {
      min: required,
      max: variadic ? Infinity : fixed,
      slots: fixed + (variadic ? 1 : 0),
    };
  }
  if (!isSymbol(f)) return undefined;
  const def = f.operatorDefinition;
  const type = def !== undefined ? def.signature.type : f.type.type;
  if (typeof type !== 'object' || type.kind !== 'signature') return undefined;
  const { min, max } = arityBounds(type);
  const slots =
    (type.args?.length ?? 0) +
    (type.optArgs?.length ?? 0) +
    (type.variadicArg ? 1 : 0);
  return { min, max, slots };
}

/** Whether `arity` admits `count` arguments; true when it is not known. */
function acceptsCount(
  arity: { min: number; max: number } | undefined,
  count: number
): boolean {
  return arity === undefined || (count >= arity.min && count <= arity.max);
}

/** Whether the function literal `f` takes no argument at all: a constant. */
function isConstantLiteral(f: Expression): boolean {
  const { fixed, variadic } = functionLiteralArity(f);
  return fixed === 0 && !variadic;
}

/** Prefer unknowns. If a previous cell assigned all the names, the
 * formula can still supply a variable, as it does for Limit (CE-4090). */
function evaluateAtLiteral(expr: Expression): Expression | undefined {
  const fn = canonicalFunctionLiteral(expr);
  if (
    !isFunction(fn, 'Function') ||
    fn.nops !== 1 ||
    !isFunction(expr) ||
    expr.operator === 'Function'
  )
    return fn;
  const names = implicitVariableCandidates(expr);
  if (names.length === 0) return fn;
  return canonicalFunctionLiteral(expr, {
    params: names.map((name) => expr.engine.box(name, { form: 'raw' })),
  });
}

/**
 * The function that `EvaluateAt` applies when its first operand `expr` is
 * written as an expression, not as a function literal, with `pointCount`
 * operands after it (one point, or two bounds), and a point of
 * `coordinates` coordinates (`1` for two bounds).
 *
 * The literal made from an expression has all its free variables as
 * parameters. When there are more of them than the coordinates of the
 * point, and `x` is one of them, the point or the bounds are for `x`, the
 * usual name of the variable of an antiderivative:
 * `\left.kx\right|_{2}^{5}` is `5k − 2k = 3k`, and
 * `\left.\left(kx\right)\right|_{2}` is `2k`. Otherwise the variable is not
 * known, and the form stays unevaluated (`\left.ab\right|_{2}^{5}`). Write
 * `\left.\left(F\right)\right|_{t=a}^{b}` to name the variable. A point that
 * is a `Tuple` gives one coordinate per parameter: `(x·y)|_{(1, 2)}` is `2`.
 *
 * `fn` is the literal with the parameters chosen by `evaluateAtLiteral()`.
 */
function evaluateAtCallee(
  ce: ComputeEngine,
  expr: Expression,
  pointCount: number,
  coordinates: number,
  fn: Expression
): Expression {
  if (
    (pointCount === 1 || pointCount === 2) &&
    !isFunction(expr, 'Function') &&
    isFunction(fn, 'Function') &&
    takesXAmongSeveral(fn) &&
    fn.nops - 1 > coordinates
  )
    return (
      canonicalFunctionLiteral(expr, {
        params: [ce.box('x', { form: 'raw' })],
      }) ?? fn
    );
  return fn;
}

/** Whether `fn` is a function literal of two or more parameters, one of
 * them `x`. */
function takesXAmongSeveral(fn: Expression): boolean {
  return (
    isFunction(fn, 'Function') &&
    fn.nops > 2 &&
    fn.ops.slice(1).some((p) => isSymbol(p, 'x'))
  );
}

/**
 * The types that the declared signature of `name` gives to the untyped
 * parameters of the function literal `literal` assigned to it, by parameter
 * name, or `undefined` when there are none. The signature must be declared,
 * not inferred, and not generic. A parameter typed `unknown` in the
 * signature gets no type. The parameters are matched by position over the
 * required and then the optional arguments, as `parseFunctionDefinitionBody()`
 * (`latex-syntax/dictionary/definitions-core.ts`) does.
 */
function declaredSignatureParameterTypes(
  ce: ComputeEngine,
  name: string,
  literal: Expression
): ReadonlyMap<string, Type> | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  // The signature of a library function is not a declaration for the
  // literal: the assignment replaces that function (`Gamma := t ↦ t + c`).
  // Its parameter types would type the parameters of the literal, and the
  // call `Gamma(2)` would have the type of the library `Gamma`
  // (`complex | infinity`), not the type of the literal's body.
  if (ce._isLibraryFunction(name)) return undefined;
  // The signature is on a value definition (`ce.declare('b', '(real) ->
  // real')`) or on an operator definition (`ce.declare('b', { signature:
  // '(real) -> real' })`).
  const def = ce.lookupDefinition(name);
  let sig: Type | undefined;
  if (isOperatorDef(def)) {
    if (!def.operator.inferredSignature) sig = def.operator.signature.type;
  } else if (isValueDef(def) && !def.value.inferredType)
    sig = def.value.type.type;
  // A generic signature (`(T) -> T where T`) gives a type variable, not a
  // type, to its parameters.
  if (
    typeof sig !== 'object' ||
    sig.kind !== 'signature' ||
    (sig.typeParams?.length ?? 0) > 0
  )
    return undefined;
  const sigArgs = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  const result = new Map<string, Type>();
  literal.ops.slice(1).forEach((param, i) => {
    const type = sigArgs[i]?.type;
    if (!isSymbol(param) || type === undefined || type === 'unknown') return;
    result.set(param.symbol, type);
  });
  return result.size > 0 ? result : undefined;
}

/**
 * Whether the canonical form of `EvaluateAt(expr, point)` waits for the
 * value of `point` to choose the parameters of the function made from the
 * expression `expr` (see `evaluateAtCallee()`). The number of coordinates
 * of the point is known as written when the point is a `Tuple`, or when its
 * type cannot be a tuple (a number: one coordinate). A symbol or another
 * expression whose value can be a tuple has as many coordinates as its
 * value: with `p := Tuple(2, 3)`, `(x·y)|_{p}` is `6`, as
 * `(x·y)|_{(2, 3)}` is, and reading `p` as one coordinate applied the whole
 * tuple to `x`. The value is not read here: a canonical form does not
 * depend on the value of a symbol. Only an expression for which the choice
 * depends on the number of coordinates waits: `fn`, the literal with all
 * the free variables of `expr` as parameters, has several, one of them `x`.
 */
function evaluateAtWaitsForPoint(
  expr: Expression,
  fn: Expression,
  point: Expression
): boolean {
  if (isFunction(expr, 'Function') || isFunction(point, 'Tuple')) return false;
  return takesXAmongSeveral(fn) && point.type.couldMatch('tuple');
}

/**
 * The first operand that `EvaluateAt` reads in place of the symbol `callee`,
 * when the symbol holds an expression and not a function: `n^2 + 1` for `e`
 * after `e := n^2 + 1`. `undefined` when the symbol names a function, has no
 * value, or holds a string, which is never a function body.
 *
 * The stored expression is read, not its value, because its free variables
 * are the parameters. As for an expression that is written in place, a
 * variable that has a value when the expression is read is not a parameter.
 * A value that is itself a symbol (`G := H`) is read again, up to a cycle,
 * which has no expression. When the last symbol has no value and is not a
 * function (`G := t`), it is its own variable: the function is `t ↦ t`, as
 * for `NIntegrate(G, 0, 1)`.
 *
 * A symbol that holds a number (`c := 5`, `Pi`) is a constant: a function
 * literal with no parameter whose body is the symbol, so that `Pi` stays
 * exact.
 */
function heldExpression(
  ce: ComputeEngine,
  callee: Expression
): Expression | undefined {
  const seen = new Set<Expression>();
  let current = callee.canonical;
  while (isSymbol(current)) {
    const isCallee =
      current.operatorDefinition !== undefined ||
      current.type.matches('function');
    if (isCallee) return seen.size === 0 ? undefined : current;
    const value = current.value;
    if (value === undefined)
      return seen.size === 0
        ? undefined
        : ce.function('Function', [
            current,
            ce.symbol(current.symbol, { canonical: false }),
          ]);
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (isString(value) || value.type.matches('function')) return undefined;
    if (isNumber(value)) return ce.function('Function', [current]);
    current = value;
  }
  return current;
}

/** The simplification of the evaluated operand `x` of `Simplify`, under the
 * assumptions `assumptions` when given. */
function simplifyUnder(
  ce: ComputeEngine,
  x: Expression,
  assumptions: Expression | undefined
): Expression | undefined {
  if (assumptions === undefined) return x.simplify() ?? undefined;
  // A `List`/`And`/`Set` bundles several assumptions; a bare predicate is
  // one. Each is asserted in a temporary scope so the assumptions do not
  // leak past this call.
  const conjuncts =
    isFunction(assumptions, 'List') ||
    isFunction(assumptions, 'And') ||
    isFunction(assumptions, 'Set')
      ? [...assumptions.ops]
      : [assumptions];
  ce.pushScope();
  try {
    for (const a of conjuncts) ce.assume(a);
    return x.simplify() ?? undefined;
  } finally {
    ce.popScope();
  }
}

/** The operands of a `Delimiter` to evaluate: a leading `Sequence` or
 * `Delimiter` stands for its own operands. The second operand, the string of
 * delimiters (`"[,]"`), is not a value and is never included: if it were,
 * `Delimiter(x, "[,]")` would evaluate to the tuple `(x, "[,]")`. */
function delimitedOperands(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  const op1 = ops[0];
  return (op1.operator === 'Sequence' || op1.operator === 'Delimiter') &&
    isFunction(op1)
    ? flattenSequence(op1.ops)
    : [op1];
}

/** The text of a value in the output of `Print` and in a string built by
 * `String`: a string or a character is its content, without the quotes.
 * Another value is its textual form, with a symbol written as its name and
 * the booleans and the absence markers as the words `true`, `false`,
 * `nothing` and `missing`, at any depth. The textual form quotes a name of
 * more than one character (`"zz"`, `"Nothing"`); in this text, where a string
 * has no quotes, the quotes would make it read as a string. A string inside a
 * collection keeps its quotes (`["a", zz]`). */
function valueText(x: Expression, printing = false): string {
  if (isString(x) || isCharacter(x)) return x.string;
  return textualForm(
    x,
    { symbols: LITERAL_CONSTANT_WORDS, bareSymbols: true },
    printing
  );
}

/**
 * True when no value of type `t` is absent. The absent values (`Missing`,
 * `NaN`) have the types `missing` and `nan`,
 * so a type that admits neither cannot hold one: a `list<…>`, a `tuple<…>`,
 * a `string`, a `dictionary`, a function type, an `integer` or a `real`.
 * Every type is a subtype of `unknown`, so an unresolved type returns false;
 * so does `number`, which admits `nan`. `Coalesce` and `AssertPresent` use
 * this to treat a value of such a type as present even when it still carries
 * free variables, since no substitution of those variables makes it absent.
 */
export function typeCannotBeAbsent(t: Type): boolean {
  return !isSubtype('missing', t) && !isSubtype('nan', t);
}

/** The `absence-marker-binding` error when `name` is an absence marker. */
function absenceMarkerBindingError(
  ce: ComputeEngine,
  name: string | undefined
): Expression | undefined {
  return name !== undefined && ABSENCE_MARKERS.has(name)
    ? ce.error(['absence-marker-binding', name])
    : undefined;
}

/** The `module-binding` error when `name` is `Module`, the operator of a
 * qualified name (see `MODULE_OPERATOR`). */
function moduleBindingError(
  ce: ComputeEngine,
  name: string | undefined
): Expression | undefined {
  return name === MODULE_OPERATOR
    ? ce.error(['module-binding', name])
    : undefined;
}

/**
 * The `read-before-initialization` error, with the payload `assign`, when
 * the assignment to `name` runs before the `Declare` that gives its local a
 * value (`_initializedByDeclaration`): a function that assigns the local is
 * called before that statement. Without the error, the statement replaces
 * the value when it runs. A local whose `Declare` has no value gets its
 * value from the first assignment, and is not refused. An assignment to a
 * constant is not refused here: it is the error `constant-assignment`.
 */
function writeBeforeInitializationError(
  ce: ComputeEngine,
  name: string | undefined
): Expression | undefined {
  if (name === undefined) return undefined;
  const binding = ce.lookupDefinition(name);
  if (binding === undefined || !isValueDef(binding)) return undefined;
  const local = binding.value;
  if (
    !local._initializedByDeclaration ||
    local.isConstant ||
    local.storedValue !== undefined
  )
    return undefined;
  return ce.error(['read-before-initialization', name, 'assign']);
}

/**
 * Whether `x` reads a parameter of an enclosing function literal that is
 * being boxed, and whose declared type may receive a list: a parameter with
 * no declared type (or `unknown`), or one whose declared type admits a list
 * (`real | list<real>`, `list<number>`, `any`). In its body a parameter
 * declared `broadcastable<T>` is a `T`, so it qualifies only when `T` can
 * hold a list. A free symbol, the variable of a binder (`Integrate`,
 * `Limit`) and a local of a block are not parameters. The declared type is
 * an annotation or, for `f(t) := …`, the signature declared for `f`. The
 * mark on the parameter (`isListReceivingParameter()`) is the one the LaTeX
 * serializer reads, so that a `Tuple` it writes in short form re-parses as a
 * `Tuple`. Read by the `Delimiter` canonical handler.
 */
function readsListParameter(ce: ComputeEngine, x: Expression): boolean {
  const pending: Expression[] = [x];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      if (def === undefined) continue;
      if (ce._isEnclosingParameter(def) && isListReceivingParameter(def))
        return true;
    } else if (isFunction(e)) pending.push(...e.ops);
  }
  return false;
}

/** Whether the symbol `name` is in `expr` outside every `Function`
 * literal of `expr`. */
function readsOutsideFunctionLiterals(
  expr: Expression,
  name: string,
  heldOnly = false
): boolean {
  if (sym(expr) === name) return !heldOnly || !expr.isCanonical;
  if (!isFunction(expr) || expr.operator === 'Function') return false;
  if (expr.operator === name && (!heldOnly || !expr.isCanonical)) return true;
  return expr.ops.some((op) =>
    readsOutsideFunctionLiterals(op, name, heldOnly)
  );
}

/**
 * `expr` with each `Function` literal that it stores in its value boxed in
 * the current scope: the literal is `expr`, an element of a `List` or a
 * `Tuple`, or a value of a `Dictionary`, that `expr` is or stores. Such a
 * literal is not called while the initializer runs, so its body reads the
 * declared name when it is called, after the declaration ran: in
 * `let t = [t, (n) => t]` the literal reads the list. A literal in any other
 * operand (`Map((v) => v + n, xs)`, or a call of a user function named
 * `Tuple` or `KeyValuePair`) can be called by the initializer, and reads the
 * name of the enclosing scope as the rest of the initializer does.
 */
function boxStoredFunctionLiterals(
  ce: ComputeEngine,
  expr: Expression
): Expression {
  if (isFunction(expr, 'Function')) return expr.canonical;
  if (!isFunction(expr)) return expr;
  const rebuilt = (ops: Expression[]): Expression =>
    ops.every((op, i) => op === expr.ops[i])
      ? expr
      : ce._fn(expr.operator, ops, { canonical: false });
  // A `Dictionary` is boxed by its structure, also when the program binds
  // the name (`box()`): the value of each entry is stored, not its key.
  if (expr.operator === 'Dictionary')
    return rebuilt(
      expr.ops.map((entry) => {
        if (!isFunction(entry, 'KeyValuePair') || entry.ops.length !== 2)
          return entry;
        const value = boxStoredFunctionLiterals(ce, entry.ops[1]);
        return value === entry.ops[1]
          ? entry
          : ce._fn('KeyValuePair', [entry.ops[0], value], {
              canonical: false,
            });
      })
    );
  // A `List` or a `Tuple` is a call of the definition of the name.
  if (
    (expr.operator === 'List' || expr.operator === 'Tuple') &&
    isLibraryDefinition(ce, expr.operator, ce.lookupDefinition(expr.operator))
  )
    return rebuilt(expr.ops.map((op) => boxStoredFunctionLiterals(ce, op)));
  return expr;
}

/**
 * `build()` run in a scope that binds each name that the `Declare` target
 * `target` declares to its binding in the scopes that enclose the current
 * one, when the current scope holds a local of that name (the local that the
 * block hoisted for the declaration, `canonicalBlock()`,
 * `library/control-structures.ts`). The initial value of a declaration,
 * `initializer`, is given to `build()` and boxed with it, so that it reads
 * the name of the enclosing scope, except in the function literals that it
 * stores (`boxStoredFunctionLiterals()`).
 */
function withOuterNames<T>(
  ce: ComputeEngine,
  target: Expression,
  initializer: Expression,
  build: (initializer: Expression) => T
): T {
  const scope = ce.context.lexicalScope;
  const names = isFunction(target, 'Tuple')
    ? tuplePatternNames(target)
    : [sym(target)];
  const outer = new Map<string, BoxedDefinition>();
  let followsProgram = false;
  for (const name of names) {
    if (name === undefined) continue;
    const local = scope.bindings.get(name);
    if (local === undefined || !isValueDef(local) || !local.value._blockLocal)
      continue;
    const priorProgram = local.value._programVariable
      ? programInitializerOuter(name)
      : undefined;
    if (priorProgram !== undefined) {
      outer.set(name, priorProgram);
      continue;
    }
    // A parameter of a function literal whose body holds the block may have
    // no binding in a scope yet, or one in a sibling scope (a bare
    // parameter is bound where it is first read): with
    // `u ↦ Block(Block(Declare(u, u + 1), u))`, the walk found no `u`, and
    // `u + 1` read the local (CE-1702). So the walk stops at the body scope
    // of that literal, and the parameter is the outer binding when no block
    // in between declares the name.
    const parameter = scope.parent
      ? ce._enclosingParameterDef(name, scope.parent)
      : undefined;
    let found: BoxedDefinition | undefined;
    for (let s = scope.parent; s && found === undefined; s = s.parent) {
      found = s.bindings.get(name);
      if (s === parameter?.body) break;
    }
    const outerDef = found ?? parameter?.def;
    if (outerDef !== undefined) {
      outer.set(name, outerDef);
      if (
        isValueDef(outerDef) &&
        outerDef.value._programVariable &&
        !local.value._programVariable
      )
        followsProgram = true;
    }
    // With no binding of the name around the declaration, an initializer
    // that names it outside its function literals reads a new binding with
    // no value, not the local: the local has no value until the declaration
    // runs (`_requiresInitialization`), and `do { let t = t + 1; t }` gives
    // `t + 1`. When the name is only in a function literal
    // (`let fs = [(n) => fs[1](n)]`), there is no frame, and the literal
    // reads the local when it is called. A literal called by the
    // initializer itself then reads a local with no value.
    else if (readsOutsideFunctionLiterals(initializer, name))
      outer.set(name, {
        value: new _BoxedValueDefinition(ce, name, {
          type: 'unknown',
          inferred: true,
        }),
      });
  }
  if (outer.size === 0) return build(initializer);
  const held = boxStoredFunctionLiterals(ce, initializer);
  // The names are shadowed in the block (`canonicalBlock()`): a frame of the
  // same names, with the outer binding of each, comes first. The frame holds
  // no values: a function literal of the initializer that is called after
  // the declaration (`let i = g(x => x + E)`) reads `E` in the activation of
  // the block (`markValueFreeScope()`).
  const frame: Scope = { parent: scope, bindings: outer, noAutoDeclare: true };
  markValueFreeScope(frame);
  if (followsProgram) markBlockInitializerFrame(frame);
  return ce._inScope(frame, () => {
    ce._pushShadowedParameters([...outer.keys()], undefined, undefined, scope);
    try {
      for (const [name, binding] of outer)
        ce._setShadowedParameterDef(name, binding);
      return build(held);
    } finally {
      ce._popShadowedParameters();
    }
  });
}

/**
 * Whether the type operand `typeOp` of a `Declare` is a function type: the
 * type `function`, a signature, or a union or intersection of signatures.
 */
function declaresFunctionType(
  ce: ComputeEngine,
  typeOp: Expression | undefined
): boolean {
  const text = isString(typeOp) ? typeOp.string : sym(typeOp);
  if (text === undefined) return false;
  if (text === 'function') return true;
  try {
    const type = parseType(text, ce._typeResolver);
    return type === 'function' || signatureArms(type) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Whether a `Declare` statement that runs now binds a local: its binding goes
 * in the local scope of an expression node (a block, a loop, a big operator),
 * in a run-time copy of such a scope, or in the frame of a call. Any other
 * scope is the global scope or a scope that the host pushed, and a binding
 * there can be read after the statement ends. The depth of the scope does not
 * tell the two cases apart, since a host scope is nested too.
 */
function bindsLocal(ce: ComputeEngine): boolean {
  const { lexicalScope, name } = ce.context;
  if (name === 'call' || isNodeScope(lexicalScope)) return true;
  const template = scopeActivationTemplate(lexicalScope);
  return template !== undefined && isNodeScope(template);
}

/**
 * Whether the symbol `name`, read now, is an integer variable of an enclosing
 * binder: the index of a `Sum` or a `Product`, the variable of a loop or a
 * comprehension over integers. A binder records the names it binds on its
 * scope (`binderNames`) before it canonicalizes its operands, so the nearest
 * scope that binds `name` tells: a binder scope gives `true` when the type of
 * the variable is an integer type, any other scope (a block local, a host
 * scope, the global scope) gives `false`. A variable that is not an integer
 * (the variable of `D`, `Integrate` or `Limit`) is not an index: `c_x` in
 * `D(c_x, x)` stays the name `c_x`.
 *
 * A function literal parameter that has the same name shadows the binder. The
 * parameter is not in a scope while the body of the literal is canonicalized:
 * it is on the shadowed-parameter stack of the engine, which gives the scope
 * where the literal is written. The walk stops at that scope, so a binder
 * outside the literal does not count.
 */
function isEnclosingBinderVariable(ce: ComputeEngine, name: string): boolean {
  const boundary = ce._isShadowedParameter(name)
    ? ce._shadowedParameterBoundary(name)
    : undefined;
  for (
    let scope: Scope | null = ce.context.lexicalScope;
    scope && scope !== boundary;
    scope = scope.parent
  ) {
    const binding = scope.bindings.get(name);
    if (scope.binderNames?.has(name) === true)
      return isValueDef(binding) && binding.value.type.matches('integer');
    if (binding !== undefined) return false;
  }
  return false;
}

/**
 * Whether the symbol `name` has a definition that the host made: an operator
 * definition, or a value definition with a value or with a declared type. A
 * definition that the engine made when it first read the name (no value, an
 * inferred type) does not count, so the answer does not depend on the
 * expressions that were read before.
 */
function isHostDefinedName(ce: ComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  if (def === undefined) return false;
  if (!isValueDef(def)) return true;
  return def.value.value !== undefined || !def.value.inferredType;
}

function narrowDeclaredCharacter(
  ce: ComputeEngine,
  declared: Type | undefined,
  rawValue: Expression | undefined
): Expression | undefined {
  if (declared === undefined || rawValue === undefined) return undefined;
  if (!isString(rawValue)) return undefined;
  if (!expectsCharacterNotString(declared)) return undefined;
  return narrowStringLiteralToCharacter(ce, rawValue);
}

/**
 * The type `name` was declared with, or `undefined` when the name is unbound,
 * is not a value binding, or carries only an inferred type.
 *
 * The inferred case is excluded because an inferred type is a summary of what
 * has been stored so far, not a contract the next store must satisfy: widening
 * it is the normal outcome, so treating it as a narrowing target would convert
 * values the binding never promised to hold.
 */
function declaredTypeOfSymbol(
  ce: ComputeEngine,
  name: string
): Type | undefined {
  const def = ce.lookupDefinition(name);
  if (def === undefined || !isValueDef(def)) return undefined;
  if (def.value.inferredType) return undefined;
  return def.value.type?.type;
}

const ORDERING_STAGE = parseType('expression<By>');
function orderingStage(ce: ComputeEngine, stage: Expression): boolean {
  if (isFunction(stage, 'By') && isLibraryOperator(stage)) return true;
  if (
    isFunction(stage, 'Reverse') &&
    isLibraryOperator(stage) &&
    stage.nops === 1
  )
    return orderingStage(ce, stage.op1);
  if (!isSymbol(stage)) return false;
  const t = heldOperandType(typeHandlerContext(ce), describe(stage));
  return typeof t === 'object' && isSubtype(t, ORDERING_STAGE);
}

const SINGLE_RULE_TYPE = parseType('expression<Rule>');
const PIPE_RULES_TYPE = parseType('collection<expression<Rule>>');

function isRuleCall(stage: Expression): boolean {
  return (
    (isFunction(stage, 'Rule') && isLibraryOperator(stage)) ||
    (isFunction(stage, 'Apply') &&
      isFunction(stage.op1, 'Module') &&
      stage.op1.nops === 1 &&
      isSymbol(stage.op1.op1, 'Rule'))
  );
}

/** Recognize the constructor before considering placeholders or missing
 * arguments. Other calls keep their ordinary topic insertion. */
function knownRuleStage(
  ce: ComputeEngine,
  stage: Expression,
  single = false
): boolean {
  if (isRuleCall(stage)) return true;
  if (isFunction(stage, 'Set') && !stage.nops) return false;
  if (isFunction(stage, 'List') && isLibraryOperator(stage))
    return (
      !single &&
      stage.nops > 0 &&
      stage.ops.every((item) => knownRuleStage(ce, item, true))
    );
  if (!isSymbol(stage) && !isFunction(stage)) return false;
  if (
    isFunction(stage) &&
    (stage.operator === 'Function' || freeAnonymousSlots(stage).size > 0)
  )
    return false;
  // A derived call type may already have narrowed a declared union by
  // inspecting the function body. Its written contract takes precedence.
  const binding = isFunction(stage)
    ? ce.lookupDefinition(stage.operator)
    : undefined;
  const signature =
    binding && 'operator' in binding
      ? binding.operator.signature.type
      : undefined;
  const arms = signatureArms(signature);
  if (arms && isFunction(stage) && implicitTopicArityFits(arms, stage.nops))
    return false;
  const type =
    (binding && 'operator' in binding && !isLibraryOperator(stage)
      ? functionResult(signature)
      : undefined) ?? heldOperandType(typeHandlerContext(ce), describe(stage));
  return (
    type !== 'unknown' &&
    type !== 'never' &&
    type !== 'error' &&
    isSubtype(type, single ? SINGLE_RULE_TYPE : PIPE_RULE_TYPE)
  );
}

// A preceding pipe supplies its result. ReplaceAll handles a whole name
// the same way in direct calls and in a rule stage.
function ruleStageCall(
  ce: ComputeEngine,
  input: Expression,
  provider: Expression
): Expression {
  const target = isFunction(input, 'Pipe')
    ? libraryFunction<Expression>(ce, 'Evaluate', [input])
    : replacementTarget(input);
  return libraryFunction(ce, 'ReplaceAll', [target, provider]);
}

/** A `Pipe` stage that is statically refutable as a function: a bare number,
 * string, or boolean (`True`/`False`). Such a stage can never become
 * applicable, so `Pipe` rejects it. A string literal written as the stage is
 * a unit (`pipeUnit`) and never reaches this check; a string here is the
 * value of a stage (`q |> u` with `u = "min"`). A general symbol is NOT
 * refutable — its definition may arrive later (deferral). */
function isRefutablePipeTarget(f: Expression): boolean {
  return (
    isNumber(f) || isString(f) || isSymbol(f, 'True') || isSymbol(f, 'False')
  );
}

/**
 * Implicit topic argument: a pipe stage written as a CALL that is missing
 * required arguments receives the piped value as its implicit first
 * argument — `xs |> Take(10)` means `xs |> Take(_, 10)`. Returns the stage
 * with a `_` placeholder inserted first (raw, like the held operand it
 * replaces), or `undefined` when the sugar does not apply.
 *
 * Deliberately narrow: the implicit `_` fills a hole; it never rewrites a
 * complete call:
 * - the stage must be a call `F(…)` on an operator with a known signature;
 * - it must mention no placeholder of its own (an explicit `_`/`_1`…`_9`
 *   already says where the topic goes, e.g. `Take(_, 10)`, `Map(f, _)`);
 * - the written argument count must be below every signature arm's minimum
 *   arity — required parameters plus a one-or-more variadic's minimum (the
 *   call is incomplete however it is read) — and the completed count must
 *   fit some arm's arity.
 *
 * The placeholder fills a slot that qualifies twice over: its declared type
 * is one the topic provably satisfies, and the written arguments still fit
 * the slots they are displaced into (those before the slot stay put, those
 * from it on shift one right). Among the qualifying slots the last one wins
 * — the one that displaces the fewest written arguments, since a stage
 * missing an argument is most naturally missing its trailing one. So a
 * collection piped into `Take(10)` goes first (`Take(_, 10)`: slot 1 is
 * `n: integer`, and `10` fits its shifted slot), one piped into the
 * callback-first `Map(f)` goes second (`Map(f, _)`), and one piped into
 * `Fold(f, 10)` goes third (`Fold(f, 10, _)`: the list also fits `initial:
 * value`, but `10` cannot fit the collection slot it would be pushed into).
 * When no slot qualifies — a topic or a written argument that does not fit,
 * or an unknown-typed topic that satisfies nothing provably — the topic
 * takes the slot that leaves the fewest values that do not fit, and the
 * first such slot on a tie (see `implicitTopicSlot`).
 *
 * A complete call keeps its existing meaning — `5 |> Max(3)` still applies
 * the value of `Max(3)` — so this sugar only gives meaning to stages that
 * were previously arity errors. A type mismatch surfaces from the completed
 * call (`5 |> Take(10)` reports `Take`'s collection parameter), which names
 * the actual problem better than an `Apply` fallback would.
 *
 * With `byValue`, a piped symbol whose type is not decided and that has a
 * value is placed in the call of a protocol member as that value is
 * (`pipedMemberCall`): the parameter `s` of `function f(s) { s |> map(g) }`
 * is the receiver of the member `map` when `f` receives a value of a type
 * that conforms. Reading the value of a symbol has no effect. Only the
 * evaluate handler of `Pipe` passes it: the static readers (the type
 * handler, the static diagnostics, the compiler) have no value to read, so
 * the static type of such a pipe stays `unknown`.
 */
function pipeStageWithImplicitTopic(
  ce: ComputeEngine,
  rhs: Expression,
  topic: Expression,
  byValue = false
): Expression | undefined {
  if (!isFunction(rhs)) return undefined;
  let name = rhs.operator;
  if (name === 'Function') return undefined;
  // A slot inside a nested `Function` literal belongs to that literal, so a
  // stage such as `["Map", ["Function", ["Add", "_", 1]]]` has no slot of its
  // own and still receives the topic as its missing operand.
  if (freeAnonymousSlots(rhs).size > 0) return undefined;
  // A call of a library function by its qualified name (`std::take(2)` in
  // Epsil, `Apply(Module(take), 2)`) is the call of that function: the same
  // gate and slot rule, and the stage keeps its `Module` callee (CE-1699).
  let written = rhs.ops;
  let module: Expression | undefined;
  if (name === 'Apply' && isFunction(rhs.ops[0], 'Module')) {
    const qualified = rhs.ops[0];
    const library =
      qualified.nops === 1 ? libraryNameOf(ce, qualified.ops[0]) : undefined;
    if (library === undefined) return undefined;
    name = library;
    module = qualified;
    written = rhs.ops.slice(1);
  }
  const def = ce.lookupDefinition(name);
  const opDef =
    def !== undefined && 'operator' in def ? def.operator : undefined;
  // A protocol member called by its bare name: the piped value is the
  // receiver of the member, or takes the parameter that the library function
  // of that name gives it (`pipedMemberCall`). The function installed under
  // the name declares every parameter as `any`, which does not tell.
  const member =
    module === undefined
      ? pipedMemberCall(
          ce,
          name,
          topic.type.type,
          topic._literalType !== undefined,
          byValue && isSymbol(topic)
            ? () => {
                const value = topic.value;
                return value === undefined
                  ? undefined
                  : {
                      type: value.type.type,
                      literal: value._literalType !== undefined,
                    };
              }
            : undefined
        )
      : undefined;
  const arms = member?.signatures ?? signatureArms(opDef?.signature.type);
  if (arms === undefined) return undefined;
  if (!implicitTopicArityFits(arms, written.length)) return undefined;
  const at =
    member?.receiver === true
      ? 0
      : implicitTopicSlot(
          arms,
          topic.type,
          written.map((op) => op.type)
        );

  const args = [...written];
  args.splice(at, 0, ce.symbol('_', { canonical: false }));
  if (module !== undefined)
    return ce._fn('Apply', [module, ...args], { canonical: false });
  return ce._fn(name, args, { canonical: false });
}

/**
 * Whether the evaluate handler of `Pipe` evaluates the piped value `topic`
 * before it examines `stage` (`pipeStep`), and which value it places then
 * (`pipedMemberTopicRule`): the stage is a call of a protocol member by its
 * bare name that takes the piped value as an implicit argument, and the
 * placement of the piped value depends on its value. The value is then
 * placed as a piped value of a decided type is: with
 * `function same(x) { x }`, `same(s) |> map(f)` is `s.map(f)` when `s`
 * conforms, and `s[1] |> map(f)` is `s[1].map(f)` when `s[1]` conforms.
 * `pipeTopicValue` gives the value to place.
 *
 * The stage takes the piped value when the library twin or the member
 * takes one more argument: before the value is read, the stage is checked
 * against the signatures of the twin, so a member that takes more arguments
 * than its twin (`floor(self, n)` and `Floor(x)`) is checked against its
 * requirements too.
 *
 * A symbol is not evaluated here: `pipeStageWithImplicitTopic` reads its
 * value, which has no effect, and the call receives the symbol.
 */
function pipeTopicRule(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression
): 'value' | 'conforming' | undefined {
  if (isSymbol(topic) || !isFunction(stage)) return undefined;
  const rule = pipedMemberTopicRule(ce, stage.operator, topic);
  if (rule === undefined) return undefined;
  if (pipeStageWithImplicitTopic(ce, stage, topic) !== undefined) return rule;
  if (freeAnonymousSlots(stage).size > 0) return undefined;
  // Each requirement alone: two protocols can declare the member with
  // different arities, and the value selects the requirement that applies.
  return pipedMemberRequirements(ce, stage.operator).some((requirement) =>
    implicitTopicArityFits([requirement], stage.nops)
  )
    ? rule
    : undefined;
}

/** The piped value that the evaluate handler of `Pipe` places, given the
 * value `value` of the piped value `topic` under `rule` (`pipeTopicRule`). */
function pipeTopicValue(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression,
  rule: 'value' | 'conforming',
  value: Expression
): Expression {
  if (rule === 'value') return value;
  return isFunction(stage) && pipedValueConforms(ce, stage.operator, value)
    ? value
    : topic;
}

/** The name of the library function that `Module(x)` names, or `undefined`
 * when `x` is not a name of the library. */
function libraryNameOf(ce: ComputeEngine, x: Expression): string | undefined {
  const name = sym(x);
  if (name === undefined) return undefined;
  const library = ce._librarySymbol(name);
  return isSymbol(library) ? library.symbol : undefined;
}

/**
 * Whether a stage call with `n` written arguments gets the piped value as
 * an implicit argument: the call is incomplete under every signature arm of
 * its operator, and one more argument fits some arm. See
 * `pipeStageWithImplicitTopic`.
 */
function implicitTopicArityFits(
  arms: NonNullable<ReturnType<typeof signatureArms>>,
  n: number
): boolean {
  const minArity = (a: (typeof arms)[number]): number =>
    (a.args?.length ?? 0) +
    (a.variadicArg !== undefined ? (a.variadicMin ?? 0) : 0);
  // Complete under some arm: the written call already means something.
  if (arms.some((a) => n >= minArity(a))) return false;
  return arms.some((a) => {
    const req = a.args?.length ?? 0;
    const max =
      a.variadicArg !== undefined ? Infinity : req + (a.optArgs?.length ?? 0);
    return n + 1 <= max;
  });
}

/**
 * The 0-based slot that the piped value takes in a stage call that gets it
 * as an implicit argument (`implicitTopicArityFits`). See
 * `pipeStageWithImplicitTopic` for the placement rule.
 *
 * `arms` are the signature arms of the stage's operator, `topicType` is the
 * type of the piped value, and `argTypes` are the types of the arguments
 * written in the stage, in order. The function reads types only, so the
 * evaluate handler of `Pipe` (with expressions in hand) and its type
 * handler (with operand descriptors only) place the piped value in the same
 * slot.
 */
function implicitTopicSlot(
  arms: NonNullable<ReturnType<typeof signatureArms>>,
  topicType: BoxedType,
  argTypes: ReadonlyArray<BoxedType>
): number {
  const n = argTypes.length;
  // Placement: the arms are tried in order, and within an arm the LAST slot
  // whose declared parameter type the topic provably satisfies wins (the
  // rule and its reason are at the loop below), bounded by the written
  // argument count (the topic can at most be appended). The declared type is
  // grounded for the test (`groundTypeVariables`): a free type variable is
  // substituted with the upper bound that the `where` clause of the arm
  // declares for it, or with `any` when the clause declares no bound. The
  // question here is "could the topic belong in this slot", not the solve
  // itself. The bound is necessary: in the arm
  // `(xs: T, count: number) -> T where T: string` of `Take`, the slot `xs`
  // admits strings only, so in `5 |> Take(2)` the written `2` cannot move
  // into it and the topic `5` takes the first slot. The completed call
  // `Take(5, 2)` then reports `5` as the wrong argument. With `any`, the
  // slot `xs` admits `2`, and the call `Take(2, 5)` blames the written `2`.
  // An arrow-typed slot admits callbacks by compatibility, so for placement —
  // "could this belong here" — any function-shaped candidate
  // fits an arrow slot. Strict contravariant `matches` refused the very
  // stages the sugar exists for once `Map`'s slot became an honest arrow:
  // the lambda of `xs |> Map(n => n^2)` types `(unknown) -> number`, which
  // is not a SUBTYPE of the grounded `(any) any -> any`.
  const couldBeCallbackAt = (t: Type, p: Type): boolean =>
    signatureArms(p) !== undefined &&
    // Top types are excluded: an `unknown`/`any` candidate is not
    // function-shaped evidence, and admitting it here would let an
    // ambiguous topic outcompete its semantically right slot; such
    // candidates keep the ordinary placement rules.
    t !== 'unknown' &&
    t !== 'any' &&
    freeTypeVariables(t).size === 0 &&
    !provablyDisjoint(t, 'function');
  const slotAccepts = (arm: FunctionSignature, param: Type): boolean => {
    const p = groundTypeVariables(arm, param);
    if (couldBeCallbackAt(topicType.type, p)) return true;
    return topicType.matches(p);
  };
  // …AND whose written arguments still fit the slots they are displaced
  // into. Without the second half, `xs |> Fold(f, 10)` put the list at slot 1
  // (`initial: value` — a list is a value) and pushed `10` into the
  // collection slot, an inert `Fold(f, xs, 10)`; the third slot is the one
  // where everything fits. A written argument whose type cannot be read yet
  // (a held, unbound operand reads `unknown`) is taken to fit — the question
  // is placement, not validation, which the canonical call performs after.
  const argAccepts = (
    arm: FunctionSignature,
    arg: BoxedType,
    param: Type
  ): boolean => {
    if (arg.isUnknown) return true;
    const p = groundTypeVariables(arm, param);
    // Compatibility placement at an arrow slot — see `couldBeCallbackAt`.
    if (couldBeCallbackAt(arg.type, p)) return true;
    return arg.matches(p);
  };
  //
  // Among the slots that fit, the LAST one wins — the one that displaces the
  // fewest written arguments. The natural reading of a stage that is missing
  // an argument is that the missing one is the TRAILING one; shifting the
  // written arguments right is only for a topic that belongs first
  // (`xs |> Take(10)`, where slot 1 is `n: integer` and cannot take a
  // list). Under the first-fit rule `xs |> Fold(Join, "H;")` chose slot 1
  // (a string is a collection, so `"H;"` "fit" the collection slot it was
  // pushed into) and produced an inert `Fold(Join, xs, "H;")`.
  //
  // When no slot fits the topic and every written argument, the call is
  // wrong however it is completed, and the slot decides which argument the
  // error names. The topic then takes the slot that leaves the FEWEST
  // values (the topic and the written arguments) that do not fit, and the
  // first such slot on a tie. So `xs |> Fold(5, 0)` is `Fold(5, 0, xs)`,
  // which names `5` in the callback slot, as the call written directly
  // does: the first slot (`Fold(xs, 5, 0)`) leaves two values that do not
  // fit, the list and `0`. And `5 |> Take(2)` stays `Take(5, 2)`, which
  // names `5`: the second slot (`Take(2, 5)`) leaves one value that does
  // not fit too, and the first slot wins the tie.
  let fallback = { at: 0, misfits: Infinity };
  for (const a of arms) {
    const params = [
      ...(a.args ?? []).map((p) => p.type),
      ...(a.optArgs ?? []).map((p) => p.type),
      ...(a.variadicArg !== undefined ? [a.variadicArg.type] : []),
    ];
    const last = params.length - 1;
    // The parameter that a written argument at `k` binds when the topic
    // takes slot `i`: the written arguments before `i` stay put; those from
    // `i` on shift one slot right (a variadic tail absorbs any overflow).
    const paramFor = (k: number, i: number): Type | undefined => {
      const slot = k < i ? k : k + 1;
      return slot <= last
        ? params[slot]
        : a.variadicArg !== undefined
          ? a.variadicArg.type
          : undefined;
    };
    for (let i = Math.min(last, n); i >= 0; i--) {
      const topicFits = slotAccepts(a, params[i]);
      const misfits =
        (topicFits ? 0 : 1) +
        argTypes.filter((arg, k) => {
          const param = paramFor(k, i);
          return param === undefined || !argAccepts(a, arg, param);
        }).length;
      if (topicFits && misfits === 0) return i;
      if (
        misfits < fallback.misfits ||
        (misfits === fallback.misfits && i < fallback.at)
      )
        fallback = { at: i, misfits };
    }
  }
  return fallback.at;
}

/**
 * `type`, a parameter type of the signature arm `arm`, with each free type
 * variable replaced by the upper bound that the `where` clause of `arm`
 * declares for it. A variable that the clause does not bound, or that the
 * clause does not list, is replaced by `any`. The result has no free type
 * variables, so a `matches` test against it is meaningful.
 *
 * The bound is the widest type that the variable can take. `implicitTopicSlot`
 * uses the grounded type to decide which slots a value could take.
 */
function groundTypeVariables(arm: FunctionSignature, type: Type): Type {
  const vars = freeTypeVariables(type);
  if (vars.size === 0) return type;
  const bindings: Record<string, Type> = Object.create(null);
  for (const v of vars)
    bindings[v] = arm.typeParams?.find((p) => p.name === v)?.bound ?? 'any';
  return substituteTypeVariables(type, bindings);
}

/**
 * The canonical form of a held pipe stage, for a static check that must see
 * the errors inside the stage. `Pipe` holds its stage unbound, so the
 * canonical form of `xs |> Filter("a")` has no error in it: the stage is
 * canonicalized only when the pipe is evaluated. This function does the same
 * canonicalization as the `Pipe` evaluate handler, and evaluates nothing:
 *
 * - A stage that gets the piped value as an implicit argument
 *   (`pipeStageWithImplicitTopic`) becomes the call with `topic` in the slot
 *   that the evaluate handler selects, so `xs |> Filter("a")` is checked as
 *   `Filter(xs, "a")`. `topicAt` is the 0-based position of `topic` in the
 *   operands of that call BEFORE canonicalization, and `written` is that
 *   call before canonicalization. Canonicalization can change the operator
 *   and the order of the operands (`Fold(f, 0, xs)` becomes
 *   `Reduce(xs, f, 0)`), so `topicAt` and the positions of the other
 *   operands are positions in `written`, not in `call`.
 * - Any other stage is canonicalized alone, with its placeholders bound in a
 *   fresh scope (`canonicalWithFreshPlaceholders`), as the evaluate handler
 *   binds them. There is no `topicAt`.
 *
 * `topic` is the canonical piped value. Returns `undefined` when the stage is
 * already canonical: the canonical handler of `Pipe` canonicalizes a
 * function-literal stage itself, so its errors are already in the tree.
 * Also `undefined` for a unit stage (`v |> m/s`), which is not a call.
 * `byValue` is passed to `pipeStageWithImplicitTopic` by the evaluate
 * handler only.
 */
export function pipeStageAsCall(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression,
  byValue = false
): { call: Expression; topicAt?: number; written?: Expression } | undefined {
  if (stage.isCanonical) return undefined;
  // A unit stage converts the piped value. It is not an expression to
  // canonicalize: that would type the names of its units as numbers.
  if (pipeUnit(ce, stage)) return undefined;
  const implicit = pipeStageWithImplicitTopic(ce, stage, topic, byValue);
  if (isFunction(implicit)) {
    // The stage has no placeholder of its own (a condition of the implicit
    // argument), so the `_` that `pipeStageWithImplicitTopic` inserted is the
    // only placeholder operand of the call.
    const ops = [...implicit.ops];
    const topicAt = ops.findIndex((op) => isSymbol(op, '_'));
    if (topicAt >= 0) {
      ops[topicAt] = topic;
      const call = ce._fn(implicit.operator, ops, { canonical: false });
      return { call: call.canonical, topicAt, written: call };
    }
  }
  return { call: canonicalWithFreshPlaceholders(stage) };
}

/**
 * The number of leading arguments of a call of a function of signature
 * `sig` that a map can go over: the fixed parameters when the signature has
 * a variadic tail, and all the arguments otherwise. A variadic tail (the
 * rest parameter of a function literal, `(a, ...rest) ↦ …`) collects its
 * arguments into ONE tuple, so a list argument there is an element of the
 * tuple, never a list to map over: `Apply((...xs) ↦ Length(xs), [1, 2, 3])`
 * is `1`.
 */
export function mappedArgumentCount(sig: Type): number {
  if (typeof sig !== 'object' || sig.kind !== 'signature')
    return Number.POSITIVE_INFINITY;
  if (sig.variadicArg === undefined) return Number.POSITIVE_INFINITY;
  return (sig.args?.length ?? 0) + (sig.optArgs?.length ?? 0);
}

/**
 * Does `Apply(fn, …args)` map element by element over its arguments, as a
 * call of a named user function with the same body does? True when `fn` is
 * a function literal with a parameter declared `broadcastable<T>` (P3 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`,
 * `literalMappedParameters`) that receives an indexed collection
 * (`literalArgumentMaps`), or a collection with no value yet. A tuple is
 * bound whole: it is one value, never mapped over
 * (`docs/plans/2026-12-10-tuple-is-a-point.md`). Every other
 * parameter binds its argument whole (P1 and P2). A known-infinite source
 * (`Range(1, +∞)`, `Cycle`), a large one, or one of unknown length maps
 * lazily (`applyLiteralMapped`), as on the named route.
 */
function applyLiteralMaps(
  fn: Expression,
  args: ReadonlyArray<Expression>
): boolean {
  if (!isFunction(fn, 'Function')) return false;
  // Only a parameter declared `broadcastable<T>` maps
  // (`literalMappedParameters`). A generic literal (`(x: T) -> T where T`)
  // binds its argument whole, as on the named route: its type parameter is
  // solved against the whole argument.
  const maps = literalMappedParameters(fn.type.type);
  if (maps === undefined) return false;
  // A partial application never maps: the residual holds each supplied
  // argument whole, and the call maps when its last argument arrives
  // (`makeLambda`, `docs/EFFECTS-MODEL.md`, "Currying / partial
  // application"). `L(x: broadcastable<real>, y: real)` gives `L([1, 2])(10)`
  // `[11, 12]`, as `L([1, 2], 10)`.
  if (isPartialLiteralApplication(fn.type.type, args.length)) return false;
  // A collection argument with no value yet (a symbol declared
  // `list<real>`) also takes this route, and `applyLiteralMapped` holds the
  // application. The type handler (`applyLiteralMapType`) types the call as
  // the mapped collection, so binding the symbol whole would give a value
  // of a different shape: `Apply(u ↦ 7, v)` gave `7`. A set or a
  // dictionary is never mapped over, so an argument of such a type does not
  // take this route (`isUnresolvedMappableOperand`).
  return args
    .slice(0, mappedArgumentCount(fn.type.type))
    .some(
      (a, i) =>
        maps(i) &&
        (literalArgumentMaps(fn.type.type, a, i) ||
          isUnresolvedMappableOperand(a))
    );
}

/**
 * `Apply(fn, …args)` with the restriction `If(c, L)` of each argument at a
 * parameter declared `broadcastable<T>` lifted over the application, as on
 * the named route (`liftsRestrictionAt` in `boxed-function.ts`): the
 * restriction selects the list whole, so the call is
 * `If(c, Apply(fn, …, L, …))`, which is `Missing` when `c` is false, not a
 * list of absent cells (`broadcastRestrictionLift`). `ops` is
 * `[fn, …args]`, evaluated, so each condition is evaluated. A restriction
 * written as an argument, or the value of a name, was lifted before the
 * arguments were evaluated (step 1c of the evaluation of a function,
 * `liftWholeRestrictions` in `boxed-function.ts`): this step lifts a held
 * restriction that the evaluation of an argument gives. The answer is
 * the application over the lifted arguments (`call`), which the caller
 * evaluates (or awaits) and then holds by the conditions (`guards`,
 * `heldByRestrictions`). `undefined` when there is nothing to lift, and
 * for a partial application: its residual holds its arguments whole.
 */
function liftedApplyRestrictions(
  engine: ComputeEngine,
  ops: ReadonlyArray<Expression>
): { call: Expression; guards: Expression[] } | undefined {
  const fn = ops[0];
  if (!isFunction(fn, 'Function')) return undefined;
  // An error argument is the value of the application
  // (`applyBeforeApplication`).
  if (ops.some((x) => errorValue(x) !== undefined)) return undefined;
  const sig = fn.type.type;
  if (isPartialLiteralApplication(sig, ops.length - 1)) return undefined;
  const lift = broadcastRestrictionLift(sig, ops.slice(1));
  if (lift === undefined) return undefined;
  return {
    call: engine._fn('Apply', [fn, ...lift.args]),
    guards: lift.guards,
  };
}

/** The value of the application `call` of `liftedApplyRestrictions`, held
 * by its conditions `guards`. An error of the call (lists of different
 * lengths) is held too: it is `Missing` when a condition is false. An error
 * argument is not lifted (`liftedApplyRestrictions`). */
function heldApplication(
  value: Expression,
  guards: ReadonlyArray<Expression>
): Expression {
  return heldByRestrictions(value, guards);
}

/** Whether the argument `x` at position `i` of a literal of signature
 * `sig` is mapped: an indexed collection (a list, a tensor, a lazy
 * collection; not a tuple, not a string) at a parameter declared
 * `broadcastable<T>`, also when the whole collection is a `T` ("broadcast
 * wins", section 2b of the parameter-binding model), as on the named
 * route. */
function literalArgumentMaps(sig: Type, x: Expression, i: number): boolean {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return false;
  const params = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  const p = params[i]?.type;
  const t = p === undefined ? undefined : literalBroadcastElements(p);
  if (t === undefined) return false;
  return isBroadcastableCollection(x);
}

/**
 * Whether the value of a `Derivative` callee of signature `sig` maps over
 * a list argument: every parameter has no declaration or a scalar type. The
 * derivative of a scalar function is computed element by element by the
 * operators of its body, which receives the list whole.
 */
function derivativeMapsOver(sig: Type): boolean {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return false;
  if (isPolymorphicType(sig)) return false;
  return [...(sig.args ?? []), ...(sig.optArgs ?? [])].every(
    (p) =>
      isUnknownParameterType(p.type) ||
      signatureParamsAreScalar({
        kind: 'signature',
        args: [p],
        result: sig.result,
      })
  );
}

/**
 * Whether an argument in `args` that can be a collection is at a parameter
 * of `sig` with no declaration (`unknown`) or a wide type
 * (`isWideParameterType`). The parameter receives the collection whole
 * (P1 of `docs/plans/2026-11-28-parameter-binding-model.md`), and the
 * result of the signature, inferred with the parameter read as a scalar,
 * does not describe the call: with `mk := n ↦ (x ↦ x + n)`,
 * `Apply(mk(1), [1, 2])` is `[2, 3]`, and the signature of `mk(1)` is
 * `(x: unknown) -> number`. An argument typed `unknown` is read as a
 * scalar, as the operators read a symbol with no value.
 */
function collectionAtWideParameter(
  sig: Type,
  args: ReadonlyArray<OperandDescriptor>
): boolean {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return false;
  const params = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  return args.some((a, i) => {
    const p = params[i]?.type ?? sig.variadicArg?.type;
    return (
      p !== undefined &&
      isWideParameterType(p) &&
      a.type !== 'unknown' &&
      typeCouldBeCollection(a.type)
    );
  });
}

/**
 * Whether the callee `fn` is a `Composition` whose last step is a function
 * literal with a parameter annotated with a scalar type (a number, a
 * boolean, a string) that receives an argument in `args` that is a tuple or
 * a collection by its type. Such a parameter is strict (P2 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`), and the application
 * is an `incompatible-type` error: `Apply(Composition(Length, (x: real) ↦
 * [x, x]), [1, 2])`. The signature of the composition does not say that the
 * parameter is annotated (the parameter of a library step can be mapped),
 * so the step itself is read.
 */
function compositionRefusesArgument(
  fn: OperandDescriptor,
  args: ReadonlyArray<OperandDescriptor>
): boolean {
  const st = fn.structureOf?.();
  if (st?.kind !== 'application' || st.head !== 'Composition') return false;
  const last = st.children[st.children.length - 1]?.structureOf?.();
  if (last?.kind !== 'function-literal') return false;
  return args.some((a, i) => {
    const p = last.parameters[i]?.annotated;
    if (
      p === undefined ||
      p === 'never' ||
      !(
        isSubtype(p, 'number') ||
        isSubtype(p, 'boolean') ||
        isSubtype(p, 'string')
      )
    )
      return false;
    const t = resolveTypeAlias(a.type);
    return (
      t !== 'never' &&
      t !== 'error' &&
      (isTupleShapedType(t) ||
        (isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE) &&
          !isSubtype(t, 'string')))
    );
  });
}

/**
 * The static type of `Apply(fn, …args)` when the callee `fn` is a
 * `Derivative` application, such as `Derivative(x ↦ x^2)` or
 * `Derivative(Sin)`, whose parameters have no declaration or a scalar type
 * (`derivativeMapsOver`), and an argument can hold a list or a tuple.
 *
 * The callee is evaluated before it is applied, and its value is the
 * derivative as a whole function: a function literal with the parameters of
 * the derived function, whose body receives a list argument whole and whose
 * operators compute element by element, or an operator, which maps over it.
 * So `Apply(Derivative(x ↦ x^2), [1, 2])` is `[2, 4]`, and the call is
 * typed as a list of the result of the signature of `fn` (`list<number>`), with the
 * depth of the list argument. An argument that can hold a scalar or a list
 * (`number | list<list<number>>`) gives the union of the types for each of
 * its members.
 *
 * A tuple argument is bound whole, and the body of the derivative decides
 * the shape of the value (`Apply(Derivative(x ↦ x^2), (1, 2))` is
 * `(2, 4)`). The body is not known here, so the call is typed `any`. So is a
 * call with more than one argument that can hold a scalar or a list.
 *
 * Other application callees are not typed by this rule, because their
 * application does not always map the whole function over a list: a
 * `Composition` applies its steps one after another, and
 * `Apply(Composition(Length, (x: real) ↦ [x, x]), [1, 2])` is the scalar
 * `2`. The answer is `undefined` for them, and when no argument can hold a
 * list or a tuple: the call is then typed by `functionResult` of the
 * signature.
 */
function appliedCalleeMapType(
  fn: OperandDescriptor,
  args: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const st = fn.structureOf?.();
  if (st?.kind !== 'application' || st.head !== 'Derivative') return undefined;
  const signature = fn.type;
  if (!derivativeMapsOver(signature)) return undefined;
  // A rest parameter takes its arguments whole (`mappedArgumentCount`).
  const mappedArgs = args.slice(0, mappedArgumentCount(signature));
  const isTupleLike = (t: Type): boolean => isTupleShapedType(t);
  const mapsOver = (t: Type): boolean =>
    isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE) && !isSubtype(t, 'string');
  const members = (t: Type): Type[] => {
    const r = resolveTypeAlias(t);
    return typeof r === 'object' && r.kind === 'union' ? r.types : [r];
  };
  if (mappedArgs.some((a) => members(a.type).some(isTupleLike))) return 'any';
  const cell = functionResult(signature) ?? 'unknown';
  const mapped = (collections: Type[]): Type =>
    collections.length === 0
      ? cell
      : isSubtype(cell, COLLECTION_SHAPE_TYPE)
        ? nestedBroadcastResultType(collections, cell)
        : shapedBroadcastResultType(collections, cell);
  const collections = mappedArgs
    .filter((a) => mapsOver(a.type))
    .map((a) => a.type);
  // An argument that can hold a list, or something else (a union with a
  // list member): each member gives its own result.
  const mixed = mappedArgs.filter(
    (a) => !mapsOver(a.type) && members(a.type).some(mapsOver)
  );
  if (mixed.length > 1) return 'any';
  if (mixed.length === 1)
    return reduceType({
      kind: 'union',
      types: members(mixed[0].type).map((m) =>
        mapped(mapsOver(m) ? [...collections, m] : collections)
      ),
    });
  if (collections.length === 0) return undefined;
  return mapped(collections);
}

/**
 * The descriptor of the value of the application callee `st` when that
 * value is a function literal; `undefined` otherwise.
 *
 * The callee is a call of a user function whose body is a function
 * literal, such as `mk(1)` with `mk := n ↦ (x ↦ x + n)`. The call gives
 * the inner literal, `x ↦ x + 1`, so the answer has the structure of the
 * inner literal and the type of the callee (`fn.type`, the signature of
 * the inner literal). The user function is the callee that the structural
 * view records, or, when there is none, the definition of the name in the
 * current scope: a value that is a `Function` literal, or an operator made
 * from one (`_lambdaLiteral`).
 *
 * The call must give a value to each required parameter of the user
 * function and have no more arguments than it has parameters. A user
 * function with a rest parameter is not read. An inline call,
 * `(n ↦ (x ↦ x + n))(1)`, is `Apply(literal, 1)`: the user function is the
 * first operand, and the other operands are the arguments. Other callees,
 * for example a `Composition`, do not give a function literal, and the
 * answer is `undefined` for them.
 */
function curriedLiteralValue(
  st: OperandStructure & { kind: 'application' },
  fn: OperandDescriptor,
  context: TypeHandlerContext | undefined
): OperandDescriptor | undefined {
  let outer = st.callee?.structureOf?.();
  let count = st.children.length;
  if (st.callee === undefined && st.head === 'Apply') {
    outer = st.children[0]?.structureOf?.();
    count -= 1;
  } else if (st.callee === undefined && context !== undefined) {
    const def = context.engine.lookupDefinition(st.head);
    const literal =
      def?.operator !== undefined
        ? (def.operator as { _lambdaLiteral?: Expression })._lambdaLiteral
        : def?.value?.value;
    if (literal === undefined || !isFunction(literal, 'Function'))
      return undefined;
    outer = describe(literal).structureOf?.();
  }
  if (outer?.kind !== 'function-literal') return undefined;
  // The body of a canonical literal is a `Block`: a block of one statement
  // gives the value of that statement.
  let inner: OperandStructure | undefined = outer.body;
  if (
    inner.kind === 'application' &&
    inner.head === 'Block' &&
    inner.children.length === 1
  )
    inner = inner.children[0].structureOf?.();
  if (inner?.kind !== 'function-literal') return undefined;
  const value = inner;
  const params = outer.parameters;
  if (params.some((p) => p.rest === true)) return undefined;
  const required = params.filter((p) => p.optional !== true).length;
  if (count < required || count > params.length) return undefined;
  return { type: fn.type, facts: fn.facts, structureOf: () => value };
}

/**
 * The static type of `Apply(fn, …args)` when the callee `fn` is an
 * application that evaluates to a function before the call, read from
 * operand descriptors; `undefined` otherwise. A `Derivative` application
 * (`Derivative(x ↦ x^2)`) is typed by `appliedCalleeMapType`. A call of a
 * curried user function (`mk(1)` with `mk := n ↦ (x ↦ x + n)`) evaluates to
 * the inner function literal, whose parameters bind their arguments whole
 * (P1 and P2 of `docs/plans/2026-11-28-parameter-binding-model.md`): the
 * call is `any` when a collection reaches a parameter of no declaration or
 * of a wide type (`collectionAtWideParameter`), and keeps the type of its
 * signature otherwise. A function literal callee maps only at a parameter
 * declared `broadcastable<T>` (`broadcastLiteralApplicationType`).
 */
function applyLiteralMapType(
  fn: OperandDescriptor,
  args: ReadonlyArray<OperandDescriptor>,
  context?: TypeHandlerContext
): Type | undefined {
  const st = fn.structureOf?.();
  if (st?.kind !== 'application') return undefined;
  const derivative = appliedCalleeMapType(fn, args);
  if (derivative !== undefined) return derivative;
  const value = curriedLiteralValue(st, fn, context);
  if (value === undefined) return undefined;
  return collectionAtWideParameter(value.type, args) ? 'any' : undefined;
}

/**
 * The value of `Apply(fn, …args)` when it maps (`applyLiteralMaps`), built as
 * the named route builds the map of a user function with a
 * `broadcastable<T>` parameter (`BoxedFunction` evaluation, step 2c):
 * collections of different lengths
 * are the `incompatible-dimensions` error; a large source, or one of unknown
 * length (a `Filter`), gives the lazy `Map` form
 * (`lazyBroadcastMapIfNeeded`); otherwise the mapped arguments are
 * zipped into one `Apply(fn, …row)` per cell, a scalar argument, a tuple (a
 * point) or a string repeated whole in every cell. The per-cell `Apply` maps
 * again over a cell that is itself a collection when `T` cannot hold a list,
 * as the named route does, so a nested list is mapped to its cells:
 * `Apply((x: broadcastable<number>) ↦ 2x, [[1, 2], [3, 4]])` is
 * `[[2, 4], [6, 8]]`.
 *
 * The cells are returned unevaluated (`ApplyCells`), so that the
 * synchronous and the asynchronous handlers of `Apply` each evaluate them
 * their own way and then build the same list (`applyCellsValue`). The rows
 * are read one at a time, each after the cell before it is evaluated, because
 * a lazy argument computes its elements as they are read.
 */
function applyLiteralMapped(
  ce: ComputeEngine,
  fn: Expression,
  args: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | ApplyCells | undefined {
  // A parameter not declared `broadcastable<T>` takes its argument whole in
  // every cell (`literalMappedParameters`).
  const sig = fn.type.type;
  const maps = literalMappedParameters(sig) ?? (() => false);
  // The arguments of a rest parameter are bound whole, after the mapped
  // ones, in every cell (`mappedArgumentCount`).
  const fixed = Math.min(args.length, mappedArgumentCount(fn.type.type));
  const rest = args.slice(fixed);
  // An argument bound whole at a parameter that the literal annotates is
  // checked once for the call, before the map (`wholeBoundRefusal`, P2), as on
  // the named route: a list at `b: number` is the error of the call.
  const refusal = wholeBoundRefusal(fn, args, 'Apply', 1);
  if (refusal === 'hold') return ce._fn('Apply', [fn, ...args]);
  if (refusal !== undefined) return refusal;
  const mapped = (x: Expression, i: number) => literalArgumentMaps(sig, x, i);
  args = listedBroadcastOperands(args.slice(0, fixed), mapped);
  // Two mapped collections of different lengths are
  // `incompatible-dimensions`, as on the named route (`zipLengthMismatch`,
  // `setupDeclaredBroadcast`).
  const mismatch = zipLengthMismatch(ce, args.filter(mapped));
  if (mismatch) return mismatch;
  // A collection argument with no value yet (a symbol declared `list<…>`)
  // holds the application, as the named route does: mapping now would lift
  // it whole into every cell, and assigning it later could not recover the
  // element-wise result. This is also true when that argument is the only
  // collection: binding it whole would give a value of a different shape
  // than the mapped type of the call. Evaluating the held application again
  // after the symbol has a value maps it.
  if (
    args.some(
      (x, i) => maps(i) && !mapped(x, i) && isUnresolvedMappableOperand(x)
    )
  )
    return ce._fn('Apply', [fn, ...args, ...rest]);
  // A call that maps a position whose `T` can hold a list maps one rank, as
  // on the named route (`slotMapsOneRank`, `lazyElementFunction` and
  // `declaredBroadcastElement` in `boxed-function.ts`): each element must be
  // a `T` and binds whole (`ApplyWhole`), also when it is a list. Otherwise
  // each cell is an `Apply`, which maps again an element that is a list.
  const plan = broadcastableParamSlots(sig);
  const mask = args.map(mapped);
  const oneRank =
    plan !== undefined &&
    mask.some((m, i) => {
      const t = plan.at(i).elements;
      return m && t !== undefined && !cannotHoldAList(t);
    });
  // A failed cell of the lazy map has the error of the cells below
  // (`origin`, `LazyBroadcastOrigin` in `collection-utils.ts`): the
  // `ErrorBroadcast` entry of `applyCellsValue`, and, for a map of one rank,
  // the error of the element that `declaredBroadcastElement` refuses.
  const lazy = oneRank
    ? lazyBroadcastMapIfNeeded(
        ce,
        'Apply',
        [...args, ...rest],
        (_x, i) => i < fixed && mask[i],
        numericApproximation === true,
        {
          strictLengths: false,
          callee: fn,
          paramTypes: (i) => (mask[i] ? plan.at(i).elements : undefined),
          origin: {
            operator: 'Apply',
            refusal: (items) => {
              let k = 0;
              const row = args.map((x, i) => (mask[i] ? items[k++] : x));
              const cell = declaredBroadcastElement(
                ce,
                undefined,
                fn,
                plan,
                row,
                mask
              );
              return isFunction(cell, 'Error') ? cell : undefined;
            },
          },
        }
      )
    : lazyBroadcastMapIfNeeded(
        ce,
        'Apply',
        [fn, ...args, ...rest],
        (x, i) => i > 0 && i <= fixed && mapped(x, i - 1),
        numericApproximation === true,
        // Only the mapped arguments are compared (`zipLengthMismatch`
        // above): the callee and an argument bound whole are not.
        { strictLengths: false, origin: { operator: 'Apply' } }
      );
  if (lazy) return lazy;
  const rows = zipBroadcast(args, mapped);
  return {
    nextCall: () => {
      const { done, value } = rows.next();
      if (done) return undefined;
      if (!oneRank) return ce._fn('Apply', [fn, ...value, ...rest]);
      const cell = declaredBroadcastElement(
        ce,
        undefined,
        fn,
        plan,
        value,
        mask
      );
      return rest.length > 0 && isFunction(cell, 'ApplyWhole')
        ? ce._fn('ApplyWhole', [...cell.ops, ...rest])
        : cell;
    },
  };
}

/**
 * The cells of a mapped application of a function literal, before they are
 * evaluated: each call of `nextCall` reads the next row and gives its
 * `Apply`, and `undefined` after the last row. A handler evaluates each
 * `Apply` before it asks for the next one. The value is a `List`
 * (`applyCellsValue`).
 */
type ApplyCells = {
  nextCall: () => Expression | undefined;
};

function isApplyCells(x: Expression | ApplyCells | undefined): x is ApplyCells {
  return x !== undefined && 'nextCall' in x;
}

/**
 * The value of a mapped application of a function literal, from the values
 * of its cells (`results`, in the order of the rows). An element that
 * fails says that the application was element-wise, as on the named routes
 * (`annotateBroadcastErrors`).
 */
function applyCellsValue(
  ce: ComputeEngine,
  cells: ApplyCells,
  results: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression {
  return ce._fn(
    'List',
    annotateBroadcastErrors(
      'Apply',
      listedBroadcastCells(ce, results, numericApproximation)
    )
  );
}

/**
 * The qualified member call `ProtocolMember(P, "m", …args)` that the operands
 * `[Field(P, "m"), …args]` of an `Apply` stand for, when `P` names a protocol
 * and `m` is one of its function members; `undefined` otherwise.
 *
 * `P.m(x)` and `x.(P.m)()` are one call, so they have one canonical form.
 * The handlers of `ProtocolMember` check the arguments against the
 * requirement, give the type of the call with `Self` bound to the type of
 * the receiver, and give the effects of the member: the `Apply` of the value
 * of `P.m` reads as a call of a computed function, whose effects are not
 * known and whose type keeps `Self`. A call with no argument has no receiver
 * and stays an `Apply`, as does a member that the protocol inherits, which
 * the `ProtocolMember` handlers do not resolve.
 */
function qualifiedMemberCall(
  ce: ComputeEngine,
  args: ReadonlyArray<Expression>
): Expression | undefined {
  const [callee, ...callArgs] = args;
  if (
    callArgs.length === 0 ||
    !isFunction(callee, 'Field') ||
    callee.nops !== 2 ||
    !isString(callee.op2) ||
    !isLibraryOperator(callee, 'Field') ||
    // A value of the name (a parameter or a local named like the protocol,
    // with no value until the code runs) is read by the `Field` when the
    // call is evaluated, not the protocol.
    callee.op1.valueDefinition !== undefined
  )
    return undefined;
  const record = protocolOfSymbol(ce, callee.op1);
  const member = callee.op2.string;
  if (record?.members[member]?.kind !== 'function') return undefined;
  return libraryFunction(ce, 'ProtocolMember', [
    ce.string(qualifiedProtocolKey(ce, record)),
    ce.string(member),
    ...callArgs,
  ]);
}

/**
 * The product that `expression`, `Apply(Subscript(f, k), …args)`, stands for
 * once the index `k` has an integer value, when the term `f_1(…args)` is a
 * product; `undefined` when the term is a call, and for any other `Apply`.
 * `args` are the evaluated arguments.
 *
 * The parser writes the call `f_k(x)` in the body of `\sum_{k=1}^{2}` as
 * `Apply(Subscript(f, k), x)`, so that each term calls its own function
 * (`_subscriptBoundIndexes()` in `latex-syntax/parse.ts`). It decides on
 * the call before the names of the terms are known. The term is read here as
 * the juxtaposition of the name of the term with its arguments, with the rule
 * of `canonicalInvisibleOperator()`: a call when `f_1` is undeclared or a
 * function, a product when `f_1` has a value or a type that is not a
 * function (`w_1(4)` is `8` when `w_1` is `2`, not the value `2` of a
 * constant callee). A call is left to the application of `Apply`, which
 * keeps the exact form of each argument for a numeric evaluation. Only a
 * subscript whose index a binder binds stays a `Subscript` in the canonical
 * form: `Subscript(f, 1)` is the symbol `f_1`, and `Apply(f_1, x)` is the
 * call `f_1(x)`. The index must be a symbol, the form that the parser
 * writes: its value is read again here, and reading a symbol has no
 * effect.
 */
function subscriptedTerm(
  engine: ComputeEngine,
  expression: Expression | undefined,
  args: ReadonlyArray<Expression>
): Expression | undefined {
  if (expression === undefined || !isFunction(expression, 'Apply'))
    return undefined;
  const head = expression.op1;
  if (!isFunction(head, 'Subscript') || !isSymbol(head.op1)) return undefined;
  const indexName = isFunction(head.op2, 'Delimiter') ? head.op2.op1 : head.op2;
  if (!isSymbol(indexName)) return undefined;
  const index = indexName.evaluate();
  if (!isNumber(index) || index.isInteger !== true) return undefined;
  const name = engine.box(['Subscript', { sym: head.op1.symbol }, index.json]);
  if (!isSymbol(name)) return undefined;
  const list: MathJsonExpression =
    args.length === 0
      ? ['Delimiter']
      : args.length === 1
        ? ['Delimiter', args[0].json]
        : ['Delimiter', ['Sequence', ...args.map((x) => x.json)], "'(,)'"];
  const term = engine.box(['InvisibleOperator', { sym: name.symbol }, list]);
  return term.operator === name.symbol ? undefined : term;
}

/**
 * The steps of the evaluation of `Apply(fn, …args)` that come before the
 * application of `fn`, shared by the synchronous and the asynchronous
 * handlers of `Apply`. `ops` is `[fn, …args]`, evaluated. The answer is:
 * - the value of the evaluation, when a step decides it (an error, a held
 *   application, a lazy map);
 * - the cells of a mapped application (`ApplyCells`), which the handler
 *   evaluates;
 * - `undefined` when `fn` must be applied to the arguments.
 */
function applyBeforeApplication(
  engine: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | ApplyCells | undefined {
  // A function literal maps over a collection argument at a parameter
  // declared `broadcastable<T>`, like a named user function
  // (`applyLiteralMaps`). An error
  // callee or argument bubbles first, as `apply()` does; an error inside a
  // collection's cell is not an error argument (`errorValue` stops at a
  // collection literal) and stays in its cell.
  if (applyLiteralMaps(ops[0], ops.slice(1))) {
    const err =
      errorValue(ops[0]) ??
      ops
        .slice(1)
        .map((a) => errorValue(a))
        .find((e) => e !== undefined);
    if (err !== undefined) return err;
    const mapped = applyLiteralMapped(
      engine,
      ops[0],
      ops.slice(1),
      numericApproximation
    );
    if (mapped !== undefined) return mapped;
  }
  // An argument of a function literal that is an error (refused when the
  // call was boxed, `validatedLiteralApplicationOperands`, or an error when
  // evaluated) is the value of the application, with the breadcrumb frame of
  // this `Apply` and the position of the argument, as a call of a named
  // function gives it (`ErrorFrame('h', 1)`).
  if (isFunction(ops[0], 'Function')) {
    for (let k = 1; k < ops.length; k++) {
      const err = errorValue(ops[k], { operator: 'Apply', index: k + 1 });
      if (err !== undefined) return err;
    }
  }
  return undefined;
}

/**
 * The options of the application of `fn` in `Apply(fn, …args)`, shared by
 * the synchronous and the asynchronous handlers of `Apply`. `ops` is
 * `[fn, …args]`, evaluated, and `expression` is the node being evaluated.
 */
function applyApplicationOptions(
  engine: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  expression: Expression | undefined,
  numericApproximation: boolean | undefined
): ApplyOptions {
  // Under `.N()`, the written arguments (the operands of `expression`) are
  // recorded behind the activations (`exactArgumentSources`), as a call of a
  // named function records them (`applyFunctionLiteralWith`,
  // `boxed-function.ts`), so that a jump in the body reads the exact value of
  // its operand: `Apply(x ↦ Floor(x), (25! − 1)/24!).N()` was 25, for 24.
  const exactSources =
    expression !== undefined &&
    isFunction(expression) &&
    expression.nops === ops.length &&
    recordsWrittenArguments(engine, numericApproximation)
      ? exactArgumentSources(engine, expression.ops.slice(1))
      : undefined;
  // The breadcrumb of a surplus argument names this `Apply`, whose first
  // argument is its second operand (`ApplyOptions.arityFrame`). Under `.N()`
  // the body runs with the numeric request, as the body of a named function
  // does (`applyFunctionLiteralWith`): a jump in it then reads the recorded
  // argument. Applied exactly, the body read the approximation bound to the
  // parameter, and the numeric pass over the result in
  // `applyAfterApplication` could not undo that.
  return {
    arityFrame: { operator: 'Apply', firstArgumentIndex: 2 },
    exactSources,
    ...(numericApproximation ? { numericApproximation: true } : {}),
  };
}

/**
 * The steps of the evaluation of `Apply(fn, …args)` that come after the
 * application of `fn`, shared by the synchronous and the asynchronous
 * handlers of `Apply`. `result` is the value of the application and `ops`
 * is `[fn, …args]`, evaluated.
 */
function applyAfterApplication(
  result: Expression,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression {
  // An argument that the literal refuses (a parameter declared `real` and a
  // string argument) is the value of the application, as for a call of a
  // named function (`_refusedArgumentError` in `boxed-function.ts`).
  // `apply()` marks the argument with the error in an inert `Apply`, and
  // that form is not kept here.
  const refused = refusedLiteralArgumentError(result, ops.slice(1), 'Apply', 1);
  if (refused !== undefined) return refused;
  if (!numericApproximation) return result;
  // N(f(x)) = N of the applied result: without this, e.g.
  // `Apply(Derivative(LambertW), 0.5).N()` returned the symbolic derivative
  // with `LambertW(0.5)` unevaluated. Guard: when the application stayed
  // symbolic (unresolved symbolic derivative, returned as an `Apply`
  // expression), re-entering N() here would recurse forever.
  if (isFunction(result, 'Apply')) {
    // An application of a `Derivative` with no symbolic closed form (the
    // differentiation growth budget tripped on a deeply-nested body, the
    // head stayed unresolved, or the closed form was incomplete and the
    // `Derivative` handler kept the node inert) numericizes through the
    // stencil fallback — the SAME `centeredDiffHigherOrder` the compiled
    // javascript target emits as `_SYS.nd`, so the two routes agree
    // bit-for-bit (Tycho item 177, user-ruled shared-budget fallback
    // 2026-08-14). Only under `numericApproximation`: plain `evaluate()`
    // returned above, keeping the exactness contract (symbolic, unchanged).
    return numericDerivativeOfApply(result) ?? result;
  }
  return result.N();
}

/**
 * The canonical form of a pipe STAGE that is a unary function literal: a
 * written literal with one parameter, or the shorthand spelling (a literal
 * with no parameter list whose body mentions exactly one placeholder, `_` or
 * `_1`, the first argument, the only one a pipe supplies), either one
 * possibly parenthesized (`Delimiter`). `undefined` for any other stage.
 * The literal is canonicalized in a fresh placeholder scope, so a global
 * named `_` or `_1` cannot capture its parameter.
 */
function pipeLiteralStage(
  ce: ComputeEngine,
  stage: Expression
): Expression | undefined {
  while (isFunction(stage, 'Delimiter') && stage.nops === 1) stage = stage.op1;
  if (!isFunction(stage, 'Function')) return undefined;
  if (stage.nops === 1) {
    // Only the FREE slots of the body count: a slot that a nested literal
    // binds is not a parameter of this stage (`freeAnonymousSlots`).
    const slots = freeAnonymousSlots(stage.op1);
    const usesUnderscore = slots.has('_');
    const usesFirst = slots.has('_1');
    if (usesUnderscore === usesFirst || slots.size !== 1) return undefined;
    // Give the shorthand literal its parameter explicitly.
    stage = ce._fn(
      'Function',
      [stage.op1, ce.symbol(usesUnderscore ? '_' : '_1', { canonical: false })],
      { canonical: false }
    );
  } else if (stage.nops !== 2) return undefined; // body + one parameter
  return canonicalWithFreshPlaceholders(stage);
}

/**
 * What the evaluation of `Pipe(x, stage)` does once its topic `x` is known
 * (`PipeStep`), shared by the synchronous and the asynchronous handlers of
 * `Pipe`: the stage is examined, and the value is either known now, or is
 * the value of an expression to evaluate, or is the application of a callee
 * to the topic. The examination never evaluates the topic; `evaluated` says
 * that `x` is already its value (the value of a chained pipe). A stage that is
 * lifted to a constant function, or that is held with an unknown type, is
 * evaluated first (see the comment in `pipeStep`): the step
 * `evaluateStage` holds that stage, and `next` gives the step that follows
 * from its value. The synchronous handler evaluates the stage and the
 * asynchronous handler awaits it, so that a stage such as `F()`, where `F`
 * has only an `evaluateAsync` handler and returns a function, is applied.
 */
type PipeStep =
  | PipeFinalStep
  | {
      kind: 'evaluateStage';
      stage: Expression;
      topic?: Expression;
      next: (value: Expression, topic: Expression) => PipeFinalStep;
    }
  | {
      /** The types do not decide how the stage takes the piped value
       * (`pipeFunctionStep`): the piped value is evaluated, exactly, and
       * `next` gives the step that follows from its value. */
      kind: 'evaluateTopic';
      topic: Expression;
      next: (value: Expression) => PipeFinalStep;
    };

/** A step of a pipe (`PipeStep`) that does not evaluate the stage first. */
type PipeFinalStep =
  | { kind: 'rewrite'; steps: OperandSteps<Expression | undefined> }
  | { kind: 'value'; value: Expression | undefined }
  | {
      kind: 'evaluate';
      expr: Expression;
      /** An error that the value embeds is the value of the pipe. */
      embeddedError: boolean;
      /** The binding that the name of the stage is lent while `expr` is
       * evaluated (`pipeStageBorrow`). When the piped value `topic` of
       * `expr` is not yet evaluated, `build` builds `expr` again from its
       * value: `evaluateAsync` awaits that value outside the scope that
       * lends the binding, which must not span an `await`. */
      borrowed?: {
        borrow: PipeStageBorrow;
        topic?: Expression;
        build?: (topic: Expression) => Expression;
      };
    }
  | {
      kind: 'apply';
      callee: Expression;
      args: Expression[];
      options: ApplyOptions | undefined;
    };

/**
 * Prepare a direct pipe slot, implicit or explicit, that takes the topic
 * by value.
 *
 * A pipe supplies the value of its topic even in a quoted formula.
 */
function pipeCompletedCall(
  ce: ComputeEngine,
  topicAt: number,
  completed: { call: Expression; written?: Expression }
): Expression {
  const { call, written } = completed;
  if (!isFunction(written)) return call;
  // The first operand of a call by a qualified name is the callee:
  // `Apply(Module(ReplaceAll), e, r)`.
  const qualified = written.operator === 'Apply';
  const op = qualified ? call : written;
  if (
    !isLibraryOperator(op, 'IsSame') &&
    !(
      (isLibraryOperator(op, 'ReplaceAll') ||
        (isFormulaHead(op.operator) && isLibraryOperator(op))) &&
      topicAt === (qualified ? 1 : 0)
    )
  )
    return call;
  const ops = [...written.ops];
  ops[topicAt] = ce._fn('Evaluate', [ops[topicAt]], { canonical: false });
  return ce._fn(written.operator, ops, { canonical: false }).canonical;
}

/** A unit stage is syntax. Resolve its factors without evaluating their
 * product, which can simplify or give a bound variable a value.
 *
 * A string literal (`q |> "min"`) is a unit stage too, whatever it holds:
 * `UnitConvert` parses it (`unitOperand`) and reports an unknown unit. It is
 * the way to write a unit whose name is also the name of a function, which
 * the bare form calls (`q |> min`). */
function pipeUnit(
  ce: ComputeEngine,
  stage: Expression
): Expression | undefined {
  if (isString(stage)) return stage;
  if (isSymbol(stage)) {
    if (ce.lookupDefinition(stage.symbol) !== undefined) return undefined;
    const unit = parseUnitDSL(unitSpelling(stage.symbol, false));
    if (!unit || (typeof unit === 'string' && !getUnitDimension(unit)))
      return undefined;
    return ce.box(unitSymbols(unit), { form: 'raw' });
  }
  if (!isFunction(stage)) return undefined;
  if (
    isFunction(stage, 'Power') &&
    stage.nops === 2 &&
    isNumber(stage.op2) &&
    Number.isInteger(stage.op2.re) &&
    stage.op2.im === 0
  ) {
    const base = pipeUnit(ce, stage.op1);
    return base && ce._fn('Power', [base, stage.op2], { canonical: false });
  }
  if (!['Multiply', 'Divide'].includes(stage.operator) || stage.nops < 2)
    return undefined;
  const factors = stage.ops.map((op) => pipeUnit(ce, op));
  if (factors.some((v) => !v)) return undefined;
  return ce._fn(stage.operator, factors as Expression[], { canonical: false });
}

/** Arithmetic on an untyped argument can infer a number even when the
 * actual result is a quantity. Keep early diagnostics for literal and
 * annotated numbers. Leave a computed initializer to pipeStep. */
function knownUnitlessNumber(ce: ComputeEngine, input: Expression): boolean {
  if (isNumber(input)) return true;
  if (!isSymbol(input) || !input.type.matches('number')) return false;
  const binding = ce.lookupDefinition(input.symbol);
  if (!isValueDef(binding) || binding.value.inferredType) return false;
  const def = binding.value;
  if (!def._blockLocal) return true;
  let scope = ce.context.lexicalScope;
  while (scope.parent && !scope.bindings.has(input.symbol))
    scope = scope.parent;
  const statements =
    programVariableStatementsOf(def) ?? blockStatementsOf(scope);
  const declaration = statements?.find(
    (s) => isFunction(s, 'Declare') && isSymbol(s.op1, input.symbol)
  );
  if (!declaration || !isFunction(declaration)) return false;
  const init = rawDeclaredValue(declaration.ops);
  const numeric = (x: Expression): boolean =>
    isNumber(x) ||
    (isFunction(x) &&
      ['Negate', 'Add', 'Subtract', 'Multiply', 'Divide', 'Power'].includes(
        x.operator
      ) &&
      x.ops.every(numeric));
  return init === undefined || numeric(init);
}

function unitlessPipe(
  ce: ComputeEngine,
  input: Expression,
  stage: Expression
): Expression {
  return ce.error([
    'unitless-pipe',
    isString(stage)
      ? `Conversion requires a quantity. To attach a unit, write \`quantity(${input}, ${stage})\`.`
      : `Conversion requires a quantity. To attach a unit, write \`${input} ${sym(stage) ?? stage}\`.`,
  ]);
}

function invalidPipeBranches(stage: Expression): Expression | undefined {
  if (
    !isFunction(stage, 'Tuple') &&
    !isFunction(stage, 'Dictionary') &&
    !isDictionaryNode(stage)
  )
    return undefined;
  if (freeAnonymousSlots(stage).size > 0)
    return stage.engine.error([
      'invalid-pipe-branch',
      'A branch receives the whole input. Write xs => take(xs, 3) instead of take(_, 3).',
    ]);
  if (!isFunction(stage, 'Tuple')) {
    const dict = stage.canonical;
    if (
      isDictionaryNode(dict) &&
      dict.values.every((v) => v.type.matches('function'))
    ) {
      const i = dict.values.findIndex((v) => pipeStageArityError(v));
      if (i >= 0)
        return stage.engine.error([
          'invalid-pipe-branch',
          `Branch "${dict.keys[i]}" must be a unary function.`,
        ]);
    }
    return undefined;
  }
  if (!stage.nops)
    return stage.engine.error([
      'invalid-pipe-branch',
      'A pipe needs at least one branch.',
    ]);
  for (const [i, op] of stage.ops.entries()) {
    const value = op.canonical;
    if (value.type.isUnknown) continue;
    if (
      provablyDisjoint(value.type.type, 'function') ||
      pipeStageArityError(value)
    )
      return stage.engine.error([
        'invalid-pipe-branch',
        `Branch ${i + 1} must be a unary function. Write xs => take(xs, 3) for a call.`,
      ]);
  }
  return undefined;
}

const PIPE_SET = parseType('set<any>');

/** A stage value distinct from a function. Never lift a branch container
 * into a function by treating its free names as parameters. */
function pipeContainerType(t: Type): boolean {
  return (
    t !== 'unknown' &&
    t !== 'never' &&
    (isTupleShapedType(t) ||
      isSubtype(t, DICTIONARY_SHAPE_TYPE) ||
      isSubtype(t, PIPE_SET))
  );
}

function pipeContainerResult(
  context: TypeHandlerContext,
  input: OperandDescriptor,
  stage: OperandDescriptor
): Type | undefined {
  const t = heldOperandType(context, stage);
  if (!pipeContainerType(t)) return undefined;
  const x = heldOperandType(context, input);
  if (typeof t !== 'string' && t.kind === 'tuple') {
    const st = stage.structureOf?.();
    const result = (type: Type, i: number): Type => {
      const branch = st?.kind === 'tuple' ? st.elements[i] : undefined;
      const fn = branch?.structureOf?.();
      if (
        fn?.kind === 'symbol' &&
        fn.lookupByName !== false &&
        resolvesToSystemBinding(context.engine, fn.name)
      ) {
        const derived = context.derive(fn.name, [describeBoundSymbol(x)]);
        if (derived && derived !== 'unknown') return derived;
      }
      return functionResult(type) ?? 'unknown';
    };
    return {
      kind: 'tuple',
      elements: t.elements.map(({ type }, i) => ({ type: result(type, i) })),
    };
  }
  if (isSubtype(t, PIPE_SET)) {
    if (x === 'unknown' || x === 'any') return 'unknown';
    if (isSubtype(x, 'string')) return 'string';
    if (isSubtype(x, 'indexed_collection'))
      return { kind: 'list', elements: collectionElementType(x) ?? 'unknown' };
    return 'boolean';
  }
  if (typeof t !== 'string' && t.kind === 'record') {
    const fields = Object.entries(t.elements);
    if (
      fields.length &&
      fields.every(([, type]) => isSubtype(type, 'function'))
    )
      return {
        kind: 'record',
        elements: Object.fromEntries(
          fields.map(([name, type]) => [
            name,
            functionResult(type) ?? 'unknown',
          ])
        ),
      };
  }
  if (
    typeof t !== 'string' &&
    t.kind === 'dictionary' &&
    isSubtype(t.values, 'function')
  )
    return {
      kind: 'dictionary',
      values: functionResult(t.values) ?? 'unknown',
    };
  if (!provablyDisjoint(t, DICTIONARY_SHAPE_TYPE) && typeof t !== 'string') {
    const fields =
      t.kind === 'record'
        ? Object.values(t.elements)
        : t.kind === 'dictionary'
          ? [t.values]
          : [];
    if (fields.some((type) => provablyDisjoint(type, 'function'))) {
      const key = input.structureOf?.();
      if (
        key?.kind === 'string' &&
        t.kind === 'record' &&
        Object.hasOwn(t.elements, key.text)
      )
        return t.elements[key.text];
      const lookup = context.derive('At', [
        describeBoundSymbol(t),
        describeBoundSymbol('string'),
      ]);
      if (lookup && lookup !== 'error' && isSubtype(x, 'list'))
        return { kind: 'list', elements: lookup };
      if (isSubtype(x, 'string')) return lookup;
    }
  }
  return 'unknown';
}

/** Execute branches as ordinary unary calls, including when their input is
 * a collection. Both evaluation drivers stop on the first propagated error. */
function* pipeContainerSteps(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression,
  literal = false
): OperandSteps<Expression | undefined> {
  if (isSubtype(stage.type.type, PIPE_SET)) {
    if (topic.isIndexedCollection || isString(topic))
      return yield libraryFunction(ce, 'At', [topic, stage]);
    return yield libraryFunction(ce, 'Element', [topic, stage]);
  }
  const dict = isDictionaryNode(stage) ? stage : undefined;
  const branches =
    dict?.values ?? (isFunction(stage, 'Tuple') ? stage.ops : undefined);
  if (!branches) return undefined;
  const functions = branches.map((branch) => branch.type.matches('function'));
  if (
    branches.some(
      (branch, i) =>
        !functions[i] &&
        isSymbol(branch) &&
        !provablyDisjoint(branch.type.type, 'function')
    )
  )
    return undefined;
  if (dict && (!branches.length || functions.includes(false))) {
    if (topic.isIndexedCollection && !isString(topic)) {
      const body = ce._fn('At', [dict, ce.symbol('_')]);
      const lookup = libraryFunction<Expression>(ce, 'Function', [body]);
      return yield libraryFunction(ce, 'Map', [lookup, topic]);
    }
    return yield ce._fn('At', [dict, topic]);
  }
  if (!branches.length)
    return ce.error([
      'invalid-pipe-branch',
      'A pipe needs at least one branch.',
    ]);
  let input = topic;
  if (input.isLazyCollection && input.isIndexedCollection) {
    const count = listingCountUpperBound(input) ?? countBeforeListing(input);
    if (
      typeof count === 'number' &&
      count <= ce.maxCollectionSize &&
      isWalkableFiniteCollection(input)
    ) {
      input = yield libraryFunction(ce, 'ListFrom', [input]);
      if (!input.isValid) return errorValue(input) ?? input;
    } else if (!isTransitivelyPure(input))
      return ce.error([
        'invalid-pipe-branch',
        'Bound and materialize the input before sharing it between branches, for example with listFrom(take(xs, 100)).',
      ]);
  }
  const results: Expression[] = [];
  for (const [i, provider] of branches.entries()) {
    const branch = literal ? yield provider : provider;
    if (!branch.isValid) return errorValue(branch) ?? branch;
    if (!branch.type.matches('function'))
      return ce.error([
        'invalid-pipe-branch',
        `Branch ${i + 1} must be a unary function. Write xs => take(xs, 3) for a call.`,
      ]);
    const arity = pipeStageArityError(branch);
    if (arity !== undefined) return arity;
    const result = yield libraryFunction(ce, 'Apply', [branch, input]);
    if (!result.isValid) return errorValue(result) ?? result;
    results.push(
      dict ? ce._fn('Tuple', [ce.string(dict.keys[i]), result]) : result
    );
  }
  return dict
    ? libraryFunction(ce, 'Dictionary', results)
    : ce._fn('Tuple', results);
}

/** Whether `expr` holds a call of a calculus operator or a solver with a free
 * slot (`_`, `_1`, …) in its operands. A list stored as numbers holds none,
 * and reading its `ops` would box every element. */
function hasSlotInFormula(expr: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (!isFunction(e) || e._numericStore !== undefined || seen.has(e))
      return false;
    seen.add(e);
    if (isFormulaHead(e.operator) && freeAnonymousSlots(e).size > 0)
      return true;
    return e.ops.some(visit);
  };
  return visit(expr);
}

function pipeStep(
  ce: ComputeEngine,
  x: Expression,
  rawStage: Expression,
  numericApproximation: boolean | undefined,
  evaluated: boolean
): PipeStep {
  // Function bodies can be boxed before the enclosing declaration of a
  // captured name has acquired its inferred type. Read the binding's type,
  // never the value supplied by an activation.
  // A quantity of unknown type when boxed needs the same check at the
  // application boundary, after reading its value once.
  const unit = pipeUnit(ce, rawStage);
  if (unit) {
    const convert = (value: Expression): PipeFinalStep =>
      isNumber(value)
        ? { kind: 'value', value: unitlessPipe(ce, value, rawStage) }
        : {
            kind: 'evaluate',
            expr: libraryFunction(ce, 'UnitConvert', [value, unit]),
            embeddedError: true,
          };
    return evaluated
      ? convert(x)
      : { kind: 'evaluateTopic', topic: x, next: convert };
  }
  if (orderingStage(ce, rawStage))
    return {
      kind: 'evaluate',
      expr: sortBy(ce, x, rawStage.canonical),
      embeddedError: true,
    };
  if (knownRuleStage(ce, rawStage))
    return {
      kind: 'evaluate',
      expr: ruleStageCall(ce, x, rawStage),
      embeddedError: true,
    };
  // A bare formula stage has the same topic slot as an explicit _.
  if (
    isSymbol(rawStage) &&
    isFormulaHead(rawStage.symbol) &&
    isLibraryDefinition(
      ce,
      rawStage.symbol,
      ce.lookupDefinition(rawStage.symbol)
    )
  ) {
    const written = ce._fn(rawStage.symbol, [x], { canonical: false });
    return {
      kind: 'evaluate',
      expr: pipeCompletedCall(ce, 0, { call: written, written }),
      embeddedError: true,
    };
  }
  // Implicit topic argument: `xs |> Take(10)` fills the missing
  // argument slot with `_`, i.e. `xs |> Take(_, 10)` — and for a
  // callback-first operator, `xs |> Map(f)` is `xs |> Map(f, _)` (see
  // `pipeStageWithImplicitTopic` for the gate and slot placement). The
  // rewritten stage is raw, exactly like the held operand, so the
  // shorthand machinery below binds the topic to the placeholder as
  // usual.
  const stageForMap =
    pipeStageWithImplicitTopic(ce, rawStage, x, true) ?? rawStage;

  // The completed call is built with the piped value IN its slot, not
  // through the `_` placeholder, which is the identity-function
  // shorthand at a function slot: `[2] |> Map("s")` put `_` in the
  // callback slot of `Map`, so the stage became `Map(x ↦ x, "s")`,
  // whose value `["s"]` was reported as the stage that is not a
  // function. With the piped value in its slot, the call is
  // `Map([2], "s")`, which reports `[2]` and its type, as the direct
  // call does. This is the call that the static check canonicalizes
  // (`pipeStageAsCall`). The value is the value the placeholder route
  // gave: an error that the call embeds is the value of the pipe
  // (`errorValue`), as for the application of a function literal whose
  // body evaluates to that call.
  if (stageForMap !== rawStage) {
    const completed = pipeStageAsCall(ce, x, rawStage, true);
    if (completed?.topicAt !== undefined)
      return {
        kind: 'evaluate',
        expr: pipeCompletedCall(ce, completed.topicAt, completed),
        embeddedError: true,
      };
  }

  // A unary function-literal stage (`xs |> x ↦ x^2`, `xs |> _^2`) takes
  // the piped value whole, or one element at a time, as its type and the
  // type of the piped value decide (`pipeFunctionStep`). The stage is
  // canonical when this pipe was canonicalized, raw when it is evaluated
  // from a held form.
  const literal = pipeUnaryLiteral(ce, stageForMap);
  if (literal !== undefined)
    return pipeFunctionStep(ce, x, literal, numericApproximation, evaluated);

  // Canonicalization can lift a bare formula to a Function, hiding
  // the placeholder. Place the request while the slot is still visible.
  let f = canonicalWithFreshPlaceholders(stageForMap);
  let directSlot = false;
  if (isFormulaHead(f.operator) && isFunction(stageForMap)) {
    const index = stageForMap.operator === 'Apply' ? 1 : 0;
    const slot = stageForMap.ops[index];
    directSlot = isSymbol(slot, '_') || isSymbol(slot, '_1');
    if (directSlot)
      f = pipeCompletedCall(ce, index, { call: f, written: stageForMap });
  }
  // A slot inside the formula of a calculus operator or a solver, as in
  // `t^2 |> D(_*t, t)`: the stage is `_ ↦ D(_*t, t)`, made from the stage as
  // written. The variable of the operator is then also the variable of the
  // piped formula. A literal made below from the canonical stage would
  // substitute the piped value without that rule.
  // A direct slot of `ReplaceAll` or `IsSame` is prepared below, and must
  // still be visible there.
  if (
    !directSlot &&
    f.operator !== 'ReplaceAll' &&
    f.operator !== 'IsSame' &&
    freeAnonymousSlots(f).size > 0 &&
    hasSlotInFormula(f)
  )
    f = canonicalFunctionLiteral(stageForMap) ?? f;
  // A direct pipe slot supplies the topic value just as an implicit slot
  // does. Make that request here before the slot becomes a parameter.
  if (isFunction(f, 'ReplaceAll') || isFunction(f, 'IsSame')) {
    const slots = f.operator === 'IsSame' ? f.ops : [f.op1];
    for (const [index, slot] of slots.entries())
      if (isSymbol(slot, '_') || isSymbol(slot, '_1'))
        f = pipeCompletedCall(ce, index, { call: f, written: f });
  }

  // The right operand must be applicable. A statically-refutable rhs — a
  // literal number, string, or boolean — can never be a function, so
  // return an `incompatible-type` error (covering the non-strict route
  // and an rhs that evaluated to a bare literal at runtime). This check
  // stays here rather than in the type system, which cannot validate the
  // held (lazy) operands, and rather than in `apply()`, whose
  // constant-nullary shorthand (`Apply(3, 5)` → `3`, a documented
  // `Apply` behavior with its own pins) must be preserved: `Pipe` is
  // deliberately stricter than `Apply`. Anything else non-applicable
  // stays inert (returns `undefined`).
  if (isRefutablePipeTarget(f))
    return {
      kind: 'value',
      value: ce.typeError('function', f.type, f.toString()),
    };

  // A stage that `apply()` would lift to a CONSTANT function — one that
  // is not a function literal, a symbol, or an expression that denotes
  // a function, and that has neither a slot (`_`, `_1`…`_9`) nor a
  // free unknown to become a parameter (`5 |> y + 1` is `y ↦ y + 1`) —
  // ignores the piped value: `[1,2] |> 10 + [3,4][1]` gave `13`. Such
  // a stage is evaluated instead, and its VALUE is the function to
  // apply. A value that is provably not a function is the same
  // `incompatible-type` error as a literal stage (`[1,2] |> 10 + 3`),
  // because a stage that ignores the piped value is almost certainly a
  // mistake (user decision 2026-09-30). The explicit spelling of a
  // constant function, a nullary literal (`() => 7`), is a function
  // literal and is not affected. A value whose type can still be a
  // function (an unknown function such as `Compose(Sqrt, Sqrt)`, typed
  // `unknown`) leaves the pipe unevaluated, as a stage that is an
  // undefined symbol does: it can evaluate once the function is
  // defined.
  const dynamic = (): PipeStep => ({
    kind: 'evaluateStage',
    stage: f,
    topic: evaluated ? undefined : x,
    next: (callee, topic) =>
      isSymbol(f) && (isFunction(callee, 'Function') || isSymbol(callee))
        ? pipeFunctionStep(ce, topic, callee, numericApproximation, true)
        : pipeEvaluatedStageStep(ce, topic, callee, numericApproximation),
  });
  // A literal tuple always denotes branches. A dictionary does too once
  // its types establish that each field produces a function. Evaluate a
  // provider just before its branch so an error skips all later work.
  if (
    isFunction(f, 'Tuple') ||
    (isDictionaryNode(f) &&
      f.values.length &&
      f.values.every((v) => v.type.matches('function')))
  ) {
    const branches = (input: Expression): PipeFinalStep =>
      !input.isValid
        ? { kind: 'value', value: errorValue(input) ?? input }
        : { kind: 'rewrite', steps: pipeContainerSteps(ce, input, f, true) };
    return evaluated
      ? branches(x)
      : { kind: 'evaluateTopic', topic: x, next: branches };
  }
  if (
    pipeContainerType(f.type.type) &&
    freeAnonymousSlots(stageForMap).size === 0
  )
    return dynamic();
  if (isSymbol(f) && f.valueDefinition && !f.type.matches('function'))
    return dynamic();
  if (!isSymbol(f) && !isFunction(f, 'Function')) {
    const lifted = canonicalFunctionLiteral(f);
    // A stage whose free unknowns became parameters is applied as
    // lifted here, so that `apply()` does not lift it a second time.
    if (isFunction(lifted, 'Function') && lifted.nops > 1)
      return pipeApplicationStep(ce, x, lifted, numericApproximation);
    // A stage of UNKNOWN type comes back unchanged from
    // `canonicalFunctionLiteral`, held as a function value (its
    // `isHeldCallee`): `Compose(Sqrt, Sqrt)` for an undefined
    // `Compose`. Its VALUE decides, as for a constant lift below: a
    // value that is still of unknown type leaves the pipe
    // unevaluated, where `apply()` would answer an inert `Apply`.
    const held = lifted === f && !isFunction(f, 'Function') && f.type.isUnknown;
    if ((isFunction(lifted, 'Function') && lifted.nops === 1) || held)
      return dynamic();
  }
  // The name of a function takes the piped value as a unary function
  // literal does. A stage that is the VALUE of an expression (the step
  // above), or a call with a slot, is applied to the piped value whole.
  if (isSymbol(f))
    return pipeFunctionStep(ce, x, f, numericApproximation, evaluated);
  return pipeApplicationStep(ce, x, f, numericApproximation);
}

/**
 * The step of a pipe whose stage was evaluated (`PipeStep`, step
 * `evaluateStage`), from `callee`, the value of the stage: the
 * `incompatible-type` error when the value cannot be a function, a pipe left
 * unevaluated when its type is still unknown, and the application of the
 * value otherwise (see the comment in `pipeStep`).
 */
function pipeEvaluatedStageStep(
  ce: ComputeEngine,
  x: Expression,
  callee: Expression,
  numericApproximation: boolean | undefined
): PipeFinalStep {
  if (isFunction(callee, 'Error')) return { kind: 'value', value: callee };
  if (orderingStage(ce, callee))
    return {
      kind: 'evaluate',
      expr: sortBy(ce, x, callee),
      embeddedError: true,
    };
  if (
    isRuleCall(callee) ||
    ((isFunction(callee, 'List') || isFunction(callee, 'Set')) &&
      callee.nops > 0 &&
      callee.ops.every(isRuleCall)) ||
    (callee.isLazyCollection &&
      isSubtype(callee.type.type, PIPE_RULES_TYPE) &&
      isWalkableFiniteCollection(callee))
  )
    return { kind: 'rewrite', steps: replaceAllSteps(x, [callee], true) };
  if (pipeContainerType(callee.type.type))
    return { kind: 'rewrite', steps: pipeContainerSteps(ce, x, callee) };
  if (isRefutablePipeTarget(callee))
    return {
      kind: 'value',
      value: ce.typeError('function', callee.type, callee.toString()),
    };
  if (
    !isSymbol(callee) &&
    !isFunction(callee, 'Function') &&
    !callee.type.matches('function')
  ) {
    const t = callee.type.type;
    if (freeTypeVariables(t).size === 0 && provablyDisjoint(t, 'function'))
      return {
        kind: 'value',
        value: ce.typeError('function', callee.type, callee.toString()),
      };
    return { kind: 'value', value: undefined };
  }
  return pipeApplicationStep(ce, x, callee, numericApproximation);
}

/** The step of a pipe that applies `callee` to the topic `x` (`PipeStep`). */
function pipeApplicationStep(
  ce: ComputeEngine,
  x: Expression,
  callee: Expression,
  numericApproximation: boolean | undefined
): PipeFinalStep {
  // A `Nothing` topic is an argument like any other: `Nothing |> f` is
  // `f(Nothing)`.
  //
  // Under `.N()` the application gets the numeric request, as `f(x)`
  // does under `.N()`, and the written topic is recorded behind the
  // activation of a function literal (`exactArgumentSources`), as
  // `Apply` does: a function that jumps (`Floor`, a comparison) then
  // reads an exact topic exactly. Applied exactly, `x |> Floor` in the
  // body of a user function read the float bound to the parameter `x`,
  // and the numeric pass over the result (`pipeAfterApplication`) could
  // not undo that.
  return {
    kind: 'apply',
    callee,
    args: [x],
    options: numericApproximation
      ? {
          numericApproximation: true,
          exactSources: exactArgumentSources(ce, [x]),
        }
      : undefined,
  };
}

/**
 * The value of a pipe whose step is an expression to evaluate (`PipeStep`),
 * from the value of that expression.
 */
function pipeEvaluatedValue(
  step: { embeddedError: boolean },
  value: Expression
): Expression {
  if (!step.embeddedError || value.isValid) return value;
  return errorValue(value) ?? value;
}

/**
 * The value of a pipe whose step is an application (`PipeStep`), from the
 * value of that application.
 */
function pipeAfterApplication(
  result: Expression,
  numericApproximation: boolean | undefined
): Expression {
  if (!numericApproximation) return result;
  // Mirror `Apply`: under N(), numericize the applied result unless it
  // stayed symbolic as an `Apply` expression (re-entering N() there would
  // recurse forever).
  if (isFunction(result, 'Apply')) return result;
  return result.N();
}

/**
 * The canonical unary function literal that the pipe stage `stage` is, or
 * `undefined` for any other stage: a canonical literal with one parameter,
 * or a raw one that `pipeLiteralStage` canonicalizes.
 */
function pipeUnaryLiteral(
  ce: ComputeEngine,
  stage: Expression
): Expression | undefined {
  const literal =
    isFunction(stage, 'Function') && stage.isCanonical
      ? stage
      : pipeLiteralStage(ce, stage);
  return isFunction(literal, 'Function') && literal.nops === 2
    ? literal
    : undefined;
}

/**
 * How a pipe gives the piped value to a stage that is a unary function
 * literal or the name of a function (`pipeRoute`):
 *
 * - `whole`: the stage is called with the piped value, `f(xs)`;
 * - `map`: the stage is called with each element, `Map(f, xs)`;
 * - `filter`: the stage is a predicate of the elements, `Filter(xs, f)`;
 * - `undecided`: the static types do not decide. The interpreter then
 *   evaluates the piped value and decides from its value, the type of the
 *   pipe is `unknown`, and a compilation declines.
 */
export type PipeRoute = 'whole' | 'map' | 'filter' | 'undecided';

/**
 * The route of `xs |> f` (`PipeRoute`), from the type of the piped value
 * and the signature of the stage. This is the rule of `Pipe`
 * (`src/epsil/docs/operators.md`, "Pipe"):
 *
 * 1. A parameter that takes the piped value as one value receives it
 *    whole: a declared type that admits it (`list<number>`, `any`), or a
 *    type inferred from a collection use in the body (`l ↦ Length(l)`).
 * 2. Otherwise, when the piped value is an indexed collection (a list, a
 *    range, a lazy collection; not a tuple, a string, a set or a
 *    dictionary) and its elements fit the parameter, the stage is applied
 *    to each element: a `filter` when its result for one element is a
 *    `boolean`, a `map` for any other result. The elements fit a declared
 *    scalar type, the `T` of `broadcastable<T>`, and a parameter with no
 *    declaration and no collection use (`unknown`).
 * 3. Otherwise the stage is called with the piped value, and the call gives
 *    its value or its error.
 *
 * A parameter declared `broadcastable<T>` maps a call over a collection by
 * its declaration, so for such a stage the route `map` is the call itself:
 * the answer is `whole`. `stage.broadcast` is that `T`: the signature of a
 * library operator does not hold it (`broadcastableParamSlots`).
 *
 * `topic.mappable` says whether the piped value is such an indexed
 * collection: `undefined` when its type does not decide. `resultAt` gives
 * the type of the stage applied to one element of the given type. With
 * `byValue`, `topic` describes the VALUE of the piped value, and each case
 * that the static types leave open is decided as the value reads: there is
 * no `undecided` answer.
 */
function pipeRoute(
  topic: { type: Type; mappable: boolean | undefined },
  stage: PipeStageSignature | undefined,
  resultAt: (element: Type) => Type | undefined,
  byValue: boolean
): PipeRoute {
  const sig = stage?.sig;
  // One signature, not generic: the type parameter of a generic function
  // is solved against the whole argument, and the clauses of an overload
  // set take a collection whole
  // (`docs/plans/2026-11-28-parameter-binding-model.md`, section 2).
  if (
    typeof sig !== 'object' ||
    sig.kind !== 'signature' ||
    sig.typeParams !== undefined
  )
    return 'whole';
  const p = [...(sig.args ?? []), ...(sig.optArgs ?? [])][0]?.type;
  if (p === undefined) return 'whole';
  const accepts = stage?.broadcast;
  const broadcast = accepts !== undefined;
  const open = !broadcast && isUnknownParameterType(p);
  // A parameter declared `any`, `expression` or `value` takes every value
  // whole.
  if (!open && isWideParameterType(p)) return 'whole';

  if (topic.mappable === false) return 'whole';
  const unsettled: PipeRoute = byValue ? 'whole' : 'undecided';

  // The piped value has the type of one member of a union, so a route that
  // every member selects is the route: the digits of an `m` of unknown type
  // (`list<integer> | list<list<any>>`) are mapped by `_^2` either way.
  if (
    !byValue &&
    typeof topic.type === 'object' &&
    topic.type.kind === 'union'
  ) {
    const routes = new Set(
      topic.type.types.map((type) =>
        pipeRoute(
          { type, mappable: isPipeMappableType(type) },
          stage,
          resultAt,
          false
        )
      )
    );
    const [route] = routes;
    if (routes.size === 1) return route;
  }

  if (topic.mappable === undefined) return unsettled;

  // Rule 1: the parameter takes the collection as one value. "Broadcast
  // wins" at a `broadcastable<T>` parameter, also when `T` admits a list
  // (section 2b of the parameter-binding model).
  const element = collectionElementType(topic.type) ?? 'unknown';
  if (!broadcast && !open) {
    if (isSubtype(topic.type, p)) return 'whole';
    // Rule 2: the elements fit the parameter. A list of lists of integers
    // is not a `list<integer>`, and each of its elements is one. When
    // neither is proved, a collection that can be a value of the parameter
    // type (a `list<any>` at `list<integer>`) is one, or its elements are:
    // the value decides. A collection that cannot be a value of the
    // parameter type is given to the stage one element at a time when its
    // elements can fit (a `list<real>` at `integer`, a list of integers at
    // `integer<0..>`): an argument is accepted unless its type is proved
    // not to fit, as in a call, and the stage reports an element that does
    // not fit in its place in the result. Elements that cannot fit leave
    // the call of the stage with the collection, and its error.
    if (!isSubtype(element, p)) {
      if (!provablyDisjoint(topic.type, p)) return unsettled;
      if (provablyDisjoint(element, p)) return 'whole';
    }
  } else if (broadcast && provablyDisjoint(element, accepts)) return 'whole';

  // The result for one element. An empty list has no element to type the
  // stage with: the result of the signature is read.
  const result =
    (element === 'never' ? undefined : resultAt(element)) ??
    functionResult(sig) ??
    'unknown';
  if (
    result !== 'never' &&
    result !== 'nothing' &&
    result !== 'error' &&
    isSubtype(result, 'boolean')
  )
    return 'filter';
  const map = broadcast ? 'whole' : 'map';
  if (provablyDisjoint(result, 'boolean')) return map;
  return byValue ? map : 'undecided';
}

/**
 * Whether a value of type `t` is an indexed collection that a pipe gives to
 * its stage one element at a time (`pipeRoute`, rule 2): a list, a tensor, a
 * range, a lazy collection. A tuple is one value (a point), and a string is
 * text. `undefined` when the type does not decide (`unknown`, a union of a
 * number and a list).
 */
export function isPipeMappableType(t: Type): boolean | undefined {
  if (t === 'never' || t === 'nothing' || t === 'error') return false;
  if (isTupleShapedType(t)) return false;
  if (t !== 'unknown' && t !== 'any' && isSubtype(t, 'string')) return false;
  if (provablyDisjoint(t, INDEXED_COLLECTION_SHAPE_TYPE)) return false;
  if (
    isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE) &&
    provablyDisjoint(t, 'string')
  )
    return true;
  return undefined;
}

/**
 * The signature that `pipeRoute` reads for the stage `callee`, a canonical
 * function literal or a symbol: the type of the literal; the signature of
 * the operator that the symbol names; the type of the function literal that
 * the symbol holds. `undefined` when the stage takes the piped value whole
 * whatever its type: a lazy operator (`Simplify`, `Solve`, a `hold`
 * function) receives its argument unevaluated, and an overload set binds a
 * collection whole. `def` is the definition of a stage that is a symbol
 * (`pipeStageBinding`).
 */
function pipeStageSignature(
  ce: ComputeEngine,
  callee: Expression,
  def: BoxedDefinition | undefined,
  depth = 0
): PipeStageSignature | undefined {
  if (isFunction(callee, 'Function'))
    return withResultSource(pipeStageSignatureOf(callee.type.type), {
      literal: callee,
    });
  if (!isSymbol(callee)) return undefined;
  if (def === undefined) return undefined;
  if (isOperatorDef(def)) {
    const op = def.operator;
    if (op.lazy) return undefined;
    if ((op as { _isMultiClause?: boolean })._isMultiClause === true)
      return undefined;
    // A call is typed by name: only when the name is this operator in the
    // current scope.
    return withResultSource(
      pipeStageSignatureOf(op.signature?.type, op),
      sameDefinition(ce.lookupDefinition(callee.symbol), def)
        ? { operator: callee.symbol }
        : {}
    );
  }
  // A symbol that holds a function: the signature that its declaration
  // states is the contract of each value it can hold (`p: (list<integer>)
  // -> integer` takes a list whole, whatever literal it holds). A symbol
  // declared `function`, or with no declaration, is read from the literal
  // that it holds now.
  const declared = callee.type.type;
  if (typeof declared === 'object' && declared.kind === 'signature')
    return pipeStageSignatureOf(declared);
  const value = isValueDef(def) ? def.value.value : undefined;
  if (value === undefined) return undefined;
  // A name that holds the name of a function (`let q = isPrime`, a
  // parameter that received `isPrime`) is read as that function.
  if (isSymbol(value))
    return depth < 4
      ? pipeStageSignature(ce, value, pipeStageBinding(ce, value), depth + 1)
      : undefined;
  return isFunction(value, 'Function') && value.isCanonical
    ? withResultSource(pipeStageSignatureOf(value.type.type), {
        literal: value,
      })
    : undefined;
}

/** `stage` with the source of its result type for one element. */
function withResultSource(
  stage: PipeStageSignature | undefined,
  source: Pick<PipeStageSignature, 'literal' | 'operator'>
): PipeStageSignature | undefined {
  return stage === undefined ? undefined : { ...stage, ...source };
}

/** Whether `a` and `b` are the same definition of a value or an operator. */
function sameDefinition(
  a: BoxedDefinition | undefined,
  b: BoxedDefinition | undefined
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (isValueDef(a)) return isValueDef(b) && a.value === b.value;
  return isOperatorDef(b) && a.operator === b.operator;
}

/**
 * The definition that a call of the stage `callee` reads, when the stage is
 * a symbol: the binding that the symbol captured where it was boxed, as the
 * current context holds it (`callableBindingInContext`). It is not always
 * the definition that the current scope gives the name: a pipe boxed in a
 * scope that declares `f`, and evaluated after that scope is popped, still
 * calls that `f` (`pipeFunctionRoute`).
 */
function pipeStageBinding(
  ce: ComputeEngine,
  callee: Expression
): BoxedDefinition | undefined {
  if (!isSymbol(callee)) return undefined;
  const own =
    callee.valueDefinition !== undefined
      ? { value: callee.valueDefinition }
      : callee.operatorDefinition !== undefined
        ? { operator: callee.operatorDefinition }
        : undefined;
  return callableBindingInContext(ce, callee.symbol, own, callee);
}

/** A name of a pipe stage and the binding that it is lent
 * (`pipeStageBorrow`). */
type PipeStageBorrow = { name: string; binding: BoxedDefinition };

/**
 * The binding that the name `callee` of a pipe stage is lent while the pipe
 * is evaluated (`withBorrowedBinding()`): the binding that the name captured
 * (`pipeStageBinding`), when it is not the definition that the current
 * scope gives the name. A pipe boxed in a scope that declares `f`, and
 * evaluated after that scope is popped, reads that `f`: its route, and the
 * `Filter` or `Map` that it evaluates, read the name in the current scope.
 * `undefined` when the stage is not a symbol, or when the current scope
 * gives the name its binding.
 */
function pipeStageBorrow(
  ce: ComputeEngine,
  callee: Expression
): PipeStageBorrow | undefined {
  if (!isSymbol(callee)) return undefined;
  const binding = pipeStageBinding(ce, callee);
  if (
    binding === undefined ||
    sameDefinition(ce.lookupDefinition(callee.symbol), binding)
  )
    return undefined;
  return { name: callee.symbol, binding };
}

/** Run `fn` with the name of a pipe stage lent its binding, when `borrow`
 * names one (`pipeStageBorrow`). */
function withPipeStageBorrow<T>(
  ce: ComputeEngine,
  borrow: PipeStageBorrow | undefined,
  fn: () => T
): T {
  return borrow === undefined
    ? fn()
    : withBorrowedBinding(ce, borrow.name, borrow.binding, fn);
}

/**
 * The signature of a pipe stage, and in `broadcast` the type `T` of its
 * first parameter when that parameter is declared `broadcastable<T>`: it
 * maps a collection argument by its declaration.
 */
type PipeStageSignature = {
  sig: Type;
  broadcast?: Type;
  /** The function literal that the signature was read from, and the name
   * of the operator that it is the signature of: the result of the stage
   * for one element is typed with one of them. With neither, the signature
   * is the declared contract of a name, and its result is read. */
  literal?: Expression;
  operator?: string;
};

/**
 * The description (`PipeStageSignature`) of a stage of signature `sig`.
 * `op` is the operator definition of a named stage. An operator that maps
 * every operand (`_mapsEveryOperand`: `Sqrt`, `IsPrime`) has each parameter
 * declared `broadcastable<T>`, and its signature holds `T` alone. Any other
 * stage maps at the parameters of its broadcast plan
 * (`broadcastableParamSlots`).
 */
function pipeStageSignatureOf(
  sig: Type | undefined,
  op?: BoxedOperatorDefinition
): PipeStageSignature | undefined {
  if (sig === undefined) return undefined;
  if (op?._mapsEveryOperand === true && typeof sig === 'object') {
    const first =
      sig.kind === 'signature'
        ? [...(sig.args ?? []), ...(sig.optArgs ?? [])][0]?.type
        : undefined;
    // The signature of a user function holds `broadcastable<T>` itself.
    if (first !== undefined)
      return {
        sig,
        broadcast:
          typeof first === 'object' && first.kind === 'broadcastable'
            ? first.elements
            : first,
      };
  }
  const slot = broadcastableParamSlots(op ?? sig)?.at(0);
  return slot?.mappable === true && slot.elements !== undefined
    ? { sig, broadcast: slot.elements }
    : { sig };
}

/**
 * The route of the pipe of `topic` into `callee`, a canonical unary function
 * literal or a symbol (`pipeRoute`). `topic` is the canonical piped value,
 * or, with `byValue`, its value.
 */
function pipeFunctionRoute(
  ce: ComputeEngine,
  topic: Expression,
  callee: Expression,
  byValue: boolean
): PipeRoute {
  const binding = pipeStageBinding(ce, callee);
  const sig = pipeStageSignature(ce, callee, binding);
  if (sig === undefined) return 'whole';
  // A name whose binding is not the definition that the current scope gives
  // it (a pipe evaluated outside the scope where it was boxed): `Filter`,
  // `Map` and the typing of a call read the name in the current scope, so
  // the pipe is the call of the stage, which reads its own binding. The
  // static types do not select that call: compiled code declines. The
  // evaluation reads the route with the name lent its binding
  // (`pipeFunctionStep`), so it does not come here.
  if (
    isSymbol(callee) &&
    !sameDefinition(ce.lookupDefinition(callee.symbol), binding)
  )
    return byValue ? 'whole' : 'undecided';
  const context = typeHandlerContext(ce);
  const resultAt = (element: Type): Type | undefined => {
    const operand = describeBoundSymbol(element);
    if (sig.operator !== undefined)
      return context.derive(sig.operator, [operand]);
    if (sig.literal !== undefined)
      return context.derive('Apply', [describe(sig.literal), operand]);
    return undefined;
  };
  const type = topic.type.type;
  return pipeRoute(
    {
      type,
      mappable: byValue
        ? isBroadcastableCollection(topic) && !isTupleShapedType(type)
        : isPipeMappableType(type),
    },
    sig,
    resultAt,
    byValue
  );
}

/**
 * The call that the pipe of `topic` into the stage `stage` is, when the
 * stage is a canonical unary function literal or a symbol, from the static
 * types (`pipeRoute`): `Filter(topic, stage)`, `Map(stage, topic)`, or, for
 * the route `whole`, the call of the stage with `topic` (`Apply` of a
 * literal). `call` is `undefined` when the types do not decide. For a
 * compilation and a static check, which do not evaluate the piped value.
 */
export function pipeFunctionCall(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression
): { route: PipeRoute; call: Expression | undefined } {
  if (isSymbol(stage) && knownRuleStage(ce, stage))
    return { route: 'undecided', call: undefined };
  const route = pipeFunctionRoute(ce, topic, stage, false);
  if (route === 'undecided') return { route, call: undefined };
  if (route === 'filter')
    return { route, call: ce.function('Filter', [topic, stage]) };
  if (route === 'map')
    return { route, call: ce.function('Map', [stage, topic]) };
  return {
    route,
    call: isSymbol(stage)
      ? ce.function(stage.symbol, [topic])
      : ce.function('Apply', [stage, topic]),
  };
}

/**
 * For the Epsil static pass (`ComputeEngine._pipeFunctionStageAsCall`): the
 * call that the pipe of `topic` into the held stage `stage` is, when the
 * stage is a unary function literal or a symbol and the static types select
 * the call (`pipeFunctionCall`), with the 0-based positions of the piped
 * value and of the stage among its operands (`stageAt` is `undefined` when
 * the stage is the operator of the call). `undefined` for any other stage,
 * and when the types do not select a call.
 */
export function pipeFunctionStageAsCall(
  ce: ComputeEngine,
  topic: Expression,
  stage: Expression
):
  | { call: Expression; topicAt: number; stageAt: number | undefined }
  | undefined {
  // A unit stage is not a function: the call `K(topic)` would type the
  // name of the unit as one.
  if (pipeUnit(ce, stage)) return undefined;
  const callee =
    pipeUnaryLiteral(ce, stage) ??
    (isSymbol(stage) ? canonicalWithFreshPlaceholders(stage) : undefined);
  if (callee === undefined || !(isSymbol(callee) || isFunction(callee)))
    return undefined;
  if (pipeContainerType(callee.type.type)) return undefined;
  const { route, call } = pipeFunctionCall(ce, topic, callee);
  if (call === undefined) return undefined;
  if (route === 'filter') return { call, topicAt: 0, stageAt: 1 };
  if (route === 'map') return { call, topicAt: 1, stageAt: 0 };
  return isSymbol(callee)
    ? { call, topicAt: 0, stageAt: undefined }
    : { call, topicAt: 1, stageAt: 0 };
}

/**
 * The step of a pipe whose stage `callee` is a canonical unary function
 * literal or a symbol (`PipeStep`). The route (`pipeRoute`) is read from the
 * static types. When they do not decide it, the piped value is evaluated
 * first, as the call of the stage would evaluate it, and the route is read
 * from the value, which then is the piped value: it is not evaluated a
 * second time. With `evaluated`, `x` is already that value (the value of a
 * chained pipe).
 *
 * A name whose binding is not the definition that the current scope gives
 * it is lent that binding (`pipeStageBorrow`) while the route is read and
 * while the `Filter` or the `Map` is built and evaluated: the pipe gives the
 * value that it gives in the scope where it was boxed.
 */
function pipeFunctionStep(
  ce: ComputeEngine,
  x: Expression,
  callee: Expression,
  numericApproximation: boolean | undefined,
  evaluated: true
): PipeFinalStep;
function pipeFunctionStep(
  ce: ComputeEngine,
  x: Expression,
  callee: Expression,
  numericApproximation: boolean | undefined,
  evaluated: boolean
): PipeStep;
function pipeFunctionStep(
  ce: ComputeEngine,
  x: Expression,
  callee: Expression,
  numericApproximation: boolean | undefined,
  evaluated: boolean
): PipeStep {
  const borrow = pipeStageBorrow(ce, callee);
  const inBorrow = <T>(fn: () => T): T => withPipeStageBorrow(ce, borrow, fn);
  const routeOf = (topic: Expression, byValue: boolean): PipeRoute =>
    inBorrow(() => pipeFunctionRoute(ce, topic, callee, byValue));
  const step = (
    topic: Expression,
    route: PipeRoute,
    topicIsValue: boolean
  ): PipeFinalStep => {
    if (route === 'filter' || route === 'map') {
      const [head, ops] =
        route === 'filter'
          ? (['Filter', (t: Expression) => [t, callee]] as const)
          : (['Map', (t: Expression) => [callee, t]] as const);
      // The call is of the library operator (`libraryFunction()`): the
      // stage can be a user function named `Map` or `Filter`, which the
      // current or the borrowed scope gives the name.
      const build = (t: Expression): Expression =>
        inBorrow(() => libraryFunction(ce, head, ops(t)));
      return {
        kind: 'evaluate',
        expr: build(topic),
        embeddedError: false,
        borrowed:
          borrow === undefined
            ? undefined
            : topicIsValue
              ? { borrow }
              : { borrow, topic, build },
      };
    }
    // The call of the stage: `Apply(x ↦ …, xs)` for a literal, which binds
    // the piped value whole, or maps it at a parameter declared
    // `broadcastable<T>` (`applyLiteralMaps`).
    if (isFunction(callee, 'Function'))
      return {
        kind: 'evaluate',
        expr: ce.function('Apply', [callee, topic]),
        embeddedError: false,
      };
    return pipeApplicationStep(ce, topic, callee, numericApproximation);
  };
  const route = routeOf(x, false);
  if (route !== 'undecided') return step(x, route, evaluated);
  if (evaluated) return step(x, routeOf(x, true), true);
  return {
    kind: 'evaluateTopic',
    topic: x,
    next: (value) => step(value, routeOf(value, true), true),
  };
}

/**
 * The arity check on a pipe STAGE: a pipe hands its stage exactly one value,
 * always, so a stage whose parameter count is statically readable and never 1
 * can never be applied. Returns the `Error` to put in the stage's place, or
 * `undefined` when the arity fits or cannot be decided.
 *
 * This is the same reasoning that wires the collection operators into
 * `callbackArityError`, and it reuses that module's reading of an operand's
 * arity — but it is deliberately NOT that error:
 *
 * - a pipe stage is not a "callback". Nothing here is an operator-owned slot
 *   taking a helper function; `x |> f` is an application whose argument
 *   happens to be written to the left. `callback-arity`'s wording ("`Pipe`
 *   calls its callback with 1 argument") describes a mechanism the language
 *   does not have at this spelling, so the code is `pipe-stage-arity` and the
 *   sentence is about the pipe.
 * - the REMEDY differs, which is the practical half. A collection operator
 *   points at a tuple pattern, because its callback receives an element that
 *   may need taking apart. A pipe points at the CALL form — `xs |> Fold(f, 0,
 *   _)` — because that is how the language spells a stage with more than one
 *   argument (`src/epsil/docs/operators.md`, "Pipe"). Offering the
 *   tuple-pattern rewrite here would be wrong whenever the topic is not a
 *   collection of tuples, and the canonical handler cannot tell: the topic is
 *   a held, unbound operand at this point.
 *
 * The check reads the RAW stage, which is what `callbackArity` is built for:
 * a function literal is counted structurally and a symbol through
 * `lookupDefinition`, neither of which needs the held operand bound.
 */
function pipeStageArityError(stage: Expression): Expression | undefined {
  const arity = callbackArity(stage);
  if (arity === undefined) return undefined;
  if (arity.required <= 1 && arity.max >= 1) return undefined;

  // A symbol is quoted by NAME: `toString()` is the ASCII-math spelling, which
  // double-quotes a multi-character symbol and would read as a string inside
  // the sentence. (Same reasoning as `callbackArityError`.)
  const spelled = isSymbol(stage) ? stage.symbol : stage.toString();
  return stage.engine.error([
    'pipe-stage-arity',
    `A pipe passes its stage exactly 1 value; \`${spelled}\` ${declaresPhrase(
      arity
    )}. A stage that takes several arguments is written as a call, with \`_\` in the piped value's slot: \`xs |> Fold(f, 0, _)\``,
  ]);
}

/**
 * The static type of a `Pipe` whose stage, a canonical unary function
 * literal or the name of a function, is applied to each element of the
 * piped value (`pipeRoute`): the type of `Filter(topic, stage)` or of
 * `Map(stage, topic)`, and `unknown` when the static types do not decide
 * the route. `undefined` for the route `whole` and for any other stage: the
 * derivations that follow in the handler type the call of the stage.
 *
 * The signature and the result for one element are read as the evaluate
 * handler reads them (`pipeStageSignature`, `pipeFunctionRoute`), from the
 * descriptors. A name is typed under the conditions of `pipeNamedStageType`.
 * A name that holds a function value (a variable, a parameter) can hold
 * another function when the pipe is evaluated, so a route other than
 * `whole` read from its type is `unknown`.
 */
function pipeElementwiseType(
  context: TypeHandlerContext,
  topic: OperandDescriptor | undefined,
  stage: OperandDescriptor
): Type | undefined {
  if (topic === undefined) return undefined;
  const st = stage.structureOf?.();
  let sig: PipeStageSignature | undefined;
  let resultAt: (element: Type) => Type | undefined = () => undefined;
  let held = false;
  if (st?.kind === 'function-literal') {
    // A raw literal has no signature (`pipeImplicitMapType`).
    const t = stage.type;
    if (typeof t !== 'object' || t.kind !== 'signature') return undefined;
    if (st.parameters.length !== 1) return undefined;
    sig = pipeStageSignatureOf(t);
    resultAt = (element) =>
      context.derive('Apply', [stage, describeBoundSymbol(element)]);
  } else if (st?.kind === 'symbol') {
    const bound = stage.type !== 'never' && isSubtype(stage.type, 'function');
    if (st.lookupByName === false) return undefined;
    if (!bound && !resolvesToSystemBinding(context.engine, st.name))
      return undefined;
    const op = context.engine.lookupDefinition(st.name)?.operator;
    if (op === undefined) {
      if (!bound) return undefined;
      sig = pipeStageSignatureOf(stage.type);
      held = true;
    } else {
      if (op.lazy) return undefined;
      if ((op as { _isMultiClause?: boolean })._isMultiClause === true)
        return undefined;
      sig = pipeStageSignatureOf(
        op.signature?.type,
        op as BoxedOperatorDefinition
      );
      resultAt = (element) =>
        context.derive(st.name, [describeBoundSymbol(element)]);
    }
  } else return undefined;

  const type = heldOperandType(context, topic);
  const route = pipeRoute(
    { type, mappable: isPipeMappableType(type) },
    sig,
    resultAt,
    false
  );
  if (route === 'whole') return undefined;
  // A symbol of no known type is read as one value, as an operand of
  // unknown type is read as a scalar by an operator that broadcasts
  // (`Sin(x)` is a `number`): the pipe has the type of the call of the
  // stage. Any other piped value of no known type (a call `F()`, an index
  // read) can give a list, which the stage can map or filter.
  if (
    route === 'undecided' &&
    (type === 'unknown' || type === 'any') &&
    topic.structureOf?.()?.kind === 'symbol'
  )
    return undefined;
  if (route === 'undecided' || held) return 'unknown';
  const piped = { ...describeType(type), structureOf: topic.structureOf };
  return (
    (route === 'filter'
      ? context.derive('Filter', [piped, stage])
      : context.derive('Map', [stage, piped])) ?? 'unknown'
  );
}

/** The unrestricted collection family, used as a shape gate for the implicit
 * `Map` of a pipe stage. */
const PIPE_COLLECTION_SHAPE_TYPE = parseType('collection<any>')!;

/**
 * The static type of a `Pipe` whose stage is a unary function literal, or
 * `undefined` when this derivation does not decide it (the caller then
 * falls back to the stage's result type).
 *
 * `pipeElementwiseType` types the pipe whose stage is applied to each
 * element. Any other pipe with such a stage is `Apply(stage, topic)`
 * (`pipeFunctionStep`), so when the stage is CANONICAL — the canonical
 * handler canonicalizes a unary literal stage, and a chained topic — its
 * signature is known and the type is `Apply`'s own (`applyLiteralMapType`):
 * a list topic mapped at every rank at a parameter declared
 * `broadcastable<T>`, and `undefined` when the topic binds whole (a set, a
 * tuple, a string, a collection parameter).
 *
 * A RAW stage (a pipe read from a held form that was never canonicalized)
 * has no signature: the older derivation below types the mapping body over
 * the topic's element type and wraps it back in the topic's shape, through
 * `context.derive`, without canonicalizing anything.
 *
 * `Pipe` is `lazy` and its `canonical` handler leaves the TOPIC unbound, so
 * the topic's own type is `unknown` and its collection facts are undecided.
 * {@link heldOperandType} recovers a held operand's type from pure sources.
 */
function pipeImplicitMapType(
  context: TypeHandlerContext,
  topic: OperandDescriptor | undefined,
  stage: OperandDescriptor
): Type | undefined {
  if (topic === undefined) return undefined;
  const st = stage.structureOf?.();
  if (st?.kind !== 'function-literal') return undefined;

  const param = pipeStageParameter(st);
  if (param === undefined) return undefined;
  // A canonical stage (the canonical handler canonicalizes a unary literal
  // stage, and a chained topic) carries its signature: the pipe is
  // `Apply(stage, topic)` and is typed by `Apply`'s own rule, which maps a
  // list topic at every rank, binds a set, a tuple, a string or a
  // collection parameter whole, and keeps both shapes of a scalar-or-list
  // topic (`applyLiteralMapType`). `undefined` there means the topic binds
  // whole: as for `Apply`, the stage's body is then typed over the topic's
  // type (`appliedLiteralResultType`), and the pipe takes the stage's result
  // type when that gives nothing.
  const sig = stage.type;
  if (typeof sig === 'object' && sig.kind === 'signature') {
    // The descriptor keeps the structure of the topic: `Apply`'s rule reads
    // it to tell an index read typed `unknown` (`L[1]` with `L` declared
    // `list<unknown>`), which can hold a list, from a free symbol, which is
    // read as a scalar.
    const topicDescriptor = [
      {
        ...describeType(heldOperandType(context, topic)),
        structureOf: topic.structureOf,
      },
    ];
    return (
      applyLiteralMapType(stage, topicDescriptor, context) ??
      appliedLiteralResultType(
        stage,
        topicDescriptor,
        functionResult(sig) ?? 'unknown',
        context.derive
      )
    );
  }

  const topicType = heldOperandType(context, topic);
  if (isSubtype(topicType, 'string')) return undefined;
  if (!(
    topic.facts.collection === true ||
    isSubtype(topicType, PIPE_COLLECTION_SHAPE_TYPE)
  ))
    return undefined;
  if (param.annotated !== undefined && isSubtype(topicType, param.annotated))
    return undefined;
  // A set, a tuple or a dictionary is one value (`pipeRoute`), and a type
  // that does not say whether the value is an indexed collection decides
  // nothing.
  const mappable = isPipeMappableType(topicType);
  if (mappable !== true) return mappable === false ? undefined : 'unknown';

  const elementType =
    topic.facts.elementType ?? collectionElementType(topicType) ?? 'unknown';
  // Elements that cannot fit a declared parameter type leave the call of
  // the stage with the collection.
  if (
    param.annotated !== undefined &&
    provablyDisjoint(elementType, param.annotated)
  )
    return undefined;
  // Once the stage is known to map, the result is ALWAYS the mapped
  // collection: a body the structural derivation cannot type (a literal, a
  // tuple, a list, a nested function literal) takes the stage's own
  // declared result type as its cell, and `unknown` when there is none.
  const cell =
    pipeStageBodyType(context, st.body, param.name, elementType) ??
    functionResult(stage.type) ??
    'unknown';
  // A stage that can give a boolean for one element can be a filter
  // (`pipeRoute`), whose type is not the type of a map. The raw stage has
  // no signature to decide it with.
  if (!provablyDisjoint(cell, 'boolean')) return 'unknown';
  return pipeMapResultType(topicType, cell);
}

/**
 * The static type of a `Pipe` whose stage is a call that gets the piped
 * value as an implicit argument (`pipeStageWithImplicitTopic`): `xs |>
 * Filter(p)` is `Filter(xs, p)`, so its type is the type of that call.
 * Returns `undefined` for any other stage.
 *
 * The call is typed the way the evaluate handler builds it. The stage must
 * be an application with no placeholder of its own (a stage with `_` is
 * typed by `pipeShorthandApplicationType`), on an operator with a known
 * signature, and the written call must be incomplete. The piped value takes
 * the slot that `implicitTopicSlot` selects, from the same types, and
 * `context.derive` types the completed call. This canonicalizes and
 * evaluates nothing. Without this, `[1, 2] |> Filter(x ↦ x > 1)` typed
 * `unknown`, and a later stage of a chain had no type to check the piped
 * value against.
 */
function pipeImplicitTopicCallType(
  context: TypeHandlerContext,
  topic: OperandDescriptor | undefined,
  stage: OperandDescriptor
): Type | undefined {
  if (topic === undefined) return undefined;
  const st = stage.structureOf?.();
  if (st?.kind !== 'application' || st.head === 'Function') return undefined;
  const placeholders = new Set<string>();
  collectPlaceholderNames(st, placeholders);
  if (placeholders.size > 0) return undefined;
  // A call of a library function by its qualified name,
  // `Apply(Module(Take), 2)`, is the call `Take(2)`, as in
  // `pipeStageWithImplicitTopic`.
  const qualified = qualifiedLibraryCall(context, st);
  if (qualified === null) return undefined;
  const call = qualified ?? st;
  const written = qualified?.written ?? st.children;
  const topicType = heldOperandType(context, topic);
  // A protocol member called by its bare name, as in
  // `pipeStageWithImplicitTopic`.
  const member =
    qualified === undefined && call.callee === undefined
      ? pipedMemberCall(
          context.engine,
          call.head,
          topicType,
          topic.structureOf?.()?.kind === 'number'
        )
      : undefined;
  const arms =
    member?.signatures ??
    signatureArms(
      call.callee?.type ??
        context.engine.lookupDefinition(call.head)?.operator?.signature.type
    );
  if (arms === undefined) return undefined;
  if (!implicitTopicArityFits(arms, written.length)) return undefined;
  const at =
    member?.receiver === true
      ? 0
      : implicitTopicSlot(
          arms,
          context.engine.type(topicType),
          written.map((c) => context.engine.type(c.type))
        );
  const operands = [...written];
  operands.splice(at, 0, describeType(topicType));
  return deriveApplicationOf(call, operands, context);
}

/**
 * The library operator and the written arguments of the stage
 * `Apply(Module(name), …)`, the call of a library function by its qualified
 * name (`std::take(2)` in Epsil). `undefined` when the stage is not of this
 * form, and `null` when it is but its type cannot be derived: the name is
 * not an operator of the library, or the name resolves where the type is
 * read to another binding, which `context.derive` would read in its place.
 */
function qualifiedLibraryCall(
  context: TypeHandlerContext,
  st: Extract<OperandStructure, { kind: 'application' }>
):
  | { head: string; callee?: undefined; written: OperandDescriptor[] }
  | null
  | undefined {
  if (st.head !== 'Apply' || st.callee !== undefined) return undefined;
  const [module, ...written] = st.children;
  const qualified = module?.structureOf?.();
  if (qualified?.kind !== 'application' || qualified.head !== 'Module')
    return undefined;
  const target =
    qualified.children.length === 1
      ? qualified.children[0].structureOf?.()
      : undefined;
  if (target?.kind !== 'symbol') return null;
  if (
    !resolvesToSystemBinding(context.engine, target.name) ||
    context.engine.lookupDefinition(target.name)?.operator === undefined
  )
    return null;
  return { head: target.name, written };
}

/**
 * The static type of a `Pipe` whose stage is the name of a LIBRARY operator
 * (`16 |> Sqrt`, `xs |> Sort`), or the name of a user function that the
 * canonical handler bound (`bindHeldName`). `x |> f` is `f(x)`, so
 * its type is the type of that call, which `context.derive` gives from the
 * operator's definition and the topic's type, with the operator's own
 * broadcast lift (`[1, 4] |> Sqrt` is a list). This canonicalizes and
 * evaluates nothing. Without this, `16 |> Sqrt` was typed `unknown` while
 * `Sqrt(16)` is typed `4`.
 *
 * `context.derive` looks the name up where the type is read, which is not
 * always the scope of the pipe. A held library name is typed only when it
 * resolves there to the library binding (`resolvesToSystemBinding()`): a
 * function parameter or a block local with the same name is the binding the
 * pipe calls. A bound user name is typed only when it resolves there to its
 * own binding. Otherwise (`lookupByName` is `false`) the pipe is `unknown`,
 * not the result of the signature, which does not hold the broadcast lift
 * of a `broadcastable<T>` parameter.
 *
 * Returns `undefined` for any other stage.
 */
function pipeNamedStageType(
  context: TypeHandlerContext,
  topic: OperandDescriptor | undefined,
  stage: OperandDescriptor
): Type | undefined {
  if (topic === undefined) return undefined;
  const st = stage.structureOf?.();
  if (st?.kind !== 'symbol') return undefined;
  // A bound stage has the type of its definition: a signature, or the
  // intersection of the signatures of an overload set. A held name is
  // `unknown`.
  const bound = stage.type !== 'never' && isSubtype(stage.type, 'function');
  const declined = bound ? 'unknown' : undefined;
  if (st.lookupByName === false) return declined;
  if (!bound && !resolvesToSystemBinding(context.engine, st.name))
    return undefined;
  if (context.engine.lookupDefinition(st.name)?.operator === undefined)
    return declined;
  // For a user function, the descriptor keeps the structure of the topic,
  // as in `pipeImplicitMapType`: the call typing reads it to tell an
  // application typed `unknown`, which can give a list that a
  // `broadcastable<T>` parameter maps, from a scalar.
  const described = describeType(heldOperandType(context, topic));
  return (
    context.derive(st.name, [
      bound ? { ...described, structureOf: topic.structureOf } : described,
    ]) ?? declined
  );
}

/**
 * The static type of a `Pipe` whose stage is a raw APPLICATION mentioning
 * the topic placeholder — `xs |> Take(_, 2)`, `xs |> Fold(f, 0, _)`, and,
 * on the LaTeX route, the operator shorthand `[1, 2, 3] |> \_^2`, which
 * that parser leaves as the application `Power(_, 2)` (the Epsil parser
 * wraps it as a function literal, the mapped case above). Returns
 * `undefined` for any other stage, and for a stage this derivation cannot
 * type; the pipe then keeps the stage's declared result type, or `unknown`.
 * Without this, `[1, 2, 3] |> \_^2` typed `unknown` while it evaluates to
 * a `vector<integer^3>`.
 *
 * The evaluate route lifts the stage into a function literal whose
 * parameter type is inferred from the body, binds the piped value to it,
 * and applies it. A parameter the body uses as a SCALAR (`_^2`, `_ + 1`)
 * broadcasts over a collection argument element-wise, all the way down:
 * `[[1, 2], [3, 4]] |> \_^2` is `[[1, 4], [9, 16]]`, where the matrix
 * power `M^2` would be the product. A parameter the body hands to a
 * whole-collection operator (`Length(_)`, `Take(_, 2)`, `Add(Length(_), 1)`)
 * is inferred a collection and bound whole. So:
 *
 * - when the placeholder reaches the head through BROADCASTABLE operators
 *   only, the pipe is typed like the mapped stage: the body over the topic's
 *   scalar ELEMENT type, wrapped back in the topic's collection shape;
 * - otherwise the body is typed over the topic's whole type, the derivation
 *   `pipeStageBodyType` performs for the mapped case with the topic in the
 *   place of its element; an inner broadcastable application over the
 *   placeholder (`Length(_^2)`) is lifted by the derivation itself.
 *
 * Left undecided: a top-typed topic, which gives the body nothing to type
 * against (the derivation would answer a handler's fallback for an unknown
 * operand); a tuple topic, which a scalar head refuses and the point
 * arithmetic combines, in a shape the mapped typing does not name; and a
 * nested list under a
 * broadcastable head, whose per-row cell does not fit the topic's full
 * shape.
 *
 * Only `_` and `_1` name the first argument, the one a pipe supplies; a
 * stage mentioning another placeholder, or several, is not decided here.
 */
function pipeShorthandApplicationType(
  context: TypeHandlerContext,
  topic: OperandDescriptor | undefined,
  stage: OperandDescriptor
): Type | undefined {
  if (topic === undefined) return undefined;
  const st = stage.structureOf?.();
  if (st?.kind !== 'application') return undefined;
  const placeholders = new Set<string>();
  collectPlaceholderNames(st, placeholders);
  if (placeholders.size !== 1) return undefined;
  const name = [...placeholders][0];
  if (name !== '_' && name !== '_1') return undefined;

  const topicType = heldOperandType(context, topic);
  if (topicType === 'unknown' || topicType === 'any') return undefined;
  if (isTupleShapedType(topicType)) return undefined;
  const collectionTopic =
    topic.facts.collection === true ||
    isSubtype(topicType, PIPE_COLLECTION_SHAPE_TYPE);
  if (!collectionTopic || isSubtype(topicType, 'string'))
    return pipeStageBodyType(context, st, name, topicType);

  if (
    isBroadcastableHead(context, st.head) &&
    placeholderUnderBroadcastableHeads(context, st, name)
  ) {
    const elementType =
      topic.facts.elementType ?? collectionElementType(topicType) ?? 'unknown';
    // An element that is itself a collection (a nested list) is not typed
    // here: the map re-wraps the cell in the topic's full shape, which a
    // per-row cell does not fit.
    if (!isSubtype(elementType, 'number')) return undefined;
    const cell = pipeStageBodyType(context, st, name, elementType);
    return cell === undefined ? undefined : pipeMapResultType(topicType, cell);
  }
  return pipeStageBodyType(context, st, name, topicType);
}

/** Whether the operator named `head` broadcasts element-wise over a
 * collection operand. */
function isBroadcastableHead(
  context: TypeHandlerContext,
  head: string
): boolean {
  return (
    context.engine.lookupDefinition(head)?.operator?._mapsEveryOperand === true
  );
}

/**
 * Whether every application between `st`'s head and each occurrence of the
 * placeholder `name` has a broadcastable head, so that the lifted stage's
 * parameter is used as a scalar and a collection bound to it broadcasts. An
 * operand that does not mention the placeholder does not matter.
 */
function placeholderUnderBroadcastableHeads(
  context: TypeHandlerContext,
  st: OperandStructure & { kind: 'application' },
  name: string
): boolean {
  return st.children.every((child) => {
    const cs = child.structureOf?.();
    if (cs?.kind === 'symbol') return true;
    const inner = new Set<string>();
    collectPlaceholderNames(cs, inner);
    if (!inner.has(name)) return true;
    return (
      cs?.kind === 'application' &&
      isBroadcastableHead(context, cs.head) &&
      placeholderUnderBroadcastableHeads(context, cs, name)
    );
  });
}

/**
 * The single parameter of a pipe stage, or `undefined` when the stage is not
 * unary.
 *
 * A written parameter (`x ↦ x^2`) is in the literal's parameter list. The
 * SHORTHAND spelling (`_^2`, `_1^2`) has an empty parameter list until
 * canonicalization supplies one, so the placeholders mentioned in the body
 * are counted instead: exactly one distinct placeholder makes the stage
 * unary, and only `_`/`_1` name the FIRST argument, which is the only one a
 * pipe supplies.
 */
function pipeStageParameter(
  st: OperandStructure & { kind: 'function-literal' }
): { name: string; annotated?: Type } | undefined {
  if (st.parameters.length === 1) return st.parameters[0];
  if (st.parameters.length > 1) return undefined;
  const placeholders = new Set<string>();
  collectPlaceholderNames(st.body, placeholders);
  if (placeholders.size !== 1) return undefined;
  const name = [...placeholders][0];
  return name === '_' || name === '_1' ? { name } : undefined;
}

/** Every shorthand placeholder symbol (`_`, `_1`, `_2`, …) mentioned in a
 * stage body, without descending into a nested function literal, whose own
 * placeholders belong to it. */
function collectPlaceholderNames(
  structure: OperandStructure | undefined,
  out: Set<string>
): void {
  if (structure === undefined) return;
  switch (structure.kind) {
    case 'symbol':
      if (/^_[0-9]*$/.test(structure.name)) out.add(structure.name);
      return;
    case 'application':
      for (const c of structure.children)
        collectPlaceholderNames(c.structureOf?.(), out);
      return;
    case 'tuple':
    case 'list-literal':
      for (const c of structure.elements)
        collectPlaceholderNames(c.structureOf?.(), out);
      return;
    default:
      return;
  }
}

/**
 * The type of a mapping body with its parameter bound to `elementType`, or
 * `undefined` when the body has no derivable type here — a body that is
 * neither an application, the parameter itself, a symbol with a declared
 * type, nor a tuple or list of such bodies. The caller then falls back on
 * the stage's declared result type.
 *
 * The derivation reads the body as an expression whose value is the value
 * of its last statement, with the parameter holding the element. So it is
 * `undefined` too for a body with a statement that breaks either reading
 * (`hasControlStatement`): a `Return` gives the function a value that is
 * not the last statement's, and an assignment can give the parameter, or a
 * local the last statement reads, another value. It is also `undefined` for
 * a body that is an operator binding a variable of the parameter's name,
 * whose value does not depend on the parameter.
 */
function pipeStageBodyType(
  context: TypeHandlerContext,
  body: OperandStructure,
  param: string,
  elementType: Type
): Type | undefined {
  if (hasControlStatement(body)) return undefined;
  if (body.kind === 'symbol') {
    if (body.name === param) return elementType;
    const t = context.engine.lookupDefinition(body.name)?.value?.type.type;
    return t === undefined || t === 'unknown' ? undefined : t;
  }
  if (body.kind === 'string') return 'string';
  if (body.kind === 'tuple' || body.kind === 'list-literal') {
    // A composite body's type is a stored contract: a number literal cell
    // contributes its tier, never its literal type (`storedComponentTypeD`),
    // and only a non-literal cell is typed with the parameter bound.
    const cells = body.elements.map((e) => {
      const s = e.structureOf?.();
      return s?.kind === 'number'
        ? s.tier
        : bindStageParameter(context, e, param, elementType).type;
    });
    if (body.kind === 'tuple')
      return { kind: 'tuple', elements: cells.map((type) => ({ type })) };
    return { kind: 'list', elements: widen(...cells) };
  }
  if (body.kind !== 'application') return undefined;
  // A canonical literal wraps its body in a one-statement `Block` (the pipe
  // canonicalizes a literal stage): the body is that statement.
  if (body.head === 'Block' && body.children.length === 1) {
    const inner = body.children[0].structureOf?.();
    if (inner !== undefined)
      return pipeStageBodyType(context, inner, param, elementType);
  }
  if (namesBoundAt(body).includes(param)) return undefined;
  const memo = new Map<OperandStructure, OperandDescriptor>();
  return deriveApplicationOf(
    body,
    body.children.map((c) =>
      bindStageParameter(context, c, param, elementType, memo)
    ),
    context
  );
}

/** The statements after which the value of a function body is not the
 * value of its last statement with the parameters holding the arguments. */
const CONTROL_STATEMENTS: ReadonlySet<string> = new Set([
  'Return',
  'Assign',
  'AddTo',
  'Declare',
  'Loop',
  'ParallelLoop',
  'Break',
  'Continue',
]);

/**
 * Whether a function body has a statement of `CONTROL_STATEMENTS`, outside a
 * nested function literal (whose `Return` and assignments are its own).
 */
function hasControlStatement(st: OperandStructure | undefined): boolean {
  // A structure shared by several operands (a descriptor walk describes a
  // shared subexpression once) is visited once: a body can be a DAG whose
  // tree has exponentially many paths.
  const seen = new Set<OperandStructure>();
  const visit = (s: OperandStructure | undefined): boolean => {
    if (s === undefined || seen.has(s)) return false;
    seen.add(s);
    switch (s.kind) {
      case 'application':
        return (
          CONTROL_STATEMENTS.has(s.head) ||
          s.children.some((c) => visit(c.structureOf?.()))
        );
      case 'tuple':
      case 'list-literal':
        return s.elements.some((c) => visit(c.structureOf?.()));
      default:
        return false;
    }
  };
  return visit(st);
}

/**
 * The descriptor of an application re-derived from substituted children:
 * its type is the derived type, and it is CLOSED exactly when every child
 * is (a handler that widens a closed operand at a possible pole, such as the
 * circular reciprocals at `π/2`, must see that a constant body stays
 * constant after substitution).
 */
function describeDerived(
  type: Type,
  children: ReadonlyArray<OperandDescriptor>
): OperandDescriptor {
  const closed: Tri = children.every((c) => c.facts.closed === true)
    ? true
    : children.some((c) => c.facts.closed === false)
      ? false
      : undefined;
  return describeType(type, closed);
}

/**
 * `d` with every free occurrence of the stage parameter replaced by an
 * operand of the element type. A nested application is re-derived from its
 * substituted children, so the substitution reaches any depth; a nested
 * function literal is left as it stands, since its own parameters shadow.
 */
function bindStageParameter(
  context: TypeHandlerContext,
  d: OperandDescriptor,
  param: string,
  elementType: Type,
  // An application shared by several operands is re-derived once: a body
  // that is a DAG (a `Max(e, e)` tower) is not unfolded into its tree.
  memo: Map<OperandStructure, OperandDescriptor> = new Map()
): OperandDescriptor {
  const s = d.structureOf?.();
  if (s?.kind === 'symbol') {
    if (s.name === param) return describeBoundSymbol(elementType, param);
    if (d.type !== 'unknown') return d;
    // A held symbol of no known type keeps its descriptor, whose structure
    // says what it is: a bound parameter `f` of `Map(f, _)` is not an
    // undeclared symbol (`callbackHasUnknownResult`).
    const held = heldOperandType(context, d);
    return held === 'unknown' ? d : describeType(held);
  }
  if (s?.kind === 'application') {
    // An operator that binds a variable of the parameter's name (the index
    // `k` of `Sum(2k, Limits(k, 1, 3))`) shadows the parameter in its
    // operands: the application is independent of the parameter.
    if (namesBoundAt(s).includes(param)) return d;
    const hit = memo.get(s);
    if (hit !== undefined) return hit;
    const children = s.children.map((c) =>
      bindStageParameter(context, c, param, elementType, memo)
    );
    const result = describeDerived(
      deriveApplicationOf(s, children, context) ?? 'unknown',
      children
    );
    memo.set(s, result);
    return result;
  }
  return d;
}

/**
 * A mapped collection's type: the source's shape carrying the mapping's
 * result as its element type. Mirrors the shaping `Map`'s own type handler
 * performs (`mapResultType`, `library/collections.ts`): a dimensioned list
 * keeps its dimensions, an index span yields a `list` (a `range` is
 * unparameterized, its elements are indices by definition, and a mapped
 * span is no longer a span), a string yields a `list` even for a
 * character-valued mapping, and anything else yields a plain `collection`.
 */
function pipeMapResultType(source: Readonly<Type>, elementType: Type): Type {
  if (typeof source === 'string') {
    if (source === 'list' || source === 'string' || source === 'range')
      return { kind: 'list', elements: elementType };
    if (source === 'set') return { kind: 'set', elements: elementType };
    if (source === 'indexed_collection' || source === 'collection')
      return { kind: source, elements: elementType };
    return { kind: 'collection', elements: elementType };
  }
  // As in `mapResultType`: the lambda is applied to each OUTER element of
  // the source (a row, for a matrix), so only the outer length of a
  // dimensioned source is a length of the result, and only when the
  // mapping's result may carry a dimension (`mayCarryDimensions`: a result
  // that cannot be a list, such as a number, a boolean or a tuple; piping
  // `[1, 2, 3]` into `(x) => x > 1` is a `list<boolean^3>`). A source of
  // unknown rank (`tensor<U>`, whose `dimensions` is `null`) has no length
  // to keep.
  if (source.kind === 'list')
    return source.dimensions?.length && mayCarryDimensions(elementType)
      ? {
          kind: 'list',
          elements: elementType,
          dimensions: [source.dimensions[0]],
        }
      : { kind: 'list', elements: elementType };
  if (
    source.kind === 'indexed_collection' ||
    source.kind === 'set' ||
    source.kind === 'collection'
  )
    return { kind: source.kind, elements: elementType };
  return { kind: 'collection', elements: elementType };
}

/**
 * The operator definition an operand of `Signature` names, resolved on EVERY
 * route.
 *
 * `Signature` is `lazy` and has no `canonical` handler, so its operand arrives
 * UNBOUND on the `ce.box`/parse routes (the held-operand trap in ARCHITECTURE.md):
 * reading `.operatorDefinition` off it answers `undefined` there, and only the
 * `ce.function` route — which boxes its arguments before the call — worked.
 * The name is therefore looked up directly when the operand is an unbound
 * symbol.
 *
 * `.canonical` would bind it too, but at the cost of a scope side effect: it
 * DECLARES an unknown symbol, so `Signature(nosuchthing)` would leave a
 * declaration behind. A lookup is read-only.
 */
function operatorDefinitionOfHeldSymbol(
  ce: ComputeEngine,
  x: Expression | undefined
): BoxedOperatorDefinition | undefined {
  if (x === undefined) return undefined;
  if (x.operatorDefinition) return x.operatorDefinition;
  if (!isSymbol(x)) return undefined;
  const def = ce.lookupDefinition(x.symbol);
  return def && 'operator' in def ? def.operator : undefined;
}

/**
 * The value of a `HoldValues`, computed while its names are hidden, with a
 * finite lazy collection (a comprehension, a `Map`) replaced by the list of its
 * elements, as an element of a list literal is. The elements of a lazy
 * collection are computed when they are read, so a read after the names are
 * visible again would give them the values of the names.
 *
 * The result is `value` itself when it cannot be listed at every depth: a
 * collection with no end, one with more than `ce.maxCollectionSize` elements,
 * rows included, or one whose length or condition depends on a hidden name. A
 * list with a view left in it would hold the names in some rows and their
 * values in the others. A list whose elements have an effect is kept as it is
 * listed: a read of `value` would make the effects again.
 */
function listedHeldValue(
  ce: ComputeEngine,
  value: Expression,
  numericApproximation: boolean | undefined
): Expression {
  if (!value.isValid || !value.isLazyCollection) return value;
  const [listed] = listedStoredValues(ce, [value], numericApproximation);
  return holdsUnlistedView(listed) && isTransitivelyPure(value)
    ? value
    : listed;
}

/** Whether `e` is a lazy collection, or a literal that holds one at any depth.
 * A range between numbers or constants does not count: it reads no name. */
function holdsUnlistedView(e: Expression): boolean {
  if (isDictionaryNode(e)) return e.values.some(holdsUnlistedView);
  if (!isFunction(e)) return false;
  if (e.isLazyCollection)
    return !(
      isFunction(e, 'Range') &&
      e.ops.every((op) => isNumber(op) || op.isConstant)
    );
  if (
    !isFunction(e, 'List') &&
    !isFunction(e, 'Tuple') &&
    !isFunction(e, 'Set')
  )
    return false;
  return e._numericStore === undefined && e.ops.some(holdsUnlistedView);
}

/** The symbol names named by a `HoldValues` subset spec: a single symbol,
 * or the symbol members of a `List`/`Set`/`Tuple`. Non-symbol members are
 * ignored. */
function holdValuesShieldNames(spec: Expression): string[] {
  if (isSymbol(spec)) return [spec.symbol];
  if (
    isFunction(spec, 'List') ||
    isFunction(spec, 'Set') ||
    isFunction(spec, 'Tuple')
  ) {
    const names: string[] = [];
    for (const op of spec.ops) if (isSymbol(op)) names.push(op.symbol);
    return names;
  }
  return [];
}

/**
 * Whether a partially evaluated `WithRandomSeed` body still depends on its
 * seed frame. A surviving node participates when it draws from the stream,
 * delimits a nested seed frame, or reads the frame for an estimator. General
 * impurity does not count, and an `any` effect does not pin a frame forever.
 *
 * Quoted content is inert. A lazy collection returned as a completed value
 * draws when it is materialized, so its body is skipped; beneath any other
 * surviving eager application, function bodies are scanned because that work
 * was expected to finish during the current evaluation. The cells of a
 * literal container (a list, a tuple, a dictionary — `valueContainerCells`)
 * keep the position of the container itself.
 */
function hasPendingImpureApplication(
  expr: Expression,
  underEagerSurvivor = false
): boolean {
  if (!isFunction(expr)) {
    // A canonical dictionary is not an application, but it is a literal
    // container: each of its values keeps the position of the dictionary.
    // `{"a" -> ListFrom(Map(u ↦ Random(), Range(1, n)))}` with `n` unbound
    // still owes its draws to the frame, while `{"a" -> Map(u ↦ Random(),
    // xs)}` returns a lazy view that draws at materialization. A dictionary
    // never invokes a value, so a `Function` literal stored in it is a
    // completed value — the same rule as a non-invoking position below.
    const cells = valueContainerCells(expr);
    return (
      cells !== undefined &&
      cells.some(
        (cell) =>
          !isFunction(cell, 'Function') &&
          hasPendingImpureApplication(cell, underEagerSurvivor)
      )
    );
  }
  const h = expr.operator;
  const def = operatorDefinitionOf(expr);
  const reads = activeQuotationOperands(expr);
  if (reads !== undefined) {
    for (const arg of reads)
      if (hasPendingImpureApplication(arg, underEagerSurvivor)) return true;
    return false;
  }
  if (def?.holdClass === 'quote') return false;
  if (h === 'Function' && !underEagerSurvivor) return false;
  // Modes 1–3. `drawsRandom` covers an explicit `random` label, the frame
  // protocol of a nested `WithRandomSeed`, and the inference's
  // positively-observed-draw bridge for a symbol-headed application whose
  // effect set collapsed to `any`; `readsRandomFrame` is the reader mode — an
  // estimator that could not finish (`NIntegrate(f, 0, n)` with `n` unbound)
  // would otherwise be completed later against a live stream, the same silent
  // seeded→unseeded conversion for estimates that item 104 fixed for draws.
  if (def?.drawsRandom === true || def?.readsRandomFrame === true) return true;
  // Value position propagates through a lazy view and through the literal
  // containers; every other surviving application puts its whole subtree —
  // lambdas included — in eager-survivor position. The container set is the
  // one `valueContainerCells` defines, shared with the effect channel's
  // frame-escape classifier so the two readings of §2 cannot drift.
  const isValueNode =
    !underEagerSurvivor &&
    (expr.isLazyCollection || valueContainerCells(expr) !== undefined);
  const under = underEagerSurvivor || !isValueNode;
  // Mode 1, the LATENT half: a surviving application that INVOKES a
  // function-valued operand which draws (`Map(randomF, xs)` beneath an
  // unfinished consumer, `Apply(randomF, x)`) still owes those draws. Only in
  // eager-survivor position: a lazy view in VALUE position draws at
  // materialization instead (§6), which is the same reason its `Function`
  // subtree is skipped above. The node's own effects, not its subtree's — the
  // recursion below is what visits the operands, with these exceptions.
  if (
    under &&
    hasDeclaredEffectLabel(shallowApplicationEffects(expr), 'random')
  )
    return true;
  // A binder lazy view in value position: only the clause operands are
  // scanned; the body is per-element work performed at materialization.
  if (!under && expr.isLazyCollection) {
    const clauses = binderClauseOperands(expr);
    if (clauses)
      return expr.ops.some(
        (op, i) => clauses.has(i) && hasPendingImpureApplication(op, under)
      );
  }
  return expr.ops.some((op, i) => {
    // A function LITERAL in a NON-INVOKING position is a completed value, not
    // work this evaluation owed the frame: the operator stores, selects or
    // returns it (`If(c, x ↦ Random(), …)`, `Block(x ↦ Random())`,
    // `List(x ↦ Random())`), so its body draws at whatever later APPLIES it,
    // under whatever frame is active then — the same §6 value-position ruling
    // that skips a lazy view's `Function` subtree above. Without this, the
    // walk contradicted the projection channel and split on spelling: a
    // named callback (`If(c, rf, …)`) released the frame while the very same
    // lambda written inline pinned it.
    //
    // Deliberately narrow. It applies only to a `Function` VALUE: an
    // application operand in the same position keeps scanning, because a
    // non-invoking operator still EVALUATES it under itself
    // (`If(c, Random(), 0)`, a `Block` statement). And it applies only where
    // the definition says the position does not invoke: `invokesAt` defaults
    // TRUE for a missing map index, and an unresolved head has no definition
    // at all, so both fall through to the conservative descend — which is
    // what keeps the item-104 case (`ListFrom(Map(x ↦ Random(), u))`) pinned.
    if (def?.invokesAt(i) === false && isFunction(op, 'Function')) return false;
    return hasPendingImpureApplication(op, under);
  });
}

/**
 * The operand indices of a binder node that are its CLAUSES — the operands
 * carrying the syntactic bound variables the node declares. Everything else
 * is body. `undefined` when the node is not a binder with syntactic bound
 * variables (a plain `scoped: true` operator, or any non-binder).
 */
function binderClauseOperands(
  expr: Expression & FunctionInterface
): Set<number> | undefined {
  const sites = expr.operatorDefinition?.bindingSites?.(expr.ops, 'post');
  if (sites === undefined || sites.length === 0) return undefined;
  return new Set(sites.map((site) => site.path[0]));
}

// The Unicode White_Space property, spelled out code point by code point so
// the definition of "whitespace" used by `StringSplit` does not depend on
// the host's interpretation of `\s`:
// U+0009..U+000D (tab, LF, VT, FF, CR), U+0020 (space), U+0085 (NEL),
// U+00A0 (no-break space), U+1680 (Ogham space mark), U+2000..U+200A
// (en quad..hair space), U+2028 (line sep), U+2029 (para sep), U+202F
// (narrow no-break space), U+205F (medium mathematical space),
// U+3000 (ideographic space).
const UNICODE_WHITESPACE =
  /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

// True when the whole of `c` — one user-perceived character (grapheme
// cluster) — is Unicode White_Space. `UNICODE_WHITESPACE` above matches RUNS
// of whitespace because it is used as a `String.split` separator; the trim
// operators need the same set as a per-character test, so the code points are
// shared by construction rather than repeated.
const UNICODE_WHITESPACE_CHARACTER = new RegExp(
  `^(?:${UNICODE_WHITESPACE.source})$`
);

/**
 * The text of `op` when it is a string or a character, otherwise `undefined`.
 *
 * A character is accepted wherever a string is: a character and the
 * one-character string with the same content are the same value (`isSame`
 * treats them as equal), so a string operator reads a character operand's
 * text exactly as it reads a string's, and its result is the result for the
 * one-character string.
 */
function textOf(op: Expression | undefined): string | undefined {
  return isString(op) || isCharacter(op) ? op.string : undefined;
}

/** True when `op` is a string or a character, the operands `textOf` reads. */
function isText(op: Expression): boolean {
  return isString(op) || isCharacter(op);
}

/** The type of an element that a text operator reads as text. */
const TEXT_ELEMENT_TYPE: Type = {
  kind: 'union',
  types: ['character', 'string'],
};

/** The type of the subject of `StringJoin`. */
const TEXT_LIST_TYPE: Type = parseType('list<character | string>');

/**
 * The error for an absent element (`Missing`) that a text operator reads from a collection of
 * text values: `StringJoin`'s operand, the `chars` set of `Trim`.
 *
 * Argument validation admits a collection typed `collection<string |
 * missing>` at a `collection<string | character>` parameter (a `Map` over
 * dictionary lookups is typed so, although every lookup may succeed), so the
 * check that each element exists is made here, when the element is read. The
 * error is the one a scalar absent operand of a text operator gets:
 * `ToUpperCase(Missing)` is "expected `character | string`, got `missing`".
 */
function absentTextElementError(element: Expression): Expression {
  return element.engine.typeError(TEXT_ELEMENT_TYPE, 'missing', element);
}

/**
 * The set of characters that `Trim`/`TrimStart`/`TrimEnd` strip, decoded from
 * the optional second operand.
 *
 * - `null`: no operand was given — the caller uses the default Unicode
 *   White_Space set (`UNICODE_WHITESPACE_CHARACTER`).
 * - a `Set`: the characters to strip. A STRING operand means the SET OF ITS
 *   CHARACTERS, never a literal substring (`Trim("xxhixx", "x")` and
 *   `Trim("xyhiyx", "xy")` both strip any mix of those characters); a
 *   collection operand contributes each of its elements' characters.
 * - `undefined`: the operand is neither text nor a finite collection of text,
 *   so the caller leaves the expression unevaluated (the house rule for a
 *   non-string operand of a string operator).
 * - an error: an element of the collection is absent
 *   (`absentTextElementError`), or its type is disjoint from `string |
 *   character`, and the caller answers this error. Argument validation
 *   admits a list typed `list<integer | string>`, which may hold only
 *   strings (`docs/ERROR-MODEL.md` §2 rule 2), so the element is checked
 *   here.
 */
function trimCharacterSet(
  chars: Expression | undefined
): Set<string> | null | undefined | Expression {
  if (chars === undefined) return null;
  if (isString(chars) || isCharacter(chars))
    return new Set(splitGraphemeClusters(chars.string));
  if (!chars.isCollection || !isWalkableFiniteCollection(chars))
    return undefined;
  const set = new Set<string>();
  for (const c of chars.each()) {
    // An absent element is an error that names it, which the caller returns
    // — see `absentTextElementError`.
    if (isAbsentSymbol(c)) return absentTextElementError(c);
    if (!isString(c) && !isCharacter(c)) {
      if (provablyDisjoint(c.type.type, TEXT_ELEMENT_TYPE))
        return chars.engine.typeError(
          parseType('string | character | collection<string | character>'),
          chars.type,
          chars
        );
      return undefined;
    }
    for (const g of splitGraphemeClusters(c.string)) set.add(g);
  }
  return set;
}

/**
 * `s` with the leading (`start`) and/or trailing (`end`) characters that
 * belong to `set` removed. Trimming walks GRAPHEME CLUSTERS, so it can never
 * cut a cluster in half; `set === null` selects the default Unicode
 * White_Space set.
 */
function trimClusters(
  s: string,
  set: Set<string> | null,
  start: boolean,
  end: boolean
): string {
  const cs = splitGraphemeClusters(s);
  const strip = (c: string): boolean =>
    set === null ? UNICODE_WHITESPACE_CHARACTER.test(c) : set.has(c);
  let i = 0;
  let j = cs.length;
  if (start) while (i < j && strip(cs[i])) i += 1;
  if (end) while (j > i && strip(cs[j - 1])) j -= 1;
  return cs.slice(i, j).join('');
}

/**
 * `s` padded to `n` characters by repeating `pad`, with the padding placed at
 * the start (`atStart`) or the end. The padding is built from `pad`'s own
 * grapheme clusters, cycled, so the final copy ends on a character boundary
 * (`PadStart("a", 4, "xy")` is `"xyxa"`). The caller has already
 * rejected an empty `pad` and a negative or non-integer `n`.
 *
 * The pieces are concatenated once and the result
 * is segmented afresh, so a pad whose last character combines with `s`'s
 * first character can yield fewer than `n` characters. That is inherent to
 * joining text, not a defect.
 */
function padClusters(
  s: string,
  n: number,
  pad: string,
  atStart: boolean
): string {
  const cs = splitGraphemeClusters(s);
  if (cs.length >= n) return s;
  const ps = splitGraphemeClusters(pad);
  const fill: string[] = [];
  for (let i = 0; i < n - cs.length; i += 1) fill.push(ps[i % ps.length]);
  return atStart ? fill.join('') + s : s + fill.join('');
}

/**
 * `a` compared to `b` as NFC Unicode scalar sequences, code point by code
 * point: `-1`, `0` or `1`. This is not JavaScript `<` on strings: `<` compares
 * UTF-16 code units, which sorts every astral character (U+10000 and above,
 * encoded as a surrogate pair starting at U+D800) below U+E000–U+FFFF. The two orders
 * therefore differ only for an astral character against one in
 * U+E000–U+FFFF; `<` is left as it is, and `StringCompare` is the operator
 * that answers the scalar order.
 */
function compareScalarSequences(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

// The grammar `NumberFrom(s)` accepts for a base-10 numeral: an optional sign,
// then ASCII digits with an optional `.` fraction and an
// optional `e`/`E` exponent. ASCII digits ONLY — other Unicode decimal digits
// are rejected, since silently accepting them invites homoglyph confusion.
// The integer part is optional when a fraction is present, so
// `".5"`, `"-.5"` and `".5e2"` are accepted and mean 0.5, -0.5 and 50 — the
// leading-zero-less spelling is common in hand-entered data and denotes
// exactly one number. A trailing dot with no fraction digits (`"5."`) is
// rejected: it carries no information the bare `"5"` does not, and accepting
// it would mean accepting a numeral whose last character is a separator with
// nothing after it, which is far more often a truncation than an intent.
//
// Anchored, so a numeric prefix such as `"12abc"` is a rejection, never a
// partial parse the way `parseFloat` would read it.
const NUMBER_FROM_DECIMAL =
  /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

// An integer numeral for `NumberFrom(s, base)`: an optional sign then
// alphanumeric digits. Whether each digit belongs to the requested base is
// decided by `fromDigits`, which reports the first one that does not.
//
// The `base` operand is the only authority on the radix: a radix prefix is
// not accepted, as in the base-less form, which rejects `"0x1f"`. A leading
// `0x` or `0b` (in either case) whose letter is not a digit of the base is
// an `invalid-number` (`NUMBER_FROM_RADIX_PREFIX`); in base 12 and above,
// `"0b1"` is a numeral of the base (133 in base 12).
const NUMBER_FROM_BASE_INTEGER = /^[+-]?[0-9a-zA-Z]+$/;
const NUMBER_FROM_RADIX_PREFIX = /^[+-]?0([xb])/i;

/**
 * The longest padded `IntegerString(n, base, length)` the handler builds;
 * past it the call stays unevaluated (`length` of 10^12 would allocate a
 * terabyte string).
 */
const MAX_INTEGER_STRING_LENGTH = 1_000_000;

// The `base` operand of `NumberFrom`/`DigitsFrom` may be written as a STRING
// (`NumberFrom("101", "2")`). That string is a numeral for the base itself,
// so it must be read whole: `Number.parseInt` accepts a numeric prefix and
// would silently read `"16abc"` as base 16. Text that is not entirely ASCII
// digits yields `NaN` here, which is what makes the caller's
// `unexpected-base` error fire.
function baseFromString(s: string): number {
  const text = s.trim();
  if (!/^[0-9]+$/.test(text)) return NaN;
  return Number.parseInt(text, 10);
}

//
// ─── Random domains ─────────────────────────────────────────────────────────
//
// `Random` and `RandomChoice` share one domain analysis. Domain validity is
// decided by kind, never by `count`: a bounded `Interval` reports
// `count: Infinity` (and `Interval(1,0)`/`Interval(1,1)` do too, though they
// are empty), so a count test would silently draw from a degenerate interval.
//
// Validation completes before the first draw, so an invalid domain consumes
// zero draws.
//

/** How `Random`/`RandomChoice` draw from a domain, once its kind is known. */
type RandomDomainPlan =
  /** An invalid domain: a structured error, ready to return. */
  | { kind: 'error'; error: Expression }
  /** The domain is not resolved (an unassigned symbol…): stay symbolic. */
  | { kind: 'symbolic' }
  /** A bounded, non-empty `Interval`: draws are `lo + u·(hi − lo)`, `[lo, hi)`.
   * Endpoint open/closed markers are ignored — a float draw cannot respect an
   * open endpoint. */
  | { kind: 'continuous'; lo: number; hi: number }
  /** A finite, non-empty `Range`: draws are `first + step·⌊u·n⌋` over the
   * range's NORMALIZED parameters (`range()` in `collections.ts`). */
  | { kind: 'arithmetic'; first: number; step: number; n: number }
  /** A finite, non-empty indexed collection: draws are `xs.at(1 + ⌊u·n⌋)`.
   * NEVER materialized. */
  | { kind: 'indexed'; xs: Expression; n: number }
  /** A finite, non-empty non-indexed collection (a `Set`…): the count is
   * obtained first (consuming no draws), then the drawn positions are picked
   * out by a single `each()` pass. */
  | { kind: 'sequential'; xs: Expression; n: number };

/** An `out-of-range` error naming the offending domain kind. */
function randomDomainError(
  ce: ComputeEngine,
  expected: string,
  domain: Expression
): RandomDomainPlan {
  return {
    kind: 'error',
    error: ce.error(['out-of-range', expected, domain.toString()]),
  };
}

/**
 * Count a collection whose `count` is not directly available, by ONE pass over
 * `each()`. Counting consumes no random draws (CE collections are re-iterable
 * views), which is what lets `Random`/`RandomChoice` promise a fixed number of
 * draws on a non-indexed domain instead of reservoir-sampling.
 *
 * Returns `undefined` past `MAX_RANDOM_ELEMENT_COUNT` — an unbounded pass is
 * an uncatchable hang, so refuse rather than walk it.
 */
function countByTraversal(
  ce: ComputeEngine,
  xs: Expression
): number | undefined {
  let n = 0;
  for (const _x of xs.each()) {
    if ((n & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
    n += 1;
    if (n > MAX_RANDOM_ELEMENT_COUNT) return undefined;
  }
  return n;
}

/** Classify a `Random`/`RandomChoice` domain operand. */
function analyzeRandomDomain(
  ce: ComputeEngine,
  domain: Expression
): RandomDomainPlan {
  // 1. `Interval` — a closed form, short-circuited before any collection
  //    machinery. Endpoints must be finite reals spanning a non-zero width;
  //    neither `count` nor `isEmptyCollection` decides that (see below).
  if (isFunction(domain, 'Interval')) {
    const int = interval(domain);
    // Symbolic endpoints: stay symbolic rather than claim an error.
    if (!int) return { kind: 'symbolic' };
    if (!Number.isFinite(int.start) || !Number.isFinite(int.end))
      return randomDomainError(ce, 'a bounded Interval', domain);
    // A continuous draw needs positive WIDTH, which is a different question
    // from set-emptiness: `Interval(1, 1)` is the non-empty set {1}, and its
    // `contains(1)` says so, but draws come from the half-open span
    // `[start, end)`, which is empty when the endpoints coincide — no uniform
    // distribution exists on it. Reading `isEmptyCollection` here worked only
    // while that handler wrongly called `[1, 1]` empty. This is the same test
    // the compiled path applies (`domainInterval` in
    // `compilation/javascript-runtime.ts` checks `!(hi > lo)`), so interpreter
    // and compiler agree.
    if (!(int.start < int.end))
      return randomDomainError(ce, 'a non-empty Interval', domain);
    return { kind: 'continuous', lo: int.start, hi: int.end };
  }

  // 2. `Range` — closed form over the normalized `(first, step, count)`.
  //    `range()` already infers a descending step for `Range(7, 2)` and
  //    reports an empty range for a zero or sign-mismatched step.
  if (isFunction(domain, 'Range')) {
    const n = smallCount(domain);
    // Symbolic bounds (e.g. `Range(1, n)`): the count is indeterminate.
    if (n === undefined) return { kind: 'symbolic' };
    if (!Number.isFinite(n))
      return randomDomainError(ce, 'a finite Range', domain);
    if (n === 0) return randomDomainError(ce, 'a non-empty Range', domain);
    const [first, , step] = range(domain);
    return { kind: 'arithmetic', first, step, n };
  }

  // A domain that is not (yet) a resolved collection — an unassigned symbol
  // of collection type, an error operand — stays symbolic.
  if (!domain.isCollection) return { kind: 'symbolic' };

  if (domain.isFiniteCollection === false)
    return randomDomainError(ce, 'a finite collection', domain);

  // A collection whose elements cannot be computed (`Linspace(a, 1, 3)` with
  // a symbolic `a`) can know its count, but it has no element to choose: a
  // positional read or a walk of it gives nothing. It stays symbolic.
  if (domain.isEnumerableCollection === false) return { kind: 'symbolic' };

  // The count and the element drawn are read from one walk when each walk
  // applies a callback that is not pure (a `Filter` whose predicate changes a
  // variable): the element could otherwise be one that the predicate refused
  // when it was counted.
  if (impureCountIsReadByWalk(domain) && domain.isFiniteCollection === true) {
    const elements = listedByOneWalk(domain, Infinity, effectWalkLimit(ce));
    if (elements === undefined) return { kind: 'symbolic' };
    if (elements.length === 0)
      return randomDomainError(ce, 'a non-empty collection', domain);
    const xs = ce.function('List', elements);
    return { kind: 'indexed', xs, n: elements.length };
  }

  if (domain.isIndexedCollection) {
    const n = smallCount(domain);
    if (n === undefined) return { kind: 'symbolic' };
    if (!Number.isFinite(n))
      return randomDomainError(ce, 'a finite collection', domain);
    if (n === 0) return randomDomainError(ce, 'a non-empty collection', domain);
    return { kind: 'indexed', xs: domain, n };
  }

  // Non-indexed: the count when it is known, otherwise ONE counting pass.
  // A count that is not a safe integer (a `bigint`) is far above the limit
  // that the counting pass applies, so the domain is refused without the
  // pass.
  const count = domain.count;
  if (typeof count === 'bigint')
    return randomDomainError(
      ce,
      `a collection of at most ${MAX_RANDOM_ELEMENT_COUNT} elements`,
      domain
    );
  let n = count;
  if (n === undefined || !Number.isFinite(n)) n = countByTraversal(ce, domain);
  if (n === undefined)
    return randomDomainError(
      ce,
      `a collection of at most ${MAX_RANDOM_ELEMENT_COUNT} elements`,
      domain
    );
  if (n === 0) return randomDomainError(ce, 'a non-empty collection', domain);
  return { kind: 'sequential', xs: domain, n };
}

/** The element of `plan` selected by the uniform `u` ∈ [0, 1), for every plan
 * kind that can be indexed in O(1). `sequential` is handled by its callers,
 * which batch their positions into a single traversal. */
function selectRandomElement(
  ce: ComputeEngine,
  plan: RandomDomainPlan,
  u: number
): Expression | undefined {
  if (plan.kind === 'continuous')
    return ce.number(plan.lo + u * (plan.hi - plan.lo));
  if (plan.kind === 'arithmetic')
    return ce.number(plan.first + plan.step * Math.floor(u * plan.n));
  if (plan.kind === 'indexed') return plan.xs.at(1 + Math.floor(u * plan.n));
  return undefined;
}

/**
 * Pick the elements at the given 0-based `positions` (with multiplicity, in
 * output order) out of a non-indexed collection, by a SINGLE `each()` pass.
 */
function pickPositions(
  ce: ComputeEngine,
  xs: Expression,
  positions: number[]
): Expression[] {
  const slots = new Map<number, number[]>();
  positions.forEach((p, i) => {
    const bucket = slots.get(p);
    if (bucket === undefined) slots.set(p, [i]);
    else bucket.push(i);
  });
  const out: Expression[] = new Array(positions.length);
  let i = 0;
  for (const x of xs.each()) {
    if ((i & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
    const bucket = slots.get(i);
    if (bucket !== undefined) for (const slot of bucket) out[slot] = x;
    i += 1;
  }
  return out;
}

/**
 * The type NAME an operand spells, for the `Typed` ascription: a string
 * literal's text, or a type-name symbol's name. `undefined` for anything
 * else, which leaves the ascription unresolved.
 */
function typeTextOf(d: OperandDescriptor): string | undefined {
  const s = d.structureOf?.();
  if (s?.kind === 'string') return s.text;
  if (s?.kind === 'symbol') return s.name;
  return undefined;
}

/** The parsed type of a `Typed` type operand, keyed on the string node. The
 * body of a function literal is evaluated at every application, and parsing
 * the type text each time is a measurable part of the cost of a call. A type
 * operand belongs to one stored body, so it names the same type at every
 * application of that body. */
const ASCRIBED_TYPES = new WeakMap<Expression, Type>();

/**
 * The `incompatible-type` error for a `Typed` ascription whose operand
 * evaluated to a concrete value outside the ascribed type, or `undefined`
 * when the value conforms or cannot be judged.
 *
 * The ascription is a contract on the type system, and the engine keeps it
 * when a body cannot meet it: a function declared `(integer) -> integer`
 * whose body is `"s"` is accepted, and its stored body is `Typed("s",
 * 'integer')`. Without this check the call `g(5)` was typed `integer` and
 * evaluated to `"s"`. The check makes the value agree with the type: a
 * returned value that provably does not conform is an error value.
 *
 * Only a KNOWN value is judged (`isKnownValue()`): a number, a string, a
 * character, a boolean, a tagged value of a nominal type, or a list, tuple,
 * set or dictionary of such values. A symbolic value (an unknown, an operator
 * that did not evaluate) passes unchanged, because its value can still
 * conform. These values also pass, because a declared result type constrains
 * only successful values (`docs/ERROR-MODEL.md`, section 4): an error value,
 * `NaN`, and the absence markers `Missing` and `Nothing`.
 *
 * Two values are judged although a part of them is symbolic. A dictionary is
 * judged by its entries, and a symbolic entry passes. At a nominal type, or a
 * union with a nominal member, a plain collection (`isPlainCollection()`) is
 * judged whatever its elements are, because only the constructor of the type
 * makes a value of it: with `type sps = list<sp>`, the list `[x]` is not an
 * `sps`.
 *
 * The value is judged against `ascribedValueType()`. An ungrouped signature
 * text, `(x: number) scope -> integer`, is the marker form of a function
 * literal, where the body-slot `Typed` holds the literal's own full
 * signature: the value is judged against the result of that signature,
 * `integer`, as it is against the plain ascription `integer` of a function
 * that states no effect. A grouped signature, `((x: number) -> number)`, is
 * the type of a returned function and is judged as written
 * (`isGroupedTypeText`, the same test as `functionLiteralDeclaredSignature`).
 * A type that mentions a free type variable cannot be judged before
 * instantiation.
 *
 * A real number that is not exact conforms to every type that admits a real
 * number. Under a numeric approximation the operand evaluates to a float,
 * and the float of a rational or of an integer that rounding moved off the
 * integer is still the value the ascription promised: `g: (integer) ->
 * rational` with the body `1/n` gives `1/3` for `g(3)`, and `g(3).N()`
 * gives `0.333…`, not an error. A character conforms when the one-cluster string
 * with the same content conforms: the two are the same value (`isSame`),
 * and a function declared `-> string` returns a character for `s[1]`.
 *
 * A value that is the BROADCAST of the ascribed type conforms. A function
 * declared `(point | list<point>) -> number` whose body is `|P - (1, 2)|`
 * returns a list of numbers for a list of points, and a body that reads the
 * coordinates of a list of points returns a tuple of lists where a point is
 * declared: the compiled code returns these shapes too, and the interpreter
 * must agree with it (`conformsUnderBroadcast`). The allowance holds only
 * in a call that received a collection argument
 * (`callFrameBroadcastLengths()`): with `h` declared `(number) -> number`
 * and the body `[t, t]`, `h(3)` is an `incompatible-type` error, since no
 * element of a list argument was computed. (Option (a) of CE-707: the
 * declared result binds the body.) A list that is a broadcast has the length
 * of a list of an argument: with `f` declared `(list<real>) ->
 * list<integer^2>` and the body `[[1, 2]]`, `f([1, 2])` is an error too.
 */
function ascriptionViolation(
  ce: ComputeEngine,
  value: Expression,
  typeOperand: Expression
): Expression | undefined {
  if (!value.isValid || value.isNaN === true) return undefined;
  const plain = isPlainCollection(value);
  if (!plain && !isDictionary(value) && !isKnownValue(value)) return undefined;
  // The canonical handler normalizes the type operand to a string literal.
  if (!isString(typeOperand)) return undefined;
  let ascribed = ASCRIBED_TYPES.get(typeOperand);
  if (ascribed === undefined) {
    try {
      ascribed = parseType(typeOperand.string, ce._typeResolver);
    } catch {
      return undefined;
    }
    if (ascribed === undefined) return undefined;
    ASCRIBED_TYPES.set(typeOperand, ascribed);
  }
  const expected = ascribedValueType(typeOperand.string, ascribed);
  if (expected === undefined) return undefined;
  if (plain && !hasNominalMember(expected) && !isKnownValue(value))
    return undefined;
  if (
    conformsUnderBroadcast(ce, value, expected, callFrameBroadcastLengths(ce))
  )
    return undefined;
  return ce.typeError(expected, value.type, value);
}

/** Whether `type` is a nominal type, or a union with a nominal member. */
function hasNominalMember(type: Type): boolean {
  return unionMembers(type).some((t) => isNominalType(resolveTypeAlias(t)));
}

/** Whether `value` is a value of a nominal type: an application of the
 * constructor of the type, or a mutable object. */
function isTaggedValue(value: Expression): boolean {
  return isObject(value) || isTagConstructor(value.operatorDefinition);
}

/** Whether `value` is a list, a tuple, a set or a lazy collection that no
 * constructor of a nominal type made. Such a collection is never a value of a
 * nominal type. */
function isPlainCollection(value: Expression): boolean {
  if (!isFunction(value)) return false;
  const { operator } = value;
  return (
    operator === 'List' ||
    operator === 'Tuple' ||
    operator === 'Set' ||
    (value.isLazyCollection && !isTaggedValue(value))
  );
}

/** Whether every part of `value` is a value that its type or its content
 * decides: a concrete value (`concreteValueOf()`), a character, a tagged
 * value, or a list, tuple, set or dictionary of such values. */
function isKnownValue(value: Expression): boolean {
  if (concreteValueOf(value) !== undefined || isCharacter(value)) return true;
  if (isTaggedValue(value)) return value.isValid;
  if (isDictionary(value)) return value.values.every(isKnownValue);
  return (
    (isFunction(value, 'List') ||
      isFunction(value, 'Tuple') ||
      isFunction(value, 'Set')) &&
    value.ops.every(isKnownValue)
  );
}

/**
 * The value of a `Typed` ascription whose operand is an assignment or a
 * declaration, or `undefined` when the operand is another expression.
 *
 * An assignment is a statement, so a block (or a function body) that ends
 * in one has the value `Nothing`. The return marker of a function literal
 * wraps the last statement of the body, so the body of `function f() ->
 * integer { x = 2 }` ends in `Typed(Assign(x, 2), "integer")`. The operand
 * is evaluated for its effect, and the value is `Nothing`. When the ascribed
 * type does not admit `nothing`, the value is the `incompatible-type` error
 * of `ascriptionViolation`, as for any other body whose value is outside the
 * declared result type. `Nothing` cannot go through `ascriptionViolation`,
 * which lets an absence marker pass.
 */
function statementAscriptionValue(
  ce: ComputeEngine,
  x: Expression,
  typeOperand: Expression
): Expression | undefined {
  if (!isFunction(x, 'Assign') && !isFunction(x, 'Declare')) return undefined;
  if (!isString(typeOperand) || isGroupedTypeText(typeOperand.string))
    return undefined;
  let ascribed: Type | undefined;
  try {
    ascribed = parseType(typeOperand.string, ce._typeResolver);
  } catch {
    return undefined;
  }
  if (ascribed === undefined) return undefined;
  const expected = ascribedValueType(typeOperand.string, ascribed);
  if (expected === undefined) return undefined;
  if (isSubtype('nothing', expected)) return ce.Nothing;
  return ce.typeError(expected, 'nothing', x);
}

/**
 * Does `value` conform to `type`, or is it the element-wise broadcast of a
 * value that conforms? A value conforms when its admission is not refuted. A
 * `List` conforms when, for one list type in `type` whose length (when it
 * states one) is the length of the list, each of its elements conforms under
 * broadcast to the element type of that list type, or to `type` itself (the
 * declared result, which the operators of the body compute for each element
 * of a list argument). `[1]` does not conform to `integer | list<integer^2>`.
 * A `Tuple`
 * conforms when some tuple of the same length in `type` has components that
 * the tuple's components conform to under broadcast (a point whose
 * coordinates were computed over a list of points is a tuple of lists). The
 * recursion stops at the leaves, which are scalars. `broadcast` tests the
 * length of a list that is a broadcast (`callFrameBroadcastLengths()`): a
 * list of another length, and every list when `broadcast` is `undefined`,
 * conforms only through the element type of a list type in `type`, and a
 * tuple only through its components, with no broadcast. A tagged value
 * conforms by its type (`taggedValueConforms()`), and a plain collection never
 * conforms to a nominal type.
 */
function conformsUnderBroadcast(
  ce: ComputeEngine,
  value: Expression,
  type: Type,
  broadcast: ((length: number) => boolean) | undefined
): boolean {
  const admission = admissionOf(value, type);
  if (admission === 'admit') return true;
  if (isDictionary(value)) {
    // A plain dictionary is never a value of a nominal type, and it is a
    // value of a record type when it has the record's keys and each entry
    // conforms to its field. Any other member is judged by its type.
    const keys = value.keys;
    return unionMembers(type).some((member) => {
      const t = resolveTypeAlias(member);
      if (typeof t === 'object' && t.kind === 'reference') return false;
      if (typeof t !== 'object' || t.kind !== 'record')
        return admissionOf(value, member) !== 'refute';
      if (keys.some((k) => !hasRecordField(t, k))) return false;
      if (requiredFieldKeys(t).some((k) => !keys.includes(k))) return false;
      return keys.every((k) =>
        conformsUnderBroadcast(ce, value.get(k)!, t.elements[k], broadcast)
      );
    });
  }
  if (isTaggedValue(value)) return taggedValueConforms(value, type);
  // The type of a collection can leave open what its elements decide:
  // `list<meters^1>` and `list<feet>` overlap when the two types are defined
  // as `real`, and a plain list overlaps a nominal type defined as a list.
  if (isPlainCollection(value)) {
    if (isKnownValue(value))
      return collectionConforms(ce, value, type, broadcast);
    if (hasNominalMember(type)) {
      // An absent element (`[Missing, 1]`) does not refute a type.
      const valueType = stripMissingFromType(value.type.type);
      if (
        unionMembers(type).some(
          (member) =>
            !isNominalType(resolveTypeAlias(member)) &&
            !provablyDisjoint(valueType, member)
        )
      )
        return true;
      if (isFunction(value, 'List'))
        return collectionConforms(ce, value, type, broadcast);
      // The broadcast of the body over a list argument can be a lazy list, at
      // any depth. Its elements are judged by their type, not enumerated. A
      // collection that is not known to be finite or infinite reads a symbolic
      // source (`map(f, z)`), and `z` can be a list argument.
      if (!value.isLazyCollection) return false;
      if (broadcast === undefined && value.isFiniteCollection !== undefined)
        return false;
      // A recursive alias (`type alias tree = list<tree>`) has an element type
      // at every depth, so the walk stops at a fixed depth, with no decision.
      let element = collectionElementType(valueType);
      if (element === undefined) return true;
      for (let depth = 0; depth < 16; depth++) {
        if (typeMayFit(element, type)) return true;
        element = collectionElementType(element);
        if (element === undefined) return false;
      }
      return true;
    }
  }
  if (admission !== 'refute') return true;
  // `NaN` in a collection conforms to every numeric type, `imaginary` too, as
  // a `NaN` result does.
  if (value.isNaN === true) return !provablyDisjoint(type, 'number');
  // A real float stands for the exact real number the ascription promised
  // (see the comment on `ascriptionViolation`). A float with an imaginary
  // part gets no allowance: a complex value under a `real` ascription is an
  // error on every route, and the compiler refuses it too.
  if (isNumber(value) && !value.isExact && value.im === 0)
    return !provablyDisjoint(type, 'real');
  if (isCharacter(value))
    return admissionOf(ce.string(value.string), type) !== 'refute';
  if (isPlainCollection(value))
    return collectionConforms(ce, value, type, broadcast);
  return false;
}

/**
 * Does the tagged value `value`, whose type is not a subtype of `type`,
 * conform to `type`? It does in two cases:
 *
 * - its type is not known;
 * - a member of `type` is the same nominal type with type arguments that are
 *   not disjoint from its own: a numeric approximation gives a `some<real>`
 *   where `some<rational>` is declared.
 *
 * A value of a nominal type is not a value of a type that is not nominal and
 * does not admit every value (`value`), also when that type is the
 * definition: with `type meters = real`, a function
 * declared `-> real` cannot return `meters(3)`, as a parameter typed `real`
 * does not take it. Two nominal types are never one type, also when their
 * definitions are the same: with `type meters = real` and `type feet = real`,
 * `feet(3)` is not a `meters`.
 */
function taggedValueConforms(value: Expression, type: Type): boolean {
  if (value.type.isUnknown) return true;
  return typeMayFit(value.type.type, type);
}

/** Whether a value of type `actual` can be a value of type `expected`, as
 * `provablyDisjoint()` decides, with one difference: a nominal type is not
 * read through its definition, on either side. Two nominal types have a common
 * value only when they are one type with type arguments that can fit; a
 * number, a string, a boolean or a plain collection is not a value of a
 * nominal type; and a value of a nominal type is a value of a type that is not
 * nominal only when that type admits every value (`value`, `any`), or the
 * nominal type is a subtype of it. */
function typeMayFit(actual: Type, expected: Type): boolean {
  return unionMembers(actual).some((a) => {
    const source = resolveTypeAlias(a);
    return unionMembers(expected).some((member) => {
      const t = resolveTypeAlias(member);
      if (isNominalType(t)) {
        if (isNominalType(source))
          return (
            referenceKey(t) === referenceKey(source) &&
            (source.args ?? []).every(
              (arg, i) =>
                t.args?.[i] === undefined ||
                // An absent part or `NaN` (`some(Missing)`) is not judged.
                isSubtype(arg, 'missing') ||
                isSubtype(arg, 'nothing') ||
                isSubtype(arg, 'nan') ||
                typeMayFit(arg, t.args[i])
            )
          );
        if (
          source !== 'never' &&
          (isSubtype(source, 'number | string | boolean') ||
            isSubtype(source, COLLECTION_SHAPE_TYPE))
        )
          return false;
      } else if (isNominalType(source))
        return isSubtype(source, t) || isSubtype('value', t);
      return !provablyDisjoint(source, t);
    });
  });
}

/** `conformsUnderBroadcast()` for a list, a tuple, a set or a lazy
 * collection, when its type does not admit it. A member of `type` that is a
 * collection type of the kind of `value` judges each element; a nominal member
 * admits no plain collection; another member is judged by its type. */
function collectionConforms(
  ce: ComputeEngine,
  value: Expression,
  type: Type,
  broadcast: ((length: number) => boolean) | undefined
): boolean {
  const members = unionMembers(type)
    .map((member) => resolveTypeAlias(member))
    .filter((t) => !isNominalType(t));
  const admitsByType = (t: Type): boolean => admissionOf(value, t) !== 'refute';
  if (isFunction(value, 'List')) {
    // A list type in `type` judges each element by its element type: a list
    // of floats conforms to `list<rational>` under a numeric approximation.
    // Otherwise the list is the broadcast of `type` over its elements.
    const others: Type[] = [];
    const elementTypes = members.flatMap((t) => {
      if (
        typeof t === 'object' &&
        (t.kind === 'collection' || t.kind === 'indexed_collection')
      )
        return [t.elements];
      if (typeof t === 'object' && t.kind === 'list')
        return listElementType(t, value.ops);
      others.push(t);
      return [];
    });
    if (others.some(admitsByType)) return true;
    // The elements are judged against one member of `type`: `[1, "a"]` does
    // not conform to `list<integer> | list<string>`.
    const isBroadcast = broadcast?.(value.nops) === true;
    const fits = (et: Type | undefined): boolean =>
      value.ops.every(
        (op) =>
          (et !== undefined && conformsUnderBroadcast(ce, op, et, broadcast)) ||
          (isBroadcast && conformsUnderBroadcast(ce, op, type, broadcast))
      );
    return (
      elementTypes.some((et) => fits(et)) || (isBroadcast && fits(undefined))
    );
  }
  if (isFunction(value, 'Tuple')) {
    const arity = value.nops;
    return members.some((t) => {
      if (typeof t === 'string' || t.kind !== 'tuple') return admitsByType(t);
      if (t.elements.length !== arity) return false;
      return value.ops.every((op, i) =>
        conformsUnderBroadcast(ce, op, t.elements[i].type, broadcast)
      );
    });
  }
  if (isFunction(value, 'Set')) {
    return members.some((t) => {
      if (
        typeof t === 'string' ||
        (t.kind !== 'set' && t.kind !== 'collection')
      )
        return admitsByType(t);
      return value.ops.every((op) =>
        conformsUnderBroadcast(ce, op, t.elements, broadcast)
      );
    });
  }
  return members.some(admitsByType);
}

/**
 * `value` with each finite lazy collection, at any depth of a list or a set,
 * replaced with the `List` (for an indexed collection) or the `Set` (for a
 * set) of its elements, so that its type is exact: `map(x => x + 1, [1, 2])`
 * has the type `list<number>`, and its list `[2, 3]` has the type
 * `list<integer>`. A collection that is infinite, longer than
 * `ce.maxCollectionSize`, or of another kind is left as it is, and so is a
 * range that is an element (`nested`): its type `range` is exact, and a
 * protocol can name it (`type range is P`), which the type of its list does
 * not show. The caller tests a range at the top by both types.
 */
function listedForTypeTest(
  ce: ComputeEngine,
  value: Expression,
  nested = false
): Expression {
  if (!isFunction(value) || !value.isValid) return value;
  if (
    !value.isLazyCollection &&
    (isFunction(value, 'List') || isFunction(value, 'Set')) &&
    isLibraryOperator(value)
  ) {
    const ops = value.ops;
    const next = ops.map((op) => listedForTypeTest(ce, op, true));
    if (next.every((op, i) => op === ops[i])) return value;
    return libraryFunction<Expression>(ce, value.operator, next);
  }
  if (
    !value.isLazyCollection ||
    (nested && value.type.type === 'range') ||
    !isWalkableFiniteCollection(value)
  )
    return value;
  const isSet = !value.isIndexedCollection && producesSet(value);
  if (!isSet && !value.isIndexedCollection) return value;
  // A collection whose length has no known bound (a `Zip`) is not listed: it
  // can be long.
  const bound = listingCountUpperBound(value);
  if (bound === undefined || bound > ce.maxCollectionSize) return value;
  const head = isSet ? 'Set' : 'List';
  let elements: Expression;
  try {
    elements = libraryFunction<Expression>(ce, isSet ? 'SetFrom' : 'ListFrom', [
      value,
    ]).evaluate();
  } catch (e) {
    // A cancellation propagates; an enumeration failure leaves the test
    // undecided.
    throwIfCallerCancellation(e, ce._deadlineFrame);
    return value;
  }
  if (!isFunction(elements, head) || !isLibraryOperator(elements)) return value;
  return listedForTypeTest(ce, elements, nested);
}

/** The unrestricted dictionary family, matching the shape gate used by
 * `isDictionary` (`boxed-expression/utils.ts`). Absence-bearing entry values
 * still belong to the dictionary family. */
const DICTIONARY_SHAPE_TYPE = parseType('dictionary<any>')!;

/**
 * Is this operand a dictionary — the shape `Declare` reads as its trailing
 * attributes bag rather than as a value?
 *
 * The descriptor twin of `isDictionary` (`boxed-expression/utils.ts`), which
 * is a TYPE test, not a value-kind test: any operand whose type is below the
 * dictionary family top is one, a record type included.
 */
function isDictionaryOperand(d: OperandDescriptor): boolean {
  return isSubtype(d.type, DICTIONARY_SHAPE_TYPE);
}

/**
 * Is this operand one of the blackboard-bold ring constants as bound by the
 * standard library (the `Subscript` reading `ℤ_n = ℤ/nℤ`)?
 *
 * The expression-shape test compares the operand's own value definition with
 * the one the SYSTEM scope holds, so that a scope shadowing `Integers` with a
 * user collection keeps the ordinary indexing reading. A descriptor carries
 * the symbol's name but not its binding, so the test here is the name, the
 * constness the library constants have (`facts.closed`), and the set-shaped
 * type they declare. What that misses is a shadowing binding that is itself a
 * constant of set type; such a binding reads as the ring constant here where
 * the expression shape read it as a user collection.
 */
function isRingConstantOperand(d: OperandDescriptor | undefined): boolean {
  const s = d?.structureOf?.();
  // The binding-identity test `isRingConstant` makes on an expression: the
  // symbol must resolve to the library definition, so a scope that shadows
  // `Integers` keeps the ordinary reading.
  return (
    s?.kind === 'symbol' && RING_CONSTANTS.has(s.name) && s.system === true
  );
}

/**
 * The small non-negative integer an operand's handler-visible type carries,
 * or `null`. The bound mirrors `asSmallInteger`, the value reader of the
 * expression shape: a value outside it names no numeral base.
 */
function smallIntegerOperandValue(
  d: OperandDescriptor | undefined
): number | null {
  const v = d === undefined ? undefined : operandLiteralValue(d);
  if (v === undefined || !Number.isInteger(v)) return null;
  return v >= -SMALL_INTEGER && v <= SMALL_INTEGER ? v : null;
}

/**
 * Is this operand a symbol or a non-negative integer literal — the two
 * operand shapes that fold into a compound symbol name?
 *
 * The descriptor twin of `sym(x) ?? compoundIndexDigits(x)`. An exact integer
 * is read from its fraction, because a literal's type carries no value past
 * 2^53. A big decimal past 2^53 has neither, and the answer is `false`: its
 * exponent, which `asIndexInteger()` limits, is not in the descriptor.
 */
function isNameOrIndexOperand(d: OperandDescriptor | undefined): boolean {
  const s = d?.structureOf?.();
  if (s?.kind === 'symbol') return true;
  if (s?.kind !== 'number') return false;
  if (s.rational) return s.rational[1] === 1n && s.rational[0] >= 0n;
  const v = operandLiteralValue(d!);
  return v !== undefined && Number.isInteger(v) && v >= 0;
}

/**
 * The digits an integer subscript contributes to a compound symbol name, or
 * `undefined` for any other subscript. An integer of any size is accepted: an
 * index left in a `Subscript` call is read as a constant by the operators that
 * look for a variable by its name (`D`, `Integrate`). A negative integer is
 * not: `x_-2` is not a valid symbol name (the `-` is refused), so `x_{-2}`
 * stays the symbolic `Subscript(x, -2)`.
 */
function compoundIndexDigits(x: Expression): string | undefined {
  const n = asIndexInteger(x);
  return n === null || n < 0n ? undefined : n.toString();
}

/**
 * The name a symbol contributes to a compound symbol, as it is WRITTEN: the
 * canonical symbols `ExponentialE` and `ImaginaryUnit` are spelled `e` and
 * `i`, so that `e_{k+1}` with `k := 3` resolves to `e_4` — the symbol the
 * literal `e_4` canonicalizes to (its canonical handler keeps the raw base
 * name for exactly this reason) — and not to `ExponentialE_4`. Every other
 * symbol contributes its own name.
 */
function writtenSymbolName(
  expr: Parameters<typeof sym>[0]
): string | undefined {
  const name = sym(expr);
  if (name === 'ExponentialE') return 'e';
  if (name === 'ImaginaryUnit') return 'i';
  return name;
}

/**
 * The name of the base of a subscript, as it is written. The base `i` is the
 * canonical literal `Complex(0, 1)`, not a symbol, and it names a family of
 * symbols as `e` does: `i_3` is a symbol.
 */
function writtenBaseName(expr: Parameters<typeof sym>[0]): string | undefined {
  if (isNumber(expr) && expr.re === 0 && expr.im === 1) return 'i';
  return writtenSymbolName(expr);
}

/** Does this subscript operand fold into a compound symbol name: a string
 * literal that is not empty, a symbol, or a non-negative integer? */
function isCompoundSymbolPart(d: OperandDescriptor | undefined): boolean {
  const s = d?.structureOf?.();
  if (s?.kind === 'string') return s.text !== '';
  return isNameOrIndexOperand(d);
}

/**
 * The element type of a `Random` DOMAIN, which is the type of one draw from
 * it.
 *
 * The domain's own element type answers directly. It used to be narrowed to a
 * `finite_*` counterpart for `Interval` and `Range`, because those two
 * reported an element type that admitted ±∞: a bare numeric name was then the
 * ∞-ADMITTING tier. Since the finite-by-default flip a bare name is finite,
 * and both constructors report elements only — an infinite endpoint marks
 * unbounded extent and is never an element — so the element type is already
 * as narrow as the draw. Precision here is not just tidiness: an imprecise
 * element type pushes comparisons over a framed draw off the compile path.
 */
function randomElementType(domain: OperandDescriptor): Type {
  return collectionElementType(domain.type) ?? 'any';
}

/** `list<T^k>` from a domain's element type, or the unshaped `list<T>`.
 * A zero count stays unshaped: a `^0` dimension reduces to the unit type,
 * which would misdispatch the (valid) empty-list result.
 *
 * The element type is the SAME as `Random` gives a single draw
 * (`randomElementType`) — a `RandomChoice` cell is a `Random` draw, so
 * `RandomChoice(Interval(0,1), 3)` is `list<real^3>`.
 *
 * A STRING domain answers `string` instead (ruled 2026-09-22): the draws come
 * from the string's own characters, so the result is a string, exactly as
 * `Take("abc", 2)` is (`docs/STRING_ROADMAP.md`, "String preservation rule").
 * The string result carries NO length dimension, even for a literal count:
 * rejoining the drawn grapheme clusters can compose or split clusters, so the
 * character count of the result is not always `k`. */
function randomListType(
  domain: OperandDescriptor | undefined,
  kOp: OperandDescriptor | undefined
): Type {
  if (domain !== undefined && isSubtype(domain.type, 'string')) return 'string';
  // Built STRUCTURALLY, not by serializing the element type into a `list<…>`
  // string and reparsing it: the element type may name a user-declared type,
  // which a resolver-less `parseType()` cannot read back.
  const elt: Type = domain ? randomElementType(domain) : 'any';
  // The count comes from the literal's handler-visible type — the only value
  // channel a descriptor carries. A count that no machine number represents
  // (an exact rational, a bigint past the double range) and a symbolic count
  // both decline, and the result is then the unshaped `list<T>`.
  const litCount = kOp ? operandLiteralValue(kOp) : undefined;
  const count =
    litCount !== undefined && Number.isInteger(litCount) ? litCount : null;
  // The count is written as a dimension only when the elements may carry
  // one (`mayCarryDimensions`: elements that cannot be lists):
  // `RandomChoice([True, False], 3)` is a `list<boolean^3>`, and a list of
  // random rows is a plain list.
  if (
    count !== null &&
    count > 0 &&
    count <= MAX_RANDOM_ELEMENT_COUNT &&
    mayCarryDimensions(elt)
  )
    return { kind: 'list', elements: elt, dimensions: [count] };
  return { kind: 'list', elements: elt };
}

/**
 * The value an assignment STATEMENT (`Assign`, `Declare` with an initial
 * value) stores for `value`, the evaluated right-hand side (user decision
 * 2026-09-30).
 *
 * A lazy collection (`Filter`, `Map`, `Scan`, `TakeWhile`, a comprehension)
 * evaluates to itself, and keeps by NAME each variable it reads. Stored as it
 * is, it is a live view: after `let ys = filter(xs, p)`, a later `xs = [7, 8]`
 * changed `ys`; `xs = filter(xs, p)` made `xs` read itself, so every later
 * read was the same unevaluated expression (`xs = [f(c) for c in xs]`
 * overflowed the stack); and a predicate written in a loop kept the loop
 * variable by name after the loop had ended. An assignment is a statement
 * of a sequential program: it stores what the right-hand side is worth NOW.
 * So a lazy collection that is FINITE and reads a variable is replaced by
 * the list (or the set) of its elements, computed with the values the
 * variables hold at this statement. This is also what compiled code does,
 * where a filter is an array. A callback with an effect therefore runs for
 * every element at the assignment, once, and not at each later read.
 *
 * A lazy collection that reads no variable (a range, a `Map` over a range)
 * is left as it is: nothing can change under it, and listing a range of a
 * million elements would cost memory for no gain. One that has an effect
 * (`hasListingEffect()`: its function assigns a variable outside itself,
 * prints or draws a random number, also through a named function) is
 * listed as one that reads a variable is, so that the effect happens once,
 * at the statement, and not again at each read (CE-3190).
 *
 * A lazy collection that reads a variable but is not listed stays lazy, with
 * the values of its variables: an operand that is a variable is replaced
 * with the value it holds now (`withOperandValues`), and so is each variable
 * that a callback reads (`viewOverSavedValues`, CE-3184). With `k = 3`,
 * `let big = filter(1..oo, c => c > k)`, then `k = 10`, `first(big)` is `4`;
 * `xs = filter(xs, c => c > k)` filters the collection that `xs` held before
 * the statement. These collections are:
 *
 * - a collection whose source has more than `ce.maxCollectionSize`
 *   elements, when the saved values decide every element (`complete`): a
 *   filter of a billion numbers answers its first element at once. When they
 *   do not (the callback reads an array), it is listed;
 * - a collection that is not known to be finite;
 * - a lazy collection that is neither indexed (a list) nor typed as a set,
 *   such as a `Filter` over a dictionary, when it has no effect. A view of a
 *   dictionary or a record that has an effect is replaced by the dictionary
 *   of its entries;
 * - a collection whose elements could not be listed: the enumeration threw
 *   (a predicate that does not answer a boolean) or did not answer a list, a
 *   set or a dictionary. The failure is reported when the collection is
 *   read, as before.
 *
 * A lazy collection that is an element of a list, tuple or set literal
 * (`let r = [Map(h, xs)]`), a value of a dictionary
 * (`let r = {a: Map(h, xs)}`), or an operand of a tagged value of a nominal
 * type (`let r = row(Map(h, xs))` with `type row = tuple<list>`), is
 * replaced in the same way, at every depth of nested literals and tagged
 * values. Without this, `h = g` after the statement
 * changed `r[1]`, while the compiled code and the same list written with
 * calls (`[[h(1), h(2)]]`) keep the values computed with the first `h`.
 * The list that a lazy collection is replaced with is walked in the same
 * way: each element of `g = map(i => map(j => 1 - g[i][j], …), …)` is a
 * lazy `Map` that reads `g`, and stored as it is, it would read the new
 * value of `g`, that is, itself.
 * The evaluation of the literal itself already lists each finite lazy
 * element, within a budget of `ce.maxCollectionSize` elements
 * (`listedLiteralElements()` in `boxed-expression/listed-element.ts`), so most literals
 * arrive here with no lazy element. This function still lists an element
 * that the literal kept lazy because it is above that budget, when the
 * element reads a variable.
 *
 * The walk visits each distinct object of the value once. A node that is one
 * object in several operands (after `a1 := (a0, a0)`, the two operands of
 * `a1` are one list) is walked once, so the cost is linear in the number of
 * distinct nodes, not in the number of paths to them. A lazy collection that
 * is one object in several operands is listed once per assignment, and its
 * callback runs once for each element. Different objects are listed
 * separately, also when they are structurally equal. The evaluation of the
 * right-hand side makes a new object for each occurrence of a lazy
 * collection: in `r := (p, p)`, with `p` a view of 3 elements that the
 * literal keeps lazy, the two operands are two objects, and the callback
 * runs 6 times, as for `r := (p, q)` with `q` an equal view.
 *
 * A store to a field or to a cell applies it to the value, and so do the
 * constructor of an object type, to each field, and `ArrayFrom`, to each
 * cell (`storedValue()`, CE-3485), and lists what stays lazy
 * (`storedPart()`): an object or an array is shared, not copied, so the walk
 * of an assignment does not enter it.
 *
 * The host function `ce.assign()` is not changed: a host that defines one
 * name from another with an expression wants the live view.
 *
 * A variable of the run (a parameter of a call, a local of a block being
 * run) that the stored value still names is read when the value is stored
 * (`snapshotRunVariables`): a plain value is copied at the assignment.
 *
 * `target` is the operand that names the variables that the statement writes,
 * a symbol or a tuple pattern: in a collection that stays lazy, a read of one
 * that has no value yet is an error, as in one that is listed
 * (`viewOverSavedValues`). A target that has no definition is declared when
 * a lazy collection of the value reads it (`declareReadTargets()`): its read
 * is then a symbol with no value. The declaration stays when the statement
 * then fails (a tuple pattern of another length), as a later read of the
 * name declares it too.
 *
 * With `isDeclaration`, the statement declares `target` in the current scope.
 * `listElements` gives the variable of each leaf of a tuple pattern that is an
 * element of a list variable. With `isComputedFromVariable`, `value` counts as
 * a collection that reads a variable, also when it no longer names one
 * (`isSumOfVariable()`).
 *
 * `code` is the right-hand side as written. The names of a part of it that was not
 * evaluated (a branch of an undecided `If`) are the ones of the code that runs
 * (`snapshotRunVariables()`).
 */
function assignedValue(
  ce: ComputeEngine,
  value: Expression,
  target?: Expression,
  {
    isDeclaration = false,
    listElements,
    isComputedFromVariable = false,
    code,
  }: {
    isDeclaration?: boolean;
    listElements?: ReadonlyMap<Expression, string>;
    isComputedFromVariable?: boolean;
    code?: Expression;
  } = {}
): Expression {
  // Only a value that holds a lazy collection uses the targets.
  const targets: AssignTargets = {
    uninitialized: new Set(),
    undeclared: new Set(),
  };
  const names = isFunction(target, 'Tuple')
    ? tuplePatternNames(target)
    : [sym(target)];
  const stored = (held: Expression): Expression =>
    snapshotRunVariables(
      ce,
      listedAssignedValue(ce, held, {
        uninitialized: new Set(),
        undeclared: new Set(),
      }),
      undefined,
      code
    );
  value = assignedToCallVariable(ce, value, names, stored);
  if (!isDeclaration)
    value = storedOutsideCalls(ce, value, target, listElements, stored);
  if (isFunction(value) || isDictionaryNode(value)) {
    for (const name of names) {
      if (name === undefined) continue;
      const binding = ce.lookupDefinition(name);
      if (binding === undefined) targets.undeclared.add(name);
      else if (isValueDef(binding) && isValuelessTarget(binding.value))
        targets.uninitialized.add(binding.value);
    }
  }
  if (isComputedFromVariable) targets.computed = value;
  return snapshotRunVariables(
    ce,
    listedAssignedValue(ce, value, targets),
    undefined,
    code
  );
}

/** Whether `value`, the right-hand side of a store that is not evaluated yet,
 * is the sum of an update (`t += r * 2`) whose increment is a lazy collection
 * that reads a variable. Read before the evaluation of the sum, which can
 * replace the variable with its value. */
function isSumOfVariable(ce: ComputeEngine, value: Expression): boolean {
  const increment = lazyIncrementOf(value);
  return increment !== undefined && readsVariable(ce, increment, new Set());
}

/** The variables that an assignment writes, as `assignedValue()` reads them
 * in a lazy collection of the value. */
type AssignTargets = {
  /** The variables that the assignment gives their first value. */
  uninitialized: Set<BoxedValueDefinition>;
  /** The names that have no definition yet: `ce.assign()` declares them when
   * it stores the value. */
  undeclared: Set<string>;
  /** The collection that was computed from a variable that it no longer
   * names. */
  computed?: Expression;
  /** The name of the function that a declaration is replacing: only the
   * collections that call it are listed (`listCollectionsOfReplacedFunction()`). */
  replaced?: string;
  /** With `replaced`: list nothing, and only save the operands
   * (`withOperandValues()`). */
  keepsLazy?: boolean;
};

/** The steps (`ce.withStepBudget()`) that the elements of the collections
 * listed for one replaced function can cost, in total. The earlier function
 * can have no end, and its new definition is then the repair. A list of 10,000
 * elements of a short function costs about 100 steps. */
const REPLACED_FUNCTION_STEPS = 1000;

/** The steps that each collection can cost when the others have used
 * `REPLACED_FUNCTION_STEPS`: one collection with no end does not decide what
 * the short ones hold. */
const REPLACED_FUNCTION_MIN_STEPS = 100;

/**
 * List the lazy collections that the variables of the program scope `scope`
 * hold and that call the function `name`, directly or through another
 * function, before a declaration, an assignment (`f = x => …`) or a new
 * definition replaces it. Such a collection was stored lazy, because a program
 * cannot define a function twice (`readsVariable()`), but a later program of
 * the session can, and an assignment can replace it. An assignment stores what
 * its value is worth at the statement: after `let ys = [f(x) for x in 1..3]`,
 * a new `f` does not change `ys`.
 *
 * A collection that is infinite, or whose source has more than
 * `ce.maxCollectionSize` elements, stays lazy, and so does one with an element
 * that reaches the recursion limit, or whose elements cost more than
 * `REPLACED_FUNCTION_STEPS` or the time limit: it does not stop the
 * replacement. A bare callback (`map(f, 1..oo)`) of such a collection keeps the
 * earlier function.
 *
 * Returns `value`, the value that an assignment is about to write, with its
 * collections listed in the same way.
 */
function listCollectionsOfReplacedFunction(
  ce: ComputeEngine,
  scope: Scope,
  name: string,
  value: Expression = ce.Nothing
): Expression {
  const replacing = scope.bindings.get(name);
  if (replacing === undefined) return value;
  // The scope still holds the function: an assignment or a `function`
  // statement writes its new definition in the same record.
  if (isOperatorDef(replacing))
    return isLibraryDefinition(ce, name, replacing)
      ? value
      : listCollectionsThatCall(ce, scope, name, value);
  beforeFunctionIsReplaced(replacing, () => {
    value = listCollectionsThatCall(ce, scope, name, value);
  });
  return value;
}

/**
 * `listCollectionsOfReplacedFunction()` for a `function` statement of the
 * current scope, before it installs the clause `literal`: the clause replaces
 * one of an earlier program, or is added to those of an earlier program.
 *
 * A statement is installed more than once, first when it is canonicalized,
 * before any statement of its program runs. When its clause is already
 * installed, the function does not change and nothing is listed. The static
 * check of a program installs in a scope of its own, and replaces nothing.
 */
function listCollectionsBeforeClause(
  ce: ComputeEngine,
  name: string,
  literal: Expression,
  origin: DeclarationOrigin | undefined
): void {
  if (ce._staticTypeCheckDepth > 0) return;
  const scope = ce.context.lexicalScope;
  const def = scope.bindings.get(name);
  if (def === undefined) return;
  // A `let f: …` of the same program can have replaced the function already:
  // the name then has no clause.
  const clauses = !isOperatorDef(def)
    ? []
    : (multiClauseState(def)?.clauses ?? [
        {
          literal: def.operator._lambdaLiteral,
          origin: singleClauseOrigin(def),
        },
      ]);
  const isInstalled = clauses.some((clause) =>
    origin !== undefined && clause.origin !== undefined
      ? isSameStatementReRegistration(clause.origin, origin)
      : clause.literal?.isSame(literal) === true
  );
  if (!isInstalled) listCollectionsOfReplacedFunction(ce, scope, name);
}

/** `listCollectionsOfReplacedFunction()` for an assignment of `value` to
 * `name`, after the value is computed (which can store a collection) and before
 * the write. The assignment can replace a function, as can the first value of a
 * variable that a `let f` with no value declared. */
function listCollectionsBeforeAssignment(
  ce: ComputeEngine,
  name: string,
  value: Expression
): Expression {
  let scope: Scope | null = ce.context.lexicalScope;
  while (scope && !scope.bindings.has(name)) scope = scope.parent;
  if (!scope) return value;
  return listCollectionsOfReplacedFunction(ce, scope, name, value);
}

/** The walk of `listCollectionsOfReplacedFunction()`. */
function listCollectionsThatCall(
  ce: ComputeEngine,
  scope: Scope,
  name: string,
  value: Expression
): Expression {
  const targets: AssignTargets = {
    uninitialized: new Set(),
    undeclared: new Set(),
    replaced: name,
  };
  const memo = new Map<Expression, Expression>();
  let steps = REPLACED_FUNCTION_STEPS;
  const preserved = (stored: Expression): Expression => {
    steps = Math.max(steps, REPLACED_FUNCTION_MIN_STEPS);
    try {
      return ce.withStepBudget({ steps }, () => {
        try {
          return listedAssignedValue(ce, stored, targets, memo);
        } finally {
          steps = Math.max(0, ce.stepsLeft ?? 0);
        }
      });
    } catch (e) {
      // A budget of the caller that ends here does not stop the replacement
      // either: the next check of the evaluation throws for it. Otherwise a
      // function with no end could not be replaced under a time limit, at
      // any later try.
      if (
        (e as { cause?: unknown }).cause !== 'recursion-depth-exceeded' &&
        !isTimeoutCancellation(e)
      )
        throw e;
      return listedAssignedValue(ce, stored, { ...targets, keepsLazy: true });
    }
  };
  const preserve = (def: BoxedValueDefinition, stored: Expression): void => {
    const listed = preserved(stored);
    if (listed !== stored) replaceStoredValue(def, listed);
  };
  // A variable that the same program declares again has no value yet: the
  // initializers and the elements read the one before it (`let ys = ys[1]`).
  // The scope holds that one while the elements are computed, so that the
  // body of a function that reads the name finds it.
  const redeclared = new Map<string, BoxedDefinition>();
  for (const [id, binding] of scope.bindings) {
    const earlier = definitionBeforeValue(ce, binding);
    if (earlier !== undefined) redeclared.set(id, binding);
  }
  for (const [id, binding] of redeclared)
    scope.bindings.set(id, definitionBeforeValue(ce, binding)!);
  try {
    // A closure of the new value can keep a collection too.
    const roots: Expression[] = [value];
    // The callbacks are looked up from the scope of the program: a parameter
    // of a running call can have the name of one.
    ce._inScope(scope, () => {
      for (const held of [...scope.bindings.values()]) {
        if (!isValueDef(held) || !held.value._programVariable) continue;
        const def = held.value;
        const stored = def.storedValue;
        if (stored === undefined) continue;
        roots.push(stored);
        preserve(def, stored);
      }
    });
    // The locals of the calls that run now: a body can assign the function.
    const running = ce.contextStack.map((frame) => frame.lexicalScope);
    visitStoredActivations(ce, running, roots, preserve);
    return preserved(value);
  } finally {
    for (const [id, binding] of redeclared) scope.bindings.set(id, binding);
  }
}

/**
 * The definitions that the name `name` of the node `e` (a symbol, or a call)
 * can have now. A parameter, a loop variable or a local has the one of its own
 * activation, and none outside it: `g` in `map(g => g + 1, xs)` is not a
 * function `g` of the program. Another name has the definition that it was
 * boxed with, also when a parameter of a running call hides it, and the one
 * that the current scope gives.
 */
function definitionsOfOccurrence(
  ce: ComputeEngine,
  e: Expression,
  name: string
): BoxedDefinition[] {
  const value = e.valueDefinition;
  if (value !== undefined && readsActivationHalf(value)) {
    const local = bindingInContext(ce, name, value);
    return local === undefined ? [] : [local];
  }
  const operator = e.operatorDefinition;
  const own =
    value !== undefined
      ? { value }
      : operator !== undefined
        ? { operator }
        : undefined;
  return [
    callableBindingInContext(ce, name, own, e),
    ce.lookupDefinition(name),
  ].filter((def) => def !== undefined);
}

/** Whether the lazy collection `value` names the function `name`, itself or in
 * the body of a user function that it names, at any depth. */
function reachesName(
  ce: ComputeEngine,
  value: Expression,
  name: string
): boolean {
  const seen = new Set<unknown>();
  const stack: Expression[] = [value];
  while (stack.length > 0) {
    const e = stack.pop()!;
    if (isDictionaryNode(e)) {
      stack.push(...e.values);
      continue;
    }
    const id = isSymbol(e) ? e.symbol : isFunction(e) ? e.operator : undefined;
    if (id === undefined || seen.has(e)) continue;
    seen.add(e);
    if (isFunction(e, 'Function')) {
      // The parameters are names of the literal. A default value can read a
      // function.
      stack.push(e.op1);
      for (const p of e.ops.slice(1)) {
        const value = optionalParameterDefault(p);
        if (value !== undefined) stack.push(value);
      }
      continue;
    }
    // An operand that is a number or a string names nothing.
    if (isFunction(e))
      for (const op of e.ops)
        if (isSymbol(op) || isFunction(op) || isDictionaryNode(op))
          stack.push(op);
    for (const found of definitionsOfOccurrence(ce, e, id)) {
      if (id === name) return true;
      const def = definitionBeforeValue(ce, found) ?? found;
      const half = isValueDef(def) ? def.value : def.operator;
      if (seen.has(half)) continue;
      seen.add(half);
      const clauses = multiClauseState(def)?.clauses.map((c) => c.literal);
      const bodies = clauses ?? [
        isValueDef(def) ? def.value.storedValue : def.operator._lambdaLiteral,
      ];
      for (const body of bodies)
        if (isFunction(body, 'Function')) stack.push(body);
    }
  }
  return false;
}

/**
 * Declare each name of `targets.undeclared` that the lazy collection `value`
 * reads, as `ce.assign()` declares it, and add it to
 * `targets.uninitialized`. Without a definition, the read of `v` in
 * `v := Map(x ↦ x + v, 1..oo)` is not seen as the read of a variable: the
 * collection is stored as it is, and its callback then reads the collection
 * itself, with no end (CE-3509). With it, a finite collection is listed with
 * `v` as a symbol with no value, and the view of an infinite one reads a
 * symbol `v` that never has a value (`viewOverSavedValues()`): both give
 * `v + 1` as the first element, as `v := [x + v for x in 1..3]` written as a
 * list does.
 */
function declareReadTargets(
  ce: ComputeEngine,
  value: Expression,
  targets: AssignTargets
): void {
  for (const name of targets.undeclared) {
    if (!value.has(name)) continue;
    targets.undeclared.delete(name);
    if (ce.lookupDefinition(name) === undefined)
      ce._declareSymbolValue(name, { type: 'unknown', inferred: true });
    const binding = ce.lookupDefinition(name);
    if (isValueDef(binding) && isValuelessTarget(binding.value))
      targets.uninitialized.add(binding.value);
  }
}

/** Whether a read of the variable `def`, which an assignment writes, has no
 * value now: an error (`isUninitialized()`), or a variable with no value,
 * such as one that a host declares with no value (CE-3509). */
function isValuelessTarget(def: BoxedValueDefinition): boolean {
  return isUninitialized(def) || (!def.isConstant && def.value === undefined);
}

/**
 * The value that a store to a field of an object or to a cell of an array
 * keeps for `value`: the value of an assignment (`assignedValue()`), with a
 * finite lazy collection replaced by the list of its elements, as an element
 * of a list literal is (`listedStoredValues()`). A variable keeps such a
 * collection when it reads no variable, but a field or a cell is a part of a
 * value: left as a view, it would print as its call. The constructor of an
 * object and `ArrayFrom` list their parts together, within one budget.
 */
function storedPart(
  ce: ComputeEngine,
  value: Expression,
  code: Expression,
  isComputedFromVariable = false
): Expression {
  const stored = assignedValue(ce, value, undefined, {
    isComputedFromVariable,
    code,
  });
  return listedStoredValues(ce, [stored], false)[0];
}

// The constructor of an object type and `ArrayFrom` store each field and
// each cell as a store to a field or a cell does (CE-3485).
setStoredValueHook((ce, value, code) =>
  assignedValue(ce as ComputeEngine, value, undefined, { code })
);

/** Whether a read of the variable `def` is the error
 * `read-before-initialization` now. */
function isUninitialized(def: BoxedValueDefinition): boolean {
  return def._requiresInitialization === true && def.storedValue === undefined;
}

// Close over reads in the deferred replacement and predicate while their
// frame is live. The prepared pattern is already syntax. The operands are raw,
// so a name in them has no definition and reads the innermost binding.
function constructedRule(
  ce: ComputeEngine,
  pattern: Expression,
  ops: readonly Expression[]
): Expression {
  const rule = markConstructedRule(ce._fn('Rule', [pattern, ...ops.slice(1)]));
  return snapshotRunVariables(ce, rule, undefined, rule);
}

/** `assignedValue` without the copy of the variables of the run: the lazy
 * collections that read a variable listed.
 *
 * `memo` maps each node already visited to its result. A value can share a
 * node in several operands (`a1 := (a0, a0)`, `a2 := (a1, a1)`, ...): without
 * the memo, the walk visits a shared node once for each path to it, and the
 * cost doubles with each level of sharing. With the memo, each distinct node
 * is visited once, so a shared lazy element is also listed once, and every
 * operand that holds it gets the same list. */
function listedAssignedValue(
  ce: ComputeEngine,
  value: Expression,
  targets: AssignTargets,
  memo: Map<Expression, Expression> = new Map()
): Expression {
  // Only a node that the walk can change has a memo entry: a literal (a list,
  // a tuple, a set, a dictionary) or a tagged value that the walk enters, or
  // a valid lazy collection. Every other node (a number, a symbol, a string)
  // is returned as it is, so a large plain list does not fill the memo with
  // its elements.
  if (
    !isWalkedLiteral(value) &&
    !isWalkedDictionary(value) &&
    !(value.isValid && value.isLazyCollection)
  )
    return value;
  const hit = memo.get(value);
  if (hit !== undefined) return hit;
  const result = listedAssignedValueUncached(ce, value, targets, memo);
  memo.set(value, result);
  return result;
}

/** Whether `listedAssignedValue` walks the operands of `value`: a valid
 * `List`, `Tuple` or `Set` literal that is not lazy (a set-builder is) and
 * has no numeric store, or a tagged value of a nominal type (`tf([1], [2])`
 * with `type tf = tuple<…>`). A literal or a tagged value that holds only
 * data (`_isValueData()`, an answer that the node keeps) has no lazy part and
 * is not walked: a program that grows a tree of such values, or appends to a
 * list of tuples (CE-3494), assigns it at each step. */
function isWalkedLiteral(
  value: Expression
): value is Expression & FunctionInterface {
  if (!isFunction(value) || !value.isValid || value.isLazyCollection)
    return false;
  if (
    value.operator === 'List' ||
    value.operator === 'Tuple' ||
    value.operator === 'Set'
  )
    return value._numericStore === undefined && !value._isValueData();
  return isTagConstructor(value.operatorDefinition) && !value._isValueData();
}

/** Whether `listedAssignedValue` walks the values of `value`: a valid
 * dictionary. A dictionary is not a function node, so `isWalkedLiteral()` is
 * false for it. */
function isWalkedDictionary(
  value: Expression
): value is Expression & DictionaryInterface {
  return isDictionaryNode(value) && value.isValid;
}

function listedAssignedValueUncached(
  ce: ComputeEngine,
  value: Expression,
  targets: AssignTargets,
  memo: Map<Expression, Expression>
): Expression {
  const listed = (e: Expression): Expression =>
    listedAssignedValue(ce, e, targets, memo);
  if (isWalkedLiteral(value)) {
    const ops = value.ops;
    const next = ops.map(listed);
    if (next.every((op, i) => op === ops[i])) return value;
    // The scope of the statement can declare another operator under the name
    // of the constructor of a tagged value.
    return withCallableBinding(value, () => ce.function(value.operator, next));
  }
  if (isWalkedDictionary(value)) {
    const values = value.values;
    const next = values.map(listed);
    if (next.every((v, i) => v === values[i])) return value;
    return ce.function(
      'Dictionary',
      value.keys.map((key, i) =>
        ce._fn('KeyValuePair', [ce.string(key), next[i]])
      )
    );
  }
  if (!value.isValid || !value.isLazyCollection) return value;
  declareReadTargets(ce, value, targets);
  const { uninitialized } = targets;
  // A collection that has an effect is listed too, so that the effect
  // happens once, here, and not again at each read (CE-3190).
  if (targets.replaced !== undefined) {
    if (!reachesName(ce, value, targets.replaced)) return value;
    if (
      targets.keepsLazy === true ||
      !isWalkableFiniteCollection(value) ||
      (listingCountUpperBound(value) ?? 0) > ce.maxCollectionSize
    )
      return withOperandValues(ce, value, undefined, targets.replaced);
  } else if (
    value !== targets.computed &&
    !readsVariable(ce, value, uninitialized) &&
    !hasListingEffect(value)
  )
    return value;
  // A collection that stays lazy holds the values of its variable operands
  // and of the variables that its functions read.
  let saved: SavedView | undefined;
  const save = (): SavedView =>
    (saved ??= viewOverSavedValues(
      ce,
      withOperandValues(ce, value),
      uninitialized
    ));
  const kept = () => save().view;
  if (!isWalkableFiniteCollection(value)) return kept();
  // The kind of the stored value: a list for an indexed collection, read
  // from the VALUE (the type of a `Filter` over a local whose type was
  // inferred `collection<any>` does not say `list`), a set for a value that
  // is a set (`producesSet()`: its type says so, or its type leaves the kind
  // open and its source holds a set, as `Filter(d, p)` with `d` declared
  // `any` and holding `Set(1, 6)`), and a dictionary for a view of a
  // dictionary that has an effect or that calls a function being replaced.
  // Anything else is left lazy.
  const isSet = !value.isIndexedCollection && producesSet(value);
  const isKeyed =
    !isSet &&
    !value.isIndexedCollection &&
    (targets.replaced !== undefined || hasListingEffect(value)) &&
    producesKeyed(value);
  if (!isSet && !isKeyed && !value.isIndexedCollection) return kept();
  // A long collection stays lazy when the saved values decide its elements.
  // The bound reads the length of the source and runs no function.
  if (
    (listingCountUpperBound(value) ?? 0) > ce.maxCollectionSize &&
    !hasListingEffect(value) &&
    save().complete
  )
    return kept();
  try {
    const elements = ce
      .function(isKeyed ? 'DictionaryFrom' : isSet ? 'SetFrom' : 'ListFrom', [
        value,
      ])
      .evaluate();
    const isListed = isKeyed
      ? isDictionaryNode(elements)
      : isFunction(elements, isSet ? 'Set' : 'List');
    if (!isListed) return kept();
    // An element of the list can itself be a lazy collection that reads a
    // variable (the rows of a grid built with nested `Map`s).
    return listed(elements);
  } catch (e) {
    // A cancellation (an abort, an iteration limit, the deadline of a
    // caller) is not an enumeration failure: it propagates, and the
    // assignment does not happen.
    throwIfCallerCancellation(e, ce._deadlineFrame);
    return kept();
  }
}

/**
 * The lazy collection `e` with each operand that is a variable replaced with
 * the value it holds now, as the arguments of a call are: the source of a
 * `Filter`, the function value of a `Map` callback held by a variable. An
 * operand that is itself a lazy collection gets the same replacement. A name
 * that the scope of `e` binds (the index of a comprehension) is not an
 * operand value, nor is a variable of a set-builder, in `e` or in the
 * collections below it (`withSetBuilderNames()`): `let s = Set(k,
 * Condition(k > 0))` stores the set-builder, with a variable `k` that has a
 * value. A constant or a user function defined with `function` is not a
 * variable. A function that a `let` gives a name is (`readsVariable`): its
 * value is its literal. The value of `replaced`, a function that gets a new
 * definition, is its literal too: the new definition is written in the record
 * that its name is bound to. The rebuilt collection keeps the activation of
 * `e`.
 */
function withOperandValues(
  ce: ComputeEngine,
  e: Expression,
  bound?: ReadonlySet<string>,
  replaced?: string
): Expression {
  if (!isFunction(e) || !e.isLazyCollection) return e;
  bound = withSetBuilderNames(e, bound);
  const ops = e.ops.map((op) => {
    if (isFunction(op)) return withOperandValues(ce, op, bound, replaced);
    if (
      !isSymbol(op) ||
      bound?.has(op.symbol) === true ||
      e.localScope?.bindings.has(op.symbol)
    )
      return op;
    // The function that the name holds now, also while a declaration
    // replaces it.
    if (op.operatorDefinition !== undefined)
      return (
        letFunctionLiteral(ce, op.symbol) ??
        (op.symbol === replaced
          ? op.operatorDefinition._lambdaLiteral
          : undefined) ??
        // A function with several clauses has no literal: the value of its
        // name keeps its definition.
        op.evaluate()
      );
    // A free name (boxed before its declaration) reads the binding it has
    // now.
    let def = op.valueDefinition;
    if (def === undefined) {
      const binding = ce.lookupDefinition(op.symbol);
      if (binding !== undefined && isValueDef(binding)) def = binding.value;
    }
    if (def === undefined) return letFunctionLiteral(ce, op.symbol) ?? op;
    if (def.isConstant) return op;
    const value = op.evaluate();
    return value.isValid ? value : op;
  });
  if (ops.every((op, i) => op === e.ops[i])) return e;
  const rebuilt = ce._fn(e.operator, ops, { scope: e.localScope });
  shareLazyViewRecord(e, rebuilt);
  return rebuilt;
}

/** The function literal that a `let` gives the name `name` when the name is
 * bound to it (an operator definition that the statement made), or
 * `undefined`. */
function letFunctionLiteral(
  ce: ComputeEngine,
  name: string
): Expression | undefined {
  const binding = ce.lookupDefinition(name);
  if (
    binding === undefined ||
    !('operator' in binding) ||
    (binding as { _declaredByStatement?: boolean })._declaredByStatement !==
      true
  )
    return undefined;
  return binding.operator._lambdaLiteral;
}

/**
 * Whether `expr` reads a VARIABLE: a name with a value definition that is
 * not a constant (a `let`, a parameter of the function being applied, a loop
 * variable, a function held as a value), or a function that a `let` declares
 * (`_declaredByStatement`), as an operand or as the head of a call
 * (`c => f(c)` with `f` a variable). A library operator and a constant do
 * not count.
 *
 * A user function defined with `function` does not count either. A program
 * cannot define it twice (the second definition is a `function-redefinition`
 * error). A later program or an assignment can replace it, at which point
 * `listCollectionsOfReplacedFunction()` saves the elements. Counting it here would
 * list every lazy collection whose callback is a user function, also over a
 * literal source: the callback then runs for every element at the
 * assignment, where the documented contract is that it runs only for the
 * elements a consumer reads (`test/compute-engine/collections/lazy-callback-count.test.ts`).
 * A callback with an effect is the exception: `listedAssignedValue` lists
 * its collection by `hasListingEffect()` (CE-3190).
 *
 * A collection that keeps the activation of a call or a block
 * (`keepsActivation()`) reads a variable too, also when its name is not
 * visible at the assignment: the value of `f(3)` with
 * `function f(m) { filter(1..9, k => k > m) }` reads the parameter `m`.
 *
 * A parameter of a function literal INSIDE `expr` (`c` in `c => c > k`) has
 * no definition in this scope, unless a variable of the same name exists:
 * the answer is then `true` although the literal reads its own parameter,
 * and the caller lists a collection that did not need it, which is harmless.
 *
 * The names are read from `namesIn()`, which keeps the names of each function
 * node: a loop that writes the elements of a long list (`xs[k] = v`) stores a
 * view over the view of the turn before at each turn, and a walk of the
 * whole value at each turn costs the length of the list.
 */
function readsVariable(
  ce: ComputeEngine,
  expr: Expression,
  uninitialized: ReadonlySet<BoxedValueDefinition>
): boolean {
  const isVariable = (name: string): boolean => {
    const def = ce.lookupDefinition(name);
    if (def === undefined) return false;
    // The constant that the statement initializes has no value yet:
    // `const v = map(x => x + v, 1..3)`.
    if (isValueDef(def))
      return !def.value.isConstant || uninitialized.has(def.value);
    return (
      (def as { _declaredByStatement?: boolean })._declaredByStatement === true
    );
  };
  if (isSymbol(expr)) return isVariable(expr.symbol);
  if (!isFunction(expr)) return false;
  for (const name of namesIn(expr)) if (isVariable(name)) return true;
  return keepsActivation(expr);
}

/** The collections for which `keepsActivation()` is true. A `false` is not
 * kept: a held view takes its activation when its call ends
 * (`adoptLazyView()`), which can be after a first read. */
const KEEPS_ACTIVATION = new WeakSet<Expression>();

/**
 * Whether the lazy collection `expr`, or a lazy collection that is an
 * operand of it at any depth, keeps the activation it was made in
 * (`lazyViewActivationOf()`): it reads a parameter, a binder variable or a
 * local of a call or a block, which the scope of the assignment does not
 * see when the collection is the value of a call (`let r = f(3)` with
 * `function f(m) { filter(1..9, k => k > m) }`).
 *
 * `seen` holds the collections of this walk: an operand that several
 * collections share is read once.
 */
function keepsActivation(
  expr: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (!isFunction(expr) || !expr.isLazyCollection) return false;
  if (KEEPS_ACTIVATION.has(expr)) return true;
  if (seen.has(expr)) return false;
  seen.add(expr);
  const result =
    lazyViewActivationOf(expr) !== undefined ||
    expr.ops.some((op) => keepsActivation(op, seen));
  if (result) KEEPS_ACTIVATION.add(expr);
  return result;
}

/** The result of `namesIn()` for each function node it has read. A node and
 * its operands do not change, so an entry stays correct. */
const NAMES_IN = new WeakMap<Expression, ReadonlySet<string>>();

const NO_NAMES: ReadonlySet<string> = new Set();

/** For an operator name, the set that holds this name only. */
const OPERATOR_NAME_ONLY = new Map<string, ReadonlySet<string>>();

/**
 * The names that the function node `expr` holds, at any depth: each symbol
 * and the operator of each function node. The set is kept (`NAMES_IN`). A node
 * whose names are all in the set of one operand shares that set, so a chain
 * of views over a long list costs one set, and each new view of the chain
 * costs its own operands only.
 */
function namesIn(expr: Expression): ReadonlySet<string> {
  if (!isFunction(expr)) return NO_NAMES;
  const known = NAMES_IN.get(expr);
  if (known !== undefined) return known;
  // The largest set of an operand, and the names that are not in it.
  let largest = NO_NAMES;
  const own: string[] = [expr.operator];
  const parts: ReadonlySet<string>[] = [];
  const addNames = (op: Expression): void => {
    if (isSymbol(op)) own.push(op.symbol);
    else if (isDictionaryNode(op)) op.values.forEach(addNames);
    else if (isFunction(op)) {
      const names = namesIn(op);
      if (names.size > largest.size) largest = names;
      parts.push(names);
    }
  };
  // The value of a `Declare` statement is in a dictionary.
  for (const op of expr.ops) {
    addNames(op);
  }
  let result: Set<string> | undefined;
  const add = (name: string): void => {
    if (result === undefined && largest.has(name)) return;
    result ??= new Set(largest);
    result.add(name);
  };
  for (const name of own) add(name);
  for (const part of parts)
    if (part !== largest) for (const name of part) add(name);
  let names: ReadonlySet<string> = result ?? largest;
  // A node whose only name is its operator (`Tuple(1, 2)`, a row of a
  // matrix) shares one set with the other nodes of that operator.
  if (names.size === 1 && names !== largest) {
    const shared = OPERATOR_NAME_ONLY.get(expr.operator);
    if (shared === undefined) OPERATOR_NAME_ONLY.set(expr.operator, names);
    else names = shared;
  }
  NAMES_IN.set(expr, names);
  return names;
}

/**
 * Type the variable `name`, which a statement gives a function literal, as a
 * function before the literal is canonicalized, declaring it when no scope
 * does. A self-reference in the body (`f(n) = n * f(n-1)`) then resolves to
 * this variable, and a later `2f(x)` parses as a product with a call. Used by
 * `Assign` and by `Declare`, so that a local declared with a function literal
 * is typed as a variable that is assigned the same literal.
 *
 * A recorded type that already admits a function (a signature that a
 * `Declare` gives, or the wildcard `function`) is kept: replacing it with the
 * wildcard would erase the declared signature. Only an inferred type that is
 * not callable (`unknown`, or the type of an earlier scalar value) is
 * replaced.
 */
function typeFunctionTarget(ce: ComputeEngine, name: string): void {
  if (!ce.lookupDefinition(name)) ce.symbol(name);
  const def = ce.lookupDefinition(name);
  if (
    !def ||
    !isValueDef(def) ||
    !def.value.inferredType ||
    // Boxing a function declaration can still fail. Preserve the type
    // established by a previous assignment until installation succeeds.
    def.value.storedValue !== undefined ||
    def.value._fixedInitializationType ||
    def.value.type.matches('function')
  )
    return;
  const wasCallable = containsSignatureArm(def.value.type.type);
  def.value._setType(() => ce.type('function'));
  // The `_type` caches of expressions key on the engine's `any` axis, which
  // a `_setType()` write does not advance: without the event, an expression
  // typed before this write keeps its stale type.
  ce._noteStateEvent({
    kind: 'type-write',
    callableBefore: wasCallable,
    callableAfter: true,
  });
}

/**
 * The static definition of the local `name` of the block whose scope is
 * the current lexical scope (or an activation of it) when a function
 * statement of the block declares it (`localFunctionName()`,
 * `canonicalBlock()`), else `undefined`.
 */
function functionLocalOf(
  ce: ComputeEngine,
  name: string | undefined
): BoxedValueDefinition | undefined {
  if (name === undefined) return undefined;
  const binding = ce.context.lexicalScope.bindings.get(name);
  return binding !== undefined &&
    isValueDef(binding) &&
    binding.value._blockLocal === true &&
    !binding.value._programVariable
    ? binding.value
    : undefined;
}

/**
 * The refusal of a function statement of a block (`functionLocalOf()`)
 * whose literal states effects that its body breaks (`function bad() pure ->
 * real { random() }`): the error value and the contract, else `undefined`.
 * Such a statement installs no clause, so `defineFunctionClause()` does not
 * check the contract. A literal that states no effects is not checked: a
 * local function can write a local of its block.
 *
 * The walk is made again at each run of the statement (a call of the
 * enclosing function, a loop): the effects of a callee can change between
 * two runs, when its definition is replaced.
 */
function localEffectContractRefusal(
  ce: ComputeEngine,
  name: string,
  literal: Expression
): { error: Expression; contract: EffectContract } | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  if (functionLiteralDeclaredEffects(literal) === undefined) return undefined;
  const { refusal } = checkEffectContract(ce, literal, {
    stated: false,
    scopeDefault: false,
    selfName: name,
  });
  if (refusal === undefined) return undefined;
  const { declared, inferred } = refusal;
  return {
    error: effectContractErrorValue(
      ce,
      new EffectContractError(name, declared, inferred)
    ),
    contract: { declared, scopeDefault: false },
  };
}

/**
 * True when a function statement of `name` that is canonicalized now defines
 * a new function of the current scope, because only an enclosing scope
 * other than the system scope binds the name: a function definition shadows
 * a function of the same name of an enclosing scope and leaves it unchanged
 * (`declareLocalClauseTarget()`, `multi-clause.ts`, gives the same rule
 * when the statement runs).
 *
 * False for a name that the current scope binds (the statement adds a clause
 * to that definition, or replaces it), for a library definition and for a
 * protocol dispatcher, which the canonical handler of `DefineFunction`
 * shadows by rules of their own.
 *
 * The scope of the Epsil static check stands for the scope of the program
 * that it checks: a name that the scope of the program binds is not
 * inherited there.
 */
function definedOnlyByEnclosingScope(ce: ComputeEngine, name: string): boolean {
  const scope = ce.context.lexicalScope;
  if (scope.bindings.has(name)) return false;
  // The frame of the check is found by its scope, not at the top of the
  // stack: the canonicalization of a statement runs in a frame of its own
  // on the same scope.
  if (
    ce._staticTypeCheckDepth > 0 &&
    scope.parent?.bindings.has(name) === true &&
    ce.contextStack.some(
      (frame) =>
        frame.name === 'epsil:static-check' && frame.lexicalScope === scope
    )
  )
    return false;
  const existing = ce.lookupDefinition(name);
  if (existing === undefined || isProtocolDispatcher(existing)) return false;
  return ce.contextStack[0]?.lexicalScope.bindings.get(name) !== existing;
}

/**
 * At the boxing of a `Declare` statement of a block with the attribute
 * `constant` (`attributes`): the static definition of the local `target`,
 * or of each name of a destructuring target (`const (a, (b, c)) = …`), is a
 * constant.
 */
function markConstantLocal(
  ce: ComputeEngine,
  target: Expression,
  attributes: Expression | undefined
): void {
  if (!hasConstantAttribute(attributes)) return;
  if (isFunction(target, 'Tuple')) {
    for (const op of target.ops) markConstantLocal(ce, op, attributes);
    return;
  }
  if (!isSymbol(target)) return;
  const binding = ce.context.lexicalScope.bindings.get(target.symbol);
  if (
    binding === undefined ||
    !isValueDef(binding) ||
    binding.value._blockLocal !== true
  )
    return;
  (binding.value as unknown as { _isConstant: boolean })._isConstant = true;
}

/** The keys that `Declare` reads in its attributes dictionary. */
const DECLARE_ATTRIBUTES: ReadonlySet<string> = new Set([
  'type',
  'value',
  'constant',
  'holdUntil',
]);

/**
 * The first key of the attributes dictionary of the `Declare` with the
 * operands `args` (not canonical) that is not an attribute name, or
 * `undefined`. The attributes dictionary is the last operand when it is a
 * dictionary. `Declare` reads no other key, so a dictionary given as the
 * value (`Declare(d, "unknown", {a: 3})`) would leave the name without a
 * value. A function-form `Dictionary` (the structural box of the pairs that
 * `parseEpsil()` emits) is read from its raw pairs, as `declareHasValue()`
 * does; it is tested first because `isDictionary()` is a type test that it
 * also passes, and it has no `keys`.
 */
function invalidDeclareAttribute(
  args: ReadonlyArray<Expression>
): string | undefined {
  if (args.length < 2 || args.length > 4) return undefined;
  const attributes = args[args.length - 1];
  if (isFunction(attributes, 'Dictionary')) {
    for (const pair of attributes.ops) {
      if (!isFunction(pair) || pair.ops.length !== 2) continue;
      const key = isString(pair.ops[0]) ? pair.ops[0].string : sym(pair.ops[0]);
      if (key !== undefined && !DECLARE_ATTRIBUTES.has(key)) return key;
    }
    return undefined;
  }
  if (isDictionary(attributes) && attributes._kind === 'dictionary')
    return attributes.keys.find((key) => !DECLARE_ATTRIBUTES.has(key));
  return undefined;
}

/**
 * The initial value of the `Declare` with the operands `args` (not
 * canonical) when the declaration states no type: the positional value
 * (`Declare(f, "unknown", v)`) or the `value` entry of an attributes
 * dictionary read from its raw pairs (`let f = v`). Otherwise `undefined`.
 */
function rawDeclaredValue(
  args: ReadonlyArray<Expression>
): Expression | undefined {
  const statesNoType = (op: Expression | undefined): boolean =>
    op === undefined ||
    (isString(op) && op.string === 'unknown') ||
    isSymbol(op, 'unknown');
  if (args.length >= 3) return statesNoType(args[1]) ? args[2] : undefined;
  const dict = args[1];
  if (!isFunction(dict, 'Dictionary')) return undefined;
  let value: Expression | undefined;
  let type: Expression | undefined;
  for (const pair of dict.ops) {
    if (!isFunction(pair) || pair.ops.length !== 2) continue;
    const key = isString(pair.ops[0]) ? pair.ops[0].string : sym(pair.ops[0]);
    if (key === 'value') value = pair.ops[1];
    else if (key === 'type') type = pair.ops[1];
  }
  return statesNoType(type) ? value : undefined;
}

/**
 * The static error of the assignment of `value` to the local `name` of a
 * block when the static type of `value` cannot be a subtype of the type of
 * the local: `["Error", ["ErrorCode", "assignment-type-mismatch", name,
 * localType, valueType]]`. Otherwise `undefined`.
 *
 * A sequence local has the contract supplied by its annotation or
 * initializer. Unknown locals accept writes without acquiring their types.
 *
 * The test is permissive where the type of the value is not settled: a
 * value whose type is `unknown`, `any`, or holds one of them (a free
 * symbol), and a value that is absent or has no value (`never`, `nothing`,
 * `missing`, `error`), is accepted. A union is accepted when one of its
 * members is accepted. A local whose own type is `missing` or `nothing`
 * refuses every value whose type is settled. A local whose type holds one of
 * these types is not checked. One exception: a `never` argument of the
 * nominal application that is the type of the local (`opt<never>`) is
 * settled, so the local is checked.
 */
function localAssignmentMismatch(
  ce: ComputeEngine,
  name: string,
  valueType: BoxedType,
  value?: Expression
): Expression | undefined {
  const def = ce.lookupDefinition(name);
  if (!def || !isValueDef(def)) return undefined;
  const local = def.value;
  if (local._blockLocal !== true || local.isConstant) return undefined;
  if (local.value !== undefined && !local._programVariable) return undefined;
  if (local.type.isUnknown || valueType.isUnknown) return undefined;
  // A declared type is the contract: a first value of type `unknown` does
  // not turn off the check of a local with a declared type.
  const open = (t: BoxedType): boolean =>
    /\b(any|unknown|never|nothing|missing|error)\b/.test(t.toString());
  if (open(valueType)) return undefined;
  // A local with the type `missing` or `nothing` (`let answer = missing`)
  // can hold no other value, so a value of a settled type is refused
  // (CE-3156). `let answer: integer = missing` states the type to come. The
  // type in the error is the one that the message proposes to declare.
  if (local.type.type === 'missing' || local.type.type === 'nothing') {
    const t = valueType.type;
    const named = t === 'integer' || t === 'rational' || t === 'real';
    return ce.error([
      'assignment-type-mismatch',
      name,
      local.type.toString(),
      ce.type(named ? t : widenLocalType(ce, t)).toString(),
    ]);
  }
  // A `never` argument of a nominal application is settled: `opt<never>`
  // (`opt(false)` of `type opt<T> = T | boolean`) has values, and the
  // run-time check refuses `opt<integer>` there (CE-3724).
  const own = local.type.type;
  const openLocal =
    typeof own === 'object' && own.kind === 'reference' && own.args
      ? own.args.some((a) => a !== 'never' && open(ce.type(a)))
      : open(local.type);
  if (openLocal) return undefined;
  const declared =
    isDeclaredLocal(local) || local._fixedInitializationType === true;
  const target = declared
    ? local.type.type
    : widenLocalType(ce, local.type.type);
  const t = valueType.type;
  const arms = typeof t === 'object' && t.kind === 'union' ? t.types : [t];
  const accepted = arms.some((arm) => {
    const v = declared ? arm : widenLocalType(ce, arm);
    return (
      ce.type(v).matches(target) || (!declared && ce.type(target).matches(v))
    );
  });
  if (accepted) return undefined;
  // The value is accepted when its type can be a subtype of the type of the
  // local, with the test that admits an argument at a parameter of a
  // function (`checkType()`): only a value whose type is proved disjoint
  // from the type of the local is refused. A value of type `complex`
  // (`s + Sqrt(x)`) can be real, and a value of type `rational` (`m / 2`)
  // can be an integer. With no value expression (a leaf of a destructuring
  // assignment), the test is on the types only.
  if (value !== undefined) {
    if (checkType(ce, value, target).operator !== 'Error') return undefined;
  } else if (
    freeTypeVariables(t).size > 0 ||
    freeTypeVariables(target).size > 0 ||
    !provablyDisjoint(t, target)
  )
    return undefined;
  return ce.error([
    'assignment-type-mismatch',
    name,
    ce.type(target).toString(),
    valueType.toString(),
  ]);
}

/**
 * The static error of the destructuring assignment of `value` to the
 * `Tuple` pattern `pattern` when the value at the position of a leaf local
 * cannot be a subtype of the type of that local (`localAssignmentMismatch()`),
 * or `undefined`. A literal `Tuple` value of the same length is read
 * position by position, so each leaf is checked against the expression at
 * its position. Another value is read through the leaf types of its static
 * type (`tuplePatternLeafTypes()`); a value whose type does not give the leaf
 * types is not checked.
 */
function patternAssignmentMismatch(
  ce: ComputeEngine,
  pattern: Expression,
  value: Expression
): Expression | undefined {
  if (!isFunction(pattern, 'Tuple')) {
    const name = sym(pattern);
    if (name === undefined || name === '_') return undefined;
    return localAssignmentMismatch(ce, name, value.type, value);
  }
  if (isFunction(value, 'Tuple') && value.nops === pattern.nops) {
    for (let i = 0; i < pattern.nops; i++) {
      const mismatch = patternAssignmentMismatch(
        ce,
        pattern.ops[i],
        value.ops[i]
      );
      if (mismatch !== undefined) return mismatch;
    }
    return undefined;
  }
  const leaves = tuplePatternLeafTypes(pattern, value.type.type);
  if (leaves === undefined) return undefined;
  for (const [name, t] of leaves) {
    const mismatch = localAssignmentMismatch(ce, name, ce.type(t));
    if (mismatch !== undefined) return mismatch;
  }
  return undefined;
}

/**
 * Bind a destructuring `Tuple` pattern, invoking `bindOne` at every named
 * position. Shared by the two destructuring routes: the `let (x, y) = v`
 * declaration (`Declare`) and the `(x, y) := v` assignment (`Assign`).
 *
 * Two phases: the whole pattern is matched first ({@link collectTuplePattern}),
 * and only a fully-matched pattern writes. So a shape mismatch anywhere —
 * including one nested under a sibling that would have bound — writes nothing
 * at all.
 *
 * An optional `validateOne` extends that fail-fast to failures a match cannot
 * see: it runs over EVERY collected position — read-only, before the first
 * write — so a leaf it rejects also leaves zero bindings installed. The
 * destructuring `let` uses it to hold each leaf value to a positional declared
 * type; the destructuring assignment uses it to hold each leaf to its target's
 * EXISTING binding (`assertAssignable`).
 *
 * A `bindOne` that itself fails is a different matter: a `const` target or a
 * declared-type violation `validateOne` did not pre-check is discovered only by
 * attempting the write, so earlier positions in the same pattern have already
 * been written and stay written. The walk stops at the first such position.
 *
 * `places`, given by the destructuring assignment only, holds the resolved
 * place of each leaf that is a cell or a field, in pattern order
 * (`tuplePatternPlaces()`): the leaf is checked with `refusal()` and written
 * with `write()`, at its position among the names.
 *
 * Returns `null` when every position bound, otherwise the `Error` value.
 */
function bindTuplePattern(
  ce: ComputeEngine,
  pattern: Expression,
  v: Expression,
  bindOne: (name: string, value: Expression) => Expression | null,
  validateOne?: (name: string, value: Expression) => Expression | null,
  places?: ReadonlyArray<AssignmentPlace>
): Expression | null {
  const pairs: [name: string, value: Expression, place?: Expression][] = [];
  const err = collectTuplePattern(pattern, v, pairs, places !== undefined);
  if (err) return err;
  // The entries of the cells and fields come in the order of `places`.
  let next = 0;
  const leaves = pairs.map(([name, value, leaf]) => ({
    name,
    value,
    place: leaf === undefined ? undefined : places![next++],
  }));
  if (validateOne) {
    const written = new Map<string, number>();
    for (const { name, value, place } of leaves) {
      const e = place
        ? place.refusal(value, written)
        : validateOne(name, value);
      if (e) return e;
      const list = place === undefined ? { name, depth: 0 } : place.list;
      if (list !== undefined)
        written.set(
          list.name,
          Math.min(list.depth, written.get(list.name) ?? Infinity)
        );
    }
  }
  for (const { name, value, place } of leaves) {
    if (place === undefined) {
      const e = bindOne(name, value);
      if (e) return e;
      continue;
    }
    // A refused element write can be a `ReplaceAt` that holds the error.
    const written = place.write(value);
    if (written !== undefined && !written.isValid) return written;
  }
  return null;
}

/**
 * Runtime identity for a `Declare*` statement: the compilation unit and the
 * statement within it.
 *
 * `anchor` is the statement's raw (uncanonicalized) name operand. Two
 * properties make it the identity token:
 *
 * - **Distinct per statement.** Boxing does not intern raw operands, so two
 *   `type Dup = …` statements — even byte-identical ones — hold two different
 *   objects.
 * - Stable across the registrations one statement performs. The canonical
 *   handler keeps the name operand raw and hands the very same object to
 *   `ce._fn(…)`, so the evaluate handler that runs afterwards sees the
 *   identical object. (The static pre-pass boxes the statement independently
 *   and therefore mints a different token — which is harmless because the
 *   pre-pass rolls its registrations, stamp included, back.)
 *
 * Use the name operand rather than the body or members because every declaration
 * has one. `protocol Marker {}` carries no members operand, so a
 * members-anchored token would be `undefined` for two different member-less
 * protocol statements and their collision would go unseen.
 *
 * Returns `undefined` unless `anchor` is the operand of a direct statement of
 * the program that runs now ({@link isProgramDeclaration}). The batch id
 * alone is not enough: it is ambient for the whole run, so a
 * `ce.box(["DeclareType", …])` made re-entrantly by a host operator's handler
 * would otherwise be stamped as a statement of the running program. Such a
 * declaration of a type, a sum type, a protocol or a conformance is refused
 * (`declaration-outside-program`); a function definition outside a program
 * keeps no stamp. The host calls (`ce.declareType()`, `ce.declareProtocol()`)
 * make their own stamp (`hostDeclarationOrigin()`).
 */
function statementOrigin(
  ce: ComputeEngine,
  anchor: Expression | undefined
): DeclarationOrigin | undefined {
  if (!isProgramDeclaration(ce, anchor)) return undefined;
  const origin: DeclarationOrigin = {
    batch: ce._epsilBatchId!,
    statementId: anchor,
  };
  // The name's source range, for the "first declared here" site of a
  // diagnostic built from the stamp. Absent on a hand-built MathJSON operand.
  if (anchor!.sourceOffsets !== undefined)
    origin.firstRange = anchor!.sourceOffsets;
  return origin;
}

/**
 * The error value of a declaration of a type, a sum type, a protocol or a
 * conformance that is not a direct statement of the program that runs now:
 * boxed or evaluated outside a program, or boxed again by a handler while a
 * program runs. Only a program declares; the host declares with the host
 * call that `hostCall` names.
 */
function declarationOutsideProgram(
  ce: ComputeEngine,
  kind: string,
  hostCall: string,
  name: string
): Expression {
  return ce.error(
    [
      'declaration-outside-program',
      `A ${kind} declaration is a statement of a program: run it in a \`Program\` or with \`executeEpsil()\`, or call \`${hostCall}\``,
    ],
    name
  );
}

/**
 * Binding records that hold a clause which the `DefineFunction` canonical
 * handler installed AHEAD of its statement: the definition statement was
 * canonicalized, but it has not been evaluated yet.
 *
 * A `Block` canonicalizes all of its statements before it evaluates the first
 * one, and the canonical handler of `DefineFunction` installs its clause at
 * that time, so that the calls in later statements are checked against the
 * real signature. In the form that declares a signature and then defines the
 * function (`let f: (integer) -> integer` followed by `f(n) = …`, the form
 * that a recursive definition with typed parameters must use), the `Declare`
 * statement therefore evaluates over a binding that already holds the
 * definition of the NEXT statement. That definition was installed without the
 * declaration, because the declaration had not run.
 *
 * The `Declare` statement may replace such a binding: the definition
 * statement runs after it, and installs its clause again, this time under the
 * declared signature, which it then checks the clause against. A binding whose
 * definition statement has evaluated is not in this map, so a declaration
 * that follows a definition (`f(n) = …` then `let f: …`) is still refused.
 *
 * The value is the list of the installs made ahead onto the record, in the
 * order they were made. When a `Declare` statement with no value replaces
 * the binding, it makes these installs again at once onto the new binding,
 * under the signature that it declares (`reinstallClausesAhead()`). Without
 * this, a call in a statement between the declaration and the definition
 * found no clause: `let g: (integer) -> integer`, then
 * `let a = String(g(2))`, then `function g(k) { 2k }` gave `a` the value
 * `"g(2)"`, not `"4"`.
 *
 * Weakly keyed on the binding record, which an install mutates in place.
 */
const CLAUSE_INSTALLED_AHEAD = new WeakMap<
  object,
  ReadonlyArray<ClauseInstalledAhead>
>();
registerDefinitionSideTable(CLAUSE_INSTALLED_AHEAD);

/**
 * One install of a clause that the `DefineFunction` canonical handler made
 * ahead of its statement: the arguments it gave to `defineFunctionClause()`,
 * and the raw name operand of the statement (`anchor`), which identifies the
 * statement when the install has no origin stamp.
 */
type ClauseInstalledAhead = {
  readonly anchor: Expression;
  readonly literal: Expression;
  readonly origin: DeclarationOrigin | undefined;
  readonly attributes: ClauseAttributes;
};

/**
 * Set the list of the installs made ahead onto `record` to `installs`, or
 * remove `record` from `CLAUSE_INSTALLED_AHEAD` (`installs` undefined). The
 * marker decides whether a `Declare` statement drops the binding.
 */
function setClauseInstalledAhead(
  ce: ComputeEngine,
  record: object,
  installs: ReadonlyArray<ClauseInstalledAhead> | undefined
): void {
  const was = CLAUSE_INSTALLED_AHEAD.get(record);
  if (was === installs) return;
  beforeDefinitionWrite(record);
  if (installs !== undefined) CLAUSE_INSTALLED_AHEAD.set(record, installs);
  else CLAUSE_INSTALLED_AHEAD.delete(record);
}

/**
 * Add `install` to the list of the installs made ahead onto `record`.
 *
 * One statement can be canonicalized more than once before it runs (the
 * static pass of the Epsil runner, then its statement loop). An install of
 * the same statement replaces the earlier one at its position in the list,
 * so the list keeps the order of the statements. Two stamped installs are of
 * the same statement when their origin stamps say so. Two unstamped
 * installs are of the same statement when they have the same name operand
 * and the same clause: a host can build two `DefineFunction` statements that
 * share one boxed name operand, and their clauses must both stay in the
 * list. An install that is not recognized as the same statement is added at
 * the end; making it again after an earlier install of the same clause
 * replaces that install, as it did the first time.
 *
 * A stamped install also removes the stamped installs of another Epsil
 * program (another batch): see `installsOfThisRun()`.
 */
function addClauseInstalledAhead(
  ce: ComputeEngine,
  record: object,
  install: ClauseInstalledAhead
): void {
  const batch = install.origin?.batch;
  const was = (CLAUSE_INSTALLED_AHEAD.get(record) ?? []).filter(
    (x) =>
      batch === undefined || x.origin === undefined || x.origin.batch === batch
  );
  const at = was.findIndex((x) =>
    x.origin !== undefined && install.origin !== undefined
      ? isSameStatementReRegistration(x.origin, install.origin)
      : x.anchor === install.anchor && x.literal.isSame(install.literal)
  );
  const installs =
    at < 0 ? [...was, install] : was.map((x, i) => (i === at ? install : x));
  setClauseInstalledAhead(ce, record, installs);
}

function installsOfThisRun(
  ce: ComputeEngine,
  installs: ReadonlyArray<ClauseInstalledAhead> | undefined
): ReadonlyArray<ClauseInstalledAhead> | undefined {
  if (installs === undefined) return undefined;
  const batch = ce._epsilBatchId;
  const kept = installs.filter(
    (x) => x.origin === undefined || x.origin.batch === batch
  );
  return kept.length > 0 ? kept : undefined;
}

/**
 * Make again, in order, the `installs` that the `DefineFunction` canonical
 * handler made ahead of their statements onto a binding of `name` that a
 * `Declare` statement with no value has just replaced. Each install now runs
 * under the signature that the declaration gives, which checks the clause.
 *
 * The new binding is not marked as holding clauses installed ahead
 * (`CLAUSE_INSTALLED_AHEAD`): the clauses now have the declared signature,
 * and no later `Declare` statement of the same run replaces the binding (a
 * second `let` of the name in a block is a `variable-redeclaration` error).
 * A mark would also outlive a program that stops before its
 * `DefineFunction` statement runs.
 *
 * An install that the declared signature refuses (a clause with a parameter
 * type outside the declared one) is skipped, without an error: the
 * `DefineFunction` statement makes the same install when it runs and reports
 * the error then, as it does when no install was made ahead. A call between
 * the declaration and that statement then finds no clause of this install,
 * as before. These refusals are the errors that the evaluate handler of
 * `DefineFunction` turns into error values. Any other error (a cancellation
 * because a time or step budget ran out, an internal error) is thrown again.
 */
function reinstallClausesAhead(
  ce: ComputeEngine,
  name: string,
  installs: ReadonlyArray<ClauseInstalledAhead>
): void {
  for (const install of installs) {
    try {
      defineFunctionClause(
        ce,
        name,
        install.literal,
        install.origin,
        install.attributes
      );
    } catch (e) {
      if (!(
        e instanceof RedefinitionError ||
        e instanceof ClauseDefinitionError ||
        isEffectContractError(e) ||
        isTypeCompatibilityError(e) ||
        isDependentRebuildError(e)
      ))
        throw e;
      // Reported by the `DefineFunction` statement when it runs.
    }
  }
}

/**
 * Register the type declared by a `DeclareType` statement in the type
 * registry, as a record of the scope that the program runs in. Returns an `Error` value on failure, `null` on success.
 *
 * Called from both the canonical and the evaluate handler: the canonical pass
 * makes the type visible to the statements canonicalized after it (a `Block`
 * canonicalizes its statements in order, in the scope that is also the
 * runtime frame), and the evaluate pass makes it visible on routes that skip
 * canonicalization. The second pass is a no-op: the record carries the origin
 * stamp of the same statement (`isSameStatementReRegistration()`).
 *
 * A type belongs to the scope that the program runs in, so a `DeclareType`
 * statement is legal only at the top level of a program —
 * inside a `do` block, a function body, an `if` branch or a loop it is a hard
 * error (no hoisting). A registration from a nested scope would still
 * declare in the scope of the program; the error keeps "a block declared a
 * type" from ever being something a reader has to consider. The Epsil parser
 * enforces the same rule statically (`type-declaration-not-top-level`); this
 * check covers non-Epsil MathJSON programs.
 *
 * Only a program declares: a `DeclareType` that is not a direct statement of
 * the program that runs now (boxed or evaluated outside a program, or boxed
 * by a handler while a program runs) is `declaration-outside-program`, and
 * registers nothing.
 */
function declareTypeStatement(
  ce: ComputeEngine,
  nameOp: Expression | undefined,
  typeOp: Expression | undefined,
  attrs: Expression | undefined,
  /**
   * Out-param: when the type operand was FUNCTION-shaped — the only operand
   * shape this function EVALUATES — `typeText` is set to the settled canonical
   * text of the resulting type value. The canonical handler rebuilds its node
   * from that text, so the evaluate pass re-settles a literal instead of
   * running the computation a second time. Only meaningful when the call
   * returned `null` (success).
   */
  settled?: { typeText?: string }
): Expression | null {
  // The name and the type are read off the RAW operands: a symbol or a string.
  const name = nameOp
    ? ((isString(nameOp) ? nameOp.string : sym(nameOp)) ?? undefined)
    : undefined;
  if (!name)
    return ce.error(['invalid-type-declaration', 'Expected a type name']);

  // Program statements register in their caller scope; a nested Block or
  // function body cannot acquire Program declaration privileges, and a
  // declaration outside a program declares nothing.
  if (notAtTopLevel(ce))
    return ce.error(
      [
        'invalid-type-declaration',
        'Type declarations must be at the top level of a program, not inside a block or function body',
      ],
      name
    );
  if (!isProgramDeclaration(ce, nameOp))
    return declarationOutsideProgram(ce, 'type', 'ce.declareType()', name);

  let typeStr = typeOp
    ? ((isString(typeOp) ? typeOp.string : sym(typeOp)) ?? undefined)
    : undefined;
  // A type value that names a record which this scope reads under another
  // name, or not at all (`typeValueBindings()`): its text would declare the
  // body that the names read here, not the type it holds.
  const boundTypeValueDeclarationError = () =>
    ce.error(
      [
        'invalid-type-declaration',
        'The type value names a type that this scope does not read by that name',
      ],
      name
    );
  // A TYPE VALUE operand (the reverse direction of the plan's string
  // acceptance, phase 3): a FUNCTION-shaped operand — `TypeFrom("…")`, a
  // `Type(x)` call — is not a type name, so evaluating it cannot
  // auto-declare anything; it must produce a type value, whose canonical
  // text becomes the declared body. A SYMBOL operand still names a TYPE
  // first (unchanged behavior); only when the name resolves to no type does
  // the symbol's held VALUE get a look — turning what was an unknown-type
  // error into the documented `let t = Type(x); DeclareType("a", t)` form.
  if (typeStr === undefined && typeOp !== undefined && isFunction(typeOp)) {
    // Errors are values, here as everywhere in this handler: evaluating the
    // operand runs arbitrary built-in handlers, some of which THROW, and the
    // guard that converts a throw into an error value on the box route sits in
    // `box.ts`'s canonical dispatch — which a node built directly in
    // structural form never passes through. Catching here is what keeps
    // `DeclareType` from letting an operand's throw escape to the host.
    let v: Expression;
    try {
      v = typeOp.canonical.evaluate();
    } catch (e) {
      return ce.error(
        [
          'invalid-type-declaration',
          e instanceof Error ? e.message : String(e),
        ],
        name
      );
    }
    typeStr = settledTypeText(v);
    if (typeStr === undefined)
      return ce.error(
        [
          'invalid-type-declaration',
          'Expected a type expression, a type name, or a type value',
        ],
        name
      );
    if (!typeValueReadsHere(ce, v)) return boundTypeValueDeclarationError();
    // Report the settled text back, so the caller can rebuild its node with a
    // value instead of the computation that produced it — see the `settled`
    // parameter.
    if (settled !== undefined) settled.typeText = typeStr;
  } else if (
    typeStr !== undefined &&
    !isString(typeOp!) &&
    lookupRecord(ce._typeRegistry, typeStr, ce) === undefined &&
    !isValidType(typeStr as any)
  ) {
    // A bare symbol that names no type: consult its value binding WITHOUT
    // boxing the symbol (boxing an unknown symbol would auto-declare it).
    const def = ce.lookupDefinition(typeStr);
    const held =
      def !== undefined && isValueDef(def) ? def.value.value : undefined;
    const tt = held !== undefined ? settledTypeText(held) : undefined;
    if (tt !== undefined && !typeValueReadsHere(ce, held!))
      return boundTypeValueDeclarationError();
    if (tt !== undefined) typeStr = tt;
  }
  if (!typeStr)
    return ce.error(
      ['invalid-type-declaration', 'Expected a type expression'],
      name
    );

  // Nominal by default (mirrors `ce.declareType()`); `alias -> True` makes it
  // a structural alias. The `{dict: …}` shorthand boxes an unquoted `True`
  // as a STRING, the operator `Dictionary` encoding as the symbol — read both,
  // exactly as the `typeParams` clause below does.
  const hasAttrs = attrs !== undefined && isDictionary(attrs);
  const aliasOp = hasAttrs ? attrs.get('alias') : undefined;
  const alias =
    aliasOp !== undefined &&
    (isString(aliasOp) ? aliasOp.string : sym(aliasOp)) === 'True';

  // A GENERIC alias carries its type-parameter clause as TEXT (A1). This
  // handler is the box/parse-route choke point — it runs for BOTH the
  // canonical and the evaluate pass — so the clause must be read and threaded
  // here, not only on the Epsil statement route.
  let typeParams: TypeParameter[] | undefined;
  if (hasAttrs) {
    const clauseOp = attrs.get('typeParams');
    const clauseText = clauseOp
      ? ((isString(clauseOp) ? clauseOp.string : sym(clauseOp)) ?? undefined)
      : undefined;
    if (clauseText !== undefined) {
      // Both forms take a clause: a generic ALIAS (expanded eagerly) and a
      // parameterized NOMINAL type (kept as an application). The clause is the
      // source text WITHOUT the enclosing angle brackets, so a variance marker
      // is just more clause text (`"out T"`).
      const parsed = parseTypeParameterClause(clauseText, ce._typeResolver);
      if ('error' in parsed)
        return ce.error(
          [
            'invalid-type-declaration',
            `Invalid type parameter clause: ${parsed.error.message}`,
          ],
          name
        );
      typeParams = parsed.params;
    }
  }

  // Errors are values: an invalid name, a malformed type expression or a
  // conflict with a host declaration must not throw to the host.
  const description = hasAttrs ? attrs.get('description') : undefined;
  try {
    declareType(ce, name, typeStr, {
      alias,
      fromStatement: true,
      typeParams,
      description: isString(description) ? description.string : undefined,
      origin: statementOrigin(ce, nameOp),
    });
  } catch (e) {
    // A within-unit redefinition carries its own code, the SAME one the static
    // pass reports (`docs/TYPE-SYSTEM.md`), so
    // one problem reads identically on both tiers.
    if (e instanceof RedefinitionError)
      return ce.error([e.code, e.message], e.declaredName);
    const contained = containedWriteErrorValue(ce, e);
    if (contained !== undefined) return contained;
    return ce.error(
      ['invalid-type-declaration', e instanceof Error ? e.message : String(e)],
      name
    );
  }
  return null;
}

/** The name a `DeclareSumType` operand holds — a symbol or a string, the two
 * spellings every declaration operand is read in. */
function declarationName(op: Expression | undefined): string | undefined {
  if (op === undefined) return undefined;
  return (isString(op) ? op.string : sym(op)) ?? undefined;
}

/**
 * Register the sum type declared by a `DeclareSumType` statement: the N
 * nominal variants plus the transparent union naming them
 * (`docs/plans/2026-08-12-sum-type-sugar-and-compilation.md` §A). Returns an
 * `Error` value on failure, `null` on success.
 *
 * The shape mirrors `DeclareType` in every respect — called from BOTH the
 * canonical and the evaluate handler, idempotent through the same-statement
 * re-registration rule, top-level only because a type belongs to the scope of
 * the program — with one
 * difference forced by the variadic variant list: the optional attributes
 * dictionary rides at operand 1, AHEAD of the variants, and is told apart from
 * a variant by its head (a variant is a `Tuple`).
 */
function declareSumTypeStatement(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | null {
  const name = declarationName(ops[0]);
  if (!name)
    return ce.error(['invalid-type-declaration', 'Expected a type name']);

  // Top-level only: reuse the same placement rule as `declareTypeStatement`
  // through `notAtTopLevel`.
  if (notAtTopLevel(ce))
    return ce.error(
      [
        'invalid-type-declaration',
        'Type declarations must be at the top level of a program, not inside a block or function body',
      ],
      name
    );
  if (!isProgramDeclaration(ce, ops[0]))
    return declarationOutsideProgram(ce, 'type', 'ce.declareType()', name);

  let rest = ops.slice(1);

  // The attributes bag, when present: anything at operand 1 that is not a
  // variant `Tuple`.
  let typeParams: TypeParameter[] | undefined;
  if (rest.length > 0 && !isFunction(rest[0], 'Tuple')) {
    const attrs = rest[0];
    rest = rest.slice(1);
    if (!isDictionary(attrs))
      return ce.error(
        ['invalid-type-declaration', 'Expected an attributes dictionary'],
        name
      );
    const clauseText = declarationName(attrs.get('typeParams'));
    if (clauseText !== undefined) {
      const parsed = parseTypeParameterClause(clauseText, ce._typeResolver);
      if ('error' in parsed)
        return ce.error(
          [
            'invalid-type-declaration',
            `Invalid type parameter clause: ${parsed.error.message}`,
          ],
          name
        );
      typeParams = parsed.params;
    }
  }

  const variants: SumTypeVariant[] = [];
  for (const op of rest) {
    if (!isFunction(op, 'Tuple') || op.nops !== 2)
      return ce.error(
        [
          'invalid-type-declaration',
          'Expected a variant as `["Tuple", name, payload type]`',
        ],
        name
      );
    const variantName = declarationName(op.ops[0]);
    const payload = declarationName(op.ops[1]);
    if (!variantName || !payload)
      return ce.error(
        [
          'invalid-type-declaration',
          'Expected a variant name and payload type',
        ],
        name
      );
    variants.push({ name: variantName, payload });
  }
  if (variants.length === 0)
    return ce.error(
      ['invalid-type-declaration', 'Expected at least one variant'],
      name
    );

  // Errors are values, exactly as for `DeclareType`.
  try {
    declareSumType(ce, name, variants, {
      typeParams,
      fromStatement: true,
      // ONE origin for all N+1 registrations: the statement owns every name it
      // declares, so a collision on any of them is one collision.
      origin: statementOrigin(ce, ops[0]),
    });
  } catch (e) {
    if (e instanceof RedefinitionError)
      return ce.error([e.code, e.message], e.declaredName);
    const contained = containedWriteErrorValue(ce, e);
    if (contained !== undefined) return contained;
    return ce.error(
      ['invalid-type-declaration', e instanceof Error ? e.message : String(e)],
      name
    );
  }
  return null;
}

/** Declaration placement shared by the type and protocol statement owners. */
function notAtTopLevel(ce: ComputeEngine): boolean {
  if (isProgramStatement()) return false;
  // A branch or a loop body has no scope of its own, so this test comes
  // before the scope test below.
  if (isInBodyOrBranch()) return true;
  // The evaluation of a direct statement by the run driver of a program, in
  // the scope that the program runs in (a scope that the host pushed, too):
  // the statement is at the top level. A block or a function body that the
  // statement evaluates has a scope of its own.
  const state = ce._boxingState;
  if (
    state.inProgramStatement &&
    ce.context.lexicalScope === state.currentOperation()?.startScope
  )
    return false;
  const global = ce._evalContextStack[1]?.lexicalScope;
  return global !== undefined && ce.context.lexicalScope !== global;
}

/**
 * The entries of a RAW `["Dictionary", ["KeyValuePair", key, value], …]`
 * operand, or `null` when the operand is not that shape.
 *
 * Read from the raw structure rather than through `isDictionary`, which needs
 * a canonical operand: the implementation block of a `DeclareConformance`
 * carries function literals whose annotations mention `Self` — a token no type
 * resolver knows — so it must reach the handler UNCANONICALIZED (phase 2 owns
 * its validation).
 */
function rawDictionaryEntries(
  op: Expression | undefined
): [string, Expression][] | null {
  if (op === undefined || !isFunction(op, 'Dictionary')) return null;
  const entries: [string, Expression][] = [];
  for (const kv of op.ops) {
    if (!isFunction(kv, 'KeyValuePair') || kv.nops !== 2) return null;
    const key = declarationName(kv.ops[0]);
    if (key === undefined) return null;
    entries.push([key, kv.ops[1]]);
  }
  return entries;
}

/**
 * Register the protocol declared by a `DeclareProtocol` statement in the
 * protocol registry, as a record of the scope that the program runs in. Returns an `Error` value on failure, `null`
 * on success — the `declareTypeStatement` contract in every respect (called
 * from BOTH the canonical and the evaluate handler, idempotent through the
 * same-statement re-registration rule, top-level only because a protocol
 * belongs to the scope of the program).
 *
 * The members ride as a dictionary of `member -> ["Pair", kind, signature]`,
 * with the signature as SOURCE TEXT parsed here (so `Self` handling stays
 * engine-side, P11/P12).
 *
 * The optional third operand is the PARENT list, `["List", parent, …]`, of a
 * protocol that extends other protocols (`protocol LinearOrder extends
 * PartialOrder { … }`). The members operand is then required, so the
 * position of the parents is fixed: `["Dictionary"]` for a protocol with no
 * members of its own.
 *
 * The optional fourth operand documents the protocol:
 * `["Dictionary", description: string, members: ["Dictionary", member:
 * string]]`, the `///` comments of an Epsil `protocol` statement. The parents
 * are then required (`["List"]` when there are none).
 */
function declareProtocolStatement(
  ce: ComputeEngine,
  nameOp: Expression | undefined,
  membersOp: Expression | undefined,
  parentsOp: Expression | undefined,
  attributesOp: Expression | undefined
): Expression | null {
  const name = declarationName(nameOp);
  if (!name)
    return ce.error(['protocol-name-expected', 'Expected a protocol name']);

  if (notAtTopLevel(ce))
    return ce.error(
      [
        'protocol-scope-invalid',
        'Protocol declarations must be at the top level of a program, not inside a block or function body',
      ],
      name
    );
  if (!isProgramDeclaration(ce, nameOp))
    return declarationOutsideProgram(
      ce,
      'protocol',
      'ce.declareProtocol()',
      name
    );

  const members: ProtocolMembersInput = {};
  if (membersOp !== undefined) {
    const entries = rawDictionaryEntries(membersOp);
    if (entries === null)
      return ce.error(
        [
          'invalid-protocol-declaration',
          'Expected a dictionary of protocol members',
        ],
        name
      );
    const seen = new Set<string>();
    for (const [member, spec] of entries) {
      // The raw dictionary preserves duplicate keys, but a bucket does not —
      // two `function compare` entries would silently keep the last. Same
      // message shape as the cross-kind duplicate check in `engine-protocols`.
      if (seen.has(member))
        return ce.error(
          [
            'invalid-protocol-declaration',
            `The protocol \`${name}\` declares the member \`${member}\` twice`,
          ],
          name
        );
      seen.add(member);
      const kind = isFunction(spec, 'Pair')
        ? declarationName(spec.ops[0])
        : undefined;
      const text = isFunction(spec, 'Pair')
        ? declarationName(spec.ops[1])
        : undefined;
      if (
        text === undefined ||
        (kind !== 'function' && kind !== 'readonly' && kind !== 'readwrite')
      )
        return ce.error(
          [
            'invalid-protocol-declaration',
            `Expected the member \`${member}\` as \`["Pair", "function"|"readonly"|"readwrite", signature]\``,
          ],
          name
        );
      const slot = kind === 'function' ? 'functions' : kind;
      const bucket = (members[slot] ??= {});
      bucket[member] = text;
    }
  }

  let parents: string[] | undefined;
  if (parentsOp !== undefined) {
    const names = isFunction(parentsOp, 'List')
      ? parentsOp.ops.map((op) => declarationName(op))
      : undefined;
    if (names === undefined || names.some((p) => p === undefined))
      return ce.error(
        [
          'invalid-protocol-declaration',
          `Expected the parents of \`${name}\` as \`["List", parent, …]\``,
        ],
        name
      );
    parents = names as string[];
  }

  // The documentation of the protocol and of its members.
  let description: string | undefined;
  let memberDescriptions: Record<string, string> | undefined;
  if (attributesOp !== undefined) {
    const malformed = () =>
      ce.error(
        [
          'invalid-protocol-declaration',
          `Expected the documentation of \`${name}\` as \`["Dictionary", description: string, members: ["Dictionary", member: string]]\``,
        ],
        name
      );
    const entries = rawDictionaryEntries(attributesOp);
    if (entries === null) return malformed();
    for (const [key, value] of entries) {
      if (key === 'description' && isString(value)) description = value.string;
      else if (key === 'members') {
        const docs = rawDictionaryEntries(value);
        if (docs === null) return malformed();
        memberDescriptions = {};
        for (const [member, text] of docs) {
          if (!isString(text)) return malformed();
          memberDescriptions[member] = text.string;
        }
      } else return malformed();
    }
  }

  // Errors are values: a malformed signature must not throw to the host.
  try {
    declareProtocolImpl(ce, name, members, {
      fromStatement: true,
      origin: statementOrigin(ce, nameOp),
      extends: parents,
      ...(description === undefined ? {} : { description }),
      ...(memberDescriptions === undefined ? {} : { memberDescriptions }),
    });
  } catch (e) {
    if (e instanceof RedefinitionError)
      return ce.error([e.code, e.message], e.declaredName);
    if (e instanceof ProtocolDeclarationError)
      return ce.error([e.code, e.detail], name);
    const contained = containedWriteErrorValue(ce, e);
    if (contained !== undefined) return contained;
    return ce.error(
      [
        'invalid-protocol-declaration',
        e instanceof Error ? e.message : String(e),
      ],
      name
    );
  }
  return null;
}

/**
 * Register the conformance declared by a `DeclareConformance` statement.
 * Returns an `Error` value on failure, `null` on success.
 *
 * `["DeclareConformance", {str: target}, ["List", P₁, …], where?, impl?]` — the
 * target rides as type-expression SOURCE (like `DeclareType`'s body) and the
 * implementation block, when present, is stored RAW (phase 2 validates it
 * against the protocol's requirements).
 *
 * The optional `where` operand is the trailing clause of a CONDITIONAL
 * conformance, as SOURCE TEXT (`{str: "where T is Comparable"}`) — the P11
 * pattern `DeclareType`'s `typeParams` attribute uses, re-parsed by the engine.
 * It is told apart from the implementation block by its HEAD: a clause is a
 * string, a block a `Dictionary` (the same by-head rule `DeclareSumType` uses
 * for its attributes bag).
 */
function declareConformanceStatement(
  ce: ComputeEngine,
  targetOp: Expression | undefined,
  protocolsOp: Expression | undefined,
  whereOrImplOp: Expression | undefined,
  implOp: Expression | undefined
): Expression | null {
  const target = declarationName(targetOp);
  if (!target)
    return ce.error([
      'protocol-conformance-target-invalid',
      'Expected a conformance target type',
    ]);

  if (notAtTopLevel(ce))
    return ce.error(
      [
        'protocol-scope-invalid',
        'Conformance declarations must be at the top level of a program, not inside a block or function body',
      ],
      target
    );
  if (!isProgramDeclaration(ce, targetOp))
    return declarationOutsideProgram(
      ce,
      'conformance',
      'ce.declareProtocolImplementation()',
      target
    );

  // The primitive `type` (a reified type expression) declares NO
  // conformances — see `typePrimitiveConformanceProblem`, which states the
  // ruling and which the HOST route (`ce.declareProtocolImplementation()`)
  // applies as well, so the invariant `Conforms` depends on holds however the
  // edge was declared. Errors are values on this route, so the message is
  // boxed rather than thrown.
  {
    const problem = typePrimitiveConformanceProblem(ce, target);
    if (problem !== null)
      return ce.error(['invalid-protocol-declaration', problem], target);
  }

  const names: string[] = [];
  if (protocolsOp !== undefined && isFunction(protocolsOp, 'List')) {
    for (const p of protocolsOp.ops) {
      const n = declarationName(p);
      if (n === undefined)
        return ce.error(
          ['protocol-unknown', 'Expected a protocol name'],
          target
        );
      names.push(n);
    }
  } else {
    const n = declarationName(protocolsOp);
    if (n === undefined)
      return ce.error(['protocol-unknown', 'Expected a protocol name'], target);
    names.push(n);
  }

  // A STRING at operand 2 is the `where` clause of a conditional conformance;
  // a `Dictionary` there is the implementation block (the pre-phase-5 shape).
  let where: string | undefined;
  if (whereOrImplOp !== undefined && isString(whereOrImplOp))
    where = whereOrImplOp.string;
  else if (whereOrImplOp !== undefined && implOp === undefined)
    implOp = whereOrImplOp;
  else if (whereOrImplOp !== undefined)
    return ce.error(
      [
        'invalid-protocol-declaration',
        'Expected the `where` clause of a conditional conformance as a string',
      ],
      target
    );

  let impl: Record<string, Expression> | undefined;
  if (implOp !== undefined) {
    const entries = rawDictionaryEntries(implOp);
    if (entries === null)
      return ce.error(
        [
          'invalid-protocol-declaration',
          'Expected a dictionary of implementation members',
        ],
        target
      );
    impl = Object.create(null) as Record<string, Expression>;
    const seen = new Set<string>();
    for (const [member, value] of entries) {
      // The raw dictionary preserves duplicate keys, but the block does not —
      // two `compare` entries would silently keep the last. Same message shape
      // as the duplicate check in `declareProtocolStatement`.
      if (seen.has(member))
        return ce.error(
          [
            'invalid-protocol-declaration',
            `The implementation of \`${target}\` declares the member \`${member}\` twice`,
          ],
          target
        );
      seen.add(member);
      impl[member] = value;
    }
  }

  // Errors are values: the overlap check reaches `reduceType`, which throws on
  // an unknown type kind, so a throw must not escape through the lazy
  // operator's canonical/evaluate handler (the `declareProtocolStatement`
  // contract).
  try {
    // `implOp` is the block's IDENTITY, which the P47 same-batch duplicate
    // rule keys on: this handler runs once per canonicalization AND once per
    // evaluation of the same statement, on the very same operand.
    return declareConformance(ce, target, names, impl, {
      where,
      block: implOp,
    });
  } catch (e) {
    const contained = containedWriteErrorValue(ce, e);
    if (contained !== undefined) return contained;
    return ce.error(
      [
        'invalid-protocol-declaration',
        e instanceof Error ? e.message : String(e),
      ],
      target
    );
  }
}

/**
 * The attributes of a `DefineFunction` statement, decoded from its optional
 * third operand — a dictionary such as `{hold: True, bind: ["i"],
 * commutative: True, description: "…"}` (see `ClauseAttributes` in
 * `multi-clause.ts` for what each one means). Booleans are read in both
 * dictionary encodings, exactly as `DeclareType` reads its `alias` attribute:
 * the `{dict: …}` shorthand boxes an unquoted `True` as a STRING, the
 * operator `Dictionary` encoding as the SYMBOL. `hold` is `True` or a list of
 * parameter names, `bind` a list of parameter names (strings or symbols);
 * `description` is a string.
 */
function definitionAttributes(attrs: Expression | undefined): ClauseAttributes {
  if (attrs === undefined) return {};
  const dict = attrs.canonical;
  if (!isDictionary(dict)) return {};
  const flag = (key: string): boolean => {
    const v = dict.get(key);
    return v !== undefined && (isString(v) ? v.string : sym(v)) === 'True';
  };
  const names = (key: string): string[] | undefined => {
    const v = dict.get(key);
    if (v === undefined) return undefined;
    const items = isFunction(v, 'List') ? v.ops : [v];
    // A `True` or `False` flag is not a name: `{hold: False}` holds nothing.
    const result = items
      .map((x) => (isString(x) ? x.string : sym(x)))
      .filter(
        (x): x is string => x !== undefined && x !== 'True' && x !== 'False'
      );
    return result.length > 0 ? result : undefined;
  };
  const out: ClauseAttributes = {};
  if (flag('hold')) out.hold = true;
  else {
    const held = names('hold');
    if (held !== undefined) out.hold = held;
  }
  for (const f of [
    'commutative',
    'associative',
    'idempotent',
    'involution',
  ] as const)
    if (flag(f)) out[f] = true;
  const bind = names('bind');
  if (bind !== undefined) out.bind = bind;
  const description = dict.get('description');
  if (description !== undefined && isString(description))
    out.description = description.string;
  return out;
}

/**
 * Install the generic clause of `statement`, a canonical `DefineFunction`
 * whose install the canonical handler skipped, in the current scope, as its
 * evaluation does. Another statement is left alone. A clause that the run
 * refuses (a second clause of a generic function) installs nothing: the run
 * reports the error.
 *
 * For a scope whose program never runs (the interface of an Epsil file
 * module, `canonicalizationDiagnostics()`): a generic definition refuses a
 * second install, so the evaluation of the statement would then be an error.
 */
export function installSkippedGenericClause(
  ce: ComputeEngine,
  statement: Expression
): void {
  if (!isFunction(statement, 'DefineFunction')) return;
  const [target, literal, attrs] = statement.ops;
  const name = sym(target);
  if (name === undefined || !isFunction(literal, 'Function')) return;
  if (!isGenericClauseLiteral(literal)) return;
  const def = ce.lookupDefinition(name);
  if (def !== undefined && !canonInstallSkipped(def)) return;
  try {
    defineFunctionClause(
      ce,
      name,
      literal,
      undefined,
      definitionAttributes(attrs)
    );
  } catch (e) {
    if (e instanceof CancellationError) throw e;
  }
}

/**
 * The refusal of a clause whose body breaks the effects that the definition
 * allows, from the exception `e` of `defineFunctionClause()`: the error value
 * that the evaluation of the statement gives, and the contract that the body
 * breaks (`noteEffectContractRefusal()`). `undefined` for another exception.
 */
function clauseEffectRefusal(
  ce: ComputeEngine,
  e: unknown
): { error: Expression; contract?: EffectContract } | undefined {
  if (isEffectContractError(e))
    return {
      error: effectContractErrorValue(ce, e),
      contract: {
        declared: e.declared,
        scopeDefault: e.scopeDefault === true,
      },
    };
  if (
    e instanceof ClauseDefinitionError &&
    e.code === 'incompatible-clause-effects'
  )
    return {
      error: ce._fn('Error', [ce.string(e.code), ce.string(e.message)]),
    };
  return undefined;
}

/**
 * Install the clause of `statement`, a canonical `DefineFunction`, in the
 * current scope, as its evaluation does. `installed` tells whether the clause
 * is installed: when it is not, the name keeps the definition that it had.
 * `error` is the error value that the evaluation gives when a rule of the
 * clauses of a function refuses the clause; another failure has no `error`.
 *
 * A refusal for the effects of the body is recorded on the statement, as the
 * canonical route records it for a clause that it installs
 * (`effectContractRefusal()`).
 *
 * For the static check of an Epsil program, which runs no statement
 * (`tryClausesOfSkippedNames()`, `static-diagnostics.ts`).
 */
export function installClauseForCheck(
  ce: ComputeEngine,
  statement: Expression
): { installed: boolean; error?: Expression } {
  if (!isFunction(statement, 'DefineFunction')) return { installed: false };
  const [target, literal, attrs] = statement.ops;
  const name = sym(target);
  if (name === undefined) return { installed: false };
  try {
    defineFunctionClause(
      ce,
      name,
      literal,
      statementOrigin(ce, target),
      definitionAttributes(attrs)
    );
  } catch (e) {
    if (e instanceof CancellationError) throw e;
    const refusal = clauseEffectRefusal(ce, e);
    if (refusal !== undefined)
      noteEffectContractRefusal(statement, refusal.error, refusal.contract);
    if (!(e instanceof ClauseDefinitionError)) return { installed: false };
    return {
      installed: false,
      error: ce._fn('Error', [ce.string(e.code), ce.string(e.message)]),
    };
  }
  return { installed: true };
}

/**
 * The expression a held operand of `Head`/`Tail` stands for.
 *
 * Both operators are structural, but they are NOT value-blind: a symbol
 * operand is resolved through its BINDING — the expression the symbol is
 * bound to, chased through symbol-to-symbol bindings — without EVALUATING
 * that expression. With `x := a + 1`, `Head(x)` is `Add` whether or not `a`
 * has a value, exactly as `Head(a + 1)` written directly is `Add`. This is
 * what makes `Head(e)`/`Tail(e)` inside a `hold` function report what the
 * caller wrote (`hold f(e) = Head(e); f(a + 1)` → `Add`), and it is why the
 * resolution is a lookup and not `.evaluate()` (which would answer `Integer`
 * once `a` is `3`, as Mathematica does).
 *
 * Only a symbol whose value substitutes at `evaluate` time is chased: a
 * numeric constant such as `Pi` (`holdUntil: 'N'`) and an operator name
 * (`Sin`) stay symbols with head `Symbol`. A self-referential binding
 * (`a := a + 1`) already reads as unbound through `BoxedSymbol.value`; a
 * symbol-to-symbol cycle created on a scope directly (`a := b; b := a`) is
 * caught by the visited set, and the chase then stops at the symbol where
 * the cycle closes — no arbitrary depth cap, so a long but honest chain is
 * never truncated to an intermediate answer.
 */
function boundExpression(x: Expression): Expression {
  let cur = x.canonical;
  const visited = new Set<string>();
  for (;;) {
    if (!isSymbol(cur)) return cur;
    const def = cur.valueDefinition;
    if (def === undefined || def.holdUntil !== 'evaluate') return cur;
    if (visited.has(cur.symbol)) return cur;
    visited.add(cur.symbol);
    const v = cur.value;
    if (v === undefined) return cur;
    cur = v;
  }
}

/**
 * The argument as written that the operand `x` of `Latex` stands for, when
 * `x` is a parameter of a `hold` function. `undefined` for any other operand.
 */
function heldArgumentOf(x: Expression | undefined): Expression | undefined {
  if (x === undefined || !isSymbol(x)) return undefined;
  const value = x.value;
  return value !== undefined && isHeldParameter(x, value) ? value : undefined;
}

/** The names of the partial canonical forms that `canonicalForm()` applies
 * (the `CanonicalForm` type). */
const CANONICAL_FORM_NAMES: ReadonlySet<string> = new Set([
  'InvisibleOperator',
  'Number',
  'Multiply',
  'Add',
  'Power',
  'Divide',
  'Flatten',
  'Order',
]);

function requestedForms(ops: readonly Expression[]): CanonicalForm[] {
  return ops
    .slice(1)
    .map((x) => sym(x) ?? (isString(x) ? x.string : undefined))
    .filter((x) => x !== undefined) as CanonicalForm[];
}

/** Canonicalize the contents of one quotation without running them. */
function applyRequestedForms(input: Expression, forms: CanonicalForm[] | true) {
  if (
    isFunction(input, 'Hold') &&
    input.nops === 1 &&
    isLibraryOperator(input)
  ) {
    return input.engine.hold(canonicalForm(input.op1, forms));
  }
  return canonicalForm(input, forms);
}

/**
 * The type of `Apply(fn, …args)` when `fn` is a partial application of a
 * function literal, `h(…prefix)` for a user function `h` or `Apply(literal,
 * …prefix)`, and `args` supply its remaining parameters: the value is the
 * full call (`makeLambda` in `function-utils.ts`), so the type is the type
 * of the full call, `h(…prefix, …args)` or `Apply(literal, …prefix,
 * …args)`, which reads the body with every argument, the ones of the
 * prefix included. The residual signature of `fn` does not describe the
 * call: its result was inferred with each parameter read as a scalar, and
 * the type of a remaining parameter inferred from the body is not a
 * contract (P1 of `docs/plans/2026-11-28-parameter-binding-model.md`).
 * With `h(x, a) := Max(x, 0) + a[1]`, `Apply(h([1, -2]), (10, 20))` is
 * `11`, as `h([1, -2], (10, 20))` is. `undefined` for any other callee.
 */
function partialApplicationCompletionType(
  fn: OperandDescriptor,
  args: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext
): Type | undefined {
  const sig = fn.type;
  if (typeof sig !== 'object' || sig.kind !== 'signature') return undefined;
  const st = fn.structureOf?.();
  if (st?.kind !== 'application' || st.callee !== undefined) return undefined;
  let prefix = st.children;
  let literal: OperandStructure | undefined;
  if (st.head === 'Apply') {
    literal = prefix[0]?.structureOf?.();
    prefix = prefix.slice(1);
  } else {
    const def = context.engine.lookupDefinition(st.head);
    // A function that holds its arguments is not curried (`makeLambda`).
    if (def?.operator?.lazy === true) return undefined;
    const value =
      def?.operator !== undefined
        ? (def.operator as { _lambdaLiteral?: Expression })._lambdaLiteral
        : def?.value?.value;
    if (value === undefined || !isFunction(value, 'Function')) return undefined;
    literal = describe(value).structureOf?.();
  }
  if (literal?.kind !== 'function-literal') return undefined;
  const params = literal.parameters;
  if (params.some((p) => p.rest === true || p.optional === true))
    return undefined;
  const isSpread = (d: OperandDescriptor) => {
    const s = d.structureOf?.();
    return s?.kind === 'application' && s.head === 'Spread';
  };
  if (prefix.some(isSpread) || args.some(isSpread)) return undefined;
  if (prefix.length >= params.length) return undefined;
  if (prefix.length + args.length !== params.length) return undefined;
  // An argument that a parameter annotated with a type other than
  // `broadcastable<T>` refuses makes the completed call an error, as it
  // makes the full call one (P2): with
  // `L := (x: broadcastable<real>, y: real) ↦ x + y`, `L(10)([1, 2])` is
  // typed `error`, as `L(10, [1, 2])` is. A parameter with no annotation
  // binds any argument (P1). The test is the one of the full call
  // (`annotationRefusesOperand`): a `NaN` point at a point parameter is
  // accepted, as the evaluation accepts it.
  const all = [...prefix, ...args];
  if (
    context.engine.strict &&
    params.some((p, i) =>
      annotationRefusesOperand(p.annotated ?? 'any', all[i])
    )
  )
    return 'error';
  return context.derive(st.head, [...st.children, ...args]);
}

/**
 * The contract of the callee `fn` when it is a call that gives a function
 * literal (`curriedLiteralValue`): its signature `fn.type`, with the slot of
 * each parameter that the literal does not annotate widened to `any`. The
 * type of such a parameter is inferred from the body, and an inferred type
 * never refuses an argument (P1 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`): with `mk := n ↦ (p
 * ↦ p[1] + n)`, `Apply(mk(1), [3, 4])` is `4`. `undefined` for any other
 * callee.
 */
function returnedLiteralContract(
  fn: OperandDescriptor,
  context: TypeHandlerContext
): Type | undefined {
  const st = fn.structureOf?.();
  if (st?.kind !== 'application') return undefined;
  const literal = curriedLiteralValue(st, fn, context)?.structureOf?.();
  if (literal?.kind !== 'function-literal') return undefined;
  const sig = fn.type;
  if (typeof sig !== 'object' || sig.kind !== 'signature') return undefined;
  const params = literal.parameters;
  const widen = (p: NamedElement, i: number): NamedElement =>
    params[i] !== undefined && params[i].annotated === undefined
      ? { ...p, type: 'any' }
      : p;
  const n = sig.args?.length ?? 0;
  return {
    ...sig,
    ...(sig.args !== undefined ? { args: sig.args.map(widen) } : {}),
    ...(sig.optArgs !== undefined
      ? { optArgs: sig.optArgs.map((p, i) => widen(p, n + i)) }
      : {}),
  };
}

/** The type of the application of the callee `fn` to `args`. With
 * `whole`, each argument binds whole: the cell of a one-rank map
 * (`broadcastLiteralApplicationType`). */
function anonymousApplicationType(
  fn: OperandDescriptor,
  args: readonly OperandDescriptor[],
  context: TypeHandlerContext,
  whole = false
): Type {
  const { engine } = context;
  const t = fn.type;
  // A callee whose value is an error is applied as that error (`apply()`
  // bubbles it): with `L := (x: real, y: broadcastable<real>) ↦ x + y`,
  // `L([1, 2])` is the `incompatible-type` error, and so is `L([1, 2])(10)`.
  if (t === 'error') return 'error';
  const curried = curriedSignature(
    t,
    args.map((arg) => {
      const structure = arg.structureOf?.();
      return {
        operator: structure?.kind === 'application' ? structure.head : '',
      };
    })
  );
  if (curried !== undefined) {
    if (args.some((arg) => arg.type === 'error')) return 'error';
    // A partial application holds its arguments whole (`applyLiteralMaps`):
    // when one of them would map, or may map, at a parameter declared
    // `broadcastable<T>`, the full call maps, and the result of the
    // residual is not the scalar result of the signature.
    const maps = whole
      ? undefined
      : broadcastLiteralApplicationType(fn, args, context, 0);
    if (maps !== undefined && typeof curried === 'object')
      return { ...curried, result: 'any' } as Type;
    // Partial application can map to residual functions. Keep no single
    // callable claim when the existing mapping rules do not settle that.
    if (applyLiteralMapType(fn, args, context) !== undefined) return 'unknown';
    return curried;
  }
  // A partial application of a literal with a parameter with a default or a
  // rest parameter, which `curriedSignature` does not describe, is a
  // function: the residual (`makeLambda`).
  if (
    fn.structureOf?.()?.kind === 'function-literal' &&
    typeof t === 'object' &&
    t.kind === 'signature' &&
    t.typeParams === undefined &&
    isPartialLiteralApplication(t, args.length)
  )
    return args.some((arg) => arg.type === 'error') ? 'error' : 'function';
  // The completion of a partial application is typed as the full call.
  const completed = partialApplicationCompletionType(fn, args, context);
  if (completed !== undefined) return completed;
  // A callee that holds no function literal (a parameter or a symbol
  // declared `(real) -> real`) has a declared signature, a contract: an
  // argument that every value of its type refuses makes the call an error
  // (P2 of `docs/plans/2026-11-28-parameter-binding-model.md`), as on the
  // boxed route and in `deriveApplicationType` for a named callee. A
  // literal's signature may be inferred, and binds its arguments whole.
  const calleeKind = fn.structureOf?.()?.kind;
  if (
    calleeKind !== 'function-literal' &&
    engine.strict &&
    declaredSignatureRefusesOperand(
      returnedLiteralContract(fn, context) ?? t,
      args
    )
  )
    return 'error';
  // A function literal with a parameter declared `broadcastable<T>` maps
  // over a collection argument there (`applyLiteralMapped`).
  const declaredMap = whole
    ? undefined
    : broadcastLiteralApplicationType(fn, args, context, 0);
  if (declaredMap !== undefined) return declaredMap;
  // A call that gives such a literal (`curriedLiteralValue`) maps as the
  // literal does: with `mk := a ↦ ((k: broadcastable<number>) ↦ (k, a))`,
  // `Apply(mk(2), [1, 2])` is `[(1, 2), (2, 2)]`.
  if (!whole) {
    const st = fn.structureOf?.();
    const returned =
      st?.kind === 'application'
        ? curriedLiteralValue(st, fn, context)
        : undefined;
    const returnedMap =
      returned === undefined
        ? undefined
        : broadcastLiteralApplicationType(returned, args, context, 0);
    if (returnedMap !== undefined) return returnedMap;
  }
  // A callee that evaluates to a function before the call (a `Derivative`
  // application, a call of a curried user function) is typed by
  // `applyLiteralMapType`.
  const mapped = applyLiteralMapType(fn, args, context);
  if (mapped !== undefined) return mapped;
  if (compositionRefusesArgument(fn, args)) return 'error';
  const instantiated = instantiatedResultTypeOverActuals(
    t,
    args.map(actualOfDescriptor),
    { threadable: false, resolver: engine._typeResolver }
  );
  if (instantiated !== undefined) return instantiated;
  // A function literal that binds its arguments whole is typed by its body
  // over the types of the arguments, as a call of a user function is
  // (`appliedLiteralResultType`).
  const declared = functionResult(t) ?? 'unknown';
  return (
    appliedLiteralResultType(fn, args, declared, context.derive) ?? declared
  );
}

/**
 * The type of `Apply(fn, …args)` when `fn` has a parameter declared
 * `broadcastable<T>` that receives a list, a tensor or a lazy collection: the
 * application maps over that argument (`applyLiteralMapped`), and each cell
 * is the application to one row, typed here with the element type of each
 * mapped argument. An element that is itself a list maps again. The value
 * of `Apply((k: broadcastable<real>) ↦ (k, k), [1, 2])` is `[(1, 1), (2,
 * 2)]`, typed `list<tuple<real, real>>`. `undefined` when no argument maps;
 * `any` when an argument at such a parameter may or may not be a collection.
 */
function broadcastLiteralApplicationType(
  fn: OperandDescriptor,
  args: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext,
  depth: number
): Type | undefined {
  // Only a function literal: the application of another callee, such as a
  // `Composition` whose last step is such a literal, does not map the whole
  // callee.
  if (fn.structureOf?.()?.kind !== 'function-literal') return undefined;
  const sig = fn.type;
  if (typeof sig !== 'object' || sig.kind !== 'signature') return undefined;
  const maps = literalMappedParameters(sig);
  if (maps === undefined) return undefined;
  if (depth > 4) return 'any';
  const params = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  const count = Math.min(args.length, mappedArgumentCount(sig));
  let mapped = false;
  let oneRank = false;
  const cells: OperandDescriptor[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const p = params[i]?.type;
    if (
      i >= count ||
      !maps(i) ||
      typeof p !== 'object' ||
      p.kind !== 'broadcastable'
    ) {
      cells.push(a);
      continue;
    }
    const t = resolveTypeAlias(a.type);
    if (t === 'error') return 'error';
    // A list, a tensor or a lazy collection maps also when it is a `T`
    // ("broadcast wins", `literalArgumentMaps`); a tuple or a string that
    // is a `T` binds whole.
    if (
      isTupleShapedType(t) ||
      isSubtype(t, 'string') ||
      !isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE)
    ) {
      if (
        typeCouldBeCollection(t) &&
        !(
          isSubtype(t, p.elements) &&
          (isTupleShapedType(t) || isSubtype(t, 'string'))
        )
      )
        return 'any';
      cells.push(a);
      continue;
    }
    const element = collectionElementType(t);
    if (element === undefined) return 'any';
    mapped = true;
    if (!cannotHoldAList(p.elements)) oneRank = true;
    cells.push(describeType(element));
  }
  if (!mapped) return undefined;
  // A call that maps a position whose `T` can hold a list maps one rank:
  // each cell binds its elements whole (`applyLiteralMapped`).
  const cell = oneRank
    ? anonymousApplicationType(fn, cells, context, true)
    : (broadcastLiteralApplicationType(fn, cells, context, depth + 1) ??
      anonymousApplicationType(fn, cells, context));
  if (cell === 'error') return 'error';
  return { kind: 'list', elements: cell };
}

installAnonymousCalleeDerivation(anonymousApplicationType);

/**
 * The name that `Symbol` makes from its operands: the text of each string,
 * the digits of each integer and the name of each symbol, joined. Any other
 * operand adds nothing.
 */
function symbolNameOf(ops: ReadonlyArray<Expression>): string {
  return ops
    .map(
      (x) =>
        sym(x) ??
        (isString(x) ? x.string : undefined) ??
        asBigint(x)?.toString() ??
        ''
    )
    .join('');
}

export const CORE_LIBRARY: SymbolDefinitions[] = [
  {
    // `Block` is in `core` because a function literal (`Function`, below)
    // is canonicalized with a `Block` body: without it, an engine whose
    // library list has `core` but not `control-structures` could not build
    // any function literal. Its handlers live in `control-structures.ts`.
    Block: BLOCK_DEFINITION,
    Program: PROGRAM_DEFINITION,
    Import: IMPORT_DEFINITION,
    Export: EXPORT_DEFINITION,

    // The sole member of the unit type, `nothing`
    Nothing: {
      description:
        'The value of an empty block or of a statement with no value; the sole member of the unit type. A list keeps it as an element.',
      type: 'nothing',
      examples: ['[1, Nothing, 2]'],
    },

    // The sole member of the unit type, `missing`.
    //
    // `Nothing` and `Missing` are distinct values:
    // - `Nothing` is the value of an empty block or of a statement with no
    //   value. It is kept as an operand or an element wherever it appears
    //   (`[12, Nothing, 34]` has three elements), and an operator that needs
    //   a value reads it as any other value outside its signature.
    // - `Missing` is a POSITION-PRESERVING marker: "a position exists, its
    //   value is absent" (Julia `missing`, R `NA`). It is never elided, and
    //   it propagates through numeric operations (`Missing + 1` → `NaN`)
    //   and through data-consuming aggregates.
    Missing: {
      description:
        'A value that is absent but whose position is preserved (Julia `missing`, R `NA`); the sole member of the `missing` type.',
      type: 'missing',
      examples: ['Missing + 1'],
    },
  },

  //
  // Inert functions
  //
  {
    /**
     * ### THEORY OF OPERATIONS: SEQUENCES
     *
     * There are three similar functions used to represent sequences of
     * expressions:
     *
     * - `InvisibleOperator` represent a sequence of expressions
     *  that are syntactically juxtaposed without any separator or
     *  operators combining them.
     *
     *  For example, `2x` is represented as `["InvisibleOperator", 2, "x"]`.
     *  `InvisibleOperator` gets transformed into `Multiply` (or some other
     *  semantic operation) during canonicalization.
     *
     * - `Sequence` is used to represent a sequence of expressions
     *   at a semantic level. It is a collection, but it is handled
     *   specially when canonicalizing expressions, for example it
     *   is automatically flattened and hoisted to the top level of the
     *   argument list.
     *
     *   For example:
     *
     *     `["Add", "a", ["Sequence", "b", "c"]]`
     *
     *   is canonicalized to
     *
     *     `["Add", "a", "b", "c"]`.
     *
     *   The empty `Sequence` expression (i.e. `["Sequence"]`) is ignored
     *   but it can be used to represent an "empty" expression. It is a
     *   synonym for `Nothing`.
     *
     * - `Delimiter` is used to represent a group of expressions
     *   with an open and close delimiter and a separator.
     *
     *   They capture the input syntax, and can get transformed into other
     *   expressions during boxing and canonicalization.
     *
     *   The first argument is a function expression, such as `List`
     *   or `Sequence`. The arguments of that expression are represented
     *   with a separator between them and delimiters around the whole
     *   group.
     *
     *   If the first argument is a `Sequence` with a single element,
     *   the `Sequence` can be omitted.
     *
     *   The second argument specify the separator and delimiters. If not
     *   specified, the default is the string `"(,)"`
     *
     * Examples:
     * - `f(x)` ->
     *    `["InvisibleOperator",
     *        "f",
     *        ["Delimiter", "x"]
     *     ]`
     *
     * - `1, 2; 3, 4` ->
     *    `["Delimiter",
     *      ["Sequence",
     *        ["Delimiter", ["Sequence", 1, 2], "','"],
     *        ["Delimiter", ["Sequence", 3, 4], "','"],
     *      ],
     *     "';'"
     *    ]`
     *
     * - `2x` -> `["InvisibleOperator", 2, "x"]`
     *
     * - `2+` -> `["InvisibleOperator", 2,
     *              ["Error", "'unexpected-operator'", "+"]]`
     *
     *
     *
     *
     */
    InvisibleOperator: {
      description:
        'Implicit operator used for juxtapositions such as function application or multiplication.',
      complexity: 9000,
      lazy: true,
      signature: 'function',
      examples: ['InvisibleOperator(2, x)'],
      // Note: since the canonical form will be a different operator,
      // no need to calculate the result type
      canonical: (x, { engine }) => {
        // `canonicalInvisibleOperator` only decides *which operator* the
        // juxtaposition is; it does not canonicalize the operator it turns
        // into. So when it answers `Multiply`, run that operator's own
        // canonicalization here — this is what drops the unit factor and
        // folds exact numerics, e.g. `1(2+3)` → `5`. It is also the only
        // route by which the product gets flattened, since `Multiply` has no
        // `canonical` handler of its own (see `canonicalMultiply`).
        const y = canonicalInvisibleOperator(x, { engine });
        if (!y) return engine.Nothing;
        // An invalid product (`2f` with `f` a function: its signature check
        // made `f` an `incompatible-type` error) is returned as it is, as the
        // explicit operator (`2\times f`) returns it: an invalid product is
        // not folded or sorted.
        if (isFunction(y, 'Multiply') && y.isValid) {
          // A product written by juxtaposition narrows the type of its
          // valueless operands as the explicit `Multiply` does: in `2t`, a
          // `t` with no value and no declaration is inferred a number, as in
          // `2\cdot t`. Only the types change: the product keeps the
          // factors and the order that `canonicalMultiply` gives it.
          inferNumericArgs(engine, y.ops);
          return canonicalMultiply(engine, y.ops);
        }
        return y;
      },
    },

    // Engine-internal: the canonical form of the juxtaposition `f(x)` when
    // `f` is a name of type `any` whose value is known only at evaluation
    // (`undecidedJuxtaposition()`, `boxed-expression/invisible-operator.ts`).
    CallOrMultiply: {
      description:
        'The call `f(x)` when `f` is a function, and the product `f * x` when it is not (engine-internal). It is the form of `f(x)` in a LaTeX island when only the evaluation tells what `f` is.',
      lazy: true,
      signature: '(head: any, argument: any, postfixes: any*) -> unknown',
      parameters: [
        { description: 'A function or a factor.', sample: 'x => x + 1' },
        {
          description:
            'The argument, or the other factor. A `Sequence` holds several arguments: in the product, they are the group `(x, y)`, a tuple or a list of points.',
          sample: '2',
        },
        {
          description:
            'An exponent, or the symbol of a postfix operator such as `Factorial` or `Transpose`, which applies to the call or to the other factor.',
          sample: '3',
        },
      ],
      examples: ['CallOrMultiply(3, 2)', 'CallOrMultiply(x => x + 1, 2)'],
      canonical: (ops, { engine }) =>
        ops.length < 2
          ? engine._fn('CallOrMultiply', checkArity(engine, ops, 2))
          : canonicalCallOrMultiply(engine, ops),
      evaluate: (ops, { engine, numericApproximation }) =>
        decidedJuxtaposition(engine, withHeadValue(ops)).evaluate({
          numericApproximation,
        }),
      evaluateAsync: async (ops, options) => {
        const { engine } = options;
        const input = awaitedOperandOptions(options);
        const valued = isSymbol(ops[0])
          ? ops
          : [await ops[0].evaluateAsync(input), ...ops.slice(1)];
        return engine.withEvaluationContext(options, () =>
          decidedJuxtaposition(engine, valued).evaluateAsync(
            awaitedOperandOptions(options)
          )
        );
      },
    },

    /** See above for a theory of operations */
    Sequence: {
      description: 'Ordered sequence of expressions.',
      lazy: true,
      signature: 'function',
      examples: ['[0, Sequence(1, 2), 3]'],
      type: (args, context) => {
        if (args.length === 0)
          return BoxedType.forResult('nothing', context.engine._typeResolver);
        if (args.length === 1)
          return BoxedType.forResult(
            args[0].type,
            context.engine._typeResolver
          );
        // Built STRUCTURALLY: serializing the operand types into a
        // `tuple<…>` string and reparsing it loses any user-declared type
        // name (a resolver-less `parseType()` cannot read it back). Each
        // slot carries the operand's stored-contract type — a number
        // literal's tier, never its literal type (`storedComponentTypeD`).
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: args.map((a) => ({ type: storedComponentTypeD(a) })),
          },
          context.engine._typeResolver
        );
      },
      canonical: (args, { engine: ce }) => {
        const xs = flatten(args);
        // The empty `Sequence()` stays an empty splice: a list or an argument
        // list that holds it splices it out, and a variable that holds it (an
        // empty rest capture `[h, ...t]`) keeps that value. It is not
        // `Nothing`, which is a value of its own and is kept as an element.
        if (xs.length === 0) return ce._fn('Sequence', []);
        if (xs.length === 1) return xs[0];
        return ce._fn('Sequence', xs);
      },
    },

    /** See above for a theory of operations */
    Delimiter: {
      description: 'Group expressions with explicit delimiters.',
      // Use to represent groups of expressions.
      // Named after https://en.wikipedia.org/wiki/Delimiter
      complexity: 9000,
      lazy: true,
      signature: '(any, string?) -> any',
      examples: ['Delimiter(1 + 2)'],
      // Echoes the body operand's type; nothing but the type is read.
      type: (args, context) => {
        if (args.length === 0)
          return BoxedType.forResult('nothing', context.engine._typeResolver);
        return BoxedType.forResult(args[0].type, context.engine._typeResolver);
      },

      canonical: (args, { engine: ce }) => {
        // During parsing, no interpretation is made of the delimiters.
        // This gives more option to this handler, or handler of
        // other functions that use `Delimiter` as a parameter.

        // An empty delimiter, i.e. `()` is an empty tuple.
        // Note: this codepath is not hit by `f()`, which is
        // handled in `InvisibleOperator`.
        if (args.length === 0) return ce._fn('Tuple', []);

        // The Delimiter function can have:
        // - a single argument, which is a sequence of expressions
        // - two arguments, the first is a sequence of expressions
        //   and the second is a delimiter string
        if (args.length > 2)
          return ce._fn('Delimiter', checkArity(ce, args, 2));

        // A Delimiter with no delimiter string or with parentheses returns
        // its canonical body unchanged (see below). When that body is itself
        // a non-canonical Delimiter, the result is therefore the canonical
        // form of the inner Delimiter. Peel such wrappers in a loop instead of
        // recursing through `body.canonical`: a chain of nested parentheses
        // (`((((1))))`, built by code thousands of levels deep) would
        // otherwise overflow the call stack inside this handler.
        while (args.length > 0 && args.length <= 2) {
          const outer = isString(args[1]) ? args[1].string : undefined;
          if (outer && !(outer.startsWith('(') && outer.endsWith(')'))) break;
          const inner = args[0];
          if (!isFunction(inner, 'Delimiter') || inner.isCanonical) break;
          args = inner.ops;
        }
        if (args.length === 0) return ce._fn('Tuple', []);
        if (args.length > 2)
          return ce._fn('Delimiter', checkArity(ce, args, 2));

        let body = args[0];

        // If the body is a sequence, turn it into a Tuple
        // We'll have a sequence when there is a delimiter inside
        // the sequence, like `(a, b, c)`. The sequence is used to group
        // the arguments, so it needs to be preserved.
        // If there is a single element, unpack it.
        //
        // A parenthesized list with at least one LIST coordinate (a finite
        // indexed collection of numbers, see `isPointListCoordinateSource`)
        // and only number coordinates otherwise (`isPointListReading`) is a
        // LIST OF POINTS, the Desmos reading: `(A, B)` with
        // `A = [1, 2, 3]` and `B = [10, 20, 30]` is the points `(1, 10),
        // (2, 20), (3, 30)`. It is canonicalized to `PointList(…)`, so its
        // value, its type, its compiled code and every operator that reads
        // it (`+`, `Length`, `Norm`, `PointX`…) see the same list of points.
        // The pairing is therefore the `PointList` one: a scalar coordinate
        // is repeated at every point (`(A, 0)` is the points `(aᵢ, 0)`), and
        // sources of unequal lengths stop at the SHORTEST one. That rule was
        // chosen so that `(A, B)` and `PointList(A, B)` are the same value.
        //
        // The reading is decided ONCE, when the expression is canonicalized,
        // from the operand types known at that moment: a symbol declared or
        // assigned a list of numbers before that makes it a point list. A
        // symbol of unknown type, or one declared a bare `list` (whose
        // elements are not known to be numbers), keeps it a plain `Tuple`,
        // and that reading stays even if the symbol is assigned a list of
        // numbers later. A host that assigns values after parsing re-parses
        // the expression to get the point-list reading (a document manager
        // that declares every head before parsing, and re-parses every row
        // after a change, always sees the current types).
        //
        // In a function body, a coordinate that reads a parameter of an
        // enclosing function counts as a list coordinate when the parameter
        // may receive a list: its declared type is `unknown` (no
        // declaration) or admits a list (`real | list<real>`,
        // `list<number>`, `any`), and the type of the coordinate may be a
        // number or a list of numbers (`readsListParameter`). Under P1 such
        // a parameter receives a list whole, so `f(t) := (t, t^2)` gives
        // the points `[(1, 1), (2, 4)]` for `f([1, 2])` and the point
        // `(3, 9)` for `f(3)` (`PointList(3, 9)` is a plain point). A
        // parameter declared with a scalar type, or `broadcastable<T>` with a
        // `T` that cannot hold a list, keeps the `Tuple`: each call receives
        // a scalar there. A free symbol, the variable of a binder
        // (`Integrate`, `Limit`) and a local of a block are not parameters
        // (`docs/plans/2026-11-28-parameter-binding-model.md`, section 6).
        //
        // A coordinate that is not a number or a list of numbers (a string,
        // a set, a boolean, a matrix, a point list) is not in scope: that
        // list stays a `Tuple` whose coordinates are kept whole.
        //
        // Only this LaTeX surface form, with no delimiter or with
        // parentheses, is read this way. A MathJSON `Tuple` (the box route,
        // an Epsil tuple literal, the result of `Tally` or `Eigen`) holds
        // several values side by side and stays a `Tuple`, and so does a
        // list with other delimiters (`Delimiter(Sequence(A, B), "[,]")`).
        //
        // Preserve data coordinates here just as the Tuple constructor does.
        // Sequence remains an explicit splice; Nothing itself is a slot.
        const delim = isString(args[1]) ? args[1].string : undefined;

        if (isFunction(body, 'Sequence')) {
          // A coordinate is a value: a bare `N` or `D` there is a variable.
          const xs = devolveValueElements(
            ce,
            flatten(
              canonical(ce, flatten(body.ops, undefined, false)),
              undefined,
              true
            )
          );
          if (
            (delim === undefined || delim === '(,)') &&
            isPointListReading(xs, (x) => readsListParameter(ce, x))
          )
            return ce._fn('PointList', xs);
          return ce._fn('Tuple', xs);
        }

        body = body.canonical;

        // If we have a single argument and parentheses, i.e. `(2)`, return
        // the argument
        if (!delim || (delim.startsWith('(') && delim.endsWith(')')))
          return body;

        if ((delim?.length ?? 0) > 3) {
          return ce._fn('Delimiter', [
            body,
            ce.error('invalid-delimiter', args[1].toString()),
          ]);
        }

        // Other delimiters (`[x]`, `|x|` written as a `Delimiter`) are kept,
        // so that other operators can read them. The kept body is the
        // canonical one: a canonical expression must not hold a
        // non-canonical operand, which the arithmetic methods refuse.
        return ce._fn('Delimiter', [body, checkType(ce, args[1], 'string')]);
      },
      evaluate: (ops, options) => {
        const ce = options.engine;
        if (ops.length === 0) return ce.Nothing;
        ops = delimitedOperands(ops);
        if (ops.length === 1) return ops[0].evaluate(options);

        return ce._fn(
          'Tuple',
          mapToValues(ce, ops, (x) => x.evaluate(options))
        );
      },
      // The operands are awaited in order.
      evaluateAsync: async (ops, options) => {
        const ce = options.engine;
        if (ops.length === 0) return ce.Nothing;
        ops = delimitedOperands(ops);
        const awaited = awaitedOperandOptions(options);
        if (ops.length === 1) return ops[0].evaluateAsync(awaited);

        const values: Expression[] = [];
        const endRecord = recordPendingValues(ce, values, {
          stack: options._contextStack,
        });
        try {
          for (const x of ops) values.push(await x.evaluateAsync(awaited));
        } finally {
          endRecord?.();
        }
        return ce._fn('Tuple', values);
      },
    },

    Error: {
      description: 'Represent an error expression.',
      /**
       * - The first argument is either a string or an `["ErrorCode"]`
       * expression indicating the nature of the error.
       * - The second argument, if present, indicates the context/location
       * of the error. If the error occur while parsing a LaTeX string,
       * for example, the argument will be a `Latex` expression.
       */
      lazy: true,
      // The operands are kept as written: an assignment there is valid.
      operands: everyOperand(OPAQUE_ROLE),
      complexity: 500,
      signature: '((string|expression<ErrorCode>), expression?) -> nothing',
      parameters: [
        {
          description:
            'The nature of the error: a code string, or an `ErrorCode` expression with arguments.',
          sample: '"oops"',
        },
        {
          description:
            'The context of the error, such as the expression where it occurs.',
          sample: 'x + 1',
        },
      ],
      examples: ['[1, RuntimeError("zero")]'],
      // To make a canonical expression, don't canonicalize the args
      canonical: (args, { engine: ce }) => ce._fn('Error', args),
    },

    ErrorCode: {
      description: 'Structured error code with optional arguments.',
      complexity: 500,
      lazy: true,
      // The code and the details are evaluated.
      operands: everyOperand(VALUE_ROLE),
      signature: '(string, any*) -> error',
      examples: ['[1, RuntimeError(ErrorCode("out-of-range", 5))]'],
      canonical: (args, { engine: ce }) => {
        const checked = checkType(ce, args[0], 'string');
        const code = isString(checked) ? checked.string : undefined;
        if (code === 'incompatible-type') {
          return ce._fn('ErrorCode', [ce.string(code), ...args.slice(1, 3)]);
        }
        return ce._fn('ErrorCode', args);
      },
      // The code and the details are values, so that a variable gives the value
      // it holds and an interpolated string gives its text. A detail that is a
      // sequence (the rest variable of a pattern) gives one detail for each of
      // its elements. The `ErrorCode` of a written `Error` is not evaluated.
      evaluate: (ops, options) =>
        ops.length === 0
          ? undefined
          : options.engine._fn(
              'ErrorCode',
              flattenSequence(ops.map((x) => x.canonical.evaluate(options)))
            ),
      // The operands are awaited in order. Each one is made canonical before the
      // first `await`: after it, the scope of the call is not the current scope,
      // and a local variable would not be found.
      evaluateAsync: async (ops, options) => {
        if (ops.length === 0) return undefined;
        const awaited = awaitedOperandOptions(options);
        const values: Expression[] = [];
        for (const x of ops.map((op) => op.canonical))
          values.push(await x.evaluateAsync(awaited));
        return options.engine._fn('ErrorCode', flattenSequence(values));
      },
    },

    // The runtime counterpart of a written `Error(…)`. A written `Error` node
    // is a STATIC diagnostic: it makes every tree above it invalid, so a
    // function whose body spells `Error("neg")` never gets a function type
    // and its declaration never takes effect. `RuntimeError("neg")` is an
    // ordinary, VALID application whose EVALUATION produces the `Error`
    // value — the same value shape `Length(5)` produces — so it flows through
    // application, `match`, and Epsil's `if let v: !error = …` like any
    // engine-raised failure. The result type is `never`: a signature describes
    // the successes (Contract B, `docs/ERROR-MODEL.md` §4), and this operator
    // has none, so `If(x > 0, x, RuntimeError("neg"))` types as `x` does.
    // Only the code is taken — the `where` operand of `Error` names the
    // offending sub-expression of a static diagnostic, which a runtime
    // failure does not have (user ruling 2026-09-03).
    RuntimeError: {
      description:
        'Construct an error value when evaluated: the runtime counterpart ' +
        'of a written `Error(…)`, which is a static diagnostic node. ' +
        'Evaluates to `Error(code)`.',
      complexity: 500,
      signature: '(string|expression<ErrorCode>) -> never',
      examples: ['IsError(RuntimeError("oops"))'],
      evaluate: ([code], { engine: ce }) => {
        if (code === undefined) return undefined;
        if (isString(code)) return ce.error(code.string);
        if (isFunction(code, 'ErrorCode')) return ce._fn('Error', [code]);
        // A symbolic code (an unbound symbol) has no value yet: stay inert.
        return undefined;
      },
    },

    Unevaluated: {
      description: 'Prevent an expression from being evaluated',
      // Unlike Hold, the argument is canonicalized
      lazy: true,
      signature: '(any) -> unknown',
      type: ([x], context) =>
        BoxedType.forResult(x.type, context.engine._typeResolver),
      canonical: (args, { engine: ce, scope }) =>
        ce._fn('Unevaluated', canonical(ce, args, scope)),
      evaluate: ([x], options) => x.evaluate(options),
    },

    IsMissing: {
      description:
        'True for `Missing`, `NaN`, or a point whose coordinates are all ' +
        '`NaN`, regardless of provenance. `Nothing` is not an absent datum.',
      complexity: 500,
      signature: '(any) -> boolean',
      parameters: [{ description: 'The value to test.', sample: 'NaN' }],
      examples: ['[IsMissing(Missing), IsMissing(NaN), IsMissing(0)]'],
      // `Nothing` is an input to this test, not an omitted argument.
      canonical: (args, { engine: ce }) => {
        const xs = flattenSequence(args);
        if (xs.length === 1 || (!ce.strict && xs.length > 0))
          return ce._fn('IsMissing', xs);
        return ce._fn('IsMissing', [
          xs[0] ?? ce.error('missing'),
          ...xs
            .slice(1)
            .map((x) => ce.error('unexpected-argument', x.toString())),
        ]);
      },
      // A held restriction (`If(c, 3)` with `c` undecided), or an
      // expression that contains one, is absent where `c` fails, so the
      // test is undecided and stays unevaluated.
      evaluate: ([x], { engine: ce }) =>
        x !== undefined && mayHoldRestriction(x)
          ? undefined
          : x !== undefined && isMissingValue(x)
            ? ce.True
            : ce.False,
    },

    Coalesce: {
      description:
        'Return the first operand that is not ABSENT (`Missing`, ' +
        '`NaN`, or a point whose coordinates are all `NaN`), evaluated ' +
        'left-to-right. ' +
        'If every operand ' +
        'is absent, the last operand’s value is returned verbatim (still ' +
        'absent). `Nothing` passes through without selecting a fallback.',
      complexity: 500,
      // Lazy so operands are evaluated on demand (short-circuit) rather than
      // all up front. Per the documented lazy-operator trap, a lazy operator
      // with NO `canonical` handler is inert on the box/parse routes (held
      // operands arrive UNBOUND) — the `canonical` handler below canonicalizes
      // each held operand (value-safe: `.canonical` binds structure without
      // substituting assigned symbol values).
      lazy: true,
      // Selects among its operands, so an error in an operand it does not
      // choose does not bubble (`docs/ERROR-MODEL.md` §3).
      selectsOperands: true,
      // Accept absence into any operand position (a `Missing` operand is the
      // whole point) — declared `handle`, stripping every position (§3.A).
      missingBehavior: 'handle',
      signature: '(any+) -> unknown',
      examples: ['Coalesce(Missing, NaN, 3, 4)'],
      // Only whole-value absence is discharged; absent cells remain data.
      type: (operands, context) =>
        BoxedType.forResult(
          coalesceResultType(operands.map((op) => op.type)),
          context.engine._typeResolver
        ),
      canonical: (args, { engine: ce, scope }) => {
        if (args.length === 0) return ce.error('missing');
        return ce._fn('Coalesce', canonical(ce, args, scope));
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        if (ops.length === 0) return ce.error('missing');
        let last: Expression | undefined = undefined;
        for (let i = 0; i < ops.length; i++) {
          const v = ops[i].evaluate({ numericApproximation });
          last = v;
          if (isMissingValue(v)) continue;
          // A value whose type cannot be absent (a list, a tuple, a string,
          // a dictionary, a function literal) is present even when it still
          // carries free variables: `Coalesce([x, 1], 2)` is `[x, 1]`. See
          // `typeCannotBeAbsent`. A held restriction (`If(c, 3)` with `c`
          // undecided) is typed as its arm, with no absent member, but its
          // value is absent where `c` fails: it is not proved present, nor
          // is an expression that contains one.
          if (typeCannotBeAbsent(v.type.type) && !mayHoldRestriction(v))
            return v;
          // An operand whose absence cannot be decided (it still carries free
          // variables and its type admits an absent outcome, or it holds an
          // element read that stopped at the iteration limit) leaves the
          // expression partially unevaluated from here
          // on: return `Coalesce` of this operand and the remaining tail —
          // with the tail left UNEVALUATED. `Coalesce` short-circuits, so an
          // operand past an undecided one may never be needed; evaluating it
          // here would run its effects (and surface its errors) on a path the
          // decided case never takes. It also makes the nested form
          // `Coalesce(a, Coalesce(b, c))` and the flat `Coalesce(a, b, c)`
          // observationally equal, which is what lets `a ?? b ?? c` be
          // flattened.
          if (v.freeVariables.length > 0 || closedValueMayBeAbsent(v)) {
            const tail = [v, ...ops.slice(i + 1)];
            return tail.length === 1 ? tail[0] : ce._fn('Coalesce', tail);
          }
          // A decided, non-absent value: this is the result.
          return v;
        }
        // Every operand was absent: return the last operand's value verbatim
        // (still absent).
        return last!;
      },
    },

    AssertPresent: {
      description:
        'Assert that a value is present: return it unchanged, or an ' +
        '`expected-present` error when it is ABSENT (`Missing`, ' +
        '`NaN`, or a point whose coordinates are all `NaN`). `Nothing` is ' +
        'the value of an empty block, not an ' +
        'absent datum, and passes through; an error operand propagates. ' +
        'Epsil spells it `x?!`. Only the value itself is checked, never the ' +
        'cells of a collection.',
      complexity: 500,
      // Lazy with a `canonical` handler (the lazy-operator trap): the
      // operand is evaluated once, here, so an effect in it runs once and
      // the absent branch is the only one that fails.
      lazy: true,
      // The absent value is the input this test exists for (§3.A of the
      // missing-value typing design): declared `handle`, so no gate answers
      // the marker before the operator sees it.
      missingBehavior: 'handle',
      signature: '(any) -> unknown',
      examples: ['[1, 2][1]?!'],
      // The successful outcomes are the present ones (`presentType`):
      // `string | missing` gives `string`, `number` gives `number` without
      // `nan`, `integer | nothing | missing` gives `integer | nothing`. An
      // unresolved type stays unresolved: presence is not evidence of a
      // concrete content type.
      type: ([x], context) =>
        BoxedType.forResult(presentType(x.type), context.engine._typeResolver),
      canonical: (args, { engine: ce, scope }) => {
        const xs = flattenSequence(args);
        if (xs.length === 1 || (!ce.strict && xs.length > 0))
          return ce._fn('AssertPresent', canonical(ce, xs, scope));
        // A written `Nothing?!` passes `Nothing` through.
        return ce._fn('AssertPresent', [
          xs[0] === undefined
            ? ce.error('missing')
            : canonical(ce, [xs[0]], scope)[0],
          ...xs
            .slice(1)
            .map((x) => ce.error('unexpected-argument', x.toString())),
        ]);
      },
      evaluate: ([x], { engine: ce, numericApproximation }) => {
        if (x === undefined) return ce.error('missing');
        const v = x.evaluate({ numericApproximation });
        // The failure names the operand as written, not its value: the
        // value is the marker, which says nothing about where it came from.
        if (isMissingValue(v))
          return ce.error('expected-present', x.toString());
        // A value whose type cannot be absent is present even when it still
        // carries free variables: a list, a tuple, a string, a dictionary or
        // a function literal stays that kind of value under any substitution
        // of its free variables, so `AssertPresent([x, 1])` is `[x, 1]` and
        // `Length(AssertPresent([x, 1]))` reduces to 2. The test reads the
        // type: `missing` and `nan` are the absent outcomes (`Missing`,
        // `NaN`), so a type that admits
        // neither is present. Every type is a subtype of `unknown`, so an
        // unresolved symbol keeps the assertion; so does `number`, which
        // admits `nan`. A held restriction (`If(c, 3)` with `c` undecided)
        // is typed as its arm, but is absent where `c` fails, so the
        // assertion stays; so does one on an expression that contains a
        // restriction.
        if (typeCannotBeAbsent(v.type.type) && !mayHoldRestriction(v)) return v;
        // Undecided (the operand still carries free variables and its type
        // admits an absent outcome, or it holds an element read that stopped
        // at the iteration limit): the assertion stays, on the evaluated
        // operand, as `Coalesce` does with an undecided operand.
        if (v.freeVariables.length > 0 || closedValueMayBeAbsent(v))
          return ce._fn('AssertPresent', [v]);
        return v;
      },
    },

    Hold: {
      description:
        'Quote an expression as written. During construction, `Evaluate` inserts a value and `ReleaseHold` splices one layer of quoted syntax. A nested quotation owns its own escapes.',
      lazy: true,
      // The held expression is kept as written: an assignment there is valid.
      operands: everyOperand(OPAQUE_ROLE),
      // Only active escape arguments contribute effects during construction.
      // Errors in ordinary syntax are data. A failed escape aborts the walk.
      holdClass: 'quote',
      inspectsErrors: true,
      signature: '(any) -> unknown',
      examples: ['Hold(1 + 2)'],
      // Note: the operator is lazy and doesn't have a canonical handler:
      // the argument is not canonicalized. The `'types'`-shape handler reads
      // the operand's raw structure through its descriptor — the same
      // as-written view the expressions shape read with the `isSymbol`/
      // `isString`/`isNumber`/`isFunction` guards. Every application kind
      // (compound, tuple, list literal, function literal) lands in the
      // default arm, mirroring the old `isFunction` branch.
      type: ([x], context) => {
        const s = x?.structureOf?.();
        if (s === undefined)
          return BoxedType.forResult('unknown', context.engine._typeResolver);
        switch (s.kind) {
          case 'symbol':
            return BoxedType.forResult('symbol', context.engine._typeResolver);
          case 'string':
            return BoxedType.forResult('string', context.engine._typeResolver);
          case 'number':
            return BoxedType.forResult(x.type, context.engine._typeResolver);
          default:
            return BoxedType.forResult(
              functionResult(x.type) ?? 'unknown',
              context.engine._typeResolver
            );
        }
      },
      // When comparing hold expressions, consider them equal if their
      // arguments are structurally equal. A `Hold` with more than one
      // operand is not valid (its extra operands are `unexpected-argument`
      // errors), so it is never equal to a valid `Hold`.
      eq: (a, b) => {
        if (isFunction(b, 'Hold')) {
          if (b.nops !== 1) return false;
          b = b.ops[0];
        }
        if (!isFunction(a) || a.nops !== 1) return false;
        return a.ops[0].isSame(b);
      },
      // A `Hold` with extra operands stays as it is: rebuilding it from its
      // first operand would turn the not-valid `Hold(x, 1)` into the valid
      // `Hold(x)`, and the error would be lost.
      evaluate: (ops, options) => {
        if (ops.length !== 1) return undefined;
        if (options.expression && isConstructedQuotation(options.expression))
          return options.expression;
        const result = prepareQuotation(ops[0], options, 'store');
        return 'error' in result
          ? result.error
          : options.engine.hold(result.value);
      },
      evaluateAsync: async (ops, options) => {
        if (ops.length !== 1) return undefined;
        if (options.expression && isConstructedQuotation(options.expression))
          return options.expression;
        const result = await prepareQuotationAsync(ops[0], options, 'store');
        if ('error' in result) return result.error;
        return options.engine.withEvaluationContext(options, () =>
          options.engine.hold(result.value)
        );
      },
    },

    ReleaseHold: {
      description: [
        'Release an expression held by `Hold`',
        'In a value position, evaluate the released contents. In a quotation, including a replacement target or pattern, splice the contents without running them. A value without a wrapper is inserted unchanged.',
      ],
      lazy: true,
      // FORCES a quote: the effects `Hold` deferred resurface here (the
      // held-operand clause of `docs/EFFECTS-MODEL.md`), so the projection
      // strips one `Hold` layer and recurses into the content —
      // `effectsOf(ReleaseHold(Hold(Random())))` is `{random}` while
      // `effectsOf(Hold(Random()))` is empty.
      holdClass: 'release',
      signature: '(any) -> unknown',
      examples: ['ReleaseHold(Hold(1 + 2))'],
      // The result type of releasing a literal `Hold` is its content's type
      // (the descriptor of the held operand's first child); anything else
      // keeps its own type. `'nothing'` for the degenerate argument-less
      // `Hold()`, matching what the expressions shape read off `op1`.
      type: ([x], context) => {
        const s = x?.structureOf?.();
        if (s?.kind === 'application' && s.head === 'Hold')
          return BoxedType.forResult(
            s.children[0]?.type ?? 'nothing',
            context.engine._typeResolver
          );
        return BoxedType.forResult(
          x?.type ?? 'unknown',
          context.engine._typeResolver
        );
      },
      // Note: the operator is lazy and doesn't have a canonical handler:
      // the argument is not canonicalized.
      evaluate: ([x], options) => {
        // Construct the quotation before releasing it. A nested Hold owns
        // its escapes when the outer quotation is released.
        const v = x.canonical.evaluate(options);
        if (isFunction(v, 'Hold')) return v.op1.canonical.evaluate(options);
        return v;
      },
      // The asynchronous twin: the released expression is evaluated with
      // `evaluateAsync`, so that a long one yields to the event loop and
      // honours the abort signal (GitHub issue #392).
      evaluateAsync: async (
        [x],
        {
          engine,
          numericApproximation,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        }
      ) => {
        const opts = {
          numericApproximation,
          signal,
          _effects: effects,
          _contextStack,
          _precisionWindow,
        };
        const v = await x.canonical.evaluateAsync(opts);
        if (isFunction(v, 'Hold'))
          return engine.withEvaluationContext({ _contextStack }, () =>
            v.op1.canonical.evaluateAsync(opts)
          );
        return v;
      },
    },

    HorizontalSpacing: {
      description: 'Horizontal spacing annotation.',
      signature: '(number) -> nothing',
      canonical: (args, { engine: ce }) => {
        if (args.length === 2) return args[0].canonical;
        // Returning `Nothing` will make the expression be ignored
        return ce.Nothing;
      },
    },

    Annotated: {
      description: 'Attach metadata or style annotations to an expression.',
      signature: '(expression, dictionary<any>) -> expression',
      examples: ['Annotated(x^2, {"color": "blue"})'],
      // Transparent to the type system: the annotated expression's own type.
      type: ([x], context) =>
        BoxedType.forResult(x.type, context.engine._typeResolver),
      complexity: 9000,
      lazy: true,
      canonical: (ops, { engine: ce }) => {
        // A missing operand is an `Error("missing")` operand, as for the
        // other operators (`checkArity()`).
        if (ops.length < 2)
          return ce._fn(
            'Annotated',
            checkArity(
              ce,
              ops.map((x) => x.canonical),
              2
            )
          );
        let [x, style] = ops;
        x = x.canonical;
        style = style.canonical;

        // Is the style dictionary empty?
        if (!isDictionary(style) || style.keys.length === 0) return x;

        return ce._fn('Annotated', [x, style]);
      },
      evaluate: ([x, _style], options) => x.evaluate(options),
      // Only the annotated operand is evaluated, not the style.
      evaluateAsync: ([x, _style], options) =>
        x.evaluateAsync(awaitedOperandOptions(options)),
      // Annotated is transparent at run time; a custom compile handler could
      // lower it to its value: `compile: (args, compile) => compile(args[0])`.
    },

    Typed: {
      description:
        'Ascribe a type to an expression. The type is asserted for the type ' +
        'system. At evaluation, a concrete value that does not conform to ' +
        'the type is an `incompatible-type` error; any other value is ' +
        'returned unchanged. Used to annotate `Function` literal parameters ' +
        'and return types.',
      complexity: 9000,
      // `lazy` so the type operand stays raw (a type-name symbol such as `real`
      // is not auto-declared as a variable).
      lazy: true,
      // The ascribed expression is a statement when `Typed` annotates the
      // last statement of a function body: an assignment there is valid.
      // The `canonical` handler canonicalizes it.
      operands: (ops) =>
        ops.map((_, i) => (i === 0 ? STATEMENT_ROLE : RAW_ROLE)),
      // An ascription never applies its operand: `Typed(x => Random(), T)`
      // only states a type for the literal. Without this flag both effect
      // channels read the first operand as an invoking position (the default
      // for an operator that declares nothing) and project the literal's
      // latent effects onto the enclosing function. The parser puts a return
      // marker on a body's LAST statement, so every ascribed function whose
      // result is a lambda was read as having that lambda's effects —
      // `function make() -> ((number) random -> number) { x => Random() * x }`
      // typed `() random -> …`, and the same body under a `pure` contract
      // was rejected.
      invokes: false,
      signature: '(any, string | symbol) -> unknown',
      examples: ['Typed(2 + 3, "integer")'],
      // The ascribed type is read from the second operand's inert structure —
      // a string literal's text, or a type-name symbol's name — and resolved
      // with the engine's type resolver, which is a pure read.
      type: ([x, t], { engine: ce }) => {
        if (!t)
          return BoxedType.forResult(x?.type ?? 'unknown', ce._typeResolver);
        const s = typeTextOf(t);
        let parsed: Type | undefined;
        try {
          parsed = parseType(s, ce._typeResolver);
        } catch {
          parsed = undefined;
        }
        return BoxedType.forResult(
          parsed ?? x?.type ?? 'unknown',
          ce._typeResolver
        );
      },
      canonical: ([x, t], { engine: ce }) => {
        if (t === undefined) return x?.canonical ?? ce.Nothing;
        // Normalize the type operand to a string WITHOUT canonicalizing it
        // (so a type-name symbol such as `real` is not auto-declared as a
        // variable), mirroring how `Declare` keeps its type operand raw.
        // An operand that is already a string is kept as the SAME node: the
        // inference mark of a parameter annotation is keyed on it (see
        // `isInferredTypedParameter`, `boxed-expression/inferred-annotations.ts`).
        const s = sym(t);
        const typeOp = isString(t) ? t : s !== undefined ? ce.string(s) : t;
        // An ascription is not the top-level signature of a definition, so a
        // default value of a parameter in the ascribed type
        // (`(number, number = 2) -> number`) would never be used: the type
        // operand becomes an error. A type without a `=` has no default, and
        // is not parsed here. The full-signature marker of a function literal
        // is the literal's own signature: its defaults are the defaults of
        // the literal's parameters, checked when the literal is
        // canonicalized (`isSignatureMarkerOperand()`).
        if (
          isString(typeOp) &&
          typeOp.string.includes('=') &&
          !isSignatureMarkerOperand(typeOp)
        ) {
          let parsed: Type | undefined;
          try {
            parsed = parseType(typeOp.string, ce._typeResolver);
          } catch {
            parsed = undefined;
          }
          if (parsed !== undefined && typeHasParameterDefault(parsed))
            return ce._fn('Typed', [
              x.canonical,
              ce.error(NESTED_DEFAULT_MESSAGE, typeOp.string),
            ]);
        }
        return ce._fn('Typed', [x.canonical, typeOp]);
      },
      // The ascribed operand is evaluated, and the value is checked against
      // the ascribed type (see `ascriptionViolation`).
      evaluate: ([x, t], options) => {
        const v = x?.evaluate(options);
        if (v === undefined || t === undefined) return v;
        const statement = statementAscriptionValue(options.engine, x, t);
        // An error of the evaluation of the statement is the value: it is
        // not replaced by `Nothing` or by the error of the ascription.
        if (statement !== undefined) return v.isValid ? statement : v;
        // The result marker of a constructor function that names its own
        // type: the body returns the payload, which the constructor checks.
        if (
          options.expression !== undefined &&
          isPayloadMarkerOfApplication(options.expression)
        )
          return v;
        return ascriptionViolation(options.engine, v, t) ?? v;
      },
      // Only the ascribed operand is evaluated, not the type.
      evaluateAsync: async ([x, t], options) => {
        const v = await x?.evaluateAsync(awaitedOperandOptions(options));
        if (v === undefined || t === undefined) return v;
        const statement = statementAscriptionValue(options.engine, x, t);
        // An error of the evaluation of the statement is the value, as in
        // `evaluate` above.
        if (statement !== undefined) return v.isValid ? statement : v;
        if (
          options.expression !== undefined &&
          isPayloadMarkerOfApplication(options.expression)
        )
          return v;
        return ascriptionViolation(options.engine, v, t) ?? v;
      },
    },

    Object: {
      description:
        'Provenance head for the snapshot of a mutable object: ' +
        '`["Object", <record>, "\'TypeName\'"]`. The record holds the ' +
        "object's stored fields at the moment it was serialized; the second " +
        'operand names the nominal type the object had. Not a constructor ' +
        'and not an ascription — it wraps data, it does not make an object.',
      complexity: 9000,
      // The type-name operand is a STRING (`"'Person'"` in MathJSON), the
      // shape the object walk emits, so nothing here risks auto-declaring a
      // type name as a variable and this definition needs no `lazy`/canonical
      // handler. It is optional: the form stays valid without it.
      signature: '(any, string?) -> unknown',
      // The head is PROVENANCE, not an ascription: the static type is the
      // wrapped record's, never the named nominal object type. Reporting the
      // object type would be the `Typed` mistake the spec review killed — a
      // reloaded snapshot would statically be a `Person` while the value is a
      // record, admitting object-only dispatch and property stores that then
      // fail or corrupt at runtime. (`docs/TYPE_SYSTEM_ROADMAP.md`
      // Appendix B, "Serialization".)
      //
      // What makes that contract say something is the SHAPE of the body the
      // object walk emits: the `["Dictionary", ["KeyValuePair", …], …]`
      // operator form, which re-boxes as a `BoxedDictionary` typed from its
      // keys (`record{name: string, age: integer}`). A body with no
      // operator definition — `["Record", …]`, which no library declares —
      // would re-box as an inert application typed `unknown`, and this
      // handler would report `unknown` for every snapshot.
      type: ([x], context) =>
        BoxedType.forResult(x?.type ?? 'unknown', context.engine._typeResolver),
      // Transparent: it yields the wrapped record. Reconstruction is
      // deliberately NOT the evaluation semantics — a snapshot must never
      // silently mint a fresh object, so this handler never constructs one
      // (`ce._object()` is the only path that does). Re-boxing an object's
      // `.json` is a ONE-WAY door: what comes back is data.
      evaluate: ([x], options) => x?.evaluate(options),
    },

    Text: {
      description:
        'A sequence of strings, annotated expressions and other Text expressions',
      signature: '(any*) -> string',
      examples: ['Text("Total: ", 42)'],
      evaluate: (ops, { engine: ce }) => {
        if (ops.length === 0) return ce.string('');
        const parts: string[] = [];
        for (const op of ops) {
          // Unwrap Annotated (strip style annotations)
          const unwrapped = isFunction(op, 'Annotated') ? op.op1 : op;
          if (isString(unwrapped)) parts.push(unwrapped.string);
          else {
            const evaluated = unwrapped;
            if (isString(evaluated)) parts.push(evaluated.string);
            else parts.push(evaluated.toString());
          }
        }
        return ce.string(parts.join(''));
      },
    },
  },
  {
    //
    // Structural operations that can be applied to non-canonical expressions
    //
    About: {
      description:
        'Return information about an expression as a dictionary: its kind ' +
        '(symbol, constant, function, number, string, expression), its ' +
        'static type and, when applicable, its name, value, signature, ' +
        'clause listing, attributes (the algebraic flags and `lazy`), ' +
        'description, examples, keywords, wikidata and url.',
      lazy: true,
      // `dictionary<any>` states that a `value` entry may legitimately be an
      // absence marker such as `Missing`. (The bare `dictionary` admits the
      // same values since 0.160.0, but leaves the value type open.)
      signature: '(any) -> dictionary<any>',
      parameters: [
        {
          description:
            'The expression to describe; it is not evaluated, so a name describes its definition.',
          sample: 'pi',
        },
      ],
      examples: ['About(Pi)'],
      evaluate: ([x], { engine: ce }) => {
        // Entries are collected in display order, then assembled into a
        // `Dictionary` expression (the documented contract: `About` yields a
        // dictionary, so its parts are addressable — `About(f)["type"]` —
        // rather than baked into one display string).
        const entries: [key: string, value: Expression][] = [];
        const add = (key: string, value: Expression | string): void => {
          entries.push([
            key,
            typeof value === 'string' ? ce.string(value) : value,
          ]);
        };
        // A list of strings, for the multi-valued entries.
        const addList = (key: string, values: readonly string[]): void => {
          if (values.length > 0)
            add(
              key,
              ce.function(
                'List',
                values.map((v) => ce.string(v))
              )
            );
        };
        // The `attributes` entry of an operator: its algebraic flags, then
        // `lazy` when its arguments are passed to it unevaluated (a `hold`
        // function, `Hold`, but also `Add` and `Multiply`, which
        // canonicalize their own arguments).
        const addAttributes = (op: BoxedOperatorDefinition): void => {
          const flags: string[] = (
            ['commutative', 'associative', 'idempotent', 'involution'] as const
          ).filter((f) => op[f] === true);
          if (op.lazy === true) flags.push('lazy');
          addList('attributes', flags);
        };

        if (isString(x)) {
          add('kind', 'string');
          add('type', 'string');
          add('value', x);
        } else if (isSymbol(x)) {
          // A held symbol operand is unbound: name it directly rather than
          // through its (quoted, raw) serialization.
          add('name', x.symbol);
          // A multi-clause function: list the clause set — signature per
          // clause, declaration order, with overlap/coverage annotations
          // (function-polymorphism design §4.6). This is the `methods(f)`
          // equivalent: "what does `f` currently dispatch to?".
          const clauses = clauseListing(ce, x.symbol);
          if (clauses !== undefined) {
            // ≥2 clauses by construction (§4.2): a single clause installs
            // as an ordinary function and has no clause listing — EXCEPT a
            // `hold` function, which always lives in clause storage as its
            // lone clause (see `FunctionClause.hold`, multi-clause.ts), also
            // when it holds only some parameters.
            const fnDef = ce.lookupDefinition(x.symbol);
            if (
              clauses.length === 1 &&
              multiClauseState(fnDef)?.clauses[0]?.hold === true
            )
              add(
                'kind',
                isOperatorDef(fnDef) && fnDef.operator.lazy === true
                  ? 'hold function (arguments are bound unevaluated)'
                  : 'hold function (held arguments are bound unevaluated)'
              );
            else
              add('kind', `multi-clause function (${clauses.length} clauses)`);
            add(
              'clauses',
              ce.function(
                'List',
                clauses.map((c) => ce.string(c))
              )
            );
            if (fnDef !== undefined && isOperatorDef(fnDef)) {
              const op = fnDef.operator;
              addAttributes(op);
              // The doc-comment description; the auto-generated clause-storage
              // description ("Multi-clause function (…)", "Hold function (…)")
              // is already conveyed by the `kind` entry above.
              const d = op.description;
              if (
                typeof d === 'string' &&
                !d.startsWith('Multi-clause function') &&
                !d.startsWith('Hold function')
              )
                add('description', d);
            }
          } else {
            // Look the name up in the current scope chain rather than
            // through `x.canonical.valueDefinition`: a constant declared
            // `holdUntil: 'never'` (`Half`, `ImaginaryUnit`) is SUBSTITUTED
            // by its value at canonicalization, so its canonical form is a
            // number literal with no value definition and the lookup is the
            // only route to its metadata.
            const symDef = ce.lookupDefinition(x.symbol);
            if (symDef !== undefined && isValueDef(symDef)) {
              const def = symDef.value;

              add('kind', def.isConstant ? 'constant' : 'symbol');
              // Canonicalizing binds the held symbol (`op.canonical` is
              // value-safe — for a substituted constant it yields the value
              // itself, whose type is the right report).
              const xc = x.canonical;
              add('type', xc.type.toString());
              // The value, when the symbol resolves to one distinct from
              // itself (a constant such as `Pi` evaluates to itself, so an
              // identical `value` entry would be noise). Compare by NAME:
              // `v.isSame(x)` is unreliably false here because `x` is the
              // raw held symbol while `v` is its bound canonical form.
              const v = xc.evaluate();
              if (!isSymbol(v) || v.symbol !== x.symbol) add('value', v);

              if (typeof def.description === 'string')
                add('description', def.description);
              else if (Array.isArray(def.description))
                add('description', def.description.join('\n'));
              addList('examples', def.examples ?? []);
              addList('keywords', def.keywords ?? []);
              if (def.wikidata) add('wikidata', def.wikidata);
              if (def.url) add('url', def.url);
            } else if (symDef !== undefined && isOperatorDef(symDef)) {
              // A FUNCTION name: a user-defined function (or a library
              // operator) reports its signature, its description — for a
              // user function, the doc comment written before the
              // definition — and its algebraic attributes.
              const op = symDef.operator;
              add('kind', 'function');
              add('signature', op.signature.toString());
              addAttributes(op);
              if (typeof op.description === 'string')
                add('description', op.description);
              else if (Array.isArray(op.description))
                add('description', op.description.join('\n'));
              addList('examples', op.examples ?? []);
              addList('keywords', op.keywords ?? []);
              if (op.wikidata) add('wikidata', op.wikidata);
              if (op.url) add('url', op.url);
            } else {
              add('kind', 'symbol');
              // Canonicalizing binds the held symbol without substituting
              // its value (`op.canonical` is value-safe), so the static
              // type is the declared/inferred one — the same report as
              // `Type(x)`.
              const xc = x.canonical;
              add('type', xc.type.toString());
              // Compare by NAME (see the value-definition branch above).
              const v = xc.evaluate();
              if (!isSymbol(v) || v.symbol !== x.symbol) add('value', v);
            }
          }
        } else if (isNumber(x)) {
          add('kind', 'number');
          add('type', x.type.toString());
          add('value', x);
        } else if (isFunction(x)) {
          add('kind', 'expression');
          // The held operand arrives non-canonical on the box/parse routes,
          // where its own `.type` is uninformative: report the type of the
          // canonical form, as `Type` does.
          add('type', x.canonical.type.toString());
        } else add('kind', 'unknown');

        // Evaluate the assembled expression: a `Dictionary` whose values are
        // not all literals (a symbolic `value`, say) only re-boxes as an
        // actual dictionary once its values are evaluated.
        return ce
          .function(
            'Dictionary',
            entries.map(([k, v]) =>
              ce.function('KeyValuePair', [ce.string(k), v])
            )
          )
          .evaluate();
      },
    },

    Head: {
      description: [
        'Return the head of an expression, the name of the operator.',
        'The expression is read as written, without evaluating it: the head of a call is the name of the function called, and the head of `xs[1]` is `At`. A variable stands for the value it holds. To read the head of the value of a call, store the value in a variable first.',
      ],
      lazy: true,
      signature: '(any) -> symbol',
      parameters: [
        {
          description:
            'The expression; a number gives its kind (`Integer`, `Real`, `Rational`, …), a symbol with no value `Symbol`.',
          sample: 'x^2',
        },
      ],
      examples: ['Head(x^2)'],
      canonical: (args, { engine: ce }) => {
        // **IMPORTANT** Head should work on non-canonical expressions
        if (args.length !== 1) return null;
        const op1 = args[0];
        // A symbol operand is NOT folded here: `Head(x)` reports the head of
        // the value bound to `x` at evaluation time (`x := a + 1` → `Add`),
        // so folding it to `Symbol` at canonicalization would be value-blind
        // — and would freeze `f(e) = Head(e)` to the literal `Symbol` at
        // definition time. Only an unbound symbol has head `Symbol`, and only
        // evaluation can tell.
        if (isSymbol(op1)) return ce._fn('Head', canonical(ce, args));
        return ce.expr({ sym: op1.operator });
      },
      evaluate: ([x], { engine: ce }) => {
        if (x === undefined) return ce.Missing;
        return ce.symbol(boundExpression(x).operator);
      },
    },

    Tail: {
      description: [
        'Return the tail of an expression, the operands of the expression.',
        'The expression is read as written, without evaluating it: the tail of a call is its arguments, not the operands of its value. Each operand is then evaluated, as an argument of a call is. A variable stands for the value it holds. To read the operands of the value of a call, store the value in a variable first.',
      ],
      lazy: true,
      signature: '(any) -> collection',
      parameters: [
        {
          description:
            'The expression whose operands are returned; an expression with no operands gives `Nothing`.',
          sample: 'max(a, b, c)',
        },
      ],
      examples: ['[Tail(Max(a, b, c))]'],
      canonical: (args, { engine: ce }) => {
        if (args.length !== 1) return null;
        const op1 = args[0];
        if (isFunction(op1)) {
          // The operand is as written, so a sum of three terms parsed as a
          // chain of binary calls (the Epsil `a + b + c` is
          // `Add(Add(a, b), c)`) has two operands. An associative operator
          // has the operands of the nested calls of itself, as in the
          // canonical form, and the terms keep the order as written.
          const def = ce.lookupDefinition(op1.operator);
          const ops =
            isOperatorDef(def) && def.operator.associative
              ? flatten(op1.ops, op1.operator, false)
              : op1.ops;
          return ce._fn('Sequence', ops);
        }
        return ce._fn('Tail', canonical(ce, args));
      },
      // **IMPORTANT** Tail should work on non-canonical expressions
      evaluate: ([x], { engine: ce }) => {
        x = boundExpression(x);
        return isFunction(x) ? ce._fn('Sequence', x.ops) : ce.Nothing;
      },
    },

    Spread: {
      description: [
        'Spread(t): splice the elements of the tuple or finite list `t` into',
        'the enclosing argument list (Epsil surface syntax: `f(...t)`).',
        'A literal tuple or list splices at canonicalization; a symbolic argument is',
        'spliced by the enclosing call at evaluation (step 0 of the evaluate',
        'path), which re-validates the resulting arity.',
      ],
      lazy: true,
      signature: '(any) -> unknown',
      examples: ['Max(...(4, 9, 2))'],
      canonical: (args, { engine: ce }) => {
        if (args.length !== 1) return null;
        // `op.canonical` is value-safe: it binds structure but does not
        // substitute assigned symbol values, so `f(...p)` keeps `p` intact
        // until evaluation.
        const op1 = args[0].canonical;
        if (isFunction(op1, 'Tuple')) return ce._fn('Sequence', [...op1.ops]);
        return ce._fn('Spread', [op1]);
      },
      // Normally consumed by the enclosing call before its own evaluation; a
      // bare `Spread(t)` evaluated directly resolves to a `Sequence`, which
      // splices if it lands in an argument list.
      evaluate: ([x], { engine: ce }) => {
        const v = x.canonical.evaluate();
        if (isFunction(v, 'Tuple') || isFunction(v, 'List'))
          return ce._fn('Sequence', [...v.ops]);
        return undefined;
      },
    },

    NamedArgument: {
      description: [
        'NamedArgument(name, value): one named argument of a call (Epsil',
        'surface syntax: `f(rate: 0.05)`).',
        'A parse-level carrier, like `Spread`, but one that never',
        'survives: the enclosing call consumes it at canonicalization,',
        'permuting the written arguments into the order its callee declares.',
        'Reaching this definition therefore means the carrier was NOT',
        'consumed — the callee supplied no parameter names to match — which',
        'is the `argument-names-unavailable` error.',
      ],
      lazy: true,
      signature: '(string, any) -> nothing',
      examples: ['((x, y) => x - y)(y: 2, x: 10)'],
      // Consumed by `makeCanonicalFunction` (see
      // `boxed-expression/named-arguments.ts`) before this handler could run,
      // for every callee whose declaration supplies parameter names — a single
      // signature or an overload set, whose arms are permuted individually.
      // What is left is the set of callees that supply none: an unknown or
      // forward-referenced name, a value declared with the bare `function`
      // wildcard, a non-symbol callee applied through `Apply` (sub-ruling R4),
      // and a carrier written outside any call. All four report the same
      // thing — the names could not be checked — so one handler covers them.
      //
      // MUST stay: a `lazy` operator with no `canonical` handler is inert on
      // the box and parse routes, and the carrier would then survive into a
      // canonical expression instead of erroring.
      canonical: (args, { engine: ce }) => {
        const nameOp = args[0];
        const name =
          nameOp !== undefined && isString(nameOp)
            ? (nameOp.string ?? undefined)
            : undefined;
        return ce.error([
          'argument-names-unavailable',
          name ?? '',
          'the callee has no declaration with parameter names to match; call it with positional arguments',
        ]);
      },
    },

    Optional: {
      description: [
        'Optional(param, default): a parameter of a function literal with a',
        'default value (Epsil surface syntax: `(x, k = 2) => x * k`).',
        'A call that leaves out the argument of the parameter receives the',
        'default. `param` is a symbol or `Typed(symbol, type)`; `default` is a',
        'number, a string, `True`, `False`, a symbol, `[]` or `{}`.',
        'A parse-level carrier, like `Spread`: only the parameter list of a',
        '`Function` literal reads it. Anywhere else it is the',
        '`unexpected-argument` error.',
      ],
      lazy: true,
      signature: '(any, any) -> nothing',
      examples: ['((x, k = 2) => x * k)(3)'],
      // The parameter list of a `Function` literal is read by
      // `canonicalFunctionLiteralArguments()` (`function-utils.ts`), which
      // keeps the `Optional` wrapper without canonicalizing it through this
      // handler. A lazy operator with no `canonical` handler would be inert
      // and survive into a canonical expression, so this handler must stay.
      canonical: (args, { engine: ce }) =>
        ce.error(
          [
            'unexpected-argument',
            'a default value is allowed only on a parameter of a function literal',
          ],
          ce._fn('Optional', [...args], { canonical: false }).toString()
        ),
    },

    Identity: {
      description: 'Return the argument unchanged',
      signature: '(T) -> T where T',
      parameters: [{ description: 'The value to return.', sample: 'x + 1' }],
      examples: ['Identity(x + 1)'],
      evaluate: ([x]) => x,
    },

    Composition: {
      description:
        'The composition of functions, applied right to left: ' +
        '`Composition(f, g, h)(x)` is `f(g(h(x)))`',
      examples: ['Composition(Sin, Exp)(0)', 'Composition(f, g)(x)'],
      // Building a composition only stores its steps: no step is applied
      // until the composition is. Without this flag the effect channels read
      // each step as an invoking position, so a function that only returns
      // `Composition(Random, Sin)` was typed as drawing a random number. The
      // effects of the steps are in the signature of the composition (its
      // `type` handler), and an application of it carries them.
      invokes: false,
      signature: '(function*) -> function',
      parameters: [
        {
          description:
            'A step of the composition; the rightmost step is applied first, and no step gives the identity function.',
          sample: 'sin',
        },
      ],
      // The type is that of the rightmost step's parameters and the leftmost
      // step's result, when each step's signature is known. An application
      // of the composition applies every step, so its effects are the union
      // of the effects of all the steps, read from every signature of every
      // step (a step with no signature contributes nothing, as an operand of
      // an invoking position does). The field is left out when that union is
      // empty, as on a pure signature with no annotation.
      //
      // When the precise signature cannot be given, the type is the generic
      // `function`, unless a step has effects: it is then `(any*) E -> any`
      // with those effects `E`. The `Composition` operator does not invoke
      // its steps (`invokes: false`), so its type is the only record of
      // them, and the generic `function` would read as pure.
      type: (ops, { engine: ce }) => {
        if (ops.length === 0) return undefined;
        const arms = ops.map((op) => signatureArms(op.type));
        const effects = arms.reduce(
          (acc, a) =>
            (a ?? []).reduce(
              (inner, arm) => unionEffectSets(inner, arm.effects),
              acc
            ),
          undefined as FunctionSignature['effects']
        );
        const hasEffects =
          effects === 'any' || (effects !== undefined && effects.length > 0);
        const generic = hasEffects
          ? BoxedType.forResult(
              {
                kind: 'signature',
                variadicArg: { type: 'any' },
                variadicMin: 0,
                effects,
                result: 'any',
              },
              ce._typeResolver
            )
          : undefined;
        if (arms.some((a) => a === undefined || a.length !== 1)) return generic;
        const first = arms[0]![0];
        const last = arms[ops.length - 1]![0];
        if (first.typeParams?.length || last.typeParams?.length) return generic;
        // Each step before the last is applied to the single result of the
        // step after it. A step that needs more than one argument is then a
        // partial application that returns a function, and a step that takes
        // no argument refuses it, so the result of the first step is not the
        // result of the composition: the type is the generic one.
        // The bounds are read as `validateArguments` reads a signature: the
        // optional parameters are filled before a variadic one.
        const takesOneArgument = (arm: FunctionSignature): boolean => {
          const required = arm.args?.length ?? 0;
          const optional = arm.optArgs?.length ?? 0;
          if (arm.variadicArg !== undefined) {
            const variadicMin = arm.variadicMin ?? 0;
            return (
              (variadicMin > 0
                ? required + optional + variadicMin
                : required) <= 1
            );
          }
          return required <= 1 && required + optional >= 1;
        };
        if (arms.slice(0, -1).some((a) => !takesOneArgument(a![0])))
          return generic;
        // A step whose parameter does not admit the whole result of the step
        // after it can broadcast over that result: `Sin` maps over the list
        // that `Range(1, 3)` returns, so `Composition(Sin, Range)` returns a
        // list, not the number `Sin` declares. The precise signature is
        // given only when the result of each step is a subtype of the type
        // of the single parameter of the step before it, or is a number that
        // can match that type. A number is not a collection, so it is never
        // broadcast over: `Exp` returns a `number`, which is not a subtype of
        // the `complex | quantity` parameter of `Sin` (it admits `NaN`), and
        // `Sin(Exp(x))` is typed `number` as a direct call.
        for (let i = 0; i < arms.length - 1; i++) {
          const outer = arms[i]![0];
          const param =
            outer.args?.[0] ?? outer.optArgs?.[0] ?? outer.variadicArg;
          const inner = arms[i + 1]![0].result;
          if (
            param === undefined ||
            !(
              isSubtype(inner, param.type) ||
              (isSubtype(inner, 'number') && couldMatch(inner, param.type))
            )
          )
            return generic;
        }
        const sig: FunctionSignature = { ...last, result: first.result };
        delete sig.effects;
        if (hasEffects) sig.effects = effects;
        return BoxedType.forResult(sig, ce._typeResolver);
      },
      // Nested compositions flatten, `Identity` steps drop, the empty
      // composition is `Identity` and a single step is itself, as in
      // Wolfram's `Composition`.
      canonical: (args, { engine: ce }) => {
        const steps = args
          .flatMap((arg) => {
            const op = arg.canonical;
            return isFunction(op, 'Composition') ? op.ops : [op];
          })
          .filter((op) => !isSymbol(op, 'Identity'));
        if (steps.length === 0) return ce.symbol('Identity');
        // A single step stands for the composition, so it is checked as a
        // step of a longer composition is by the signature: a step whose
        // type is known and cannot be a function (`Composition(3)`) is an
        // `incompatible-type` error, not the value `3`. A step whose type is
        // `unknown` or `any` can still be a function and is kept.
        if (steps.length === 1) {
          const [step] = steps;
          if (step.type.isUnknown || step.type.type === 'any') return step;
          return checkType(ce, step, 'function');
        }
        return ce._fn('Composition', steps);
      },
    },
  },
  {
    // `["Module", name]` names the definition of `name` in the system scope,
    // where the standard library and the libraries of the constructor's
    // `libraries` option are installed, also in a scope where a local
    // definition shadows the name (`Pi` declared and assigned `3` in a block).
    // The serializers write it when the bare name would read another
    // definition (`hidesLibraryBinding()`, `library-shadowing.ts`), so that a
    // MathJSON round trip in that scope keeps the value. Epsil writes it
    // `std::pi`.
    //
    // There is no node of this kind in a canonical expression: the canonical
    // form is the symbol bound to the library definition. A call
    // `["Apply", ["Module", "Floor"], x]` is the call `Floor(x)` bound to the
    // library operator, also where `Floor` is shadowed: there it is boxed by
    // `ce._libraryCall()`, which boxes the arguments in the current scope
    // (`shadowsQualifiedName()`, `function-utils.ts`).
    //
    // `["Module", name, id]`, with a string `id`, names `name` in the file
    // module whose canonical identity is `id`: its canonical form is the
    // symbol bound in the scope of the module, or the free name whose home
    // is that scope (`ce._moduleSymbol()`). The serializers write it for a
    // name of a module that the bare name would not reach
    // (`moduleQualifier()`, `library-shadowing.ts`). When the engine has no
    // scope for `id` (`module-registry.ts`), it is the error
    // `module-not-loaded`.
    //
    // `["Module", name, g]`, with a symbol `g`, names the member `name` of
    // the namespace `g` (`import "./geometry.epsil" as g`, `g::name` in
    // Epsil, `bindNamespace()`, `import-views.ts`): its canonical form is
    // the one of `["Module", name, id]` for the module of the member. A name
    // that the module does not export is the error `import-not-exported`,
    // and a `g` that no scope binds as a namespace the error
    // `unknown-module`. The qualifier is a module name, as `std` is: a
    // local `g` that is not a namespace does not hide the namespace
    // (`namespaceMembers()`). Any other second operand is an
    // `unexpected-argument` error.
    Module: {
      description:
        'The definition of a name in the standard library, also where a local definition shadows the name, in the file module whose identity is the second operand, or in the namespace that the second operand, a symbol, names',
      // The operand is a NAME, not a reference: canonicalizing it would bind
      // it to the local definition, or declare it when it is not defined.
      lazy: true,
      signature: '(symbol, string?) -> unknown',
      examples: ['Module(Pi)', 'Apply(Module(Floor), 2.5)'],
      canonical: (ops, { engine: ce }) => {
        // `["Module", name, g]`, with a symbol `g`: the member `name` of the
        // namespace `g` (`import "./geometry.epsil" as g`, `g::name` in
        // Epsil), the name in the scope of its module.
        const namespace = ops.length === 2 ? sym(ops[1]) : undefined;
        if (namespace !== undefined) {
          const name = sym(ops[0]);
          const members = namespaceMembers(ce.context.lexicalScope, namespace);
          if (name === undefined || members === undefined)
            return ce.function('Error', [
              ce.string('unknown-module'),
              ce.string(namespace),
            ]);
          const member = members.get(name);
          if (member === undefined)
            return ce.error(['import-not-exported', name, namespace]);
          // The name in the module of the member: the form
          // `["Module", name, id]`. A namespace whose scopes are not scopes
          // of a module (`noteModuleScope()`) is not loaded.
          const local = member.name ?? name;
          const def = member.scope.bindings.get(local);
          if (
            def !== undefined &&
            moduleOfName(local, def, undefined) === undefined
          )
            return ce.error(['module-not-loaded', namespace]);
          const own = ce._moduleSymbol(local, member.scope);
          markQualifiedName(own);
          return own;
        }
        const module =
          ops.length === 2 && isString(ops[1]) ? ops[1].string : undefined;
        if (module !== undefined) {
          const name = sym(ops[0]);
          if (name === undefined)
            return ce._fn('Module', [
              ce.typeError('symbol', ops[0].type, ops[0]),
              ops[1],
            ]);
          const scope = registeredModuleScope<Scope>(ce, module);
          if (scope === undefined)
            return ce.function('Error', [
              ce.string('module-not-loaded'),
              ce.string(module),
            ]);
          const own = ce._moduleSymbol(name, scope);
          // The repair that points every occurrence of a parameter name in
          // a body at the parameter (`rebindToBindings()`, `binders.ts`)
          // keeps a marked node bound to the module.
          markQualifiedName(own);
          return own;
        }
        // Each extra operand is an `unexpected-argument` error, also when
        // `ce.strict` is false: `checkArity()` then keeps the operands as
        // they are, and the node would be a valid `Module` node that names
        // nothing.
        if (ops.length !== 1)
          return ce._fn('Module', [
            ...(ops.length === 0 ? [ce.error('missing')] : [ops[0]]),
            ...ops
              .slice(1)
              .map((x) => ce.error('unexpected-argument', x.toString())),
          ]);
        const name = sym(ops[0]);
        if (name === undefined)
          return ce._fn('Module', [
            ce.typeError('symbol', ops[0].type, ops[0]),
          ]);
        // The error holds the name as written (a symbol that is not bound),
        // as `ce.error()` holds an expression site.
        const library = ce._librarySymbol(name);
        if (library === undefined)
          return ce.function('Error', [
            ce.string('not-a-library-name'),
            ops[0],
          ]);
        // Where a local definition shadows the name (a parameter `Pi` of the
        // function literal whose body is canonicalized), the symbol is a new
        // node, marked as a qualified name: the repair that points every
        // occurrence of a parameter name in the body at the parameter
        // (`rebindToBindings()`, `binders.ts`) keeps a marked node bound to
        // the library definition. The interned symbol (`ce.Pi`) is shared,
        // so it cannot be marked.
        if (isSymbol(library) && shadowsLibraryName(ce, name)) {
          const own = ce._bindingSymbol(
            name,
            ce._evalContextStack[0].lexicalScope
          );
          if (own !== undefined) {
            markQualifiedName(own);
            return own;
          }
        }
        return library;
      },
    },

    Apply: {
      description: 'Apply a function to a list of arguments',
      // An application route: it decides what an `Error` argument means
      // (rung 2 — `apply()` bubbles it) instead of freezing with it.
      inspectsErrors: true,
      // The callee may be a named function, a function literal, or — the
      // constant-nullary shorthand `Apply(3, 5)` is `3`, and an expression
      // is a shorthand literal (`Apply(x + 1, 2)` is `3`) — any expression
      // at all (`apply()`, `boxed-expression/function-utils.ts`). The
      // declared parameter says so, because the boxing validation seam
      // checks a canonical-handler head against its declaration. The
      // arguments are `any` as well: a `Nothing` argument is bound like any
      // other. One callee is read as the name of a term, not as a value: a
      // subscript on the index of a sum (`Apply(Subscript(w, k), 4)` in the
      // body of `Sum(…, Limits(k, 1, 2))`, the form of `w_k(4)`) is, in each
      // term, the juxtaposition `w_1(4)`: a call when `w_1` is a function or
      // has no definition, a product when it has a value (`subscriptedTerm()`).
      signature: '(name:any, arguments:any*) -> unknown',
      parameters: [
        {
          description:
            'The function: a name or a function literal; another expression is read as a function of its free variables.',
          sample: 'sqrt',
        },
        {
          description:
            'An argument; a function literal maps over a list argument at a parameter declared broadcastable<T>.',
          sample: '16',
        },
      ],
      examples: ['Apply(Sqrt, 16)'],
      // An ANONYMOUS application instantiates its callee's `where` clause here
      // (generic-function-literals design §2.5). This is the one application
      // seam that crosses NO symbol/definition boundary — the callee is an
      // expression, so neither the operator-def nor the value-def arm of
      // `boxed-function.ts`'s `type()` runs — and `functionResult` of a polytype
      // hands back the OPEN result, which must never escape as a `.type` (§4.2).
      // Left alone it degraded to `unknown`: `Apply(x => x, 5)` typed
      // `unknown` while `f(5)` under the same signature typed `integer`. The
      // application-head spelling `[⟨literal⟩, 5]` canonicalizes to `Apply`, so
      // it is covered by the same line.
      // Same solver as the value-definition arm, but NOT its `threadable`
      // gate: a GENERIC callee binds each argument WHOLE — `T` binds the
      // collection itself, and there is no wrap on this route to put a rank
      // back — so no position is lift-admitted here and the D10 element
      // bind (§4.4) must not fire. A ground function literal with scalar
      // parameters maps over a collection argument instead, like a named
      // user function (`applyLiteralMaps`, user decision 2026-09-26):
      // `Apply(x ↦ (x, x), [1, 2])` is `[(1, 1), (2, 2)]`. A ground callee
      // that does not map yields `undefined` here and falls through to
      // `functionResult`.
      //
      // The solve runs over the descriptors' solver view
      // (`actualOfDescriptor`), which answers the same five reads off a
      // descriptor that the expression route answers off an operand
      // expression (`instantiatedResultTypeOverActuals`,
      // `boxed-expression/generic-instantiation.ts`).
      type: ([fn, ...args], context) => {
        return BoxedType.forResult(
          anonymousApplicationType(fn, args, context),
          context.engine._typeResolver
        );
      },
      canonical: (args, { engine: ce }) => {
        // A missing callee is an `Error("missing")` operand (`checkArity()`).
        if (args.length === 0) return ce._fn('Apply', checkArity(ce, args, 1));
        const qualified = qualifiedMemberCall(ce, args);
        if (qualified !== undefined) return qualified;
        const s = sym(args[0]);
        if (s) {
          // A callee bound to the library definition of its name (the
          // canonical form of `["Module", "Floor"]`): where the name is
          // shadowed (a user function or a parameter `Floor`), a call by name
          // would read the shadow. The call of a library operator is the
          // call bound to the library operator (`ce._libraryCall()`), and the
          // call of a library constant stays an `Apply`, evaluated from the
          // values of its arguments (`shadowsQualifiedName()`,
          // `function-utils.ts`).
          const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(s);
          const callee = args[0];
          if (
            library !== undefined &&
            isSymbol(callee) &&
            (callee.operatorDefinition !== undefined
              ? 'operator' in library &&
                callee.operatorDefinition === library.operator
              : 'value' in library && callee.valueDefinition === library.value)
          ) {
            if (shadowsQualifiedName(ce, s, library, ce.context.lexicalScope)) {
              if (!('operator' in library)) return ce._fn('Apply', args);
              // The boxing of `Apply` gives a callee written `Module(name)`,
              // in parentheses or not, or boxed already, to
              // `ce._libraryCall()` with the arguments as written
              // (`makeCanonicalFunctionCore()`, `box.ts`). Here the callee
              // is another form that canonicalizes to the library symbol,
              // and the arguments are canonical in the current scope
              // already. A library operator that holds or binds an operand
              // must read its operands as written (the index `k` of
              // `Sum(k, Limits(k, 1, 3))` must not be declared in the
              // current scope), so this call is an error. An operator that
              // declares the role `value` for each operand (`Equal`, `List`,
              // lazy or not) reads the canonical arguments. A lazy operator
              // that declares no roles is read as one that holds its
              // operands.
              const op = library.operator;
              if (
                op.scoped ||
                op.bindingSites !== undefined ||
                (op.operands !== undefined
                  ? !op
                      .operands(args.slice(1))
                      .every((role) => role.kind === 'value')
                  : op.lazy)
              )
                return ce.error(['qualified-call-arguments-canonical', s]);
              const call = ce._libraryCall(s, args.slice(1));
              if (call !== undefined) return call;
            }
          }
          // A qualified callee of a file module (the canonical form of
          // `["Module", "f", id]`, boxed before the call) keeps its binding:
          // a call by name would read `f` in the current scope. The call is
          // made in the module scope of the callee's own definition, or of
          // its home, not in the scope that the registry now holds for `id`.
          // A constant that holds a function stays the callee of the
          // `Apply`.
          if (isQualifiedName(callee) && isSymbol(callee)) {
            const module = moduleOfName(
              s,
              callee.operatorDefinition ?? callee.valueDefinition,
              (callee as { _homeScope?: object })._homeScope
            );
            if (module !== undefined)
              return (
                ce._moduleCall(
                  module.name,
                  args.slice(1),
                  module.scope as Scope
                ) ?? ce._fn('Apply', args)
              );
          }
          // The callee keeps the constant that a later program declared again,
          // and a function value keeps its function: the name can be the one
          // that the statement declares (`let f = wrap(f)`).
          const own =
            isSymbol(callee) &&
            (callee as { _isFunctionValue?: boolean })._isFunctionValue === true
              ? callee.operatorDefinition
              : undefined;
          const named = own === undefined ? undefined : ce.lookupDefinition(s);
          const kept =
            replacedProgramConstant(callee) ??
            (own === undefined ||
            (named !== undefined &&
              'operator' in named &&
              named.operator === own)
              ? undefined
              : { operator: own });
          const call = (): Expression => {
            const result = ce.function(s, args.slice(1));
            if (own !== undefined && isFunction(result, s))
              (
                result as { _keepFunctionValue?: () => void }
              )._keepFunctionValue?.();
            return result;
          };
          return kept === undefined
            ? call()
            : withBorrowedBinding(ce, s, kept, call);
        }
        // A `Nothing` argument is bound like any other: `Apply(f, Nothing)`
        // is `f(Nothing)`.
        let callArgs: ReadonlyArray<Expression> = args.slice(1);
        // An inline literal callee with parameters that have a default value
        // (`((x, k = 2) => x * k)(3)`): a call that supplies the required
        // parameters receives the default of each parameter it leaves out,
        // so the canonical form is `Apply(⟨literal⟩, 3, 2)`, as for a call of
        // a declared function. A `Spread` operand leaves the number of
        // arguments unknown until it is spliced at evaluation, where the
        // application fills the defaults (`apply()`).
        if (
          isFunction(args[0], 'Function') &&
          !callArgs.some((x) => isFunction(x, 'Spread'))
        )
          callArgs = literalArgumentsWithDefaults(
            args[0].ops.slice(1),
            callArgs
          );
        // An argument that certainly does not match a parameter the literal
        // annotates is its `incompatible-type` error, as for a call of a
        // named function assigned the same literal
        // (`validatedLiteralApplicationOperands`).
        return ce._fn('Apply', [
          args[0],
          ...(validatedLiteralApplicationOperands(ce, args[0], callArgs) ??
            callArgs),
        ]);
      },
      // The two handlers run the same steps, in the same order
      // (`applyBeforeApplication`, `applyApplicationOptions`,
      // `applyAfterApplication`). They differ only in how they evaluate the
      // cells of a mapped application and the application itself: the
      // asynchronous handler awaits them, so that an operator in the body
      // that has only an `evaluateAsync` handler is evaluated.
      evaluate: (ops, { numericApproximation, engine, expression }) => {
        const term = subscriptedTerm(engine, expression, ops.slice(1));
        if (term !== undefined) return term.evaluate({ numericApproximation });
        const removable = removableDerivativeOfApply(expression, ops.slice(1));
        if (removable !== undefined)
          return numericApproximation ? removable.N() : removable;
        const lifted = liftedApplyRestrictions(engine, ops);
        if (lifted !== undefined) {
          if (lifted.guards.some((g) => isSymbol(g, 'False')))
            return engine.Missing;
          return heldApplication(
            lifted.call.evaluate({ numericApproximation }),
            lifted.guards
          );
        }
        const before = applyBeforeApplication(
          engine,
          ops,
          numericApproximation
        );
        if (isApplyCells(before)) {
          const results: Expression[] = [];
          const evaluateCell = (call: Expression) =>
            call.evaluate({ numericApproximation });
          const run = !numericApproximation
            ? walkInvariantApplicable(ops[0], evaluateCell)
            : evaluateCell;
          for (
            let call = before.nextCall();
            call !== undefined;
            call = before.nextCall()
          )
            // A cell can still contain an unevaluated argument. If evaluating
            // it can write state, run it outside the invariant walk.
            results.push(
              run !== evaluateCell && call.isPure
                ? run(call)
                : evaluateCell(call)
            );
          return applyCellsValue(engine, before, results, numericApproximation);
        }
        if (before !== undefined) return before;
        // An argument that is a finite lazy collection with an effect is
        // listed, as for a named function (CE-3190).
        const result = apply(
          ops[0],
          listedHostArguments(
            engine,
            ops.slice(1),
            numericApproximation === true,
            true
          ),
          applyApplicationOptions(engine, ops, expression, numericApproximation)
        );
        // A closed form that is `0/0` at the point: the value from the series.
        const series = seriesDerivativeOfApply(
          expression,
          ops.slice(1),
          result
        );
        if (series !== undefined)
          return numericApproximation ? series.N() : series;
        return applyAfterApplication(result, ops, numericApproximation);
      },
      // After an `await`, the evaluation context of this evaluation is no
      // longer current, so each step that follows one runs in
      // `withEvaluationContext`, as in the handler of `ApplyWhole`.
      evaluateAsync: async (ops, options) => {
        const { numericApproximation, engine, expression } = options;
        const inContext = <T>(fn: () => T): T =>
          engine.withEvaluationContext(options, fn);
        const term = subscriptedTerm(engine, expression, ops.slice(1));
        if (term !== undefined)
          return term.evaluateAsync(awaitedOperandOptions(options));
        const removable = removableDerivativeOfApply(expression, ops.slice(1));
        if (removable !== undefined)
          return numericApproximation ? removable.N() : removable;
        const lifted = liftedApplyRestrictions(engine, ops);
        if (lifted !== undefined) {
          if (lifted.guards.some((g) => isSymbol(g, 'False')))
            return engine.Missing;
          const value = await lifted.call.evaluateAsync(
            awaitedOperandOptions(options)
          );
          return inContext(() => heldApplication(value, lifted.guards));
        }
        const before = applyBeforeApplication(
          engine,
          ops,
          numericApproximation
        );
        if (isApplyCells(before)) {
          const results: Expression[] = [];
          while (true) {
            const call = inContext(() => before.nextCall());
            if (call === undefined) break;
            results.push(
              await inContext(() =>
                call.evaluateAsync(awaitedOperandOptions(options))
              )
            );
          }
          return inContext(() =>
            applyCellsValue(engine, before, results, numericApproximation)
          );
        }
        if (before !== undefined) return before;
        // With `awaitStatements`, `apply()` answers a `Promise` for a
        // function literal or a composition, and an expression when it
        // declines to await (an argument with a free symbol).
        const args = listedHostArguments(
          engine,
          ops.slice(1),
          numericApproximation === true,
          true
        );
        const result = await apply(ops[0], args, {
          ...awaitedOperandOptions(options),
          ...applyApplicationOptions(
            engine,
            ops,
            expression,
            numericApproximation
          ),
          awaitStatements: true,
        });
        return inContext(() => {
          const series = seriesDerivativeOfApply(
            expression,
            ops.slice(1),
            result
          );
          if (series !== undefined)
            return numericApproximation ? series.N() : series;
          return applyAfterApplication(result, ops, numericApproximation);
        });
      },
    },

    // Engine-internal: apply a function to arguments, each bound WHOLE. The
    // per-element call of a declared `broadcastable<T>` map uses it (the
    // eager loop, `declaredBroadcastElement` in `boxed-function.ts`, and the
    // lazy `Map`, `lazyBroadcastMap` in `collection-utils.ts`): its element is
    // bound whole by the declaration, whatever its shape, while `Apply` of a
    // function literal maps over a collection argument at its
    // `broadcastable<T>` parameters (`applyLiteralMaps`). `(broadcastable<value>)
    // -> unknown` assigned `x ↦ (x, x)` and called with `[[1, 2], [3, 4, 5]]`
    // is `[([1,2], [1,2]), ([3,4,5], [3,4,5])]` for any size of the source.
    ApplyWhole: {
      description:
        'Apply a function to arguments, each bound whole (engine-internal).',
      inspectsErrors: true,
      signature: '(name:any, arguments:any*) -> unknown',
      parameters: [
        {
          description: 'The function: a name or a function literal.',
          sample: 'x => (x, x)',
        },
        {
          description:
            'An argument, bound whole: a list argument is not mapped over.',
          sample: '[1, 2]',
        },
      ],
      examples: ['ApplyWhole(x => (x, x), [1, 2])'],
      type: ([fn], { engine }) =>
        BoxedType.forResult(
          (fn && functionResult(fn.type)) ?? 'unknown',
          engine._typeResolver
        ),
      evaluate: (ops, options) => {
        const { numericApproximation } = options;
        // The name of an operator with an `evaluate` handler whose
        // `broadcastable<T>` positions are mapped by its per-position plan
        // (`handlerBroadcastPlan`) is applied with each argument bound
        // whole: it is the element of that map.
        const whole = operatorWholeCall(ops[0], ops.slice(1));
        if (whole !== undefined)
          return whole.evaluate(awaitedOperandOptions(options));
        const result = apply(ops[0], ops.slice(1), { mapElement: true });
        // An argument that the literal refuses is the value, as for `Apply`
        // (`applyAfterApplication`): a cell that waited
        // (`ApplyOptions.mapElement`) is evaluated again after its symbol
        // gets a value.
        const refused = refusedLiteralArgumentError(
          result,
          ops.slice(1),
          'ApplyWhole',
          1
        );
        if (refused !== undefined) return refused;
        // A cell that waits is an `ApplyWhole` again: its `N()` would
        // evaluate this handler again, with no end.
        if (isFunction(result, 'ApplyWhole')) return result;
        return numericApproximation ? result.N() : result;
      },
      evaluateAsync: async (ops, options) => {
        const whole = operatorWholeCall(ops[0], ops.slice(1));
        if (whole !== undefined)
          return whole.evaluateAsync(awaitedOperandOptions(options));
        const result = await apply(ops[0], ops.slice(1), {
          ...awaitedOperandOptions(options),
          awaitStatements: true,
          mapElement: true,
        });
        return options.engine.withEvaluationContext(
          options,
          () =>
            refusedLiteralArgumentError(
              result,
              ops.slice(1),
              'ApplyWhole',
              1
            ) ??
            (options.numericApproximation && !isFunction(result, 'ApplyWhole')
              ? result.N()
              : result)
        );
      },
    },

    // Pipeline application: `Pipe(x, f)` gives the value `x` to the stage
    // `f`. A stage that is a call (`Take(10)`, `Take(_, 10)`) is that call
    // with `x` in its slot. A stage that is a function literal or the name
    // of a function (`Pipe(5, Sin)` → `Sin(5)`) is called with `x`, or, when
    // `x` is an indexed collection and the stage takes one of its elements,
    // applied to each element: `Filter(x, f)` for a predicate, `Map(f, x)`
    // for any other function (`pipeRoute`). Chains produced by the Epsil
    // `|>`/`~>` operators arrive left-associated (`Pipe(Pipe(a, f), g)`) and
    // reduce naturally, inner stage first.
    Pipe: {
      description: [
        'Pass a value to a function or rewrite a formula with rules.',
        'A set tests membership or filters a sequence. A dictionary looks up one or more keys.',
        'A tuple or nonempty dictionary of functions passes the whole input to each in order.',
        'An unbound unit expression, or a unit written as a string literal (`"min"`), converts a quantity to that unit.',
        '`Pipe(x, f)` calls `f(x)`. When `x` is a list and `f` takes one of its elements,',
        'the pipe applies `Filter(x, f)` when `f` returns a boolean and `Map(f, x)` otherwise.',
        'A known rule stage matches the written formula, taking the value of',
        'a bare name or a preceding pipe. A dynamic stage takes the evaluated input.',
      ],
      // A lazy stage owns its input. For a symbolic formula, pipeStep
      // makes the topic a value request in the formula slot.
      lazy: true,
      // An application route, like `Apply`: it decides what an `Error` topic
      // means (rung 2 — `apply()` bubbles it) instead of freezing with it.
      inspectsErrors: true,
      signature:
        '(value, function | set | tuple | dictionary | expression<By> | expression<Rule> | collection<expression<Rule>>) -> unknown',
      examples: ['Pipe([3, 1, 2], Sort)', '16 |> Sqrt', '1..20 |> IsPrime'],
      // A pipe whose stage is applied to each element of the piped value has
      // the type of that `Filter` or `Map` (`pipeElementwiseType`). Otherwise
      // `Pipe(x, f)` is `f(x)`, so its type is `f`'s result type — EXCEPT
      // when the call maps at a parameter declared `broadcastable<T>`
      // (`pipeImplicitMapType`), where the pipe is a collection of that
      // result rather than the result itself, and when the stage is a call
      // that gets the piped value as an implicit argument
      // (`pipeImplicitTopicCallType`), where the pipe is that completed call.
      // A stage that is the name of a library operator (`16 |> Sqrt`) or of
      // a user function (`t |> nr`) is typed as the call of that function
      // (`pipeNamedStageType`).
      type: ([x, f], context) =>
        BoxedType.forResult(
          f
            ? (pipeElementwiseType(context, x, f) ??
                pipeImplicitMapType(context, x, f) ??
                pipeShorthandApplicationType(context, x, f) ??
                // Complete a partial call such as Divide(1) before asking
                // for the held stage's result as a possible container.
                pipeImplicitTopicCallType(context, x, f) ??
                pipeContainerResult(context, x, f) ??
                pipeNamedStageType(context, x, f) ??
                functionResult(f.type) ??
                'unknown')
            : undefined,
          context.engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 2) return ce._fn('Pipe', checkArity(ce, ops, 2));
        const provider = bindHeldName(ce, ops[1]) ?? ops[1];
        if (orderingStage(ce, provider))
          return sortBy(ce, ops[0].canonical, provider.canonical);
        const unit = pipeUnit(ce, ops[1]);
        if (unit) {
          const input = ops[0].canonical;
          if (knownUnitlessNumber(ce, input))
            return unitlessPipe(ce, input, ops[1]);
          if (!input.type.matches('quantity') && !isFunction(input, 'Quantity'))
            return ce._fn('Pipe', [input, ops[1]]);
          return libraryFunction(ce, 'UnitConvert', [input, unit]);
        }
        const invalidBranch = invalidPipeBranches(ops[1]);
        if (invalidBranch) return invalidBranch;
        if (knownRuleStage(ce, provider))
          return ruleStageCall(ce, ops[0], provider);
        // Reject early only a statically-refutable rhs: a bare number or
        // boolean literal can never become applicable, so wrap it in an
        // `incompatible-type` error (mirroring non-lazy signature validation).
        // A string literal is a unit stage, handled above.
        // Deferral is correct for everything else: definitions may arrive
        // between canonicalization and evaluation, held operands are
        // deliberately unbound per the lazy contract, and a non-refutable type
        // is accepted under overlap-deferred validation (§D6.2). We do not
        // bind/canonicalize the non-literal operands here, except a name
        // that resolves to a definition that is not the library's, alone or
        // in the piped value (`bindHeldName`, `bindHeldNames`).
        if (ce.strict && isRefutablePipeTarget(ops[1]))
          return ce._fn('Pipe', [
            ops[0],
            ce.typeError('function', ops[1].type, ops[1].toString()),
          ]);
        // A stage that cannot take exactly one value is refused here rather
        // than left to `apply()`, whose currying is a designed feature of an
        // ordinary positional call but in a pipeline silently answered a
        // residual closure: `xs |> (p, q) => p && q` evaluated to `(_) => …`
        // and reported nothing. See `pipeStageArityError` for the wording and
        // for why this is not the `callback-arity` error.
        const arityError = pipeStageArityError(ops[1]);
        if (arityError !== undefined)
          return ce._fn('Pipe', [ops[0], arityError]);
        // A unary function-literal stage (`xs |> x ↦ …`, the shorthand
        // `xs |> _^2`, or either one parenthesized) is canonicalized here, so
        // its signature, parameter types inferred from the body included, is
        // known to the type handler: whether the literal takes `xs` whole or
        // one element at a time depends on that signature (`pipeRoute`).
        const literal = pipeLiteralStage(ce, ops[1]);
        // A chained topic (`a |> f |> g` is `Pipe(Pipe(a, f), g)`) is
        // canonicalized too, so its own literal stage carries its signature
        // when this pipe's type reads the inner pipe's type. The evaluate
        // handler treats a chained topic as plumbing already.
        let topic = isFunction(ops[0], 'Pipe')
          ? ops[0].canonical
          : (bindHeldNames(ce, ops[0]) ?? ops[0]);
        // An inner rule pipe lowers to ReplaceAll. Preserve the boundary
        // even if a later declaration supplies the outer stage's type.
        if (isFunction(ops[0], 'Pipe') && isFunction(topic, 'ReplaceAll'))
          topic = bindHeldNames(ce, ops[0]) ?? ops[0];
        if (literal !== undefined) return ce._fn('Pipe', [topic, literal]);
        // A stage `f` is bound as the call `f(x)` binds it, so the type
        // handler types the pipe as that call (`pipeNamedStageType`). The
        // names in the arguments of a call stage are bound too
        // (`bindHeldArguments`): in `(f) ↦ (xs |> Map(f))` the type handler
        // took the unbound `f` for an undeclared symbol, so the map had the
        // elements of `xs`.
        const stage =
          isFunction(provider, 'Tuple') ||
          isFunction(provider, 'Dictionary') ||
          isDictionaryNode(provider)
            ? provider.canonical
            : provider !== ops[1]
              ? provider
              : (bindHeldArguments(ce, ops[1]) ?? ops[1]);
        if (topic !== ops[0] || stage !== ops[1])
          return ce._fn('Pipe', [topic, stage]);
        return ce._fn('Pipe', ops);
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        // The held operands arrive UNBOUND, except the names that the
        // canonical handler bound (`bindHeldName`, `bindHeldNames`);
        // `.canonical` binds their operator definitions (without
        // substituting values). Canonicalizing keeps a bare function
        // reference intact — it is *evaluation*, not binding, that strips it.
        //
        // The right operand is the pipe STAGE, and a shorthand-lambda
        // placeholder in it (`Map(f, _1)`) is that stage's parameter, not a
        // reference to whatever `_1` happens to name in the caller's scope:
        // canonicalize it with the placeholders freshly bound, so a global
        // `_1` — a valued one in particular — cannot capture them.
        let x = ops[0]?.canonical;
        const rawStage = ops[1];
        if (x === undefined || rawStage === undefined) return undefined;

        // A chained topic (`a |> g |> f` parses to `Pipe(Pipe(a, g), f)`) is
        // plumbing: the inner pipe is `g(a)`, whose VALUE flows on. Evaluate it
        // before handing it to `f`, so a lazy `f` (e.g. a trailing `Simplify`)
        // receives that value rather than an unreduced `Pipe`. A non-`Pipe`
        // topic — a bare function `F`, or `x^2 - 1` — is passed as-is, letting
        // `f` decide whether to evaluate it.
        // Under `N()` the value of a chained pipe is approximate, and it is
        // that value whose type selects the route of the stage when the
        // static types do not (`pipeFunctionStep`).
        const chained = isFunction(ops[0], 'Pipe');
        if (chained) x = x.evaluate({ numericApproximation });
        else {
          // A piped value whose placement in a call of a protocol member
          // depends on its value is evaluated (`pipeTopicRule`). It is
          // evaluated exactly, so that under `N()` the call that receives it
          // still receives an exact value, as it receives the written
          // expression.
          const rule = pipeTopicRule(ce, x, rawStage);
          if (rule !== undefined)
            x = pipeTopicValue(ce, x, rawStage, rule, x.evaluate());
        }

        let step = pipeStep(ce, x, rawStage, numericApproximation, chained);
        if (step.kind === 'evaluateStage') {
          const topic = step.topic?.evaluate() ?? x;
          if (isFunction(topic, 'Error')) return topic;
          step = step.next(step.stage.evaluate(), topic);
        } else if (step.kind === 'evaluateTopic')
          step = step.next(step.topic.evaluate());
        if (step.kind === 'rewrite') return runOperandSteps(step.steps);
        if (step.kind === 'value') return step.value;
        if (step.kind === 'evaluate') {
          const { expr } = step;
          return pipeEvaluatedValue(
            step,
            withPipeStageBorrow(ce, step.borrowed?.borrow, () =>
              expr.evaluate({ numericApproximation })
            )
          );
        }
        const result = apply(step.callee, step.args, step.options);
        return pipeAfterApplication(result, numericApproximation);
      },
      // The same steps as `evaluate`, in the same order (`pipeStep`,
      // `pipeEvaluatedValue`, `pipeAfterApplication`), with the chained
      // topic, the call that the stage makes and the application awaited, so
      // that an operator that has only an `evaluateAsync` handler is
      // evaluated: `x |> f` is `f(x)` under `evaluateAsync()` too. After an
      // `await`, the evaluation context of this evaluation is no longer
      // current, so each step that follows one runs in
      // `withEvaluationContext`, as in the handler of `ApplyWhole`.
      evaluateAsync: async (ops, options) => {
        const { engine: ce, numericApproximation } = options;
        const inContext = <T>(fn: () => T): T =>
          ce.withEvaluationContext(options, fn);
        // The topic and the stage are bound as in `evaluate`.
        let x = ops[0]?.canonical;
        const rawStage = ops[1];
        if (x === undefined || rawStage === undefined) return undefined;
        const chained = isFunction(ops[0], 'Pipe');
        if (chained) {
          const inner = x;
          x = await inner.evaluateAsync(awaitedOperandOptions(options));
        } else {
          const piped = x;
          const rule = inContext(() => pipeTopicRule(ce, piped, rawStage));
          if (rule !== undefined) {
            // Evaluated exactly, as in `evaluate`.
            const value = await piped.evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation: false })
            );
            x = inContext(() =>
              pipeTopicValue(ce, piped, rawStage, rule, value)
            );
          }
        }
        const topic = x;
        let step = inContext(() =>
          pipeStep(ce, topic, rawStage, numericApproximation, chained)
        );
        if (step.kind === 'evaluateStage') {
          const { stage, next, topic: pending } = step;
          const input = pending
            ? await inContext(() =>
                pending.evaluateAsync(
                  awaitedOperandOptions(options, {
                    numericApproximation: false,
                  })
                )
              )
            : topic;
          if (isFunction(input, 'Error')) return input;
          // The stage is evaluated exactly, as `evaluate` does.
          const callee = await inContext(() =>
            stage.evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation: false })
            )
          );
          step = inContext(() => next(callee, input));
        } else if (step.kind === 'evaluateTopic') {
          const { topic: piped, next } = step;
          // The piped value is evaluated exactly, as `evaluate` does.
          const value = await inContext(() =>
            piped.evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation: false })
            )
          );
          step = inContext(() => next(value));
        }
        if (step.kind === 'rewrite') {
          const { steps } = step;
          return inContext(() => runOperandStepsAsync(steps, options));
        }
        if (step.kind === 'value') return step.value;
        if (step.kind === 'evaluate') {
          const { borrowed } = step;
          let { expr } = step;
          // A scope that lends a binding must not span an `await`: the
          // piped value of the `Filter` or the `Map` of a name lent its
          // binding (`pipeStageBorrow`) is awaited first, outside that
          // scope, and the call is built from that value and evaluated
          // synchronously in the scope. The piped value is evaluated
          // exactly, as for the step `evaluateTopic`: under `N()` the stage
          // still reads exact elements, as the `Filter` or the `Map` hands
          // them.
          if (borrowed !== undefined) {
            const { borrow, topic: piped, build } = borrowed;
            if (piped !== undefined && build !== undefined) {
              const value = await inContext(() =>
                piped.evaluateAsync(
                  awaitedOperandOptions(options, {
                    numericApproximation: false,
                  })
                )
              );
              expr = inContext(() => build(value));
            }
            const call = expr;
            return inContext(() =>
              pipeEvaluatedValue(
                step,
                withPipeStageBorrow(ce, borrow, () =>
                  call.evaluate({
                    numericApproximation,
                    signal: options.signal,
                  })
                )
              )
            );
          }
          const call = expr;
          const value = await inContext(() =>
            call.evaluateAsync(awaitedOperandOptions(options))
          );
          return inContext(() => pipeEvaluatedValue(step, value));
        }
        // With `awaitStatements`, `apply()` answers a `Promise` for a
        // function literal or a composition, and an expression otherwise.
        const result = await inContext(() =>
          apply(step.callee, step.args, {
            ...awaitedOperandOptions(options),
            ...step.options,
            awaitStatements: true,
          })
        );
        return inContext(() =>
          pipeAfterApplication(result, numericApproximation)
        );
      },
    },

    DefineFunction: {
      description:
        'Define one clause of a (possibly multi-clause) function: ' +
        '`DefineFunction(f, Function(body, params…))`. Unlike `Assign` — ' +
        'which replaces the binding wholesale — `DefineFunction` ' +
        'ACCUMULATES: a clause with the same parameter domain replaces the ' +
        'earlier clause in place, any other clause is appended, and calls ' +
        'dispatch to the most specific clause admitting the arguments.',
      lazy: true,
      signature: '(symbol, function, dictionary<any>?) scope -> nothing',
      examples: ['fact(0) = 1\nfact(n) = n * fact(n - 1)\nfact(5)'],
      invokes: false,
      canonical: (args, { engine: ce }) => {
        if (args.length !== 2 && args.length !== 3) return null;
        const symbol = isSymbol(args[0])
          ? args[0]
          : checkType(ce, args[0], 'symbol');
        // The optional third operand carries the definition's ATTRIBUTES as a
        // dictionary — today the single key `hold` (`{hold: True}`, the Epsil
        // `hold f(e) = …` prefix): the function's arguments are bound to its
        // parameters unevaluated. Read here and on the evaluate route alike,
        // since both routes install the clause. Passed through unchanged so
        // the two routes and the serializer see the same node.
        const attrs = args[2] !== undefined ? [args[2].canonical] : [];
        const attributes = definitionAttributes(args[2]);
        // An absence marker cannot be rebound: install nothing (the install
        // below runs at canonicalization, so an evaluate-time refusal alone
        // left `function Missing(x) { x }` callable), and let the evaluate
        // handler return the `absence-marker-binding` error. The same for
        // `Module` and the `module-binding` error.
        const markerName = sym(symbol);
        if (
          markerName !== undefined &&
          (ABSENCE_MARKERS.has(markerName) || markerName === MODULE_OPERATOR)
        )
          return ce._fn('DefineFunction', [
            symbol,
            args[1].canonical,
            ...attrs,
          ]);
        // The clause operand must be an explicit `Function` literal — the
        // shorthand lift (`canonicalFunctionLiteral(5)` → constant lambda)
        // must NOT apply here, or any value would silently become a clause.
        if (!isFunction(args[1], 'Function'))
          return ce._fn('DefineFunction', [
            symbol,
            args[1].canonical,
            ...attrs,
          ]);
        // Constructor precedence (function-polymorphism §4.7): a same-scope
        // NOMINAL type declaration owns the name — the definition statement
        // is a smart-CONSTRUCTOR definition (nominal-types v2), handled
        // below with the same canonical-time recognition as `Assign`. An
        // ALIAS's same-name function is an ordinary function (nominal spec
        // §4.5): it takes the clause path, with the minted identity
        // constructor replaced by the FIRST definition (alias block below).
        const symbolName = sym(symbol);
        const ctorScope = ce.context.lexicalScope;
        const ctorType =
          symbolName !== undefined
            ? lookupRecord(ce._typeRegistry, symbolName, ce)
            : undefined;
        const isCtorTarget =
          ctorType?.def !== undefined && ctorType.alias !== true;
        const isAliasTarget =
          ctorType?.def !== undefined && ctorType.alias === true;

        // A function statement of a block makes a local of the block, a
        // variable (`localFunctionName()`): no clause is installed, and the
        // statement writes the function value when it runs. A body that
        // breaks the effects that the literal states is refused when the
        // statement runs, and the Epsil static check reads the refusal from
        // the statement (`effectContractRefusal()`).
        if (symbolName !== undefined && functionLocalOf(ce, symbolName)) {
          const literal = args[1].canonical;
          const statement = ce._fn('DefineFunction', [
            symbol,
            literal,
            ...attrs,
          ]);
          const refusal = localEffectContractRefusal(ce, symbolName, literal);
          if (refusal !== undefined)
            noteEffectContractRefusal(
              statement,
              refusal.error,
              refusal.contract
            );
          return statement;
        }

        // Before the target is loosened below, and before the clause is
        // installed: the stored collections call the definition of the
        // earlier programs.
        if (symbolName !== undefined && !isCtorTarget)
          listCollectionsBeforeClause(
            ce,
            symbolName,
            args[1],
            statementOrigin(ce, args[0])
          );

        // §4.3a, PARAMETER half — capture the author-DECLARED signature while
        // it is still readable, so a BARE clause parameter can be ascribed
        // before the body canonicalizes below.
        //
        // The capture has to happen HERE, ahead of everything that follows:
        // the recursion knot immediately retypes the target to the wildcard
        // `function`, and `loosenForClauseDefinition` loosens it further, so by
        // the time the body canonicalizes the declaration is no longer on the
        // binding to read.
        //
        // Why the body and not just the stored signature: a bare parameter
        // infers `unknown`, and everything computed from it widens. Under
        // `let fact: (integer) -> integer`, the body of `fact(n) = n * fact(n-1)`
        // canonicalized `n - 1` as `number`, so the recursive self-call failed
        // against the very declaration that was written to make it check, and
        // the clause was left holding an `incompatible-type` error. Ascribing
        // at clause-install time is too late — the error is already baked into
        // the canonical body — which is why this sits before `args[1].canonical`
        // rather than in `defineFunctionClause`.
        // A view of an OUTER scope (`ce.bindImport()`) is shadowed below
        // (`isInheritedView`): the new function is not the imported one, and
        // takes none of its declared signature.
        const inheritsView =
          symbolName !== undefined &&
          !ce.context.lexicalScope.bindings.has(symbolName) &&
          resolvesToImportView(symbolName, ce.context.lexicalScope);
        // A definition of an enclosing scope is shadowed below too
        // (`definedOnlyByEnclosingScope()`), and the new function takes none
        // of its declared signature. The constructor function of a nominal
        // type is left out: it has an install of its own, in the current
        // scope (`installConstructorFunction()` below). The function of an
        // alias type is an ordinary function, and is shadowed.
        const inheritsOuter =
          symbolName !== undefined &&
          !isCtorTarget &&
          definedOnlyByEnclosingScope(ce, symbolName);
        const declaredForParams =
          symbolName === undefined || inheritsView || inheritsOuter
            ? undefined
            : declaredSignatureOf(ce.lookupDefinition(symbolName));

        // Tie the recursion knot (same as `Assign`): pre-declare the target
        // as function-typed so a self-reference in the body binds here.
        // A visible SYSTEM-SCOPE builtin is pre-shadowed with a
        // current-scope shell first: `defineFunctionClause` will shadow the
        // builtin at install, and without the shell a recursive clause's
        // self-call would canonicalize against — and keep — the builtin.
        // A protocol DISPATCHER inherited from an OUTER scope is pre-shadowed
        // for the same reason (protocols design P13/P33): `defineFunctionClause`
        // shadows it rather than replacing it, so every LATER call in this
        // scope — the recursive self-call and the block's own bare calls —
        // must canonicalize against the shell, not against the dispatcher.
        // A same-scope dispatcher is REPLACED, so it needs no shell.
        // A definition of an enclosing scope other than the system scope is
        // pre-shadowed as well (`inheritsOuter`): the install below finds its
        // target through the scope chain, and without the shell it writes
        // the clause on the definition of the enclosing scope, which every
        // other scope below that one then calls.
        if (symbolName !== undefined && !isCtorTarget) {
          const existing = ce.lookupDefinition(symbolName);
          const systemScope = ce.contextStack[0]?.lexicalScope;
          const isBuiltin =
            existing !== undefined &&
            systemScope !== undefined &&
            systemScope.bindings.get(symbolName) === existing &&
            ce.context.lexicalScope !== systemScope;
          const isInheritedDispatcher =
            isProtocolDispatcher(existing) &&
            ce.context.lexicalScope.bindings.get(symbolName) !== existing;
          // A view of an OUTER scope (`ce.bindImport()`) is shadowed too: the
          // install below must not write through to the imported definition.
          const isInheritedView = inheritsView;
          if (existing === undefined) ce.symbol(symbolName);
          else if (
            isInheritedView ||
            inheritsOuter ||
            (isBuiltin && isOperatorDef(existing) && isProgramStatement())
          )
            // A Program function statement installs an ordinary clause.
            // Its shadow must be inferred so installation keeps the
            // clause's parameter names (and, for a view or a definition of
            // an enclosing scope, the effects of the clause).
            ce._declareSymbolValue(symbolName, {
              type: 'unknown',
              inferred: true,
            });
          else if (isBuiltin || isInheritedDispatcher)
            ce.declare(symbolName, 'function');
          const def = ce.lookupDefinition(symbolName);
          if (def && isValueDef(def) && def.value.inferredType) {
            const wasCallable = containsSignatureArm(def.value.type.type);
            def.value._setType(() => ce.type('function'));
            // Report the write, as the same retype on the `Assign` route
            // does: `_setType()` advances no cache axis, so without the
            // event an expression typed before this write keeps its
            // outdated type.
            ce._noteStateEvent({
              kind: 'type-write',
              callableBefore: wasCallable,
              callableAfter: true,
            });
          }
        }
        // Loosen the target while the clause body canonicalizes: a recursive
        // clause's self-call must not validate against the PREVIOUS clauses'
        // signature (the new intersection does not exist yet) — nor, for a
        // constructor definition, against the strict pre-install minted
        // signature (§4.5b D13/D15).
        let restoreClause: (() => void) | undefined = undefined;
        if (symbolName !== undefined) {
          const binding = ctorScope.bindings.get(symbolName);
          const stillMinted =
            binding !== undefined && isMintedConstructor(binding);
          restoreClause =
            isCtorTarget || (isAliasTarget && stillMinted)
              ? loosenMintedConstructor(ce, ctorScope, symbolName)
              : loosenForClauseDefinition(ce, symbolName);
        }
        let canonFn: Expression;
        // While the body canonicalizes, a self-call types `unknown`
        // (`_recursionKnotNames`, read by the application typing in
        // `boxed-function.ts`), unless the author declared the signature,
        // which the self-call is then typed against (§4.3a).
        const knotName =
          symbolName !== undefined && declaredForParams === undefined
            ? symbolName
            : undefined;
        if (knotName !== undefined) {
          const knot = ce._recursionKnots.get(knotName);
          if (knot !== undefined) {
            knot.depth += 1;
            // Two definitions of the name are in flight, and a named
            // self-call cannot tell which literal it calls: it keeps the
            // `argument-names-unavailable` error.
            knot.signature = undefined;
          } else {
            const binding = ce.lookupDefinition(knotName);
            // The parameter names of the literal, for a named self-call
            // (`f(x, n: n - 1)`): the placeholder has none
            // (`_recursionKnots`).
            const signature = selfCallSignatureOf(ce, args[1]);
            if (binding !== undefined)
              ce._recursionKnots.set(knotName, {
                depth: 1,
                binding,
                signature,
              });
            // Else the name is a free name
            // until the install below declares it (rule 7 of
            // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`): the knot
            // holds the scope of the definition in place of a placeholder
            // binding, and a self-call of the body, bound to a forward-call
            // reference, types `unknown` while the name resolves to nothing
            // (`boxed-function.ts`).
            else
              ce._recursionKnots.set(knotName, {
                depth: 1,
                binding: ce.context.lexicalScope,
                signature,
              });
          }
        }
        const releaseKnot = () => {
          if (knotName !== undefined) {
            const knot = ce._recursionKnots.get(knotName);
            if (knot !== undefined && knot.depth > 1) knot.depth -= 1;
            else ce._recursionKnots.delete(knotName);
          }
        };
        // Set when the body canonicalization below ends without an error.
        // An error (a cancellation from a deadline, for example) skips the
        // install and its `finally`, so the knot is released here instead:
        // a knot left behind made every later self-call of this name type
        // `unknown`.
        let canonicalized = false;
        try {
          // The parameter ascription canonicalizes the rebuilt literal itself,
          // so it must run INSIDE the loosened window like the plain
          // canonicalization it replaces — a recursive self-call in the body
          // still has to bind to the loosened target. It returns the literal
          // UNCHANGED (and uncanonicalized) when there is nothing to ascribe,
          // which is the ordinary path.
          const ascribed =
            declaredForParams === undefined
              ? args[1]
              : ascribeDeclaredParameterTypes(ce, args[1], declaredForParams, {
                  includeScalar: true,
                });
          canonFn = ascribed === args[1] ? args[1].canonical : ascribed;
          canonicalized = true;
        } finally {
          restoreClause?.();
          if (!canonicalized) releaseKnot();
        }
        // The knot name stays registered until the clause is installed
        // below: the clause's signature is assembled from the literal's type,
        // and a self-call typed between the end of the canonicalization and
        // the install would get the broadcast guess the marker exists to
        // prevent.
        try {
          // §4.5b D13 (nominal-types design) — constructor-function recognition
          // must ALSO run at canonicalization time (mirrors `Assign`): the
          // static pre-pass canonicalizes LATER statements before anything
          // evaluates, and their calls must validate against the constructor's
          // overload signature, not the auto-minted one. The evaluate route
          // re-runs the same installation idempotently (via `ce.assign`).
          if (
            isCtorTarget &&
            symbolName !== undefined &&
            isFunction(canonFn, 'Function')
          ) {
            try {
              checkTypeConstructorNamespace(
                ctorScope,
                symbolName,
                'constructor-function'
              );
              installConstructorFunction(
                ce,
                ctorScope,
                symbolName,
                ctorType!,
                canonFn
              );
            } catch {
              // A conflict (D5 collision, D14a overlap) is diagnosed on the
              // evaluate route, which runs the same recognition and throws
              // with the full message; canonicalization stays silent.
            }
          }
          // An alias's same-name function is an ordinary function (nominal
          // §4.5); its FIRST definition replaces the minted identity
          // constructor early so later statements' arities are honest.
          // Later definitions accumulate as ordinary clauses (evaluate
          // route) — the binding is no longer minted, so this is a no-op.
          if (
            isAliasTarget &&
            symbolName !== undefined &&
            isFunction(canonFn, 'Function')
          ) {
            const binding = ctorScope.bindings.get(symbolName);
            if (binding !== undefined && isMintedConstructor(binding)) {
              const fnDef = assignValueAsOperatorDef(ce, canonFn);
              if (fnDef !== undefined) {
                updateDef(ce, symbolName, binding, fnDef);
                // A minted constructor is callable on both sides of the swap.
                ce._noteStateEvent({
                  kind: 'redefine',
                  callableBefore: true,
                  callableAfter: true,
                });
              }
            }
          }
          // Install the clause NOW, not only when the definition evaluates, so
          // that a later statement's calls validate against the real signature.
          // Without this the target keeps the loosened `function` type set
          // above — the top type, which promises no arity — so `foo("hello")`
          // against `function foo(x: string, n: integer)` type-checks
          // vacuously. That is invisible when a program runs (the definition
          // has evaluated by the time the call does), but the Epsil static
          // pre-pass canonicalizes EVERY statement before anything runs, so
          // there it is the difference between `epsil check` catching a wrong
          // call to a user-defined function and passing it clean.
          //
          // Same reason — and the same canonicalization-time timing — as the
          // constructor-function recognition above (§4.5b D13).
          //
          // Placement is load-bearing twice over: after `args[1].canonical`, so
          // the recursion knot above still holds while the body canonicalizes;
          // and after `restoreClause()`, so the install lands on the restored
          // binding rather than the loosened one.
          //
          // The evaluate route runs `defineFunctionClause` again on this same
          // clause. For an ordinary clause that is a no-op rather than a
          // duplicate arm: a clause whose parameter domain matches an installed
          // one replaces it in place.
          //
          // ANYTHING GENERIC is excluded, because that no-op does not hold for
          // it. `defineFunctionClause` refuses ANY clause onto an
          // already-generic definition (rule G2: generic functions are
          // single-clause), and that gate runs before the replace logic — so an
          // install here would make the evaluate route reject its own
          // re-installation with `generic-clause-unsupported`. Both directions
          // have to be excluded: a generic CLAUSE (`function f<T>(x: T) { … }`)
          // would make the target generic, and a plain clause onto a target
          // that is ALREADY generic (`ce.declare('k', '(T) -> T where T')` then
          // `function k(x) { … }`) installs through the generic boundary and
          // leaves it generic just the same. The cost is that calls to a
          // generic function are still not argument-checked until it has
          // evaluated; closing that needs the two routes to agree on which one
          // owns the install, which is a larger change than this one.
          let clauseInstalled = false;
          let effectRefusal: ReturnType<typeof clauseEffectRefusal>;
          if (
            !isCtorTarget &&
            !isAliasTarget &&
            symbolName !== undefined &&
            isFunction(canonFn, 'Function')
          ) {
            const target = ce.lookupDefinition(symbolName);
            // A name with no definition
            // keeps the skip by name (`noteCanonInstallSkippedName()`).
            const skipScope =
              target === undefined ? ce.context.lexicalScope : undefined;
            if (
              isGenericClauseLiteral(canonFn) ||
              isGenericTarget(target) ||
              canonInstallSkipped(target) ||
              (skipScope !== undefined &&
                canonInstallSkippedName(skipScope, symbolName))
            ) {
              // Skipping one clause of a name obliges us to skip the rest of
              // them; `canonInstallSkipped` explains why.
              noteCanonInstallSkipped(target);
              if (skipScope !== undefined) {
                noteCanonInstallSkippedName(skipScope, symbolName);
                // The name stays without a definition until the statement
                // runs: a call of it reads its effects from this literal.
                if (isGenericClauseLiteral(canonFn))
                  noteSkippedGenericClause(
                    skipScope,
                    symbolName,
                    canonFn,
                    ce._epsilBatchId
                  );
              }
            } else {
              try {
                // REDEFINITION DISCIPLINE — anchored on the RAW name operand,
                // the same token the evaluate route below reads, so this
                // statement's up-to-three installs (static pre-pass
                // canonicalize, eval-loop canonicalize, evaluate) all carry ONE
                // identity and cannot collide with themselves.
                const origin = statementOrigin(ce, args[0]);
                defineFunctionClause(
                  ce,
                  symbolName,
                  canonFn,
                  origin,
                  attributes
                );
                // The statement has not run yet: a `Declare` statement that
                // runs before it may replace this binding, and then makes
                // this install again (`CLAUSE_INSTALLED_AHEAD`).
                const installed = ce.lookupDefinition(symbolName);
                if (installed !== undefined)
                  addClauseInstalledAhead(ce, installed, {
                    anchor: args[0],
                    literal: canonFn,
                    origin,
                    attributes,
                  });
                clauseInstalled = true;
              } catch (e) {
                // A malformed or conflicting clause is diagnosed on the
                // evaluate route, which runs the same installation and turns
                // the failure into an error VALUE with the full message;
                // canonicalization stays silent, exactly as the constructor
                // branch does. The target keeps whatever it had, so nothing
                // downstream validates against a half-built signature.
                //
                // A REDEFINITION refusal is the exception, and must NOT mark the
                // target. The marker is sticky for the life of the definition
                // record — it exists to keep canonicalization from building a
                // picture of a definition the program will not actually have —
                // but a refused duplicate leaves the EARLIER clause installed and
                // entirely valid, so there is no divergence to protect against.
                // Marking here made the refusal poison every later compilation
                // unit: once one cell wrote a duplicate clause, the static
                // collector stopped recording that name's clauses for good, and a
                // later clean cell silently lost the `function-redefinition`
                // diagnostic it was promised (`src/epsil/static-diagnostics.ts`,
                // `clauseRedefinitionDiagnostic`).
                if (!(e instanceof RedefinitionError))
                  noteCanonInstallSkipped(target);
                // A body that breaks the effects the definition allows: the
                // evaluate route returns this error value, and the Epsil
                // static check reads it from the statement
                // (`effectContractRefusal()`).
                effectRefusal = clauseEffectRefusal(ce, e);
              }
            }
          }
          const statement = ce._fn('DefineFunction', [
            symbol,
            canonFn,
            ...attrs,
          ]);
          if (effectRefusal !== undefined)
            noteEffectContractRefusal(
              statement,
              effectRefusal.error,
              effectRefusal.contract
            );
          // Under the knot, a call of the function in the body was typed
          // `unknown`, and with or without the knot, so was a call of a
          // function that a later statement defines. The body can then hold
          // an error that this read did not find. The Epsil static check
          // reads the body of such a statement again when every statement of
          // the program is installed, with the declared parameter types
          // ascribed as above.
          if (clauseInstalled) {
            const literal = args[1];
            noteBodyReadBeforeInstall(
              statement,
              declaredForParams === undefined
                ? { selfCallUntyped: true }
                : {
                    selfCallUntyped: false,
                    readAgain: () => {
                      const ascribed = ascribeDeclaredParameterTypes(
                        ce,
                        literal,
                        declaredForParams,
                        { includeScalar: true }
                      );
                      return ascribed === literal ? undefined : ascribed;
                    },
                  }
            );
          }
          return statement;
        } finally {
          releaseKnot();
        }
      },
      evaluate: ([op1, op2, op3], { engine: ce }) => {
        const name = sym(op1);
        const refused =
          absenceMarkerBindingError(ce, name) ?? moduleBindingError(ce, name);
        if (refused !== undefined) return refused;
        const attributes = definitionAttributes(op3);
        if (name === undefined)
          return ce._fn('Error', [
            ce.string('invalid-clause-definition'),
            op1 ?? ce.Nothing,
          ]);
        const local = functionLocalOf(ce, name);
        if (local !== undefined) {
          // The local keeps no value: a call of it stays unevaluated, as a
          // call of a refused top-level function does.
          const refusal = localEffectContractRefusal(ce, name, op2);
          if (refusal !== undefined) return refusal.error;
          local.value = op2.evaluate();
          return ce.Nothing;
        }
        try {
          // A definition evaluated inside a call frame or a block binds
          // THERE: it shadows a same-named outer function instead of
          // overwriting it, and dies with the frame. The clause installation
          // below writes through the scope chain, so the local binding it
          // installs onto has to exist first.
          declareLocalClauseTarget(ce, name);
          // Same anchor as the canonical handler above — `op1` is the raw
          // name operand it threaded through.
          const origin = statementOrigin(ce, op1);
          listCollectionsBeforeClause(ce, name, op2, origin);
          defineFunctionClause(ce, name, op2, origin, attributes);
          // The definition has now run, so a later `Declare` statement must
          // not replace it (`CLAUSE_INSTALLED_AHEAD`).
          const installed = ce.lookupDefinition(name);
          if (installed !== undefined)
            setClauseInstalledAhead(ce, installed, undefined);
        } catch (e) {
          if (e instanceof RedefinitionError)
            return ce._fn('Error', [ce.string(e.code), ce.string(e.message)]);
          if (e instanceof ClauseDefinitionError)
            return ce._fn('Error', [ce.string(e.code), ce.string(e.message)]);
          // The single-clause and constructor paths delegate to the host
          // `ce.assign`, which THROWS on a violated definition contract;
          // for a program those are error VALUES — the same conversion as
          // the `Assign` operator's evaluate.
          if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
          // A literal whose body holds an error (the body read against the
          // signature now installed, `let y = f(t - 1)` then `y + 1` under
          // `-> nothing`) answers with that error, as a body that holds it
          // when the statement is boxed does. A mismatch of the signature of
          // such a literal shows when the body is correct.
          if (isTypeCompatibilityError(e))
            return e.bodyError ?? typeCompatibilityErrorValue(ce, e);
          // The definition is installed, but a definition that waited on
          // this name could not be rebuilt: its error is the value.
          if (isDependentRebuildError(e)) return e.errorValue;
          // The install refused a body that holds an error (`Invalid
          // function`). An error that is not under a selecting operator is
          // the value of this statement before this handler runs; one under
          // an `If` (the condition of `while n { … }` with `n` a number) is
          // the value here. A later clause with such a body is installed
          // (`defineFunctionClause()`), and does not come here. Another
          // refusal (a write through an import view) keeps its own error.
          const bodyError =
            e instanceof Error &&
            e.message.startsWith('Invalid function ') &&
            isFunction(op2, 'Function')
              ? literalErrorValue(op2, {
                  operator: 'DefineFunction',
                  index: 2,
                })
              : undefined;
          if (bodyError !== undefined) return bodyError;
          throw e;
        }
        return ce.Nothing;
      },
    },

    Assign: {
      description:
        'Assign a value to a symbol or define a sequence. The RHS is evaluated ' +
        'immediately and `ce.assign(name, val)` mutates the binding in the ' +
        'current scope chain. When used inside a `Block`, the assignment is ' +
        'visible to subsequent statements in the block (sequential semantics).',
      lazy: true,
      // Mutates a binding that outlives the application: the `scope` label,
      // assigned explicitly (the `pure: false` sugar it replaces would only
      // have said "unclassified impurity"). Impure, but owing the random
      // stream nothing — a surviving `Assign` must not pin a seed frame.
      signature: '(symbol | expression, any) scope -> any',
      examples: ['let x = 3\nx = x + 1\nx'],
      // A STORING writer: the target is written, the value is stored, and
      // neither position ever applies a function-valued operand. So
      // `Assign(f, randomLambda)` is `{scope}`, not `{scope, random}` — the
      // draw fires at whatever later invokes `f`. The operand's PRODUCTION
      // effects still count: `Assign(x, Random())` stays `{random, scope}`.
      invokes: false,
      // The type of the assignment expression is the type of what it stores.
      type: ([_symbol, value], context) =>
        BoxedType.forResult(value.type, context.engine._typeResolver),
      canonical: (args, { engine: ce }) => {
        if (args.length !== 2) return null;

        // Check if LHS is a Subscript expression (for sequence definitions)
        // e.g., ['Subscript', 'L', 0] or ['Subscript', 'a', 'n']
        // Preserve both LHS and RHS as non-canonical to avoid single-letter
        // symbols being canonicalized to known constants (e.g., "G" →
        // "CatalanConstant", "i" → "ImaginaryUnit"). The evaluate handler
        // needs the raw symbol names for sequence registration and
        // self-reference detection.
        const lhs = args[0];
        if (isFunction(lhs, 'Subscript')) {
          return ce._fn('Assign', [lhs, args[1]]);
        }

        // The QUALIFIED property write — `p.(Nameable.name) = v`, which the
        // Epsil parser lowers to `Assign(ProtocolProperty(P, name, p), v)` —
        // keeps that shape here and is performed by the evaluate handler. It is
        // deliberately NOT folded into the four-operand `ProtocolProperty` node
        // at canonicalization: that operator is not lazy, so its operands would
        // evaluate before it could refuse, and `p.(P.name) = bump()` on a
        // `readonly` property would fire `bump()` before reporting the refusal.
        // The evaluate handler runs the value-independent refusals first, the
        // same order the unqualified spelling uses.
        if (isFunction(lhs, 'ProtocolProperty')) return ce._fn('Assign', args);

        // A STORE OF A CELL — `p.pixels[i] = v`, `Assign(At(a, i), v)`: the
        // store when the base evaluates to an array (`cellAssignSteps()`).
        if (isFunction(lhs, 'At') && lhs.nops >= 2)
          return canonicalCellAssign(ce, lhs.ops[0], lhs.ops.slice(1), args[1]);

        // A PROPERTY STORE — `p.age = 43`. Assignment through a `Field` target
        // is a store into a mutable object and is legal on nothing else
        // (Appendix B, "Assigning to a property"), so a `Field` LHS never
        // reaches the `checkType(lhs, 'symbol')` refusal below: it either
        // defers to `evaluate`, where a real receiver settles it, or carries
        // the one refusal that cannot change at runtime.
        //
        // The question asked FIRST: does the receiver's own object layout
        // declare this field? If so it is a slot store, even when a `readwrite`
        // protocol declares a property of the same name — and the answer is
        // settled at evaluation, by the instance's own layout, so a
        // layout-owned name simply defers without asking anything else.
        const layoutOwned = objectLayoutOwnsField(ce, lhs);

        // Everything else asks the one static question whose answer cannot
        // change at runtime: is the receiver's type settled, and settled as
        // something that is not an object? Object types have no subtypes and no
        // value of another type is ever an object, so that refusal is safe to
        // make here — and it is the diagnostic a reader of `d.id = "456"` on a
        // record needs. Anything less settled defers to `evaluate`, which asks
        // the object layout and then the protocol properties.
        const store = layoutOwned
          ? ('defer' as const)
          : fieldAssignmentVerdict(ce, lhs);
        if (store !== undefined && store !== 'defer') return store;
        const deferStore = layoutOwned || store === 'defer';

        // Note: we can't use checkType() because it canonicalized/bind the argument.
        // As in `Declare`, a `Tuple` first operand is a destructuring pattern
        // (`(x, y) := v`) and is kept raw: canonicalizing it would fold a
        // single-letter target into the constant of that name (`(i, j) := …`
        // would write `ImaginaryUnit`).
        // The cells and the fields of the pattern take the form that a single
        // store gives them (`canonicalAssignmentPattern()`).
        let symbol = lhs;
        if (isFunction(lhs, 'Tuple')) {
          symbol = canonicalAssignmentPattern(ce, lhs);
          if (symbol.operator === 'Error') return symbol;
        }
        if (!deferStore && !isSymbol(symbol) && !isFunction(symbol, 'Tuple')) {
          // If the argument was not a symbol literal, see if we can evaluate it to a symbol
          symbol = checkType(ce, lhs, 'symbol');
        }

        // If the RHS is a Function definition, pre-declare the target symbol
        // as a function-typed symbol BEFORE canonicalizing the body. This ties
        // the recursion knot: a self-reference in the body (e.g. `f(n) = n *
        // f(n-1)`) then resolves to this symbol rather than to an unbound /
        // stale binding. It also lets subsequent parsing recognize it as a
        // function (e.g., `2f(x)` parses as `2 * f(x)`). Mirrors what an
        // explicit `Declare`/`let f` does.
        const symbolName = sym(symbol);
        // In a block, a function body, a branch of a conditional or a loop
        // body (`isInBodyOrBranch()`), an assignment writes a variable that a
        // scope declares: an assignment to a name that no scope declares is
        // a static error. Outside them, it declares the variable in the
        // current scope.
        const targets = isFunction(symbol, 'Tuple')
          ? tuplePatternNames(symbol)
          : symbolName !== undefined
            ? [symbolName]
            : [];
        if (isInBodyOrBranch()) {
          const undeclared = targets.find(
            (name) =>
              name !== 'Nothing' &&
              !isDeclaredForAssignment(ce, name) &&
              !ce._isShadowedParameter(name)
          );
          if (undeclared !== undefined)
            return ce.error(['assignment-to-undeclared-variable', undeclared]);
        }
        // The local that the assignment writes is an assigned local: a `let`
        // of it takes the widened type of its value (see `Declare`).
        // So is the variable whose element a leaf of the pattern writes, as
        // the `a` of the single store `Assign(a, ReplaceAt(a, i, v))`: an
        // untyped parameter then keeps no type inferred from its uses.
        for (const name of [...targets, ...tuplePatternCellRoots(symbol)]) {
          // A write can be the parameter's first reference. Resolve its
          // binding before recording the write, as a read of the name does.
          const parameter = ce._isFunctionLiteralParameter(name)
            ? ce.symbol(name).valueDefinition
            : undefined;
          const def = ce.lookupDefinition(name);
          const target =
            parameter ??
            (def !== undefined && isValueDef(def) ? def.value : undefined);
          if (target !== undefined) markAssignedLocal(target);
        }
        // The ELEMENT WRITE `a[i] = v`, `Assign(a, ReplaceAt(a, i, v))`, of
        // a name whose types let a base on the path be an array (an untyped
        // parameter, `any`, a union with an array, an array) has the
        // canonical form `Assign(At(a, i), v)`, so that a name that can hold
        // an array is never given a list type by `ReplaceAt` (spec
        // `docs/plans/2026-11-25-mutable-arrays-spec.md`, section 6, decision
        // C1). A nested `ReplaceAt(ReplaceAt(a, 1, x), 2, y)` keeps its form,
        // and so does the write of a name whose type is disjoint from `array`
        // (a list, a dictionary, a record, a number).
        if (
          symbolName !== undefined &&
          isFunction(args[1], 'ReplaceAt') &&
          args[1].nops >= 3 &&
          sym(args[1].op1) === symbolName &&
          elementPathMayMeetArray(ce, symbolName, args[1].nops - 2)
        )
          return canonicalCellAssign(
            ce,
            symbol,
            args[1].ops.slice(1, -1),
            args[1].ops[args[1].nops - 1]
          );
        // A function value is checked against the type of the local BEFORE
        // the retype below writes the type `function` on the local:
        // `Block(Assign(a, 1), Assign(a, Function(x, x)), a)` is a static
        // error. A local with no type yet takes no check, and is retyped.
        if (symbolName && isFunction(args[1], 'Function')) {
          const mismatch = localAssignmentMismatch(
            ce,
            symbolName,
            ce.type('function')
          );
          if (mismatch !== undefined) return mismatch;
        }
        if (symbolName && isFunction(args[1], 'Function'))
          typeFunctionTarget(ce, symbolName);

        // §4.5b D13/D15: loosen a minted constructor while the literal body
        // canonicalizes — a constructor-function body's SELF-call must not
        // validate against the strict pre-install signature (see
        // `loosenMintedConstructor`). Restored immediately after; the install
        // below then replaces the definition.
        let restoreCtor: (() => void) | undefined = undefined;
        if (symbolName !== undefined && isFunction(args[1], 'Function')) {
          const scope = ce.context.lexicalScope;
          if (lookupRecord(ce._typeRegistry, symbolName, ce)?.def !== undefined)
            restoreCtor = loosenMintedConstructor(ce, scope, symbolName);
        }

        // A target declared with a signature gives its parameter types to the
        // untyped parameters of the literal, as inferred types: after
        // `ce.declare('b', '(real, real, real) -> real')`, the `t` of
        // `b(x, y, t) \coloneq x + t(y - x)` is a number, so `t(y - x)` is a
        // product, not a call (`headHasNoTypeInformation()`,
        // `boxed-expression/invisible-operator.ts`).
        const inferredParamTypes =
          symbolName !== undefined && isFunction(args[1], 'Function')
            ? declaredSignatureParameterTypes(ce, symbolName, args[1])
            : undefined;
        let canonRhs: Expression;
        try {
          // A literal that is already canonical is kept as it is
          // (`canonicalFunctionLiteral()` returns it unchanged).
          canonRhs =
            inferredParamTypes !== undefined && !args[1].isCanonical
              ? (canonicalFunctionLiteral(args[1], {
                  inferredParamTypes,
                  declaredParamTypes: inferredParamTypes,
                }) ?? args[1].canonical)
              : args[1].canonical;
        } finally {
          restoreCtor?.();
        }

        if (
          symbolName &&
          isFunction(canonRhs, 'ReplaceAt') &&
          sym(canonRhs.op1) === symbolName
        ) {
          for (const selector of canonRhs.ops.slice(1, -1)) {
            const error = selectorError(selector);
            if (error) return error;
          }
        }

        // §4.5b D13 (nominal-types design) — constructor-function recognition
        // must ALSO run at canonicalization time, mirroring `DeclareType`'s
        // canonical-time registration: the static pre-pass (and Block
        // canonicalization) canonicalizes LATER statements before anything
        // evaluates, and their calls must validate against the constructor's
        // overload signature, not the auto-minted one. The evaluate-time
        // assign path re-runs the same installation idempotently.
        if (symbolName !== undefined && isFunction(canonRhs, 'Function')) {
          const scope = ce.context.lexicalScope;
          const t = lookupRecord(ce._typeRegistry, symbolName, ce);
          if (t?.def !== undefined) {
            try {
              if (t.alias !== true) {
                checkTypeConstructorNamespace(
                  scope,
                  symbolName,
                  'constructor-function'
                );
                installConstructorFunction(ce, scope, symbolName, t, canonRhs);
              } else {
                // An alias's same-name function is an ordinary function
                // (§4.5); replacing the minted identity constructor early
                // keeps later statements' arities honest.
                const binding = scope.bindings.get(symbolName);
                if (binding !== undefined && isMintedConstructor(binding)) {
                  const fnDef = assignValueAsOperatorDef(ce, canonRhs);
                  if (fnDef !== undefined) {
                    updateDef(ce, symbolName, binding, fnDef);
                    ce._noteStateEvent({
                      kind: 'redefine',
                      callableBefore: true,
                      callableAfter: true,
                    });
                  }
                }
              }
            } catch {
              // A conflict (D5 collision, D14a overlap) is diagnosed on the
              // evaluate route, which runs the same recognition and throws
              // with the full message; canonicalization stays silent.
            }
          }
        }

        // An assignment to a local of a block gives a value of the local's
        // type: `Block(Assign(a, 1), Assign(a, "x"), a)` is a static error.
        if (symbolName !== undefined && canonRhs.isValid) {
          const mismatch = localAssignmentMismatch(
            ce,
            symbolName,
            canonRhs.type,
            canonRhs
          );
          if (mismatch !== undefined) return mismatch;
        }
        // A destructuring assignment `(a, b) := v` gives each leaf the value
        // at its position: each leaf is checked against the type of that
        // value. A literal tuple value gives the expression at each position,
        // which the check reads; another value gives the leaf types of its
        // static tuple type.
        if (isFunction(symbol, 'Tuple') && canonRhs.isValid) {
          const mismatch = patternAssignmentMismatch(ce, symbol, canonRhs);
          if (mismatch !== undefined) return mismatch;
        }

        const result = ce._fn('Assign', [symbol, canonRhs]);

        return result;
      },
      // The handler is a generator that yields the value operand to evaluate
      // (`operand-steps.ts`): `evaluate()` on the synchronous route,
      // `evaluateAsync()` on the asynchronous one, so that `x = findFit(…)`
      // runs the asynchronous handler of its value (ROADMAP CE-314.1).
      evaluate: ([op1, op2], { engine: ce, numericApproximation }) =>
        runOperandSteps(assignSteps(ce, op1, op2, numericApproximation)),
      evaluateAsync: ([op1, op2], options) =>
        runOperandStepsAsync(
          assignSteps(options.engine, op1, op2, options.numericApproximation),
          options
        ),
    },

    Assume: {
      description:
        'Record an assumption about a symbol. Evaluates to the outcome as ' +
        'a string: "ok", "tautology", "contradiction", "not-a-predicate" ' +
        'or "internal-error".',
      lazy: true,
      // Writes the assumptions of a scope that outlives the application: the
      // `scope` label (see `Assign`).
      // A string, not a symbol: two of the outcomes ("not-a-predicate",
      // "internal-error") are not valid symbol names, so a symbol result
      // rendered as an invalid-symbol Error for exactly the failure cases.
      signature: '(any) scope -> string',
      parameters: [
        {
          description:
            'The predicate to assume, such as an inequality or a membership; another expression gives "not-a-predicate".',
          sample: 'x > 0',
        },
      ],
      examples: ['Assume(x > 0)'],
      evaluate: (ops, { engine: ce }) => ce.string(ce.assume(ops[0])),
    },

    Declare: {
      description:
        'Declare a symbol in the current scope, optionally assigning a type ' +
        'and an initial value. An optional trailing attributes dictionary ' +
        '(with keys `type`, `value`, `constant` and `holdUntil`) can further ' +
        'describe the definition, e.g. to declare a constant. Another key in ' +
        'that dictionary is the error `invalid-declaration-attribute`: a ' +
        'dictionary given as the initial value is the `value` attribute, or ' +
        'is followed by an attributes dictionary. With a value, ' +
        'evaluates to that value; otherwise evaluates to `Nothing`.',
      lazy: true,
      // The attributes dictionary of `let y = f(x)` holds the initial value,
      // and a dictionary that holds an `Error` is invalid. The handler must
      // run anyway: it evaluates the initial value, which gives the error
      // with the frames of the failing calls.
      inspectsErrors: true,
      // Introduces a binding in a scope that outlives the application: the
      // `scope` label (see `Assign`).
      // The attributes bag's entry VALUES are arbitrary expressions — a
      // `value` entry can be typed `range | nothing`, say — so the parameter
      // uses unrestricted `dictionary<any>`, equivalent to bare `dictionary`.
      signature:
        '(symbol, type: (string | symbol)?, value: any?, attributes: dictionary<any>?) scope -> any',
      examples: ['let x: integer = 5\nx + 1'],
      // A STORING writer, like `Assign`: no position applies a function-valued
      // operand, so `Declare(f, "function", randomLambda)` is `{scope}`. The
      // value's PRODUCTION effects still count.
      invokes: false,
      // With a positional value operand, `Declare` evaluates to the value;
      // otherwise to `Nothing`. (A trailing dictionary operand is the
      // attributes bag, not a value.)
      type: (ops, context) =>
        BoxedType.forResult(
          ops[2] && !isDictionaryOperand(ops[2]) ? ops[2].type : 'nothing',
          context.engine._typeResolver
        ),
      canonical: (args, { engine: ce }) => {
        // Note: we can't use checkType() because it canonicalized/bind the argument.
        // A `Tuple` first operand is a destructuring pattern (`let (x, y) = v`):
        // kept raw — canonicalizing it would bind the about-to-be-declared
        // names to any existing outer definitions.
        let symbolExpr = args[0];
        if (!isSymbol(symbolExpr) && !isFunction(symbolExpr, 'Tuple')) {
          // If the argument was not a symbol literal, see if we can evaluate it to a symbol
          symbolExpr = checkType(ce, args[0], 'symbol');
        }

        // A local is declared by a statement of a block or of a function
        // body: a `Declare` in a branch of a conditional or in a loop body
        // is a static error.
        if (isInBranch())
          return ce.error([
            'declaration-below-statement',
            (isFunction(symbolExpr, 'Tuple')
              ? tuplePatternNames(symbolExpr)[0]
              : sym(symbolExpr)) ?? 'Nothing',
          ]);

        // A key of the attributes dictionary that is not an attribute name
        // is a static error: the key is not read, and a dictionary meant as
        // the value would leave the name without a value.
        const invalidAttribute = invalidDeclareAttribute(args);
        if (invalidAttribute !== undefined)
          return ce.error(['invalid-declaration-attribute', invalidAttribute]);

        // A constant is never assigned, so a constant declared with no value
        // can never get one, in a block as well (`const c` in Epsil).
        if (!declareHasValue(args) && declareIsConstant(args))
          return ce.error([
            'declaration-without-value',
            (isFunction(symbolExpr, 'Tuple')
              ? tuplePatternNames(symbolExpr)[0]
              : sym(symbolExpr)) ?? 'Nothing',
            'constant',
          ]);

        // Sequence declarations reserve a slot; execution initializes it only
        // when its initializer or a later assignment runs.
        const pairedNames = takePairedFunctionNames();
        const local = isSymbol(symbolExpr)
          ? ce.context.lexicalScope.bindings.get(symbolExpr.symbol)
          : undefined;
        if (
          !declareHasValue(args) &&
          !(local && isValueDef(local) && local.value._blockLocal)
        ) {
          const signature =
            isSymbol(symbolExpr) && declaresFunctionType(ce, args[1]);
          if (!signature || !pairedNames?.has(sym(symbolExpr) ?? ''))
            return ce.error([
              'declaration-without-value',
              sym(symbolExpr) ?? 'Nothing',
            ]);
        }

        // A local declared with a function literal and no type is typed as
        // a variable that is assigned the same literal (see `Assign`).
        if (
          isSymbol(symbolExpr) &&
          isFunction(rawDeclaredValue(args), 'Function')
        )
          typeFunctionTarget(ce, symbolExpr.symbol);

        // A constant whose value is a constant default (an Epsil
        // `const W = 5`) is a constant default for a function or a lambda
        // of a later statement; any other declaration of the name makes it
        // a variable again (`noteConstantDeclaration()`). `attributes` is
        // the canonical attributes dictionary of the declaration, if any.
        // Each symbol of a destructuring target (`let (W, b) = (7, 0)`) is
        // a variable.
        const markVariables = (pattern: Expression): void => {
          if (isSymbol(pattern))
            noteConstantDeclaration(ce, pattern.symbol, undefined);
          else if (isFunction(pattern, 'Tuple'))
            pattern.ops.forEach(markVariables);
        };
        const noteDeclaration = (
          attributes: Expression | undefined,
          initializer?: Expression
        ): void => {
          if (isSymbol(symbolExpr))
            noteConstantDeclaration(
              ce,
              symbolExpr.symbol,
              attributes,
              initializer
            );
          else markVariables(symbolExpr);
        };

        // The initial value reads each declared name in the scope that
        // encloses the declaration: `let t = t * 2` reads the outer `t`. A
        // function literal reads no name when it is evaluated: its body
        // reads the declared name when it is called, after the declaration
        // ran. So does a literal that the value stores in a list, a tuple or
        // a dictionary (`boxStoredFunctionLiterals()`).
        const initialValue = (value: Expression): Expression =>
          isFunction(args.length >= 3 ? args[2] : undefined, 'Function') ||
          isFunction(rawDeclaredValue(args), 'Function')
            ? value.canonical
            : withOuterNames(ce, symbolExpr, value, (held) => held.canonical);

        if (args.length === 2) {
          // The second operand is either a type (kept raw, so that a
          // type-name symbol such as `real` is not auto-declared as a
          // variable) or a trailing attributes dictionary (canonicalized so
          // that its `.get(...)` accessor works during evaluation).
          const op =
            args[1].operator === 'Dictionary' ? initialValue(args[1]) : args[1];
          const parts = [symbolExpr, op];
          recordInitializerContract(ce, parts);
          if (isDictionary(op)) markConstantLocal(ce, symbolExpr, op);
          noteDeclaration(isDictionary(op) ? op : undefined);
          return ce._fn('Declare', parts);
        }

        if (args.length === 3) {
          const value = initialValue(args[2]);
          const parts = [symbolExpr, args[1], value];
          recordInitializerContract(ce, parts);
          if (isDictionary(value)) markConstantLocal(ce, symbolExpr, value);
          noteDeclaration(isDictionary(value) ? value : undefined);
          return ce._fn('Declare', parts);
        }

        if (args.length === 4) {
          const attributes = initialValue(args[3]);
          const initializer = initialValue(args[2]);
          const parts = [symbolExpr, args[1], initializer, attributes];
          recordInitializerContract(ce, parts);
          markConstantLocal(ce, symbolExpr, attributes);
          noteDeclaration(
            isDictionary(attributes) ? attributes : undefined,
            initializer
          );
          return ce._fn('Declare', parts);
        }

        return null;
      },
      // As for `Assign`: a generator that yields the value operand to
      // evaluate, driven by `evaluate()` or by `evaluateAsync()`.
      evaluate: (ops, { engine: ce }) => runOperandSteps(declareSteps(ce, ops)),
      evaluateAsync: (ops, options) =>
        runOperandStepsAsync(declareSteps(options.engine, ops), options),
    },

    DeclareType: {
      description:
        'Declare a type. The type belongs to the scope that the program ' +
        'runs in, and a name is declared once per scope; a program run in ' +
        'an inner scope may declare the name again, and its type shadows ' +
        'the outer one there. ' +
        'This is only valid at the top level of a program — inside a block ' +
        'or function body it is an error. The name is a symbol (or a ' +
        'string) and the type a string holding a type expression, e.g. ' +
        '`"tuple<x: integer, y: integer>"`. The type is nominal by default; ' +
        'an optional trailing attributes dictionary with `alias -> True` ' +
        'makes it a structural alias instead, and an additional ' +
        '`typeParams -> "T, U: number"` entry makes it a GENERIC alias whose ' +
        'uses must be applied (`Pair<integer>`). The declaration also mints a ' +
        'value constructor of the same name — `["point", 1, 2]`, an inert ' +
        'tagged value for a nominal type, a checked identity for an alias — ' +
        'except for a `record` body, which mints none. Evaluates to ' +
        '`Nothing`.',
      lazy: true,
      // Introduces a type binding in a scope that outlives the application:
      // the `scope` label (see `Declare`).
      signature:
        '(symbol|string, type: string|symbol|type, attributes: dictionary<any>?) scope -> nothing',
      examples: ['type point = tuple<x: number, y: number>\npoint(1, 2)'],
      // A STORING writer, like `Declare`: no position applies a
      // function-valued operand.
      invokes: false,
      canonical: (args, { engine: ce }) => {
        // The name and type operands are kept RAW: canonicalizing the name
        // would auto-declare it as a variable (or bind a library constant),
        // and canonicalizing the type would do the same to a type-name symbol
        // such as `real`. Only a trailing attributes dictionary is
        // canonicalized, so that its `.get(...)` accessor works.
        const attrs = args[2]?.canonical;

        // Register during the canonical pass, so that the statements
        // canonicalized after this one (in the same `Block`) see the type.
        const settled: { typeText?: string } = {};
        const err = declareTypeStatement(ce, args[0], args[1], attrs, settled);
        if (err) return err;

        // A FUNCTION-shaped type operand (`Type(x)`, a computed `TypeFrom`)
        // was EVALUATED by the registration above. Keeping the raw operand
        // would make the evaluate handler — which runs the same registration
        // again — evaluate it a SECOND time, so an impure operand could
        // declare a different type than this pass just did. Carry the settled
        // type VALUE instead: re-settling an already-canonical text is a
        // no-op, which makes the evaluate pass idempotent by construction. A
        // name operand stays raw (canonicalizing it would auto-declare it).
        const typeOp =
          settled.typeText !== undefined
            ? ce._fn('TypeFrom', [ce.string(settled.typeText)])
            : args[1];
        const ops = [args[0], typeOp];
        if (attrs) ops.push(attrs);
        return ce._fn('DeclareType', ops);
      },
      evaluate: (ops, { engine: ce }) => {
        // Idempotent: the canonical pass normally already registered the type
        // in this same scope object, and the record's origin stamp makes the
        // registration of the same statement a no-op.
        return declareTypeStatement(ce, ops[0], ops[1], ops[2]) ?? ce.Nothing;
      },
    },

    DeclareSumType: {
      description:
        'Declare a SUM TYPE: N nominal variants plus the transparent union ' +
        'that names them, in one statement — the lowering of the Epsil sugar ' +
        '`type node = lit(num: number) | plus(op1: node, op2: node)`. The ' +
        'name is a symbol (or a string); each variant is a ' +
        '`["Tuple", name, payload]` pair whose payload is a type string ' +
        '(`"nothing"` for a nullary variant). An optional attributes ' +
        'dictionary at operand 1 — ahead of the variants — carries ' +
        '`typeParams -> "T"` for a generic sum, whose parameters are ' +
        'distributed to each variant by usage. The sum name is ' +
        'forward-registered before the variants are declared, so a payload ' +
        'may name it bare. A variant name that already names a type, is ' +
        'reserved, or is a builtin is rejected and NOTHING is declared. ' +
        'Like `DeclareType`, it declares in the scope that the program runs ' +
        'in, once per scope, and is only valid at the top level of a ' +
        'program. Evaluates to `Nothing`.',
      lazy: true,
      // Introduces type bindings (and their constructors) in a scope that
      // outlives the application: the `scope` label, as `DeclareType`.
      signature: '(symbol|string, any*) scope -> nothing',
      examples: [
        'type shape = circle(r: number) | square(s: number)\nmatch square(3) {\n  circle(r) => pi * r^2\n  square(s) => s^2\n}',
      ],
      // A STORING writer, like `DeclareType`.
      invokes: false,
      canonical: (args, { engine: ce }) => {
        // The name and the variant tuples are kept RAW — canonicalizing them
        // would auto-declare the names as variables. Only an attributes
        // dictionary is canonicalized, so that its `.get(…)` accessor works.
        const ops = [...args];
        if (ops.length > 1 && !isFunction(ops[1], 'Tuple'))
          ops[1] = ops[1].canonical;

        // Register during the canonical pass, so that the statements
        // canonicalized after this one see the sum and its variants.
        const err = declareSumTypeStatement(ce, ops);
        if (err) return err;
        return ce._fn('DeclareSumType', ops);
      },
      evaluate: (ops, { engine: ce }) =>
        declareSumTypeStatement(ce, ops) ?? ce.Nothing,
    },

    DeclareProtocol: {
      description:
        'Declare a PROTOCOL: a set of function and property requirements a ' +
        'type may declare itself to satisfy. A protocol is declared in the ' +
        'scope that the program runs in, once per scope, like a type (a ' +
        'program run in an inner scope shadows it there), but it is NOT a ' +
        'type. This is only valid at the top level of a program. The name ' +
        'is a symbol (or a string); the ' +
        'optional members ride as a dictionary of ' +
        '`member -> ["Pair", "function"|"readonly"|"readwrite", signature]`, ' +
        'with the signature as a type-expression string. A `function` ' +
        "member's first parameter must be typed `Self`, the substitution " +
        'token standing for the conforming type. A protocol with no members ' +
        'is a SEMANTIC protocol (a marker). An optional third operand ' +
        '`["List", parent, …]` names the protocols this one EXTENDS: a type ' +
        'that conforms to it conforms to each of them, and its ' +
        'implementation block may implement their members. The members ' +
        'operand is then required (`["Dictionary"]` when there are none). ' +
        'An optional fourth operand documents the protocol: ' +
        '`["Dictionary", description: string, members: ["Dictionary", ' +
        'member: string]]` (the `///` comments of an Epsil `protocol` ' +
        'statement); the two operands before it are then required. ' +
        'Evaluates to `Nothing`.',
      lazy: true,
      // Introduces a declaration of the program's scope that outlives the
      // application: the `scope` label (see `DeclareType`).
      signature:
        '(symbol|string, members: dictionary<any>?, parents: any?, attributes: dictionary<any>?) scope -> nothing',
      examples: [
        'protocol Area { function area(self: Self) -> number }\ntype square = tuple<side: number> is Area {\n  function area(self: square) -> number { self.side^2 }\n}\narea(square(3))',
      ],
      // A STORING writer, like `DeclareType`: no position applies a
      // function-valued operand.
      invokes: false,
      canonical: (args, { engine: ce }) => {
        // Every operand is kept RAW: canonicalizing the name would
        // auto-declare it as a variable, and the members dictionary carries
        // `Self`-typed signatures no type resolver knows.
        const err = declareProtocolStatement(
          ce,
          args[0],
          args[1],
          args[2],
          args[3]
        );
        if (err) return err;
        return ce._fn('DeclareProtocol', args);
      },
      evaluate: (ops, { engine: ce }) =>
        declareProtocolStatement(ce, ops[0], ops[1], ops[2], ops[3]) ??
        ce.Nothing,
    },

    DeclareConformance: {
      description:
        'Declare that a type CONFORMS to one or more protocols — the ' +
        'lowering of the Epsil `type string is Hashable & Comparable` ' +
        'statement. The target rides as a type-expression string and must be ' +
        'named and ground (not a union, an anonymous structural type or a ' +
        '`type alias` name); the protocols ride as a `List` of names. An ' +
        'optional trailing dictionary carries the implementation block, ' +
        'member name -> function literal (property handlers under the ' +
        'mangled keys `__get__x` / `__set__x`); it may only accompany a ' +
        'SINGLE protocol. A CONDITIONAL conformance carries, ahead of that ' +
        'block, the source text of its trailing `where` clause as a string: ' +
        'the target is then a head pattern naming the variables the clause ' +
        'binds (`list<T>` with `"where T is Comparable"`). Conformance is ' +
        'monotone — it can be added but ' +
        'never removed — and a re-declaration is a no-op. Evaluates to ' +
        '`Nothing`.',
      lazy: true,
      signature:
        '(target: string|symbol, protocols: any, whereClauseOrImplementation: any?, implementation: dictionary<any>?) scope -> nothing',
      examples: [
        'protocol Copyable {}\ntype string is Copyable\n"abc" is Copyable',
      ],
      invokes: false,
      canonical: (args, { engine: ce }) => {
        const err = declareConformanceStatement(
          ce,
          args[0],
          args[1],
          args[2],
          args[3]
        );
        if (err) return err;
        return ce._fn('DeclareConformance', args);
      },
      evaluate: (ops, { engine: ce }) =>
        declareConformanceStatement(ce, ops[0], ops[1], ops[2], ops[3]) ??
        ce.Nothing,
    },

    ProtocolMember: {
      description:
        'Invoke a protocol member on a value — the lowering of a QUALIFIED ' +
        'protocol call (`Comparable.compare(x, y)` or ' +
        '`x.(Comparable.compare)(y)` in Epsil, and ' +
        '`Apply(Field(Comparable, "compare"), x, y)`, which canonicalize to ' +
        '`ProtocolMember("Comparable", "compare", x, y)`). The first two operands ' +
        'name the protocol and the member; the rest are the call arguments. ' +
        'Dispatch is dynamic and restricted to the named protocol: the most ' +
        'specific conformance implementation for the runtime type of the ' +
        'first argument is invoked. Several equally specific implementations ' +
        'are `protocol-call-ambiguous`; none is ' +
        '`protocol-implementation-missing`; an argument whose type cannot ' +
        'decide the question leaves the call symbolic.',
      signature:
        '(protocol: string, member: string, arguments: any*) -> unknown',
      examples: [
        'protocol Negatable { function negated(self: Self) -> Self }\ntype number is Negatable { function negated(self) -> number { -self } }\nNegatable.negated(5)',
      ],
      canonical: (ops, { engine: ce }) => canonicalProtocolMember(ce, ops),
      // The handler reads the operands' names and types only, through the
      // read-only engine view's protocol registry.
      type: (ops, { engine: ce }) =>
        BoxedType.forResult(
          protocolMemberResultType(ce, ops),
          ce._typeResolver
        ),
      evaluate: (ops, options) =>
        evaluateProtocolMember(options.engine, ops, options),
    },

    // The default of an optional parameter of a protocol member's dispatcher
    // (`engine-protocols.ts`, `agreedDispatcherSignature`): it holds the
    // position that a named argument skips, and the dispatcher replaces it
    // with the default of the requirement it selects.
    ProtocolDefault: {
      description:
        'Stands for the default value of a parameter in a call of a protocol member: the call receives the default that the selected requirement declares for that parameter.',
      examples: [
        'protocol Scaled { function scale(self: Self, by: real = 2, shift: real = 0) -> real }\ntype number is Scaled { function scale(self, by, shift) -> real { self * by + shift } }\nscale(5, shift: 1)',
      ],
      type: 'unknown',
      isConstant: true,
    },

    // Deliberately NOT `lazy`: the operands are evaluated before the handler
    // runs, which is what guarantees a `set` handler — an author's, or one the
    // engine synthesized for a field-backed property — receives the EVALUATED
    // value rather than the unevaluated right-hand side. A store must write
    // what its right-hand side evaluates to, exactly as assignment to an
    // identifier does, and holding the operands would break that on every
    // route that reaches a setter through this operator.
    // (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "A store writes the
    // evaluated value".)
    //
    // A SET through this operator (the FOUR-operand form) carries the `state`
    // effect, and the signature below does not spell it: three operands are a
    // READ and four are a WRITE, so one declared arrow cannot describe both.
    // The label is applied per call site instead, by `mutationEffects()` in
    // `boxed-expression/effects-of.ts` on the runtime channel and by the
    // `ProtocolProperty` arm of `boxed-expression/effects-inference.ts` on the
    // inference channel. What justifies labelling every set rather than asking
    // the registry what the selected handler does: a writable property is
    // meaningful only on a mutable object
    // (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Which types can conform"),
    // so a set is a heap store by definition — an author's `set` handler
    // storing into a field, or the accessor the engine synthesizes for a
    // field-backed property.
    ProtocolProperty: {
      // Neither half invokes a function-valued operand: a READ loads or
      // computes the property and a SET hands the value to the setter, and in
      // both the operands are the protocol name, the property name, the
      // receiver and the value — never a callback this operator applies. The
      // flag makes the two effect channels agree on that: the runtime
      // projection stops consulting `invokesAt`, and the `ProtocolProperty`
      // arm of `effects-inference.ts` correspondingly skips `projectOperands`.
      invokes: false,
      description:
        'Read (or write) a protocol PROPERTY through a NAMED protocol — the ' +
        'lowering of the qualified field form `person.(Nameable.name)` ' +
        '(protocols design P6, amending the D16 field grammar). The first ' +
        'two operands name the protocol and the property; the third is the ' +
        'receiver. A fourth operand makes it a property STORE — the qualified ' +
        'write `person.(Nameable.name) = v` — which invokes the `set` ' +
        'accessor against the receiver, discards what it returns, and ' +
        'evaluates to the value assigned; a receiver that is not an object is ' +
        '`immutable-value-assignment`. Dispatch is dynamic and restricted to ' +
        'the named protocol: the most specific conformance implementation for ' +
        'the runtime type of the receiver is invoked.',
      signature:
        '(protocol: string, property: string, receiver: any, value: any?) -> unknown',
      examples: [
        'protocol Signed { readonly sign: string }\ntype number is Signed {\n  get sign(self) -> string { if (self < 0) { "-" } else { "+" } }\n}\nlet x = -12\nx.(Signed.sign)',
      ],
      // See `ProtocolMember`: names and types only, no operand expression.
      type: (ops, { engine: ce }) =>
        BoxedType.forResult(
          protocolPropertyResultType(ce, ops),
          ce._typeResolver
        ),
      evaluate: (ops, options) =>
        evaluateProtocolPropertyOperator(options.engine, ops, options),
    },

    /** Return the type of an expression */
    Type: {
      description:
        'The STATIC type of an expression, as a type value: ' +
        '`Type("hi")` is `TypeFrom("string")`. The observer does not ' +
        'evaluate its operand, except a name with no declared type, which ' +
        'gives the widened type of the value it holds. Recover the text with `StringFrom(Type(x))`; ' +
        'in a string interpolation a type value renders as its text ' +
        'directly. BREAKING (2026-08-19, ruling R3 of ' +
        '`docs/TYPE-SYSTEM.md`): the result used to ' +
        'be a STRING, and `Type(x) == "some text"` is now always `False` — ' +
        'use `x is T`, `Subtype(Type(x), u)`, or compare `StringFrom` text.',
      lazy: true,
      // An observer: `Type("a" + 1)` is the `error` type value. Holding the
      // operand is what makes that work on the box/parse routes (the raw
      // operand carries no `Error` node yet); the flag makes it work on the
      // routes that hand over an already-canonical operand —
      // `("a" + 1) |> Type`, `Apply(Type, …)`.
      inspectsErrors: true,
      signature: '(any) -> type',
      parameters: [
        {
          description:
            'The expression whose static type is returned; it is not evaluated.',
          sample: '[1, 2, 3]',
        },
      ],
      examples: ['Type("hi")', 'Type([1, 2, 3])'],
      // `inspectsErrors` deliberately lets a well-formed `Type(Error(...))`
      // observe the operand instead of propagating it. It also lets the
      // evaluate handler see Error nodes inserted by arity validation, so
      // reject malformed arity before those can be mistaken for the operand.
      canonical: (ops, { engine: ce }) => {
        // A `Sequence` operand contributes its own operands to the argument
        // list, so the effective arity is only known after lifting them:
        // `Type(Sequence(a, b))` arrives as one operand but supplies two
        // arguments, and would otherwise skip arity validation entirely.
        const args = flattenSequence(ops);
        if (args.length === 1) return ce._fn('Type', args);

        const xs = checkArity(ce, args, 1);
        // Report the marker arity validation INTRODUCED, never merely the
        // first `Error` in the list: since `inspectsErrors` lets a
        // well-formed operand be an `Error` itself, `Type(Error("boom"), 2)`
        // must surface the extra argument rather than the operand's own
        // error. `checkArity` puts its markers at the positions the expected
        // arity does not cover — a `missing` pad from `args.length` up, or an
        // `unexpected-argument` from index 1 (the arity) up — so the search
        // starts at the first such position.
        const marker = xs
          .slice(Math.min(1, args.length))
          .find((x) => isFunction(x, 'Error'));
        return marker ?? ce._fn('Type', xs);
      },
      // The operand is lazy (Type reports the static type, without
      // evaluating), but a *non-canonical* expression has no type — a lazy
      // operand is not canonicalized, so `Type(y)` reported "unknown" even
      // for a symbol bound to an integer. Canonicalize, don't evaluate.
      //
      // A name with no declared type (an untyped parameter or local, a
      // `match` capture) gives the type of the value it holds now, widened
      // as for a value assigned to an untyped global (`inferTypeFromValue()`):
      // `f(x) = type(x); f(1)` is `integer`. A name with a declared type
      // gives that type.
      evaluate: ([x], { engine: ce }) => {
        const operand = x.canonical;
        let type = operand.type;
        if (isSymbol(operand) && hasInferredType(operand)) {
          const value = operand.evaluate();
          if (!isSymbol(value, operand.symbol))
            type = inferTypeFromValue(ce, value);
        }
        // Settle the observed type like any other construction. Its text
        // comes from the engine's own serializer, so a parse failure here is
        // an engine bug — surfaced, not hidden. A generic function's
        // quantified signature is admissible (polytype VALUES are legal;
        // only the comparison operators reject them). A record that this
        // scope does not read by its name (a private type of a module, a
        // type imported under an alias) is written by the name the scope
        // reads, or bound to its record (`typeValueOfType()`).
        const settled = typeValueOfType(ce, type.type);
        if ('error' in settled)
          return ce.error(['invalid-value', settled.error], x.toString());
        return typeValue(ce, settled);
      },
    },

    /** A type expression reified as a first-class value. */
    TypeFrom: {
      description:
        'A type expression as a first-class value, constructed from its ' +
        'text: `TypeFrom("list<integer>")`. The value SETTLES at ' +
        'construction — the text is parsed, reduced, and stored back as its ' +
        'canonical form — so two values built from equivalent spellings ' +
        '(`"integer|real"`, `"real|integer"`) are the same value. `==` ' +
        'between two type values is mutual subtyping (it also equates an ' +
        'alias with its body); `==` between a type value and anything else, ' +
        'a string included, is `False`. Construction never touches the type ' +
        'registry: a forward reference (`type X`) or an unknown name is an ' +
        'error, not a registration.',
      // A settled node IS the value (like `RegExp`), but unlike `RegExp` a
      // COMPUTED operand cannot stay inert: identity compares the stored
      // canonical text, so an unsettled node is a pending construction, and
      // evaluation is what settles it. A literal operand settles at
      // canonicalization instead, surfacing a typo at the author's line.
      signature: '(text: string) -> type',
      parameters: {
        text: {
          description:
            'The text of the type; an unknown type name is an error.',
          sample: '"list<integer>"',
        },
      },
      examples: ['TypeFrom("integer | real") == TypeFrom("real")'],
      invokes: false,
      canonical: (ops, { engine: ce }) => {
        const xs = checkArity(ce, ops, 1);
        // Surface an arity failure BEFORE the literal fast path below, which
        // rebuilds the node from the first operand alone: `checkArity` reports
        // a surplus operand by APPENDING an `unexpected-argument` Error node
        // (and pads a missing one with `Error("missing")`), so a fast path
        // that keeps only the first operand would drop the report and let
        // `TypeFrom("integer", "typo")` canonicalize clean.
        const err = xs.find((x) => isFunction(x, 'Error'));
        if (err !== undefined) return err;
        const [text] = xs;
        if (text !== undefined && isString(text)) {
          // A text that a type value carries keeps its bindings.
          const settled = settleTypeOperand(ce, text, text.string);
          if ('error' in settled)
            return ce.error(['invalid-value', settled.error], text.toString());
          return typeValue(ce, settled);
        }
        return ce._fn('TypeFrom', xs);
      },
      evaluate: ([text], { engine: ce }) => {
        // A literal operand was already settled by the canonical handler, and
        // settling is idempotent — re-settling a canonical text is a no-op
        // that rebuilds the same node. Only a COMPUTED operand does real work
        // here: it has evaluated to a string by now (the operand is strict),
        // and settling it completes the construction.
        if (text === undefined || !isString(text)) return undefined;
        const settled = settleTypeOperand(ce, text, text.string);
        if ('error' in settled)
          return ce.error(['invalid-value', settled.error], text.toString());
        return typeValue(ce, settled);
      },
      // The `Equal` tier of type values: MUTUAL SUBTYPING, against the
      // CURRENT registry — it equates what reduction cannot see (an alias
      // name and its body), while `isSame` stays the immutable canonical-text
      // identity. A settled type value never equals a non-type value — in
      // particular `t == "integer"` is False, never a text comparison (plan
      // ruling R8).
      eq: (a: Expression, b: Expression) => {
        const ta = settledTypeText(a);
        if (ta === undefined) return undefined;
        const tb = settledTypeText(b);
        if (tb === undefined) {
          // `b` is not a settled type value. Decide on its STATIC type: a
          // value that cannot be a type value is definitively unequal — in
          // particular `t == "integer"` is False, never a text comparison,
          // and so is `t == True`. Only an operand that could still hold a
          // type value stays undecided; `couldMatch` is the predicate for
          // that (it answers "could a value of this type be a `type`?", so
          // `unknown`, `any` and a union such as `type | nothing` all remain
          // undecided, where `matches()` would wrongly rule them out).
          return b.type.couldMatch('type') ? undefined : false;
        }
        // Each text is read with the bindings of its value.
        return typeValuesEqual(a, b);
      },
    },

    /** The subtype relation between two types, as a predicate */
    Subtype: {
      description:
        'True iff the FIRST operand is a subtype of the second — ' +
        '`Subtype("integer", "number")` is `True`, `Subtype("number", ' +
        '"integer")` is `False`. This is the same compatibility relation ' +
        'annotations and signatures use. Operands are type values or type ' +
        'text; a quantified (`where`) type is not comparable and errors.',
      signature: '(subtype: string|type, supertype: string|type) -> boolean',
      examples: ['Subtype("integer", "number")'],
      canonical: (ops, { engine: ce }) => {
        const xs = checkArity(ce, ops, 2);
        // Rewrite a LITERAL string operand to a settled type value, so a typo
        // errors at the author's line — the plan's per-operator string
        // acceptance (`docs/TYPE-SYSTEM.md`,
        // "String acceptance"). A computed operand stays as written and is
        // parsed at evaluation.
        const rewritten = xs.map((op) => {
          if (!isString(op)) return op;
          const settled = settleTypeText(ce, op.string);
          if ('error' in settled)
            return ce.error(['invalid-value', settled.error], op.toString());
          return typeValue(ce, settled);
        });
        const err = rewritten.find((x) => isFunction(x, 'Error'));
        if (err !== undefined) return err;
        return ce._fn('Subtype', rewritten);
      },
      evaluate: ([a, b], { engine: ce }) => {
        // Each operand is a settled type value, or a string that computed at
        // evaluation time (settle it now — same forwarding-disabled parse as
        // construction, so no route mutates the registry). Anything else
        // stays symbolic. Settling happens EXACTLY ONCE per operand: the
        // parsed `Type` is kept next to the canonical text, so the polytype
        // check and the comparison below reuse it instead of re-parsing.
        // Settling an already-settled value's stored text is a no-op on the
        // text (settling is idempotent) and is what produces its `Type`.
        const types: Type[] = [];
        for (const op of [a, b]) {
          const settled =
            settleTypeValue(ce, op) ??
            (isString(op) ? settleTypeText(ce, op.string) : undefined);
          if (settled === undefined) return undefined;
          if ('error' in settled)
            return ce.error(['invalid-value', settled.error], op.toString());
          types.push(settled.type);
        }
        const [pa, pb] = types;
        if (isPolytype(pa) || isPolytype(pb))
          return ce.error(
            [
              'polytype-comparison-unsupported',
              'a quantified (`where`) type cannot be compared with `Subtype`',
            ],
            (isPolytype(pa) ? a : b).toString()
          );
        return ce.type(pa).matches(ce.type(pb)) ? ce.True : ce.False;
      },
    },

    /** The dynamic type test: does this VALUE inhabit this type? */
    MatchesType: {
      description:
        'True iff the first operand, EVALUATED, is a value of the given ' +
        'type — the engine form of the Epsil `x is T` test and of `match` ' +
        'type patterns, which both lower here. The subject is never ' +
        'unwrapped: a type VALUE is a value like any other, so ' +
        '`MatchesType(TypeFrom("integer"), "number")` is `False` while ' +
        '`MatchesType(TypeFrom("integer"), "type")` is `True`; the ' +
        'type-to-type question is `Subtype`. A settled subject is decided ' +
        'both ways; a valueless or unresolved subject answers from its ' +
        'static type when that decides it, and stays symbolic otherwise.',
      // An OBSERVER, like `IsError`: the subject is held so an `Error` value
      // can be inspected (`err is error` → True) instead of propagating away
      // before the test runs, and `inspectsErrors` extends that to the routes
      // that hand over an already-canonical operand. The handler
      // canonicalizes and evaluates the held subject exactly once.
      lazy: true,
      inspectsErrors: true,
      signature: '(subject: any, type: string|type) -> boolean',
      examples: ['MatchesType([1, 2], "list<integer>")'],
      canonical: (ops, { engine: ce }) => {
        // A protocol that a namespace exports (`x is g::Shape` in Epsil): the
        // parser cannot tell a protocol from a type of a module, so the test
        // is the conformance test (`Conforms`) when the name reads a
        // protocol. The type operand is read as written.
        const written = ops[1];
        const text =
          ops.length !== 2
            ? undefined
            : isString(written)
              ? written.string
              : isFunction(written, 'TypeFrom') && isString(written.op1)
                ? written.op1.string
                : undefined;
        if (
          text !== undefined &&
          /^[A-Za-z_]\w*::[A-Za-z_]\w*$/.test(text) &&
          lookupRecord(ce._protocolRegistry, text, ce) !== undefined
        )
          return ce._fn('Conforms', [ops[0], ce.string(text)]);
        const xs = checkArity(ce, ops, 2);
        const err = xs.find((x) => isFunction(x, 'Error'));
        // Arity errors only: a malformed call must surface its own problem.
        // A well-formed call whose SUBJECT is an error value must NOT — the
        // whole point of the observer contract is to test such a subject.
        if (err !== undefined && xs.length !== 2) return err;
        // The subject stays RAW (held); only the TYPE operand is normalized:
        // a literal string settles to a type value here, at the author's
        // line (§3.1's per-operator string acceptance).
        const t = xs[1];
        if (t !== undefined && isString(t)) {
          const settled = settleTypeText(ce, t.string);
          if ('error' in settled)
            return ce.error(['invalid-value', settled.error], t.toString());
          return ce._fn('MatchesType', [xs[0], typeValue(ce, settled)]);
        }
        return ce._fn('MatchesType', xs);
      },
      evaluate: ([subject, t], { engine: ce }) => {
        if (subject === undefined || t === undefined) return undefined;
        // `lazy: true` holds BOTH operands, so the type operand arrives raw
        // too: a symbol bound to a type value, or a computed string, resolves
        // only once evaluated (without this it would stay symbolic forever).
        // Canonicalize first, for the same reason the subject does: a held
        // operand arrives unbound on the box/parse routes.
        const tv = t.canonical.evaluate();
        // Only the SUBJECT is inspected (that is the observer's point); an
        // Error in the TYPE operand is the caller's mistake and propagates.
        if (isFunction(tv, 'Error')) return tv;
        // Resolve the TYPE operand: a settled type value, or a string that
        // computed at evaluation (same forwarding-disabled parse as
        // construction — no route mutates the registry).
        const settled =
          settleTypeValue(ce, tv) ??
          (isString(tv) ? settleTypeText(ce, tv.string) : undefined);
        if (settled === undefined) return undefined;
        if ('error' in settled)
          return ce.error(['invalid-value', settled.error], tv.toString());
        if (isPolytype(settled.type))
          return ce.error(
            [
              'polytype-comparison-unsupported',
              'a quantified (`where`) type cannot be the target of a type test',
            ],
            tv.toString()
          );
        // The single evaluation of the held subject: canonicalize (a held
        // operand arrives unbound on the box/parse routes), then evaluate.
        const v = subject.canonical.evaluate();
        const verdict = dynamicTypeTest(ce, v, settled.type);
        if (verdict === undefined) return undefined;
        return verdict ? ce.True : ce.False;
      },
    },

    /** Protocol conformance test */
    Conforms: {
      description:
        'True iff the subject conforms to EVERY named protocol. A `type` ' +
        'VALUE subject asks whether that type conforms (the branch is ' +
        'unambiguous because the `type` primitive itself declares no ' +
        'conformances); any other subject is evaluated once and its precise ' +
        'type is asked. This is the lowering of the Epsil ' +
        '`x is Hashable & Comparable` test. A valueless or unresolved ' +
        'subject stays symbolic; an unknown protocol name is an error; an ' +
        'Error-valued subject answers `False` (the `error` type declares no ' +
        'conformances). Conformance is monotone but late-bound: the answer ' +
        'reflects the registry at the moment of evaluation.',
      // An OBSERVER, exactly like `MatchesType` (all `is` lowerings share
      // the contract, so `err is Hashable` and `err is error` route the same
      // way).
      lazy: true,
      inspectsErrors: true,
      signature: '(subject: any, protocols: string+) -> boolean',
      parameters: [
        {
          description:
            'The value whose type is tested, or a type value to test that type.',
          sample: '"abc"',
        },
        {
          description: 'The name of a protocol; an unknown name is an error.',
          sample: '"Copyable"',
        },
      ],
      examples: [
        'protocol Copyable {}\ntype string is Copyable\nConforms("abc", "Copyable")',
      ],
      canonical: (ops, { engine: ce }) => {
        if (ops.length < 2) {
          const xs = checkArity(ce, ops, 2);
          return (
            xs.find((x) => isFunction(x, 'Error')) ?? ce._fn('Conforms', xs)
          );
        }
        return ce._fn('Conforms', ops);
      },
      evaluate: (ops, { engine: ce }) => {
        const [subject, ...protocols] = ops;
        if (subject === undefined || protocols.length === 0) return undefined;
        // Resolve every protocol NAME first: an unknown protocol is an error
        // regardless of the subject (the internal `conformsTo` oracle answers
        // `false` for an unknown name, but a name that does not exist is a
        // mistake to surface, not a clean `False`).
        const names: string[] = [];
        for (const p of protocols) {
          const pv = p.canonical.evaluate();
          // Only the SUBJECT is inspected; an Error in a protocol operand is
          // the caller's mistake and propagates.
          if (isFunction(pv, 'Error')) return pv;
          if (!isString(pv)) return undefined;
          if (lookupRecord(ce._protocolRegistry, pv.string, ce) === undefined)
            return ce.error(
              [
                'unknown-protocol',
                `there is no protocol named \`${pv.string}\``,
              ],
              p.toString()
            );
          names.push(pv.string);
        }
        const conformsTo = ce._typeResolver.conformsTo;
        if (conformsTo === undefined) return undefined;
        // The single evaluation of the held subject. A finite lazy collection
        // (the value of `map` or of a comprehension) is listed: the type of
        // its elements is then exact.
        const value = subject.canonical.evaluate();
        const v = listedForTypeTest(ce, value);
        // A range conforms by its own type `range`, which a protocol can name
        // (`type range is P`), or by the type of its list.
        const isRange =
          value.isValid &&
          value.isLazyCollection &&
          value.type.type === 'range';
        // A type-value subject asks about the HELD type; anything else asks
        // about the subject's own precise type — but only when that type is
        // EXACT (a value form). A valueless symbol's declared type cannot
        // answer soundly yet: `True` needs the downward-inheritance property
        // of `conformsTo` verified, and `False`-now can flip when a
        // conformance is declared later in the program — so the unsettled
        // case stays symbolic this round
        // (`docs/TYPE-SYSTEM.md`, outcome
        // matrix).
        const settled = settleTypeValue(ce, v);
        let asked: Type | undefined;
        if (settled !== undefined) {
          if ('error' in settled)
            return ce.error(['invalid-value', settled.error], v.toString());
          asked = settled.type;
          // A polytype VALUE is admissible, but asking whether a quantified
          // signature conforms would engage the existential matching machinery
          // the plan defers — the same rejection `Subtype` and `MatchesType`
          // make (`docs/TYPE-SYSTEM.md`, "Polytypes").
          if (isPolytype(asked))
            return ce.error(
              [
                'polytype-comparison-unsupported',
                'a quantified (`where`) type cannot be tested for conformance',
              ],
              v.toString()
            );
        } else if (isValueForm(ce, v)) {
          asked = v.type.type;
        } else if (!isRange) {
          // An undecided test keeps the list it made (`[x, 1]` from
          // `map(f, [a, 1])`), so that a later evaluation does not list the
          // collection again and run its functions again.
          return v === value
            ? undefined
            : ce._fn('Conforms', [v, ...protocols]);
        }
        // The oracle takes the identity key of the protocol that the name
        // names here (`P#2` in a scope that shadows `P`).
        for (const name of names) {
          const key = ce._typeResolver.protocolKey?.(name) ?? name;
          if (isRange && conformsTo('range', key)) continue;
          // A range that is too long to list is undecided. (An infinite range
          // has the type `list<integer>`, not `range`.)
          if (asked === undefined) return undefined;
          if (!conformsTo(asked, key)) return ce.False;
        }
        return ce.True;
      },
    },

    /** True if an expression is (or embeds) an error value */
    IsError: {
      description:
        'True if the expression is an `Error` value, or a frozen expression ' +
        'embedding one (`"a" + 1`). False otherwise. Total.',
      // Holds its operand — the whole point: a strict position would bubble
      // the error away before it could be inspected (error-propagation design
      // §2, rung 1). `inspectsErrors` extends that to the routes that hand
      // over an already-canonical operand (`("a" + 1) |> IsError`), so
      // `IsError(err)` and `err |> IsError` agree.
      lazy: true,
      inspectsErrors: true,
      // Purity follows the `N`/`Evaluate` convention for lazy evaluating
      // wrappers: neither declares `pure`, so both take the definition default
      // (`pure: true`) even though they evaluate their held operand. `IsError`
      // mirrors that verbatim rather than inventing a third rule.
      signature: '(any) -> boolean',
      parameters: [
        {
          description:
            'The expression to test; it is held, so an error in it is inspected, not propagated.',
          sample: 'ln("a")',
        },
      ],
      examples: ['IsError(Ln("a"))', 'IsError(1 + 1)'],
      canonical: (ops, { engine: ce }) => {
        // Arity is enforced HERE, not by the signature: `inspectsErrors` makes
        // the evaluate handler run even on an invalid node, so `IsError()`
        // would otherwise answer a boolean ABOUT ITS OWN missing-operand
        // marker (`True`). Surface the arity error itself instead of wrapping
        // it. Only the malformed-arity case is inspected — a well-formed
        // `IsError(<already-invalid operand>)` must still report `True`.
        if (ops.length !== 1) {
          const xs = checkArity(ce, ops, 1);
          return (
            xs.find((x) => isFunction(x, 'Error')) ?? ce._fn('IsError', xs)
          );
        }
        return ce._fn('IsError', ops);
      },
      // Canonicalize the held operand (like `Type`: a raw operand carries no
      // `Error` node yet — the validation error is minted BY canonicalization),
      // then evaluate it, so a failure that only happens at evaluation
      // (`match-no-case`) is reported too.
      evaluate: ([x], { engine: ce }) =>
        x !== undefined && errorValue(x.canonical.evaluate()) !== undefined
          ? ce.True
          : ce.False,
      evaluateAsync: async ([x], options) => {
        // Evaluated exactly, as on the synchronous route.
        const value =
          x === undefined
            ? undefined
            : await x.canonical.evaluateAsync(
                awaitedOperandOptions(options, { numericApproximation: false })
              );
        return value !== undefined && errorValue(value) !== undefined
          ? options.engine.True
          : options.engine.False;
      },
    },

    Evaluate: {
      description: [
        'Evaluate an expression.',
        'In scalar polynomial arithmetic, resolve the mathematical letters of a factorization in the current scope. Each request opens one layer.',
        'Inside `Hold` or `IsSame`, insert the value at that position. For example, `IsSame(Evaluate(1 + 1), 2)` is True.',
      ],
      lazy: true,
      signature: '(any) -> unknown',
      parameters: [
        { description: 'The expression to evaluate.', sample: 'x + x' },
      ],
      examples: ['Evaluate(x + x)'],
      type: ([x], context) =>
        BoxedType.forResult(x.type, context.engine._typeResolver),
      canonical: (ops, { engine: ce }) => {
        const xs = checkArity(ce, ops, 1);
        // Nested requests can open successive mathematical values.
        return ce._fn('Evaluate', xs);
      },
      // Under a numeric request, the operand is still evaluated exactly, and
      // only its value is approximated: `N(Evaluate(Floor(3x)))` rounds no
      // operand of `Floor`.
      evaluate: ([x], options) => {
        const exact = options.numericApproximation
          ? { ...options, numericApproximation: false }
          : options;
        const value = x.evaluate(exact);
        const opened = openPolynomial(value);
        const result = opened === value ? value : opened.evaluate(exact);
        return options.numericApproximation ? result.N() : result;
      },
      // The asynchronous twin: the operand is evaluated with `evaluateAsync`,
      // so that a long operand yields to the event loop and honours the abort
      // signal (GitHub issue #392).
      evaluateAsync: async (
        [x],
        {
          numericApproximation,
          signal,
          effects,
          _contextStack,
          _precisionWindow,
        }
      ) => {
        const opts = {
          signal,
          _effects: effects,
          _contextStack,
          _precisionWindow,
        };
        const operand = await x.evaluateAsync(opts);
        const opened = x.engine.withEvaluationContext(opts, () =>
          openPolynomial(operand)
        );
        const value =
          opened === operand ? operand : await opened.evaluateAsync(opts);
        if (numericApproximation !== true) return value;
        // The approximation runs in the precision window of the request, for
        // the digits of `N(Evaluate(Pi), 30)`.
        return numericValueAsync(value, opts);
      },
    },

    // Evaluate an expression at a specific point, potentially symbolically
    // i.e. it's the `f|_{a}` notation
    EvaluateAt: {
      description: 'Evaluate a function at one point or between two bounds.',
      lazy: true,
      signature:
        '(f: function, lower: expression, upper: expression?) -> unknown',
      parameters: {
        f: {
          description:
            'The function or formula. A formula uses its unknowns first. ' +
            'When all names have values, eligible names can still be variables.',
          sample: 'x => x^2',
        },
        lower: {
          description:
            'The lower bound; without `upper`, the point at which `f` is evaluated.',
          sample: '1',
        },
        upper: {
          description: 'The upper bound: the result is `f(upper) - f(lower)`.',
          sample: '3',
        },
      },
      examples: ['EvaluateAt(x => x^2, 1, 3)'],
      // A name is held unbound: its descriptor has the type `unknown`, and
      // its type is read from its definition. A name with no definition yet,
      // or that holds a list, gives a value that is not known to be a number.
      type: ([x], context) => {
        const s = x.structureOf?.();
        const def =
          s?.kind === 'symbol' && s.lookupByName !== false
            ? context.engine.lookupDefinition(s.name)
            : undefined;
        const type =
          def?.operator?.signature.type ?? def?.value?.type.type ?? x.type;
        return BoxedType.forResult(
          functionResult(type) ??
            (isSubtype(type, 'number') ? 'number' : 'unknown'),
          context.engine._typeResolver
        );
      },
      canonical: (ops, { engine: ce }) => {
        if (ops.length === 0) return null;
        const all = evaluateAtLiteral(ops[0]);
        if (!all) return null;
        // The bracket `F |_a^b` or `F |_a` of an expression, not of a
        // function literal, with several free variables
        // (`\left.kx\right|_{2}^{5}`): the point or the bounds are for `x`
        // when the point has fewer coordinates than the expression has free
        // variables (`evaluateAtCallee()`).
        const points = ops.slice(1).map((x) => x.canonical);
        const point = points.length === 1 ? points[0] : undefined;
        // A point whose number of coordinates is known only from its value
        // (a symbol `p` with `p := Tuple(2, 3)`): the expression is kept,
        // canonical, and the evaluation chooses the parameters once it has
        // the value of the point (see `evaluate` below).
        if (point !== undefined && evaluateAtWaitsForPoint(ops[0], all, point))
          return ce._fn('EvaluateAt', [ops[0].canonical, point]);
        const fn = evaluateAtCallee(
          ce,
          ops[0],
          points.length,
          isFunction(point, 'Tuple') ? point.nops : 1,
          all
        );
        return ce._fn('EvaluateAt', [fn, ...points]);
      },
      // EvaluateAt(F, a, b) = F(b) - F(a); it is how a definite integral applies
      // its limits. See ../latex-syntax/dictionary/README.md (integral subsystem).
      evaluate: (ops, options) => {
        const [written, lower, upper] = ops;
        const ce = options.engine;
        // The operator is `lazy`, so its arguments are not validated against
        // the signature: `EvaluateAt(f)` with no point arrives here, and
        // applying `f` to a missing argument threw a TypeError. It stays
        // unevaluated.
        if (written === undefined || lower === undefined) return undefined;
        // Three or more points (`\left.\left(f\right)\right|_{1, 2, 3}`) are
        // neither a point nor two bounds: the form stays unevaluated, as the
        // compiled form refuses it. Reading the first two as bounds dropped
        // the third point.
        if (ops.length > 3) return undefined;
        // A variable that holds an expression (`e := n^2 + 1`): the
        // expression is evaluated at the points as if it were written in
        // place.
        const held = isSymbol(written)
          ? heldExpression(ce, written)
          : undefined;
        const callee = held ?? written;
        // An expression whose parameters wait for the value of the point
        // (`evaluateAtWaitsForPoint()`, see `canonical` above): the point is
        // evaluated, and its number of coordinates chooses the parameters.
        // With `p := Tuple(2, 3)`, `(x·y)|_{p}` is `6`. The parameters of a
        // held expression are chosen here too, also for two bounds.
        let pointValue: Expression | undefined;
        let fn = callee;
        if (
          (upper === undefined || held !== undefined) &&
          !isSymbol(callee) &&
          !isFunction(callee, 'Function')
        ) {
          const all = evaluateAtLiteral(callee);
          if (isFunction(all, 'Function')) {
            if (upper === undefined) pointValue = lower.evaluate();
            fn = evaluateAtCallee(
              ce,
              callee,
              ops.length - 1,
              isFunction(pointValue, 'Tuple') ? pointValue.nops : 1,
              all
            );
          }
        }
        // The callee is applied as `Apply` applies it: a named callee (a user
        // function, a symbol whose value is a function literal, a library
        // operator) through the dispatch of its name, with the checks of its
        // signature. The operand of the lazy `EvaluateAt` can be unbound: its
        // canonical form gives the definitions.
        const f = isSymbol(fn) ? fn.canonical : fn;
        const arity = calleeArity(f);
        // The value of `f` at `args`. A held expression keeps the variables
        // that it was written with: with `g(v, k) := EvaluateAt(v, 3) + k`,
        // the `k` of `g(k·x, 10)` is not the parameter `k`.
        const application = (args: ReadonlyArray<Expression>): Expression =>
          held === undefined
            ? apply(f, args)
            : evaluateInOwnBindings(ce, ce._fn('Apply', [f, ...args]));
        // The form when it has no value. With a held expression, it has the
        // expression and the values of the points, because the variable can
        // be a parameter, which has no meaning outside the call.
        const unevaluated = (
          points: () => ReadonlyArray<Expression>
        ): Expression =>
          ce._fn(
            'EvaluateAt',
            held === undefined ? [...ops] : [f, ...points()]
          );
        // A lazy callee (`Hold`, a lazy operator) receives the points as
        // written, as a direct call does. Any other callee receives their
        // values, as the arguments of `Apply`, evaluated once, here, in the
        // scope of the caller. They are evaluated exactly: a numeric request
        // applies to the value at the point (`evaluateInOwnBindings()` with
        // the options below), and a float point would round the work before
        // it (`(x·y)|_{x=1/3, y=3}` is `1`, not `0.999…`).
        const lazyCallee = isSymbol(f) && f.operatorDefinition?.lazy === true;
        // Whether `f` is applied to `count` points: as many as its parameters
        // (a literal) or as its declared signature takes (a named callee).
        // The signature that a definition derives from an `evaluate` handler
        // written `_ + 1` counts its anonymous parameter (`(unknown) ->
        // unknown`), so the declared counts can be trusted.
        const admitsPoints = (count: number): boolean =>
          acceptsCount(arity, count);
        // A callee that takes no argument is a constant: a literal with no
        // parameter, or a named callee whose signature takes none (`g`
        // declared `() -> integer`, a symbol whose value is `Function(42)`).
        // Its value at any point is its value, and the difference between
        // two bounds is the difference of two calls (`0` for a pure body).
        const constantCallee = isFunction(f, 'Function')
          ? isConstantLiteral(f)
          : arity !== undefined && arity.max === 0;
        const valueOf = (p: Expression): Expression =>
          lazyCallee ? p : p.evaluate();
        // The value of an application, as the request wants it. The
        // application is exact, and its value is returned as it is, as
        // `Apply` returns it: the application evaluated the value in the
        // scope of the function, with the bindings it denotes. A second exact
        // evaluation would also evaluate what a lazy operation of the body
        // returned unevaluated: with a lazy `p` whose handler returns its
        // operand, `x ↦ p(Random())` at `0` is `Random()`, and the draw is
        // not made. Under `.N()` the value is approximated with the bindings
        // it denotes, not by name in the scope of the caller (with
        // `a := x + 1` and `f(t) := a`, `f` at `0` inside a block with a
        // local `x := 10` is `x + 1`, not `11`). The application is not run
        // with the numeric request: the body `Integrate(sin(x), x)` would
        // then be approximated before the point is put in it, and
        // `(∫sin(x) dx)|_1` would not be `−cos(1)`. A lazy callee returns
        // the value of its application as it is, as a direct call does.
        const requested = (value: Expression): Expression =>
          lazyCallee || !options.numericApproximation
            ? value
            : evaluateInOwnBindings(ce, value, options);
        // The names that the parameters of `f` bind, when `f` is a function
        // literal or a user function defined by one: an annotated parameter
        // (`x: number`) and the names of a destructuring one included. They
        // are read only to keep the form when the value still has a `D`, a
        // `Series` or an `Integrate` of a parameter (see `valueAtPoint`).
        const literal = isFunction(f, 'Function')
          ? f
          : isSymbol(f)
            ? (
                f.operatorDefinition as
                  { _lambdaLiteral?: Expression } | undefined
              )?._lambdaLiteral
            : undefined;
        const params = new Set(
          isFunction(literal, 'Function')
            ? literal.ops
                .slice(1)
                .flatMap((p) => functionLiteralParameterNames(p))
            : []
        );
        // The body of the literal, when it is known: only the body can hold
        // a node that drops the point (see `valueAtPoint`).
        const body = isFunction(literal, 'Function')
          ? literal.ops[0]
          : undefined;
        // The value of `f` at `points` (already the values passed to the
        // application), or `undefined` when the value has no closed form, or
        // the points are not as many as the callee takes: the `EvaluateAt`
        // form then stays symbolic (never a partial application). The value
        // is evaluated with the options of the request: under `.N()` it is a
        // float. A literal with no parameter is a constant: its value at any
        // point is its value.
        //
        // The application is the one of `Apply`, with the same value: a
        // point that contains the name of a parameter is not renamed.
        //
        // When the value still has a `D`, a `Series` or an `Integrate` of a
        // parameter that comes from the body (no closed form:
        // `Series(e^(1/x), x, 0, 3)`, or an antiderivative that stays an
        // `Integrate`), the value would drop the point. Only the body can
        // drop a point: a body with no such node of a parameter is not
        // checked, and a node of the value that is a node of a point (and
        // not of the body) is not a reason to keep the form. The identity
        // `x ↦ x` at `Series(e^(1/x), x, 0, 3)` is that series, whatever the
        // name of the parameter.
        const valueAtPoint = (
          points: ReadonlyArray<Expression>
        ): Expression | undefined => {
          if (constantCallee) return requested(application([]));
          // A callee that does not take as many arguments as there are
          // points stays unevaluated. Fewer points than its required
          // parameters would be a partial application (`u(x, y) := x + 10y`
          // at `2` is `_ ↦ 10_ + 2`).
          if (!admitsPoints(points.length)) return undefined;
          const result = application(points);
          if (!result) return undefined;
          // A lazy callee returns the value of its application as it is, as
          // a direct call does: with a lazy `p` whose handler returns its
          // operand, `p(Random())` is `Random()`, and the draw is not made.
          if (lazyCallee) return result;
          // An unresolved derivative can return this same literal at this
          // same point. The derivative is inside the literal, which
          // hasPointNodeOf skips. A numeric request would apply it again.
          if (
            isFunction(result, 'EvaluateAt') &&
            result.nops === 2 &&
            isFunction(f, 'Function') &&
            point !== undefined &&
            result.op2.isSame(point) &&
            result.op1.isSame(f)
          )
            return result;
          const bodyNodes = body !== undefined ? pointNodesOf([body]) : [];
          let fromPoints = pointNodesOf(points).filter(
            (x) => !bodyNodes.some((y) => y.isSame(x))
          );
          // A node of the body that receives a formula can have the value of a
          // node of a point: `integrate(x, t)` with the value `q(t)` for `x`,
          // at the point `integrate(q(t), t)`.
          // With a number in place of each such point, the value has only the
          // nodes of the body.
          if (
            fromPoints.length > 0 &&
            body?.isPure &&
            bodyNodes.some(receivesFormula)
          ) {
            const elsewhere = application(
              points.map((x) => (pointNodesOf([x]).length > 0 ? ce.One : x))
            );
            const received = elsewhere ? pointNodesOf([elsewhere]) : [];
            fromPoints = fromPoints.filter(
              (x) => !received.some((y) => y.isSame(x))
            );
          }
          if (
            hasIntegrateNotFrom(result, fromPoints) ||
            (body !== undefined &&
              hasPointNodeOf(body, params) &&
              hasPointNodeOf(result, params, fromPoints))
          )
            return body !== undefined && params.size === points.length
              ? receivedFormulasAt(result, body, [...params], points)
              : undefined;
          // See `requested` above.
          return requested(result);
        };
        // A callee of two or more parameters at ONE point whose value is a
        // `Tuple` with one element per parameter is applied to the elements:
        // `EvaluateAt(Function(x·y, x, y), Tuple(1, 2))` is `2`, written
        // `\left.\left(xy\right)\right|_{x=1, y=2}`, and with `p := (2, 3)`,
        // the point `p` is `(2, 3)`. Two points are always the bounds of a
        // difference: `\left.kx\right|_{2}^{5}` is
        // `EvaluateAt(Function(k·x, x), 2, 5)` (see `canonical` above), and
        // its value is `3k`. A named callee receives the elements only when
        // a call with one argument is not valid (`arity.min > 1`): otherwise
        // the tuple is one argument, as for `Apply` (a callee declared
        // `(tuple<real, real>, real?) -> real` receives the point `(1, 2)`).
        const point =
          upper === undefined ? (pointValue ?? valueOf(lower)) : undefined;
        if (
          point !== undefined &&
          arity !== undefined &&
          (isFunction(f, 'Function') ? arity.slots > 1 : arity.min > 1) &&
          isFunction(point, 'Tuple') &&
          acceptsCount(arity, point.nops)
        )
          return valueAtPoint(point.ops) ?? unevaluated(() => [point]);
        // Defense in depth (see CORRECTNESS_FINDINGS P0-1): never beta-reduce
        // a function whose body still contains an inert `Integrate` (an
        // unresolved antiderivative). Substituting a bound for the parameter
        // would capture the integration variable and collapse the integral to
        // a wrong finite value. Keep the `EvaluateAt` form symbolic instead.
        // The definite-integral evaluator no longer produces such a form, but
        // any other caller is protected here too.
        //
        // The one-point form `f|_a` is applied even when the body contains
        // an `Integrate`, and its result is kept only when it has no
        // `Integrate` (see below). This form is the value of an indefinite
        // integral at a point: `subs()` rewrites `Integrate(a·x, x)` with `x`
        // replaced by `3` to `EvaluateAt(Function(Integrate(a·x, x), x), 3)`,
        // whose value is `9a/2`. The application binds the parameter in a
        // call frame, and the integral declares its own variable, so the
        // integration variable is not captured. An integral with no closed
        // form gives back an `Integrate`, and the form stays symbolic.
        if (upper !== undefined && f.has('Integrate'))
          return unevaluated(() => [valueOf(lower), valueOf(upper)]);
        // A callee that takes no argument is a constant: its difference is
        // `0` (see `constantCallee`).
        if (upper !== undefined && constantCallee) {
          // Applied once per bound, the lower one first: a body with an
          // effect (a counter, a random draw) runs two times.
          const atLower = application([]);
          const atUpper = application([]);
          return ce.function('Subtract', [atUpper, atLower]).evaluate(options);
        }
        // The bounds of a difference are for a function of one variable: a
        // literal that does not take one argument, or a named callee that
        // requires more, stays unevaluated (its variable is not known). A rest parameter takes no argument or
        // more: `(x, ...rest) ↦ …` takes one.
        if (upper !== undefined && !admitsPoints(1))
          return unevaluated(() => [valueOf(lower), valueOf(upper)]);

        if (upper === undefined) {
          //
          // f|_a
          //
          return valueAtPoint([point!]) ?? unevaluated(() => [point!]);
        }

        //
        // f|_a^b = f(b) - f(a)
        //
        // Let's try to evaluate the function. The bounds are evaluated once,
        // the lower one first, as the point of `f|_a` is (`valueOf`).
        const lowerValue = valueOf(lower);
        const fLower = application([lowerValue]);
        const upperValue = valueOf(upper);
        const fUpper = application([upperValue]);
        // Reduce to `f(b) - f(a)` whenever both applications succeed and
        // neither stalled on an unresolved antiderivative. The result may be
        // symbolic — e.g. `7/2·k` when integrating `k·x`, or the outer
        // variable of a nested integral (`∫∫ x·y dx dy`) — which is exactly
        // what definite integration of a parametric integrand should yield.
        //
        // Only an `Integrate` that comes from the function (an
        // antiderivative with no closed form) is a reason to keep the form.
        // An `Integrate` of a bound is a value like any other:
        // `EvaluateAt(x ↦ x, 0, ∫sin(sin t) dt)` is that integral. The
        // integral nodes of the body of the literal are not read as nodes
        // of a bound, even when a bound holds the same integral.
        const bodyNodes = body !== undefined ? pointNodesOf([body]) : [];
        const boundNodes = pointNodesOf([lowerValue, upperValue]).filter(
          (x) => !bodyNodes.some((y) => y.isSame(x))
        );
        if (
          fLower &&
          fUpper &&
          !hasIntegrateNotFrom(fLower, boundNodes) &&
          !hasIntegrateNotFrom(fUpper, boundNodes)
        ) {
          // Build the difference with `ce.function('Subtract', …)`, not the
          // `.sub()` method: `.sub()` folds two exact numbers into a machine
          // float, so `√5 − 2` became `0.236…` and a definite integral with an
          // irrational bound, such as `∫₂^√5 4 dx`, lost its exact value.
          // The difference is evaluated so that the special values that the
          // definite-integral evaluator tests for are folded: `∞ − ∞` is
          // `NaN`, and `~∞ − 1` is `~∞`. The options of the
          // caller are passed on: under `.N()` the difference is a float, and
          // a cancellation signal also stops this evaluation.
          return ce.function('Subtract', [fUpper, fLower]).evaluate(options);
        }
        // Fallback: return unevaluated symbolic form
        return unevaluated(() => [lowerValue, upperValue]);
      },
    },

    BuiltinFunction: {
      description: 'Return a built-in function symbol by name.',
      complexity: 9876,
      lazy: true,
      signature: '(symbol | string) -> symbol',
      examples: ['BuiltinFunction("Sqrt")(16)'],
      canonical: ([symbolArg], { engine: ce }) =>
        ce.symbol(
          sym(symbolArg) ??
            (isString(symbolArg) ? symbolArg.string : undefined) ??
            'Missing'
        ),
    },

    Function: {
      description: [
        'Function(body, param1, param2, …): a function literal.',
        'A parameter is a symbol, `Typed(symbol, type)`, a rest parameter',
        '`Spread(symbol)` (last), a destructuring pattern `Tuple(…)`, or a',
        'parameter with a default value `Optional(param, default)`, where',
        '`param` is a symbol or `Typed(symbol, type)` and `default` is a',
        'number, a string, `True`, `False`, a symbol, `List()` or',
        '`Dictionary()`. The parameters with a default come after the',
        'required ones. A call that supplies the required parameters is a',
        'full call: each parameter it leaves out receives its default.',
      ],
      complexity: 9876,
      lazy: true,
      // A parameter is a bare symbol or an annotated `["Typed", symbol, type]`
      // expression (or a `Spread`, `Tuple` or `Optional` wrapper), so
      // parameters are `symbol | function`.
      signature: '(expression, (symbol | function)*) -> function',
      examples: ['(x => x^2 + 1)(3)', '((x, k = 2) => x * k)(3)'],
      // No `type` handler, deliberately: a `Function` literal's arrow —
      // parameters, result and effect specifier — is built by
      // `functionLiteralSignatureType`
      // (`boxed-expression/effects-inference.ts`), which `type()` in
      // `boxed-function.ts` calls directly for every expression whose
      // operator is `Function`, before any definition handler is consulted.
      // A handler here would be unreachable, and a second builder is what the
      // single construction seam forbids
      // (`test/compute-engine/evaluation/effects-seam.test.ts`).
      canonical: (args, { engine }) =>
        canonicalFunctionLiteralOperands(engine, args) ?? null,

      evaluate: (_args, { engine, expression }) => {
        // "evaluating" a function literal is not the same as applying
        // arguments to it.
        // See `function apply()` for that.
        //
        // Evaluating the literal makes a function value when the scope it
        // is written in has an activation in progress: the body of a
        // function that is being applied, a block, a loop or a binder that
        // is being evaluated. The value keeps that activation, so its body
        // reads the parameters and locals of this run, also after the run
        // ends (`captureNestedLocals`). A function value evaluates to
        // itself, and so does a literal with no activation in progress.
        return captureAtCreation(engine, expression) ?? expression;
      },
    },

    Rule: {
      description: [
        'Rule(match, replace, predicate): a pattern replacement rule.',
        'In Epsil, `expr |> lhs -> rhs` means `expr |> Rule(lhs, rhs)`.',
        'Use the call form for a guard or to store a rule.',
        'Inside the pattern, `Evaluate` inserts a value and `ReleaseHold`',
        'splices syntax once when the rule is built. The replacement waits for a match.',
        'With a predicate, `ReplaceAll` replaces a match only when the',
        'predicate gives `True`. The predicate receives one argument for each',
        'named wildcard of `match`, in the order of their first occurrence; the',
        'capture of a sequence wildcard (`__x`) is a list. A predicate that is',
        'not decided (`x > 0` for an unknown `x`) does not replace.',
        'When a sum or a product matches in several ways, `ReplaceAll` tries',
        'them until the predicate gives `True`: `_k * __v` matches `3 * b * c`',
        'with `3`, `b` or `c` for `_k`. It tries at most 10,000 matches, of the',
        'whole pattern or of a part of it: when it reaches this limit, the',
        'rule does not replace.',
      ],
      lazy: true,
      signature:
        '(match: expression, replace: expression, predicate: function?) -> expression<Rule>',
      examples: [
        'ReplaceAll(x + y, Rule(x, 2))',
        'ReplaceAll(Sin(1) + Sin(2) + Sin(3), Rule(Sin(_x), 0, x => x > 1))',
      ],
      evaluate: (ops, options) => {
        if (ops.length < 2) return undefined;
        if (options.expression && isConstructedRule(options.expression))
          return options.expression;
        const pattern = prepareQuotation(ops[0], options);
        if ('error' in pattern) return pattern.error;
        return constructedRule(options.engine, pattern.value, ops);
      },
      evaluateAsync: async (ops, options) => {
        if (ops.length < 2) return undefined;
        if (options.expression && isConstructedRule(options.expression))
          return options.expression;
        const pattern = await prepareQuotationAsync(ops[0], options);
        if ('error' in pattern) return pattern.error;
        return options.engine.withEvaluationContext(options, () =>
          constructedRule(options.engine, pattern.value, ops)
        );
      },
    },

    Simplify: {
      description: [
        'Simplify(expr): simplify an expression.',
        'Simplify(expr, assumptions): simplify under one or more boolean',
        'assumptions (e.g. `x > 0`), or a `List`/`And` of them. The assumptions',
        'hold only for the duration of the simplification.',
      ],
      lazy: true,
      // A transformer, not a strict consumer: it reports on the expression it
      // is given. Without the flag it would bubble on the routes that hand
      // over an already-canonical operand (`("a" + 1) |> Simplify`) while
      // running on the direct one, the §8a route-divergence residue. Audited:
      // the handler evaluates the operand (which bubbles on its own terms) and
      // simplifies the result — no throw, no assert.
      inspectsErrors: true,
      signature: '(any, assumptions: any?) -> expression',
      parameters: [
        {
          description: 'The expression to simplify.',
          sample: 'sin(x)^2 + cos(x)^2',
        },
        {
          description:
            'A boolean assumption, or a list of them, that holds during the simplification only.',
          sample: 'x > 0',
        },
      ],
      examples: ['Simplify(Sin(x)^2 + Cos(x)^2)', 'Simplify(Sqrt(x^2), x > 0)'],
      // Simplification is type-preserving in the handler's view: report the
      // operand's own type. The operand is held (raw), so its descriptor
      // carries `unknown` where a bound operand carries a type; the type is
      // read from its structure instead (`heldOperandType`): `number` for
      // `sin(x)/x`, `unknown` for `h(x)` with an undeclared `h`. An `unknown`
      // result for every held operand made `Simplify(sin(x)/x)` a callee of
      // unknown type, which `Apply` and the two-operand `Limit(expr, point)`
      // hold as a function value (`isHeldCallee`, function-utils.ts) rather
      // than reading as the shorthand `x ↦ sin(x)/x`.
      type: ([x], context) =>
        BoxedType.forResult(
          heldOperandType(context, x),
          context.engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        if (ops.length === 0) return ce._fn('Simplify', checkArity(ce, ops, 1));
        if (ops.length > 2) return ce._fn('Simplify', checkArity(ce, ops, 2));
        // The expression stays held, except a name that resolves to a
        // definition that is not the library's (`bindHeldNames`): the type
        // handler reads a held name where the type is read, and a parameter
        // with the name of a global was typed as the global. Keep the
        // assumption held (lazy): `x > 0` must not collapse to a boolean
        // before it is asserted in the simplification scope.
        const expr = bindHeldNames(ce, ops[0]);
        if (expr !== undefined)
          return ce._fn('Simplify', [expr, ...ops.slice(1)]);
        return ce._fn('Simplify', ops);
      },
      evaluate: (ops, { engine: ce }) => {
        const raw = ops[0];
        if (raw === undefined) return undefined;
        // The `Simplify` operator evaluates its argument first, then applies
        // the simplification rules to the result — the operator counterpart of
        // the `evaluate().simplify()` recipe. Evaluation substitutes assigned
        // symbol values (`let x = 5; Simplify(x^2 + x)` → `30`) and subsumes the
        // producer-head/lambda/index/value reductions `reduceTransformerOperand`
        // performs for the other, reduce-not-evaluate transformers. The held
        // operand arrives UNBOUND, so `.canonical` first — `.evaluate()` on an
        // unbound expression does not resolve its operator definition.
        return simplifyUnder(ce, raw.canonical.evaluate(), ops[1]);
      },
      // The operand is evaluated with `evaluateAsync`; the simplification
      // that follows is synchronous, in this evaluation's context.
      evaluateAsync: async (ops, options) => {
        const raw = ops[0];
        if (raw === undefined) return undefined;
        const x = await raw.canonical.evaluateAsync(
          awaitedOperandOptions(options, { numericApproximation: false })
        );
        return runWithEvaluationEffects(
          options.engine,
          options.effects,
          () => simplifyUnder(options.engine, x, ops[1]),
          options._contextStack,
          options._precisionWindow
        );
      },
    },

    HoldValues: {
      description: [
        'HoldValues(body): evaluate `body` with its assigned free symbols',
        'shielded — each such symbol becomes a pure symbol (its declared type',
        'and in-scope assumptions apply, its assigned value does NOT) for the',
        'duration. The value-blind counterpart of evaluating `body` directly;',
        "analogous to Mathematica's `Block[{x}, …]`.",
        'HoldValues(body, [x, y]): shield only the listed symbols (a List,',
        'Set, Tuple, or a single symbol); every other symbol resolves normally.',
        'Constants (`Pi`, `ExponentialE`, …) are never shielded, assumptions',
        'survive the shield, and the global values are intact afterwards.',
      ],
      // Hold the body: it must NOT evaluate before the shield exists, or a
      // same-named assigned value would substitute first.
      lazy: true,
      signature: '(any, any?) -> expression',
      examples: [
        'let x = 5\nlet y = 2\n(x + y, HoldValues(x + y), HoldValues(x + y, [y]))',
      ],
      type: ([x], context) =>
        // The operand is held: its type is read from its structure, for the
        // reason given at `Simplify` above.
        BoxedType.forResult(
          heldOperandType(context, x),
          context.engine._typeResolver
        ),
      canonical: (rawOps, { engine: ce }) => {
        // The held operands arrive UNBOUND on the box/parse routes, so a
        // `type` handler reading `body.type` would see `unknown`. `.canonical`
        // binds their structure; it is value-safe (it does NOT substitute
        // assigned symbol values), so the shield still sees the symbols.
        const ops = rawOps.map((op) => op.canonical);
        if (ops.length === 0)
          return ce._fn('HoldValues', checkArity(ce, ops, 1));
        if (ops.length > 2) return ce._fn('HoldValues', checkArity(ce, ops, 2));
        return ce._fn('HoldValues', ops);
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        const raw = ops[0];
        if (raw === undefined) return undefined;
        // The held operand arrives UNBOUND on the box/parse routes; `.canonical`
        // binds its structure. `.canonical` is value-safe — it does NOT
        // substitute assigned symbol values, so the shield names computed below
        // still see the symbols.
        const body = raw.canonical;
        // Compute the shield names from the (canonical) body, THEN evaluate
        // inside the shield: an explicit list/set/tuple/symbol restricts the
        // shield to those names; otherwise every assigned, non-constant free
        // symbol of the body is shielded.
        const spec = ops[1];
        const names =
          spec === undefined
            ? assignedVariableNames(body)
            : holdValuesShieldNames(spec.canonical);
        // The names stay symbols in the value, also when the value is the
        // value of a block or a call that ends (`noteShieldedResult`).
        return noteShieldedResult(
          withValueShield(
            ce,
            names,
            () => {
              const value = body.evaluate({ numericApproximation });
              return names.length === 0
                ? value
                : listedHeldValue(ce, value, numericApproximation);
            },
            'held'
          ),
          names
        );
      },
    },

    // Block-scoped seeding. See
    // `docs/RANDOMNESS-MODEL.md`: the n-th draw of a
    // frame is `hash(seed, n)`, a pure function of the seed and the draw
    // index, so a frame replays exactly while repeated draws inside it still
    // differ.
    WithRandomSeed: {
      description: [
        'WithRandomSeed(seed, body): evaluate `body` with a random seed frame',
        'seeded by `seed` (a finite real or a string). The block replays',
        'identically, while repeated draws WITHIN the frame differ (the n-th',
        'draw is hash(seed, n)).',
        'Scoping is dynamic: the frame is active through user-function calls,',
        'not just lexically inside `body`. Frames nest and the innermost wins.',
        'Counters are per-frame, so a nested frame does not perturb its',
        "parent's subsequent draws.",
        'Outside any frame, draws are live (non-deterministic).',
        'A lazy collection (a comprehension, a `map`) draws when it is read,',
        'which can be after the frame has ended: read it inside the frame to',
        'replay it, `withRandomSeed(42, listFrom([random(1..6) for k in 1..5]))`.',
      ],
      // DELIMITS the seed frame rather than drawing from it: the runtime role
      // is the kind-valued `frameProtocol` field, not the `random` label —
      // that conflation is exactly what `docs/EFFECTS-MODEL.md` unpicks. The
      // derived `drawsRandom` getter reads `frameProtocol === 'seed'`, so the
      // pending-draw walk keeps working unchanged.
      frameProtocol: 'seed',
      // The canonical DISCHARGER (`docs/EFFECTS-MODEL.md`, "Projection and
      // discharge"). Its OWN effects are empty: it draws nothing, it delimits.
      // The held body position (operand 1) has a bound of `{any}` and
      // discharges `random`, so `WithRandomSeed(42, Random())` computes the
      // empty set — referentially transparent, as it truly is — while
      // `WithRandomSeed(42, Block(Assign(x, 1), Random()))` computes `{scope}`:
      // the frame absorbs the draws, not the scope write. Discharging from an
      // opaque `{any}` body computes the internal co-finite value ¬{random} —
      // provably not-random (so the frame gate can release) yet still impure.
      discharges: { 1: ['random'] },
      // Hold the body: it must NOT evaluate before the frame exists.
      lazy: true,
      signature: '(seed: real | string, body: any) -> expression',
      parameters: {
        seed: {
          description:
            'The seed: a finite real or a string; the same seed gives the same draws.',
          sample: '42',
        },
        body: {
          description:
            'The expression to evaluate, held until the seed frame exists.',
          sample: 'random(1..6)',
        },
      },
      examples: [
        'WithRandomSeed(42, [Random(1..6), Random(1..6), Random(1..6)])',
      ],
      // Carry the body's type through. Load-bearing, not cosmetic: a bare
      // `expression` makes a framed draw opaque, and a comparison over an
      // operand that might be a collection is declined by the compiler
      // (fail-closed), so `WithRandomSeed(s, Random()) < y` would silently
      // leave the compile path.
      type: ([, body], context) =>
        BoxedType.forResult(
          body?.type ?? undefined,
          context.engine._typeResolver
        ),
      canonical: (rawOps, { engine: ce }) => {
        // The held operands arrive UNBOUND on the box/parse routes; without
        // this the `type` handler above would read `unknown`. `.canonical`
        // binds their structure and is value-safe (it substitutes no values).
        const ops = rawOps.map((op) => op.canonical);
        if (ops.length !== 2)
          return ce._fn('WithRandomSeed', checkArity(ce, ops, 2));
        return ce._fn('WithRandomSeed', ops);
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        const [rawSeed, rawBody] = ops;
        if (rawSeed === undefined || rawBody === undefined) return undefined;

        // The seed is evaluated ONCE per frame entry, never per draw.
        const seedValue = rawSeed.canonical.evaluate();
        let seed: number | string;
        if (isString(seedValue)) seed = seedValue.string;
        else if (isNumber(seedValue)) {
          // A non-finite or non-real seed is a structured error, never a
          // shared zero-seed stream.
          if (seedValue.isComplex || !Number.isFinite(seedValue.re))
            return ce.error([
              'out-of-range',
              'a finite real number or a string',
              seedValue.toString(),
            ]);
          seed = seedValue.re;
        } else {
          // A seed that does not reduce to a literal (a symbol, an error…)
          // leaves the whole expression unevaluated.
          return undefined;
        }

        return withRandomSeedFrame(ce, seed, () => {
          const result = rawBody.canonical.evaluate({ numericApproximation });
          // A structured error passes through: by the draw-consumption
          // contract an error consumed zero draws, and hiding it behind an
          // inert `WithRandomSeed` would mask the diagnostic.
          if (isFunction(result, 'Error')) return result;
          // PARTIAL evaluation — the body still carries an unevaluated impure
          // application (e.g. `RandomShuffle(Range(1, n))` with `n` unbound):
          // returning the partial result would strip the seed frame and turn
          // seeded randomness into live draws (Tycho item 104). Stay
          // unevaluated as a WHOLE instead: replay is deterministic from
          // draw 0, so a later evaluation of the intact expression (after the
          // free symbol binds) reproduces the draws that did complete and is
          // exactly the single-evaluation stream.
          if (hasPendingImpureApplication(result)) return undefined;
          return result;
        });
      },
    },

    ArbitraryConstant: {
      description: [
        'ArbitraryConstant(k): an arbitrary number, the k-th of a result: a',
        'constant of integration, the free parameter of an identity. Inside one',
        'result, two calls with the same index are the same value, and two',
        'calls with different indexes are independent. It has no value.',
      ],
      signature: '(integer) -> number',
      parameters: [
        {
          description:
            'The index `k` of the constant, a positive integer; the same index is the same value.',
          sample: '1',
        },
      ],
      examples: ['ArbitraryConstant(1) - ArbitraryConstant(1)'],
      canonical: (ops, { engine }) =>
        canonicalArbitrary(engine, 'ArbitraryConstant', ops),
    },

    ArbitraryInteger: {
      description: [
        'ArbitraryInteger(k): an arbitrary integer, the k-th of a result: the',
        'parameter of a family of roots, of a diophantine or a congruence',
        'solution. Inside one result, two calls with the same index are the',
        'same value, and two calls with different indexes are independent. It',
        'has no value.',
      ],
      signature: '(integer) -> integer',
      parameters: [
        {
          description:
            'The index `k` of the integer, a positive integer; the same index is the same value.',
          sample: '1',
        },
      ],
      examples: ['Solve(Sin(x) == 0, x)'],
      canonical: (ops, { engine }) =>
        canonicalArbitrary(engine, 'ArbitraryInteger', ops),
    },

    Solve: {
      description: [
        'Solve(equation, unknown): the list of solutions of an equation for the',
        'unknown. The equation may be an `Equal` expression or a bare expression',
        '(read as `= 0`), e.g. `Solve(x^2 - 1 == 0, x)` or `Solve(x^2 - 1, x)`.',
        "The unknown may be omitted: it defaults to the equation's single free",
        'variable, or to `x` when there are several and one of them is `x`.',
        'When no unknown can be chosen, Solve stays unevaluated.',
        'A bare first name supplies its value once, including a stored system.',
        'A compound equation is literal. Use `Evaluate(a)` to read a coefficient',
        'or `ReleaseHold(h)` to splice a held equation.',
        'If a host function returns an error while reducing a coefficient,',
        'Solve stays unevaluated. An empty list means there are no solutions.',
        'A solution outside the declared range of an unknown',
        '(`u: real<0..>`) or outside an assumption on it (`u > 0`) is removed,',
        'also for a system. When this is not decided, Solve stays unevaluated.',
        'A solution whose domain or condition depends on a parameter is given',
        'with that condition: `Solve([x == c, x > 1], x)` → `[If(1 < c, c)]`.',
        'The Lambert forms `p(x)·b^q(x) = c`, with `p` and `q` linear in `x` or',
        '`p = a·x^m` and `q = g·x^n + d` (`m` divides `n`), are solved with',
        '`LambertW`: `Solve(x·e^x == 2, x)` → `[LambertW(2)]`. For an unknown',
        'declared `real`, the roots are the principal branch `W₀` and, when',
        '`-1/e < z < 0` for the argument `z` of `W`, the branch `W₋₁`, the second',
        'real root; there is none for `z < -1/e`. For an unknown with no type, a',
        'linear `q` gives the family `LambertW(z, k)` for an integer `k`.',
        'Solve([eq1, eq2, …], [x, y, …]): solve a system of equations; each',
        'solution is a tuple of values in the order of the variable list,',
        'e.g. Solve([x + y == 3, x - y == 1], [x, y]) → [(2, 1)].',
        'Unknowns are literal names. Use `Evaluate(vs)` to supply a symbol',
        'or list of symbols by value, or `[x, Evaluate(v)]` to compute one',
        'name. A spread such as `[...vs, z]` reads the collection.',
        'An equation that is a polynomial in `u = x^a`, for a real symbol or an',
        'exact constant `a` other than zero, is solved for `u`, then',
        '`x = u^(1/a)`: `Solve(x^(2a) - 3x^a + 2 == 0, x)` → `[2^(1/a), 1]`.',
        'This substitution gives a root `u` that is not positive only when',
        '`|a| ≥ 1` is known from the type or the assumptions of `a`; otherwise',
        'it does not apply. For an exponent that is not rational (a symbol, or a',
        'constant such as `π`), the roots are the principal values',
        '`u^(1/a)`: the other complex roots of `x^a = u` are not given.',
      ],
      keywords: ['roots', 'zeros', 'equation', 'solve equation'],
      // Hold the arguments: the equation must NOT be pre-evaluated, or an
      // `Equal` collapses to a boolean (`x^2 = 1` → `False`) before solving.
      lazy: true,
      // Variadic: `Solve(equation, spec₁, spec₂, …)` where each spec is a
      // symbol or `Element(symbol, collection[, condition])` (a domain). The
      // specs may be omitted entirely (the unknown is then inferred from the
      // equation). See `boxed-expression/solve-domain.ts`.
      signature: '(any, any*) -> list',
      parameters: [
        {
          description:
            'An equation, a bare expression read as `= 0`, or a list of equations.',
          sample: 'x^2 - 1 == 0',
        },
        {
          description:
            "The unknown, or a list of unknowns for a system; by default, the equation's single free variable.",
          sample: 'x',
        },
      ],
      examples: [
        'Solve(x^2 - 1 == 0, x)',
        'Solve(x * e^x == 2, x)',
        'Solve([x + y == 3, x - y == 1], [x, y])',
        'Solve(x^(2a) - 3x^a + 2 == 0, x)',
      ],
      canonical: (ops, { engine: ce, scope }) =>
        withWrittenScope(canonicalSolve(ce, ops), scope),
      ...formulaEvaluation(
        (ops, { engine, expression }) =>
          solvePrepared(engine, ops, false, expression?.localScope),
        undefined,
        { exactInputs: true }
      ),
    },

    FindRoot: {
      description: [
        'FindRoot(equations, params): numerically find parameter values that',
        'zero the residuals. `equations` is an equation (`lhs == rhs`), a bare',
        'residual expression (read as `= 0`), or a list of either. `params` is',
        'a spec or a list of specs (a bare symbol, `(a, a0)`, or',
        '`(a, a0, lo, hi)` with box constraints), matching `FindFit`: a tuple',
        'is one spec, so `(x, 1)` is `[(x, 1)]`. Returns a record',
        '{parameters, converged, stationary, residualNorm, iterations}.',
        // The lines of a paragraph are joined (`libraryParagraphs()` in
        // `src/epsil/doc-tags.ts`): a line that ends with `.`, `:`, `!`, `?`
        // or `)` ends its paragraph, so a line break inside a sentence is
        // not after one of these.
        '`converged` is true only at a root: every residual is within the',
        "engine's tolerance scaled by its own equation,",
        '`|r_i| ≤ tolerance · (1 + Σ_j |J_ij| · max(1, |θ_j|))`, with `J` the',
        'Jacobian and `θ` the parameters, so a minimum of the sum of squared',
        'residuals that is not a root (`a^2 + 1 = 0`) is `converged: False`.',
        'When the residual is above `tolerance`, the residual itself must',
        'confirm the Jacobian term: with each parameter moved by',
        '`±2 · tolerance · max(1, |θ_j|)` toward and away from the zero, the',
        'change of the residual is the change the Jacobian predicts to within',
        'half, and the residual reaches `tolerance`, changes sign, or touches',
        '0 to within the rounding of the parameters. So a steep equation with',
        'no root (`2 - sin(10^18 a) = 0`) is not `converged` either.',
        "`stationary` is the solver's own stop test, true at such a minimum",
        'too; a stacked system of data rows next to an equation reads it as',
        '`FindFit` reads `converged`. An equation given as a bare name supplies',
        'its value; use `Evaluate(G)` for a stored equation inside a larger',
        'expression or a list, and `Evaluate(ps)` for stored specs, because a',
        'bare `ps` is a parameter. An optional third argument is the options',
        'dictionary of `FindFit`: `{global: {b: [lo, hi]}}` searches the',
        'named parameters (at most two) over the range for the lowest sum',
        'of squared residuals of the whole system; the constant phase',
        'coefficients of the equations (`3.22` in `cos(3.22 b + c)`) space',
        'the grid as the span of a variable does for a fit. With a kernel',
        'pool on the engine (`ce.workers`), `evaluateAsync()` scans the grid',
        'on the workers.',
      ],
      keywords: ['roots', 'zeros'],
      // Hold the arguments: an `Equal` must not collapse to a boolean, and a
      // parameter symbol may carry a seeded value that must not be substituted
      // before solving.
      lazy: true,
      signature:
        '(equations: any, params: symbol | tuple | list<symbol | tuple>, options: dictionary?) -> dictionary',
      parameters: {
        equations: {
          description:
            'An equation, a residual expression read as `= 0`, or a list of either; a bare name that is not a parameter supplies its value.',
          sample: 'x^2 - 2',
        },
        params: {
          description:
            'A parameter spec or a list of them: a symbol, `(a, a0)` with a start value, or `(a, a0, lo, hi)` with bounds.',
          sample: '[(x, 1)]',
        },
        options: {
          description: 'The options of the search; an unknown key is an error.',
          sample: '{global: {x: [0, 2]}}',
          keys: {
            global: {
              type: 'dictionary<list<real>>',
              description:
                'The parameters (at most two) to search over a range `[lo, hi]` or `[lo, hi, step]` for the lowest sum of squared residuals.',
              sample: '{x: [0, 2]}',
            },
          },
        },
      },
      examples: ['FindRoot(x^2 - 2, [(x, 1)])'],
      // The record of the result, with one field per parameter of the
      // second operand (`fitRecordType`).
      type: (ops, context) =>
        BoxedType.forResult(
          fitRecordType('FindRoot', ops[1]),
          context.engine._typeResolver
        ),
      evaluate: (ops, options) => findRoot(options.engine, ops, options),
      // The global scan on the engine's kernel pool, when it has one and the
      // equations compiled to code a worker can run; otherwise on this
      // thread (see `FindFit`).
      evaluateAsync: (ops, options) =>
        findRootAsync(options.engine, ops, awaitedOperandOptions(options)),
    },

    NSolve: {
      description: [
        'NSolve(equation, unknown): the solutions of an equation as floats.',
        'It is Mathematica `NSolve`: it takes the same operands as `Solve`,',
        'including literal unknowns, `Evaluate(vs)` for computed names,',
        'domain specs and systems of equations, and gives the `N` of',
        'each solution of `Solve`. A bare first name supplies its value.',
        'Inside an equation use `Evaluate(a)` to read a coefficient or',
        '`ReleaseHold(h)` to splice held syntax. For example,',
        '`NSolve(x^2 == 2, x)` → `[1.414…, -1.414…]`. When `Solve` finds no',
        'solution set, `NSolve` stays unevaluated: for a polynomial `Solve`',
        'already gives numeric roots when there is no closed form, and',
        '`FindRoot` gives one local root from a start value.',
      ],
      keywords: ['roots', 'zeros', 'numeric'],
      // Hold the arguments for the same reason as `Solve`: an `Equal` must not
      // collapse to a boolean before solving.
      lazy: true,
      signature: '(any, any*) -> list',
      parameters: [
        {
          description:
            'The equation, an expression read as `= 0`, or a list of equations.',
          sample: 'x^2 == 2',
        },
        {
          description:
            'An unknown, a list of unknowns, or a domain spec as for `Solve`; by default, the free variable of the equation.',
          sample: 'x',
        },
      ],
      examples: ['NSolve(x^2 == 2, x)'],
      // The operands are those of `Solve`, so they are canonicalized by the
      // same function. `canonicalSolve()` builds a `Solve` expression, and only
      // its head is changed here.
      canonical: (ops, { engine: ce, scope }) => {
        const solve = canonicalSolve(ce, ops);
        if (!isFunction(solve, 'Solve')) return solve;
        return withWrittenScope(ce._fn('NSolve', solve.ops), scope);
      },
      // The numeric value of each solution is the `N` of the exact solution:
      // there is no numeric root finder that gives ALL the solutions of an
      // equation that `Solve` cannot solve. `FindRoot` gives only the one
      // root near its start value, and a list of one root would read as the
      // complete solution set. So `NSolve` stays unevaluated when `Solve`
      // does.
      ...formulaEvaluation(
        (ops, { engine, expression }) =>
          solvePrepared(engine, ops, true, expression?.localScope),
        undefined,
        { exactInputs: true }
      ),
    },

    ReplaceAll: {
      description: [
        'ReplaceAll(expr, rules): apply one or more replacement rules to `expr`,',
        'then evaluate the result (Mathematica `expr /. rules`).',
        'Write `Rule(lhs, rhs)` here. LaTeX also accepts `lhs -> rhs` (parsed as `To`).',
        'In Epsil, `->` builds a rule only as a pipe stage or in its rule list.',
        'A stored key-value pair cannot supply a rule. Several',
        'rules may be given as extra arguments or as a `List`/`Set` of rules;',
        'they are applied simultaneously in a single pass.',
        'A rule whose left side is a sum or a product, with no term or factor',
        'that is a wildcard, also replaces some of the terms of a longer sum,',
        'or some of the factors of a longer product, and keeps the others, so',
        '`ReplaceAll(a*b*c, Rule(a*b, z))` is `c*z`. Each call replaces one',
        'group of terms or factors of a sum or product. A product that has a',
        'matrix factor keeps the order of its factors, so it is replaced whole',
        'only.',
        '',
        'A single name supplies its value. Match a compound target as',
        'written, then evaluate the result. With',
        '`let k = [h^2, 3h]`, `ReplaceAll(k[2], Rule(h, 2))` gives `3h`.',
        'Use `ReplaceAll(Evaluate(k[2]), Rule(h, 2))` to match the value',
        'of the element and get `6`. Inside the target and the pattern,',
        '`Evaluate` inserts a value and `ReleaseHold` splices quoted syntax',
        'before matching. A variable or computation can supply',
        'a rule or a finite collection of rules.',
      ],
      // Preserve the distinction between k and k+0 until preparation.
      lazy: true,
      keywords: ['substitute', 'substitution'],
      // The rule parameter names its type so that a piped target takes the
      // first slot: with `any`, `e |> ReplaceAll(Rule(x, 3))` was
      // `ReplaceAll(Rule(x, 3), e)`. `To` is the LaTeX arrow, and its type is
      // `nothing`.
      signature:
        '(any, (expression<Rule> | collection<expression<Rule> | nothing> | nothing)+) -> any',
      parameters: [
        {
          description:
            'The expression in which to replace; it is evaluated after the replacement.',
          sample: 'x^2 + x',
        },
        {
          description:
            'A rule, or a list of rules; all the rules are applied at once, in a single pass.',
          sample: 'Rule(x, 3)',
        },
      ],
      examples: [
        'ReplaceAll(x^2 + x, Rule(x, 3))',
        'ReplaceAll(a*b*c, Rule(a*b, z))',
      ],
      canonical: (ops, { engine: ce }) => {
        if (ops.length < 2) return ce._fn('ReplaceAll', checkArity(ce, ops, 2));
        return ce._fn('ReplaceAll', ops);
      },
      evaluate: (ops, options) => {
        if (ops.length < 2) return undefined;
        const target = prepareQuotation(replacementTarget(ops[0]), options);
        if ('error' in target) return target.error;
        return runOperandSteps(replaceAllSteps(target.value, ops.slice(1)));
      },
      evaluateAsync: async (ops, options) => {
        if (ops.length < 2) return undefined;
        const target = await prepareQuotationAsync(
          replacementTarget(ops[0]),
          options
        );
        if ('error' in target) return target.error;
        return options.engine.withEvaluationContext(options, () =>
          runOperandStepsAsync(
            replaceAllSteps(target.value, ops.slice(1)),
            options
          )
        );
      },
    },

    CanonicalForm: {
      description: [
        'Return the canonical form of an expression.',
        'For a quotation, construct it before canonicalizing the contents. Use',
        '`CanonicalForm(Evaluate(h))` for a stored quotation.',
        'Can be used to sort arguments of an expression.',
        'Sorting arguments of commutative functions is a weak form of canonicalization that can be useful in some cases, for example to accept "x+1" and "1+x" while rejecting "x+1" and "2x-x+1"',
      ],
      complexity: 8200,
      lazy: true,
      // A form is a string (`"Order"`) or a symbol (`Order`, the MathJSON
      // spelling `["CanonicalForm", x, "Order"]`).
      signature: '(any, (string | symbol)*) -> any',
      parameters: [
        {
          description:
            'The expression, as written; with no form, its full canonical form is returned.',
          sample: '1 + x',
        },
        {
          description:
            'A canonical form to apply: "InvisibleOperator", "Number", "Multiply", "Add", "Power", "Divide", "Flatten" or "Order".',
          sample: '"Order"',
        },
      ],
      examples: ['CanonicalForm(Hold(1 + x), "Order")'],
      // Do not canonicalize the arguments, we want to preserve
      // the original form before modifying it
      canonical: (ops, { engine: ce }) => {
        // A missing operand is an `Error("missing")` operand (`checkArity()`).
        if (ops.length === 0)
          return ce._fn('CanonicalForm', checkArity(ce, ops, 1));
        const forms = requestedForms(ops);
        // A name that is not a canonical form is an error operand: given to
        // `canonicalForm()`, it throws.
        if (forms.some((form) => !CANONICAL_FORM_NAMES.has(form)))
          return ce._fn('CanonicalForm', [
            ops[0],
            ...ops.slice(1).map((x) => {
              const form = sym(x) ?? (isString(x) ? x.string : undefined);
              return form !== undefined && CANONICAL_FORM_NAMES.has(form)
                ? x
                : ce.error('unexpected-argument', x.toString());
            }),
          ]);
        // Only evaluation can supply a computed quotation. In particular,
        // boxing a call must never run the computation that produces it.
        const head = quotationOperator(ops[0]);
        if (head === 'Evaluate') return ce._fn('CanonicalForm', ops);
        const input =
          head === 'Hold' && isFunction(ops[0], 'Apply')
            ? ops[0].canonical
            : ops[0];
        if (
          isFunction(input, 'Hold') &&
          head === 'Hold' &&
          !isConstructedQuotation(input) &&
          hasQuotationRequests(input.op1)
        )
          return ce._fn('CanonicalForm', ops);
        return applyRequestedForms(input, ops.length === 1 || forms);
      },
      evaluate: (ops, options) => {
        if (!ops[0]) return undefined;
        const input = ops[0].canonical.evaluate(options);
        return applyRequestedForms(
          input,
          ops.length === 1 || requestedForms(ops)
        );
      },
      evaluateAsync: async (ops, options) => {
        if (!ops[0]) return undefined;
        const input = await ops[0].canonical.evaluateAsync(
          awaitedOperandOptions(options)
        );
        return options.engine.withEvaluationContext(options, () =>
          applyRequestedForms(input, ops.length === 1 || requestedForms(ops))
        );
      },
    },

    N: {
      description: [
        'N(expr): numerically evaluate an expression.',
        'N(expr, precision): truncate the precision to a whole number of',
        'significant digits. A precision below 1 uses the engine precision.',
        'N(expr, (precision, accuracy)): truncate precision and round accuracy',
        'up. Precision must be at least 1. Use positive infinity for one goal',
        'to request only the other. An unresolved precision leaves the call unevaluated.',
      ],
      lazy: true,
      // The goal `(p, a)` is a tuple. A collection is not a goal
      // (`resolveNRequest()`): `TupleFrom(xs)` makes a goal of a computed
      // collection.
      signature:
        '(any, (real | tuple<real<1..> | +oo, real | +oo>)?) -> unknown',
      examples: ['N(Pi)', 'N(1/3, 4)', 'N(Exp(100), (PositiveInfinity, 20))'],
      // A precision goal rounds the value, so the value can leave the range of
      // the operand: `N(1/3, 1)` is `0.3`, outside `0.33..0.34`.
      type: ([x, goal], context) =>
        BoxedType.forResult(
          numericApproximationType(
            goal === undefined ? x.type : stripNumericRanges(x.type)
          ),
          context.engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        // Accept one or two arguments: N(expr) or N(expr, precision).
        if (ops.length === 0) return ce._fn('N', checkArity(ce, ops, 1));
        if (ops.length > 2) return ce._fn('N', checkArity(ce, ops, 2));

        // `lazy` keeps the operand from being EVALUATED before the handler
        // runs, but the held operand must still be canonicalized (bound) here:
        // `op.canonical` is value-safe, and an unbound operand breaks
        // consumers that read the node structurally — the map-fusion lowering
        // reads the body of a user-written `N` in a `Map` mapping function,
        // and binding is what makes it canonicalize inside the function
        // literal's parameter scope rather than at first evaluation. (The
        // `.N()` method of a lazy `Map` wraps the body in the engine-internal
        // `NumericApproximation` instead, which binds its operand the same
        // way.)
        const xs = ops.map((op) => op.canonical);

        // An inner `Evaluate` is kept: its operand is evaluated exactly, and
        // `N` approximates the value.

        // Collapse nested `N(N(x))` for the single-arg form. (Not for
        // `N(N(x), p)`: the inner `N` computes at the engine's precision, the
        // outer rounds to `p` — a different result from `N(x, p)`.)
        if (xs.length === 1 && xs[0].operator === 'N') return xs[0];

        // A written goal has two real components, either of which may be
        // positive infinity. Check their values after evaluation, when a
        // computed goal (including TupleFrom) has supplied both components.
        const request = xs[1];
        if (isFunction(request, 'Tuple') && request.nops === 2) {
          const component = parseType('real | +oo');
          const checked = request.ops.map((op) => checkType(ce, op, component));
          if (checked.some((op, i) => op !== request.ops[i]))
            xs[1] = ce._fn('Tuple', checked);
        } else if (
          isFunction(request, 'Tuple') ||
          isFunction(request, 'List') ||
          isFunction(request, 'Set')
        )
          xs[1] = ce.typeError(
            parseType('tuple<real | +oo, real | +oo>'),
            request.type,
            request
          );
        else if (
          isNumber(request) ||
          isString(request) ||
          isSymbol(request, 'True') ||
          isSymbol(request, 'False')
        )
          xs[1] = checkType(ce, request, 'real');

        return ce._fn('N', xs);
      },
      evaluate: evaluateN,
      evaluateAsync: evaluateNAsync,
    },

    // Engine-internal: the numeric marker of a lazy `Map`. When the `.N()`
    // method is applied to a lazy `Map`, it puts this operator around the
    // body of the mapping function (`lazyBroadcastMap` and
    // `lazyMapNumericApproximation` in `collection-utils.ts`), so that each
    // element is evaluated numerically when it is read. The marker evaluates
    // its operand with the `.N()` method, and gives the same result: an
    // integer stays exact (`.N()` of the element `Sec(0)` is the exact `1`).
    // The `N` operator is different: its result is always inexact
    // (`inexactResult()`). Thus a user-written `N` in a `Map` body is not
    // this marker, and the marker is not a user-written `N`.
    NumericApproximation: {
      description:
        'Numerically evaluate an expression, as the `.N()` method does (engine-internal).',
      lazy: true,
      signature: '(any) -> unknown',
      parameters: [
        { description: 'The expression to approximate.', sample: 'sqrt(2)' },
      ],
      examples: ['NumericApproximation(Sqrt(2))'],
      type: ([x], context) =>
        BoxedType.forResult(
          numericApproximationType(x.type),
          context.engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 1)
          return ce._fn('NumericApproximation', checkArity(ce, ops, 1));
        // `lazy` keeps the operand from being evaluated before the handler
        // runs, but the operand must be canonicalized (bound) here. The
        // map-fusion lowering reads the body under the marker
        // (`lazyBroadcastMap`), and binding makes the body canonicalize in
        // the parameter scope of the function literal.
        return ce._fn('NumericApproximation', [ops[0].canonical]);
      },
      // The operand is held unbound: `.N()` of an unbound expression does
      // nothing, so canonicalize (bind) it first.
      evaluate: ([x]) => x.canonical.N(),
    },

    // One draw from a DOMAIN. There is no seed argument anywhere in the
    // random family: seeding is `WithRandomSeed`. See
    // `docs/RANDOMNESS-MODEL.md` §4.
    Random: {
      description: [
        'Random(): non-deterministic real in [0, 1)',
        'Random(Interval(a, b)): a real in [a, b) (endpoint markers ignored)',
        'Random(Range(...)): an element of the range.',
        'Random(xs): an element of the finite collection `xs`.',
      ],
      // One plain signature: it accepts `Random()` and `Random(xs)`, and
      // rejects `Random(5)` and `Random(5, 7)`. The `random` specifier is the
      // effect set: it consumes draws from the ambient seeded stream, hence
      // impure (the derived `pure`/`drawsRandom` getters read it).
      signature: '((collection<any> | set<real>)?) random -> any',
      parameters: [
        {
          description:
            'The domain: a real is drawn from an interval, an element from a range or a finite non-empty collection; by default, a real in [0, 1).',
          sample: '1..6',
        },
      ],
      examples: ['Random()', 'Random(1..6)'],
      type: ([domain], context) => {
        if (domain === undefined)
          return BoxedType.forResult('real', context.engine._typeResolver);
        return BoxedType.forResult(
          randomElementType(domain),
          context.engine._typeResolver
        );
      },
      // Derived from the DOMAIN's endpoints. (The old handler read
      // `ops.every(x => x.isNonNegative)` against numeric bounds that no
      // longer exist — `Range(1, 10).isNonNegative` is `undefined`.)
      //
      // Endpoints are read through the pure literal readers only
      // (`literalIntervalEndpoints`/`literalRange`: number literals and
      // symbols with held numeric values), never evaluated: `sgn` handlers
      // are dispatched from the type path, which must not change engine
      // state — evaluating a compound bound (`Range(1, Sum(...))`) pushes
      // scopes and advances the invalidation axes (open item O7 of
      // `docs/plans/2026-08-22-type-handlers-on-types.md`). A compound
      // endpoint therefore answers `undefined` where an evaluating reader
      // could decide. A domain that `analyzeRandomDomain` provably rejects
      // (a non-positive-width or unbounded Interval, an empty Range)
      // evaluates to an error, not a draw, so no sign is claimed for it.
      sgn: ([domain]) => {
        // No-arg `Random()` ∈ [0, 1).
        if (domain === undefined) return 'non-negative';
        if (isFunction(domain, 'Interval')) {
          // Draws lie in [start, end): non-negative when the low endpoint is,
          // negative when the (excluded) high endpoint is at or below zero.
          // Each endpoint reads independently (a NaN comparison is false),
          // so `Interval(0, 50π)` still answers from its literal start.
          const [start, end] = literalIntervalEndpoints(domain);
          // A literally infinite endpoint, or a provably non-positive
          // width, is a rejected domain.
          if (!Number.isNaN(start) && !Number.isFinite(start)) return undefined;
          if (!Number.isNaN(end) && !Number.isFinite(end)) return undefined;
          if (!Number.isNaN(start) && !Number.isNaN(end) && !(start < end))
            return undefined;
          if (start >= 0) return 'non-negative';
          if (end <= 0) return 'negative';
          return undefined;
        }
        if (isFunction(domain, 'Range')) {
          const [first, upper, step] = literalRange(domain);
          // A NaN bound (symbolic or compound) is indeterminate.
          if (Number.isNaN(first) || Number.isNaN(upper) || Number.isNaN(step))
            return undefined;
          // Mirror the `Range` count arithmetic (its collection `count`
          // handler in `collections.ts`): an empty range — zero step or
          // sign-mismatched bounds — and a non-finite (hence rejected)
          // range yield an error, not a draw.
          if (step === 0) return undefined;
          if (!Number.isFinite(first) || !Number.isFinite(upper))
            return undefined;
          // Exact rational operands use the exact count, as the `count`
          // handler does: `Range(0, 9999999999999/10^12, 1)` ends at 9, and
          // the machine count `rangeCount()` would count 10 as an element.
          // Only number literals are read (`evaluateOperands` false), so the
          // engine state does not change.
          const count =
            exactArithmeticRange(domain, false)?.n ??
            rangeCount(first, upper, step);
          if (count === 0 || count === 0n) return undefined;
          const last = rangeLast([first, upper, step], count);
          if (first >= 0 && last >= 0) return 'non-negative';
          if (first <= 0 && last <= 0) return 'non-positive';
        }
        return undefined;
      },
      evaluate: (ops, { engine: ce }) => {
        // 1. No operand: one draw from the ambient frame (live if unframed).
        if (ops.length === 0) return ce.number(ce._random());

        // 2–6. Domain-directed. Validation completes before the draw, so an
        // invalid domain consumes NO draw.
        const plan = analyzeRandomDomain(ce, ops[0]);
        if (plan.kind === 'error') return plan.error;
        if (plan.kind === 'symbolic') return undefined;

        // Exactly ONE draw, for every domain kind — and zero if the selection
        // bails. Branches 4/5 read the domain AFTER drawing (`at()`, a
        // position pick), so a lazy view that shrank between the count and the
        // access yields `undefined` with the counter already advanced;
        // `withDrawRollback` puts it back (§5: symbolic/error consumes 0).
        return withDrawRollback(ce, () => {
          const u = ce._random();

          if (plan.kind === 'sequential')
            return pickPositions(ce, plan.xs, [Math.floor(u * plan.n)])[0];

          return selectRandomElement(ce, plan, u);
        });
      },
    },

    // `k` independent draws from a domain, WITH replacement — the twin of
    // `RandomSample` (without replacement). The source domain is never
    // materialized; only the `k` drawn elements are.
    RandomChoice: {
      description: [
        'RandomChoice(domain, k): a list of k independent draws from ' +
          '`domain`, with replacement. `k` may exceed the size of the ' +
          'domain — that is what replacement means. Choosing from a string ' +
          'yields a string.',
      ],
      // `k` is typed `number`, not `integer`: a caller who computes a count
      // (`Count(xs)/2`, a fitted value, `4N` for a slider `N`) should not have
      // to round it first. It is rounded on evaluation.
      //
      // The LEADING arm is the string-preservation rule (ruled 2026-09-22):
      // every draw is one of the source string's own characters, so the
      // result is a string, exactly as `Take("abc", 2)` is
      // (`docs/STRING_ROADMAP.md`, "String preservation rule"). Replacement
      // makes the result a MULTISET over those characters rather than a
      // subset, which changes nothing here: the elements are still the
      // source's own. Re-segmentation caveat: rejoining the drawn characters
      // can merge or split grapheme clusters, so the result may hold a
      // different number of characters than `k`.
      //
      // Spelled as a BOUNDED type variable (`T where T: string`), never the
      // ground type `string`: an `unknown`- or `any`-typed operand refutes no
      // arm, so a ground `string` parameter would win most-specific-wins on
      // every untyped operand and claim `string` for a call that usually
      // returns a list. A bounded variable with no call-site binding does not.
      // Same spelling as `RandomSample` (`library/statistics.ts`).
      signature:
        '((T, k: number) random -> T where T: string) & ((collection<any> | set<real>, k: number) random -> list<any>)',
      parameters: [
        {
          description:
            'The domain to draw from, as for `Random`; a string gives a string of its characters.',
          sample: '["a", "b", "c"]',
        },
        {
          description:
            'The number of draws, from 0 to 1,000,000; it may exceed the size of the domain.',
          sample: '5',
        },
      ],
      examples: ['RandomChoice(["a", "b", "c"], 5)'],
      type: ([domain, k], context) =>
        BoxedType.forResult(
          randomListType(domain, k),
          context.engine._typeResolver
        ),
      // IMPURE producer: decline-only, from the domain operand's facet alone
      // — zero draws, never `true` (the `at()` materialize fallback is
      // pure-only and could not honor it). Mirrors `RandomShuffle`.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        return expr.op1.isEnumerableCollection === false ? false : undefined;
      },
      evaluate: ([domain, kOp], { engine: ce }) => {
        // Domain validity is checked FIRST, by KIND, before any `k` test.
        const plan = analyzeRandomDomain(ce, domain);
        if (plan.kind === 'error') return plan.error;
        if (plan.kind === 'symbolic') return undefined;

        const k = randomCount(ce, kOp);
        if (k === null) return undefined;
        if (typeof k !== 'number') return k;
        // The string arm, here and at the return below: the draws are the
        // source string's own characters, so the result is a string (ruled
        // 2026-09-22; `docs/STRING_ROADMAP.md`, "String preservation rule").
        // `RandomChoice` is eager and has no lazy collection handlers, so the
        // join happens here rather than in
        // `evaluateStringPreservingCollection`. Drawing nothing from a string
        // is the EMPTY STRING, not an empty list.
        if (k === 0)
          return isString(domain) ? ce.string('') : ce.function('List', []);

        // EXACTLY `k` draws, in output order — and zero if the selection bails
        // after drawing (a lazy view that shrank makes `at()` return
        // `undefined`); `withDrawRollback` restores the counter so a symbolic
        // result still consumes nothing (§5).
        return withDrawRollback(ce, () => {
          if (plan.kind === 'sequential') {
            const positions: number[] = [];
            for (let i = 0; i < k; i++) {
              if ((i & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
              positions.push(Math.floor(ce._random() * plan.n));
            }
            return ce.function('List', pickPositions(ce, plan.xs, positions));
          }

          const elements: Expression[] = [];
          for (let i = 0; i < k; i++) {
            if ((i & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
            const x = selectRandomElement(ce, plan, ce._random());
            if (x === undefined) return undefined;
            elements.push(x);
          }
          // A string source is an INDEXED collection, so it reaches this arm
          // and never the `sequential` one above. Its drawn characters are
          // rejoined into a string (see the `k === 0` comment).
          if (isString(domain)) return joinCharacters(ce, elements);
          return ce.function('List', elements);
        });
      },
    },

    // The Random-redesign tombstones (`RandomInteger`, `RandomList`,
    // `RandomSeed`, `Sample`, `Shuffle`) lived here for the one release
    // promised by the redesign's §9 (0.95.0) and were deleted afterwards.
    // Those heads are now ordinary unrecognized operators — valid, inert
    // expressions — like any other unknown head.

    // @todo: need review
    Signature: {
      description: 'Return the signature string of an operator.',
      lazy: true,
      signature: '(symbol) -> string | nothing',
      examples: ['Signature(StringRepeat)'],
      evaluate: ([x], { engine: ce }) => {
        const def = operatorDefinitionOfHeldSymbol(ce, x);
        if (!def) return ce.Nothing;

        // The signature prints faithfully: an arrow slot IS the contract
        // under compatibility admission (Design E §8), so there is no
        // display projection.
        return ce.string(typeToString(def.signature.type));
      },
    },

    Subscript: {
      description: 'Subscript notation for indexing or compound symbols.',
      /**
       * The `Subscript` function can take several forms:
       *
       * If `op1` is a string, the string is interpreted as a number in
       * base `op2` (2 to 36).
       *
       * If `op1` is an indexable collection, `x`:
       * - `x_*` -> `At(x, *)`
       *
       * Otherwise:
       * - `x_0` -> Symbol "x_0"
       * - `x_n` -> Symbol "x_n", except when `n` is an integer variable of an
       *   enclosing binder (the index of a `Sum` or a `Product`, the variable
       *   of a loop or a comprehension over integers) and the host did not
       *   declare or assign `x_n`: in `\sum_{n=1}^{3} x_n` it is
       *   `Subscript(x, Delimiter(n))`, the index read by value
       * - `x_{\text{max}}` -> Symbol `x_max`
       * - `x_{n+1}` -> `Subscript(x, n+1)`, and so does `x_{(n+1)}`
       * - `x_{(n)}` -> `Subscript(x, Delimiter(n))`, and so does `x_{n+0}`: the
       *   index is the value of `n`, not the name `n`
       * - `x_{(0)}` -> Symbol "x_0", and so does `x_{0+0}`
       */

      // The last (subscript) argument can include a delimiter that
      // needs to be interpreted. Without the hold, it would get
      // removed during canonicalization.
      lazy: true,

      signature: '(collection<any>, any) -> any',
      examples: ['Subscript([10, 20, 30], 2)'],
      // Everything the handler needs is in the operands' types and their
      // inert structure (is the base a string literal? a symbol? is the
      // subscript a small integer, a name, or an `InvisibleOperator` of
      // those?), so it is declared on the descriptor shape.
      type: ([op1, op2], { engine: ce }) => {
        const base1 = op1?.structureOf?.();
        // A string base is read as a NUMERAL in base `op2` — the whole
        // string branch of the `canonical` handler below, never the
        // collection-element reading further down. Mirroring the same test
        // here matters now that a string is an indexed collection of
        // characters: a subscript that is not a usable base (`"abc"_x`) fell
        // through and reported `character`, while `canonical` produced
        // `Error("invalid-base")` — an error, not a character.
        if (base1?.kind === 'string') {
          // The base's value comes from the literal's handler-visible type,
          // the only value channel a descriptor carries.
          const base = smallIntegerOperandValue(op2);
          return BoxedType.forResult(
            base !== null && base > 1 && base <= 36 ? 'integer' : 'error',
            ce._typeResolver
          );
        }

        // A subscript on a blackboard-bold RING constant canonicalizes to the
        // quotient ring `ℤ_n = ℤ/nℤ` (see the `canonical` handler below), so
        // report the same type it does. Without this, a STRUCTURAL
        // `Subscript(Integers, n)` — which never reaches `canonical` — fell
        // through to `collectionElementType` and claimed `integer`:
        // the element type of ℤ, not the type of the quotient RING.
        if (isRingConstantOperand(op1))
          return BoxedType.forResult(
            quotientRingType([op1, op2]),
            ce._typeResolver
          );

        if (op1?.facts.indexed === true)
          return BoxedType.forResult(
            collectionElementType(op1.type) ?? 'any',
            ce._typeResolver
          );

        // Check if the symbol is declared as a collection type
        const op1Name = base1?.kind === 'symbol' ? base1.name : undefined;
        if (op1Name) {
          const eltType = collectionElementType(op1!.type);
          if (eltType) return BoxedType.forResult(eltType, ce._typeResolver);
        }

        // For symbol bases with complex subscripts (like a_{n+1}), return 'unknown'
        // to allow type inference in arithmetic contexts. Simple subscripts
        // (like a_n) are converted to compound symbols during canonicalization
        // and won't reach this type function.
        if (op1Name) {
          // If the base symbol has subscriptEvaluate, the result will be a number
          // (or undefined, which keeps it as Subscript)
          const symbolDef = ce.lookupDefinition(op1Name);
          if (symbolDef?.value?.subscriptEvaluate)
            return BoxedType.forResult('number', ce._typeResolver);
          // Check if this would become a compound symbol (simple subscript)
          if (isCompoundSymbolPart(op2))
            return BoxedType.forResult('symbol', ce._typeResolver);
          // Check for InvisibleOperator of symbols/numbers (also becomes compound symbol)
          const sub2 = op2?.structureOf?.();
          if (
            sub2?.kind === 'application' &&
            sub2.head === 'InvisibleOperator' &&
            sub2.children.every(isNameOrIndexOperand)
          )
            return BoxedType.forResult('symbol', ce._typeResolver);
          // Complex subscript - return 'unknown' to allow numeric inference
          return BoxedType.forResult('unknown', ce._typeResolver);
        }
        return BoxedType.forResult('expression', ce._typeResolver);
      },

      canonical: (ops, { engine: ce }) => {
        // A missing operand is an `Error("missing")` operand, as for the
        // other operators (`checkArity()`).
        if (ops.length < 2)
          return ce._fn(
            'Subscript',
            checkArity(
              ce,
              ops.map((x) => x.canonical),
              2
            )
          );
        let [op1] = ops;
        // A rebuild gives back the marker of an index read by value (see
        // below) when it rewrites only the base. The branches that follow read
        // the index that it marks.
        const op2 =
          isFunction(ops[1], 'Delimiter') &&
          ops[1].isCanonical &&
          ops[1].nops === 1
            ? ops[1].op1
            : ops[1];
        // Save the raw symbol name BEFORE canonicalization, so that
        // `i` stays `i` (not `ImaginaryUnit`) and `e` stays `e`
        // (not `ExponentialE`) when creating compound symbols. A symbol in
        // parentheses is the symbol: `(x)_0` is `x_0`, as `x_0` is. A rebuild
        // gets the canonical base, which has the same written name.
        const rawName =
          writtenBaseName(op1) ??
          (isFunction(op1, 'Delimiter') && op1.nops === 1
            ? writtenBaseName(op1.op1)
            : undefined);

        op1 = op1.canonical;
        // Is it a string in a base form:
        // `"deadbeef"_{16}` `"0101010"_2?
        if (isString(op1)) {
          const base = asSmallInteger(op2.canonical);
          if (base !== null && base > 1 && base <= 36) {
            const [value, rest, exact] = fromDigits(op1.string, base);
            if (rest) {
              return ce.error(['unexpected-digit', rest[0]], op1.toString());
            }
            return ce.number(exactInteger(value, exact));
          }
          return ce.error(['invalid-base', op2.toString()], op1.toString());
        }

        // A subscript on a blackboard-bold RING constant is the quotient ring
        // `ℤ_n = ℤ/nℤ`, not an index into ℤ (a set is not an indexed
        // collection, so the `At` reading below produced a type error and a
        // bracket reserialization that no longer parsed — the
        // `at-over-declared-set-base` round-trip defect).
        // Sign-restricted spellings (`\Z_+`, `\R_{\ge0}`, …) never reach here:
        // they are matched by their own LaTeX triggers and resolve directly to
        // `PositiveIntegers` & co.
        if (isRingConstant(op1))
          return ce._fn('QuotientRing', [op1, op2.canonical]);

        const op1Name = sym(op1);

        // A name with a value wins over a list or a sequence base:
        // `m_1 := 5` in a block defines the name `m_1` even when an enclosing
        // scope has a list `m` (`subscriptBaseKind()`), and a later `m_1`
        // reads that name. A name that is only declared does not take the
        // subscript of a sequence (`ce.declare('S_5', 'unknown')`). An index
        // that is the variable of an enclosing binder is not a name.
        if (
          op1Name !== undefined &&
          (op1.isIndexedCollection ||
            collectionElementType(op1.type.type) !== undefined ||
            hasSubscriptEvaluate(ce, op1Name))
        ) {
          const index = isFunction(op2, 'Delimiter') ? op2.op1 : op2;
          const indexName = sym(index);
          const joined =
            indexName !== undefined && isEnclosingBinderVariable(ce, indexName)
              ? undefined
              : subscriptedName(writtenBaseName(op1) ?? op1Name, index);
          if (joined !== undefined) {
            const joinedDef = ce.lookupDefinition(joined);
            if (isValueDef(joinedDef) && joinedDef.value.value !== undefined)
              return ce.symbol(joined);
          }
        }

        // Is it a collection expression (like a list literal)?
        if (op1.isIndexedCollection) return ce._fn('At', [op1, op2.canonical]);

        // Is it a symbol declared as a collection type?
        // If so, convert to At() for indexing
        if (op1Name && collectionElementType(op1.type.type)) {
          // For multi-index subscripts (Sequence/Tuple), pass each index as separate arg
          if (
            (op2.operator === 'Sequence' || op2.operator === 'Tuple') &&
            isFunction(op2)
          )
            return ce._fn('At', [op1, ...op2.ops.map((x) => x.canonical)]);
          return ce._fn('At', [op1, op2.canonical]);
        }

        // If the base symbol has a subscriptEvaluate handler, keep as Subscript
        // so the evaluate handler can call it (don't create compound symbol)
        if (op1Name && hasSubscriptEvaluate(ce, op1Name))
          return ce._fn('Subscript', [op1, op2.canonical]);

        // A function of the current scope: `f_3` is `f(3)`, as an assignment
        // `f_n := 2n + 1` defines it. A name `f_3` that the host or the
        // program declared or assigned wins over the base, and a function of
        // an enclosing scope or of the library does not count
        // (`subscriptBaseKind()`). A text subscript is always a name.
        if (
          op1Name !== undefined &&
          !isString(op2) &&
          subscriptBaseKind(ce, op1Name) === 'function'
        ) {
          const index = isFunction(op2, 'Delimiter') ? op2.op1 : op2;
          const joined = subscriptedName(
            writtenBaseName(op1) ?? op1Name,
            index
          );
          if (joined === undefined || !isHostDefinedName(ce, joined))
            return ce.function(op1Name, [index.canonical]);
        }

        // Is it a compound symbol `x_\operatorname{max}`, `\mu_0`
        // Use rawName (pre-canonical) so `i_A` doesn't become `ImaginaryUnit_A`.
        // A base that canonicalizes to a symbol is a symbol base too:
        // `Subscript(Subscript(x, 2), 1)` is `x_2_1`. The type handler above
        // reads the canonical base, and gives the type `symbol` for each of
        // these. A `Subscript` kept with that type was not a number, so
        // `(x)_0·y` became a `Tuple` and `x2_1 + y` a type error.
        const baseName = rawName ?? writtenBaseName(op1);
        // A symbol operand that is written, in a raw or a structural form, is
        // the spelling of a name: `["Subscript", "A", "n"]` is the symbol
        // `A_n`. A symbol that is already canonical is a value. It comes from
        // an operation that rewrites operands (`subs()`, `map()`, `replace()`,
        // `simplify()`) and rebuilds this node from the results: `A_{n+m}` with
        // `m` replaced by 0 is the index `n`, read by value. It can also come
        // from a host that passes `ce.symbol('n')`. A node that is not canonical
        // passes a written index as a raw symbol
        // (`operandsForCanonicalRebuild()`).
        const isWrittenName =
          sym(op2) !== undefined && !(op2.isCanonical && op2.canonical === op2);
        // A written index that is the variable of an enclosing binder is that
        // variable, read by value, not a part of a name: in
        // `\sum_{k=1}^{3} a_k` the term is `a_1`, `a_2`, `a_3`, not the one
        // symbol `a_k` three times. It gets the marker of an index read by
        // value, `Subscript(a, Delimiter(k))` (see below), so that the node
        // keeps its meaning when it is read without the binder. A joined name
        // that the host declared or assigned (`ce.assign("a_k", 3)`) stays
        // that name, as the LaTeX parser reads it.
        if (
          baseName &&
          isWrittenName &&
          isEnclosingBinderVariable(ce, sym(op2)!) &&
          !isHostDefinedName(ce, `${baseName}_${sym(op2)!}`)
        )
          return ce._fn('Subscript', [
            op1,
            ce._fn('Delimiter', [op2.canonical]),
          ]);
        if (baseName) {
          const subStr =
            (isString(op2) ? op2.string : undefined) ??
            (isWrittenName ? sym(op2) : undefined) ??
            compoundIndexDigits(op2);

          if (subStr) return ce.symbol(baseName + '_' + subStr);

          // If subscript is an InvisibleOperator of symbols/numbers (not wrapped
          // in a Delimiter), concatenate them to form a compound symbol name.
          // e.g., `A_{CD}` -> `A_CD`, `x_{ij}` -> `x_ij`, `T_{max}` -> `T_max`
          // Use parentheses for expressions: `A_{(CD)}` remains as subscript expression.
          if (isFunction(op2, 'InvisibleOperator')) {
            const parts = op2.ops.map((x) => sym(x) ?? compoundIndexDigits(x));
            if (parts.every((p) => p !== undefined)) {
              return ce.symbol(baseName + '_' + parts.join(''));
            }
          }
        }

        // The index is an expression. Parentheses only say so, and are not
        // part of its value: `A_{(n+1)}` and `A_{n+1}` are both
        // `["Subscript", "A", ["Add", "n", 1]]`. The index is canonicalized
        // here, in the scope of the enclosing binder, like any other operand.
        const index = (isFunction(op2, 'Delimiter') ? op2.op1 : op2).canonical;

        if (baseName) {
          // `["Subscript", "A", "n"]` is the spelling of the compound symbol
          // `A_n` (above). An expression index whose canonical form is a bare
          // symbol, `A_{(n)}` or `A_{n+0}`, is read by value: in
          // `\sum_{n=1}^{3} A_{n+0}` it gives `A_1 + A_2 + A_3`, not `3 A_n`.
          // It keeps its parentheses as a marker,
          // `Subscript(A, Delimiter(n))`, written `A_{(n)}`, so that the
          // MathJSON and the LaTeX read back with the same meaning. This is
          // the one place that makes a canonical `Delimiter` with a single
          // operand. A rewrite rebuilds it as a bare canonical symbol, and this
          // branch makes it again. A host that reads the index gets the marker
          // too, and its value is the value of the symbol. A base that is not a
          // name has no compound symbol to be confused with, and needs no
          // marker.
          if (sym(index) !== undefined)
            return ce._fn('Subscript', [op1, ce._fn('Delimiter', [index])]);

          // An index whose canonical form is a literal has one meaning, the
          // name that the literal gives: `A_{(3)}` and `A_{3+0}` are `A_3`.
          const part =
            (isString(index) ? index.string : undefined) ??
            compoundIndexDigits(index);
          if (part) return ce.symbol(baseName + '_' + part);
        }

        return ce._fn('Subscript', [op1, index]);
      },

      evaluate: (ops, { engine: ce, numericApproximation }) => {
        const [base, subscript] = ops;
        const baseName = writtenBaseName(base);

        // Check if base is a symbol with a subscriptEvaluate handler
        if (isSymbol(base)) {
          const def = base.valueDefinition;
          if (def?.subscriptEvaluate) {
            // Evaluate the subscript first
            const evalSubscript = subscript.evaluate({ numericApproximation });

            // A handler that the host gave is host code that no memo keeps a
            // result across: it can read state that the engine does not
            // track, and a value definition cannot state its purity
            // (`host-handler-changes.ts`).
            if (!isEngineSubscriptHandler(def.subscriptEvaluate))
              noteUncachedHostEvaluation(ce);

            // Call the custom handler
            const result = def.subscriptEvaluate(evalSubscript, {
              engine: ce,
              numericApproximation,
            });

            // If handler returned a result, use it. A handler that declines
            // keeps the expression symbolic: the base's indices are the
            // handler's to define, so none of them is a compound symbol.
            return result;
          }
        }

        if (baseName !== undefined) {
          // A compound subscript on a plain symbol — `x_{k+1}`, kept as a
          // `Subscript` at canonicalization because its index is an
          // expression — names the same family of symbols the simple form
          // names: once the index is known, `x_{k+1}` with `k := 3` IS the
          // symbol `x_4`, exactly as the written `x_4` would have
          // canonicalized. So the index is evaluated, and an index that
          // comes out as a string, a symbol or a non-negative integer (the
          // three spellings the canonical handler folds into a compound
          // name) resolves to that compound symbol, which then evaluates to
          // its value if one is assigned. The base and a symbol index use
          // their WRITTEN names (`writtenBaseName`, `writtenSymbolName`). Any
          // other index keeps the expression symbolic, with the evaluated index:
          // `Subscript(x, 3.5)` for `k := 2.5`, `Subscript(x, -2)` for
          // `k := -3`.
          const evaluated = subscript.evaluate({ numericApproximation });
          // The index of an enclosing sum that has no value yet: a symbolic
          // integral or derivative hides it while it works out its result.
          // The name `y_i` would not read the index later. The node stays as
          // written: with a node rebuilt on the evaluated index, the sum of an
          // integral is an `incompatible-type` error.
          if (
            isSymbol(evaluated) &&
            isEnclosingBinderVariable(ce, evaluated.symbol)
          )
            return undefined;
          const part =
            (isString(evaluated) ? evaluated.string : undefined) ??
            writtenSymbolName(evaluated) ??
            compoundIndexDigits(evaluated);
          if (part !== undefined && part !== '')
            return ce
              .symbol(`${baseName}_${part}`)
              .evaluate({ numericApproximation });
          if (!evaluated.isSame(subscript))
            return ce._fn('Subscript', [base, evaluated]);
        }

        // Fallback: return undefined to keep expression symbolic
        return undefined;
      },
    },

    Symbol: {
      complexity: 500,
      description:
        'Construct a new symbol with a name formed by concatenating the arguments: the text of a string, the digits of an integer. An argument that is a symbol gives its value when that value is a string, or an integer after the first argument, and its own name otherwise. The value is the value of the new symbol, as for the name written out: with `x = 5` and `nm = "x"`, `Symbol(nm) + 1` is 6. In the formula of `D`, `Integrate`, `Limit`, `Series`, `Solve` or `JacobianMatrix`, the new symbol stays a symbol and its value does not apply, also as a coefficient and inside an `Evaluate` of the formula',
      lazy: true,
      signature: '(broadcastable<any>*) -> unknown',
      examples: ['Symbol("x", 2)'],
      // Arity is all the handler reads. The canonical form of a call with a
      // written-out name is the symbol itself, so this types the other calls:
      // a name that the program computes. The value of that symbol can be of
      // any type, so `Symbol(nm) + 1` is valid, as `x + 1` is. In the formula
      // of `D`, `Integrate` or `Solve`, such a call is a request that runs
      // in the caller (`requestComputedNames()`), so the formula reads the
      // symbol as its variable, not as a constant or as its value.
      type: (args, context) => {
        if (args.length === 0)
          return BoxedType.forResult('nothing', context.engine._typeResolver);
        return BoxedType.forResult('unknown', context.engine._typeResolver);
      },
      canonical: (ops, { engine: ce }) => {
        if (ops.length === 0) return ce.Nothing;

        // A name written out with strings and integers is known here, so the
        // call is the symbol. If the call stayed, the operators that look for
        // a variable by its name (`D`, `Integrate`) and the inlining of a
        // function body would read it as a constant: the name is in a string.
        // An integer of any size is accepted, as in `isComputedNameCall()`:
        // a call that neither of them recognizes is read as a constant.
        if (ops.every((x) => isString(x) || asBigint(x) !== null))
          return ce.symbol(symbolNameOf(ops));

        // Do not canonicalize any symbol, i.e.
        // ["Symbol", "x"] should not cause the symbol "x" to be
        // declared in the current context.
        return ce._fn(
          'Symbol',
          ops.map((x) => (isSymbol(x) ? x : x.canonical))
        );
      },
      evaluate: (ops, { numericApproximation }) => {
        console.assert(ops.length > 0);
        // This is the route of a name that the program computes: a
        // written-out name is resolved at canonicalization, in the scope
        // where the call is written. The value is the value of the symbol
        // that the name makes, as for the name written out: with `x = 5`
        // and `nm = "x"`, `Symbol(nm) + 1` is 6. A formula operator reads
        // the call by its name (`symbolOfNameCall()`, `formulaParts()`).
        // The symbol is made in the current context, so the name is
        // resolved as if dynamically scoped:
        // let x = 5;
        // f := () => x
        // {
        //  x := 10;
        //  f()
        // }
        // This will return 5. But:
        // let x = 5;
        // f := () => Symbol(x)
        // {
        //  x := 10;
        //  f()
        // }
        // will return 10;
        const ce = ops[0].engine;
        if (stackReadsNames(ce._evalContextStack)) return symbolOfNameCall(ops);
        // A single symbol supplies its own name unless it holds text.
        // Its first read already has the result in that case. A second
        // read would repeat any effect in its definition.
        if (ops.length === 1 && isSymbol(ops[0])) {
          const value = (
            heldConstantValue(ops[0]) ?? ce.symbol(ops[0].symbol)
          ).evaluate({ numericApproximation });
          if (!isString(value)) return value;
          return ce.symbol(value.string).evaluate({ numericApproximation });
        }
        const symbol = symbolOfNameCall(ops);
        return isSymbol(symbol)
          ? symbol.evaluate({ numericApproximation })
          : symbol;
      },
      // The value of the symbol is awaited, as for the name written out.
      evaluateAsync: async (ops, options) => {
        const ce = options.engine;
        if (stackReadsNames(options._contextStack ?? ce._evalContextStack))
          return symbolOfNameCall(ops);
        const input = awaitedOperandOptions(options);
        if (ops.length === 1 && isSymbol(ops[0])) {
          const value = await (
            heldConstantValue(ops[0]) ?? ce.symbol(ops[0].symbol)
          ).evaluateAsync(input);
          if (!isString(value)) return value;
          return ce.withEvaluationContext(options, () =>
            ce.symbol(value.string).evaluateAsync(input)
          );
        }
        const symbol = symbolOfNameCall(ops);
        return isSymbol(symbol) ? symbol.evaluateAsync(input) : symbol;
      },
    },

    Timing: {
      description:
        '`Timing(expr)` evaluates `expr` and returns a pair: the time the evaluation took, in microseconds, then the value; read them as `Timing(expr)[1]` and `Timing(expr)[2]`. `Timing(expr, n)` evaluates `expr` n times (at least 3), drops the fastest and the slowest run, and returns the mean time of the others',
      // An unnamed tuple: the handler builds `Tuple(time, value)`, and a
      // tuple value carries no element names, so a declared
      // `tuple<time: …, result: …>` promised a `.result` field access that
      // failed with `incompatible-type`.
      signature: '(value, repeat: integer?) -> tuple<number, value>',
      parameters: [
        {
          description: 'The expression to evaluate and time.',
          sample: '2 + 2',
        },
        {
          description:
            'The number of evaluations; a count below 3 counts as 3, and the fastest and the slowest are dropped from the mean.',
          sample: '10',
        },
      ],
      examples: ['Timing(2 + 2)[2]'],
      // `lazy` so the handler receives the RAW operand: `Timing` must time
      // the evaluation itself. As a non-lazy operator the driver evaluated
      // the operand *before* the handler, so the handler was timing a
      // redundant re-walk of an already-evaluated result.
      lazy: true,
      evaluate: (ops, { engine: ce }) => {
        // `lazy` operands arrive RAW: canonicalize explicitly, outside the
        // timed region, so the timer measures pure evaluation.
        const expr = ops[0].canonical;
        const repeat = ops[1]?.canonical.evaluate();
        if (repeat === undefined || sym(repeat) === 'Nothing') {
          // Evaluate once
          const start = globalThis.performance.now();
          const result = expr.evaluate();
          const timing = 1000 * (globalThis.performance.now() - start);

          return ce.tuple(ce.number(timing), result);
        }

        // Evaluate multiple times
        let n = Math.max(3, toInteger(repeat) ?? 3);

        let timings: number[] = [];
        let result: Expression;
        while (n > 0) {
          const start = globalThis.performance.now();
          result = expr.evaluate();
          timings.push(1000 * (globalThis.performance.now() - start));
          n -= 1;
        }

        const max = Math.max(...timings);
        const min = Math.min(...timings);
        timings = timings.filter((x) => x > min && x < max);
        const sum = timings.reduce((acc, v) => acc + v, 0);

        if (sum === 0) return ce.tuple(ce.number(max), result!);
        return ce.tuple(ce.number(sum / timings.length), result!);
      },
    },
  },

  //
  // Wildcards
  //
  {
    Wildcard: {
      description: 'Single-expression pattern wildcard.',
      signature: '(symbol) -> symbol',
      examples: ['Wildcard(x)'],
      canonical: (args, { engine: ce }) => {
        if (args.length !== 1) return ce.symbol('_');
        return ce.symbol('_' + (sym(args[0]) ?? ''));
      },
    },
    WildcardSequence: {
      description: 'Pattern wildcard matching one or more expressions.',
      signature: '(symbol) -> symbol',
      examples: ['WildcardSequence(x)'],
      canonical: (args, { engine: ce }) => {
        if (args.length !== 1) return ce.symbol('__');
        return ce.symbol('__' + (sym(args[0]) ?? ''));
      },
    },
    WildcardOptionalSequence: {
      description: 'Pattern wildcard matching zero or more expressions.',
      signature: '(symbol) -> symbol',
      examples: ['WildcardOptionalSequence(x)'],
      canonical: (args, { engine: ce }) => {
        if (args.length !== 1) return ce.symbol('___');
        return ce.symbol('___' + (sym(args[0]) ?? ''));
      },
    },
  },

  //
  // LaTeX-related
  //
  {
    LatexString: {
      description:
        'Value preserving type conversion/tag indicating the string is a LaTeX string',
      signature: '(string) -> string',
      examples: ['Parse(LatexString(#"\\frac{1}{2}"#))'],
      evaluate: ([s]) => s,
    },

    Latex: {
      description: [
        'Serialize an expression to LaTeX.',
        'The expression is evaluated first. An operand that is only the name of a parameter of a `hold` function gives the LaTeX of the argument as written.',
      ],
      signature: '(any+) -> string',
      examples: ['Latex(Sqrt(x) / 2)'],
      // A held argument is not evaluated: `evaluate` reads it as written.
      operands: (ops) =>
        ops.map((x) =>
          heldArgumentOf(x) === undefined ? VALUE_ROLE : HELD_ROLE
        ),
      // The value is a string, as the signature says, not a `LatexString`
      // call: the value of an operand is not evaluated again, so an operator
      // that reads a string (`Parse`, `Length`) would not find one.
      evaluate: (ops, { engine: ce }) =>
        ce.string(
          joinLatex(
            // An operand after the parameter can assign another value to it
            // before this handler runs: the argument is still the operand.
            ops.map((x) =>
              serializeLatex(
                (heldArgumentOf(x) ?? lastHeldArgument(x) ?? x).json
              )
            )
          )
        ),
    },

    Parse: {
      description:
        'Parse a LaTeX string and evaluate to a corresponding expression',
      // The parsed expression can read and write any binding (`x + 1`,
      // `x := 5`) that the operand does not show, so the effects are `any`:
      // a memo does not keep a result that holds `Parse`.
      signature: '(string) any -> any',
      parameters: [
        {
          description: 'The LaTeX source; an empty string gives `Nothing`.',
          sample: '"x^2 + 1"',
        },
      ],
      examples: ['Parse(#"\\frac{\\pi}{2}"#)'],
      // The value is the evaluated parsed expression, as for a symbol that
      // holds it: `Parse("1 + x")` with `x := 2` gives 3. An operator that
      // holds its operand reads the parsed expression without evaluating
      // it (`reduceParseHeads()`). An operand that is not a string yet (a
      // symbol with no value) leaves the call unevaluated.
      evaluate: ([s], options) =>
        isString(s)
          ? parseLatexString(options.engine, s.string).evaluate(options)
          : undefined,
      evaluateAsync: async ([s], options) =>
        isString(s)
          ? parseLatexString(options.engine, s.string).evaluateAsync(
              awaitedOperandOptions(options)
            )
          : undefined,
    },
  },

  //
  // String
  //
  {
    // This is a string interpolation function
    String: {
      description:
        'A string created by joining its arguments. A string argument ' +
        'contributes its content; another argument its text form as ' +
        '`Print` writes it, with a symbol written as its name and a ' +
        'boolean or an absence marker as `true`, `false`, `nothing` or ' +
        '`missing`.',
      // A LONE collection argument is consumed whole by the evaluate handler
      // (its elements are JOINED — what makes `String(Characters(s)) == s`
      // hold), never mapped over. Multi-argument calls keep the
      // coercing-join-with-broadcast semantics.
      broadcastExemptions: ['single-collection-join'],
      signature: '(broadcastable<any>*) -> string',
      examples: ['String("x", 2)'],
      evaluate: (ops, { engine }) => {
        if (ops.length === 0) return engine.string('');
        // SINGLE-COLLECTION JOIN. `String` is `broadcastable`, and a
        // `list<character>` is an ordinary broadcast-eligible list, so without
        // this carve-out `String(Characters(s))` would map element-wise and
        // return a `list<string>` — breaking the conversion law
        // `String(Characters(s)) == s`. One argument that is a collection
        // (and not itself text) therefore JOINS that collection's elements.
        // This mirrors the identical branch `StringJoin` already implements.
        // A NON-FINITE collection stays symbolic: there is nothing to join.
        // Multi-argument calls are unchanged.
        if (
          ops.length === 1 &&
          !isString(ops[0]) &&
          !isCharacter(ops[0]) &&
          ops[0].isCollection
        ) {
          if (!isWalkableWhenCounted(ops[0])) return undefined;
          return engine.string(
            [...ops[0].each()]
              .map((x) => settledTypeText(x) ?? valueText(x))
              .join('')
          );
        }
        // Join the *values*: a string (or character) operand contributes its
        // content, a symbol its name and a boolean its word (`valueText()`):
        // `.toString()` quotes each of them, and the quotes would be in the
        // content (`String("x = ", 3)` would be `"x = "3`). A TYPE VALUE
        // contributes its canonical TEXT, not its constructor form: the
        // interpolation idiom `"x has type {type(x)}"` must read "… has type
        // integer", never "… has type TypeFrom(\"integer\")".
        return engine.string(
          ops.map((x) => settledTypeText(x) ?? valueText(x)).join('')
        );
      },
    },

    // Join the elements of ONE list of strings/characters into a string,
    // with `separator` between consecutive elements. This is the inverse of
    // `StringSplit`: `StringJoin(StringSplit(s, sep), sep) == s` whenever
    // `sep` occurs in `s` only as a separator. Precedents: Python's
    // `sep.join(xs)` and Mathematica's `StringRiffle`.
    //
    // The subject is a LIST: a string, a set or a tuple is an
    // `incompatible-type` error. So the removed variadic form
    // `StringJoin("ab", "cd")` is an error, not the characters of `"ab"`
    // joined with `"cd"`. Concatenation is `Join(a, b, …)` or `"\(a)\(b)"`
    // interpolation in Epsil; the characters of `s` with a separator are
    // `StringJoin(Characters(s), sep)`. A set has no order, so joining it
    // would give an order the user did not choose
    // (`docs/COLLECTIONS-MODEL.md`).
    //
    // Unlike `String` (which coerces any operand to its default string
    // representation), `StringJoin` is strict: an ELEMENT whose type is
    // disjoint from `string | character` is the `incompatible-type` error, an
    // element that may still be text (a symbol with no value) leaves the
    // expression unevaluated, as does a non-finite collection (there is
    // nothing to join). See `docs/STRING_ROADMAP.md`, "`Join` vs.
    // `StringJoin`".
    StringJoin: {
      description: [
        'StringJoin(xs): join the elements of the finite list `xs` ' +
          '(strings or characters), in order, into a string. A string, a ' +
          'set or a tuple is an `incompatible-type` error: to join the ' +
          'characters of a string `s`, write StringJoin(Characters(s), sep).',
        'StringJoin(xs, sep): the same, with `sep` between consecutive ' +
          'elements. The inverse of StringSplit. An empty list joins ' +
          'to "", a one-element list to that element. An element ' +
          'that cannot be text, such as a number, is an `incompatible-type` ' +
          'error; an element that may still be text, or a non-finite ' +
          'list, leaves the expression unevaluated. For variadic ' +
          'concatenation use Join(a, b, …) or string interpolation.',
      ],
      // The element type admits `character` as well as `string`: the elements
      // of `Characters(s)` are characters, so `StringJoin(Characters(s))`
      // must type-check.
      signature:
        '(list<string | character>, separator: (string | character)?) -> string',
      parameters: [
        {
          description:
            'The finite list of strings or characters to join; an empty list gives `""`.',
          sample: '["a", "b", "c"]',
        },
        {
          description:
            'The text placed between consecutive elements; by default, none.',
          sample: '"-"',
        },
      ],
      examples: ['StringJoin(["a", "b", "c"], "-")'],
      evaluate: ([xs, separator], { engine }) => {
        if (xs === undefined) return undefined;
        let sep = '';
        if (separator !== undefined) {
          const text = textOf(separator);
          if (text === undefined) return undefined;
          sep = text;
        }
        // The parameter refuses a written string, set or tuple when the call
        // is boxed, but a symbol of a wider declared type can hold one.
        if (provablyDisjoint(xs.type.type, 'list'))
          return engine.typeError(TEXT_LIST_TYPE, xs.type, xs);
        // A lazy list (e.g. a `Map` result) is materialized via `.each()`; a
        // non-finite one stays symbolic.
        if (!xs.isCollection || !isWalkableWhenCounted(xs)) return undefined;
        const parts: string[] = [];
        for (const op of xs.each()) {
          // An absent element is an error that names it — see
          // `absentTextElementError`.
          if (isAbsentSymbol(op)) return absentTextElementError(op);
          // A CHARACTER contributes its content just as a string does — the
          // elements of a string, and of `Characters(s)`, are characters, so
          // `StringJoin(Characters(s))` must round-trip.
          if (!isString(op) && !isCharacter(op)) {
            // Argument validation admits a list typed `list<integer |
            // string>` (it may hold only strings, `docs/ERROR-MODEL.md` §2
            // rule 2), so an element that cannot be text is refused here,
            // with the error validation gives a list of numbers.
            if (provablyDisjoint(op.type.type, TEXT_ELEMENT_TYPE))
              return engine.typeError(TEXT_LIST_TYPE, xs.type, xs);
            return undefined;
          }
          parts.push(op.string);
        }
        return engine.string(parts.join(sep));
      },
    },

    // Build a character — exactly one user-perceived character — from a
    // string. Follows the house `XFrom` conversion convention (`StringFrom`,
    // `ListFrom`, …). This is also the WIRE FORM of a character value:
    // `BoxedCharacter.json` is `["CharacterFrom", "'x'"]`, and the `canonical`
    // handler below is what makes `box(json(c))` the identical character.
    CharacterFrom: {
      description: [
        'CharacterFrom(s): the character `s` denotes. `s` must be exactly ' +
          'one user-perceived character (one grapheme cluster) after NFC ' +
          'normalization; an empty or multi-character string is an error.',
      ],
      // A character operand is accepted too, as for every string operator, and
      // is its own result.
      signature: '(string | character) -> character',
      parameters: [
        {
          description:
            'The text of exactly one character (one grapheme cluster).',
          sample: '"é"',
        },
      ],
      examples: ['CharacterFrom("é")'],
      canonical: (ops, { engine: ce }) => {
        const xs = flatten(ops);
        // A one-cluster string LITERAL becomes the character value right here.
        // The round-trip law `box(json(c)) === c` depends on it: the wire form
        // must canonicalize back to the value it came from, not to a call that
        // merely evaluates to it.
        //
        // A string LITERAL that is NOT one cluster is decided here too, as the
        // same error value `evaluate` would produce. Its verdict cannot change
        // between canonicalization and evaluation — the text is written in the
        // source — so deciding it now is what lets `epsil check` report
        // `CharacterFrom("ab")` without running the program, exactly as it
        // already reports a multi-cluster literal passed to a `character`
        // parameter. Any NON-literal operand (a symbol, a call) keeps the call
        // form, and `evaluate` decides once the text is known.
        if (xs.length === 1 && isCharacter(xs[0])) return xs[0];
        if (xs.length === 1 && isString(xs[0])) {
          if (isSingleGraphemeCluster(xs[0].string))
            return ce.character(xs[0].string);
          return ce.error(
            ['incompatible-type', 'character', 'string'],
            xs[0].toString()
          );
        }
        return ce._fn('CharacterFrom', checkArity(ce, xs, 1));
      },
      evaluate: ([s], { engine }) => {
        if (isCharacter(s)) return s;
        if (!isString(s)) return undefined;
        if (!isSingleGraphemeCluster(s.string))
          // The operand's TYPE is fine — `string` is what the signature asks
          // for — but its VALUE is not one character. Reported with the same
          // code the literal-narrowing failure uses at a `character`-typed
          // parameter, so both spellings of "this text is not one character"
          // surface identically.
          return engine.error(
            ['incompatible-type', 'character', 'string'],
            s.toString()
          );
        return engine.character(s.string);
      },
    },

    // Split a string into a list of user-perceived characters — grapheme
    // clusters (UAX #29) — so a combining-mark sequence or a ZWJ emoji is a
    // single element. For stable, Unicode-version-independent decompositions
    // use `UnicodeScalars` (code points as integers) or `Utf8`/`Utf16` (code
    // units). A non-string argument leaves the expression unevaluated,
    // mirroring `StringJoin`.
    Characters: {
      description: [
        'Characters(s): split a string into a list of user-perceived ' +
          'characters (grapheme clusters). Synonym: GraphemeClusters. For ' +
          'stable integer decompositions see UnicodeScalars, Utf8 and Utf16. ' +
          'A non-string argument leaves the expression unevaluated.',
      ],
      signature: '(broadcastable<string | character>) -> list<character>',
      parameters: [
        {
          description: 'The text to split; an empty string gives `[]`.',
          sample: '"héllo"',
        },
      ],
      examples: ['Characters("héllo")'],
      // The evaluate guard (`textOf`) is a complete precondition, exposed
      // for the enumerability facet — see `canEnumerate` (types-definitions).
      canEnumerate: (expr) =>
        isFunction(expr) ? canEnumerateOperand(expr.op1, isText) : undefined,
      evaluate: ([s], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        return engine.function(
          'List',
          splitGraphemeClusters(text).map((c) => engine.character(c))
        );
      },
    },

    // Split a string into a list of substrings. With no separator, split on
    // runs of whitespace — the Unicode White_Space set spelled out in
    // `UNICODE_WHITESPACE`, not `\s`, so the behavior does not depend on the
    // host regex engine — dropping empty parts. With a non-empty separator
    // string, use JS `String.split` semantics (empty parts are kept). With an
    // EMPTY separator, split into grapheme clusters — never into UTF-16 code
    // units, which would shatter surrogate pairs into lone `�` halves
    // (JS `split('')` does exactly that). A non-string argument leaves the
    // expression unevaluated.
    StringSplit: {
      description: [
        'StringSplit(s): split a string on runs of whitespace (the Unicode ' +
          'White_Space code points), dropping empty parts.',
        'StringSplit(s, sep): split a string on the separator string `sep` ' +
          '(empty parts are kept). An empty separator splits into ' +
          'user-perceived characters (grapheme clusters), like Characters. ' +
          'A non-string argument leaves the expression unevaluated.',
        'StringSplit(s, pattern): split on each match of a regular ' +
          "expression, with the host dialect's own semantics — including " +
          'splitting at a zero-width match. Captures are not interleaved ' +
          'into the result; use StringMatchAll for those.',
      ],
      // The `regexp` arm is spelled as a separate ground arm rather than by
      // widening the separator to `string | regexp`: the two have different
      // SEMANTICS (a literal separator is matched cluster-wise, a pattern is
      // matched by the host), and keeping them apart makes the signature say
      // so. `regexp` and `string` are disjoint, so the arms cannot both apply,
      // and both return `list<string>`, so an `unknown` separator gets the
      // same result type whichever arm most-specific-wins picks.
      signature:
        '((string | character, (string | character)?) -> list<string>) & ' +
        '((string | character, regexp) -> list<string>)',
      parameters: [
        { description: 'The string to split.', sample: '"a,b,c"' },
        {
          description:
            'The separator string, with the empty parts kept, or a regular expression; an empty separator splits into characters, and by default the split is on runs of whitespace.',
          sample: '","',
        },
      ],
      examples: [
        'StringSplit("a,b,c", ",")',
        'StringSplit("  one two  three ")',
      ],
      // Complete precondition: op1 must be a string; a PRESENT separator must
      // be a string or a compiled pattern (an absent separator selects the
      // whitespace split).
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const s = canEnumerateOperand(expr.ops[0], isText);
        if (s !== true) return s;
        if (expr.ops[1] === undefined) return true;
        if (expr.ops[1].type.matches('regexp')) return true;
        return canEnumerateOperand(expr.ops[1], isText);
      },
      evaluate: ([s, sep], { engine }) => {
        const subject = textOf(s);
        if (subject === undefined) return undefined;
        let parts: string[];
        // A PATTERN separator splits on each match, host semantics. An empty
        // match would not advance, so `splitByPattern` steps past it; see
        // there.
        const bySplitPattern =
          sep !== undefined ? splitByPattern(subject, sep) : undefined;
        if (bySplitPattern !== undefined)
          return engine.function(
            'List',
            bySplitPattern.map((x) => engine.string(x))
          );
        if (sep === undefined) {
          parts = subject.split(UNICODE_WHITESPACE).filter((p) => p.length > 0);
        } else {
          const separator = textOf(sep);
          if (separator === undefined) return undefined;
          // An empty separator means "split into characters": segment into
          // grapheme clusters. JS `split('')` would cut between UTF-16 code
          // units, shattering surrogate pairs — never do that.
          if (separator === '') parts = splitGraphemeClusters(subject);
          else parts = subject.split(separator);
        }
        return engine.function(
          'List',
          parts.map((p) => engine.string(p))
        );
      },
    },

    // Replace occurrences of `target` in `s` with `replacement`.
    //
    // With a STRING target, occurrences are found by CHARACTER-WISE matching
    // over grapheme clusters — the same semantics as sequence search — so a
    // match can never start or end inside a cluster. The scan walks the
    // ORIGINAL subject's character sequence and skips past each match's span,
    // so a replacement's own content is never re-matched:
    // `StringReplace("aa", "a", "aa")` is `"aaaa"`, not an infinite
    // expansion. Matches are non-overlapping, taken left to right.
    // Re-segmentation happens ONCE, when the pieces are joined to build the
    // result (design constraint 3 of `docs/STRING_ROADMAP.md`), so a
    // replacement whose edge combines with a neighbouring character yields
    // one merged cluster.
    //
    // With a `regexp` target (Strings Phase 3) the host does the matching, so
    // the cluster-wise promise above does NOT hold: a pattern can match a
    // code point that is only part of a character, and replacing it can leave
    // a combining mark attached to whatever now precedes it. That is inherent
    // to handing matching to the host, which the dialect ruling did
    // deliberately; `replaceByPattern` in `library/regexp.ts` owns that arm.
    // The `replacement` may then also be a FUNCTION, called with the match
    // record.
    //
    // Every other operand is still string-only: splicing forces join +
    // re-segmentation, which is where strings genuinely diverge from lists,
    // and a non-string operand leaves the expression unevaluated.
    StringReplace: {
      description: [
        'StringReplace(s, target, replacement): replace every ' +
          'non-overlapping occurrence of `target` in `s`, scanning left to ' +
          'right over whole characters.',
        'StringReplace(s, target, replacement, count): replace at most ' +
          '`count` occurrences, from the left. An empty `target` is an ' +
          'error (the "insert at every boundary" behavior is deliberately ' +
          'not inherited); an empty `replacement` means deletion. `count` ' +
          'must be a positive integer.',
        'StringReplace(s, pattern, replacement, count?): `target` may be a ' +
          'regular expression, matched with the host dialect. `$1`-style ' +
          'templates are NOT expanded in `replacement`.',
        'StringReplace(s, pattern, f, count?): `replacement` may be a ' +
          'function, called with the same match record StringMatch returns, ' +
          'so each replacement can be computed from its captures.',
      ],
      // Regex arms, kept separate from the literal-target ones for the same
      // reason as `StringSplit`'s: a literal target is matched cluster-wise,
      // a pattern is matched by the host. The third arm takes a FUNCTION
      // replacement, called with the match record `StringMatch` returns, so a
      // caller can compute each replacement from its captures.
      signature:
        '((string | character, string | character, string | character, count: integer?) -> string) & ' +
        '((string | character, regexp, string | character, count: integer?) -> string) & ' +
        '((string | character, regexp, function, count: integer?) -> string)',
      parameters: [
        {
          description: 'The string in which to replace.',
          sample: '"banana"',
        },
        {
          description:
            'The text to find, which must not be empty, or a regular expression.',
          sample: '"a"',
        },
        {
          description:
            'The replacement text, empty to delete, or, with a regular expression, a function of the match record that returns it.',
          sample: '"o"',
        },
        {
          description:
            'The largest number of occurrences to replace, from the left, a positive integer; by default, all of them.',
          sample: '1',
        },
      ],
      examples: [
        'StringReplace("banana", "a", "o")',
        'StringReplace("banana", "a", "o", 1)',
      ],
      evaluate: ([s, target, replacement, count], { engine: ce }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        // A PATTERN target: `replaceByPattern` owns the whole call, including
        // the `count` guard, because its notion of an occurrence is the
        // host's rather than a cluster run.
        if (target !== undefined && target.type.matches('regexp')) {
          return replaceByPattern(ce, text, target, replacement, count);
        }
        const needleText = textOf(target);
        const replacementText = textOf(replacement);
        if (needleText === undefined || replacementText === undefined)
          return undefined;
        if (needleText === '')
          return ce.error(
            'unexpected-argument',
            'StringReplace: the target must not be empty'
          );
        let limit = Infinity;
        if (count !== undefined) {
          const n = asSmallInteger(count);
          if (n === null || n < 1)
            return ce.error(
              'unexpected-argument',
              'StringReplace: count must be a positive integer'
            );
          limit = n;
        }
        const subject = splitGraphemeClusters(text);
        const needle = splitGraphemeClusters(needleText);
        const out: string[] = [];
        let i = 0;
        let done = 0;
        while (i < subject.length) {
          if (
            done < limit &&
            i + needle.length <= subject.length &&
            needle.every((c, k) => subject[i + k] === c)
          ) {
            out.push(replacementText);
            i += needle.length;
            done += 1;
          } else {
            out.push(subject[i]);
            i += 1;
          }
        }
        return ce.string(out.join(''));
      },
    },

    // Strip characters from both ends of a string. The default set is the
    // same Unicode White_Space set `StringSplit` uses (`UNICODE_WHITESPACE`),
    // so "whitespace" means the same thing across the string operators. The
    // optional `chars` argument is a SET of characters to strip, never a
    // literal substring: a string argument contributes each of ITS
    // characters. Stripping walks grapheme clusters, so it can never cut a
    // cluster in half.
    Trim: {
      description: [
        'Trim(s): remove leading and trailing whitespace (the Unicode ' +
          'White_Space characters).',
        'Trim(s, chars): remove leading and trailing characters that belong ' +
          'to `chars` — a SET of characters, given as a character, a string ' +
          "(meaning the set of that string's characters) or a collection " +
          'whose elements each contribute their own characters.',
      ],
      signature:
        '(broadcastable<string | character>, chars: (string | character | collection<string | character>)?) -> string',
      parameters: [
        { description: 'The string to trim.', sample: '"  hi  "' },
        {
          description:
            'The characters to remove at both ends, as a character, a string or a collection of them; by default, whitespace.',
          sample: '"-"',
        },
      ],
      examples: ['Trim("  hi  ")', 'Trim("--hi--", "-")'],
      evaluate: ([s, chars], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const set = trimCharacterSet(chars);
        if (set === undefined) return undefined;
        if (set !== null && !(set instanceof Set)) return set;
        return engine.string(trimClusters(text, set, true, true));
      },
    },

    TrimStart: {
      description: [
        'TrimStart(s): remove leading whitespace (the Unicode White_Space ' +
          'characters).',
        'TrimStart(s, chars): remove leading characters that belong to ' +
          '`chars` — a SET of characters, as for Trim.',
      ],
      signature:
        '(broadcastable<string | character>, chars: (string | character | collection<string | character>)?) -> string',
      parameters: [
        { description: 'The string to trim.', sample: '"  hi  "' },
        {
          description:
            'The characters to remove at the start, as a character, a string or a collection of them; by default, whitespace.',
          sample: '"-"',
        },
      ],
      examples: ['TrimStart("007", "0")'],
      evaluate: ([s, chars], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const set = trimCharacterSet(chars);
        if (set === undefined) return undefined;
        if (set !== null && !(set instanceof Set)) return set;
        return engine.string(trimClusters(text, set, true, false));
      },
    },

    TrimEnd: {
      description: [
        'TrimEnd(s): remove trailing whitespace (the Unicode White_Space ' +
          'characters).',
        'TrimEnd(s, chars): remove trailing characters that belong to ' +
          '`chars` — a SET of characters, as for Trim.',
      ],
      signature:
        '(broadcastable<string | character>, chars: (string | character | collection<string | character>)?) -> string',
      parameters: [
        { description: 'The string to trim.', sample: '"  hi  "' },
        {
          description:
            'The characters to remove at the end, as a character, a string or a collection of them; by default, whitespace.',
          sample: '"-"',
        },
      ],
      examples: ['TrimEnd("hi!!", "!")'],
      evaluate: ([s, chars], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const set = trimCharacterSet(chars);
        if (set === undefined) return undefined;
        if (set !== null && !(set instanceof Set)) return set;
        return engine.string(trimClusters(text, set, false, true));
      },
    },

    // `n` copies of `s`, concatenated and re-segmented once (design
    // constraint 3 of `docs/STRING_ROADMAP.md`), so a string whose last
    // character combines with its first can yield fewer characters than
    // `n * Length(s)`. The name is `StringRepeat` because `Repeat` is taken:
    // that is the infinite lazy collection constructor.
    StringRepeat: {
      description: [
        'StringRepeat(s, n): `n` copies of the string `s`, concatenated. ' +
          'StringRepeat(s, 0) is "". A negative or non-integer `n` is an ' +
          'error.',
      ],
      signature: '(string | character, n: integer) -> string',
      parameters: [
        { description: 'The string to repeat.', sample: '"ab"' },
        {
          description:
            'The number of copies, a non-negative integer; 0 gives `""`.',
          sample: '3',
        },
      ],
      examples: ['StringRepeat("ab", 3)'],
      evaluate: ([s, n], { engine: ce }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const count = asSmallInteger(n);
        if (count === null || count < 0)
          return ce.error(
            'unexpected-argument',
            'StringRepeat: n must be a non-negative integer'
          );
        // The allocation limit of a run (`AllocationBudget`): the string is
        // charged only when it is boxed, so a string over the limit is
        // refused before it is made.
        checkAllocation(ce._allocationFrame, text.length * count);
        return ce.string(text.repeat(count));
      },
    },

    // Pad a string to `n` CHARACTERS (not code units, not display columns —
    // aligning to terminal width is an explicit non-goal). A string that
    // already has `n` or more characters is returned unchanged. A
    // multi-character `pad` repeats and its final copy is truncated on a
    // character boundary, so `PadStart("a", 4, "xy")` is `"xyxa"` — JS
    // `padStart` semantics lifted from code units to characters.
    PadStart: {
      description: [
        'PadStart(s, n, pad=" "): `s` padded at the START to `n` ' +
          'characters by repeating `pad` (its final copy truncated on a ' +
          'character boundary). Returned unchanged when `s` already has `n` ' +
          'or more characters. `n` must be a non-negative integer; an empty ' +
          '`pad` is an error; a non-string `pad` leaves the expression ' +
          'unevaluated.',
      ],
      signature:
        '(s: string | character, n: integer, pad: (string | character)?) -> string',
      parameters: {
        s: { description: 'The text to pad.', sample: '"42"' },
        n: {
          description:
            'The length of the result, in characters, a non-negative integer; a shorter `s` is padded, a longer one returned unchanged.',
          sample: '5',
        },
        pad: {
          description:
            'The padding, repeated and cut to fit, a space by default; it must not be empty.',
          sample: '"0"',
        },
      },
      examples: ['PadStart("42", 5, "0")'],
      evaluate: ([s, n, pad], { engine: ce }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const width = asSmallInteger(n);
        if (width === null || width < 0)
          return ce.error(
            'unexpected-argument',
            'PadStart: n must be a non-negative integer'
          );
        const fill = pad === undefined ? ' ' : textOf(pad);
        if (fill === undefined) return undefined;
        if (fill === '')
          return ce.error(
            'unexpected-argument',
            'PadStart: the padding must not be empty'
          );
        return ce.string(padClusters(text, width, fill, true));
      },
    },

    PadEnd: {
      description: [
        'PadEnd(s, n, pad=" "): `s` padded at the END to `n` characters by ' +
          'repeating `pad` (its final copy truncated on a character ' +
          'boundary). Returned unchanged when `s` already has `n` or more ' +
          'characters. `n` must be a non-negative integer; an empty `pad` ' +
          'is an error; a non-string `pad` leaves the expression ' +
          'unevaluated.',
      ],
      signature:
        '(s: string | character, n: integer, pad: (string | character)?) -> string',
      parameters: {
        s: { description: 'The text to pad.', sample: '"abc"' },
        n: {
          description:
            'The length of the result, in characters, a non-negative integer; a shorter `s` is padded, a longer one returned unchanged.',
          sample: '6',
        },
        pad: {
          description:
            'The padding, repeated and cut to fit, a space by default; it must not be empty.',
          sample: '"."',
        },
      },
      examples: ['PadEnd("abc", 6, ".")'],
      evaluate: ([s, n, pad], { engine: ce }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        const width = asSmallInteger(n);
        if (width === null || width < 0)
          return ce.error(
            'unexpected-argument',
            'PadEnd: n must be a non-negative integer'
          );
        const fill = pad === undefined ? ' ' : textOf(pad);
        if (fill === undefined) return undefined;
        if (fill === '')
          return ce.error(
            'unexpected-argument',
            'PadEnd: the padding must not be empty'
          );
        return ce.string(padClusters(text, width, fill, false));
      },
    },

    // Unicode default (locale-independent) case mapping of the WHOLE string.
    // These are not per-character maps: full-string case mapping is
    // contextual (a final Greek sigma uppercases and lowercases differently
    // from a medial one) and can change the character count (`"ß"`
    // uppercases to `"SS"`). No locale parameter in v1 — the Turkish
    // dotless-i problem is documented, not solved — and the argument tail is
    // deliberately left free so a future `locale` appends without breaking
    // any call (`docs/STRING_ROADMAP.md`, "Shape rules adopted now", rule 1).
    ToUpperCase: {
      description: [
        'ToUpperCase(s): the string `s` mapped to upper case using the ' +
          'Unicode default (locale-independent) mappings. The character ' +
          'count can change ("ß" uppercases to "SS").',
      ],
      signature: '(broadcastable<string | character>) -> string',
      parameters: [
        {
          description: 'The string to convert.',
          sample: '"straße"',
        },
      ],
      examples: ['ToUpperCase("straße")'],
      evaluate: ([s], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        return engine.string(text.toUpperCase());
      },
    },

    ToLowerCase: {
      description: [
        'ToLowerCase(s): the string `s` mapped to lower case using the ' +
          'Unicode default (locale-independent) mappings.',
      ],
      signature: '(broadcastable<string | character>) -> string',
      parameters: [
        {
          description: 'The string to convert.',
          sample: '"Hello World"',
        },
      ],
      examples: ['ToLowerCase("Hello World")'],
      evaluate: ([s], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        return engine.string(text.toLowerCase());
      },
    },

    // Case folding — the correct primitive for case-insensitive comparison
    // (`CaseFold(a) == CaseFold(b)`), rather than comparing `ToLowerCase`
    // results.
    //
    // V1 APPROXIMATION, and what it deviates from. JS exposes no case-folding
    // API, so this is `toUpperCase()` then `toLowerCase()`: the round trip
    // through upper case is what collapses the pairs a single `toLowerCase()`
    // leaves apart (`"ß"` → `"SS"` → `"ss"`, matching a literal `"ss"`).
    // Lower-casing `"Σ"` in final position yields the final sigma `"ς"`
    // (U+03C2), which is a DIFFERENT code point from the medial `"σ"`
    // (U+03C3), so the final sigma is mapped back to the medial form — that
    // is exactly what makes `CaseFold("ΟΔΟΣ") == CaseFold("οδοσ")` hold.
    // Against UAX #44 `CaseFolding.txt` this still differs for the Cherokee
    // block (whose full folding is to UPPER case, not lower) and for the
    // Turkic and Lithuanian special cases (which are locale-tailored
    // foldings the default mappings do not apply). Those deviations are
    // accepted for v1; a full folding table would be the fix.
    CaseFold: {
      description: [
        'CaseFold(s): a case-folded form of `s`, for case-insensitive ' +
          'comparison — `CaseFold(a) == CaseFold(b)` tests equality ' +
          'ignoring case. An approximation of Unicode full case folding.',
      ],
      signature: '(broadcastable<string | character>) -> string',
      parameters: [{ description: 'The text to fold.', sample: '"Straße"' }],
      examples: [
        'CaseFold("Straße")',
        'CaseFold("Hello") == CaseFold("HELLO")',
      ],
      evaluate: ([s], { engine }) => {
        const text = textOf(s);
        if (text === undefined) return undefined;
        return engine.string(
          text
            .toUpperCase()
            .toLowerCase()
            // GREEK SMALL LETTER FINAL SIGMA → GREEK SMALL LETTER SIGMA.
            .replace(/ς/g, 'σ')
        );
      },
    },

    // Three-valued comparison of two strings under the engine's default
    // order: their NFC Unicode SCALAR sequences, compared code point by code
    // point (see `compareScalarSequences`). This is a comparator primitive
    // for user-written sorts, and the natural future home of an optional
    // `collation` argument — which is why the argument tail is left free
    // (`docs/STRING_ROADMAP.md`, "Shape rules adopted now", rule 1). The
    // results are exact integers.
    StringCompare: {
      description: [
        'StringCompare(a, b): -1 when `a` sorts before `b`, 0 when they are ' +
          'equal, 1 when `a` sorts after `b`. The order compares Unicode ' +
          'scalar sequences code point by code point (NOT UTF-16 code ' +
          'units, which would sort astral characters below U+E000..U+FFFF).',
      ],
      signature: '(string | character, string | character) -> integer',
      parameters: [
        { description: 'The first string.', sample: '"apple"' },
        { description: 'The second string.', sample: '"banana"' },
      ],
      examples: ['StringCompare("apple", "banana")'],
      evaluate: ([a, b], { engine }) => {
        if (
          !(isString(a) || isCharacter(a)) ||
          !(isString(b) || isCharacter(b))
        )
          return undefined;
        return engine.number(
          compareScalarSequences(a.unicodeScalars, b.unicodeScalars)
        );
      },
    },
    // Converts arguments interpreted in a specified format to a string.
    StringFrom: {
      description:
        'StringFrom(value, format?): create a string from `value`. With no ' +
        'format, a number or a list of numbers is read as Unicode scalar ' +
        'values (`StringFrom(65)` is `"A"`), and any other value is printed ' +
        '(`StringFrom(True)` is `"True"`). The formats are `"default"` ' +
        '(print the value), `"unicode-scalars"`, `"utf-8"` and `"utf-16"`; ' +
        'another format name is an `expected-value` error.',
      signature: '(any, format:string?) -> string',
      parameters: [
        {
          description:
            'The value to convert; with no format, an integer or a list of integers is read as Unicode scalar values.',
          sample: '65',
        },
        {
          description:
            'The format: `"default"`, `"unicode-scalars"`, `"utf-8"` or `"utf-16"`; another name is an `expected-value` error.',
          sample: '"utf-8"',
        },
      ],
      examples: ['StringFrom(65)', 'StringFrom([72, 105])'],
      evaluate: ([value, format], { engine }) => {
        if (value === undefined) return engine.string('');
        let fmt = (isString(format) ? format.string : undefined) ?? 'default';

        // When the caller gives NO format operand, a number or a list of
        // numbers is read as Unicode scalar values instead of being printed:
        // `StringFrom(65)` is `"A"` and `StringFrom([127467, 127479])` is the
        // flag of France. Every other value — a string, a boolean, a symbol,
        // an expression, a type value — keeps the printed form. An explicit
        // format, `"default"` included, is not affected, so
        // `StringFrom(128287, "default")` is still `"128287"`. A format
        // operand that is not a string also keeps the printed form.
        // (User decision of 2026-09-22.)
        if (format === undefined) {
          // The test reads the elements, and the conversion reads them again.
          const walks = incompleteWalkCount();
          const source = operandOfOneWalk(value);
          if (source === undefined) takeBackIncompleteWalks(walks);
          else value = source;
          if (isUnicodeScalarSource(value)) fmt = 'unicode-scalars';
        }

        if (fmt === 'default') {
          // A TYPE VALUE converts to its canonical text — the inverse of
          // `TypeFrom`: `TypeFrom(StringFrom(t))` is `isSame`-identical to
          // `t` (the text is already settled).
          const typeText = settledTypeText(value);
          if (typeText !== undefined) return engine.string(typeText);
          // A string or a character is already text: its content, not its
          // printed form, which carries the quotes (`StringFrom("a")` was
          // `"\"a\""`). The printed form of some symbols is their name in
          // quotes (`Nothing.toString()` is `"Nothing"` with the quotes, and
          // so is a name that spells a type, such as `integer`): those drop
          // the quotes. Every other symbol keeps its printed form, which is
          // not always its name (`Pi` prints `pi`, `ExponentialE` prints
          // `e`); `True` prints `True`, as the description promises.
          if (isString(value) || isCharacter(value))
            return engine.string(value.string);
          const printed = value.toString();
          if (isSymbol(value) && printed === `"${value.symbol}"`)
            return engine.string(value.symbol);
          return engine.string(printed);
        }

        /**
         * The integer code units `value` supplies, or `undefined` when it
         * supplies none — the caller then reports the
         * `indexed_collection<integer>` type error.
         *
         * A STRING is refused outright, even though a string IS an indexed
         * collection now: its elements are CHARACTERS, not integers, so
         * decoding one as code units yielded a U+FFFD REPLACEMENT CHARACTER
         * per character (`StringFrom("abc", "utf-8")` answered `"���"`).
         * That was a clean type error before strings became collections, and
         * it stays one. Any other element that is not an integer is refused
         * for the same reason: substituting U+FFFD for it hides the mistake
         * inside a plausible-looking string.
         */
        const codeUnits = (): number[] | undefined => {
          if (isString(value) || !value.isIndexedCollection) return undefined;
          const units: number[] = [];
          for (const x of value.each()) {
            const n = toInteger(x);
            if (n === null) return undefined;
            units.push(n);
          }
          return units;
        };

        if (fmt === 'utf-8') {
          const units = codeUnits();
          if (units === undefined) {
            return engine.typeError(
              parseType('indexed_collection<integer>'),
              value.type
            );
          }
          return engine.string(
            new TextDecoder('utf-8').decode(new Uint8Array(units))
          );
        }

        if (fmt === 'utf-16') {
          const units = codeUnits();
          if (units === undefined) {
            return engine.typeError(
              parseType('indexed_collection<integer>'),
              value.type
            );
          }
          return engine.string(
            new TextDecoder('utf-16').decode(new Uint16Array(units))
          );
        }

        if (fmt === 'unicode-scalars') {
          const cp = toInteger(value);
          if (cp !== null) return engine.string(String.fromCodePoint(cp));

          const units = codeUnits();
          if (units === undefined) {
            return engine.typeError(
              parseType('indexed_collection<integer>|integer'),
              value.type
            );
          }
          return engine.string(String.fromCodePoint(...units));
        }

        // A format name that is none of the above is an error, not the
        // printed form: the caller asked for a conversion this operator does
        // not have.
        return engine.error(
          [
            'expected-value',
            'a format: "default", "unicode-scalars", "utf-8" or "utf-16"',
          ],
          fmt
        );
      },
    },

    Utf8: {
      description: 'A collection of UTF-8 code units from a string.',
      signature: '(broadcastable<string | character>) -> list<integer>',
      parameters: [
        {
          description: 'The string to encode.',
          sample: '"A€"',
        },
      ],
      examples: ['Utf8("A€")'],
      // The evaluate guard (`isText`) is a complete precondition, exposed
      // for the enumerability facet — see `canEnumerate` (types-definitions).
      canEnumerate: (expr) =>
        isFunction(expr) ? canEnumerateOperand(expr.op1, isText) : undefined,
      evaluate: ([str], { engine }) => {
        // A string caches its UTF-8 encoding (`buffer`); a character does not
        // carry one, so its text is encoded here.
        const utf8Buffer = isString(str)
          ? str.buffer
          : isCharacter(str)
            ? new TextEncoder().encode(str.string)
            : undefined;
        if (utf8Buffer === undefined) return undefined;
        // Convert the Uint8Array to a list of integers
        return engine.function(
          'List',
          Array.from(utf8Buffer, (code) => engine.number(code))
        );
      },
    },

    Utf16: {
      description: 'A collection of UTF-16 code units from a string.',
      signature: '(broadcastable<string | character>) -> list<integer>',
      parameters: [
        {
          description: 'The string to encode.',
          sample: '"A😀"',
        },
      ],
      examples: ['Utf16("A😀")'],
      // The evaluate guard (`textOf`) is a complete precondition, exposed
      // for the enumerability facet — see `canEnumerate` (types-definitions).
      canEnumerate: (expr) =>
        isFunction(expr) ? canEnumerateOperand(expr.op1, isText) : undefined,
      evaluate: ([str], { engine }) => {
        const text = textOf(str);
        if (text === undefined) return undefined;
        const utf16Values: number[] = [];
        // Convert the string to a list of Unicode scalars
        for (let i = 0; i < text.length; i++) {
          const codePoint = text.charCodeAt(i)!;
          utf16Values.push(codePoint);
        }
        return engine.function(
          'List',
          utf16Values.map((cp) => engine.number(cp!))
        );
      },
    },

    UnicodeScalars: {
      description:
        'A collection of Unicode scalars from a string, same as UTF-32',
      signature: '(broadcastable<string | character>) -> list<integer>',
      parameters: [
        {
          description: 'The string to decompose.',
          sample: '"A😀"',
        },
      ],
      examples: ['UnicodeScalars("A😀")'],
      // The evaluate guard (`isText`) is a complete precondition, exposed
      // for the enumerability facet — see `canEnumerate` (types-definitions).
      canEnumerate: (expr) =>
        isFunction(expr) ? canEnumerateOperand(expr.op1, isText) : undefined,
      evaluate: ([str], { engine }) => {
        if (!isString(str) && !isCharacter(str)) return undefined;
        const codePoints = str.unicodeScalars;
        return engine.function(
          'List',
          codePoints.map((cp) => engine.number(cp))
        );
      },
    },

    // Synonym of `Characters` (which is the preferred name); kept for
    // compatibility (shipped since v0.30).
    GraphemeClusters: {
      description:
        'A collection of grapheme clusters from a string. Synonym of Characters.',
      signature: '(broadcastable<string | character>) -> list<character>',
      parameters: [
        {
          description: 'The text to split; an empty string gives `[]`.',
          sample: '"héllo"',
        },
      ],
      examples: ['GraphemeClusters("héllo")'],
      // The evaluate guard (`textOf`) is a complete precondition, exposed
      // for the enumerability facet — see `canEnumerate` (types-definitions).
      canEnumerate: (expr) =>
        isFunction(expr) ? canEnumerateOperand(expr.op1, isText) : undefined,
      evaluate: ([str], { engine }) => {
        const text = textOf(str);
        if (text === undefined) return undefined;
        return engine.function(
          'List',
          splitGraphemeClusters(text).map((c) => engine.character(c))
        );
      },
    },

    BaseForm: {
      description: [
        'BaseForm(x, base): the number `x` unchanged, marked to be written in',
        '`base` (10 by default). In LaTeX, a numeral with a base subscript,',
        '`10111_2` or `161_b`, parses to it.',
      ],
      complexity: 9000,
      signature: '(x: T, base: (string|number)?) -> T where T: number',
      parameters: {
        x: { description: 'The number.', sample: '255' },
        base: {
          description:
            'The base in which the number is written, 10 by default; a symbol for a symbolic base.',
          sample: '16',
        },
      },
      examples: ['BaseForm(23, 2)'],
      evaluate: ([x]) => x,
    },

    DigitsFrom: {
      description: `Return an integer representation of the string \`s\` in base \`base\`.`,
      // @todo could accept `(deadbeef)_16` as a string format
      // @todo could accept "roman"... as base
      // @todo could accept optional third parameter as the (padded) length of the output

      signature:
        '(s: string | character, base: (string|character|integer)?) -> integer',
      parameters: {
        s: {
          description:
            'The digits, with an optional sign; with a base, a digit not valid in it is an error; without one, the longest prefix of decimal digits is read (a 0x or 0b prefix is accepted), and text with none gives `NaN`.',
          sample: '"ff"',
        },
        base: {
          description:
            'The base, from 2 to 36, 10 by default; a numeric string is read as a number.',
          sample: '16',
        },
      },
      examples: ['DigitsFrom("ff", 16)', 'DigitsFrom("1010", 2)'],

      evaluate: (ops, { engine }) => {
        // An operand that is not yet a string (an undeclared symbol) stays
        // unevaluated, as with `NumberFrom`.
        let op1str = textOf(ops[0]);
        if (op1str === undefined) return undefined;
        const ce = engine;

        op1str = op1str.trim();

        // The declared signature admits the base as an INTEGER
        // (`DigitsFrom("101", 2)`) or as a numeric STRING
        // (`DigitsFrom("101", "2")`), so both are resolved to a number here
        // before the range check.
        const op2 = ops[1] ?? ce.Nothing;
        const baseText = textOf(op2);
        const base =
          sym(op2) === 'Nothing'
            ? undefined
            : baseText !== undefined
              ? baseFromString(baseText)
              : (asSmallInteger(op2) ?? NaN);
        if (
          base !== undefined &&
          (!Number.isInteger(base) || base < 2 || base > 36)
        ) {
          // An operand that resolves to no number at all (a free symbol) is
          // reported as written, since `NaN` names nothing the reader gave.
          const shown = Number.isNaN(base) ? op2.toString() : `${base}`;
          return ce.error(['unexpected-base', shown], op2.toString());
        }

        if (base === undefined) {
          // An optional sign, then a `0x` or `0b` prefix: the digits are read
          // as a bigint, so a numeral past 2^53 stays exact; as with
          // `parseInt`, the longest prefix of valid digits is read, and a
          // numeral with none is `NaN`.
          const prefixed = /^([+-]?)0([xb])(.*)$/is.exec(op1str);
          if (prefixed) {
            const [, sign, , rest] = prefixed;
            const kind = prefixed[2].toLowerCase();
            const digits = (kind === 'x' ? /^[0-9a-f]+/i : /^[01]+/).exec(rest);
            if (!digits) return ce.number(NaN);
            const magnitude = BigInt(`0${kind}${digits[0]}`);
            return ce.number(sign === '-' ? -magnitude : magnitude);
          }
          // A plain decimal integer keeps its digits past 2^53.
          if (/^[+-]?\d+$/.test(op1str)) return ce.number(BigInt(op1str));
          return ce.number(Number.parseInt(op1str, 10));
        }

        // `fromDigits` reads a `0x` or `0b` prefix only when it is the
        // prefix of the base: in another base, `0b1` is a numeral of that
        // base (177 in base 16).
        const [value, rest, exact] = fromDigits(op1str, base);

        if (rest) return ce.error(['unexpected-digit', rest[0]], rest);

        return ce.number(exactInteger(value, exact));
      },
    },

    // Parse a string as a number, following the house `XFrom` conversion
    // convention (`DigitsFrom`, `CharacterFrom`, …). `DigitsFrom` is
    // integer-only; this is the general one.
    //
    // The accepted grammar is fixed by `docs/STRING_ROADMAP.md`
    // ("Conversions") so implementations cannot drift: optional leading and
    // trailing Unicode White_Space, an optional sign, then either a decimal
    // numeral (ASCII digits with an optional `.` fraction and an optional
    // `e`/`E` exponent; the integer part may be omitted when a fraction is
    // present, so `".5"` reads as 0.5, but a trailing dot with no fraction
    // digits — `"5."` — is a reject; see `NUMBER_FROM_DECIMAL`) or one of the
    // exact spellings `oo`, `+oo`, `-oo`, `NaN`, `Indeterminate`. Anything else, INCLUDING the empty
    // string, is an ERROR value and never NaN: `NaN` is a legitimate parse
    // RESULT for the literal `"NaN"`, so it cannot double as the failure
    // signal. `"1/3"` is not accepted (use `DigitsFrom` or arithmetic).
    //
    // Exactness follows the engine's evaluate/N contract. A numeral is boxed
    // through the MathJSON number-string route (`{ num: … }`) — the same
    // route the LaTeX parser's numbers take — so `NumberFrom(t)` and the
    // literal `t` are the identical value: an integer numeral becomes an
    // exact integer of arbitrary size, and a fractional or exponent numeral
    // becomes a decimal that keeps every digit the engine's precision can
    // hold. Never `parseFloat`, which accepts a numeric PREFIX and would read
    // `"12abc"` as 12.
    NumberFrom: {
      description: [
        'NumberFrom(s): the number the string `s` denotes — optional ' +
          'surrounding whitespace, an optional sign, then ASCII digits with ' +
          'an optional "." fraction and an optional e/E exponent, or one of ' +
          '"oo", "+oo", "-oo", "NaN", "Indeterminate". The integer part may ' +
          'be omitted before ' +
          'a fraction (".5" is 0.5); a trailing "." with no fraction digits ' +
          '("5.") is not accepted. Any other text, including "", is an ' +
          'error value (never NaN).',
        'NumberFrom(s, base): the integer `s` denotes in `base` (2 to 36); ' +
          'only integer numerals are accepted.',
      ],
      signature:
        '(s: string | character, base: (string|character|integer)?) -> number',
      parameters: {
        s: {
          description:
            'The numeral; text that is not a numeral is an error value.',
          sample: '"3.25"',
        },
        base: {
          description:
            'The base, from 2 to 36; with a base, only an integer numeral is accepted.',
          sample: '16',
        },
      },
      examples: ['NumberFrom("3.25")', 'NumberFrom("ff", 16)'],
      evaluate: ([s, baseArg], { engine: ce }) => {
        const source = textOf(s);
        if (source === undefined) return undefined;
        const invalid = (): Expression =>
          ce.error(['invalid-number', source], s.toString());

        // Unicode White_Space is allowed around the numeral, but nowhere
        // inside it — hence anchored trimming with the shared set rather than
        // `String.trim()`, whose notion of whitespace is the host's.
        const text = trimClusters(source, null, true, true);

        // Base other than 10: integer numerals only, `DigitsFrom` semantics.
        if (baseArg !== undefined && sym(baseArg) !== 'Nothing') {
          const baseText = textOf(baseArg);
          const base =
            baseText !== undefined
              ? baseFromString(baseText)
              : (asSmallInteger(baseArg) ?? NaN);
          if (!Number.isInteger(base) || base < 2 || base > 36) {
            // An operand that resolves to no number at all (a free symbol) is
            // reported as written, since `NaN` names nothing the reader gave.
            const shown = Number.isNaN(base) ? baseArg.toString() : `${base}`;
            return ce.error(['unexpected-base', shown], baseArg.toString());
          }
          if (!NUMBER_FROM_BASE_INTEGER.test(text)) return invalid();
          const prefix = NUMBER_FROM_RADIX_PREFIX.exec(text);
          if (prefix && Number.parseInt(prefix[1], 36) >= base)
            return invalid();
          const [, rest] = fromDigits(text, base);
          // `fromDigits` reports the unconsumed tail; the same code
          // `DigitsFrom` uses names the offending digit.
          if (rest) return ce.error(['unexpected-digit', rest[0]], rest);
          // The VALUE `fromDigits` returns is discarded: it accumulates in a
          // float (`value = value * base + k`), so a numeral longer than 53
          // bits comes back rounded, which contradicts the exactness this
          // operator documents. An empty tail proves every character is a
          // digit of `base`, so the numeral is re-read here as a BigInt.
          // `parseInt(c, 36)` is the digit value of a single already-validated
          // character. (`fromDigits` itself is left alone — `DigitsFrom` keeps
          // its `-> integer` machine-number behavior.)
          const negative = text.startsWith('-');
          const digits = /^[+-]/.test(text) ? text.slice(1) : text;
          const radix = BigInt(base);
          let magnitude = 0n;
          for (const c of digits)
            magnitude = magnitude * radix + BigInt(Number.parseInt(c, 36));
          return ce.number(negative ? -magnitude : magnitude);
        }

        if (text === 'NaN') return ce.NaN;
        // `Indeterminate` is an input spelling of `NaN`.
        if (text === 'Indeterminate') return ce.NaN;
        if (text === 'oo' || text === '+oo') return ce.PositiveInfinity;
        if (text === '-oo') return ce.NegativeInfinity;

        if (!NUMBER_FROM_DECIMAL.test(text)) return invalid();
        return ce.box({ num: text });
      },
    },

    IntegerString: {
      description: `\`IntegerString(n, base=10, length)\` \
      return a string representation of the integer \`n\` in base \`base\`. \
      With \`length\`, the digits of |n| are padded on the left with zeros, \
      or cut to the last \`length\` digits, and a negative \`n\` keeps its \
      sign before them.`,
      // @todo could accept `0xcafe`, `0b01010` or `(deadbeef)_16` as string formats
      // @todo could accept "roman"... as base
      signature:
        '(n: broadcastable<integer>, base: integer?, length: integer?) -> string',
      parameters: {
        n: {
          description: 'The integer; a negative one keeps its sign.',
          sample: '255',
        },
        base: {
          description: 'The base, from 2 to 36, 10 by default.',
          sample: '16',
        },
        length: {
          description:
            'The number of digits, not counting the sign: fewer digits are padded on the left with zeros, more are cut to the last ones.',
          sample: '8',
        },
      },
      examples: [
        'IntegerString(255, 16)',
        'IntegerString(10, 2)',
        'IntegerString(5, 2, 8)  // "00000101"',
        'IntegerString(-5, 10, 2)  // "-05"',
      ],
      evaluate: (ops, { engine }) => {
        const ce = engine;
        // An operand that is not a known integer value (a symbol of type
        // `integer` with no value) stays unevaluated: only a value that is
        // not an integer is a type error.
        const op1 = ops[0];
        if (op1.isInteger === false)
          return ce.typeError('integer', op1.type, op1);

        // The exact integer, as `Factorial` and `GCD` read it: a double
        // prints `IntegerString(30!)` as "2.65e+32" and loses digits past 2^53.
        const val = asBigint(op1);
        if (val === null) return undefined;

        // The sign is preserved (`IntegerString(-42)` is `"-42"`), so
        // `DigitsFrom(IntegerString(n))` round-trips for negative integers.
        const op2 = ops[1] ?? ce.Nothing;
        if (sym(op2) === 'Nothing') return ce.string(val.toString());
        const lengthOp = ops[2];

        // As for `n`: a value that is not an integer is a type error, and
        // a base with no known value stays unevaluated.
        if (op2.isInteger === false)
          return ce.typeError('integer', op2.type, op2);
        const base = asSmallInteger(op2);
        if (base === null && !isNumber(op2)) return undefined;

        // An integer literal too large for a small integer is out of
        // range, as a base above 36 is.
        if (base === null || base < 2 || base > 36)
          return ce.error(
            ['out-of-range', '2', '36', op2.toString()],
            op2.toString()
          );

        if (lengthOp === undefined) return ce.string(val.toString(base));

        // With a length the digits of |n| are padded or cut to it, as
        // `IntegerDigits(n, base, length)` does, and a negative `n` keeps
        // its sign before them (`IntegerString(-5, 10, 2)` is `"-05"`). A
        // negative length, or one past the cap, stays unevaluated.
        const length = asSmallInteger(lengthOp);
        if (length === null || length < 0 || length > MAX_INTEGER_STRING_LENGTH)
          return undefined;
        const digits = (val < 0n ? -val : val).toString(base);
        return ce.string(
          (val < 0n ? '-' : '') +
            (digits.length >= length
              ? digits.slice(digits.length - length)
              : digits.padStart(length, '0'))
        );
      },
    },

    DecimalString: {
      description:
        '`DecimalString(x, digits)` return the decimal text of the real number `x` with exactly `digits` digits after the decimal point, as `%.3f` in C or Python, and no decimal point when `digits` is 0. The value is rounded as `Round(x, 10^-digits)`: a tie away from zero by default, or by the rule of the `roundingTies` setting. A float is rounded from its decimal digits, so `DecimalString(1.005, 2)` is `"1.01"`, and an exact rational from its exact value. The text is that of the rounded value: a negative value keeps its sign, and a value that rounds to zero has none, so `DecimalString(-0.0004, 3)` is `"0.000"` where `%.3f` writes `-0.000`. A value that is not a finite real number, as `NaN`, an infinity or a complex number, is a type error. A value whose text would have more than 1,000,000 digits before the decimal point stays unevaluated, as a `digits` above 1,000,000 does. An operand that is not a number literal, as `Pi` or a symbol with no value, stays unevaluated; `N(DecimalString(Pi, 5))` gives the text of the constant, `"3.14159"`.',
      signature: '(x: broadcastable<real>, digits: integer) -> string',
      parameters: {
        x: {
          description:
            'The real number: an integer, an exact rational or a float of any precision.',
          sample: '3.14159',
        },
        digits: {
          description:
            'The number of digits after the decimal point, from 0 to 1,000,000.',
          sample: '3',
        },
      },
      examples: [
        'DecimalString(3.14159, 3)  // "3.142"',
        'DecimalString(-12.3456, 3)  // "-12.346"',
        'DecimalString(1/3, 4)  // "0.3333"',
        'DecimalString(2.5, 0)  // "3"',
        'DecimalString(-0.0004, 3)  // "0.000"',
      ],
      evaluate: (
        [x, digitsOp],
        { engine: ce, numericApproximation, expression }
      ) => {
        // As for `IntegerString`: a value that is not a finite real is a
        // type error, and an operand with no known value stays unevaluated.
        if (x.isFinite === false) return ce.typeError('real', x.type, x);
        if (!isNumber(x)) return undefined;

        // Under `.N()`, the rounding jumps: an exact operand is rounded from
        // its exact value, not from its approximation, as `Round` does
        // (`exactRealValueOf()`). A constant such as `Pi` has no exact
        // value and is rounded from its approximation. The operand is read
        // again only when the count of digits cannot change it
        // (`exactRealOperand()`): an effect in the count
        // (`Assign(x, 2)`) would change the value that the second
        // evaluation of `x` reads. A variable beside such a count is
        // rounded from its approximation.
        const exactOperand =
          numericApproximation &&
          !x.isExact &&
          isFunction(expression) &&
          expression.nops === 2
            ? exactRealOperand(expression.ops, 0)
            : undefined;
        const value =
          exactOperand !== undefined && isNumber(exactOperand)
            ? exactOperand
            : x;

        // A count of digits that is negative or past the cap stays
        // unevaluated, as the length of `IntegerString`.
        const digits = asSmallInteger(digitsOp);
        if (digits === null || digits < 0 || digits > MAX_INTEGER_STRING_LENGTH)
          return undefined;

        // The exact value to round: an exact number as it is, and a float
        // as its decimal digits (`1.005` is `1005/1000`, not the binary
        // double below it), so that its tie is a tie.
        let exact: Expression = value;
        let n: bigint | null = null;
        if (!value.isExact) {
          const decimal = value.bignumRe ?? new BigDecimal(value.re);
          if (!decimal.isFinite()) return ce.typeError('real', x.type, x);
          const s = decimal.significand;
          const e = decimal.exponent;
          // `|x| < 10^order`. The powers of ten are built only when the
          // exponent is in range: a value below `10^-(digits + 1)` is under
          // half the last digit and rounds to 0 at any tie rule
          // (`1e-1000000000`), and a value whose text has more than
          // `MAX_INTEGER_STRING_LENGTH` digits stays unevaluated.
          const order = e + (s < 0n ? -s : s).toString().length;
          if (s === 0n || order <= -digits - 1) n = 0n;
          else if (order > MAX_INTEGER_STRING_LENGTH) return undefined;
          else
            exact =
              e >= 0
                ? ce.number(s * 10n ** BigInt(e))
                : ce.number([s, 10n ** BigInt(-e)]);
        } else if (value.numericValue instanceof ExactNumericValue) {
          // The digits of `|x| = p·√r/q` before the point, from the bit
          // lengths, as for a float.
          const [p, q] = value.numericValue.rational;
          const r = BigInt(value.numericValue.radical);
          const bits =
            bitLength(BigInt(p) < 0n ? -BigInt(p) : BigInt(p)) -
            bitLength(BigInt(q) < 0n ? -BigInt(q) : BigInt(q)) +
            bitLength(r) / 2;
          if (bits * Math.LOG10E * Math.LN2 > MAX_INTEGER_STRING_LENGTH)
            return undefined;
        }

        // `Round(x · 10^digits)`, with the tie rule of `Round`.
        if (n === null) {
          const scaled = ce
            .function('Round', [
              ce.function('Multiply', [
                exact,
                ce.number(10n ** BigInt(digits)),
              ]),
            ])
            .evaluate();
          n = asBigint(scaled);
          if (n === null) return undefined;
        }

        const text = (n < 0n ? -n : n).toString().padStart(digits + 1, '0');
        const sign = n < 0n ? '-' : '';
        if (digits === 0) return ce.string(sign + text);
        return ce.string(
          `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`
        );
      },
    },
  },
  {
    RandomExpression: {
      description: 'Generate a random expression.',
      // Nondeterministic, like the rest of the random family: without this,
      // `isPure` — and therefore `isConstant` — is true for a generator that
      // returns something different on every call, making it a candidate for
      // common-subexpression elimination and for the `Map` lowering gate.
      // The label is `entropy`, NOT `random`: it samples the host's unseeded
      // source (the `entropy` handler of the capability registry) rather than
      // the `WithRandomSeed` frame, so it owes that frame nothing and nothing
      // promises it replays (the three-shapes taxonomy of
      // `docs/EFFECTS-MODEL.md`). `entropy` is an impurity, so `pure` is still
      // false, but `drawsRandom` is false and the frame is never pinned.
      signature: '() entropy -> expression',
      examples: ['RandomExpression()'],
      evaluate: (_ops, { engine, effects }) => {
        const entropy = effects.entropy;
        if (entropy === null) return capabilityDenied(engine, 'entropy');
        return engine.expr(randomExpression(() => entropy.random()));
      },
    },
  },

  // ---------------------------------------------------------------------------
  // Host console I/O — `Print` and `Input`. Epsil writes them `print` and
  // `input`, like every library name with a lowercase spelling; that spelling
  // is a property of the Epsil language (`src/epsil/library-names.ts`),
  // resolved before a program is boxed, and the engine has no binding for it.
  // Both carry the `console` effect label, and both reach the host only
  // through the `console` handler of the capability registry (`ce.effects`,
  // `docs/EFFECTS-MODEL.md`, "Host capabilities") — read from
  // `options.effects`, the registry this evaluation captured when it started.
  // A host replaces the handler to redirect the output or supply the input,
  // and sets it to `null` to deny console access: both operators then evaluate
  // to an `Error("capability-denied", "console")` value. The default handler
  // (`effects-registry.ts`) is the real console and the real terminal.
  // ---------------------------------------------------------------------------
  {
    Print: {
      description:
        'Print the operands to the host console, separated by spaces and ' +
        'followed by a newline. String operands print their content ' +
        '(without quotes); other expressions print their text form, with ' +
        'a symbol written as its name, without quotes, and the booleans ' +
        'and the absence markers written `true`, `false`, `nothing` and ' +
        '`missing`, also inside a collection. ' +
        'Each list or range shows at most its first 100 elements, ' +
        'followed by `...` if more remain. ' +
        'Evaluates to `Nothing`. On a host without a console, prints ' +
        'nothing. When the host denies console access, evaluates to a ' +
        '`capability-denied` error.',
      signature: '(any*) console -> nothing',
      parameters: [
        {
          description:
            'A value to print; a string prints its content, without the quotes.',
          sample: '"Hello"',
        },
      ],
      examples: ['Print("Hello", 42)'],
      evaluate: (ops, { engine: ce, effects, numericApproximation }) => {
        const console_ = effects.console;
        if (console_ === null) return capabilityDenied(ce, 'console');
        // The text form does not compute the elements of a collection that
        // has an effect: it writes the call (`Map(f, [1, 2])`). So such an
        // operand is listed first, as an argument of a function of the
        // program is.
        const walks = incompleteWalkCount();
        const values = listedHostArguments(
          ce,
          ops,
          numericApproximation === true,
          true
        );
        console_.log(values.map((x) => valueText(x, true)).join(' '));
        // The result does not depend on the elements of the operands: a text
        // form whose walk missed elements (`Take([m for m in 1..oo if h(m)], 3)`
        // with `h` that has no definition) is written as the call, and the
        // line is printed. So the evaluator must not discard the result, which
        // would leave the `Print` unevaluated. The note of a failed walk is
        // kept, because its error is the value of the operand.
        if (failedWalkErrorSince(walks) === undefined)
          takeBackIncompleteWalks(walks);
        return ce.Nothing;
      },
    },

    Input: {
      description:
        'Read one line of text from the host: the terminal in a ' +
        'command-line host, the `prompt()` dialog in a browser. The ' +
        'optional operand is a prompt string, displayed before reading. ' +
        'Evaluates to the line read, without the trailing newline; to ' +
        '`Nothing` at end-of-input (or a canceled dialog). On a host with ' +
        'no interactive input, stays unevaluated. When the host denies ' +
        'console access, evaluates to a `capability-denied` error.',
      signature: '(prompt: string?) console -> string | nothing',
      parameters: {
        prompt: {
          description: 'The text displayed before the line is read.',
          sample: '"Your name? "',
        },
      },
      examples: ['Input("Your name? ")'],
      evaluate: (ops, { engine: ce, effects }) => {
        const console_ = effects.console;
        if (console_ === null) return capabilityDenied(ce, 'console');
        const promptOp = ops[0];
        const line = console_.readLine(
          isString(promptOp) ? promptOp.string : undefined
        );
        if (line === undefined) return undefined;
        if (line === null) return ce.Nothing;
        return ce.string(line);
      },
    },
  },

  // ---------------------------------------------------------------------------
  // Opaque typed heads — registered so the names are in the standard set
  // (consumers can branch on the operator name); CE itself does not evaluate
  // them. The geometric primitive `Triangle` and the action arrow `To`
  // (`a \to b`). A host declares its own drawing operators.
  // ---------------------------------------------------------------------------
  {
    Triangle: {
      description: 'Triangle primitive — opaque typed head.',
      signature: '(any+) -> expression',
      parameters: [
        {
          description: 'A vertex of the triangle.',
          sample: 'A',
        },
      ],
      examples: ['Triangle(A, B, C)'],
    },

    // Euclidean-geometry notation, transcribed as inert heads (no evaluator);
    // consumers use the structural parse to render figures. See
    // `latex-syntax/dictionary/definitions-other.ts`.
    Angle: {
      // Return type `number`: an angle is a measure, so it composes in
      // arithmetic and comparisons (`\angle ABC + \angle APC = 180^\circ`).
      description:
        'Angle mark / measure (`\\angle ABC`, `\\varangle XYZ`, `∠ABC`) — opaque typed head; not evaluated.',
      signature: '(any+) -> number',
      parameters: [
        {
          description:
            'A point of the angle, in order; the vertex is the middle one of three.',
          sample: 'A',
        },
      ],
      examples: ['Angle(A, B, C)'],
    },
    IndexedSequence: {
      // Scripted-brace sequence notation `\{a_n\}_{n=1}^{\infty}`:
      // `IndexedSequence(term, index, lower, upper?)`. Inert for now: it is
      // held (not evaluated) and stays symbolic — the `term` operand carries
      // the index in call form (`["a_", "n"]`) so the binding survives symbol
      // fusion. Typed `-> expression` rather than `collection`: it has no
      // collection handlers yet, so claiming `collection` would be dishonest.
      // `lazy` keeps the held term from being evaluated/canonicalized.
      description:
        'Indexed sequence `\\{a_n\\}_{n=1}^{\\infty}` — inert head `IndexedSequence(term, index, lower, upper?)`; not evaluated.',
      lazy: true,
      signature: '(any, symbol, any, any?) -> expression',
      examples: ['IndexedSequence(1/n, n, 1, oo)'],
    },
    Quadrilateral: {
      description:
        'Quadrilateral mark (`\\square ABCD`) — opaque typed head; not evaluated.',
      signature: '(any+) -> expression',
      parameters: [
        {
          description: 'A vertex of the quadrilateral.',
          sample: 'A',
        },
      ],
      examples: ['Quadrilateral(A, B, C, D)'],
    },
    Perpendicular: {
      description:
        'Perpendicularity relation (`AB \\perp CD`) — opaque typed head; not evaluated.',
      signature: '(any, any) -> expression',
      parameters: [
        { description: 'A line or a segment.', sample: 'l' },
        { description: 'The other line or segment.', sample: 'm' },
      ],
      examples: ['Perpendicular(l, m)'],
    },
    Parallel: {
      description:
        'Parallelism relation (`AB \\parallel CD`) — opaque typed head; not evaluated.',
      signature: '(any, any) -> expression',
      parameters: [
        { description: 'A line or a segment.', sample: 'l' },
        { description: 'The other line or segment.', sample: 'm' },
      ],
      examples: ['Parallel(l, m)'],
    },
    Arc: {
      // Return type `number`: an arc measure composes in arithmetic
      // (`\widehat{ABC} - \widehat{ATD} = \widehat{DAC}`).
      description:
        'Arc / wide-hat accent measure (`\\widehat{ABC}`) — opaque typed head; not evaluated.',
      signature: '(any+) -> number',
      parameters: [
        { description: 'A point of the arc, in order.', sample: 'A' },
      ],
      examples: ['Arc(A, B, C)'],
    },
    OverParen: {
      description:
        'Over-paren accent (`\\overparen{BC}`) — opaque typed head; not evaluated.',
      signature: '(any+) -> expression',
      examples: ['OverParen(B, C)'],
    },
    Prescript: {
      description:
        'Scripts on the left of a base (`{}_{n}C_k`, `{}^{14}_{6}C`) — opaque typed head; not evaluated.',
      // A base with scripts on its left denotes an entity of the kind of the
      // base, as `Prime` does: `{}_nC_k` on a number is a number.
      signature: '(T, any, any) -> T where T',
      parameters: [
        { description: 'The base.', sample: 'C' },
        {
          description: 'The script on the lower left, or `Nothing`.',
          sample: '6',
        },
        {
          description: 'The script on the upper left, or `Nothing`.',
          sample: '14',
        },
      ],
      examples: ['Prescript(C, 6, 14)', 'Prescript(x, p, Nothing)'],
    },
    To: {
      description: 'Action arrow / mapping (`a \\to b`) — opaque typed head.',
      signature: '(any, any) -> nothing',
      parameters: [
        { description: 'The left side of the arrow.', sample: 'x' },
        { description: 'The right side of the arrow.', sample: '3' },
      ],
      examples: ['ReplaceAll(x^2 + x, To(x, 3))'],
    },
    Colon: {
      description: 'Type annotation (`a : b`) — opaque typed head.',
      signature: '(any, any) -> expression',
    },
    Prime: {
      description:
        "Derivative or prime notation (`f'`, `f^{(n)}`) — opaque typed head until a derivative library handler runs.",
      // A primed entity denotes something of the same kind as its base:
      // `a'` on a number-valued symbol is another value (so `\sin a'`
      // type-checks), `f'` on a function is a function. Mirror the type.
      signature: '(T, integer?) -> T where T',
      parameters: [
        {
          description: 'The primed expression, often a function.',
          sample: 'f',
        },
        {
          description: 'The order of the derivative; by default, 1.',
          sample: '2',
        },
      ],
      examples: ['Prime(f)'],
    },
  },
];

registerSymbolicServices(CORE_LIBRARY, {
  Simplify: 'transform',
  Solve: 'equation',
});
registerResultStorage(CORE_LIBRARY, {
  IsMissing: 'boolean',
  IsError: 'boolean',
  StringRepeat: 'string',
  StringReplace: 'string',
  IntegerString: 'string',
  StringSplit: 'list<string>',
});

// Total for proven string operands and flat lists of strings. The scalar
// case mappings require no broadcasting on this restricted domain.
registerValueFamily(CORE_LIBRARY, {
  Trim: [
    { args: ['  café  '], expected: 'café' },
    { args: ['👩‍🔬a👩‍🔬', '👩‍🔬'], expected: 'a' },
  ],
  TrimStart: [
    { args: ['  café  '], expected: 'café  ' },
    { args: ['--a--', '-'], expected: 'a--' },
  ],
  TrimEnd: [
    { args: ['  café  '], expected: '  café' },
    { args: ['--a--', '-'], expected: '--a' },
  ],
  ToUpperCase: [{ args: ['straße'], expected: 'STRASSE' }],
  ToLowerCase: [{ args: ['ΟΣ'], expected: 'ος' }],
  CaseFold: [{ args: ['ΟΣ'], expected: 'οσ' }],
  StringJoin: [
    { args: [['a', 'b']], expected: 'ab' },
    { args: [['a', 'b'], '-'], expected: 'a-b' },
  ],
});

/**
 * Make the exact number literals in a result of `N` inexact.
 *
 * `N` asks for a numeric approximation, thus a number that it returns is a
 * float, also when the value is an integer: `N(2)` is the float `2.0`, not
 * the exact integer `2`. Thus exact arithmetic does not use the value as
 * exact later: `N(2)/3` is `0.666…`, not `2/3`. Only the evaluate handler of
 * the `N` operator calls this function: the `.N()` method of a number literal
 * keeps an integer exact (`ce.box(6).N()` is the exact `6`).
 *
 * The elements of a `List` or `Tuple` result are made inexact in the same
 * way, also in nested lists and tuples.
 *
 * These results stay as they are:
 * - An infinity: it is an exact value and it has no different float form.
 * - A symbolic result, such as `x + 1`: the exact constants in it stay exact.
 *   (A float constant in a symbolic result, such as `x + 1.0`, is a larger
 *   change to canonicalization and arithmetic.)
 * - Any other result, such as a string or a boolean.
 *
 * A lazy indexed collection (`Range(1, 4)`, a lazy `Map`) is not walked: its
 * elements are computed when they are read, and the collection can be
 * infinite. The result is a lazy collection whose elements are computed by
 * `N` (`N(_1)`, or `N(_1, digits)` when `digits` is given) when they are
 * read (`lazyInexactElements()`): `N(Range(1, 4))/3` is
 * `[0.333…, 0.666…, 1.0, 1.333…]`, not a list of exact thirds. The body is
 * the `N` operator, not the internal marker `NumericApproximation` of the
 * `.N()` method, because the marker keeps an integer exact. `digits` is a
 * number of significant digits, or a goal `(p, a)` (`evaluateToGoal()`). A
 * lazy collection that is not indexed (a lazy set) is returned as it is.
 *
 * When `source` is given, it is the operand of `N` whose numeric value is
 * `value`. When `source` is a lazy indexed collection, the elements are
 * read from `source`, not from `value`: the elements of `source` are
 * computed with the precision of each read, also the constants in the
 * function of a lazy `Map` (`Map(x ↦ x·Sin(1.5), …)`), which `value` has as
 * floats of the first working precision of `N(x, (p, a))`.
 *
 * The float follows the working precision of the engine when this function
 * is called: a big decimal above machine precision, else a machine float.
 */
function inexactResult(
  ce: ComputeEngine,
  value: Expression,
  digits?: number | Expression,
  source?: Expression
): Expression {
  if (isNumber(value)) {
    if (!value.isExact || value.isFinite !== true)
      return withoutExactRead(value);
    const re = value.bignumRe ?? value.re;
    const im = value.im;
    return ce.number(
      ce._inexactNumericValue(im === 0 ? re : { re: value.re, im })
    );
  }
  if (isFunction(value, 'List') || isFunction(value, 'Tuple')) {
    // The operand that matches each element, when the operand is a list or
    // a tuple of the same length.
    const sources =
      source !== undefined &&
      isFunction(source) &&
      source.operator === value.operator &&
      source.nops === value.nops
        ? source.ops
        : undefined;
    let changed = false;
    const ops = value.ops.map((op, i) => {
      const result = inexactResult(ce, op, digits, sources?.[i]);
      if (result !== op) changed = true;
      return result;
    });
    return changed
      ? ce.function(value.operator, ops)
      : withoutExactNumericTuple(withoutExactElements(value));
  }
  if (isFunction(value, 'Set')) return withoutExactElements(value);
  if (value.isLazyCollection && value.isIndexedCollection)
    return lazyInexactElements(
      ce,
      source?.isLazyCollection && source.isIndexedCollection ? source : value,
      // A count that a walk with an effect reads is not read here: the
      // elements are then given by one walk, not by position.
      impureCountIsReadByWalk(value) ? undefined : smallCount(value),
      digits
    );
  return value;
}

/** The literal `value`, a value of `N`, without the exact elements that are
 * recorded for a function that reads it in one evaluation
 * (`recordExactElements()`): the elements of a value of `N` are floats. */
function withoutExactElements(
  value: Expression & FunctionInterface
): Expression {
  return withExactElements(value) === value
    ? value
    : value.engine.function(value.operator, value.ops);
}

/**
 * The lazy collection of the elements of the lazy indexed collection `xs`,
 * each one computed by `N`: `Map(i ↦ N(e(i), digits), Range(1, n))`,
 * where `n` is `count`, the number of elements of `xs` (`+∞` for an
 * infinite collection), and `e(i)` is the element at `i` (`elementOf()`).
 *
 * `e(i)` is an operand of `N`, which is lazy: thus `N` computes the
 * element, with its own precision. The function of a lazy `Map`, and the
 * elements of any other lazy collection (`Reverse(Map(f, ys))`), are
 * computed with the digits of `N`, also when `N(x, p)` raised the precision
 * for `p` and restored it before the element is read. Each element is read
 * by its index, and `At` reads one element of a `Map` or of a `Range`
 * without the elements before it.
 *
 * When `xs` is a `Map` (also of `Map`s) whose sources are ranges with exact
 * bounds or lists of number literals, the elements of the sources do not
 * depend on the precision. The result is then `Map(_1 ↦ N(f(_1), digits),
 * ys)` for `xs = Map(f, ys)`: the sources are read directly, which is
 * faster than `At`.
 *
 * The parts of `xs` are put in the result as they are. They are not changed
 * to MathJSON and boxed again: the function of a `Map` can read a variable
 * of another scope (`Block(c := 5, Map(x ↦ x/c, …))`), and a function that
 * is boxed again in the current scope does not read that variable.
 *
 * When `count` is not known, the result is `Map(_1 ↦ N(_1, digits), xs)`:
 * the elements are computed with the precision in force when they are
 * read, and `N` rounds them.
 */
function lazyInexactElements(
  ce: ComputeEngine,
  xs: Expression,
  count: number | undefined,
  digits: number | Expression | undefined
): Expression {
  xs = withExactElements(xs);
  const goal =
    digits === undefined
      ? []
      : [typeof digits === 'number' ? ce.number(digits) : digits];
  // The parameters of the function are not symbols of `xs`, so that the
  // function does not bind a symbol that `xs` reads.
  const symbols = new Set(xs.symbols);
  let k = 0;
  const newParam = (): Expression => {
    do k += 1;
    while (symbols.has(`_${k}`));
    return ce.symbol(`_${k}`, { canonical: false });
  };
  // The body is not canonical: `ce.function('Function', …)` canonicalizes
  // it in the scope of the function, where the parameters are bound. The
  // parts of `xs` are canonical, and they are kept as they are.
  const map = (
    element: Expression,
    params: Expression[],
    sources: Expression[]
  ): Expression =>
    ce.function('Map', [
      ce.function('Function', [
        ce._fn('N', [element, ...goal], { canonical: false }),
        ...params,
      ]),
      ...sources,
    ]);

  if (count === undefined) {
    const param = newParam();
    return map(param, [param], [xs]);
  }

  const sources: Expression[] = [];
  if (sourcesOf(xs, sources).every(isFixedSource)) {
    const params: Expression[] = [];
    const element = elementOf(ce, xs, () => {
      const param = newParam();
      params.push(param);
      return param;
    });
    return map(element, params, sources);
  }

  const index = newParam();
  const element = elementOf(ce, xs, (ys) =>
    ce._fn('At', [ys, index], { canonical: false })
  );
  return map(
    element,
    [index],
    [
      ce.function('Range', [
        ce.One,
        count === Infinity ? ce.PositiveInfinity : ce.number(count),
      ]),
    ]
  );
}

/**
 * The element of the lazy indexed collection `xs`, as an expression that is
 * not canonical. When `xs` is `Map(f, ys₁, …, ysₖ)`, the element is
 * `Apply(f, e₁, …, eₖ)`, where `eᵢ` is the element of `ysᵢ` (also a `Map`).
 * The element of any other collection `ys` (a source) is `source(ys)`.
 *
 * The function `f` is applied in the body of `N`, and not read through
 * `At(Map(f, ys), i)`: the `.N()` method of a lazy `Map` makes its function
 * again from MathJSON, and a function made again does not read the
 * variables of the scope of `f`.
 *
 * A parameter type that inference wrote (`isInferredTypedParameter()`) is
 * the type of the exact elements of the source (`rational` for
 * `Map(x ↦ x/2, [1/2, 1/3])`), and `N` applies `f` to a float. So that type
 * is removed from `f`, or, when the body of `f` is impure (it can assign the
 * parameter), replaced by the type of the float
 * (`withApproximatedInferredParams()`, `collection-utils.ts`). The body of
 * `f` is kept as it is, with its scope.
 */
function elementOf(
  ce: ComputeEngine,
  xs: Expression,
  source: (ys: Expression) => Expression
): Expression {
  if (isFunction(xs, 'Map') && xs.nops >= 2) {
    const fn = xs.op1;
    if (isSymbol(fn) || isFunction(fn, 'Function')) {
      const applied = withApproximatedInferredParams(ce, fn);
      return ce._fn(
        'Apply',
        [applied, ...xs.ops.slice(1).map((ys) => elementOf(ce, ys, source))],
        { canonical: false }
      );
    }
  }
  return source(xs);
}

/** Add to `sources` the sources of `xs` (see `elementOf()`), in the order of
 * `elementOf()`, and return `sources`. */
function sourcesOf(xs: Expression, sources: Expression[]): Expression[] {
  if (isFunction(xs, 'Map') && xs.nops >= 2) {
    const fn = xs.op1;
    if (isSymbol(fn) || isFunction(fn, 'Function')) {
      for (const ys of xs.ops.slice(1)) sourcesOf(ys, sources);
      return sources;
    }
  }
  sources.push(xs);
  return sources;
}

/** True when the elements of the collection `xs` do not depend on the
 * precision: a `Range` with exact bounds, or a `List` of number literals. */
function isFixedSource(xs: Expression): boolean {
  if (isFunction(xs, 'Range'))
    return xs.ops.every((op) => isNumber(op) && op.isExact);
  return isFunction(xs, 'List') && xs.ops.every((op) => isNumber(op));
}

/** A function that calls `fn` the first time only, and then gives the
 * value of that call. */
function once<T>(fn: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = fn();
      done = true;
    }
    return value;
  };
}

/**
 * The number of significant digits of the number literal `value`: the
 * larger number of the two parts of a complex value, without the trailing
 * zeros of the significand.
 */
function significantDigits(value: Expression): number {
  const ce = value.engine;
  const count = (v: BigNum): number => {
    if (v.isZero()) return 0;
    const significand = v.significand < 0n ? -v.significand : v.significand;
    return significand.toString().replace(/0+$/, '').length;
  };
  return Math.max(
    count(value.bignumRe ?? ce.bignum(value.re)),
    count(value.bignumIm ?? ce.bignum(value.im))
  );
}

/** True when the number literals `a` and `b` have the same value: the same
 * big decimal real part and the same big decimal imaginary part. */
function sameParts(a: Expression, b: Expression): boolean {
  const ce = a.engine;
  return (
    (a.bignumRe ?? ce.bignum(a.re)).eq(b.bignumRe ?? ce.bignum(b.re)) &&
    (a.bignumIm ?? ce.bignum(a.im)).eq(b.bignumIm ?? ce.bignum(b.im))
  );
}

/**
 * A new float with the value of the number literal `value`, displayed with
 * at least `digits` significant digits (`setDisplayDigits()`). The float is
 * always a new value: a value is immutable, and the digits of a shared
 * value would change the display of every expression that holds it. Call it
 * at a precision above machine precision, so that the float is a big
 * decimal (a machine float has no display digits).
 */
function withDisplayDigits(value: Expression, digits: number): Expression {
  const ce = value.engine;
  const re = value.bignumRe ?? ce.bignum(value.re);
  const im = value.bignumIm ?? ce.bignum(value.im);
  const result = ce._inexactNumericValue(im.isZero() ? re : { re, im });
  setDisplayDigits(result, digits);
  return ce.number(result);
}

/**
 * The value of `N(x, p)` (`value`, rounded to `p = digits` digits), with the
 * floats that `N` computed displayed with their `p` digits
 * (`withDisplayDigits()`). `p` is more than `precision`, the precision of
 * the engine. The function walks into lists, tuples and symbolic results
 * (`x + 3.14159…`), but not into a function literal, a `Hold`, or an
 * operator that binds a variable (`Sum`). A float in a symbolic result is
 * rounded to `p` digits.
 *
 * A float that does not depend on the precision is not given display
 * digits: its digits past the precision of the engine are not correct
 * digits of the value. This is a float of the operand (`N(x + 0.1, 50)`), a
 * stored float that was computed at a lower precision, or the value of a
 * kernel that computes with machine floats. Such a float is found when the
 * float of `reference` (the value of `x` at the precision of the engine) at
 * the same place has the same value after the same rounding. But the float
 * is given display digits when the exact value of `x` (`exact`, at the same
 * place) is an exact number: an exact value with a short decimal form
 * (`2^−80`) also has the same value at two precisions. The float of a
 * nested `N(y, q)` keeps its `q` display digits (at most `p`): it has the
 * same value at two precisions, and `q` correct digits.
 *
 * `reference` and `exact` are computed only when a float has more than
 * `precision` digits: a float with fewer digits is displayed with all its
 * digits. `reference` receives the number of significant digits of the
 * float, and it can return `undefined` when a float with that number of
 * digits does not need the comparison: the float is then displayed with
 * `digits` digits.
 */
function showComputedDigits(
  value: Expression,
  digits: number,
  precision: number,
  reference: (shown: number) => Expression | undefined,
  exact: (shown: number) => Expression | undefined
): Expression {
  const ce = value.engine;
  if (isNumber(value)) {
    if (value.isExact || value.isFinite !== true) return value;
    const rounded = roundToSignificantDigits(value, digits);
    if (!isNumber(rounded)) return value;
    const shown = significantDigits(rounded);
    if (shown <= precision) return sameParts(rounded, value) ? value : rounded;
    const ref = reference(shown);
    if (
      ref !== undefined &&
      isNumber(ref) &&
      ref.isFinite === true &&
      sameParts(rounded, roundToSignificantDigits(ref, digits))
    ) {
      // The float of a nested `N(y, q)` has the same value at each
      // precision, and it has `q` correct digits: its display digits.
      const v = ref.numericValue;
      const known = typeof v === 'number' ? undefined : displayDigits(v);
      if (known !== undefined && known > precision)
        return withDisplayDigits(rounded, Math.min(known, digits));
      const e = exact(shown);
      if (e === undefined || !isNumber(e) || !e.isExact) return rounded;
    }
    return withDisplayDigits(rounded, digits);
  }
  if (!isFunction(value) || isRoundingBoundary(value)) return value;
  // The operand of `reference` or of `exact` at the same place, when it has
  // the same operator and the same number of operands as `value`.
  const at =
    (whole: (shown: number) => Expression | undefined, i: number) =>
    (shown: number): Expression | undefined => {
      const r = whole(shown);
      return r !== undefined &&
        isFunction(r) &&
        r.operator === value.operator &&
        r.nops === value.nops
        ? r.ops[i]
        : undefined;
    };
  let changed = false;
  const ops = value.ops.map((op, i) => {
    const result = showComputedDigits(
      op,
      digits,
      precision,
      at(reference, i),
      at(exact, i)
    );
    if (result !== op) changed = true;
    return result;
  });
  if (!changed) return value;
  const operator = value.operator;
  return operator === 'List' || operator === 'Tuple'
    ? ce.function(operator, ops)
    : ce._fn(operator, ops);
}

/**
 * `value` with each float that has no display digits above the precision
 * of the engine made again as a float of the engine: a machine float at
 * machine precision. A float computed at a precision raised by
 * `_withTransientPrecision()` is a big decimal, also when it has no more
 * digits than the precision of the engine. The function walks into lists,
 * tuples and symbolic results (`x + 3.14159…`), as `showComputedDigits()`
 * does. Call it after the precision is restored.
 */
function followEnginePrecision(
  ce: ComputeEngine,
  value: Expression
): Expression {
  if (ce.precision > MACHINE_PRECISION) return value;
  if (isNumber(value)) {
    if (value.isExact || value.isFinite !== true) return value;
    if (value.bignumRe === undefined && value.bignumIm === undefined)
      return value;
    const v = value.numericValue;
    if (typeof v !== 'number' && (displayDigits(v) ?? 0) > ce.precision)
      return value;
    // A big decimal outside the range of a machine float is kept: as a
    // machine float, it is an infinity (`e^1000`, whose `re` is `Infinity`)
    // or `0` (`e^−1000`, whose `re` is `0`).
    const outOfRange = (part: number, big: BigNum | undefined): boolean =>
      !Number.isFinite(part) ||
      (part === 0 && big !== undefined && !big.isZero());
    if (
      outOfRange(value.re, value.bignumRe) ||
      outOfRange(value.im, value.bignumIm)
    )
      return value;
    return ce.number(
      ce._inexactNumericValue(
        value.im === 0 ? value.re : { re: value.re, im: value.im }
      )
    );
  }
  if (!isFunction(value) || isRoundingBoundary(value)) return value;
  let changed = false;
  const ops = value.ops.map((op) => {
    const result = followEnginePrecision(ce, op);
    if (result !== op) changed = true;
    return result;
  });
  if (!changed) return value;
  const operator = value.operator;
  return operator === 'List' || operator === 'Tuple'
    ? ce.function(operator, ops)
    : ce._fn(operator, ops);
}

/**
 * True when the floats in `value` are not changed by `N`: `value` is a
 * function literal, a `Hold`, an operator that binds a variable (`Sum`), or
 * a lazy collection. The floats of a function body or of a held expression
 * are computed when the function is applied or when the expression is
 * released, and the elements of a lazy collection when they are read.
 */
function isRoundingBoundary(value: Expression): boolean {
  return (
    value.operator === 'Function' ||
    value.operator === 'Hold' ||
    value.operatorDefinition?.scoped === true ||
    (value.isLazyCollection === true &&
      value.operator !== 'List' &&
      value.operator !== 'Tuple')
  );
}

/** The largest number of significant digits of a machine float. */
const MACHINE_FLOAT_DIGITS = 17;

/**
 * True when `expr` can read a float that was computed before the
 * evaluation, and that thus does not depend on the precision of the
 * evaluation: a float literal, a symbol that is not a symbol of the
 * library and that has a value, or a function that is not a function of
 * the library (its body can contain a float literal).
 */
function mayReadFixedFloat(expr: Expression): boolean {
  const ce = expr.engine;
  const library = ce.contextStack[0]?.lexicalScope;
  const isUserName = (name: string): boolean => {
    const def = ce.lookupDefinition(name);
    return def !== undefined && library?.bindings.get(name) !== def;
  };
  const visit = (e: Expression): boolean => {
    if (isNumber(e)) return !e.isExact;
    if (isSymbol(e))
      return (
        isUserName(e.symbol) &&
        (e.value !== undefined || e.operatorDefinition !== undefined)
      );
    if (!isFunction(e)) return false;
    if (isUserName(e.operator)) return true;
    return e.ops.some(visit);
  };
  return visit(expr);
}

/**
 * Round a numeric result to `p` significant digits at the *value* level, so
 * the returned number genuinely carries `p` digits (independent of whatever
 * precision a downstream consumer serializes at). Used by `N(expr, p)` when
 * the requested precision is at or below the engine's working precision.
 *
 * Each element of a `List` or `Tuple` result is rounded in the same way, also
 * in nested lists and tuples: `N([1/3, Pi], 4)` is `[0.3333, 3.142]`. Each
 * float of a symbolic result is rounded too: `N(x + Pi, 5)` is
 * `x + 3.1416`. An exact number in a symbolic result stays exact. The
 * function does not walk into a function literal, a `Hold`, an operator
 * that binds a variable, or a lazy collection (`isRoundingBoundary()`).
 * Other results (strings, booleans) are returned unchanged.
 */
function roundToSignificantDigits(value: Expression, p: number): Expression {
  const ce = value.engine;
  if (isFunction(value, 'List') || isFunction(value, 'Tuple')) {
    let changed = false;
    const ops = value.ops.map((op) => {
      const result = roundToSignificantDigits(op, p);
      if (result !== op) changed = true;
      return result;
    });
    return changed ? ce.function(value.operator, ops) : value;
  }
  // The floats of a function are rounded, and the function is kept. This is
  // also true for a function that has a numeric value, such as
  // `Measurement(v, δ)`, whose `re` is `v`: its value is rounded and it
  // keeps its uncertainty.
  if (isFunction(value)) {
    if (isRoundingBoundary(value)) return value;
    let changed = false;
    const ops = value.ops.map((op) => {
      if (isNumber(op) && op.isExact) return op;
      const result = roundToSignificantDigits(op, p);
      // A float with no more than `p` digits is kept as it is: a machine
      // float stays a machine float.
      if (isNumber(op) && isNumber(result) && sameParts(op, result)) return op;
      if (result !== op) changed = true;
      return result;
    });
    return changed ? ce._fn(value.operator, ops) : value;
  }
  const re = value.re;
  const im = value.im;
  // Only round concrete finite numbers; leave symbolic results / non-numbers
  // (where `re`/`im` are `NaN`) and infinities unchanged. A number literal is
  // finite when its big decimal parts are: a part can overflow a machine
  // float (`1.2e400`, whose `re` is `Infinity`) or underflow it (`1.2e-400`,
  // whose `re` is `0`).
  if (
    isNumber(value)
      ? value.isFinite !== true
      : !Number.isFinite(re) || !Number.isFinite(im)
  )
    return value;

  // `ce.bignum(re)` covers the machine-float case where there is no
  // `bignumRe`.
  const bigRe = value.bignumRe ?? ce.bignum(re);
  const bigIm = value.bignumIm ?? ce.bignum(im);

  // Complex: round each part as a big decimal. A part rounded as a machine
  // float had at most 17 correct digits, also with `p` above that.
  if (!bigIm.isZero()) {
    // The rounded value is a float, even when both its parts are integers
    return ce.number(
      ce._inexactNumericValue({
        re: bigRe.toPrecision(p),
        im: bigIm.toPrecision(p),
      })
    );
  }

  // Real: round the bignum to `p` significant digits (preserving large `p`).
  return boxBignumResult(ce, bigRe.toPrecision(p));
}

/**
 * The number of digits that `N(x, p)` adds to `p` for its working
 * precision: 5, or a tenth of `p` for a large `p`. The error of a numeric
 * evaluation is a few units in the last digit of its precision, and it
 * grows with the number of operations, which tends to grow with the
 * precision (more terms in a series).
 */
function guardDigits(p: number): number {
  return Math.max(5, Math.ceil(p / 10));
}

/**
 * The goals of `N(x, (p, a))`: the precision goal `p` (a number of
 * significant digits) and the accuracy goal `a` (a number of digits after
 * the decimal point). Either one can be `Infinity`, which means that there
 * is no goal of that kind, but not both.
 */
type NumericGoal = { precision: number; accuracy: number };

/**
 * The goals that the tuple `request` (the second operand of `N`, evaluated)
 * gives, or `undefined` when it is not a valid goal: a tuple of two real
 * numbers, a precision goal that is `+∞` or a number ≥ 1, an accuracy goal
 * that is `+∞` or a finite number, not both `+∞`. A negative accuracy goal
 * is valid: `a = −2` asks for an error below `100`. A precision goal is
 * truncated to an integer, as the precision of `N(x, p)` is. An accuracy
 * goal is rounded up to an integer, so that the error is below `10^−a`.
 */
function numericGoal(request: Expression): NumericGoal | undefined {
  if (!isFunction(request) || request.nops !== 2) return undefined;
  const [p, a] = request.ops;
  if (!isNumber(p) || !isNumber(a) || p.im !== 0 || a.im !== 0)
    return undefined;
  const precision = p.re;
  const accuracy = a.re;
  if (precision !== Infinity && !(Number.isFinite(precision) && precision >= 1))
    return undefined;
  if (accuracy !== Infinity && !Number.isFinite(accuracy)) return undefined;
  if (precision === Infinity && accuracy === Infinity) return undefined;
  return {
    precision: precision === Infinity ? Infinity : Math.trunc(precision),
    accuracy: accuracy === Infinity ? Infinity : Math.ceil(accuracy),
  };
}

/** The largest working precision of `evaluateToGoal()`, in digits. Past it,
 * `N(x, (p, a))` stays unevaluated. It is the largest precision of
 * `N(x, p)`, and the largest precision at which the trigonometric functions
 * are accurate. */
const GOAL_MAX_PRECISION = 1000;

/** `evaluateToGoal()` takes a number as the rounding noise of `0` when its
 * magnitude is below `10^−(d − ZERO_NOISE_MARGIN)` at the working precision
 * `d`... */
const ZERO_NOISE_MARGIN = 10;

/** ...for this number of successive working precisions. */
const ZERO_NOISE_COUNT = 3;

/** The digits that `evaluateToGoal()` adds to the goal for its first
 * working precision. */
const GOAL_GUARD_DIGITS = 10;

/**
 * The value of `N(x, (p, a))`: a numeric value of `x` with `p` correct
 * significant digits or with an absolute error below `10^−a`, whichever
 * comes first, or `undefined` (the call stays unevaluated) when the
 * working precision would have to be more than `GOAL_MAX_PRECISION` digits.
 *
 * This is the reading of Mathematica's `N[x, {p, a}]`, which "attempts to
 * give a result with precision at most p and accuracy at most a": the
 * evaluation stops when one of the two goals is met, and the result has the
 * smaller number of digits that the two goals give. `N[x, {Infinity, a}]`
 * thus asks for an absolute error below `10^−a`, however many significant
 * digits that takes.
 *
 * The method: `x` is evaluated at a working precision, which is then
 * doubled, until two successive values agree to within the goal with two
 * more digits: `10^−(a+2)` absolute, or `10^−(p+2)` relative to the
 * magnitude of the value. The agreement of two values is an estimate of the
 * error, not a bound: two values with the same wrong digits pass the test.
 * The last value is then rounded to `min(p, a + ⌊log10 |v|⌋ + 1)`
 * significant digits, for each part of a complex value. The last value has
 * guard digits for this rounding (see `guardDigits()`): it was computed at
 * twice the precision of the value before it, which already agreed with it
 * to two digits more than the goal. When the error of an evaluation goes
 * down with the precision, the last value thus has about twice as many
 * correct digits as the goal, less the digits lost to cancellation. A part whose
 * magnitude is below `10^−a` has no digit to keep, and it is `0`: with an
 * accuracy goal, `N(Sin(Pi), (PositiveInfinity, 20))` is `0`.
 *
 * This estimate is not valid for a value that does not change with the
 * working precision: a stored float that was computed at a lower
 * precision, or the value of a kernel that computes with machine floats
 * (`Sum(1/(k^2+1), k=1..∞)`). Two such values have the same digits at two
 * precisions, also the digits that are not correct. Thus, when a number
 * with at least `MACHINE_PRECISION` significant digits has the same value
 * at two successive working precisions, the goal keeps more digits than
 * the number has (at most the precision of the engine: see
 * `isPrecisionIndependent()`), and the exact value of `x` at the same place
 * (`x.evaluate()`) is not an exact number, the goal is not met, and the
 * call stays unevaluated (`isPrecisionIndependent()`). When the goal keeps
 * no more digits than the number has, the number is rounded to the goal:
 * `N(2y, [PositiveInfinity, 5])` for a machine float `y`. A number
 * with fewer digits is exact to its digits: `0.1`, or `1.25` for
 * `Cosh(Ln(2))`. An exact value with a short decimal form, such as `1/2`,
 * also has the same value at two precisions: it is not caught, because
 * its exact value is an exact number.
 *
 * A value that is `0` has approximations that are rounding errors: their
 * magnitude goes down with the working precision `d`, at about `10^−d`, and
 * two of them never agree relative to their magnitude. When a number is
 * below `10^−(d − ZERO_NOISE_MARGIN)` at `ZERO_NOISE_COUNT` successive
 * working precisions, and there is only a precision goal (a relative goal
 * cannot be met by `0`), the call stays unevaluated. With an accuracy goal,
 * the values agree to within `10^−(a+2)` when they are below it, and the
 * result is `0`. A float that is exactly `0` does not meet any goal, also
 * an accuracy goal, unless the exact value of `x` at the same place is the
 * number `0` (`hasInexactZero()`): the terms of a value can cancel at a
 * working precision (`e^(10^−100) − 1` is `0` below about 100 digits, and
 * `10^100·(e^(10^−100) − 1)`, which is about `1`, is then also `0`), and
 * the working precision is raised. The digits that a cancellation loses
 * are not known: when the float is still `0` at `GOAL_MAX_PRECISION`
 * digits, the call stays unevaluated.
 *
 * The first working precision is `min(p, a)` plus `GOAL_GUARD_DIGITS`.
 * When it is `GOAL_MAX_PRECISION` or more, the first value is computed at
 * half of `GOAL_MAX_PRECISION`, so that there are two values to compare.
 *
 * An impure operand (`Random()`) is evaluated one time only, at the first
 * working precision: a second evaluation gives another value. That value is
 * rounded to the goal, as `N(x, p)` does, with no estimate of its error.
 * Its exact value is not computed. An operand is impure also when a value
 * or a function body that it reads is impure (`isTransitivelyPure()`): a
 * symbol `r` whose value is the call `Random()`.
 *
 * Each evaluation is at a precision set with `_withTransientPrecision()`,
 * which restores the precision of the engine after it, also when the
 * evaluation throws. The result is displayed with its digits
 * (`roundToGoal()`). A number with no more digits than the precision of the
 * engine is a float of the kind that the engine makes
 * (`followEnginePrecision()`).
 *
 * Each number in a list or a tuple result has its own number of digits. In
 * a symbolic result, each float is compared with the float at the same
 * place in the previous value, and it is rounded to the goal:
 * `N(x + Pi, [PositiveInfinity, 5])` is `x + 3.14159`. An exact number of a
 * symbolic result stays exact. The two values must have the same structure
 * (`valuesAgree()`): when they never have it, the call stays unevaluated,
 * and no float is returned without a comparison. A result with no float
 * (`x`) is returned after one evaluation. A lazy collection result is a
 * lazy collection whose elements are computed by `N(_, (p, a))`
 * (`inexactResult()`): each element is computed to the goal when it is
 * read.
 *
 * `request` is the goal (the second operand of the call, evaluated), for the
 * body of that `Map`.
 */
function evaluateToGoal(
  x: Expression,
  goal: NumericGoal,
  request: Expression
): Expression | undefined {
  const ce = x.engine;
  const { run, first } = startGoalRun(x, goal, request);
  let digits = first;
  const enclosingRequest = ce._requestedPrecision;
  try {
    while (true) {
      // The handlers that run inside the evaluation receive the working
      // precision as `options.precision`.
      ce._requestedPrecision = digits;
      const result = ce._withTransientPrecision(digits, () =>
        goalStep(run, x.N(), digits)
      );
      if (result === null) return undefined;
      if (result !== undefined) return followEnginePrecision(ce, result);
      const next = nextGoalDigits(digits);
      if (next === undefined) return undefined;
      digits = next;
    }
  } finally {
    ce._requestedPrecision = enclosingRequest;
  }
}

/**
 * The asynchronous twin of `evaluateToGoal()`: the value at each working
 * precision is awaited (`numericAt`, inside the precision window
 * `windowFor(digits, digits)`), so that a long operand yields and honours
 * the abort signal, and the comparison of the values runs in a synchronous
 * slice inside the same window (`slice`). The comparison itself is
 * `goalStep()`, the same as on the synchronous route. The exact value that
 * a step can read is awaited too (`exactAt`), before the step, when the
 * value shows that the step will read it (`goalStepNeedsExact()`).
 *
 * Each numeric evaluation uses the original operand. Pure asynchronous
 * applications must run again when the working precision changes, and all
 * operands must retain their normal evaluation order.
 */
async function evaluateToGoalAsync(
  x: Expression,
  goal: NumericGoal,
  request: Expression,
  numericAt: (
    source: Expression,
    window: PrecisionWindow | undefined
  ) => Promise<Expression>,
  exactAt: (source: Expression, window: PrecisionWindow) => Promise<Expression>,
  slice: <T>(fn: () => T, window?: PrecisionWindow) => T,
  windowFor: (requested: number, working: number) => PrecisionWindow
): Promise<Expression | undefined> {
  const ce = x.engine;
  const { run, first } = slice(() => startGoalRun(x, goal, request));
  let exactValue: Expression | undefined = undefined;
  let digits = first;
  while (true) {
    const working = digits;
    const window = windowFor(working, working);
    const value = await numericAt(x, window);
    if (
      exactValue === undefined &&
      slice(() => goalStepNeedsExact(run, value), window)
    ) {
      exactValue = await exactAt(x, window);
      const awaited = exactValue;
      run.exact = () => awaited;
    }
    const result = slice(() => goalStep(run, value, working), window);
    if (result === null) return undefined;
    if (result !== undefined)
      return slice(() => followEnginePrecision(ce, result));
    const next = nextGoalDigits(digits);
    if (next === undefined) return undefined;
    digits = next;
  }
}

/**
 * The state of one run of `evaluateToGoal()` or `evaluateToGoalAsync()`:
 * what `goalStep()` compares the value of each working precision with.
 */
type GoalRun = {
  x: Expression;
  goal: NumericGoal;
  request: Expression;
  /** `isPure` of `x` does not read the stored value of a symbol: `r` is pure
   * also when its value is `Random()`, and each evaluation of `r` then
   * draws again. Thus the values and the function bodies that `x` reads are
   * checked too (`isTransitivelyPure()`). */
  pure: boolean;
  enginePrecision: number;
  /** The value at the previous working precision. */
  previous: Expression | undefined;
  /** The number of successive values that are the rounding noise of `0`. */
  zeroNoise: number;
  /** The exact value of `x`, computed once, on demand. On the synchronous
   * route a synchronous evaluation; on the asynchronous route the value
   * awaited before the step that needs it (`goalStepNeedsExact()`). */
  exact: () => Expression | undefined;
};

/** The state of a new run, and its first working precision. */
function startGoalRun(
  x: Expression,
  goal: NumericGoal,
  request: Expression
): { run: GoalRun; first: number } {
  const ce = x.engine;
  const pure = isTransitivelyPure(x);
  // The working precision is above machine precision: at machine precision,
  // a value is computed with machine floats, which overflow to an infinity
  // (`e^1000`) or underflow to `0` (`e^−1000`), and an infinity is an exact
  // value that needs no second evaluation.
  let first = Math.min(
    GOAL_MAX_PRECISION,
    Math.max(
      ce.precision,
      MACHINE_PRECISION + 1,
      Math.min(goal.precision, goal.accuracy) + GOAL_GUARD_DIGITS
    )
  );
  // Two values are compared: when the first working precision is the
  // largest one, the first value is computed at half of it. An impure
  // operand is evaluated one time only, at the first working precision.
  if (pure && first >= GOAL_MAX_PRECISION) first = GOAL_MAX_PRECISION / 2;
  return {
    run: {
      x,
      goal,
      request,
      pure,
      enginePrecision: ce.precision,
      previous: undefined,
      zeroNoise: 0,
      exact: once(() => x.evaluate()),
    },
    first,
  };
}

/** The working precision after `digits`, or `undefined` at the largest one. */
function nextGoalDigits(digits: number): number | undefined {
  if (digits >= GOAL_MAX_PRECISION) return undefined;
  return Math.min(GOAL_MAX_PRECISION, 2 * digits);
}

/**
 * Whether `goalStep()` will read the exact value of the operand for `value`:
 * when a float of `value` is exactly `0` (`hasInexactZero()`), or when the
 * value agrees with the previous one (`isPrecisionIndependent()`). The
 * asynchronous route awaits the exact value before such a step, so that a
 * long exact evaluation yields and honours the abort signal instead of
 * running synchronously inside the step.
 */
function goalStepNeedsExact(run: GoalRun, value: Expression): boolean {
  if (isExactValue(value) || !run.pure) return false;
  if (containsInexactZero(value)) return true;
  return (
    run.previous !== undefined && valuesAgree(run.previous, value, run.goal)
  );
}

/** True when a float of `value` is exactly `0` (the shape `hasInexactZero()`
 * reads, without the exact value). */
function containsInexactZero(value: Expression): boolean {
  if (isNumber(value)) return !value.isExact && isZeroNumber(value);
  return (
    isFunction(value) &&
    !isRoundingBoundary(value) &&
    value.ops.some(containsInexactZero)
  );
}

/**
 * One step of a goal run: `value` is the value of `x` at the working
 * precision `digits`, and this runs AT that precision. `null`: the call
 * stays unevaluated. `undefined`: the next working precision. Otherwise the
 * value rounded to the goal.
 */
function goalStep(
  run: GoalRun,
  value: Expression,
  digits: number
): Expression | null | undefined {
  const { x, goal, request } = run;
  // A value with no float (`N(2, (PositiveInfinity, 20))`, or `y`
  // for a symbol `y` with no value) needs no second evaluation. The
  // value of an impure operand (`Random()`) is not computed again: a
  // second evaluation gives another value.
  if (isExactValue(value) || !run.pure)
    return roundToGoal(value, goal, request, x) ?? null;
  if (goal.accuracy === Infinity) {
    run.zeroNoise = hasZeroNoise(value, digits) ? run.zeroNoise + 1 : 0;
    if (run.zeroNoise >= ZERO_NOISE_COUNT) return null;
  }
  // A float that is exactly `0` does not meet a goal, also an
  // accuracy goal, unless the exact value at the same place is the
  // number `0`: the terms of the value can cancel at this working
  // precision. `e^(10^−100) − 1` is `0` below about 100 digits, and
  // `10^100·(e^(10^−100) − 1)`, whose value is about `1`, is thus
  // also `0`. The digits lost to such a cancellation are not known,
  // so the zero is not compared with the previous value: the
  // working precision is raised until the float is not `0`, and at
  // `GOAL_MAX_PRECISION` digits the call stays unevaluated.
  if (hasInexactZero(value, run.exact, () => x)) {
    run.previous = value;
    return undefined;
  }
  if (run.previous !== undefined && valuesAgree(run.previous, value, goal)) {
    if (
      isPrecisionIndependent(
        run.previous,
        value,
        run.exact,
        goal,
        run.enginePrecision
      )
    )
      return null;
    return roundToGoal(value, goal, request, x) ?? null;
  }
  run.previous = value;
  return undefined;
}

/**
 * True when every number in `value` (a value of `evaluateToGoal()`) is
 * exact. A value that is not a number is exact when it has no float that
 * `N` computed: a symbol, a string, a function literal, a `Hold`, an
 * operator that binds a variable or a lazy collection
 * (`isRoundingBoundary()`), or a function whose operands are exact.
 */
function isExactValue(value: Expression): boolean {
  if (isNumber(value)) return value.isExact;
  if (!isFunction(value) || isRoundingBoundary(value)) return true;
  return value.ops.every(isExactValue);
}

/**
 * True when a number in `value` (a value of `evaluateToGoal()`, computed at
 * `digits` digits) is not `0` and its magnitude is below
 * `10^−(digits − ZERO_NOISE_MARGIN)`: it can be the rounding noise of a value
 * that is `0` (see `evaluateToGoal()`).
 */
function hasZeroNoise(value: Expression, digits: number): boolean {
  if (isNumber(value)) {
    if (value.isExact || value.isFinite !== true) return false;
    const ce = value.engine;
    const re = value.bignumRe ?? ce.bignum(value.re);
    const im = value.bignumIm ?? ce.bignum(value.im);
    if (re.isZero() && im.isZero()) return false;
    const bound = ce.bignum(`1e${-(digits - ZERO_NOISE_MARGIN)}`);
    return re.abs().lt(bound) && im.abs().lt(bound);
  }
  return (
    isFunction(value) &&
    !isRoundingBoundary(value) &&
    value.ops.some((op) => hasZeroNoise(op, digits))
  );
}

/**
 * The operand `i` of `whole()` (the exact value of a list or a tuple), when
 * it has the same operator and the same number of operands as `like`, else
 * `undefined`.
 */
function exactAt(
  whole: () => Expression | undefined,
  like: Expression,
  i: number
): () => Expression | undefined {
  return () => {
    const e = whole();
    return e !== undefined &&
      isFunction(e) &&
      isFunction(like) &&
      e.operator === like.operator &&
      e.nops === like.nops
      ? e.ops[i]
      : undefined;
  };
}

/**
 * True when a number of `value` (a value of `evaluateToGoal()`) is a float
 * whose two parts are `0`, and the exact value of the operand at the same
 * place is not a number that is `0`. Such a float can be the result of a
 * cancellation at the working precision (`e^(10^−100) − 1` is `0` below
 * about 100 digits), and it does not meet a goal (see `evaluateToGoal()`).
 *
 * The exact value at the same place is read from `exact`, the exact value
 * of the operand of `N`. When `exact` has another structure at that place,
 * it is the exact value of the part of `source`, the operand of `N`, at
 * that place: the exact value of `x + Sin(Pi)` is `x`, and its numeric
 * value is `x + 0`, whose `0` is at the place of `Sin(Pi)` in `source`. When
 * no part is at that place, the float is taken as a cancellation.
 */
function hasInexactZero(
  value: Expression,
  exact: () => Expression | undefined,
  source: () => Expression | undefined
): boolean {
  if (isNumber(value)) {
    if (value.isExact || !isZeroNumber(value)) return false;
    const e = exact() ?? source()?.evaluate();
    return e === undefined || !isNumber(e) || !isZeroNumber(e);
  }
  return (
    isFunction(value) &&
    !isRoundingBoundary(value) &&
    value.ops.some((op, i) =>
      hasInexactZero(op, exactAt(exact, value, i), exactAt(source, value, i))
    )
  );
}

/** True when the two parts of the number literal `value` are `0`. A big
 * decimal part is read as a big decimal: `1e−400` is not `0`. */
function isZeroNumber(value: Expression): boolean {
  if (!isNumber(value)) return false;
  const re = value.bignumRe;
  const im = value.bignumIm;
  return (
    (re !== undefined ? re.isZero() : value.re === 0) &&
    (im !== undefined ? im.isZero() : value.im === 0)
  );
}

/**
 * True when a float of `b` has the same value as the float of `a` at the
 * same place (`a` and `b` are two successive values of `evaluateToGoal()`),
 * the float has at least `MACHINE_PRECISION` significant digits, `goal`
 * keeps more digits than the float has (`goalDigits()`), and the exact
 * value of the operand at that place (`exact`) is not an exact number: the
 * float does not change with the working precision, and it does not have
 * the digits of the goal (see `evaluateToGoal()`).
 *
 * A float with fewer significant digits that has the same value at two
 * precisions is a value that is exact to its digits, such as `1.25` for
 * `Cosh(Ln(2))` or `0.5` for `Abs(-0.5)`: it meets the goal. A float that
 * is wrong past its digits has the digits of a precision, not this short
 * form: a machine float has about 17 significant digits.
 *
 * A float that has the digits of the goal meets it: the float is rounded
 * to the goal, as `N(x, p)` rounds it. A machine float `y` gives
 * `N(2y, [PositiveInfinity, 5])`, as `N(2y, 30)` gives the 16 digits of
 * `2y`. The digits of the float are its significant digits, but at most
 * `precision`, the precision of the engine: the big decimal of a float
 * computed at that precision can have more digits (the product of two
 * 21-digit numbers has 42 digits), and only about `precision` of them are
 * correct. `N(x, p)` also shows such a float with the precision of the
 * engine (`showComputedDigits()`).
 */
function isPrecisionIndependent(
  a: Expression,
  b: Expression,
  exact: () => Expression | undefined,
  goal: NumericGoal,
  precision: number
): boolean {
  if (isNumber(a) && isNumber(b)) {
    if (b.isExact || b.isFinite !== true || a.isFinite !== true) return false;
    if (!sameParts(a, b)) return false;
    const digits = significantDigits(b);
    if (digits < MACHINE_PRECISION) return false;
    const ce = b.engine;
    const needed = Math.max(
      goalDigits(b.bignumRe ?? ce.bignum(b.re), goal),
      goalDigits(b.bignumIm ?? ce.bignum(b.im), goal)
    );
    if (needed <= Math.min(digits, precision)) return false;
    const e = exact();
    return e === undefined || !isNumber(e) || !e.isExact;
  }
  if (
    !isFunction(a) ||
    !isFunction(b) ||
    a.nops !== b.nops ||
    isRoundingBoundary(b)
  )
    return false;
  return b.ops.some((op, i) =>
    isPrecisionIndependent(a.ops[i], op, exactAt(exact, b, i), goal, precision)
  );
}

/**
 * True when the values `a` and `b`, two successive values of
 * `evaluateToGoal()`, agree to within `goal`: each part of each finite
 * number of `b` differs from the part of `a` by at most `10^−(a+2)`, or by
 * at most `10^−(p+2)` times the magnitude of the number. An infinity or a
 * `NaN` must be the same in `a` and `b`.
 *
 * The numbers are compared at the same places: `a` and `b` must have the
 * same functions with the same numbers of operands (`x + 3.14159…`), and
 * the same parts that are not numbers (`x`). A function literal, a `Hold`,
 * an operator that binds a variable and a lazy collection
 * (`isRoundingBoundary()`) are not changed by the goal: they must be the
 * same in `a` and `b` (`isSame()`). When `a` and `b` do not agree, the
 * working precision is raised; when they never agree, the call stays
 * unevaluated: a float is never returned without a comparison.
 *
 * The big decimals are compared at the precision in force, which is the
 * precision of `b`. Their difference is exact (`BigDecimal.sub()`).
 */
function valuesAgree(a: Expression, b: Expression, goal: NumericGoal): boolean {
  if (isNumber(a) && isNumber(b)) {
    if (a.isFinite !== true || b.isFinite !== true) return a.isSame(b);
    const ce = b.engine;
    const parts = (v: Expression): [BigNum, BigNum] => [
      v.bignumRe ?? ce.bignum(v.re),
      v.bignumIm ?? ce.bignum(v.im),
    ];
    const [aRe, aIm] = parts(a);
    const [bRe, bIm] = parts(b);
    const magnitude = bRe.abs().gt(bIm.abs()) ? bRe.abs() : bIm.abs();
    let tolerance = ce.bignum(0);
    if (goal.accuracy !== Infinity)
      tolerance = ce.bignum(`1e${-(goal.accuracy + 2)}`);
    if (goal.precision !== Infinity) {
      const relative = magnitude.mul(ce.bignum(`1e${-(goal.precision + 2)}`));
      if (relative.gt(tolerance)) tolerance = relative;
    }
    return (
      bRe.sub(aRe, ce.precision).abs().lte(tolerance) &&
      bIm.sub(aIm, ce.precision).abs().lte(tolerance)
    );
  }
  if (isNumber(a) || isNumber(b)) return false;
  if (
    isFunction(a) &&
    isFunction(b) &&
    a.operator === b.operator &&
    a.nops === b.nops
  ) {
    if (isRoundingBoundary(a) || isRoundingBoundary(b)) return a.isSame(b);
    return a.ops.every((op, i) => valuesAgree(op, b.ops[i], goal));
  }
  return a.isSame(b);
}

/**
 * The number of significant digits of the big decimal `v` that `goal`
 * keeps: `min(p, a + ⌊log10 |v|⌋ + 1)`. `0` for `v = 0`.
 */
function goalDigits(v: BigNum, goal: NumericGoal): number {
  if (v.isZero()) return 0;
  // `⌊log10 |v|⌋`: the number of digits of the significand, plus the
  // exponent, minus 1.
  const significand = v.significand < 0n ? -v.significand : v.significand;
  const magnitude = significand.toString().length + v.exponent - 1;
  return Math.min(goal.precision, goal.accuracy + magnitude + 1);
}

/**
 * Round each number of `value` (a value of `evaluateToGoal()`) to the digits
 * of `goal`: each part `v` of a finite number is rounded to
 * `min(p, a + ⌊log10 |v|⌋ + 1)` significant digits, and is `0` when that
 * number is less than 1. The numbers are new floats, and they are
 * displayed with their digits (`setDisplayDigits()`). Call it at the working precision of
 * `value`: a float made at machine precision is a machine float.
 *
 * The parts of an exact number are computed at the precision that the
 * rounding needs. The big decimal of an exact number (`bignumRe`) is
 * rounded to the precision in force, so at the working precision an
 * integer with more digits lost its last digits:
 * `N(123456789012345678901234567890, [PositiveInfinity, 5])` had an error
 * of `234567890`. When the goal keeps more than `GOAL_MAX_PRECISION`
 * digits of an exact number, the result is `undefined`, and the call stays
 * unevaluated: `[10^9, PositiveInfinity]` would compute at a billion
 * digits.
 *
 * Each element of a list or a tuple is rounded, and an exact element is a
 * float. In a symbolic result (`x + 3.14159…`), each float is rounded, and
 * an exact number stays exact (`symbolic`): the exponent of `x^2` is not a
 * float. The function does not walk into a function literal, a `Hold`, an
 * operator that binds a variable, or a lazy collection
 * (`isRoundingBoundary()`). A function is made again with its rounded
 * operands, and it is canonical: a float rounded to `0` is removed from a
 * sum (`x + 0` is `x`).
 *
 * A lazy indexed collection that is the value, or an element of a list or
 * a tuple value, is a lazy collection whose elements are computed by
 * `N(_, request)` when they are read (`inexactResult()`). `source` is the
 * operand of `N` at the same place.
 */
function roundToGoal(
  value: Expression,
  goal: NumericGoal,
  request?: Expression,
  source?: Expression,
  symbolic = false
): Expression | undefined {
  const ce = value.engine;
  if (!symbolic && (isFunction(value, 'List') || isFunction(value, 'Tuple'))) {
    // The operand that matches each element, when the operand is a list or
    // a tuple of the same length.
    const sources =
      source !== undefined &&
      isFunction(source) &&
      source.operator === value.operator &&
      source.nops === value.nops
        ? source.ops
        : undefined;
    const ops: Expression[] = [];
    for (const [i, op] of value.ops.entries()) {
      const result = roundToGoal(op, goal, request, sources?.[i]);
      if (result === undefined) return undefined;
      ops.push(result);
    }
    return ce.function(value.operator, ops);
  }
  if (!isNumber(value)) {
    if (!isFunction(value) || isRoundingBoundary(value))
      return symbolic ? value : inexactResult(ce, value, request, source);
    let changed = false;
    const ops: Expression[] = [];
    for (const op of value.ops) {
      let result =
        isNumber(op) && op.isExact
          ? op
          : roundToGoal(op, goal, request, undefined, true);
      if (result === undefined) return undefined;
      // A term of a sum that the goal rounds to `0` is removed: the
      // canonical form removes an exact `0` from a sum, but not a float `0`.
      if (value.operator === 'Add' && isZeroNumber(result)) result = ce.Zero;
      if (result !== op) changed = true;
      ops.push(result);
    }
    return changed ? ce.function(value.operator, ops) : value;
  }
  if (value.isFinite !== true) return inexactResult(ce, value);

  if (value.isExact) {
    // The digits that the goal keeps, from the magnitude of the parts at
    // the precision in force (it can be one less than the magnitude of
    // the exact value: the guard digits cover it).
    const needed = Math.max(
      goalDigits(value.bignumRe ?? ce.bignum(value.re), goal),
      goalDigits(value.bignumIm ?? ce.bignum(value.im), goal)
    );
    if (needed > GOAL_MAX_PRECISION) return undefined;
    const working = needed + guardDigits(needed);
    if (working > ce.precision)
      return ce._withTransientPrecision(working, () =>
        roundToGoal(value, goal)
      );
  }

  let shown = 0;
  const roundPart = (v: BigNum): BigNum => {
    if (v.isZero()) return v;
    const digits = goalDigits(v, goal);
    if (digits < 1) return ce.bignum(0);
    shown = Math.max(shown, digits);
    return v.toPrecision(digits);
  };
  const re = roundPart(value.bignumRe ?? ce.bignum(value.re));
  const im = roundPart(value.bignumIm ?? ce.bignum(value.im));
  // A new value: its display digits change the display of this result only
  const result = ce._inexactNumericValue(im.isZero() ? re : { re, im });
  if (shown > 0) setDisplayDigits(result, shown);
  return ce.number(result);
}

/**
 * The three operands of the `ProtocolProperty` left-hand side of a QUALIFIED
 * property write — `p.(Nameable.name) = v`, which the Epsil parser lowers to
 * `Assign(ProtocolProperty("Nameable", "name", p), v)`.
 *
 * The protocol and property names ride as string literals, or as bare symbols
 * after a round trip through a serializer that printed them unquoted.
 * `undefined` when the node is not that shape.
 */
function qualifiedWriteOperands(
  lhs: Expression & { ops: ReadonlyArray<Expression> }
): { protocol: string; name: string; base: Expression } | undefined {
  const nameOf = (op: Expression | undefined): string | undefined => {
    if (op === undefined) return undefined;
    return isString(op) ? op.string : sym(op);
  };
  const protocol = nameOf(lhs.ops[0]);
  const name = nameOf(lhs.ops[1]);
  const base = lhs.ops[2];
  if (protocol === undefined || name === undefined || base === undefined)
    return undefined;
  return { protocol, name, base };
}

/**
 * The value of an operator whose host capability the engine's registry denies
 * (`ce.effects.<capability>` is `null`): an `Error("capability-denied",
 * "<capability>")` expression. It is an error VALUE, not a thrown exception —
 * the denial is a fact about the program's environment that the program's
 * caller reads from the result, like any other evaluation error, and a host
 * that evaluates an expression it does not trust must not have to catch.
 */
function capabilityDenied(
  ce: ComputeEngine,
  capability: keyof EffectHandlers
): Expression {
  return ce.error(['capability-denied', capability]);
}

/**
 * True when `StringFrom` with NO format operand reads `expr` as Unicode
 * scalar values (code points) instead of printing it: a number, or a finite
 * list whose elements are all numbers. (User decision of 2026-09-22.)
 *
 * The collection test is on the LIST shape, not on `isIndexedCollection`: a
 * tuple carries the coordinates of a point in this engine, so a tuple of two
 * numbers must keep printing as `(65, 66)` and must not silently turn into
 * `"AB"`. A list with no finite count is refused as well, because the decode
 * reads every element.
 *
 * A list whose elements cannot be REACHED yet is refused too, and for the
 * same reason the materializer refuses one: a walk over a source that has no
 * elements available yields nothing, which is indistinguishable from a walk
 * over an empty list. `Take(xs, 2)` for a declared but unassigned `xs` is a
 * finite list by its type, so without the enumerability test
 * `StringFrom(Take(xs, 2))` answered the EMPTY STRING and lost the
 * unresolved expression. The walk is checked against the known element count
 * for the same reason: a walk that ends early did not supply the elements
 * either.
 *
 * Only a number that CAN be a code point takes the implicit default: a
 * finite integer that is not negative. `NaN`, an infinity, a non-integer and
 * a complex number are not code points, so with no format they keep the
 * printed form (`"NaN"`, `"1.5"`, `"(1 + 2i)"`). An integer above U+10FFFF
 * or a surrogate is handed to the `"unicode-scalars"` code all the same, so
 * the implicit default and the explicit format answer the same thing for it.
 */
function isUnicodeScalarSource(expr: Expression): boolean {
  if (isNumber(expr)) return isCodePointCandidate(expr);
  if (!expr.type.matches('list<any>')) return false;
  if (expr.isFiniteCollection !== true) return false;
  if (!isEnumerableSource(expr)) return false;
  let n = 0;
  for (const x of expr.each()) {
    if (!isNumber(x) || !isCodePointCandidate(x)) return false;
    n += 1;
  }
  const count = expr.count;
  if (count !== undefined && n < count) return false;
  return true;
}

/** A LaTeX arrow in a rule position has the same quoted pattern as Rule.
 * A rule obtained from a provider may already have been constructed. */
function* readRule(x: Expression): OperandSteps<Expression> {
  if (isConstructedRule(x)) return x;
  // A collection evaluates its elements. Give inline arrows their pattern
  // boundary before that happens, just as for a single provider.
  const arrow = (e: Expression) =>
    isFunction(e, 'To') && isLibraryOperator(e)
      ? libraryFunction(e.engine, 'Rule', e.ops)
      : e;
  let source = arrow(x);
  if (
    (isFunction(x, 'List') ||
      isFunction(x, 'Set') ||
      isFunction(x, 'Sequence')) &&
    isLibraryOperator(x) &&
    x.ops.some((op) => isFunction(op, 'To'))
  )
    source = libraryFunction(x.engine, x.operator, x.ops.map(arrow));
  const value = yield source.canonical;
  if (isFunction(value, 'To') && isLibraryOperator(value))
    return yield libraryFunction(x.engine, 'Rule', value.ops);
  // A host provider can return the source of a rule as its value.
  if (
    isFunction(value, 'Rule') &&
    !isConstructedRule(value) &&
    isLibraryOperator(value)
  )
    return yield value.canonical;
  return value;
}

/** Read a written name exactly as an explicit insertion. Decide before
 * canonicalization or splicing, either of which could produce a name. */
function replacementTarget(input: Expression): Expression {
  return isSymbol(input)
    ? libraryFunction<Expression>(input.engine, 'Evaluate', [input])
    : input;
}

/** Gather providers in order, then match once and evaluate the result.
 * The target has already been prepared in the caller's scope. */
function* replaceAllSteps(
  prepared: Expression,
  providers: readonly Expression[],
  evaluated = false
): OperandSteps<Expression | undefined> {
  const target = prepared.canonical;
  const ruleOps: Expression[] = [];
  for (const provider of providers) {
    const op = evaluated ? provider : yield* readRule(provider);
    if (isFunction(op, 'Error')) return op;
    const members =
      isFunction(op, 'List') ||
      isFunction(op, 'Set') ||
      isFunction(op, 'Sequence')
        ? op.ops
        : op.isLazyCollection && isWalkableFiniteCollection(op)
          ? op.each()
          : undefined;
    if (!members) {
      ruleOps.push(op);
      continue;
    }
    for (const member of members) {
      const rule = yield* readRule(member);
      if (isFunction(rule, 'Error')) return rule;
      ruleOps.push(rule);
    }
  }

  // Split into simple symbol substitutions (applied with `.subs()`, which
  // keeps a name that a binder binds) and pattern rules (applied with
  // the rule machinery). `order` keeps the order of the rules: at each
  // part, the first rule that matches replaces it.
  // No prototype: a rule for `__proto__` or `constructor` is a key.
  const substitution: Record<string, Expression> = Object.create(null);
  const patternRules: PatternRule[] = [];
  const order: ReplaceAllRule[] = [];
  for (const r of ruleOps) {
    if (!isFunction(r, 'To') && !isFunction(r, 'Rule')) return undefined;
    const lhs = r.op1.canonical;
    const rhs = r.op2.canonical;
    // A third operand of `Rule` is a predicate: the rule replaces only
    // the matches for which it gives `True`.
    let condition: RuleConditionFunction | undefined = undefined;
    if (isFunction(r, 'Rule') && r.nops > 2) {
      condition = rulePredicate(r.op1, yield r.op3.canonical);
      if (condition === undefined) return undefined;
    }
    const s = sym(lhs);
    // A single wildcard can capture a whole expression. Sequence
    // wildcards only capture within the operands of a pattern.
    if (
      s !== undefined &&
      condition === undefined &&
      wildcardType(s) !== 'Wildcard'
    ) {
      // The first rule for a name wins, as at any other part.
      if (!Object.hasOwn(substitution, s)) {
        substitution[s] = rhs;
        order.push({ symbol: s });
      }
    } else {
      const rule = patternRule(lhs, rhs, condition);
      patternRules.push(rule);
      order.push(rule);
    }
  }

  const result =
    Object.keys(substitution).length === 0
      ? replaceTopDown(target, patternRules)
      : patternRules.length === 0
        ? target.subs(substitution)
        : replaceAllMixed(target, substitution, order);
  return result === undefined ? undefined : yield result;
}

/** The options of `replace()` for the whole expression of a `ReplaceAll`. */
const REPLACE_PART: InternalReplaceOptions = {
  once: true,
  renameCapturingBinders: true,
};

/** The options of `replace()` for the operands of `expr`, where `options` are
 * those of `expr`. The replacement of an operand of a lazy operator is left as
 * written, and the canonical rebuild of the call (`rebuildPart()`) decides its
 * form: the operand of a `Hold` stays as written. */
function operandOptions(
  expr: Expression,
  options: InternalReplaceOptions
): InternalReplaceOptions {
  return isFunction(expr) ? operandReplaceOptions(expr, options) : options;
}

/**
 * `expr /. rules` for pattern rules: top-down, at each part the first rule
 * that matches replaces it and the replacement is not searched again; a part
 * that no rule matches has its operands visited. (`replace()` with
 * `recursive` goes bottom-up, one rule at a time over the whole tree, so a
 * later rule would see an earlier rule's output.)
 *
 * A rule for a sum or a product can replace some of the operands of a part
 * (`replaceSomeOperands()`): the other operands of the part are visited.
 *
 * `options` is `REPLACE_PART` for the whole expression, and the value of
 * `operandOptions()` for a part.
 */
function replaceTopDown(
  expr: Expression,
  rules: ReadonlyArray<PatternRule>,
  options = REPLACE_PART
): Expression {
  const opOptions = operandOptions(expr, options);
  for (const rule of rules) {
    const hit = expr.replace(rule.rules, options);
    if (hit !== null) return hit;
    const some = replaceSomeOperands(expr, rule, opOptions);
    if (some !== null)
      return rebuildPart(some.part, [
        some.replacement,
        ...some.others.map((op) => replaceTopDown(op, rules, opOptions)),
      ]);
  }
  if (!isFunction(expr)) return expr;
  let changed = false;
  const ops = expr.ops.map((op) => {
    const r = replaceTopDown(op, rules, opOptions);
    if (r !== op) changed = true;
    return r;
  });
  return changed ? rebuildPart(expr, ops) : expr;
}

/**
 * `expr` with the operands `ops`, for `replaceTopDown()` and
 * `replaceAllMixed()`. A node that has a local scope (a `Block`, a
 * `Function`, a `Sum`) is rebuilt onto that scope: the parts that were not
 * replaced keep their bindings to it, and a fresh scope would hold other
 * definitions of the same names, so a `Block` that assigns its local `a`
 * would assign a different `a` from the one its body reads
 * (`docs/SCOPING-MODEL.md`, "Rebuilding a scoped node"). A call keeps the
 * function it was written with (`withCallableBinding()`), as in `replace()`.
 */
function rebuildPart(
  expr: Expression & { operator: string },
  ops: ReadonlyArray<Expression>
): Expression {
  const ce = expr.engine;
  const result = withCallableBinding(expr, () =>
    ce.function(expr.operator, ops, {
      form: expr.isCanonical ? 'canonical' : 'raw',
      scope: scopeForRebuild(expr.localScope, ce, expr.operator, ops),
    })
  );
  preserveConstruction(expr, result);
  return result;
}

/**
 * A pattern rule of `ReplaceAll`, boxed once for all the parts it is tried
 * on. `rules` holds the rule, which replaces a whole part.
 *
 * `partial` is set when the left side of the rule is a sum or a product and
 * none of its operands is a wildcard: `terms` holds the patterns of its
 * operands. Such a rule also replaces some of the operands of a longer sum
 * or product (`replaceSomeOperands()`). A wildcard operand already says how
 * many of the other operands it takes, one (`_c`) or all of them (`__c`), so
 * a rule that has one matches a whole part only.
 */
type PatternRule = {
  rules: BoxedRuleSet;
  partial?: {
    operator: 'Add' | 'Multiply';
    terms: ReadonlyArray<Expression>;
  };
};

/** A rule of `ReplaceAll`: a rule for a name, or a pattern rule. */
type ReplaceAllRule = { symbol: string } | PatternRule;

/** The pattern rule `lhs → rhs` of `ReplaceAll`, with its condition. */
function patternRule(
  lhs: Expression,
  rhs: Expression,
  condition: RuleConditionFunction | undefined
): PatternRule {
  const rules = lhs.engine.rules([{ match: lhs, replace: rhs, condition }]);
  const operator = isLibraryOperator(lhs, 'Add')
    ? 'Add'
    : isLibraryOperator(lhs, 'Multiply')
      ? 'Multiply'
      : undefined;
  if (operator === undefined || !isFunction(lhs)) return { rules };
  if (lhs.ops.some((op) => wildcardName(op) !== null)) return { rules };
  return { rules, partial: { operator, terms: lhs.ops } };
}

/**
 * The number of operands that `replaceSomeOperands()` compares with a term of
 * a rule, for one part, before it gives up. The search tries each operand
 * for each term, so a sum of many terms that all match the first terms of a
 * rule and never the last one would take a time that grows as a power of
 * the number of terms. A part that reaches the limit is not replaced.
 */
const MAX_PARTIAL_MATCH_TESTS = 10_000;

/**
 * A rule for a sum or a product applied to some of the operands of the
 * longer sum or product `expr`: `a*b → d` replaces the factors `a` and `b`
 * of `a*b*c`. A sum and a product take their operands in any order and in
 * any grouping, so `a*b*c` is `(a*b)*c`.
 *
 * The result is `null` when the rule does not apply. Otherwise it gives the
 * part `part` (`expr` as a call), the replacement of the chosen operands and
 * the operands `others` that the rule did not match, as they are in `expr`:
 * the caller applies the rules to them and rebuilds the part.
 *
 * The rule is applied to the sum or product of the chosen operands alone,
 * so it gives what it gives for an expression that has only these operands,
 * and its condition can refuse them: the search then goes on with other
 * operands. `options` are the options of `replace()` for an operand of
 * `expr` (`operandOptions()`).
 */
function replaceSomeOperands(
  expr: Expression,
  rule: PatternRule,
  options: InternalReplaceOptions
): {
  part: Expression & { operator: string };
  replacement: Expression;
  others: Expression[];
} | null {
  const partial = rule.partial;
  if (partial === undefined) return null;
  const { operator, terms } = partial;
  if (!isFunction(expr) || !isLibraryOperator(expr, operator)) return null;
  const ops = expr.ops;
  if (ops.length <= terms.length) return null;
  // A product with a matrix factor is a matrix product, which keeps the
  // order of its factors: `B*A*C` has no factor `A*C` to move in front of
  // `B`, and `B*C` is not a part of it. Such a product is replaced whole
  // only.
  if (operator === 'Multiply' && ops.some(isTensorProductOperand)) return null;
  const ce = expr.engine;

  let tests = 0;
  // The indexes of the operands chosen for the terms before `terms[k]`.
  const chosen: number[] = [];
  // The groups of operands that the rule did not replace. A rule with two
  // terms of the same form (`k(_x)*k(_y)`) reaches each group once for each
  // order of its operands, and gives the same answer each time.
  const refused = new Set<string>();
  const search = (k: number, sub: BoxedSubstitution): Expression | null => {
    if (k === terms.length) {
      const group = [...chosen].sort((a, b) => a - b);
      const key = group.join(',');
      if (refused.has(key)) return null;
      const replacement = withCallableBinding(expr, () =>
        ce.function(
          operator,
          group.map((i) => ops[i])
        )
      ).replace(rule.rules, options);
      if (replacement === null) refused.add(key);
      return replacement;
    }
    for (let i = 0; i < ops.length; i++) {
      if (chosen.includes(i)) continue;
      tests += 1;
      if (tests > MAX_PARTIAL_MATCH_TESTS) return null;
      // A wildcard that occurs in two terms takes the same value in both:
      // the captures of the earlier terms are given to the match.
      const captures = ops[i].match(terms[k], { substitution: sub });
      if (captures === null) continue;
      chosen.push(i);
      const replacement = search(k + 1, captures);
      if (replacement !== null) return replacement;
      chosen.pop();
    }
    return null;
  };

  const replacement = search(0, {});
  if (replacement === null) return null;
  return {
    part: expr,
    replacement,
    others: ops.filter((_, i) => !chosen.includes(i)),
  };
}

/**
 * The condition of a `Rule(lhs, rhs, predicate)` of `ReplaceAll`: the
 * predicate is applied to the captures of the named wildcards of `lhs`, one
 * argument per wildcard in the order of their first occurrence, and the match
 * is replaced only when it gives `True`. `lhs` is the pattern as written: the
 * canonical form of `_k * __v` is `__v * _k`, which would give the arguments
 * in another order. The capture of a sequence wildcard
 * (`__x`, `___x`) is passed as a `List`. An anonymous wildcard (`_`) gives no
 * argument.
 *
 * The predicate is evaluated as a rule guard of a rule string is: an
 * undecided answer (`x > 0` for an unknown `x`) does not discharge it, and a
 * throw means that the rule does not apply (`applyRule()`).
 *
 * `undefined` when the operand is not a function, so the `ReplaceAll` stays
 * unevaluated instead of ignoring the operand.
 */
function rulePredicate(
  lhs: Expression,
  predicate: Expression
): RuleConditionFunction | undefined {
  const ce = lhs.engine;
  if (!predicate.type.matches('function')) return undefined;
  const names = [...ruleWildcardNames(lhs)];
  return (sub: BoxedSubstitution): boolean => {
    const args = names.map((name) => {
      const value = sub[name];
      if (!name.startsWith('__')) return value ?? ce.Nothing;
      if (value === undefined) return ce.function('List', []);
      if (isFunction(value, 'Sequence')) return ce.function('List', value.ops);
      return ce.function('List', [value]);
    });
    const saved = ce._isVerifying;
    ce._isVerifying = true;
    try {
      return isSymbol(apply(predicate, args).evaluate(), 'True');
    } finally {
      ce._isVerifying = saved;
    }
  };
}

/**
 * `ReplaceAll` with rules for names and pattern rules: the rules are applied
 * in a single pass, so `x + x^2` with `x → 2` and `x^2 → y` is `y + 2`. At
 * each part, from the top down, the first rule that matches replaces it, and
 * the parts of a replaced part are not searched.
 *
 * The rules for names are applied with `subs()`, which does not replace a
 * name that a binder binds and renames a binder that would capture a name of
 * a replacement. Thus a part that holds no match of a pattern rule is given
 * whole to `subs()`. Only the parts that hold a match are rebuilt here, with
 * the replaced parts in place, and these parts never go through `subs()`.
 *
 * A part that is rebuilt here gives each of its operands to `subs()`
 * separately. This is correct only when `subs()` of the whole part gives the
 * same result. It does not when the part binds a name of a rule (`Sum`,
 * `Function`, a set builder) or when `subs()` renames a bound name to avoid
 * a capture. Then the result is `undefined`, and the call stays unevaluated.
 */
function replaceAllMixed(
  target: Expression,
  substitution: Record<string, Expression>,
  order: ReadonlyArray<ReplaceAllRule>
): Expression | undefined {
  // `hit` is `true` when a pattern rule replaced a part of `expr`: `expr` is
  // then the rebuilt part, with `subs()` applied to its other parts.
  // `null` when a rebuilt part is not a node that `subs()` distributes over.
  const walk = (
    expr: Expression,
    options: InternalReplaceOptions
  ): { expr: Expression; hit: boolean } | null => {
    const opOptions = operandOptions(expr, options);
    for (const r of order) {
      // A rule for a name: `subs()` replaces this part.
      if ('symbol' in r) {
        if (isSymbol(expr, r.symbol)) return { expr, hit: false };
        continue;
      }
      const replaced = expr.replace(r.rules, options);
      if (replaced !== null) return { expr: replaced, hit: true };
      // A rule that replaces some of the operands of a sum or a product:
      // the other operands are parts as the operands of a rebuilt part are.
      // A sum and a product bind no name, so `subs()` of each operand alone
      // gives what `subs()` of the whole node gives.
      const some = replaceSomeOperands(expr, r, opOptions);
      if (some !== null) {
        const ops = [some.replacement];
        for (const op of some.others) {
          const part = walk(op, opOptions);
          if (part === null) return null;
          ops.push(part.hit ? part.expr : op.subs(substitution));
        }
        return { expr: rebuildPart(some.part, ops), hit: true };
      }
    }
    if (!isFunction(expr)) return { expr, hit: false };
    const parts: { expr: Expression; hit: boolean }[] = [];
    for (const op of expr.ops) {
      const part = walk(op, opOptions);
      if (part === null) return null;
      parts.push(part);
    }
    if (!parts.some((x) => x.hit)) return { expr, hit: false };
    // `subs()` of each operand alone must give what `subs()` of the whole
    // node gives. A node that binds a name of a rule (`Sum`, `Function`, a
    // set builder), or that `subs()` renames to avoid a capture, fails.
    const separate = expr.ops.map((op) => op.subs(substitution));
    if (!expr.subs(substitution).isSame(rebuildPart(expr, separate)))
      return null;
    const ops = parts.map((x, i) => (x.hit ? x.expr : separate[i]));
    return { expr: rebuildPart(expr, ops), hit: true };
  };

  const result = walk(target, REPLACE_PART);
  if (result === null) return undefined;
  return result.hit ? result.expr : target.subs(substitution);
}

/** A finite, non-negative integer: the only number that can be a code point. */
function isCodePointCandidate(x: Expression): boolean {
  return x.isInteger === true && x.isFinite === true && x.re >= 0;
}

/**
 * The second operand of `N`, resolved to a request: `plain` for no
 * request, or a request that is not a number of digits of 1 or more (the
 * value at the precision of the engine); `invalid` for a goal that is not
 * valid, or a collection (`[30, 5]`, `Range(30, 31)`, which `TupleFrom`
 * makes a goal of): the call stays unevaluated; `goal` for a tuple
 * `(p, a)` of a precision goal and an accuracy goal;
 * `digits` for a number of significant digits, capped
 * at 1000. The operand is given evaluated numerically (it may be `2 + 3`
 * or a bound symbol), by the caller.
 */
type NRequest =
  | { kind: 'plain' }
  | { kind: 'invalid' }
  | { kind: 'goal'; goal: NumericGoal; request: Expression }
  | { kind: 'digits'; p: number };

function resolveNRequest(request: Expression): NRequest {
  if (isFunction(request, 'Tuple')) {
    const goal = numericGoal(request);
    return goal === undefined
      ? { kind: 'invalid' }
      : { kind: 'goal', goal, request };
  }
  if (!isNumber(request) || request.im !== 0) return { kind: 'invalid' };
  const p = request.re;
  if (!Number.isFinite(p) || p < 1) return { kind: 'plain' };
  return { kind: 'digits', p: Math.min(Math.trunc(p), 1000) };
}

/**
 * The `evaluate` handler of `N`: the numeric value of its operand, at the
 * precision of the engine or at the requested digits. The request is
 * resolved once (`resolveNRequest()`) and the value is computed by
 * `evaluateNResolved()`, which the asynchronous twin (`evaluateNAsync()`)
 * shares.
 */
function evaluateN(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: EvaluateHandlerOptions
): Expression | undefined {
  // `N` is lazy, so its operand is held unbound. Calling `.N()` on an
  // unbound expression is a no-op (e.g. an unbound `Pi` symbol returns
  // itself), so canonicalize (bind) the operand first. This makes
  // `["N", expr]` equivalent to `expr.N()`.
  const source = ops[0].canonical;
  const request: NRequest =
    ops.length < 2 ? { kind: 'plain' } : resolveNRequest(ops[1].canonical.N());
  return evaluateNResolved(ce, source, request);
}

/** The value of `N(source, request)` for a resolved request. */
function evaluateNResolved(
  ce: ComputeEngine,
  source: Expression,
  request: NRequest
): Expression | undefined {
  if (request.kind === 'invalid') return undefined;
  if (request.kind === 'plain') return inexactResult(ce, source.N());
  if (request.kind === 'goal')
    return evaluateToGoal(source, request.goal, request.request);
  const p = request.p;

  // The requested digits reach every `evaluate` handler run inside this
  // call as `options.precision` (see `IComputeEngine._requestedPrecision`).
  // Restored after the call, so a nested `N(y, q)` applies to `y` only.
  const enclosingRequest = ce._requestedPrecision;
  ce._requestedPrecision = p;
  try {
    const global = ce.precision;
    const working = p + guardDigits(p);
    if (working <= global) {
      // The working precision of the engine has the guard digits:
      // round the value down to `p` significant digits. The precision
      // is not lowered (it has a machine-digit floor, so lowering it
      // can't reach a small `p`).
      return inexactResult(
        ce,
        roundToSignificantDigits(source.N(), p),
        p,
        source
      );
    }

    // Compute at `working` digits, then restore the precision of the
    // engine, also when the evaluation throws: `N(x, p)` does not
    // change `ce.precision` (GitHub issue #391). The precision is
    // raised without a reset of the engine
    // (`_withTransientPrecision`): the value of a constant such as
    // `Pi` is computed again at `working` digits, and is not read from
    // the value that the engine keeps at its precision. The handlers
    // receive `p` as `options.precision`: it is the number of digits
    // that the call requests.
    const result = ce._withTransientPrecision(working, () =>
      roundWindowValue(
        ce,
        source,
        p,
        global,
        source.N(),
        syncReferenceValue(ce, source, global, enclosingRequest),
        once(() => source.evaluate())
      )
    );
    // A float with no more digits than the precision of the engine is
    // a float of the kind that the engine makes: a machine float at
    // machine precision (`N(1/3, 11)` is computed at 16 digits, which
    // makes a big decimal).
    return followEnginePrecision(ce, result);
  } finally {
    ce._requestedPrecision = enclosingRequest;
  }
}

/**
 * The value of `N(source, p)` from `value`, the numeric value of `source`
 * computed at the working precision `p + guardDigits(p)`, which is above
 * the precision `global` of the engine. Runs AT the working precision (in
 * the synchronous window of `evaluateNResolved()`, or in a slice of the
 * asynchronous `evaluateNAsync()`), with `ce._requestedPrecision` at `p`.
 *
 * The value is computed with guard digits, then rounded to `p` digits: a
 * value computed at `p` digits can have an error of a few units in its last
 * digit (`N(Exp(i), 30)` had a real part that ended with ...444, not
 * ...443). With the guard digits, a digit is wrong only when the exact value
 * is within that error of a point halfway between two `p`-digit numbers.
 *
 * When `p` is more than the precision of the engine, each float that the
 * window computed is displayed with its `p` digits (`showComputedDigits()`),
 * also a float in a symbolic result (`x + 3.14159…`). An operation on the
 * result later computes at the precision of the engine, and its result is
 * displayed with that precision. The elements of a lazy collection are read
 * after the precision is restored: each one is computed from the operand by
 * its own `N(_, p)` (`inexactResult()`).
 *
 * `referenceValue` gives the value at the precision of the engine, computed
 * once, or `undefined` (see `syncReferenceValue()` for when it is needed and
 * how the synchronous route computes it; the asynchronous route computes it
 * before this call, as an awaited evaluation). `exactValue` gives the exact
 * value of `source`, computed once, read only when a reference agreed with
 * the value (`showComputedDigits()`): a synchronous evaluation on the
 * synchronous route, an awaited one on the asynchronous route.
 */
function roundWindowValue(
  ce: ComputeEngine,
  source: Expression,
  p: number,
  global: number,
  value: Expression,
  referenceValue: () => Expression | undefined,
  exactValue: () => Expression | undefined
): Expression {
  const rounded = inexactResult(
    ce,
    roundToSignificantDigits(value, p),
    p,
    source
  );
  if (p <= global) return rounded;
  const readsFixedFloat = once(() => mayReadFixedFloat(source));
  const reference = (shown: number): Expression | undefined =>
    shown <= MACHINE_FLOAT_DIGITS || readsFixedFloat()
      ? referenceValue()
      : undefined;
  return showComputedDigits(rounded, p, global, reference, exactValue);
}

/**
 * The reference value of a window of `N(source, p)`, for the synchronous
 * route: the value of `source` at the precision `global` of the engine,
 * computed once, on demand, inside the window (the precision is lowered to
 * `global` for it), with the request of digits that encloses the call
 * (`enclosingRequest`), not with `p`.
 *
 * It is computed only when a float has more digits than the precision of
 * the engine, and only for a pure operand: a second evaluation of
 * `Random()` would give another value. It is also not computed for a float
 * with more digits than a machine float when the operand reads no float
 * that is already computed (`mayReadFixedFloat()`): such a float was
 * computed by the window, at its precision. Thus `N(Pi, 50)` or
 * `N(Integrate(…), 50)` evaluates the operand one time only.
 */
function syncReferenceValue(
  ce: ComputeEngine,
  source: Expression,
  global: number,
  enclosingRequest: number | undefined
): () => Expression | undefined {
  return once(() => {
    // `isPure` does not read the stored values: `r + Pi` is pure
    // also when `r` holds `Random()` (`isTransitivelyPure()`).
    if (!isTransitivelyPure(source)) return undefined;
    const request = ce._requestedPrecision;
    ce._requestedPrecision = enclosingRequest;
    try {
      return ce._withTransientPrecision(global, () => source.N());
    } finally {
      ce._requestedPrecision = request;
    }
  });
}

/**
 * Whether the asynchronous window of `N(source, p)` needs the reference
 * value (see `syncReferenceValue()`), decided before the rounding slice so
 * that the value is computed as an awaited evaluation, which yields and
 * honours the abort signal, and not synchronously inside the slice. The
 * rounding asks for the reference for a float that shows no more digits
 * than a machine float, or when the operand reads a fixed float; a float
 * that the window computed shows more than `global` digits, so the first
 * case is possible only on an engine whose precision is below the digits of
 * a machine float.
 */
function asyncWindowNeedsReference(
  source: Expression,
  global: number
): boolean {
  if (!isTransitivelyPure(source)) return false;
  return global < MACHINE_FLOAT_DIGITS || mayReadFixedFloat(source);
}

/** `source.N()` as an asynchronous evaluation with `options`. A symbol has a
 * route of its own: its `N()` resolves the names of its value. */
function numericValueAsync(
  source: Expression,
  options: Parameters<Expression['evaluateAsync']>[0]
): Promise<Expression> {
  const numericOptions = { ...options, numericApproximation: true };
  return isSymbol(source)
    ? (
        source as typeof source & {
          _NAsync(
            options: Parameters<Expression['evaluateAsync']>[0]
          ): Promise<Expression>;
        }
      )._NAsync(numericOptions)
    : source.evaluateAsync(numericOptions);
}

/**
 * The asynchronous twin of `evaluateN()`: the operand is evaluated with
 * `evaluateAsync({ numericApproximation: true })`, so that a long operand
 * (a `Sum` over many terms) yields to the event loop and honours the abort
 * signal, where the synchronous handler ran it to the end (GitHub issue
 * #392). All the forms are asynchronous, with the same rounding as the
 * synchronous handler.
 *
 * The forms that compute at a precision above the precision of the engine
 * (`N(x, p)` for a `p` whose working precision is above it, and a goal
 * `N(x, (p, a))`) do not keep the precision of the engine raised across an
 * `await`, where another evaluation would compute at it, and no form keeps
 * `ce._requestedPrecision` set across one, where another evaluation's
 * handlers would read this call's digits: the precision window travels with
 * the options of the operand's evaluation (`EvaluateOptions._precisionWindow`),
 * and each synchronous slice of that evaluation installs it when it starts
 * and restores the previous values when it returns. The rounding of the
 * value, which must run inside the window too, is one more such slice
 * (`slice`).
 *
 * A nested call computes at the WIDER of its own working precision and the
 * one of the enclosing window, as on the synchronous route, where the inner
 * call reads the raised precision of the engine as its precision
 * (`windowFor`). A symbol or a number operand keeps its own `N()` route, as
 * in the synchronous handler (a symbol's `N()` resolves the names of its
 * value through the ambient scope chain); a leaf has no asynchronous work.
 */
async function evaluateNAsync(
  ops: ReadonlyArray<Expression>,
  options: EvaluateHandlerOptions
): Promise<Expression | undefined> {
  const {
    engine: ce,
    signal,
    effects,
    _contextStack,
    _precisionWindow: enclosing,
  } = options;
  const opts = {
    numericApproximation: true,
    signal,
    _effects: effects,
    _contextStack,
    _precisionWindow: enclosing,
  };
  // A synchronous computation after an `await` runs with this evaluation's
  // registry, context stack and precision window in place
  // (`docs/EFFECTS-MODEL.md`, rule 3). `window` is the window of this call;
  // with none, the enclosing window applies, if any.
  const slice = <T>(fn: () => T, window?: PrecisionWindow): T =>
    runWithEvaluationEffects(
      ce,
      effects,
      fn,
      _contextStack,
      window ?? enclosing
    );
  // The precision of the engine as this call sees it: the working precision
  // of the enclosing window when there is one. Read in a slice: after an
  // `await`, the precision of the engine is the base one.
  const global = slice(() => ce.precision);
  // The window of this call: the requested digits, and the working
  // precision when it is above the precision in force, else the enclosing
  // one.
  const windowFor = (requested: number, working: number): PrecisionWindow => ({
    working: working > global ? working : enclosing?.working,
    requested,
  });
  const request: NRequest =
    ops.length < 2
      ? { kind: 'plain' }
      : resolveNRequest(await ops[1].canonical.evaluateAsync(opts));
  if (request.kind === 'invalid') return undefined;
  const raw = slice(() => ops[0].canonical);
  // The numeric value of `source`, computed inside `window`. It can run
  // after an `await`: a symbol's `N()` reads its value through the current
  // scope, so it runs as a slice.
  const numericAt = (
    source: Expression,
    window: PrecisionWindow | undefined
  ): Promise<Expression> => {
    const numericOptions = {
      ...opts,
      _effects: effects,
      _precisionWindow: window,
    };
    return numericValueAsync(source, numericOptions);
  };
  // The exact value of `source`, computed inside `window` (the synchronous
  // route evaluates it inside its window too).
  const exactAt = (
    source: Expression,
    window: PrecisionWindow
  ): Promise<Expression> =>
    source.evaluateAsync({
      signal,
      _effects: effects,
      _contextStack,
      _precisionWindow: window,
    });
  if (request.kind === 'plain') {
    const value = await numericAt(raw, enclosing);
    return slice(() => inexactResult(ce, value));
  }
  if (request.kind === 'goal')
    return evaluateToGoalAsync(
      raw,
      request.goal,
      request.request,
      numericAt,
      exactAt,
      slice,
      windowFor
    );

  const p = request.p;
  const working = p + guardDigits(p);
  const window = windowFor(p, working);
  if (working <= global) {
    // The working precision in force has the guard digits: the value is
    // rounded to `p` digits.
    const value = await numericAt(raw, window);
    return slice(
      () => inexactResult(ce, roundToSignificantDigits(value, p), p, raw),
      window
    );
  }
  // The window: the operand was computed at `working` digits, and the
  // rounding runs at `working` digits too; then the precision in force
  // decides the kind of float (`followEnginePrecision()`), outside the
  // window, as in `evaluateNResolved()`. The reference value, when the
  // rounding needs one, is computed as an awaited evaluation at the
  // precision in force, with the enclosing request of digits, and so is
  // the exact value that the rounding reads when a reference agreed with
  // the value. Whether they are needed is read in a slice: the check
  // resolves the names of the operand through the context stack. It reads
  // the operand AS WRITTEN: in the resolved operand, the value of an
  // asynchronous-only application stands as a float literal, which the
  // check would take for a fixed float of the source, where it is a float
  // the window computed, shown with the requested digits.
  const source = raw;
  const value = await numericAt(source, window);
  const needsReference = slice(
    () => asyncWindowNeedsReference(raw, global),
    window
  );
  const reference = needsReference
    ? await numericAt(source, enclosing)
    : undefined;
  const exactValue = needsReference ? await exactAt(source, window) : undefined;
  const result = slice(
    () =>
      roundWindowValue(
        ce,
        source,
        p,
        global,
        value,
        () => reference,
        () => exactValue
      ),
    window
  );
  return slice(() => followEnginePrecision(ce, result));
}

/** Whether the symbol `name` is a sequence: it has a subscript evaluator. */
function hasSubscriptEvaluate(ce: ComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  return isValueDef(def) && def.value.subscriptEvaluate !== undefined;
}

/**
 * The name that the subscripted target `base_subscript` spells, as a read of
 * `base_subscript` makes it (the `canonical` handler of `Subscript`): `x_1`
 * for an integer subscript that is not negative, `m_e` for a symbol (with its
 * written name), `E_max` for a string or a juxtaposition of symbols and
 * digits (`A_{CD}`). `undefined` for any other subscript: `x_{-1}` and
 * `T_{1/2}` make no valid name.
 */
function subscriptedName(
  base: string,
  subscript: Expression
): string | undefined {
  const part = (x: Expression): string | undefined => {
    if (isString(x)) return x.string;
    const name = writtenSymbolName(x);
    if (name !== undefined) return name;
    return compoundIndexDigits(x);
  };
  const name = part(subscript);
  if (name !== undefined && name !== '') return `${base}_${name}`;
  if (isFunction(subscript, 'InvisibleOperator')) {
    const parts = subscript.ops.map(part);
    if (parts.every((p) => p !== undefined && p !== ''))
      return `${base}_${parts.join('')}`;
  }
  return undefined;
}

/**
 * The index variable `n` and the integer `k` of a subscript `n + k`, `k + n`
 * or `n - k` (`a_{n+1}`, `a_{n-2}`), or `undefined` for any other subscript.
 * The subscript of an assignment target is held as it is written: `n - 2` is
 * `Subtract(n, 2)`, not `Add(n, -2)`.
 */
function shiftedIndex(
  subscript: Expression
): { variable: string; shift: bigint } | undefined {
  const isAdd = isFunction(subscript, 'Add');
  if (!isAdd && !isFunction(subscript, 'Subtract')) return undefined;
  if (subscript.nops !== 2) return undefined;
  const [a, b] = subscript.ops;
  const [n, k] = isAdd && !isSymbol(a) ? [b, a] : [a, b];
  const variable = isSymbol(n) ? writtenSymbolName(n) : undefined;
  if (variable === undefined) return undefined;
  const shift = asIndexInteger(k);
  if (shift === null) return undefined;
  return { variable, shift: isAdd ? shift : -shift };
}

/**
 * The value of a definition `b_{n+k} := v` (`shiftedIndex()`) written for the
 * index `n`: `v` with `n - k` for `n`. In `v`, the name `b_n` (`x_n` in
 * `x_{n+1} := 2 x_n`) is the term `b_{n-k}` of the sequence, unless the host
 * or the program defined that name.
 */
function shiftedValue(
  ce: ComputeEngine,
  base: string,
  { variable, shift }: { variable: string; shift: bigint },
  value: Expression
): Expression {
  const index = ce.function('Add', [ce.symbol(variable), ce.number(-shift)]);
  const rules: Record<string, Expression> = { [variable]: index };
  const term = `${base}_${variable}`;
  if (!isHostDefinedName(ce, term))
    rules[term] = ce.function('Subscript', [ce.symbol(base), index]);
  return value.subs(rules);
}

/**
 * The error of a target `b_s := v` whose subscript `s` is an expression of
 * the index variable `n` that defines no sequence (`b_{2n}`, or `b_{n+1}`
 * when `v` does not use `n`).
 */
function invalidSequenceSubscript(
  ce: ComputeEngine,
  target: Expression,
  base: string,
  variable: string
): Expression {
  const bare = ce.box(['Subscript', { sym: base }, { sym: variable }], {
    form: 'raw',
  }).latex;
  return ce.error([
    'invalid-sequence-subscript',
    `The subscript of \`${target.latex}\` is neither an index variable nor ` +
      `an index variable plus or minus an integer that the value uses. ` +
      `Define the sequence for the index \`${variable}\`, as in ` +
      `\`${bare} := \\ldots\``,
  ]);
}

/**
 * What the base `b` of an assignment `b_s := v` is, when `b` is bound in the
 * current scope: a `sequence` (a subscript evaluator, or a recurrence that
 * waits for its base cases in this scope), a `function` (one with a
 * definition: `f(x) := x^2`, not only a declared type) or a `list` (an
 * indexed collection, by its value or its declared type). Otherwise
 * `undefined`: the base does not count, and `b_s` is a name or defines a new
 * `b` (`assignSteps()`).
 *
 * A binding of an enclosing scope and the names of the library do not
 * count: `x_1 := 5` in a block defines the name `x_1` even when the program
 * has a list `x`, and `N_0 := 100` defines `N_0`. A base bound to another
 * value (a number) does not count either. The `canonical` handler of
 * `Subscript` reads `f_3` as `f(3)` by the same test.
 *
 * The scope of a binder (`Sum`, `Product`, a loop: a scope with
 * `binderNames`) is not a scope of the program: the test reads the first
 * scope above it that is not one, unless the binder binds `name`. So
 * `\sum_{n=1}^{3} f_n` reads `f(n)`, as `f_1 + f_2 + f_3` does.
 */
function subscriptBaseKind(
  ce: ComputeEngine,
  name: string
): 'sequence' | 'function' | 'list' | undefined {
  let scope = ce.context.lexicalScope;
  while (
    !scope.bindings.has(name) &&
    (scope.binderNames !== undefined || scope.noAutoDeclare === true) &&
    scope.parent
  )
    scope = scope.parent;
  if (_hasPendingRecurrence(ce, name, scope)) return 'sequence';
  const def = scope.bindings.get(name);
  if (def === undefined) return undefined;
  // A function declared with a signature and no handler has no definition:
  // `Subscript(h, 2)` is the name `h_2`, as when `h` is declared with the
  // type `function`.
  if (isOperatorDef(def))
    return isDefinedOperator(def) ? 'function' : undefined;
  if (!isValueDef(def)) return undefined;
  const binding = def.value;
  if (binding.macro !== undefined) return undefined;
  if (binding.subscriptEvaluate !== undefined) return 'sequence';
  const value = binding.value;
  if (isFunction(value, 'Function')) return 'function';
  if (
    value?.isIndexedCollection === true ||
    (value === undefined &&
      collectionElementType(binding.type.type) !== undefined)
  )
    return 'list';
  return undefined;
}

/**
 * Declare `name` in the current scope when an enclosing scope (not the
 * system scope) binds it, so that a definition of `name` here does not
 * change the binding of the enclosing scope.
 */
function shadowEnclosingBinding(ce: ComputeEngine, name: string): void {
  const scope = ce.context.lexicalScope;
  if (scope.bindings.has(name)) return;
  const system = ce.contextStack[0]?.lexicalScope;
  for (let s = scope.parent; s && s !== system; s = s.parent) {
    if (s.bindings.has(name)) {
      ce.declare(name, 'unknown');
      return;
    }
  }
}

/**
 * The evaluation of `Assign(target, value)`, as a generator that yields the
 * held value operand each time it needs it evaluated (`OperandSteps`). The
 * `evaluate` and `evaluateAsync` handlers of `Assign` drive it.
 */
function* assignSteps(
  ce: ComputeEngine,
  op1: Expression,
  op2: Expression,
  numericApproximation: boolean | undefined
): OperandSteps<Expression | undefined> {
  // Every name the assignment binds: the symbol target, each leaf of a
  // destructuring tuple (`(a, Missing) := t`), and the base of a
  // sequence definition (`Missing_0 := 1`).
  const boundNames = isFunction(op1, 'Tuple')
    ? tuplePatternNames(op1)
    : isFunction(op1, 'Subscript')
      ? [sym(op1.op1)]
      : [sym(op1)];
  for (const name of boundNames) {
    const refused =
      absenceMarkerBindingError(ce, name) ?? moduleBindingError(ce, name);
    if (refused !== undefined) return refused;
  }
  // A symbol target, or a leaf of a destructuring tuple, that is a local
  // whose `Declare` has not run yet.
  if (!isFunction(op1, 'Subscript'))
    for (const name of boundNames) {
      const refused = writeBeforeInitializationError(ce, name);
      if (refused !== undefined) return refused;
    }
  //
  // A subscripted target, `b_s := v` (`Subscript(b, s)`). What it means
  // depends on the base `b` (`subscriptBaseKind()`):
  // - an existing name `b_s` takes the assignment;
  // - a base bound in the current scope to a sequence (or with a pending
  //   recurrence there) gets a base case or a recurrence, to a list or to a
  //   function it is an error;
  // - otherwise, when the subscript is a symbol that the value uses
  //   (`f_n := 2n + 1`, `F_n := F_{n-1} + F_{n-2}`), the assignment defines
  //   the function or the sequence `b`, and when it is not, `b_s` is a name:
  //   `x_1 := 5` and `m_e := 9.11 \times 10^{-31}` define `x_1` and `m_e`.
  //   A subscript `n + k` (`k` an integer) is the index `n`, with `n - k`
  //   for `n` in the value (`x_{n+1} := 2 x_n` is `x_n := 2 x_{n-1}`); any
  //   other expression of an index variable (`x_{2n}`) is an error.
  // Multi-index targets (`P_{n,k}`) define sequences.
  //
  if (isFunction(op1, 'Subscript') && sym(op1.op1)) {
    const seqName = sym(op1.op1)!;
    const subscript = op1.op2;

    // A name wins over its base: an existing name `b_s` that the host or
    // the program declared or assigned takes the assignment, also when `b`
    // is defined later. Documents use `f` and `f_x` as unrelated names. A
    // name that the engine only inferred from an earlier read does not
    // count (`isHostDefinedName()`).
    const joinedName = subscriptedName(seqName, subscript);
    if (joinedName !== undefined && isHostDefinedName(ce, joinedName)) {
      const refused = writeBeforeInitializationError(ce, joinedName);
      if (refused !== undefined) return refused;
      // The value is prepared as on the symbol route below
      // (`assignedValue`): a lazy collection of the value reads the locals
      // of the loops and blocks that `joinedName` outlives with their
      // values now.
      const val = assignedValue(ce, yield op2, undefined, { code: op2 });
      // Errors surface as VALUES on this route, exactly as on the
      // regular symbol-assignment path below.
      try {
        ce.assign(joinedName, val);
      } catch (e) {
        if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
        if (isTypeCompatibilityError(e)) return refusedValueError(ce, e, val);
        throw e;
      }
      return val;
    }

    //
    // Check for multi-index subscript: P_{n,k}
    // Parser produces: Subscript(P, Sequence(n, k))
    // When non-canonical, it may be wrapped in Delimiter:
    //   Subscript(P, Delimiter(Sequence(n, k), ","))
    //
    let multiSub = subscript;
    if (isFunction(multiSub, 'Delimiter')) multiSub = multiSub.op1;
    if (isFunction(multiSub, 'Sequence')) {
      const subscript = multiSub;
      const indices = subscript.ops;

      // Case M1: All numeric → multi-index base case
      // e.g., P_{0,0} := 1
      if (indices.every((op) => isNumber(op) && Number.isInteger(op.re))) {
        const key = indices.map((op) => op.re).join(',');
        addMultiIndexBaseCase(ce, seqName, key, yield op2);
        return ce.Nothing;
      }

      // Extract variable names from indices
      // For symbols: use the symbol name
      // For numbers: use the number as string
      // For expressions: try to extract the variable
      const indexVars: string[] = [];
      let hasSymbols = false;
      let allValid = true;

      for (const idx of indices) {
        if (isSymbol(idx)) {
          indexVars.push(idx.symbol);
          hasSymbols = true;
        } else if (isNumber(idx) && Number.isInteger(idx.re)) {
          indexVars.push(String(idx.re));
        } else {
          // Complex expression - try to extract variable
          const v = extractIndexVariable(idx);
          if (v) {
            indexVars.push(v);
            hasSymbols = true;
          } else {
            allValid = false;
            break;
          }
        }
      }

      if (allValid && indexVars.length === indices.length) {
        if (containsSelfReference(op2, seqName)) {
          // Case M2: Recurrence with self-reference
          // e.g., P_{n,k} := P_{n-1,k-1} + P_{n-1,k}
          // Only use symbol variables for the recurrence
          const recurrenceVars = indices
            .map((idx) => sym(idx))
            .filter((s): s is string => s !== undefined);

          if (recurrenceVars.length > 0) {
            addMultiIndexRecurrence(ce, seqName, recurrenceVars, op2);
            return ce.Nothing;
          }
        } else if (hasSymbols) {
          // Case M3: Pattern base case (no self-reference)
          // e.g., P_{n,0} := 1 or P_{n,n} := 1
          const key = indexVars.join(',');
          addMultiIndexBaseCase(ce, seqName, key, yield op2);
          return ce.Nothing;
        }
      }

      // Fallback for multi-index: if we couldn't handle it, continue
    }

    // A shifted index `n + k` (`k` an integer) is read as the index `n`, with
    // `n - k` for `n` in the value: `a_{n+1} := a_{n-1} + 10` is
    // `a_n := a_{n-2} + 10`, and `x_{n+1} := 2 x_n` is `x_n := 2 x_{n-1}`.
    const shift = shiftedIndex(subscript);
    const index = shift ? ce.symbol(shift.variable) : subscript;
    const value = shift ? shiftedValue(ce, seqName, shift, op2) : op2;

    // A symbol subscript that the value uses defines a function or a
    // sequence `b` (`f_n := 2n + 1`). The value is read as it is written, so
    // `e` and `i` in it are the constants, not the subscript: `m_e := e^2`
    // defines the name `m_e`.
    const indexName = isSymbol(index) ? writtenSymbolName(index) : undefined;
    const isFamily =
      indexName !== undefined && value.references.includes(indexName);

    const kind = subscriptBaseKind(ce, seqName);
    if (kind === 'list')
      return ce.error(['assignment-to-list-element', 'ReplaceAt']);
    // A shifted index that the value does not use (`g_{n+1} := 5`) makes no
    // name, and defines no function or sequence.
    if (shift && !isFamily)
      return invalidSequenceSubscript(ce, op1, seqName, shift.variable);
    // A function of the scope: a family definition replaces it (`f_n := 3n`
    // after `f_n := 2n + 1`), and any other target is its value at one point.
    if (kind === 'function' && !isFamily)
      return ce.error([
        'assignment-to-function-value',
        `\`${seqName}\` is a function, and \`${op1.latex}\` is its value at ` +
          `\`${subscript.latex}\`, which an assignment cannot change. ` +
          `Use another name`,
      ]);

    // The base does not count: the target is the name `b_s`, or a family
    // definition of a new function or sequence `b` in the current scope.
    const local = kind === undefined || kind === 'function';
    if (kind === undefined) {
      if (!isFamily && joinedName !== undefined)
        return yield* assignSteps(
          ce,
          ce.symbol(joinedName),
          op2,
          numericApproximation
        );
      // A subscript that makes no name: not a symbol, not a non-negative
      // integer and not an expression of an index variable (`a_{2n}`, an
      // error below). A symbol name admits only identifier
      // characters, so `T_{1/2}` and `x_{-1}` have none.
      if (
        indexName === undefined &&
        (isNumber(subscript) || extractIndexVariable(subscript) === undefined)
      )
        return ce.error([
          'invalid-subscripted-name',
          `The subscript of \`${op1.latex}\` makes no valid name. ` +
            `Write the subscript as text, as in \`${seqName}_{\\text{a}}\``,
        ]);
    }

    // Case 1: Numeric subscript of a sequence → base case
    // e.g., L_0 := 1, F_1 := 1
    if (isNumber(subscript) && Number.isInteger(subscript.re)) {
      const index = subscript.re;
      const value = yield op2;
      addSequenceBaseCase(ce, seqName, index, value);
      return ce.Nothing;
    }

    // Case 2: Symbol subscript → check for self-reference
    // e.g., a_n := a_{n-1} + 1  vs  f_n := 2*n + 1
    if (isSymbol(index)) {
      const indexVar = index.symbol;

      if (containsSelfReference(value, seqName)) {
        // Sequence recurrence definition
        addSequenceRecurrence(ce, seqName, indexVar, value, local);
        return ce.Nothing;
      } else {
        // Function definition (no self-reference)
        // Convert to: f(n) := expr
        const fnDef = ce.function('Function', [value, ce.symbol(indexVar)]);
        if (local) shadowEnclosingBinding(ce, seqName);
        ce.assign(seqName, fnDef);
        return ce.Nothing;
      }
    }

    // Any other expression of an index variable (`c_{2n}`, `c_{n/2}`) does
    // not define a sequence: the terms that it gives are not all the terms
    // of the sequence.
    const indexVar = isFunction(subscript)
      ? extractIndexVariable(subscript)
      : undefined;
    if (indexVar !== undefined)
      return invalidSequenceSubscript(ce, op1, seqName, indexVar);

    // Fallback: treat as regular assignment to compound symbol
    // This shouldn't normally happen with well-formed input
  }

  //
  // `Assign((x, y), v)` — a destructuring assignment (`(x, y) := v`).
  // The same pattern grammar as the destructuring `let` (a raw Tuple of
  // bare symbols, `_` to skip a position, nested tuple patterns), but it
  // WRITES the targets rather than declaring them, so an existing
  // binding keeps its identity and its declared type.
  //
  // The RHS is evaluated ONCE, up front, before any target is written —
  // that is what makes the swap `(a, b) := (b, a)` mean what it reads.
  //
  // The write is ATOMIC, like the destructuring `let`'s: every leaf is
  // pre-validated against its target's existing binding (`assertAssignable`
  // — a `const` target, a value that does not fit a declared type) in a
  // read-only pass over the whole pattern, so a rejection on a LATER leaf
  // no longer leaves an earlier one written. Assignment failure preserves
  // the prior values (unlike `let`, where the names stay unbound).
  //
  // A leaf can also be a cell (`a[i]`) or a field (`p.x`). The receivers and
  // the positions of these leaves are evaluated first, left to right, as
  // the receiver of a single store is evaluated before its value: in
  // `(i, a[i]) := (2, 5)`, the cell is the one at the old `i`.
  //
  if (isFunction(op1, 'Tuple')) {
    const places: AssignmentPlace[] = [];
    const listElements = new Map<Expression, string>();
    const leaves = tuplePatternPlaces(op1);
    for (const leaf of leaves) {
      const resolved = yield* placeSteps(ce, leaf, numericApproximation);
      if (!('place' in resolved)) return resolved.refused;
      places.push(resolved.place);
      if (resolved.place.list) listElements.set(leaf, resolved.place.list.name);
    }
    // One node can be two leaves, one of them a cell: both are then cells.
    places.forEach((place, i) => {
      if (place.list === undefined) listElements.delete(leaves[i]);
    });
    // The whole right-hand side is prepared for storage
    // (`assignedValue`) once, before any target is written: the
    // assignment is simultaneous, so a leaf reads the variables of the
    // run as they were before the statement. In `(x, r) := (100, If(x >
    // y, x, 0))` the second leaf stores the old `x`, not `100`.
    let val = assignedValue(ce, yield op2, op1, { listElements, code: op2 });
    for (const name of tuplePatternNames(op1))
      if (name !== undefined)
        val = listCollectionsBeforeAssignment(ce, name, val);
    const err = bindTuplePattern(
      ce,
      op1,
      val,
      (name, el) => {
        // As in the scalar path below: a violated effect contract or a
        // declared-type mismatch is not installed and surfaces as an
        // error VALUE, even though the host `ce.assign` throws. Still
        // reached for the residuals `assertAssignable` leaves to the
        // install (a function literal, an operator-slot target).
        try {
          // Each leaf is a part of the value prepared above.
          ce.assign(name, el);
        } catch (e) {
          if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
          if (isTypeCompatibilityError(e)) return refusedValueError(ce, e, el);
          throw e;
        }
        return null;
      },
      (name, el) => {
        try {
          assertAssignable(ce, name, el);
        } catch (e) {
          if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
          if (isTypeCompatibilityError(e)) return refusedValueError(ce, e, el);
          // Any other rejection — the `const` target's plain `Error` —
          // propagates exactly as the sequential write's did, but now
          // before any target was written.
          throw e;
        }
        return null;
      },
      places
    );
    return err ?? val;
  }

  // A property write, unqualified (`p.x = v`) or restricted to one protocol
  // (`p.(Nameable.name) = v`).
  if (
    isFunction(op1, 'Field') ||
    (isFunction(op1, 'ProtocolProperty') && op1.nops === 3)
  ) {
    const resolved = yield* propertyPlace(ce, op1, numericApproximation);
    if (!('place' in resolved)) return resolved.refused;
    return resolved.place.write(storedPart(ce, yield op2, op2));
  }

  // A store of a cell, `Assign(At(x, p…), v)` (`cellAssignSteps()`).
  if (isFunction(op1, 'At') && op1.nops >= 2)
    return yield* cellAssignSteps(
      ce,
      op1.ops[0],
      op1.ops.slice(1),
      op2,
      numericApproximation
    );

  // Regular symbol assignment
  // The LHS is held RAW on purpose: it is a NAME, not a reference. Read
  // the name directly; `evaluate()` is only the fallback for a non-symbol
  // LHS that computes one. (A raw symbol now evaluates through its
  // canonical form — see `BoxedSymbol._canonicalToEvaluate()` — so
  // evaluating a symbol LHS would read its VALUE and the assignment would
  // silently vanish.)
  const symbol = isSymbol(op1) ? op1 : op1.evaluate();
  const symbolName = sym(symbol);
  if (!symbolName) return undefined;
  // A rebinding of a list element, `xs := ReplaceAt(xs, i, v)`: its value is
  // evaluated once, as any other value, and a write that failed is not
  // stored (`elementRebindingFailure()`).
  const rebinding = isElementRebinding(op2, symbolName);
  let selectionResult: Expression | undefined;
  // The element-write form `a = ReplaceAt(a, p…, v)` of a name that holds
  // an array (a structural form, or a name whose type changed after the
  // canonical form was made) is the store of a cell: the array that the
  // name holds now is the root, read with no effect before anything is
  // evaluated, and the positions and the value are evaluated once each, in
  // that order (`cellAssignSteps()`). `a` is not rebound.
  if (
    rebinding &&
    isFunction(op2, 'ReplaceAt') &&
    op2.nops >= 3 &&
    isSymbol(op2.op1)
  ) {
    const held = op2.op1.value;
    if (
      held !== undefined &&
      !isDictionary(held) &&
      op2.ops.slice(1, -1).some(isMultiPosition)
    ) {
      const result = yield* selectionWrite(
        held,
        op2.ops.slice(1, -1),
        op2.ops[op2.nops - 1],
        false,
        op2.op1
      );
      if (!result.isValid) return result;
      selectionResult = result;
    } else if (held !== undefined && isMutableArray(held))
      return yield* cellAssignSteps(
        ce,
        op2.op1,
        op2.ops.slice(1, -1),
        op2.ops[op2.nops - 1],
        numericApproximation,
        held
      );
  }
  const isComputedFromVariable = isSumOfVariable(ce, op2);
  // `c = "a"` where `c` was declared `character` — see
  // `narrowDeclaredCharacter`. The narrowed character IS the assigned
  // value, so it replaces the evaluation of the operand. The `isString`
  // test is repeated here so that the scope-chain walk
  // `declaredTypeOfSymbol` performs is skipped for every assignment
  // whose right-hand side is not a literal string, which is nearly all
  // of them (`x = x + 1` in a loop body).
  let val =
    (isString(op2)
      ? narrowDeclaredCharacter(ce, declaredTypeOfSymbol(ce, symbolName), op2)
      : undefined) ??
    assignedValue(ce, selectionResult ?? (yield op2), symbol, {
      isComputedFromVariable,
      code: op2,
    });
  // A property write in VALUE position — `x = ProtocolProperty(P, "n",
  // p, v)`, which a hand-built expression can spell — that was REFUSED
  // (a readonly property, a non-object receiver, a missing
  // implementation) must not be stored under `x`: the error is the value
  // of the statement, exactly as on the field-target route above.
  if (!val.isValid && isFunction(op2, 'ProtocolProperty')) return val;
  if (rebinding) {
    const failed = elementRebindingFailure(ce, symbolName, val);
    if (failed !== undefined) return failed;
  }
  val = listCollectionsBeforeAssignment(ce, symbolName, val);
  // Read before the write: `x := x − 10` computes from the entry of `x`.
  const exactSource = assignedExactSource(ce, symbolName, op2, val);
  // A violated definition-annotation contract (an explicit effect
  // annotation the body's inferred effects do not fit) is not installed
  // and surfaces as an `incompatible-type` error VALUE — the same shape
  // and channel as the call-boundary type check. See "Definition-
  // annotation check" in `docs/EFFECTS-MODEL.md`.
  //
  // A declared-TYPE mismatch (and the minted-constructor guard) takes
  // the same channel: errors are values for a program, even though the
  // host `ce.assign` keeps throwing. When the refused value is itself an
  // error, that error is the value of the assignment
  // (`refusedValueError()`).
  try {
    const binding = ce.lookupDefinition(symbolName);
    // A Function assigned to a fixed arrow still needs ce.assign's
    // signature reconciliation and effect check before the slot is written.
    if (
      binding !== undefined &&
      isValueDef(binding) &&
      binding.value._programVariable &&
      !(
        isFunction(val, 'Function') &&
        (binding.value._fixedInitializationType
          ? signatureArms(binding.value.type.type) !== undefined
          : containsSignatureArm(binding.value.type.type))
      )
    ) {
      const local = binding.value;
      if (local.isConstant || isDeclaredLocal(local)) {
        if (assertAssignable(ce, symbolName, val) === 'overlap')
          noteOverlapAdmitted(val);
      } else {
        const mismatch = localAssignmentMismatch(ce, symbolName, val.type, val);
        if (mismatch !== undefined) return mismatch;
      }
      ce._setSymbolValue(symbolName, val);
    } else ce.assign(symbolName, val);
    // Recorded only when the activation holds the written value, as for
    // `Declare`: the entry stands for the value it is bound to.
    if (exactSource !== undefined && exactSource.def.value === val)
      setExactValueSource(
        exactSource.def,
        ce.context.lexicalScope,
        exactSource.source
      );
  } catch (e) {
    if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
    if (isTypeCompatibilityError(e)) return refusedValueError(ce, e, val);
    // As in `DefineFunction`: the assignment is installed, but a
    // definition that waited on this name could not be rebuilt.
    if (isDependentRebuildError(e)) return e.errorValue;
    throw e;
  }
  return val;
}

/**
 * The exact expression behind the float `val` that an assignment writes to
 * the parameter or local `name` of a running user function, with the
 * definition of `name`, or `undefined`.
 *
 * A jump near its point re-reads the exact source that the activation
 * records for a parameter or a local (`exact-argument-source.ts`). An
 * assignment replaces the value, and the entry of the old value no longer
 * stands for it. When the written expression `value` computes from
 * recorded entries (`exactSourceOfComputed`), its exact source is recorded
 * for the new value: with `x := x − 10` in the body, `Floor(x)` near the
 * jump reads the argument minus 10, not the float of it. Read before the
 * write, which changes the entry of `x`.
 */
function assignedExactSource(
  ce: ComputeEngine,
  name: string,
  value: Expression,
  val: Expression
): { def: BoxedValueDefinition; source: Expression } | undefined {
  if (!isNumber(val) || val.isExact) return undefined;
  const def = ce.lookupDefinition(name);
  if (
    def === undefined ||
    !isValueDef(def) ||
    activationRecordOf(def.value, ce.context.lexicalScope) === undefined
  )
    return undefined;
  const source = exactSourceOfComputed(ce, value);
  return source === undefined ? undefined : { def: def.value, source };
}

/**
 * True when `value` rebinds an element of the variable `name`: a `ReplaceAt`
 * whose collection operand is the symbol `name`, or another such `ReplaceAt`
 * (`ReplaceAt(ReplaceAt(xs, 1, a), 2, b)`). The LaTeX parser reads
 * `L[k] \coloneq v`, and the Epsil parser reads `xs[i] = v`, as
 * `Assign(L, ReplaceAt(L, k, v))`; the same assignment written in MathJSON
 * is the same rebinding (user decision 2026-11-06). Any other `ReplaceAt`
 * keeps the result that `ReplaceAt` documents: `ReplaceAt([1, 2], 5, 1)`
 * alone, `y := ReplaceAt(L, 5, 1)`, an argument.
 */
function isElementRebinding(value: Expression, name: string): boolean {
  let node: Expression = value;
  while (isFunction(node, 'ReplaceAt') && node.nops >= 3) {
    if (sym(node.op1) === name) return true;
    node = node.op1;
  }
  return false;
}

/**
 * The static type of the name `name` where an assignment canonicalizes: the
 * type of the parameter of the function literal that binds it, or of its
 * value definition. `undefined` for a name with no value definition.
 */
function staticTypeOfName(ce: ComputeEngine, name: string): Type | undefined {
  const parameter = ce._isFunctionLiteralParameter(name)
    ? ce.symbol(name).valueDefinition
    : undefined;
  const def = parameter === undefined ? ce.lookupDefinition(name) : undefined;
  const target =
    parameter ?? (def !== undefined && isValueDef(def) ? def.value : undefined);
  return target?.type.type;
}

/**
 * True when a base of the element write of `name` with `depth` positions
 * can be an array: `name`, or for `depth` 2 or more an element of an
 * indexed collection on the path, has a type that is not provably disjoint
 * from `array` (an untyped name, `any`, a union with an array, an array). A
 * base whose type is disjoint from `array` and is not an indexed collection
 * (a dictionary, a record, an object, a number) ends the path: the write
 * keeps the element-write form `Assign(x, ReplaceAt(x, …))`, with the static
 * error that `ReplaceAt` gives it.
 */
function elementPathMayMeetArray(
  ce: ComputeEngine,
  name: string,
  depth: number
): boolean {
  let t = staticTypeOfName(ce, name);
  for (let level = 0; level < depth; level++) {
    if (t === undefined || !provablyDisjoint(t, 'array')) return true;
    if (!isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE)) return false;
    if (level < depth - 1) t = collectionElementType(t);
  }
  return false;
}

/**
 * The canonical form of `Assign(At(x, p1, …, pk), value)`, the store of a
 * cell (`cellAssignSteps()`), with `x` (`root`), the positions and `value`
 * as written.
 *
 * With `x` a name: an assignment to a name that no scope declares is the
 * static error `assignment-to-undeclared-variable`, as for `x = v`, and when
 * no base on the path can be an array (`elementPathMayMeetArray()`), the
 * canonical form is the element write `Assign(x, ReplaceAt(x, p1, …, pk,
 * value))`: of a list variable when the types prove that every base is a
 * list, so that one form of a list write reaches the static checks, the
 * effects and the compiler, and otherwise with the static error of that form
 * (`d["x"] = 5` with `d` a dictionary).
 */
function canonicalCellAssign(
  ce: ComputeEngine,
  root: Expression,
  positions: ReadonlyArray<Expression>,
  value: Expression
): Expression {
  const name = sym(root);
  if (name !== undefined) {
    if (
      name !== 'Nothing' &&
      isInBodyOrBranch() &&
      !isDeclaredForAssignment(ce, name) &&
      !ce._isShadowedParameter(name)
    )
      return ce.error(['assignment-to-undeclared-variable', name]);
    if (!elementPathMayMeetArray(ce, name, positions.length))
      return ce.function('Assign', [
        root,
        ce._fn('ReplaceAt', [root, ...positions, value], { canonical: false }),
      ]);
  }
  return ce._fn('Assign', [
    canonicalCell(ce, root, positions),
    value.canonical,
  ]);
}

/** The canonical form of the cell `At(root, …positions)` that an assignment
 * stores into. */
function canonicalCell(
  ce: ComputeEngine,
  root: Expression,
  positions: ReadonlyArray<Expression>
): Expression {
  // The last position names one cell: a range or a list of indexes, which
  // a read takes, is `incompatible-type` here, as for a list variable.
  const ops = positions.map((p) => p.canonical);
  for (const position of ops)
    if (position.isValid && isFilterSelectorType(position.type.type))
      return ce.typeError('integer', position.type, position);
  const last = ops[ops.length - 1];
  if (
    last.isValid &&
    !isString(last) &&
    isSubtype(last.type.type, INDEXED_COLLECTION_SHAPE_TYPE)
  )
    ops[ops.length - 1] = ce.typeError('integer', last.type, last);
  return ce.function('At', [root, ...ops]);
}

/**
 * The pattern of a destructuring assignment with each leaf that is a cell or
 * a field (`isStoredPlace()`) in the form that a single store gives it: a
 * cell is a canonical `At`, also of a list variable, and a property target
 * stays as written. The names stay raw symbols, and so does the `Tuple`. The
 * result is the pattern itself when it has no cell, and the static error of
 * a leaf that cannot be assigned.
 */
function canonicalAssignmentPattern(
  ce: ComputeEngine,
  pattern: Expression & FunctionInterface
): Expression {
  const ops: Expression[] = [];
  for (const leaf of pattern.ops) {
    let op = leaf;
    if (isFunction(leaf, 'Tuple')) op = canonicalAssignmentPattern(ce, leaf);
    else if (isFunction(leaf, 'At') && leaf.nops >= 2) {
      const name = sym(leaf.op1);
      if (
        name !== undefined &&
        name !== 'Nothing' &&
        isInBodyOrBranch() &&
        !isDeclaredForAssignment(ce, name) &&
        !ce._isShadowedParameter(name)
      )
        return ce.error(['assignment-to-undeclared-variable', name]);
      if (!leaf.isCanonical)
        op = canonicalCell(ce, leaf.op1, leaf.ops.slice(1));
    } else if (isFunction(leaf, 'Field') && !objectLayoutOwnsField(ce, leaf)) {
      const verdict = fieldAssignmentVerdict(ce, leaf);
      if (verdict !== undefined && verdict !== 'defer') return verdict;
    }
    if (op.operator === 'Error') return op;
    ops.push(op);
  }
  if (ops.every((op, i) => op === pattern.ops[i])) return pattern;
  return ce._fn('Tuple', ops, {
    canonical: false,
    metadata: { sourceOffsets: pattern.sourceOffsets },
  });
}

/**
 * The evaluation of `Assign(At(x, p1, …, pk), value)`, the store of a cell
 * (spec `docs/plans/2026-11-25-mutable-arrays-spec.md`, section 6, "The base
 * of a store"). The base is `x` when `k` is 1 and `At(x, p1, …, p(k−1))`
 * otherwise; `x`, each position and the value are evaluated once, in that
 * order, the value last.
 *
 * - The base is an array: the value is stored at `pk` (`BoxedArray._store()`),
 *   and the value of the assignment is the value given. An index that is 0,
 *   not an integer or out of range is the error `out-of-range`, and a value
 *   that the cell type does not hold is `incompatible-type`.
 * - `x` is a name and no base on the path is an array: the element write of
 *   a list variable, `Assign(x, ReplaceAt(x, p1, …, pk, value))`, as the
 *   element-write form evaluates, with its errors.
 * - Otherwise: the error `immutable-value-assignment` (`s.px[2] = 9` with
 *   `px` a list field, `a[i][j] = v` with `a` an `array<list<integer>>`).
 *
 * `rootValue`, when given, is the value of `x`, read by the caller, and `x`
 * is not evaluated.
 */
function* cellAssignSteps(
  ce: ComputeEngine,
  root: Expression,
  positions: ReadonlyArray<Expression>,
  value: Expression,
  numericApproximation: boolean | undefined,
  rootValue?: Expression
): OperandSteps<Expression | undefined> {
  const cell = yield* cellSteps(ce, root, positions, rootValue);
  if ('refused' in cell) return cell.refused;
  if ('array' in cell) {
    const isComputedFromVariable = isSumOfVariable(ce, value);
    return storeCell(
      ce,
      cell.array,
      cell.index,
      storedPart(ce, yield value, value, isComputedFromVariable)
    );
  }
  return yield* assignSteps(
    ce,
    root,
    ce._fn('ReplaceAt', [root, ...cell.indexes, value]),
    numericApproximation
  );
}

/**
 * The cell that `At(x, p1, …, pk)` names as the target of a store
 * (`cellAssignSteps()`): `x` (`root`), then each position, are evaluated
 * once. The result is the array and the index of the cell, the evaluated
 * positions of an element of the list variable `x`, or the error of a target
 * that cannot be stored into.
 */
function* cellSteps(
  ce: ComputeEngine,
  root: Expression,
  positions: ReadonlyArray<Expression>,
  rootValue?: Expression
): OperandSteps<
  | { array: Expression & ArrayInterface; index: Expression }
  | { indexes: Expression[] }
  | { refused: Expression }
> {
  const k = positions.length;
  let base = rootValue ?? (yield root);
  if (base.operator === 'Error') return { refused: base };
  let metArray = isMutableArray(base);
  const indexes: Expression[] = [];
  for (let j = 0; j < k; j++) {
    const index = yield positions[j];
    if (index.operator === 'Error') return { refused: index };
    indexes.push(index);
    if (j === k - 1) break;
    base = yield ce._fn('At', [base, index]);
    if (base.operator === 'Error') return { refused: base };
    if (isMutableArray(base)) metArray = true;
  }
  if (isMutableArray(base)) return { array: base, index: indexes[k - 1] };
  if (isSymbol(root) && !metArray) return { indexes };
  return { refused: immutableCellAssignmentError(ce, base) };
}

/**
 * A cell or a field that an assignment stores into, with its receiver and its
 * positions evaluated. `refusal()` gives the error that `write()` would give
 * for a value, when it can be known without a write; `undefined` otherwise.
 * `written` holds the variables that earlier leaves of the pattern write, each
 * with the fewest positions of such a write (0 for the name itself).
 * `write()` stores a value and gives the value of the assignment. `list` is
 * the variable of a list element, with the number of its positions.
 */
type AssignmentPlace = {
  list?: { name: string; depth: number };
  refusal: (
    value: Expression,
    written: ReadonlyMap<string, number>
  ) => Expression | undefined;
  write: (value: Expression) => Expression | undefined;
};

/** A resolved place, or the result of an assignment to a target that cannot
 * be stored into: an error, or `undefined` when the assignment stays
 * symbolic. */
type ResolvedPlace =
  { place: AssignmentPlace } | { refused: Expression | undefined };

/**
 * The place of `leaf`, a leaf of a destructuring assignment that is a cell or
 * a field (`isStoredPlace()`). Its receiver and its positions are evaluated
 * here, once, and nothing is written. An element of a list variable `x` is
 * written as the assignment `x := ReplaceAt(x, …)`, with the list that `x`
 * holds at the write, so `(x[1], x[2]) := (x[2], x[1])` changes both elements.
 */
function* placeSteps(
  ce: ComputeEngine,
  leaf: Expression,
  numericApproximation: boolean | undefined
): OperandSteps<ResolvedPlace> {
  if (!isFunction(leaf, 'At'))
    return yield* propertyPlace(ce, leaf, numericApproximation);
  const root = leaf.ops[0];
  const cell = yield* cellSteps(ce, root, leaf.ops.slice(1));
  if ('refused' in cell) return cell;
  if ('array' in cell) {
    const { array, index } = cell;
    return {
      place: {
        refusal: (v) => cellStoreRefusal(ce, array, index, v),
        write: (v) => storeCell(ce, array, index, v),
      },
    };
  }
  const name = sym(root)!;
  const replaced = (list: Expression, v: Expression): Expression =>
    ce._fn('ReplaceAt', [list, ...cell.indexes, v]);
  return {
    place: {
      list: { name, depth: cell.indexes.length },
      refusal: (v, written) => {
        const list = root.evaluate();
        try {
          // The value that the variable holds fits its type: this finds a
          // constant and an imported name.
          assertAssignable(ce, name, list);
        } catch (e) {
          if (isTypeCompatibilityError(e))
            return typeCompatibilityErrorValue(ce, e);
          throw e;
        }
        // In `(l, l[3]) := v` the element is one of the new list: its position
        // is checked at the write. In `(m[1], m[1][3]) := v` the row can be a
        // new one. A write with as many positions as this one changes no
        // length, so the position in `(l[1], l[5]) := v` is checked here.
        if ((written.get(name) ?? Infinity) < cell.indexes.length)
          return undefined;
        // The `ReplaceAt` is not evaluated, so the list is not copied: its
        // positions are checked. `ReplaceAt` adds a key to a dictionary, so
        // a key has no bounds to check.
        if (isDictionary(list)) return undefined;
        const refused = elementRebindingFailure(ce, name, replaced(list, v));
        if (refused !== undefined) return refused;
        // `l["a"]`, with `l` a list.
        const [index] = cell.indexes;
        return cell.indexes.length === 1 &&
          (index.type.matches('string') || index.type.matches('boolean'))
          ? ce.typeError('integer', index.type, index)
          : undefined;
      },
      write: (v) =>
        runOperandSteps(
          assignSteps(ce, root, replaced(root, v), numericApproximation)
        ),
    },
  };
}

/**
 * The place of the property target `target`: `Field(base, name)` (`p.x`), or
 * `ProtocolProperty(P, name, base)` (`p.(P.x)`), a store restricted to the
 * protocol `P`.
 *
 * The receiver is evaluated exactly once, here, before the value of the
 * assignment, and the same value is given to every route below: a receiver
 * is an arbitrary expression and may carry effects (`nextItem().field = v`).
 * Everything that can refuse the write without the value is asked here too,
 * so a refused write costs the right-hand side nothing: `p.name = bump()` on
 * a `readonly` property, or on a receiver that nothing can be stored into,
 * never calls `bump()`.
 */
function* propertyPlace(
  ce: ComputeEngine,
  target: Expression,
  numericApproximation: boolean | undefined
): OperandSteps<ResolvedPlace> {
  const invalidValue = (v: Expression): Expression | undefined =>
    v.isValid ? undefined : v;

  if (isFunction(target, 'ProtocolProperty')) {
    const parts = qualifiedWriteOperands(target);
    if (parts === undefined) return { refused: undefined };
    const receiver = yield parts.base;
    if (!receiver.isValid) return { refused: receiver };
    const refused =
      protocolNamedPropertyRefusal(ce, parts.protocol, parts.name) ??
      protocolPropertyWriteRefusal(
        ce,
        receiver,
        parts.name,
        qualifiedProtocolRecord(ce, parts.protocol, parts.name)
      );
    if (refused !== undefined) return { refused };
    return {
      place: {
        refusal: invalidValue,
        // The write is the four-operand operator, applied to operands that
        // are already evaluated. It owns every remaining verdict: a missing
        // implementation, ambiguity, the value-fit check, and staying
        // symbolic for a receiver whose value is not an object yet.
        write: (v) =>
          invalidValue(v) ??
          ce
            .function('ProtocolProperty', [
              ce.string(parts.protocol),
              ce.string(parts.name),
              receiver,
              v,
            ])
            .evaluate({ numericApproximation }),
      },
    };
  }

  if (!isFunction(target, 'Field')) return { refused: undefined };
  const base = target.ops[0];
  const receiver = base === undefined ? undefined : yield base;

  // The property store comes first: an object's own stored fields are its
  // layout's, and a name in the layout is a store even if some protocol also
  // declares a property by that name.
  const field = objectFieldStoreTarget(target, receiver);
  if (field !== undefined)
    return {
      place: {
        refusal: (v) => objectFieldRefusal(ce, field, v),
        write: (v) => storeObjectField(ce, field, v),
      },
    };

  // The computed property route: a name that the object's layout has no slot
  // for, answered by a protocol's `set` accessor. When no protocol declares
  // the name, or when the receiver is not an object, no route can serve the
  // target, and that refusal is the value of the statement.
  const name = isString(target.ops[1]) ? target.ops[1].string : undefined;
  if (
    name === undefined ||
    receiver === undefined ||
    protocolsWithProperty(ce, name).length === 0
  )
    return { refused: fieldStoreRefusal(ce, target, receiver) };
  const refused = protocolPropertyWriteRefusal(ce, receiver, name);
  if (refused !== undefined) return { refused };
  if (!isObject(receiver))
    return { refused: fieldStoreRefusal(ce, target, receiver) };
  return {
    place: {
      refusal: invalidValue,
      // `protocolPropertyStore()` checks that the concrete value fits: the
      // static type of a raw right-hand side is often wider than the declared
      // type of the property (`10 * i` in a loop body types `number` against
      // an `integer` property).
      write: (v) =>
        invalidValue(v) ??
        protocolPropertyStore(ce, receiver, name, v, {
          numericApproximation,
        }) ??
        fieldStoreRefusal(ce, target, receiver),
    },
  };
}

/**
 * The store of the evaluated value `v` in the cell at the evaluated `index`
 * of the array `base` (`cellAssignSteps()`): the value given, or the error of
 * the value, of an index that names no cell, or of a value that the cell type
 * does not hold.
 */
function storeCell(
  ce: ComputeEngine,
  base: Expression & ArrayInterface,
  index: Expression,
  v: Expression
): Expression {
  return cellIndexRefusal(ce, base, index, v) ?? base._store(index.re, v) ?? v;
}

/** The error that `storeCell()` gives for the same operands, or `undefined`
 * when it stores the value. Nothing is written. */
function cellStoreRefusal(
  ce: ComputeEngine,
  base: Expression & ArrayInterface,
  index: Expression,
  v: Expression
): Expression | undefined {
  return (
    cellIndexRefusal(ce, base, index, v) ?? base._storeRefusal(index.re, v)
  );
}

/** The error of a value that is an error, or of an index that is not a
 * real number. */
function cellIndexRefusal(
  ce: ComputeEngine,
  base: Expression & ArrayInterface,
  index: Expression,
  v: Expression
): Expression | undefined {
  if (!v.isValid) return v;
  if (index.isCollection) return ce.typeError('integer', index.type, index);
  if (!isNumber(index) || index.im !== 0)
    return ce.error([
      'out-of-range',
      base.count === 0
        ? 'an index of a non-empty array'
        : `an index in 1..${base.count} or -${base.count}..-1`,
      index.toString(),
    ]);
  return undefined;
}

/**
 * The evaluation of `Declare(name, …)`, as a generator that yields the held
 * value operand to evaluate (`OperandSteps`). The stale binding of a
 * previous run stays hidden while the value is evaluated, on both routes.
 * The `evaluate` and `evaluateAsync` handlers of `Declare` drive it.
 */
function* declareSteps(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): OperandSteps<Expression | undefined> {
  let previous = priorProgramDeclaration(ops[0]);
  if (previous === undefined) return yield* declareValueSteps(ce, ops);
  let displaced: Map<string, BoxedDefinition | undefined> | undefined;
  for (const [name, binding] of programStatementWrites(ops[0])) {
    const current = ce.context.lexicalScope.bindings.get(name);
    if (
      current !== binding ||
      (isValueDef(binding) && binding.value.value !== undefined)
    )
      (displaced ??= new Map(previous)).set(name, current);
    if (current !== binding)
      ce.context.lexicalScope.bindings.set(name, binding);
  }
  previous = displaced ?? previous;
  let declared = false;
  const restore = (): void => {
    if (previous === undefined) return;
    // A prepared declaration that has initialized already retains its own
    // incumbent values on failure; only a fresh hoisted replacement is undone.
    if (
      displaced === undefined &&
      ![...previous.keys()].some((name) => {
        const binding = ce.context.lexicalScope.bindings.get(name);
        return (
          binding !== undefined &&
          isValueDef(binding) &&
          binding.value._programVariable &&
          binding.value.value === undefined
        );
      })
    )
      return;
    const restored: string[] = [];
    for (const [name, binding] of previous) {
      if (binding === undefined) {
        // The scope gets no binding of the name, but the reads of the
        // program stay bound to the local that it hoisted, with no value:
        // they do not read a binding of an outer scope that the local hid
        // (`markRefusedDeclaration()`). Otherwise `let e: integer = "a"`
        // then `e + 1` read Euler's number (CE-2636).
        const hoisted = ce.context.lexicalScope.bindings.get(name);
        if (hoisted !== undefined) markRefusedDeclaration(hoisted);
        ce.context.lexicalScope.bindings.delete(name);
      } else {
        ce.context.lexicalScope.bindings.set(name, binding);
        restored.push(name);
      }
      forgetConstantDeclaration(ce, name, ce.context.lexicalScope);
    }
    // A user function that reads a restored name gets back the result type
    // that the earlier binding gives (`rederiveReadersOfRedeclared()`).
    if (restored.length > 0)
      rederiveReadersOfRedeclared(ce, restored, ce.context.lexicalScope);
  };
  try {
    const result = yield* declareValueSteps(ce, ops, () => {
      declared = true;
    });
    if (result?.operator === 'Error' && !declared) restore();
    return result;
  } catch (error) {
    if (!isDependentRebuildError(error)) restore();
    throw error;
  }
}

function* declareValueSteps(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  didDeclare?: () => void
): OperandSteps<Expression | undefined> {
  for (const name of isFunction(ops[0], 'Tuple')
    ? tuplePatternNames(ops[0])
    : [sym(ops[0])]) {
    const refused =
      absenceMarkerBindingError(ce, name) ?? moduleBindingError(ce, name);
    if (refused !== undefined) return refused;
    // A declaration in the scope that holds the name as a view
    // (`ce.bindImport()`) would replace the view.
    if (name !== undefined && isImportView(ce.context.lexicalScope, name))
      return ce.error(['read-only-import', name]);
  }
  // Separate an optional trailing attributes dictionary. When the last
  // operand (with arity ≥ 2) is a `Dictionary`, it carries definition
  // attributes (`type`, `value`, `constant`, `holdUntil`); the
  // remaining operands after the symbol are the positional
  // `[type?, value?]`.
  const rest = ops.slice(1);
  let attrs: DictionaryInterface | undefined;
  const last = rest[rest.length - 1];
  if (last !== undefined && isDictionary(last)) {
    attrs = last;
    rest.pop();
  }
  const typeOp = rest[0];
  const valueOp = rest[1];

  // Resolve the effective type spec: a positional type wins over the
  // attributes `type`.
  const typeSource = typeOp ?? attrs?.get('type');
  const hasType = typeSource !== undefined;
  let type: Type | undefined;
  // Effects-axis provenance (`docs/EFFECTS-MODEL.md`, "Annotation
  // provenance"): the statement is in the TYPE — a non-empty specifier,
  // or the stated-empty `effects: []` that `pure` builds.
  let effectsDeclared = false;
  if (hasType) {
    const t = typeSource!.canonical.evaluate();
    const source = (isString(t) ? t.string : undefined) ?? sym(t) ?? undefined;
    if (source === undefined) return undefined;
    // Parse WITH the resolver: the source is user-supplied and may name
    // a user-declared type (`ce.declareType()` / `DeclareType`).
    // A type string that does not parse gives an error value, not an
    // exception: the host may be evaluating user input (CE-101).
    let parsed: Type;
    try {
      parsed = parseType(source, ce._typeResolver);
    } catch (e) {
      return ce.error(
        [
          'invalid-type-declaration',
          e instanceof Error ? e.message : String(e),
        ],
        sym(ops[0]) ?? undefined
      );
    }
    if (!isValidType(parsed)) return undefined;
    // The declared type of a local may not name the marker `missing`:
    // `Missing` is a result only (`declaredTypeNamesMissing()`). The same
    // error value as a type that does not parse.
    if (declaredTypeNamesMissing(parsed))
      return ce.error(
        ['invalid-type-declaration', DECLARED_MISSING_MESSAGE],
        sym(ops[0]) ?? undefined
      );
    type = parsed;
    effectsDeclared = signatureEffects(parsed) !== undefined;
  }

  // A binding this statement created on a PREVIOUS run of its block —
  // a loop body on its second turn, a re-run program — is HIDDEN while
  // the initializer is evaluated, so `let t = t * 2` reads the OUTER
  // `t`, as it did on the first run, and not its own stale value
  // (measured: `let t = 1; for k in 1..3 { let t = t * 2; xs =
  // Append(xs, t) }` collected 2, 4, 8 where every turn computes 2).
  // The binding is put back once the initializer has a value, and the
  // statement-redeclare path of `declareOne` below replaces it only
  // when the declaration succeeds: a declaration that then fails — a
  // destructuring shape mismatch, a declared-type mismatch — leaves the
  // previous binding in place, as it did before.
  const currentScopeBindings = ce.context.lexicalScope.bindings;
  type Binding = NonNullable<ReturnType<typeof currentScopeBindings.get>>;
  const hiddenStatementBindings: [string, Binding][] = [];
  const hideInitializerBinding = (symbolName: string): void => {
    const existing = currentScopeBindings.get(symbolName);
    if (existing === undefined) return;
    // A transformer such as Expand boxes its held operand only now.
    // Hide the hoisted local for that read even on the first run, as
    // withOuterNames does for an operand boxed earlier (CE-2848).
    const heldRead =
      isValueDef(existing) &&
      existing.value._blockLocal &&
      valueSource !== undefined &&
      readsOutsideFunctionLiterals(valueSource, symbolName, true);
    if (
      !heldRead &&
      !(existing as { _declaredByStatement?: boolean })._declaredByStatement
    )
      return;
    currentScopeBindings.delete(symbolName);
    hiddenStatementBindings.push([symbolName, existing]);
  };
  // Resolve the effective value: a positional value wins over the
  // attributes `value`.
  const valueSource = valueOp ?? attrs?.get('value');
  // A function literal reads no variable when it is evaluated: its body
  // reads the name of the declaration when it is called, after the
  // declaration ran, and the closure keeps the binding of this run.
  if (!isFunction(valueSource, 'Function')) {
    if (isFunction(ops[0], 'Tuple'))
      for (const leaf of tuplePatternNames(ops[0]))
        hideInitializerBinding(leaf);
    else if (isSymbol(ops[0])) hideInitializerBinding(ops[0].symbol);
  }
  const hasValue = valueSource !== undefined;
  // `let c: character = "a"` — see `narrowDeclaredCharacter`. The
  // narrowed character IS the declared value, so it replaces the
  // evaluation of the operand rather than being applied after it.
  let value: Expression | undefined;
  // Read while the binding of a previous run is hidden, as the value is.
  let valueExactSource: Expression | undefined;
  try {
    // A lazy collection that reads a variable is stored as the list
    // of its elements (`assignedValue`).
    value =
      narrowDeclaredCharacter(ce, type, valueSource) ??
      (hasValue
        ? assignedValue(ce, yield valueSource!, ops[0], {
            isDeclaration: true,
            code: valueSource,
          })
        : undefined);
    if (
      value !== undefined &&
      isNumber(value) &&
      !value.isExact &&
      isSymbol(ops[0])
    )
      valueExactSource = exactSourceOfComputed(ce, valueSource!);
  } finally {
    for (const [symbolName, def] of hiddenStatementBindings) {
      currentScopeBindings.set(symbolName, def);
    }
  }

  // Resolve the remaining attributes. Both flags are read in EITHER
  // encoding, as `declareTypeStatement` reads `alias`: the `{dict: …}`
  // shorthand boxes an unquoted `True`/`never` as a STRING, the operator
  // `Dictionary` form carries the SYMBOL.
  const constantOp = attrs?.get('constant');
  const isConstant =
    constantOp !== undefined &&
    (isString(constantOp) ? constantOp.string : sym(constantOp)) === 'True';
  const holdOp = attrs?.get('holdUntil')?.evaluate();
  const holdUntil = (
    holdOp
      ? ((isString(holdOp) ? holdOp.string : sym(holdOp)) ?? undefined)
      : undefined
  ) as 'never' | 'evaluate' | 'N' | undefined;

  // Declare ONE name with the resolved type/constant/holdUntil.
  //
  // A symbol may already exist in the current scope as an *inferred*
  // binding with no value — typically because the block's canonical
  // pass hoisted it (see `canonicalBlock`), or an earlier statement in
  // this Block (e.g. `Assign(x, ...)`) auto-declared it during the
  // canonical pass. In that case, `ce.declare(...)` would throw
  // "already declared in this scope." Treat that case as an upgrade
  // instead: keep the binding, clear the inferred flag, and (if a
  // type is provided) tighten the type.
  //
  // Bindings that carry a value — e.g. function-argument bindings,
  // or an outer explicit declaration — are NOT upgraded; the
  // original "already declared" error is preserved for them.
  //
  // Exception: a binding this handler itself created or upgraded on a
  // *previous* evaluation (marked `_declaredByStatement`). A scope is
  // re-entered whenever the same Block expression is re-evaluated — a
  // Loop body on its second iteration, or a warmed engine re-running a
  // program — and re-executing the Declare must reset the local, not
  // conflict with its own earlier run.
  const declareOne = (
    symbolName: string,
    boundValue: Expression | undefined
  ): void => {
    const boundHasValue = boundValue !== undefined;
    const currentScope = ce.context.lexicalScope;
    let existing = currentScope.bindings.get(symbolName);
    // A local of the block (or of the function body) that runs now: the
    // run writes the value of its static definition in its activation, and
    // makes no definition.
    if (
      existing !== undefined &&
      isValueDef(existing) &&
      existing.value._blockLocal === true &&
      (existing.value._programVariable ||
        activationRecordOf(existing.value, currentScope) !== undefined)
    ) {
      const local = existing.value;
      listCollectionsOfReplacedFunction(ce, currentScope, symbolName);
      if (hasType) {
        const before = effectsContractStateOf(local);
        local.effectsDeclared = effectsDeclared;
        recordEffectsTransition(
          local,
          before,
          effectsContractStateOf(local),
          local.type,
          ce._inferenceCause?.expr ?? undefined
        );
      }
      if (boundHasValue && hasType) {
        const declaredType = ce.type(type!);
        if (!declaredType.isUnknown && !isFunction(boundValue, 'Function')) {
          const admission = storeAdmission(
            ce,
            boundValue!,
            declaredType,
            effectsDeclared,
            symbolName
          );
          if (admission === 'refuse')
            throw declaredTypeError(symbolName, boundValue!, declaredType);
          if (admission === 'overlap') noteOverlapAdmitted(boundValue!);
        }
      }
      if (holdUntil) local.holdUntil = holdUntil;
      // A function value under a declared type is assigned as an `Assign`
      // of the variable assigns it (`assignFn()`): it is checked against the
      // declared signature and written in the activation. For a constant,
      // this write is its initialization, which `assignFn()` would refuse as
      // a write to a constant: the definition is writable for that write
      // only. A persistent Program declaration initializes again on rerun;
      // an actual Block local initializes its empty activation slot.
      if (
        boundHasValue &&
        hasType &&
        !ce.type(type!).isUnknown &&
        isFunction(boundValue, 'Function')
      ) {
        const flags = local as unknown as { _isConstant: boolean };
        const initializes =
          flags._isConstant &&
          (local._programVariable ||
            activationRecordOf(local, currentScope)!.get(local) === undefined);
        const assign = (): unknown =>
          assignFn(ce, symbolName, boundValue!, { bindsLocal: true });
        if (initializes) flags._isConstant = false;
        try {
          if (initializes && local._programVariable)
            withConstantDeclaration(ce, symbolName, assign);
          else assign();
        } finally {
          if (initializes) flags._isConstant = true;
        }
      } else {
        const flags = local as unknown as { _isConstant: boolean };
        const constant = flags._isConstant;
        flags._isConstant = false;
        try {
          // A function given to a variable of a program is written as an
          // `Assign` writes it: the stored bodies that read the variable as a
          // factor are derived again, and so is this function later, when a
          // variable that it reads becomes a function.
          if (
            local._programVariable &&
            boundValue !== undefined &&
            !boundValue.type.isUnknown &&
            boundValue.type.matches('function')
          ) {
            const store = (): void =>
              ce._setSymbolValue(symbolName, boundValue);
            if (constant) withConstantDeclaration(ce, symbolName, store);
            else store();
          } else local.value = boundValue;
        } finally {
          flags._isConstant = constant;
        }
      }
      forgetConstantDeclaration(ce, symbolName, currentScope);
      return;
    }
    // The installs of clauses that the `DefineFunction` canonical
    // handler made ahead onto the binding dropped below, if any.
    let installsAhead: ReadonlyArray<ClauseInstalledAhead> | undefined;
    // The binding of a previous run that this declaration replaces, when
    // nothing else changed it. A refused declaration puts it back.
    let previousRun: typeof existing;
    if (
      existing &&
      (existing as { _declaredByStatement?: boolean })._declaredByStatement ===
        true
    ) {
      // A program run again on the same engine: the `DefineFunction`
      // canonical handler installed the clause of a later statement
      // ahead onto the binding of the previous run. Install it again
      // under this declaration, as on the first run, unless it comes
      // from another program (`installsOfThisRun()`).
      const aheadOnExisting = CLAUSE_INSTALLED_AHEAD.has(existing);
      installsAhead = aheadOnExisting
        ? installsOfThisRun(ce, CLAUSE_INSTALLED_AHEAD.get(existing))
        : undefined;
      currentScope.bindings.delete(symbolName);
      // The dropped binding holds a clause installed ahead, which an
      // expression boxed before this declaration holds by identity (a
      // recursive call in the body of that clause). It is retired as
      // in the branch below, so that such a call reads the clause
      // installed under this declaration, and not the clause checked
      // against the signature that the previous run declared.
      if (aheadOnExisting)
        retireBindingRecord(ce, currentScope, symbolName, existing);
      else previousRun = existing;
      existing = undefined;
    } else if (
      existing &&
      isOperatorDef(existing) &&
      CLAUSE_INSTALLED_AHEAD.has(existing)
    ) {
      // The binding holds the clause of a later `DefineFunction`
      // statement of this scope, installed when that statement was
      // canonicalized, before this declaration ran. That clause was
      // installed without the signature this declaration gives, so drop
      // the binding and declare the name fresh. `ce.declare()` alone
      // refuses to replace an operator that holds a definition
      // (`isReplaceableOperatorShell()`). When the declaration has no
      // value, the clause is then installed again at once under the
      // declared signature (`reinstallClausesAhead()`, at the end of
      // this function), and the `DefineFunction` statement installs it
      // again when it runs.
      currentScope.bindings.delete(symbolName);
      // An expression canonicalized before this declaration ran holds
      // the dropped record by identity: the call `g(1.5)` of a later
      // statement of the same block. The record is retired as
      // `ce.undeclare()` retires a removed record
      // (`retireBindingRecord()`, `engine-declarations.ts`): it gets an
      // empty value definition in place of the clause and is marked as
      // retired to this scope, the scope counts a declaration, and the
      // state events advance the versions that the type and effect
      // caches of existing expressions key on. So such an expression
      // reads the definition the scope holds when it is evaluated,
      // which is the clause installed again under this declaration,
      // and not the clause that was installed without it. Unlike
      // `ce.undeclare()`, the removal does not retire the record, as
      // for the statement-scoped binding dropped above.
      // Without this, `let g: (integer) -> integer`, then
      // `function g(k) { 2k }`, then `g(1.5)` in one block answered
      // `3`: the call ran the clause of the dropped record, which had
      // no declared parameter type to check `1.5` against.
      installsAhead = installsOfThisRun(
        ce,
        CLAUSE_INSTALLED_AHEAD.get(existing)
      );
      retireBindingRecord(ce, currentScope, symbolName, existing);
      existing = undefined;
    }
    const existingValueDef =
      existing && isValueDef(existing) ? existing : undefined;
    const isAutoDeclareHere =
      !!existingValueDef &&
      existingValueDef.value.inferredType &&
      existingValueDef.value.value === undefined;
    // A constant whose value is a function literal is not upgraded in
    // place. The upgrade assigns the value, and assigning a function
    // literal turns the binding into an operator definition, which has
    // no value half to make constant: `g(1)` then
    // `const g = (x) => 2 * x` threw "Cannot set properties of
    // undefined". The auto-declared binding is removed and the fresh
    // declaration below makes a constant value definition that holds
    // the literal, as for a first declaration of the name.
    const upgradesInPlace =
      isAutoDeclareHere &&
      !(isConstant && boundHasValue && isFunction(boundValue, 'Function'));
    if (isAutoDeclareHere && !upgradesInPlace) {
      currentScope.bindings.delete(symbolName);
    }

    if (upgradesInPlace && existingValueDef) {
      // A typed upgrade installs a declared type: check and box the default
      // values of its parameters first, so that a refused type leaves the
      // binding as it was (as a fresh declaration through `ce.declare` does).
      if (hasType)
        installParameterDefaults(
          ce,
          existingValueDef.value,
          `Symbol \`${symbolName}\``,
          ce.type(type!).type
        );
      // Upgrade the existing auto-declared binding in place.
      (
        existingValueDef as { _declaredByStatement?: boolean }
      )._declaredByStatement = true;
      if (hasType) {
        // State event (§2c): a typed `let` with no initializer has no
        // accompanying value write, so the retype must emit its own
        // zero-mask `type-write`.
        ce._noteStateEvent({
          kind: 'type-write',
          callableBefore: containsSignatureArm(
            existingValueDef.value.type?.type
          ),
          callableAfter: containsSignatureArm(parseType(type!)),
        });
        // Effects-axis provenance (W3 of
        // `docs/EFFECTS-MODEL.md`): the
        // upgrade can turn the effects annotation into a CONTRACT
        // (`let f: (n) pure -> n` over an auto-declared `f`); a bare
        // typed `let` moves nothing (false→false, same spelling) and
        // records nothing.
        const effectsBefore = effectsContractStateOf(existingValueDef.value);
        existingValueDef.value._setType(() => ce.type(type!));
        existingValueDef.value.inferredType = false;
        existingValueDef.value.effectsDeclared = effectsDeclared;
        recordEffectsTransition(
          existingValueDef.value,
          effectsBefore,
          effectsContractStateOf(existingValueDef.value),
          existingValueDef.value.type,
          ce._inferenceCause?.expr ?? undefined
        );
      }
      if (holdUntil) existingValueDef.value.holdUntil = holdUntil;
      if (boundHasValue) ce.assign(symbolName, boundValue!); // assign while mutable
      if (isConstant)
        // Freeze AFTER assigning the value. There is no public setter to
        // turn an existing definition into a constant, so set the backing
        // flag directly. This is safe here: the value was just assigned
        // (so the binding holds a concrete `_value`), and the config-change
        // listener / `_defValue` recomputation that the constructor sets up
        // is only needed for precision-dependent constants (`Pi`), which
        // cannot be expressed through `Declare`.
        (
          existingValueDef.value as unknown as {
            _isConstant: boolean;
          }
        )._isConstant = true;
    } else {
      // Fresh declaration.
      const def: Partial<ValueDefinition> = {};
      const untyped = !(hasType && !ce.type(type!).isUnknown);
      // A variable declared with a function type and a function value is
      // declared with its type and no value, and then assigned the value, as
      // a variable declared with the same type and assigned the same value:
      // the value is checked against the signature. An untyped variable
      // holds its function value as any other value (`let old = g` copies
      // that value). As for any other value (see below), only a literal
      // written in the statement, outside a local, is held to the
      // default-`!scope` ceiling.
      const assignsFunction =
        boundHasValue &&
        !isConstant &&
        isFunction(boundValue, 'Function') &&
        !untyped &&
        ce.type(type!).matches('function');
      if (hasType) {
        def.type = type;
        // Only ever set it TRUE: `ce.declare` reads a non-empty
        // specifier off the type itself, and an explicit `false` here
        // would suppress that.
        if (effectsDeclared)
          (def as { effectsDeclared?: boolean }).effectsDeclared = true;
      } else if (!boundHasValue) {
        // Preserve the bare-declare default (inferred `unknown`). When a
        // value is present without a type, leave the type unset so
        // `ce.declare` infers it from the value.
        def.inferred = true;
        def.type = 'unknown';
      }
      if (boundHasValue && !assignsFunction) def.value = boundValue;
      if (holdUntil) def.holdUntil = holdUntil;
      if (isConstant) (def as { isConstant?: boolean }).isConstant = true;
      // A function literal written in this statement, in a scope that outlives
      // the statement (`bindsLocal()`), is a named definition: `ce.declare()`
      // refuses it when it writes outside itself and states no effects. Any
      // other value is bound without this check. A local can hold a writer
      // closure, and a value computed by a call, such as the closure that a
      // factory returns (`let counter = makeCounter()`), writes the locals of
      // that call, and the program has no literal here to annotate.
      try {
        ce.declare(
          symbolName,
          valueSource?.operator === 'Function' && !bindsLocal(ce)
            ? def
            : markLocalBinding(def)
        );
      } catch (e) {
        // `ce.declare()` removes the name when it refuses the declaration. It
        // keeps the new binding when it throws after the install, because the
        // rebuild of a dependent definition failed: that binding comes from
        // this statement. It does not touch an explicit binding that it
        // refuses to replace (`existing`), and that binding stays protected
        // from a later run of the statement. A refused statement leaves the
        // binding of a previous run in place: `let f = 5` in one run, then
        // `let f: string = 1` in the next, keeps `f` at 5. A binding that was
        // retired above, because it holds a clause installed ahead, is not put
        // back: the `DefineFunction` statement of that clause installs it
        // again.
        const committed = currentScope.bindings.get(symbolName);
        if (committed !== undefined) {
          if (committed !== existing)
            (
              committed as { _declaredByStatement?: boolean }
            )._declaredByStatement = true;
        } else if (previousRun !== undefined) {
          currentScope.bindings.set(symbolName, previousRun);
        }
        // As after a declaration that succeeds, the binding in the scope, if
        // any, decides whether the name is a constant, and not the mark that
        // the canonicalization of the statement wrote
        // (`forgetConstantDeclaration()`).
        forgetConstantDeclaration(ce, symbolName, currentScope);
        throw e;
      }
      const created = ce.context.lexicalScope.bindings.get(symbolName);
      if (created)
        (created as { _declaredByStatement?: boolean })._declaredByStatement =
          true;
      if (assignsFunction) {
        try {
          assignFn(ce, symbolName, boundValue!, {
            bindsLocal: valueSource?.operator !== 'Function' || bindsLocal(ce),
          });
        } catch (e) {
          // A refused value declares nothing, as when `ce.declare()` refuses
          // it: the binding of a previous run, if any, is put back.
          if (previousRun !== undefined)
            currentScope.bindings.set(symbolName, previousRun);
          else currentScope.bindings.delete(symbolName);
          forgetConstantDeclaration(ce, symbolName, currentScope);
          throw e;
        }
      }
    }
    // The declaration has run: its binding now decides whether the name is
    // a constant default, on both branches above, and the mark that the
    // canonicalization of the declaration wrote is removed. Otherwise the
    // mark of a `const W` of an earlier run hid a later binding of `W`
    // (`forgetConstantDeclaration()`).
    forgetConstantDeclaration(ce, symbolName, currentScope);
    // Install again, under the signature declared above, the clauses
    // that were installed ahead onto the dropped binding, so that a
    // call in a statement between this declaration and the
    // `DefineFunction` statement finds them: `let g: (integer) ->
    // integer`, `let a = String(g(2))`, `function g(k) { 2k }` gives
    // `a` the value `"4"`. Not after a declaration with a value
    // (`let g = 5`): the name holds that value until the
    // `DefineFunction` statement runs.
    if (installsAhead !== undefined && !boundHasValue)
      reinstallClausesAhead(ce, symbolName, installsAhead);
  };

  // Would declaring `symbolName` with `boundValue` be rejected by the
  // positional type? Answered WITHOUT writing anything, so a
  // destructuring pattern can validate every leaf before it declares the
  // first one.
  //
  // The verdict is the one both `declareOne` branches ultimately reach —
  // the per-axis `storeAdmission` (the fresh branch through the
  // value-definition constructor, the upgrade branch through
  // `ce.assign`) — with the same arguments and the same error value, so
  // the diagnostic is unchanged: same code, same blamed name.
  const validateOne = (
    symbolName: string,
    boundValue: Expression
  ): Expression | null => {
    if (!hasType) return null;
    const declaredType = ce.type(type!);
    // Both install branches skip the check for an unknown declared type
    // — and `"unknown"` is exactly the filler the positional-value form
    // puts in the type slot when there is no annotation, so this is the
    // untyped path.
    if (declaredType.isUnknown) return null;
    // A `Function` literal is RECONCILED against a declared signature
    // before being checked (`ce.declare()` ascribes the declared return
    // type onto a literal that lacks one). Checking it here, ahead of
    // that, could reject a value the install path accepts, so leave
    // literals to the install path.
    if (isFunction(boundValue, 'Function')) return null;
    // A value whose type only overlaps the declared type is accepted by
    // both install branches, and each read tests the evaluated value
    // (`storeAdmission()`, `effects-inference.ts`).
    if (
      storeAdmission(
        ce,
        boundValue,
        declaredType,
        effectsDeclared,
        symbolName
      ) !== 'refuse'
    )
      return null;
    return refusedValueError(
      ce,
      declaredTypeError(symbolName, boundValue, declaredType),
      boundValue,
      ops[0]
    );
  };

  //
  // `Declare((x, y), {value -> t})` — a destructuring declaration
  // (`let (x, y) = t`). The pattern is a raw Tuple of symbols (`_`
  // skips a position) or nested tuple patterns — irrefutable in FORM;
  // a runtime shape mismatch is an Error value. Requires a value. Each
  // name declares in the current scope (constant for `const`);
  // evaluates to the tuple value.
  //
  // The value is the one resolved above — the POSITIONAL operand
  // (`Declare((x, y), "unknown", t)`) or the attributes `value`, with
  // the same precedence as for a symbol name. The two forms read the
  // operands through the single resolution above so they cannot drift:
  // the positional value used to be invisible here, and the
  // declaration silently bound nothing.
  //
  // A positional type is passed through to each name, as it is for a
  // symbol name (`declareOne` closes over it). The Epsil surface has no
  // spelling for it — a `:` annotation on a destructuring `let` is a
  // parse diagnostic, and `"unknown"` is the no-annotation filler the
  // positional value form needs in the type slot.
  //
  if (isFunction(ops[0], 'Tuple')) {
    if (!hasValue) return undefined;
    // A per-name failure surfaces as an error value, exactly as it does
    // for a symbol name below — but it must not leave the pattern half
    // declared: a leaf value that does not fit the positional type is
    // rejected in a read-only pre-pass over EVERY position (see
    // `bindTuplePattern`), so nothing is installed, exactly as for a
    // shape mismatch. Without it,
    // `Declare((x, y), "integer", (3, 4.5))` bound `x` and then errored
    // on `y`.
    try {
      const refused = bindTuplePattern(
        ce,
        ops[0],
        value!,
        (name, el) => {
          // Each leaf is a part of `value`, which was prepared for
          // storage as a whole (`assignedValue`) before any name was
          // declared: the declaration is simultaneous.
          declareOne(name, el);
          return null;
        },
        validateOne
      );
      if (refused !== null) return refused;
      didDeclare?.();
      return value!;
    } catch (e) {
      if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
      if (isTypeCompatibilityError(e))
        return typeCompatibilityErrorValue(ce, e, ops[0]);
      throw e;
    }
  }

  // As in `Assign`: the declared operand is a NAME held raw, so read it
  // directly rather than evaluating it (which would resolve it to a
  // value and make the declaration vanish).
  const symbolName = sym(isSymbol(ops[0]) ? ops[0] : ops[0].evaluate());
  if (!symbolName) return undefined;

  // See the `Assign` handler: a violated definition-annotation contract
  // — or a declared-type mismatch — is not installed and surfaces as an
  // `incompatible-type` error value, or as the error that the initial value
  // is.
  try {
    declareOne(symbolName, hasValue ? value : undefined);
  } catch (e) {
    if (isEffectContractError(e)) return effectContractErrorValue(ce, e);
    if (isTypeCompatibilityError(e))
      return refusedValueError(ce, e, value, ops[0]);
    throw e;
  }
  // The exact source of a float initial value computed from recorded
  // entries, for a local of a running user function, as `Assign` records
  // it (`assignedExactSource`): `y := x` stands for the argument of `x`.
  if (valueExactSource !== undefined) {
    const def = ce.lookupDefinition(symbolName);
    if (def !== undefined && isValueDef(def) && def.value.value === value)
      setExactValueSource(def.value, ce.context.lexicalScope, valueExactSource);
  }
  didDeclare?.();
  return hasValue ? value : ce.Nothing;
}

/** Both solvers read explicit inputs exactly, then work on the same
 * literal equation. Only NSolve approximates the resulting solutions. */
function solvePrepared(
  ce: ComputeEngine,
  ops: readonly Expression[],
  numeric = false,
  scope?: Scope
): Expression {
  if (!ops[0]) return evaluateSolve(ce, ops);
  const head = numeric ? 'NSolve' : 'Solve';
  // Before the canonical form of the equation, which reads the constant.
  const solved = solveForConstants(ce, head, ops, scope, (renamed) =>
    solvePrepared(ce, renamed, numeric, scope)
  );
  if (solved !== undefined) return solved;
  // Before the reduction of the equation, which writes the body of a called
  // function in place of its call.
  const node = ce._fn(head, [...ops], { scope });
  const unknowns = new Set(solverVariables(node).flatMap((x) => sym(x) ?? []));
  const { eq, isComplete } = withBodiesReadingUnknowns(ops[0], unknowns);
  const apart = solverApartFromCallees(
    eq === ops[0] ? node : ce._fn(head, [eq, ...ops.slice(1)], { scope })
  );
  if (apart === null || (apart && !isComplete)) return node;
  if (apart && isFunction(apart)) {
    // The solver reads the declared type of an unknown, and the assumptions about
    // it, by its name. The new name can also be a declared one.
    const renamed = new Set(
      solverVariables(apart).flatMap((x) => sym(x) ?? [])
    );
    for (const name of new Set([...unknowns, ...renamed]))
      if (
        !(unknowns.has(name) && renamed.has(name)) &&
        isRestrictedUnknown(ce, name)
      )
        return node;
    ops = apart.ops;
  }
  return solveWithUnknownsApart(ce, ops, numeric);
}

/** `solvePrepared()` for an equation whose called functions have no free name
 * with the spelling of an unknown, except the functions called by their name. */
function solveWithUnknownsApart(
  ce: ComputeEngine,
  ops: readonly Expression[],
  numeric: boolean
): Expression {
  const [written, ...rawSpecs] = ops;
  // A domain whose unknown read as a constant is held as written
  // (`canonicalSolve()`). Here the name is a variable: the parameter `i` of a
  // function whose body is `Solve(i^2 = 4, i ∈ 1..5)`.
  const specs = rawSpecs.map((s) =>
    isFunction(s, 'Element') ? s.canonical : s
  );
  // Parse supplies syntax in a held equation. Check the parsed formula
  // for effects without evaluating an equality or an assigned unknown.
  let eq = written;
  if (written.has('Parse')) {
    const input = written.canonical;
    if (
      input
        .getSubexpressions('Parse')
        .some(
          (p) =>
            !isLibraryOperator(p) ||
            !isFunction(p) ||
            p.nops !== 1 ||
            !p.op1.isPure
        )
    )
      return ce._fn(numeric ? 'NSolve' : 'Solve', [input, ...specs]);
    eq = reduceParseHeads(input);
  }
  // Decided before the shield below hides the values of the coefficients.
  eq = withDecidedJuxtapositions(eq, specs);
  const unknowns = solveUnknownNames(eq, []);
  for (const spec of specs)
    for (const name of (isFunction(spec, 'Element') ? spec.op1 : spec).symbols)
      unknowns.add(name);

  // The solver already protects its unknowns. It needs to distinguish
  // a declared integer from a type inferred from an assigned integer.
  const coefficients = formulaSymbols(eq).filter((name) => !unknowns.has(name));
  const impureDomain = specs.some(
    (s) => isFunction(s, 'Element') && callsImpureHostOperator(s.op2, unknowns)
  );
  return withValueShield(
    ce,
    coefficients,
    () => {
      const formula = eq.canonical;
      if (
        impureDomain ||
        hasDefinedEffect(formula) ||
        callsImpureHostOperator(
          formula,
          new Set([...unknowns, ...coefficients])
        )
      )
        return ce._fn(numeric ? 'NSolve' : 'Solve', [formula, ...specs]);
      // The reduction of the equation writes a called body in place of its
      // call. A value that the body reads must be read before that, when the
      // equation has a coefficient of the same name.
      const read = readCoefficientsOfCalls(
        formula,
        [...unknowns],
        coefficients
      );
      if (read === null)
        return ce._fn(numeric ? 'NSolve' : 'Solve', [formula, ...specs]);
      eq = read ?? eq;
      const result = evaluateSolve(ce, [eq, ...specs]);
      if (!numeric) return result;
      return isFunction(result, 'Solve')
        ? ce._fn('NSolve', result.ops)
        : result.N();
    },
    'equation'
  );
}
