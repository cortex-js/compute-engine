import {
  formulaEvaluation,
  prepareQuotation,
} from '../boxed-expression/prepare-quotation.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import {
  MAX_DERIVATIVE_ORDER,
  deferFormula,
  formulaBinder,
  formulaNameRequest,
  formulaParameters,
  formulaSpecs,
  formulaVariableNames as formulaOperatorVariables,
  hasQuotationRequests,
  holdsFunction,
  isFormulaClause,
  isFormulaHead,
  isMeaning,
  isSolverHead,
  pendingFormula,
  solverDomain,
  solverVariables,
  variableItems,
  writesOwnVariable,
} from '../boxed-expression/quotation.js';
import { isVariableRequest } from '../boxed-expression/operand-evaluation.js';
import { freeNameHomeScope } from '../binding-unit.js';
import { sameSyntactic } from '../boxed-expression/compare.js';
import { describeType } from '../boxed-expression/operand-descriptor.js';
import { integrateBooleRegion } from './boole-integrate.js';
import { appliedLiteralResultType } from '../boxed-expression/call-result-type.js';
import {
  bindHeldNames,
  heldDenotedType,
  heldOperandType,
} from './held-operand-type.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import type {
  BoxedDefinition,
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  OperandStructure,
  PureEngineView,
  Scope,
  SymbolDefinitions,
} from '../global-types.js';

import type { Type } from '../../common/type/types.js';
import type { MathJsonExpression } from '../../math-json/types.js';
import {
  collectionElementType,
  functionResult,
  isNominalType,
  isPointElementType,
  resolveTypeAlias,
  stripMissingFromType,
} from '../../common/type/utils.js';
import {
  cannotHoldAList,
  isSubtype,
  resolveTypeReference,
  widen,
} from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import {
  checkArity,
  checkType,
  checkOperandType,
  devolveValueElements,
} from '../boxed-expression/validate.js';
import {
  rebindEscaping,
  rebindEscapingCurrentScope,
  liftIntegrand,
  implicitVariableCandidates,
  hasSymbolicTranscendental,
  resolveToList,
  collectBinderNames,
  inlineCallsReadingNames,
  inlineLambdaApplications,
  holdsLiteralReadingTwice,
  namesReadByCalledFunctions,
  namesReadThroughValues as namesReadByFunction,
  rebuildCall,
  formulaLiteralApart,
  leavingParameters,
  namesInUse,
  userFunctionLiteral,
  valueDefinitionOfOccurrence,
  withValueShield,
  coefficientValues,
  isOperatorDef,
  isValueDef,
  awaitedOperandOptions,
  reduceParseHeads,
  reduceHostCalls,
  callsImpureHostOperator,
  holdsComputedName,
  formulaSymbols,
  withAppliedBodiesReadingVariables,
  withDecidedJuxtapositions,
} from '../boxed-expression/utils.js';
import {
  isAbsentArithmeticOperand,
  isDictionary,
  isExpectedFunctionError,
  isExpression,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  sym,
  readBinding,
  isFreeName,
  resolvedValueDefinition,
} from '../boxed-expression/type-guards.js';
import {
  ANONYMOUS_SLOT_NAMES,
  freeAnonymousSlots,
  functionLiteralParameterName,
  functionLiteralParameterNames,
  isFunctionLiteralParameter,
  optionalParameterTarget,
} from '../boxed-expression/function-literal.js';
import {
  broadcastableParamSlots,
  type BroadcastSlotPlan,
} from '../boxed-expression/boxed-function.js';
import { errorValueWhere } from '../boxed-expression/error-value.js';
import { isPureComputedEffects } from '../../common/type/effects.js';
import {
  hasDefinedEffect,
  latentEffectsOf,
} from '../boxed-expression/effects-of.js';
import {
  indefiniteIntegralVariables,
  pointVariableNames,
  recordScalarBinderParameters,
} from '../boxed-expression/binding-sites.js';
import {
  BOUND_ROLE,
  CLAUSE_ROLE,
  RAW_ROLE,
  operandRolesFrom,
} from './operand-roles.js';
import { continuousDistributionClosedForms } from './distributions.js';
import {
  implicitVariableCandidatesAsWritten,
  isFunctionSymbolName,
  isOpaqueConstant,
  loneSymbolFormula,
  noteImplicitLiteral,
  isWrittenOperand,
  noteWrittenOperand,
  capturedNames,
  formulaNames,
  freeNamesIn,
  implicitLiteralRecord,
  isFormulaValue,
  parameterFormula,
  parameterValues,
  boundNamesLast,
  staleImplicitOperand,
} from '../boxed-expression/implicit-variable-rule.js';
import {
  conditionalValue,
  restrictionParts,
  isRestriction,
} from '../boxed-expression/conditional-value.js';
import {
  binderBindingOf,
  boundVariableBindings,
  boundVariableNames,
  boundVariableNamesInOperand,
  calledParameterValue,
  callableBindingInContext,
  hasReplacedVariables,
  replacedProgramConstant,
  withBorrowedBinding,
  isBinderVariable,
  markBinderVariable,
  ownBindingRewriteCount,
  parameterActivation,
  parameterActivationValue,
  readsActivation,
  readsActivationHalf,
  rewriteWithBinders,
  sameBindingDef,
  valueDefinitionInContext,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import { holdsArgumentAsWritten } from '../boxed-expression/held-argument-reads.js';
import {
  endedCallVariable,
  isActivatedDefinition,
} from '../boxed-expression/ambient-chain.js';
import {
  memoDepsStillValid,
  snapshotMemoDeps,
  type MemoDeps,
} from '../boxed-expression/collection-element-memo.js';
import {
  beginObjectDeps,
  endObjectDeps,
  mergeObjectDeps,
  objectDepsValid,
  stampObjectDepsAtEnd,
  type ObjectDeps,
} from '../boxed-expression/object-deps.js';
import { containsObject } from '../boxed-expression/object-walk.js';
import {
  inFormulaCaller,
  isEnclosingCoefficient,
  valueIsHidden,
  withVisibleValues,
} from '../boxed-expression/hidden-values.js';
import { inScopeContext } from '../boxed-expression/lazy-view-context.js';
import { negatedArgument } from '../boxed-expression/negated-argument.js';
import {
  isTransitivelyPure,
  repeatsWithoutEffect,
} from '../boxed-expression/transitive-purity.js';
import { beginStoreGuard } from '../boxed-expression/store-guard.js';

import {
  _setOpenNumericalOperands,
  type OpenNumericalOperandsFn,
  applicable,
  applicableN1,
  atPoint,
  calculusNodesAtValues,
  calculusPointValues,
  OPERATORS_WITH_POINT,
  renamedApartFromCalls,
  canonicalFunctionLiteral,
  canonicalFunctionLiteralArguments,
  exactArgumentSources,
  functionWithReachableNames,
  isApplicableDef,
  renameBinderCapturingValues,
  withKeptActivationValues,
  withWrittenScope,
  valueBinderNames,
} from '../function-utils.js';
import { monteCarloEstimate } from '../numerics/monte-carlo.js';
import { rationalize } from '../numerics/rationals.js';
import {
  divergentTailSign,
  tailIsFinite,
  tailReachesInfinity,
} from '../numerics/divergent-tail.js';
import { logSpaceProduct } from '../symbolic/log-space-product.js';
import {
  isIterationLimitCancellation,
  throwIfCallerCancellation,
} from '../../common/interruptible.js';
import { mixTags } from '../numerics/random.js';
import {
  adaptiveQuadrature,
  initialPanelsForDimensions,
  insideQuadrature,
  insideReplay,
  quadratureBeatsMonteCarlo,
} from '../numerics/gauss-kronrod.js';
import {
  integrateOneSignOscillatory,
  quadratureWithTailPeaks,
  integrateSemiInfiniteOscillatory,
  integrateTrigProduct,
  trigSumOfPlan,
  type TrigPlan,
  type TrigSum,
} from '../numerics/oscillatory-quadrature.js';
import {
  centeredDiffHigherOrder,
  centeredDiffHigherOrderVector,
  limit,
  LIMIT_PROBE_ITERATION_BUDGET,
  UnsafeIntegerError,
} from '../numerics/numeric.js';
import {
  derivative,
  differentiate,
  withScalarVariables,
  derivativeKeyUseCount,
  hiddenValueReadCount,
  noteHiddenValueRead,
  isDifferentiating,
  isEngineAuthoredDefinition,
  blockValue,
  literalBodyOverHoles,
  memoizedDerivativeResult,
  memoizedPartialDerivative,
  substituteParameters,
  expandHiddenReads,
  withCoefficientsApart,
  constantSymbolDerivativeType,
  stripNumericRangesThroughAliases,
} from '../symbolic/derivative.js';
import {
  MAX_SIZE_EAGER_COLLECTION,
  typeCouldBeCollection,
  typeCouldBeNumericCollection,
  typeCouldBeNumericTuple,
  isTupleShapedType,
} from '../collection-utils.js';
// Self-registers the `expr.explain('D')` driver (see explain.ts)
import '../symbolic/explain-derivative.js';
import {
  antiderivative,
  unstableClosedForms,
} from '../symbolic/antiderivative.js';
import { integratePiecewise } from '../symbolic/piecewise-integrate.js';
import { withRadianConvention } from '../symbolic/angular-unit.js';
import {
  integrateBoseMoment,
  polygammaDomainKnown,
} from '../symbolic/special-integrate.js';
import {
  continuousRange,
  finiteConstant,
  integrateBetaMoment,
  integrateDefiniteElementary,
  integrateTrigPolynomial,
} from '../symbolic/definite-integrate.js';
import { exactSign, withLibraryArithmetic } from '../symbolic/contour.js';
import { integrateDiscreteMoments } from '../symbolic/definite-discrete.js';
import {
  hasHighDegreeReciprocalDenominator,
  integrateReciprocalRational,
} from '../symbolic/definite-reciprocal.js';
import { integrateComposition } from '../symbolic/integration-composition.js';
import { isElementaryIntegrationFunction } from '../symbolic/integration-normalize.js';
import { logarithmicParameterDifference } from '../symbolic/integration-logarithmic.js';
import {
  integrateBySubstitution,
  hasLargeIntegrationPower,
  generalizedBeta,
  exactExpression,
} from '../symbolic/definite-transform.js';
import {
  betaLogMoment,
  logarithmicParameter,
} from '../symbolic/definite-parameter.js';
import { integrateRationalTrig } from '../symbolic/definite-trig-transform.js';
import { integrateWeightedDiscrete } from '../symbolic/definite-periodic.js';
import {
  integrateDiscreteAlgebra,
  integrateDiscreteReciprocal,
} from '../symbolic/definite-discrete-algebra.js';
import {
  logarithmicSeriesMoment,
  integratedPowerSeries,
  telescopingProduct,
  infiniteTelescopingProduct,
} from '../symbolic/definite-summation.js';
import {
  integrateDefiniteSeries,
  integratePolynomialSeries,
  integrateProductDerivative,
} from '../symbolic/definite-series.js';
import {
  definiteIntegralByResidues,
  divergentIntegralValue,
  singularPathValue,
} from '../symbolic/contour-definite-integrate.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../boxed-expression/polynomials.js';
import {
  endpointPoleVerdict,
  halfLineEndpointPoleSign,
  isRealOnInterval,
  interiorPoleScreen,
  interiorPoleVerdict,
  symbolicExponentBaseZeros,
  symbolicPoleMayBeInside,
  type PoleVerdict,
} from '../symbolic/interior-pole.js';
import { dSolve } from '../symbolic/differential-equations.js';
import { rSolve } from '../symbolic/recurrences.js';
import {
  nDSolve,
  nDSolveFunction,
  interpolatingFunctionRows,
  symbolArg,
  symbolOrListArg,
} from '../differential-equation-utils.js';
import { evalDenseRows } from '../numerics/differential-equations.js';
import {
  boundedRemainderRatio,
  hasNonRealConstant,
  limitByExpansionAtInfinity,
  removeEventualCaps,
  symbolicLimit,
} from '../symbolic/limit.js';
import { residue } from '../symbolic/residue.js';
import { freshSymbolName } from '../symbolic/solver-utils.js';
import {
  computeSeries,
  normalStrip,
  taylorCoefficientsAt,
} from '../symbolic/series.js';
import {
  removablePointDerivative,
  removablePointSlot,
} from '../symbolic/removable-points.js';
import {
  canonicalLimits,
  canonicalLimitsSequence,
  canonicalWithEscapingReturn,
} from './utils.js';
import { accurateLimit } from './accurate-limit.js';
import { limitWithJumps } from './jump-limit.js';
import {
  asWrittenList,
  isLongList,
  listElements,
  mayReadList,
  mapsOperand,
  listLengthError,
  nestedListLength,
  writesList,
  readsListWhole,
  readsGlobalList,
  readsParameterList,
  rebuildWithBinding,
  splitLongLists,
  withParameterLists,
} from './parameter-lists.js';
import { implicitCompile } from '../implicit-compile.js';
import { resolveDerivativeFunctionLiteral } from '../derivative-function-literal.js';
import { withSeparateCanonicalReads } from '../boxed-expression/transient-canonical.js';
import {
  implicitIntegrationVariable,
  unusedVariableName,
} from '../boxed-expression/integration-variables.js';
import { holdsKindValue } from '../boxed-expression/residue-class.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  libraryNameHiddenInContext,
  libraryNamesShadowedIn,
  libraryRuleBlocked,
  shadowsLibraryOperator,
  withLibraryBindings,
} from '../library-shadowing.js';

/** `list<any>`, parsed once when the module loads, so the list tests below
 * do not parse the string on each call. */
const LIST_OF_ANY_TYPE = parseType('list<any>');
const LIST_OF_LISTS_TYPE = parseType('list<list<any>>');
const LIST_OF_LISTS_OF_LISTS_TYPE = parseType('list<list<list<any>>>');
const EMPTY_LIST_TYPE = parseType('list<never>');
/** The type of the derivative of a name of type `unknown` (CE-3862). */
const NUMBER_OR_POINT_TYPE = parseType('number | tuple');
const DERIVATIVE_ORDER = parseType('integer<0..>');

/**
 * The highest total order for which the multi-index `Derivative` of an
 * operator (`Derivative(Power, k₁, k₂)`) builds its nested `D` expression,
 * one `D` for each unit of order. The evaluation of that expression recurses
 * once for each `D`, and near 500 levels it overflows the call stack (a
 * `RangeError` escaped the handler). A larger total order stays inert. The
 * cap loses few closed forms: measured, `Power` closes at order 32 but
 * stays inert at 64 after about 2 s of work, and `Arctan2` stays inert at
 * 64. `Multiply`, whose high partials are 0, is the exception.
 */
const MAX_NESTED_PARTIAL_ORDER = 64;

//
// ── Improper-integral endpoint limits (conditional-values Phase 3a) ──────
//
// FTC substitutes each bound into the antiderivative. At a *limit-point* bound
// (0, ±∞) the substitution can leave a parameter-dependent indeterminate — a
// Power with a base of 0/±∞ and a symbolic exponent (`0^{n+1}`, `∞^{1−s}`), or
// `e^{c·(±∞)}` with a symbolic rate `c`. Each such term has a limit of 0 on a
// convergence condition (`n+1 > 0`, `1−s < 0`, `c > 0`); we resolve it to 0 and
// carry the condition, so the definite integral becomes a restricted value.
// `Erf(c·(±∞))` and `Erfc(c·(±∞))`, from the antiderivative of a Gaussian
// with a symbolic coefficient, saturate to `±1` (`0` or `2`) under `c > 0`.
// Anything outside this small table fails closed (caller stays inert) rather
// than leaking an indeterminate form.
//

/**
 * The `result` of a binder, an open expression in its `variables`, re-bound
 * to the enclosing scope (`rebindEscapingCurrentScope()`).
 *
 * `undefined` when the result holds a variable whose name is a constant that
 * boxing replaces by its value in the enclosing scope, such as `i` or `e`: the
 * antiderivative `i^2` of `2i` would become `-1`. The binder then stays
 * unevaluated. A result that does not hold the variable has a value:
 * `D(2i, i)` is `2`.
 */
function rebindVariablesOfResult(
  ce: ComputeEngine,
  result: Expression,
  variables: readonly string[]
): Expression | undefined {
  let isReplaced = false;
  const rebound = rebindEscapingCurrentScope(ce, result, (name) => {
    if (variables.includes(name)) isReplaced = true;
  });
  return isReplaced ? undefined : rebound;
}

/**
 * The result of a binder whose value is an open expression in its variables
 * (`D`, `Series`, an indefinite `Integrate`), re-bound to the enclosing
 * scope (`rebindEscapingCurrentScope`), with each occurrence of one of the
 * `variables` that now denotes a parameter of the running function call
 * replaced by the value of the parameter in the call.
 *
 * In `x ↦ D(x^2, x)`, the value `2x` of the derivative is an expression in
 * the parameter `x`. The re-binding binds the `x` of `2x` to the binding of
 * the call frame for the parameter. The call replaces such occurrences by the
 * argument when its body is evaluated, except when the argument contains a
 * symbol with the same name (`x + 1`): an occurrence bound to the frame can
 * then come from the argument, which was bound in the frame, and the call
 * does not replace it (`bindingKeyedSubs`, `function-utils.ts`). So
 * `(x ↦ D(x^2, x))(x + 1)` gave `2x`. An occurrence that comes from the
 * variable of the binder cannot come from the argument, so it is replaced
 * here, where this is known: the value is `2(x + 1)`.
 *
 * `expression` is the node of the binder, from the options of its evaluate
 * handler. The evaluation of a scoped node pushes the local scope of the node
 * before it calls the handler, and the re-binding reads that scope on top of
 * the stack. A host can call the handler with no `expression`: then no scope
 * was pushed, the scope on top is the scope of the host (the global scope),
 * and the result is not re-bound. A re-binding there would box each symbol
 * of that scope again in its parent scope, which declares the name in the
 * parent scope: `x` in the system scope, where it reads as a library
 * definition that the global `x` hides, so the result would be written
 * `["Cos", ["Module", "x"]]`.
 *
 * `undefined` when no expression of the enclosing scope can stand for the
 * result (`rebindVariablesOfResult()`).
 */
function rebindEscapingBinderResult(
  ce: ComputeEngine,
  result: Expression,
  variables: readonly string[],
  numericApproximation: boolean | undefined,
  expression: Expression | undefined,
  coordinate?: Expression
): Expression | undefined {
  const rebound =
    expression?.localScope === undefined
      ? result
      : rebindVariablesOfResult(ce, result, variables);
  if (rebound === undefined) return undefined;
  if (variables.length === 0) return rebound;
  // At a point, fold all coordinates together so lists broadcast once.
  // Only the running function's parameters can supply coordinates. The
  // parameter of a literal that is not called, such as the integrand of an
  // enclosing `Integrate`, has no value: the formula stays in terms of the
  // coefficients, and the enclosing binder puts their values in.
  const point = variables.some((name) => {
    const def = binderBindingOf(
      ce,
      name,
      expression?.localScope?.parent ?? undefined
    );
    return isFunctionLiteralParameter(def) && def?.value !== undefined;
  });
  let safeToFold = true;
  // The free names of the values that a binding around the node also has.
  const captured = new Set<string>();
  const inlined = rewriteWithBinders(rebound, (s, shadowed) => {
    if (shadowed?.has(s.symbol) || (!point && !variables.includes(s.symbol)))
      return s;
    let value =
      coordinate && variables.includes(s.symbol)
        ? coordinate
        : parameterActivationValue(ce, s);
    if (value === undefined) {
      value = endedCallVariableValue(ce, s, expression?.localScope?.parent);
      // The symbol of the caller: the result stays a formula in it, as the
      // value of a `D` does when its variable has a value.
      if (isSymbol(value)) {
        safeToFold = false;
        return value;
      }
    }
    if (value === undefined) return s;
    for (const name of value.freeVariables)
      if (!point) safeToFold = false;
      else if (
        binderBindingOf(ce, name, expression?.localScope?.parent) !== undefined
      )
        captured.add(name);
    return value;
  });
  // The result was folded before the values were put in it: `2x` at `3.5`
  // is `2 · 3.5`. It is folded again, with the numeric request of the
  // handler. A free name of a value that the call frame also binds is hidden, so
  // that the fold does not read the variable of the frame: `4t + 4` at `t + 1` is
  // `4t + 8`.
  // A point can include a symbolic coordinate and still broadcast.
  // A series keeps its `BigO` remainder through this fold:
  // `Series(sin x, x, 0, 3)` at `0.5` is `0.479… + BigO(0.03125)`.
  return inlined !== rebound && safeToFold
    ? withValueShield(ce, captured, () =>
        inlined.evaluate({ numericApproximation })
      )
    : inlined;
}

/** What `sym` stands for when it is the variable of a call that has ended
 * (`endCallVariables()`): with `hold h(e, bind v) = y => D(e, v) + y`, the
 * function that `h(x^2, x)` returns evaluates the `D` after the call.
 * `around` is the static scope around the node that is evaluated. */
function endedCallVariableValue(
  ce: ComputeEngine,
  sym: Expression & { symbol: string },
  around: Scope | null | undefined
): Expression | undefined {
  let result: Expression | undefined;
  // The variable can stand for the variable of a call around the call.
  for (let def = sym.valueDefinition; def !== undefined;) {
    const value = (endedCallVariable(def, ce.context.lexicalScope) ??
      endedCallVariable(def, around)) as Expression | undefined;
    if (value === undefined) break;
    result = value;
    def = isSymbol(value) ? value.valueDefinition : undefined;
  }
  return result;
}

/**
 * The evaluation `evaluate` of a calculus operator, with the variable of the
 * formula renamed when a function that the formula calls through a parameter
 * holds a free symbol of that name. That symbol is the one of the caller:
 * with `f(g) = integrate(max(g(x), sin(x*w)), (x, 0, 1))`, the integrand of
 * `f(t => t + x)` is `max(x_1 + x, sin(x_1*w))`, in the variable `x_1`.
 *
 * The value of a `D`, a `Series` or an indefinite integral is a function of
 * its variable, so it gets the written name back.
 *
 * The variable of a definite integral is renamed too when a list that its
 * integrand reads holds its name (`capturingListReader()`).
 *
 * The body of a function called by its own name is read by name instead
 * (`docs/SCOPING-MODEL.md`): with `g := a ↦ a·x²`, `D(g(2), x)` is `4x`.
 */
function apartFromCallees(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>
): NonNullable<EvaluateHandlerOptions['inherited']> {
  const separate: typeof evaluate = (ops, options) => {
    const outer = runningOperators;
    runningOperators = { ce: options.engine, ops, outer };
    try {
      return separateHere(ops, options);
    } finally {
      runningOperators = outer;
    }
  };
  const separateHere: typeof evaluate = (ops, options) => {
    const { engine: ce, expression, numericApproximation } = options;
    const apart =
      expression && withParametersApart(ce, expression.operator, ops);
    if (apart === null) return undefined;
    if (expression && apart) {
      const node = ce._fn(expression.operator, apart, {
        scope: expression.localScope,
      });
      const value = separate(apart, { ...options, expression: node });
      return value === node ? undefined : value;
    }
    const hidden = expression && hiddenParameters(ce, expression.operator, ops);
    if (hidden === null) return undefined;
    if (expression && hidden) {
      const node = ce._fn(expression.operator, hidden.ops, {
        scope: expression.localScope,
      });
      const value = separate(hidden.ops, { ...options, expression: node });
      return value === undefined || value === node
        ? undefined
        : hidden.restore(value);
    }
    const renamed =
      expression &&
      renamedApartFromCallees(ce, expression, ops, numericApproximation);
    if (renamed === null) return undefined;
    if (!expression || !renamed) return evaluate(ops, options);
    const value = renamed.evaluate({ numericApproximation });
    const written = [...(pointVariableNames(expression) ?? [])];
    const fresh = [...(pointVariableNames(renamed) ?? [])];
    const back: Record<string, Expression> = {};
    written.forEach((name, i) => {
      if (fresh[i] !== undefined && fresh[i] !== name)
        back[fresh[i]] = ce.symbol(name);
    });
    if (Object.keys(back).length === 0) return value;
    return rebindEscapingBinderResult(
      ce,
      value.subs(back),
      written,
      numericApproximation,
      expression
    );
  };
  return separate;
}

/**
 * The operands `ops` of the calculus operator `operator`, with a name that has no
 * meaning in the current scopes for each parameter of the function literal written
 * as the formula that has one, and `restore`, which gives the written names back to
 * the value of the operator, as free names.
 *
 * The value of `D(t => t*j, j)` is `t`, with no literal around it, and the symbolic
 * rules make that `t` by its name: in `g(t) = D(t => t*j, j)`, it would be the
 * parameter of `g`. The rules also read its type, so the name is hidden before the
 * evaluation: with `g(t: real<0..10>) = D(t => abs(t)*j, j)`, the value is `|t|`.
 *
 * `undefined` when no parameter has a meaning, and `null` when one cannot get
 * another name.
 */
function hiddenParameters(
  ce: ComputeEngine,
  operator: string,
  ops: readonly Expression[]
):
  | { ops: readonly Expression[]; restore: (value: Expression) => Expression }
  | null
  | undefined {
  const written = [...(leavingParameters(operator, ops)?.parameters ?? [])];
  const homes = new Map<string, Scope>();
  for (const name of written) {
    const home = scopeAboveMeanings(ce, name);
    if (home) homes.set(name, home);
  }
  if (homes.size === 0) return undefined;
  const literal = formulaLiteralApart(
    operator,
    ops,
    () => homes.keys(),
    () => namesAroundOperators(ce, ops)
  );
  if (!literal) return null;
  const renamed = [literal, ...ops.slice(1)];
  const fresh = [...(leavingParameters(operator, renamed)?.parameters ?? [])];
  const names = new Map(fresh.map((name, i) => [name, written[i]]));
  return {
    ops: renamed,
    restore: (value) => {
      // An operator with no closed form keeps the literal as written.
      if (isFunction(value, operator) && sameSyntactic(value.op1, literal))
        return rebuildCall(value, [ops[0], ...value.ops.slice(1)]);
      const writtenName = (id: string, shadowed?: ReadonlySet<string>) => {
        const name = names.get(id);
        const home = name !== undefined ? homes.get(name) : undefined;
        return name === undefined ||
          home === undefined ||
          shadowed?.has(id) ||
          shadowed?.has(name)
          ? undefined
          : { name, home };
      };
      return rewriteWithBinders(
        value,
        (s, shadowed) => {
          const free = writtenName(s.symbol, shadowed);
          return free ? ce._moduleSymbol(free.name, free.home) : s;
        },
        undefined,
        false,
        undefined,
        // The literal can call its parameter: `D(t => t(2)*j, j)`.
        (app, args, shadowed) => {
          const free = writtenName(app.operator, shadowed);
          if (!free) return undefined;
          // The home can bind the name to a variable that has no value yet.
          return (
            ce._moduleCall(free.name, args, free.home) ??
            ce._inScope(free.home, () => ce.function(free.name, [...args]))
          );
        }
      );
    },
  };
}

/**
 * The home scope of a free name `name` that must not denote what `name` is in the
 * current scopes: the scope above the outermost one where `name` is a parameter, a
 * local, an index, a function or a variable with a value. `undefined` when there is
 * none, and `null` when the library defines the name too, so that no scope is above
 * its meanings, or when the name is a library constant.
 */
function scopeAboveMeanings(
  ce: ComputeEngine,
  name: string
): Scope | null | undefined {
  let home: Scope | undefined;
  let scope = ce.context.lexicalScope;
  while (scope.parent) {
    const def = scope.bindings.get(name);
    if (def && (isMeaning(def) || readsActivation(def))) home = scope.parent;
    scope = scope.parent;
  }
  const library = scope.bindings.get(name);
  // Boxing reads the name of a library constant as the constant.
  if (home === undefined) return isValueDef(library) ? null : undefined;
  return library ? null : freeNameHomeScope(home);
}

/**
 * The operands of the calculus operators that are being evaluated, innermost
 * first. An operator in the body of a function that the formula of another one
 * calls is evaluated without the binders around the call: with
 * `q() = D(t => h(j)*t, j)`, the new name of `t` in `D(sum(q(), (t_1, 1, 3)), j)`
 * must not be the index `t_1`.
 */
type RunningOperators = {
  ce: ComputeEngine;
  ops: readonly Expression[];
  outer: RunningOperators | undefined;
};
let runningOperators: RunningOperators | undefined;

/**
 * The operands `ops` of the calculus operator `operator`, with another name for
 * each parameter of the function literal written as its formula, or as the formula
 * of an operator nested in it, that has the name of a symbol of a function called
 * in the literal (`formulaLiteralApart()`). The function can be the value of a
 * parameter of the running call. A parameter of a nested literal gets another name
 * too when a binder around it in the formula binds its name: with the same name, the
 * value of the inner operator of `D(t => D(t => t*j^2, j)*t, j)` would read the
 * parameter of the outer literal.
 *
 * The literals of the nested operators are renamed here, before one of them is
 * evaluated, because the binders around it are known here: the value of the inner
 * operator of `D(sum(D(t => h(j)*t, j), (t_1, 1, 3)), j)` holds the parameter, and
 * its new name must not be the index `t_1`.
 *
 * `undefined` when no parameter needs another name, and `null` when one cannot
 * get it: the operator then stays unevaluated.
 */
function withParametersApart(
  ce: ComputeEngine,
  operator: string,
  ops: readonly Expression[]
): readonly Expression[] | null | undefined {
  if (!ops[0]) return undefined;
  const rootHasParameters = formulaParameters(operator, ops).size > 0;
  if (!rootHasParameters && !holdsLiteralParameters(ops[0])) return undefined;
  const valuesIn = (expr: Expression) => namesOfCalledParameters(ce, expr);
  let names: ReadonlySet<string> | undefined;
  const around = () => (names ??= namesAroundOperators(ce, ops));
  const apart = (
    head: string,
    operands: readonly Expression[],
    binders: ReadonlySet<string> = NO_NAMES
  ) =>
    formulaLiteralApart(
      head,
      operands,
      (literal) => [
        ...valuesIn(literal),
        ...binders,
        // The value cannot hold a free name that the library defines.
        ...[...formulaParameters(head, operands)].filter(
          (name) => scopeAboveMeanings(ce, name) === null
        ),
      ],
      around
    );
  let refused = false;
  let formula = rewriteWithBinders(
    ops[0],
    (s) => s,
    formulaOperatorVariables(operator, ops),
    false,
    undefined,
    undefined,
    (node, binders) => {
      if (!isFormulaOperator(node) || !isFunction(node)) return undefined;
      const literal = apart(node.operator, node.ops, binders);
      if (literal === null) refused = true;
      return literal
        ? rebuildCall(node, [literal, ...node.ops.slice(1)])
        : undefined;
    }
  );
  if (refused) return null;
  const literal = apart(operator, [formula, ...ops.slice(1)]);
  if (literal === null) return null;
  formula = literal ?? formula;
  return formula === ops[0] ? undefined : [formula, ...ops.slice(1)];
}

/** The names bound or read in the operands `ops` of a calculus operator and in those
 * of the operators around it (`runningOperators`). */
function namesAroundOperators(
  ce: ComputeEngine,
  ops: readonly Expression[]
): ReadonlySet<string> {
  const operands = [...ops];
  // A host function that one engine calls can evaluate in another one.
  for (let r = runningOperators; r; r = r.outer)
    if (r.ce === ce) operands.push(...r.ops);
  const names = namesInUse(operands);
  for (const op of operands)
    for (const name of namesOfCalledParameters(ce, op)) names.add(name);
  return names;
}

/** The names that the functions read that `expr` calls through a parameter of the
 * running call. */
function namesOfCalledParameters(
  ce: ComputeEngine,
  expr: Expression
): ReadonlySet<string> {
  return namesOfValuesIn(
    expr,
    () => undefined,
    (app) => functionParameterValue(ce, app)
  );
}

/** Whether `expr` holds a calculus operator whose formula is a function literal
 * with a parameter that is not a variable of the operator. */
function holdsLiteralParameters(expr: Expression): boolean {
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (!isFunction(e) || seen.has(e) || e._numericStore !== undefined)
      return false;
    seen.add(e);
    return (
      (isFormulaOperator(e) && formulaParameters(e.operator, e.ops).size > 0) ||
      e.ops.some(visit)
    );
  };
  return visit(expr);
}

/** The names that the values read which a rewrite puts in `expr`: `valueAt` gives
 * the value of a symbol, and `callValueAt` the function that takes the place of
 * the operator of a call. */
function namesOfValuesIn(
  expr: Expression,
  valueAt: FormulaValueAt,
  callValueAt?: (app: Expression) => Expression | undefined
): ReadonlySet<string> {
  const names = new Set<string>();
  const add = (value: Expression | undefined): void => {
    if (value !== undefined)
      for (const name of namesReadByFunction(value)) names.add(name);
  };
  rewriteWithBinders(
    expr,
    (s, shadowed) => {
      if (!shadowed?.has(s.symbol)) add(valueAt(s));
      return s;
    },
    undefined,
    false,
    undefined,
    (app, _ops, shadowed) => {
      if (!shadowed?.has(app.operator)) add(callValueAt?.(app));
      return undefined;
    }
  );
  return names;
}

/**
 * The value of the calculus operator `expression` on its prepared operands
 * `ops`, computed for each element of its lists, when an operator nested in its
 * formula has a list at its bound or its point (`nestedListLength()`).
 * `undefined` when there is no such operator, or when the lists cannot be put in.
 *
 * A variable of the result that holds a list in the running call is hidden while
 * an element is computed. It then takes its own element.
 *
 * `length` is the length of the lists when the caller has checked that the
 * operator is computed for each element (`openValueForEachElement()`).
 */
function valueForEachElement(
  ops: readonly Expression[],
  options: EvaluateHandlerOptions,
  length?: number
): Expression | undefined {
  const { engine: ce, expression, numericApproximation } = options;
  if (!isFunction(expression) || !ops[0]) return undefined;
  const call = ops.every((op, i) => op === expression.ops[i])
    ? expression
    : ce._fn(expression.operator, [...ops], { scope: expression.localScope });
  if (!isFunction(call)) return undefined;
  // The lists are read only for a formula with a nested operator.
  if (length === undefined && !call.op1.has(['Limit', 'Series', 'Integrate']))
    return undefined;
  const points = listsAtVariables(expression);
  const count = length ?? nestedListLength(ce, call, new Set(points.keys()));
  if (count === undefined) return undefined;
  if (length === undefined && !isTransitivelyPure(call)) return undefined;
  for (const elements of points.values())
    if (elements.length !== count)
      return ce.error(
        'incompatible-dimensions',
        `${elements.length} vs ${count}`
      );
  const scope = ce.context.lexicalScope;
  const around = (expression.localScope && scope.parent) ?? scope;
  // A formula with no list of its own is the same node for each element: its value
  // in the variable is computed once.
  const values = new Map<Expression, Expression>();
  const openValue = (element: Expression): Expression => {
    let value = values.get(element);
    if (value === undefined) values.set(element, (value = element.evaluate()));
    return value;
  };
  let index = 0;
  return withParameterLists(ce, call, count, {
    scope: expression.localScope,
    each: true,
    compute: (element) => {
      const i = index++;
      // The element is a node of the scope around `expression`. The parent of
      // the scope on top of the stack is the activation of that scope, which
      // holds the values of the locals of the running call.
      return inScopeContext(ce, around, () => {
        if (points.size === 0)
          return element.evaluate({ numericApproximation });
        const at: Record<string, Expression> = Object.create(null);
        for (const [name, elements] of points) at[name] = elements[i];
        return withValueShield(ce, points.keys(), () =>
          openValue(element).subs(at).evaluate({ numericApproximation })
        );
      });
    },
  });
}

/** The elements of the list that each variable of the calculus operator
 * `expression` holds in the running call. */
function listsAtVariables(
  expression: Expression
): Map<string, ReadonlyArray<Expression>> {
  const lists = new Map<string, ReadonlyArray<Expression>>();
  for (const [name, value] of calculusPointValues(expression)) {
    const elements = listElements(value);
    if (elements !== undefined) lists.set(name, elements);
  }
  return lists;
}

/** The names of the variables of the calculus operator `node` that hold a list in
 * the running call. The elements are not read: that can have an effect. */
function namesOfListVariables(node: Expression): string[] {
  return calculusPointValues(node)
    .filter(
      ([, value]) =>
        value.isIndexedCollection === true && !isFunction(value, 'Tuple')
    )
    .map(([name]) => name);
}

/** True when a calculus operator in `formula` has a variable, not one of `names`,
 * that holds a list in the running call: the inner integral of
 * `integrate(integrate(t*s, t), s)` with lists at `t` and `s`. Its value for an
 * element of `s` would be the list of its values for all the elements of `t`. */
function holdsListAtInnerVariable(
  formula: Expression,
  names: ReadonlySet<string>
): boolean {
  if (!isFunction(formula)) return false;
  return (
    namesOfListVariables(formula).some((name) => !names.has(name)) ||
    formula.ops.some((op) => holdsListAtInnerVariable(op, names))
  );
}

/** True when the value of `formula` at the lists of its variables `names` is not
 * the list of its values at the elements: in `D(q(t) + mean(t), t)`, the mean is not
 * the one of an element. The operator then keeps the whole lists as its point. */
function needsWholeLists(
  formula: Expression,
  names: ReadonlySet<string>
): boolean {
  return (
    readsListWhole(formula, names) || holdsListAtInnerVariable(formula, names)
  );
}

/** True when `value`, the value of `expression` at whole lists, is a list with an
 * operator left in its elements that needs these lists whole. Each element holds
 * that operator at the whole list, so its later value would add a level:
 * `integrate(q(t) + t + mean(t), t)` once `q` has a definition. An operator at no
 * list, as `integrate(exp(u^3), u, 0, 1)`, is a number in each element. */
function isSplitTooEarly(value: Expression, expression: Expression): boolean {
  if (!isFunction(expression) || !expression.localScope) return false;
  if (!value.isIndexedCollection || !value.has(OPERATORS_WITH_POINT))
    return false;
  const names = new Set(namesOfListVariables(expression));
  const isAtList = (e: Expression): boolean =>
    isFunction(e) &&
    ([...(pointVariableNames(e) ?? [])].some((name) => names.has(name)) ||
      e.ops.some(isAtList));
  return (
    names.size > 0 && isAtList(value) && needsWholeLists(expression.op1, names)
  );
}

/**
 * The value of the calculus operator on the operands `ops` at each element of the
 * lists that its variables hold in the running call, when `value`, its value for
 * the whole lists (`undefined` when it has none), holds an operator with no closed
 * form. `undefined` otherwise, for a matrix, for a formula that writes a list, and
 * when an evaluation can have an effect. It is `undefined` also when the formula
 * needs a whole list (`needsWholeLists()`).
 *
 * With `f(t) = integrate(q(t) + t, t)`, the `t^2/2` of the value is a list for
 * `f([1, 2])`, and the operator left in the value has one point for each element
 * of it: 1 in the first and 2 in the second.
 */
function openValueForEachElement(
  value: Expression | undefined,
  ops: readonly Expression[],
  options: EvaluateHandlerOptions
): Expression | undefined {
  const { expression } = options;
  if (!isFunction(expression) || !expression.localScope) return undefined;
  if (value !== undefined && !value.has(OPERATORS_WITH_POINT)) return undefined;
  // The value of `[q(t), t]` is the list of the values of `q(t)` and of `t`.
  if (writesList(expression.op1)) return undefined;
  // Asked before the elements are read.
  if (
    needsWholeLists(expression.op1, new Set(namesOfListVariables(expression)))
  )
    return undefined;
  const lists = listsAtVariables(expression);
  const [first] = lists.values();
  if (first === undefined) return undefined;
  // The power of a matrix is not the one of its elements.
  for (const elements of lists.values())
    if (elements.some((x) => x.isIndexedCollection && !isFunction(x, 'Tuple')))
      return undefined;
  // The operator is evaluated again for each element.
  if (!repeatsWithoutEffect([expression, ...ops], new Set())) return undefined;
  return valueForEachElement(ops, options, first.length);
}

/** `formulaEvaluation()` for an operator that binds the variable of its
 * formula (`apartFromCallees()`). The symbolic code runs with the library
 * definitions of the names that the program shadows
 * (`withLibraryBindings()`): it builds its results by name.
 *
 * The node stays unevaluated when its value holds a `Derivative` of a
 * library operator whose name the current scope hides
 * ({@link holdsHiddenLibraryDerivative}). */
function calculusEvaluation(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>,
  ...rest: [
    bounds?: Parameters<typeof formulaEvaluation>[1],
    policy?: Parameters<typeof formulaEvaluation>[2],
  ]
) {
  const separate = apartFromCallees(evaluate);
  return formulaEvaluation(
    (ops, options) => {
      const value =
        valueForEachElement(ops, options) ??
        withLibraryBindings(options.engine, ops, () => separate(ops, options));
      const { expression } = options;
      const elements = openValueForEachElement(value, ops, options);
      if (elements !== undefined) return elements;
      if (
        value !== undefined &&
        value !== expression &&
        !holdsHiddenLibraryDerivative(value) &&
        !(expression !== undefined && isSplitTooEarly(value, expression))
      )
        // Done after the handler, which hides the values of the names of the
        // formula while it runs.
        return expression?.localScope === undefined
          ? value
          : calculusNodesAtValues(value, expression.localScope);
      // With no value, the node stays as it is written, at the value of its
      // variable. It is this node: another node, made in the current scope, would
      // take the variable of a derivative that the caller passed for a parameter of
      // the running call. A node that holds an error declines: the error is then
      // its value (`D(If(x), x)`).
      if (
        expression?.localScope === undefined ||
        !expression.isValid ||
        pointVariableNames(expression) === undefined
      )
        return undefined;
      return calculusNodesAtValues(expression, expression.localScope);
    },
    ...rest
  );
}

/**
 * True when `expr` holds a `Derivative` of a symbol that is bound to the
 * library definition of its name, and a call of that name built in the
 * current scope reads another definition (`libraryNameHiddenInContext()`).
 * The symbolic code builds such a node while `withLibraryBindings()` runs
 * (the inert partial `Apply(Derivative(Zeta, 1), x)` of a function with no
 * closed form), but `Derivative` reads the operator by its name when it is
 * evaluated, after the override is gone: with a user function `Zeta`, it
 * would give the derivative of the user function. The calculus node is then
 * left as written, as it was before the symbolic code ran with the library
 * definitions. Inside an outer `withLibraryBindings()` that holds the name,
 * the name still reads the library, and the outer node does the test.
 */
function holdsHiddenLibraryDerivative(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (expr.operator === 'Derivative' && isSymbol(expr.op1)) {
    const name = expr.op1.symbol;
    const ce = expr.engine;
    const library = ce._evalContextStack[0]?.lexicalScope.bindings.get(name) as
      { operator?: object } | undefined;
    if (
      library?.operator !== undefined &&
      expr.op1.operatorDefinition === library.operator &&
      libraryNameHiddenInContext(
        ce,
        name,
        library.operator,
        isApplicableDef,
        true
      )
    )
      return true;
  }
  return expr.ops.some(holdsHiddenLibraryDerivative);
}

/** The calculus node `expression` on the operands `ops` with its variable
 * renamed, or `undefined` when no function that a parameter holds, and no list
 * that the integrand of a definite integral reads, has a free symbol of that
 * name (`apartFromCallees()`). `null` when a list has one and the variable cannot
 * be renamed: the node then stays unevaluated. */
function renamedApartFromCallees(
  ce: ComputeEngine,
  expression: Expression,
  ops: readonly Expression[],
  numericApproximation: boolean | undefined
): Expression | null | undefined {
  const apart = (node: Expression) =>
    renameBinderCapturingValues(
      node,
      undefined,
      () => undefined,
      (app) => functionParameterValue(ce, app),
      node.operator === 'Integrate'
    );
  // The function literal of a limit binds its variable.
  const limitApart = (limit: readonly Expression[]) => {
    const formula = limit[0] && apart(limit[0]);
    return formula && ce._fn('Limit', [formula, ...limit.slice(1)]);
  };
  // An operator nested in the formula applies the same function, and is evaluated
  // where the call is already replaced by its value: the variable of the `D` of
  // `limit(D(u*f(t), u), t, 2)` gets another name here.
  const nested = nestedApartFromCallees(ce, ops[0], (inner) =>
    inner.operator === 'Limit' && isFunction(inner)
      ? limitApart(inner.ops)
      : apart(inner)
  );
  const separated = nested !== undefined;
  if (nested) ops = [nested, ...ops.slice(1)];
  if (expression.operator === 'Limit')
    return (
      limitApart(ops) ?? (separated ? ce._fn('Limit', [...ops]) : undefined)
    );
  const node = ce._fn(expression.operator, [...ops], {
    scope: expression.localScope,
  });
  const separate = apart(node);
  const renamed = renamedApartFromLists(
    ce,
    separate ?? node,
    numericApproximation
  );
  if (renamed === null) return null;
  const outer = renamed ?? separate ?? (separated ? node : undefined);
  if (!numericApproximation || !isDefiniteIntegral(node)) return outer;
  const inLists = nestedApartFromLists(ce, outer ?? node, numericApproximation);
  return inLists === undefined ? outer : inLists;
}

/**
 * The formula `formula` of a calculus operator with `apart` applied to each
 * calculus operator in it (`renamedApartFromCalls()`), or `undefined` when
 * `apart` renames nothing.
 */
function nestedApartFromCallees(
  ce: ComputeEngine,
  formula: Expression | undefined,
  apart: (node: Expression) => Expression | undefined
): Expression | undefined {
  if (!formula?.has([...FORMULA_OPERATORS])) return undefined;
  const result = rewriteWithBinders(
    formula,
    (s) => s,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) =>
      isFormulaOperator(node)
        ? renamedApartFromCalls(
            node,
            shadowed,
            (s) => parameterActivationValue(ce, s),
            (app) => functionParameterValue(ce, app),
            apart
          )
        : undefined
  );
  return result === formula ? undefined : result;
}

/**
 * The definite integral `node` with its variables renamed, or `undefined` when
 * no list that a name of its integrand holds (`capturingListReader()`) has a
 * free symbol with the name of a variable. `null` when there is such a list and
 * the variable cannot be renamed. `shadowed` holds the names bound around
 * `node`.
 *
 * Two parts of the integrand read the variable by name, and are written out
 * before the rename:
 *
 * - the body of a called function: with `g(t) = t*x` and `const c = [x, 1]`, the
 *   integrand `g(x)*c` is `x_1^2*c` in the variable `x_1`;
 * - a list that is the whole formula of a calculus operator: with
 *   `const c = [x^2, 1]`, `c*D(c, x)` is `c*D([x_1^2, 1], x_1)`.
 */
function renamedApartFromLists(
  ce: ComputeEngine,
  node: Expression,
  numericApproximation: boolean | undefined,
  shadowed?: ReadonlySet<string>
): Expression | null | undefined {
  if (!isDefiniteIntegral(node) || singleNameOf(node.op1)) return undefined;
  // The integration hides the values of its variables by name, also in the
  // lists that it reads. A list is read here in the same way: with `x := 3`, the
  // list of `const c = [x, 1]` holds `x`.
  const variables = integrationVariableNames(node.ops);
  const hidden = <T>(fn: () => T): T => withValueShield(ce, variables, fn);
  const listAt = capturingListReader(ce, numericApproximation);
  const apart = (e: Expression) =>
    hidden(() =>
      renameBinderCapturingValues(e, shadowed, listAt, undefined, true)
    );
  const limits = node.ops.slice(1);
  const written = limits.flatMap((l) => limitName(l) ?? []);
  const rename = (integral: Expression): Expression | undefined => {
    const renamed = apart(integral);
    // A limit that names no variable takes a parameter of the integrand, which
    // only the literal binds.
    const e = renamed ?? integral;
    if (written.length === limits.length || !isFunction(e)) return renamed;
    const literal = isFunction(e.op1, 'Function') ? apart(e.op1) : undefined;
    if (!isFunction(literal)) return renamed;
    // A parameter that a limit names is renamed with the limit only.
    const parameters = new Set(boundVariableNames(literal));
    const named = e.ops.slice(1).flatMap((l) => limitName(l) ?? []);
    if (named.some((v) => !parameters.has(v))) return renamed;
    return ce.function('Integrate', [literal, ...e.ops.slice(1)]);
  };
  const withIntegrand = (integrand: Expression): Expression => {
    const parameters = isFunction(node.op1, 'Function')
      ? node.op1.ops.slice(1)
      : [];
    return ce.function('Integrate', [
      parameters.length > 0
        ? ce.function('Function', [integrand, ...parameters])
        : integrand,
      ...limits,
    ]);
  };

  // The rename refuses an operator whose formula is a name, so the lists are
  // written first.
  let integrand = liftIntegrand(node.op1);
  const formulas = hidden(() => withListsAsFormulas(ce, integrand, listAt));
  const renamed = rename(
    formulas === integrand ? node : withIntegrand(formulas)
  );
  if (renamed === undefined) return undefined;
  integrand = formulas;
  const names = formulaVariableNames(node.op1, integrand, written);
  const read = namesReadByCalledFunctions(integrand);
  if (!names.some((name) => read.has(name))) return renamed;
  if (holdsLiteralReadingTwice(integrand, names)) return null;
  // A coefficient that is written in the integrand keeps its name, and the
  // called body reads its value (`withCoefficientsApart()`).
  const inlined = withValueShield(
    ce,
    formulaSymbols(integrand),
    () => expandFormulaCalls(formulas, names),
    'formula'
  );
  if (!inlined) return null;
  if (numericApproximation && readsNamesOfTwoBindings(inlined, names))
    return null;
  return rename(withIntegrand(inlined)) ?? null;
}

/** `node` with the variables of each definite integral below it renamed
 * (`renamedApartFromLists()`), `undefined` when there is nothing to rename, and
 * `null` when a variable cannot be renamed.
 * `N()` integrates over the nested integrals by quadrature, and reads the lists
 * by name. */
function nestedApartFromLists(
  ce: ComputeEngine,
  node: Expression,
  numericApproximation: boolean | undefined
): Expression | null | undefined {
  if (!isFunction(node) || !node.ops.some((op) => op.has('Integrate')))
    return undefined;
  let refused = false;
  const renamed = rewriteWithBinders(
    node,
    (s) => s,
    undefined,
    false,
    undefined,
    undefined,
    (e, shadowed) => {
      if (e === node) return undefined;
      const inner = renamedApartFromLists(
        ce,
        e,
        numericApproximation,
        shadowed
      );
      if (inner === null) refused = true;
      return inner ?? undefined;
    }
  );
  if (refused) return null;
  return renamed === node ? undefined : renamed;
}

/** The name of the variable of the limit `l`, or `undefined` when it names
 * none. */
function limitName(l: Expression): string | undefined {
  const name = isFunction(l) ? sym(l.op1) : undefined;
  return name === 'Nothing' ? undefined : name;
}

/**
 * The reader of the lists that a definite integral puts in its integrand in
 * place of a name: the constant lists (`withConstantLists()`) and, under `N()`,
 * the list or the tuple that a constant or a variable holds. A free symbol of such a list is the one of the program: with
 * `const c = [x, 1]`, the integrand `(x − c)⁻²` is `[(x_1 − x)⁻², (x_1 − 1)⁻²]`
 * in the variable `x_1`.
 *
 * The argument of a parameter is not read: it is a part of the formula, and its
 * symbols can be the variable (`docs/SCOPING-MODEL.md`).
 */
function capturingListReader(
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): (s: Expression & { symbol: string }) => Expression | undefined {
  const constantListOf = constantListReader(ce);
  return (s) => {
    const constant = constantListOf(s);
    if (constant !== undefined || !numericApproximation) return constant;
    const def = valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
    if (!def || def._hasValueProvider || isFunctionLiteralParameter(def))
      return undefined;
    const value = def.value;
    return isFunction(value, 'List') || isFunction(value, 'Tuple')
      ? value
      : undefined;
  };
}

/** The point and order are values in the caller. Read them in order
 * before the symbolic pass hides the assignments of the coefficients. */
function* prepareSeriesInputs(
  ops: readonly Expression[]
): Generator<Expression, readonly Expression[], Expression> {
  const [body, variable, point, order] = ops;
  if (!point || !order) return ops;
  const at = isNumber(point) ? point : yield point;
  const n = isNumber(order) ? order : yield order;
  return [body, variable, at, n];
}

/** Prepare inputs that the symbolic reductions and quadrature can revisit.
 * The integral stays unevaluated when the value of a bound cannot be told
 * apart from an integration variable (`boundValueInCaller()`). That bound is
 * then left as written, so its effects run again when the result is
 * evaluated. The other bounds with an effect keep their values. */
function* prepareIntegralInputs(
  ops: readonly Expression[]
): Generator<
  Expression,
  readonly Expression[] | { unevaluated: readonly Expression[] },
  Expression
> {
  let prepared: Expression[] | undefined;
  // A derivative that still awaits a formula can give a list even though
  // its result type is scalar until the requests are resolved. When it is
  // the whole integrand, resolve it once before selecting a route.
  const f = ops[0];
  if (isFunction(f, 'Function')) {
    const statement = f.op1;
    const body =
      isFunction(statement, 'Block') && statement.nops === 1
        ? statement.op1
        : statement;
    if (isFunction(body, 'D') && pendingFormula(body)) {
      const value = yield body;
      if (value !== body) {
        prepared = [...ops];
        prepared[0] = f.engine.function('Function', [value, ...f.ops.slice(1)]);
      }
    }
  }
  // Give the reductions each effectful bound once in source order.
  // An unresolved mathematical function can remain part of the bound.
  const variables = integrationVariableNames(ops);
  // After an ambiguous bound, the others are still evaluated: each effect
  // runs once. `unevaluated` holds the values of the bounds with an effect.
  let ambiguous = false;
  const unevaluated = [...(prepared ?? ops)];
  for (let i = 1; i < ops.length; i++) {
    const limit = ops[i];
    if (!isFunction(limit, 'Limits')) continue;
    let parts: Expression[] | undefined;
    let kept: Expression[] | undefined;
    for (let j = 1; j < limit.nops; j++) {
      const bound = limit.ops[j];
      const value = yield* boundValueInCaller(ops, i - 1, bound, variables);
      if (value === undefined) ambiguous = true;
      else if (value !== bound.canonical) {
        (parts ??= [...limit.ops])[j] = value;
        if (hasDefinedEffect(bound)) (kept ??= [...limit.ops])[j] = value;
      }
    }
    if (parts) (prepared ??= [...ops])[i] = limit.engine._fn('Limits', parts);
    if (kept) unevaluated[i] = limit.engine._fn('Limits', kept);
  }
  return ambiguous ? { unevaluated } : (prepared ?? ops);
}

/** The names of the integration variables of `Integrate(...ops)`: the
 * variable of each limit (`limitVariable()`) and the names that the
 * parameters of a function-literal integrand bind. */
function integrationVariableNames(ops: readonly Expression[]): string[] {
  const [integrand, ...limits] = ops;
  if (integrand === undefined) return [];
  const names: string[] = [];
  for (const i of limits.keys()) {
    const v = limitVariable(integrand, limits, i);
    if (v && v !== 'Nothing') names.push(v);
  }
  if (isFunction(integrand, 'Function'))
    for (const p of integrand.ops.slice(1))
      names.push(...functionLiteralParameterNames(p));
  return names;
}

/**
 * The bound `bound` of the limit at index `k` of `Integrate(...ops)`, with
 * the integration variables `variables`, where a call of a user function
 * whose body reads the name of a variable is computed in the caller
 * (`callsReadingVariables()`). A bound with an effect is evaluated there as a
 * whole, once.
 *
 * A call can also have an integration variable in its arguments: with
 * `x := 5` and `h := t ↦ x + t`, the bound `h(x)` of `Limits(y, 0, h(x))`
 * after `Limits(x, 0, 1)` is `5 + x`, where `5` is the global `x` and `x` is
 * the variable. The two are told apart by name here: the occurrences of the
 * variable in the bound are renamed to a fresh symbol, the bound is computed,
 * and the fresh symbol is renamed back.
 *
 * The fresh symbol is bound in a scope that is never pushed. The evaluation
 * of a request can throw or be asynchronous, and no context is then left on
 * the stack.
 *
 * `undefined` when the value holds a global with no value that has the name
 * of the variable of an enclosing limit (one before the index `k`): with no
 * value for `x` in the example above, the value is `x + x`, where only one `x`
 * is the variable.
 */
function* boundValueInCaller(
  ops: readonly Expression[],
  k: number,
  bound: Expression,
  variables: ReadonlyArray<string>
): Generator<Expression, Expression | undefined, Expression> {
  const written = bound.canonical;
  const effectful = hasDefinedEffect(bound);
  const read = namesReadByCalledFunctions(written);
  if (!effectful && !variables.some((v) => read.has(v))) return written;
  const ce = written.engine;
  const [integrand, ...limits] = ops;

  // A symbol of the bound is a variable of the integral when it has the
  // binding of a variable that a limit names, or the name of a variable that
  // an outer limit leaves implicit. Another symbol of the same name (the
  // upper bound of `∫₀ᵏ k dk`) is read in the caller.
  const implicit = implicitVariablesRead(integrand, limits, k, written);
  const named = new Map<string, Expression['valueDefinition']>();
  for (const l of limits)
    if (isFunction(l) && isSymbol(l.op1))
      named.set(l.op1.symbol, l.op1.valueDefinition);

  const scope: Scope = {
    parent: ce.context.lexicalScope,
    bindings: new Map(),
  };
  const fresh = new Map<string, Expression>();
  const original = new Map<string, Expression>();
  const used = new Set([
    ...written.symbols,
    ...namesReadByCalledFunctions(written, true),
  ]);
  const freshFor = (s: Expression & { symbol: string }): Expression => {
    const known = fresh.get(s.symbol);
    if (known) return known;
    let name = freshSymbolName(`${s.symbol}_1`, used);
    while (ce.lookupDefinition(name) !== undefined) {
      used.add(name);
      name = freshSymbolName(`${s.symbol}_1`, used);
    }
    used.add(name);
    // The value of the variable is not known: only its type is given.
    ce._inScope(scope, () => ce.declare(name, s.type.type));
    markBinderVariable(scope, name);
    const symbol = ce._bindingSymbol(name, scope)!;
    fresh.set(s.symbol, symbol);
    original.set(name, s);
    return symbol;
  };
  const renamed = rewriteWithBinders(written, (s, shadowed) => {
    if (shadowed?.has(s.symbol) || !variables.includes(s.symbol)) return s;
    if (implicit.includes(s.symbol)) return freshFor(s);
    // An effect can show its operand (a print, a host function): a variable
    // keeps its name there unless a called function reads that name.
    if (effectful && !read.has(s.symbol)) return s;
    const def = s.valueDefinition;
    return def !== undefined && sameBindingDef(def, named.get(s.symbol))
      ? freshFor(s)
      : s;
  });

  let value = effectful
    ? yield renamed
    : yield* callsReadingVariables(renamed, variables);
  // The names of the enclosing variables, without one that keeps its name in
  // a bound with an effect. Each occurrence of the others was renamed, so one
  // of these names in `value` is the symbol of the caller, and it has no
  // value. It comes from the body of a called function, or from an argument:
  // with `a := x`, `k(a)` holds the global `x`.
  const outer = [...limits.keys()]
    .slice(0, k)
    .map((i) => limitVariable(integrand, limits, i))
    .filter(
      (v): v is string =>
        v !== undefined &&
        (!effectful || read.has(v) || !holdsFreeSymbol(written, [v]))
    );
  const readsOuter = (e: Expression) => {
    if (outer.length === 0) return false;
    if (holdsFreeSymbol(e, outer)) return true;
    const names = namesReadByCalledFunctions(e);
    return outer.some((v) => names.has(v));
  };
  // With no variable renamed, a symbol of that name in the bound is one of
  // the caller, and the caller of this function evaluates the bound.
  if (
    fresh.size === 0 &&
    (effectful || holdsFreeSymbol(written, variables)) &&
    !readsOuter(value)
  )
    return value;

  // A call in a branch that the evaluation did not select (the condition
  // reads the variable) is still there. Its body is inlined, and the globals
  // that the body reads are replaced by their values. Nothing is evaluated:
  // the branch may never be selected.
  const readsVariable = (e: Expression) => {
    const names = namesReadByCalledFunctions(e);
    return variables.some((v) => names.has(v));
  };
  if (readsVariable(value))
    value = withCallerValues(inlineLambdaApplications(value), variables);
  // A function with several statements is not inlined: the literal, with the
  // values of the globals in place, is applied instead of the name.
  if (readsVariable(value))
    value = rewriteWithBinders(
      value,
      (s) => s,
      undefined,
      false,
      undefined,
      (app, args) => {
        const literal = userFunctionLiteral(app);
        // The inner call of a recursive function would still read the global.
        if (literal === undefined || literal.has(app.operator))
          return undefined;
        const closed = withCallerValues(literal, variables);
        return closed === literal || readsVariable(closed)
          ? undefined
          : ce.function('Apply', [closed, ...args]);
      }
    );
  // A global with no value stays a symbol, and the integral would take it for
  // the enclosing variable of the same name. A symbol with the name of the
  // variable of this limit, or of a later one, is not taken for it: the
  // integral over that variable is computed before the bound is put in.
  if (readsOuter(value)) return undefined;
  // The bound is then left as written, so that an integral that stays
  // unevaluated reads the global when it has a value. A bound with an effect
  // must not run again, and a function that reads another global that has a
  // value must not run while the integral hides it: they keep the value.
  // All the scopes are searched: the innermost one can be the scope of the
  // integral, where the name is the variable, which has no value.
  const readsValue = (v: string) => {
    if (!read.has(v)) return false;
    let s: Scope | null = ce.context.lexicalScope;
    for (; s; s = s.parent) {
      const def = s.bindings.get(v);
      if (isValueDef(def) && def.value.value !== undefined) return true;
    }
    return false;
  };
  if (
    !effectful &&
    holdsFreeSymbol(value, variables) &&
    !variables.some(readsValue)
  )
    return written;

  const restore = (s: Expression & { symbol: string }) =>
    original.get(s.symbol);
  return rewriteWithBinders(
    value,
    (s) => restore(s) ?? s,
    undefined,
    false,
    undefined,
    undefined,
    // A function that the bound calls can bind the name of the variable
    // (the index of a `Sum`): that binder is renamed first.
    (node, shadowed) => renameBinderCapturingValues(node, shadowed, restore)
  );
}

/**
 * `expr`, a value computed in the caller that holds no variable of the
 * integral, with each free symbol that has the name of one of the
 * `variables` replaced by its value. Such a symbol comes from the body of a
 * called function, in a branch that the evaluation did not select: with
 * `x := 5` and `f := t ↦ If(t > 0, x + t, 1)`, `f(u)` is
 * `If(u > 0, x + u, 1)`, where `x` is `5`. A symbol with no value stays.
 */
function withCallerValues(
  expr: Expression,
  variables: ReadonlyArray<string>
): Expression {
  return rewriteWithBinders(expr, (s, shadowed) =>
    shadowed?.has(s.symbol) || !variables.includes(s.symbol)
      ? s
      : (s.value ?? s)
  );
}

/** Whether `expr` holds a symbol with one of the `names` that no binder of
 * `expr` binds. */
function holdsFreeSymbol(
  expr: Expression,
  names: ReadonlyArray<string>
): boolean {
  if (!expr.symbols.some((s) => names.includes(s))) return false;
  let found = false;
  rewriteWithBinders(expr, (s, shadowed) => {
    if (names.includes(s.symbol) && !shadowed?.has(s.symbol)) found = true;
    return s;
  });
  return found;
}

/** The lazy operators that evaluate each of their operands
 * (`callsReadingVariables()`). */
const EAGER_LAZY_OPERATORS: ReadonlySet<string> = new Set(['Add', 'Multiply']);

/** The operators that the differentiation of a formula evaluates before it takes
 * the derivative of their value. */
const NESTED_FORMULA_HEADS: string[] = [
  'D',
  'EvaluateAt',
  'Integrate',
  'JacobianMatrix',
  'Limit',
  'Series',
];

/**
 * The formula `formula` of a derivative in the variables `names` with the bodies of
 * the local functions that it applies inside an operator that is evaluated before
 * the differentiation written in place (`withAppliedBodiesReadingVariables()`): that
 * operator would read `names` in the activation of the function. `undefined` when
 * such a body cannot be written in place. The differentiation reads the other bodies.
 */
function withLocalBodiesInNestedFormulas(
  formula: Expression,
  names: ReadonlyArray<string>
): Expression | undefined {
  if (!formula.has(NESTED_FORMULA_HEADS)) return formula;
  return withAppliedBodiesReadingVariables(formula, names, true);
}

/**
 * The bound `bound` of an integral with the integration variables
 * `variables`, where each subexpression that calls a user function whose body
 * reads the name of a variable is replaced by its value in the caller. A
 * bound is a value computation (`docs/SCOPING-MODEL.md`): with `x := 5` and
 * `g := t ↦ x`, the bound `g(0)` of `Limits(y, 0, g(0))` after
 * `Limits(x, 0, 1)` is `5`. The integral hides the values of its variables
 * by name while it integrates (`withValueShield()`), and the shield also hid
 * the global `x` that the body of `g` reads, so the bound was `0`. The
 * subexpression is evaluated here, before the shield.
 *
 * The outermost subexpression that holds no free symbol with the name of a
 * variable is replaced (`Sum(g(x), Limits(x, 1, 2))` binds its own `x`): in `x + g(0)` the `x` stays the variable, and `g(0)`
 * becomes `5`. The walk does not enter a node that binds a name or the
 * operands of a lazy operator that it evaluates only when it needs them.
 * `boundValueInCaller()` renames the variables of the integral first, so
 * that a call such as `g(x)` is replaced too. `bound` itself is returned
 * when nothing is replaced.
 */
function* callsReadingVariables(
  bound: Expression,
  variables: ReadonlyArray<string>
): Generator<Expression, Expression, Expression> {
  if (variables.length === 0 || !isFunction(bound)) return bound;
  const read = namesReadByCalledFunctions(bound);
  if (!variables.some((v) => read.has(v))) return bound;
  // The subexpressions to replace, outermost first.
  const parts: Expression[] = [];
  // A subtree reached through several operands (a shared node) is walked
  // once, and its value is computed once.
  const visited = new Set<Expression>();
  const collect = (node: Expression): void => {
    if (!isFunction(node) || visited.has(node)) return;
    visited.add(node);
    if (
      !holdsFreeSymbol(node, variables) &&
      [...namesReadByCalledFunctions(node)].some((n) => variables.includes(n))
    ) {
      parts.push(node);
      return;
    }
    if (boundVariableNames(node).length > 0) return;
    // A lazy operator always evaluates at most its first operand, when its
    // role is `value`: the condition of an `If` or the first condition of a
    // `Which`. A branch, a later condition of a `Which`, and an operand of
    // `And` or `Or` after the first are evaluated only when needed. `Add` and
    // `Multiply` are lazy and evaluate every operand.
    const def = node.operatorDefinition;
    if (def?.lazy === true && !EAGER_LAZY_OPERATORS.has(node.operator)) {
      if (def.operandRoles(node.ops)?.[0] === 'value') collect(node.ops[0]);
      return;
    }
    for (const op of node.ops) collect(op);
  };
  collect(bound);
  if (parts.length === 0) return bound;
  const values = new Map<Expression, Expression>();
  for (const part of parts)
    values.set(part, withCallerValues(yield part, variables));
  return rewriteWithBinders(
    bound,
    (s) => s,
    undefined,
    false,
    undefined,
    (app) => values.get(app)
  );
}

/** `expr` with each name that is the whole formula of a calculus operator
 * replaced by the list with a free symbol that `listAt` gives for it. */
function withListsAsFormulas(
  ce: ComputeEngine,
  expr: Expression,
  listAt: (s: Expression & { symbol: string }) => Expression | undefined
): Expression {
  if (![...FORMULA_OPERATORS].some((head) => expr.has(head))) return expr;
  const listOf = (app: Expression): Expression | undefined => {
    if (!isFunction(app) || !FORMULA_OPERATORS.has(app.operator))
      return undefined;
    const name = isLibraryOperator(app) ? singleNameOf(app.op1) : undefined;
    const list = name && listAt(name);
    return list && list.freeVariables.length > 0 ? list : undefined;
  };
  // An index around the operator that has the name of a symbol of the list is
  // renamed: with `const c = [k*x, 1]`, the `k` of `D(c, x)` in a sum over `k`
  // is the one of the program.
  return rewriteFormula(
    expr,
    () => undefined,
    (app, ops, shadowed) => {
      const list = listOf(app);
      if (list === undefined || shadowed?.has(singleNameOf(ops[0])!.symbol))
        return undefined;
      return ce.function(app.operator, [list, ...ops.slice(1)]);
    },
    listOf
  );
}

/** True when `expr` is an `Integrate` whose value is not a function of one of
 * its variables: each of its limits has bounds. */
function isDefiniteIntegral(
  expr: Expression
): expr is Expression & FunctionInterface {
  return (
    isFunction(expr, 'Integrate') &&
    expr.nops > 1 &&
    (pointVariableNames(expr)?.size ?? 0) === 0
  );
}

/** The symbol that is the whole formula `f`. The value of that symbol is then
 * the formula, and a symbol of the value can be the variable of the integral
 * (`docs/SCOPING-MODEL.md`). The body `c` of a literal with parameters, such as
 * `x => c`, is not such a formula: a symbol of its value is not a parameter. */
function singleNameOf(
  f: Expression | undefined
): (Expression & { symbol: string }) | undefined {
  let body = isFunction(f, 'Function') && f.nops === 1 ? f.op1 : f;
  while (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
  return isSymbol(body) ? body : undefined;
}

/**
 * The integrand `body` of a definite integral with each constant of the
 * program that holds a list replaced by that list.
 *
 * A closed form that keeps the name of such a constant is one formula for all
 * the elements, but the interval can hold a pole for some of them only: with
 * `const c = [1, 9]`, `∫₀⁵ (x − c)⁻² dx` is `[+∞, 5/36]`. With the list in
 * the integrand, each element has an integral of its own, which checks its
 * own poles (`integrateListIntegrand()`).
 *
 * A constant stays a symbol when its value has an effect, when it is too long
 * to be written out (`listElements()`), or when it holds a free symbol that a
 * binder of `body` or an enclosing integral would capture. The variable of a
 * definite integral in `body` is renamed instead: with `const c = [x, 1]`,
 * `∫₀¹ ∫₀⁵ (x − c)⁻² dx dy` has a pole for the second element.
 */
function withConstantLists(ce: ComputeEngine, body: Expression): Expression {
  const listOf = constantListReader(ce);
  const visit = (
    s: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression => {
    if (shadowed?.has(s.symbol)) return s;
    const list = listOf(s);
    if (list === undefined || isLongList(list)) return s;
    return shadowed && list.freeVariables.some((name) => shadowed.has(name))
      ? s
      : list;
  };
  // `c[k]` and `Sum(c)` read the whole list and give one value. The closed
  // form keeps them, and the check for a pole reads their value
  // (`withAssignedValues()`).
  const keep = (
    node: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): boolean =>
    isFunction(node) &&
    isLibraryOperator(node) &&
    !typeCouldBeCollection(node.type.type) &&
    node.ops.some(
      (op, i) =>
        isSymbol(op) && !mapsOperand(node, i) && visit(op, shadowed) !== op
    );
  return rewriteWithBinders(
    body,
    visit,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) =>
      renamedApartFromLists(ce, node, false, shadowed) ?? undefined,
    undefined,
    { keep }
  );
}

/** The reader of the lists that the constants of the program hold: the list
 * that the constant `s` holds, or `undefined`. A list that is too long to be
 * written out (`isLongList()`) is a lazy collection. */
function constantListReader(
  ce: ComputeEngine
): (s: Expression & { symbol: string }) => Expression | undefined {
  const lists = new Map<object, Expression | undefined>();
  return (s) => {
    const def = valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
    if (def?.isConstant !== true) return undefined;
    // The value of a constant that is a number is not read, since a value
    // function would compute it. The type of a constant local of a function
    // is found without the arguments of the call: with `const d = k + 1`, it
    // is `number` also when `k` holds a list.
    if (isSubtype(def.type.type, 'number') && !readsActivationHalf(def))
      return undefined;
    if (!lists.has(def)) {
      // The value can read another constant that is hidden, in the scope of
      // its declaration.
      const value = inFormulaCaller(() => {
        const stored = def.storedValue;
        return stored && isTransitivelyPure(stored)
          ? asWrittenList(ce, stored.evaluate())
          : undefined;
      });
      // An enclosing integral that left the constant as a symbol can bind a
      // free symbol of the list: in `∫₀¹ ∫₀² c·x dx dy` with
      // `const c = [y, 9]`, the `y` of the list is not the variable.
      const usable =
        value !== undefined &&
        (isFunction(value, 'List') || isLongList(value)) &&
        !(isEnclosingCoefficient(def) && value.freeVariables.length > 0);
      lists.set(def, usable ? value : undefined);
    }
    return lists.get(def);
  };
}

/** True when `b`, a bound or its value, is typed as a list. A tuple is a
 * point. */
function isListBound(b: Expression): boolean {
  return (
    sym(b) !== 'Nothing' &&
    !isFunction(b, 'Tuple') &&
    (b.isIndexedCollection || isSubtype(b.type.type, LIST_OF_ANY_TYPE))
  );
}

/** True when the value `b` of a bound is not infinite, and, when it is a list,
 * no element of it is known to be infinite. A lazy list, whose elements are not
 * computed here, is finite when the type of its elements says so. */
function isFiniteBoundValue(b: Expression): boolean {
  if (!isListBound(b)) return b.isInfinity !== true;
  const elementType = collectionElementType(b.type.type);
  if (elementType && isSubtype(elementType, 'finite_number')) return true;
  return isFunction(b, 'List') && b.ops.every(isFiniteBoundValue);
}

/**
 * True when one closed form of the integral of `integrand` is correct for every
 * element of the lists in `bounds`, the values of the bounds: the integrand has
 * no singular point, and no element is infinite. The closed form for the whole
 * list is then used, and it is not computed again for each element. A bound that
 * reads the variable of another limit must have no singular point either: it is
 * in the integrand of that limit.
 *
 * The other bound of a single integral can be infinite when the antiderivative
 * has a finite value there, as `e^(−x²)` does. The antiderivative of `x·eˣ` has
 * none at `−∞`: the integral is then a limit, which is taken for each element.
 */
function hasOneClosedForm(
  integrand: Expression,
  variables: ReadonlySet<string>,
  bounds: ReadonlyArray<Expression>
): boolean {
  if (![integrand, ...bounds].every((e) => isFiniteEverywhere(e, variables)))
    return false;
  const [open, ...others] = bounds.filter((b) => !isFiniteBoundValue(b));
  if (open === undefined) return true;
  if (others.length > 0 || bounds.length !== 2 || isListBound(open))
    return false;
  const [variable] = variables;
  const ce = integrand.engine;
  const at = withValueShield(ce, variables, () =>
    ce
      .function('Apply', [
        ce.function('Function', [
          antiderivative(integrand, variable),
          ce.symbol(variable),
        ]),
        open,
      ])
      .evaluate()
  );
  return at.isValid && at.isNaN !== true && at.isInfinity !== true;
}

/** The list of `values`. A condition that is the same for all of them is the
 * condition of the list: `If(n ≠ −1, [a, b])`, not
 * `[If(n ≠ −1, a), If(n ≠ −1, b)]`. */
function listWithSharedCondition(
  ce: ComputeEngine,
  values: ReadonlyArray<Expression>
): Expression {
  const parts = values.map(restrictionParts);
  const condition = parts[0]?.condition;
  return condition !== undefined &&
    parts.every((p) => p?.condition.isSame(condition))
    ? ce.function('If', [
        condition,
        ce.function(
          'List',
          parts.map((p) => p!.value)
        ),
      ])
    : ce.function('List', values);
}

/** True when a bound of `limits` has an effect, which must not run again. */
function hasImpureBound(limits: ReadonlyArray<Expression>): boolean {
  return limits.some((l) => isFunction(l) && l.isPure !== true);
}

/** The integral that `compute` gives for `read`, the values of `limits`, when
 * a bound has an effect. Return `undefined` when no bound has one: the caller
 * goes on with `limits`. */
function withBoundValues<T>(
  limits: ReadonlyArray<Expression>,
  read: ReadonlyArray<Expression>,
  compute: (limits: ReadonlyArray<Expression>) => T
): T | undefined {
  return hasImpureBound(limits) && !hasImpureBound(read)
    ? compute(read)
    : undefined;
}

/**
 * True when `first`, the integral for the first element of a list bound, has no
 * value and the integrand has no antiderivative. The search for a closed form,
 * which is slow when it fails, is then not done again for the other elements.
 */
function hasNoClosedForm(
  first: Expression | undefined,
  integrand: Expression,
  limits: ReadonlyArray<Expression>
): boolean {
  if (first !== undefined && !isFunction(first, 'Integrate')) return false;
  // The last limit is the innermost integral.
  const variable = limitVariable(integrand, limits, limits.length - 1);
  return (
    variable !== undefined &&
    antiderivative(liftIntegrand(integrand), variable).has('Integrate')
  );
}

/** True when an interval of `limits` can give the integral a value although
 * `integrand` has no antiderivative: an infinite or an empty interval, or one
 * over which the integrand has a symmetry. */
function hasSpecialInterval(
  integrand: Expression,
  limits: ReadonlyArray<Expression>
): boolean {
  return limits.some((l, k) => {
    if (!isFunction(l, 'Limits')) return false;
    const [, lower, upper] = l.ops;
    if (lower.isInfinity || upper.isInfinity || lower.isSame(upper))
      return true;
    const variable = limitVariable(integrand, limits, k);
    return (
      variable !== undefined &&
      integrateDefiniteElementary(
        liftIntegrand(integrand),
        variable,
        lower,
        upper
      ) !== undefined
    );
  });
}

/**
 * The exact value of a definite integral with a bound that is a list: one
 * integral for each element, as on the numeric route. With several limits,
 * element `i` is the complete integral in which each list is replaced by its
 * element `i`.
 *
 * One closed form for the whole list cannot be used, because the interval holds
 * a pole for some of the elements only: `∫₀ᵇ (x − 1)⁻² dx` is `[1, +∞]` for
 * `b = [1/2, 5]`. `integrate` computes the integral of one element.
 *
 * Return `undefined` when no bound is a list, or when one closed form is
 * correct for every element (`hasOneClosedForm()`). Return an `Integrate` when
 * no element has a value, or when a list is too long to be written out. It holds
 * the bounds of `ops`, not those of the call: a bound of the call can have an
 * effect that ran when `ops` was prepared.
 */
function integrateListBounds(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  integrate: (ops: readonly Expression[]) => Expression | undefined
): Expression | undefined {
  const [integrand, ...limits] = ops;
  if (
    !limits.some(
      (l) =>
        isFunction(l, 'Limits') &&
        l.ops.slice(1).some((b) => isListBound(b) || mayReadList(ce, b))
    )
  )
    return undefined;

  // A bound can read the variables of the limits before it.
  const outer: string[] = [];
  const read = limits.map((l, k) => {
    const values = isFunction(l, 'Limits')
      ? withValueShield(ce, [...outer], () =>
          l.ops.slice(1).map((b) => (sym(b) === 'Nothing' ? b : b.evaluate()))
        )
      : [];
    const v = limitVariable(integrand, limits, k);
    if (v) outer.push(v);
    return values;
  });

  // The lengths are compared in the order of the numeric route, and before the
  // elements of a lazy list are computed.
  let length: number | undefined;
  for (const b of [...read].reverse().flat()) {
    if (!isListBound(b) || b.count === undefined) continue;
    const n = Number(b.count);
    if (length !== undefined && length !== n)
      return ce.error('incompatible-dimensions', `${length} vs ${n}`);
    length = n;
  }
  const bounds = read.map((values) => values.map((b) => asWrittenList(ce, b)));
  const isWrittenOrLong = (b: Expression) =>
    isFunction(b, 'List') || isLongList(b);
  const count = bounds.flat().some(isWrittenOrLong) ? length : undefined;

  const limitsOver = (element: (b: Expression) => Expression) =>
    limits.map((l, k) =>
      isFunction(l, 'Limits')
        ? ce.function('Limits', [l.op1, ...bounds[k].map(element)])
        : l
    );

  const unevaluated = () =>
    ce.function('Integrate', [
      integrand,
      ...(hasImpureBound(limits) ? limitsOver((b) => b) : limits),
    ]);

  if (
    count === undefined ||
    hasOneClosedForm(
      liftIntegrand(integrand).canonical,
      new Set(integrationVariableNames(ops)),
      bounds.flat()
    )
  ) {
    return withBoundValues(
      limits,
      limitsOver((b) => b),
      (l) => integrate([integrand, ...l]) ?? unevaluated()
    );
  }
  if (bounds.flat().some(isLongList)) return unevaluated();

  return withValueShield(ce, outer, () => {
    let hasValue = count === 0;
    let isOpen = false;
    const results: Expression[] = [];
    for (let i = 0; i < count; i++) {
      const element = [
        integrand,
        ...limitsOver((b) => (isFunction(b, 'List') ? b.ops[i] : b)),
      ];
      const value =
        isOpen && !hasSpecialInterval(integrand, element.slice(1))
          ? undefined
          : integrate(element);
      if (i === 0) isOpen = hasNoClosedForm(value, integrand, limits);
      if (value !== undefined && !isFunction(value, 'Integrate'))
        hasValue = true;
      results.push(value ?? ce.function('Integrate', element));
    }
    return hasValue ? listWithSharedCondition(ce, results) : unevaluated();
  });
}

/**
 * The definite integral of an integrand that maps over a list that is too long
 * to be written out (`isLongList()`): the lazy list of the integrals of its
 * elements. `∫₀⁵ (x − (1..20000))⁻² dx` is `Map(k ↦ ∫₀⁵ (x − k)⁻² dx,
 * 1..20000)`. One closed form for the whole list cannot be used, because the
 * integrand has a pole between the bounds for some of the elements only. An
 * element is integrated when it is read, by the route of a scalar integrand.
 *
 * A bound that is a long list has a lazy list of integrals too. In an exact
 * evaluation, so has a bound that is a list of more than
 * `MAX_SIZE_EAGER_COLLECTION` elements, as the other operations on such a list
 * do. A list of a parameter of the running call is paired with it by
 * `withSymbolicIntegrand()` when both are short enough to be written out.
 *
 * Return `undefined` when the integral has no such list, or when one closed
 * form is correct for every element (`factorsOfVariables()`,
 * `hasOneClosedForm()`). Return `null` when the integral cannot be split: it
 * stays unevaluated.
 */
function integrateLongLists(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | null | undefined {
  const [integrand, ...limits] = ops;
  if (
    severalStatementsBody(integrand) ||
    !limits.every(
      (l) =>
        isFunction(l, 'Limits') &&
        sym(l.op2) !== 'Nothing' &&
        sym(l.op3) !== 'Nothing'
    )
  )
    return undefined;
  const formula = liftIntegrand(integrand).canonical;
  const named = limitsWithImplicitVariables(integrand, limits);
  const variables = new Set(integrationVariableNames(ops));
  const constantList = constantListReader(ce);
  const split = (
    e: Expression,
    points: ReadonlyArray<Expression>,
    splitAtPoints = false
  ) => splitLongLists(ce, e, points, variables, constantList, splitAtPoints);
  const valueOf = (e: Expression) =>
    numericApproximation ? e.N() : e.evaluate();

  const isWritten = isFunction(formula, 'List') || isFunction(formula, 'Tuple');
  const holdsNoLongList = isWritten
    ? formula.ops.every((e) => split(e, []) === undefined)
    : split(formula, []) === undefined;
  const isShortList = (b: Expression) =>
    isFunction(b, 'List') && b.nops <= MAX_SIZE_EAGER_COLLECTION;
  if (
    holdsNoLongList &&
    (isWritten ||
      !limits.some(
        (l) =>
          isFunction(l) &&
          l.ops
            .slice(1)
            .some(
              (b) => (isListBound(b) && !isShortList(b)) || mayReadList(ce, b)
            )
      ))
  )
    return undefined;

  // The bounds are read now: a later assignment must not change an element. A
  // bound can read the variables of the limits before it.
  const outer: string[] = [];
  const bounds = limits.flatMap((l, i) => {
    const values = withValueShield(ce, outer, () =>
      (l as Expression & FunctionInterface).ops.slice(1).map(valueOf)
    );
    const v = limitVariable(integrand, limits, i);
    if (v) outer.push(v);
    return values;
  });
  const read = named.map((l, i) =>
    ce.function('Limits', [
      (l as Expression & FunctionInterface).op1,
      bounds[2 * i],
      bounds[2 * i + 1],
    ])
  );
  const hasListBound = bounds.some(
    (b) => b.isIndexedCollection && !isFunction(b, 'Tuple')
  );

  // Each element of a list or a tuple has an integral of its own.
  if (isWritten) {
    if (hasListBound) return null;
    return ce.function(
      formula.operator,
      formula.ops.map((e) => valueOf(componentIntegral(ce, e, read)))
    );
  }

  const hasLongBound = bounds.some(isLongList);
  const withReadBounds = () =>
    withBoundValues(limits, read, (l) =>
      valueOf(ce.function('Integrate', [integrand, ...l]))
    );
  if (holdsNoLongList) {
    const isLazy =
      hasLongBound ||
      (!numericApproximation &&
        !readsParameterList(ce, formula) &&
        bounds.some(
          (b) =>
            !isSubtype(b.type.type, LIST_OF_LISTS_TYPE) &&
            isListBound(b) &&
            (b.count ?? 0) > MAX_SIZE_EAGER_COLLECTION
        ));
    const asOneClosedForm =
      isLazy && hasOneClosedForm(formula, variables, bounds);
    // The quadrature cannot sample the whole list.
    if (asOneClosedForm && hasLongBound && numericApproximation) {
      const exact = ce.function('Integrate', [integrand, ...read]).evaluate();
      if (!exact.has('Integrate')) return exact.N();
    }
    if (!isLazy || asOneClosedForm) return withReadBounds();
  }

  const parts = split(formula, bounds, holdsNoLongList);
  if (!parts) {
    if (!holdsNoLongList) return parts;
    // A list that can be written out has one integral for each element, and
    // lists of different lengths are an error.
    return parts === null && hasLongBound ? null : withReadBounds();
  }
  if (holdsNoLongList && !numericApproximation) {
    const firstLimits = named.map((l, i) =>
      ce.function('Limits', [
        (l as Expression & FunctionInterface).op1,
        ...bounds
          .slice(2 * i, 2 * i + 2)
          .map((b) => (isListBound(b) ? (b.at(1) ?? b) : b)),
      ])
    );
    const isOpen = withValueShield(ce, variables, () =>
      hasNoClosedForm(
        componentIntegral(ce, integrand, firstLimits).evaluate(),
        integrand,
        limits
      )
    );
    if (isOpen)
      return ce.function('Integrate', [
        integrand,
        ...(hasImpureBound(limits) ? read : limits),
      ]);
  }
  const { element, lists, points } = parts;
  // The closed form of an integrand that holds an integral is not used: the
  // inner integral would be a lazy list in it.
  if (!hasListBound && !formula.has('Integrate')) {
    const names = new Set(lists.map((x) => x.name));
    const isFiniteBound = bounds.every((b) => b.isInfinity !== true);
    const factors = factorsOfVariables(element, names, variables);
    if (
      factors?.every(
        (f) =>
          (isFiniteBound && isFiniteEverywhere(f, variables)) ||
          componentIntegral(ce, f, read).evaluate().isFinite === true
      )
    ) {
      if (!numericApproximation) return undefined;
      // The quadrature cannot sample the whole list.
      const exact = ce.function('Integrate', [integrand, ...read]).evaluate();
      if (!exact.has('Integrate')) return exact.N();
    }
  }

  // The nodes are not canonical here: the canonical form of the literal binds
  // the names of the elements, also in the bounds.
  const raw = (operator: string, ops: ReadonlyArray<Expression>) =>
    ce._fn(operator, ops, { canonical: false });
  const integral = raw('Integrate', [
    raw('Function', [
      element,
      ...[...variables].map((v) => ce.symbol(v, { canonical: false })),
    ]),
    ...named.map((l, i) =>
      raw('Limits', [
        (l as Expression & FunctionInterface).op1,
        points[2 * i],
        points[2 * i + 1],
      ])
    ),
  ]);
  return ce.function('Map', [
    ce.function('Function', [
      numericApproximation ? raw('NumericApproximation', [integral]) : integral,
      ...lists.map(({ name }) => ce.symbol(name, { canonical: false })),
    ]),
    ...lists.map(({ list }) => list),
  ]);
}

/** True when `e` reads one of `names`. */
function readsAny(e: Expression, names: ReadonlySet<string>): boolean {
  return e.symbols.some((name) => names.has(name));
}

/** True when `e` is known to be finite for every finite value of `names`: a
 * polynomial, a sine, a cosine or an exponential of these names. */
function isFiniteEverywhere(
  e: Expression,
  names: ReadonlySet<string>
): boolean {
  if (isSymbol(e) || !readsAny(e, names)) return true;
  if (!isFunction(e) || !isLibraryOperator(e)) return false;
  const isFinite = (op: Expression) => isFiniteEverywhere(op, names);
  switch (e.operator) {
    case 'Add':
    case 'Multiply':
    case 'Negate':
    case 'Sin':
    case 'Cos':
    case 'Exp':
      return e.ops.every(isFinite);
    case 'Divide':
      return isFinite(e.op1) && !readsAny(e.op2, names);
    case 'Power':
      return isLibraryConstant(e.op1, 'ExponentialE')
        ? isFinite(e.op2)
        : isNumber(e.op2) &&
            e.op2.isInteger === true &&
            e.op2.isNonNegative === true &&
            isFinite(e.op1);
    default:
      return false;
  }
}

/**
 * The factors that do not read `elements` when `e` is a sum of products
 * `c·f`, where `c` is finite and does not read `variables`, and `f` does not
 * read `elements`: `x²` and `1` for `k·x² + k`. When the integral of each
 * factor is finite, one closed form of the integral over `variables` is
 * correct for every value of `elements`. Return `undefined` for another
 * expression, such as `sin(k·x)`: `-cos(k·x)/k` has no value at `k = 0`.
 */
function factorsOfVariables(
  e: Expression,
  elements: ReadonlySet<string>,
  variables: ReadonlySet<string>
): Expression[] | undefined {
  const ce = e.engine;
  if (!readsAny(e, elements)) return [e];
  if (!readsAny(e, variables))
    return isFiniteEverywhere(e, elements) ? [ce.One] : undefined;
  if (!isFunction(e) || !isLibraryOperator(e)) return undefined;
  const factorsOf = (op: Expression) =>
    factorsOfVariables(op, elements, variables);
  if (e.operator === 'Negate') return factorsOf(e.op1);
  if (e.operator === 'Add') {
    const terms = e.ops.map(factorsOf);
    return terms.every((x) => x !== undefined) ? terms.flat() : undefined;
  }
  if (e.operator === 'Divide') {
    if (readsAny(e.op2, elements)) return undefined;
    return factorsOf(e.op1)?.map((f) => ce.function('Divide', [f, e.op2]));
  }
  if (e.operator !== 'Multiply') return undefined;
  // The products of the factors: `(k + 1)·(k + x)·x` has `x` and `x²`.
  let products: Expression[] = [ce.One];
  for (const op of e.ops) {
    const factors = factorsOf(op);
    if (factors === undefined) return undefined;
    products = products.flatMap((p) =>
      factors.map((f) => ce.function('Multiply', [p, f]))
    );
    if (products.length > 16) return undefined;
  }
  return products;
}

/**
 * `e` with each constant of the program replaced by its value, and also each
 * loop index and each local of a function or of a block, whose name does not
 * leave its scope. A parameter is replaced only by a number: a list that it
 * holds is put in the result (`withParameterLists()`). A variable of the program
 * stays a symbol, and so does an index or a local whose value is hidden, or has
 * a part that is not finite.
 *
 * A constant stays a symbol when its value has an effect, holds a free symbol
 * or is a function, when a value function of the host computes it or a constant
 * that it reads (the value of a formula does not call one), and when it is a
 * constant of the library (`Pi`). The names `variables` are not constants:
 * they are the integration variables.
 */
function withConstantValues(
  ce: ComputeEngine,
  e: Expression,
  variables: ReadonlySet<string>
): Expression {
  const system = ce.contextStack[0]?.lexicalScope;
  const isLibraryConstant = (name: string, def: object): boolean => {
    const library = system?.bindings.get(name);
    return isValueDef(library) && library.value === def;
  };
  const readsValueFunction = (e: Expression, seen: Set<object>): boolean => {
    if (isFunction(e)) {
      // A node reached through several operands is read once. Written data
      // holds no symbol.
      if (seen.has(e) || e._numericStore !== undefined || e._isLiteralData())
        return false;
      seen.add(e);
      return e.ops.some((op) => readsValueFunction(op, seen));
    }
    if (!isSymbol(e)) return false;
    const def = e.valueDefinition;
    if (def?.isConstant !== true || seen.has(def)) return false;
    seen.add(def);
    if (isLibraryConstant(e.symbol, def)) return false;
    if (def._hasValueProvider) return true;
    const stored = def.storedValue;
    return stored !== undefined && readsValueFunction(stored, seen);
  };
  const values = new Map<object, Expression | undefined>();
  const visit = (
    s: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ): Expression => {
    if (shadowed?.has(s.symbol)) return s;
    const def = valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
    if (def === undefined || def._hasValueProvider) return s;
    const isConstant = def.isConstant;
    if (!isConstant && !readsActivationHalf(def)) return s;
    if (isLibraryConstant(s.symbol, def)) return s;
    if (!values.has(def)) {
      // The value can read another constant that is hidden, in the scope of
      // its declaration.
      const value = inFormulaCaller(() => {
        // A hidden variable is the one of an operator around the integral:
        // `D(∫ cos(k·r) dr, k)` differentiates in `k`.
        if (!isConstant && valueIsHidden(def)) return undefined;
        const stored = def.storedValue;
        if (stored && isFunctionLiteralParameter(def))
          return isNumber(stored) ? stored : undefined;
        return stored &&
          !readsValueFunction(stored, new Set()) &&
          isTransitivelyPure(stored)
          ? asWrittenList(ce, stored.evaluate())
          : undefined;
      });
      const usable =
        value !== undefined &&
        value.isValid &&
        !isFunction(value, 'Function') &&
        value.freeVariables.length === 0 &&
        (isConstant || !hasPartWithoutValue(value));
      values.set(def, usable ? value : undefined);
    }
    return values.get(def) ?? s;
  };
  return rewriteWithBinders(e, visit, variables);
}

/**
 * The integrand `e` with the value of each product with the factor 0 whose
 * value is 0. The integrator reads `0r` as a linear argument and divides by its
 * coefficient, so the integral of `r·sin(0r)` would be `NaN`. The number put in
 * place of an index or of a constant makes such a product.
 */
function withoutZeroProducts(e: Expression): Expression {
  const hasZeroFactor = (x: Expression): boolean =>
    isFunction(x, 'Multiply') && x.ops.some((op) => op.isSame(0));
  if (!e.getSubexpressions('Multiply').some(hasZeroFactor)) return e;
  return rewriteWithBinders(
    e,
    (s) => s,
    undefined,
    false,
    undefined,
    (app) => {
      if (!hasZeroFactor(app) || !isTransitivelyPure(app)) return undefined;
      // The value and not `ce.Zero`: the zero of `0.0·r` is not exact.
      const value = app.evaluate();
      return value.isSame(0) ? value : undefined;
    }
  );
}

/** True when a part of the evaluated expression `e` has no finite value:
 * `NaN`, an infinity, an error, an absent value or a quotient by zero
 * (`a/0`). The limits of a sum or an integral can be infinite. */
function hasPartWithoutValue(e: Expression): boolean {
  const visited = new Set<Expression>();
  const visit = (node: Expression): boolean => {
    if (isNumber(node)) return node.isNaN === true || node.isInfinity === true;
    if (isSymbol(node, 'Missing')) return true;
    if (!isFunction(node) || visited.has(node)) return false;
    visited.add(node);
    if (node.operator === 'Error') return true;
    if (node.operator === 'Limits') return false;
    if (node.operator === 'Divide' && node.op2.isSame(0)) return true;
    return node.ops.some(visit);
  };
  return visit(e);
}

/**
 * True when `value`, the integral of a formula that keeps the names of the
 * constants of the program, of the loop indices and of the locals, has no finite
 * value for their values (`withConstantValues()`). The antiderivative of `x^c`
 * is `x^(c + 1)/(c + 1)`, which is not the one of `x^(-1)`, so with
 * `const c = -1` the closed form is not the integral.
 *
 * The value is computed in exact arithmetic first: with `const c = 1/3`,
 * `1 - 3c` is zero, and its approximation can be a small number. `variables`
 * are the integration variables. The caller hides the values of the
 * coefficients of the formula: those that are not replaced by a value stay
 * symbols.
 */
function lacksValueAtConstants(
  ce: ComputeEngine,
  value: Expression,
  variables: ReadonlySet<string>
): boolean {
  // The evaluation of an integral with no closed form would integrate again:
  // a number stands for it. Its integrand is checked on its own, since it can
  // be the closed form of an inner integral.
  const parts = [value];
  if (value.has('Integrate'))
    for (const e of value.getSubexpressions('Integrate'))
      if (isFunction(e)) parts.push(liftIntegrand(e.op1));
  return parts.some((e) => {
    const part = !e.has('Integrate')
      ? e
      : rewriteWithBinders(
          e,
          (s) => s,
          undefined,
          false,
          undefined,
          (app) => (app.operator === 'Integrate' ? ce.Pi : undefined)
        );
    const written = withConstantValues(ce, part, variables);
    if (written === part || !isTransitivelyPure(part)) return false;
    // `arctan(1/c)` at zero is an error as soon as it is written.
    if (part.isValid && !written.isValid) return true;
    const exact = written.evaluate();
    return hasPartWithoutValue(exact) || hasPartWithoutValue(exact.N());
  });
}

/**
 * `value`, the integral of a formula that keeps the names of the constants of
 * the program, or `again()`, the integral of the formula with the values of
 * these constants, when `value` has no finite value for them
 * (`lacksValueAtConstants()`). Each element of a list is an integral of its
 * own: an element that has a value keeps the names.
 */
function withValueAtConstants(
  value: Expression,
  lacksValue: (value: Expression) => boolean,
  again: () => Expression | undefined
): Expression | undefined {
  if (!isFunction(value, 'List')) return lacksValue(value) ? again() : value;
  let list: { value: Expression | undefined } | undefined;
  const ops: Expression[] = [];
  for (const [i, op] of value.ops.entries()) {
    const element = withValueAtConstants(op, lacksValue, () => {
      list ??= { value: again() };
      return isFunction(list.value, 'List') && list.value.nops === value.nops
        ? list.value.ops[i]
        : undefined;
    });
    if (element === undefined) return list?.value;
    ops.push(element);
  }
  return list === undefined ? value : value.engine.function('List', ops);
}

/** A coefficient in the formula is syntax even if it has a value. A bound
 * can read that same name in the caller, as in Integrate(a*x, (x,0,a)).
 * Read such bounds before hiding assignments for the symbolic pass.
 * Definite quadrature samples a numerical callback in its own context.
 *
 * The values of the parameters of the running function call are put in the
 * result of `integrate` after the assignments are visible again, so that the
 * variable and the coefficients go into the closed form together: with `x`
 * at `[1, 2]` and `p` at `[10, 100]`, `1/3·p·x^3` is `[10/3, 800/3]`. While
 * `p` is hidden, only the list of `x` is put in, and the call then puts the
 * whole list of `p` in each element.
 *
 * When the closed form has no value for the values of the constants of the
 * program, of the loop indices and of the locals (`lacksValueAtConstants()`),
 * the integral is computed again with these values in the integrand: with
 * `const c = -1`, `∫₁² x^c dx` is `ln(2)`, and the integral of `cos(k·r)` is
 * `r` for the index `k = 0`, not `sin(0r)/0`. */
function withSymbolicIntegrand(
  ops: readonly Expression[],
  numeric: boolean | undefined,
  expression: Expression | undefined,
  integrate: (prepared: readonly Expression[]) => Expression | undefined
): Expression | undefined {
  const body = ops[0];
  if (!body) return undefined;
  const ce = body.engine;
  const limits = ops.slice(1);
  const perElement = integrateLongLists(ce, ops, numeric ?? false);
  if (perElement !== undefined) return perElement ?? undefined;
  const integral = ([formula, ...rest]: readonly Expression[]) =>
    integrate([withoutZeroProducts(formula), ...rest]);
  const run = (
    prepared: readonly Expression[],
    hidden?: Iterable<string>,
    coordinate?: Expression
  ): Expression | undefined => {
    // The re-binding builds the nodes of the result again, which reads the
    // value of a constant. It is done while the values are hidden, so that a
    // constant with a value function is not computed for an integral outside
    // a call. Applying the closed form at a point reads such a constant.
    const compute = (args: readonly Expression[]) =>
      withValueShield(
        ce,
        hidden!,
        () => {
          const result = integral(args);
          return result && expression?.localScope
            ? rebindVariablesOfResult(ce, result, [
                ...(indefiniteIntegralVariables(expression) ?? []),
              ])
            : result;
        },
        'formula'
      );
    let value = hidden ? compute(prepared) : integral(prepared);
    if (hidden && value) {
      const variables = new Set(
        prepared
          .slice(1)
          .flatMap((l) => sym(isFunction(l, 'Limits') ? l.op1 : l) ?? [])
      );
      // The nodes that are built read the value of an operand, which would
      // compute a constant with a value function.
      const names = [...hidden, ...variables];
      const shielded = <T>(fn: () => T): T =>
        withValueShield(ce, names, fn, 'formula');
      const [formula, ...rest] = prepared;
      value = withValueAtConstants(
        value,
        (e) => shielded(() => lacksValueAtConstants(ce, e, variables)),
        () => {
          const written = shielded(() =>
            withConstantValues(ce, formula, variables)
          );
          return compute([written, ...rest]);
        }
      );
    }
    return (
      value && rebindIntegralResult(ce, value, expression, numeric, coordinate)
    );
  };
  if (
    numeric &&
    limits.some(
      (l) =>
        isFunction(l, 'Limits') &&
        sym(l.op2) !== 'Nothing' &&
        sym(l.op3) !== 'Nothing'
    )
  )
    return run(ops);
  // Algebraic reductions may duplicate a call or remove it entirely.
  // A known effect must be requested explicitly during preparation.
  const formula = isFunction(body, 'Function') ? body.op1 : body;
  if (!severalStatementsBody(body) && hasDefinedEffect(formula)) {
    // A local assignment contributes no effect once blockValue proves it
    // reducible. The top-level block has its own reduction below.
    const reduced = new Map<Expression, boolean>();
    for (const block of formula.getSubexpressions('Block')) {
      if (!isFunction(block) || block.nops === 1) continue;
      const value = blockValue(body.engine, block);
      if (value) reduced.set(block, hasDefinedEffect(value));
    }
    if (hasDefinedEffect(formula, reduced)) return undefined;
  }
  const system = ce.contextStack[0]?.lexicalScope;
  const names = new Set(
    formulaSymbols(body).filter((name) => {
      const def = ce.lookupDefinition(name);
      return (
        isValueDef(def) &&
        def !== system?.bindings.get(name) &&
        (def.value.isConstant || def.value.value != null)
      );
    })
  );
  if (names.size === 0) return run(ops);
  // Pair list arguments before finding an antiderivative. In x^p the
  // element p = -1 requires the logarithm even if other elements do not.
  if (
    expression &&
    limits.length === 1 &&
    isFunction(limits[0], 'Limits') &&
    sym(limits[0].op2) === 'Nothing' &&
    sym(limits[0].op3) === 'Nothing' &&
    isSymbol(limits[0].op1)
  ) {
    const variable = limits[0].op1.symbol;
    const def = binderBindingOf(ce, variable, expression.localScope?.parent);
    const points = isFunctionLiteralParameter(def) && listElements(def?.value);
    if (points && readsParameterList(ce, body)) {
      let index = 0;
      const paired = withParameterLists(ce, body, points.length, {
        scope: expression.localScope,
        compute: (element) => {
          const args = [element, ...limits];
          return (
            run(args, names, points[index++]) ?? ce.function('Integrate', args)
          );
        },
      });
      if (paired && (isFunction(paired, 'Error') || index === points.length))
        return paired;
    }
  }
  // The coefficients that hold a list are put in a definite integral here:
  // each element of a list bound takes one element of each of them.
  const readsLists =
    limits.some((l) => isFunction(l, 'Limits') && sym(l.op2) !== 'Nothing') &&
    readsParameterList(ce, formula);
  let count: number | undefined;
  const prepared = limits.map((l) => {
    if (!isFunction(l, 'Limits')) return l;
    const bounds = l.ops.slice(1).map((b) => {
      if (!readsLists)
        return b.symbols.some((name) => names.has(name)) ? b.evaluate() : b;
      if (sym(b) === 'Nothing') return b;
      const value = asWrittenList(ce, b.evaluate());
      if (isFunction(value, 'List')) count ??= value.nops;
      return value;
    });
    return bounds.every((b, i) => b === l.ops[i + 1])
      ? l
      : ce.function('Limits', [l.op1, ...bounds]);
  });
  if (
    limits.some(
      (l) =>
        isFunction(l, 'Limits') &&
        sym(l.op2) !== 'Nothing' &&
        sym(l.op3) !== 'Nothing'
    )
  ) {
    let written = withConstantLists(ce, body);
    // The lists of the parameters of the running call go in with a list of
    // the integrand, so that they are combined as in the formula: with
    // `const c = [7, 9]` and `f(k) = ∫₀² k·c·x dx`, `f([1, 2])` is
    // `[14, 36]`, not a matrix. The constants stay symbols when a list cannot
    // be put in.
    if (readsLists && written.has('List'))
      written =
        withParameterLists(ce, written, undefined, {
          scope: expression?.localScope,
          compute: (e) => e,
        }) ?? body;
    if (written !== body) {
      const value = withSymbolicIntegrand(
        [written, ...prepared],
        numeric,
        expression,
        integrate
      );
      // With no value (the integrand can hold a product of lists of different
      // lengths, which stays as written), the integral keeps the names, and
      // the lengths are compared below.
      if (value !== undefined && !isFunction(value, 'Integrate')) return value;
    }
  }
  const compute = () => run([body, ...prepared], names);
  if (!readsLists) return compute();
  const options = {
    numericApproximation: numeric,
    scope: expression?.localScope,
  };
  const total = count;
  if (total === undefined) {
    const value = compute();
    return (
      value && (withParameterLists(ce, value, undefined, options) ?? value)
    );
  }
  const whole = ce.function('Integrate', [body, ...prepared]);
  const error = listLengthError(ce, whole, total);
  if (error) return error;
  if (total === 0)
    return withParameterLists(ce, whole, 0, options) ?? compute();
  // The closed form over a longer list is a lazy collection, in which the
  // elements cannot be paired, so a long list is integrated by slices.
  const values: Expression[] = [];
  let isOpen: boolean | undefined;
  for (let start = 0; start < total; start += MAX_SIZE_EAGER_COLLECTION) {
    const length = Math.min(MAX_SIZE_EAGER_COLLECTION, total - start);
    const limits = prepared.map((l) =>
      isFunction(l, 'Limits')
        ? ce.function('Limits', [
            l.op1,
            ...l.ops
              .slice(1)
              .map((b) =>
                isFunction(b, 'List') && b.nops === total && length < total
                  ? ce.function('List', b.ops.slice(start, start + length))
                  : b
              ),
          ])
        : l
    );
    // With no closed form, the value is a list of unevaluated integrals.
    const result =
      run([body, ...limits], names) ??
      ce.function('Integrate', [body, ...limits]);
    const paired = isFunction(result, 'Error')
      ? undefined
      : withParameterLists(ce, result, total, {
          ...options,
          slice: { start, length },
        });
    // Two list bounds of different lengths, or a name that would be captured.
    if (paired === undefined) return compute();
    if (!isFunction(paired, 'List')) return paired;
    // The integral of an element can have no value until the element of the
    // list of a parameter is in it: the sign of `p` is the sign of the
    // infinite integral `∫₀⁵ p·(x − 1)⁻² dx`.
    if (paired.ops.some((v) => isFunction(v, 'Integrate')))
      isOpen ??= withValueShield(
        ce,
        names,
        () => hasNoClosedForm(undefined, body, prepared),
        'formula'
      );
    values.push(
      ...paired.ops.map((v) =>
        isFunction(v, 'Integrate') && !isOpen
          ? v.evaluate({ numericApproximation: numeric })
          : v
      )
    );
  }
  return ce.function('List', values);
}

/** Move an antiderivative out of its binder, applying it to the
 * coordinates of a surrounding point application, if any.
 *
 * An antiderivative is an open expression in the integration variable, which
 * the `Integrate` node binds in its own scope. Without the re-binding, the
 * result refers to a binding that ends with the evaluation, and it is not
 * equal to the same expression written in the enclosing scope. */
function rebindIntegralResult(
  ce: ComputeEngine,
  value: Expression,
  expression: Expression | undefined,
  numericApproximation: boolean | undefined,
  coordinate?: Expression
): Expression | undefined {
  return rebindEscapingBinderResult(
    ce,
    value,
    [...((expression && indefiniteIntegralVariables(expression)) ?? [])],
    numericApproximation,
    expression,
    coordinate
  );
}

/**
 * Read a stored formula for a numerical callback. With `G := sin(x)`,
 * `NLimit(G, 0)` uses `sin(x)`. A running parameter can supply a formula
 * too. Symbolic calculus uses explicit requests.
 *
 * The iteration binders (`Sum`, `Product`, the comprehensions) do not read
 * a value in this way: their index does not capture the free names of a
 * stored value (`docs/SCOPING-MODEL.md`, "the variable of a formula").
 *
 * A value that reaches its own symbol again (`P := Q + x` and `Q := P`) is
 * not read, because its substitution would not end. A symbol whose value
 * only holds such a symbol is still read: with `K := sin(x) + P`, `K` gives
 * `sin(x) + P`.
 */
function formulaValueOf(
  ce: ComputeEngine,
  s: Expression & { symbol: string },
  read: FormulaRead
): Expression | undefined {
  const name = s.symbol;
  const variables = [...read.variables];
  if (variables.includes(name)) return undefined;
  const reached = read.visiting.get(name);
  if (reached !== undefined) {
    read.cycleAt = Math.min(read.cycleAt, reached);
    return undefined;
  }
  const parameter = parameterActivation(ce, s);
  const param = parameter?.value;
  if (parameter !== undefined && param !== undefined) {
    if (!param.has(variables)) return undefined;
    const names = formulaNames(param, holdsArgumentAsWritten(parameter, param));
    return variables.some((x) => names.has(x)) ? param : undefined;
  }
  const value = storedFormulaOf(ce, s);
  if (value === undefined) return undefined;
  const depth = read.visiting.size;
  read.visiting.set(name, depth);
  try {
    const result = withFormulaValues(ce, value, read);
    // The value reached this symbol, or a symbol whose value is being read
    // inside this one: this symbol is part of the cycle.
    if (read.cycleAt <= depth) {
      if (read.cycleAt === depth) read.cycleAt = Infinity;
      return undefined;
    }
    // A called function can read the callback variable indirectly.
    if (result.has(variables)) return result;
    const called = namesReadByCalledFunctions(result);
    return variables.some((x) => called.has(x)) ? result : undefined;
  } finally {
    read.visiting.delete(name);
  }
}

/** The symbols whose values `formulaValueOf` is reading, each with its depth
 * in the read, and the smallest depth that a value reached again
 * (`Infinity` when none did). */
type FormulaRead = {
  /** A formula is read when it holds one of these names. */
  variables: readonly string[];
  visiting: Map<string, number>;
  cycleAt: number;
};

/** The value of the symbol `s`, which is not a parameter of the running call,
 * when it can be a formula: not a function, and not the value of a constant that
 * is not read (`isOpaqueConstant()`). */
function storedFormulaOf(
  ce: ComputeEngine,
  s: Expression & { symbol: string }
): Expression | undefined {
  // A bare-symbol integrand is held unbound. It is bound only when its name
  // has a definition: binding an unknown name would declare it.
  if (!s.isCanonical && ce.lookupDefinition(s.symbol) === undefined)
    return undefined;
  const bound = s.canonical;
  if (bound.isConstant) {
    const def = bound.valueDefinition;
    if (def === undefined || isOpaqueConstant(ce, s.symbol, def))
      return undefined;
  }
  const value = bound.value;
  return isFunction(value, 'Function') ? undefined : value;
}

/** The value of the symbol `s`, the values of the symbols of that value, and so
 * on: together they have each name that a formula read from `s` can have
 * (`formulaValueOf()`), whatever variables it is read for. */
function formulasBehind(
  ce: ComputeEngine,
  s: Expression & { symbol: string }
): ReadonlySet<Expression> {
  const found = new Set<Expression>();
  const visit = (name: Expression & { symbol: string }): Expression => {
    const value =
      parameterActivationValue(ce, name) ?? storedFormulaOf(ce, name);
    if (value !== undefined && !found.has(value)) {
      found.add(value);
      rewriteWithBinders(value, visit);
    }
    return name;
  };
  visit(s);
  return found;
}

/** Only numerical callbacks read stored formulas. The capture check and
 * the subsequent rewrite must see the same value for each occurrence. */
function withFormulaValues(
  ce: ComputeEngine,
  expr: Expression,
  read: FormulaRead
): Expression {
  const values = new Map<Expression, Expression | undefined>();
  return rewriteFormula(expr, (s) => {
    if (!values.has(s)) values.set(s, formulaValueOf(ce, s, read));
    return values.get(s);
  });
}

/**
 * `body`, the body of a numerical callback in `variable`, with the formulas
 * that its names hold (`withFormulaValues()`), and with each free name that has
 * another definition here than its own replaced (`ownNameValue()`).
 *
 * A formula comes from the caller: with `g(p, q) := NIntegrate(t ↦ p, 0, 1)`,
 * the `q` of `g(q·t, 3)` is not the parameter `q`. A name of the formula that
 * is the variable of the callback, or of a calculus operator between the
 * callback and the formula, is that variable, and keeps its name: with
 * `NIntegrate(t ↦ D(p, q), 0, 1)`, `g(q^2·t, 5)` is 5. The index of a sum around
 * the formula has another name by then, because `rewriteFormula()` renames a
 * binder that captures a name of the formula, unless it is such a variable. So
 * the names that shadow the formula are the ones to keep.
 */
function withCallerFormulas(
  ce: ComputeEngine,
  body: Expression,
  variable: string
): Expression {
  const formulasOver = (variables: readonly string[]): FormulaValueAt => {
    const values = new Map<Expression, Expression | undefined>();
    return (s) => {
      if (!values.has(s))
        values.set(
          s,
          formulaValueOf(ce, s, {
            variables,
            visiting: new Map(),
            cycleAt: Infinity,
          })
        );
      return values.get(s);
    };
  };
  const formulaOf = formulasOver([variable]);
  // A list with every formula that an operator can put in place of a symbol.
  const behind = new Map<Expression, Expression | undefined>();
  const allFormulasOf = (s: Expression & { symbol: string }) => {
    if (!behind.has(s)) {
      const found = [...formulasBehind(ce, s)];
      behind.set(
        s,
        found.length === 0
          ? undefined
          : ce.function('List', found, { form: 'raw' })
      );
    }
    return behind.get(s);
  };
  // The new names must differ from the names of every formula: a new name that
  // is also a name of another formula would make two variables equal.
  const used: Expression[] = [body];
  rewriteWithBinders(body, (s) => {
    const formulas = allFormulasOf(s);
    if (formulas !== undefined) used.push(formulas);
    return s;
  });
  const names: OwnNames = { variable, used, renamed: new Map() };

  const withOwnNames =
    (formulaAt: FormulaValueAt): FormulaValueAt =>
    (s, shadowed) => {
      // Without `shadowed`, the binders that capture a name are searched. An
      // operator below such a binder can also put in a formula that does not
      // hold the callback variable (`valueOver`).
      if (shadowed === undefined) return allFormulasOf(s);
      const value = formulaAt(s);
      if (value === undefined) return undefined;
      return rewriteFormula(value, (free) =>
        shadowed.has(free.symbol) ? undefined : ownNameValue(ce, free, names)
      );
    };
  const valueAt = withOwnNames(formulaOf);
  const ownNames = rewriteOverVariables(
    body,
    (s) => ownNameValue(ce, s, names),
    () => undefined
  );
  return rewriteOverVariables(ownNames, valueAt, formulaOf, {
    variable,
    pointOf: (name) => {
      const s = ce.symbol(name, { canonical: false });
      return isSymbol(s) && parameterActivationValue(ce, s) !== undefined
        ? valueAt(s, NO_NAMES)
        : undefined;
    },
    valueOver: (variables) => {
      const formulaOver = formulasOver([variable, ...variables]);
      return withOwnNames((s) => {
        // The order of an operator in the formula: `D(D(p, [q, n]), q)`.
        const argument = parameterActivationValue(ce, s);
        if (s.symbol !== variable && isNumber(argument)) return argument;
        const value = formulaOver(s);
        // A function has its own variables: it is read as in a callback.
        return isFunction(value, 'Function') ? formulaOf(s) : value;
      });
    },
  });
}

/**
 * `rewriteFormula()` of `expr` with `valueAt`, where the variables of each
 * calculus operator with no scope that lists them shadow its formula: a pending
 * operator (`D(p, q)`), a raw operator in the formula of a pending one, a solver
 * and a `JacobianMatrix`. The bounds, the points and the orders are read around
 * the operator.
 *
 * `valueAtUnknown` takes the place of `valueAt` in a formula with a variable that
 * a request supplies and that is not known here.
 *
 * `formulas` is given when the formulas of the caller are put in. An operator
 * whose formula changed has then no more requests to wait for.
 * `formulas.variable` is the variable of the numerical callback. `pointOf` gives
 * the formula that the parameter with the name of a variable holds. The variable
 * keeps its name, and the value of the operator is taken at that formula: with
 * `g(p, q) = nIntegrate(t => D(p, q), 0, 1)`, the integrand of `g(q^2*t, t)` is
 * the derivative of `q^2*t` in `q`, at `t`. The formula of such an operator is
 * read with `valueOver`, which also gives a formula in its variables alone: the
 * `q^2` of `g(q^2, t)`.
 */
function rewriteOverVariables(
  expr: Expression,
  valueAt: FormulaValueAt,
  valueAtUnknown: FormulaValueAt,
  formulas?: {
    variable: string;
    pointOf: (name: string) => Expression | undefined;
    valueOver: (variables: ReadonlySet<string>) => FormulaValueAt;
  }
): Expression {
  const rewrite = (
    part: Expression,
    shadowed: ReadonlySet<string> | undefined,
    at: FormulaValueAt
  ): Expression =>
    rewriteFormula(part, at, undefined, undefined, {
      shadowed,
      rewriteOperator:
        at === valueAtUnknown
          ? undefined
          : (node, names) => rewriteOperator(node, names, at),
    });
  const rewriteOperator = (
    node: Expression,
    shadowed: ReadonlySet<string> | undefined,
    at: FormulaValueAt
  ): Expression | undefined => {
    if (!isFunction(node) || !isFormulaHead(node.operator)) return undefined;
    const head = node.operator;
    const raw = !node.isCanonical && node.localScope === undefined;
    const isSolver = solverVariables(node).length > 0;
    const isPending = pendingFormula(node);
    if (!isPending && !isLibraryOperator(node)) return undefined;
    const ce = node.engine;
    const own = formulaOperatorVariables(head, node.ops);
    const supplied = new Map<Expression, string>();
    let known = true;
    for (const request of variableRequests(node)) {
      const name = requestedVariable(ce, request);
      if (name === undefined) known = false;
      else {
        supplied.set(request, name);
        own.add(name);
      }
    }
    const isPointOperator =
      head === 'D' ||
      head === 'Series' ||
      (head === 'Integrate' && pointVariableNames(node) !== undefined);
    const points = new Map<string, Expression>();
    if (formulas && known && isPointOperator)
      for (const name of own) {
        const point = shadowed?.has(name) ? undefined : formulas.pointOf(name);
        if (point !== undefined) points.set(name, point);
      }
    if (!isPending && !raw && !isSolver && points.size === 0) return undefined;
    const variables = new Set([...(shadowed ?? []), ...own]);
    let formulaAt = known ? at : valueAtUnknown;
    if (formulas && points.size > 0) formulaAt = formulas.valueOver(variables);
    const inFormula = (part: Expression) => rewrite(part, variables, formulaAt);
    const around = (part: Expression) => rewrite(part, shadowed, at);
    const rebuilt = (
      call: Expression & FunctionInterface,
      ops: readonly Expression[]
    ): Expression =>
      ops.every((op, i) => op === call.ops[i])
        ? call
        : ce._fn(call.operator, [...ops], { canonical: call.isCanonical });
    const specs = new Set(isSolver ? [] : formulaSpecs(head, node.ops));
    const ops = node.ops.map((op, i) => {
      if (i === 0) return inFormula(op);
      if (isSolver) {
        const items = variableItems(head, op).map((item) => {
          const domain = isSolverHead(head) ? solverDomain(item) : undefined;
          return domain
            ? rebuilt(domain, [
                domain.op1,
                around(domain.op2),
                ...domain.ops.slice(2).map(inFormula),
              ])
            : item;
        });
        return items.length === 1 && variableItems(head, op)[0] === op
          ? items[0]
          : rebuilt(op as Expression & FunctionInterface, items);
      }
      if (!specs.has(i)) return around(op);
      if (!isFormulaClause(head, op)) return op;
      // The limits `(0, 1)` name no variable.
      const implicit =
        head === 'Integrate' &&
        op.nops === 2 &&
        !isSymbol(op.op1) &&
        !isFunction(op.op1, 'Hold') &&
        formulaNameRequest(head, op) === undefined;
      return rebuilt(
        op,
        op.ops.map((x, j) => (j === 0 && !implicit ? x : around(x)))
      );
    });
    const isChanged = ops.some((op, i) => op !== node.ops[i]);
    const bind = formulaBinder(node);
    if (formulas && points.size > 0) {
      // The names that the requests supply are known: the formula is complete.
      // An order that is not written as a number (`[q, n]`) is read here, unless
      // a binder around the operator gives it: the index of a sum, or the
      // variable of the callback.
      const boundAround = [formulas.variable, ...(shadowed ?? [])];
      const numberOf = (x: Expression): Expression => {
        if (isNumber(x) || x.has(boundAround)) return x;
        if (hasDefinedEffect(x.canonical)) return x;
        const value = x.canonical.evaluate();
        return isNumber(value) ? value : x;
      };
      const named = ops.map((op, i) => {
        if (i === 0) return op;
        const name = supplied.get(op);
        if (name !== undefined) return ce.symbol(name, { canonical: false });
        if (!specs.has(i)) return numberOf(op);
        if (!isFormulaClause(head, op)) return op;
        const first = supplied.get(op.op1);
        const variable =
          first === undefined ? op.op1 : ce.symbol(first, { canonical: false });
        const rest = op.ops.slice(1).map(numberOf);
        if (variable === op.op1 && rest.every((x, j) => x === op.ops[j + 1]))
          return op;
        return ce.function(op.operator, [variable, ...rest], { form: 'raw' });
      });
      // A name of the caller's formula that is a variable of the operator gets
      // the binding of that variable, so that the point replaces it.
      const inOwnVariables = (formula: Expression): Expression =>
        rewriteWithBinders(formula, (s, shadowed) => {
          if (!own.has(s.symbol) || shadowed?.has(s.symbol)) return s;
          return node.localScope
            ? ce._inScope(node.localScope, () => ce.symbol(s.symbol))
            : s;
        });
      const written = node.localScope?.parent ?? undefined;
      const complete = raw
        ? ce.function(head, named, { form: 'raw' })
        : bind
          ? bind(named, written)
          : isChanged
            ? ce._fn(head, [inOwnVariables(named[0]), ...named.slice(1)], {
                scope: node.localScope,
              })
            : node;
      return atPoint(
        complete,
        [...points.keys()],
        [...points.values()],
        written
      );
    }
    if (!isChanged) return node;
    if (raw) return ce.function(head, ops, { form: 'raw' });
    const copy = ce._fn(head, ops, { scope: node.localScope });
    if (bind && !(formulas && ops[0] !== node.op1)) deferFormula(copy, bind);
    return copy;
  };
  return rewrite(expr, undefined, valueAt);
}

/** The requests that supply a variable of the calculus operator `node`: the
 * `Evaluate(v)` of `D(p, Evaluate(v))`. */
function variableRequests(
  node: Expression & FunctionInterface
): readonly Expression[] {
  const variables = solverVariables(node);
  if (variables.length > 0) return variables.filter(isVariableRequest);
  return [...formulaSpecs(node.operator, node.ops)].flatMap(
    (i) => formulaNameRequest(node.operator, node.ops[i]) ?? []
  );
}

/** The name of the variable that `request` supplies, or `undefined` when it is
 * not known before the request runs. */
function requestedVariable(
  ce: ComputeEngine,
  request: Expression
): string | undefined {
  if (!isFunction(request) || request.operator === 'Spread') return undefined;
  const operand = request.op1;
  let supplied: Expression | undefined;
  // The value of a parameter that the end of a call put in the request.
  if (isFunction(operand, 'Hold')) supplied = operand.op1;
  else if (isSymbol(operand))
    supplied = parameterActivationValue(ce, operand) ?? operand.canonical.value;
  else if (!hasDefinedEffect(operand.canonical))
    supplied = operand.canonical.evaluate();
  return supplied !== undefined && isSymbol(supplied)
    ? supplied.symbol
    : undefined;
}

/** Symbolic calculus resolves a callable parameter only in call position.
 * Integration also reduces literal applications before retrying the integral. */
function withParameterCalls(
  ce: ComputeEngine,
  expr: Expression,
  replaced: Set<string>,
  evaluate = false
): Expression {
  return rewriteFormula(
    expr,
    () => undefined,
    (app, args, shadowed) => {
      const call = callOfFunctionParameter(ce, app, args, shadowed, replaced);
      if (!evaluate) return call;
      return call?.evaluate() ?? appliedFunctionLiteral(ce, app, args);
    },
    (app) => functionParameterValue(ce, app)
  );
}

/**
 * Calculus binders that keep their variable names during capture avoidance.
 */
const FORMULA_OPERATORS: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'Limit',
  'Series',
  'ND',
  'NIntegrate',
  'NLimit',
]);

/** The value that a rewrite of a formula puts in place of a symbol, where the
 * names `shadowed` are shadowed, or `undefined` to keep the symbol. */
type FormulaValueAt = (
  s: Expression & { symbol: string },
  shadowed?: ReadonlySet<string>
) => Expression | undefined;

/**
 * Avoid capture when inserting stored formulas or applying closures.
 * With `G := sin(x)`, a sum over x in a numerical callback becomes
 * `Sum(sin(x), Limits(x_1, 1, 3))`. The callback keeps its parameter x.
 *
 * A literal that is the first operand of a calculus operator keeps its
 * names (`addFormulaLiterals`). The walk rewrites a node once for each set
 * of shadowed names, so a rename cannot depend on the occurrence of the
 * node. A literal that is such an operand and also another operand (the
 * same node, not a copy: `Apply(f, 2) + NIntegrate(f, 0, 1)`) is copied at
 * each operand of a calculus operator before the walk
 * (`unshareFormulaLiterals`): the copy keeps its names, and the literal of
 * the call is renamed. The literals are read before the walk, because the
 * hook `visitApplication` of the walk can evaluate a call.
 *
 * `valueAt` gets the names that shadow the symbol that it replaces. The search
 * for the binders that capture a name of a value calls it without them.
 * `options.shadowed` holds the names that already shadow `expr`, and
 * `options.rewriteOperator` can rewrite a calculus operator with its operands:
 * the walk does not enter its result, which is the operator itself when nothing
 * changes.
 */
function rewriteFormula(
  expr: Expression,
  valueAt: FormulaValueAt,
  visitApplication?: (
    app: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined,
  callValueAt?: (app: Expression) => Expression | undefined,
  options?: {
    shadowed?: ReadonlySet<string>;
    rewriteOperator?: (
      node: Expression,
      shadowed: ReadonlySet<string> | undefined
    ) => Expression | undefined;
  }
): Expression {
  // The literals of the calculus operators of `root` and of the renamed
  // binders.
  let literals = new Set<Expression>();
  let seen = new Set<Expression>();
  const others = new Set<Expression>();
  addFormulaLiterals(expr, literals, seen, others);
  let root = expr;
  if ([...literals].some((literal) => others.has(literal))) {
    root = unshareFormulaLiterals(expr);
    literals = new Set();
    seen = new Set();
    addFormulaLiterals(root, literals, seen);
  }
  // `keep` and `visitBinder` read the result of the same rewrite.
  const rewriteOperator = options?.rewriteOperator;
  const rewritten = new Set<Expression>();
  const operators = new Map<Expression, Map<string, Expression | undefined>>();
  const operatorAt = (
    node: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    if (!rewriteOperator || !isFormulaHead(node.operator)) return undefined;
    const key = JSON.stringify([...(shadowed ?? [])].sort());
    let results = operators.get(node);
    if (!results) operators.set(node, (results = new Map()));
    if (!results.has(key)) results.set(key, rewriteOperator(node, shadowed));
    return results.get(key);
  };
  return rewriteWithBinders(
    root,
    (s, shadowed) =>
      shadowed?.has(s.symbol) ? s : (valueAt(s, shadowed ?? NO_NAMES) ?? s),
    options?.shadowed,
    false,
    undefined,
    visitApplication,
    (node, shadowed) => {
      const operator = operatorAt(node, shadowed);
      if (operator !== undefined) {
        rewritten.add(operator);
        return operator;
      }
      if (isFormulaOperator(node) && isFunction(node)) {
        // A parameter that is not a variable of the operator captures a name of
        // a value, as an index does.
        const literal = formulaLiteralApart(
          node.operator,
          node.ops,
          (f) => namesOfValuesIn(f, valueAt, callValueAt),
          () => shadowed ?? NO_NAMES
        );
        if (!literal) return undefined;
        const apart = rebuildCall(node, [literal, ...node.ops.slice(1)]);
        addFormulaLiterals(apart, literals, seen);
        return apart;
      }
      const isLiteral = isFunction(node, 'Function');
      if (isLiteral && (node === root || literals.has(node))) return undefined;
      const renamed = renameBinderCapturingValues(
        node,
        shadowed,
        valueAt,
        callValueAt
      );
      if (renamed === undefined) return undefined;
      // The rename copies the nodes below the binder.
      addFormulaLiterals(renamed, literals, seen);
      return renamed;
    },
    valueBinderNames,
    rewriteOperator && {
      keep: (node, shadowed) =>
        rewritten.has(node) || operatorAt(node, shadowed) === node,
    }
  );
}

/**
 * `expr` with each `Function` literal that is the first operand of a
 * calculus operator (`isFormulaOperator`) replaced there by a copy, a node
 * of its own with the same operands. An occurrence of the literal in
 * another operand keeps the literal.
 */
function unshareFormulaLiterals(expr: Expression): Expression {
  const ce = expr.engine;
  return rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, ops) => {
      if (!isFormulaOperator(app) || !isFunction(ops[0], 'Function'))
        return undefined;
      const literal = ops[0];
      const copy = ce._fn('Function', [...literal.ops], {
        canonical: literal.isCanonical,
      });
      // The copy keeps the definition of the call, also where the current
      // scope binds its name to another function.
      return withCallableBinding(app, () =>
        ce._fn(app.operator, [copy, ...ops.slice(1)], {
          canonical: app.isCanonical,
          scope: app.localScope,
        })
      );
    }
  );
}

/** Adds to `literals` each `Function` literal that is the first operand of
 * a calculus operator of `expr` (`isFormulaOperator`), and to `others`,
 * when given, each `Function` literal that is another operand of a node of
 * `expr`. `seen` holds the nodes that an earlier call read. */
function addFormulaLiterals(
  expr: Expression,
  literals: Set<Expression>,
  seen: Set<Expression>,
  others?: Set<Expression>
): void {
  if (seen.has(expr)) return;
  if (isDictionary(expr)) {
    seen.add(expr);
    for (const key of expr.keys) {
      const value = expr.get(key)!;
      if (isFunction(value, 'Function')) others?.add(value);
      addFormulaLiterals(value, literals, seen, others);
    }
    return;
  }
  // A store-backed list and written-out data hold no operator.
  if (
    !isFunction(expr) ||
    expr._numericStore !== undefined ||
    expr._isLiteralData()
  )
    return;
  seen.add(expr);
  const formula = isFormulaOperator(expr);
  expr.ops.forEach((op, i) => {
    if (isFunction(op, 'Function')) {
      if (formula && i === 0) literals.add(op);
      else others?.add(op);
    }
    addFormulaLiterals(op, literals, seen, others);
  });
}

/** True when `node` is a call of a calculus operator of the library
 * (`FORMULA_OPERATORS`), not of a user function of the same name. */
function isFormulaOperator(
  node: Expression
): node is Expression & { op1: Expression } {
  return (
    isFunction(node) &&
    FORMULA_OPERATORS.has(node.operator) &&
    isLibraryOperator(node)
  );
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The new names that `ownNameValue()` gives in a numerical callback in
 * `variable`: one for each name in `renamed`, that no expression of `used`
 * has. */
type OwnNames = {
  variable: string;
  used: ReadonlyArray<Expression>;
  renamed: Map<string, Expression>;
};

/**
 * The replacement of `s`, a symbol of a numerical callback, when it is a free
 * name that has another definition here than its own: its own value, or a name
 * with no definition. The samples read a name by its spelling: when an
 * element of `[NIntegrate(u ↦ p·u, 0, 1) for z in 1..1]` is evaluated in the
 * call `g(x^2, 3)` of `g(p, x)`, the `x` of `x^2` is not the parameter `x`.
 *
 * The new name is only in the callback, which no result holds. It does not have
 * the form `x_1`, which a binder around it can get (`renameCapturingBinder()`).
 */
function ownNameValue(
  ce: ComputeEngine,
  s: Expression & { symbol: string },
  names: OwnNames
): Expression | undefined {
  const name = s.symbol;
  if (name === names.variable || !isFreeName(s)) return undefined;
  const current = ce.lookupDefinition(name);
  if (!isValueDef(current) || current.value.value === undefined)
    return undefined;
  const own = resolvedValueDefinition(s);
  if (own === current.value) return undefined;
  if (own?.value !== undefined) return own.value;
  let renamed = names.renamed.get(name);
  if (renamed === undefined) {
    let i = 1;
    let fresh = `${name}_caller_${i}`;
    while (
      fresh === names.variable ||
      names.used.some((expr) => expr.has(fresh)) ||
      ce.lookupDefinition(fresh) !== undefined
    )
      fresh = `${name}_caller_${++i}`;
    renamed = ce.symbol(fresh, { canonical: false });
    names.renamed.set(name, renamed);
  }
  return renamed;
}

/**
 * Read a stored formula once at evaluation. With G := sin(x), both G
 * and `x => G` supply `x => sin(x)`. Lift the body out of its Block so its
 * local bindings do not hide names during the read.
 */
function numericalCallback(
  ce: ComputeEngine,
  f: Expression,
  operator: 'ND' | 'NIntegrate' | 'NLimit'
): Expression | undefined {
  if (isSymbol(f)) {
    // The steps below read `f` by its name. A constant that a later program
    // declared again is the one that the symbol is bound to.
    const kept = replacedProgramConstant(f);
    if (kept !== undefined) {
      const value = isValueDef(kept) ? kept.value.value : undefined;
      // A constant function. Its body holds the value: a name would be read
      // again at each sample, after the new declaration.
      const constantFunction = (body: Expression): Expression =>
        ce.function('Function', [
          body,
          ce.symbol(NINTEGRATE_VARIABLE, { canonical: false }),
        ]);
      if (
        value?.type.matches('number') &&
        implicitVariableCandidates(value).length === 0
      )
        return constantFunction(value);
      return withBorrowedBinding(ce, f.symbol, kept, () => {
        const callback = numericalCallback(ce, f, operator);
        if (!callback || !isSymbol(callback) || value === undefined)
          return callback;
        return value.type.matches('function')
          ? functionLiteralOfName(ce, callback)
          : constantFunction(value);
      });
    }
    let value = loneSymbolFormula(ce, f.symbol);
    if (value === undefined) {
      value = parameterFormula(ce, f.symbol);
      if (value) value = withoutCapturedNames(ce, value, [value]);
    }
    // ND promises a scalar for a stored formula, even though an explicit
    // function can return a point or a list.
    if (
      value !== undefined &&
      operator === 'ND' &&
      !isSymbol(value) &&
      derivativeValueShape(value.type.type) !== 'scalar'
    )
      return undefined;
    const literal =
      value === undefined ? undefined : loneFormulaLiteral(ce, value);
    if (literal) f = literal;
    else if (operator === 'NIntegrate')
      f = constantLiteralOfNumberSymbol(ce, f) ?? f;
  }
  if (!isFunction(f, 'Function') || f.nops !== 2) return f;
  const varName = sym(f.op2);
  if (varName === undefined) return f;
  const lifted = liftIntegrand(f);
  const formula = withCallerFormulas(ce, lifted, varName);
  // The compiler and the check for a pole read a name by its spelling.
  const body = isTransitivelyPure(formula)
    ? withKeptActivationValues(ce, formula)
    : formula;
  return body === lifted ? f : ce.function('Function', [body, f.op2]);
}

/**
 * The call `app` of a parameter of the running function call that holds a
 * function, as an application of that function: `f(x)` becomes
 * `Apply(value, x)`, where `ops` are the operands of `app` after a rewrite.
 * `undefined` when the operator of `app` is not such a parameter, or is
 * bound by a binder between the operand and `app` (`shadowed`).
 *
 * `differentiate()` reads the body of a called function by the name of the
 * function. The value of the parameter `w` in `w ↦ D(w(x), x)` applied to
 * `x ↦ 5·w(x)` calls the user function `w(x) := x + 100`, a different
 * function with the same name: read by name, the call was taken for a
 * recursive call and the derivative was `Apply(Derivative(w, 1), x)`, whose
 * `w` was then read as the user function. The application of the value is
 * differentiated as the value, with the name `w` bound to the user function
 * while the binder works (`withOperandBindings`): the derivative is 5.
 *
 * The name of each parameter that is replaced is added to `replaced`.
 */
function callOfFunctionParameter(
  ce: ComputeEngine,
  app: Expression,
  ops: ReadonlyArray<Expression>,
  shadowed: ReadonlySet<string> | undefined,
  replaced: Set<string>
): Expression | undefined {
  if (shadowed?.has(app.operator)) return undefined;
  const held = functionParameterValue(ce, app);
  // The name `x` in the function of a caller that has a parameter `x` is not
  // the variable of `D(w(x), x)`. An application keeps such a name, so the
  // variables of the caller get their values here.
  const value = held && functionWithReachableNames(held);
  if (value === undefined) return undefined;
  replaced.add(app.operator);
  return ce.function('Apply', [value, ...ops], {
    form: app.isCanonical ? 'canonical' : 'raw',
  });
}

/**
 * The function that a parameter of the running function call holds, when
 * that parameter is the operator of the call `app` (`calledParameterValue`):
 * the value that `callOfFunctionParameter` applies in place of the call.
 * `undefined` when the operator is not such a parameter.
 */
function functionParameterValue(
  ce: ComputeEngine,
  app: Expression
): Expression | undefined {
  const value = calledParameterValue(ce, app);
  return value !== undefined && value.type.matches('function')
    ? value
    : undefined;
}

/**
 * The value of `app`, an application `Apply(ℓ, …ops)` of a function literal
 * `ℓ`, where `ops` are the operands of `app` after a rewrite: the body of
 * the literal with the arguments in place of its parameters, as the
 * evaluation of `Apply` gives it (`Apply(t ↦ t^2, x)` is `x^2`).
 * `undefined` when `app` is not such an application, or when its
 * evaluation does not reduce it (the arguments do not fit the parameters).
 */
function appliedFunctionLiteral(
  ce: ComputeEngine,
  app: Expression,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (app.operator !== 'Apply' || !isFunction(ops[0], 'Function'))
    return undefined;
  const value = ce.function('Apply', ops).evaluate();
  return value.operator === 'Apply' ? undefined : value;
}

/**
 * Run `fn` with each of `names` bound to the definition that its
 * occurrences in `operand` denote, in a scope pushed for the run.
 *
 * `names` are parameters of the running function call whose calls in
 * `operand` were replaced by applications of their values
 * (`callOfFunctionParameter`). An occurrence of such a name that is left in
 * `operand` comes from a value: in `w ↦ D(w(x), x)` applied to
 * `x ↦ 5·w(x)`, the `w` of the value is the user function `w`, not the
 * parameter. `differentiate()` and the integration read a called function by
 * its name in the current scope, where the name is the parameter. In the
 * pushed scope, the name is the user function. `Series` also gives the
 * names of the calls whose definition the current scope hides
 * (`hiddenCallNames`).
 *
 * A name is bound only when all its occurrences in `operand` denote one
 * definition that is not the parameter (an occurrence of the parameter that
 * is not a call, such as `w` in `Length([w])`, is still there). Otherwise,
 * the scope does not bind it.
 */
function withOperandBindings<T>(
  ce: ComputeEngine,
  operand: Expression | undefined,
  names: ReadonlySet<string>,
  fn: () => T
): T {
  if (operand === undefined || names.size === 0) return fn();
  const bindings = new Map<string, BoxedDefinition>();
  for (const name of names) {
    // `undefined`: no occurrence yet; `null`: no single definition.
    let entry: BoxedDefinition | null | undefined;
    const note = (e: Expression, isParameter: boolean): void => {
      if (entry === null) return;
      const own =
        e.valueDefinition !== undefined
          ? { value: e.valueDefinition }
          : e.operatorDefinition !== undefined
            ? { operator: e.operatorDefinition }
            : undefined;
      const found =
        isParameter || own === undefined
          ? undefined
          : callableBindingInContext(ce, name, own);
      if (found === undefined) entry = null;
      else if (entry === undefined) entry = found;
      else if (definitionOf(entry) !== definitionOf(found)) entry = null;
    };
    rewriteWithBinders(
      operand,
      (s, shadowed) => {
        if (s.symbol === name && !shadowed?.has(name))
          note(s, parameterActivationValue(ce, s) !== undefined);
        return s;
      },
      undefined,
      false,
      undefined,
      (app, _ops, shadowed) => {
        if (app.operator === name && !shadowed?.has(name))
          note(app, calledParameterValue(ce, app) !== undefined);
        return undefined;
      }
    );
    if (
      entry &&
      definitionOf(entry) !== definitionOf(ce.lookupDefinition(name))
    )
      bindings.set(name, entry);
  }
  if (bindings.size === 0) return fn();
  ce.pushScope({ parent: ce.context.lexicalScope, bindings });
  try {
    return fn();
  } finally {
    // The scope borrows definitions: popping it must not dispose of their
    // facts.
    bindings.clear();
    ce.popScope();
  }
}

/**
 * The operator names of the calls of `operand` that are bound to a
 * definition that the current scope hides, each with that definition: the
 * current scope gives the name another definition
 * (`callableBindingInContext()`). A name bound by a binder of `operand`, and
 * each name of `exclude`, is left out. The definition recorded for a name is
 * the one of its first such call.
 *
 * `computeSeries()` reads a called function by its name in the current
 * scope. With `h` a user function, `Series(h(x), x)` boxed, and then a scope
 * pushed that declares another function `h`, the series was the series of
 * the new `h`. `withOperandBindings()` binds each of these names to the
 * definition of the call while the series is computed. It binds no name
 * whose occurrences have more than one definition: the caller then checks
 * that each name resolves to its recorded definition, and declines when one
 * does not.
 */
function hiddenCallNames(
  ce: ComputeEngine,
  operand: Expression,
  exclude: readonly string[]
): Map<string, BoxedDefinition> {
  const names = new Map<string, BoxedDefinition>();
  // The definitions of the calls already read: a name can have calls of
  // two definitions, so the cache is keyed by the definition, not the name.
  const checked = new Set<object>();
  rewriteWithBinders(
    operand,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, _ops, shadowed) => {
      const name = app.operator;
      if (names.has(name) || shadowed?.has(name) || exclude.includes(name))
        return undefined;
      const own =
        app.valueDefinition !== undefined
          ? { value: app.valueDefinition }
          : app.operatorDefinition !== undefined
            ? { operator: app.operatorDefinition }
            : undefined;
      if (own === undefined || checked.has(definitionOf(own)!))
        return undefined;
      checked.add(definitionOf(own)!);
      const binding = callableBindingInContext(ce, name, own, app);
      if (
        binding !== undefined &&
        definitionOf(binding) !== definitionOf(ce.lookupDefinition(name))
      )
        names.set(name, binding);
      return undefined;
    }
  );
  return names;
}

/**
 * The value or operator definition that `def` holds. Two
 * `BoxedDefinition` objects can hold the same definition:
 * `callableBindingInContext()` returns a new one for a call whose scope was
 * popped.
 */
function definitionOf(def: BoxedDefinition | undefined): object | undefined {
  if (def === undefined) return undefined;
  return 'value' in def ? def.value : def.operator;
}

/**
 * Classify a single node as a limit-point endpoint leak. Returns:
 *   - `{ value, guard }`  — a resolvable leak: its limit `value` under `guard`;
 *   - `'unresolvable'`    — a leak-family shape not covered (fail closed);
 *   - `null`             — not a leak (recurse into children).
 * A decidable (numeric) exponent is not a leak: it would already have folded.
 */
function classifyEndpointLeak(
  node: Expression,
  ce: ComputeEngine
): { value: Expression; guard: Expression } | 'unresolvable' | null {
  if (!isFunction(node, 'Power')) return classifyErfEndpointLeak(node, ce);
  const base = node.op1;
  const exp = node.op2;

  // x^p as x → 0⁺ : residual `0^p` → 0 when Re(p) > 0.
  if (base.isSame(0)) {
    if (isNumber(exp)) return null;
    return {
      value: ce.Zero,
      guard: ce.function('Greater', [guardRealPart(exp, ce), ce.Zero]),
    };
  }

  // x^p as x → +∞ : residual `(+∞)^p` → 0 when Re(p) < 0.
  if (base.isInfinity === true && base.isPositive === true) {
    if (isNumber(exp)) return null;
    return {
      value: ce.Zero,
      guard: ce.function('Less', [guardRealPart(exp, ce), ce.Zero]),
    };
  }

  // (−∞)^p : sign oscillation — not in the table.
  if (base.isInfinity === true && base.isNegative === true) {
    if (isNumber(exp)) return null;
    return 'unresolvable';
  }

  // e^{c·(±∞)} as x → ±∞ : → 0 when the exponent → −∞.
  if (isLibraryConstant(base, 'ExponentialE'))
    return classifyExpEndpointLeak(exp, ce);

  return null;
}

/**
 * Whether `e` is a number literal `±∞` or `~∞`, or holds one at any depth.
 * `has()` cannot answer this: it searches symbols, and the infinities are
 * number literals, so `has(['PositiveInfinity', 'NegativeInfinity'])` is
 * `false` for `(−∞)·√(s⁻²)`.
 */
function holdsInfinity(e: Expression): boolean {
  if (isNumber(e)) return e.isInfinity === true;
  return isFunction(e) && e.ops.some(holdsInfinity);
}

/**
 * Split `q = (±∞)·c` into the sign of its single infinite factor and the
 * finite, non-numeric cofactor `c`. Returns `null` when `q` is not such a
 * product (a numeric cofactor is decidable and would already have folded),
 * and `'unresolvable'` when `q` holds two infinite factors.
 *
 * A sum `(±∞)·c + d` whose other terms `d` hold no infinity is split as its
 * infinite term: the finite terms do not change the limit of `e^{q}` or
 * `Erf(q)`. The value at the lower bound of `∫_{−∞}^{x} e^{−(z−m)²/(2s²)} dz`
 * is `Erf((−∞)·√(s⁻²) − m·√(s⁻²))`, which the sum handler keeps as a sum
 * because the sign of `√(s⁻²)` is not known.
 */
function splitInfiniteProduct(
  q: Expression,
  ce: ComputeEngine
): { infSign: 1 | -1; cofactor: Expression } | 'unresolvable' | null {
  if (isFunction(q, 'Add')) {
    const infinite = q.ops.filter(holdsInfinity);
    if (infinite.length !== 1)
      return infinite.length === 0 ? null : 'unresolvable';
    return splitInfiniteProduct(infinite[0], ce);
  }
  if (!isFunction(q, 'Multiply')) return null;
  let infSign: 0 | 1 | -1 = 0;
  const rest: Expression[] = [];
  for (const f of q.ops) {
    if (f.isInfinity === true) {
      if (infSign !== 0) return 'unresolvable';
      // The undirected infinity `~∞` has neither sign: `e^{q}` and
      // `Erf(q)` have no limit there.
      if (f.isPositive === true) infSign = 1;
      else if (f.isNegative === true) infSign = -1;
      else return 'unresolvable';
    } else rest.push(f);
  }
  if (infSign === 0 || rest.length === 0) return null;
  const cofactor = rest.length === 1 ? rest[0] : ce.function('Multiply', rest);
  if (isNumber(cofactor)) return null;
  return { infSign, cofactor };
}

/**
 * Classify an exponential endpoint leak `e^{q}` by its exponent `q`. Resolves
 * only `q = (±∞)·c` with a single infinite factor and a finite, non-numeric
 * cofactor `c`: the limit is 0 when `q → −∞`, i.e. `c > 0` for a `−∞` factor,
 * `c < 0` for a `+∞` factor.
 */
function classifyExpEndpointLeak(
  q: Expression,
  ce: ComputeEngine
): { value: Expression; guard: Expression } | 'unresolvable' | null {
  const split = splitInfiniteProduct(q, ce);
  if (split === null || split === 'unresolvable') return split;
  const { infSign, cofactor } = split;
  // `e^{c·(−∞)}` → 0 when Re(c) > 0, and `e^{c·(+∞)}` → 0 when Re(c) < 0.
  const re = guardRealPart(cofactor, ce);
  const guard =
    infSign < 0
      ? ce.function('Greater', [re, ce.Zero])
      : ce.function('Less', [re, ce.Zero]);
  return { value: ce.Zero, guard };
}

/**
 * Classify an error-function endpoint leak `Erf(q)` or `Erfc(q)` with
 * `q = (±∞)·c`, a single infinite factor and a finite, non-numeric cofactor
 * `c`. Such a term is the value at an infinite bound of the antiderivative of
 * a Gaussian with a symbolic coefficient: `∫_{−∞}^{x} e^{−z²/(2s²)} dz` is
 * `√(π/2)·√(s²)·(Erf(x/(√2·√(s²))) + 1)` for a real `s`, the normal
 * distribution of Tycho row 428. `Erf` saturates at a signed real infinity,
 * `Erf(+∞) = 1` and `Erf(−∞) = −1`, so for `c > 0` the value is the sign of
 * the infinite factor, and `Erfc = 1 − Erf` gives `0` at `+∞` and `2` at
 * `−∞`. The guard `c > 0` is carried as the condition of the result, the
 * way `∫₀^∞ e^{−cx} dx` is `1/c {0 < c}`; a cofactor that is not a positive
 * real number (a negative `c` flips both values, a complex `c` outside
 * `|arg c| < π/4` has no limit) leaves the guard false and the result with
 * no value. `Erfi` grows without bound at a real infinity, so an `Erfi`
 * leak is unresolvable.
 */
function classifyErfEndpointLeak(
  node: Expression,
  ce: ComputeEngine
): { value: Expression; guard: Expression } | 'unresolvable' | null {
  if (!isFunction(node, 'Erf') && !isFunction(node, 'Erfc')) {
    if (!isFunction(node, 'Erfi')) return null;
    const split = splitInfiniteProduct(node.op1, ce);
    return split === null ? null : 'unresolvable';
  }
  const split = splitInfiniteProduct(node.op1, ce);
  if (split === null || split === 'unresolvable') return split;
  const { infSign, cofactor } = split;
  const erf = infSign; // Erf(c·(±∞)) for c > 0
  const value = node.operator === 'Erf' ? ce.number(erf) : ce.number(1 - erf); // Erfc
  const guard = ce.function('Greater', [cofactor, ce.Zero]);
  return { value, guard };
}

/**
 * The operand of a convergence guard on the real part of `p` (`Re(p) > 0`,
 * `Re(p) < 0`): `Real(p)` when `p` holds a constant that is not real, and
 * `p` itself otherwise.
 *
 * An ordered comparison with a value that is not a real number is `False`
 * (`0 < 1 + iπ` is `False`), so a guard written over `p` itself would reject
 * a convergent integral with a complex exponent: `∫₀¹ x^{iπ} dx` converges
 * to `1/(1 + iπ)`, because `Re(1 + iπ) = 1 > 0`. A constant part of `p` is
 * not real when it has no free variable and its type is not `real`
 * (`iπ`, `ln(−1)`, `√(−2)`). A `p` whose constants are all real (`n + 1`,
 * with `n` free) keeps the guard `n + 1 > 0`, as written for a real
 * parameter.
 */
function guardRealPart(p: Expression, ce: ComputeEngine): Expression {
  const hasNonRealConstantPart = (e: Expression): boolean => {
    if (e.unknowns.length === 0) return !e.type.matches('real');
    return isFunction(e) && e.ops.some(hasNonRealConstantPart);
  };
  if (!hasNonRealConstantPart(p)) return p;
  return ce.function('Real', [p]);
}

/**
 * Whether the convergence guards require an expression to be both positive
 * and negative. Each guard is a comparison of an expression with 0
 * (`0 < p`, `p < 0`, and the same inside an `And`). A set of guards that
 * contradict each other holds for no value of the parameter, so a result
 * under them has no value (`∫₀^∞ xⁿ dx` leaks `0^(n+1)`, a limit under
 * `n + 1 > 0`, and `∞^(n+1)`, a limit under `n + 1 < 0`): the caller leaves
 * the integral unevaluated instead of returning a value under a condition
 * that nothing satisfies.
 */
function guardsContradict(guards: ReadonlyArray<Expression>): boolean {
  const positive: Expression[] = [];
  const negative: Expression[] = [];
  const collect = (g: Expression): void => {
    if (isFunction(g, 'And')) {
      g.ops.forEach(collect);
      return;
    }
    if (!isFunction(g, 'Less') && !isFunction(g, 'Greater')) return;
    if (g.nops !== 2) return;
    // `a < b` and `b > a` both say `b − a > 0`.
    const [small, large] = g.operator === 'Less' ? g.ops : [g.op2, g.op1];
    if (small.isSame(0)) positive.push(large);
    else if (large.isSame(0)) negative.push(small);
  };
  guards.forEach(collect);
  return positive.some((p) => negative.some((n) => p.isSame(n)));
}

/** The operators of a contour in the limits of `CircularIntegrate`: the
 * constructors, and the equation of a circle (`|z| = 2`) that
 * `parseContour()` reads. */
const CONTOUR_OPERATORS: ReadonlySet<string> = new Set([
  'CircleContour',
  'PolygonContour',
  'RectangleContour',
  'Equal',
]);

/**
 * The functions of one real argument that have a limit, finite or infinite,
 * at `+∞` and at `−∞`: each one is monotone on the real line, or on each
 * side of `0`, or has a limit at both ends (`SinIntegral`). Such a function
 * of `(±∞)·a` has a value for each real `a ≠ 0`: `SinIntegral((+∞)·a)`, the
 * value of `∫₀^∞ sin(ax)/x dx`, is `π/2` for `a > 0` and `−π/2` for `a < 0`.
 * For `Root`, only the radicand is the argument.
 */
const LIMIT_AT_INFINITY_FUNCTIONS = new Set([
  'Abs',
  'Arctan',
  'Arsinh',
  'Cosh',
  'Exp',
  'Ln',
  'Root',
  'Sign',
  'SinIntegral',
  'Sinh',
  'Sqrt',
  'Tanh',
]);

/**
 * Whether an infinity in the operands `ops` of a node with the operator
 * `operator` gives a value that the walk of `resolveEndpointLeaks` can keep.
 *
 * Arithmetic keeps the infinity in the value, where its sign stays visible:
 * `(+∞)·y`, the value of `∫₀^∞ y dx`, is `+∞` for `y > 0` and `−∞` for
 * `y < 0`. A `Power` keeps an infinity in its base for the same reason, and
 * a function of `LIMIT_AT_INFINITY_FUNCTIONS` keeps one in its first
 * operand. Any other function, or another operand, that holds an infinity
 * returns `false`, and the integral stays unevaluated: the walk cannot tell
 * whether such a term has a limit. Most of them have none. The
 * antiderivative `sin(xy)/y` of `cos(xy)` gives `sin((+∞)·y)/y` at
 * `x = +∞`, but `sin(xy)` oscillates, so `∫₀^∞ cos(xy) dx` diverges. An
 * infinity in an exponent (`a^{(+∞)·y}`) depends on the base and on the sign
 * of `y`. The leaks that have a known limit and a convergence condition
 * (`e^{c·(±∞)}`, `Erf(c·(±∞))`) are replaced by `classifyEndpointLeak`
 * before this test.
 */
function passesInfinityThrough(
  operator: string,
  ops: ReadonlyArray<Expression>
): boolean {
  if (
    operator === 'Add' ||
    operator === 'Subtract' ||
    operator === 'Multiply' ||
    operator === 'Negate' ||
    operator === 'Divide'
  )
    return true;
  if (operator === 'Power' || LIMIT_AT_INFINITY_FUNCTIONS.has(operator))
    return !ops.slice(1).some(holdsInfinity);
  return !ops.some(holdsInfinity);
}

/**
 * A quotient with a minus sign in its numerator and a difference as its
 * denominator, written without the sign: `-1/(1 - p)` gives `1/(p - 1)`. Any
 * other expression is returned as it is, and so is a quotient whose
 * denominator would get more signs (`-1/(p + 1)`, `-1/(a + b - c)`).
 */
function withoutNegativeNumerator(expr: Expression): Expression {
  if (!isFunction(expr, 'Divide') || !isFunction(expr.op2, 'Add')) return expr;
  const numerator = negatedArgument(expr.op1);
  if (numerator === undefined) return expr;
  const terms = expr.op2.ops;
  const signs = terms.filter((x) => negatedArgument(x) !== undefined).length;
  if (2 * signs < terms.length) return expr;
  return numerator.inner.div(expr.op2.neg());
}

/**
 * Walk an FTC result, replacing endpoint-limit leaks (`classifyEndpointLeak`)
 * by their resolved values and conjoining their convergence guards. Returns
 * `{ value, guard }` (guard `True` when leak-free — the value is then the
 * untouched input), or `null` when a leak cannot be resolved (fail closed).
 */
function resolveEndpointLeaks(
  expr: Expression,
  ce: ComputeEngine
): { value: Expression; guard: Expression } | null {
  const leak = classifyEndpointLeak(expr, ce);
  if (leak === 'unresolvable') return null;
  if (leak) return leak;
  if (!isFunction(expr)) return { value: expr, guard: ce.True };

  const guards: Expression[] = [];
  const newOps: Expression[] = [];
  let changed = false;
  for (const op of expr.ops) {
    const r = resolveEndpointLeaks(op, ce);
    if (r === null) return null;
    newOps.push(r.value);
    if (r.value !== op) changed = true;
    if (!isSymbol(r.guard, 'True')) guards.push(r.guard);
  }
  if (guardsContradict(guards)) return null;
  if (!passesInfinityThrough(expr.operator, newOps)) return null;
  const value = changed ? ce.function(expr.operator, newOps) : expr;
  const guard =
    guards.length === 0
      ? ce.True
      : guards.length === 1
        ? guards[0]
        : ce.function('And', guards);
  return { value, guard };
}

/**
 * Evaluate the definite value `F(upper) − F(lower)` of an antiderivative when
 * the value of `F` at a bound is a limit. At an infinite bound, naive
 * substitution can leave an `∞·0` product — an antiderivative term such as
 * `poly(var)·e^{−c·var}` — which `evaluate()` collapses to `NaN`; the
 * mathematically correct endpoint value is the limit `lim_{var→±∞} F(var)`.
 * A finite bound is a direct substitution, and when that has no value either
 * (`t·ln t − t` at `0` is `0·(−∞)`, for `∫₀¹ ln t dt`), the value is the
 * one-sided limit from inside the interval (`t·ln t → 0` as `t → 0⁺`, so the
 * integral is `−1`). Only a FINITE limit is taken at a finite bound: an
 * infinite one is the sign of a pole at the bound, which the caller decides
 * from the integrand (`endpointPoleVerdict`), not from the antiderivative.
 * Returns `undefined` (caller falls back to an inert integral) when an
 * endpoint cannot be resolved to a definite value.
 */
function improperEndpointValue(
  antideriv: Expression,
  variable: string,
  lower: Expression,
  upper: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean
): Expression | undefined {
  // The direction of integration: `1` when `lower < upper`. The one-sided
  // limit at the lower bound is taken in that direction, at the upper bound
  // in the opposite one.
  const orientation = decidedSign(ce.function('Subtract', [upper, lower]));
  const endpoint = (
    bound: Expression,
    side: 1 | -1
  ): Expression | undefined => {
    if (bound.isInfinity === true) {
      const lim = symbolicLimit(antideriv, variable, bound, undefined, ce);
      if (lim === undefined || lim.operator === 'Limit' || lim.isNaN === true)
        return undefined;
      return lim;
    }
    const v = antideriv
      .subs({ [variable]: bound })
      .evaluate({ numericApproximation });
    // An error (`cos(1/t)` at `0` is `cos(~∞)`, an incompatible-type error)
    // is no value either.
    if (v.isNaN !== true && v.isValid) return v;
    if (orientation !== 1 && orientation !== -1) return undefined;
    const lim = symbolicLimit(
      antideriv,
      variable,
      bound,
      orientation * side,
      ce
    );
    // A limit that holds an infinity anywhere (`−∞·0^n`, whose finiteness
    // depends on `n`) is not a finite value.
    if (
      lim === undefined ||
      lim.operator === 'Limit' ||
      lim.isNaN === true ||
      lim.isInfinity === true ||
      holdsInfinity(lim) ||
      lim.has(variable)
    )
      return undefined;
    return numericApproximation ? lim.N() : lim;
  };
  const fUpper = endpoint(upper, -1);
  if (fUpper === undefined) return undefined;
  const fLower = endpoint(lower, 1);
  if (fLower === undefined) return undefined;
  const result = fUpper.sub(fLower).evaluate({ numericApproximation });
  return result.isNaN === true ? undefined : result;
}

/**
 * The rates `c` of an expression that is a sum of terms `P(x)·e^{c·x + d}`,
 * where `x` is `variable`, `P` is a polynomial in `x` and `c`, `d` are free
 * of `x`, written with any nesting of sums, negations, products and
 * quotients by a factor free of `x`: `(−e^{−st}/s − e^{−st})/s`. Returns
 * `undefined` when `expr` is not of this form, or has a term with no
 * exponential factor (a term free of `x` included).
 */
function polyExpRates(
  expr: Expression,
  variable: string
): Expression[] | undefined {
  if (isFunction(expr, 'Negate')) return polyExpRates(expr.op1, variable);
  if (isFunction(expr, 'Divide')) {
    if (expr.op2.has(variable)) return undefined;
    return polyExpRates(expr.op1, variable);
  }
  if (isFunction(expr, 'Add') || isFunction(expr, 'Subtract')) {
    const rates: Expression[] = [];
    for (const op of expr.ops) {
      const r = polyExpRates(op, variable);
      if (r === undefined) return undefined;
      rates.push(...r);
    }
    return rates;
  }
  if (isFunction(expr, 'Multiply')) {
    let rates: Expression[] | undefined;
    for (const f of expr.ops) {
      if (polynomialDegree(f, variable) >= 0) continue;
      if (rates !== undefined) return undefined;
      rates = polyExpRates(f, variable);
      if (rates === undefined) return undefined;
    }
    return rates;
  }
  if (
    (isFunction(expr, 'Power') &&
      isLibraryConstant(expr.op1, 'ExponentialE')) ||
    isFunction(expr, 'Exp')
  ) {
    const q = expr.operator === 'Exp' ? expr.op1 : expr.op2;
    if (polynomialDegree(q, variable) !== 1) return undefined;
    const coefs = getPolynomialCoefficients(q, variable);
    if (!coefs || coefs.length !== 2) return undefined;
    return [coefs[1].evaluate()];
  }
  return undefined;
}

/**
 * The definite value `F(upper) − F(lower)` of an antiderivative `F` that
 * is a sum of terms free of `variable` and terms `P(x)·e^{c·x + d}`
 * (`polyExpRates`), when at least one bound is a signed real infinity.
 *
 * At `+∞`, such a term tends to `0` when `Re(c) < 0`, whatever the degree of
 * `P`, and at `−∞` when `Re(c) > 0`: the value at the infinite bound is the
 * sum of the terms free of `x`, under the conjunction of these guards. The
 * substitution of the bound cannot give this value when `c` is symbolic:
 * the antiderivative `−t·e^{−st}/s − e^{−st}/s²` of `t·e^{−st}` gives
 * `−∞·e^{(−∞)·s}/s`, and the leak `e^{(−∞)·s}` is `0` for `s > 0`
 * (`resolveEndpointLeaks`), which leaves `∞·0`. A finite bound is
 * substituted, and must give a value that holds no infinity.
 *
 * Returns `undefined` when `F` is not of this form, when a bound is not a
 * signed real number or infinity, or when the guards contradict each other
 * (`∫_{−∞}^{∞} e^{−sx} dx`).
 */
function polyExpEndpointValue(
  antideriv: Expression,
  variable: string,
  lower: Expression,
  upper: Expression,
  ce: ComputeEngine,
  numericApproximation: boolean
): { value: Expression; guard: Expression } | undefined {
  if (lower.isInfinity !== true && upper.isInfinity !== true) return undefined;
  // Each term converges when `Re(d) > 0` for its `d` in `decays`.
  const decays: Expression[] = [];
  const endpoint = (bound: Expression): Expression | undefined => {
    if (bound.isInfinity !== true) {
      const v = antideriv
        .subs({ [variable]: bound })
        .evaluate({ numericApproximation });
      if (!v.isValid || v.isNaN === true || holdsInfinity(v)) return undefined;
      return v;
    }
    const side =
      bound.isPositive === true ? 1 : bound.isNegative === true ? -1 : 0;
    if (side === 0) return undefined;
    const terms = isFunction(antideriv, 'Add') ? antideriv.ops : [antideriv];
    const constants: Expression[] = [];
    let decaying = 0;
    for (const term of terms) {
      if (!term.has(variable)) {
        constants.push(term);
        continue;
      }
      const rates = polyExpRates(term, variable);
      if (rates === undefined) return undefined;
      decaying += 1;
      for (const rate of rates) {
        // `Re(c) < 0` is written `Re(−c) > 0`, the form of the guard of the
        // leak `e^{(−∞)·s}` (`classifyExpEndpointLeak`): `0 < s`.
        const decay = side > 0 ? rate.neg() : rate;
        if (!decays.some((d) => d.isSame(decay))) decays.push(decay);
      }
    }
    if (decaying === 0) return undefined;
    return ce.function('Add', constants).evaluate({ numericApproximation });
  };
  const fUpper = endpoint(upper);
  if (fUpper === undefined) return undefined;
  const fLower = endpoint(lower);
  if (fLower === undefined) return undefined;
  // `Re(d) > 0` and `Re(e) > 0` hold for no value of the parameters when
  // `e` is a negative multiple of `d` (`d = s`, `e = −2s`).
  const opposite = (d: Expression, e: Expression): boolean => {
    const q = e.div(d).evaluate();
    return isNumber(q) && q.isNegative === true;
  };
  if (decays.some((d) => decays.some((e) => opposite(d, e)))) return undefined;
  const value = fUpper.sub(fLower).evaluate({ numericApproximation });
  if (value.isNaN === true || holdsInfinity(value)) return undefined;
  const guards = decays.map((d) =>
    ce.function('Greater', [guardRealPart(d, ce), ce.Zero])
  );
  const guard = guards.length === 1 ? guards[0] : ce.function('And', guards);
  return { value, guard };
}

/** An `Abs(u)` or `Sign(u)` subexpression of an integrand whose argument is
 * a polynomial of degree 1 or 2 in the integration variable, with
 * coefficients free of the variable. The integrand has a kink (or a jump) at
 * each real `root` of `u` (none, one or two). `coefs` are the coefficients of
 * `u`, constant term first. */
type IntegrandKink = {
  arg: Expression;
  coefs: Expression[];
  roots: Expression[];
};

/** Whether operand `index` of `expr` is inside a nested binder of the name
 * `variable`: an inner `Integrate`, `Sum`, function literal, etc. that binds
 * its own variable with that name. There, an occurrence of the name is the
 * inner variable, not the integration variable of the outer integral, and
 * it must be neither collected as a kink nor replaced. In
 * `∫_0^1 (∫_{−a}^{a} |x| cos x dx) dx`, the `|x|` belongs to the inner
 * integral, and replacing it by `x` changed the inner value. */
function bindsVariableInOperand(
  expr: Expression,
  index: number,
  variable: string
): boolean {
  return boundVariableNamesInOperand(expr, index).includes(variable);
}

/** Collect the kinks of `expr` in `variable` (see `IntegrandKink`). An `Abs`
 * or `Sign` whose argument is not linear in the variable is not collected;
 * its own argument is still searched. The operands of a nested binder of
 * the same name are not searched (see `bindsVariableInOperand`). */
function collectIntegrandKinks(
  expr: Expression,
  variable: string,
  out: IntegrandKink[]
): void {
  if (!isFunction(expr)) return;
  const degree =
    (expr.operator === 'Abs' || expr.operator === 'Sign') &&
    expr.nops === 1 &&
    expr.op1.has(variable)
      ? polynomialDegree(expr.op1, variable)
      : 0;
  if (
    (degree === 1 || degree === 2) &&
    !out.some((kink) => kink.arg.isSame(expr.op1))
  ) {
    const coefs = getPolynomialCoefficients(expr.op1, variable);
    if (coefs && coefs.length === degree + 1) {
      const ce = expr.engine;
      const [c, b, a] = coefs.map((x) => x.evaluate());
      if (degree === 1 && !b.isSame(0)) {
        const root = ce.function('Divide', [ce.function('Negate', [c]), b]);
        out.push({ arg: expr.op1, coefs: [c, b], roots: [root.evaluate()] });
        return;
      }
      if (degree === 2 && !a.isSame(0)) {
        // The real roots of `a·x² + b·x + c`. A discriminant whose sign
        // cannot be decided leaves the quadratic out, as before.
        const disc = ce
          .function('Subtract', [
            ce.function('Square', [b]),
            ce.function('Multiply', [ce.number(4), a, c]),
          ])
          .evaluate();
        const sign = decidedSign(disc);
        if (sign !== undefined) {
          const roots: Expression[] = [];
          if (sign === 0)
            roots.push(
              ce
                .function('Divide', [
                  ce.function('Negate', [b]),
                  ce.function('Multiply', [ce.number(2), a]),
                ])
                .evaluate()
            );
          else if (sign > 0)
            for (const pm of [1, -1])
              roots.push(
                ce
                  .function('Divide', [
                    ce.function('Add', [
                      ce.function('Negate', [b]),
                      ce.function('Multiply', [
                        ce.number(pm),
                        ce.function('Sqrt', [disc]),
                      ]),
                    ]),
                    ce.function('Multiply', [ce.number(2), a]),
                  ])
                  .evaluate()
              );
          out.push({ arg: expr.op1, coefs: [c, b, a], roots });
          return;
        }
      }
    }
  }
  expr.ops.forEach((op, i) => {
    if (!bindsVariableInOperand(expr, i, variable))
      collectIntegrandKinks(op, variable, out);
  });
}

/** The sign of `value` (`−1`, `0` or `1`), or `undefined` when it cannot be
 * decided: the value has free symbols, is not real, or is so close to zero
 * that a machine-precision comparison cannot be trusted. */
function decidedSign(value: Expression): -1 | 0 | 1 | undefined {
  const v = value.evaluate();
  if (v.isSame(0)) return 0;
  if (v.isPositive === true) return 1;
  if (v.isNegative === true) return -1;
  const n = v.N();
  if (!isNumber(n) || n.isComplex) return undefined;
  const r = n.re;
  if (Number.isNaN(r) || Math.abs(r) < 1e-10) return undefined;
  return r > 0 ? 1 : -1;
}

/**
 * Evaluate a definite integral whose integrand has kinks (`Abs(u)` or
 * `Sign(u)` with `u` linear in the integration variable) by splitting the
 * interval at the kinks.
 *
 * The fundamental theorem of calculus needs an antiderivative that is
 * continuous on the whole interval. The antiderivative of such an integrand
 * often has a `Sign(u)` term (`∫ |x| cos x dx = sin(x)|x| + cos(x)·sgn(x)`),
 * which jumps where `u` changes sign. When that point is inside the bounds,
 * `F(b) − F(a)` adds the jump to the result (`∫_{−π}^{π} |x| cos x dx` gave
 * `−2`, the correct value is `−4`). When the point is at a bound, `Sign(0) = 0`
 * is neither one-sided value and `F(b) − F(a)` is wrong too.
 *
 * On each piece between consecutive kinks, each `u` keeps one sign, so
 * `Abs(u)` is replaced by `u` or `−u` and `Sign(u)` by `1` or `−1`. Each
 * piece is then integrated separately and the results are added.
 *
 * Returns:
 * - the value of the integral when every piece has a closed form;
 * - `'inert'` when a piece has no closed form: the caller keeps the whole
 *   definite integral unevaluated rather than returning a partial sum;
 * - `undefined` when the integrand has no kink or the position of a kink
 *   relative to the bounds cannot be decided (symbolic bounds). The caller
 *   then continues with the whole-interval antiderivative.
 */
function integrateAcrossKinks(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string,
  lower: Expression,
  upper: Expression,
  numericApproximation: boolean
): Expression | 'inert' | undefined {
  const kinks: IntegrandKink[] = [];
  collectIntegrandKinks(integrand, variable, kinks);
  if (kinks.length === 0) return undefined;

  // A kink whose coefficient is not real, as in `|x + i|`, is not a kink:
  // `|x + i| = √(x² + 1)` is smooth, and `u` has no real point where it
  // changes sign. The built-in antiderivative of `|u|` and `sgn(u)` is valid
  // only for a real `u`, so keep the integral unevaluated.
  const notReal = (e: Expression) => {
    const n = e.N();
    return isNumber(n) && n.isComplex;
  };
  if (kinks.some(({ coefs }) => coefs.some(notReal))) return 'inert';

  const diff = (a: Expression, b: Expression) =>
    decidedSign(ce.function('Subtract', [a, b]));

  // `dir` is the direction of integration: 1 when `lower < upper`, −1 when
  // the bounds are reversed. The cuts are ordered in that direction, which
  // keeps `∫_a^b = Σ ∫_{p_i}^{p_{i+1}}` valid in both cases.
  const dir = diff(upper, lower);
  if (dir === undefined || dir === 0) return undefined;

  // The kinks STRICTLY inside the bounds, deduplicated and sorted in the
  // direction of integration. A kink at a bound or outside the bounds does
  // not cut the interval, but its `Abs`/`Sign` is still resolved below.
  const cuts: Expression[] = [];
  for (const root of kinks.flatMap((kink) => kink.roots)) {
    const afterLower = diff(root, lower);
    const beforeUpper = diff(upper, root);
    if (afterLower === undefined || beforeUpper === undefined) return undefined;
    if (afterLower * dir <= 0 || beforeUpper * dir <= 0) continue;
    let at = cuts.length;
    for (let i = 0; i < cuts.length; i++) {
      const order = diff(root, cuts[i]);
      if (order === undefined) return undefined;
      if (order === 0) {
        at = -1;
        break;
      }
      if (order * dir < 0) {
        at = i;
        break;
      }
    }
    if (at >= 0) cuts.splice(at, 0, root);
  }

  const points = [lower, ...cuts, upper];
  const pieces: Expression[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [p, q] = [points[i], points[i + 1]];
    // A point strictly inside the piece, where the sign of each `u` is read.
    // No kink is strictly inside the piece, so any such point gives the sign
    // `u` has on the whole piece.
    const sample =
      p.isInfinity === true && q.isInfinity === true
        ? ce.Zero
        : p.isInfinity === true
          ? ce.function('Subtract', [q, ce.number(dir)])
          : q.isInfinity === true
            ? ce.function('Add', [p, ce.number(dir)])
            : ce.function('Divide', [ce.function('Add', [p, q]), ce.number(2)]);
    const signs: number[] = [];
    for (const { coefs } of kinks) {
      // The value of the polynomial at `sample`, by Horner's rule.
      let value: Expression = coefs[coefs.length - 1];
      for (let n = coefs.length - 2; n >= 0; n--)
        value = ce.function('Add', [
          ce.function('Multiply', [value, sample]),
          coefs[n],
        ]);
      const s = decidedSign(value);
      if (s === undefined || s === 0) return undefined;
      signs.push(s);
    }
    const resolve = (e: Expression): Expression => {
      if (!isFunction(e)) return e;
      if ((e.operator === 'Abs' || e.operator === 'Sign') && e.nops === 1) {
        const j = kinks.findIndex((kink) => kink.arg.isSame(e.op1));
        if (j >= 0) {
          if (e.operator === 'Sign') return ce.number(signs[j]);
          return signs[j] > 0 ? e.op1 : ce.function('Negate', [e.op1]);
        }
      }
      const ops = e.ops.map((op, n) =>
        bindsVariableInOperand(e, n, variable) ? op : resolve(op)
      );
      if (ops.every((op, n) => op === e.ops[n])) return e;
      return ce.function(e.operator, ops);
    };
    const piece = ce
      .function('Integrate', [
        resolve(integrand),
        ce.function('Limits', [ce.symbol(variable), p, q]),
      ])
      .evaluate({ numericApproximation });
    if (piece.has('Integrate')) return 'inert';
    pieces.push(piece);
  }
  return ce.function('Add', pieces).evaluate({ numericApproximation });
}

/**
 * Evaluate a definite integral whose integrand has a power with a symbolic
 * exponent whose base is zero at a point strictly inside the bounds —
 * `∫₋₁¹ t^(−n) dt`, `∫₀² (t − 1)^(−n) dt`, `∫₋₁¹ t^n dt` — by splitting the
 * interval at those points (see `symbolicExponentBaseZeros`).
 *
 * The antiderivative difference over the whole interval is a closed form
 * (`1/(1 − n) − (−1)^(1 − n)/(1 − n)`) whatever `n` is, although the integral
 * diverges for every `n ≥ 1`: the fundamental theorem of calculus needs an
 * integrand that is bounded between the bounds. Each piece has the zero AT a
 * bound, where the antiderivative route resolves the endpoint `0^(1 − n)`
 * into a convergence guard (`resolveEndpointLeaks`), and the pieces add up
 * to `1/(1 − n) − (−1)^(1 − n)/(1 − n) {n < 1}`: the value, with the
 * condition under which it is the value of the integral. (Mathematica gives
 * the same: `ConditionalExpression[(1 + E^(-I n π))/(1 − n), Re[n] < 1]`.)
 *
 * Returns the sum when every piece has a value, `'inert'` when a piece stays
 * unevaluated (the caller keeps the whole integral unevaluated rather than a
 * partial sum) or a zero cannot be given exactly, and `undefined` when there
 * is no such zero or a bound is not a finite real number.
 */
function integrateAtSymbolicExponentZeros(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string,
  lower: Expression,
  upper: Expression,
  numericApproximation: boolean
): Expression | 'inert' | undefined {
  const zeros = symbolicExponentBaseZeros(
    integrand,
    variable,
    lower,
    upper,
    ce
  );
  // A zero that cannot be given exactly (a base of degree 3 or more): the
  // whole-interval closed form would be wrong, and a float cut would lose
  // the condition, so the integral stays unevaluated.
  if (zeros === null) return 'inert';
  if (zeros === undefined || zeros.length === 0) return undefined;
  // The cuts in the direction of integration, which keeps
  // `∫_a^b = Σ ∫_{p_i}^{p_{i+1}}` valid for reversed bounds too.
  const reversed = decidedSign(ce.function('Subtract', [upper, lower])) === -1;
  const points = [lower, ...(reversed ? [...zeros].reverse() : zeros), upper];
  const pieces: Expression[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const piece = ce
      .function('Integrate', [
        integrand,
        ce.function('Limits', [ce.symbol(variable), points[i], points[i + 1]]),
      ])
      .evaluate({ numericApproximation });
    if (piece.has('Integrate')) return 'inert';
    pieces.push(piece);
  }
  return ce.function('Add', pieces).evaluate({ numericApproximation });
}

/** The binders, other than `Integrate`, that `evaluateInnerIntegrals`
 * replaces by their value in an integrand. */
const INTEGRAND_BINDERS_EVALUATED_FIRST = new Set(['Sum', 'Product', 'D']);

/** Whether `expr` is a derivative at a point, `EvaluateAt(t ↦ D(f, t), p)`, with
 * no effect: a branch of the integrand that is not taken must not run one. */
function isDerivativeAtPoint(expr: Expression): boolean {
  if (!isFunction(expr, 'EvaluateAt') || expr.nops !== 2) return false;
  if (!isLibraryOperator(expr) || !isFunction(expr.op1, 'Function'))
    return false;
  let body = expr.op1.op1;
  if (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
  return (
    isFunction(body, 'D') && isLibraryOperator(body) && isTransitivelyPure(expr)
  );
}

/** `expr` with each inner `Integrate` subexpression replaced by its value,
 * when that value has no `Integrate` left. Otherwise the inner integral is
 * kept as it is. An inner integral binds its own variable, so its value can
 * be computed before the outer integral: `∫_0^1 x·(∫_{−1}^{1} x² dx) dx` is
 * `∫_0^1 (2/3)·x dx`. A `Sum`, `Product` or `D` is replaced by its value in
 * the same way (`INTEGRAND_BINDERS_EVALUATED_FIRST`), and so is a derivative at
 * a point (`isDerivativeAtPoint()`). `variables` are the
 * names of the integration variables of this integral and of the enclosing
 * integrals. The operands of other binders (a function literal) and of a
 * quote operator (`Hold`) are not searched. */
function evaluateInnerIntegrals(
  expr: Expression,
  variables: ReadonlyArray<string>
): Expression {
  if (!isFunction(expr)) return expr;
  // The content of a quote operator is not evaluated: `Hold(Σ_{k=1}^3 k)`
  // stays held, and an effect in it does not run.
  if (expr.operatorDefinition?.holdClass === 'quote') return expr;
  // A Limit also binds its own variable. Reduce it before looking for an
  // antiderivative, keeping the written form if the limit is unresolved.
  if (
    expr.operator === 'Integrate' ||
    (expr.operator === 'Limit' && isLibraryOperator(expr))
  ) {
    const value = expr.evaluate();
    return value.has(expr.operator) ? expr : value;
  }
  if (isDerivativeAtPoint(expr)) {
    const value = expr.evaluate();
    return value.has(['EvaluateAt', 'D']) ? expr : value;
  }
  // A held `Sum`, `Product` or `D` is evaluated as a whole, as an inner
  // integral is: `∫_0^1 2·D(x^3, x) dx` is `∫_0^1 6x^2 dx`, and
  // `∫_0^1 Σ_{k=1}^3 k·x dx` is `∫_0^1 6x dx`. The evaluation keeps the
  // binders: the index of a `Sum` stays bound inside the `Sum`, and the
  // variable of `D` is the symbol of the integrand, so the value
  // (`3x^2`) is a function of the integration variable. When the value
  // still has the operator (no closed form), the operator is kept. The
  // operator is kept too when the value holds a restriction `If(c, e)`: an
  // infinite series `Σ_{n=0}^∞ n·x^n` evaluates to
  // `If(|x| < 1, x/(1 − x)^2)`, which no antiderivative rule reads, where the
  // series rules integrate the held `Sum` term by term.
  if (INTEGRAND_BINDERS_EVALUATED_FIRST.has(expr.operator)) {
    // A `Sum` or `Product` with a bound that reads an integration variable
    // is kept (the index of a `Limits` or `Element` clause is not a bound).
    // The evaluation of such a sum floors a numeric bound, so the
    // integrand is a step function of the variable, but its closed form
    // reads the bound as an integer and is a smooth function:
    // `∫_0^3 Σ_{k=1}^{x} (1/k − 1/(k+1)) dx` is 0 + 1/2 + 2/3 = 7/6, and the
    // integral of the closed form `1 − 1/(x+1)` is 3 − ln 4.
    // Only a free occurrence counts: in the bound `Σ_{x=1}^{2} 1`, the `x`
    // is bound by the nested sum. `D(x, x)` has `x` free (it is the
    // derivative at `x`), but its value is the constant 1: a pure bound
    // that names a variable is evaluated, and its value is read and used in
    // place of the bound. A bound with an effect is not evaluated here, and
    // the operator is kept.
    let held: Expression = expr;
    if (expr.operator !== 'D') {
      const reads = (e: Expression) =>
        e.freeVariables.some((name) => variables.includes(name));
      let changed = false;
      let keep = false;
      const clauses = expr.ops.slice(1).map((l) => {
        const isClause = isFunction(l, 'Limits') || isFunction(l, 'Element');
        const bounds = isClause ? l.ops.slice(1) : [l];
        const values = bounds.map((b) => {
          if (keep || !reads(b)) return b;
          if (!b.isPure) {
            keep = true;
            return b;
          }
          const v = b.evaluate();
          if (reads(v)) keep = true;
          else changed = true;
          return v;
        });
        if (!isClause || values.every((v, i) => v === bounds[i])) return l;
        return expr.engine.function(l.operator, [l.op1, ...values]);
      });
      if (keep) return expr;
      if (changed)
        held = expr.engine.function(expr.operator, [expr.op1, ...clauses]);
    }
    const value = held.evaluate();
    return value.has(expr.operator) ||
      value.getSubexpressions('If').some((x) => isRestriction(x))
      ? expr
      : value;
  }
  let changed = false;
  const ops = expr.ops.map((op, i) => {
    if (boundVariableNamesInOperand(expr, i).length > 0) return op;
    const value = evaluateInnerIntegrals(op, variables);
    if (value !== op) changed = true;
    return value;
  });
  return changed ? expr.engine.function(expr.operator, ops) : expr;
}

/** `expr` with each subexpression that `evaluateInnerIntegrals` replaces by
 * its value (an inner `Integrate`, `Sum`, `Product` or `D`, or a derivative at
 * a point) replaced by 0.
 * The walk stops where `evaluateInnerIntegrals` stops: at a quote operator
 * and at an operand where a binder binds a variable. The result is in raw
 * form, so a product with the 0 is not folded and keeps its other factors:
 * the free symbols of the result are the free symbols of `expr` that are
 * outside those subexpressions. */
function withoutEvaluatedFirst(expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  if (expr.operatorDefinition?.holdClass === 'quote') return expr;
  if (
    expr.operator === 'Integrate' ||
    (expr.operator === 'Limit' && isLibraryOperator(expr)) ||
    INTEGRAND_BINDERS_EVALUATED_FIRST.has(expr.operator) ||
    isDerivativeAtPoint(expr)
  )
    return expr.engine.Zero;
  let changed = false;
  const ops = expr.ops.map((op, i) => {
    if (boundVariableNamesInOperand(expr, i).length > 0) return op;
    const value = withoutEvaluatedFirst(op);
    if (value !== op) changed = true;
    return value;
  });
  return changed
    ? expr.engine.function(expr.operator, ops, { form: 'raw' })
    : expr;
}

/** Whether `expr` has a `Sign(u)` subexpression whose argument depends on
 * `variable`. Such a term of an antiderivative jumps where `u` changes sign,
 * so the antiderivative may not be continuous between the bounds. */
function hasVariableSign(expr: Expression, variable: string): boolean {
  if (!isFunction(expr)) return false;
  if (expr.operator === 'Sign' && expr.has(variable)) return true;
  return expr.ops.some((op) => hasVariableSign(op, variable));
}

/**
 * An antiderivative equal to `F` up to a constant on each side of the points
 * where its `Sign(u)` terms jump, and continuous at those points, or
 * `undefined` when one cannot be built.
 *
 * `F` is the antiderivative of an integrand with `Abs(u)` or `Sign(u)` whose
 * sign change could not be placed relative to the bounds
 * (`integrateAcrossKinks` declines): `∫ |x| cos x dx = sin(x)|x| + cos(x)·sgn(x)`
 * jumps by 2 at `x = 0`, so `F(a) − F(2)` is wrong for `a < 0`. For each point
 * `r` where a `Sign(u)` term of `F` changes sign, `F_L` and `F_R` are `F`
 * with each such `Sign(u)` replaced by its value left and right of `r`, `J`
 * is the jump `F_R(r) − F_L(r)`, and the result is
 * `F_L(x) + ½(1 + sgn(x − r))·(F_R(x) − F_L(x) − J)`. It is `F_L` left of `r`,
 * `F_R − J` right of `r`, and continuous at `r`, so its difference at the
 * bounds is the integral wherever `r` is: `∫_2^a |x| cos x dx` is
 * `sin(a)|a| + cos(a)·sgn(a) − sgn(a) + 1 − 2 sin 2 − cos 2`. The value of
 * `sgn(x − r)` at a bound is read from the assumptions, as any `Sign` is.
 *
 * Only a `u` linear in `variable`, with a coefficient of `variable` of known
 * sign, is handled; two such points must be proven distinct (a `Sign(u)`
 * evaluated at the point of another one must not be `0`), and each jump must
 * be finite.
 */
function continuousAcrossSigns(
  ce: ComputeEngine,
  F: Expression,
  variable: string
): Expression | undefined {
  // The point where `Sign(u)` changes sign and the sign it takes right of
  // the point, or `undefined` when `u` is not linear in `variable` with a
  // coefficient of known sign.
  const signChange = (
    e: Expression
  ): { root: Expression; slope: number } | undefined => {
    if (!isFunction(e) || e.nops !== 1) return undefined;
    if (polynomialDegree(e.op1, variable) !== 1) return undefined;
    const coefs = getPolynomialCoefficients(e.op1, variable);
    if (!coefs || coefs.length !== 2) return undefined;
    const [c0, c1] = coefs.map((c) => c.evaluate());
    const slope = decidedSign(c1);
    if (slope === undefined || slope === 0) return undefined;
    const root = ce
      .function('Divide', [ce.function('Negate', [c0]), c1])
      .evaluate();
    return { root, slope };
  };
  const order = (a: Expression, b: Expression) =>
    decidedSign(ce.function('Subtract', [a, b]));

  // The points where a `Sign(u)` of `F` changes sign, proven distinct.
  const points: Expression[] = [];
  const collect = (e: Expression): boolean => {
    if (!isFunction(e)) return true;
    if (e.operator === 'Sign' && e.has(variable)) {
      if (!isLibraryOperator(e)) return false;
      const change = signChange(e);
      if (change === undefined) return false;
      for (const point of points) {
        const o = order(change.root, point);
        if (o === undefined) return false;
        if (o === 0) return true;
      }
      points.push(change.root);
      return true;
    }
    return e.ops.every(collect);
  };
  if (!collect(F) || points.length === 0) return undefined;

  let G = F;
  const steps: Expression[] = [];
  for (const root of points) {
    // `G` with each `Sign(u)` that changes sign at `root` replaced by its
    // value right of `root` (`dir = 1`) or left of it (`dir = −1`). A term
    // is found by its point, not by its form: the evaluation below can
    // rewrite it (`Sign(2x − 2)` as `Sign(x − 1)`).
    const side = (dir: number) => {
      const replace = (e: Expression): Expression => {
        if (!isFunction(e)) return e;
        if (e.operator === 'Sign' && e.has(variable)) {
          const change = signChange(e);
          if (change !== undefined && order(change.root, root) === 0)
            return ce.number(dir * change.slope);
        }
        const ops = e.ops.map(replace);
        if (ops.every((op, n) => op === e.ops[n])) return e;
        return ce.function(e.operator, ops);
      };
      return replace(G);
    };
    const left = side(-1);
    const change = ce.function('Subtract', [side(1), left]).evaluate();
    const jump = change.subs({ [variable]: root }).evaluate();
    if (
      !jump.isValid ||
      jump.isNaN === true ||
      jump.isFinite === false ||
      jump.has(variable)
    )
      return undefined;
    const sign = ce.function('Sign', [
      ce.function('Subtract', [ce.symbol(variable), root]),
    ]);
    steps.push(sign);
    const step = ce.function('Multiply', [
      ce.Half,
      ce.function('Add', [ce.One, sign]),
    ]);
    G = ce.function('Add', [
      left,
      ce.function('Multiply', [step, ce.function('Subtract', [change, jump])]),
    ]);
  }
  // The result is kept only when each `Sign` that depends on `variable` is a
  // step made above: the evaluation of `F_R − F_L` could make a `Sign` that
  // the replacement does not read.
  const onlySteps = (e: Expression): boolean => {
    if (!isFunction(e)) return true;
    if (e.operator === 'Sign' && e.has(variable))
      return steps.some((s) => s.isSame(e));
    return e.ops.every(onlySteps);
  };
  return onlySteps(G) ? G : undefined;
}

/** A numeric integrand split into its real and imaginary parts.
 *
 * The compiled runner and the interpreted `applicable` both answer a complex
 * value as an object with numeric `re`/`im` fields (a real value as a plain
 * number, or an object with `im` = 0). The quadrature kernels integrate REAL
 * functions, so the caller integrates `re` first and, when `sawImaginary()`
 * reports that some sample carried a non-zero imaginary part, integrates
 * `im` as well and combines the two into one complex result. Reading only
 * `.re` — the previous behavior — silently dropped the imaginary part:
 * `∫₀^π e^{ix} dx` numericized to `0` instead of `2i`. */
type IntegrandParts = {
  re: (...args: number[]) => number;
  im: (...args: number[]) => number;
  sawImaginary: () => boolean;
  /** True once any sample produced a number at all. An integrand that never
   * does — one holding a free symbol the caller could not detect, such as an
   * operator name (`D`) used as a variable — has no numeric value, and the
   * integral must stay symbolic rather than answer `NaN`. */
  sawNumeric: () => boolean;
  /** True when no sample produced a number, and every sample was a value
   * with no number: the number `NaN` (compiled code, or a `NaN` literal), the
   * absent marker (`Missing`, a compiled `undefined`), or
   * arithmetic built around it (`0.5·Missing`, which is `Missing`). The
   * integrand then HAS a value at every sample, the undefined one, and so
   * does the integral: `NaN` (user decision 2026-10-23), as `NIntegrate` and
   * the compiled routes give for `∫₀¹ Which(t > 5, 1) dt`. A sample that is a
   * symbolic expression (`0.5·D`) is not such a value: it means the integrand
   * still holds a free symbol, and the integral stays symbolic. */
  sawOnlyUndefinedValues: () => boolean;
  /** The same part (`re` or `im`) without the sample cache. Monte Carlo must
   * use it: its points are random and do not repeat, so each lookup misses,
   * and with 10⁷ samples the string keys and lookups cost much more than a
   * cheap compiled integrand. */
  uncached: (
    part: (...args: number[]) => number
  ) => (...args: number[]) => number;
  /** The same part (`re` or `im`) for a caller that computes a value a second
   * time at a point, only to measure how the value changes with the result of
   * an inner integral (`replayIntegrand` of `adaptiveQuadrature`). The value
   * is computed without the sample cache, so the inner integrals are called
   * again, and it does not change what `sawImaginary`, `sawNumeric` and
   * `sawOnlyUndefinedValues` report: it is not a sample of the integrand.
   * An effect of the integrand (`Random()`, an assignment) runs again, so
   * the caller uses it only for an integrand that is transitively pure. */
  replayed: (
    part: (...args: number[]) => number
  ) => (...args: number[]) => number;
};

/** The panel budget of the adaptive Gauss–Kronrod quadrature of a ONE-limit
 * integral whose integrand did not compile. One interpreted evaluation costs
 * microseconds, not nanoseconds, so the default budget (1500 panels, up to
 * about 45 000 evaluations) is too large. The 16 starting panels cost 240
 * evaluations, the 15 common endpoints of the starting panels 15 more (see
 * `hiddenEdgeError`, `numerics/gauss-kronrod.ts`), and each bisection costs
 * 30 more, so 330 panels cost at most 240 + 15 + 314 × 30 = 9 675
 * evaluations: no more than the 1e4 samples of the
 * Monte-Carlo fallback for an interpreted integrand. A smooth integrand
 * converges far inside this budget. When the quadrature neither converges nor
 * beats Monte Carlo, the 1e4 samples are drawn AFTER it, so the worst case is
 * about 2 × 1e4 evaluations for each part (real, imaginary) of the
 * integrand, against 1e4 when the quadrature was skipped. The budget still leaves room for the
 * endpoint-divergence test, which needs two blocks of 20 bisections toward
 * one endpoint. Next to a singular endpoint, the tanh-sinh rule of
 * `resolveSingularEndpoints` (`numerics/endpoint-quadrature.ts`) can add up to
 * 2 × 330 = 660 evaluations. */
const INTERPRETED_QUADRATURE_PANELS = 330;

function numericIntegrandParts(
  raw: (...args: number[]) => unknown
): IntegrandParts {
  let imaginary = false;
  let numeric = false;
  let undefinedValue = false;
  let symbolic = false;
  const parts = (v: unknown): [re: number, im: number] => {
    if (typeof v === 'number') {
      if (!Number.isNaN(v)) numeric = true;
      else undefinedValue = true;
      return [v, 0];
    }
    if (v === undefined || v === null) {
      undefinedValue = true;
      return [NaN, NaN];
    }
    if (typeof v === 'object') {
      const re = (v as { re?: unknown }).re;
      const im = (v as { im?: unknown }).im;
      if (typeof re !== 'number') {
        symbolic = true;
        return [NaN, NaN];
      }
      const imN = typeof im === 'number' ? im : 0;
      if (!Number.isNaN(re)) numeric = true;
      // `Nothing` (an integrand that is a `Nothing` branch at this point)
      // has no value, as `Missing` has none: it is not a symbolic sample.
      else if (
        isExpression(v) &&
        !(isNumber(v) && v.isNaN === true) &&
        !isAbsentArithmeticOperand(v) &&
        sym(v) !== 'Nothing'
      )
        symbolic = true;
      else undefinedValue = true;
      // Any non-zero imaginary component — a non-finite one included, so
      // that `re: 1, im: Infinity` is not mistaken for a real sample and the
      // non-finite part reaches the estimate — makes the integrand complex.
      if (imN !== 0) imaginary = true;
      return [re, imN];
    }
    return [NaN, NaN];
  };
  // One evaluation of `raw` yields BOTH parts, but the real part is integrated
  // first and the imaginary part in a second pass over (mostly) the same
  // sample points. Keep the computed pairs so the second pass does not
  // re-evaluate an expensive integrand (a nested integral, a special
  // function) at a point the first pass already visited. A Monte-Carlo pass
  // of a single integral reads the integrand through `uncached` instead. The
  // cache is bounded: an iterated integral can evaluate the integrand at very
  // many points, which must not all be retained — past the cap, points are
  // evaluated without caching.
  const MAX_CACHED_SAMPLES = 1 << 16;
  const cache = new Map<string, [re: number, im: number]>();
  const at = (args: number[]): [re: number, im: number] => {
    const key = args.length === 1 ? String(args[0]) : args.join(',');
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const pair = parts(raw(...args));
    if (cache.size < MAX_CACHED_SAMPLES) cache.set(key, pair);
    return pair;
  };
  // The real part is read in the first pass, which does not revisit a point,
  // so once the cache is full a lookup there can only miss: skip the key and
  // the lookup. The imaginary pass still looks up, because the first
  // `MAX_CACHED_SAMPLES` points of the first pass are in the cache.
  const re = (...args: number[]) =>
    cache.size >= MAX_CACHED_SAMPLES ? parts(raw(...args))[0] : at(args)[0];
  const im = (...args: number[]) => at(args)[1];
  const reUncached = (...args: number[]) => parts(raw(...args))[0];
  const imUncached = (...args: number[]) => parts(raw(...args))[1];
  const replayedPart =
    (index: 0 | 1) =>
    (...args: number[]) => {
      const flags = [imaginary, numeric, undefinedValue, symbolic];
      try {
        return parts(raw(...args))[index];
      } finally {
        [imaginary, numeric, undefinedValue, symbolic] = flags;
      }
    };
  const reReplayed = replayedPart(0);
  const imReplayed = replayedPart(1);
  return {
    re,
    im,
    sawImaginary: () => imaginary,
    sawNumeric: () => numeric,
    sawOnlyUndefinedValues: () => undefinedValue && !numeric && !symbolic,
    uncached: (part) =>
      part === re ? reUncached : part === im ? imUncached : part,
    replayed: (part) =>
      part === re ? reReplayed : part === im ? imReplayed : part,
  };
}

/** Assemble the numeric result of an integral from its real part and, when
 * present, its imaginary part. A NaN estimate (a divergent level, a NaN
 * bound) has no value to report an uncertainty ABOUT — `Measurement(NaN,
 * NaN)` would dress that up as a measured quantity — so it answers `NaN`.
 * The two error bars combine in quadrature. */
function measurementFromParts(
  ce: ComputeEngine,
  re: { estimate: number; error: number },
  im?: { estimate: number; error: number }
): Expression {
  if (Number.isNaN(re.estimate)) return ce.NaN;
  // A divergent real integral (an integrand that overflows at every node next
  // to the singular bound) has an infinite estimate and an error that is NaN:
  // answer the infinity itself, not `Measurement(∞, NaN)` (CE-185.4).
  if (im === undefined && !Number.isFinite(re.estimate))
    return ce.number(re.estimate);
  if (im === undefined)
    // A numeric estimate is a float, even when its value is an integer
    return ce.expr([
      'Measurement',
      ce.number(ce._inexactNumericValue(re.estimate + 0)),
      ce.number(re.error),
    ]);
  if (Number.isNaN(im.estimate)) return ce.NaN;
  return ce.expr([
    'Measurement',
    // A numeric estimate is a float, even when both its parts are integers
    ce.number(ce._inexactNumericValue({ re: re.estimate, im: im.estimate })),
    ce.number(Math.hypot(re.error, im.error)),
  ]);
}

/**
 * The sign of a definite integral over a half-infinite interval whose
 * antiderivative difference is not finite (`∫₀^∞ −dt/t³`, where
 * `1/(2t²)` at `0` is `~∞`), or `undefined` when it cannot be decided.
 *
 * The integrand diverges at the finite bound (`halfLineEndpointPoleSign`,
 * `symbolic/interior-pole.ts`). Poles strictly inside the interval are
 * decided before (`interiorPoleVerdict`). The antiderivative at the infinite
 * bound tells what the tail adds: a finite value adds nothing infinite, so
 * the integral has the sign of the pole (`∫₀^∞ (t − 1)/t³ dt` is `−∞`); an
 * infinite value of the same sign agrees with it; an infinite value of the
 * other sign gives an integral with no value (`∫₀^∞ (t − 1)/t² dt`: `−∞`
 * next to `0`, `+∞` on the tail), the verdict `mixed`. A value that is not
 * a number (`t − ln|t|` at `∞`) leaves the integral undecided.
 *
 * The sign of each part is its contribution to `F(upper) − F(lower)`: the
 * pole contributes the sign of the integrand next to it when the integral
 * runs away from the finite bound toward `+∞` or toward the finite bound
 * from `−∞`, and the opposite sign otherwise; the tail contributes `F(upper)`
 * or `−F(lower)`.
 */
function halfLinePoleVerdict(
  ce: ComputeEngine,
  integrand: Expression,
  antiderivative: Expression,
  variable: string,
  lower: Expression,
  upper: Expression
): { sign: 'positive' | 'negative' | 'mixed' } | undefined {
  const realInfinity = (b: Expression) =>
    b.isInfinity === true && (b.sgn === 'positive' || b.sgn === 'negative');
  const lowerInfinite = realInfinity(lower);
  const upperInfinite = realInfinity(upper);
  if (lowerInfinite === upperInfinite) return undefined;
  const finite = lowerInfinite ? upper : lower;
  const infinite = lowerInfinite ? lower : upper;
  if (finite.isFinite !== true) return undefined;
  // The direction from the finite bound into the interval.
  const side: 1 | -1 = infinite.sgn === 'positive' ? 1 : -1;
  const sign = halfLineEndpointPoleSign(integrand, variable, finite, side, ce);
  if (sign === undefined) return undefined;
  const flip = (s: 'positive' | 'negative') =>
    s === 'positive' ? 'negative' : 'positive';
  // `side` is `1` for `∫ₐ^∞` and `∫_∞^a`, `-1` for `∫ₐ^{−∞}` and `∫_{−∞}^a`.
  const pole = (lowerInfinite ? -side : side) === 1 ? sign : flip(sign);
  const atInfinity = antiderivative.subs({ [variable]: infinite }).evaluate();
  if (atInfinity.isFinite === true) return { sign: pole };
  if (atInfinity.isInfinity !== true) return undefined;
  const s = atInfinity.sgn;
  if (s !== 'positive' && s !== 'negative') return undefined;
  const tail = upperInfinite ? s : flip(s);
  return tail === pole ? { sign: pole } : { sign: 'mixed' };
}

/** The integrals for which `exactDivergenceValue` is running the exact
 * route, by engine: a key made of the hashes of the integrand and of the two
 * bounds. The exact route cannot ask it again for the same integral (through
 * a `.N()` of the integral inside the symbolic route), and another integral,
 * evaluated meanwhile by an integration provider, is not blocked. */
const exactDivergenceChecks = new WeakMap<object, Set<string>>();

/**
 * The value that the exact route gives to a definite integral that the
 * numeric route found divergent, or whose quadrature overflowed, with no
 * sign: `+∞` or `−∞`, or `NaN` for an integral with no value.
 * `undefined` when the exact route gives
 * anything else (an unevaluated integral, a finite value): the numeric
 * answer then stands.
 *
 * Compiled code already takes the closed form of such an integral, so `.N()`
 * and `NIntegrate` agree with it: `∫₀^∞ (x − 1) dx` is `+∞` everywhere, where
 * the numeric route alone cannot tell whether the negative part next to `0`
 * cancels the divergence of the tail.
 *
 * `fn` is the integrand as a function literal of one parameter, and `lower`
 * and `upper` are the values of the bounds. The exact route runs only on
 * these divergent or overflowing integrals, and costs one symbolic
 * integration.
 */
function exactDivergenceValue(
  ce: ComputeEngine,
  fn: Expression,
  lower: Expression,
  upper: Expression
): Expression | undefined {
  if (!isFunction(fn, 'Function') || fn.nops !== 2) return undefined;
  const parameter = fn.ops[1];
  if (!isSymbol(parameter)) return undefined;
  let active = exactDivergenceChecks.get(ce);
  if (active === undefined) {
    active = new Set();
    exactDivergenceChecks.set(ce, active);
  }
  const key = `${fn.hash} ${lower.hash} ${upper.hash}`;
  if (active.has(key)) return undefined;
  active.add(key);
  let value: Expression;
  try {
    value = ce
      .function('Integrate', [
        fn,
        ce.function('Limits', [parameter, lower, upper]),
      ])
      .evaluate();
  } finally {
    active.delete(key);
  }
  if (
    value.isInfinity === true &&
    (value.sgn === 'positive' || value.sgn === 'negative')
  )
    return value.sgn === 'positive' ? ce.PositiveInfinity : ce.NegativeInfinity;
  if (value.isNaN === true) return ce.NaN;
  return undefined;
}

/**
 * The compiled integrand `run` of the pure function literal `fn`, with each
 * sample where it is `NaN` computed again by `fn` compiled in
 * `mode: 'complex'`. The integrand compiles in the default `'strict'` mode,
 * where an operation whose value is complex gives `NaN`, while the value of
 * the integrand is complex there: `∫_{-0.2}^{∞} y^{-1/2} e^{-y/2} dy` has an
 * imaginary part, from the samples at `y < 0`. The complex form is compiled
 * at the first `NaN` sample, so an integrand with none keeps the real
 * kernel only; when it does not compile, the `NaN` stands. The `NaN` also
 * stands when the complex value has a `NaN` part (`x¹⁰⁰·e⁻ˣ` is `∞·0` on
 * both lanes past `x ≈ 1200`): the log-space fallback of
 * `withLogSpaceFallback()` then computes that sample, and it reads only a
 * number.
 */
function withComplexAtNaN<A extends number[]>(
  ce: ComputeEngine,
  fn: Expression,
  run: (...args: A) => unknown
): (...args: A) => unknown {
  let complexRun: ((...args: A) => unknown) | null | undefined;
  return (...args: A) => {
    const v = run(...args);
    if (typeof v !== 'number' || !Number.isNaN(v)) return v;
    if (complexRun === undefined) {
      const compiled = implicitCompile(ce, fn, 'integrand-complex', {
        mode: 'complex',
      });
      complexRun = compiled?.success
        ? (compiled.run as (...args: A) => unknown)
        : null;
    }
    if (complexRun === null) return v;
    const w = complexRun(...args);
    if (typeof w === 'number') return w;
    const z = w as { re?: unknown; im?: unknown } | null | undefined;
    if (
      typeof z?.re === 'number' &&
      typeof z.im === 'number' &&
      !Number.isNaN(z.re) &&
      !Number.isNaN(z.im)
    )
      return w;
    return v;
  };
}

/**
 * The compiled integrand `run` of the function literal `fn`, with each sample
 * where it is `NaN` or an infinity computed again in log space
 * (`logSpaceProduct`, `symbolic/log-space-product.ts`), when `fn` is a
 * product that has such a form. `x¹⁰⁰·e⁻ˣ` is `∞·0 = NaN` past `x ≈ 1200`,
 * where `exp(100·ln x − x)` is a number, and the quadrature of the `NaN`
 * tail did not converge: `∫₀^∞ x¹⁰⁰·e⁻ˣ dx` gave a Monte-Carlo value about
 * `10¹¹²` (`100! ≈ 9.3·10¹⁵⁷`). A finite sample is not changed. The log-space
 * value replaces a sample that is not finite when it is finite, or when the
 * sample is `NaN` and it is an infinity. `run` itself is returned when there
 * is no such form, or when the integrand is not transitively pure (it is
 * evaluated again at such a sample). The form is compiled at the first
 * sample that is not finite; when it does not compile, `run`'s value
 * stands. The compiled
 * `_SYS.integrate` does the same (`_SYS.finiteOr`, `compileIntegrate` in
 * `compilation/javascript-runtime.ts`).
 */
function withLogSpaceFallback<A extends number[]>(
  ce: ComputeEngine,
  fn: Expression,
  run: (...args: A) => unknown
): (...args: A) => unknown {
  if (!isFunction(fn, 'Function')) return run;
  // The integrand is evaluated a second time at such a sample: an effect
  // (`Random()`) would run again, and the log-space form reads a factor
  // twice (for its sign and its magnitude).
  if (!isTransitivelyPure(fn)) return run;
  run = withComplexAtNaN(ce, fn, run);
  const parameters = fn.ops.slice(1);
  // A typed parameter (`Typed(x, 'real')`) is read by its name; a
  // destructuring pattern has none.
  const names = parameters.map(
    (p) => functionLiteralParameterName(p) || undefined
  );
  if (names.some((n) => n === undefined)) return run;
  const body = logSpaceProduct(fn.op1, names as string[]);
  if (body === undefined) return run;
  // Compiled at the first sample that is not finite: most integrands have
  // none.
  let alternative: ((...args: A) => unknown) | null | undefined;
  return (...args: A) => {
    const v = run(...args);
    if (typeof v !== 'number' || Number.isFinite(v)) return v;
    if (alternative === undefined) {
      const compiled = implicitCompile(
        ce,
        ce.function('Function', [body, ...parameters]),
        'integrand-log'
      );
      alternative = compiled?.success
        ? (compiled.run as (...args: A) => unknown)
        : null;
    }
    if (alternative === null) return v;
    const w = alternative(...args);
    if (typeof w !== 'number') return v;
    return Number.isFinite(w) || (Number.isNaN(v) && !Number.isNaN(w)) ? w : v;
  };
}

/** The value of a definite integral with a proven pole strictly inside its
 * bounds: `+∞`/`−∞` when the integrand keeps one sign across every pole,
 * `NaN` when it changes sign (no value, not even an infinite one). */
function poleVerdictValue(
  ce: ComputeEngine,
  pole: { sign: string }
): Expression {
  return pole.sign === 'positive'
    ? ce.PositiveInfinity
    : pole.sign === 'negative'
      ? ce.NegativeInfinity
      : ce.NaN;
}

/**
 * The condition under which the closed form that the power rule gives for
 * `∫ c·(a·x + b)^e dx`, `c·(a·x + b)^(e + 1) / (a·(e + 1))`, is the
 * antiderivative: the symbolic exponent `e` is not `−1`. At `e = −1` the
 * antiderivative is `c·ln|a·x + b| / a` instead, and the closed form has no
 * value: `∫₁² t^(−n) dt` is `(2^(1 − n) − 1)/(1 − n)` for `n ≠ 1` and `ln 2`
 * at `n = 1`. A definite integral evaluated by the power rule carries the
 * condition as a guard, `(2^(1 − n) − 1)/(1 − n) {n ≠ 1}`, which is
 * discharged when the exponent is known not to be `−1` (`n` declared greater
 * than 2; see `conditionalValue`). The power may be written as a quotient
 * (`a / t^n`), and each term of a sum contributes its own guard. `undefined`
 * when the integrand has no term that is a constant times a power of a
 * linear base with a symbolic exponent (a number literal, an exponent that
 * depends on the variable, or a constant such as `π` give no guard), or
 * when a term has several factors that depend on the variable.
 */
function powerRuleParameterGuard(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string
): Expression | undefined {
  let e = integrand;
  while (isFunction(e, 'Block') && e.nops === 1) e = e.op1;
  // Each term of a sum is integrated by its own rule: the guards of the
  // terms are conjoined (`∫₁² (t^(−n) + t^(−m)) dt` needs `n ≠ 1` and
  // `m ≠ 1`).
  if (isFunction(e, 'Add')) {
    const guards: Expression[] = [];
    for (const term of e.ops) {
      const g = powerRuleParameterGuard(ce, term, variable);
      if (g !== undefined && !guards.some((h) => h.isSame(g))) guards.push(g);
    }
    if (guards.length === 0) return undefined;
    return guards.length === 1 ? guards[0] : ce.function('And', guards);
  }
  // `c / (a·x + b)^e` is the power with the exponent `−e`.
  if (isFunction(e, 'Divide') && !e.op1.has(variable)) {
    const d = e.op2;
    if (!isFunction(d, 'Power')) return undefined;
    return powerRuleParameterGuard(
      ce,
      ce.function('Power', [d.op1, ce.function('Negate', [d.op2])]),
      variable
    );
  }
  let power: Expression = e;
  if (isFunction(e, 'Multiply')) {
    const dependent = e.ops.filter((op) => op.has(variable));
    if (dependent.length !== 1) return undefined;
    power = dependent[0];
  }
  if (!isFunction(power, 'Power')) return undefined;
  const [base, exponent] = [power.op1, power.op2];
  if (
    isNumber(exponent) ||
    exponent.has(variable) ||
    exponent.unknowns.length === 0
  )
    return undefined;
  if (polynomialDegree(base, variable) !== 1) return undefined;
  // An exponent linear in its one unknown gives the guard on that unknown:
  // `n ≠ 1` for the exponent `−n`, not `−n ≠ −1`.
  const unknowns = exponent.unknowns;
  if (unknowns.length === 1) {
    const coeffs = getPolynomialCoefficients(exponent, unknowns[0]);
    if (coeffs !== null && coeffs.length === 2) {
      const [c0, c1] = coeffs;
      if (isNumber(c1) && c1.isNumberLiteral && !c1.isSame(0)) {
        const at = ce
          .function('Divide', [
            ce.function('Subtract', [ce.number(-1), c0]),
            c1,
          ])
          .evaluate();
        return ce.function('NotEqual', [ce.symbol(unknowns[0]), at]);
      }
    }
  }
  return ce.function('NotEqual', [exponent, ce.number(-1)]);
}

/**
 * Whether the numeric value of `e` has an imaginary part that is not a
 * rounding error: larger than 10⁻⁹ times the magnitude of the real part, or
 * than 10⁻⁹ when the real part is smaller than 1. An expression with no
 * numeric value gives `false`.
 *
 * The type `real` holds finite real numbers only, so an expression of that
 * type has no imaginary part. Its type is read first because it costs less
 * than its numeric approximation.
 */
function hasImaginaryPart(e: Expression): boolean {
  if (!isNumber(e) && isSubtype(e.type.type, 'real')) return false;
  const n = isNumber(e) ? e : e.N();
  if (!isNumber(n)) return false;
  const { re, im } = n;
  return (
    Number.isFinite(im) &&
    Math.abs(im) > 1e-9 * Math.max(1, Number.isFinite(re) ? Math.abs(re) : 1)
  );
}

/**
 * Whether `e` is a sum with a term that is not real while the sum itself is
 * real: `iπ/2 + artanh(2)`, where the imaginary parts cancel.
 */
function hasNonRealTerms(e: Expression): boolean {
  return (
    isFunction(e, 'Add') &&
    isNumber(e.N()) &&
    !hasImaginaryPart(e) &&
    e.ops.some(hasImaginaryPart)
  );
}

/** Whether the numeric values of `a` and `b` agree to 10⁻⁹, relative. */
function sameNumericValue(a: Expression, b: Expression): boolean {
  const x = a.N();
  const y = b.N();
  if (!isNumber(x) || !isNumber(y)) return false;
  const d = Math.hypot(x.re - y.re, x.im - y.im);
  return Number.isFinite(d) && d <= 1e-9 * Math.max(1, Math.hypot(y.re, y.im));
}

/**
 * Whether `integrand` is proven real on the closed interval between the exact
 * bounds `lower` and `upper`. `continuousRange` encloses its values with exact
 * interval arithmetic, and declines each operation that could leave the
 * reals: `√u` or `ln u` where `u` can be negative, a denominator that can be
 * 0. Without a proof (float or infinite bounds, an operator that
 * `continuousRange` does not know), the answer is `false`. A sampling of the
 * integrand is not a proof: `√x` is real at three sample points of `[−1, 3]`,
 * and `∫₋₁³ √x dx = 2√3 + (2/3)i` is a correct complex value.
 */
function provenRealOnInterval(
  integrand: Expression,
  variable: string,
  lower: Expression,
  upper: Expression
): boolean {
  if (!finiteConstant(lower) || !finiteConstant(upper)) return false;
  const order = exactSign(
    integrand.engine.function('Subtract', [upper, lower])
  );
  if (order === undefined) return false;
  const [lo, hi] = order < 0 ? [upper, lower] : [lower, upper];
  return continuousRange(integrand, variable, lo, hi) !== undefined;
}

/**
 * The integration variables and bounds of the `Limits` of `limits` that have
 * both bounds: the enclosing integrals of an inner integral of an iterated
 * integral, for `symbolicPoleMayBeInside`.
 */
function outerRanges(
  limits: ReadonlyArray<Expression>
): { name: string; lower: Expression; upper: Expression }[] {
  const ranges: { name: string; lower: Expression; upper: Expression }[] = [];
  for (const l of limits) {
    if (!isFunction(l, 'Limits')) continue;
    const name = sym(l.op1);
    if (!name || name === 'Nothing') continue;
    if (sym(l.op2) === 'Nothing' || sym(l.op3) === 'Nothing') continue;
    ranges.push({ name, lower: l.op2, upper: l.op3 });
  }
  return ranges;
}

/** An integration variable and its bounds. */
type IntegrationRange = { name: string; lower: Expression; upper: Expression };

/**
 * The ranges of the integrals whose evaluation is running and encloses the
 * one being evaluated. An iterated integral written as nested integrals
 * (`\int_5^{10}\int_3^4 (y-x)^{-2}\,dx\,dy` on the parse route) is an
 * `Integrate` whose integrand holds another `Integrate`. The outer integral
 * evaluates the inner one first (see `evaluateInnerIntegrals`), and the
 * inner one must know the range of `y` to prove that its pole `x = y` is
 * outside `[3, 4]` (see `symbolicPoleMayBeInside`). Set by
 * `withEnclosingRanges` for the duration of the inner evaluation.
 *
 * The ranges belong to the evaluation of one engine: they are kept per
 * engine, so that an integral evaluated by another engine while an integral
 * runs (a host callback, for example) does not read them.
 */
const enclosingRangesOf = new WeakMap<
  ComputeEngine,
  ReadonlyArray<IntegrationRange>
>();

/** The ranges of the integrals that enclose the one that `ce` evaluates
 * (see `enclosingRangesOf`). */
function enclosingRanges(ce: ComputeEngine): ReadonlyArray<IntegrationRange> {
  return enclosingRangesOf.get(ce) ?? [];
}

/** `fn()`, with the enclosing ranges of `ce` set to `ranges` while it runs. */
function withEnclosingRanges<T>(
  ce: ComputeEngine,
  ranges: ReadonlyArray<IntegrationRange>,
  fn: () => T
): T {
  const saved = enclosingRangesOf.get(ce);
  enclosingRangesOf.set(ce, ranges);
  try {
    return fn();
  } finally {
    if (saved === undefined) enclosingRangesOf.delete(ce);
    else enclosingRangesOf.set(ce, saved);
  }
}

/**
 * The value of `∫ body d(variable)` over a numeric interval with orientation
 * `orientation` (the sign of `upper − lower`) when `body` does not depend on
 * `variable` and its numeric value is an infinity: that infinity for `+1`,
 * its negation for `−1`. `undefined` in every other case — a body that
 * depends on the variable, a finite or non-numeric value, an impure body
 * (evaluating it here would run its effects once more than the quadrature
 * does), or a zero-length interval (decided by the caller).
 */
function infiniteConstantIntegral(
  ce: ComputeEngine,
  body: Expression,
  variable: string,
  orientation: number
): Expression | undefined {
  if (orientation !== 1 && orientation !== -1) return undefined;
  if (body.has(variable) || !body.isPure) return undefined;
  const value = body.N();
  if (!isNumber(value) || value.isInfinity !== true) return undefined;
  return orientation === 1 ? value : value.neg();
}

/**
 * `body` with each symbol that has an assigned value replaced by that value,
 * except the symbols named in `variables` (the integration variables).
 *
 * The interior-pole check (`interiorPoleVerdict`) only locates the poles of a
 * denominator whose single free symbol is the integration variable, so with
 * `q := 1` it could not see the pole of `(y − q)⁻²` at `y = 1`. The compiled
 * integrand reads the value of `q`, so the quadrature integrates the function
 * with the pole: the check must examine the same function. This is a numeric
 * evaluation, so reading the assigned values is correct here. A symbol with
 * no value, and a constant whose value `N()` reads (`Pi`, `ExponentialE`),
 * are left as they are.
 *
 * The exact route hides the values of the coefficients, so that the closed
 * form keeps their names (`withSymbolicIntegrand()`). `N()` then has no value
 * for a constant of the program, and the pole of `(x − c)⁻²` with
 * `const c = 7/2` was not found. The value of a constant does not change, so
 * a hidden constant is replaced by its value, and the check gives the answer
 * for the integrand written with the number. A variable with a hidden value
 * stays a symbol.
 *
 * A symbol of a value that has the name of an integration variable is another
 * variable (`apartFromVariables()`). The argument of a parameter is different:
 * it is a part of the formula, and its symbols can be the integration variable
 * (`docs/SCOPING-MODEL.md`, "The arguments of a call"). So is the value of a
 * name that is the whole integrand.
 *
 * With `onlyCaptured`, only the names whose value reads such a symbol are
 * replaced.
 */
function withAssignedValues(
  ce: ComputeEngine,
  body: Expression,
  variables: readonly string[],
  onlyCaptured = false
): Expression {
  const values: Record<string, Expression> = {};
  let found = false;
  const isWholeFormula = singleNameOf(body) !== undefined;
  const apart = apartFromVariables(ce, body, variables);
  for (const name of body.symbols) {
    if (variables.includes(name)) continue;
    const def = ce.lookupDefinition(name);
    if (!isValueDef(def)) continue;
    const isConstant = def.value.isConstant === true;
    const holdsFormula =
      isWholeFormula || isFunctionLiteralParameter(def.value);
    if (!holdsFormula && !def.value._hasValueProvider) {
      const stored = isConstant ? def.value.storedValue : def.value.value;
      const separate = stored && apart(stored);
      if (separate !== stored) {
        if (separate === undefined) continue;
        values[name] = separate;
        found = true;
        continue;
      }
    }
    if (onlyCaptured) continue;
    // The samples of the checks read the value of a constant that is visible.
    if (isConstant && !valueIsHidden(def.value)) continue;
    let value = isConstant ? def.value.storedValue : def.value.value;
    if (value === undefined || value === null) continue;
    if (isConstant) {
      // The value of a constant can read another hidden constant, in the
      // scope of its declaration: it is evaluated with the coefficients
      // visible. A value with an effect (a stored `Random()`) is not read:
      // the check would run the effect at each sample.
      const stored = value;
      value = inFormulaCaller(() =>
        isTransitivelyPure(stored) ? stored.evaluate() : undefined
      );
      if (value === undefined) continue;
    }
    if (!holdsFormula) {
      value = apart(value);
      if (value === undefined) continue;
    }
    values[name] = value;
    found = true;
  }
  return found ? body.subs(values) : body;
}

/** The names of the symbols of `e`, and those that their values read. */
function namesReadThroughValues(ce: ComputeEngine, e: Expression): Set<string> {
  const names = new Set<string>();
  const pending = [...e.symbols];
  while (pending.length > 0) {
    const name = pending.pop()!;
    if (names.has(name)) continue;
    names.add(name);
    const def = ce.lookupDefinition(name);
    if (!isValueDef(def) || def.value._hasValueProvider) continue;
    pending.push(...(def.value.storedValue?.symbols ?? []));
  }
  return names;
}

/**
 * The function that takes the value of a name of the integrand `body` and
 * gives this value with no symbol that has the name of an integration
 * variable: one of `variables`, or the variable of an enclosing integral. Such
 * a symbol is the variable of the program: with `const c = x + 1`, the `c` of
 * `∫₀³ (x − c)⁻² dx` is not `x + 1` in the variable of the integral, where the
 * integrand would be 1.
 *
 * The symbol is replaced by the value of the variable of the program, and by
 * a symbol with another name when that variable has no value. The other symbol
 * has the declared type of the variable, and the known facts about it. The
 * constant itself cannot stay in the integrand: it is not an unknown
 * (`unknowns`), and the checks for a pole would read it as a known number. A
 * value that reads itself (`c = d + x`, `d = c + 1`) is not known: it is
 * replaced by one symbol.
 *
 * The function gives `undefined` for a value with an effect that reads such a
 * variable: the checks would run the effect at each sample.
 */
function apartFromVariables(
  ce: ComputeEngine,
  body: Expression,
  variables: readonly string[]
): (value: Expression) => Expression | undefined {
  const names = new Set([
    ...variables,
    ...enclosingRanges(ce).map((r) => r.name),
  ]);
  const renamed = new Map<string, Expression>();
  let used: Set<string> | undefined;

  // The definition of the variable of the program that the occurrence `s`
  // reads, `null` when it has none, or `undefined` when `s` does not have the
  // name of an integration variable, or is that variable.
  const programDefinition = (s: Expression & { symbol: string }) => {
    const own = s.valueDefinition;
    const bound = ce.lookupDefinition(s.symbol);
    const binder =
      isValueDef(bound) && isBinderVariable(bound.value)
        ? bound.value
        : undefined;
    if (!names.has(s.symbol) && binder === undefined) return undefined;
    if (binder !== undefined && sameBindingDef(binder, own)) return undefined;
    const def = valueDefinitionOfOccurrence(s);
    return def === undefined || isBinderVariable(def) ? null : def;
  };

  const freshName = (name: string): string => {
    // Only the checks for a pole read this name: it is not in their answer.
    used ??= namesReadThroughValues(ce, body);
    for (const variable of names) used.add(variable);
    let other = freshSymbolName(`ProgramVariable_${name}`, used);
    while (ce.lookupDefinition(other) !== undefined) {
      used.add(other);
      other = freshSymbolName(`ProgramVariable_${name}`, used);
    }
    used.add(other);
    return other;
  };

  const otherSymbol = (
    name: string,
    def: NonNullable<Expression['valueDefinition']> | null
  ): Expression => {
    const known = renamed.get(name);
    if (known !== undefined) return known;
    const other = freshName(name);
    let symbol: Expression | undefined;
    const type = def?._typeWithFacts(def.declaredType, true);
    // An inferred type that is not real says nothing about the variable, as
    // for any other symbol of the integrand (`isUntypedFree()`).
    if (type && (!def!.inferredType || type.matches('real'))) {
      ce.pushScope();
      try {
        ce.declare(other, { type: type.type });
        symbol = ce._bindingSymbol(other, ce.context.lexicalScope);
      } finally {
        ce.popScope();
      }
    }
    symbol ??= ce.symbol(other);
    renamed.set(name, symbol);
    return symbol;
  };

  // How `value` reads a variable of the program that has the name of an
  // integration variable: `direct` when it holds the symbol, `through` when it
  // holds a name whose value reads the variable, as `d + 1` does with
  // `d = x + 1`. The definitions of these variables are added to `visible`.
  // `cyclic` when a name of `value` reads itself. The walk keeps its own stack,
  // because each name of a long program can read the name before it.
  const captures = (value: Expression, visible: Set<object>) => {
    type Definition = NonNullable<Expression['valueDefinition']>;
    const result = { direct: false, through: false, cyclic: false };
    // The definitions that the symbols of `e` read.
    const definitionsIn = (
      e: Expression,
      found: 'direct' | 'through'
    ): Definition[] => {
      const defs: Definition[] = [];
      rewriteWithBinders(e, (s, shadowed) => {
        if (shadowed?.has(s.symbol)) return s;
        const program = programDefinition(s);
        if (program !== undefined) {
          result[found] = true;
          if (program !== null) visible.add(program);
        }
        const def = program ?? valueDefinitionOfOccurrence(s);
        if (
          def !== undefined &&
          !def._hasValueProvider &&
          !isFunctionLiteralParameter(def) &&
          !isBinderVariable(def)
        )
          defs.push(def);
        return s;
      });
      return defs;
    };
    // The definitions whose value was read, `true` while the names of the value
    // are being followed.
    const seen = new Map<Definition, boolean>();
    const stack: { def?: Definition; next: Definition[] }[] = [
      { next: definitionsIn(value, 'direct') },
    ];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const def = top.next.pop();
      if (def === undefined) {
        if (top.def !== undefined) seen.set(top.def, false);
        stack.pop();
      } else if (seen.get(def) === true) result.cyclic = true;
      else if (!seen.has(def)) {
        const stored = def.storedValue;
        seen.set(def, true);
        stack.push({
          def,
          next: stored === undefined ? [] : definitionsIn(stored, 'through'),
        });
      }
    }
    return result;
  };

  return (value) => {
    const visible = new Set<object>();
    // Each evaluation can put in the value of one more name.
    for (;;) {
      const count = visible.size;
      const { direct, through, cyclic } = captures(value, visible);
      if (!direct && !through) return value;
      if (cyclic) return ce.symbol(freshName('cycle'));
      if (!through && visible.size === count) break;
      if (!isTransitivelyPure(value)) return undefined;
      const formula = value;
      value = withVisibleValues(visible, () =>
        ce._withValueShieldKey(() => inFormulaCaller(() => formula.evaluate()))
      );
      // A name that the program holds (`HoldValues`) stays in the formula.
      if (through && value.isSame(formula)) break;
    }
    return rewriteWithBinders(value, (s, shadowed) => {
      if (shadowed?.has(s.symbol)) return s;
      const def = programDefinition(s);
      return def === undefined ? s : otherSymbol(s.symbol, def);
    });
  };
}

/**
 * `e` written as `factor · rest`, where `factor` does not depend on
 * `variable` and `rest` has no free symbol other than `variable`:
 * `1/(a·t)` is `(1/a) · (1/t)`. `undefined` when `e` cannot be written so
 * by splitting products, quotients, negations and integer powers
 * (`1/(t + a)` cannot).
 */
function splitConstantFactor(
  ce: ComputeEngine,
  e: Expression,
  variable: string
): { factor: Expression; rest: Expression } | undefined {
  if (!e.has(variable)) return { factor: e, rest: ce.One };
  if (e.unknowns.every((name) => name === variable))
    return { factor: ce.One, rest: e };
  if (!isFunction(e)) return undefined;
  if (e.operator === 'Multiply') {
    const factors: Expression[] = [];
    const rests: Expression[] = [];
    for (const op of e.ops) {
      const s = splitConstantFactor(ce, op, variable);
      if (s === undefined) return undefined;
      factors.push(s.factor);
      rests.push(s.rest);
    }
    return {
      factor: ce.function('Multiply', factors),
      rest: ce.function('Multiply', rests),
    };
  }
  if (e.operator === 'Divide') {
    const n = splitConstantFactor(ce, e.op1, variable);
    const d = splitConstantFactor(ce, e.op2, variable);
    if (n === undefined || d === undefined) return undefined;
    return {
      factor: ce.function('Divide', [n.factor, d.factor]),
      rest: ce.function('Divide', [n.rest, d.rest]),
    };
  }
  if (e.operator === 'Negate') {
    const s = splitConstantFactor(ce, e.op1, variable);
    if (s === undefined) return undefined;
    return { factor: ce.function('Negate', [s.factor]), rest: s.rest };
  }
  if (e.operator === 'Power') {
    // Only an integer exponent distributes over a product for every value
    // of the factors: `(a·t)^(1/2)` is not `a^(1/2)·t^(1/2)` for `a, t < 0`.
    const k = e.op2;
    if (!isNumber(k) || !k.isNumberLiteral || !Number.isInteger(k.re))
      return undefined;
    const s = splitConstantFactor(ce, e.op1, variable);
    if (s === undefined) return undefined;
    return {
      factor: ce.function('Power', [s.factor, k]),
      rest: ce.function('Power', [s.rest, k]),
    };
  }
  return undefined;
}

/**
 * Whether `factor` is not zero for any value of its free symbols at which it
 * is defined: a nonzero number, a quotient whose numerator is never zero, a
 * product of such factors, a negative power (`1/a` is never zero), or a
 * value whose sign is decided.
 */
function neverZero(factor: Expression): boolean {
  if (isNumber(factor)) return factor.isNaN !== true && !factor.isSame(0);
  if (isFunction(factor)) {
    if (factor.operator === 'Divide' || factor.operator === 'Negate')
      return neverZero(factor.op1);
    if (factor.operator === 'Multiply') return factor.ops.every(neverZero);
    // `eᶻ` is never zero for a finite `z`. An exponent that is not proven
    // infinite (a symbol with no value) counts as finite.
    if (factor.operator === 'Exp')
      return factor.op1.isFinite !== false && factor.op1.isNaN !== true;
    if (factor.operator === 'Power') {
      const k = factor.op2;
      if (isLibraryConstant(factor.op1, 'ExponentialE'))
        return k.isFinite !== false && k.isNaN !== true;
      if (isNumber(k) && k.isNumberLiteral && k.re < 0) return true;
      if (isNumber(k) && k.isNumberLiteral && k.re > 0)
        return neverZero(factor.op1);
    }
  }
  const s = decidedSign(factor);
  return s === 1 || s === -1;
}

/**
 * The interior-pole verdict (see `interiorPoleVerdict`) of an integrand that
 * has a free symbol other than `variable` only in a constant factor:
 * `1/(a·t)` over `[−1, 1]`. `interiorPoleVerdict` locates the pole of such
 * an integrand at `t = 0`, but cannot confirm it, because its samples of the
 * integrand are not numbers while `a` is free. Here the integrand is split
 * into `factor · rest` (`(1/a) · (1/t)`) and the check runs on `rest`.
 *
 * - When `rest` changes sign across a pole (`mixed`), the integral has no
 *   value for every value of the free symbols at which `factor` is not zero.
 *   Where `factor` is undefined (`1/a` at `a = 0`), the integrand is
 *   undefined everywhere and the integral has no value either. So the
 *   verdict is `mixed` when `factor` is never zero (see `neverZero`), and
 *   `unknown` otherwise: `∫₋₁¹ a/t dt` is `0` for `a = 0`.
 * - When `rest` keeps one sign (`1/(a·t²)`), the sign of the integral is
 *   that sign times the sign of `factor`: the verdict is `positive` or
 *   `negative` when the sign of `factor` is decided (`a` declared positive),
 *   and `unknown` otherwise.
 *
 * An `unknown` verdict keeps the integral unevaluated. `undefined` when the
 * integrand cannot be split, has no free symbol other than `variable`, or
 * `rest` has no proven pole.
 */
function constantFactorPoleVerdict(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string,
  lower: Expression,
  upper: Expression
): PoleVerdict | undefined {
  if (integrand.unknowns.every((name) => name === variable)) return undefined;
  const split = splitConstantFactor(ce, integrand, variable);
  if (split === undefined) return undefined;
  const verdict = interiorPoleVerdict(split.rest, variable, lower, upper, ce);
  if (verdict === undefined) return undefined;
  if (verdict.sign === 'mixed')
    return neverZero(split.factor) ? verdict : { sign: 'unknown' };
  if (verdict.sign === 'positive' || verdict.sign === 'negative') {
    const s = decidedSign(split.factor);
    if (s === 1) return verdict;
    if (s === -1)
      return { sign: verdict.sign === 'positive' ? 'negative' : 'positive' };
  }
  return { sign: 'unknown' };
}

/**
 * The integral over `[lower, upper]` of `integrand`, a lifted integrand that
 * does not depend on the variable of the limit: a limit that names no
 * variable, for an integrand with no parameter for it
 * (`implicitIntegrationVariable`). The value is `c·(upper − lower)`, where
 * `c` is the value of the integrand, with `evaluate()` or, when `numeric` is
 * true, `N()`. A function literal with no parameter whose body is a block of
 * several statements is not lifted (`liftIntegrand`): it is applied to no
 * arguments, so that its block runs as a call does.
 *
 * - Equal bounds (`isSame`, also `+∞` and `+∞`) give `0`, before the
 *   integrand is read: `∞ − ∞` and `∞·0` have no value.
 * - An integrand whose VALUE is exactly `0` gives `0`, also over an infinite
 *   interval. With `c := 0`, `\int_0^\infty c` is `0`, as compiled code
 *   gives. The test is exact: `10^{-12}` over `[0, ∞)` is `+∞`.
 * - A `NaN` product (a bound with the value `NaN`) gives `undefined`: the
 *   integral stays unevaluated, as with a named variable.
 * - A function literal that still has parameters gives `undefined`.
 */
function constantIntegral(
  ce: ComputeEngine,
  integrand: Expression,
  lower: Expression,
  upper: Expression,
  numeric: boolean
): Expression | undefined {
  if (lower.isSame(upper)) return ce.Zero;
  let body: Expression | undefined = integrand;
  if (isFunction(integrand, 'Function')) {
    if (integrand.nops > 1) return undefined;
    body = applicable(integrand)([]);
    if (body === undefined) return undefined;
  }
  const value = numeric ? body.N() : body.evaluate();
  if (isNumber(value) && value.isSame(0)) return ce.Zero;
  const result = ce
    .function('Multiply', [value, ce.function('Subtract', [upper, lower])])
    .evaluate({ numericApproximation: numeric });
  return result.isNaN === true ? undefined : result;
}

/**
 * The name of the variable of the integrand `f(t)` that `NIntegrate` builds
 * for a function given by its name (`NIntegrate(Tan, 0, 3)`). The name is
 * unlikely to occur in the body of a user function: the interior-pole check
 * finds the integration variable by its name, so a body symbol with the same
 * name would be taken for it.
 */
const NINTEGRATE_VARIABLE = 'NIntegrateVariable';

/**
 * The literal `t ↦ f(t)` for a function given by its name (`Sin`), for
 * `NIntegrate` and `ND`; `undefined` when `f` is not a symbol. Compiled
 * alone, the symbol compiles to a function that RETURNS the function, so
 * every sample would read `NaN`.
 */
function functionLiteralOfName(
  ce: ComputeEngine,
  f: Expression
): Expression | undefined {
  const name = sym(f);
  if (!name) return undefined;
  return ce.expr([
    'Function',
    [name, NINTEGRATE_VARIABLE],
    NINTEGRATE_VARIABLE,
  ]);
}

/**
 * The constant literal `t ↦ c` for the integrand `c` of `NIntegrate`, when
 * `c` is a symbol whose value is a number (`c := 5`, `Pi`); otherwise
 * `undefined`. Such a symbol holds no formula (`loneSymbolFormula()`), so it
 * is the body of a constant function, as for `ND` and `NLimit`:
 * `NIntegrate(c, 0, 2)` is 10. Without the literal, `functionLiteralOfName()`
 * reads `c` as the name of a function, and every sample of `c(t)` is `NaN`.
 * The literal reads the value of `c` at each sample, not at boxing.
 */
function constantLiteralOfNumberSymbol(
  ce: ComputeEngine,
  f: Expression
): Expression | undefined {
  if (!isSymbol(f)) return undefined;
  const def = ce.lookupDefinition(f.symbol);
  if (!isValueDef(def)) return undefined;
  const value = def.value.value;
  if (value === undefined || !value.type.matches('number')) return undefined;
  return ce.expr(['Function', { sym: f.symbol }, NINTEGRATE_VARIABLE]);
}

/**
 * The function literal `(p_1, …, p_n) ↦ body`, where the parameter named
 * `params[i]` replaces each occurrence of the symbol named `holes[i]` in
 * `body`, typed `types[i]` when `types` has that entry. Returns `undefined`
 * when a parameter cannot be made.
 *
 * The parameter symbols are declared in a scope that is discarded before the
 * literal is made. The literal then binds its parameters in the scope of its
 * own body (`bindParameterOperands`, `function-utils.ts`). A parameter made
 * with `ce.symbol()` is declared in the caller's scope instead, with the type
 * that the body infers for it, and that type then applies to every later use
 * of the same name in the caller's scope.
 */
function functionLiteralOverHoles(
  ce: ComputeEngine,
  body: Expression,
  holes: ReadonlyArray<string>,
  params: ReadonlyArray<string>,
  types?: ReadonlyArray<Expression | undefined>
): Expression | undefined {
  const symbols: Expression[] = [];
  let lifted: Expression;
  ce.pushScope();
  try {
    for (const name of params) {
      ce.declare(name, 'unknown');
      const param = ce._bindingSymbol(name, ce.context.lexicalScope);
      if (param === undefined) return undefined;
      symbols.push(param);
    }
    const subs: Record<string, Expression> = {};
    holes.forEach((hole, i) => {
      subs[hole] = symbols[i];
    });
    // A hole can be the operator of a call (`_2(_)` for the parameter `f` of
    // `(a, f) ↦ f(a)·h(a)`), and `subs()` replaces symbols only.
    lifted = substituteParameters(ce, body, subs);
  } finally {
    ce.popScope();
  }
  // `ce.function()` (not `_fn`): the canonical handler wraps the body in the
  // scoped Block that `makeLambda` requires.
  return ce.function('Function', [
    lifted,
    ...symbols.map((symbol, i) =>
      types?.[i] ? ce._fn('Typed', [symbol, types[i]]) : symbol
    ),
  ]);
}

/**
 * The names of the holes that stand for `count` parameters of a function
 * literal in `literalBodyOverHoles()`. The first one is `_`, the variable in
 * which `derivative()` differentiates the body that it receives.
 */
function parameterHoles(count: number): string[] {
  return Array.from({ length: Math.max(count, 1) }, (_, i) =>
    i === 0 ? '_' : `_${i + 1}`
  );
}

/**
 * The derivative `body`, which is in terms of `holes`, as a function literal
 * with the parameters `params`, the parameters of the function that was
 * differentiated. A parameter keeps its name and its type, unless `body` holds
 * its name: that name is a free name of a called function
 * (`literalBodyOverHoles()`), which the parameter would bind, so the parameter
 * gets a new name. With `a := 3` and `h := x ↦ a·x`, the derivative of
 * `a ↦ h(a)` is `a_1 ↦ a`.
 */
function literalWithParameters(
  ce: ComputeEngine,
  body: Expression,
  holes: ReadonlyArray<string>,
  params: ReadonlyArray<Expression>
): Expression | undefined {
  const binders = collectBinderNames(body);
  const names: string[] = [];
  for (const param of params) {
    const base = functionLiteralParameterName(param);
    let name = base;
    for (
      let i = 1;
      body.has(name) || binders.has(name) || names.includes(name);
      i++
    )
      name = `${base}_${i}`;
    names.push(name);
  }
  return functionLiteralOverHoles(
    ce,
    body,
    holes,
    names,
    params.map((p) => (isFunction(p, 'Typed') ? p.op2 : undefined))
  );
}

/**
 * The interior-pole verdict of `NIntegrate(f, lower, upper)` (see
 * `interiorPoleVerdict`), or `undefined` when no pole was proven. With
 * `check` set to `endpointPoleVerdict`, the verdict for a pole AT a bound.
 *
 * - For a one-parameter `Function` literal, the check examines its body. The
 *   parameter is shielded, so that a global value of a symbol with the same
 *   name is not read.
 * - For a function given by its name (`Tan`, or a user function `g`), the
 *   check examines the call `f(t)`, where `t` is a real variable declared in a
 *   scope of its own. The variable is made with `_bindingSymbol()`, never
 *   `ce.symbol()`, which can return a library constant. When the call itself
 *   gives no verdict, its evaluated form is examined: evaluating the call of
 *   a user function `g := x ↦ 1/x²` gives `t⁻²`, whose denominator the check
 *   can read.
 *   A function that is not pure is not probed (no verdict).
 *
 * In both cases the values of the other assigned symbols are substituted
 * first (see `withAssignedValues`).
 */
function nIntegratePoleVerdict(
  ce: ComputeEngine,
  f: Expression,
  lower: number,
  upper: number,
  check: typeof interiorPoleVerdict = interiorPoleVerdict
): PoleVerdict | undefined {
  if (isFunction(f, 'Function')) {
    if (f.nops !== 2) return undefined;
    const variable = sym(f.op2);
    if (!variable) return undefined;
    return withValueShield(ce, [variable], () =>
      check(
        withAssignedValues(ce, f.op1, [variable]),
        variable,
        lower,
        upper,
        ce
      )
    );
  }

  const name = sym(f);
  if (!name) return undefined;
  const variable = NINTEGRATE_VARIABLE;
  ce.pushScope();
  try {
    ce.declare(variable, 'real');
    const t = ce._bindingSymbol(variable, ce.context.lexicalScope);
    if (!t) return undefined;
    const call = ce.function(name, [t]);
    // The check samples the call, and its evaluation below runs the handler
    // with the symbolic argument `t`. For a function that is not pure (a
    // handler that reads a random value or has an effect), each such run is
    // an extra call that the quadrature does not make, and that can change
    // the values of the later samples. No pole is probed.
    if (call.isPure !== true) return undefined;
    const verdict = check(
      withAssignedValues(ce, call, [variable]),
      variable,
      lower,
      upper,
      ce
    );
    if (verdict !== undefined) return verdict;
    let evaluated: Expression;
    try {
      evaluated = call.evaluate();
    } catch {
      return undefined;
    }
    if (evaluated.isSame(call)) return undefined;
    return check(
      withAssignedValues(ce, evaluated, [variable]),
      variable,
      lower,
      upper,
      ce
    );
  } finally {
    ce.popScope();
  }
}

/**
 * The samples of an integrand that the interpreter evaluates (`app`, from
 * `applicable()`). A sample is evaluated exactly, as the integrand is
 * written. When that gives a compound expression that is not an error (an
 * integral in the body of a function that the integrand calls has no closed
 * form, and stays an `Integrate` expression), its numeric value is taken
 * (`.N()`), which computes such an integral by quadrature. The integrand is
 * not applied again, so an effect in it runs once for the sample. From then
 * on each sample is applied once with a numeric request: its exact
 * evaluation would try the same closed forms again. A sample that is a
 * number, a symbol (`Nothing`, `Missing`) or an error is returned as it is.
 *
 * Only a transitively pure integrand (`pure`) takes the numeric value: the
 * `.N()` of a sample can call a function of the integrand again (a handler
 * that answers only a numeric request leaves its call in the exact
 * sample), and an effect would then run twice at that point. The samples
 * of an impure integrand are its exact values.
 */
function interpretedSampler(
  ce: ComputeEngine,
  app: ReturnType<typeof applicable>,
  pure: boolean
): (xs: ReadonlyArray<number>) => Expression | undefined {
  let numericFirst = false;
  return (xs) => {
    const args = xs.map((x) => ce.number(x));
    if (numericFirst) return app(args, { numericApproximation: true });
    const exact = app(args);
    if (
      !pure ||
      exact === undefined ||
      !isFunction(exact) ||
      exact.operator === 'Error'
    )
      return exact;
    numericFirst = true;
    return exact.N();
  };
}

/**
 * The integrand `fn` as the two parts (real, imaginary) that the quadrature
 * integrates (`numericIntegrandParts`), and whether it compiled. An integrand
 * that does not compile is evaluated by the interpreter. `shield` runs the
 * compilation and the construction of the log-space fallback
 * (`withLogSpaceFallback`): the `Integrate` route hides there the values of
 * the symbols that have the name of an integration variable
 * (`withValueShield`).
 */
function integrandPartsOf(
  ce: ComputeEngine,
  fn: Expression,
  shield: <T>(run: () => T) => T
): { integrand: IntegrandParts; compiled: boolean } {
  const compiled = shield(() => implicitCompile(ce, fn, 'integrand'));
  const raw: (x: number) => unknown = compiled?.success
    ? shield(() =>
        withLogSpaceFallback(ce, fn, compiled.run as (x: number) => unknown)
      )
    : (
        (sample) => (x: number) =>
          sample([x])
      )(interpretedSampler(ce, applicable(fn), isTransitivelyPure(fn)));
  return {
    integrand: numericIntegrandParts((x) => integerSafeSample(raw, x)),
    compiled: compiled?.success === true,
  };
}

/** One part (real or imaginary) of the integrand on the two halves of the
 * interval (see `endpointHalves`). */
type EndpointHalvesPart = {
  /** Half the length of the interval, `|U − L|/2`. */
  width: number;
  /** The sign of `U − L`. */
  sign: 1 | -1;
  /** `u ↦ f(L + sign·u)` and `u ↦ f(U − sign·u)`, for `u` in `[0, width]`. */
  lower: (u: number) => number;
  upper: (u: number) => number;
  /** Whether both halves compiled. */
  compiled: boolean;
};

/**
 * Rewrite the sums of `expr` so that the constant terms of a sum are added
 * together: a sum that is an operand of a sum, the negation of a sum and the
 * product of a number literal and a sum are expanded into the terms of the
 * sum that holds them. After the substitution `t = 1 − u`, the factor
 * `1 − t` of an integrand is `1 − (1 − u)`, which the canonical form keeps
 * (it does not distribute a `Negate` over a sum), and which is computed in
 * doubles as `1 − fl(1 − u)`: `0` for `u < 2⁻⁵⁴`. Rewritten, it is `u`.
 * Only sums are changed: the power `(1 − u)²` stays a power, so that no
 * polynomial is expanded. The caller passes an expression without a binder
 * (see `endpointHalves`), so that every operator can be built again with
 * its new operands.
 */
function distributeSums(ce: ComputeEngine, expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  const ops = expr.ops.map((x) => distributeSums(ce, x));
  const changed = ops.some((x, i) => x !== expr.ops[i]);
  const op = expr.operator;
  if (op === 'Negate' && ops.length === 1 && isFunction(ops[0], 'Add'))
    return ce.function(
      'Add',
      ops[0].ops.map((x) => x.neg())
    );
  if (op === 'Add') {
    let expanded = false;
    const terms = ops.flatMap((x): ReadonlyArray<Expression> => {
      if (isFunction(x, 'Add')) {
        expanded = true;
        return x.ops;
      }
      if (
        isFunction(x, 'Multiply') &&
        x.nops === 2 &&
        isNumber(x.op1) &&
        isFunction(x.op2, 'Add')
      ) {
        expanded = true;
        // `ce.function('Multiply', …)`, not `.mul()`, which can expand a
        // term that is itself a product of sums.
        const c = x.op1;
        return x.op2.ops.map((y) => ce.function('Multiply', [c, y]));
      }
      return [x];
    });
    if (expanded) return ce.function('Add', terms);
  }
  if (!changed) return expr;
  // A call keeps the binding of its callee: in a scope that declares
  // another `g`, the call `g(1 − t)` of the integrand still calls its own `g`
  // (`withCallableBinding`).
  return withCallableBinding(expr, () => ce.function(op, ops));
}

/** True when `expr` or one of its subexpressions binds a variable (a sum, an
 * integral, a function literal, a block). */
function holdsBinder(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  return boundVariableNames(expr).length > 0 || expr.ops.some(holdsBinder);
}

/**
 * The integrand on the two halves of a finite interval `[L, U]`, each
 * written in the distance `u` to its bound: `f(L + s·u)` and `f(U − s·u)`
 * for `u` in `[0, |U − L|/2]`, with `s` the sign of `U − L`, so that
 * `∫_L^U f = s·(∫_0^w f(L + s·u) du + ∫_0^w f(U − s·u) du)`.
 *
 * A bound that is not `0` is a double, and the doubles next to it are about
 * `2⁻⁵²·|bound|` apart, so the adaptive quadrature can bisect the panel at
 * that bound only about 50 times. For a slowly integrable singularity at the
 * bound, a large part of the integral is closer to the bound than that, and
 * the model of the part that is not sampled (`shellTail`,
 * `numerics/endpoint-quadrature.ts`) needs more shells: the result has an
 * error wider than its value (`∫_{1/2}^1 dt/((1 − t)(−ln(1 − t))^1.1)` gave
 * `3 ± 36`, for 10.3733). Next to `u = 0` the doubles go down to `2⁻¹⁰⁷⁴`.
 * A change of variable inside the quadrature does not help: the integrand
 * computes `1 − t` from a double `t`. The substitution is made in the
 * expression, before it is compiled, and the sums are rewritten
 * (`distributeSums`) so that `1 − t` is computed as `u`.
 *
 * The integrand is built and compiled only when `halves` is called, which
 * `integrateRealPart` does only for a singular corner that it could not
 * resolve. It is `undefined` when the interval is not finite, when `fn` is
 * not a function literal of one parameter, when it is not transitively pure
 * (an effect would run again for each new sample) or when its body binds a
 * variable (the substitution would have to follow the scopes), and when a
 * half does not compile while `fn` did (an interpreted half would be slower
 * than the integrand it replaces).
 *
 * The bounds `lowerBound` and `upperBound` are used as they are when they
 * are number literals, so that `1 − (1 − u)` is `u` exactly; otherwise the
 * double values `lower` and `upper` are used.
 */
function endpointHalves(
  ce: ComputeEngine,
  fn: Expression,
  bounds: {
    lowerBound: Expression;
    upperBound: Expression;
    lower: number;
    upper: number;
  },
  original: { compiled: boolean },
  shield: <T>(run: () => T) => T
): (part: 're' | 'im') => EndpointHalvesPart | undefined {
  let built:
    | { lower: IntegrandParts; upper: IntegrandParts; compiled: boolean }
    | null
    | undefined;
  const build = () => {
    const { lower, upper } = bounds;
    if (!isFinite(lower) || !isFinite(upper) || lower === upper) return null;
    if (!isFunction(fn, 'Function') || fn.nops !== 2) return null;
    const variable = functionLiteralParameterName(fn.ops[1]);
    if (variable === undefined || variable === 'Nothing') return null;
    // The canonical body of a function literal is a `Block`, the scope of
    // the parameter, which binds its name: the binder test reads the
    // statement of a block of one statement.
    const body =
      isFunction(fn.op1, 'Block') && fn.op1.nops === 1 ? fn.op1.op1 : fn.op1;
    if (!isTransitivelyPure(fn) || holdsBinder(body)) return null;
    // The quadrature integrates over the real parts of the bounds, so a
    // complex literal is replaced by its real part, as any other bound.
    const exact = (b: Expression, x: number) =>
      isNumber(b) && b.im === 0 ? b : ce.number(x);
    const lo = exact(bounds.lowerBound, lower);
    const hi = exact(bounds.upperBound, upper);
    // The new variable is the parameter of the literal, with its binding.
    // `ce.symbol(variable)` would declare the name in the scope of the
    // caller (`NIntegrate` evaluates in that scope), or give another
    // expression (`i` is the imaginary unit).
    const u = fn.ops[1];
    if (!isSymbol(u) || u.symbol !== variable) return null;
    const s = upper > lower ? u : u.neg();
    const half = (at: Expression) => {
      const shifted = distributeSums(ce, body.subs({ [variable]: at }));
      return integrandPartsOf(
        ce,
        ce.expr(['Function', shifted, { sym: variable }]),
        shield
      );
    };
    const near = half(ce.function('Add', [lo, s]));
    const far = half(ce.function('Add', [hi, s.neg()]));
    const compiled = near.compiled && far.compiled;
    if (original.compiled && !compiled) return null;
    return { lower: near.integrand, upper: far.integrand, compiled };
  };
  return (part) => {
    if (built === undefined) built = build();
    if (built === null) return undefined;
    return {
      width: Math.abs(bounds.upper - bounds.lower) / 2,
      sign: bounds.upper > bounds.lower ? 1 : -1,
      lower: built.lower[part],
      upper: built.upper[part],
      compiled: built.compiled,
    };
  };
}

/**
 * The integral of one part of the integrand over the two halves of the
 * interval (`endpointHalves`), when it is better than a result with a
 * singular corner that was not resolved: `divergent` when a half diverges
 * (with shells of one sign), or the sum of the halves when each half
 * converged or was extrapolated. Otherwise `undefined`, and the caller keeps
 * its result. Each half has the panel budget of the first quadrature, so
 * that the half with the singular bound can bisect its corner deep enough
 * for the model of the part that is not sampled (`shellTail`,
 * `numerics/endpoint-quadrature.ts`): with half the budget, the error of
 * `∫_0^{1/4} du/(u·(−ln u)^1.1)` is two times larger. The half without a
 * singularity converges on few panels.
 */
function integrateEndpointHalves(
  ce: ComputeEngine,
  halves: EndpointHalvesPart
):
  | { estimate: number; error: number; divergent?: true; undecided?: true }
  | undefined {
  const options = {
    deadline: ce._deadlineFrame,
    singularEndpoints: true,
    ...(halves.compiled ? {} : { maxIntervals: INTERPRETED_QUADRATURE_PANELS }),
  };
  const parts = [halves.lower, halves.upper].map((g) =>
    adaptiveQuadrature(g, 0, halves.width, options)
  );
  if (parts.some((p) => p.nanRegion === true || p.oscillates === true))
    return undefined;
  // The halves are `undecided` when every divergent half is (see
  // `undecided` in `QuadratureResult`, `numerics/endpoint-quadrature.ts`).
  if (parts.some((p) => p.divergent))
    return parts.every((p) => !p.divergent || p.undecided === true)
      ? { estimate: NaN, error: NaN, divergent: true, undecided: true }
      : { estimate: NaN, error: NaN, divergent: true };
  if (
    parts.every(
      (p) =>
        (p.converged || p.extrapolated === true) &&
        Number.isFinite(p.estimate) &&
        Number.isFinite(p.error)
    )
  )
    return {
      estimate: halves.sign * (parts[0].estimate + parts[1].estimate),
      error: parts[0].error + parts[1].error,
    };
  return undefined;
}

/** One part (real or imaginary) of an integrand `P(t)·g(t)`, with `P` a sum
 * of cosines of linear arguments and `g` the envelope (see
 * `trigProductParts`). */
type TrigProductPart = {
  trig: TrigSum;
  envelope: (t: number) => number;
};

/**
 * The integrand as `P(t)·g(t)`, where `P` is a product of sums of sines and
 * cosines of linear arguments with real coefficients (`sin t·cos(√2·t)`,
 * `sin t·(2 + cos t)`, `sin²(t)`), written as a sum of cosines
 * (`multiplyTrigSums`), and `g` is the product of the other factors, the
 * envelope. `integrateRealPart` integrates each frequency of `P` on its own
 * (`integrateTrigProduct`) when the lobes of the integrand do not give its
 * integral: the lobes of an integrand with two frequencies whose ratio is not
 * rational have no period.
 *
 * The envelope is built and compiled only when the function is called. It is
 * `undefined` when `fn` is not a function literal of one parameter, when it
 * is not transitively pure or its body binds a variable, when its body has
 * no such factor, when a coefficient or a frequency is not a real number,
 * when `P` has more than 64 terms, and when the envelope does not compile
 * (each frequency evaluates it at each of its own points).
 */
function trigProductParts(
  ce: ComputeEngine,
  fn: Expression,
  shield: <T>(run: () => T) => T
): (part: 're' | 'im') => TrigProductPart | undefined {
  let built: { trig: TrigSum; envelope: IntegrandParts } | null | undefined;
  const build = () => {
    if (!isFunction(fn, 'Function') || fn.nops !== 2) return null;
    const variable = functionLiteralParameterName(fn.ops[1]);
    if (variable === undefined || variable === 'Nothing') return null;
    if (!isTransitivelyPure(fn)) return null;
    // The frequencies are read in radians; the compiled integrand follows
    // the angular unit.
    if (fn.engine.angularUnit !== 'rad') return null;
    const real = (x: Expression) => {
      const v = shield(() => x.N());
      return isNumber(v) && v.im === 0 && Number.isFinite(v.re)
        ? v.re
        : undefined;
    };
    const product = trigProductOf(
      ce,
      fn.op1,
      variable,
      real,
      real,
      (plan, values) => trigSumOfPlan(plan, values) !== null
    );
    if (product === null) return null;
    const trig = trigSumOfPlan(product.plan, product.parts);
    if (trig === null) return null;
    const parts = integrandPartsOf(
      ce,
      ce.expr(['Function', product.envelope, { sym: variable }]),
      shield
    );
    if (!parts.compiled) return null;
    return { trig, envelope: parts.integrand };
  };
  return (part) => {
    if (built === undefined) built = build();
    if (built === null) return undefined;
    return { trig: built.trig, envelope: built.envelope[part] };
  };
}

/**
 * The body of an integrand of the variable `variable` as `P(t)·g(t)` (see
 * `trigProductParts`): `P`, a product of sums of sines and cosines of linear
 * arguments, as a sum of cosines, and the envelope `g`, the product of the
 * other factors. A `Block` of one expression is read as that expression.
 * The frequencies are in radians.
 *
 * `P` is a plan (`TrigPlan`) whose coefficients, frequencies and phases are
 * the elements of `parts`, so that the compiled `Integrate` of JavaScript
 * (`compilation/ir/lower.ts`) can compute them when its code runs, and its
 * quadrature takes the same path as the interpreter's. `slot` reads a part
 * of the body that does not read `variable` (a coefficient, a frequency, a
 * phase or a divisor) as an element of `parts`, or gives `undefined`. `real`
 * reads an exponent as a real number, or gives `undefined`. `fits` tells
 * whether a product of the plan, of the `parts` read so far, has at most 64
 * terms: the interpreter, which knows the values, builds it
 * (`trigSumOfPlan`); the compiled code, which does not, counts the terms of
 * the plan (`trigPlanFits`). A factor whose product does not fit is a factor
 * of the envelope.
 *
 * `null` when the body binds a variable, when it has no such factor, when
 * `slot` gives `undefined` for a part of a factor, or when the product of
 * the factors does not fit.
 */
export function trigProductOf<T>(
  ce: ComputeEngine,
  block: Expression,
  variable: string,
  real: (x: Expression) => number | undefined,
  slot: (x: Expression) => T | undefined,
  fits: (plan: TrigPlan, parts: readonly T[]) => boolean
): { plan: TrigPlan; parts: T[]; envelope: Expression } | null {
  const body =
    isFunction(block, 'Block') && block.nops === 1 ? block.op1 : block;
  if (holdsBinder(body)) return null;
  const parts: T[] = [];
  const part = (x: Expression): number | undefined => {
    const v = slot(x);
    return v === undefined ? undefined : parts.push(v) - 1;
  };
  // `x` as the plan of a sum of cosines, or `null` when it is not a sum of
  // products of sines and cosines of linear arguments and real constants.
  const trigSum = (x: Expression): TrigPlan | null => {
    if (!x.has(variable)) {
      const k = part(x);
      return k === undefined ? null : { k };
    }
    // A user function that shadows a library name is not rewritten.
    if (!isFunction(x) || !isLibraryOperator(x)) return null;
    const op = x.operator;
    if ((op === 'Sin' || op === 'Cos') && x.nops === 1) {
      if (polynomialDegree(x.op1, variable) !== 1) return null;
      const coefficients = getPolynomialCoefficients(x.op1, variable);
      if (coefficients === null || coefficients.length !== 2) return null;
      const omega = part(coefficients[1]);
      const phi = part(coefficients[0]);
      if (omega === undefined || phi === undefined) return null;
      // `sin θ = cos(θ − π/2)`: three quarter turns
      return { cos: [omega, phi], q: op === 'Sin' ? 3 : 0 };
    }
    if (op === 'Negate') {
      const y = trigSum(x.op1);
      return y === null ? null : { neg: y };
    }
    if (op === 'Subtract' && x.nops === 2) {
      const [y, z] = [trigSum(x.op1), trigSum(x.op2)];
      return y === null || z === null ? null : { add: [y, { neg: z }] };
    }
    if (op === 'Divide' && !x.op2.has(variable)) {
      const d = part(x.op2);
      const y = d === undefined ? null : trigSum(x.op1);
      return y === null ? null : { div: [y, d!] };
    }
    if (op === 'Add' || op === 'Multiply' || op === 'Power') {
      const n = op === 'Power' ? real(x.op2) : undefined;
      if (op === 'Power' && (n === undefined || !(n >= 1 && n <= 6)))
        return null;
      if (op === 'Power' && !Number.isInteger(n)) return null;
      const operands =
        op === 'Power' ? Array<Expression>(n!).fill(x.op1) : x.ops;
      const terms: TrigPlan[] = [];
      for (const y of operands) {
        const term = trigSum(y);
        if (term === null) return null;
        terms.push(term);
      }
      const plan = op === 'Add' ? { add: terms } : { mul: terms };
      return op === 'Add' || fits(plan, parts) ? plan : null;
    }
    return null;
  };
  // The factors of the body: a factor that is a sum of cosines is
  // multiplied into `trig`, and the other factors are the envelope.
  const trig: TrigPlan[] = [];
  const envelope: Expression[] = [];
  const factor = (x: Expression): boolean => {
    // A user function with the name of an operator is an envelope factor.
    if (isFunction(x) && !isLibraryOperator(x)) {
      envelope.push(x);
      return true;
    }
    if (isFunction(x, 'Multiply')) return x.ops.every(factor);
    if (isFunction(x, 'Negate')) {
      envelope.push(ce.NegativeOne);
      return factor(x.op1);
    }
    if (isFunction(x, 'Divide')) {
      envelope.push(ce.function('Divide', [ce.One, x.op2]));
      return factor(x.op1);
    }
    const s = x.has(variable) ? trigSum(x) : null;
    if (s === null) {
      envelope.push(x);
      return true;
    }
    trig.push(s);
    return fits({ mul: trig }, parts);
  };
  // Each factor of `trig` reads the variable, so it holds a sine or a
  // cosine.
  if (!factor(body) || trig.length === 0) return null;
  return {
    plan: trig.length === 1 ? trig[0] : { mul: trig },
    parts,
    envelope:
      envelope.length === 0
        ? ce.One
        : envelope.length === 1
          ? envelope[0]
          : ce.function('Multiply', envelope),
  };
}

/**
 * Integrate ONE real-valued part (`re` or `im`) of a one-limit integrand over
 * `[lower, upper]`. `Integrate(…).N()` and `NIntegrate` both call this
 * function, so the two operators use the same methods in the same order:
 *
 * 1. on a semi-infinite interval, the oscillatory quadrature;
 * 2. the adaptive Gauss–Kronrod quadrature, corrected next to a singular
 *    endpoint by the extrapolation of the shells of the corner panel and
 *    checked against the tanh-sinh rule (`singularEndpoints`,
 *    `numerics/endpoint-quadrature.ts`); on a finite interval, a singular
 *    corner that it could not resolve is computed again on the two halves
 *    of the interval, each written in the distance to its bound
 *    (`options.halves`, see `endpointHalves`);
 * 3. `NaN` when the quadrature finds that the integral diverges, or cannot
 *    tell a divergence from a convergence (`undecided`); when such a
 *    result has a singular corner (`singularCorner`), the halves of a
 *    finite interval are computed first, as in step 2, and their result is
 *    used when they decide;
 * 4. Monte Carlo, only when the quadrature does not converge, did not find
 *    a singular corner it could not resolve (`singularCorner`), and sampling
 *    could give a better result. A quadrature result that did not converge
 *    and is kept reports an error of at least `|estimate|/√mcSamples`.
 *
 * `options.compiled` tells whether the integrand compiled: it selects the
 * quadrature panel budget and the Monte-Carlo sample count. `options.uncached`
 * maps `jsf` to the same function without the sample cache of
 * `numericIntegrandParts()`. `options.replayed` maps `jsf` to the function
 * that the quadrature calls to measure how a value changes with the result
 * of an inner integral (`IntegrandParts.replayed`). The caller leaves it out
 * when the integrand must not be evaluated a second time at a point (it is
 * not transitively pure).
 * `options.draw` is the random stream of the Monte-Carlo fallback.
 *
 * `divergent` is `true` when the estimate is `NaN` because the quadrature
 * found that the integral diverges (step 3). The caller can then look for a
 * pole at a bound to give the sign of the divergence (see
 * `endpointPoleVerdict`), except when `undecided` is also set: the
 * quadrature could not tell a divergence from a convergence.
 */
function integrateRealPart(
  ce: ComputeEngine,
  jsf: (x: number) => number,
  lower: number,
  upper: number,
  options: {
    compiled: boolean;
    uncached: (part: (x: number) => number) => (x: number) => number;
    replayed?: (part: (x: number) => number) => (x: number) => number;
    draw: () => number;
    /** Whether the integrand computes an integral. The caller sets it when the
     * expression of the integrand holds one. An integral in the body of a
     * function that the integrand calls is not in this expression: this
     * function sets it when the quadrature finds an inner one
     * (`innerQuadrature`). The passes over the real and imaginary parts share
     * this object, because the second pass can read every sample of the first
     * from the cache of `numericIntegrandParts`, and then runs no inner
     * quadrature. */
    nested: { holdsIntegral: boolean };
    /** The same part of the integrand on the two halves of the interval,
     * each written in the distance to its bound (see `endpointHalves`). The
     * quadrature integrates them when it finds a singular corner that it
     * could not resolve (`singularCorner`). It returns `undefined` when the
     * integrand cannot be written in this form. */
    halves?: () => EndpointHalvesPart | undefined;
    /** The same part of the integrand as a sum of cosines times an envelope
     * (see `trigProductParts`). On a semi-infinite interval, the quadrature
     * integrates each frequency on its own when the lobes of the integrand
     * give no value. It returns `undefined` when the integrand does not have
     * this form. */
    trigProduct?: () => TrigProductPart | undefined;
  }
): {
  estimate: number;
  error: number;
  divergent?: true;
  /** Set with `divergent` when the quadrature could not tell a divergence
   * from a convergence (see `undecided` in `QuadratureResult`,
   * `numerics/endpoint-quadrature.ts`): the caller must not give the result
   * the sign of a pole at a bound. */
  undecided?: true;
  infinite?: 1 | -1;
  overflow?: true;
  /** Set with `divergent` when only the halves of the interval found the
   * divergence (`options.halves`): the result without them, which the
   * caller keeps when nothing confirms the divergence. */
  unconfirmed?: { estimate: number; error: number };
} {
  // Semi-infinite interval: a conditionally-convergent oscillatory
  // integrand (∫₀^∞ sin x/x, ∫₀^∞ sin(x²)) defeats Monte-Carlo
  // importance sampling. Try the dedicated lobe-integration +
  // ε-acceleration quadrature first; it returns null (→ Monte Carlo)
  // for non-oscillatory or divergent integrands.
  const aInf = !isFinite(lower);
  const bInf = !isFinite(upper);
  // An integrand that did not compile is slower to evaluate, so the
  // adaptive quadrature that the routine tries last over the whole
  // interval gets the smaller panel budget `INTERPRETED_QUADRATURE_PANELS`.
  const oscOptions = options.compiled
    ? undefined
    : { maxIntervals: INTERPRETED_QUADRATURE_PANELS };
  // The integral of an oscillatory integrand over `[lo, hi]`, a
  // semi-infinite interval with `lo < hi`, by its lobes, and by its
  // frequencies when the lobes give no value: `null` when the integrand
  // does not oscillate, `NaN` when its lobes have a value that was not
  // found.
  const oscillatory = (
    lo: number,
    hi: number
  ): { estimate: number; error: number } | null => {
    const osc = !isFinite(hi)
      ? integrateSemiInfiniteOscillatory(jsf, lo, ce._deadlineFrame, oscOptions)
      : integrateSemiInfiniteOscillatory(
          (t) => jsf(-t),
          -hi,
          ce._deadlineFrame,
          oscOptions
        );
    // The routine found no value: the lobes have one that it did not find
    // (`NaN`), or it did not find the lobes (`null`). When the integrand is
    // a product of sines and cosines of linear arguments and an envelope,
    // each of its frequencies is integrated on its own:
    // `∫₀^∞ sin t·cos(√2·t)/t dt = 0` was `NaN`, because its lobes have no
    // period, and `∫₁^∞ sin²t·cos(√2·t)/t dt` was a Monte-Carlo value. On
    // `(−∞, hi]`, `t ↦ f(−t)` negates each frequency.
    if (osc === null || Number.isNaN(osc.estimate)) {
      const product = options.trigProduct?.();
      const r =
        product === undefined
          ? null
          : !isFinite(hi)
            ? integrateTrigProduct(
                jsf,
                product.trig,
                product.envelope,
                lo,
                ce._deadlineFrame,
                oscOptions
              )
            : integrateTrigProduct(
                (t) => jsf(-t),
                product.trig.map((x) => ({ ...x, omega: -x.omega })),
                (t) => product.envelope(-t),
                -hi,
                ce._deadlineFrame,
                oscOptions
              );
      if (r !== null) return r;
    }
    return osc;
  };
  if (aInf !== bInf) {
    // Reversed bounds (`∫_{+∞}^0`) integrate over the ordered interval and
    // negate. Without this, `∫_{+∞}^0 sin x/x dx` gave `+π/2`: the infinite
    // LOWER bound was read as `−∞`.
    const sign = lower > upper ? -1 : 1;
    const osc = oscillatory(Math.min(lower, upper), Math.max(lower, upper));
    if (osc) return { estimate: sign * osc.estimate, error: osc.error };
  }

  // (2) Deterministic adaptive Gauss–Kronrod (GK15) for finite or
  // transformable (semi-infinite / doubly-infinite) bounds — near
  // machine precision on smooth integrands, and matches the compiled
  // integration path. Falls through to Monte Carlo only when it fails
  // to converge (endpoint singularities, oscillatory tails) AND the
  // sampler could actually do better — a stalled panel budget still
  // routinely carries a tighter bound than 1e7 samples can reach, and
  // for an expensive integrand (an inner quadrature, a compiled model)
  // those samples cost minutes.
  //
  // An integrand that did not compile (an operator with only a
  // JavaScript `evaluate` handler, for example) runs the quadrature
  // too, with a smaller panel budget (`INTERPRETED_QUADRATURE_PANELS`)
  // because each evaluation is slower. Its Monte-Carlo fallback
  // draws only 1e4 samples, about 1e-2 relative error, so skipping
  // the quadrature gave `∫₀¹ x² dx` as `0.33 ± 0.003`.
  const mcSamples = options.compiled ? 1e7 : 1e4;
  // `deadline`: bounds the adaptive loop (a per-panel check that
  // throws the timeout) AND is re-published as the ambient deadline so an
  // integrand that is itself an integral — interpreted, or compiled
  // to `_SYS.integrate`, which has no engine access — inherits it
  // (Tycho item 183).
  const gk = quadratureWithTailPeaks(jsf, lower, upper, {
    deadline: ce._deadlineFrame,
    singularEndpoints: true,
    // The reported error includes the errors of the integrals that the
    // integrand computes (see `withNestedErrors`,
    // `numerics/gauss-kronrod.ts`). This quadrature asks for them for each
    // integrand, because a test of the expression does not see an integral in
    // the body of a function that the integrand calls.
    nestedErrors: true,
    // `jsf` reads a value that it computed before from the sample cache, and
    // then calls no inner integral.
    replayIntegrand: options.replayed?.(jsf),
    ...(options.compiled
      ? {}
      : { maxIntervals: INTERPRETED_QUADRATURE_PANELS }),
  });
  if (gk.innerQuadrature === true) options.nested.holdsIntegral = true;
  // `(−∞, ∞)`, when the quadrature did not converge: an integrand that
  // oscillates on both tails is integrated on `(−∞, 0]` and `[0, ∞)` by its
  // lobes, as on a semi-infinite interval. The value of the quadrature
  // (`∫ cos x/(x² + 1) dx = π/e` was `1.1557239`, 3.4e-6 from the integral)
  // or of Monte Carlo (`∫ sin x/x dx = π` was `21`) was used. Not before the
  // quadrature: a scan for the lobes of an integrand that does not oscillate
  // costs up to 200 000 evaluations for each half, as does a scan after a
  // divergence that the quadrature diagnosed. A half whose lobes have no
  // value (`NaN`) makes the integral have no value: the integrand must not
  // be sampled.
  if (
    aInf &&
    bInf &&
    !(gk.converged || gk.extrapolated === true) &&
    !(gk.divergent && gk.undecided !== true)
  ) {
    const right = oscillatory(0, Number.POSITIVE_INFINITY);
    if (right !== null && Number.isNaN(right.estimate))
      return { estimate: NaN, error: NaN };
    const left =
      right !== null && Number.isFinite(right.estimate)
        ? oscillatory(Number.NEGATIVE_INFINITY, 0)
        : null;
    if (left !== null && Number.isNaN(left.estimate))
      return { estimate: NaN, error: NaN };
    if (
      right !== null &&
      left !== null &&
      Number.isFinite(left.estimate) &&
      Number.isFinite(right.error) &&
      Number.isFinite(left.error)
    ) {
      const sign = lower > upper ? -1 : 1;
      return {
        estimate: sign * (left.estimate + right.estimate),
        error: left.error + right.error,
      };
    }
  }
  // The result of the halves of the interval (`integrateEndpointHalves`) for
  // a singular corner that the quadrature could not resolve
  // (`singularCorner`), on a finite interval, or `undefined`. An integrand
  // that holds an integral is not computed again: each sample runs an inner
  // quadrature.
  const tryHalves = () => {
    if (
      gk.singularCorner !== true ||
      options.halves === undefined ||
      options.nested.holdsIntegral ||
      !isFinite(lower) ||
      !isFinite(upper)
    )
      return undefined;
    const halves = options.halves();
    return halves === undefined
      ? undefined
      : integrateEndpointHalves(ce, halves);
  };
  // A diagnosed divergence has no finite value. Monte Carlo would
  // still return one — a mean of samples that never saw the
  // singularity — so the fallback is skipped, not just the report. An
  // integrand that oscillates without a value at a bound
  // (`∫₀¹ sin(ln(1 − x))/(1 − x) dx`) is `NaN` with no sign: it is not
  // reported as `divergent`, so the caller does not look for the sign of a
  // pole at the bound (which gave `−∞` for that integral).
  if (gk.divergent) {
    if (gk.oscillates === true) return { estimate: NaN, error: NaN };
    // The quadrature could not tell a divergence from a convergence
    // (`undecided`): the tail gives no sign. `∫₂^∞ dx/(x·(ln x)^1.001)`
    // converges, and its integrand is positive on the whole tail.
    // When the shells of a corner decrease as a power of the depth whose
    // series diverges (`singularCorner` with `undecided`), the halves of a
    // finite interval put that corner at 0, where the shells are deep
    // enough to tell a divergence from a convergence
    // (`integrateEndpointHalves`): `∫₀¹ dx/((1 − x)·(−ln(1 − x))^0.05)` is
    // `+∞`, and was `16.0 ± 1.3` from Monte Carlo.
    if (gk.undecided === true)
      return (
        tryHalves() ?? {
          estimate: NaN,
          error: NaN,
          divergent: true,
          undecided: true,
        }
      );
    // Over an infinite bound, a divergence of the tail gives its sign
    // (`divergentTailSign`): `∫₀^∞ x dx` is `+∞`.
    const infinite = divergentTailSign(jsf, lower, upper);
    return infinite === 0
      ? { estimate: NaN, error: NaN, divergent: true }
      : { estimate: NaN, error: NaN, divergent: true, infinite };
  }
  // The integrand is `NaN` on a set that is not some isolated points (for
  // example, an integrand that has no real value on a part of the interval):
  // the integral has no value. The samples of Monte Carlo would also be
  // `NaN` there, and they cost up to `1e7` evaluations.
  if (gk.nanRegion === true) return { estimate: NaN, error: NaN };
  // An integrand that overflows on the tail of an infinite interval
  // (`∫₀^∞ eˣ dx`) gives a quadrature that is not a number and is not
  // reported as divergent. The tail gives the sign of the divergence
  // (`divergentTailSign`). When it does not (the sign changes,
  // `∫₀^∞ (eˣ − 5) dx`) but the integrand reaches an infinite value on the
  // tail (`tailReachesInfinity`), the result is reported as an `overflow`,
  // with no value: Monte Carlo would give a finite mean of samples that
  // changes at each run. The caller can still ask the exact route
  // (`exactDivergenceValue`). An integrand that is only `NaN` on the tail
  // (`sinh x / cosh² x`, an `∞/∞`) keeps the methods below.
  if (!Number.isFinite(gk.estimate) && (aInf || bInf)) {
    const infinite = divergentTailSign(jsf, lower, upper);
    if (infinite !== 0) return { estimate: NaN, error: NaN, infinite };
    if (tailReachesInfinity(jsf, lower, upper))
      return { estimate: NaN, error: NaN, overflow: true };
    // Every sample of the tail is finite: the quadrature overflowed in the
    // size of the integral (`tailIsFinite`), and the integral has no value
    // in double precision. Monte Carlo would give a random finite value.
    if (tailIsFinite(jsf, lower, upper)) return { estimate: NaN, error: NaN };
  }
  if (
    (gk.converged || gk.extrapolated === true) &&
    Number.isFinite(gk.estimate)
  )
    return { estimate: gk.estimate, error: gk.error };
  // An infinite interval and an integrand that oscillates but does not change
  // sign, so that `integrateSemiInfiniteOscillatory` found no lobes: they are
  // taken between its local minima. `∫₀^∞ 2·J₁(t)²/t dt = 1` was `1.00000063`.
  // Fewer lobes are used for an integrand that did not compile, and for an
  // integral inside the integrand of another one. The result of the quadrature
  // is kept for an integrand that computes an integral: its error includes the
  // errors of the inner integrals, and the error of the lobes does not.
  if ((aInf || bInf) && !options.nested.holdsIntegral) {
    const expensive = !options.compiled || insideQuadrature();
    const r = integrateOneSignOscillatory(
      jsf,
      lower,
      upper,
      gk,
      ce._deadlineFrame,
      expensive ? { maxIntervals: INTERPRETED_QUADRATURE_PANELS } : undefined
    );
    if (r !== null) return r;
  }
  // A singular corner that the quadrature could not resolve, on a finite
  // interval: the integral is computed again on the two halves of the
  // interval, each written in the distance `u` to its bound
  // (`endpointHalves`), and the result of the halves replaces this one when
  // it is better (`tryHalves`).
  if (gk.singularCorner === true) {
    const split = tryHalves();
    // The divergence test of the adaptive quadrature can find a divergence
    // where a slow singularity converges, or not decide (`undecided`):
    // `∫_{1/2}^1 dt/((1 − t)(−ln(1 − t))^1.001) = 1000.37` gives an
    // undecided half. A divergence of the halves carries the result that
    // this function gives without them (`unconfirmed`, the `singularCorner`
    // result below, whose error is widened to cover the corners: `3.96 ±
    // 4415` for that integral), and the caller keeps that result when
    // nothing confirms the divergence (the sign of a pole at a bound, which
    // is not looked for when the halves are `undecided`, or the exact route).
    if (split?.divergent === true && Number.isFinite(gk.estimate))
      return {
        ...split,
        unconfirmed: {
          estimate: gk.estimate,
          error: Math.max(
            gk.error,
            Math.abs(gk.estimate) / Math.sqrt(mcSamples)
          ),
        },
      };
    if (split !== undefined && split.divergent !== true) return split;
  }
  // A result that did not converge: its error estimate can be far too small
  // (the adaptive quadrature gave `508.24896298688 ± 0.00000000053` for
  // `∫₀¹ x^(−0.999) dx = 1000` before the extrapolation of the endpoint
  // shells). The error that is reported is at least the standard error of
  // the Monte-Carlo estimate it replaces, `|estimate|/√mcSamples`. The
  // result is kept when its own error is not larger than that.
  //
  // A result next to a singular corner that the quadrature could not resolve
  // (`singularCorner`) is kept too, whatever its error: Monte Carlo
  // under-weights the neighborhood of the singularity and gave
  // `0.3220 ± 0.0063` for `∫₀^0.01 dx/(x·(−ln x)·ln²(−ln x)) = 0.6548…`,
  // where the quadrature gave `0.5028 ± 0.0176`.
  if (
    (gk.singularCorner === true || quadratureBeatsMonteCarlo(gk, mcSamples)) &&
    Number.isFinite(gk.estimate)
  )
    return {
      estimate: gk.estimate,
      error: Math.max(gk.error, Math.abs(gk.estimate) / Math.sqrt(mcSamples)),
    };

  // An integrand that holds an integral has no Monte-Carlo fallback: each
  // of the `mcSamples` samples would run an inner quadrature, and the inner
  // integral can itself have no value at some points (`∫₀^10 ∫₃^4 (y − x)⁻²
  // dx dy`, for `y` in `[3, 4]`). A result with a finite error is kept, with
  // the same floor as above; otherwise the integral has no value.
  if (options.nested.holdsIntegral)
    return Number.isFinite(gk.estimate) && Number.isFinite(gk.error)
      ? {
          estimate: gk.estimate,
          error: Math.max(
            gk.error,
            Math.abs(gk.estimate) / Math.sqrt(mcSamples)
          ),
        }
      : { estimate: NaN, error: NaN };

  // This integral is an inner integral of an integrand that is evaluated
  // again only to measure how its value changes with an inner result
  // (`insideReplay`, `numerics/gauss-kronrod.ts`). The samples would cost
  // `mcSamples` evaluations, and their mean does not follow the changed
  // result of the quadrature above.
  if (insideReplay()) return { estimate: NaN, error: NaN };

  const mce = monteCarloEstimate(
    options.uncached(jsf),
    lower,
    upper,
    mcSamples,
    ce._deadlineFrame,
    options.draw
  );
  // KNOWN LIMITATION (CORRECTNESS_FINDINGS #29 / C15): the reported
  // error bar is the Monte-Carlo standard error, which is *optimistic*
  // (~1.3–1.6× too small) for endpoint-singular integrands such as
  // ∫₋₁¹ √(1−x²)/(1+x²) dx or ∫₀¹ x^(−1/2) dx. Uniform sampling
  // under-weights the neighborhood of the singularity, so the sample
  // variance underestimates the true quadrature error and the ± bound
  // can be tighter than the actual deviation from the exact value. A
  // faithful bound needs singularity-aware quadrature (e.g. tanh-sinh
  // with endpoint clustering); until then the estimate is sound but the
  // uncertainty on singular integrands should be treated as a lower
  // bound, not a guarantee.
  return { estimate: mce.estimate, error: mce.error };
}

/**
 * The type of the integral of an integrand of type `t`. An integrand whose
 * value is a list (`∫ [x, 2x] dx`) gives one integral per element, so the
 * integral of a list is a list of the same shape, with number elements. Any
 * other integrand gives a number.
 */
function integralTypeOf(t: Readonly<Type> | undefined): Type {
  if (t === undefined) return 'number';
  if (typeof t === 'object' && t.kind === 'list')
    return { ...t, elements: integralTypeOf(t.elements) };
  // A tuple integrand is integrated coordinate by coordinate: the integral
  // is a tuple with one element per coordinate.
  if (typeof t === 'object' && t.kind === 'tuple')
    return {
      kind: 'tuple',
      elements: t.elements.map((e) => ({ ...e, type: integralTypeOf(e.type) })),
    };
  if (
    typeof t === 'string' &&
    t !== 'unknown' &&
    isSubtype(t, LIST_OF_ANY_TYPE)
  )
    return { kind: 'list', elements: 'number' };
  return 'number';
}

/**
 * Is a value of type `t` possibly a list or a tuple that an integral
 * integrates element by element? Return the list and tuple arms of `t`,
 * and whether `t` also has a scalar arm, or `undefined` when `t` has no
 * list or tuple arm, or has an arm that is neither a list, a tuple, a
 * number nor an absence marker.
 *
 * A `missing` arm is removed first, if the type has one. The restriction
 * `If(c, e)` of a list `e` is typed as `e`, for example `vector<2>`. The arms
 * of a union are read one by one: the piecewise
 * `Which(y < 1/2, [y, 2y], True, 0)` is typed `integer | vector<2>`, and its
 * value is a list in which each element is a
 * piecewise expression (`distributeRestriction()`).
 */
function listIntegrandShape(
  t: Readonly<Type> | undefined
): { lists: Type[]; scalar: boolean } | undefined {
  if (t === undefined || t === 'unknown') return undefined;
  const isList = (x: Type) =>
    x !== 'unknown' &&
    x !== 'never' &&
    x !== 'nothing' &&
    (isSubtype(x, LIST_OF_ANY_TYPE) || isTupleShapedType(x));
  const stripped = stripMissingFromType(t);
  if (isList(stripped)) return { lists: [stripped], scalar: false };
  if (typeof stripped !== 'object' || stripped.kind !== 'union')
    return undefined;
  const lists: Type[] = [];
  let scalar = false;
  for (const arm of stripped.types) {
    if (arm === 'nothing' || arm === 'never') continue;
    if (isList(arm)) lists.push(arm);
    else if (isSubtype(arm, 'number')) scalar = true;
    else return undefined;
  }
  return lists.length > 0 ? { lists, scalar } : undefined;
}

/**
 * The variable that the limit at index `i` of `Integrate(integrand,
 * ...limits)` binds: the name that the limit gives, or, for a limit that
 * names no variable, the one that `implicitIntegrationVariable()` gives it.
 * `undefined` when the limit binds no name.
 */
function limitVariable(
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  i: number
): string | undefined {
  const l = limits[i];
  if (!isFunction(l)) return undefined;
  const v = sym(l.op1);
  if (v !== 'Nothing') return v;
  return implicitIntegrationVariable(integrand, limits, i) ?? undefined;
}

/**
 * The limits of `Integrate(integrand, ...limits)` where each limit that names
 * no variable names the parameter of the function literal `integrand` that
 * `limitVariable()` gives it. An element of a list integrand, or a coordinate
 * of a tuple integrand, is not that literal (`1` for `(x, y) ↦ [1, 2]`): with
 * `Limits(Nothing, 0, 1)`, it would be a constant over that limit, and a
 * bound of an inner limit that reads the variable (`Limits(y, 0, x)`) would
 * keep it free. The variable is the parameter symbol of the literal, which
 * the body reads, and not `ce.symbol()` of its name, which can be a library
 * constant (`i`). A limit stays as written when the integrand is not a
 * function literal or the parameter is not a plain or annotated name.
 */
function limitsWithImplicitVariables(
  integrand: Expression,
  limits: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (!isFunction(integrand, 'Function')) return limits;
  const params = integrand.ops.slice(1).map((p) => {
    const target = optionalParameterTarget(p);
    return isFunction(target, 'Typed') ? target.op1 : target;
  });
  return limits.map((l, k) => {
    if (!isFunction(l, 'Limits') || sym(l.op1) !== 'Nothing') return l;
    const v = limitVariable(integrand, limits, k);
    const param = params.find((p) => isSymbol(p) && p.symbol === v);
    return param ? l.engine.function('Limits', [param, l.op2, l.op3]) : l;
  });
}

/**
 * The canonical limits of `Integrate(integrand, ...clauses)`.
 *
 * A symbol such as `i` or `e` is replaced by the value of its library
 * constant when it is made canonical, unless a scope binds its name. The
 * scope of the operator, `scope`, binds only the variable that the first
 * limit names before the limits are made canonical. When another limit has a
 * variable with the name of a constant, its name is declared in `scope` after
 * its own limit, so that the bounds of the later limits read the variable:
 * in `Integrate(Function(1, i, y), Limits(Nothing, 0, 1), Limits(y, 0, i))`,
 * the last bound is the parameter `i`. The bounds of a limit are outside the
 * scope of its variable, so they still read the constant.
 *
 * A limit that names no variable and that takes such a parameter of a
 * function literal is returned with that name (`Limits(i, 0, 1)`). The scope
 * of the integral then binds it, as it binds a written variable, and the
 * evaluation, which lifts the integrand out of its literal
 * (`liftIntegrand()`), finds the variable under this name and not the
 * constant. The other limits that name no variable are then named too: an
 * operand before the first limit that names a variable is read as the body of
 * the integral, inside the scope of every variable (`bindBindingSites()`,
 * `boxed-expression/box.ts`), so the bound `Pi` of a `Limits(Nothing, 0, Pi)`
 * before `Limits(Pi, 0, 3)` would be that variable.
 */
function canonicalIntegralLimits(
  ce: ComputeEngine,
  integrand: Expression,
  clauses: ReadonlyArray<Expression>,
  scope: Scope | undefined
): Expression[] {
  const limits = canonicalLimitsSequence(clauses, { engine: ce });
  if (scope === undefined) return limits;

  const names = limits.map((l, k) => {
    if (!isFunction(l, 'Limits')) return undefined;
    if (sym(l.op1) === 'Nothing' && !isFunction(integrand, 'Function'))
      return undefined;
    return limitVariable(integrand, limits, k);
  });
  const isConstantName = names.map((name) => {
    if (name === undefined || scope.bindings.has(name)) return false;
    const def = ce.lookupDefinition(name);
    return isValueDef(def) && def.value.isConstant;
  });
  if (!isConstantName.includes(true)) return limits;

  const wasNoAutoDeclare = scope.noAutoDeclare;
  // The free symbols of the bounds belong to the enclosing scope.
  scope.noAutoDeclare = true;
  try {
    // The same array `clauses` is read each time: `flatLimitsSpan()` keeps
    // its reading of the flat spelling (`x, 0, 1`) for an array, so the
    // declarations made here do not change how the operands are grouped.
    // The canonical form of a bound is kept for a node and a scope while an
    // enclosing expression is made canonical. It is not read here, because
    // the declaration changes what the bound reads in the same scope.
    let current = limits;
    return names.map((name, k) => {
      const limit = current[k];
      if (name === undefined || !isFunction(limit)) return limit;
      if (isConstantName[k])
        current = ce._inScope(scope, () => {
          if (!scope.bindings.has(name))
            ce.declare(name, { type: 'unknown', inferred: true });
          return withSeparateCanonicalReads(() =>
            canonicalLimitsSequence(clauses, { engine: ce })
          );
        });
      return sym(limit.op1) === 'Nothing'
        ? ce._fn('Limits', [
            ce.symbol(name, { canonical: false }),
            ...limit.ops.slice(1),
          ])
        : limit;
    });
  } finally {
    scope.noAutoDeclare = wasNoAutoDeclare;
  }
}

/**
 * The variables of the limits before the limit at index `k` that name no
 * variable (`limitVariable()`), and that the bound `b` of limit `k` reads.
 * The scope of `Integrate` does not bind them, so such a symbol of `b` has
 * the binding of the enclosing scope: its value there must be hidden while
 * `b` is evaluated. Only the free symbols of `b` itself count: a function
 * that `b` calls, and a binder of `b` with the same name (`Function(…, x)`),
 * read another variable.
 */
function implicitVariablesRead(
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  k: number,
  b: Expression
): string[] {
  const candidates: string[] = [];
  for (let j = 0; j < k; j++) {
    const l = limits[j];
    if (!isFunction(l) || sym(l.op1) !== 'Nothing') continue;
    const v = limitVariable(integrand, limits, j);
    if (v && !candidates.includes(v)) candidates.push(v);
  }
  if (!candidates.some((v) => b.symbols.includes(v))) return [];
  const result = new Set<string>();
  rewriteWithBinders(b, (s, shadowed) => {
    if (candidates.includes(s.symbol) && !shadowed?.has(s.symbol))
      result.add(s.symbol);
    return s;
  });
  return [...result];
}

/**
 * An integral whose integrand is a LIST (`∫_0^1 [x, 2x] dx`, or the outer
 * integral of `∫_0^1 ∫_0^{G} x·y dx dy` with `G = [1, 2, 3]`, whose integrand
 * is an integral with a list bound) is one integral per element of the list:
 * `Integrate([f1, f2], limits)` is `[Integrate(f1, limits), Integrate(f2,
 * limits)]`. This is the same rule as for a list bound. When a bound is also
 * a list, the element `i` of the integrand is paired with the element `i` of
 * the bound, and the lengths must agree.
 *
 * Return `undefined` when the integrand is not a list: the caller then
 * integrates it as usual. A list bound whose length is not the length of the
 * integrand is the `incompatible-dimensions` error, under `evaluate()` and
 * `N()` alike, as a mismatch of two list bounds is.
 *
 * A TUPLE integrand (`∫_0^1 (x, 2x) dx`) is integrated coordinate by
 * coordinate, as `Sum` sums a tuple summand coordinate by coordinate: the
 * value is the tuple of the integrals of the coordinates, `(1/2, 1)`. A
 * tuple is a point, not a list, so its coordinates are never paired with the
 * elements of a list bound. A list bound instead gives one integral of the
 * whole tuple per element of the bound, and the value is a list of tuples:
 * `∫_0^{[1, 2]} (x, 2x) dx` is `[(1/2, 1), (2, 4)]`. When several bounds are
 * lists, they are paired element by element and their lengths must agree.
 */
function integrateListIntegrand(
  ce: ComputeEngine,
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  // The integrand is a `List` value, or, for a function literal, its body
  // is typed as a list. Checking the type first means that an integrand that
  // is not typed as a list is evaluated here only when its body reads a
  // parameter of the running call that holds a list and has no effect (see
  // below). The result type can also be a union
  // of a list and scalars or absence markers (`listIntegrandShape()`): a
  // restriction `If(c, e)` of a list `e` is typed `list<number>`,
  // and `Which(c, [y, 2y], True, 0)` is typed `integer | vector<2>`. Both
  // are integrated element by element (see `distributeRestriction()`
  // below). The evaluated value decides: when it is not a list, the caller
  // integrates it as usual.
  let value: Expression | undefined;
  if (isFunction(integrand, 'List') || isFunction(integrand, 'Tuple'))
    value = integrand;
  else if (isFunction(integrand, 'Function')) {
    // A body typed `any` can be a list too: a call with a list at a
    // parameter that receives it whole (`f(x, E)` with `f := (t, a) ↦ t^2 +
    // a`) is typed `any` when the walk of its body gives no type. Its value
    // decides, as for a union.
    // A body that reads a parameter of the running call that holds a list
    // can be a list too, whatever its type: the type of the body was
    // computed when the function was defined, and a parameter `p` read as
    // `p·t` was then typed `number`. With `F := (x, p) ↦ ∫₀ˣ p·t dt + p`,
    // `F(1, [10, 100])` reads `p` as `[10, 100]`. The body is evaluated to
    // find out, and its value is not used when it is not a list
    // (`Length(p)·t`), so a body with an effect (`p·t + Random()`) is not
    // evaluated for it.
    const result = functionResult(integrand.type.type);
    if (
      result !== 'any' &&
      listIntegrandShape(result) === undefined &&
      !(
        readsParameterList(ce, integrand.op1) &&
        isTransitivelyPure(integrand.op1)
      )
    )
      return undefined;
  } else return undefined;

  // The integration variables are bound by `Integrate`: a same-named global
  // assignment (`x := 5`) must not substitute into the integrand or into a
  // bound that refers to an outer integration variable. A limit that names
  // no variable binds the variable that `implicitIntegrationVariable()`
  // gives it.
  const names: string[] = [];
  for (const i of limits.keys()) {
    const v = limitVariable(integrand, limits, i);
    if (v) names.push(v);
  }
  // Every name a parameter binds: an annotated parameter, a parameter with
  // a default value and a destructuring pattern are read through their
  // wrappers.
  if (isFunction(integrand, 'Function'))
    for (const p of integrand.ops.slice(1))
      names.push(...functionLiteralParameterNames(p));

  // The elements are integrated over limits that name their variables
  // (`limitsWithImplicitVariables()`).
  const named = limitsWithImplicitVariables(integrand, limits);

  return withValueShield(ce, names, () => {
    // A function literal whose body is a list because a call in it maps over
    // a list argument (`y ↦ y·c(y, L, E)` with `E` a list) is split into one
    // integrand per element of that list (`y ↦ y·c(y, L, E_k)`), without
    // evaluating the call (`threadedListIntegrands()`). Each integral then
    // goes through the scalar route, as it does when the argument is one
    // element of the list.
    let elements: ReadonlyArray<Expression> | undefined =
      value === undefined && isFunction(integrand, 'Function')
        ? threadedListIntegrands(ce, integrand, names)
        : undefined;
    if (elements === undefined) {
      // The integrand is evaluated exactly, also under `N()`: an inner
      // integral with a free outer integration variable has no numeric
      // value, but its exact value can be a list of expressions in that
      // variable.
      if (!value) {
        const lifted = liftIntegrand(integrand);
        // The exact pass on an inner integral treats names as syntax.
        // Give it the numerical callback's list inputs so it can split
        // them before the outer variable has a sample value.
        const operand =
          numericApproximation && lifted.has('Integrate')
            ? rewriteWithBinders(
                lifted,
                (s, shadowed) => {
                  if (shadowed?.has(s.symbol)) return s;
                  const list = s.value;
                  return list && isFunction(list, 'List') ? list : s;
                },
                new Set(names)
              )
            : lifted;
        value = operand.evaluate();
      }
      value = distributeRestriction(ce, value);
      if (isFunction(value, 'Tuple'))
        return integrateTupleIntegrand(ce, value, named, numericApproximation);
      // Two lists of different lengths in the integrand.
      if (
        isFunction(value, 'Error') &&
        isString(value.op1) &&
        value.op1.string === 'incompatible-dimensions'
      )
        return value;
      // The value of a long list expression is a lazy collection.
      elements = listElements(value);
      if (elements === undefined) return undefined;
    }
    const count = elements.length;

    // Evaluate each bound once, and pair a list bound with the integrand.
    const bounds: (Expression[] | undefined)[] = [];
    for (const l of named) {
      if (!isFunction(l, 'Limits')) {
        bounds.push(undefined);
        continue;
      }
      const values = [l.op2, l.op3].map((b) =>
        sym(b) === 'Nothing'
          ? b
          : asWrittenList(ce, numericApproximation ? b.N() : b.evaluate())
      );
      for (const b of values) {
        if (!isFunction(b, 'List') || b.nops === count) continue;
        return ce.error('incompatible-dimensions', `${count} vs ${b.nops}`);
      }
      bounds.push(values);
    }

    const results = elements.map((element, i) => {
      const elementLimits = named.map((l, k) => {
        const b = bounds[k];
        if (!isFunction(l, 'Limits') || b === undefined) return l;
        const [lo, hi] = b.map((x) => (isFunction(x, 'List') ? x.ops[i] : x));
        return ce.function('Limits', [l.op1, lo, hi]);
      });
      const integral = componentIntegral(ce, element, elementLimits);
      return numericApproximation ? integral.N() : integral.evaluate();
    });
    return ce.function('List', results);
  });
}

/** Whether `b` is a non-empty list whose elements are all lists. */
function isListOfLists(ce: ComputeEngine, b: Expression): boolean {
  const list = asWrittenList(ce, b);
  return (
    isFunction(list, 'List') &&
    list.nops > 0 &&
    list.ops.every((row) => isFunction(asWrittenList(ce, row), 'List'))
  );
}

/**
 * The integral of a scalar integrand with a bound whose value is a list of
 * lists (a matrix): one integral for each row of the bound, so that each
 * number of the bound gives one integral, at the same position.
 * `∫₀^{[[1,2],[3,4]]} t dt` is `[[1/2, 2], [9/2, 8]]`. Without this, the
 * exact route put the whole matrix in the antiderivative `t²/2`, where the
 * power of a square matrix is the matrix power.
 *
 * Each bound is evaluated once. The rows are paired with the elements of
 * the other list bounds, as list bounds are paired, and their numbers must
 * agree, or the value is the `incompatible-dimensions` error. Each row then
 * goes through the route of a list bound, or through this function again
 * when it is a list of lists too.
 *
 * Return `undefined` when no bound is typed as a list of lists or is a
 * symbol whose value is one. When no bound value is a list of lists, the
 * integral is evaluated with the values of its bounds, or, when no bound
 * changed (a symbol declared `matrix` with no value), stays unevaluated
 * (`null`).
 */
function integrateNestedListBound(
  ce: ComputeEngine,
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | null | undefined {
  // A bound typed as a list of lists, or a symbol whose value is one (a
  // symbol declared `any` holding a matrix is typed `any`). The empty list
  // is typed `list<never>`, a subtype of every list type: it stays a list
  // bound.
  const isNested = (b: Expression) =>
    sym(b) !== 'Nothing' &&
    ((isSubtype(b.type.type, LIST_OF_LISTS_TYPE) &&
      !isSubtype(b.type.type, EMPTY_LIST_TYPE)) ||
      (isSymbol(b) && b.value !== undefined && isListOfLists(ce, b.value)));
  if (
    !limits.some(
      (l) => isFunction(l, 'Limits') && (isNested(l.op2) || isNested(l.op3))
    )
  )
    return undefined;

  // A bound of a limit can read the variables of the limits before it (the
  // first limit is the outermost integral): a same-named global assignment
  // (`x := 5`) must not substitute into `Limits(y, 0, x)` after
  // `Limits(x, …)`. Each bound is evaluated with the values of those
  // variables hidden, and only those: a bound of the first limit reads the
  // enclosing scope, where `x` can hold a matrix (`Limits(x, 0, x)`). A
  // limit that names no variable binds the variable that
  // `implicitIntegrationVariable()` gives it, as in the scalar route.
  const outer: string[] = [];
  const bounds: (Expression[] | undefined)[] = [];
  for (const [i, l] of limits.entries()) {
    if (!isFunction(l, 'Limits')) {
      bounds.push(undefined);
    } else {
      const hidden = [...outer];
      bounds.push(
        withValueShield(ce, hidden, () =>
          [l.op2, l.op3].map((b) =>
            sym(b) === 'Nothing'
              ? b
              : asWrittenList(ce, numericApproximation ? b.N() : b.evaluate())
          )
        )
      );
    }
    const v = limitVariable(integrand, limits, i);
    if (v) outer.push(v);
  }

  // The integrals below are evaluated with the values of every integration
  // variable hidden, and of each parameter of a function-literal integrand,
  // as in `integrateListIntegrand()`: their bounds are values now, and a
  // bound that reads an outer variable keeps it.
  if (isFunction(integrand, 'Function'))
    for (const p of integrand.ops.slice(1))
      outer.push(...functionLiteralParameterNames(p));
  return withValueShield(ce, outer, () =>
    integrateRows(ce, integrand, limits, bounds, numericApproximation)
  );
}

/** The integrals of `integrateNestedListBound()` with the values `bounds`
 * of the bounds of `limits`: one for each row of a bound that is a list of
 * lists. */
function integrateRows(
  ce: ComputeEngine,
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  bounds: ReadonlyArray<Expression[] | undefined>,
  numericApproximation: boolean
): Expression | null {
  const values = bounds.flatMap((b) => b ?? []);
  if (!values.some((b) => isListOfLists(ce, b))) {
    // No bound value is a list of lists (a symbol declared `matrix` with
    // no value): the integral goes on with the values of its bounds, so
    // that each bound is evaluated once. When no bound changed, it stays
    // unevaluated.
    const original = limits.flatMap((l) =>
      isFunction(l, 'Limits') ? [l.op2, l.op3] : []
    );
    if (values.every((b, i) => b.isSame(original[i]))) return null;
    const evaluated = limits.map((l, k) => {
      const b = bounds[k];
      return isFunction(l, 'Limits') && b !== undefined
        ? ce.function('Limits', [l.op1, ...b])
        : l;
    });
    const integral = ce.function('Integrate', [integrand, ...evaluated]);
    return numericApproximation ? integral.N() : integral.evaluate();
  }

  let count: number | undefined;
  for (const b of values) {
    if (!isFunction(b, 'List')) continue;
    if (count !== undefined && count !== b.nops)
      return ce.error('incompatible-dimensions', `${count} vs ${b.nops}`);
    count = b.nops;
  }

  const results: Expression[] = [];
  for (let i = 0; i < count!; i++) {
    const rowLimits = limits.map((l, k) => {
      const b = bounds[k];
      if (!isFunction(l, 'Limits') || b === undefined) return l;
      const [lo, hi] = b.map((x) =>
        isFunction(x, 'List') ? asWrittenList(ce, x.ops[i]) : x
      );
      return ce.function('Limits', [l.op1, lo, hi]);
    });
    const integral = ce.function('Integrate', [integrand, ...rowLimits]);
    results.push(numericApproximation ? integral.N() : integral.evaluate());
  }
  return ce.function('List', results);
}

/**
 * The library operators through which `threadedListParts()` maps a list
 * operand: each of them applied to one list and scalars is the list of its
 * applications to the elements of the list.
 */
const LIST_THREADING_OPERATORS = new Set([
  'Multiply',
  'Add',
  'Negate',
  'Divide',
]);

/**
 * The integrands, one per element, of the function literal `literal` whose
 * body is a list because a call in it maps over a list argument. With
 * `c(y, D, e) := ∫_{−D}^{D} n(x, y, e) dx` and `E = [0.001, 0.005]`, the
 * integrand `y ↦ y·c(y, L, E)` gives `[y ↦ y·c(y, L, 0.001), y ↦ y·c(y, L,
 * 0.005)]`. The call `c(y, L, E)` is not evaluated: evaluating it writes the
 * body of `c` into each element, and the integral of that body is slow to
 * decline when `L` has no value. An integrand with one element of `E` keeps
 * the call, so the list keeps it too. (User decision 2026-10-28 on CE-604
 * in `ROADMAP.md`.)
 *
 * The split follows the broadcast rules, and declines (returns `undefined`)
 * for anything outside the cases below; the caller then evaluates the
 * integrand as before:
 * - a call of a user function maps over each list argument at a parameter
 *   declared `broadcastable<T>`, and the lists must have the same length;
 * - `Multiply`, `Add`, `Negate` and `Divide` map over ONE list operand, the
 *   other operands being scalars;
 * - a list operand does not read an integration variable (`names`), and its
 *   value is a nonempty `List` whose elements are not collections. That
 *   operand alone is evaluated.
 *
 * The split is only for a body that holds a call of a user function, which
 * the evaluation of the whole integrand would replace by the body of the
 * function: the case of the decision. A body such as `(Σ k·x)·E`, with no
 * such call, is evaluated by the caller as before: the scalar route does not
 * evaluate a held operator of the integrand (`Sum`, `Product`, `D`), so the
 * split would lose the exact value that the evaluation of the whole
 * integrand finds.
 *
 * A list of more than `MAX_SIZE_EAGER_COLLECTION` elements is not split: a
 * broadcast over it gives a lazy `Map`, and the caller keeps that result.
 *
 * The body must be transitively pure (`isTransitivelyPure()`): every node
 * other than the list operands is copied into each integrand, so a
 * `Random()` argument would be drawn once per element, where the broadcast
 * draws it once and shares the value.
 *
 * The structure is checked before any list operand is evaluated, so that a
 * decline for the structure evaluates nothing. A decline after the
 * evaluation (lists of different lengths, an integrand whose body is still
 * typed as a list, such as a call of a function that returns a list) costs
 * one more evaluation of the list operands in the caller; they are pure, so
 * the value is the same.
 *
 * Each integrand is rebuilt from the bound nodes of `literal`: only the list
 * operands are replaced, and each rebuilt node keeps the binding of its
 * operator and its scope (`rebuildWithBinding()`). A call of `c` stays a call
 * of the `c` it named, also when the integral is evaluated in a scope that
 * declares another `c`.
 */
function threadedListIntegrands(
  ce: ComputeEngine,
  literal: Expression,
  names: ReadonlyArray<string>,
  resolveList: (leaf: Expression) => ReadonlyArray<Expression> | undefined = (
    leaf
  ) => {
    const value = leaf.evaluate();
    return isFunction(value, 'List') ? value.ops : undefined;
  }
): Expression[] | undefined {
  if (!isFunction(literal, 'Function') || !isTransitivelyPure(literal.op1))
    return undefined;
  const plan = threadingPlan(literal.op1, names);
  if (
    plan === undefined ||
    plan === null ||
    !holdsUserFunctionCall(literal.op1) ||
    holdsHeldOperator(literal.op1)
  )
    return undefined;
  const elements = new Map<Expression, ReadonlyArray<Expression>>();
  for (const leaf of planLeaves(plan)) {
    const known = leaf.count;
    if (typeof known === 'number' && known > MAX_SIZE_EAGER_COLLECTION)
      return undefined;
    const value = resolveList(leaf);
    if (
      value === undefined ||
      value.length === 0 ||
      value.length > MAX_SIZE_EAGER_COLLECTION ||
      value.some((x) => typeCouldBeCollection(x.type.type))
    )
      return undefined;
    elements.set(leaf, value);
  }
  const count = elements.values().next().value!.length;
  for (const xs of elements.values()) if (xs.length !== count) return undefined;
  const integrands = Array.from({ length: count }, (_, k) =>
    rebuildWithBinding(ce, literal, [
      buildThreadedElement(ce, plan, elements, k),
      ...literal.ops.slice(1),
    ])
  );
  if (
    integrands.some(
      (f) =>
        !isFunction(f, 'Function') ||
        listIntegrandShape(functionResult(f.type.type)) !== undefined
    )
  )
    return undefined;
  return integrands;
}

/** Split a short, settled list integrand without evaluating a capture. */
export function fixedListIntegrals(
  ce: ComputeEngine,
  integral: Expression,
  literal: Expression,
  name: string,
  length: (leaf: Expression) => number | undefined
): Expression[] | undefined {
  if (!isFunction(integral, 'Integrate') || !isFunction(literal, 'Function'))
    return undefined;
  const body = literal.op1;
  const direct = isFunction(body, 'Block') && body.nops === 1 ? body.op1 : body;
  if (!isTransitivelyPure(body)) return undefined;
  // Each lane emits a quadrature, so bound the growth of the code.
  const maxLanes = 16;
  const integrands =
    isFunction(direct, 'List') &&
    isLibraryOperator(direct) &&
    direct.nops > 0 &&
    direct.nops <= maxLanes
      ? direct.ops.map((element) =>
          rebuildWithBinding(ce, literal, [
            direct === body ? element : rebuildWithBinding(ce, body, [element]),
            ...literal.ops.slice(1),
          ])
        )
      : threadedListIntegrands(ce, literal, [name], (leaf) => {
          const n = length(leaf);
          if (n === undefined || n < 1 || n > maxLanes) return undefined;
          if (isFunction(leaf, 'List') && isLibraryOperator(leaf))
            return leaf.ops;
          const reads = Array.from({ length: n }, (_, k) =>
            ce._libraryCall('At', [leaf, ce.number(k + 1)])
          );
          return reads.every((read) => read !== undefined) ? reads : undefined;
        });
  return integrands?.map((f) =>
    rebuildWithBinding(ce, integral, [f, ...integral.ops.slice(1)])
  );
}

/**
 * How an expression of the body of an integrand maps over its list operands
 * (see `threadedListIntegrands()`): a `leaf` is a list operand, replaced by
 * its element k in the integrand k; a `node` is rebuilt over the elements of
 * its operands, where an operand that is `null` cannot be a collection and is
 * kept as it is.
 */
type ThreadingPlan =
  | { kind: 'leaf'; expr: Expression }
  | {
      kind: 'node';
      expr: Expression;
      ops: ReadonlyArray<ThreadingPlan | null>;
    };

/**
 * The plan of `e` (see `ThreadingPlan`), read from its structure and types
 * only: nothing is evaluated. `null` when `e` cannot be a collection, and
 * `undefined` when the split declines.
 */
function threadingPlan(
  e: Expression,
  names: ReadonlyArray<string>
): ThreadingPlan | null | undefined {
  // An integration variable is a number, whatever type the engine inferred
  // for it from its uses (`broadcastable<number>` as the argument of a
  // parameter of that type, CE-3038).
  if (isSymbol(e) && names.includes(e.symbol)) return null;
  if (!typeCouldBeCollection(e.type.type)) return null;

  if (isFunction(e, 'Block')) {
    if (e.nops !== 1) return undefined;
    const op = threadingPlan(e.op1, names);
    return op ? { kind: 'node', expr: e, ops: [op] } : undefined;
  }

  if (isFunction(e) && e.operator !== 'List') {
    const def = e.operatorDefinition;
    // The positions of a call of a user function that map over a list: the
    // parameters declared `broadcastable<T>`. A list at another parameter
    // binds whole (P1 and P2 of the parameter-binding model), and the split
    // declines.
    let userCall: BroadcastSlotPlan | undefined;
    let libraryCall = false;
    if (def === undefined) {
      // A call of a function held as a value (`ce.declare('c', 'function')`
      // then `ce.assign('c', literal)`).
      userCall = valueCallMapsOverLists(e);
    } else {
      const sig = def.signature.type;
      userCall =
        def.isUserFunctionDefinition &&
        !def.lazy &&
        typeof sig === 'object' &&
        sig.kind === 'signature' &&
        sig.variadicArg === undefined &&
        e.nops <= (sig.args?.length ?? 0) + (sig.optArgs?.length ?? 0)
          ? broadcastableParamSlots(def)
          : undefined;
      libraryCall =
        !def.isUserFunctionDefinition &&
        LIST_THREADING_OPERATORS.has(e.operator);
    }
    if (userCall === undefined && !libraryCall) return undefined;
    const ops = e.ops.map((op) => threadingPlan(op, names));
    if (ops.some((x) => x === undefined)) return undefined;
    if (
      userCall !== undefined &&
      ops.some((x, i) => x !== null && !mapsToCells(userCall!, i))
    )
      return undefined;
    const lists = ops.filter((x) => x !== null).length;
    if (lists === 0 || (libraryCall && lists > 1)) return undefined;
    return { kind: 'node', expr: e, ops: ops as ThreadingPlan[] };
  }

  // A list operand: a symbol or a `List` that does not read an integration
  // variable. It is evaluated later, by `threadedListIntegrands()`.
  if (e.symbols.some((s) => names.includes(s))) return undefined;
  return { kind: 'leaf', expr: e };
}

/** True when `e` is, or holds, a call of a user function. */
function holdsUserFunctionCall(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operatorDefinition?.isUserFunctionDefinition === true) return true;
  if (e.operatorDefinition === undefined && valueHeldLiteral(e) !== undefined)
    return true;
  return e.ops.some((op) => holdsUserFunctionCall(op));
}

/**
 * The operators that hold their operands and that are not binders, which
 * `holdsHeldOperator()` reads in addition to the binders.
 */
const HELD_INTEGRAND_OPERATORS = new Set([
  'Limit',
  'Hold',
  'ND',
  'NIntegrate',
  'Derivative',
]);

/**
 * True when the expression `e` of an integrand, read as written (the body
 * of a called function is not read), holds a binder other than `Block`
 * (`Sum`, `Product`, `D`, `Integrate`: a definition with `scoped`) or
 * another operator that holds its operands (`HELD_INTEGRAND_OPERATORS`).
 * The scalar route does not evaluate the other operators (a `Limit`, a
 * `Hold`) before it integrates, where the evaluation of the whole integrand
 * does. It evaluates an inner `Integrate`, `Sum`, `Product` or `D`
 * (`evaluateInnerIntegrals`), but it keeps one whose value still has the
 * operator or is conditional (a restriction), and a `Sum` or `Product` with a
 * bound that reads an integration variable. The evaluation of the whole
 * integrand evaluates them in these cases too. So the split declines for
 * all of them, and `∫_0^1 (Σ_{k=1}^3 k·x)·f(x, E) dx` is `[9/2, 15/2]` on
 * the route that evaluates the integrand whole.
 */
function holdsHeldOperator(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (HELD_INTEGRAND_OPERATORS.has(e.operator)) return true;
  if (e.operator !== 'Block' && e.operatorDefinition?.scoped) return true;
  return e.ops.some((op) => holdsHeldOperator(op));
}

/**
 * The `expected-function` error that boxing the call `e` gives now, when the
 * head of `e` is a data symbol now and was not one when `e` was boxed.
 * `undefined` for every other node.
 *
 * A call `g(x)` that is boxed while `g` has no definition is valid: the name
 * can still become a function. After `ce.declare('g', 'real')`, the same call
 * boxed again is the error `expected-function`, but the node that was boxed
 * before the declaration does not change.
 *
 * The head is read through the binding of the call
 * (`callableBindingInContext()`), as the evaluation of the call reads it,
 * and the call is boxed again with that binding (`withCallableBinding()`): a
 * declaration of the same name in another scope does not change the answer.
 * A head with an inferred or unknown type, or with a type that a function
 * can have, is skipped before the call is boxed again. The boxing of the
 * call decides for the other heads (`S(B)` with `S` declared `set<number>`
 * is a valid application), so the rule is stated once, where `box.ts` makes
 * the error.
 */
function callOfDataSymbolError(
  ce: ComputeEngine,
  e: Expression
): Expression | undefined {
  if (!isFunction(e) || e.operatorDefinition !== undefined) return undefined;
  // A free call head (`isFreeCallHead()`, `binding-unit.ts`) has no
  // definition of its own: it reads the value definition that its name
  // resolves to now.
  const read = readBinding(e);
  const own = read !== undefined && 'value' in read ? read.value : undefined;
  if (own === undefined) return undefined;
  const binding = callableBindingInContext(ce, e.operator, { value: own });
  if (binding === undefined || !isValueDef(binding)) return undefined;
  const type = binding.value.type;
  if (
    binding.value.inferredType ||
    type.isUnknown ||
    type.couldMatch('function')
  )
    return undefined;
  const boxedAgain = withCallableBinding(e, () =>
    ce.function(e.operator, e.ops)
  );
  return isExpectedFunctionError(boxedAgain) ? boxedAgain : undefined;
}

/**
 * The `expected-function` error that is the value of `expression` when it
 * holds a call whose head became a data symbol after the call was boxed
 * (`callOfDataSymbolError()`), or `undefined`. `expression` is the node of
 * an operator that reads its first operand without evaluating it (`D`,
 * `Limit`, `NLimit`, `NIntegrate`), and the evaluate handler of that operator
 * returns this error in place of its own value.
 *
 * Such an operator gives a value for the call: `D` differentiates `g(x)` to
 * `Apply(Derivative(g, 1), x)`, and `Limit`, `NLimit` and `NIntegrate`
 * sample it and give `NaN`. The same expression boxed after the declaration
 * holds the error in place of the call, and the error is its value before
 * the handler runs. The error returned here is that value: the error of the
 * first such call that an error walk reaches (`errorValueWhere()`), with the
 * same breadcrumb frames.
 *
 * A call below a selecting operator is not reached, because the error is
 * then not the value of the expression boxed after the declaration before
 * its handler runs: the call in `If(x > 2, g(x), x^x)` is not demanded over
 * `[0, 1]`, so `NIntegrate` of it has a value. A call below a collection
 * literal is not reached either. When no call is reached, the handler works
 * as it does for a head with no definition. Its value can then differ from
 * the value of the expression boxed after the declaration:
 * `D(If(x > 2, g(x), x^2), x)` keeps a derivative for each branch, where the
 * expression boxed after the declaration is the error, because `D`
 * differentiates the branch that holds it.
 */
function dataSymbolCallError(
  ce: ComputeEngine,
  expression: Expression | undefined
): Expression | undefined {
  if (expression === undefined) return undefined;
  return errorValueWhere(expression, (e) => callOfDataSymbolError(ce, e));
}

/**
 * The function literal that the call `e` applies when its operator is a
 * function HELD AS A VALUE (`ce.declare('c', 'function')`, then
 * `ce.assign('c', literal)`): the value of the definition the call is bound
 * to, read through `callableBindingInContext()`, as the evaluation of the
 * call reads it. `undefined` when `e` is not such a call, or when the value
 * is not a `Function` literal.
 */
function valueHeldLiteral(e: Expression): Expression | undefined {
  if (!isFunction(e) || e.operatorDefinition !== undefined) return undefined;
  // A free call head (`isFreeCallHead()`, `binding-unit.ts`) reads the
  // value definition that its name resolves to now.
  const read = readBinding(e);
  const def = read !== undefined && 'value' in read ? read.value : undefined;
  if (def === undefined) return undefined;
  const binding = callableBindingInContext(e.engine, e.operator, {
    value: def,
  });
  if (binding === undefined || !('value' in binding)) return undefined;
  const literal = binding.value.value;
  return isFunction(literal, 'Function') ? literal : undefined;
}

/**
 * The positions at which a call `e` of a function held as a value maps over
 * a list argument: the parameters declared `broadcastable<T>`, read from the
 * signature the evaluation of the call reads (the declared signature, or the
 * type of the literal when the name is declared `function`). `undefined`
 * when no parameter maps, and when the call has more arguments than the
 * literal has parameters.
 *
 * A literal that calls itself by name declines too, as it did when its
 * signature read the evidence of its self-calls.
 */
function valueCallMapsOverLists(e: Expression): BroadcastSlotPlan | undefined {
  const literal = valueHeldLiteral(e);
  const def = e.valueDefinition;
  if (!isFunction(literal) || def === undefined || !isFunction(e))
    return undefined;
  if (callsOperator(literal.op1, e.operator)) return undefined;
  if (e.nops > literal.nops - 1) return undefined;
  const declared = def.type?.type;
  const gate =
    typeof declared === 'object' &&
    declared.kind === 'signature' &&
    !def.inferredType
      ? declared
      : literal.type.type;
  if (typeof gate === 'object' && gate.kind === 'signature' && gate.variadicArg)
    return undefined;
  return broadcastableParamSlots(gate);
}

/** Whether the position `i` of a call of plan `plan` maps a list argument
 * to its elements, each of them a value that cannot hold a list: a
 * parameter declared `broadcastable<T>` with such a `T`. */
function mapsToCells(plan: BroadcastSlotPlan, i: number): boolean {
  const slot = plan.at(i);
  return (
    slot.declared === true &&
    slot.elements !== undefined &&
    cannotHoldAList(slot.elements)
  );
}

/** True when `e` is, or holds, a call whose operator is `name`. */
function callsOperator(e: Expression, name: string): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === name) return true;
  return e.ops.some((op) => callsOperator(op, name));
}

/** The list operands of `plan`, each once. */
function planLeaves(plan: ThreadingPlan): Expression[] {
  if (plan.kind === 'leaf') return [plan.expr];
  const leaves = plan.ops.flatMap((op) => (op ? planLeaves(op) : []));
  return [...new Set(leaves)];
}

/**
 * The element `k` of the expression of `plan`: each list operand is replaced
 * by its element `k` (from `elements`), and every other node is kept, or
 * rebuilt with its binding (`rebuildWithBinding()`).
 */
function buildThreadedElement(
  ce: ComputeEngine,
  plan: ThreadingPlan,
  elements: ReadonlyMap<Expression, ReadonlyArray<Expression>>,
  k: number
): Expression {
  if (plan.kind === 'leaf') return elements.get(plan.expr)![k];
  const e = plan.expr;
  if (!isFunction(e)) return e;
  return rebuildWithBinding(
    ce,
    e,
    e.ops.map((op, i) => {
      const p = plan.ops[i];
      return p ? buildThreadedElement(ce, p, elements, k) : op;
    })
  );
}

/**
 * An evaluated integrand that is a restriction of a list by a condition on
 * the integration variable, `If(c, [e1, e2])`, is the list
 * `[If(c, e1), If(c, e2)]`: at each point the two forms have the same
 * elements, and the list form lets `integrateListIntegrand` integrate one
 * element at a time. A piecewise `Which(c1, v1, c2, v2, …)` whose values
 * include a list is distributed the same way: element k is
 * `Which(c1, v1[k], c2, v2[k], …)`, where a value that is not a list is the
 * same for every k. A product `Multiply(a, If(c, L))` (or of a `Which`)
 * whose other factors are not lists is distributed too, as
 * `[a·If(c, L1), a·If(c, L2)]`. A value of a `Which` that is itself a
 * held restriction, `Which` or product of them (a nested piecewise with an
 * undecided condition) is distributed the same way, and its element k is
 * used in element k of the outer `Which`.
 *
 * A tuple is distributed as a list is, and the result is a `Tuple`:
 * `If(c, (e1, e2))` is `(If(c, e1), If(c, e2))`. The values of a
 * `Which` that are distributed must all be lists or all be tuples.
 *
 * Nothing is distributed when the type of a condition can hold a
 * collection (a list of booleans is a mask, which a restriction and `Which`
 * already apply element by element, and a symbol declared `list<boolean>`
 * with no value can become one), when two distributed values have
 * different lengths, or when a value or another factor whose type can hold
 * a collection cannot be distributed (it would otherwise be copied whole
 * into each element). Any other value is returned unchanged.
 */
function distributeRestriction(
  ce: ComputeEngine,
  value: Expression
): Expression {
  const result = distributedElements(ce, value);
  return result ? ce.function(result.head, result.elements) : value;
}

/**
 * The elements of the distributed form of `x` (see
 * `distributeRestriction()`), and the head, `List` or `Tuple`, of that
 * form. Return `undefined` when `x` is not distributed.
 */
function distributedElements(
  ce: ComputeEngine,
  x: Expression
): { head: 'List' | 'Tuple'; elements: ReadonlyArray<Expression> } | undefined {
  const mayBeCollection = (e: Expression) => typeCouldBeCollection(e.type.type);
  const indexed = (e: Expression) =>
    isFunction(e, 'List') || isFunction(e, 'Tuple')
      ? { head: e.operator as 'List' | 'Tuple', elements: e.ops }
      : undefined;

  const restriction = restrictionParts(x);
  if (restriction !== undefined) {
    const { value: body, condition: cond } = restriction;
    const parts = indexed(body);
    if (parts === undefined || mayBeCollection(cond)) return undefined;
    return {
      head: parts.head,
      elements: parts.elements.map((e) => ce.function('If', [cond, e])),
    };
  }

  if (isFunction(x, 'Which') && x.nops >= 2 && x.nops % 2 === 0) {
    for (let i = 0; i < x.nops; i += 2)
      if (mayBeCollection(x.ops[i])) return undefined;
    // `Which` holds its values while a condition is undecided, so a value
    // such as `1/ElementMax(E, y)` is not a `List` yet. A value that is
    // transitively pure and typed as a list is evaluated here; an impure one
    // (a `Random()` draw) is left held, so that nothing is drawn for a
    // branch that is not taken.
    const values: Array<ReadonlyArray<Expression> | Expression> = [];
    let head: 'List' | 'Tuple' | undefined;
    let count = 0;
    for (let i = 1; i < x.nops; i += 2) {
      let v = x.ops[i];
      if (
        indexed(v) === undefined &&
        isTransitivelyPure(v) &&
        listIntegrandShape(v.type.type) !== undefined
      )
        v = v.evaluate();
      const parts = indexed(v) ?? distributedElements(ce, v);
      if (parts === undefined) {
        if (mayBeCollection(v)) return undefined;
        values.push(v);
        continue;
      }
      if (head === undefined) {
        head = parts.head;
        count = parts.elements.length;
      } else if (head !== parts.head || count !== parts.elements.length)
        return undefined;
      values.push(parts.elements);
    }
    if (head === undefined) return undefined;
    const elementOf = (v: ReadonlyArray<Expression> | Expression, k: number) =>
      Array.isArray(v) ? v[k] : (v as Expression);
    return {
      head,
      elements: Array.from({ length: count }, (_, k) =>
        ce.function(
          'Which',
          x.ops.map((op, i) =>
            i % 2 === 0 ? op : elementOf(values[(i - 1) / 2], k)
          )
        )
      ),
    };
  }

  if (!isFunction(x, 'Multiply')) return undefined;
  let index = -1;
  let parts:
    { head: 'List' | 'Tuple'; elements: ReadonlyArray<Expression> } | undefined;
  for (let i = 0; i < x.nops && parts === undefined; i++) {
    parts = distributedElements(ce, x.ops[i]);
    index = i;
  }
  if (parts === undefined) return undefined;
  if (x.ops.some((op, i) => i !== index && mayBeCollection(op)))
    return undefined;
  return {
    head: parts.head,
    elements: parts.elements.map((e) =>
      ce.function(
        'Multiply',
        x.ops.map((op, i) => (i === index ? e : op))
      )
    ),
  };
}

// Each coordinate already belongs to a prepared formula. A name in it
// remains a literal coefficient when the coordinates are integrated.
function componentIntegral(
  ce: ComputeEngine,
  body: Expression,
  limits: readonly Expression[]
): Expression {
  if (
    isSymbol(body) &&
    limits.every(
      (l) =>
        isFunction(l, 'Limits') && isSymbol(l.op1) && l.op1.symbol !== 'Nothing'
    )
  ) {
    const vars = limits.map((l) => (l as Expression & { op1: Expression }).op1);
    body = canonicalFunctionLiteralArguments(ce, [body, ...vars]) ?? body;
  }
  return ce.function('Integrate', [body, ...limits]);
}

/**
 * The integral of a tuple, `value`, which is the evaluated integrand of
 * `integrateListIntegrand`. The caller has shielded the integration
 * variables from their global values.
 *
 * When no bound is a list, the value is the tuple of the integrals of the
 * coordinates. When a bound is a list, the value is a list with one integral
 * of the whole tuple per element of the bound (each a tuple). Two list
 * bounds of different lengths are the `incompatible-dimensions` error, under
 * `evaluate()` and `N()` alike, as for a list integrand.
 */
function integrateTupleIntegrand(
  ce: ComputeEngine,
  value: Expression & import('../global-types.js').FunctionInterface,
  limits: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression {
  const integrate = (limits: ReadonlyArray<Expression>) => (x: Expression) => {
    const integral = componentIntegral(ce, x, limits);
    return numericApproximation ? integral.N() : integral.evaluate();
  };

  // Evaluate each bound once, and find the length of the list bounds.
  let count: number | undefined;
  const bounds: (Expression[] | undefined)[] = [];
  for (const l of limits) {
    if (!isFunction(l, 'Limits')) {
      bounds.push(undefined);
      continue;
    }
    const values = [l.op2, l.op3].map((b) =>
      sym(b) === 'Nothing'
        ? b
        : asWrittenList(ce, numericApproximation ? b.N() : b.evaluate())
    );
    for (const b of values) {
      if (!isFunction(b, 'List')) continue;
      if (count === undefined) count = b.nops;
      else if (count !== b.nops)
        return ce.error('incompatible-dimensions', `${count} vs ${b.nops}`);
    }
    bounds.push(values);
  }

  // The limits of the integral for element `i` of the list bounds. The
  // bound values computed above are used, so that a bound with side effects
  // (`Random()`) is evaluated once, and all the coordinates see one value.
  const limitsAt = (i: number) =>
    limits.map((l, k) => {
      const b = bounds[k];
      if (!isFunction(l, 'Limits') || b === undefined) return l;
      const [lo, hi] = b.map((x) =>
        isFunction(x, 'List') ? asWrittenList(ce, x.ops[i]) : x
      );
      return ce.function('Limits', [l.op1, lo, hi]);
    });

  if (count === undefined)
    return ce.function('Tuple', value.ops.map(integrate(limitsAt(0))));

  // A bound that is a list of lists (a matrix): its element `i` is a list
  // too, and the integral of the whole tuple up to it is a list of tuples,
  // one for each number of the bound.
  const results: Expression[] = [];
  for (let i = 0; i < count; i++) {
    const at = limitsAt(i);
    const nested = at.some(
      (l) =>
        isFunction(l, 'Limits') &&
        (isFunction(l.op2, 'List') || isFunction(l.op3, 'List'))
    );
    results.push(
      nested
        ? integrate(at)(value)
        : ce.function('Tuple', value.ops.map(integrate(at)))
    );
  }
  return ce.function('List', results);
}

/**
 * Iterated numeric quadrature for a multi-limit `Integrate`, e.g.
 * `Integrate(f, Limits(x, 0, 3), Limits(y, 0, 2))`. Limits follow the
 * Mathematica iterator convention (matching the symbolic path): the FIRST
 * limit is the OUTERMOST integral, so the bounds of limit i may reference the
 * variables of limits 0..i−1 (`Integrate(1, Limits(x,0,1), Limits(y,0,x))` is
 * the triangle, ½). A bound that references its own or a LATER (inner)
 * integration variable, or that otherwise fails to numericize, declines
 * (returns `undefined`, keeping the integral symbolic) rather than
 * integrating wrongly.
 *
 * `evaluatedBounds`, when given, holds for each limit the values of its lower
 * and upper bounds that the caller already computed with `.N()`. A bound
 * whose value is a real number, or that does not reference an integration
 * variable, uses that value, and is not evaluated again. The caller evaluates
 * a bound where no integration variable has a value, so a symbol of a bound
 * with a real value that has the name of a variable has the binding of an
 * enclosing scope. Reusing the value is necessary when a bound has side
 * effects: a bound
 * `Random()` must use the same draw that the caller saw, and must not
 * consume a second one.
 */
/**
 * The point at fraction `s` (in `(0, 1)`) of the range between `lo` and
 * `hi`, for the grid of `dependentPoleScan`. A finite range is divided
 * linearly. An infinite bound uses the transform of the quadrature
 * (`adaptiveQuadrature`): `lo + s/(1 − s)` for `[lo, +∞)`,
 * `hi − s/(1 − s)` for `(−∞, hi]`, and `u/(1 − u²)` with `u = 2s − 1` for
 * `(−∞, +∞)`. The bounds may be in either order.
 */
function scanPoint(lo: number, hi: number, s: number): number {
  const loInf = !Number.isFinite(lo);
  const hiInf = !Number.isFinite(hi);
  if (!loInf && !hiInf) return lo + s * (hi - lo);
  if (loInf && hiInf) {
    const u = 2 * s - 1;
    return u / (1 - u * u);
  }
  const finite = loInf ? hi : lo;
  const infinite = loInf ? lo : hi;
  return finite + Math.sign(infinite) * (s / (1 - s));
}

/**
 * A finite range inside the range between `lo` and `hi`, with the same
 * orientation, for the interior-pole check of `dependentPoleScan`. The check
 * accepts an infinite bound, but then also tests the integrand at points far
 * past the grid, and the scan needs only the poles near the grid. A finite
 * bound is kept. An infinite bound is
 * replaced by a point `1024·max(1, |b|)` past the other bound `b`, or by
 * `±1024` when both bounds are infinite: the points of the grid of a
 * dimension with an infinite range (`scanPoint`) are within `±63` of its
 * finite bound, so a pole that moves with them stays inside the cut range.
 */
function finiteScanRange(lo: number, hi: number): [number, number] {
  const loInf = !Number.isFinite(lo);
  const hiInf = !Number.isFinite(hi);
  if (!loInf && !hiInf) return [lo, hi];
  if (loInf && hiInf) return [Math.sign(lo) * 1024, Math.sign(hi) * 1024];
  const finite = loInf ? hi : lo;
  const cut =
    finite + Math.sign(loInf ? lo : hi) * 1024 * Math.max(1, Math.abs(finite));
  return loInf ? [cut, hi] : [lo, cut];
}

/**
 * The expressions in `e` that can be zero where `e` is unbounded: the
 * divisor of a `Divide` and the base of a `Power` with a negative numeric
 * exponent, with a `Negate`, `Sqrt`, `Abs` or a positive numeric power
 * removed, and each factor of a product taken separately. For
 * `1/√((x − a)² + (y − b)²)` the result is `[(x − a)² + (y − b)²]`.
 * `budget` limits the number of nodes that are visited; the result is
 * `undefined` when the walk uses all of it.
 */
function singularBases(
  e: Expression,
  budget = { nodes: 400 }
): Expression[] | undefined {
  const bases: Expression[] = [];
  const addBase = (d: Expression): void => {
    if (!isFunction(d)) return;
    if (d.operator === 'Multiply') {
      for (const factor of d.ops) addBase(factor);
      return;
    }
    if (
      d.operator === 'Negate' ||
      d.operator === 'Sqrt' ||
      d.operator === 'Abs'
    ) {
      addBase(d.op1);
      return;
    }
    if (d.operator === 'Power') {
      const exponent = d.op2;
      if (isNumber(exponent) && exponent.isNumberLiteral && exponent.re > 0)
        addBase(d.op1);
      return;
    }
    bases.push(d);
  };
  const walk = (x: Expression): boolean => {
    if (budget.nodes-- <= 0) return false;
    if (!isFunction(x)) return true;
    if (x.operator === 'Divide') addBase(x.op2);
    else if (x.operator === 'Power') {
      const exponent = x.op2;
      if (isNumber(exponent) && exponent.isNumberLiteral && exponent.re < 0)
        addBase(x.op1);
    }
    return x.ops.every(walk);
  };
  return walk(e) ? bases : undefined;
}

/**
 * The point where `base` is zero, when `base` is a positive definite
 * quadratic polynomial in the two variables `vars` and that point is in the
 * closed box `box` (the bounds of each variable, in either order). An
 * example is `(x − 1/64)² + (y − 1/64)²`, which is zero only at
 * `(1/64, 1/64)`.
 *
 * The point is found with floating-point numbers: the values of `base` at
 * six points of the box give the coefficients of the quadratic, and two
 * more points check that `base` is near that quadratic. The coordinates are
 * then approximated by rational numbers. The point is kept only when the
 * exact evaluation of `base` there is exactly zero, and when the exact
 * values of `base` on a grid around the point prove that `base` is the
 * quadratic form below. Thus the result is exact, and the variables can be
 * shifted to the point without a rounding error (see
 * `integrateAroundSingularPoint`). A divisor with floating-point
 * coefficients passes only when its exact evaluation gives these values with
 * no rounding error, as `(x − 0.3)² + (y − 0.3)²` does.
 *
 * The result has the exact coordinates and `quadratic`, the form
 * `½·uᵀ·H·u` that is equal to `base` at the point plus `u`, with the exact
 * Hessian `H` of `base`. The result is `undefined` in every other case.
 */
function quadraticZeroPoint(
  ce: ComputeEngine,
  base: Expression,
  vars: readonly [string, string],
  box: readonly [readonly [number, number], readonly [number, number]]
): { point: [Expression, Expression]; quadratic: Expression } | undefined {
  const [x, y] = vars;
  if (polynomialDegree(base, x) !== 2 || polynomialDegree(base, y) !== 2)
    return undefined;
  if (base.symbols.some((s) => s !== x && s !== y)) return undefined;
  // The samples below evaluate `base`, so an effect in it (`Random()`) would
  // run more times than the quadrature runs it.
  if (!isTransitivelyPure(base)) return undefined;

  // The value of `base` at the point `(s, t)` of the box, in coordinates
  // that are 0 at the center of the box and ±1 at its edges.
  const center = box.map(([lo, hi]) => (lo + hi) / 2);
  const half = box.map(([lo, hi]) => Math.abs(hi - lo) / 2);
  const at = (s: number, t: number): number =>
    base
      .subs({
        [x]: ce.number(center[0] + half[0] * s),
        [y]: ce.number(center[1] + half[1] * t),
      })
      .N().re;
  const f00 = at(0, 0);
  const f10 = at(1, 0);
  const fm10 = at(-1, 0);
  const f01 = at(0, 1);
  const f0m1 = at(0, -1);
  const f11 = at(1, 1);
  const b0 = (f10 - fm10) / 2;
  const b1 = (f01 - f0m1) / 2;
  const h00 = f10 + fm10 - 2 * f00;
  const h11 = f01 + f0m1 - 2 * f00;
  const h01 = f11 - f10 - f01 + f00;
  const quadraticAt = (s: number, t: number) =>
    f00 + b0 * s + b1 * t + (h00 * s * s + 2 * h01 * s * t + h11 * t * t) / 2;
  const samples = [f00, f10, fm10, f01, f0m1, f11];
  if (!samples.every(Number.isFinite)) return undefined;
  const scale = Math.max(...samples.map(Math.abs));
  if (!(scale > 0)) return undefined;
  for (const [s, t] of [
    [0.3711, -0.6143],
    [-0.8292, 0.2875],
  ]) {
    const value = at(s, t);
    if (!(Math.abs(value - quadraticAt(s, t)) <= 1e-9 * scale))
      return undefined;
  }
  // Positive definite: the quadratic has one minimum, at `−H⁻¹·b`.
  const det = h00 * h11 - h01 * h01;
  if (!(h00 > 0 && det > 1e-12 * h00 * h11)) return undefined;
  const s = -(h11 * b0 - h01 * b1) / det;
  const t = -(h00 * b1 - h01 * b0) / det;
  if (!(Math.abs(quadraticAt(s, t)) <= 1e-9 * scale)) return undefined;

  // The exact point, and a check that it is in the box.
  const point: Expression[] = [];
  for (const [i, value] of [
    center[0] + half[0] * s,
    center[1] + half[1] * t,
  ].entries()) {
    const r = rationalize(value, 1e-10 * Math.max(1, Math.abs(value), half[i]));
    const exact = ce.number(r);
    const [lo, hi] = box[i];
    const v = exact.re;
    if (!(v >= Math.min(lo, hi) && v <= Math.max(lo, hi))) return undefined;
    point.push(exact);
  }
  const exactAt = (dx: number, dy: number): Expression =>
    base
      .subs({
        [x]: ce.function('Add', [point[0], ce.number(dx)]),
        [y]: ce.function('Add', [point[1], ce.number(dy)]),
      })
      .evaluate();
  // `isSame`, not `is`: `is(0)` accepts a value within the tolerance of the
  // engine, such as `10⁻¹²`, and a divisor `r² + 10⁻¹²` must not be replaced
  // by `r²`.
  if (!exactAt(0, 0).isSame(ce.Zero)) return undefined;

  // The second derivatives of `base`, from its values at the point moved by
  // 1 in each variable, if `base` is the quadratic form (checked below).
  const vx = exactAt(1, 0);
  const vy = exactAt(0, 1);
  const hxx = ce.function('Add', [vx, exactAt(-1, 0)]).evaluate();
  const hyy = ce.function('Add', [vy, exactAt(0, -1)]).evaluate();
  const hxy = ce
    .function('Subtract', [exactAt(1, 1), ce.function('Add', [vx, vy])])
    .evaluate();
  if (![hxx, hyy, hxy].every((h) => isNumber(h) && Number.isFinite(h.re)))
    return undefined;
  const quadratic = ce.function('Add', [
    ce.function('Multiply', [
      ce.Half,
      hxx,
      ce.function('Power', [ce.symbol(x), ce.number(2)]),
    ]),
    ce.function('Multiply', [hxy, ce.symbol(x), ce.symbol(y)]),
    ce.function('Multiply', [
      ce.Half,
      hyy,
      ce.function('Power', [ce.symbol(y), ce.number(2)]),
    ]),
  ]);
  // A proof that `base` at the point plus `u` is the quadratic form, for
  // every `u`. The difference of the two is a polynomial of degree 2 or less
  // in each variable, since `base` is one (checked at the start). Such a
  // polynomial is zero when it is zero at the nine points of the grid
  // `{−1, 0, 1}²`. The floating-point checks above do not prove this: in a
  // box of width 10⁻⁵, the term `(x − a)²·(y − a)²` of
  // `(x − a)² + (y − a)² + (x − a)²·(y − a)²` is below their tolerance, but
  // it changes `hxy` from 0 to 1.
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      const difference = ce
        .function('Subtract', [
          exactAt(dx, dy),
          quadratic.subs({ [x]: ce.number(dx), [y]: ce.number(dy) }),
        ])
        .evaluate();
      if (!difference.isSame(ce.Zero)) return undefined;
    }
  }
  return { point: [point[0], point[1]], quadratic };
}

/**
 * The largest number of singular points at which
 * `integrateAroundSingularPoint` cuts a box. With `n` points, the box has
 * up to `(n + 1)²` parts, plus three for each part cut again at its center.
 */
const MAX_SINGULAR_POINTS = 4;

/**
 * The double integral of `body` over the box `box` (the bounds of the two
 * variables `vars`, in either order), computed as the sum of the integrals
 * over the parts of the box around its singular points, or `undefined` when
 * the integrand has no such point in the box or a part has no result.
 *
 * A singular point is the zero of a positive definite quadratic divisor,
 * such as `1/√((x − a)² + (y − b)²)` at `(a, b)` (see `quadraticZeroPoint`).
 * The integral of `r^(−p)` near such a point is finite when `p < 2`, but the
 * nested quadrature of `nIntegrateMultiple` fails on it: the inner integral
 * on the line through the point diverges, and next to the point the inner
 * integrand has a peak that is too narrow to resolve.
 *
 * Thus the box is cut at each coordinate of each singular point, so that
 * each singular point is a corner of each part that touches it. A part
 * whose corners hold two or more singular points (two points on a diagonal,
 * or on one line) is cut again at its center: each of its four quarters then
 * has at most one singular point, at a corner. For the singular points
 * `(1/4, 1/4)` and `(1/2, 1/2)` of the unit square, the cuts are at `1/4` and
 * `1/2` in each variable, and the square `[1/4, 1/2]²` between the two points
 * is cut again at `3/8`.
 *
 * In a part with a singular corner, the variables are shifted so that the
 * corner is at the origin. The shift is made on the expression, with exact
 * coordinates, and the divisor of that point is replaced by its exact
 * quadratic form in the shifted variables: with the shift made on
 * floating-point numbers, `x − 0.3` is exactly zero for each `x` nearer to
 * `0.3` than about `5·10⁻¹⁷`, and the integrand is infinite at the
 * quadrature nodes next to the corner. The other divisors are shifted too,
 * but they are not zero in that part, so their rounding error is small.
 * Two divisors that are zero at the same point give `undefined`: the one
 * that is not replaced would keep the rounding error at the corner.
 *
 * Each part is integrated by `nIntegrateMultiple`. The result is the sum of
 * the estimates and of the errors of the parts; an infinite part gives its
 * infinity, two infinities of different signs or a `NaN` part give `NaN`. A
 * part that has no result, or that has a complex value, gives `undefined`,
 * and the caller then integrates the whole box as before. More than
 * `MAX_SINGULAR_POINTS` singular points also give `undefined`, since the
 * number of parts grows as the square of the number of points.
 */
function integrateAroundSingularPoint(
  ce: ComputeEngine,
  body: Expression,
  vars: readonly [string, string],
  box: readonly [readonly [number, number], readonly [number, number]]
): Expression | undefined {
  if (!box.every(([lo, hi]) => Number.isFinite(lo) && Number.isFinite(hi)))
    return undefined;
  const bases = singularBases(body);
  if (bases === undefined) return undefined;
  type SingularPoint = NonNullable<ReturnType<typeof quadraticZeroPoint>> & {
    base: Expression;
    coordinates: [number, number];
  };
  const points: SingularPoint[] = [];
  const seen: Expression[] = [];
  for (const candidate of bases) {
    if (!candidate.has(vars[0]) || !candidate.has(vars[1])) continue;
    if (seen.some((b) => candidate.isSame(b))) continue;
    seen.push(candidate);
    const zero = quadraticZeroPoint(ce, candidate, vars, box);
    if (zero === undefined) continue;
    // A second divisor that is zero at the same point would keep the
    // rounding error of the shift, since only one divisor is replaced by its
    // exact form.
    if (points.some((p) => p.point.every((c, i) => c.isSame(zero.point[i]))))
      return undefined;
    if (points.length === MAX_SINGULAR_POINTS) return undefined;
    points.push({
      ...zero,
      base: candidate,
      coordinates: [zero.point[0].re, zero.point[1].re],
    });
  }
  if (points.length === 0) return undefined;

  // The cuts of each dimension, in the order of its bounds: the lower bound,
  // the coordinates of the points strictly between the bounds, and the upper
  // bound.
  const cuts = box.map(([lo, hi], i): number[] => {
    const direction = Math.sign(hi - lo);
    const inside = [...new Set(points.map((p) => p.coordinates[i]))]
      .filter((c) => c !== lo && c !== hi)
      .sort((a, b) => direction * (a - b));
    return [lo, ...inside, hi];
  });
  // The parts of the box, each with the index of the singular point at one
  // of its corners, or -1 when it has none.
  type Part = { x: [number, number]; y: [number, number]; corner: number };
  const parts: Part[] = [];
  const cornersOf = (x: [number, number], y: [number, number]): number[] => {
    const corners: number[] = [];
    for (const [k, { coordinates }] of points.entries())
      if (x.includes(coordinates[0]) && y.includes(coordinates[1]))
        corners.push(k);
    return corners;
  };
  for (let i = 1; i < cuts[0].length; i++) {
    for (let j = 1; j < cuts[1].length; j++) {
      const x: [number, number] = [cuts[0][i - 1], cuts[0][i]];
      const y: [number, number] = [cuts[1][j - 1], cuts[1][j]];
      // A part of zero width, when the two bounds of a dimension are equal,
      // adds 0. It is left out: on the line through a singular point, the
      // inner integral diverges, and the quadrature of the part could give
      // `0·∞`, which is `NaN`.
      if (x[0] === x[1] || y[0] === y[1]) continue;
      const corners = cornersOf(x, y);
      if (corners.length <= 1) {
        parts.push({ x, y, corner: corners[0] ?? -1 });
        continue;
      }
      const xm = (x[0] + x[1]) / 2;
      const ym = (y[0] + y[1]) / 2;
      for (const qx of [
        [x[0], xm],
        [xm, x[1]],
      ] as [number, number][]) {
        for (const qy of [
          [y[0], ym],
          [ym, y[1]],
        ] as [number, number][])
          parts.push({ x: qx, y: qy, corner: cornersOf(qx, qy)[0] ?? -1 });
      }
    }
  }
  // One point, already at the origin and at a corner of the box: the
  // quadrature of the whole box resolves it.
  if (parts.length === 1 && points[0].point.every((p) => p.isSame(ce.Zero)))
    return undefined;

  // The integrand of each part: shifted to the singular point at its
  // corner, or, for a part with no singular corner, not shifted.
  const shiftedFns: Expression[] = [];
  for (const { point, quadratic, base } of points) {
    const shift = Object.fromEntries(
      vars.map((v, i) => [v, ce.function('Add', [ce.symbol(v), point[i]])])
    );
    const shiftedBase = base.subs(shift);
    const shiftedBody = body.subs(shift);
    // The shifted divisor is already the quadratic form when the point is
    // the origin (`x² + y²`): there is nothing to replace, and `replace()`
    // gives `null`. Otherwise the divisor must be gone from the shifted
    // integrand, or the rounding error of the shift stays.
    let replaced: Expression | null = shiftedBody;
    if (!shiftedBase.isSame(quadratic)) {
      replaced = shiftedBody.replace(
        { match: shiftedBase, replace: quadratic },
        { recursive: true }
      );
      if (replaced === null) return undefined;
      let left = false;
      const visit = (e: Expression): void => {
        if (left) return;
        if (e.isSame(shiftedBase)) left = true;
        else if (isFunction(e)) e.ops.forEach(visit);
      };
      visit(replaced);
      if (left) return undefined;
    }
    shiftedFns.push(ce.expr(['Function', replaced, ...vars]));
  }
  const unshiftedFn = ce.expr(['Function', body, ...vars]);

  let estimate = 0;
  let error = 0;
  let infinity = 0;
  let noValue = false;
  for (const part of parts) {
    const fn = part.corner < 0 ? unshiftedFn : shiftedFns[part.corner];
    const [px, py] = part.corner < 0 ? [0, 0] : points[part.corner].coordinates;
    const [a, b] = part.x.map((v) => v - px);
    const [c, d] = part.y.map((v) => v - py);
    const r = nIntegrateMultiple(
      ce,
      fn,
      [
        ce.function('Limits', [ce.symbol(vars[0]), ce.number(a), ce.number(b)]),
        ce.function('Limits', [ce.symbol(vars[1]), ce.number(c), ce.number(d)]),
      ],
      undefined,
      false
    );
    if (r === undefined) return undefined;
    const value = isFunction(r, 'Measurement') ? r.op1 : r;
    if (!isNumber(value) || value.im !== 0) return undefined;
    if (Number.isNaN(value.re)) noValue = true;
    else if (!Number.isFinite(value.re)) {
      const sign = Math.sign(value.re);
      if (infinity !== 0 && infinity !== sign) noValue = true;
      infinity = sign;
    } else {
      estimate += value.re;
      if (isFunction(r, 'Measurement')) error += r.op2.re;
    }
  }
  if (noValue) return ce.NaN;
  if (infinity !== 0)
    return infinity > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
  return measurementFromParts(ce, { estimate, error });
}

/**
 * The numeric value of a nested double integral, `∫_a^b (∫_c^d f dy) dx`,
 * when its integrand is singular at one or more points of the box (see
 * `integrateAroundSingularPoint`), or `undefined` in every other case.
 *
 * `fnExpr` is the integrand of the outer integral, a `Function` literal of
 * `variable`, and `lower` and `upper` are the bounds of the outer integral.
 * The body of `fnExpr` must be one `Integrate` with one limit, whose bounds
 * are pure and do not depend on either variable. LaTeX gives this form for
 * `\int_0^1\int_0^1 f\,dy\,dx`. The one-limit quadrature of the outer
 * integral evaluates the inner integral at each of its nodes, and it gives
 * `NaN` when the integrand is singular at a point: the inner integral is
 * infinite on the line through the point.
 */
function nestedSingularPointIntegral(
  ce: ComputeEngine,
  fnExpr: Expression,
  variable: string,
  lower: number,
  upper: number
): Expression | undefined {
  if (!isFunction(fnExpr, 'Function')) return undefined;
  const inner = liftIntegrand(fnExpr);
  if (!isFunction(inner, 'Integrate') || inner.nops !== 2) return undefined;
  const limit = inner.op2;
  if (!isFunction(limit, 'Limits')) return undefined;
  const innerVar = sym(limit.op1);
  if (!innerVar || innerVar === 'Nothing' || innerVar === variable)
    return undefined;
  const g = inner.op1;
  if (!isFunction(g, 'Function')) return undefined;
  const params = g.ops.slice(1).map((p) => functionLiteralParameterName(p));
  if (params.length !== 1 || params[0] !== innerVar) return undefined;
  // A bound that is not pure (`Random()`) must be evaluated only once, by
  // the route that integrates.
  const bounds = [limit.op2, limit.op3];
  if (bounds.some((b) => b.has([variable, innerVar]) || !isTransitivelyPure(b)))
    return undefined;
  const [c, d] = bounds.map((b) => b.N().re);
  const names = [variable, innerVar];
  return withValueShield(ce, names, () =>
    integrateAroundSingularPoint(
      ce,
      withAssignedValues(ce, liftIntegrand(g), names),
      [variable, innerVar],
      [
        [lower, upper],
        [c, d],
      ]
    )
  );
}

function nIntegrateMultiple(
  ce: ComputeEngine,
  f: Expression,
  limits: ReadonlyArray<Expression>,
  evaluatedBounds?: ReadonlyArray<ReadonlyArray<Expression>>,
  splitAtSingularPoint = true
): Expression | undefined {
  const vars: string[] = [];
  // The variables of the limits that name no variable and that the integrand
  // has no parameter for. The integrand does not depend on them.
  const constantVars = new Set<string>();
  for (const [d, l] of limits.entries()) {
    if (!isFunction(l)) return undefined;
    let v = sym(l.op1);
    // A limit that names no variable reads it from the parameters of the
    // integrand, as the exact route does (`implicitIntegrationVariable`).
    // When the integrand has no parameter for it, the integrand is constant
    // in that dimension, and the dimension gets a variable that the
    // integrand does not read.
    if (v === 'Nothing') {
      const implicit = implicitIntegrationVariable(f, limits, d);
      if (implicit === null) return undefined;
      v = implicit;
      if (v === undefined) {
        v = unusedVariableName([f, ...limits], constantVars);
        constantVars.add(v);
      }
    }
    if (!v) return undefined;
    vars.push(v);
  }

  // Each bound becomes a function of the OUTER integration values (in limit
  // order). A constant bound ignores them; a dependent one is wrapped in a
  // `Function` of the outer variables — the literal's parameter binding also
  // shields a same-named global assignment, as for the integrand itself.
  type BoundFn = (outer: ReadonlyArray<number>) => number;
  // The bound functions that read no integration variable.
  const constantBounds = new Set<BoundFn>();
  const constant = (c: number): BoundFn => {
    const fn: BoundFn = () => c;
    constantBounds.add(fn);
    return fn;
  };
  const mkBound = (
    b: Expression,
    d: number,
    value: Expression | undefined
  ): BoundFn | undefined => {
    // A bound whose value the caller computed as a real number reads no
    // integration variable: the scope of `Integrate` gives a variable no
    // value. Its symbols can still have the name of a variable, with the
    // binding of an enclosing scope (the upper bound `x` of `Limits(x, 0, x)`
    // after `x := 5`), and the tests by name below would refuse them.
    if (value !== undefined && isNumber(value) && value.im === 0) {
      const c = value.re;
      if (!isNaN(c)) return constant(c);
    }
    const syms = b.symbols;
    if (syms.some((s) => vars.indexOf(s) >= d)) return undefined;
    if (syms.some((s) => vars.includes(s))) {
      const fn = ce.expr(['Function', b, ...vars.slice(0, d)]);
      const compiledB = implicitCompile(ce, fn, 'multiple-integral-bound');
      if (compiledB?.success) {
        const run = compiledB.run as (...args: number[]) => number;
        return (outer) => run(...outer);
      }
      const app = applicable(fn);
      return (outer) => app(outer.map((x) => ce.number(x)))?.re ?? NaN;
    }
    const c = (value ?? b.N()).re;
    if (isNaN(c)) return undefined;
    return constant(c);
  };

  const boundFns: [BoundFn, BoundFn][] = [];
  for (let d = 0; d < limits.length; d++) {
    const l = limits[d];
    if (!isFunction(l)) return undefined;
    const values = evaluatedBounds?.[d];
    const lower = mkBound(l.op2, d, values?.[0]);
    const upper = mkBound(l.op3, d, values?.[1]);
    if (!lower || !upper) return undefined;
    boundFns.push([lower, upper]);
  }

  let fnExpr =
    f.operator === 'Function' ? f : ce.expr(['Function', f, ...vars]);

  // The values of the variables of the program that have the name of an
  // integration variable are hidden here. A name of the integrand whose value
  // reads one of them (`c` with `c := x + 1` and `x := 1`) gets its number, so
  // that the samples have a value.
  if (isFunction(fnExpr, 'Function')) {
    const written = withAssignedValues(ce, fnExpr.op1, vars, true);
    if (written !== fnExpr.op1) {
      if (transitiveUnknowns(written, new Set(vars)).length > 0)
        return undefined;
      fnExpr = ce.function('Function', [written, ...fnExpr.ops.slice(1)]);
    }
  }

  // Map each integration variable to its parameter slot: a user-supplied
  // `Function` may list its parameters in a different order than the limits.
  // A variable with no parameter slot, a duplicated variable, or a spare
  // parameter (which would be left unbound) all decline. The variable of a
  // dimension in which the integrand is constant (`constantVars`) and that
  // is not a parameter gets a slot after the parameters: the integrand is
  // called with that argument too, and does not read it.
  const params = isFunction(fnExpr)
    ? fnExpr.ops.slice(1).map((p) => functionLiteralParameterName(p))
    : [];
  const extraVars = vars.filter(
    (v) => constantVars.has(v) && !params.includes(v)
  );
  const slots = vars.map((v) =>
    params.includes(v)
      ? params.indexOf(v)
      : extraVars.includes(v)
        ? params.length + extraVars.indexOf(v)
        : -1
  );
  if (
    params.length + extraVars.length !== vars.length ||
    slots.some((i) => i < 0) ||
    new Set(slots).size !== slots.length
  )
    return undefined;

  // A pole strictly inside a dimension whose bounds are CONSTANT diverges
  // the whole iterated integral, whatever the other variables do — and the
  // nested quadrature below would report a confident finite `Measurement`
  // for it, exactly as the single-limit path used to. `interiorPoleVerdict`
  // substitutes only the dimension's own variable, so with any other
  // integration variable left in the integrand its samples are not numbers
  // and it answers `undefined` (no claim): only a divergence the integrand
  // exhibits in that variable alone is reported. Two dimensions that each
  // diverge in different directions leave the integral without a value.
  // The values of assigned symbols other than the integration variables are
  // substituted, since the compiled integrand reads them (see
  // `withAssignedValues`).
  const body = withAssignedValues(
    ce,
    isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr,
    vars
  );
  //
  // The verdict of one dimension has the orientation of that dimension's
  // bounds only. Each other dimension with reversed bounds negates the
  // integral again: `∫₂⁰ ∫₀² (y − 1)⁻² dy dx` is `−∞`. A dimension whose
  // bounds depend on another integration variable has no single
  // orientation, so the direction of the divergence is then unknown. The
  // test is on the bound functions, not on the names of the symbols of a
  // bound: a symbol with the name of a variable can have the binding of an
  // enclosing scope (see `mkBound`).
  const orientations = boundFns.map(([lower, upper]): number | undefined =>
    constantBounds.has(lower) && constantBounds.has(upper)
      ? Math.sign(upper([]) - lower([]))
      : undefined
  );
  // The value of the integral from the verdicts of `check` for each
  // dimension, or `undefined` when no dimension has a verdict.
  // `interiorPoleVerdict` is checked before the quadrature;
  // `endpointPoleVerdict` (a pole AT a bound) only after the quadrature found
  // a divergence, since it cannot tell an integrable singularity of order
  // close to 1 from a pole.
  const poleValue = (
    check: typeof interiorPoleVerdict
  ): Expression | undefined => {
    let verdict: PoleVerdict | undefined;
    for (let d = 0; d < vars.length; d++) {
      const l = limits[d];
      if (!isFunction(l)) continue;
      if (orientations[d] === undefined) continue;
      // The values of the bounds, which are constant here: a bound symbol
      // with the name of `vars[d]` is not that variable.
      let v = check(body, vars[d], boundFns[d][0]([]), boundFns[d][1]([]), ce);
      if (v === undefined) continue;
      if (v.sign === 'positive' || v.sign === 'negative') {
        let flip = 1;
        for (let e = 0; e < vars.length; e++) {
          if (e === d) continue;
          const o = orientations[e];
          // A dimension of zero length: the integral is over a set of zero
          // measure, as for structurally equal bounds, which give 0.
          if (o === 0) return ce.Zero;
          if (o === undefined || Number.isNaN(o)) flip = 0;
          else flip *= o;
        }
        if (flip === 0) v = { sign: 'unknown' };
        else if (flip === -1)
          v = { sign: v.sign === 'positive' ? 'negative' : 'positive' };
      }
      verdict =
        verdict === undefined || verdict.sign === v.sign
          ? v
          : { sign: 'mixed' };
    }
    if (verdict === undefined) return undefined;
    return verdict.sign === 'positive'
      ? ce.PositiveInfinity
      : verdict.sign === 'negative'
        ? ce.NegativeInfinity
        : ce.NaN;
  };
  const interior = poleValue(interiorPoleVerdict);
  if (interior !== undefined) return interior;

  // A double integral over a box whose integrand is singular at one or more
  // points, such as `((x − a)² + (y − b)²)^(−1/2)` at `(a, b)`: the box is
  // cut at the points and each part is integrated with at most one point,
  // at a corner (see
  // `integrateAroundSingularPoint`). The parts are integrated with this
  // function, with `splitAtSingularPoint` false, so that they are not cut
  // again.
  if (
    splitAtSingularPoint &&
    vars.length === 2 &&
    constantVars.size === 0 &&
    orientations.every((o) => o === 1 || o === -1)
  ) {
    const box = boundFns.map(
      ([lower, upper]) => [lower([]), upper([])] as const
    );
    const split = integrateAroundSingularPoint(
      ce,
      body,
      [vars[0], vars[1]],
      [box[0], box[1]]
    );
    if (split !== undefined) return split;
  }

  // A pole whose location depends on another integration variable:
  // `∫₀¹⁰ ∫₃⁴ (y − x)⁻² dx dy` has, for each `y` in `(3, 4)`, a pole at
  // `x = y`. `poleValue` cannot see it, because the samples of the integrand
  // in one variable are not numbers while the other variables are free. Here
  // the other variables are given the values of a grid of points of their
  // ranges (the centers of 32 equal cells for two dimensions, of 8 × 8 for
  // three), and the interior-pole check runs on the remaining variable at
  // each point. The scan runs only when every bound is constant and there are
  // at most three dimensions, which keeps its cost bounded; it is cheap when
  // the integrand has no denominator, since there is then no candidate site
  // to sample.
  //
  // The result is the number of points with a proven pole that is also at a
  // second point of their cell (see below), and the sign of all the points
  // with a proven pole, with the orientation of the other dimensions:
  // `mixed` when two points
  // disagree, or when the integrand changes sign across the pole at one
  // point (the inner integral then has no value).
  //
  // A dimension with an infinite bound is handled in two ways. As one of the
  // other variables, its grid is placed on `[0, 1)` and mapped onto the
  // range by the transform of the quadrature, `lo + s/(1 − s)` (see
  // `scanPoint`): for `Limits(y, 0, +∞)` the points go from `y = 0.016` to
  // `y = 63`. As the variable checked for a pole, its range is cut to a
  // finite one (see `finiteScanRange`): a pole proven inside the cut range
  // is inside the whole range, with the same orientation.
  const dependentPoleScan = ():
    { proven: number; sign: 'positive' | 'negative' | 'mixed' } | undefined => {
    if (vars.length < 2 || vars.length > 3) return undefined;
    if (orientations.some((o) => o === undefined || o === 0 || Number.isNaN(o)))
      return undefined;
    const perDimension = vars.length === 2 ? 32 : 8;
    let sign: 'positive' | 'negative' | 'mixed' | undefined;
    let proven = 0;
    for (let d = 0; d < vars.length; d++) {
      const l = limits[d];
      if (!isFunction(l)) continue;
      const others = vars.map((_, e) => e).filter((e) => e !== d);
      if (!others.some((e) => body.has(vars[e]))) continue;
      const flip = others.reduce((product, e) => product * orientations[e]!, 1);
      const count = perDimension ** others.length;
      const [lower, upper] = finiteScanRange(
        boundFns[d][0]([]),
        boundFns[d][1]([])
      );
      // The values of the other variables at the grid point `k`, moved by
      // `shifts[j]` (a fraction of a cell) from the center of the cell in
      // the `j`-th other dimension.
      const pointValues = (
        k: number,
        shifts: readonly number[]
      ): Record<string, number> => {
        const values: Record<string, number> = {};
        let rest = k;
        others.forEach((e, j) => {
          const i = rest % perDimension;
          rest = Math.floor(rest / perDimension);
          values[vars[e]] = scanPoint(
            boundFns[e][0]([]),
            boundFns[e][1]([]),
            (i + 0.5 + shifts[j]) / perDimension
          );
        });
        return values;
      };
      const boxed = (values: Record<string, number>) =>
        Object.fromEntries(
          Object.entries(values).map(([name, x]) => [name, ce.number(x)])
        );
      // The check substitutes and expands the whole integrand at each
      // point; the screen, prepared once, skips the points where no divisor
      // has a zero near the range (see `interiorPoleScreen`).
      const screen = interiorPoleScreen(body, vars[d], ce);
      for (let k = 0; k < count; k++) {
        const center = pointValues(k, [0, 0]);
        if (screen !== undefined && !screen(center, lower, upper)) continue;
        const v = interiorPoleVerdict(
          body.subs(boxed(center)),
          vars[d],
          lower,
          upper,
          ce
        );
        if (v === undefined) continue;
        // A pole at the center of a cell may be a pole only on a set of zero
        // measure that passes through that point:
        // `((x − 1/64)² + (y − 1/64)²)^(−3/4)` has its only singular point
        // at the center of the first cell of each dimension, and its double
        // integral is finite. Such a point is counted only when the pole is
        // also at a second point of the same cell, which a singular set of
        // zero measure does not reach. The second point is moved by a
        // different fraction in each dimension: moved by the same fraction,
        // it stays on a diagonal singular set such as `y = z`, and
        // `((x − ½)² + (y − z)²)^(−3/4)`, whose triple integral is finite,
        // was reported divergent.
        const moved = interiorPoleVerdict(
          body.subs(boxed(pointValues(k, [0.3183, 0.2071]))),
          vars[d],
          lower,
          upper,
          ce
        );
        if (moved !== undefined) proven += 1;
        const oriented =
          v.sign !== 'positive' && v.sign !== 'negative'
            ? 'mixed'
            : flip > 0
              ? v.sign
              : v.sign === 'positive'
                ? 'negative'
                : 'positive';
        sign = sign === undefined || sign === oriented ? oriented : 'mixed';
      }
    }
    if (sign === undefined) return undefined;
    return { proven, sign };
  };
  const dependentPoles = dependentPoleScan();
  // Two or more points with a proven pole (each also at a second point of
  // its cell) are taken as a set of positive measure of the other variables
  // on which the inner integral diverges, so the integral diverges with
  // their common sign, or has no value when the signs differ. A single
  // point, or poles only at the centers of cells, may be a coincidence of
  // the grid (a pole only on a set of zero measure): they are used only when
  // the quadrature does not converge (see below).
  if (dependentPoles !== undefined && dependentPoles.proven >= 2)
    return dependentPoles.sign === 'positive'
      ? ce.PositiveInfinity
      : dependentPoles.sign === 'negative'
        ? ce.NegativeInfinity
        : ce.NaN;

  const compiled = implicitCompile(ce, fnExpr, 'multiple-integral');
  let raw: (...args: number[]) => unknown;
  if (compiled?.success)
    raw = withLogSpaceFallback(
      ce,
      fnExpr,
      compiled.run as (...args: number[]) => unknown
    );
  else {
    const sample = interpretedSampler(
      ce,
      applicable(fnExpr),
      isTransitivelyPure(fnExpr)
    );
    // Only the arguments of the parameters are passed: the arguments after
    // them are the variables of the dimensions in which the integrand is
    // constant.
    raw = (...args: number[]) => sample(args.slice(0, params.length));
  }
  const integrand = numericIntegrandParts(raw);
  // The part being integrated: the real part first, then — only when a
  // sample showed a non-zero imaginary part — the imaginary part.
  let jsf: (...args: number[]) => number = integrand.re;

  // Nested adaptive Gauss–Kronrod, one level per limit; a level that fails to
  // converge falls back to 1-D Monte Carlo (as the single-limit path does).
  // `argv` (integrand arguments, by parameter slot) and `outerVals` (current
  // integration values, in limit order, consumed by dependent bounds) are
  // shared across levels — the recursion is strictly sequential.
  const argv = new Array<number>(vars.length).fill(NaN);
  const outerVals = new Array<number>(vars.length).fill(NaN);
  const last = limits.length - 1;

  // ONE sub-stream for the whole iterated integral, allocated here rather than
  // per level: a level allocating its own would make the number of sub-streams
  // depend on the integrand's dimension, and the inner levels re-run once per
  // outer quadrature node — so per-level allocation would also make the tag
  // depend on how many nodes the outer level happened to use.
  const draw = ce._substream(mixTags(f.hash, ...limits.map((l) => l.hash)));
  // The number of Monte Carlo estimates that are running now. While one runs,
  // the integrand is read at points that come from random draws: the points
  // of that level, and the quadrature nodes of the inner levels, which move
  // with each random outer value. The second pass (the imaginary part) does
  // not visit these points again, because it continues the same stream and
  // gets new draws. So a cache lookup of such a point can only miss, and the
  // points would also fill the bounded cache, after which the quadrature
  // nodes of the first pass are no longer kept for the second pass. Read the
  // integrand without the cache while this count is not zero.
  let sampling = 0;
  // Whether a level found that its integral diverges (see `integrateDim`).
  let divergent = false;
  // Whether a level did not converge and kept its quadrature result or fell
  // back to Monte Carlo (see `integrateDim`).
  let unconverged = false;
  // When the grid scan found a pole (`dependentPoles`), the first pass ends
  // in `NaN` as soon as a level diverges or does not converge, unless the
  // check for a pole at a bound gives a value (see the end of this
  // function). That check reads only the integrand and the limits, so it is
  // made when the first level fails, and if it gives no value the
  // quadrature stops there: the rest of the work cannot change the result.
  // For `((x − 1/64)² + (y − 1/64)²)^(−1/2)` on the unit square, the first
  // inner level diverged after about 2·10⁴ evaluations of the integrand, and
  // the nested quadrature then ran to 1.7·10⁸ evaluations (about 60 s)
  // before it returned `NaN`. The second pass (the imaginary part) is never
  // stopped: a failure there does not give `NaN` (see the end).
  let stopOnFailure = dependentPoles !== undefined;
  // Whether the first pass (the real part) runs. A level that is
  // `undecided` stops it (see `integrateDim`).
  let firstPass = true;
  const firstPassStopped = Symbol('first pass stopped');
  let endpointValue: Expression | undefined | null = null;
  const levelFailed = () => {
    if (!stopOnFailure) return;
    endpointValue ??= poleValue(endpointPoleVerdict);
    if (endpointValue === undefined) throw firstPassStopped;
  };
  const integrateDim = (dim: number): { estimate: number; error: number } => {
    // Inner-level error accumulated over this level-invocation's quadrature
    // nodes (the recursion is strictly sequential, so plain locals suffice).
    let innerErrSum = 0;
    let innerErrN = 0;
    // The sum of the magnitudes of the inner estimates at the same nodes, and
    // whether they took both signs (see `inflate`).
    let innerAbsSum = 0;
    let innerPositive = false;
    let innerNegative = false;
    const g = (t: number): number => {
      argv[slots[dim]] = t;
      outerVals[dim] = t;
      if (dim === last)
        return sampling > 0 ? integrand.uncached(jsf)(...argv) : jsf(...argv);
      const r = integrateDim(dim + 1);
      if (Number.isFinite(r.error) && Number.isFinite(r.estimate)) {
        innerErrSum += r.error;
        innerErrN++;
        innerAbsSum += Math.abs(r.estimate);
        if (r.estimate > 0) innerPositive = true;
        if (r.estimate < 0) innerNegative = true;
      }
      return r.estimate;
    };
    const outer = outerVals.slice(0, dim);
    const lower = boundFns[dim][0](outer);
    const upper = boundFns[dim][1](outer);
    if (isNaN(lower) || isNaN(upper)) return { estimate: NaN, error: NaN };
    // This level's own estimator sees a node-VARYING inner error as integrand
    // noise, but a node-INDEPENDENT one is invisible to it: the same biased
    // inner value returns at every node, the integrand looks perfectly smooth
    // and the reported error collapses to ~0 while the true error is the inner
    // bound times this level's range. Add that systematic component explicitly.
    // Each level inflates before returning to its caller, so it compounds.
    //
    // The added term estimates the integral of the inner error over this
    // level's range. When the inner estimates keep one sign, it is the ratio
    // of the summed inner errors to the summed inner magnitudes, times the
    // magnitude of this level's estimate (which is then the integral of the
    // magnitudes). The ratio does not depend on where the nodes are: the
    // nodes of a level with a singularity at a bound (`∫₀¹ ∫₀² y^(−0.999) dx
    // dy`) are packed next to it, where the inner values and errors are
    // huge, and a plain mean of the errors over the nodes then multiplied by
    // the range gave an error of 10²⁸⁹ for an integral of 2000. When the
    // inner estimates take both signs, their magnitudes are not the
    // integral, and the term is the mean inner error times the range. That
    // range factor is only meaningful on a finite interval: over an infinite
    // one it is vacuous (∞ · any inner bound), and would report ±∞ on an
    // otherwise good answer, so such a level propagates nothing extra.
    const span = Math.abs(upper - lower);
    const inflate = (r: {
      estimate: number;
      error: number;
    }): { estimate: number; error: number } => {
      let extra = 0;
      if (innerErrN > 0) {
        if (!(innerPositive && innerNegative) && innerAbsSum > 0) {
          if (Number.isFinite(r.estimate))
            extra = (innerErrSum / innerAbsSum) * Math.abs(r.estimate);
        } else if (Number.isFinite(span))
          extra = (innerErrSum / innerErrN) * span;
      }
      return { estimate: r.estimate, error: r.error + extra };
    };
    // The starting-panel floor multiplies across levels — one full quadrature
    // runs per outer node — so a per-level 16 would cost 16^dimensions. Reduce
    // it so the floor applies to the whole iterated integral, not each level.
    const gk = adaptiveQuadrature(g, lower, upper, {
      initialPanels: initialPanelsForDimensions(limits.length),
      // Every level of an iterated integral checks the span deadline (per
      // panel) and throws the timeout when it expires: one full inner
      // quadrature runs per outer node, so an unchecked level made the whole
      // nest unboundable by any JS-side budget.
      deadline: ce._deadlineFrame,
      // A level with a slowly integrable singularity at a bound is resolved
      // by extrapolating its endpoint shells, as for a one-limit integral
      // (`integrateRealPart`): an accepted extrapolation is a result.
      singularEndpoints: true,
    });
    if (
      (gk.converged || gk.extrapolated === true) &&
      Number.isFinite(gk.estimate)
    )
      return inflate(gk);
    // A level diagnosed as divergent has no finite value: propagate NaN rather
    // than sample it, which would only launder the divergence into a
    // plausible-looking number (and make every outer node pay for it).
    // A level that oscillates without a value has no sign (see
    // `integrateRealPart`): it is not marked `divergent`, so no pole sign is
    // looked for. Neither is a level whose quadrature could not tell a
    // divergence from a convergence (`undecided`, see `integrateRealPart`):
    // `∫₀¹ ∫₀^½ dt/(t·(−ln t)^1.001) dx = 1000.37` was `+∞`. Such a level
    // gives the whole integral no value: the integral over that slice may be
    // infinite. So the first pass stops at once, and the result is `NaN`.
    // Each such level used its whole panel budget, and without the stop the
    // outer levels computed it again at each of their nodes: 6.3 s for that
    // integral. The second pass (the imaginary part) is not stopped (see
    // `stopOnFailure`).
    if (gk.divergent && gk.undecided === true) {
      if (firstPass) throw firstPassStopped;
      return { estimate: NaN, error: NaN };
    }
    if (gk.divergent) {
      if (gk.oscillates !== true) {
        divergent = true;
        levelFailed();
      }
      return { estimate: NaN, error: NaN };
    }
    // The integrand of this level is `NaN` on a set that is not some isolated
    // points: the level has no value, and sampling it would also give `NaN`
    // (see `integrateRealPart`).
    if (gk.nanRegion === true) return { estimate: NaN, error: NaN };
    // A stalled level whose error bound already beats the sampler keeps its
    // quadrature result: sampling it would be both less accurate and, since
    // every inner level re-runs per outer node, far more expensive.
    unconverged = true;
    levelFailed();
    // Its error estimate can be far too small (see `integrateRealPart`), so
    // the error is at least the standard error of the Monte-Carlo estimate it
    // replaces, `|estimate|/√1e4`.
    // So does a level next to a singular corner that the quadrature could
    // not resolve (`singularCorner`, see `integrateRealPart`).
    if (
      (gk.singularCorner === true && Number.isFinite(gk.estimate)) ||
      quadratureBeatsMonteCarlo(gk, 1e4)
    )
      return inflate({
        estimate: gk.estimate,
        error: Math.max(gk.error, Math.abs(gk.estimate) / Math.sqrt(1e4)),
      });
    sampling++;
    try {
      return inflate(
        monteCarloEstimate(g, lower, upper, 1e4, ce._deadlineFrame, draw)
      );
    } finally {
      sampling--;
    }
  };

  // The reported uncertainty is the outermost level's error estimate, inflated
  // by the propagated inner-level error (see `inflate` above).
  let r: { estimate: number; error: number };
  try {
    r = integrateDim(0);
  } catch (err) {
    if (err === firstPassStopped) return ce.NaN;
    throw err;
  } finally {
    stopOnFailure = false;
    firstPass = false;
  }
  // A level found a divergence: a pole AT a bound of a dimension gives its
  // sign (`∫₀² ∫₀¹ t⁻² dt dx` is `+∞`).
  if (divergent && Number.isNaN(r.estimate)) {
    // Made already when a level failed with a pole found by the scan.
    const endpoint = endpointValue ?? poleValue(endpointPoleVerdict);
    if (endpoint !== undefined) return endpoint;
  }
  // A level did not converge or diverged, and one point of the grid of
  // `dependentPoleScan` has a proven pole: the integral may diverge, and the
  // quadrature result is not a value for it.
  if ((divergent || unconverged) && dependentPoles !== undefined) return ce.NaN;
  if (Number.isNaN(r.estimate) && !integrand.sawNumeric())
    return integrand.sawOnlyUndefinedValues() ? ce.NaN : undefined;
  if (!integrand.sawImaginary()) return measurementFromParts(ce, r);
  jsf = integrand.im;
  return measurementFromParts(ce, r, integrateDim(0));
}

/**
 * The free symbols of `expr`, INCLUDING those reachable only through the
 * bodies of the user-defined functions it calls.
 *
 * `expr.unknowns` is a SURFACE property: for `n(x)` where `n = x ↦ q + x` it
 * reports nothing, because `q` occurs in `n`'s body, not in the integrand as
 * written. The numeric integration path still needs a value for `q`, so the
 * surface set is the wrong question to ask before numericizing (Tycho item
 * 131: the compiled body emitted a `_.q` vars-object lookup that has no `_`
 * in scope, and the raw `ReferenceError` escaped out of `.N()`).
 *
 * **A name means something different on each side of a definition boundary**,
 * so `bound` is never carried across one. `bound` — the caller's binders, an
 * integration variable — applies to the SURFACE expression only. Crossing into
 * a user function's body re-establishes it from that callee's OWN parameter
 * names; crossing into an assigned value clears it entirely (a value has no
 * parameters, and its free variables answer to the scope it was assigned in).
 *
 * Filtering the flattened result by the caller's binders instead would discard
 * a callee's capture that merely SHARES a binder's spelling: for
 * `n = t ↦ x + t` with `x` unassigned, `∫ n(x) dx` would drop `n`'s free `x`
 * as if it were the integration variable, numericize, and return `NaN` where
 * the honest answer is symbolic.
 *
 * `seen` (shared across the whole walk, keyed on the definition) terminates
 * recursive definitions and self-referential bindings.
 *
 * The absence symbols `Missing` and `Nothing` are not reported, as `unknowns`
 * does not list them: they are values, not free variables waiting for one.
 * Arithmetic with `Missing` is `Missing`, an integrand value with no number,
 * so `∫₀¹ t·Missing dt` is `NaN` under `.N()`, as an integrand with no value
 * is (`sawOnlyUndefinedValues`).
 */
function transitiveUnknowns(
  expr: Expression,
  bound: ReadonlySet<string>
): string[] {
  const out = new Set<string>();
  const seen = new Set<object>();
  const collect = (root: Expression, names: ReadonlySet<string>): void => {
    for (const s of root.unknowns) if (!names.has(s)) out.add(s);
    const visit = (node: Expression): void => {
      // An ASSIGNED value can itself hold a free symbol (`c` in `b = c + 1`):
      // `b` is known, so neither `unknowns` nor the compiler's fold reports
      // `c`, yet the folded code still references it.
      if (isSymbol(node)) {
        const valueDef = node.valueDefinition;
        const value = valueDef?.value;
        if (value !== undefined && !seen.has(valueDef as object)) {
          seen.add(valueDef as object);
          collect(value, NO_BOUND_NAMES);
        }
        return;
      }
      if (!isFunction(node)) return;
      const opDef = node.operatorDefinition;
      const lambda = opDef?.lambda;
      if (lambda !== undefined && !seen.has(opDef as object)) {
        seen.add(opDef as object);
        collect(lambda.body, new Set(lambda.parameters.map((p) => p.name)));
      }
      for (const op of node.ops) visit(op);
    };
    visit(root);
  };
  collect(expr, bound);
  return [...out];
}

/** No names are bound: used at a definition boundary that binds none. */
const NO_BOUND_NAMES: ReadonlySet<string> = new Set<string>();

/**
 * The block of several statements that is the body of the integrand `f`, or
 * `undefined`. The value of such a block is not the value of its first
 * statement, so `liftIntegrand()` does not lift it.
 */
function severalStatementsBody(f: Expression): Expression | undefined {
  const body = isFunction(f, 'Function') ? f.op1 : f;
  return isFunction(body, 'Block') && body.nops > 1 ? body : undefined;
}

/**
 * The integrand `f` as one expression bound in the scope of the caller, where
 * each block of several statements that only assigns local variables is replaced
 * by its value (`blockValue()`). The value of `Block(c := 2, c·x)` is `2x`, and
 * the integrand `If(x > 0, Block(w := x², w), x)` becomes `If(x > 0, x², x)`.
 * `lifted` is `f` lifted out of its function literal (`liftIntegrand()`).
 *
 * The tests of the integrand (its poles, its cuts) read the operands of its
 * nodes, and the value that a `let` gives to a local is not one: it is in the
 * attributes of the declaration. So a block has to be replaced before them.
 *
 * When the parameters of `f` are not the variables of `limits`, in order, as in
 * `Integrate(x ↦ …, (0, 1))`, the result is a function literal with these
 * parameters: they say which symbols of the value the limits bind.
 *
 * Return `undefined` when no block is replaced. A block in the scope of another
 * binder (a `Sum`, a function literal) stays, and so does a block with no such
 * value.
 */
function blockIntegrandValue(
  f: Expression,
  lifted: Expression,
  limits: ReadonlyArray<Expression>
): Expression | undefined {
  const integrand = severalStatementsBody(lifted) ?? lifted;
  if (!integrand.has('Block')) return undefined;
  const variables = limits.map((l) => (isFunction(l) ? sym(l.op1) : undefined));
  const literal = isFunction(f, 'Function') ? f : undefined;
  const parameters = (
    literal?.ops.slice(1).map((p) => functionLiteralParameterName(p)) ??
    variables
  ).filter((name) => name !== undefined);
  const ce = f.engine;
  const known = new Map<Expression, Expression>();
  const visit = (e: Expression): Expression => {
    if (!isFunction(e)) return e;
    let result = known.get(e);
    if (result === undefined) known.set(e, (result = replace(e)));
    return result;
  };
  const replace = (e: Expression & FunctionInterface): Expression => {
    if (e.operator === 'Block') {
      const value =
        e.nops === 1 ? visit(e.op1) : blockValue(ce, e, undefined, parameters);
      if (value === undefined || (e.nops === 1 && value === e.op1)) return e;
      return e.localScope ? rebindEscaping(value, e.localScope) : value;
    }
    if (e.localScope) return e;
    const ops = e.ops.map(visit);
    return ops.every((op, i) => op === e.ops[i])
      ? e
      : ce.function(e.operator, ops);
  };
  const value = visit(integrand);
  if (value === integrand) return undefined;
  if (
    literal === undefined ||
    (parameters.length === variables.length &&
      parameters.every((p, i) => p !== 'Nothing' && p === variables[i]))
  )
    return value;
  return ce.function('Function', [value, ...literal.ops.slice(1)]);
}

/**
 * Find the calls in `expr` of a user function that has the name of a library
 * function (`Sin`, `Exp`, `Ln`, …): a call that is not bound to the library
 * operator (`shadowsLibraryOperator()`). The test reads the definition of
 * the call, so it is correct for a call made in another scope than the
 * current one. Inside a function literal, its parameters with a library name
 * are local names, and inside an expression with a local scope (a function
 * body, a block), the library names that the bindings of this scope shadow
 * are local names (`libraryNamesShadowedIn()`).
 *
 * A call bound to the library operator, of a name that a call head built in
 * the current scope reads as a user function (a library `Sin(x)` boxed
 * before a user `Sin` was declared; `libraryRuleBlocked()`, which skips a
 * user value such as `Gamma := 1.4` because a call head does), is also a
 * call of a local name. The library rules build their result by name
 * in the current scope, so the result would be bound to the user function.
 * The body of the user function cannot replace the call either: the call is
 * not a call of it.
 *
 * A call of a user function literal with another name whose body reaches
 * such a call, also through the bodies that it calls in turn
 * (`callsShadowingBody()`), counts as a call of a user function: the
 * integrator expands the body and reads its calls by name. With
 * `Add := (a, b) ↦ a·b` and `g := t ↦ Add(t², t)`, `g(x)` is such a call.
 *
 * Return `'local'` when a call is of a local name, `'call'` when the calls
 * are all of user functions of the scope chain, and `'none'` when there is
 * no such call. For `'local'`, a contour integral stays unevaluated, and an
 * `Integrate` stays unevaluated under `evaluate()`.
 */
function shadowedCallsIn(
  ce: ComputeEngine,
  expr: Expression,
  visited: Set<object> = new Set()
): 'none' | 'call' | 'local' {
  const system = ce.contextStack[0]?.lexicalScope;
  let result: 'none' | 'call' | 'local' = 'none';
  const scan = (x: Expression, local: ReadonlySet<string>): void => {
    if (result === 'local' || !isFunction(x)) return;
    if (isOperatorDef(system?.bindings.get(x.operator))) {
      if (local.has(x.operator)) result = 'local';
      else if (shadowsLibraryOperator(x, { calculus: true })) result = 'call';
      else if (libraryRuleBlocked(x, isApplicableDef, { calculus: true }))
        result = 'local';
    } else if (result === 'none' && callsShadowingBody(ce, x, visited))
      result = 'call';
    let inner = local;
    const add = (name: string) => {
      if (inner.has(name) || system?.bindings.get(name) === undefined) return;
      inner = new Set([...inner, name]);
    };
    // Every name a parameter binds, read through its wrappers (`Typed`,
    // `Optional`, a destructuring pattern).
    if (x.operator === 'Function')
      for (const p of x.ops.slice(1))
        for (const name of functionLiteralParameterNames(p)) add(name);
    if (x.localScope !== undefined)
      for (const name of libraryNamesShadowedIn(ce, x.localScope)) add(name);
    for (const op of x.ops) scan(op, inner);
  };
  scan(expr, NO_BOUND_NAMES);
  return result;
}

/**
 * True when `call` is a call of a user function literal whose name is not a
 * library name, and whose body reaches a call that `shadowedCallsIn()`
 * finds (a call of a user function with a library name, or of a local
 * name), also through the bodies of the function literals that it calls.
 * The function is read from the definition that the call is bound to, as
 * an operator definition made from a function literal, or as a value that
 * is a function literal that no host value provider computes. `visited` holds the definitions already read, so
 * that a recursive function is read once. It holds the definition, not the
 * literal: the literal of a function declared with a MathJSON `evaluate`
 * handler whose body is invalid is stored raw, and each read of its
 * canonical form is a new expression.
 */
function callsShadowingBody(
  ce: ComputeEngine,
  call: Expression,
  visited: Set<object>
): boolean {
  if (!isFunction(call)) return false;
  const def = call.operatorDefinition as
    { _isLambda?: boolean; _lambdaLiteral?: Expression } | undefined;
  // A value that a host value provider computes is not read: the read would
  // run the provider (as in `dropRebindingNames()`, `library-shadowing.ts`)
  const valueDef = call.valueDefinition as
    | { readonly value?: Expression; readonly _hasValueProvider?: boolean }
    | undefined;
  const key =
    def?._isLambda === true
      ? def
      : def === undefined &&
          valueDef !== undefined &&
          valueDef._hasValueProvider !== true &&
          isFunction(valueDef.value, 'Function')
        ? valueDef
        : undefined;
  if (key === undefined || visited.has(key)) return false;
  visited.add(key);
  const literal = key === def ? def._lambdaLiteral?.canonical : valueDef?.value;
  return (
    literal !== undefined && shadowedCallsIn(ce, literal, visited) !== 'none'
  );
}

/**
 * The integrand `integrand` of an `Integrate` (a lifted integrand, see
 * `liftIntegrand()`), with each call of a user function that has the name
 * of a library function replaced by the body of the user function. A call of
 * a user function literal whose body reaches such a call
 * (`callsShadowingBody()`) is replaced by its body too: the integrator would
 * expand that body, and read the calls in it by name.
 *
 * The antiderivative, the integration rules and the residue method select
 * a function by its NAME. With a user definition `Sin := t ↦ t + 1`, the
 * library rule `∫ sin x dx = −cos x` is false for a call of `Sin`. When the
 * body of the user function replaces the call, the integral is the integral
 * of the body, and these methods give its closed form, as `D` does when it
 * differentiates the body of a user function.
 *
 * The caller has found such a call (`shadowedCallsIn()` is `'call'`).
 * Return `undefined` when a call cannot be replaced, and the integral must
 * stay unevaluated:
 * - the user function is not a function literal (an `evaluate` handler);
 * - the evaluated body still has a call of a shadowed name (a recursive
 *   function), or is not valid;
 * - the body has a free symbol with the name of an integration variable in
 *   `bound`. The integral binds this name, so the body would read the
 *   integration variable instead of the symbol of the user function.
 */
function inlineShadowedCalls(
  ce: ComputeEngine,
  integrand: Expression,
  bound: ReadonlyArray<string>
): Expression | undefined {
  // A function literal that `liftIntegrand()` did not unwrap would be
  // canonicalized again when its body changes, which wraps the body again.
  if (integrand.operator === 'Function') return undefined;

  const bodyOf = (call: Expression): Expression | undefined => {
    if (!isFunction(call)) return undefined;
    const def = ce.lookupDefinition(call.operator);
    const isLiteral = isOperatorDef(def)
      ? def.operator.lambda !== undefined
      : isValueDef(def) && isFunction(def.value.value, 'Function');
    if (!isLiteral) return undefined;
    // The body of the user function, with wildcard parameters, then with
    // the arguments of the call.
    const wildcards =
      call.nops === 1
        ? [ce.symbol('_')]
        : call.ops.map((_, i) => ce.symbol(`_${i + 1}`));
    let body: Expression;
    try {
      body = ce.function(call.operator, wildcards).evaluate();
    } catch (e) {
      if (e instanceof Error && e.name === 'CancellationError') throw e;
      return undefined;
    }
    if (!body.isValid || shadowedCallsIn(ce, body) !== 'none') return undefined;
    const parameters = wildcards.map((w) => sym(w)!);
    if (body.symbols.some((s) => !parameters.includes(s) && bound.includes(s)))
      return undefined;
    const substitution: Record<string, Expression> = {};
    parameters.forEach((p, i) => (substitution[p] = call.ops[i]));
    return body.subs(substitution);
  };

  // The answer of `callsShadowingBody()` for each definition, so that a
  // function called several times is read once
  const reaches = new Map<unknown, boolean>();
  const callsShadowing = (x: Expression): boolean => {
    const key = x.operatorDefinition ?? x.valueDefinition;
    let answer = reaches.get(key);
    if (answer === undefined) {
      answer = callsShadowingBody(ce, x, new Set());
      reaches.set(key, answer);
    }
    return answer;
  };
  let failed = false;
  const result = integrand.map((x) => {
    if (
      failed ||
      !isFunction(x) ||
      !(shadowsLibraryOperator(x, { calculus: true }) || callsShadowing(x))
    )
      return x;
    // The body is that of the function the call was made with, not of a
    // declaration of the same name in a scope pushed later: `bodyOf()` reads
    // the function by name (`withCallableBinding()`).
    const body = withCallableBinding(x, () => bodyOf(x));
    if (body === undefined) failed = true;
    return body ?? x;
  });
  return failed ? undefined : result;
}

/**
 * The integrand of a contour integral (`ContourIntegrate`,
 * `CircularIntegrate`) over the variable `variable`, to give to the residue
 * method. The residue method selects a function by its NAME: it takes `Sin`,
 * `Exp`, … to be entire. With a user definition `Sin := z ↦ 1/z`, a call of
 * `Sin` has a pole at 0 that the residue method does not see. So each call
 * of a user function that has the name of a library function is replaced by
 * the body of the user function (`inlineShadowedCalls()`).
 *
 * Return `undefined` when a call cannot be replaced (a name that a local
 * scope of the integrand shadows, or one of the cases of
 * `inlineShadowedCalls()`): the integral then stays unevaluated. This also
 * applies under `N()`, because the residue method is the only method of a
 * contour integral.
 */
function contourIntegrand(
  ce: ComputeEngine,
  f: Expression,
  variable: string
): Expression | undefined {
  // The residue computation runs with the library definitions
  // (`withLibraryArithmetic()`), so a call of a library operator that the
  // program defined again later is not a call of a local name.
  return withLibraryBindings(ce, [f], () => {
    const calls = shadowedCallsIn(ce, f.canonical);
    if (calls === 'none') return liftIntegrand(f);
    if (calls === 'local') return undefined;
    return inlineShadowedCalls(ce, liftIntegrand(f.canonical), [variable]);
  });
}

/** The value of `ContourIntegrate` or `CircularIntegrate`, or `undefined`
 * when the integral stays unevaluated. */
function contourIntegralValue(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string,
  contour: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  return withLibraryArithmetic(ce, [integrand, contour], () => {
    const r = ce.contourIntegrate(integrand, variable, contour);
    const value =
      r.status === 'pole-on-contour' ? singularPathValue(ce, r) : r.value;
    return numericApproximation ? value?.N() : value;
  });
}

/**
 * The shape gate `list<any>` that `JacobianMatrix`'s type handler asks its
 * operand: "does this denote a SYSTEM of functions?". Asked with the
 * absence-admitting top so that a list whose element type carries an
 * absence marker still matches. Built once at module load.
 */
const JACOBIAN_LIST_SHAPE_TYPE: Type = Object.freeze({
  kind: 'list',
  elements: 'any',
}) as Type;

/**
 * The type a SYMBOL operand's held value has, or `undefined` when the
 * operand is not a symbol, holds nothing, or holds another symbol.
 *
 * A held value is a pure source, and it carries what a wide declaration
 * does not: a head declared as a bare `function` and only then assigned a
 * lambda keeps `function` as its contract, while the lambda itself has a
 * signature whose codomain `Derivative` wants. The definition is looked up
 * by name, which is the binding the operand itself resolves through.
 */
function heldValueTypeOf(
  d: OperandDescriptor,
  engine: PureEngineView
): Type | undefined {
  const structure = d.structureOf?.();
  if (structure?.kind !== 'symbol') return undefined;
  const held = engine.lookupDefinition(structure.name)?.value?.value;
  if (held === undefined || isSymbol(held)) return undefined;
  return held.type.type;
}

/**
 * Collect the dependent-function symbol name(s) from the second argument of
 * `DSolve`/`NDSolve` (a symbol or a `List` of symbols).
 */
function dependentSymbolNames(dependent: Expression): Set<string> {
  const names = new Set<string>();
  if (isSymbol(dependent)) names.add(dependent.symbol);
  else if (isFunction(dependent, 'List'))
    for (const op of dependent.ops) if (isSymbol(op)) names.add(op.symbol);
  return names;
}

/**
 * Repair a differential equation parsed from LaTeX on a *fresh* engine where
 * the dependent function `y` is not yet declared as a function. In that state,
 * `y(x)` parses as an invisible product `InvisibleOperator(y, Delimiter(x))`
 * instead of the function application `y(x)`, leaving `DSolve` inert. The
 * `DSolve`/`NDSolve` canonical handlers know the dependent name(s) (the second
 * argument), so we can locally rewrite `InvisibleOperator(y, Delimiter(args))`
 * → `y(args)` for those names — including nested occurrences inside `List`
 * conditions — without perturbing global parser inference. A second parse on
 * the same engine parses `y(x)` correctly (once `y` is known to be a function),
 * so this only affects the first-parse form.
 */
function repairDependentApplications(
  expr: Expression,
  names: Set<string>
): Expression {
  if (names.size === 0 || !isFunction(expr)) return expr;
  const ce = expr.engine;

  if (expr.operator === 'InvisibleOperator') {
    const ops = expr.ops;
    const newOps: Expression[] = [];
    for (let i = 0; i < ops.length; i++) {
      const cur = ops[i];
      const next = ops[i + 1];
      if (
        isSymbol(cur) &&
        names.has(cur.symbol) &&
        next &&
        isFunction(next, 'Delimiter')
      ) {
        const inner = next.op1;
        const args =
          inner && isFunction(inner, 'Sequence')
            ? inner.ops
            : inner
              ? [inner]
              : [];
        newOps.push(ce.function(cur.symbol, args));
        i += 1; // consume the delimiter
      } else newOps.push(repairDependentApplications(cur, names));
    }
    if (newOps.length === 1) return newOps[0];
    return ce.function('InvisibleOperator', newOps);
  }

  let changed = false;
  const newOps = expr.ops.map((op) => {
    const repaired = repairDependentApplications(op, names);
    if (repaired !== op) changed = true;
    return repaired;
  });
  if (!changed) return expr;
  return ce.function(expr.operator, newOps);
}

/**
 * If `expr` is a bare reference to a user-defined function (`F`, not `F(…)`),
 * return its parameter names (the natural differentiation variables, in
 * declared order) and its body. `undefined` otherwise.
 *
 * The parameter *order* is why this beats free-variable inference: the map's
 * own signature fixes the column order of the Jacobian, with no lexicographic
 * guess.
 */
function lambdaFromLiteral(
  literal: Expression
): { params: string[]; body: Expression } | undefined {
  if (!isFunction(literal, 'Function')) return undefined;

  const params = literal.ops
    .slice(1)
    .map((p) => functionLiteralParameterName(p));
  if (params.length === 0 || params.some((n) => !n)) return undefined;

  // Canonicalization wraps a lambda body in a `Block`; a single-statement
  // block is just its statement (a multi-statement body is not a plain system
  // and is declined).
  let body = literal.op1;
  if (isFunction(body, 'Block')) {
    if (body.nops !== 1) return undefined;
    // Lifting the body out of its Block takes it out of the scope that binds
    // the parameters, so occurrences of `x` in the returned body would still
    // point at the lambda's (now unreachable) parameter binding. Re-bind them
    // to the caller's symbols — which is what "the Jacobian is taken with
    // respect to the parameters, in declared order" means, and what makes the
    // bare form agree with the applied form.
    const scope = body.localScope;
    body = body.op1;
    if (scope) body = rebindEscaping(body, scope);
  }
  return { params: params as string[], body };
}

function bareFunctionLambda(
  expr: Expression,
  seen: Set<string> = new Set()
): { params: string[]; body: Expression } | undefined {
  // A `Function` literal directly (e.g. the value a pipe resolves `F` to).
  if (isFunction(expr, 'Function')) return lambdaFromLiteral(expr);

  if (!isSymbol(expr) || seen.has(expr.symbol)) return undefined;
  seen.add(expr.symbol);
  const def = expr.engine.lookupDefinition(expr.symbol);

  // A named function: its operator definition holds the lambda literal.
  const opDef = (def as { operator?: unknown } | undefined)?.operator as
    { _isLambda?: boolean; _lambdaLiteral?: Expression } | undefined;
  if (opDef?._isLambda && opDef._lambdaLiteral)
    return lambdaFromLiteral(opDef._lambdaLiteral);

  // A value binding. `F |> JacobianMatrix` reaches the handler with `F` bound
  // as a VALUE whose content is the `Function` literal (or, one level up, the
  // symbol `F`); a direct call sees the operator definition instead. Follow
  // either so the pipe and direct forms agree.
  const value = (def as { value?: { value?: Expression } } | undefined)?.value
    ?.value;
  if (value !== undefined) return bareFunctionLambda(value, seen);
  return undefined;
}

function bareFunctionSystem(
  list: Expression
): { params: string[]; bodies: Expression[] } | undefined {
  // `[a, b, c] |> JacobianMatrix` — a List whose elements are all bare
  // function references. Resolve only when EVERY element is such a reference
  // and all parameter lists agree exactly, in names and order; the shared
  // parameters are then the default differentiation variables. A mixed list,
  // or lambdas with differing parameters, would need a guessed variable
  // correspondence — decline instead.
  if (!isFunction(list, 'List') || list.nops === 0) return undefined;
  const lambdas: { params: string[]; body: Expression }[] = [];
  for (const op of list.ops) {
    const lambda = bareFunctionLambda(op);
    if (lambda === undefined) return undefined;
    lambdas.push(lambda);
  }
  const params = lambdas[0].params;
  for (const l of lambdas)
    if (
      l.params.length !== params.length ||
      l.params.some((p, i) => p !== params[i])
    )
      return undefined;
  return { params, bodies: lambdas.map((l) => l.body) };
}

/**
 * Fold the raw output of the symbolic differentiator into the form the `D`
 * operator answers with.
 *
 * The fold is a plain `evaluate()`, skipped when the result carries a symbolic
 * transcendental (`ln(2)`) so the exactness contract keeps that symbolic.
 *
 * A piecewise result is folded ARM BY ARM instead. `Which` and `If` are
 * selectors: a condition that cannot be decided (the usual case for a
 * derivative, whose variable is free) leaves the node evaluating to itself
 * with its held arms untouched. A single `evaluate()` on the whole node
 * therefore leaves each arm exactly as the differentiation rules wrote it — a
 * `2·ln(e)·e^(-2x)` where the same derivative written without a condition
 * reads `2·e^(-2x)`. The conditions are boolean operands, not values, so they
 * are carried over unchanged.
 */
function foldDerivativeResult(f: Expression): Expression {
  if (isFunction(f)) {
    // `Which` operands are strictly paired `(condition, value)`, so a value
    // arm sits at every odd position; an `If` has one condition followed by
    // its branches. An odd `Which` operand count is a malformed call — leave
    // it to the ordinary fold rather than guessing how to pair it.
    const isWhich = f.operator === 'Which' && f.nops % 2 === 0;
    if (isWhich || f.operator === 'If')
      return f.engine.function(
        f.operator,
        f.ops.map((op, i) =>
          (isWhich ? i % 2 === 1 : i > 0) ? foldDerivativeResult(op) : op
        )
      );
  }
  return hasSymbolicTranscendental(f) || !f.isPure ? f : f.evaluate();
}

/**
 * The record of the differentiation of a `D` node, in the state of the
 * engine that the stamps describe:
 * - `value`: the closed form that the differentiation gave, before it is
 *   re-bound to the scope of the evaluation
 *   (`rebindEscapingBinderResult()`), or `undefined` when the node has no
 *   closed form (the evaluate handler declined);
 * - `worldVersion`: the `world` axis (`ce._worldVersion`), which advances
 *   for an assumption, a redefinition, an inference and a configuration
 *   change;
 * - `factsHidden`: the side of a fact-suppression window
 *   (`ce._factsHidden()`);
 * - `deps`: for each symbol that the node reads, directly or through the
 *   body of a user function it calls or the value of a symbol it reads, the
 *   binding it resolves to and the `_writeVersion` of that binding
 *   (`snapshotMemoDeps()`). A value write, a type write and a new
 *   declaration that shadows the name each invalidate it;
 * - `variables`: for each differentiation variable of the node, its
 *   definition and its type. `value` does not hold their values, so
 *   `deps` leaves them out (`formulaOnly`), but the rules read their
 *   types:
 *   `D(|x|, x)` declines for an `x` typed as a tuple and is `sgn(x)` for a
 *   real `x`, and a type write to such a definition does not advance the
 *   `world` axis. The `_writeVersion` of the definition cannot be used: the
 *   value shield of each evaluation of the node writes the definition;
 * - `objectDeps`: the versions of the mutable objects whose fields the
 *   attempt read.
 *
 * `readsHiddenValue`: the attempt read the value of a coefficient that the
 * evaluation of `D` hides, so `deps` covers the variables of that value.
 */
type DerivativeRecord = {
  value: Expression | undefined;
  worldVersion: number;
  factsHidden: boolean;
  deps: MemoDeps;
  variables: VariableStamp[];
  objectDeps: ObjectDeps | undefined;
  readsHiddenValue: boolean;
};

/** A differentiation variable of a `D` node, the definition it is bound to
 * and its type, as a string, and its type before the differentiation
 * (`withDerivativeMemo()`). */
type VariableStamp = [
  node: Expression,
  def: object | undefined,
  type: string,
  typeBefore?: string,
];

/** The stamps of the differentiation variables of the `D` node `expr`. */
function variableStamps(expr: Expression): VariableStamp[] {
  if (!isFunction(expr)) return [];
  return expr.ops
    .slice(1)
    .filter((op) => isSymbol(op))
    .map((op) => [op, op.valueDefinition, op.type.toString()]);
}

/** The stamps `after`, each with the type of the same variable in `before`
 * when it has the same definition there. */
function withTypesBefore(
  after: VariableStamp[],
  before: VariableStamp[]
): VariableStamp[] {
  return after.map((stamp, i) =>
    before[i]?.[1] === stamp[1]
      ? [stamp[0], stamp[1], stamp[2], before[i][2]]
      : stamp
  );
}

/** Is each variable still bound to the definition it was bound to, with
 * the same type, or with its type before the differentiation? */
function variableStampsValid(stamps: VariableStamp[]): boolean {
  return stamps.every(([node, def, type, typeBefore]) => {
    if (node.valueDefinition !== def) return false;
    const now = node.type.toString();
    return now === type || now === typeBefore;
  });
}

/**
 * A differentiation variable of `D`, with a subscript `Subscript(x, 1)`
 * whose index is an integer literal replaced by the symbol `x_1`, the
 * canonical form of that subscript. Any other variable is returned as it
 * is.
 *
 * The parser reads `x_k` in the body of `\sum_{k=1}^{2}` as
 * `Subscript(x, k)`, also in the variable of a derivative, so that each term
 * of `\sum_{k=1}^{2}\frac{\partial}{\partial x_k} x_k^2` differentiates with
 * respect to its own variable (`_subscriptBoundIndexes()` in
 * `latex-syntax/parse.ts`). The sum puts the value of the index in each
 * term, but the variables of `D` are held, so they are not made canonical
 * with the rest of the term. Once the variable is a symbol, `D` binds it as
 * any other variable, also for a substitution: `x_1` in
 * `D(x_1^2, x_1)` is not replaced. A symbol index (`Subscript(x, k)`) is
 * not read by value, and the derivative stays unevaluated.
 */
function subscriptVariableAsSymbol(variable: Expression): Expression {
  if (!isFunction(variable, 'Subscript') || !isSymbol(variable.op1))
    return variable;
  const index = isFunction(variable.op2, 'Delimiter')
    ? variable.op2.op1
    : variable.op2;
  if (!isNumber(index) || index.isInteger !== true) return variable;
  const joined = variable.engine.box([
    'Subscript',
    { sym: variable.op1.symbol },
    index.json,
  ]);
  return isSymbol(joined) ? joined : variable;
}

/** The records of the differentiations of `D` nodes, one slot for
 * `evaluate()` and one for a numeric approximation. Weakly held: the record
 * goes with the node. */
const DERIVATIVE_RECORDS = new WeakMap<
  Expression,
  [DerivativeRecord | undefined, DerivativeRecord | undefined]
>();

/**
 * The result of an earlier differentiation of this same `D` node, when
 * nothing it depends on changed since then (see {@link DerivativeRecord}):
 * the closed form, before it is re-bound to the scope of the evaluation, or
 * `expression` itself when the differentiation declined. Otherwise
 * `undefined`. A hit hands the object dependencies of the record to the
 * enclosing cache-backed computations, as the other value memos do.
 *
 * Call it with the values hidden that the differentiation hides: the record
 * is valid only while the same values are hidden.
 */
function recordedDerivative(
  expression: Expression | undefined,
  numeric: boolean
): Expression | undefined {
  if (expression === undefined) return undefined;
  const entry = DERIVATIVE_RECORDS.get(expression)?.[numeric ? 1 : 0];
  if (entry === undefined) return undefined;
  const ce = expression.engine;
  // Read the values that the snapshot of `withDerivativeMemo()` read.
  const isValid = () => memoDepsStillValid(expression, entry.deps);
  const depsStillValid = () =>
    entry.readsHiddenValue ? inFormulaCaller(isValid) : isValid();
  if (
    ce._atTransientConfiguration ||
    entry.worldVersion !== ce._worldVersion ||
    entry.factsHidden !== ce._factsHidden() ||
    !depsStillValid() ||
    !variableStampsValid(entry.variables) ||
    !objectDepsValid(entry.objectDeps)
  )
    return undefined;
  mergeObjectDeps(entry.objectDeps);
  // An enclosing differentiation that uses this result depends on the hidden
  // values that the result was made from.
  if (entry.readsHiddenValue) noteHiddenValueRead();
  return entry.value ?? expression;
}

/**
 * Run `attempt`, the differentiation of the `D` node `expression`, and
 * record its result, a closed form or a decline (`attempt` returns
 * `undefined`), so that the next evaluation of the same node does not work
 * it out again ({@link recordedDerivative}). A recorded decline returns
 * `expression` itself, not `undefined`: the evaluation driver then gives the
 * node as its value, and does not box a new `D` node with an empty record.
 * That is what makes the record reach a later evaluation of the value, such
 * as the read of a function parameter that holds the derivative.
 *
 * A differentiation costs a full attempt each time: a `D` of a call of a
 * user function expands its body, and the size limit of the differentiator
 * can be reached only after a large result was built. Without the record, a
 * value that holds such a `D` paid that cost again at each evaluation, and a
 * function that reads its parameter `n` times paid it about `n + 2` times
 * (Tycho ledger row 424: 0.6 s for each attempt, 5 s for nine reads). The
 * closed form of the derivative of a path of 29 pieces cost about 0.1 s to
 * 0.5 s at each evaluation of the same node.
 *
 * A result is not recorded when it may be provisional or when the record
 * could not be validated later, the same rules as the memo of a stored value
 * (`BoxedSymbol._memoizedStoredValue()`):
 * - inside a transient precision or angular-unit window;
 * - when the store guard refuses it (`store-guard.ts`): the attempt ran
 *   host code that does not state its purity, or met a provisional answer
 *   (a reference cycle, a stopped sequence read, a walk that missed
 *   elements);
 * - when the attempt re-pointed a binding;
 * - when the attempt used the `derivative` key of an operator definition
 *   (`derivativeKeyUseCount()`): a function literal of the key reads its
 *   free symbols, and a handler can read any state, which the dependencies
 *   of the node do not record;
 * - when the node is not transitively pure (it can read a random number),
 *   holds a mutable object, or has a dependency that cannot be recorded
 *   (an unbound name);
 * - when the node or the closed form holds an error;
 * - when the attempt runs inside another differentiation (a `D` nested in
 *   the operand of a `D`): it shares the size budget of the enclosing
 *   differentiation (`isDifferentiating()`), so it can decline because of
 *   the nodes that the enclosing one built.
 * A result that is not recorded is returned as it is: a closed form, or
 * `undefined` for a decline.
 *
 * The recorded closed form is the value before the re-binding to the scope
 * of the evaluation (`rebindEscapingBinderResult()`), which the caller does
 * at each evaluation: in `x ↦ D(x^2, x)`, the record holds `2x`, and each
 * call puts the value of its own parameter `x` in it.
 */
function withDerivativeMemo(
  expression: Expression | undefined,
  numeric: boolean,
  attempt: () => Expression | undefined
): Expression | undefined {
  // A node that holds an error (`D(If(x), x)`, where `If(x)` lacks its then
  // branch) is not recorded: the evaluation driver gives the error as the
  // value of a decline, which it does not for the node itself.
  if (
    expression === undefined ||
    !expression.isCanonical ||
    !expression.isValid ||
    expression.engine._atTransientConfiguration ||
    isDifferentiating()
  )
    return attempt();
  const ce = expression.engine;
  const guard = beginStoreGuard();
  const rewritesBefore = ownBindingRewriteCount();
  const keyUsesBefore = derivativeKeyUseCount();
  const hiddenReadsBefore = hiddenValueReadCount();
  // The attempt writes the
  // requirements on the variables in the environment of the operation. A
  // later check in the same operation reads the types that the attempt left,
  // and a check in the next operation, whose environment does not have these
  // writes, reads the types that the attempt started from: the record keeps
  // both (`variableStampsValid()`).
  const variablesBefore = variableStamps(expression);
  beginObjectDeps();
  let objectDeps: ObjectDeps | undefined;
  let result: Expression | undefined;
  try {
    result = attempt();
  } finally {
    objectDeps = endObjectDeps();
  }
  // The record reads its dependencies after the attempt, as it reads the
  // types of the variables (`variablesBefore` above): an entry of the
  // environment of the operation that the attempt wrote is the state that
  // the attempt leaves.
  stampObjectDepsAtEnd(objectDeps);
  if (
    (result !== undefined && !result.isValid) ||
    !guard.allowsStore() ||
    ownBindingRewriteCount() !== rewritesBefore ||
    derivativeKeyUseCount() !== keyUsesBefore ||
    !isTransitivelyPure(expression) ||
    containsObject(expression)
  )
    return result;
  // The dependencies are read AFTER the attempt: an inference that the
  // attempt made (a symbol narrowed by a use) is then part of the state the
  // record describes.
  // The value of a variable of this node is put in the closed form after the
  // record is read, so it is not a dependency. The value of a variable of a
  // `D` nested in the operand is in the closed form. The zero of a
  // coefficient can be built from its value, which the shield of the attempt
  // hides (`zeroOfHiddenValue()` in `derivative.ts`): the variables that this
  // value reads are then dependencies too, and the snapshot reads the values
  // of the coefficients. When the attempt read no hidden value, the snapshot
  // does not read one either: the read of a constant can call its value
  // provider, which is host code.
  const readsHiddenValue = hiddenValueReadCount() !== hiddenReadsBefore;
  const snapshot = () => snapshotMemoDeps(expression, { formulaOnly: true });
  const deps = readsHiddenValue ? inFormulaCaller(snapshot) : snapshot();
  if (deps === undefined) return result;
  const slots = DERIVATIVE_RECORDS.get(expression) ?? [undefined, undefined];
  slots[numeric ? 1 : 0] = {
    value: result,
    worldVersion: ce._worldVersion,
    factsHidden: ce._factsHidden(),
    deps,
    variables: withTypesBefore(variableStamps(expression), variablesBefore),
    objectDeps,
    readsHiddenValue,
  };
  DERIVATIVE_RECORDS.set(expression, slots);
  return result ?? expression;
}

/**
 * The INTERPRETED half of the item-177 numeric-derivative fallback: given an
 * `Apply(Derivative(f, order?), x)` that stayed symbolic because no closed
 * form was found (the differentiation growth budget, or an unresolvable
 * head), compute the same stencil the compiled target emits
 * (`centeredDiffHigherOrder` — one shared function, so the two routes agree
 * bit-for-bit). Returns `undefined` — leaving the expression symbolic — when
 * the shape is not the univariate pure single-point case, mirroring
 * `compileNumericDerivativeFallback`'s gates.
 *
 * A function whose value is a POINT or a LIST of numbers — a space curve
 * `t ↦ (x(t), y(t), z(t))` — is differentiated component by component, each
 * component through the same stencil, exactly as the compiled `_SYS.nd`
 * does; the result has the kind of the function's value (a point for a
 * point-valued function, a list otherwise).
 *
 * Called ONLY from `Apply`'s evaluate handler under `numericApproximation`
 * (library/core.ts): plain `evaluate()` keeps the exactness contract and
 * returns the symbolic expression untouched.
 */
export function numericDerivativeOfApply(
  expr: Expression
): Expression | undefined {
  if (!isFunction(expr, 'Apply')) return undefined;
  if (expr.ops.length !== 2) return undefined;
  const callee = expr.op1;
  if (!isFunction(callee, 'Derivative')) return undefined;
  if (callee.ops.length > 2) return undefined;
  if (!callee.isPure) return undefined;

  const ce = expr.engine;
  const order = callee.ops.length === 2 ? Math.floor(callee.ops[1].N().re) : 1;
  if (!Number.isFinite(order) || order < 1) return undefined;

  const lit = resolveDerivativeFunctionLiteral(callee.op1);
  if (lit === undefined) return undefined;

  const x = expr.ops[1].N().re;
  if (Number.isNaN(x)) return undefined;

  return stencilDerivativeAt(ce, lit, x, order);
}

/**
 * The exact value of `Apply(Derivative(f, n), a)` when `f` is a special
 * function whose closed-form derivative is `0/0` at `a` and the derivative
 * exists there (`removablePointDerivative()`): `EllipticK′(0)` is `π/8`,
 * where the closed form `(E(m) − (1 − m)K(m))/(2m(1 − m))` gives `NaN`.
 *
 * `f` is an operator symbol of one operand (`EllipticK`, `EllipticE`,
 * `LambertW`), or a function literal of one parameter whose body is a call
 * of such a function with the parameter at the slot of the variable and no
 * other operand that holds the parameter (`x ↦ PolyLog(2, x)`). `a` is the
 * evaluated argument. `undefined` for any other expression.
 */
export function removableDerivativeOfApply(
  expr: Expression | undefined,
  args: ReadonlyArray<Expression>
): Expression | undefined {
  if (expr === undefined || !isFunction(expr, 'Apply')) return undefined;
  if (expr.nops !== 2 || args.length !== 1) return undefined;
  const callee = expr.op1;
  // A user function named `Derivative` is another function.
  if (!isFunction(callee, 'Derivative') || !isLibraryOperator(callee))
    return undefined;
  if (callee.nops > 2) return undefined;
  const order = callee.nops === 2 ? callee.ops[1].re : 1;
  if (!Number.isInteger(order) || order < 1 || order > 100) return undefined;
  const ce = expr.engine;
  const f = callee.op1;
  let call: Expression | undefined;
  if (isSymbol(f)) {
    // The binding of `f` where it was written, not the one where it is
    // evaluated: `EllipticK` shadowed in a scope that is gone is the user's.
    if (!isEngineAuthoredDefinition(f, { calculus: true })) return undefined;
    // A placeholder operand: the slot of the variable is not read.
    call = ce._fn(f.symbol, [ce.Zero]);
    if (removablePointSlot(call) !== 0) return undefined;
  } else if (isFunction(f, 'Function') && f.nops === 2) {
    const param = functionLiteralParameterName(f.ops[1]);
    if (param === '') return undefined;
    let body = f.op1;
    if (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
    const slot = removablePointSlot(body);
    if (slot === undefined || !isFunction(body)) return undefined;
    const variable = body.ops[slot];
    if (!isSymbol(variable) || variable.symbol !== param) return undefined;
    if (body.ops.some((op, i) => i !== slot && op.has(param))) return undefined;
    call = body;
  }
  if (call === undefined) return undefined;
  // A float 0 (`0.0`) gives the float of the exact value.
  const at = args[0];
  if (isNumber(at) && !at.isExact && at.re === 0 && at.im === 0)
    return removablePointDerivative(call, ce.Zero, order)?.N();
  return removablePointDerivative(call, at, order);
}

/**
 * The exact value of `Apply(Derivative(f, n), a)` from the Taylor series of
 * the body of `f` at `a`, when the closed form of the derivative gave `NaN`
 * there (`result`): `n!·cₙ` (`taylorCoefficientsAt()`). The derivative of
 * `x ↦ EllipticK(2x)` at 0 is `π/4`, where the closed form is `0/0`.
 *
 * `f` is a function literal of one parameter, or a symbol whose value is
 * one (`resolveDerivativeFunctionLiteral()`). Each other symbol of its body
 * is a constant: a series in a parameter holds for its generic values only,
 * and the value of `a` in `x ↦ EllipticK(a·x)` can be one where it does
 * not. `a` is an exact number. A float `a` (under `.N()`, the arguments
 * are floats) is read from its written exact argument
 * (`exactArgumentSources()`), or is a float 0, and gives the float of the
 * exact value. `undefined` in every other case, and when the body has no
 * Taylor series at `a` (a pole, a branch point, a Laurent or a Puiseux
 * series).
 */
export function seriesDerivativeOfApply(
  expr: Expression | undefined,
  args: ReadonlyArray<Expression>,
  result: Expression
): Expression | undefined {
  if (result.isNaN !== true) return undefined;
  if (expr === undefined || !isFunction(expr, 'Apply')) return undefined;
  if (expr.nops !== 2 || args.length !== 1) return undefined;
  const callee = expr.op1;
  if (!isFunction(callee, 'Derivative') || !isLibraryOperator(callee))
    return undefined;
  if (callee.nops > 2) return undefined;
  const order = callee.nops === 2 ? callee.ops[1].re : 1;
  if (!Number.isInteger(order) || order < 1 || order > 100) return undefined;
  const lit = resolveDerivativeFunctionLiteral(callee.op1);
  if (lit === undefined || !isFunction(lit)) return undefined;
  const param = functionLiteralParameterName(lit.ops[1]);
  if (param === '') return undefined;
  let body = lit.op1;
  if (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
  if (isFunction(body, 'Block')) return undefined;
  const ce = expr.engine;
  if (body.symbols.some((s) => s !== param && !ce.symbol(s).isConstant))
    return undefined;
  const at = args[0];
  if (!isNumber(at)) return undefined;
  let point: Expression | undefined = at.isExact ? at : undefined;
  if (point === undefined) {
    const source = exactArgumentSources(ce, [expr.ops[1]])[0]?.evaluate();
    if (source !== undefined && isNumber(source) && source.isExact)
      point = source;
    else if (at.re === 0 && at.im === 0) point = ce.Zero;
    else return undefined;
  }
  const coeffs = taylorCoefficientsAt(body, param, point, order, ce);
  if (coeffs === undefined) return undefined;
  // Each coefficient up to the order is finite: a body with a term that has
  // no value (a constant whose value is `NaN`) has no derivative.
  const finite = (c: Expression) =>
    c.isValid && c.isNaN !== true && c.isFinite === true;
  for (let k = 0; k < order; k++)
    if (!finite(coeffs[k].evaluate())) return undefined;
  const value = ce
    .function('Multiply', [
      ce.function('Factorial', [ce.number(order)]),
      coeffs[order],
    ])
    .evaluate();
  if (!finite(value)) return undefined;
  return at.isExact ? value : value.N();
}

/**
 * The numeric `order`-th derivative of the univariate function literal
 * `lit` at `x`, through the stencil `centeredDiffHigherOrder` — the SAME
 * function the compiled JavaScript target's `_SYS.nd` runs, so the two
 * routes agree bit-for-bit. A scalar function answers a machine number; a
 * point- or list-valued function is differentiated component by component
 * through the vector form of the stencil (`centeredDiffHigherOrderVector`,
 * one evaluation per sample) and answers a point (`Tuple`) when the
 * literal's result type is a point or a nominal type defined as one
 * (`declaredPointDerivativeType()`), or when the type says nothing and the
 * value at `x` is a point, a `List` otherwise, a component that the stencil
 * cannot compute being `NaN` in place — the value the compiled route emits.
 * `undefined` — the expression stays symbolic — when a scalar stencil answers
 * NaN, or when the function does not answer a vector of one length at every
 * sample.
 *
 * Which stencil runs is decided from the literal's result type
 * (`derivativeValueShape`); only a function whose type says nothing is
 * probed at `x` once, so the common typed scalar case costs no extra
 * evaluation. A compiled sample is an array for a point and for a list: when
 * the type says nothing and the sample at `x` was compiled, the function is
 * interpreted once at `x` to read the kind of its value. The evaluation
 * vehicle is the compiled literal where JIT is
 * available and the interpreted application otherwise (`numericApplier`).
 * The values are machine arithmetic throughout, so they are boxed as machine
 * numbers rather than wrapped in a `BigDecimal` at a higher engine
 * precision.
 */
function stencilDerivativeAt(
  ce: ComputeEngine,
  lit: Expression,
  x: number,
  order: number
): Expression | undefined {
  const result = functionResult(lit.type.type);
  const declaredPoint = declaredPointDerivativeType(result) !== undefined;
  const shape = derivativeValueShape(result);
  const { sample: fn, isPointAt } = numericApplier(ce, lit, shape);
  // The function is applied at `x` also when its result is a declared point:
  // a structured compiled program does so (`ND` of `machine-runtime.ts`), and
  // the number of applications is visible when the function has an effect.
  const vector =
    shape === 'vector' ||
    (shape === undefined && (Array.isArray(fn(x)) || declaredPoint));
  if (!vector) {
    const v = centeredDiffHigherOrder(
      (t) => {
        const value = fn(t);
        return typeof value === 'number' ? value : NaN;
      },
      x,
      order
    );
    if (Number.isNaN(v)) return undefined;
    // A numeric derivative is a float, even when its value is an integer
    // (`ND(x^2, 1)` is `2.0`). `+ 0` turns a -0 into 0.
    return ce.number(ce._inexactNumericValue(v + 0));
  }
  const components = centeredDiffHigherOrderVector(
    (t) => {
      const value = fn(t);
      return Array.isArray(value) ? value : undefined;
    },
    x,
    order
  );
  if (components === undefined) return undefined;
  const boxed = components.map((c) =>
    ce.number(ce._inexactNumericValue(c + 0))
  );
  const isPoint =
    declaredPoint ||
    (shape === undefined ? isPointAt(x) : isPointElementType(result));
  return ce.function(isPoint ? 'Tuple' : 'List', boxed);
}

/**
 * The type of the numeric derivative of a function whose result type is
 * `result`, when `result` is a nominal type defined as a tuple
 * (`type P = tuple<number, number>`): a plain tuple of numbers. The
 * derivative of a position is not a position, and the fields of `P` can have
 * types that a derivative does not have (`integer`). `undefined` for every
 * other type.
 */
function declaredPointDerivativeType(
  result: Type | undefined
): Type | undefined {
  if (result === undefined) return undefined;
  if (!isNominalType(resolveTypeAlias(result))) return undefined;
  const body = resolveTypeReference(result);
  if (body === 'tuple') return 'tuple';
  if (typeof body !== 'object' || body.kind !== 'tuple') return undefined;
  return {
    kind: 'tuple',
    elements: body.elements.map(() => ({ type: 'number' })),
  };
}

/**
 * The coordinates of a point: the operands of a `Tuple`, or the fields of a
 * value of a nominal type defined as a tuple (`P(3, 9)`), also through
 * another nominal type (`Q(P(3, 9))` with `type Q = P`) or an alias
 * (`P((3, 9))` with `type P = A` and `type alias A = tuple<number, number>`).
 * `undefined` for any other value. A value of a nominal type is neither a
 * `Tuple` nor a collection: it is an application of its constructor.
 */
function pointCoordinates(
  value: Expression
): ReadonlyArray<Expression> | undefined {
  while (isFunction(value)) {
    if (value.operator === 'Tuple') return value.ops;
    const type = value.type.type;
    if (!isNominalType(type) || value.operator !== type.name) return undefined;
    const { def } = type;
    if (typeof def === 'object' && def.kind === 'tuple')
      return value.nops === def.elements.length ? value.ops : undefined;
    // A type defined by the name of a type, or as the bare `tuple`, has one
    // field: the value of that type.
    const named = typeof def === 'object' && def.kind === 'reference';
    if ((!named && def !== 'tuple') || value.nops !== 1) return undefined;
    value = value.ops[0];
  }
  return undefined;
}

/**
 * The shape of the value of a function whose result type is `result`, for
 * the numeric derivative: `'vector'` for a point or a list of numbers,
 * `'scalar'` for a number, `undefined` when the type says nothing (`any`,
 * `unknown`, or absent) — the stencil then probes the function once.
 */
export function derivativeValueShape(
  result: Type | undefined
): 'vector' | 'scalar' | undefined {
  if (result === undefined || result === 'any' || result === 'unknown')
    return undefined;
  if (isPointElementType(result) || isSubtype(result, 'list<number>'))
    return 'vector';
  if (isSubtype(result, 'number')) return 'scalar';
  return undefined;
}

/**
 * Whether `o` is the order pair of a higher-order `D`: Mathematica's
 * `{x, n}` (a `Set`), or the same pair written as a list, `[x, n]`, which is
 * a variable and a number and so cannot be a list of variables.
 */
function isOrderSpec(
  o: Expression
): o is Expression & import('../global-types.js').FunctionInterface {
  if (isFunction(o, 'Set')) return true;
  return (
    isFunction(o, 'List') &&
    o.nops === 2 &&
    isSymbol(o.op1) &&
    isNumber(o.op2.canonical)
  );
}

/**
 * Does `e` hold an application of the `D` operator anywhere below it? The
 * symbolic differentiator leaves a `D(body, v)` where it has no rule
 * (`symbolic/derivative.ts`), so one inside a closed form marks it
 * incomplete. A user function that happens to be NAMED `D` is read the same
 * way; the cost of that misreading is the stencil where a closed form
 * existed, never a wrong value.
 */
function holdsUnresolvedD(e: Expression): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'D') return true;
  return e.ops.some(holdsUnresolvedD);
}

/**
 * A machine-number applier for a univariate function literal: the compiled
 * literal where JIT is available, the interpreted application otherwise. A
 * point- or list-valued function answers an array of its components, a
 * scalar one a number. The array does not show whether the value is a point:
 * `isPointAt(x)` answers it from the interpreted sample at `x`, and interprets
 * the function at `x` when there is none. `shape` is what the result type of
 * the function says of its value (`derivativeValueShape()`).
 */
function numericApplier(
  ce: ComputeEngine,
  lit: Expression,
  shape: 'vector' | 'scalar' | undefined
): {
  sample: (x: number) => number | number[];
  isPointAt: (x: number) => boolean;
} {
  // Whether the first interpreted value at each sampled argument is a point.
  // The kind of the value can change between two samples.
  const pointAt = new Map<number, boolean>();
  // The application is NUMERICIZED (`N()`), not merely evaluated: an exact
  // constant inside the value — `sin(1)` in `t ↦ [sin(1), t]` — would
  // otherwise stay symbolic at every sample and read as NaN.
  const interpreted = (x: number): number | number[] => {
    const value = ce.function('Apply', [lit, ce.number(x)]).N();
    // A point is not a collection.
    const coordinates = pointCoordinates(value);
    if (!pointAt.has(x)) pointAt.set(x, coordinates !== undefined);
    if (isNumber(value)) return realPart(value);
    if (coordinates !== undefined)
      return coordinates.map((c) => (isNumber(c) ? realPart(c) : NaN));
    // A record is a collection of key and value pairs, not of numbers.
    if (isDictionary(value)) return NaN;
    // `each` is absent on a collection whose elements cannot be enumerated.
    if (value.isCollection && typeof value.each === 'function')
      return [...value.each()].map((c) => (isNumber(c) ? realPart(c) : NaN));
    return NaN;
  };
  const isPointAt = (x: number): boolean => {
    if (!pointAt.has(x)) interpreted(x);
    return pointAt.get(x) === true;
  };
  const run = implicitCompile(ce, lit, 'nd')?.run as
    ((x: number) => unknown) | undefined;
  if (run === undefined) return { sample: interpreted, isPointAt };
  const sample = (x: number): number | number[] => {
    const value = integerSafeSample(run, x);
    // A compiled SYMBOL (a function name the caller did not resolve to its
    // literal) answers `undefined` for a positional argument; the
    // interpreted application still answers it.
    if (value === undefined) return interpreted(x);
    // A value of a type with named fields (`type P = tuple<x: number,
    // y: number>`) is compiled to an object, `{ x, y }`, as a record is. With
    // the fields `re` and `im`, it has the form of a complex number too: only
    // a function whose result is a number has no such value.
    if (
      shape !== 'scalar' &&
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value)
    )
      return interpreted(x);
    return Array.isArray(value) ? value.map(machineReal) : machineReal(value);
  };
  return { sample, isPointAt };
}

/**
 * A number literal as a machine real: its real part when its imaginary
 * part is zero, `NaN` otherwise — the same test the compiled route's
 * `realFn` applies, so a complex sample is rejected on both routes rather
 * than silently read as its real part.
 */
function realPart(n: Expression): number {
  return isNumber(n) && !n.isComplex ? n.re : NaN;
}

/**
 * A value the compiled literal answered, as a machine real: a number as it
 * is, a complex result object with a zero imaginary part as its real part,
 * anything else `NaN` (the test of the compiled route's `realFn`).
 */
function machineReal(value: unknown): number {
  if (typeof value === 'number') return value;
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { re?: unknown }).re === 'number' &&
    (value as { im?: unknown }).im === 0
  )
    return (value as { re: number }).re;
  return NaN;
}

/**
 * The `Function` literal a user-defined function symbol is bound to, or
 * `undefined`. A function defined by a lambda (`g(x, y) := x^2 y`, or
 * `Assign(g, Function(…))`) is installed as an OPERATOR definition that keeps
 * the literal on its `_lambdaLiteral` slot; the declare-then-assign idiom
 * (`ce.declare('g', 'function')` then `ce.assign`) keeps it as the symbol's
 * VALUE. `op.value` answers neither reliably — for the operator route it is
 * the operator wrapper, not the literal.
 */
function functionLiteralOf(
  ce: ComputeEngine,
  id: string
): Expression | undefined {
  const def = ce.lookupDefinition(id);
  if (def !== undefined && isOperatorDef(def)) {
    const literal = (def.operator as { _lambdaLiteral?: Expression })
      ._lambdaLiteral;
    return isFunction(literal, 'Function') ? literal : undefined;
  }
  const value = ce._getSymbolValue(id);
  return isFunction(value, 'Function') ? value : undefined;
}

/**
 * Run a function where the name of the canonical symbol `op` resolves to the
 * definition that `op` reads, when the current scope gives the name another
 * definition: a scope pushed after `op` was boxed declares the name again, or
 * `op` is a function value whose name has a new function (after `let h = f`
 * and a new `f`, the value of `h` is the name `f` with the earlier function).
 *
 * The function runs in the scope that `op` was bound in
 * (`_resolutionScope()`). When that scope no longer holds the definition of a
 * function value, the definition is lent to it (`withBorrowedBinding()`).
 *
 * `undefined` when the current scope gives the name the definition that `op`
 * reads, for a parameter, a binder variable or a block local (each reads its
 * activation), and for another symbol whose name does not resolve to that
 * definition from its scope either.
 */
function runnerForShadowedFunction(
  ce: ComputeEngine,
  op: Expression
): (<T>(fn: () => T) => T) | undefined {
  if (!isSymbol(op) || !op.isCanonical) return undefined;
  const occurrence = op as unknown as {
    _isFunctionValue?: boolean;
    _readDefinition?(): BoxedDefinition | undefined;
    _resolutionScope?(): Scope | undefined;
  };
  const def = occurrence._readDefinition?.();
  // The operator definitions are compared, not the binding records: a
  // function value has a record of its own (`BoxedSymbol._asFunctionValue()`).
  const resolves = () =>
    definitionOf(ce.lookupDefinition(op.symbol)) === definitionOf(def);
  if (def === undefined || resolves()) return undefined;
  const scope = occurrence._resolutionScope?.();
  // Checked so that the evaluation in `scope` does not come back here.
  if (scope !== undefined && ce._inScope(scope, resolves))
    return (fn) => ce._inScope(scope, fn);
  if (occurrence._isFunctionValue !== true) return undefined;
  return (fn) => {
    const lent = () => withBorrowedBinding(ce, op.symbol, def, fn);
    return scope === undefined ? lent() : ce._inScope(scope, lent);
  };
}

/**
 * Whether the first operand `f` of `Limit(f, x, a)` is a bare symbol that
 * names a function: an operator (`Sin`, a function defined by `g(t) := …`)
 * or a symbol of function type (`ce.declare('g', 'function')`). Such an
 * operand has its own parameter, so `x` is the limit point, not the variable.
 * A symbol that holds a formula (`G := sin(x)`) or has no value does not
 * name a function.
 */
function limitOperandNamesFunction(ce: ComputeEngine, f: Expression): boolean {
  if (!isSymbol(f)) return false;
  if (isOperatorDef(ce.lookupDefinition(f.symbol))) return true;
  return f.type.matches('function');
}

/** The expression that a parenthesized operand holds. A sequence of one
 * expression is that expression. */
function withoutParentheses(f: Expression | undefined): Expression | undefined {
  while (isFunction(f, 'Delimiter')) {
    let inner: Expression | undefined = f.op1;
    if (isFunction(inner, 'Sequence')) {
      if (inner.nops !== 1) break;
      inner = inner.op1;
    }
    if (inner === undefined) break;
    f = inner;
  }
  return f;
}

/**
 * The function literal of the first operand of the implicit form of `Limit`
 * and `NLimit`: `Limit(expr, point)` and `Limit(expr, point, direction)`,
 * where the variable is not written. `NIntegrate(expr, a, b)` and
 * `ND(expr, point)` read their first operand the same way: the variable of
 * `NIntegrate(√x, 0, 1)` is `x`, also after `x := 4`, so the value is 2/3,
 * the value of `Integrate(√x, Limits(Nothing, 0, 1))`.
 *
 * The variable is a bound variable. It never takes the value assigned to a
 * symbol of the same name, and the order of boxing and assignment does not
 * change it. The shared `canonicalFunctionLiteral()` makes the parameters
 * from the unknowns of the body, that is the symbols with no value: after
 * `x := 4`, the body `√x` had no parameter, and `Limit(√x, a)` was the limit
 * of the constant 2. When `x` had no value at boxing, it was the limit as
 * x → a. Here the variable comes from the symbols written in the body,
 * assigned or not: the first of them in sorted order (code-unit order, so an
 * uppercase letter comes before a lowercase one: `y` for `y·z`, `a` for
 * `a·x`). When nothing is assigned, this is the first unknown, the variable
 * that `canonicalFunctionLiteral()` gives. A constant (`Pi`, `ExponentialE`),
 * a symbol of a library, a symbol that names a function and a symbol bound
 * inside the body (the index of a `Sum`) are not candidates.
 *
 * A parenthesized operand `(√x)` is the expression it holds, as in
 * `canonicalFunctionLiteral()`. When the body has no candidate, the result
 * is that of `canonicalFunctionLiteral()`. A `Function` literal and a body
 * with anonymous slots (`_`) keep that result too, because they name their
 * own parameters. A bare function name keeps its callable meaning.
 *
 * For the operand of a numerical operator, `inBounds` has the names written
 * in its other operands, and a name bound around the call (a parameter, an index) that
 * is not one of them is the variable only when there is no other candidate
 * (`boundNamesLast()`). `originalNames` gives the name that a renamed symbol
 * had (`withoutCapturedNames()`), which decides its place in the order.
 *
 * For Limit a lone scalar can be the variable itself. Numerical callbacks
 * may read a stored formula at evaluation (`numericalCallback()`).
 * A parenthesized sequence of several expressions
 * (`(a; b)`, which becomes a `Block`) also keeps it.
 */
function canonicalImplicitLimitFunction(
  ce: ComputeEngine,
  f: Expression | undefined,
  asWritten = false,
  inBounds?: ReadonlySet<string>,
  originalNames?: ReadonlyMap<string, string>,
  isBound?: (name: string) => boolean | undefined
): Expression | undefined {
  const candidatesOf = (body: Expression): string[] => {
    if (asWritten) return implicitVariableCandidatesAsWritten(body);
    const names = implicitVariableCandidates(body);
    if (originalNames?.size) {
      const key = (name: string) => originalNames.get(name) ?? name;
      names.sort((a, b) => (key(a) < key(b) ? -1 : 1));
    }
    return inBounds ? boundNamesLast(body, names, inBounds, isBound) : names;
  };
  f = withoutParentheses(f);
  // The variable of the limit is a bound variable, also when the operand is
  // the literal `Function(body, x)` that the parser makes from
  // `\lim_{x \to a}`: `x(1+a)` in the body is a product.
  if (asWritten && isSymbol(f) && !limitOperandNamesFunction(ce, f)) {
    const [name] = candidatesOf(f.canonical);
    if (name)
      return (
        canonicalFunctionLiteralArguments(ce, [f, f], { liftedBody: true }) ??
        undefined
      );
  }
  const fn = canonicalFunctionLiteral(f, { liftedBody: true });
  if (
    f === undefined ||
    isSymbol(f) ||
    isFunction(f, 'Function') ||
    isFunction(f, 'Delimiter')
  )
    return fn;
  // An operand of unknown type that is not a literal is a held callee for
  // `canonicalFunctionLiteral()` (`If(x < 0, x, 5)` with `x` of unknown
  // type, `g(x)` with `g` undeclared). Here it is the body of the limit:
  // the handlers read the operands of the first operand as the body and the
  // variable of a literal, so `If(…)` would be read as the limit of `x < 0`.
  // An operand that denotes a function (`InverseFunction(Sin)`, returned
  // raw by `canonicalFunctionLiteral()`, so its own type reads `unknown`)
  // keeps that result.
  if (!isFunction(fn, 'Function')) {
    if (fn === undefined || !fn.canonical.type.isUnknown) return fn;
    const candidates = candidatesOf(fn);
    return (
      canonicalFunctionLiteralArguments(
        ce,
        candidates.length === 0
          ? [f]
          : [f, ce.symbol(candidates[0], { canonical: false })],
        { liftedBody: true }
      ) ?? fn
    );
  }
  const params = fn.ops.slice(1).map((p) => functionLiteralParameterName(p));
  if (params.some((p) => ANONYMOUS_SLOT_NAMES.has(p))) return fn;

  // The candidates: the unknowns of the body, and the user symbols that the
  // body reads and that have a value (`implicitVariableCandidates`).
  const candidates = candidatesOf(fn.op1);
  if (candidates.length === 0)
    return (
      canonicalFunctionLiteralArguments(ce, [f], { liftedBody: true }) ?? fn
    );
  const v = candidates[0];
  // The literal has the variable as its one parameter. The other symbols are
  // free: a literal `Function(y·z, y, z)` would make `z` a parameter that the
  // limit never binds, and compiled code read it as an unbound parameter
  // (NaN) where the interpreter reads the free symbol `z`.
  if (params.length === 1 && params[0] === v) return fn;
  return (
    canonicalFunctionLiteralArguments(
      ce,
      [f, ce.symbol(v, { canonical: false })],
      { liftedBody: true }
    ) ?? fn
  );
}

/**
 * The variable of `D(formula)` and `Series(formula)`, where none is written:
 * the single candidate of the canonical `formula`, or `x` among several.
 *
 * None is chosen for a function literal, which writes its own variable
 * (`writesOwnVariable()`): `D(j ↦ a·j)` stays unevaluated, as `D(j ↦ 2j)` does.
 */
function singleImplicitVariable(formula: Expression): string | undefined {
  if (writesOwnVariable(formula)) return undefined;
  const names = implicitVariableCandidatesAsWritten(formula);
  if (names.length === 1) return names[0];
  return names.includes('x') ? 'x' : undefined;
}

/**
 * The canonical first operand of `NIntegrate`, `NLimit` and `ND`. An
 * operand that holds a request (`Evaluate(F)`, `ReleaseHold(h)`) and is not
 * a function literal has no variable yet: the request gives the formula at
 * evaluation (`preparedNumericalOperand()`), and the variable is chosen from
 * that formula. A symbol in a request stands for its value: `F` in
 * `Evaluate(F)` is not the variable, and with `F := exp(-t)` the integrand
 * of `NIntegrate(Evaluate(F), 0, 1)` is `exp(-t)`, in `t`. Any other operand
 * is read as the implicit form of `Limit`
 * (`canonicalImplicitLimitFunction()`), and the evaluation reads it again
 * when a name in it gets a formula later (`staleImplicitOperand()`).
 */
function canonicalNumericalOperand(
  ce: ComputeEngine,
  f: Expression | undefined,
  others: ReadonlyArray<Expression>
): Expression | undefined {
  // Canonicalization can erase a request, for instance in 0 * Evaluate(g()).
  if (f !== undefined && !isFunction(f, 'Function') && hasQuotationRequests(f))
    return f;
  const inBounds = new Set(others.flatMap((op) => op.symbols));
  f = withoutParentheses(f);
  const fn = canonicalImplicitLimitFunction(ce, f, false, inBounds);
  // A name that holds a constant of a program is bound now: read by name at
  // the evaluation, it would be the constant of a later program.
  if (fn !== undefined && isSymbol(fn) && !fn.isCanonical) {
    const def = ce.lookupDefinition(fn.symbol);
    if (isValueDef(def) && def.value.isConstant && def.value._programVariable)
      return fn.canonical;
  }
  if (isFunction(f) && f.operator !== 'Function' && isFunction(fn, 'Function'))
    noteImplicitLiteral(fn, f, inBounds);
  // A literal that is canonical already comes from a value or from a host.
  else if (isFunction(f, 'Function') && !f.isCanonical && fn)
    noteWrittenOperand(fn);
  return fn;
}

/**
 * Whether the operand described by `d` holds a request (`Evaluate(V)`,
 * `ReleaseHold(h)`) outside a function literal: the type handler of `ND`
 * reads it, because such an operand gives its formula only at evaluation
 * (`canonicalNumericalOperand()`).
 */
function descriptorHoldsRequest(d: OperandDescriptor): boolean {
  const structure = d.structureOf?.();
  if (structure?.kind === 'list-literal' || structure?.kind === 'tuple')
    return structure.elements.some(descriptorHoldsRequest);
  if (structure?.kind !== 'application') return false;
  if (structure.head === 'Evaluate' || structure.head === 'ReleaseHold')
    return true;
  return structure.children.some(descriptorHoldsRequest);
}

/**
 * The first operand `input` of `NIntegrate`, `NLimit` or `ND` with its
 * requests resolved (`canonicalNumericalOperand()`): each request is
 * replaced by its value, and the variable is chosen from the result as for
 * a formula written in place. A value that is a symbol, is not a constant
 * (`Pi`) and does not name a function is its own variable (`P := t` gives
 * `t ↦ t`), as for a stored formula (`loneFormulaLiteral()`). An operand
 * with no request is returned as is. The error of a request is the result.
 */
function preparedNumericalOperand(
  ce: ComputeEngine,
  input: Expression,
  options: EvaluateHandlerOptions
): Expression {
  if (isFunction(input, 'Function') || !hasQuotationRequests(input))
    return input;
  const prepared = prepareQuotation(input, options);
  if ('error' in prepared) return prepared.error;
  const value = prepared.value.canonical;
  if (
    isSymbol(value) &&
    !value.isConstant &&
    !limitOperandNamesFunction(ce, value)
  )
    return loneFormulaLiteral(ce, value) ?? value;
  return canonicalImplicitLimitFunction(ce, value) ?? value;
}

/**
 * The operand `operand` of a numerical operator with its variable chosen again,
 * when a name in it got, lost or changed its formula (`staleImplicitOperand()`);
 * otherwise `operand`.
 */
function currentImplicitOperand(
  ce: ComputeEngine,
  operand: Expression
): Expression | undefined {
  const stale = staleImplicitOperand(operand);
  if (stale === undefined) return operand;
  const { written, inBounds } = stale;
  const values = parameterValues(written, operand);
  const originalNames = new Map<string, string>();
  return canonicalImplicitLimitFunction(
    ce,
    values
      ? withoutCapturedNames(
          ce,
          rewriteFormula(written.canonical, (s) => values.get(s.symbol)),
          values.values(),
          originalNames
        )
      : written,
    false,
    inBounds,
    originalNames
  );
}

/**
 * Run `choose`, which chooses the variable of the operand `operand` from the
 * names in the current scope, with each constant that the operand reads and that
 * a later program declared again (`replacedProgramConstant()`) bound to its
 * name: with `const c = 3`, the variable of `NIntegrate(c·x, 0, 1)` stays `x`
 * after `const c = a + 1`.
 *
 * The samples are not computed in `choose`: the implicit compiler finds a
 * replaced constant by the definition that its name has in the current scope.
 */
function withOperandConstants<T>(
  ce: ComputeEngine,
  operand: Expression,
  choose: () => T
): T {
  if (!hasReplacedVariables(ce)) return choose();
  const constants = new Map<string, BoxedDefinition>();
  rewriteWithBinders(operand, (s) => {
    const constant = replacedProgramConstant(s);
    const current = ce.lookupDefinition(s.symbol);
    // A parameter or a local with the name of the constant is not a new
    // declaration of it.
    if (constant && isValueDef(current) && current.value._programVariable)
      constants.set(s.symbol, constant);
    return s;
  });
  let run = choose;
  for (const [name, constant] of constants) {
    const inner = run;
    run = () => withBorrowedBinding(ce, name, constant, inner);
  }
  return run();
}

/**
 * The evaluation `evaluate` of `NIntegrate`, `NLimit` or `ND`, on the
 * operands with the requests of the first one resolved
 * (`preparedNumericalOperand()`). When `evaluate` gives no value (a bound
 * or a point that is not a number), the call stays unevaluated on the
 * resolved operand, so that a later evaluation does not run the requests
 * again.
 */
function numericalEvaluation(
  operator: 'ND' | 'NIntegrate' | 'NLimit',
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>
): NonNullable<EvaluateHandlerOptions['inherited']> {
  return (ops, options) => {
    const [operand, ...rest] = ops;
    if (operand === undefined) return evaluate(ops, options);
    const { engine } = options;
    const input = preparedNumericalOperand(engine, operand, options);
    if (input === operand) {
      // With no value, the call stays unevaluated on `operand`: the names can
      // get other formulas later.
      const current = withOperandConstants(engine, operand, () =>
        currentImplicitOperand(engine, operand)
      );
      if (current === operand)
        return (
          evaluate(ops, options) ??
          withFunctionNameBound(engine, operator, operand, rest)
        );
      // `ND` promises a scalar when the shape of its operand is not known
      // (`numericalCallback()`). The type of `ND((F, 2F), 1)` is a point
      // before `F` gets a formula.
      if (
        operator === 'ND' &&
        isFunction(current, 'Function') &&
        derivativeValueShape(current.op1.type.type) === 'vector' &&
        isFunction(operand, 'Function') &&
        derivativeValueShape(operand.op1.type.type) !== 'vector'
      )
        return undefined;
      return evaluate(current ? [current, ...rest] : ops, options);
    }
    if (isFunction(input, 'Error')) return input;
    return (
      evaluate([input, ...rest], options) ??
      engine._fn(operator, [input, ...rest])
    );
  };
}

/**
 * The numerical operator `operator`, which has no value yet, with its operand
 * bound when it is the name of a function. `undefined` for any other operand.
 *
 * The operand has no definition: its name is looked up at the evaluation. A local
 * has no value once its call has ended, so the end of the call must recognize its
 * name and put the function in place (`snapshotRunVariables()`,
 * `function-utils.ts`). A name of the caller must not be read as a local of a
 * function that receives the call as an argument.
 */
function withFunctionNameBound(
  ce: ComputeEngine,
  operator: string,
  operand: Expression,
  rest: ReadonlyArray<Expression>
): Expression | undefined {
  if (!isSymbol(operand) || operand.isCanonical) return undefined;
  const def = ce.lookupDefinition(operand.symbol);
  if (def === undefined) return undefined;
  if (isValueDef(def) && !def.value.value?.type.matches('function'))
    return undefined;
  const bound = operand.canonical;
  return isSymbol(bound) &&
    (bound.valueDefinition ?? bound.operatorDefinition) !== undefined
    ? ce._fn(operator, [bound, ...rest])
    : undefined;
}

/** Whether `node` is a call of the library's `NIntegrate`, `NLimit` or `ND`. */
function isNumericalOperator(node: Expression): boolean {
  return (
    isLibraryOperator(node, 'NIntegrate') ||
    isLibraryOperator(node, 'NLimit') ||
    isLibraryOperator(node, 'ND')
  );
}

/**
 * The two walks around the substitution of the parameters of a function in
 * `expr`, a value that leaves the call (`bindingKeyedSubs()`,
 * `function-utils.ts`), for each operand of `NIntegrate`, `NLimit` and `ND`
 * whose variable was chosen by the rule of the implicit form. `valueOf` gives
 * the value of the parameter that has a definition.
 *
 * The elements of the list `[NIntegrate(2p, 0, 1) for a in 1..2]` are evaluated
 * after the call ends, when `p` has no value, and the variable of the literal
 * `(p) => 2p` hides the `p` of the function. The first walk gives the literal a
 * variable that nothing reads: in `(v) => 2p`, `p` is the parameter. The
 * substitution then gives `(v) => 2t^2` for the call `g(t^2)`, and renames an
 * index that would capture a name of the caller, as in every other operand. The
 * second walk (`close`) chooses the variable again: `(t) => 2t^2`.
 *
 * A formula that a call puts in the operand of a calculus operator is read in
 * the variable of that operator (`docs/SCOPING-MODEL.md`, "The arguments of a
 * call"). So a written variable is not renamed (`keepsVariable`): with
 * `[NIntegrate(t => k*p, 0, 1) for k in 1..2]`, the call `g(t^2)` integrates
 * `k*t^2` in `t`, and `close` binds the `t` of `t^2` to the written `t`. The
 * free names of a function that the call gives are the names of the caller: the
 * written variable is then renamed, as the parameter of an ordinary function is.
 */
function openNumericalOperands(
  expr: Expression,
  valueOf: Parameters<OpenNumericalOperandsFn>[1],
  values: Parameters<OpenNumericalOperandsFn>[2],
  binds: Parameters<OpenNumericalOperandsFn>[3],
  heldValues: Parameters<OpenNumericalOperandsFn>[4]
): ReturnType<OpenNumericalOperandsFn> {
  const ce = expr.engine;
  // The variables that nothing reads, with the names in the point or the bounds
  // that are not replaced.
  const placeholders = new Map<string, ReadonlySet<string>>();
  // The operands with a written variable that the substitution must not rename,
  // and their scopes, which a rebuilt literal keeps.
  const writtenLiterals = new Set<Expression>();
  const writtenScopes = new Set<Scope>();
  const addWrittenLiterals = (node: Expression): void => {
    for (const operator of ['NIntegrate', 'NLimit', 'ND'])
      for (const app of node.getSubexpressions(operator)) {
        if (!isFunction(app) || !isNumericalOperator(app)) continue;
        const literal = app.op1;
        if (!isFunction(literal, 'Function') || literal.nops !== 2) continue;
        const variable = sym(literal.op2);
        const scope = literal.op1.localScope;
        if (variable === undefined || !scope) continue;
        // `t => p` that a call gives to the parameter `h` of
        // `NIntegrate(h, 0, b)` is an ordinary function.
        if (!isWrittenOperand(literal)) continue;
        // The body of several statements is not one formula.
        if (liftIntegrand(literal) === literal) continue;
        // The values of the parameters that this operand reads.
        const names = new Set([
          ...literal.unknowns,
          ...literal.references,
          ...literal.referencedFunctions,
        ]);
        const capturing = [...names]
          .map((name) =>
            valueOf(name, scopeOf(literal, name)?.bindings.get(name))
          )
          .filter((value) => value !== undefined)
          .filter((value) =>
            formulaNames(value, heldValues.has(value)).has(variable)
          );
        if (capturing.length === 0 || capturing.some(holdsFunction)) continue;
        writtenLiterals.add(literal);
        writtenScopes.add(scope);
      }
  };
  const isWritten = (literal: Expression): boolean =>
    isFunction(literal, 'Function') &&
    literal.op1.localScope !== undefined &&
    writtenScopes.has(literal.op1.localScope);
  // The scopes of the literals that the walk replaced, with their variables: a
  // scope inside still has them around it.
  const replaced = new Map<Scope, string>();
  const placeholder = (inBounds: ReadonlySet<string>): Expression => {
    let i = placeholders.size + 1;
    let name = `v_${i}`;
    while (
      placeholders.has(name) ||
      expr.has(name) ||
      values.some((value) => value.has(name)) ||
      ce.lookupDefinition(name) !== undefined
    )
      name = `v_${++i}`;
    placeholders.set(name, inBounds);
    return ce.symbol(name, { canonical: false });
  };
  const scopeOf = (literal: Expression, name: string): Scope | undefined => {
    let scope = isFunction(literal, 'Function')
      ? literal.op1.localScope?.parent
      : undefined;
    while (scope && (!scope.bindings.has(name) || replaced.get(scope) === name))
      scope = scope.parent;
    return scope ?? undefined;
  };
  addWrittenLiterals(expr);

  const openLiteral = (
    literal: Expression,
    shadowed: ReadonlySet<string> | undefined
  ): Expression | undefined => {
    const record = implicitLiteralRecord(literal);
    if (record === undefined || !isFunction(literal, 'Function'))
      return undefined;
    const { written, inBounds } = record;
    const parameterValue = (name: string): Expression | undefined =>
      shadowed?.has(name)
        ? undefined
        : valueOf(name, scopeOf(literal, name)?.bindings.get(name));
    const formulas = [...written.unknowns, ...written.references]
      .map(parameterValue)
      .filter(
        (value) =>
          value !== undefined && isFormulaValue(value, heldValues.has(value))
      );
    if (formulas.length === 0) return undefined;
    // A local of the function with the name of a variable of the caller gets its
    // value: the variable is chosen by its name.
    const locals = capturedNames(ce, formulas as Expression[]);
    const localValue = (s: Expression & { symbol: string }) => {
      if (!locals.has(s.symbol) || shadowed?.has(s.symbol)) return undefined;
      if (parameterValue(s.symbol) !== undefined) return undefined;
      const def = ce.lookupDefinition(s.symbol);
      return isValueDef(def) ? def.value.value : undefined;
    };
    const variable = sym(literal.op2);
    const body = liftIntegrand(literal);
    const around = literal.op1.localScope?.parent ?? undefined;
    const variableScope =
      variable === undefined ? undefined : scopeOf(literal, variable);
    const outer =
      variable === undefined
        ? undefined
        : variableScope === undefined
          ? ce.symbol(variable, { canonical: false })
          : ce._inScope(variableScope, () => ce.symbol(variable));
    // The values of the locals are read in the frame of the call.
    const operand = rewriteFormula(
      body,
      (s) => localValue(s) ?? (s.symbol === variable ? outer : undefined)
    );
    const unread = placeholder(
      new Set(
        [...inBounds].filter((name) => parameterValue(name) === undefined)
      )
    );
    const opened = ce._inScope(around, () =>
      canonicalFunctionLiteralArguments(ce, [operand, unread], {
        liftedBody: true,
      })
    );
    if (opened && literal.op1.localScope && variable)
      replaced.set(literal.op1.localScope, variable);
    // The operators inside are rebuilt with the literal.
    if (opened) addWrittenLiterals(opened);
    return opened;
  };

  const opened = rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    // A parameter alone (`NIntegrate(p, 0, 1)`) to which the call gives a
    // formula: `(v) => p`. A name alone is read as the name of a function once
    // the call has ended. The canonical form of the call would check the type
    // of a bound that is a parameter with no value.
    (app, ops, shadowed) => {
      if (!isFunction(app) || !isNumericalOperator(app)) return undefined;
      const [operand, ...bounds] = ops;
      if (isSymbol(operand)) {
        const def = operand.valueDefinition;
        const value =
          def === undefined || shadowed?.has(operand.symbol)
            ? undefined
            : valueOf(operand.symbol, { value: def });
        if (
          value === undefined ||
          !isFormulaValue(value, heldValues.has(value))
        )
          return undefined;
        const literal = canonicalFunctionLiteralArguments(
          ce,
          [operand, placeholder(new Set())],
          { liftedBody: true }
        );
        return literal && ce._fn(app.operator, [literal, ...bounds]);
      }
      return operand === app.op1
        ? undefined
        : ce._fn(app.operator, [operand, ...bounds]);
    },
    openLiteral,
    binds,
    { setBuilders: true, capture: true }
  );
  if (placeholders.size === 0 && writtenLiterals.size === 0) return undefined;

  const close = (substituted: Expression): Expression =>
    rewriteWithBinders(
      substituted,
      (s) => s,
      undefined,
      false,
      undefined,
      (app, ops, shadowed) => {
        if (!isFunction(app) || !isNumericalOperator(app)) return undefined;
        const [literal, ...bounds] = ops;
        if (!isFunction(literal, 'Function')) return undefined;
        if (isWritten(literal) && !writtenLiterals.has(literal)) {
          const operand = ce._inScope(
            literal.op1.localScope?.parent ?? undefined,
            () =>
              canonicalFunctionLiteralArguments(
                ce,
                [liftIntegrand(literal), literal.op2],
                { liftedBody: true }
              )
          );
          if (operand === undefined) return undefined;
          noteWrittenOperand(operand);
          return ce._fn(app.operator, [operand, ...bounds]);
        }
        const kept = placeholders.get(sym(literal.op2) ?? '');
        if (kept === undefined) return undefined;
        const body = liftIntegrand(literal);
        // The names of the caller: a name bound around the call is not free.
        const freeNames = freeNamesIn(body);
        // An index in the point or the bounds can have a new name.
        const inBounds = new Set(
          bounds
            .flatMap((op) => op.symbols)
            .filter((name) => kept.has(name) || shadowed?.has(name))
        );
        const operand = ce._inScope(
          literal.op1.localScope?.parent ?? undefined,
          () =>
            isSymbol(body) && !body.isConstant
              ? loneFormulaLiteral(ce, body)
              : canonicalImplicitLimitFunction(
                  ce,
                  body,
                  false,
                  inBounds,
                  undefined,
                  (name) =>
                    freeNames.has(name)
                      ? false
                      : shadowed?.has(name) || undefined
                )
        );
        if (operand === undefined) return undefined;
        if (isFunction(body) && isFunction(operand, 'Function'))
          noteImplicitLiteral(operand, body, inBounds);
        return ce._fn(app.operator, [operand, ...bounds]);
      },
      undefined,
      undefined,
      { setBuilders: true, capture: true }
    );
  return {
    opened,
    close,
    // The scope of the body binds the variable too.
    keepsVariable: (node) =>
      isWritten(node) ||
      (node.localScope !== undefined && writtenScopes.has(node.localScope)),
    copied: (before, after) => {
      if (!isWritten(before) || !isFunction(after, 'Function')) return;
      writtenScopes.add(after.op1.localScope!);
      noteWrittenOperand(after);
    },
  };
}
_setOpenNumericalOperands(openNumericalOperands);

/**
 * `expr`, which holds `formulas` of the caller, with each free name of the
 * caller that has a value in the running call (`capturedNames()`) renamed to
 * a name with no definition. In the call `g(a·x^2, 3)` of
 * `g(p, x) := NIntegrate(p, 0, x)`, the `x` of the caller is not 3. Each new
 * name is added to `originalNames`, with the old one.
 */
function withoutCapturedNames(
  ce: ComputeEngine,
  expr: Expression,
  formulas: Iterable<Expression>,
  originalNames?: Map<string, string>
): Expression {
  const names: Record<string, Expression> = {};
  for (const name of capturedNames(ce, formulas)) {
    let i = 1;
    while (
      expr.has(`${name}_${i}`) ||
      ce.lookupDefinition(`${name}_${i}`) !== undefined
    )
      i += 1;
    names[name] = ce.symbol(`${name}_${i}`, { canonical: false });
    originalNames?.set(`${name}_${i}`, name);
  }
  return Object.keys(names).length === 0 ? expr : expr.subs(names);
}

/**
 * Infer the parameter of a stored formula as for a formula written in place.
 */
function loneFormulaLiteral(
  ce: ComputeEngine,
  value: Expression
): Expression | undefined {
  // A formula that is a symbol (`G := x`) is its own variable:
  // `canonicalImplicitLimitFunction()` keeps a bare symbol as the name of a
  // function, so the literal `x ↦ x` is made here.
  const fn = isSymbol(value)
    ? ce.function('Function', [
        value,
        ce.symbol(value.symbol, { canonical: false }),
      ])
    : canonicalImplicitLimitFunction(ce, value);
  return isFunction(fn, 'Function') ? fn : undefined;
}

/**
 * The integrand of `Integrate` when the limits name the variables `vars` and
 * `integrand` has a slot (`_`, `_1`, …), or `undefined` for any other
 * integrand.
 *
 * The limits give the parameters of the integrand, so the slot is a parameter
 * of the function around the integral: in `3 |> integrate(_*t, t)` it is the
 * piped value, and the integrand is `t ↦ _*t`, as the operand of
 * `Limit(_*t, t, 2)` is. The slot must stay free in the integral.
 * `canonicalFunctionLiteral()` would make it the parameter of the integrand,
 * and the stage of the pipe would have no slot.
 *
 * An integrand that is only a slot is not made into a literal, because its
 * value can be a function.
 */
function integrandWithOuterSlots(
  ce: ComputeEngine,
  integrand: Expression,
  vars: ReadonlyArray<Expression>
): Expression | undefined {
  if (vars.length === 0) return undefined;
  const body = withoutParentheses(integrand);
  if (body === undefined || isFunction(body, 'Function')) return undefined;
  if (freeAnonymousSlots(body).size === 0) return undefined;
  if (isSymbol(body)) return body.canonical;
  return canonicalFunctionLiteralArguments(ce, [body, ...vars], {
    liftedBody: true,
  });
}

/**
 * The function literal of the integrand of `Integrate` when no limit names
 * a variable (`Integrate(√x, Limits(Nothing, 0, 1))`), or `undefined` to
 * keep `fn`, the literal that `canonicalFunctionLiteral()` made from the
 * unknowns of `integrand`.
 *
 * The parameters are the implicit variables: the first symbols of the body
 * in sorted order (`implicitVariableCandidates`), one for each limit that
 * names no variable. A symbol with an assigned value is a candidate, so the
 * order of boxing and assignment does not change the variables: after
 * `x := 4`, the parameter of `√x` is `x`, and the integral is 2/3. When
 * nothing has a value and there is one symbol for each limit, the
 * parameters are those of `fn`. The other symbols are free, as in the
 * implicit form of `Limit`: with `Function(x·y, x, y)` and one limit, `y`
 * was a parameter that the integral never binds, and compiled code read the
 * value of `y` where the interpreter kept the symbol `y`.
 *
 * A bare-symbol integrand, a `Function` literal and a literal with
 * anonymous slots (`_`) keep `fn`, because they name their own parameters
 * or are not a literal. An integral with no limits keeps `fn` too, so a
 * symbol with an assigned value is not one of its variables: after
 * `x := 5`, `Integrate(x^2)` has no parameter (`docs/SCOPING-MODEL.md`).
 */
function implicitLiteralParameters(
  ce: ComputeEngine,
  integrand: Expression,
  fn: Expression,
  limits: ReadonlyArray<Expression>
): Expression | undefined {
  if (
    isSymbol(integrand) ||
    isFunction(integrand, 'Function') ||
    !isFunction(fn, 'Function')
  )
    return undefined;
  const params = fn.ops.slice(1).map((p) => functionLiteralParameterName(p));
  if (params.some((p) => p === '' || ANONYMOUS_SLOT_NAMES.has(p)))
    return undefined;
  const count = limits.filter(
    (l) => isFunction(l, 'Limits') && sym(l.op1) === 'Nothing'
  ).length;
  if (count === 0) return undefined;
  const chosen = implicitVariableCandidatesAsWritten(fn.op1).slice(0, count);
  if (
    chosen.length === params.length &&
    chosen.every((v, i) => v === params[i])
  )
    return undefined;
  // No candidate (every symbol of the body cannot hold a number, as `L` in
  // `Length(L)` with `L: list<integer>`): the literal has no parameter, and
  // its symbols keep their values. `canonicalFunctionLiteral()` reads an
  // empty parameter list as "infer the parameters", and would bind `L`.
  if (chosen.length === 0)
    return canonicalFunctionLiteralArguments(ce, [integrand]);
  return canonicalFunctionLiteral(integrand, {
    params: chosen.map((v) => ce.symbol(v, { canonical: false })),
  });
}

/**
 * The direction of the numeric two-sided limit at the finite point `x` of a
 * function with no non-real constant, as `limit()` reads it: 0 for both
 * sides, 1 for the limit from above, -1 for the limit from below.
 *
 * A side is left out when the function has no real value near the point on
 * that side (`ln(x)` below 0, `arccos(x)` above 1, `x^x` below 0): the
 * limit is then the limit from the other side. `isNotReal(t)` tells that
 * the value at `t` is a number with an imaginary part. It must hold at each
 * of three arguments near the point: a sample that is `NaN` is not a sign of
 * such a side, because it can come from an overflow where the function has
 * real values (`e^(1/x)/(1 + e^(1/x))` is `∞/∞` at 0.001, with the limit 1
 * from above and 0 from below). A function that is real on neither side
 * keeps both sides, and its limit is `NaN`.
 */
function limitDirection(isNotReal: (x: number) => boolean, x: number): number {
  const scale = Math.max(1, Math.abs(x));
  const notReal = (side: 1 | -1): boolean =>
    [1e-3, 1e-6, 1e-9].every((h) => isNotReal(x + side * h * scale));
  const above = !notReal(1);
  const below = !notReal(-1);
  if (above && !below) return 1;
  if (below && !above) return -1;
  return 0;
}

function integerSafeSample<T>(run: (x: number) => T, x: number): T | number {
  try {
    return run(x);
  } catch (error) {
    if (error instanceof UnsafeIntegerError) return NaN;
    throw error;
  }
}

/**
 * The numeric limit of the function literal `f` at the point `x`, by
 * Richardson extrapolation, as a float. `undefined` when the point has no
 * numeric value; `NaN` when the samples do not converge.
 *
 * A function with no non-real constant is sampled as a real function, with
 * compiled machine arithmetic when the body compiles. A function with a
 * non-real constant (`t ↦ Gamma(i·t)`) can take complex values: the
 * extrapolation works on real samples, so the real part and the imaginary
 * part are extrapolated separately, and the limit exists when both
 * converge. Its samples come from the interpreter, because a compiled
 * function answers `NaN` for some functions of a complex argument (`Gamma`).
 *
 * When the machine samples of a real function give no limit at 0 or at an
 * infinite point, they are computed again with big decimals
 * (`accurateLimit()`).
 *
 * The samples do not show each jump of a function (`(-1)^⌊x⌋`), so
 * `limitWithJumps()` checks a limit that they give.
 *
 * Without `dir`, the limit is from above, or, when `twoSided` is set and the
 * point is finite, the two-sided limit: `NaN` when the limits from above and
 * from below differ (`|x|/x` at 0). A side on which the function has no
 * real value near the point is not a side of the limit: `x·ln(x)` at 0 has
 * the limit from above, 0 (`limitDirection()`). A function with a non-real
 * constant has both sides.
 */
function numericLimitValue(
  engine: ComputeEngine,
  f: Expression,
  x: Expression,
  dir: Expression | undefined,
  twoSided = false
): Expression | undefined {
  if (x.isSame(engine.ComplexInfinity)) return undefined;
  const point = x.N();
  let target = point.re;
  if (Number.isNaN(target)) return undefined;
  // The extrapolation samples the function at real arguments only. At a
  // point that is not real it would sample near the real part of the point
  // and answer a wrong value: `lim_{x→i} 1/(x² + 1)` gave `1`, the value at
  // 0. A limit at such a point is declined.
  if (point.im !== 0 && !Number.isNaN(point.im)) return undefined;

  // The extrapolation reaches an infinite point through positive arguments
  // only. A limit at `−∞` is the limit of `t ↦ f(−t)` at `+∞`.
  const mirrored = target === -Infinity;
  if (mirrored) target = Infinity;
  const at = (t: number): number => (mirrored ? -t : t);

  // An infinite point has one side.
  const bothSides = twoSided && Number.isFinite(target);

  if (
    !mirrored &&
    target === Infinity &&
    isFunction(f, 'Function') &&
    f.nops === 2
  ) {
    const variable = functionLiteralParameterName(f.op2);
    const body = liftIntegrand(f);
    const tail = removeEventualCaps(body, variable);
    if (tail !== body) f = engine.function('Function', [tail, f.op2]);
    const r = boundedRemainderRatio(tail, variable, engine)?.N();
    if (r && Number.isFinite(r.re) && r.im === 0)
      return engine.number(engine._inexactNumericValue(r.re));
  }

  if (!hasNonRealConstant(f)) {
    // The iteration budget keeps a single sample on the extrapolation
    // ladder interruptible: an unbudgeted compiled Sum/Product with a
    // variable-dependent bound runs an arbitrarily long loop that no
    // deadline check can reach (see LIMIT_PROBE_ITERATION_BUDGET).
    const sampler = (literal: Expression): ((t: number) => number) => {
      const compiled = implicitCompile(engine, literal, 'nlimit', {
        iterationBudget: LIMIT_PROBE_ITERATION_BUDGET,
      });
      const run = compiled?.run as ((x: number) => number) | undefined;
      // A compiled `Loop` throws over the budget, where a `Sum` gives `NaN`.
      // Both read as `NaN` here, the signal the ladder stops at. The host did
      // not set this budget, so the throw does not reach it. An interpreted
      // sample (`applicableN1`) keeps its own limit and its own error.
      if (run === undefined) {
        const fn = applicableN1(literal);
        return (t) => fn(at(t));
      }
      return (t) => {
        try {
          return integerSafeSample(run, at(t));
        } catch (e) {
          if (isIterationLimitCancellation(e)) return NaN;
          throw e;
        }
      };
    };
    const sampled = sampler(f);
    // The interpreter tells a value that is not real (`ln(x)` below 0)
    // from one that overflows: the first is a complex number, and a compiled
    // sample is `NaN` for both.
    let direction = 1;
    if (dir) direction = dir.re;
    else if (bothSides) {
      const apply = applicable(f);
      direction = limitDirection((t) => {
        const y = apply([engine.number(t)])?.N();
        return (
          y !== undefined &&
          isNumber(y) &&
          Number.isFinite(y.re) &&
          Number.isFinite(y.im) &&
          y.im !== 0
        );
      }, target);
    }
    let value = limit(sampled, target, direction, engine._deadline);
    if (Number.isNaN(value) && (target === 0 || !Number.isFinite(target)))
      value = accurateLimit(engine, f, sampled, at, target, direction);
    else if (
      !Number.isFinite(target) &&
      f.has('ExponentialE') &&
      f.has('Add')
    ) {
      const checked = accurateLimit(engine, f, sampled, at, target, direction);
      if (Number.isFinite(checked)) value = checked;
    }
    // Factorials can overflow even the decimal samples before another
    // factor changes. Reject an estimate contradicted by the expansion.
    if (
      Number.isFinite(value) &&
      !mirrored &&
      target === Infinity &&
      f.has('Factorial') &&
      f.has('Add') &&
      isFunction(f, 'Function') &&
      f.nops === 2
    ) {
      const variable = functionLiteralParameterName(f.op2);
      const body = liftIntegrand(f);
      if (variable && body.unknowns.every((name) => name === variable)) {
        const expanded = limitByExpansionAtInfinity(
          body,
          variable,
          engine.PositiveInfinity,
          engine
        )?.N();
        if (
          expanded &&
          Math.abs(expanded.re - value) > 1e-6 * Math.max(1, Math.abs(value))
        )
          return engine.NaN;
      }
    }
    if (Number.isFinite(value))
      value = limitWithJumps(engine, f, sampler, target, direction, value);
    // A numeric limit is a float, even when its value is an integer
    return engine.number(engine._inexactNumericValue(value + 0));
  }

  // Each sample is evaluated once and read twice (real part, imaginary part).
  const complexSampler = (literal: Expression) => {
    const apply = applicable(literal);
    const samples = new Map<number, [re: number, im: number]>();
    return (t: number): [re: number, im: number] => {
      let v = samples.get(t);
      if (v === undefined) {
        const y = apply([engine.number(at(t))])?.N();
        v = y === undefined || !isNumber(y) ? [NaN, NaN] : [y.re, y.im];
        samples.set(t, v);
      }
      return v;
    };
  };
  const partSampler = (part: 0 | 1) => (literal: Expression) => {
    const sample = complexSampler(literal);
    return (t: number): number => sample(t)[part];
  };
  const realSampler = (literal: Expression) => {
    const sample = complexSampler(literal);
    return (t: number): number => {
      const [re, im] = sample(t);
      return im === 0 ? re : NaN;
    };
  };
  const sample = complexSampler(f);
  const direction = dir ? dir.re : bothSides ? 0 : 1;
  const limitOfPart = (part: 0 | 1): number => {
    const value = limit(
      (t) => sample(t)[part],
      target,
      direction,
      engine._deadline
    );
    if (!Number.isFinite(value)) return value;
    return limitWithJumps(
      engine,
      f,
      realSampler,
      target,
      direction,
      value,
      partSampler(part)
    );
  };
  const re = limitOfPart(0);
  const im = Number.isNaN(re) ? NaN : limitOfPart(1);
  if (Number.isNaN(re) || Number.isNaN(im)) return engine.NaN;
  // A numeric limit is a float, even when both parts are integers.
  return engine.number(
    engine._inexactNumericValue(im === 0 ? re + 0 : { re, im })
  );
}

export const CALCULUS_LIBRARY: SymbolDefinitions[] = [
  {
    /* @todo
    ## Definite Integral
`\int f dx` -> ["Integrate", "f", "x"]

`\int\int f dxdy` -> ["Integrate", "f", "x", "y"]

Note: `["Integrate", ["Integrate", "f" , "x"], "y"]` is equivalent to
`["Integrate", "f" , "x", "y"]`


`\int_{a}^{b} f dx` -> ["Integrate", f, [x, a, b]]
`\int_{c}^{d} \int_{a}^{b} f dxdy` -> ["Integrate", "f", ["Triple", "x", "a",
"b"], ["Triple", "y", "c", "d"]]

`\int_{a}^{b}\frac{dx}{f}` -> ["Integrate", ["Power", "f", -1], ["Triple", "x",
"a", "b"]]

`\int_{a}^{b}dx f` -> ["Integrate", "f", ["Triple", "x", "a", "b"]]

If `[a, b]` are numeric, numeric methods are used to approximate the integral.

## Domain Integral

`\int_{x\in D}` -> ["Integrate", f, ["In", x, D]]

### Contour Integral

`\oint f dx` -> `["ContourIntegral", "f", "x"]`

`\varointclockwise f dx` -> `["ClockwiseContourIntegral", "f", "x"]`

`\ointctrclockwise f dx` -> `["CounterclockwiseContourIntegral", "f", "x"]`

`\oiint f ds` -> `["DoubleCountourIntegral", "f", "s"]` : integral over closed
surfaces

`\oiiint` f dv -> `["TripleCountourIntegral", "f", "v"]` : integral over closed
volumes

`\intclockwise`

`\intctrclockwise`

`\iint`

`\iiint`
*/

    // @todo: review the following
    // - https://index.scala-lang.org/cascala/galileo
    // - https://symbolics.juliasymbolics.org/stable/
    // - https://github.com/symengine/SymEngine.jl

    //
    // Functions
    //

    //
    // **Derivative**
    //
    // Returns a function that represents the derivative of the
    // given function.
    //
    // In contrast to the `D` function, the `Derivative` function
    // returns a function that represents the derivative of the given
    // function, rather than the result of evaluating the derivative
    // at a given point.

    // `['Derivative', f]` < = > `["D", ["Apply", f, "x"], "x"]`
    //
    //
    // ["Derivative", "Sin"]
    //    -> "Cos"
    //
    // ["Derivative", ["Function", ["Square", "x"], "x"], 2]
    //    -> "2"
    //
    // The argument "2" of the `Derivative` function indicates the order
    // of the derivative.
    //
    //
    // @todo: consider Fractional Calculus, i.e. Louiville-Riemann derivative
    // https://en.wikipedia.org/wiki/Fractional_calculus
    // with values of the order that can be either fractional or negative
    //
    Derivative: {
      description: 'Derivative operator that returns a derivative function.',
      keywords: ['differentiate', 'differentiation'],

      lazy: true,
      // The order argument is a multi-index: one differentiation order per
      // argument of the function. A single order is the ordinary (univariate)
      // n-th derivative; `Derivative(f, 1, 0)` is ∂f/∂arg₁ of a bivariate f.
      signature: '(function, order:integer<0..>*) -> function',
      examples: ['Derivative(Sin)', 'Apply(Derivative(x => x^3, 2), 1)'],
      // By position: `order` is a rest parameter, which a call cannot pass
      // by name.
      parameters: [
        {
          description: 'The function to differentiate.',
          sample: 'sin',
        },
        {
          description:
            'The nonnegative integer order of the derivative. With several orders, give one for each argument of the function (`1, 0` is the partial derivative in the first argument); by default, 1.',
          sample: '2',
        },
      ],
      type: ([fn], { engine }) => {
        // A derivative function has the same signature as the function it
        // derives (same parameters and codomain). Preserving it lets an
        // application — `Apply(Derivative(f, 1), x)`, the parse of `f'(x)` —
        // type as the function's return type instead of `any`.
        const t = fn?.type;
        const result = t !== undefined ? functionResult(t) : undefined;
        if (result !== undefined && result !== 'any' && result !== 'unknown')
          return BoxedType.forResult(engine.type(t!), engine._typeResolver);
        // A function declared with parameters and the codomain `any`
        // (`(real) -> any`) says that its value can be anything, a matrix
        // included: its derivative keeps that codomain, so that a product
        // with the derivative keeps the order of its factors. A bare
        // `function` has the variadic signature `(any*) -> any`, which says
        // nothing and takes the number-valued fallback below.
        if (
          result === 'any' &&
          t !== undefined &&
          typeof t !== 'string' &&
          t.kind === 'signature' &&
          t.variadicArg === undefined
        )
          return BoxedType.forResult(engine.type(t), engine._typeResolver);
        // The DECLARED type is uninformative, but the symbol may nevertheless
        // hold a function literal whose codomain is known: a head declared as
        // a bare `function` and only then assigned `(t) ↦ (cos t, sin 2t, t)`
        // keeps the declared `function` as its contract, so the branch above
        // sees `unknown` while the assigned lambda types
        // `(unknown) -> tuple<…>`. Reading the value's own type here is what
        // stops the fallback below from committing a SCALAR result the
        // evaluation then contradicts — `f'(0.25)` typed `number` while `.N()`
        // returned a 3-tuple, and every type-strict consumer (`Cross`, `Dot`)
        // rejected the call with `incompatible-type` (Tycho item 210).
        const valueType =
          fn !== undefined ? heldValueTypeOf(fn, engine) : undefined;
        if (
          valueType !== undefined &&
          typeof valueType !== 'string' &&
          valueType.kind === 'signature'
        ) {
          const valueResult = functionResult(valueType);
          if (
            valueResult !== undefined &&
            valueResult !== 'any' &&
            valueResult !== 'unknown'
          )
            return BoxedType.forResult(
              engine.type(valueType),
              engine._typeResolver
            );
        }
        // Neither the declaration nor a held value says what the function
        // returns (e.g. a symbol declared plain `function` and never
        // assigned, whose type is `(any*) -> any`). Its derivative is still
        // scalar-valued in the overwhelmingly common case, so report a
        // number-valued function — the same compromise as the `D` type
        // handler below — rather than passing the `any` through, which would
        // type applications as `any`.
        return BoxedType.forResult(
          engine.type('(any*) -> number'),
          engine._typeResolver
        );
      },
      canonical: (ops, { engine }) => {
        // The function operand is required: a missing one is the standard
        // `Error("missing")` operand, as `checkArity` pads it, not a crash.
        if (ops.length === 0)
          return engine._fn('Derivative', [engine.error('missing')]);
        const fn = canonicalFunctionLiteral(ops[0].canonical);
        if (!fn) return null;
        // A bare symbol here is being used as a function (e.g. `y` in
        // `Apply(Derivative(y, 2), x)` from parsing `y''(x)`): infer its type
        // so later uses in the same expression — like the `y(x)` term of an
        // ODE, parsed as an invisible product while `y` was still unknown —
        // canonicalize to a function application, exactly as an
        // operator-position use (`["y", "x"]`) would have inferred it.
        if (isSymbol(fn)) fn._infer(() => 'function');
        const orders = ops.slice(1).map((o) => {
          const order = o.canonical;
          // A symbolic order — `f^{(n)}`, documented as `Derivative(f, n)` —
          // is a free variable used as a nonnegative integer. Infer it as the function
          // symbol above is inferred, instead of rejecting its still-`unknown`
          // type with `incompatible-type`.
          // Fact-blind: the guard reads the order's EFFECTIVE type, and an
          // assumption that gives it a tier must not decide whether this
          // narrowing — a contract that outlives the assumption — is stored.
          engine._withoutFacts(() => {
            if (isSymbol(order) && order.type.isUnknown)
              order._infer(() => DERIVATIVE_ORDER);
          });
          return checkType(engine, order, DERIVATIVE_ORDER);
        });
        // The order 1 is the default: `Derivative(f)` is `Derivative(f, 1)`,
        // so the two spellings have one canonical form and the LaTeX `f'`
        // reads back as the expression it was written from. The canonical
        // form keeps the order explicit, as the parse of `f'(x)` and the
        // derivatives that `derivative()` builds do. `evaluate` treats the
        // two forms alike, padded or not.
        if (orders.length === 0) orders.push(engine.One);
        return engine._fn('Derivative', [fn, ...orders]);
      },
      evaluate: (ops, { engine: ce }) => {
        const op = ops[0].evaluate();
        // Check the value before projecting to a machine number. A complex
        // order can have an integral real part, and a fraction can round to one.
        let orders: number[] = [];
        const orderValues: Expression[] = [];
        for (const operand of ops.slice(1)) {
          const order = operand.evaluate();
          if (!isNumber(order) || !order.isInteger || order.re < 0)
            return undefined;
          orders.push(order.re);
          orderValues.push(order);
        }
        // The steps below read the function by its name in the current scope
        // (its function literal, the application `f(_)` that `derivative()`
        // differentiates). When a scope pushed after the boxing declares the
        // name again, or when the name of a function value has a new
        // function, they read that other function: `Derivative(d)` boxed
        // with `d := y ↦ y^3` gave the derivative of the `d` of the pushed
        // scope. The node is evaluated again where the name resolves to the
        // definition that the symbol reads (`runnerForShadowedFunction()`). The
        // node is made of the values of its operands, evaluated and checked
        // above: an order can read a local of the current evaluation (a block
        // local), which the home scope does not hold, and no operand is
        // evaluated twice.
        const runWithFunction = runnerForShadowedFunction(ce, op);
        if (runWithFunction !== undefined)
          return runWithFunction(() =>
            ce._fn('Derivative', [op, ...orderValues]).evaluate()
          );
        // Each unit of order is one differentiation pass, and each pass keeps
        // its result (the iterates of `derivative()`, the nested `D` tree of
        // the multi-index arm). The work and the memory thus scale with the
        // VALUE of the orders: `Derivative(Power, 1000000000, 0)` used up the
        // heap before any deadline check ran. Above the cap that
        // `D(f, {x, n})` also uses, the node stays inert.
        if (orders.reduce((sum, n) => sum + n, 0) > MAX_DERIVATIVE_ORDER)
          return undefined;
        // The rules would read a name that the function computes as a
        // constant (`holdsComputedName()`). The node stays, on the values of
        // its operands, so that no order is evaluated again. An order of 0
        // differentiates nothing: the function is its own value.
        if (orders.some((n) => n > 0) && holdsComputedName(op))
          return ce._fn('Derivative', [op, ...orderValues]);

        // The number of orders must agree with the number of parameters of
        // the function: the parameters of the function literal that `op` is,
        // or that it is bound to, or else the fixed number of arguments of
        // the signature of the operator `op` names (an operator with optional
        // or variadic arguments, such as `Log` or `Add`, has no fixed number
        // and is not checked). More orders than parameters name no partial
        // derivative: the node stays inert. Before, the operator branch below
        // applied the function to one fresh symbol for each order and the
        // application threw ("Too many arguments") for
        // `Derivative(h, 1, 0, 0)` with `h(x, y)`.
        //
        // Fewer orders than parameters are padded with order 0, the same
        // convention that `differentiate()` uses for
        // `Apply(Derivative(f, α), …)`: `g'(x, y)` parses to
        // `Apply(Derivative(g, 1), x, y)`, the partial in the first
        // argument. A bare `Derivative(g)` is order 1 in the first argument.
        // For a symbol bound to a literal of several parameters, the
        // univariate arm applied the symbol to one hole and gave a wrong
        // closed form: `(x) => x^2` for `h(x, y) := x^2 y`. For an operator
        // of several arguments (`Arctan2`, `Power`, an operator with a
        // `derivative` key for each of two parameters), the univariate arm
        // has no derivative and the node stayed inert, while
        // `Derivative(Arctan2, 1, 0)` evaluated. An inline literal with one
        // order already differentiates in its first parameter in the
        // univariate arm, so it is not padded.
        const keyed =
          isSymbol(op) && op.operatorDefinition?.derivative !== undefined;
        const literal = isSymbol(op) ? functionLiteralOf(ce, op.symbol) : op;
        // The rules read the calls and the products of the body. The node
        // stays on the name of the function when they give no derivative.
        if (literal !== undefined) {
          const decided = withDecidedJuxtapositions(literal);
          if (decided !== literal && !decided.has('CallOrMultiply')) {
            const result = ce
              ._fn('Derivative', [decided, ...orderValues])
              .evaluate();
            return isFunction(result, 'Derivative') ? undefined : result;
          }
        }
        // The rules read the body where the locals of the function that made
        // this one have no value: they get the literal with these values. The
        // memo below is keyed on the literal, so a new value of a local is a
        // new entry.
        if (
          !keyed &&
          isFunction(literal, 'Function') &&
          (orders.length === 0 || orders.some((n) => n > 0))
        ) {
          const closed = functionWithReachableNames(literal);
          if (closed !== undefined && closed !== literal) {
            const result = ce
              ._fn('Derivative', [closed, ...orderValues])
              .evaluate();
            return isFunction(result, 'Derivative') ? undefined : result;
          }
        }
        let arity: number | undefined;
        if (isFunction(literal, 'Function')) arity = literal.nops - 1;
        else if (isSymbol(op)) {
          const sig = op.operatorDefinition?.signature.type;
          if (
            sig !== undefined &&
            typeof sig !== 'string' &&
            sig.kind === 'signature' &&
            sig.optArgs === undefined &&
            sig.variadicArg === undefined
          )
            arity = sig.args?.length ?? 0;
        }
        if (arity !== undefined && orders.length > arity) return undefined;
        // Differentiating zero times in every position is the function
        // itself — univariate `Derivative(g, 0)` and multi-index
        // `Derivative(g, 0, 0)` alike. Left to the lifting below, a head that
        // is not already a `Function` literal (a bare symbol, or an
        // operator-defined name such as `Sin`) came back as the constant
        // function returning that head (`Derivative(g, 0)` → `(x) ↦ g`): the
        // order-0 "derivative" is the head itself, which the univariate arm
        // then re-parameterized over its value's parameters. This check
        // comes after the arity check above: `Derivative(Sin, 0, 0)` has
        // more orders than `Sin` has arguments and stays inert, it is not
        // `Sin`.
        if (orders.length >= 1 && orders.every((n) => n === 0)) return op;
        let padded = false;
        if (
          arity !== undefined &&
          arity >= 2 &&
          orders.length < arity &&
          (orders.length >= 2 || isSymbol(op))
        ) {
          const given = orders.length === 0 ? [1] : orders;
          orders = [...given, ...new Array(arity - given.length).fill(0)];
          padded = true;
        }

        // Univariate (bare or single order): ordinary n-th derivative.
        //
        // The closed-form result is lifted into a *named-parameter* `Function`
        // literal (P1-19c): a bare hole-form (`cos(_)`) typed `number`,
        // so a stored `let g = Derivative(f)` was not callable. The historical
        // blockers are addressed by construction:
        // - a result that holds a `Derivative` of the same function stays
        //   inert — as a literal, its body would evaluate this node again at
        //   each application. A result that holds the `Derivative` of
        //   another function is lifted like any other closed form;
        // - the hole is renamed to a real parameter, so no `_` reaches the
        //   serializers (the `()\mapsto…` mis-rendering) or the
        //   `denotesFunction` wildcard gate.
        //
        // The whole arm is memoized: lifting the closed form into a literal
        // declares its parameter, and that declaration makes the cache of
        // `derivative()` miss on the next request (see
        // `memoizedDerivativeResult`).
        //
        // The hole `_` that `derivative()` applies an operator symbol to, and
        // the parameter that replaces it, are declared in a scope that is
        // discarded afterwards. Without that scope, `derivative()` and
        // `ce.symbol()` declared them in the caller's scope, with the type
        // that the operator inferred (`number` for the argument of `Sin`).
        // That type then applied to every later use of `x` and `_`: after
        // `Derivative(Sin)` was evaluated, `x && True` was an error.
        //
        // The parameters of the function literal are bound by the literal:
        // a variable of the same name that has a value where the derivative
        // is evaluated (a global `a := [1, 2]`, or the parameter `a` of the
        // function whose body holds `Derivative(a ↦ a^2)`) is another
        // variable. But an occurrence of a parameter read outside a call of
        // the literal reads that value by name, and the arithmetic that
        // builds the derivative reads it too: `2·a` became `[2, 4]`, so the
        // derivative of `a ↦ a^2` was the constant function `a ↦ [2, 4]`.
        // The parameters are shielded from such a value while the body is
        // differentiated (`withValueShield`).
        //
        // A called function can read a free name equal to a parameter
        // (`a ↦ h(a)` with `h := x ↦ a·x`). The shield cannot separate the
        // two, because it works by name, so that body is differentiated in
        // terms of holes (`literalBodyOverHoles()`). So is a body with a
        // parameter whose name is a constant here, such as `i`.
        const boundParams = isFunction(literal, 'Function')
          ? literal.ops
              .slice(1)
              .map((p) => functionLiteralParameterName(p))
              .filter((name) => name !== '')
          : [];
        if (orders.length <= 1) {
          const order = orders[0] ?? 1;
          return memoizedDerivativeResult(op, order, () => {
            const params = isFunction(op, 'Function') ? op.ops.slice(1) : [];
            const holes = parameterHoles(params.length);
            ce.pushScope();
            let r: Expression | undefined;
            let bodyOverHoles: Expression | undefined;
            try {
              for (const hole of holes) ce.declare(hole, 'unknown');
              r = withValueShield(ce, boundParams, () => {
                const found = literalBodyOverHoles(op, holes);
                if (found === 'decline') return undefined;
                bodyOverHoles = found;
                return derivative(op, order, bodyOverHoles);
              });
            } finally {
              ce.popScope();
            }
            if (r === undefined) return undefined;
            // Order 0 (or an already-lifted result) is the function itself.
            // A function literal that holds a hole is not lifted yet.
            if (isFunction(r, 'Function') && !bodyOverHoles) return r;
            // An INCOMPLETE closed form — a `D` the symbolic differentiator
            // could not resolve is left inside the body, such as the
            // derivative of the norm of a point-valued call whose components
            // are not known, inside the quotient rule for `t ↦ g(t)/|g(t)|` —
            // is no closed form: the
            // node stays inert, so an application of it stays an `Apply` and
            // `N()` answers it through the stencil fallback
            // (`numericDerivativeOfApply`), as the compiled JavaScript target
            // already does for the same application. Returned bare or lifted
            // into a function literal instead, the residue reached every
            // consumer as a symbolic `D(…)` that no route could numericize.
            // (Checked before the `Derivative`-carrying case below: such a
            // body may hold a legitimate `Apply(Derivative(f, 2), t)` beside
            // the unresolved `D`.)
            if (holdsUnresolvedD(r)) return undefined;
            if (r.operator === 'Derivative') return r;
            // A closed form that holds a `Derivative` of the function itself
            // (`Apply(Derivative(f, 1), _)` for a recursive `f`) stays
            // inert. As a function literal, its body would evaluate this
            // node again at each application, without end.
            if (
              r
                .getSubexpressions('Derivative')
                .some((d) => isFunction(d) && d.op1.isSame(op))
            )
              return undefined;
            // A closed form that holds the `Derivative` of another function
            // (`x·g′(x) + g(x)` for `h(x) := x·g(x)` with `g` not defined) is
            // made a function literal below, as a complete closed form is.
            // Its body evaluates that other `Derivative` when the literal is
            // applied.

            if (bodyOverHoles)
              return literalWithParameters(ce, r, holes, params);

            // A named-parameter function literal: the derivative was taken with
            // respect to its own (first) parameter, so the body is already in
            // terms of the named parameters — preserve the signature.
            if (isFunction(op, 'Function')) {
              if (
                params.length > 0 &&
                params.every((p) => functionLiteralParameterName(p) !== '')
              )
                // `ce.function()` (not `_fn`): the canonical handler wraps the
                // body in the scoped Block that `makeLambda` requires.
                return ce.function('Function', [r, ...params]);
            }

            // Otherwise the body is in terms of the hole `_` (an operator
            // symbol such as `Sin`): rename the hole to a fresh parameter that
            // collides with no free variable or binder name of the body.
            let name = 'x';
            if (r.has(name) || collectBinderNames(r).has(name)) {
              let i = 1;
              while (r.has(`x_${i}`) || collectBinderNames(r).has(`x_${i}`))
                i += 1;
              name = `x_${i}`;
            }
            return functionLiteralOverHoles(ce, r, ['_'], [name]);
          });
        }

        // Multi-index: mixed partial of a multivariate function. For a known
        // function literal, differentiate the body the requested number of
        // times with respect to each parameter; otherwise stay symbolic.
        // A symbol bound to a function literal is differentiated through
        // that literal, as the univariate arm does inside `derivative()`;
        // the literal is what carries the named parameters the multi-index
        // refers to. Without this, `Derivative(g, 1, 0)` stayed inert for an
        // assigned bivariate `g` while `Derivative(g, 1)` evaluated.
        // An operator whose definition has a `derivative` key is handled by
        // the next block: the key has precedence over its function literal.
        // The arm is memoized per function and order vector, as the
        // univariate arm is (see `memoizedPartialDerivative`).
        const partial = memoizedPartialDerivative(
          op,
          keyed ? undefined : literal,
          orders,
          () => {
            // The literal can be stored in a non-canonical form: an
            // `evaluate` handler given as MathJSON is boxed raw. Canonicalize
            // it (in its captured scope, as the `lambda` getter of an
            // operator definition does) before differentiating its body:
            // `differentiate()` builds products and sums, which take only
            // canonical operands. The raw literal stays the key of the memo
            // above, because it is the object that the definition keeps.
            const canonical =
              !keyed && isFunction(literal, 'Function')
                ? literal.canonical
                : undefined;
            if (isFunction(canonical, 'Function')) {
              const params = canonical.ops
                .slice(1)
                .map((p) => functionLiteralParameterName(p));
              if (params.length === orders.length && params.every((p) => !!p)) {
                let body: Expression | undefined = canonical.op1;
                const holes = parameterHoles(params.length);
                let overHoles = false as boolean;
                ce.pushScope();
                try {
                  for (const hole of holes) ce.declare(hole, 'unknown');
                  withValueShield(ce, boundParams, () => {
                    const found = literalBodyOverHoles(canonical, holes);
                    if (found === 'decline') {
                      body = undefined;
                      return;
                    }
                    overHoles = found !== undefined;
                    body = found ?? body;
                    const variables = overHoles ? holes : params;
                    for (let i = 0; i < orders.length && body; i++)
                      for (let d = 0; d < orders[i] && body; d++)
                        body = differentiate(
                          body,
                          variables[i]!,
                          0,
                          undefined,
                          true
                        );
                  });
                } finally {
                  ce.popScope();
                }
                // A body that holds a `D` the symbolic differentiator could
                // not resolve (the partial of `Round(x, y)` in `y`) is no
                // closed form: the node stays inert, as in the univariate arm
                // and the operator branch below. Made a function literal, the
                // `D` kept its variable free: an application substituted the
                // other arguments and lost the one of the differentiation
                // variable (`D(Round(1.5, y), y)` for the arguments 1.5, 2).
                if (body && holdsUnresolvedD(body)) return undefined;
                if (body && overHoles)
                  return literalWithParameters(
                    ce,
                    body,
                    holes,
                    canonical.ops.slice(1)
                  );
                // `ce.function()` (not `_fn`): the canonical handler wraps the
                // body in the scoped Block that `makeLambda` requires — a bare
                // `_fn` literal throws on application.
                if (body)
                  return ce.function('Function', [
                    body,
                    ...canonical.ops.slice(1),
                  ]);
              }
            }

            // Any other operator: a library operator (`Log`, `Power`, `Mod`,
            // `Arctan2`, …), or an operator whose definition has a `derivative`
            // key (see `OperatorDerivative`, types-definitions.ts). Apply the
            // operator to one fresh symbol for each argument, differentiate the
            // application with `D` (which uses the rules of `differentiate()` for
            // the library operators, and the key when there is one) the requested
            // number of times in each symbol, then make the result a function
            // literal of fresh parameters. This is the n-argument form of the
            // univariate arm above, which differentiates the application `f(_)`.
            //
            // When a partial derivative does not close (the result still holds a
            // `Derivative`, such as the derivative of `BesselJ` in its order, or
            // an unresolved `D`), or the operator does not take this number of
            // arguments, the node stays inert. A lazy operator holds its operands
            // (they are conditions, bodies or bound indexes, not arguments), so
            // it has no partial derivatives and stays inert too. `Add` and
            // `Multiply` are the exceptions: they are lazy only so that they
            // canonicalize their own operands, which are ordinary values, and
            // `differentiate()` has the sum and product rules for them.
            //
            // The fresh symbols are declared in scopes that are discarded
            // afterwards: the scope of each `D`, and the scope pushed below.
            // Without these scopes, they were declared in the caller's
            // scope, with the type that the first operator applied to them
            // inferred (`real` for the arguments of `Arctan2`). That type then
            // applied to every later use of these names.
            const opDef = isSymbol(op) ? op.operatorDefinition : undefined;
            if (
              isSymbol(op) &&
              opDef !== undefined &&
              (!opDef.lazy ||
                op.symbol === 'Add' ||
                op.symbol === 'Multiply') &&
              orders.reduce((sum, n) => sum + n, 0) <= MAX_NESTED_PARTIAL_ORDER
            ) {
              const names = orders.map((_, i) => `_${i + 1}`);
              let body: Expression | undefined;
              // The partial derivative is computed as the nested `D` expression
              // `D(…D(D(f(_1, …, _n), _1), _1)…, _n)`, one `D` for each
              // differentiation, the first symbol innermost. It is boxed from
              // MathJSON, so each `D` declares its variable in its own scope, and
              // the free symbols of the inner application refer to those
              // declarations. The result is then the same as for the nested `D`
              // that a user writes, and the cost is the same too. Each `D`
              // evaluates its result before the next `D` differentiates it.
              //
              // A chain of `differentiate()` calls on symbols declared in the
              // scope below gives the same closed form at about 2 to 2.5 times
              // the cost (`Derivative(Arctan2, 3, 3)`): the
              // time went to deriving the types of the new intermediate
              // expressions (union-type reductions and subtype tests), not to the
              // differentiation rules.
              let nested: MathJsonExpression = [op.symbol, ...names];
              for (let i = 0; i < orders.length; i++)
                for (let d = 0; d < orders[i]; d++)
                  nested = ['D', nested, names[i]];
              ce.pushScope();
              try {
                const node = ce.box(nested);
                if (node.isValid) body = node.evaluate();
              } finally {
                ce.popScope();
              }
              if (
                body &&
                body.isValid &&
                !holdsUnresolvedD(body) &&
                !body.has('Derivative')
              ) {
                const binders = collectBinderNames(body);
                const used = (name: string) =>
                  body!.has(name) || binders.has(name);
                const params: string[] = [];
                let k = 1;
                for (let i = 0; i < names.length; i++) {
                  while (used(`x_${k}`)) k += 1;
                  params.push(`x_${k}`);
                  k += 1;
                }
                const literal = functionLiteralOverHoles(
                  ce,
                  body,
                  names,
                  params
                );
                if (literal !== undefined) return literal;
              }
            }
            return undefined;
          }
        );
        if (partial !== undefined) return partial;

        // A padded order vector is not written back: the node stays as given.
        if (padded) return undefined;
        return ce._fn('Derivative', [op, ...orders.map((n) => ce.number(n))]);
      },
    },

    //
    // **D: Partial derivative**
    //
    // Returns the partial derivative of a function with respect to a
    // variable.
    //
    // ["D", "Sin", "x"]
    //    -> ["Cos", "x"]
    //
    // This is equivalent to `["Apply", ["Derivative", "Sin"], "x"]`

    D: {
      description: [
        'Differentiate a formula with respect to one or more variables.',
        'A single name supplies its value. Inside a compound formula,',
        'function arguments supply values and other coefficients stay symbolic.',
        'Use Evaluate to insert a coefficient or ReleaseHold to splice a formula.',
      ],
      keywords: [
        'differentiate',
        'differentiation',
        'derivative',
        'partial derivative',
      ],

      // The differentiation variables are operands 1..n. They used to be bound
      // wherever the CALLER had them — this operator's scope was minted and
      // never populated — so the parse route (raw) and the `ce.function` route
      // (the caller's binding) disagreed about the same derivative. The
      // `withValueShield` at evaluate is unaffected and stays (stage 14).
      operands: operandRolesFrom([RAW_ROLE], BOUND_ROLE),
      lazy: true,
      signature: '(expression, variables:symbol*) -> expression',
      type: ([body], context) => {
        if (!body) return undefined;
        const { engine } = context;
        // A stored formula stays in the caller until evaluation. Its
        // parameter can supply a number or a point on successive calls.
        // A free name of a top type gets `number | tuple` below (CE-3862).
        // The scalar fallback at the end is for the derivative of an
        // application of an undeclared function (`D(y(x), x)`) and other
        // bodies whose type names no shape (CE-3850).
        const literal = body.structureOf?.();
        let bodyType = body.type;
        // A value-less symbol has a symbolic zero. A stored list or a
        // list argument is differentiated component by component.
        if (
          literal?.kind === 'symbol' &&
          !literal.parameter &&
          !literal.local &&
          !literal.settledLocal
        ) {
          // The type walk shields assignments. Inspect only the presence
          // of a stored value, without invoking a lazy value provider.
          const def =
            literal.lookupByName === false
              ? undefined
              : engine.lookupDefinition(literal.name)?.value;
          if (literal.scalarBinder) {
            // The variable of an enclosing `Integrate` or `Limit` is a
            // number.
            bodyType = constantSymbolDerivativeType(bodyType);
          } else if (!hasStoredFormula(def)) {
            // A name of a top type (an undeclared `p` is `unknown`) can
            // stand for a point, for example in a definition that passes
            // `p` and its derivative to a function of points, so its
            // derivative is a number or a point (CE-3862). The type is not
            // `unknown`: a top-typed application may be a list, and its
            // callers would then take the open broadcast type.
            if (
              body.type === 'unknown' ||
              body.type === 'any' ||
              body.type === 'expression'
            )
              return BoxedType.forResult(
                NUMBER_OR_POINT_TYPE,
                engine._typeResolver
              );
            bodyType = constantSymbolDerivativeType(bodyType);
          }
        }
        if (body.type === 'unknown' && literal?.kind === 'application')
          bodyType = heldOperandType(context, body);
        if (hasUnresolvedParameter(body))
          return BoxedType.forResult('unknown', engine._typeResolver);
        // A prepared symbol may already have been lifted to a function
        // of the variables. Its result follows the zero built by the
        // differentiator (CE-3848).
        if (literal?.kind === 'function-literal') {
          const result = functionResult(body.type) ?? body.type;
          bodyType = isSymbolBody(literal.body)
            ? constantSymbolDerivativeType(result)
            : result;
        }
        // The derivative of a numeric expression is numeric — preserve the
        // numeric tier (e.g. `number` for `D(Sin(x),x)`), without the range
        // of the body: `Abs(x)` is `real<0..>`, and its derivative is `-1`
        // for a negative `x`. The ranges inside an alias are removed too: a
        // point of an alias type `tuple<real<1..>, real<1..>>` has the
        // derivative `(0, 0)`.
        const t = stripNumericRangesThroughAliases(bodyType);
        if (isSubtype(t, 'number'))
          return BoxedType.forResult(t, engine._typeResolver);
        // A numeric TUPLE or COLLECTION body differentiates component-wise and
        // the result keeps that shape: `D((cos t, sin 2t, t), t)` evaluates to
        // `(-sin t, 2cos 2t, 1)`, and `D([cos t, sin t], t)` to a list. The
        // scalar fallback below claimed `number` for both, so the declared
        // type contradicted the value the same handler produced, and a
        // type-strict consumer (`Cross`, `Dot`) rejected the derivative of a
        // parametric curve outright (Tycho item 210). Echoing the body's type
        // follows the same tier convention as the numeric branch above.
        if (typeCouldBeNumericTuple(t) || typeCouldBeNumericCollection(t))
          return BoxedType.forResult(t, engine._typeResolver);
        // A derivative is otherwise scalar-valued: report `number` rather than
        // the signature's `expression`. This covers the derivative of an
        // application of an undeclared function (`y(x)` has type `any`), a
        // nested `D` (`D(D(y(x),x),x)` has type `expression`), and a function
        // literal with an unknown codomain (`\dot{x}` → `D((t)↦x, t)`, type
        // `(unknown) -> unknown`). Without this, such a `D(…)` term inside
        // `Add`/`Multiply` is rejected and rewritten to an `Error` node,
        // corrupting parsed input like `y''(x) + y(x) = 0` before `DSolve`
        // ever runs — and leaving inconsistent trees (a bare application
        // `y(x)` already reports `any` and composes fine there).
        return BoxedType.forResult(engine.type('number'), engine._typeResolver);
      },
      canonical: (ops, { engine: ce, scope }) => {
        // Guard against a malformed `D` with no operand. This can arise when
        // upstream parsing drops the argument (e.g. `D\left[1\right]` from a
        // Desmos list-index expression collapses to `["D"]`). Without an
        // expression to differentiate there is nothing to canonicalize;
        // return null so the caller produces a non-canonical fallback rather
        // than throwing a `Cannot read properties of undefined` error on
        // `ops[0].canonical` below.
        if (!ops[0]) return null;

        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        const returnError = canonicalWithEscapingReturn(ce, 'D', ops);
        if (returnError) return returnError;

        // Mathematica-style higher-order spec: `D(f, {x, n})`, or
        // `D(f, [x, n])` (`isOrderSpec()`) → the n-th derivative with respect
        // to `x` (`D(f, x, x, …, x)`, n repetitions).
        // POSITIONAL — only a raw held `{symbol, integer}` pair in the
        // variable slot is read; any other `Set` shape is left untouched.
        // - An order of 0 is no differentiation in `x`: the pair is removed,
        //   and when no variable is left the result is `f` itself
        //   (`D(f, {x, 0})` is `f`, as in Mathematica).
        // - A negative order is an error.
        // - A symbolic order, a non-integer order, and an order above the
        //   maximum leave the pair as it is: the derivative stays inert (see
        //   below).
        // The order must be a number LITERAL, and its integer and zero status
        // is decided exactly on that literal. A symbol is never replaced by
        // its assigned value here: canonicalization would then remove the
        // pair for good, and a later assignment to the symbol could not bring
        // it back. A double approximation of the order is not used either:
        // it underflows an exact nonzero order such as `1/10^400` to `0`.
        if (ops.length > 1 && ops.slice(1).some(isOrderSpec)) {
          const expanded: Expression[] = [ops[0]];
          for (const o of ops.slice(1)) {
            if (isOrderSpec(o) && o.nops === 2 && isSymbol(o.op1)) {
              const order = o.op2.canonical;
              if (isNumber(order) && order.isInteger === true) {
                if (order.isSame(0)) continue;
                const n = order.re;
                if (order.isNegative === true) {
                  expanded.push(
                    ce.error('expected-positive-integer', o.op2.toString())
                  );
                  continue;
                }
                // The expansion, and the differentiation it asks for, scale
                // with the VALUE of `n`; past the cap the pair is left as it
                // is, so the derivative stays inert rather than unbounded.
                if (n <= MAX_DERIVATIVE_ORDER) {
                  for (let k = 0; k < n; k++) expanded.push(o.op1);
                  continue;
                }
              }
            }
            expanded.push(o);
          }
          // If every order is zero, retain one pair until evaluation.
          // Returning the body here would run it as ordinary code.
          if (expanded.length === 1)
            return ce._fn('D', [ops[0].canonical, ops[1]], { scope });
          ops = expanded;
        }

        // A variable `Subscript(x, 1)` is the symbol `x_1`
        // (`subscriptVariableAsSymbol()`).
        if (ops.slice(1).some((v) => isFunction(v, 'Subscript')))
          ops = [ops[0], ...ops.slice(1).map(subscriptVariableAsSymbol)];

        // A function literal of the differentiation variable, `D(x ↦ body, x)`,
        // is the derivative of its body: `evaluate` differentiates the body
        // and ignores the parameter, so `D(Function(Block(a+b), x), x)` and
        // `D(a+b, x)` have the same value. Both are written
        // `\frac{\mathrm{d}(a+b)}{\mathrm{d}x}`, which parses back as the
        // second, so the first is rewritten to it here, and the round trip
        // keeps the tree (Tycho ledger row 391). A body of one statement is
        // that statement; a block with locals stays a `Block`. A body that is
        // a single symbol keeps the function literal: that is the canonical
        // form of `\frac{\mathrm{d}f}{\mathrm{d}x}` itself (see
        // `canonicalFunctionLiteralArguments` below).
        if (
          ops.length >= 2 &&
          isFunction(ops[0], 'Function') &&
          ops[0].nops === 2 &&
          isSymbol(ops[0].op2) &&
          isSymbol(ops[1]) &&
          ops[0].op2.symbol === ops[1].symbol
        ) {
          let body = ops[0].op1;
          if (
            isFunction(body, 'Block') &&
            body.nops === 1 &&
            body.op1.operator !== 'Declare' &&
            body.op1.operator !== 'Assign'
          )
            body = body.op1;
          // A body that is itself a function literal (a curried function)
          // is a function value: unwrapping the outer literal would let the
          // inner parameter out of its binder when `evaluate` unwraps the
          // inner one.
          if (!isSymbol(body) && !isFunction(body, 'Function'))
            ops = [body, ...ops.slice(1)];
        }

        // The differentiation variable may be omitted (`D(expr)`, e.g. from
        // `expr |> D`): default to the expression's single symbol, or to `x`
        // when there are several and one of them is `x`. A symbol with an
        // assigned value is a candidate too, so the variable does not depend
        // on whether the value was assigned before or after boxing
        // (`singleImplicitVariable`). The variable becomes the parameter of
        // the function literal below, which hides the assigned value. The
        // candidates are read from the CANONICAL operand, as for `Series` and
        // `Limit`: in the held operand, an integral with no variable,
        // `Integrate(x·y, Limits(0, 1))`, is not yet in the form that tells
        // which symbol it binds, and `x` was read as free. A function symbol
        // (`D(f)`) is excluded — it is handled by the function-symbol branch
        // below, and must not have the inferred variable fed into its
        // argument list.
        //
        // A function symbol is a symbol with an operator definition
        // (`f(x) := 2x`) or a symbol whose DECLARED type is a function
        // (`ce.declare('f', 'function')`, with or without a value): the
        // second has a value definition, not an operator definition
        // (`isFunctionSymbolName()`). The LaTeX serializer uses the same
        // test to choose the spelling of `D(x ↦ f, x)`.
        const operand = ops[0];
        const isFunctionSymbol =
          isSymbol(operand) &&
          (operand.canonical.operatorDefinition !== undefined ||
            isFunctionSymbolName(ce, operand.symbol));
        if (ops.length === 1 && !isFunctionSymbol) {
          const v = singleImplicitVariable(ops[0].canonical);
          if (v !== undefined) ops = [ops[0], ce.symbol(v)];
        }

        // An order pair that is left (a symbolic order, or an order above
        // the maximum) or an error in place of a variable keeps the
        // derivative inert, with the operand as it is. The branches below
        // need a symbol for each variable: a function symbol `f` was made a
        // function literal with the pair as a parameter, an
        // `expected-a-symbol` error.
        if (ops.slice(1).some((o) => isOrderSpec(o) || o.operator === 'Error'))
          return ce._fn('D', [ops[0].canonical, ...ops.slice(1)], { scope });

        // If the first argument is a function symbol (e.g., f where f(x):=2x),
        // apply it to the differentiation variables to produce a function call.
        // e.g., ['D', 'f', 'x'] → ['D', ['f', 'x'], 'x']
        if (isFunctionSymbol && isSymbol(ops[0])) {
          const vars = ops.slice(1);
          const fCall = ce.function(ops[0].symbol, vars);
          return ce._fn('D', [fCall, ...vars], { scope });
        }

        // If the first argument is already a function call (e.g., f'(x)
        // parsed as ['D', ['f', 'x'], 'x']), use it directly rather than
        // wrapping in Function(Block(...)).
        const op0 = ops[0].canonical;
        if (isFunction(op0) && op0.operator) {
          return ce._fn('D', [op0, ...ops.slice(1)], { scope });
        }

        // A function literal holds only symbols as parameters, so a body
        // with a variable `Subscript(x, k)` whose index is a symbol (`x_k` in
        // the body of `\sum_{k=1}^{2}`) stays as it is. The sum puts the
        // value of the index in each term, and the variable of the term is
        // then the symbol `x_1`. Until then, `evaluate` leaves the
        // derivative unevaluated, because the variable is not a symbol.
        if (ops.slice(1).some((v) => isFunction(v, 'Subscript')))
          return ce._fn('D', [op0, ...ops.slice(1)], { scope });

        const f = canonicalFunctionLiteralArguments(ce, ops);
        if (!f) return null;

        return ce._fn('D', [f, ...ops!.slice(1)], { scope });
      },
      ...calculusEvaluation(
        (ops, { engine: ce, expression, numericApproximation }) => {
          // Guard against a malformed `D` with no operand (see the canonical
          // handler above): there is nothing to differentiate, so leave it
          // unevaluated rather than crashing on `ops[0].canonical`.
          if (!ops[0]) return undefined;
          if (
            ops.length === 2 &&
            isOrderSpec(ops[1]) &&
            ops[1].nops === 2 &&
            isSymbol(ops[1].op1) &&
            ops[1].op2.canonical.isSame(0)
          )
            return ops[0];

          // A call whose head was declared as a data symbol after the call was
          // boxed: the derivative is the `expected-function` error that the
          // same expression boxed after the declaration gives, not
          // `Apply(Derivative(g, 1), x)` (`dataSymbolCallError()`).
          const refused = dataSymbolCallError(ce, expression);
          if (refused !== undefined) return refused;

          // A function that holds a residue class is not differentiated: a
          // class is not a real number, and the rules of differentiation do
          // not apply to it. The derivative stays unevaluated.
          const operand = reduceParseHeads(ops[0].canonical);
          if (holdsKindValue(operand)) return undefined;

          // A formula is syntax. Never sample a random coefficient or run an
          // effectful call while deriving or folding a symbolic answer.
          const body = isFunction(operand, 'Function') ? operand.op1 : operand;
          const names = formulaSymbols(body);
          if (callsImpureHostOperator(operand, new Set(names)))
            return undefined;

          const diffVars: string[] = [];
          for (const p of ops.slice(1)) {
            const n = sym(p);
            if (n) diffVars.push(n);
          }

          // The names of a local function applied in the formula are the
          // variables. An operator below this one is evaluated before the
          // differentiation, and would read them in the activation of the
          // function. The new node binds the names of the inlined body.
          const inlined = withLocalBodiesInNestedFormulas(operand, diffVars);
          if (inlined === undefined) return undefined;
          if (inlined !== operand) {
            const value = ce
              .function('D', [inlined, ...ops.slice(1)])
              .evaluate({ numericApproximation });
            // The node as written stays, so that each evaluation of a derivative
            // with no value gives the same expression.
            if (value.operator === 'D') return undefined;
            return rebindEscapingBinderResult(
              ce,
              value,
              diffVars,
              numericApproximation,
              expression
            );
          }

          // A derivative is not worked out again while nothing it depends on
          // changed (see `withDerivativeMemo`): a derivative with no closed
          // form is its own node, and a closed form is the recorded one,
          // re-bound below as a new result is.
          // A nested formula can read a coefficient in its caller. All
          // variables of this derivative stay bound across that read.
          const withHiddenNames = <T>(fn: () => T): T =>
            withValueShield(ce, diffVars, () =>
              withValueShield(ce, names, fn, 'formula')
            );
          const recorded = withHiddenNames(() =>
            recordedDerivative(expression, numericApproximation === true)
          );
          // A handler called with no `expression` has no record: `recorded`
          // is then `undefined`, and so is `expression`.
          if (recorded !== undefined && recorded === expression)
            return recorded;

          const calculate = () =>
            withDerivativeMemo(
              expression,
              numericApproximation === true,
              () => {
                // The derivative of the operand `f0`; `undefined`, or a `D`
                // node, when it has none.
                const derive = (f0: Expression): Expression | undefined => {
                  let f: Expression | undefined = f0;

                  // Unwrap Function literals to get the body for differentiation.
                  // For non-Function expressions (e.g., ['f', 'x']), do NOT call
                  // .evaluate() before differentiating — that would prematurely
                  // substitute variable values (e.g., x=5) and lose structural info.
                  if (isFunction(f, 'Function')) {
                    f = f.op1;
                  }

                  // A function in call position still denotes its callable.
                  // A free symbol in the formula denotes the written variable.
                  const replaced = new Set<string>();
                  f = withParameterCalls(ce, f, replaced);
                  // The derivative rules follow ordinary calls. A stored
                  // formula, protocol member or point variable in a called
                  // body needs the same expansion and capture test as a limit.
                  const expanded = expandFormulaCalls(f, diffVars, true);
                  if (expanded === null) return undefined;
                  f = expanded ?? f;

                  // A density or a distribution function of a continuous
                  // distribution is differentiated in its closed form:
                  // `D(CDF(NormalDistribution(0, 1), x), x)` is the density.
                  f = continuousDistributionClosedForms(f, diffVars);

                  const params = ops.slice(1).map((param) => sym(param));
                  if (params.length === 0 || params.some((p) => !p))
                    return undefined;
                  // A variable is a number, also when its uses gave it a
                  // `broadcastable<…>` type (`withScalarVariables()`).
                  const differentiateOver = (
                    body: Expression,
                    variables: readonly string[]
                  ): Expression | undefined => {
                    let f: Expression | undefined = body;
                    for (const variable of variables) {
                      f = differentiate(f, variable, 0, undefined, true);
                      if (f === undefined) break;
                    }
                    f = f?.canonical;
                    // Avoid recursive evaluation
                    if (f?.operator === 'D') return f;
                    // Avoid evaluating symbolic derivative applications like Digamma'(x)
                    // which would incorrectly evaluate to 0
                    if (
                      f?.operator === 'Apply' &&
                      isFunction(f) &&
                      f.op1?.operator === 'Derivative'
                    )
                      return f;
                    // Fold the raw rule output: a plain `evaluate()`, except that a
                    // result carrying symbolic transcendentals (like `ln(2)`) is
                    // returned as it stands to preserve the symbolic form, and a
                    // piecewise result is folded arm by arm.
                    return f === undefined
                      ? undefined
                      : foldDerivativeResult(f);
                  };
                  return withOperandBindings(ce, f, replaced, () =>
                    withScalarVariables(
                      f,
                      params as string[],
                      differentiateOver
                    )
                  );
                };
                return derive(operand);
              }
            );
          // The memo's purity check must see the same values as the formula.
          const result = recorded ?? withHiddenNames(calculate);
          // The memo recorded the decline: the node is its value.
          if (result === expression) return result;

          // A derivative is an OPEN expression in the differentiation variable,
          // which this node now binds in its own scope (the `bound` role of
          // operands 1..n).
          // Without this, `d/dx sin(x)` leaves the frame still referencing the
          // dying binding and compares unequal to a separately parsed `-sin(x)` —
          // the repair `Series` (stage 1) and `Integrate` (stage 5) both needed.
          return result === undefined
            ? undefined
            : rebindEscapingBinderResult(
                ce,
                result,
                diffVars,
                numericApproximation,
                expression
              );
        }
      ),
    },

    // Evaluate a numerical approximation of a derivative at point x
    ND: {
      description: [
        'Numerical derivative evaluated at a point.',
        'The function is an expression (ND(Sin(x), 1)), a function literal or',
        'the name of a function (ND(Sin, 1)): each gives cos(1). A symbol',
        'that holds a formula is read as that formula: with G := sin(x),',
        'ND(G, 1) is cos(1).',
      ],
      examples: ['ND(Sin(x), 1)', 'ND(x => x^3, 2)'],
      lazy: true,
      signature: '(function, at:number) -> number | tuple | list<number>',
      parameters: [
        {
          description:
            'The function to differentiate: an expression in one variable, a function literal or the name of a function.',
          sample: 'x => x^3',
        },
        {
          description:
            'The point where the derivative is evaluated; a symbol with no value leaves the call unevaluated.',
          sample: '2',
        },
      ],
      // The value has the kind of the function's value: a number for a
      // scalar function, a point for a point-valued one (a space curve),
      // a list for a list-valued one. `number` when the literal's result
      // type says nothing, the overwhelmingly common case.
      type: ([fn], { engine }) => {
        // A request (`Evaluate(V)`) gives its formula at evaluation
        // (`canonicalNumericalOperand()`): its value can be a scalar, a point
        // or a list.
        if (fn !== undefined && descriptorHoldsRequest(fn))
          return BoxedType.forResult(
            engine.type('number | tuple | list<number>'),
            engine._typeResolver
          );
        const informative = (t: Type | undefined): Type | undefined =>
          t === undefined || t === 'any' || t === 'unknown' ? undefined : t;
        // The declared signature first; then, as the `Derivative` type
        // handler does, the literal a symbol declared plain `function`
        // holds, whose codomain is known where the declaration's is not.
        let result =
          fn !== undefined ? informative(functionResult(fn.type)) : undefined;
        if (result === undefined && fn !== undefined) {
          const held = heldValueTypeOf(fn, engine);
          if (held !== undefined) result = informative(functionResult(held));
        }
        const type =
          result !== undefined && derivativeValueShape(result) === 'vector'
            ? result
            : (declaredPointDerivativeType(result) ?? 'number');
        return BoxedType.forResult(engine.type(type), engine._typeResolver);
      },
      canonical: (ops, { engine }) => {
        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        const returnError = canonicalWithEscapingReturn(engine, 'ND', ops);
        if (returnError) return returnError;
        // The variable is not written: it is chosen as for the implicit form
        // of `Limit`, from the symbols of the body with or without a value.
        const fn = canonicalNumericalOperand(engine, ops[0], ops.slice(1));
        if (!fn) return null;
        const x = checkOperandType(engine, ops[1]?.canonical, 'number');
        return engine._fn('ND', [fn, x]);
      },
      evaluate: numericalEvaluation('ND', ([input, x], { engine }) => {
        // The same stencil as `Apply(Derivative(f), x).N()` and as the
        // compiled `_SYS.nd`, component by component for a point- or
        // list-valued function (`stencilDerivativeAt`).
        const xValue = x.N().re;
        if (isNaN(xValue)) return undefined;
        // A function NAME is resolved to the literal it is bound to, so the
        // stencil runs the compiled literal — the same code the compiled
        // JavaScript route runs — rather than an interpreted application. The
        // name of an operator with no literal (`Sin`) is wrapped in a
        // one-parameter literal, as for `NIntegrate`. A symbol that holds a
        // value (`y := 5`) is not: it is the body of a constant function.
        // An operator of the library or of the host that is not pure
        // (`Random`, `Print`) stays unevaluated: the stencil would run its
        // effect at every sample. A function of the program is applied, with
        // or without an effect, as its literal and `t ↦ f(t)` are. A function
        // of several clauses has no single literal, and its effects are those
        // of all its clauses, also of one that takes no number. An operator
        // that takes no number (`Length`) stays unevaluated too: its compiled
        // call throws for a number argument.
        const body = numericalCallback(engine, input, 'ND');
        if (!body) return undefined;
        const lit = resolveDerivativeFunctionLiteral(body);
        if (lit !== undefined)
          return stencilDerivativeAt(engine, lit, xValue, 1);
        const def = isSymbol(body)
          ? engine.lookupDefinition(body.symbol)
          : undefined;
        if (!isOperatorDef(def))
          return stencilDerivativeAt(engine, body, xValue, 1);
        const wrapped = functionLiteralOfName(engine, body);
        if (!isFunction(wrapped, 'Function')) return undefined;
        const { _isLambda, _isMultiClause } = def.operator as {
          _isLambda?: boolean;
          _isMultiClause?: boolean;
        };
        if (!_isLambda && !_isMultiClause && wrapped.op1.isPure !== true)
          return undefined;
        try {
          return stencilDerivativeAt(engine, wrapped, xValue, 1);
        } catch (e) {
          if (e instanceof RangeError || e instanceof TypeError)
            return undefined;
          throw e;
        }
      }),
    },

    JacobianMatrix: {
      description: [
        'JacobianMatrix(fs, variables): the matrix of partial derivatives',
        '∂fᵢ/∂xⱼ, one row per function and one column per variable.',
        '`fs` is a list of expressions. A single (non-list) expression is the',
        'gradient case: the result is the flat vector [∂f/∂x₁, …, ∂f/∂xₙ].',
        '`variables` is a list of symbols and may be omitted, in which case the',
        'free variables of `fs` are used, in lexicographic order.',
        'A single name supplies its stored system. Use `ReleaseHold(h)`',
        'to splice a held formula. Variable names stay literal.',
        'Use `Evaluate(vs)` for a stored list of columns or `[x, Evaluate(v)]`',
        'for a computed column.',
      ],
      examples: [
        'JacobianMatrix([x^2 * y, x + z], [x, y, z])',
        'JacobianMatrix(x^2 * y, [x, y])',
      ],
      keywords: ['jacobian', 'gradient', 'derivative', 'partial derivative'],

      // Hold the operands. The variable list must NOT be evaluated: a symbol
      // carrying a value (`x := 5`) would be replaced by that value, leaving
      // nothing to differentiate with respect to. Held operands arrive
      // unbound, so each is canonicalized below before use.
      lazy: true,
      signature: '(fs: any, variables: any?) -> value',
      parameters: {
        fs: {
          description:
            'The list of expressions to differentiate, one row each, or a single expression for its gradient.',
          sample: '[x * y, x + y]',
        },
        variables: {
          description:
            'The list of the variables, one column each; by default, the parameters of a function `fs`, or else the free variables of `fs` in lexicographic order.',
          sample: '[x, y]',
        },
      },

      // A system of functions yields a matrix; a single function yields the
      // gradient vector. Reported from the operand's *shape*, which is
      // available before evaluation; the element type is left to the value.
      //
      // A list literal or a list-returning call supplies rows. A named
      // function supplies its body. A stored list supplies its rows.
      // Keep both shapes possible until a request is resolved.
      type: ([fs, vars], context) => {
        if (!fs) return undefined;
        const structure = fs.structureOf?.();
        if (
          structure?.kind === 'list-literal' ||
          (structure?.kind === 'function-literal' &&
            structure.body.kind === 'list-literal')
        )
          return BoxedType.forResult('matrix', context.engine._typeResolver);
        // Pending requests run in the caller. Looking up their arguments
        // here could read a global instead of a parameter of the same name.
        if (
          structure?.kind === 'application' &&
          (structure.head === 'Evaluate' || structure.head === 'ReleaseHold')
        )
          return BoxedType.forResult(
            'matrix | vector',
            context.engine._typeResolver
          );
        if (structure?.kind === 'symbol') {
          const spec = vars?.structureOf?.();
          const names =
            spec?.kind === 'list-literal'
              ? spec.elements.map((e) => e.structureOf?.())
              : [spec];
          if (
            names.some((n) => n?.kind === 'symbol' && n.name === structure.name)
          )
            return BoxedType.forResult('vector', context.engine._typeResolver);
          if (names.some((n) => n?.kind === 'application'))
            return BoxedType.forResult(
              'matrix | vector',
              context.engine._typeResolver
            );
          if (
            !structure.parameter &&
            !structure.local &&
            !structure.settledLocal &&
            structure.lookupByName !== false
          ) {
            const def = context.engine.lookupDefinition(structure.name);
            if (
              def?.value &&
              !def.operator &&
              !hasStoredFormula(def.value) &&
              isSubtype(fs.type, JACOBIAN_LIST_SHAPE_TYPE)
            )
              return BoxedType.forResult(
                'vector',
                context.engine._typeResolver
              );
          }
        }
        const denoted = heldDenotedType(context, fs);
        if (isSubtype(denoted, JACOBIAN_LIST_SHAPE_TYPE))
          return BoxedType.forResult('matrix', context.engine._typeResolver);
        if (isSubtype(denoted, 'number'))
          return BoxedType.forResult('vector', context.engine._typeResolver);
        return BoxedType.forResult(
          'matrix | vector',
          context.engine._typeResolver
        );
      },

      // The operands stay held, except a name in `fs` that resolves to a
      // definition that is not the library's (`bindHeldNames`): the type
      // handler reads a held name where the type is read, and a parameter
      // with the name of a global was typed as the global. The variables
      // stay held. A lazy operator whose handler returns `null` is inert, so
      // the handler checks the number of operands and returns the call.
      canonical: (ops, { engine: ce, scope }) => {
        if (ops.length === 0)
          return ce._fn('JacobianMatrix', checkArity(ce, ops, 1));
        if (ops.length > 2)
          return ce._fn('JacobianMatrix', checkArity(ce, ops, 2));
        const fs = bindHeldNames(ce, ops[0]);
        if (fs === undefined)
          return withWrittenScope(ce._fn('JacobianMatrix', ops), scope);
        return withWrittenScope(
          ce._fn('JacobianMatrix', [fs, ...ops.slice(1)]),
          scope
        );
      },

      ...formulaEvaluation((ops, { engine: ce }) => {
        let target = ops[0]?.canonical;
        if (target === undefined || !target.isValid) return undefined;

        // `JacobianMatrix(F)` / `JacobianMatrix(F, vars)` — a bare function
        // reference. Its body is the system and its parameters are the default
        // differentiation variables, in declared order. When explicit `vars`
        // are also given, rename: substitute the parameters by the given
        // symbols (an arity mismatch declines).
        const lambda = bareFunctionLambda(target);
        let paramDefault: string[] | undefined;
        if (lambda) {
          target = lambda.body;
          paramDefault = lambda.params;
        } else {
          // `[a, b, c]` — a list of bare function references (each element a
          // named scalar component). Their common parameters are the default
          // differentiation variables, as for a single bare function.
          const system = bareFunctionSystem(target);
          if (system) {
            target = ce._fn('List', system.bodies);
            paramDefault = system.params;
          }
        }

        // The names of a local function applied in the system are the written
        // variables, not those of the call that made the function.
        const written = [
          ...formulaOperatorVariables('JacobianMatrix', [
            target,
            ...ops.slice(1),
          ]),
        ];
        const system = isFunction(target, 'List')
          ? undefined
          : withAppliedBodiesReadingVariables(target, written);
        const prepared = withLocalBodiesInNestedFormulas(
          isFunction(system, 'List') ? system : target,
          written
        );
        if (prepared === undefined) return undefined;
        target = prepared;

        // Inline a call that returns a system before choosing the row
        // orientation. A stored system has already supplied its rows.
        if (isFunction(target) && target.operator !== 'List') {
          const reduced = resolveToList(target);
          if (isFunction(reduced, 'List')) target = reduced;
        }

        // A `List` operand is a system of functions; anything else is a single
        // scalar function (the gradient case).
        const isSystem = isFunction(target, 'List');
        let fs = isFunction(target, 'List') ? [...target.ops] : [target];
        if (fs.length === 0) return undefined;

        // D constructs a fresh quotation for each cell. Decline a row
        // with escape syntax inserted by a splice so it cannot run again.
        for (const f of fs) {
          if (
            !f.isValid ||
            (!isSymbol(f) && f.isCollection === true) ||
            hasQuotationRequests(f, new Set()) ||
            callsImpureHostOperator(f, new Set(formulaSymbols(f)))
          )
            return undefined;
        }

        // Variables: the explicit list; else a bare function's parameters (in
        // declared order); else the free variables of `fs`, lexicographically.
        let names: string[];
        const varsOp = ops[1];
        if (varsOp !== undefined) {
          const items = isFunction(varsOp, 'List') ? varsOp.ops : [varsOp];
          names = [];
          for (const item of items) {
            const name = sym(item.canonical);
            if (name === undefined) return undefined;
            names.push(name);
          }
          // Rename a bare function's parameters to the given variables.
          if (paramDefault) {
            if (paramDefault.length !== names.length) return undefined;
            const rename = Object.fromEntries(
              paramDefault.map((p, i) => [p, ce.symbol(names[i])])
            );
            // `subs` replaces only the free occurrences of a parameter, and it
            // renames an inner binder that would capture a symbol of a
            // replacement (with vars `[k]`, the body `Sum(x·k, k, 1, 3)` of
            // `x ↦ …` becomes `Sum(k·k_1, k_1, 1, 3)`), except in the
            // cases that `subsIfCaptureFree()`
            // (`boxed-expression/subs-capture-mode.ts`) lists. This test is
            // stricter: it declines (leaves `JacobianMatrix` symbolic) when
            // an inner binder binds a parameter or a target name, also when
            // `subs` gives the correct body.
            for (const f of fs) {
              const binders = collectBinderNames(f);
              if (binders.size === 0) continue;
              for (let i = 0; i < paramDefault.length; i++)
                if (binders.has(paramDefault[i]) || binders.has(names[i]))
                  return undefined;
            }
            fs = fs.map((f) => f.subs(rename));
          }
        } else if (paramDefault) {
          names = paramDefault;
        } else {
          names = implicitVariableCandidatesAsWritten(...fs);
        }
        if (names.length === 0) return undefined;

        // D owns the symbolic value shield for each prepared row.
        const row = (f: Expression): Expression[] =>
          names.map((n) => {
            const v = ce.symbol(n);
            // A component of a system is already a formula, even if it
            // simplified to a single name. Do not read that name again.
            const body = isSymbol(f)
              ? (canonicalFunctionLiteralArguments(ce, [f, v]) ?? f)
              : f;
            return ce.function('D', [body, v]).evaluate();
          });

        if (!isSystem) return ce.function('List', row(fs[0]));
        return ce.function(
          'List',
          fs.map((f) => ce.function('List', row(f)))
        );
      }),
    },

    CircularIntegrate: {
      description:
        'Closed-path integral. Evaluates supported explicit contours by the residue theorem.',
      keywords: ['contour integral', 'closed integral', 'line integral'],

      lazy: true,
      // The variable of the limits is bound by the integral, as in
      // `Integrate`: it is declared in the integral's own scope, not in the
      // scope of the caller.
      operands: operandRolesFrom([RAW_ROLE], CLAUSE_ROLE),
      signature: '(function, limits+) -> number',
      examples: ['CircularIntegrate(1/z, (z, CircleContour(0, 1)))'],
      // By position: the limits are a rest parameter.
      parameters: [
        { description: 'The integrand.', sample: 'z => 1 / z' },
        {
          description:
            'The variable and the contour, as `(z, contour)` or `(z, contour, Nothing)`; a limit of another shape leaves the integral unevaluated, and an operand that is not a limit is an error.',
        },
      ],

      // The integrand is left as the bare application it was parsed as (not
      // wrapped in a `Function` literal the way `Integrate` does), so it
      // round-trips to the same LaTeX. The canonical handler rewrites the
      // limits that `parseIntegral` builds as `Tuple`s into `Limits`
      // expressions, so a limits-consuming caller sees the same shape as
      // `Integrate` (the `Tuple` uses the symbol `Nothing` as a positional
      // placeholder for an absent index or bound). A single lower limit can
      // name a contour (`\oint_{|z|=2}`): the evaluate handler then applies
      // the residue theorem. Any other limits leave the integral inert.
      //
      // A limit with two elements, `(z, CircleContour(0, 1))`, is read as
      // `(variable, upper)`. A contour is never an upper bound, so the
      // contour is moved to the lower slot, where the evaluate handler and
      // the serializer (`\oint_{...}`) read it.
      canonical: (ops, { engine: ce }) => {
        if (!ops[0]) return null;
        const limits = canonicalLimitsSequence(ops.slice(1), {
          engine: ce,
        }).map((l) => {
          if (!isFunction(l, 'Limits') || l.nops !== 3) return l;
          const [variable, lower, upper] = l.ops;
          if (
            !isSymbol(variable) ||
            sym(lower) !== 'Nothing' ||
            !CONTOUR_OPERATORS.has(upper.operator)
          )
            return l;
          return ce._fn('Limits', [variable, upper, lower]);
        });
        return ce._fn('CircularIntegrate', [ops[0].canonical, ...limits]);
      },
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        if (ops.length !== 2 || !isFunction(ops[1], 'Limits')) return undefined;
        const variable = ops[1].op1;
        let [, contour, upper] = ops[1].ops;
        // A symbol whose value is a contour, `(z, C)`, is in the upper slot:
        // the canonical handler moves only a literal contour, because the
        // value of `C` can change.
        if (
          sym(contour) === 'Nothing' &&
          isSymbol(upper) &&
          CONTOUR_OPERATORS.has(upper.evaluate().operator)
        ) {
          contour = upper;
          upper = ce.Nothing;
        }
        if (
          !isSymbol(variable) ||
          !contour ||
          (upper && sym(upper) !== 'Nothing')
        )
          return undefined;
        // The box route can deliver the integrand as a `Function` literal,
        // the shape that `Integrate` uses: `contourIntegrand()` reads its
        // body.
        const integrand = contourIntegrand(ce, ops[0], variable.symbol);
        if (integrand === undefined) return undefined;
        return contourIntegralValue(
          ce,
          integrand,
          variable.symbol,
          contour,
          numericApproximation
        );
      },
    },

    CircleContour: {
      description:
        'Closed circle: center, positive radius, optional orientation (+1 or -1).',
      examples: [
        'ContourIntegrate(1/z, z, CircleContour(0, 1))',
        'ContourIntegrate(1/z, z, CircleContour(0, 1, -1))',
      ],
      signature:
        '(center:complex, radius:real, orientation:integer?) -> expression',
      parameters: {
        center: { description: 'The center of the circle.', sample: '0' },
        radius: {
          description:
            'The radius of the circle; a radius that is not positive leaves the integral unevaluated.',
          sample: '1',
        },
        orientation: {
          description:
            '1 for counterclockwise, -1 for clockwise; by default, 1.',
          sample: '-1',
        },
      },
    },
    RealLineContour: {
      description:
        'The real axis from minus infinity to infinity. Pass True to explicitly request a Cauchy principal value.',
      examples: [
        'ContourIntegrate(1/(x^2 + 1), x, RealLineContour())',
        'ContourIntegrate(1/x, x, RealLineContour(True))',
      ],
      signature: '(principalValue:boolean?) -> expression',
      parameters: {
        principalValue: {
          description:
            'Whether the integral is a Cauchy principal value, which admits a simple pole on the real axis; by default, false.',
          sample: 'true',
        },
      },
    },
    PolygonContour: {
      description:
        'Simple closed polygon: a list of complex vertices in traversal order, with optional orientation override (+1 or -1).',
      examples: ['ContourIntegrate(1/z, z, PolygonContour([1, i, -1, -i]))'],
      signature: '(vertices:list<complex>, orientation:integer?) -> expression',
      parameters: {
        vertices: {
          description: 'The vertices of the polygon, in traversal order.',
          sample: '[1, i, -1, -i]',
        },
        orientation: {
          description:
            '1 for counterclockwise, -1 for clockwise; by default, the orientation of the traversal order of the vertices.',
          sample: '-1',
        },
      },
    },
    RectangleContour: {
      description:
        'Closed rectangle: lower-left and upper-right complex corners, optional orientation (+1 or -1).',
      examples: ['ContourIntegrate(1/z, z, RectangleContour(-1 - i, 1 + i))'],
      signature:
        '(lowerLeft:complex, upperRight:complex, orientation:integer?) -> expression',
      parameters: {
        lowerLeft: {
          description: 'The lower-left corner of the rectangle.',
          sample: '-1 - i',
        },
        upperRight: {
          description: 'The upper-right corner of the rectangle.',
          sample: '1 + i',
        },
        orientation: {
          description:
            '1 for counterclockwise, -1 for clockwise; by default, 1.',
          sample: '-1',
        },
      },
    },
    ContourIntegrate: {
      description:
        'Symbolic integral over an explicit closed contour or the real line (`RealLineContour`), using the residue theorem.',
      keywords: ['residue theorem', 'contour integral'],
      lazy: true,
      // The variable (operand 1) is bound by the integral.
      operands: operandRolesFrom([RAW_ROLE, BOUND_ROLE], RAW_ROLE),
      signature: '(expression, variable:symbol, contour:expression) -> number',
      examples: [
        'ContourIntegrate(Exp(z)/z, z, CircleContour(0, 1))',
        'ContourIntegrate(1/(x^2 + 1), x, RealLineContour())',
      ],
      parameters: [
        { description: 'The integrand.', sample: '1 / z' },
        { description: 'The variable of integration.', sample: 'z' },
        {
          description:
            'The path: `CircleContour`, `RectangleContour`, `PolygonContour` or `RealLineContour`.',
          sample: 'circleContour(0, 1)',
        },
      ],
      canonical: (ops, { engine: ce }) => {
        if (ops.length !== 3 || !isSymbol(ops[1])) return null;
        return ce._fn(
          'ContourIntegrate',
          ops.map((op) => op.canonical)
        );
      },
      evaluate: ([f, x, contour], { engine: ce, numericApproximation }) => {
        const variable = sym(x);
        if (!variable) return undefined;
        const integrand = contourIntegrand(ce, f, variable);
        if (integrand === undefined) return undefined;
        return contourIntegralValue(
          ce,
          integrand,
          variable,
          contour,
          numericApproximation
        );
      },
    },

    Integrate: {
      description: [
        'Integrate a formula with respect to the named variable.',
        'A single name supplies the integrand. Function arguments also',
        'supply values inside a compound integrand.',
        'Use Evaluate to insert a value or ReleaseHold to splice a formula.',
        'The optional bounds supply values in their enclosing scopes.',
      ],
      keywords: [
        'antiderivative',
        'primitive',
        'integral',
        'definite integral',
      ],
      wikidata: 'Q80091',
      // Its Monte-Carlo fallback samples through a derived sub-stream, so it
      // READS the ambient `WithRandomSeed` frame while consuming none of its
      // indices. Not `drawsRandom` (that would shift every sibling draw), but
      // the pending gate must still keep the frame around an estimate that
      // could not finish — otherwise deferring it converts a seeded estimate
      // to a live one. See `docs/RANDOMNESS-MODEL.md` §6.
      readsRandomFrame: true,

      lazy: true,
      // The integration variable(s) live in the `Limits` operands, which
      // `canonicalLimits` used to pass through untouched — leaving the index
      // raw on the parse route and carrying the CALLER's binding on the
      // `ce.function` route (the `Series` defect, stage 5 of
      // `docs/SCOPING-MODEL.md`). The integrand's
      // own variable stays owned by its `Function` literal.
      operands: operandRolesFrom([RAW_ROLE], CLAUSE_ROLE),
      // A list integrand of any rank gives a tensor of the same shape
      // (`integralTypeOf`): `tensor` admits a vector and a matrix of
      // integrals alike, where `list<number>` admits a vector only.
      signature: '(function, limits+) -> number | tensor | tuple | list<tuple>',
      examples: ['Integrate(x^2, x)', 'Integrate(Sin(x), (x, 0, Pi))'],
      // By position: the limits are a rest parameter.
      parameters: [
        { description: 'The integrand.', sample: 'x => x^2' },
        {
          description:
            'The variable of integration, alone for an antiderivative or with its bounds as `(x, a, b)`; several limits give a multiple integral.',
        },
      ],
      // An integral where a lower or upper bound is a LIST
      // (`∫_{-∞}^{G} f(Z) dZ` with `G = [-1, 0, 1]`) is one integral per
      // element, and its value is the list of those integrals. This applies
      // to a single limit and to several limits alike: with several limits,
      // each element of the list gives one complete multiple integral, and
      // when more than one bound is a list, the lists are paired element by
      // element. Both evaluate paths return a `List` for these shapes (the
      // numeric path in `evaluate` below, the symbolic path through
      // `EvaluateAt`). Type it as a list so the type agrees with the value.
      // The lengths of the lists are not known here: when two list bounds
      // have different lengths, `evaluate()` and `N()` give an
      // `incompatible-dimensions` error, although the type is still
      // `list<number>`.
      // An integrand whose value is a list is also one integral per element
      // (`integrateListIntegrand`), so the integral has the shape of the
      // integrand's list type, with number elements. A tuple integrand is
      // integrated coordinate by coordinate, and gives a tuple, or a list of
      // tuples when a bound is a list (`integrateTupleIntegrand`). The
      // signature's `tuple` and `list<tuple>` admit these results.
      type: (ops, context) => {
        const { engine } = context;
        // The integrand is a function literal: its result type is the type
        // of the integrand's value. Its parameters are the integration
        // variables, which are real numbers, so the result is derived from
        // the body with each parameter of unknown type read as `real`: the
        // signature alone types the body `[x, 2x]` of `∫₀¹ [x, 2x] dx` as a
        // `list<unknown>`, since a parameter with no annotation can receive
        // any value, and the shape `vector<2>` of the integrand would be
        // lost. An annotated or narrowed parameter keeps its type.
        const integrand = ops[0];
        const declared = functionResult(integrand?.type);
        const sig = integrand?.type;
        const parameters =
          typeof sig === 'object' && sig.kind === 'signature'
            ? (sig.args ?? []).map((arg) =>
                describeType(arg.type === 'unknown' ? 'real' : arg.type)
              )
            : [];
        const derived =
          integrand !== undefined && declared !== undefined
            ? appliedLiteralResultType(
                integrand,
                parameters,
                declared,
                context.derive
              )
            : undefined;
        // A result type that is a union of a list and scalars or absence
        // markers (`integer | vector<2>` for `Which(c, [y, 2y], True, 0)`;
        // a restriction `If(c, [y, 2y])` is typed `vector<2>`) is read arm
        // by arm, as `integrateListIntegrand` reads it: each list arm gives a
        // list of integrals, a scalar arm gives a number, and an absence arm
        // gives nothing.
        const integrandType = derived ?? declared;
        const shape = listIntegrandShape(integrandType);
        const listTypes: Type[] = shape
          ? [
              ...shape.lists.map((t) => integralTypeOf(t)),
              ...(shape.scalar ? ['number' as Type] : []),
            ]
          : [integralTypeOf(integrandType)];
        const boundTypes = ops.slice(1).flatMap((op) => {
          const limit = op.structureOf?.();
          return limit?.kind === 'application' && limit.head === 'Limits'
            ? limit.children.slice(1).map((bound) => bound.type)
            : [];
        });
        const hasListBound = boundTypes.some((t) =>
          isSubtype(t, LIST_OF_ANY_TYPE)
        );
        // A bound that is a list of lists (a matrix) gives one integral for
        // each of its numbers (`integrateNestedListBound`): a list of lists
        // of integrals. A deeper nesting is typed as a list of any.
        // The empty list, typed `list<never>`, is a subtype of every list
        // type: it is a list bound.
        const nonEmpty = boundTypes.filter(
          (t) => !isSubtype(t, EMPTY_LIST_TYPE)
        );
        const nestedBound = nonEmpty.some((t) =>
          isSubtype(t, LIST_OF_LISTS_TYPE)
        );
        const perBound = (elements: Type): Type =>
          !hasListBound
            ? elements
            : !nestedBound
              ? { kind: 'list', elements }
              : nonEmpty.some((t) => isSubtype(t, LIST_OF_LISTS_OF_LISTS_TYPE))
                ? 'list'
                : { kind: 'list', elements: { kind: 'list', elements } };
        // A tuple integrand with a list bound is one tuple per element of
        // the bound (`integrateTupleIntegrand`). A list integrand pairs its
        // elements with the elements of the bound and keeps its own type,
        // unless the bound is a list of lists: each element of the
        // integrand is then integrated up to a list.
        const results = listTypes.map((listType): Type => {
          if (typeof listType === 'object' && listType.kind === 'tuple')
            return perBound(listType);
          if (listType !== 'number') return nestedBound ? 'list' : listType;
          return perBound('number');
        });
        return BoxedType.forResult(
          results.length === 1 ? results[0] : widen(...results),
          engine._typeResolver
        );
      },
      canonical: (ops, { engine: ce, scope }) => {
        if (!ops[0]) return null;

        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        // The integrand is read before it becomes the body of a function
        // literal below, where it would look like the `Return` of that
        // function.
        const returnError = canonicalWithEscapingReturn(ce, 'Integrate', ops);
        if (returnError) return returnError;

        const limits = canonicalIntegralLimits(ce, ops[0], ops.slice(1), scope);

        // Bind only the integration variable(s) from the limits, not every
        // free symbol of the integrand: a free coefficient (e.g. `a` in
        // `∫ a·sin(x) dx`, or the wrongly-inferred `F` in `∫ (G−F) dt`) must
        // not become an integrand parameter. The (de-duplicated) integration
        // variables are passed to `canonicalFunctionLiteral` as the intended
        // parameter list, so a shorthand integrand's body canonicalizes with
        // exactly those parameters declared. (Deriving the literal by
        // unknowns-inference and swapping its parameter list afterwards left
        // the body's occurrences bound to the discarded inferred parameters
        // — Tycho item 178(a): the parsed `∫_{-x}^{x} cos(x) dn` compared
        // `isSame` false against `ce.box()` of its own `.json`, because the
        // body's `x` stayed bound to a discarded parameter while the bounds'
        // `x` bound the engine's.) An explicit `Function` integrand keeps its
        // user-supplied parameters; a bare-symbol integrand stays bare.
        const seen = new Set<string>();
        const vars: Expression[] = [];
        for (const l of limits) {
          const v = isFunction(l) ? l.op1 : undefined;
          if (
            v &&
            isSymbol(v) &&
            v.symbol !== 'Nothing' &&
            !seen.has(v.symbol)
          ) {
            seen.add(v.symbol);
            vars.push(v);
          }
        }

        // A parenthesized list of several expressions, `\int_0^1 (x, 2x)\,dx`,
        // is a tuple, as the same `(x, 2x)` is outside an integral (and as
        // the summand of `Sum` is). Canonicalize it as such before it becomes
        // the body of the function literal: `canonicalFunctionLiteral` reads
        // a `Delimiter` of several expressions as a `Block` of statements,
        // whose value is the last expression only.
        let integrand = ops[0];
        if (
          isFunction(integrand, 'Delimiter') &&
          isFunction(integrand.op1, 'Sequence') &&
          integrand.op1.nops > 1
        )
          integrand = integrand.canonical;

        // In a formula a bare N or D can denote the integration variable.
        if (isSymbol(integrand))
          integrand = devolveValueElements(ce, [integrand])[0];

        let f =
          integrandWithOuterSlots(ce, integrand, vars) ??
          canonicalFunctionLiteral(
            integrand,
            vars.length > 0
              ? { params: vars }
              : isFunction(withoutParentheses(integrand), 'Function')
                ? undefined
                : // With no named variable, a slot is a bound variable.
                  { liftedBody: true }
          );
        if (!f) return null;

        // When no limit names a variable (`\int_0^1 \sqrt{x}`, with no
        // `dx`), the parameters of the literal are the implicit variables:
        // the first symbols of the integrand in sorted order, one for each
        // limit. A symbol with an assigned value is a candidate too
        // (`implicitVariableCandidates`), and as a parameter it is a bound
        // variable that hides the value. So after `x := 4`, `∫₀¹ √x` is
        // 2/3, as it is when `x` gets its value after boxing. The other
        // symbols of the integrand stay free: a parameter that no limit
        // binds would be read as a constant by compiled code and as a
        // symbol by the interpreter.
        if (vars.length === 0) {
          const implicit = implicitLiteralParameters(ce, integrand, f, limits);
          if (implicit) f = implicit;
        }

        // The parameters of the integrand are the integration variables:
        // each takes one real number at a time. A call in the body at a
        // parameter declared `broadcastable<T>` reads this mark and is not
        // typed as a possible list (`isScalarBinderVariable`): with `K`
        // declared `(broadcastable<unknown>) -> number`, the `K(x)` of
        // `∫₋₁¹ K(x) dx` is a `number`.
        recordScalarBinderParameters(f, ops[0]);

        return ce._fn('Integrate', [f, ...limits]);
      },

      ...calculusEvaluation(
        (args, { engine: ce, numericApproximation, expression }) =>
          withSymbolicIntegrand(
            args,
            numericApproximation,
            expression,
            function integrate(
              ops: readonly Expression[]
            ): Expression | undefined {
              // An integrand that calls a host function declared with an effect
              // stays unevaluated, under `evaluate()` and `N()` alike
              // (`callsImpureHostOperator()`). The values of the integration
              // variables are not read.
              const integrationNames = new Set(
                ops
                  .slice(1)
                  .flatMap((l) => (isFunction(l, 'Limits') ? l.op1 : l).symbols)
              );
              if (
                ops[0] !== undefined &&
                callsImpureHostOperator(ops[0].canonical, integrationNames)
              )
                return undefined;

              // A limit with only one bound (`\int^2 f\,dy`, `\int_0 f\,dy`,
              // `Limits(y, Nothing, 2)`): the integral is neither indefinite nor
              // definite, and no default is chosen for the missing bound. The
              // integral stays unevaluated, under `evaluate()` and `N()` alike.
              // Without this, the symbolic route read the antiderivative at the
              // missing bound as 1 (`\int^2 y^2\,dy` was 7/3).
              for (const l of ops.slice(1)) {
                if (!isFunction(l, 'Limits')) continue;
                if ((sym(l.op2) === 'Nothing') !== (sym(l.op3) === 'Nothing'))
                  return undefined;
              }

              // A limit that names no variable takes it from the parameters of the
              // integrand (`implicitIntegrationVariable`). The integral stays
              // unevaluated, under `evaluate()` and `N()` alike, when that
              // variable cannot be read (a destructuring parameter, a bare-symbol
              // integrand whose value is a function), and for an indefinite limit
              // with no variable for an integrand with no parameter
              // (`Integrate(2, Nothing)`): its antiderivative was taken with
              // respect to the symbol `Nothing`.
              for (const [i, l] of ops.slice(1).entries()) {
                if (!isFunction(l, 'Limits') || sym(l.op1) !== 'Nothing')
                  continue;
                const implicit = implicitIntegrationVariable(
                  ops[0],
                  ops.slice(1),
                  i
                );
                if (implicit === null) return undefined;
                if (
                  implicit === undefined &&
                  sym(l.op2) === 'Nothing' &&
                  sym(l.op3) === 'Nothing'
                )
                  return undefined;
              }

              // The integrand lifted out of its function literal
              // (`liftIntegrand()`), computed once. The lift rebuilds the body in
              // canonical form, and several tests below read it. Each of them runs
              // in the scope of this call, where the lift gives the same
              // expression every time. Inside the value shield (`withValueShield`)
              // the names bind to other definitions, so the code there lifts the
              // integrand again and does not read this value.
              let liftedIntegrand: Expression | undefined;
              const liftedHere = (): Expression =>
                (liftedIntegrand ??= liftIntegrand(ops[0]));

              // A block of several statements that only assigns local variables
              // before its value (`Block(c := 2, c·x)`) has the integral of that
              // value, under `evaluate()` and `N()` alike, also when it is a part
              // of the integrand, as a branch of an `If`. Any other block declines
              // below.
              const statements = severalStatementsBody(ops[0]);
              {
                const value = blockIntegrandValue(
                  ops[0],
                  liftedHere(),
                  ops.slice(1)
                );
                if (value !== undefined)
                  return ce
                    .function('Integrate', [value, ...ops.slice(1)])
                    .evaluate({ numericApproximation });
              }

              // A bare-symbol integrand that is the variable of a limit that names
              // no variable (`x` in `\int_0^1 x`): the integral is the one with the
              // variable named, `\int_0^1 x\,dx`. That form binds `x` in the scope
              // of the integral. Without it, the evaluation made the held symbol
              // canonical, which declared `x` in the enclosing scope.
              if (isSymbol(ops[0])) {
                const name = ops[0].symbol;
                const limits = ops.slice(1);
                const named = limits.map((l, i) =>
                  isFunction(l, 'Limits') &&
                  sym(l.op1) === 'Nothing' &&
                  implicitIntegrationVariable(ops[0], limits, i) === name
                    ? ce.function('Limits', [ops[0], l.op2, l.op3], {
                        form: 'raw',
                      })
                    : l
                );
                if (named.some((l, i) => l !== limits[i]))
                  return ce
                    .function('Integrate', [ops[0], ...named])
                    .evaluate({ numericApproximation });
              }

              // An explicit application supplies a function to call, even if the
              // callee is a parameter. Other names in the formula stay literal.
              {
                const lifted = liftedHere();
                const inlined = withAppliedBodiesReadingVariables(
                  lifted,
                  integrationVariableNames(ops)
                );
                if (inlined === undefined) return undefined;
                const replaced = new Set<string>();
                const applied = withParameterCalls(ce, inlined, replaced, true);
                if (applied !== lifted)
                  return withOperandBindings(ce, applied, replaced, () =>
                    ce
                      .function('Integrate', [applied, ...ops.slice(1)])
                      .evaluate({ numericApproximation })
                  );
              }

              // A density or a distribution function of a continuous distribution
              // is integrated in its closed form:
              // `∫_{−∞}^{+∞} PDF(NormalDistribution(0, 1), x) dx` is `1`
              // (`continuousDistributionClosedForms`). When the integral of the
              // closed form does not evaluate, the integral keeps the integrand as
              // written, and the routes below try it. This needs bounds with no
              // effect, since the routes below evaluate them again: with a bound
              // such as `Random()`, the result stands as it is, and an integral
              // that does not evaluate shows the closed form.
              {
                const lifted = liftedHere();
                const names = ops.slice(1).flatMap((l) => {
                  const v = isFunction(l) ? sym(l.op1) : undefined;
                  return v !== undefined && v !== 'Nothing' ? [v] : [];
                });
                const closed = continuousDistributionClosedForms(lifted, names);
                if (closed !== lifted) {
                  const value = ce
                    .function('Integrate', [closed, ...ops.slice(1)])
                    .evaluate({ numericApproximation });
                  if (
                    value.operator !== 'Integrate' ||
                    ops.slice(1).some((l) => l.isPure !== true)
                  )
                    return value;
                }
              }

              // The body of a user function called in the integrand is read by
              // name: a free symbol of the body with the name of an integration
              // variable is that variable (`docs/SCOPING-MODEL.md`, "The variable
              // of a formula"). The integral of the integrand with the bodies
              // inlined is computed instead, and its canonical form binds these
              // symbols to the variables, as for the value of a symbol. With
              // `g := a ↦ a·x²`, `∫₀¹ g(2) dx` is `2/3`. A call that is not inlined
              // (a body of several statements, a recursive function) is opaque, and
              // the integrator would take it for a constant: when its body can read
              // a variable, the integral stays unevaluated, under `evaluate()` and
              // `N()` alike (`inlineCallsReadingNames()`). The variables are those
              // of the limits and the parameters of the integrand; with neither
              // (`\int_0^1 g(2)`), the canonical form of the integral with the
              // bodies inlined chooses the variable from its symbols
              // (`formulaVariableNames()`).
              {
                const lifted = liftedHere();
                const names = formulaVariableNames(
                  ops[0],
                  lifted,
                  ops.slice(1).flatMap((l) => {
                    const v = isFunction(l) ? sym(l.op1) : undefined;
                    return v !== undefined && v !== 'Nothing' ? [v] : [];
                  })
                );
                const inlined = expandFormulaCalls(lifted, names);
                if (inlined === null || holdsLiteralReadingTwice(lifted, names))
                  return undefined;
                if (
                  inlined !== undefined &&
                  numericApproximation &&
                  readsNamesOfTwoBindings(inlined, names)
                )
                  return undefined;
                if (inlined !== undefined) {
                  // Use the original formula's shield. A free name introduced by
                  // an inlined function still reads the function's own binding.
                  const expanded = ce.function('Integrate', [
                    inlined,
                    ...ops.slice(1),
                  ]);
                  // Quadrature uses the expanded call itself for exact probes.
                  const value =
                    !numericApproximation && isFunction(expanded, 'Integrate')
                      ? integrate(expanded.ops)
                      : expanded.evaluate({ numericApproximation });
                  return value && isFunction(value, 'Integrate')
                    ? undefined
                    : value;
                }
              }

              // An integrand that is the `NaN` literal: the
              // integral has no value, on the exact and the numeric route alike,
              // with or without bounds. `Integrate` is lazy, so the NaN-policy
              // step of evaluation does not run for it. The answer is `NaN`.
              // A held integrand can be the raw symbol `NaN`: `.canonical` makes
              // it the number literal (and does not substitute assigned values).
              // The body of a function literal can be a `Block` of one expression.
              let body = (isFunction(ops[0], 'Function') ? ops[0].op1 : ops[0])
                .canonical;
              while (isFunction(body, 'Block') && body.nops === 1)
                body = body.op1;
              // An integrand that holds a residue class is not integrated: a class
              // is not a real number, and the bounds are real numbers, not
              // elements of its ring (`1/2` is not the class `2⁻¹`). The integral
              // stays unevaluated, under `evaluate()` and `N()` alike.
              if (holdsKindValue(body)) return undefined;
              if (isNumber(body) && body.isNaN === true) {
                // A bound that is a list of lists (a matrix) gives one `NaN`
                // for each of its numbers, at the same position: each row
                // goes through the list bound below, which checks the
                // lengths at each level.
                const perRow = integrateNestedListBound(
                  ce,
                  ops[0],
                  ops.slice(1),
                  numericApproximation ?? false
                );
                if (perRow !== undefined) return perRow ?? undefined;
                // A list bound gives one integral per element (see the `type`
                // handler), so the answer is a list of the same length, and two
                // list bounds of different lengths are an error, as for any other
                // integrand. The value of each bound is computed once.
                const hasListBound = ops
                  .slice(1)
                  .some(
                    (l) =>
                      isFunction(l, 'Limits') &&
                      (isSubtype(l.op2.type.type, 'list<any>') ||
                        isSubtype(l.op3.type.type, 'list<any>'))
                  );
                if (!hasListBound) return ce.NaN;
                const limitValues = ops
                  .slice(1)
                  .map((l) =>
                    isFunction(l, 'Limits')
                      ? [l.op2, l.op3].map((b) =>
                          numericApproximation ? b.N() : b.evaluate()
                        )
                      : []
                  );
                // The lengths are compared in the order of the numeric route
                // below (the last limit first, the lower bound before the upper),
                // so that the error names them in the same order.
                let count: number | undefined;
                for (const bounds of [...limitValues].reverse()) {
                  for (const b of bounds) {
                    if (!isFunction(b, 'List')) continue;
                    if (count !== undefined && count !== b.nops)
                      return ce.error(
                        'incompatible-dimensions',
                        `${count} vs ${b.nops}`
                      );
                    count = b.nops;
                  }
                }
                // A bound typed as a list whose value is not a list: no answer.
                if (count === undefined) return undefined;
                const results: Expression[] = [];
                for (let i = 0; i < count; i++) {
                  results.push(ce.NaN);
                }
                return ce.function('List', results);
              }

              // A list-valued integrand: one integral per element.
              const perElement = integrateListIntegrand(
                ce,
                ops[0],
                ops.slice(1),
                numericApproximation ?? false
              );
              if (perElement !== undefined) return perElement;

              // A bound that is a matrix: one integral for each number of it.
              const perRow = integrateNestedListBound(
                ce,
                ops[0],
                ops.slice(1),
                numericApproximation ?? false
              );
              if (perRow !== undefined) return perRow ?? undefined;

              // A bound that is a list: one integral for each element of it. The
              // numeric route below reads the elements of the bounds itself.
              if (!numericApproximation) {
                const perBound = integrateListBounds(ce, ops, integrate);
                if (perBound !== undefined) return perBound;
              }

              // The integration variable(s) are bound by `Integrate`: a same-named
              // global assignment (`x := 5`) must not substitute into the
              // antiderivative computation or its result. Shield them for the whole
              // symbolic pass so `∫ x² dx` stays `x³/3` (not `125/3`) and
              // `∫₀¹ x² dx` is `1/3` (not `0`). The names come from the limits and,
              // as a fallback, the integrand function-literal's parameters.
              //
              // The numeric route below needs the same shield. Outside a call, a
              // function literal's parameter reads the value of a same-named
              // assigned symbol, so compiling `x ↦ |x| cos x` with `x := 5` saw a
              // positive `x`, dropped the `Abs`, and `∫_{−π}^{π} |x| cos x dx`
              // numericized to `0` instead of `−4`.
              // A limit that names no variable binds the variable that
              // `implicitIntegrationVariable` gives it, and a typed parameter
              // (`Typed(x, 'real')`) binds its name.
              const intVarNames: string[] = [];
              for (const i of ops.slice(1).keys()) {
                const v = limitVariable(ops[0], ops.slice(1), i);
                if (v) intVarNames.push(v);
              }
              if (isFunction(ops[0]))
                for (const p of ops[0].ops.slice(1)) {
                  const n = functionLiteralParameterName(p);
                  if (n) intVarNames.push(n);
                }

              // Over structurally equal bounds (`∫_a^a`, `∫_1^1`) the integral is
              // zero. This is decided before the numeric route too, which cannot
              // evaluate a symbolic bound and would keep the integral unevaluated.
              // Only the structural test is used here: deciding the sign of
              // `hi − lo` would evaluate each bound once more, and a bound with an
              // effect (`∫_0^{Random()}`) must be evaluated exactly once, by the
              // route that consumes it. The symbolic route below still decides a
              // zero difference for bounds that are equal in value but not in form.
              for (const l of ops.slice(1)) {
                if (!isFunction(l, 'Limits')) continue;
                const [lo, hi] = [l.op2, l.op3];
                if (sym(lo) === 'Nothing' || sym(hi) === 'Nothing') continue;
                if (lo.isSame(hi)) return ce.Zero;
              }

              // A call of a user function that has the name of a library function
              // (`Sin := t ↦ t + 1`): the residue method and the symbolic route
              // below select a function by its name and would integrate the
              // library function. Under `evaluate()`, the integral of the body of
              // the user function is computed instead. When the body cannot
              // replace the call (a name that a local scope of the integrand
              // shadows, a user function that is not a function literal), the
              // integral stays unevaluated. The numeric route compiles the user
              // function and is correct, so under `N()` only the residue method is
              // not used.
              const shadowedCalls = shadowedCallsIn(ce, ops[0].canonical);
              if (shadowedCalls !== 'none' && !numericApproximation) {
                const inlined =
                  shadowedCalls === 'call'
                    ? inlineShadowedCalls(
                        ce,
                        liftIntegrand(ops[0].canonical),
                        intVarNames
                      )
                    : undefined;
                if (inlined === undefined) return undefined;
                return ce
                  .function('Integrate', [inlined, ...ops.slice(1)])
                  .evaluate();
              }

              // `Boole(condition)` times a polynomial over a box: the region is
              // reduced to iterated bounds and integrated in closed form
              // (`integrateBooleRegion`). A region outside that class declines, and
              // the routes below go on as for any other integrand.
              if (shadowedCalls === 'none' && statements === undefined) {
                const region = integrateBooleRegion(
                  ce,
                  ops[0],
                  ops.slice(1),
                  numericApproximation
                );
                if (region !== undefined) return region;
              }

              // Use the exact residue result for both `evaluate()` and `.N()`, after
              // the real-line driver has verified the closing arc and all poles.
              if (
                shadowedCalls === 'none' &&
                statements === undefined &&
                ops.length === 2 &&
                isFunction(ops[1], 'Limits')
              ) {
                const [x, lo, hi] = ops[1].ops;
                const variable = sym(x);
                if (
                  variable &&
                  lo?.isInfinity === true &&
                  hi?.isInfinity === true &&
                  ((lo.sgn === 'negative' && hi.sgn === 'positive') ||
                    (lo.sgn === 'positive' && hi.sgn === 'negative'))
                ) {
                  const r = ce.contourIntegrate(liftedHere(), variable, {
                    kind: 'real-line',
                  });
                  // A pole on the real axis: the integral is +∞ or −∞ when the
                  // integrand keeps one sign next to every such pole, and has no
                  // value when it changes sign. When neither could be decided, the
                  // other methods below are tried.
                  const divergent =
                    r.status === 'pole-on-contour'
                      ? divergentIntegralValue(
                          ce,
                          r.divergence,
                          lo.sgn === 'negative'
                        )
                      : undefined;
                  if (divergent)
                    return numericApproximation ? divergent.N() : divergent;
                  if (r.value) {
                    const value =
                      lo.sgn === 'negative' ? r.value : r.value.neg();
                    return numericApproximation ? value.N() : value;
                  }
                }
                // An indefinite integral has the bounds `Nothing`, for which the
                // residue method has no answer (it applies over `[0, ∞)`, `[0, π]`
                // and `[0, 2π]`): it is not called, and the integrand is not lifted
                // for it.
                if (
                  variable &&
                  lo &&
                  hi &&
                  sym(lo) !== 'Nothing' &&
                  sym(hi) !== 'Nothing'
                ) {
                  const value = definiteIntegralByResidues(
                    liftedHere(),
                    variable,
                    lo,
                    hi
                  );
                  if (value) return numericApproximation ? value.N() : value;
                }
              }

              // An indefinite integral has no interval for quadrature. Compute
              // its antiderivative even under a numeric request.
              const indefinite =
                ops.length > 1 &&
                ops
                  .slice(1)
                  .every(
                    (l) =>
                      isFunction(l, 'Limits') &&
                      sym(l.op2) === 'Nothing' &&
                      sym(l.op3) === 'Nothing'
                  );
              // A block that the reduction at the start of this handler did not
              // reduce has no closed form here: its statements can branch, or change
              // a variable outside the block. Only the quadrature, which runs the
              // block at each sample, gives its integral. With no variable at all
              // (`Integrate(Function(Block(1, 2)), Limits(Nothing, 0, 2))`), the
              // integrand is a constant and the route below applies it.
              if (
                statements !== undefined &&
                intVarNames.length > 0 &&
                (!numericApproximation || indefinite)
              )
                return undefined;
              // A call whose head was defined as a data symbol after the call was
              // boxed (`g(x)`, then `ce.declare('g', 'real')`) is an error once the
              // integrand is boxed again, as `liftIntegrand` does. The samples of the
              // numeric route below are errors, which are not numbers, so it would
              // keep the integral unevaluated, while `evaluate()` reports the error.
              // `N()` reports that error too. The exact value decides, because an
              // invalid integrand can still have a value: the call in
              // `If(x > 2, g(x), x^x)` is not reached over `[0, 1]`, and the numeric
              // route below integrates the other branch.
              if (
                numericApproximation &&
                !indefinite &&
                !liftedHere().isValid
              ) {
                const exact = expression?.evaluate();
                if (isFunction(exact, 'Error')) return exact;
              }

              if (numericApproximation && !indefinite) {
                // If a numeric approximation is requested, equivalent to NIntegrate
                let f = ops[0];

                // A free symbol in the integrand — a parameter with no value, e.g.
                // `a` in `∫₀¹ a·sin(x) dx` or an unassigned slider in `∫ n(x,q) dx`
                // — leaves nothing to integrate numerically, so stay symbolic. Not
                // merely a quality guard: without it the integrand is handed to
                // `implicitCompile`, whose generated body reads the free symbol from
                // a scope slot that the numeric caller never supplies, and the raw
                // `ReferenceError: _ is not defined` escapes out of generated code
                // to the caller of `.N()`.
                const boundVars = new Set<string>();
                for (const [k, l] of ops.slice(1).entries()) {
                  const v = isFunction(l) ? sym(l.op1) : undefined;
                  if (v) boundVars.add(v);
                  // A limit that names no variable binds the symbol of a
                  // bare-symbol integrand (`\int_0^1 x`).
                  const implicit =
                    v === 'Nothing'
                      ? implicitIntegrationVariable(f, ops.slice(1), k)
                      : undefined;
                  if (implicit) boundVars.add(implicit);
                }
                // `unknowns` is a SURFACE property: for `∫ n(x) dx` where
                // `n = x ↦ q + x`, it reports nothing, because `q` lives in `n`'s
                // body. Look through user-defined operator heads (Tycho item 131 —
                // the shape that actually reached the `ReferenceError` the comment
                // above describes, since the surface guard never fired on it).
                // `boundVars` is passed IN rather than used to filter the result: it
                // binds the surface only, so a callee's capture that happens to share
                // an integration variable's name is not mistaken for it.
                // A free symbol can be the variable of a held operator whose value
                // does not read it: in `∫₀¹ D(y·z², y) dz`, `y` is free (the
                // derivative is taken at `y`), but the value of the `D` is `z²`.
                // The scalar route evaluates such an operator before it integrates
                // (`evaluateInnerIntegrals`), so `.evaluate()` gives 1/3. Evaluate
                // it here too, under the same shield of the integration variables,
                // and integrate the value when it has no free symbol left. When a
                // free symbol is left, stay symbolic as above. An integrand with
                // no free symbol is integrated as it is, so this changes nothing
                // for it. The integrand is a `Function` literal of the variables:
                // its body is lifted out (`liftIntegrand`) and evaluated, and the
                // value replaces the literal. The quadrature below wraps a bare
                // integrand in a literal of the variables of the limits, so the
                // value replaces the literal only when its parameters are these
                // variables, in the order of the limits. A literal with other
                // parameters, or a limit that names no variable, stays symbolic.
                // The inner operators are evaluated only when the evaluation can
                // remove every free symbol: the integrand is transitively pure (an
                // effect in the value of a symbol counts), and no free
                // symbol is outside the operators that `evaluateInnerIntegrals`
                // replaces (`withoutEvaluatedFirst`). In
                // `∫₀¹ a·(Σ_{k=1}^{3} k·z) dz` the free `a` stays, so the sum is
                // not evaluated for a value that is then discarded; in
                // `∫₀¹ (a + Σ Random()) dz` no effect runs. The inner integrals
                // are evaluated knowing the ranges of this integral and of the
                // enclosing ones, as on the exact route below.
                if (transitiveUnknowns(f, boundVars).length > 0) {
                  const limitVars = ops
                    .slice(1)
                    .map((l) => (isFunction(l) ? sym(l.op1) : undefined));
                  const params = isFunction(f, 'Function')
                    ? f.ops.slice(1).map((p) => functionLiteralParameterName(p))
                    : limitVars;
                  const lifted = liftedHere();
                  if (
                    (isFunction(f, 'Function') && lifted === f) ||
                    params.length !== limitVars.length ||
                    params.some(
                      (p, k) =>
                        p === undefined || p === 'Nothing' || p !== limitVars[k]
                    )
                  )
                    return undefined;
                  if (
                    !isTransitivelyPure(lifted) ||
                    transitiveUnknowns(withoutEvaluatedFirst(lifted), boundVars)
                      .length > 0
                  )
                    return undefined;
                  const ranges = [
                    ...outerRanges(ops.slice(1)),
                    ...enclosingRanges(ce),
                  ];
                  const variables = [
                    ...boundVars,
                    ...ranges.map((r) => r.name),
                  ];
                  const g = withValueShield(ce, intVarNames, () =>
                    withEnclosingRanges(ce, ranges, () =>
                      evaluateInnerIntegrals(lifted, variables)
                    )
                  );
                  if (
                    g === lifted ||
                    transitiveUnknowns(g, boundVars).length > 0
                  )
                    return undefined;
                  f = g;
                }

                // A LIST bound (`∫_{-∞}^{G} f(Z) dZ` with `G = [-1, 0, 1]`): one
                // integral per element. This covers a single limit and several
                // limits: with several limits, element `i` gives the complete
                // multiple integral in which each list bound is replaced by its
                // element `i`. When more than one bound is a list, the lists are
                // paired element by element, and they must have the same length;
                // if they do not, the answer is the `incompatible-dimensions` error,
                // as under `evaluate()`. Without this the bound's `.re`
                // read `NaN` and the integral stayed inert under `.N()`, while the
                // symbolic path (through `EvaluateAt`) already answered a list. The
                // `type` handler above reports `list<number>` for the same shapes.
                // A bound can read the variable of a limit before it (the
                // first limit is the outermost integral). The scope of
                // `Integrate` binds a variable that a limit names, but not
                // the one of a limit that names no variable: there, a global
                // `x := 5` would replace the bound `x` of `Limits(y, 0, x)`.
                // The value of such a variable is hidden while the bound is
                // evaluated (`implicitVariablesRead()`).
                const limitValues: Expression[][] = [];
                let count: number | undefined;
                for (const [k, l] of ops.slice(1).entries()) {
                  if (!isFunction(l, 'Limits')) {
                    limitValues.push([]);
                    continue;
                  }
                  limitValues.push(
                    [l.op2, l.op3].map((b) =>
                      withValueShield(
                        ce,
                        implicitVariablesRead(ops[0], ops.slice(1), k, b),
                        () => asWrittenList(ce, b.N())
                      )
                    )
                  );
                }
                // A bound that is not a real number (`Limits(t, i, 0)`): the
                // quadrature runs over a real interval and would read the real
                // part of the bound only (`∫_i^0 t dt` was 0). The closed form of
                // the exact route gives the value; without one, the integral
                // stays unevaluated.
                if (
                  limitValues.some((bounds) =>
                    bounds.some((b) => isNumber(b) && b.im !== 0)
                  )
                ) {
                  const exact = expression?.evaluate();
                  return exact === undefined || exact.has('Integrate')
                    ? undefined
                    : exact.N();
                }
                // The lengths are compared in the order the symbolic route reads
                // the bounds (the last limit first, the lower bound before the
                // upper), so that both routes name the lengths in one order in
                // the `incompatible-dimensions` error.
                for (const bounds of [...limitValues].reverse()) {
                  for (const b of bounds) {
                    if (!isFunction(b, 'List')) continue;
                    if (count !== undefined && count !== b.nops)
                      return ce.error(
                        'incompatible-dimensions',
                        `${count} vs ${b.nops}`
                      );
                    count = b.nops;
                  }
                }
                if (count !== undefined) {
                  // A parameter of the running call that holds a list is
                  // paired with the list of the bound.
                  if (
                    readsParameterList(
                      ce,
                      isFunction(f, 'Function') ? f.op1 : f
                    )
                  ) {
                    const integralOver = (values: Expression[][]) =>
                      ce.function('Integrate', [
                        f,
                        ...ops
                          .slice(1)
                          .map((l, k) =>
                            isFunction(l, 'Limits')
                              ? ce.function('Limits', [l.op1, ...values[k]])
                              : l
                          ),
                      ]);
                    const error = listLengthError(
                      ce,
                      integralOver(limitValues),
                      count
                    );
                    if (error) return error;
                    // One integral for each element of the bounds, and for
                    // each entry of a row when a bound is a matrix.
                    const integrals = (values: Expression[][]): Expression => {
                      const lists = values
                        .flat()
                        .filter((b) => isFunction(b, 'List'));
                      const size = lists[0]?.nops;
                      if (
                        size === undefined ||
                        lists.some((b) => b.nops !== size)
                      )
                        return integralOver(values);
                      return ce.function(
                        'List',
                        Array.from({ length: size }, (_, i) =>
                          integrals(
                            values.map((bounds) =>
                              bounds.map((b) =>
                                isFunction(b, 'List') ? b.ops[i] : b
                              )
                            )
                          )
                        )
                      );
                    };
                    const paired = withParameterLists(
                      ce,
                      integrals(limitValues),
                      count,
                      { scope: expression?.localScope, compute: (e) => e.N() }
                    );
                    if (paired !== undefined) return paired;
                  }
                  const results: Expression[] = [];
                  for (let i = 0; i < count; i++) {
                    const limits = ops.slice(1).map((l, k) => {
                      if (!isFunction(l, 'Limits')) return l;
                      const [lo, hi] = limitValues[k].map((b) =>
                        isFunction(b, 'List') ? b.ops[i] : b
                      );
                      return ce.function('Limits', [l.op1, lo, hi]);
                    });
                    results.push(ce.function('Integrate', [f, ...limits]).N());
                  }
                  return ce.function('List', results);
                }

                // Multiple limits (`Integrate(f, Limits(x,…), Limits(y,…))`):
                // iterated quadrature over every limit. The single-limit path below
                // reads only `ops[1]` and would silently drop the other dimensions.
                // The bound values computed above are passed on, so that a bound
                // is not evaluated a second time.
                if (ops.length > 2)
                  return withValueShield(ce, intVarNames, () =>
                    nIntegrateMultiple(ce, f, ops.slice(1), limitValues)
                  );

                const firstLimit = ops[1];
                if (!isFunction(firstLimit) || limitValues[0].length !== 2)
                  return undefined;

                const [lowerValue, upperValue] = limitValues[0];
                const [lower, upper] = [lowerValue.re, upperValue.re];
                if (isNaN(lower) || isNaN(upper)) return undefined;

                // Get the integration variable from the limits. A limit that names
                // no variable reads it from the parameters of the integrand, as
                // the exact route does (`implicitIntegrationVariable`). When the
                // integrand has no parameter for it, the integrand is a constant
                // (see below), so `∫₀¹ 2` is `2` here too. The cases that
                // `implicitIntegrationVariable` declines were refused at the start
                // of the evaluation.
                let variable = sym(firstLimit.op1) ?? 'x';
                if (variable === 'Nothing') {
                  const implicit = implicitIntegrationVariable(
                    f,
                    ops.slice(1),
                    0
                  );
                  // A constant integrand: its integral is
                  // `integrand·(upper − lower)`, as on the exact route, with no
                  // quadrature (`constantIntegral`). Quadrature gave this value
                  // only when it recognized the constant tail of an infinite
                  // interval.
                  if (implicit === undefined)
                    return constantIntegral(
                      ce,
                      liftIntegrand(f),
                      lowerValue,
                      upperValue,
                      true
                    );
                  variable = implicit ?? variable;
                }

                // Compile the integrand as a function.
                // If it's already a Function expression, compile directly.
                // Otherwise wrap it in a Function to compile correctly for numerical eval.
                // This converts e.g. 'x' to ['Function', 'x', 'x'] -> (x) => x
                const fnExpr =
                  f.operator === 'Function'
                    ? f
                    : ce.expr(['Function', f, { sym: variable }]);

                // A user-supplied `Function` literal may declare parameters the
                // single limit does not supply — `Integrate(Function(x+q, x, q),
                // Limits(x,0,1))`. Those are FORMAL parameters, so `f.unknowns` is
                // empty and the free-symbol guard above passes; the literal then
                // compiles two-arity, is invoked unary, and quadrature reads `NaN`.
                // Mirror the parameter/variable agreement check `nIntegrateMultiple`
                // already performs, and stay symbolic instead.
                // A literal with no parameter is a constant function, and is
                // integrated as one when its body does not read a symbol with the
                // name of the variable. With `x := 4`, the literal `() ↦ √x` with
                // the limit `Limits(x, 0, 1)` reads `x`, which the limit binds:
                // the exact route integrates it with respect to `x`, so it is not
                // integrated as a constant here.
                if (isFunction(fnExpr, 'Function')) {
                  const params = fnExpr.ops
                    .slice(1)
                    .map((p) => functionLiteralParameterName(p));
                  const constant =
                    params.length === 0 &&
                    !fnExpr.op1.symbols.includes(variable);
                  if (
                    !constant &&
                    (params.length !== 1 || params[0] !== variable)
                  )
                    return undefined;
                }

                // A pole strictly inside the bounds: the integral diverges, and no
                // quadrature can say otherwise — the adaptive Gauss–Kronrod below
                // would report a finite `Measurement` with a confident error bar
                // (`∫₀² sec t dt` → `8.316585 ± 0.000016`), since its error estimate
                // is blind to a singularity it happens to straddle. Answer what the
                // integral actually is: `+∞`/`−∞` when the integrand keeps one sign
                // across every pole, `NaN` when it changes sign (no value, not even
                // an infinite one). Placed AFTER the parameter-agreement guard above,
                // so the body examined binds nothing but the integration variable
                // (a spare formal parameter could otherwise read a same-named
                // global). The iterated form runs the same check per dimension in
                // `nIntegrateMultiple`. The values of the other assigned symbols are
                // substituted first: the compiled integrand reads them, so the check
                // must examine the same function (see `withAssignedValues`).
                const pole = withValueShield(ce, intVarNames, () =>
                  interiorPoleVerdict(
                    withAssignedValues(
                      ce,
                      isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr,
                      [variable]
                    ),
                    variable,
                    lower,
                    upper,
                    ce
                  )
                );
                if (pole !== undefined) return poleVerdictValue(ce, pole);

                // An integrand that does not depend on the variable and whose value
                // is infinite — typically the inner integral of a nested integral
                // that diverges (`∫₀² ∫₀² (y − 1)⁻² dy dx`, whose inner integral
                // is `+∞`) — gives that infinity, negated for reversed bounds.
                // Quadrature cannot answer it: every sample is infinite and the
                // weighted sum is `NaN`. The integrand is evaluated here only when
                // it is pure, so that an effect (`Random()`) is not run once more.
                const infinite = infiniteConstantIntegral(
                  ce,
                  isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr,
                  variable,
                  Math.sign(upper - lower)
                );
                if (infinite !== undefined) return infinite;

                // A nested double integral whose integrand is singular at one
                // point of the box, `∫₀¹ ∫₀¹ ((x − a)² + (y − b)²)^(−1/2) dy dx`.
                const aroundPoint = nestedSingularPointIntegral(
                  ce,
                  fnExpr,
                  variable,
                  lower,
                  upper
                );
                if (aroundPoint !== undefined) return aroundPoint;

                const shield = <T>(run: () => T): T =>
                  withValueShield(ce, intVarNames, run);
                const { integrand, compiled } = integrandPartsOf(
                  ce,
                  fnExpr,
                  shield
                );
                const halves = endpointHalves(
                  ce,
                  fnExpr,
                  {
                    lowerBound: firstLimit.op2,
                    upperBound: firstLimit.op3,
                    lower,
                    upper,
                  },
                  { compiled },
                  shield
                );
                const trigProduct = trigProductParts(ce, fnExpr, shield);

                // ONE sub-stream for both passes: the imaginary pass continues where
                // the real pass stopped. Re-deriving the stream per pass would give
                // both passes the same draws, while `measurementFromParts` combines
                // their errors as independent (see `nIntegrateMultiple`, which
                // shares its stream across levels for the same reason).
                const draw = ce._substream(mixTags(f.hash, firstLimit.hash));

                const nested = {
                  holdsIntegral: fnExpr.has(['Integrate', 'NIntegrate']),
                };
                // Integrate ONE real-valued part of the integrand over the interval.
                const integrateReal = (part: 're' | 'im') =>
                  integrateRealPart(ce, integrand[part], lower, upper, {
                    compiled,
                    uncached: integrand.uncached,
                    // An effect of the integrand must not run a second time at a
                    // point (see `withLogSpaceFallback`).
                    replayed: isTransitivelyPure(fnExpr)
                      ? integrand.replayed
                      : undefined,
                    draw,
                    nested,
                    halves: () => halves(part),
                    trigProduct: () => trigProduct(part),
                  });

                const re = integrateReal('re');
                // A real integrand that diverges on an infinite tail with one sign
                // (`∫₀^∞ x dx`, `∫₀^∞ eˣ dx`) is `+∞` or `−∞`, as on the exact route.
                if (re.infinite !== undefined && !integrand.sawImaginary())
                  return re.infinite > 0
                    ? ce.PositiveInfinity
                    : ce.NegativeInfinity;
                // The quadrature found a divergence, which has no sign. A pole AT
                // a bound (`∫₀¹ t⁻² dt`) gives the sign: the integral diverges with
                // the sign of the integrand next to that bound, inside the
                // interval, as on the exact route (see `endpointPoleVerdict`). Not
                // when the quadrature could not tell a divergence from a
                // convergence (`undecided`): the convergent
                // `∫₀^½ dt/(t·(−ln t)^1.001) = 1000.37` also has a pole at 0 by
                // that test, and it was `+∞`.
                if (re.divergent && re.undecided !== true) {
                  const endpoint = withValueShield(ce, intVarNames, () =>
                    endpointPoleVerdict(
                      withAssignedValues(
                        ce,
                        isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr,
                        [variable]
                      ),
                      variable,
                      lower,
                      upper,
                      ce
                    )
                  );
                  if (endpoint !== undefined)
                    return poleVerdictValue(ce, endpoint);
                }
                // A divergence or an overflow with no sign: the exact route decides
                // it when it can (`exactDivergenceValue`), as compiled code does
                // with the closed form: `∫₀^∞ (x − 1) dx` is `+∞`. The bounds are
                // passed as values, so that they are not evaluated again.
                if (
                  (re.divergent || re.overflow) &&
                  !integrand.sawImaginary()
                ) {
                  const exact = exactDivergenceValue(
                    ce,
                    fnExpr,
                    lowerValue,
                    upperValue
                  );
                  if (exact !== undefined) return exact;
                }
                // A divergence that only the halves of the interval found, and
                // that nothing above confirmed: the result without the halves
                // (`unconfirmed`, see `integrateRealPart`).
                const value = re.unconfirmed ?? re;
                // No sample was a number: nothing was integrated. Stay symbolic
                // (the closed form, when there is one, is then still reachable),
                // unless every sample was the undefined value: the integral is
                // then `NaN` (`sawOnlyUndefinedValues`).
                if (Number.isNaN(value.estimate) && !integrand.sawNumeric())
                  return integrand.sawOnlyUndefinedValues()
                    ? ce.NaN
                    : undefined;
                if (!integrand.sawImaginary())
                  return measurementFromParts(ce, value);
                const im = integrateReal('im');
                return measurementFromParts(ce, value, im.unconfirmed ?? im);
              }

              // A bound can read a symbol that has the name of an integration
              // variable but another binding: the upper bound of `∫₀ᵏ k dk` is the
              // `k` of the enclosing scope, since the bounds of a limit are
              // outside the scope of its variable. The shield below hides the
              // value of every symbol with the name of a variable, so with
              // `k := 2` the bound read no value and the integral was `k²/2`
              // instead of `2`. Such a bound is evaluated here, before the shield.
              // A bound that reads a variable of this integral (the bound `x` of
              // `Integrate(f, Limits(y, 0, x), Limits(x, 0, 1))`) is not. Nor
              // is a bound that reads the variable of an outer limit that
              // names no variable (the bound `x` of `Limits(y, 0, x)` after
              // `Limits(Nothing, 0, 1)` with the integrand `(x, y) ↦ 1`): the
              // scope of `Integrate` does not bind that variable, so the
              // symbol has the binding of the enclosing scope, and its value
              // stays hidden when another symbol of the bound makes it
              // evaluated (`implicitVariablesRead()`).
              const ownBindings =
                expression !== undefined
                  ? boundVariableBindings(expression)
                  : undefined;
              const readsOuterNamesake = (
                b: Expression,
                implicitOuter: ReadonlyArray<string>
              ): boolean =>
                b.symbols.some((name) => intVarNames.includes(name)) &&
                rewriteWithBinders(b, (s, shadowed) => {
                  if (
                    !intVarNames.includes(s.symbol) ||
                    implicitOuter.includes(s.symbol) ||
                    shadowed?.has(s.symbol)
                  )
                    return s;
                  const def = s.valueDefinition;
                  if (
                    def === undefined ||
                    sameBindingDef(def, ownBindings?.get(s.symbol) ?? undefined)
                  )
                    return s;
                  return ce.Nothing;
                }) !== b;
              // A scope that binds no name (a single limit that names no
              // variable) has no `ownBindings`: every symbol of a bound with
              // the name of a variable then has the binding of an enclosing
              // scope.
              const limitsSequence = ops.slice(1).map((l, k) => {
                if (!isFunction(l, 'Limits') || expression === undefined)
                  return l;
                const bounds = l.ops.slice(1).map((b) => {
                  const implicitOuter = implicitVariablesRead(
                    ops[0],
                    ops.slice(1),
                    k,
                    b
                  );
                  return readsOuterNamesake(b, implicitOuter)
                    ? withValueShield(ce, implicitOuter, () => b.evaluate())
                    : b;
                });
                return bounds.every((b, i) => b === l.ops[i + 1])
                  ? l
                  : ce.function('Limits', [l.op1, ...bounds]);
              });

              // Indefinite integral?
              if (limitsSequence.length === 0) {
                return undefined;
              }

              return withValueShield(ce, intVarNames, () => {
                let expr = ops[0];
                const argNames = isFunction(expr)
                  ? expr.ops.slice(1).map((x) => sym(x))
                  : [];

                let isIndefinite = true;
                for (let i = limitsSequence.length - 1; i >= 0; i--) {
                  // An inner integral with a list bound gives a LIST integrand for
                  // the remaining (outer) limits: one integral per element, paired
                  // with the elements of an outer list bound.
                  if (isFunction(expr, 'List')) {
                    const remaining = limitsSequence.slice(0, i + 1);
                    return (
                      integrateListIntegrand(ce, expr, remaining, false) ??
                      ce.function('Integrate', [expr, ...remaining])
                    );
                  }
                  if (!isFunction(limitsSequence[i])) continue;
                  const limitFn = limitsSequence[i] as Expression &
                    import('../global-types.js').FunctionInterface;
                  const [varExpr, lower, upper] = limitFn.ops;
                  let variable = sym(varExpr);

                  // A limit that names no variable reads it from the parameters of
                  // the integrand (`implicitIntegrationVariable`). When the
                  // integrand has no parameter for it, `variable` stays `Nothing`
                  // and the integrand is a constant (see below). The cases that
                  // `implicitIntegrationVariable` declines (`null`) were refused at
                  // the start of the evaluation.
                  if (variable === 'Nothing')
                    variable =
                      implicitIntegrationVariable(ops[0], limitsSequence, i) ??
                      variable;
                  // Default variable name if missing
                  if (!variable && i < argNames.length) variable = argNames[i];
                  if (!variable) variable = 'x';

                  // Consult the opt-in provider before the built-in antiderivative.
                  // Bounded definite reductions follow unusable primitive results.
                  let antideriv: Expression | null = null;
                  let providerEndpoint: Expression | undefined;
                  let pole: ReturnType<typeof interiorPoleVerdict>;
                  // Work on the LIFTED integrand: both paths below unwrap the
                  // `Function`/`Block` scaffolding anyway, and lifting it here
                  // re-binds its symbols to the caller's, so they agree with the
                  // occurrences these paths mint themselves (`liftIntegrand`).
                  // The integrand of an iterated integral written as nested
                  // integrals (`\int\int |x-y|\,dx\,dy` on the parse route) is,
                  // or contains, an unevaluated inner `Integrate`
                  // (`∫_0^1 x ∫_{−1}^{1} |x| dx dx`). Evaluate each inner integral
                  // first, so that the split at the kinks and the antiderivative
                  // below see its closed form (see `evaluateInnerIntegrals`).
                  // The inner integrals are evaluated knowing the range of this
                  // integral and of the enclosing ones (see `enclosingRangesOf`).
                  const isDefinite =
                    sym(lower) !== 'Nothing' && sym(upper) !== 'Nothing';
                  const ranges = [
                    ...outerRanges(limitsSequence.slice(0, i)),
                    ...enclosingRanges(ce),
                  ];
                  const integrand = withEnclosingRanges(
                    ce,
                    isDefinite
                      ? [{ name: variable, lower, upper }, ...ranges]
                      : ranges,
                    () =>
                      evaluateInnerIntegrals(liftIntegrand(expr), [
                        variable,
                        ...intVarNames,
                        ...ranges.map((r) => r.name),
                      ])
                  );
                  // A definite integral whose integrand has `Abs(u)` or `Sign(u)`
                  // with `u` linear in the variable is integrated piece by piece
                  // between the points where `u` changes sign. The whole-interval
                  // antiderivative can have a jump at those points, and the
                  // fundamental theorem of calculus would add the jump to the
                  // result (see `integrateAcrossKinks`).
                  // Over proven-equal bounds (`∫_1^1`, `∫_a^a`) the integral is
                  // zero. This is decided first: the split below declines an empty
                  // interval, and the whole-interval antiderivative can have a
                  // `Sign(u)` term, which leaves the integral unevaluated.
                  if (
                    isDefinite &&
                    (lower.isSame(upper) ||
                      decidedSign(ce.function('Subtract', [upper, lower])) ===
                        0)
                  ) {
                    isIndefinite = false;
                    expr = ce.Zero;
                    continue;
                  }
                  // An infinite constant integrand — typically the value of a
                  // divergent inner integral (`∫₀² ∫₀² (y − 1)⁻² dy dx`) — over an
                  // interval of nonzero length is that infinity, negated for
                  // reversed bounds. The antiderivative `+∞·x` cannot be
                  // differenced at the bounds (`+∞·2 − +∞·0` has no value), so
                  // this is decided before it. A held integrand can be the raw
                  // symbol `PositiveInfinity`: `.canonical` makes it the number.
                  const infinite = isDefinite ? integrand.canonical : undefined;
                  if (isNumber(infinite) && infinite.isInfinity === true) {
                    const orientation = decidedSign(
                      ce.function('Subtract', [upper, lower])
                    );
                    isIndefinite = false;
                    expr =
                      orientation === 1
                        ? infinite
                        : orientation === -1
                          ? infinite.neg()
                          : ce.function('Integrate', [
                              expr,
                              ce.function('Limits', [
                                ce.symbol(variable),
                                lower,
                                upper,
                              ]),
                            ]);
                    continue;
                  }
                  // A limit that names no variable, for an integrand with no
                  // parameter for it: the integrand does not depend on the
                  // variable, and the integral is `integrand·(upper − lower)`.
                  // Without this, the integrand was integrated with respect to the
                  // symbol `Nothing`, and `\int_0^1 2` was `0`. See
                  // `constantIntegral` for the zero, `NaN` and equal-bound cases.
                  if (variable === 'Nothing' && isDefinite) {
                    isIndefinite = false;
                    expr =
                      constantIntegral(
                        ce,
                        integrand,
                        lower,
                        upper,
                        numericApproximation ?? false
                      ) ??
                      ce.function('Integrate', [
                        expr,
                        ce.function('Limits', [ce.Nothing, lower, upper]),
                      ]);
                    continue;
                  }
                  // Read before the antiderivative search: see the arm below that
                  // keeps a definite integral inert when the count changes.
                  const unstableBefore = unstableClosedForms.count;
                  // Expensive exact reductions are fallbacks, not a new default path.
                  // Check the original integrand before accepting a transformed answer.
                  const definiteFallback = (): Expression | undefined => {
                    if (
                      isElementaryIntegrationFunction(
                        integrand,
                        variable,
                        false
                      )
                    )
                      return undefined;
                    // The symmetry reductions of `integrateDefiniteElementary` come
                    // first: they are cheap and give the simplest form. The
                    // composition search after them evaluates a nested integral,
                    // which a registered provider (Rubi) can answer in a form with
                    // complex terms that cancel: with Rubi loaded,
                    // `∫₁²⁰¹¹ √x/(√(2012−x)+√x) dx` was
                    // `1005 − 1006 artanh(√2011/2011) − 503 ln 1005 +
                    // 503 ln(−1005) + 1006 artanh(√2011)`, where the reflection
                    // identity gives `1005`.
                    const candidate =
                      integrateDefiniteElementary(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      logarithmicParameterDifference(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateReciprocalRational(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateComposition(
                        integrand,
                        variable,
                        (body, name, bounds) =>
                          ce
                            .function('Integrate', [
                              body,
                              ce.function('Limits', [
                                ce.symbol(name),
                                ...bounds!,
                              ]),
                            ])
                            .evaluate(),
                        [lower, upper]
                      ) ??
                      integrateBySubstitution(
                        integrand,
                        variable,
                        lower,
                        upper,
                        [
                          generalizedBeta,
                          betaLogMoment,
                          logarithmicParameter,
                          logarithmicSeriesMoment,
                          integratedPowerSeries,
                          telescopingProduct,
                          infiniteTelescopingProduct,
                        ]
                      )?.value ??
                      integrateBetaMoment(integrand, variable, lower, upper) ??
                      integrateTrigPolynomial(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateRationalTrig(integrand, variable, lower, upper)
                        ?.value ??
                      integrateDiscreteMoments(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateDiscreteAlgebra(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateDiscreteReciprocal(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateWeightedDiscrete(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateDefiniteSeries(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integratePolynomialSeries(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateProductDerivative(
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      integrateBoseMoment(integrand, variable, lower, upper);
                    if (candidate === undefined) return undefined;
                    const original = withAssignedValues(ce, integrand, [
                      variable,
                    ]);
                    const verdict =
                      interiorPoleVerdict(
                        original,
                        variable,
                        lower,
                        upper,
                        ce
                      ) ??
                      constantFactorPoleVerdict(
                        ce,
                        original,
                        variable,
                        lower,
                        upper
                      );
                    if (verdict) {
                      if (verdict.sign === 'mixed') return ce.NaN;
                      if (verdict.sign === 'positive')
                        return ce.PositiveInfinity;
                      if (verdict.sign === 'negative')
                        return ce.NegativeInfinity;
                      return undefined;
                    }
                    // Each reduction proves its parameter and interval conditions.
                    // The speculative symbolic-pole scan used for generic primitives
                    // cannot override those proofs: it treats a bound product index
                    // as a free parameter, e.g. k>=1 in (1+x/(k+1))/(1+x/k).
                    return candidate;
                  };
                  if (isDefinite) {
                    // Splitting discontinuities precedes endpoint subtraction: a local
                    // primitive can jump at a kink or a symbolic-exponent zero.
                    const split =
                      (hasLargeIntegrationPower(integrand, variable)
                        ? generalizedBeta(integrand, variable, lower, upper)
                            ?.value
                        : undefined) ??
                      (hasHighDegreeReciprocalDenominator(integrand, variable)
                        ? integrateReciprocalRational(
                            integrand,
                            variable,
                            lower,
                            upper
                          )
                        : undefined) ??
                      integratePiecewise(
                        ce,
                        integrand,
                        variable,
                        lower,
                        upper
                      ) ??
                      (!polygammaDomainKnown(integrand, variable, lower, upper)
                        ? 'inert'
                        : undefined) ??
                      integrateAcrossKinks(
                        ce,
                        integrand,
                        variable,
                        lower,
                        upper,
                        numericApproximation ?? false
                      ) ??
                      integrateAtSymbolicExponentZeros(
                        ce,
                        integrand,
                        variable,
                        lower,
                        upper,
                        numericApproximation ?? false
                      );
                    if (split !== undefined) {
                      isIndefinite = false;
                      expr =
                        split === 'inert'
                          ? (definiteFallback() ??
                            ce.function('Integrate', [
                              expr,
                              ce.function('Limits', [
                                ce.symbol(variable),
                                lower,
                                upper,
                              ]),
                            ]))
                          : split;
                      continue;
                    }
                  }
                  if (ce._integrationProvider) {
                    try {
                      // The provider's rules are the radian ones, as the built-in
                      // antiderivative's are: in another angular unit it runs on
                      // the integrand rewritten to the radian convention
                      // (`withRadianConvention`).
                      const provider = ce._integrationProvider;
                      antideriv = withRadianConvention(
                        integrand,
                        variable,
                        (f) => provider(f, variable)
                      );
                    } catch (e) {
                      // A cancellation (deadline/interrupt) thrown inside the provider
                      // must propagate — swallowing it would turn a timeout into a
                      // silent fall-through to the built-in antiderivative.
                      // The name is checked instead of `instanceof`: a provider from
                      // a plugin bundle (the Rubi integration rules) throws its own
                      // copy of the `CancellationError` class.
                      if (e instanceof Error && e.name === 'CancellationError')
                        throw e;
                      antideriv = null;
                    }
                  }
                  // A closed provider primitive need not have usable endpoint values
                  // (or may contain a variable Sign). Prefer a closed built-in
                  // alternative in that case; it still passes all pole, branch and
                  // endpoint checks below. Do not temporarily unregister the provider:
                  // nested evaluations must retain their engine configuration.
                  if (
                    antideriv &&
                    !antideriv.has('Integrate') &&
                    antideriv.isPure &&
                    isDefinite &&
                    integrand.isPure &&
                    lower.isPure &&
                    upper.isPure
                  ) {
                    const candidate = ce
                      .expr([
                        'EvaluateAt',
                        ['Function', antideriv, { sym: variable }],
                        lower,
                        upper,
                      ])
                      .evaluate({ numericApproximation });
                    providerEndpoint = candidate;
                    const lostExactness =
                      !numericApproximation &&
                      exactExpression(integrand) &&
                      exactExpression(lower) &&
                      exactExpression(upper) &&
                      !exactExpression(candidate);
                    // A provider endpoint difference with an imaginary part, for an
                    // integrand proven real on the interval, is not the value (see
                    // the refusal after the endpoint evaluation below): try the
                    // built-in primitive first, which may give the real value.
                    const nonReal = () =>
                      hasImaginaryPart(candidate) &&
                      provenRealOnInterval(
                        withAssignedValues(ce, integrand, [variable]),
                        variable,
                        lower,
                        upper
                      );
                    if (
                      lostExactness ||
                      hasVariableSign(antideriv, variable) ||
                      !candidate.isValid ||
                      candidate.isNaN === true ||
                      candidate.isInfinity === true ||
                      candidate.has(['EvaluateAt', 'Limit', 'Integrate']) ||
                      nonReal()
                    ) {
                      const alternative = antiderivative(integrand, variable);
                      if (
                        alternative.isValid &&
                        alternative.isNaN !== true &&
                        !alternative.has('Integrate') &&
                        !hasVariableSign(alternative, variable) &&
                        (!lostExactness || exactExpression(alternative))
                      ) {
                        antideriv = alternative;
                        providerEndpoint = undefined;
                      }
                    } else if (hasNonRealTerms(candidate)) {
                      // A real value written with terms that are not real, whose
                      // imaginary parts cancel: with Rubi loaded,
                      // `∫₂^∞ 1/(x²−1) dx` was `iπ/2 + artanh(2)`, which is
                      // `ln(3)/2`. Use the built-in primitive when its value at the
                      // bounds is the same number with real terms only.
                      const alternative = antiderivative(integrand, variable);
                      let value =
                        alternative.isValid &&
                        !alternative.has('Integrate') &&
                        !hasVariableSign(alternative, variable)
                          ? ce
                              .expr([
                                'EvaluateAt',
                                ['Function', alternative, { sym: variable }],
                                lower,
                                upper,
                              ])
                              .evaluate({ numericApproximation })
                          : undefined;
                      // An indeterminate form at an infinite bound (`∞ − ∞`) is
                      // resolved as a limit, as the endpoint evaluation below does.
                      if (value?.isNaN === true)
                        value = improperEndpointValue(
                          alternative,
                          variable,
                          lower,
                          upper,
                          ce,
                          numericApproximation ?? false
                        );
                      if (
                        value !== undefined &&
                        value.isValid &&
                        value.isNaN !== true &&
                        value.isFinite === true &&
                        !value.has(['EvaluateAt', 'Limit', 'Integrate']) &&
                        !hasImaginaryPart(value) &&
                        !hasNonRealTerms(value) &&
                        exactExpression(value) === exactExpression(candidate) &&
                        sameNumericValue(value, candidate)
                      ) {
                        antideriv = alternative;
                        providerEndpoint = value;
                      }
                    }
                  }
                  if (!antideriv || antideriv.has('Integrate'))
                    antideriv = antiderivative(integrand, variable);

                  // An antiderivative with a `Sign(u)` term that jumps at a point
                  // whose position relative to the bounds is not known (the split
                  // of `integrateAcrossKinks` declined) is replaced by one that is
                  // continuous there (see `continuousAcrossSigns`).
                  let continuous: Expression | undefined;
                  if (
                    isDefinite &&
                    !antideriv.has('Integrate') &&
                    hasVariableSign(antideriv, variable)
                  ) {
                    continuous = continuousAcrossSigns(ce, antideriv, variable);
                    if (continuous !== undefined) {
                      antideriv = continuous;
                      providerEndpoint = undefined;
                    }
                  }

                  if (sym(lower) === 'Nothing' && sym(upper) === 'Nothing') {
                    // Indefinite integral: keep the antiderivative, whether it was
                    // resolved (a closed form) or left inert (an `Integrate` node, or
                    // an `Add` such as `5x + Integrate(g, x)` when only some terms
                    // integrate).
                    expr = antideriv;
                  } else if (
                    antideriv.has('Integrate') ||
                    (continuous === undefined &&
                      hasVariableSign(antideriv, variable))
                  ) {
                    // The antiderivative could NOT be fully found — the result is
                    // either an inert `Integrate` (e.g. an unknown integrand, or
                    // `√(1−x²)/(1+x²)`) or an `Add` that still contains one (e.g.
                    // `∫ (g(x) + 5) dx → 5x + Integrate(g, x)`). Keep the definite
                    // integral inert; do NOT wrap it in `EvaluateAt`. Beta-reducing
                    // the integrand at the bounds would capture the integration
                    // variable and silently collapse the integral to a wrong finite
                    // value (∫₋₁¹ √(1−x²)/(1+x²) dx → 0, the `+5` case → 10, etc.).
                    // The `.N()` path (NIntegrate quadrature) still gives the value.
                    // See CORRECTNESS_FINDINGS P0-1.
                    //
                    // The same applies when the antiderivative has a `Sign(u)` term
                    // with `u` depending on the variable that the integral could
                    // not be split at and `continuousAcrossSigns` could not make
                    // continuous (`u` is not linear in the variable). That term
                    // jumps where `u` changes sign, and if that point is between
                    // the bounds, `F(b) − F(a)` includes the jump and is wrong.
                    isIndefinite = false;
                    expr =
                      definiteFallback() ??
                      ce.function('Integrate', [
                        expr,
                        ce.function('Limits', [
                          ce.symbol(variable),
                          lower,
                          upper,
                        ]),
                      ]);
                  } else if (
                    (pole =
                      interiorPoleVerdict(
                        // The bounds are differenced with the values of the
                        // assigned symbols, so the check must see those values
                        // too: with `q := 1`, `∫₀² (y − q)⁻² dy` has its pole at
                        // `y = 1`.
                        withAssignedValues(ce, integrand, [variable]),
                        variable,
                        lower,
                        upper,
                        ce
                      ) ??
                      // A free symbol in a constant factor (`1/(a·t)`): see
                      // `constantFactorPoleVerdict`.
                      constantFactorPoleVerdict(
                        ce,
                        withAssignedValues(ce, integrand, [variable]),
                        variable,
                        lower,
                        upper
                      ))
                  ) {
                    // The integrand is unbounded at a point STRICTLY INSIDE the
                    // bounds, so the fundamental theorem of calculus does not apply
                    // and the integral diverges. Differencing the antiderivative
                    // anyway would report a finite value for a divergent integral
                    // (∫₋₁¹ dt/t → 0, ∫₋₁¹ dt/t² → −2). When the integrand keeps one
                    // sign on both sides of every pole the integral diverges to that
                    // infinity (∫₋₁¹ dt/t² → +∞, as ∫₀¹ dt/t → +∞ already does).
                    // When it changes sign (`mixed`) the integral has no value, not
                    // even an infinite one: `NaN`. When the direction of the
                    // divergence is not established (`unknown`) the integral stays
                    // inert, as the "antiderivative not fully found" arm above
                    // does. `interiorPoleVerdict` only answers for a proven pole,
                    // so a correct closed form is never lost this way.
                    isIndefinite = false;
                    expr =
                      pole.sign === 'positive'
                        ? ce.PositiveInfinity
                        : pole.sign === 'negative'
                          ? ce.NegativeInfinity
                          : pole.sign === 'mixed'
                            ? ce.NaN
                            : ce.function('Integrate', [
                                expr,
                                ce.function('Limits', [
                                  ce.symbol(variable),
                                  lower,
                                  upper,
                                ]),
                              ]);
                  } else if (
                    symbolicPoleMayBeInside(
                      withAssignedValues(ce, integrand, [variable]),
                      variable,
                      lower,
                      upper,
                      ce,
                      ranges
                    )
                  ) {
                    // The integrand may have a pole between the bounds, at a point
                    // whose position depends on a symbol with no value: `(y − a)⁻²`
                    // over `[0, 4]` has its pole inside for `0 ≤ a ≤ 4`, where the
                    // integral is `+∞`, but the antiderivative difference
                    // `−1/a − 1/(4 − a)` is finite. The integral stays
                    // unevaluated, unless the declared type of the symbol or an
                    // assumption proves the pole outside the bounds (`a > 4`). The
                    // integration variable of an enclosing integral is examined
                    // over its range: the inner integral of
                    // `∫₀¹⁰ ∫₃⁴ (y − x)⁻² dx dy` stays unevaluated (the pole `x = y`
                    // is in `[3, 4]` for some `y`), so the outer one does too, while
                    // `∫₅¹⁰ ∫₃⁴ (y − x)⁻² dx dy` is evaluated.
                    isIndefinite = false;
                    expr = ce.function('Integrate', [
                      expr,
                      ce.function('Limits', [
                        ce.symbol(variable),
                        lower,
                        upper,
                      ]),
                    ]);
                  } else if (
                    unstableClosedForms.count !== unstableBefore &&
                    ![lower, upper].every(
                      (bound) =>
                        (isNumber(bound) && bound.isSame(0)) ||
                        bound.isInfinity === true
                    )
                  ) {
                    // The closed form of a polynomial of degree above 8 times exp,
                    // sin or cos (`unstableClosedForms`) is exact, but its terms at
                    // a bound other than 0 or ±∞ reach about `n!/|a|ⁿ⁺¹` and cancel
                    // under `.N()`: `∫₀²⁰ x¹⁰⁰·e⁻ˣ dx` gave 0 for about 6.43e120
                    // (CE-1311). Keep the integral inert, as before the closed form
                    // existed; `.N()` takes the quadrature. The count also changes
                    // when a closed form is computed and then not kept (a provider
                    // alternative, an attempt inside `antiderivative()`): the
                    // integral is then inert too, which gives no wrong value. The
                    // pole arms above come first: they do not use the closed form.
                    isIndefinite = false;
                    expr = ce.function('Integrate', [
                      expr,
                      ce.function('Limits', [
                        ce.symbol(variable),
                        lower,
                        upper,
                      ]),
                    ]);
                  } else {
                    // The antiderivative was found in closed form. Apply the bounds
                    // via `EvaluateAt`, which also supports symbolic bounds
                    // (∫₀^a x dx → a²/2; see commit 9b818ec8).
                    isIndefinite = false;
                    const F = ce.expr([
                      'Function',
                      antideriv,
                      { sym: variable },
                    ]);
                    const at = ce.expr(['EvaluateAt', F, lower, upper]);
                    // Resolve any parameter-dependent endpoint indeterminate left by
                    // FTC at a limit-point bound (0, ±∞): emit a convergence-guarded
                    // restriction, or keep the integral inert (fail closed) rather than leak
                    // an indeterminate form (`0^…`, `∞^…`).
                    let raw =
                      providerEndpoint ?? at.evaluate({ numericApproximation });
                    // An antiderivative with no value at a bound can evaluate to
                    // an error rather than `NaN` (`cos(1/t)` at `0` is `cos(~∞)`,
                    // an incompatible-type error): it is no value either, and is
                    // read as `NaN` so that the integral stays unevaluated below
                    // instead of returning the error.
                    if (!raw.isValid) raw = ce.NaN;
                    // FTC at an infinite bound can leave a `poly(var)·e^{−c·var}`-type
                    // `∞·0` product that naive substitution collapses to NaN, and so
                    // can a finite bound (`t·ln t − t` at `0`). Re-resolve each such
                    // endpoint as a genuine limit of the antiderivative (see
                    // `improperEndpointValue`).
                    let viaLimit: Expression | undefined;
                    if (raw.isNaN === true) {
                      viaLimit = improperEndpointValue(
                        antideriv,
                        variable,
                        lower,
                        upper,
                        ce,
                        numericApproximation ?? false
                      );
                      if (viaLimit !== undefined) raw = viaLimit;
                    }
                    // A pole AT a finite bound: the antiderivative is not finite
                    // there (`−1/t` at `0` gives `~∞`), so the difference has no
                    // sign. The integral is the one-sided limit from inside the
                    // interval, which diverges with the sign of the integrand next
                    // to the bound (`∫₀¹ t⁻² dt` is `+∞`). Poles at both bounds with
                    // different signs give an integral with no value, `NaN`, as
                    // for an interior pole that changes sign. The check runs only when the antiderivative difference is not finite:
                    // it alone cannot tell an integrable singularity of order
                    // close to 1 (`t^(−0.95)`) from a pole (see
                    // `endpointPoleVerdict`).
                    let noValue: Expression | undefined;
                    if (raw.isNaN === true || raw.isInfinity === true) {
                      const integrandValue = withAssignedValues(ce, integrand, [
                        variable,
                      ]);
                      const endpoint =
                        endpointPoleVerdict(
                          integrandValue,
                          variable,
                          lower,
                          upper,
                          ce
                        ) ??
                        halfLinePoleVerdict(
                          ce,
                          integrandValue,
                          antideriv,
                          variable,
                          lower,
                          upper
                        );
                      if (endpoint?.sign === 'mixed') noValue = ce.NaN;
                      else if (endpoint !== undefined)
                        raw = poleVerdictValue(ce, endpoint);
                      // A complex infinity (`~∞`) is not the value of the integral
                      // of a real integrand over a real interval: that integral is
                      // a real number, `+∞`, `−∞`, or has no value. Without a
                      // verdict, the integral stays unevaluated (`NaN` makes it
                      // inert below).
                      else if (
                        raw.isSame(ce.ComplexInfinity) &&
                        isRealOnInterval(
                          integrandValue,
                          variable,
                          lower,
                          upper,
                          ce
                        )
                      )
                        raw = ce.NaN;
                    }
                    // The integral of an integrand that is real on a real interval
                    // is real. An antiderivative that is singular, or crosses a
                    // branch cut, inside the interval can give a difference of
                    // endpoint values with an imaginary part. With Rubi loaded,
                    // `∫₁²⁰¹¹ √x/(√(2012−x)+√x) dx` gave
                    // `1005 − 503 ln(−1005) + 503 ln(1005)`, which is
                    // `1005 − 1580.2i`: the primitive's `ln(x − 1006)` and `artanh`
                    // terms are singular at `x = 1006`. Such a value is refused, as
                    // `NaN`: a bounded definite reduction (`definiteFallback`) can
                    // still give the value, and otherwise the integral stays
                    // unevaluated. A value is refused only when the integrand is
                    // proven real on the interval (`provenRealOnInterval`), so a
                    // correct complex value (`∫₋₁³ √x dx`) is kept.
                    if (
                      noValue === undefined &&
                      raw.isNaN !== true &&
                      hasImaginaryPart(raw) &&
                      provenRealOnInterval(
                        withAssignedValues(ce, integrand, [variable]),
                        variable,
                        lower,
                        upper
                      )
                    )
                      raw = ce.NaN;
                    // A NaN result is an unresolved indeterminate, not a leak-free
                    // value — fail closed (inert) rather than leak the NaN.
                    let resolved =
                      raw.isNaN === true ? null : resolveEndpointLeaks(raw, ce);
                    // A resolved leak can leave an `∞·0` product, which evaluates
                    // to `NaN`: `−∞·e^{(−∞)·s}/s` for `∫₀^∞ t·e^{−st} dt`. The
                    // limit of a polynomial times an exponential is then taken
                    // term by term (`polyExpEndpointValue`).
                    let resolvedValue =
                      resolved === null || isSymbol(resolved.guard, 'True')
                        ? undefined
                        : resolved.value.evaluate({ numericApproximation });
                    if (
                      noValue === undefined &&
                      (resolved === null || resolvedValue?.isNaN === true)
                    ) {
                      const viaTerms = polyExpEndpointValue(
                        antideriv,
                        variable,
                        lower,
                        upper,
                        ce,
                        numericApproximation ?? false
                      );
                      if (viaTerms !== undefined) {
                        resolved = viaTerms;
                        raw = viaTerms.value;
                        resolvedValue = viaTerms.value;
                      } else if (resolvedValue?.isNaN === true) {
                        // Still `NaN`: no value, as an unresolvable leak is. The
                        // bounded definite reduction can still give the value.
                        resolved = null;
                        resolvedValue = undefined;
                      }
                    }
                    const lostExactness =
                      !numericApproximation &&
                      exactExpression(integrand) &&
                      exactExpression(lower) &&
                      exactExpression(upper) &&
                      !exactExpression(raw);
                    const fallback =
                      noValue === undefined &&
                      (resolved === null ||
                        raw.has(['Integrate', 'Limit', 'EvaluateAt']) ||
                        lostExactness)
                        ? definiteFallback()
                        : undefined;
                    if (noValue !== undefined) expr = noValue;
                    else if (fallback !== undefined) expr = fallback;
                    else if (
                      resolved !== null &&
                      isSymbol(resolved.guard, 'True')
                    ) {
                      // Leak-free: keep the original evaluation path's RESULT. `raw`
                      // IS `at.evaluate({numericApproximation})`, so returning it is
                      // value-identical to re-evaluating `at` — but skips a second
                      // full FTC endpoint pass (measured ~35–40% of the whole
                      // definite-Gaussian evaluation; the tail's `expr.evaluate()`
                      // on an already-evaluated value is an idempotent cheap walk).
                      // When a limit re-resolved an improper endpoint, `raw` holds
                      // that limit value already (and `at` itself would still
                      // collapse to NaN), so `raw` covers both cases.
                      //
                      // A closed form from the power rule with a symbolic exponent
                      // is the value only when the exponent is not `−1`
                      // (`∫₁² t^(−n) dt` is `ln 2` at `n = 1`): the condition is
                      // carried as a guard (see `powerRuleParameterGuard`). When
                      // the exponent IS `−1` (an assumption `n = 1`), the closed
                      // form is not the value and the integral stays unevaluated.
                      const parameterGuard = powerRuleParameterGuard(
                        ce,
                        integrand,
                        variable
                      );
                      expr =
                        parameterGuard === undefined
                          ? raw
                          : (conditionalValue(ce, raw, parameterGuard) ??
                            ce.function('Integrate', [
                              expr,
                              ce.function('Limits', [
                                ce.symbol(variable),
                                lower,
                                upper,
                              ]),
                            ]));
                    } else {
                      // The resolved value is `raw` with each leak replaced by its
                      // limit, which can leave like terms uncollected
                      // (`½√(π/a) + ½√(π/a)` for `∫_{−∞}^{∞} e^{−az²} dz`): evaluate
                      // it once more before it is wrapped.
                      const guarded =
                        resolved === null
                          ? null
                          : conditionalValue(
                              ce,
                              resolvedValue ??
                                resolved.value.evaluate({
                                  numericApproximation,
                                }),
                              resolved.guard
                            );
                      // A value with no condition left: the convergence condition
                      // `1 - p < 0` holds, and `-1/(1 - p)` is `1/(p - 1)`.
                      expr =
                        guarded !== null
                          ? withoutNegativeNumerator(guarded)
                          : ce.function('Integrate', [
                              expr,
                              ce.function('Limits', [
                                ce.symbol(variable),
                                lower,
                                upper,
                              ]),
                            ]);
                    }
                  }
                }
                if (expr.operator !== 'Integrate') {
                  // For indefinite integrals with symbolic transcendental constants
                  // (like ln(2)), don't call evaluate/simplify as it would convert
                  // them to numeric values. Otherwise, simplify for cleaner output.
                  if (isIndefinite) {
                    if (hasSymbolicTranscendental(expr)) return expr;
                    return simplifyIndefiniteResult(ce, expr);
                  }
                  return expr.evaluate({ numericApproximation });
                }
                return expr;
              });
            }
          ),
        prepareIntegralInputs
      ),
    },

    NIntegrate: {
      description: 'Numerical approximation of a definite integral.',
      // Its Monte-Carlo fallback samples through a derived sub-stream, so it
      // READS the ambient `WithRandomSeed` frame while consuming none of its
      // indices. Not `drawsRandom` (that would shift every sibling draw), but
      // the pending gate must still keep the frame around an estimate that
      // could not finish — otherwise deferring it converts a seeded estimate
      // to a live one. See `docs/RANDOMNESS-MODEL.md` §6.
      readsRandomFrame: true,
      lazy: true,
      signature: '(function, lower:number, upper:number) -> number',
      examples: ['NIntegrate(Exp(-x^2), 0, 1)'],
      parameters: [
        {
          description:
            'The integrand: an expression in one variable, a function literal or the name of a function.',
          sample: 'x => x^2',
        },
        {
          description:
            'The lower bound, possibly `-Infinity`; a lower bound above the upper bound gives the negated integral.',
          sample: '0',
        },
        {
          description: 'The upper bound, possibly `Infinity`.',
          sample: '1',
        },
      ],
      canonical: (ops, { engine }) => {
        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        const returnError = canonicalWithEscapingReturn(
          engine,
          'NIntegrate',
          ops
        );
        if (returnError) return returnError;
        const [body, lower, upper] = ops;
        // The variable is not written: it is chosen as for the implicit form
        // of `Limit`, from the symbols of the body with or without a value.
        const fn = canonicalNumericalOperand(engine, body, ops.slice(1));
        if (!fn) return null;
        // The two bounds are numbers. A `Tuple` of bounds
        // (`NIntegrate(f, (0, 2))`) or a missing bound is an error operand,
        // not an expression that stays unevaluated. A multiple integral is
        // written `Integrate(f, Limits(x, …), Limits(y, …)).N()`.
        return engine._fn('NIntegrate', [
          fn,
          checkOperandType(engine, lower, 'number'),
          checkOperandType(engine, upper, 'number'),
        ]);
      },
      evaluate: numericalEvaluation('NIntegrate', ([input, a, b], options) => {
        const { engine, expression } = options;
        // A call whose head was declared as a data symbol after the call was
        // boxed: the integral is the `expected-function` error that the same
        // expression boxed after the declaration gives, not `NaN`
        // (`dataSymbolCallError()`).
        const refused = dataSymbolCallError(engine, expression);
        if (refused !== undefined) return refused;

        // A name that the function computes is not known to be its variable
        // (`holdsComputedName()`).
        if (holdsComputedName(input)) return undefined;
        const f = numericalCallback(engine, input, 'NIntegrate');
        if (!f) return undefined;

        // Uses compiled JS functions (machine arithmetic). The bounds are
        // evaluated once: their values are passed on to the exact route below
        // (`exactDivergenceValue`), so that a bound with an effect
        // (`Random()`) is not evaluated again.
        const [aValue, bValue] = [a.N(), b.N()];
        const [lower, upper] = [aValue.re, bValue.re];
        if (isNaN(lower) || isNaN(upper)) return undefined;

        // A pole strictly inside the bounds: the integral diverges, and the
        // error estimate of the quadrature below cannot see a singularity
        // that falls between its sample points, so the quadrature would
        // report a finite value. `Integrate(…).N()` makes the same check,
        // also before it compiles the integrand.
        const pole = nIntegratePoleVerdict(engine, f, lower, upper);
        if (pole !== undefined) return poleVerdictValue(engine, pole);

        // A function given by its name (`Sin`) is wrapped in a one-parameter
        // `Function` literal (`functionLiteralOfName`).
        const fn = functionLiteralOfName(engine, f) ?? f;
        // The integrand may be complex-valued: integrate its real part, and
        // its imaginary part too when a sample carried one (see
        // `numericIntegrandParts` and the `Integrate` numeric path).
        const shield = <T>(run: () => T): T => run();
        const { integrand, compiled } = integrandPartsOf(engine, fn, shield);
        const halves = endpointHalves(
          engine,
          fn,
          { lowerBound: a, upperBound: b, lower, upper },
          { compiled },
          shield
        );
        const trigProduct = trigProductParts(engine, fn, shield);
        // One stream for both passes (see the `Integrate` numeric path).
        const draw = engine._substream(mixTags(f.hash, a.hash, b.hash));

        // The same methods, in the same order, as `Integrate(…).N()`: the
        // oscillatory quadrature on a semi-infinite interval, then adaptive
        // Gauss–Kronrod, `NaN` for a divergent integral, and Monte Carlo only
        // when the quadrature does not converge. The result is a plain number:
        // the error estimate is dropped.
        const nested = { holdsIntegral: fn.has(['Integrate', 'NIntegrate']) };
        const integrate = (part: 're' | 'im') =>
          integrateRealPart(engine, integrand[part], lower, upper, {
            compiled,
            uncached: integrand.uncached,
            // The result of `NIntegrate` has no error, but an enclosing
            // quadrature collects the error of this one when this integral
            // is in its integrand.
            replayed: isTransitivelyPure(fn) ? integrand.replayed : undefined,
            draw,
            nested,
            halves: () => halves(part),
            trigProduct: () => trigProduct(part),
          });

        const re = integrate('re');
        // A real integrand that diverges on an infinite tail with one sign
        // is `+∞` or `−∞` (see the `Integrate` numeric path).
        if (re.infinite !== undefined && !integrand.sawImaginary())
          return re.infinite > 0
            ? engine.PositiveInfinity
            : engine.NegativeInfinity;
        // A divergence found by the quadrature, with a pole AT a bound: the
        // sign of the integrand next to that bound gives the sign of the
        // divergence (see the `Integrate` numeric path). Not when the
        // quadrature could not tell a divergence from a convergence
        // (`undecided`).
        if (re.divergent && re.undecided !== true) {
          const endpoint = nIntegratePoleVerdict(
            engine,
            f,
            lower,
            upper,
            endpointPoleVerdict
          );
          if (endpoint !== undefined) return poleVerdictValue(engine, endpoint);
        }
        // A divergence or an overflow with no sign: the exact route decides
        // it when it can (see the `Integrate` numeric path).
        if ((re.divergent || re.overflow) && !integrand.sawImaginary()) {
          const exact = exactDivergenceValue(engine, fn, aValue, bValue);
          if (exact !== undefined) return exact;
        }
        // A divergence that only the halves of the interval found, and that
        // nothing above confirmed: the result without the halves (see the
        // `Integrate` numeric path).
        const value = re.unconfirmed ?? re;
        // A numeric estimate is a float, even when its value is an integer
        // (`NIntegrate(1, 0, 2)` is `2.0`). `+ 0` turns a -0 into 0.
        if (!integrand.sawImaginary())
          return engine.number(engine._inexactNumericValue(value.estimate + 0));
        const im = integrate('im');
        return engine.number(
          engine._inexactNumericValue({
            re: value.estimate + 0,
            im: (im.unconfirmed ?? im).estimate + 0,
          })
        );
      }),
    },

    DSolve: {
      description:
        'Solve a differential equation symbolically. The independent variable stays symbolic even if it has an assigned value.',
      examples: [
        'DSolve([D(y(x), x) == y(x), y(0) == 2], y, x)',
        'DSolve(D(y(x), x, x) == -y(x), y, x)',
      ],
      lazy: true,
      signature:
        '(equation: expression, dependent: symbol, variable: symbol) -> expression',
      parameters: {
        equation: {
          description:
            'The differential equation, or a list of the equation and its initial conditions; without initial conditions the solution has arbitrary constants.',
          sample: '[D(y(x), x) == y(x), y(0) == 2]',
        },
        dependent: {
          description: 'The unknown function, or a list of them for a system.',
          sample: 'y',
        },
        variable: { description: 'The independent variable.', sample: 'x' },
      },
      canonical: (ops, { engine }) => {
        if (ops.length === 0)
          return engine._fn('DSolve', [
            engine.error('missing'),
            engine.error('missing'),
            engine.error('missing'),
          ]);
        if (ops.length === 1)
          return engine._fn('DSolve', [
            ops[0],
            engine.error('missing'),
            engine.error('missing'),
          ]);
        const dependent = symbolOrListArg(engine, ops[1]);
        const equation = repairDependentApplications(
          ops[0],
          dependentSymbolNames(dependent)
        );
        if (ops.length === 2)
          return engine._fn('DSolve', [
            equation,
            dependent,
            engine.error('missing'),
          ]);

        return engine._fn('DSolve', [
          equation,
          dependent,
          symbolArg(engine, ops[2]),
        ]);
      },
      evaluate: ([equation, dependent, independent]) =>
        dSolve(
          withDecidedJuxtapositions(equation, [dependent, independent]),
          dependent,
          independent
        ),
    },

    RSolve: {
      description: 'Symbolic recurrence equation solver.',
      examples: [
        'RSolve([a(n + 1) == 2 * a(n), a(0) == 3], a, n)',
        'RSolve(a(n + 2) == a(n + 1) + a(n), a, n)',
      ],
      lazy: true,
      signature:
        '(equation: expression, dependent: symbol, index: symbol) -> expression',
      parameters: {
        equation: {
          description:
            'The recurrence, or a list of the recurrence and its initial values; without initial values the solution has arbitrary constants.',
          sample: '[a(n + 1) == 2 * a(n), a(0) == 3]',
        },
        dependent: { description: 'The unknown sequence.', sample: 'a' },
        index: { description: 'The index of the sequence.', sample: 'n' },
      },
      canonical: (ops, { engine }) => {
        if (ops.length === 0)
          return engine._fn('RSolve', [
            engine.error('missing'),
            engine.error('missing'),
            engine.error('missing'),
          ]);
        if (ops.length === 1)
          return engine._fn('RSolve', [
            ops[0],
            engine.error('missing'),
            engine.error('missing'),
          ]);
        if (ops.length === 2)
          return engine._fn('RSolve', [
            ops[0],
            symbolArg(engine, ops[1]),
            engine.error('missing'),
          ]);

        return engine._fn('RSolve', [
          ops[0],
          symbolArg(engine, ops[1]),
          symbolArg(engine, ops[2]),
        ]);
      },
      evaluate: ([equation, dependent, index]) =>
        rSolve(equation, dependent, index),
    },

    NDSolve: {
      description: 'Numerical differential equation solver.',
      examples: ['NDSolve(D(y(x), x) == y(x), y, (x, 0, 1), 1, 4)'],
      lazy: true,
      signature:
        '(equation: expression, dependent: symbol, limits:(tuple|symbol), initial: number, steps: number?) -> list',
      parameters: {
        equation: {
          description:
            'The differential equation, or a list of first-order equations for a system.',
          sample: 'D(y(x), x) == y(x)',
        },
        dependent: {
          description: 'The unknown function, or a list of them for a system.',
          sample: 'y',
        },
        limits: {
          description:
            'The independent variable and the interval of integration, as `(x, start, end)`; `end` may be below `start`.',
          sample: '(x, 0, 1)',
        },
        initial: {
          description:
            'The value of the solution at the start of the interval, or a list of values for a system.',
          sample: '1',
        },
        steps: {
          description:
            'The number of intervals between the sample points of the result, a positive integer; by default, 100.',
          sample: '4',
        },
      },
      canonical: (ops, { engine }) => {
        const missing = engine.error('missing');
        const limits =
          ops[2] && isFunction(ops[2])
            ? canonicalLimits(ops[2].ops, { engine })
            : canonicalLimits(ops[2] ? [ops[2]] : [], { engine });

        const dependent = symbolOrListArg(engine, ops[1]);
        const equation = ops[0]
          ? repairDependentApplications(ops[0], dependentSymbolNames(dependent))
          : missing;

        return engine._fn('NDSolve', [
          equation,
          dependent,
          limits ?? missing,
          ops[3]?.canonical ?? missing,
          ...(ops[4] ? [ops[4].canonical] : []),
        ]);
      },
      evaluate: ([equation, dependent, limits, initialValue, steps]) =>
        nDSolve(equation, dependent, limits, initialValue, steps),
    },

    NDSolveFunction: {
      description:
        'Numerically solve an ordinary differential equation and return ' +
        'the solution as an applicable function (a `Function` literal ' +
        'wrapping an `InterpolatingFunction`), usable at any point of the ' +
        'integration interval. Same arguments as `NDSolve`, without the ' +
        'sample count.',
      lazy: true,
      // The ODE's independent variable is this operator's BOUND variable, and
      // it is carried by the `Limits` operand (operand 2) — a position the
      // evaluate path used to read out by hand, leaving the variable bound
      // wherever the caller happened to have it.
      operands: operandRolesFrom([RAW_ROLE, RAW_ROLE, CLAUSE_ROLE], RAW_ROLE),
      signature:
        '(equation: expression, dependent: symbol, limits:(tuple|symbol), initial: number) -> function',
      examples: [
        'Apply(NDSolveFunction(D(y(x), x) == y(x), y, (x, 0, 1), 1), 0.5)',
      ],
      parameters: {
        equation: {
          description: 'The differential equation.',
          sample: 'D(y(x), x) == y(x)',
        },
        dependent: { description: 'The unknown function.', sample: 'y' },
        limits: {
          description:
            'The independent variable and the interval of integration, as `(x, start, end)`.',
          sample: '(x, 0, 1)',
        },
        initial: {
          description:
            'The value of the solution at the start of the interval.',
          sample: '1',
        },
      },
      canonical: (ops, { engine }) => {
        const missing = engine.error('missing');
        const limits =
          ops[2] && isFunction(ops[2])
            ? canonicalLimits(ops[2].ops, { engine })
            : canonicalLimits(ops[2] ? [ops[2]] : [], { engine });

        const dependent = symbolOrListArg(engine, ops[1]);
        const equation = ops[0]
          ? repairDependentApplications(ops[0], dependentSymbolNames(dependent))
          : missing;

        return engine._fn('NDSolveFunction', [
          equation,
          dependent,
          limits ?? missing,
          ops[3]?.canonical ?? missing,
        ]);
      },
      evaluate: ([equation, dependent, limits, initialValue]) =>
        nDSolveFunction(equation, dependent, limits, initialValue),
    },

    InterpolatingFunction: {
      description:
        'Piecewise-quartic dense-output interpolant of a numeric ODE ' +
        'solution (produced by `NDSolveFunction`). The first operand is the ' +
        'per-step coefficient table; applied to a number, it evaluates the ' +
        'solution there (clamping to the covered interval outside it). ' +
        'Stays symbolic for a non-numeric argument.',
      lazy: true,
      signature: '(list<any>, number?) -> number',
      examples: ['InterpolatingFunction([[0, 1, 1, 2, 0, 0, 0]], 0.5)'],
      parameters: [
        {
          description:
            'The coefficient table, one row `[x0, h, r1, r2, r3, r4, r5]` per step: its start, its width and the five coefficients of its interpolant.',
          sample: '[[0, 1, 1, 2, 0, 0, 0]]',
        },
        {
          description:
            'The point where the solution is evaluated; a point outside the covered interval is clamped to it.',
          sample: '0.5',
        },
      ],
      evaluate: ([data, x], { engine }) => {
        if (x === undefined) return undefined;
        const xv = x.N().re;
        if (!Number.isFinite(xv)) return undefined;
        const rows = interpolatingFunctionRows(data);
        if (!rows) return undefined;
        const value = evalDenseRows(rows, xv);
        // An interpolated value is a float, even when it is an integer
        return Number.isFinite(value)
          ? engine.number(engine._inexactNumericValue(value + 0))
          : undefined;
      },
    },

    // This is used to represent the indexing set/limits (i.e.
    // an index, lower and upper bounds) of a function
    // (not to be confused with Limit, which calculates the limit of a
    // function at a point)
    // It is a convenient function that prevents the first argument (the index)
    // from being canonicalized.
    // The optional fourth operand is the step of a big operator's index, as
    // in the Wolfram iterator `{i, imin, imax, di}`.
    Limits: {
      description: 'Limits of a function',
      complexity: 5000,

      lazy: true,
      signature:
        '(index:symbol, lower:value, upper:value, step:value?) -> tuple',
      canonical: (ops, { engine }) => canonicalLimits(ops, { engine }) ?? null,
    },
  },

  {
    // Limits
    Limit: {
      description: [
        'Limit of a function.',
        'Limit(f, x, a) is the limit of f as x approaches a.',
        'Limit(f, a) does not write the variable: it is the first, in sorted',
        'order (an uppercase letter before a lowercase one), of the symbols',
        'that the expression f reads from outside: not a constant, a library',
        'name, a function, or a symbol bound inside f such as the index of a',
        'Sum. A symbol with an assigned value is a candidate too, so an',
        'assignment does not change the variable. A function name such as',
        'Sin still denotes its function. A single name supplies its value.',
        'Use Evaluate to insert a value or ReleaseHold to splice a held formula.',
        'When the limit has no closed form in these names, and each of them',
        'that has a value has a number as its value, the limit is computed',
        'with these values.',
        'The point and direction are values in the enclosing scope.',
        'The variable is bound: it never takes the value assigned to a',
        'symbol of the same name.',
        'The limit does not use the value 1 of 0^0: in a limit, 0^0 is an',
        'indeterminate form. The limit of x^x as x approaches 0 from above',
        'is 1, and the limit of 0^x is 0. A limit that does not exist is NaN',
        'under N().',
      ],
      examples: [
        'Limit(Sqrt(x), 3)',
        'Limit(Sin(x)/x, x, 0)',
        'Limit(1/x, 0, -1)',
      ],
      complexity: 5000,

      lazy: true,
      signature: '(function, point:number, direction:number?) -> number',
      // By position: in the form `Limit(f, x, a)` the slot `point` holds the
      // variable and the slot `direction` the point.
      parameters: [
        {
          description:
            'The expression, function literal or function name whose limit is taken.',
          sample: 'x => sin(x) / x',
        },
        {
          description:
            'The point that the variable approaches, possibly `Infinity` or `-Infinity`; in the form `Limit(f, x, a)`, the variable.',
          sample: '0',
        },
        {
          description:
            '1 for the limit from above, -1 for the limit from below; by default, the two-sided limit, which stays unevaluated when the one-sided limits differ (its numeric value is `NaN`); in the form `Limit(f, x, a)`, the point, and the direction is a fourth argument.',
          sample: '1',
        },
      ],
      canonical: (ops, { engine }) => {
        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        const returnError = canonicalWithEscapingReturn(engine, 'Limit', ops);
        if (returnError) return returnError;

        // Rule-arrow form `Limit(expr, x -> x0)`: the second operand is a held
        // (raw) `To(var, point)`. Rewrite to the Wolfram-style form
        // `Limit(expr, var, point[, direction])` handled below. A `^+`/`^-`
        // direction marker on the point parses as `PseudoInverse(point)` /
        // `Superminus(point)` (generic superscript postfix); in the
        // limit-point position those shapes are direction markers, matching
        // the `\lim_{x \to 0^+}` parser: unwrap them to the direction operand
        // (1 = from above, -1 = from below).
        if (
          ops.length === 2 &&
          isFunction(ops[1], 'To') &&
          isSymbol(ops[1].op1)
        ) {
          let point = ops[1].op2;
          let direction: Expression | undefined = undefined;
          if (isFunction(point, 'PseudoInverse') && point.nops === 1) {
            direction = engine.number(1);
            point = point.op1;
          } else if (isFunction(point, 'Superminus') && point.nops === 1) {
            direction = engine.number(-1);
            point = point.op1;
          }
          ops = direction
            ? [ops[0], ops[1].op1, point, direction]
            : [ops[0], ops[1].op1, point];
        }
        const [f, x, dir] = ops;
        // Wolfram-style form `Limit(expr, var, point[, direction])`: when the
        // middle operand is a symbol, bind it explicitly as the expansion
        // variable and treat the third operand as the point. This
        // canonicalizes to the same internal representation as the 2-arg form
        // `Limit(expr, point)` (which infers the variable). A first operand
        // that is already a `Function` literal is NOT this form: its variable
        // is bound in the literal, so a symbol in second position is a
        // (symbolic) limit point — e.g. `Limit(Function(1/(x-a), x), a, 1)`
        // from `\lim_{x \to a^+}` — not the expansion variable.
        if (
          (ops.length === 3 || ops.length === 4) &&
          f &&
          isSymbol(x) &&
          !isFunction(f, 'Function')
        ) {
          // The explicit variable can be absent from a literal formula.
          // A bare symbol that names a function (`Limit(Sin, a, 1)`) keeps
          // the implicit form: its variable is the parameter of the function,
          // so the symbol in second position is the point. A symbol that
          // contains the variable (`Limit(x, x, 0)`) is this form. An
          // operand that cannot be a number (`Limit("s", x, 1)`) keeps the
          // implicit form too, whose signature check refuses it. A constant
          // (`Pi`, `ExponentialE`) is never a variable: `Limit(1/x, Pi, 1)`
          // is the limit at the point π from above.
          const body = f.canonical;
          const type = body.type;
          if (
            !x.canonical.isConstant &&
            (body.has(x.symbol) ||
              (!limitOperandNamesFunction(engine, body) &&
                (type.isUnknown ||
                  type.matches('number') ||
                  engine.type('number').matches(type))))
          ) {
            const fn = canonicalFunctionLiteralArguments(engine, [f, x], {
              liftedBody: true,
            });
            if (!fn) return null;
            // The variable of the limit takes one number at a time, as the
            // integration variable of `Integrate` does.
            recordScalarBinderParameters(fn, f);
            return engine._fn('Limit', [
              fn,
              ops[2].canonical,
              ...(ops.length === 4 ? [ops[3].canonical] : []),
            ]);
          }
        }
        const fn = canonicalImplicitLimitFunction(engine, f, true);
        if (!fn || !x) return null;
        recordScalarBinderParameters(fn, f);
        if (dir === undefined) return engine._fn('Limit', [fn, x.canonical]);
        return engine._fn('Limit', [fn, x.canonical, dir.canonical]);
      },
      ...calculusEvaluation(
        (ops, { engine, expression, numericApproximation }) => {
          const [operand, x, dir] = ops;
          if (!operand || !x) return undefined;
          // A call whose head was declared as a data symbol after the call was
          // boxed: the limit is the `expected-function` error that the same
          // expression boxed after the declaration gives, not `NaN`
          // (`dataSymbolCallError()`).
          const refused = dataSymbolCallError(engine, expression);
          if (refused !== undefined) return refused;

          const formula = isFunction(operand, 'Function')
            ? operand.op1
            : operand;
          // The arrow accounts for local assignments discharged by a block.
          // Inspecting the body alone would reject a pure local computation.
          if (
            !isPureComputedEffects(latentEffectsOf(operand)) &&
            (isSymbol(operand) || hasDefinedEffect(formula))
          )
            return undefined;
          const namesToKeep = isSymbol(operand) ? [] : formulaSymbols(formula);
          const variable = isFunction(operand, 'Function')
            ? functionLiteralParameterName(operand.op2)
            : undefined;
          // The coefficients of the formula are symbols in the closed form, so
          // their values are hidden. When there is no closed form in the
          // symbols and each hidden coefficient has a number as its value,
          // the limit is computed again with the values in place, on the
          // symbolic and the numeric route: with `G(x) := lim_{t→∞} t/(t+x)`,
          // `G(2)` is 1.
          const { definitions, valued } = coefficientValues(
            operand,
            namesToKeep.filter((name) => name !== variable)
          );
          // A limit for generic values of the parameters is not the limit at
          // a hidden value: `x/(a·x² + 1)` is `x` when `a` is 0.
          const limitAt = (x: Expression): Expression | undefined => {
            if (valued === undefined) {
              const generic = definitions.size === 0;
              return limitOf(operand, x, numericApproximation, generic);
            }
            const closedForm = limitOf(operand, x, false, false);
            if (closedForm !== undefined) return closedForm;
            return limitOf(valued, x, numericApproximation, true);
          };
          const limitOf = (
            operand: Expression,
            x: Expression,
            numericRoute: boolean | undefined,
            genericParameters: boolean
          ): Expression | undefined =>
            withValueShield(
              engine,
              namesToKeep,
              () => {
                let f = operand;
                // A function that calls a host function declared with an effect
                // stays as it is, and so does the limit, on the symbolic and the
                // numeric route alike (`callsImpureHostOperator()`).
                if (callsImpureHostOperator(f, new Set(namesToKeep)))
                  return undefined;

                // The body of a user function called in the body of the limit is
                // read by name: a free symbol of the body with the name of the limit
                // variable is that variable (`docs/SCOPING-MODEL.md`, "The variable
                // of a formula"). The limit of the body with the calls inlined is
                // computed instead, and the function literal built on it binds these
                // symbols to the variable, as for the value of a symbol. With
                // `g := a ↦ a·x²`, `lim_{x→3} g(2)` is `18`. A call that is not
                // inlined is opaque, and the limit would take it for a constant: when
                // its body can read the variable, the limit stays unevaluated, on
                // the symbolic and the numeric route alike
                // (`inlineCallsReadingNames()`).
                if (isFunction(f, 'Function') && f.nops <= 2) {
                  const body = liftIntegrand(f);
                  const names = formulaVariableNames(f, body, []);
                  // A body of several statements is not lifted out of its literal,
                  // and is not inlined: the limit stays unevaluated when a function
                  // that it calls reads the variable.
                  if (body === f) {
                    const read = namesReadByCalledFunctions(f.op1);
                    if (names.some((name) => read.has(name))) return undefined;
                  }
                  const inlined =
                    body === f ? undefined : expandFormulaCalls(body, names);
                  if (inlined === null || holdsLiteralReadingTwice(body, names))
                    return undefined;
                  if (
                    inlined !== undefined &&
                    numericApproximation &&
                    readsNamesOfTwoBindings(inlined, names)
                  )
                    return undefined;
                  if (inlined !== undefined) {
                    // With no variable (`Limit(g(2), 1)`), the canonical form of the
                    // limit chooses it from the symbols of the inlined body.
                    const fn =
                      f.nops === 2
                        ? engine.function('Function', [inlined, f.op2])
                        : inlined;
                    const limit = engine.function(
                      'Limit',
                      dir !== undefined ? [fn, x, dir] : [fn, x]
                    );
                    // Keep the original shield. Free names brought in by a call
                    // still read their closure when the limit is taken.
                    if (!isFunction(limit, 'Limit')) return undefined;
                    f = limit.op1;
                  }
                }

                // Symbolic path first: it produces an exact closed form (`sin x/x → 1`,
                // `(3ˣ+5ˣ)^{1/x} → 5`) and is the only path under a non-numeric
                // `evaluate()`. It returns `undefined` when it can't determine the
                // limit, so the numeric machinery below still covers everything it did.
                // Only a `Function` literal has a body and a variable: an operand that
                // denotes a function (`InverseFunction(Sin)`, `Composition(Sin, Cos)`)
                // has neither, and takes the numeric route.
                if (isFunction(f, 'Function')) {
                  const varName = sym(f.op2);
                  if (varName) {
                    // The sign of the direction is read, as on the numeric path: a
                    // direction of -2 is the limit from below.
                    const direction =
                      dir && !Number.isNaN(dir.re)
                        ? Math.sign(dir.re)
                        : undefined;
                    const symbolic = symbolicLimit(
                      f.op1,
                      varName,
                      x,
                      direction,
                      engine,
                      genericParameters
                    );
                    if (symbolic !== undefined)
                      return numericApproximation ? symbolic.N() : symbolic;
                  }
                }

                // Numeric fallback: compiled JS functions (machine arithmetic).
                // The iteration budget keeps a single sample on the extrapolation
                // ladder interruptible: an unbudgeted compiled Sum/Product with a
                // variable-dependent bound runs an arbitrarily long loop that no
                // deadline check can reach (see LIMIT_PROBE_ITERATION_BUDGET).
                if (numericRoute) {
                  return numericLimitValue(engine, f, x, dir, true);
                }
                return undefined;
              },
              'formula',
              definitions
            );

          const readsLists = readsParameterList(engine, formula);
          const pair = (value: Expression, count?: number) =>
            withParameterLists(engine, value, count, {
              numericApproximation,
              scope: expression?.localScope,
            }) ?? value;

          // At a list of points, the value is one limit for each point. The
          // whole list in place of the variable would give `NaN` for the
          // limit of `sin(x)/x` at the element 0 of `[0, 1]`.
          const points = listElements(x);
          if (points && variable && formula.has(variable)) {
            const error = readsLists
              ? listLengthError(engine, operand, points.length)
              : undefined;
            if (error) return error;
            // With no parameter list, the limit at the whole list is faster.
            // Only its elements that have a finite value are kept: an
            // expression can hide a division by zero, as `(p^0 - 1)/0`.
            const whole = readsLists ? undefined : limitAt(x);
            // The product with a list that a global symbol holds pairs the
            // elements.
            if (!readsLists && readsGlobalList(engine, formula)) return whole;
            const elements = listElements(whole);
            const known =
              elements?.length === points.length ? elements : undefined;
            // A formula whose value is a list keeps its form, and so does one
            // whose value is a tuple when there is no list to pair. At a row
            // of a matrix of points, the value is a row.
            const keepsForm = (v: Expression | undefined, i: number) =>
              (isFunction(v, 'List') &&
                listElements(points[i]) === undefined) ||
              (!readsLists && isFunction(v, 'Tuple'));
            const limits: (Expression | undefined)[] = [];
            for (const [i, point] of points.entries()) {
              const v = known?.[i];
              const n = v?.N();
              limits.push(
                n && isNumber(n) && n.isFinite === true ? v : limitAt(point)
              );
              if (keepsForm(limits[i], i)) break;
            }
            if (
              limits.length === points.length &&
              !limits.some(keepsForm) &&
              (readsLists ||
                whole !== undefined ||
                limits.some((v) => v !== undefined))
            ) {
              const list = engine.function(
                'List',
                limits.map(
                  (v, i) =>
                    v ??
                    engine._fn(
                      'Limit',
                      dir ? [operand, points[i], dir] : [operand, points[i]]
                    )
                )
              );
              return readsLists ? pair(list, points.length) : list;
            }
            if (whole !== undefined) return whole;
          }
          const value = limitAt(x);
          return value && readsLists ? pair(value) : value;
        },
        function* (ops) {
          const [f, point, direction] = ops;
          if (!point) return ops;
          return [f, yield point, ...(direction ? [yield direction] : [])];
        },
        { exactInputs: true }
      ),
    },
    Residue: {
      description:
        'Residue of a function at a point (the coefficient of (x-a)⁻¹ in its Laurent expansion)',
      complexity: 5000,

      lazy: true,
      signature: '(expression, variable:symbol, point:value) -> number',
      examples: ['Residue(1/(z^2 + 1), z, i)', 'Residue(Exp(z)/z^2, z, 0)'],
      parameters: [
        { description: 'The function.', sample: '1 / (z^2 + 1)' },
        'The variable.',
        {
          description:
            'The point; the residue is 0 at a point where the function has no pole.',
          sample: 'i',
        },
      ],
      canonical: ([f, x, a], { engine }) => {
        if (!f || !x || !a || !isSymbol(x)) return null;
        return engine._fn('Residue', [f.canonical, x, a.canonical]);
      },
      evaluate: ([f, x, a], { engine, numericApproximation }) => {
        const varName = sym(x);
        if (!varName) return undefined;
        // A name that the formula computes is not known to be the variable
        // (`holdsComputedName()`).
        if (holdsComputedName(f, new Set([varName]))) return undefined;
        // The body of a function literal of the program replaces a call of
        // it, so that the arithmetic of the residue can have its name.
        const body =
          shadowedCallsIn(engine, f) === 'call'
            ? (contourIntegrand(engine, f, varName) ?? f)
            : f;
        const value = withLibraryArithmetic(engine, [body, x, a], () => {
          const r = residue(body, varName, a, engine);
          return numericApproximation ? r?.N() : r;
        });
        return value !== undefined && holdsHiddenLibraryDerivative(value)
          ? undefined
          : value;
      },
    },
    NLimit: {
      description: [
        'Numerical approximation of the limit of a function.',
        // A line that ends with `:` or `)` ends its paragraph
        // (`libraryParagraphs()`), so the line break is not after the colon.
        'NLimit(f, a) finds its variable with the same rule as',
        'Limit(f, a): the first of the symbols written in the expression f,',
        'in sorted order, also when it has an assigned value. A bare symbol',
        'f names a function, or, when it holds a formula (G := sin(x)), is',
        'read as that formula, whose variable is chosen with the same rule.',
        'A name bound around the call, such as a function parameter or the index',
        'of a sum, is the variable only when f has no other name, or when the',
        'point a is written with that name.',
        'Write the variable (x => a*x) to choose it.',
      ],
      examples: ['NLimit((1 + 1/x)^x, Infinity)', 'NLimit(Abs(x)/x, 0, -1)'],
      complexity: 5000,

      lazy: true,
      signature: '(function, point:number, direction:number?) -> number',
      parameters: [
        {
          description:
            'The expression, function literal or function name whose limit is approximated.',
          sample: 'x => sin(x) / x',
        },
        {
          description:
            'The point that the variable approaches, possibly `Infinity` or `-Infinity`.',
          sample: '0',
        },
        {
          description:
            'A positive number for the limit from above, a negative number for the limit from below, 0 for both sides (`NaN` when they differ); by default, from above.',
          sample: '1',
        },
      ],
      canonical: (ops, { engine }) => {
        // A `Return` in an operand has no function to end (ROADMAP CE-96).
        const returnError = canonicalWithEscapingReturn(engine, 'NLimit', ops);
        if (returnError) return returnError;
        const [f, x, dir] = ops;
        const fn = canonicalNumericalOperand(engine, f, ops.slice(1));
        if (!fn || !x) return null;
        if (dir === undefined) return engine._fn('NLimit', [fn, x.canonical]);
        return engine._fn('NLimit', [fn, x.canonical, dir.canonical]);
      },
      evaluate: numericalEvaluation('NLimit', ([f, x, dir], options) => {
        const { engine, expression } = options;
        // A call whose head was declared as a data symbol after the call was
        // boxed: the limit is the `expected-function` error that the same
        // expression boxed after the declaration gives, not `NaN`
        // (`dataSymbolCallError()`).
        const refused = dataSymbolCallError(engine, expression);
        if (refused !== undefined) return refused;

        // A name that the function computes is not known to be its variable
        // (`holdsComputedName()`).
        if (holdsComputedName(f)) return undefined;
        const callback = numericalCallback(engine, f, 'NLimit');
        if (!callback) return undefined;
        return numericLimitValue(engine, callback, x, dir);
      }),
    },
  },

  {
    //
    // **Series**: Taylor (or asymptotic, at ±∞) series expansion.
    //
    // `["Series", f, x]`            → about x0 = 0, order 5
    // `["Series", f, x, x0]`        → order 5
    // `["Series", f, x, x0, n]`     → n is the highest retained power
    //
    // The result is a plain expression: the truncated sum plus an inert
    // `BigO` remainder head (e.g. `Sin(x)` → `x − x³/6 + x⁵/120 + O(x⁷)`).
    // At a pole the result is a Laurent expansion (e.g. `Cot(x)` →
    // `1/x − x/3 − …`), via the Laurent engine in symbolic/series.ts. That
    // engine also produces **Puiseux** expansions with fractional powers
    // (`√(sin x)` → `√x − x^{5/2}/12 + …`) and **log-aware** expansions
    // (`ln(sin x)` → `ln x − x²/6 − …`, `x^x` → `1 + x ln x + …`). Only an
    // essential singularity (`e^{1/x}`), an irrational/symbolic exponent
    // (`x^π`), a nested/reciprocal logarithm (`ln(ln x)`, `1/ln x`), or a
    // non-differentiable operand leaves `Series(...)` unevaluated (never a
    // partial/wrong expansion).
    //
    Series: {
      description:
        'Taylor series expansion of an expression about a point (or an ' +
        'asymptotic expansion at ±∞), including Laurent, Puiseux ' +
        '(fractional-power), and log-aware expansions at poles and branch ' +
        'points. Only essential singularities, irrational exponents, and ' +
        'nested/reciprocal logarithms are left unevaluated.',
      examples: ['Series(Sin(x), x)'],
      lazy: true,
      // The expansion variable is this operator's BOUND variable: operand 1.
      // The framework declares it in this node's own scope before the handler
      // canonicalizes the body against it, and rebinds it afterwards — so the
      // parse route (which leaves a binding-site symbol raw) and the function
      // route (whose caller passes a symbol carrying the CALLER's binding)
      // agree about the same expression.
      operands: operandRolesFrom([RAW_ROLE, BOUND_ROLE], RAW_ROLE),
      signature:
        '(expression, variable:symbol?, point:value?, order:number?) -> number',
      parameters: [
        {
          description:
            'The expression as written. Use Evaluate to insert a value or ReleaseHold to splice held syntax.',
          sample: 'sin(x)',
        },
        {
          description:
            'The variable of the expansion; by default, the single symbol of the expression, or `x` among several; with several symbols and no `x`, or a function literal, the call stays unevaluated.',
        },
        {
          description:
            'The point of the expansion, possibly `Infinity`; by default, 0.',
          sample: '0',
        },
        {
          description:
            'The order of the last term kept, in powers of the distance to the point (of `1/x` at infinity), after which a `BigO` term stands; by default, 5.',
          sample: '3',
        },
      ],
      canonical: (ops, { engine: ce, scope }) => {
        const f = ops[0]?.canonical;
        if (!f) return null;
        const x = ops[1];
        // The expansion variable may be omitted (`Series(expr)`, e.g. from
        // `expr |> Series`): default to the expression's single symbol, or
        // to `x` when there are several and one of them is `x`. A symbol
        // with an assigned value is a candidate too, so the variable does
        // not depend on whether the value was assigned before or after
        // boxing. Box again with the variable written so the framework
        // binds that name in the formula.
        if (x === undefined) {
          const v = singleImplicitVariable(f);
          if (v === undefined) return null;
          return ce.function('Series', [
            ops[0],
            ce.symbol(v, { canonical: false }),
          ]);
        }
        if (!x || !isSymbol(x)) return null;
        // Only the formula is in the scope of the expansion variable.
        const [x0, n] = ce._inScope(scope?.parent ?? undefined, () => [
          ops[2]?.canonical ?? ce.Zero,
          ops[3]?.canonical ?? ce.number(5),
        ]);
        return ce._fn('Series', [f, x, x0, n]);
      },
      ...calculusEvaluation(
        (ops, { engine: ce, expression, numericApproximation }) => {
          const [f, xSym, x0, nExpr] = ops;
          const x = sym(xSym);
          if (!x || !x0) return undefined;
          // An effectful request can decline. Keep its unevaluated result
          // out of the coefficient calculations, which revisit the point.
          if (
            !f ||
            hasDefinedEffect(f) ||
            hasDefinedEffect(x0) ||
            (nExpr && hasDefinedEffect(nExpr))
          )
            return undefined;
          let n = Math.floor(nExpr?.N().re ?? 5);
          if (!Number.isFinite(n)) n = 5;
          const expansionAt = (x0: Expression): Expression | undefined =>
            withValueShield(
              ce,
              [x, ...formulaSymbols(f)],
              () => {
                // A call of a function parameter applies its value. A symbol in
                // the formula keeps its name, including inside a coefficient.
                const replaced = new Set<string>();
                const operand = withParameterCalls(
                  ce,
                  reduceHostCalls(f),
                  replaced
                );
                // Inject the limit resolver: series.ts cannot import symbolicLimit
                // (limit.ts imports its laurentData — the 7c pole wiring), so the
                // ±∞ coefficient limits are resolved through this parameter.
                // A call of `operand` bound to a definition that the current scope
                // hides is computed with that definition (`hiddenCallNames`). When
                // the name has occurrences of more than one definition, no single
                // binding serves them all: the series stays unevaluated.
                const hidden = hiddenCallNames(ce, operand, [x]);
                const result = withOperandBindings(
                  ce,
                  operand,
                  new Set([...replaced, ...hidden.keys()]),
                  () => {
                    for (const [name, def] of hidden)
                      if (
                        definitionOf(ce.lookupDefinition(name)) !==
                        definitionOf(def)
                      )
                        return undefined;
                    const series = computeSeries(
                      operand,
                      x,
                      x0,
                      n,
                      ce,
                      symbolicLimit
                    );
                    return numericApproximation ? series?.N() : series;
                  }
                );
                if (!result) return undefined;
                // Rebind the expansion variable before the caller's values
                // become visible to type checks while rebuilding the result.
                return rebindEscapingBinderResult(
                  ce,
                  result,
                  [x],
                  numericApproximation,
                  expression
                );
              },
              'formula'
            );
          // A parameter of the running call that holds a list is paired with
          // a list of points: one expansion for each point.
          const points = listElements(x0);
          if (points && readsParameterList(ce, f.canonical)) {
            const error = listLengthError(ce, f.canonical, points.length);
            if (error) return error;
            const expansions = points.map((point) => expansionAt(point));
            if (expansions.every((e) => e !== undefined)) {
              const paired = withParameterLists(
                ce,
                ce.function('List', expansions),
                points.length,
                { numericApproximation, scope: expression?.localScope }
              );
              if (paired !== undefined) return paired;
            }
          }
          return expansionAt(x0);
        },
        prepareSeriesInputs
      ),
    },

    //
    // **BigO**: the inert Landau remainder term.
    //
    // Inert under `evaluate`, `simplify` and `.N()`: it has no evaluate
    // handler, so only its operand is evaluated. Under `.N()` a series keeps
    // its remainder and its other terms are approximated, as Mathematica's
    // `N` does for a series: `Series(sin x).N()` is
    // `x - 0.1666…x^3 + 0.008333…x^5 + BigO(x^7)`. The sum stays a sum,
    // because `Add` does not fold a `BigO` term with a number. `compile()`
    // has no target for it (fails gracefully). Strip it with `Normal`.
    //
    BigO: {
      description:
        'Landau big-O remainder term. Inert; a numeric approximation ' +
        '(.N()) keeps the term and approximates its operand. Strip it ' +
        'with Normal.',
      examples: ['N(x / 3 + BigO(x^2))', 'Normal(1 + x + BigO(x^2))'],
      signature: '(value) -> number',
      parameters: [
        {
          description:
            'The order of the remainder, usually a power of the variable.',
          sample: 'x^3',
        },
      ],
    },

    //
    // **Normal**: strip every `BigO` remainder from a series, yielding the
    // compilable/plottable truncated polynomial (Mathematica-compatible name).
    // Idempotent; a passthrough on `BigO`-free input.
    //
    Normal: {
      description:
        'Strip Big-O remainder terms from a series, yielding the truncated ' +
        'polynomial.',
      examples: ['Normal(Series(Sin(x), x))'],
      signature: '(value) -> value',
      parameters: [
        {
          description:
            'The series; a value with no `BigO` term is returned unchanged.',
          sample: 'series(sin(x), x)',
        },
      ],
      // `Normal` is a passthrough that strips `BigO` remainder terms, so the
      // result's honest type is the operand's own type: a truncated series
      // stays numeric, and a non-numeric value (which `normalStrip` returns
      // unchanged) keeps its own type instead of a false `number` claim.
      type: ([x], context) =>
        BoxedType.forResult(x?.type ?? 'value', context.engine._typeResolver),
      // Lazy: the operand is evaluated EXACTLY here, the remainder is
      // stripped, and only then the numeric request is applied, so the
      // truncated polynomial is approximated from its exact coefficients.
      // The held operand is unbound, so it is canonicalized first (see
      // "lazy operators" in `ARCHITECTURE.md`).
      lazy: true,
      evaluate: ([x], { numericApproximation }) => {
        if (!x) return x;
        const stripped = normalStrip(x.canonical.evaluate());
        return numericApproximation ? stripped.N() : stripped;
      },
      // The same on the asynchronous route: the operand is awaited exactly
      // (the numeric request is withheld from it), the remainder is
      // stripped, and the numeric request applies to what is left.
      evaluateAsync: async ([x], options) => {
        if (!x) return x;
        const value = await x.canonical.evaluateAsync(
          awaitedOperandOptions(options, { numericApproximation: false })
        );
        const stripped = normalStrip(value);
        return options.numericApproximation ? stripped.N() : stripped;
      },
    },
  },
];

/**
 * The step budget of the simplification of an indefinite integral's result.
 * A step is one deadline check of the engine (see `ce.withStepBudget()`).
 *
 * The simplification only tidies an antiderivative that is already correct,
 * so a result whose simplification spends the budget is returned as it is.
 * On the answers of the Rubi integration rules for casbench's benches F and H
 * (663 answers), 90% needed fewer than 4,000 steps; 11 needed between 50,000
 * and 500,000 steps and took 9 s to 160 s each, and 5 did not end within
 * 500,000 steps (CE-2014). These counts are from the time when `simplify()`
 * simplified a subexpression again on each pass. It now simplifies each
 * subexpression once (`SimplifyMemoResults` in `boxed-expression/simplify.ts`),
 * and one of the 5, bench H `rubi_4_1_4_2_r4`, needs about 2,200 steps
 * (CE-2030). The other answers were not counted again.
 */
const INDEFINITE_RESULT_SIMPLIFY_STEPS = 50_000;
const INDEFINITE_RESULT_SIMPLIFY_SPAN = 'integrate:simplify-result';

/** `expr.simplify()` within `INDEFINITE_RESULT_SIMPLIFY_STEPS` steps, or
 * `expr` unchanged when the budget is spent. An expiry of an enclosing span
 * is thrown again, to the caller, and so is every other error. */
function simplifyIndefiniteResult(
  ce: Expression['engine'],
  expr: Expression
): Expression {
  try {
    return ce._withBudget(
      {
        steps: INDEFINITE_RESULT_SIMPLIFY_STEPS,
        label: INDEFINITE_RESULT_SIMPLIFY_SPAN,
      },
      () => expr.simplify()
    );
  } catch (e) {
    // This runs after the span has closed, so `ce._deadlineFrame` is the
    // frame of the caller.
    throwIfCallerCancellation(e, ce._deadlineFrame);
    // The name is checked, not `instanceof`: a plugin bundle has its own
    // copy of the `CancellationError` class.
    if (
      e instanceof Error &&
      e.name === 'CancellationError' &&
      (e as { cause?: unknown }).cause === 'step-budget' &&
      (e as { attribution?: string }).attribution ===
        INDEFINITE_RESULT_SIMPLIFY_SPAN
    )
      return expr;
    throw e;
  }
}

/**
 * A call can read a variable through a stored formula, which may itself
 * call a function. Expand both together with a bound on the number of
 * rounds, as `solve()` does. Rebuilding the calculus operator after each
 * expansion would never stop with P := g(2) + x and g(a) := a·P.
 * D has its own rules for a call that reads the variable directly.
 */
function expandFormulaCalls(
  expr: Expression,
  names: readonly string[],
  derivative = false
): Expression | null | undefined {
  // The bodies of the called functions read the coefficients of the formula.
  // With no such body, no value is read: a constant can call host code.
  const mode = derivative ? 'derivative' : 'values';
  if (
    namesReadByCalledFunctions(expr).size > 0 ||
    namesReadByCalledFunctions(expr, false, mode).size > 0
  ) {
    const expanded = withCoefficientsApart(expr, (formula) => {
      const hidden = namesReadByCalledFunctions(formula, false, mode);
      return names.some((name) => hidden.has(name))
        ? expandHiddenReads(formula, names, derivative)
        : undefined;
    });
    if (expanded !== undefined) return expanded === expr ? undefined : expanded;
  }
  return derivative ? undefined : inlineCallsReadingNames(expr, names);
}

/**
 * The variables of a formula operator (`Integrate`, `Limit`) whose operand
 * is `literal`, a function literal with the body `body`, for
 * `inlineCallsReadingNames()`: the written variables `variables` and the
 * parameters of `literal`. With neither, the names that the called bodies
 * read (`namesReadByCalledFunctions()`): the canonical form of the operator
 * on the inlined body chooses its variable from the symbols of the body, as
 * it does for the body written in place (`\int_0^1 2x^2` has the variable
 * `x`).
 */
function formulaVariableNames(
  literal: Expression,
  body: Expression,
  variables: ReadonlyArray<string>
): string[] {
  const params = isFunction(literal, 'Function')
    ? literal.ops
        .slice(1)
        .map((p) => functionLiteralParameterName(p))
        .filter((name) => name !== '')
    : [];
  const names = [...new Set([...variables, ...params])];
  if (names.length > 0 || !isFunction(literal, 'Function')) return names;
  return [...namesReadByCalledFunctions(reduceParseHeads(body))];
}

/**
 * Whether `expr` reads two bindings of one name, other than the `names`:
 * a free symbol of an inlined body and a symbol of the operand that denotes
 * another binding with the same name (the parameter of an enclosing
 * function, the index of an enclosing `Sum`). With `gk := a ↦ a·k·x`,
 * `k := 2` and `R := k ↦ ∫₀¹ gk(k) dx`, the integrand of `R(3)` with the
 * body inlined is `k·k·x`, where the first `k` is the parameter and the
 * second the global. The exact route reads each symbol by its binding; the
 * numeric route reads the symbols by name, and would read both `k` as the
 * same value: `Integrate` and `Limit` decline it.
 */
function readsNamesOfTwoBindings(
  expr: Expression,
  names: ReadonlyArray<string>
): boolean {
  const bindings = new Map<string, unknown>();
  let mixed = false;
  rewriteWithBinders(expr, (s, shadowed) => {
    const name = s.symbol;
    if (mixed || shadowed?.has(name) || names.includes(name)) return s;
    // The binding that the occurrence reads (`valueDefinitionOfOccurrence()`).
    // A free symbol of a body defined before its name had a definition
    // resolves from its home scope, and the numeric route reads it by name in
    // the current scope: with `gk` defined before `k := 2`, the `k` of the
    // body is the global `k`, and in `R := k ↦ ∫₀¹ e^{−gk(k)²} dx` the name
    // `k` is the parameter. Such an occurrence counts as a second binding.
    const def = valueDefinitionOfOccurrence(s);
    if (s.valueDefinition === undefined) {
      const here = s.engine.lookupDefinition(name);
      if ((isValueDef(here) ? here.value : undefined) !== def) mixed = true;
    }
    if (def === undefined) return s;
    const seen = bindings.get(name);
    if (seen === undefined) bindings.set(name, def);
    else if (seen !== def) mixed = true;
    return s;
  });
  return mixed;
}

// The type walk shields assignments. Never invoke a lazy value provider.
function hasStoredFormula(def: object | undefined): boolean {
  if (def && isActivatedDefinition(def)) return true;
  return (
    (def as { _presentValue?: unknown } | undefined)?._presentValue !==
    undefined
  );
}

function hasUnresolvedParameter(body: OperandDescriptor): boolean {
  const stack = [body];
  const seen = new Set<OperandDescriptor>();
  while (stack.length) {
    const op = stack.pop()!;
    if (seen.has(op)) continue;
    seen.add(op);
    const s = op.structureOf?.();
    if (
      s?.kind === 'symbol' &&
      s.parameter &&
      !s.scalarBinder &&
      (op.type === 'unknown' ||
        op.type === 'any' ||
        (s.inferred && op.type === 'number'))
    )
      return true;
    // A factor inferred numeric from its use can still receive a point.
    if (
      s?.kind === 'application' &&
      (op.type === 'unknown' ||
        (op.type === 'number' &&
          (s.head === 'Multiply' || s.head === 'Negate')))
    )
      stack.push(...s.children);
  }
  return false;
}

/** Whether the body of a function literal, as a type handler sees it, is a
 * symbol, alone or as the one statement of a `Block`: the form that the
 * canonical handler of `D` gives a symbol (`D(q, u)` is
 * `D(Function(Block(q), u), u)`). */
function isSymbolBody(body: OperandStructure): boolean {
  if (body.kind === 'symbol') return true;
  if (
    body.kind !== 'application' ||
    body.head !== 'Block' ||
    body.children.length !== 1
  )
    return false;
  return body.children[0].structureOf?.()?.kind === 'symbol';
}
