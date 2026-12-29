import {
  formulaEvaluation,
  prepareQuotation,
  aroundFrame,
} from '../boxed-expression/prepare-quotation.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import {
  MAX_DERIVATIVE_ORDER,
  deferFormula,
  formulaBinder,
  formulaNameRequest,
  formulaSpecs,
  formulaVariableNames as formulaOperatorVariables,
  hasQuotationRequests,
  holdsFunction,
  isFormulaClause,
  callOfFormulaName,
  isFormulaHead,
  isSolverHead,
  pendingFormula,
  solverDomain,
  solverVariables,
  variableItems,
  writesOwnVariable,
} from '../boxed-expression/quotation.js';
import { isVariableRequest } from '../boxed-expression/operand-evaluation.js';
import { describeType } from '../boxed-expression/operand-descriptor.js';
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
  functionResult,
  isNominalType,
  isPointElementType,
  resolveTypeAlias,
} from '../../common/type/utils.js';
import {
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
  liftIntegrand,
  inlineCallsAtVariables,
  renameBinderCapturingCalls,
  implicitVariableCandidates,
  hasSymbolicTranscendental,
  resolveToList,
  collectBinderNames,
  holdsLiteralReadingTwice,
  namesReadByCalledFunctions,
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
  isDictionary,
  isExpectedFunctionError,
  isFunction,
  isNumber,
  isSymbol,
  sym,
  readBinding,
  isFreeName,
  resolvedValueDefinition,
} from '../boxed-expression/type-guards.js';
import {
  ANONYMOUS_SLOT_NAMES,
  functionLiteralParameterName,
  functionLiteralParameterType,
} from '../boxed-expression/function-literal.js';
import {
  isUnivariateFunction,
  takesOneNumber,
} from '../boxed-expression/function-forms.js';
import { errorValueWhere } from '../boxed-expression/error-value.js';
import { isPureComputedEffects } from '../../common/type/effects.js';
import {
  hasDefinedEffect,
  latentEffectsOf,
} from '../boxed-expression/effects-of.js';
import {
  nameIntegralLimits,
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
  callableBindingInContext,
  hasReplacedVariables,
  markBinderVariable,
  replacedProgramConstant,
  withBorrowedBinding,
  ownBindingRewriteCount,
  parameterActivation,
  parameterActivationValue,
  rewriteWithBinders,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import { holdsArgumentAsWritten } from '../boxed-expression/held-argument-reads.js';
import { isActivatedDefinition } from '../boxed-expression/ambient-chain.js';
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
  hiddenValueReadCount,
  inFormulaCaller,
  noteHiddenValueRead,
  withZeroProductsKept,
} from '../boxed-expression/hidden-values.js';
import {
  callsOrIterates,
  foldReplacedValue,
} from '../boxed-expression/replaced-formula.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import { beginStoreGuard } from '../boxed-expression/store-guard.js';
import {
  _setOpenNumericalOperands,
  type OpenNumericalOperandsFn,
  applicable,
  applicableN1,
  atPoint,
  canonicalFunctionLiteral,
  canonicalFunctionLiteralArguments,
  exactArgumentSources,
  functionWithReachableNames,
  withKeptActivationValues,
  withWrittenScope,
} from '../function-utils.js';
import { isIterationLimitCancellation } from '../../common/interruptible.js';
import { mixTags } from '../numerics/random.js';
import {
  centeredDiffHigherOrder,
  centeredDiffHigherOrderVector,
  limit,
  LIMIT_PROBE_ITERATION_BUDGET,
} from '../numerics/numeric.js';
import {
  derivative,
  differentiate,
  withScalarVariables,
  derivativeKeyUseCount,
  withRecursiveCallValues,
  isDifferentiating,
  isEngineAuthoredDefinition,
  literalBodyOverHoles,
  memoizedDerivativeResult,
  memoizedPartialDerivative,
  substituteParameters,
  constantSymbolDerivativeType,
  stripNumericRangesThroughAliases,
} from '../symbolic/derivative.js';
import {
  typeCouldBeNumericCollection,
  typeCouldBeNumericTuple,
} from '../collection-utils.js';
import { withLibraryArithmetic } from '../symbolic/contour.js';
import { singularPathValue } from '../symbolic/contour-definite-integrate.js';
import {
  endpointPoleVerdict,
  interiorPoleVerdict,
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
import { isLibraryConstantName } from '../symbolic/solver-utils.js';
import { accurateLimit } from './accurate-limit.js';
import { limitWithJumps } from './jump-limit.js';
import {
  holdsRows,
  listElements,
  listLengthError,
  mappedEntryReader,
  readsGlobalList,
  readsParameterList,
  rebuildWithBinding,
  withParameterLists,
  writesList,
} from './parameter-lists.js';
import { implicitCompile } from '../implicit-compile.js';
import { resolveDerivativeFunctionLiteral } from '../derivative-function-literal.js';
import { mayBeMatrixValued } from '../boxed-expression/matrix-operand.js';
import { holdsKindValue } from '../boxed-expression/residue-class.js';
import {
  isLibraryOperator,
  withLibraryBindings,
} from '../library-shadowing.js';
// Self-registers the `expr.explain('D')` driver (see explain.ts)
import '../symbolic/explain-derivative.js';
import {
  LIST_OF_ANY_TYPE,
  evaluateOpenExpression,
  rebindEscapingBinderResult,
  calculusEvaluation,
  holdsHiddenLibraryDerivative,
  withParameterCalls,
  type FormulaValueAt,
  rewriteFormula,
  NO_NAMES,
  withOperandBindings,
  definitionOf,
  withAssignedValues,
  listIntegrandShape,
  threadedListIntegrands,
  shadowedCallsIn,
  inlineShadowedCalls,
  withoutParentheses,
  expandFormulaCalls,
  formulaVariableNames,
  readsNamesOfTwoBindings,
} from './calculus-formulas.js';
import {
  exactDivergenceValue,
  poleVerdictValue,
  integrandPartsOf,
  endpointHalves,
  trigProductParts,
  integrateRealPart,
  integerSafeSample,
} from './integrand-quadrature.js';
import {
  LIST_OF_LISTS_TYPE,
  LIST_OF_LISTS_OF_LISTS_TYPE,
  EMPTY_LIST_TYPE,
  prepareIntegralInputs,
  writtenLimits,
  withSymbolicIntegrand,
  integralTypeOf,
  canonicalIntegralLimits,
  integrandWithOuterSlots,
  implicitLiteralParameters,
  IntegralCall,
  valueOfIntegral,
} from './integrate.js';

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
 * operator would read `names` in the activation of the function. An application of
 * a function that calls itself is replaced by its value. `undefined` when such a body
 * cannot be written in place. The differentiation reads the other bodies.
 */
function withLocalBodiesInNestedFormulas(
  formula: Expression,
  names: ReadonlyArray<string>
): Expression | undefined {
  if (!formula.has(NESTED_FORMULA_HEADS)) return formula;
  return withAppliedBodiesReadingVariables(
    withRecursiveCallValues(formula, names),
    names,
    true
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
    // A function or a container that holds one keeps the caller's names,
    // just as in openNumericalOperands() when the call returns a view.
    if (!param.has(variables) || holdsFunction(param)) return undefined;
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

/** The function literal that the function `f` of one variable stands for
 * (`isUnivariateFunction()`): `f` itself, the literal that a name holds,
 * `x ↦ Sin(x)` for a library function, or the value of `Derivative(f)`. */
function literalOfFunction(
  ce: ComputeEngine,
  f: Expression
): Expression | undefined {
  if (isFunction(f) && f.operator !== 'Function') f = f.evaluate();
  if (isSymbol(f)) {
    // A name can hold the name of a function: `let q = Sin`.
    const held = f.canonical.value;
    if (isSymbol(held) && held.symbol !== f.symbol)
      return literalOfFunction(ce, held);
    f =
      functionLiteralOf(ce, f.symbol)?.canonical ??
      ce.expr(['Function', [f.symbol, 'x'], 'x']);
  }
  return isFunction(f, 'Function') && f.nops === 2 ? f : undefined;
}

/**
 * `value`, the value of the operator `head` in the variable `name`, with each
 * part that `head` left unevaluated in `name` written with a function of the
 * parameter `param`: `u^2/2 + Integrate(g(u), u)` is
 * `u^2/2 + Apply(Integrate(x ↦ g(x)), u)`. `undefined` when `value` is such a
 * part itself, or when a part cannot be written with a function.
 */
function withFunctionsOf(
  ce: ComputeEngine,
  value: Expression,
  head: string,
  name: string,
  param: Expression
): Expression | undefined {
  const isPart = (e: Expression): boolean =>
    isFunction(e, head) &&
    e.ops
      .slice(1)
      .some((x) => isSymbol(isFunction(x, 'Limits') ? x.op1 : x, name));
  if (isFunction(value, head) && value.has(name)) return undefined;
  const visit = (e: Expression): Expression | undefined => {
    if (!isFunction(e) || !e.has(head) || !e.has(name)) return e;
    if (isPart(e)) {
      const body = liftIntegrand(e.op1);
      const f = literalWithParameters(ce, body, [name], [param]);
      if (e.nops !== 2 || f === undefined) return undefined;
      const bounds = isFunction(e.op2) ? e.op2.ops.slice(1) : [];
      return bounds.some((b) => !isSymbol(b, 'Nothing'))
        ? ce.function(head, [f, ...bounds])
        : ce.function('Apply', [ce.function(head, [f]), ce.symbol(name)]);
    }
    const ops = e.ops.map(visit);
    return ops.includes(undefined)
      ? undefined
      : ce.function(e.operator, ops as Expression[]);
  };
  return visit(value);
}

/**
 * The `evaluate` handler of `D`, `Integrate`, `Limit`, `Solve` or `NSolve`,
 * where the operand can be a function of one variable with no variable written.
 * The function supplies the variable.
 *
 * The parameter gets a new name, so that a function that the body calls cannot
 * read it by its name. Without other operands, the operator is evaluated on the
 * body, with that name as the written variable: `D(t ↦ t^2)` is `D(u^2, u)`. The
 * value of `D` and of `Integrate` is then made a function of the same parameter;
 * the roots of `Solve` do not hold the variable. With a point or with bounds, a
 * function given by its name is replaced by its literal, which these operators
 * read.
 *
 * The operator stays unevaluated when the operator in terms of the new name
 * does.
 */
export function withFunctionForm(
  evaluate: NonNullable<EvaluateHandlerOptions['inherited']>
): NonNullable<EvaluateHandlerOptions['inherited']> {
  return (ops, options) => {
    const { engine: ce, expression } = options;
    const [f, ...rest] = ops;
    const head = expression?.operator;
    // The type of a formula is read only where it can be a function alone: that
    // read can request the value of a constant from the host.
    const isForm =
      rest.length === 0 ||
      (!isFunction(f, 'Function') &&
        (head === 'Limit' ||
          (head === 'Integrate' &&
            rest.length === 1 &&
            isFunction(rest[0], 'Limits') &&
            isSymbol(rest[0].op1, 'Nothing') &&
            !isSymbol(rest[0].op2, 'Nothing') &&
            !isSymbol(rest[0].op3, 'Nothing'))));
    if (head === undefined || !isForm || !isUnivariateFunction(f)) {
      if (rest.length === 0 || !isFunction(f, 'Function') || f.nops !== 2)
        return evaluate(ops, options);
      // A constant can hold a formula: with `p := x^2`, `∫₀¹ (t ↦ p)` is `x^2`
      const body = isFunction(f.op1, 'Block') ? f.op1.op1 : f.op1;
      const isName = isSymbol(body) && !!body.value;
      const exact = { ...options, numericApproximation: false };
      const value = evaluate(ops, isName ? exact : options);
      return isName && !value?.has(head ?? '')
        ? value?.evaluate(options)
        : value;
    }
    const literal = literalOfFunction(ce, f);
    if (!isFunction(literal, 'Function'))
      return rest.length > 0 ? evaluate(ops, options) : undefined;
    return aroundFrame(options, () => {
      const param = literal.op2;
      const parameter = functionLiteralParameterName(param);
      const type = functionLiteralParameterType(param);
      const name = ce.temporaryName('x', literal, ...rest);
      ce.pushScope();
      try {
        ce.declare(name, {
          type: type ?? 'unknown',
          inferred: type === undefined,
        });
        const variable = ce.symbol(name);
        const renamed = ce.function('Function', [
          substituteParameters(ce, literal.op1, { [parameter]: variable }),
          variable,
        ]);
        // A body of several statements stays in its literal, and so does the
        // name of a function, a constant that the operator would apply.
        let formula = liftIntegrand(renamed);
        if (formula === renamed)
          formula = ce.function('Apply', [literal, variable]);
        else if (isSymbol(formula) && formula.symbol !== name)
          formula = renamed;
        const value = ce
          .function(
            head,
            rest.length > 0 ? [renamed, ...rest] : [formula, variable]
          )
          .evaluate(options);
        const result = withFunctionsOf(ce, value, head, name, param);
        return result && rest.length === 0 && ['D', 'Integrate'].includes(head)
          ? literalWithParameters(ce, result, [name], [param])
          : result;
      } finally {
        ce.popScope();
      }
    });
  };
}

/** `calculusEvaluation()` for an operator whose operand can be a function alone
 * (`withFunctionForm()`). */
function functionCalculusEvaluation(
  ...[evaluate, ...rest]: Parameters<typeof calculusEvaluation>
) {
  return calculusEvaluation(withFunctionForm(evaluate), ...rest);
}

/**
 * The interior-pole verdict of `NIntegrate(f, lower, upper)` (see
 * `interiorPoleVerdict`), or `undefined` when no pole was proven. With
 * `check` set to `endpointPoleVerdict`, the verdict for a pole AT a bound.
 *
 * - For a one-parameter `Function` literal, the check examines its body, with
 *   the bodies of the functions that it calls (`inlineCallsAtVariables()`). The
 *   parameter gets another name when one of them reads a name of the program
 *   spelled as it: that name is not the parameter. The parameter is shielded,
 *   so that a global value of a symbol with the same name is not read.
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
    const apart = renameBinderCapturingCalls(f);
    if (!isFunction(apart)) return undefined;
    const variable = sym(apart.op2);
    if (!variable) return undefined;
    // A parameter that cannot be renamed leaves the calls as they are.
    const body = namesReadByCalledFunctions(apart.op1).has(variable)
      ? apart.op1
      : inlineCallsAtVariables(apart.op1, [variable]);
    return withValueShield(ce, [variable], () =>
      check(
        withAssignedValues(ce, body, [variable]),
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

function isListType(t: Type): boolean {
  return t !== 'never' && isSubtype(t, JACOBIAN_LIST_SHAPE_TYPE);
}

/**
 * Is the derivative `d` a list, or can it be one when a condition is decided?
 *
 * A union type with a list arm is not enough: `x * y` has one when `x` is a
 * parameter with no type, and it is a scalar formula. An operand that can be a
 * list, such as a branch of an `If` or a `D` that was not computed, is what
 * gives a list. The operands of a formula that is a scalar, such as a norm, are
 * not read.
 */
function canBeListValue(d: Expression): boolean {
  const t = d.type.type;
  if (isListType(t)) return true;
  if (!isFunction(d) || typeof t === 'string' || t.kind !== 'union')
    return false;
  if (!t.types.some(isListType)) return false;
  return d.operator === 'D' || d.ops.some(canBeListValue);
}

/** The names that the condition of an `If` or of a `Which` in `d` reads. */
function conditionNames(d: Expression): string[] {
  return [...d.getSubexpressions('If'), ...d.getSubexpressions('Which')]
    .flatMap((e) => {
      if (!isFunction(e)) return [];
      return e.operator === 'If'
        ? [e.op1]
        : e.ops.filter((_, i) => i % 2 === 0);
    })
    .flatMap((condition) => condition.symbols);
}

/**
 * `run` on the formula `f`, with `names` bound to variables of a new scope, which
 * is the current scope during the call.
 *
 * A derivative in one variable of a Jacobian matrix reads the other variables
 * in the scope around it. In the new scope they are symbols with no value, and
 * not the parameters or the locals of the function that contains the matrix. A
 * name that an argument of that function supplies is the same variable.
 */
function withMatrixVariables<T>(
  f: Expression,
  names: ReadonlyArray<string>,
  run: (f: Expression) => T
): T {
  const ce = f.engine;
  const scope: Scope = { parent: ce.context.lexicalScope, bindings: new Map() };
  return ce._inScope(scope, () => {
    const variables = new Map<string, Expression>();
    for (const name of new Set(names)) {
      ce.declare(name, { type: 'unknown', inferred: true });
      markBinderVariable(scope, name);
      variables.set(name, ce._bindingSymbol(name, scope) ?? ce.symbol(name));
    }
    return run(
      rewriteWithBinders(f, (s, shadowed) =>
        shadowed?.has(s.symbol) ? s : (variables.get(s.symbol) ?? s)
      )
    );
  });
}

/**
 * The rows of the Jacobian matrix of `f`, a formula that is not a written
 * list, from its derivatives, one for each variable of `names`:
 * - one row of scalars, the gradient, when `f` is a scalar function;
 * - one row for each function when the value of `f` is a list, for example a
 *   call of a function with several statements. Each derivative is then a
 *   list, a column of the matrix.
 *
 * `undefined` when `f` can be a list and its derivatives do not give the
 * rows: a condition that is not decided between lists of different
 * lengths, a derivative with no closed form, or a function whose value is a
 * list of lists.
 */
function jacobianRowsOfFormula(
  f: Expression,
  names: string[],
  derivatives: ReadonlyArray<Expression>
): { isSystem: boolean; rows: ReadonlyArray<Expression>[] } | undefined {
  const isList = isFunction(f) && isListType(f.type.type);
  if (!isList && !derivatives.some(canBeListValue))
    return { isSystem: false, rows: [derivatives] };

  // `D` does not decide the condition of an `If`. The value of a list of
  // derivatives does, and it gives a list of `If` cells for a condition that
  // stays undecided when the branches have the same length. The variables and
  // the coefficients stay symbols, as in a derivative, except a coefficient
  // that a condition reads.
  if (derivatives.some((d) => !isFunction(d, 'List'))) {
    const ce = f.engine;
    const decided = new Set(derivatives.flatMap(conditionNames));
    const coefficients = derivatives
      .flatMap((d) => d.symbols)
      .filter((name) => !decided.has(name));
    const value = withValueShield(ce, [...names, ...coefficients], () =>
      ce.function('List', derivatives).evaluate()
    );
    if (!isFunction(value, 'List')) return undefined;
    derivatives = value.ops;
    // The condition selected a branch that is a scalar.
    if (!isList && !derivatives.some(canBeListValue))
      return { isSystem: false, rows: [derivatives] };
  }

  const columns: ReadonlyArray<Expression>[] = [];
  for (const d of derivatives) {
    if (!isFunction(d, 'List') || d.nops === 0) return undefined;
    if (d.ops.some(canBeListValue)) return undefined;
    columns.push(d.ops);
  }
  if (columns.some((column) => column.length !== columns[0].length))
    return undefined;
  return {
    isSystem: true,
    rows: columns[0].map((_, i) => columns.map((column) => column[i])),
  };
}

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
 * transcendental (`ln(2)`) so the exactness contract keeps that symbolic. A
 * numeric integral or limit that has no value yet stays as it is written
 * (`evaluateOpenExpression()`), because its evaluation gives `NaN`.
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
  return hasSymbolicTranscendental(f) || !f.isPure
    ? f
    : evaluateOpenExpression(f);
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
 * (`writesOwnVariable()`): `withFunctionForm()` reads `D(j ↦ a·j)`.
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
    { capture: true }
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
      { capture: true }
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

/**
 * The closed form `limit` of a limit, with 0 in place of each product of 0
 * whose value is a finite number, and with the parts that hold such a product
 * evaluated again: `cos(0w)` is 1.
 *
 * `symbolicLimit()` keeps the product of 0 and a coefficient that has a value
 * (`withZeroProductsKept()`), because the coefficient can be infinite at that
 * value. The values are visible here, so the product decides: `0w` is 0 when
 * `w` is 3, and `0ln(k)` stays when `k` is 0. The other coefficients stay
 * symbols, and the other products of 0 are kept.
 *
 * Each part is evaluated after its operands, so that `cos(0w)` is 1 also next to
 * an integral with no closed form, where `foldReplacedValue()` does not evaluate
 * the whole. A part that calls a function or iterates is left to the last call of
 * `foldReplacedValue()`, which knows the branches of the `If` around it. A
 * quotation is kept as it is.
 */
function foldFiniteZeroProducts(limit: Expression): Expression {
  const folded = rewriteWithBinders(
    limit,
    (symbol) => symbol,
    undefined,
    false,
    undefined,
    (app, ops, shadowed) => {
      if (!isFunction(app)) return undefined;
      // An index has no value here: a term of the sum of `0ln(j)` has none
      // at `j = 0`.
      if (shadowed && app.symbols.some((name) => shadowed.has(name)))
        return undefined;
      if (
        isLibraryOperator(app, 'Multiply') &&
        app.ops.some((op) => isNumber(op) && op.isSame(0))
      ) {
        // The exact value, not `N()`: `tan(k)` is infinite when `k` is `π/2`,
        // and its approximation is a large finite number.
        const value = app.evaluate();
        if (isNumber(value) && value.isFinite === true) return value;
      }
      // The walk itself rebuilds a node that has a scope, and one that is held.
      if (
        app.localScope ||
        !app.isCanonical ||
        ops.every((op, i) => op === app.ops[i]) ||
        callsOrIterates(app)
      )
        return undefined;
      return withZeroProductsKept(() =>
        foldReplacedValue(
          app,
          withCallableBinding(app, () => app.engine.function(app.operator, ops))
        )
      );
    },
    undefined,
    undefined,
    {
      keep: (node) =>
        isLibraryOperator(node, 'Hold') || isLibraryOperator(node, 'Quote'),
    }
  );
  if (folded === limit) return limit;
  return withZeroProductsKept(() => foldReplacedValue(limit, folded));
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
 * At an infinite point, the asymptotic expansion of the function gives the limit
 * when it has one (`limitByExpansionAtInfinity()`), and no sample is used.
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

  // At infinity, the samples can stop before the terms that decide the limit
  // are the largest: `5 + 1/ln(x)`, or `x/(10^20 + x)`. The body is read
  // outside its literal, where a variable named `e` or `i` is the constant.
  const parameter =
    target === Infinity && isFunction(f, 'Function') && f.nops === 2
      ? f.op2
      : undefined;
  const variable = parameter && functionLiteralParameterName(parameter);
  if (parameter && variable && !isLibraryConstantName(engine, variable)) {
    const body = liftIntegrand(f);
    let limit: Expression | undefined;
    if (!mirrored) {
      const tail = removeEventualCaps(body, variable);
      if (tail !== body) f = engine.function('Function', [tail, parameter]);
      limit = boundedRemainderRatio(tail, variable, engine);
    }
    if (body.unknowns.every((name) => name === variable))
      limit ??= limitByExpansionAtInfinity(body, variable, x, engine);
    const value = limit?.N();
    if (value !== undefined && isNumber(value) && value.isNaN !== true) {
      const { re, im } = value;
      return engine.number(
        engine._inexactNumericValue(im === 0 ? re + 0 : { re, im })
      );
    }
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
        'A function of one variable alone supplies the variable, and the result',
        'is a function: `D(t => t^2)` → `t => 2t`.',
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
      type: ([body, ...variables], context) => {
        if (!body) return undefined;
        const { engine } = context;
        // The derivative of a function given alone is a function.
        const signature = body.type;
        if (
          variables.length === 0 &&
          typeof signature === 'object' &&
          signature.kind === 'signature' &&
          takesOneNumber(signature)
        )
          return BoxedType.forResult(
            {
              ...signature,
              optArgs: undefined,
              result: stripNumericRangesThroughAliases(signature.result),
            },
            engine._typeResolver
          );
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
        // With no variable, the function supplies it (`withFunctionForm()`).
        if (isFunctionSymbol && isSymbol(ops[0])) {
          const vars = ops.slice(1);
          if (vars.length === 0)
            return ce._fn('D', [ops[0].canonical], { scope });
          const fCall =
            callOfFormulaName('D', ops) ?? ce.function(ops[0].symbol, vars);
          return ce._fn('D', [fCall.canonical, ...vars], { scope });
        }

        // If the first argument is already a function call (e.g., f'(x)
        // parsed as ['D', ['f', 'x'], 'x']), use it directly rather than
        // wrapping in Function(Block(...)). The parameter of a function alone
        // is a variable.
        const op0 =
          (ops.length === 1 &&
          isFunction(ops[0], 'Function') &&
          ops[0].nops === 2
            ? canonicalFunctionLiteral(ops[0], { liftedBody: true })
            : undefined) ?? ops[0].canonical;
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
      ...functionCalculusEvaluation(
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
                      // A cellwise chain rule may depend on the ranks of
                      // operands hidden while computing the derivative.
                      (f.op1?.operator === 'Derivative' ||
                        (f.op1?.operator === 'Function' &&
                          f.ops.slice(1).some(mayBeMatrixValued)))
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
        '`fs` is a list of expressions, or an expression whose value is a',
        'list. Any other expression is the gradient case: the result is the',
        'flat vector [∂f/∂x₁, …, ∂f/∂xₙ].',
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

      ...formulaEvaluation((ops, options) => {
        const { engine: ce, expression, numericApproximation } = options;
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

        // A `List` operand is a system of functions. Anything else is a
        // single formula: a scalar function (the gradient case), or a call
        // whose value is a list (`jacobianRowsOfFormula()`).
        const isSystem = isFunction(target, 'List');
        let fs = isFunction(target, 'List') ? [...target.ops] : [target];
        if (fs.length === 0) return undefined;

        // D constructs a fresh quotation for each cell. Decline a row
        // with escape syntax inserted by a splice so it cannot run again.
        for (const f of fs) {
          if (
            !f.isValid ||
            (!isSymbol(f) && f.isCollection === true) ||
            hasQuotationRequests(f, true) ||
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
          if (paramDefault && paramDefault.join() !== names.join()) {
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
        const derivative = (f: Expression, n: string): Expression => {
          const v = ce.symbol(n);
          // A component of a system is already a formula, even if it
          // simplified to a single name. Do not read that name again.
          const body = isSymbol(f)
            ? (canonicalFunctionLiteralArguments(ce, [f, v]) ?? f)
            : f;
          return ce.function('D', [body, v]).evaluate();
        };

        // In a function or a block, the derivatives are computed in variables
        // of their own, then read at the variables around the matrix. A
        // derivative that stays a `D` has no formula to read there: it is
        // computed around the matrix, and keeps the point of the call.
        const row = (f: Expression): Expression[] | undefined => {
          if (expression?.localScope === undefined)
            return names.map((n) => derivative(f, n));
          const open = new Set<number>();
          const cells = withMatrixVariables(f, names, (own) => {
            const cells = names.map((n) => derivative(own, n));
            cells.forEach((d, i) => {
              if (isFunction(d, 'D')) open.add(i);
            });
            // A variable that is not a parameter or a local of the call stays
            // a symbol, also when the program gave it a value.
            const around = ce.context.lexicalScope.parent ?? undefined;
            const free = names.filter((name) => {
              const v = ce._inScope(around, () => ce.symbol(name));
              return (
                isSymbol(v) && parameterActivationValue(ce, v) === undefined
              );
            });
            const values = withValueShield(ce, free, () =>
              cells.map((d) =>
                rebindEscapingBinderResult(
                  ce,
                  d,
                  names,
                  numericApproximation,
                  expression
                )
              )
            );
            return values.every((x) => x !== undefined) ? values : undefined;
          });
          return cells?.map((d, i) =>
            open.has(i) ? derivative(f, names[i]) : d
          );
        };

        const matrix = (rows: ReadonlyArray<Expression>[]): Expression =>
          ce.function(
            'List',
            rows.map((r) => ce.function('List', r))
          );

        const results = fs.map((f) => {
          const cells = row(f);
          return cells && jacobianRowsOfFormula(f, names, cells);
        });
        if (!isSystem) {
          const result = results[0];
          if (result === undefined) return undefined;
          return result.isSystem
            ? matrix(result.rows)
            : ce.function('List', result.rows[0]);
        }
        // Each element of a system is one row, so it is a scalar function.
        const rows: ReadonlyArray<Expression>[] = [];
        for (const result of results) {
          if (result === undefined || result.isSystem) return undefined;
          rows.push(result.rows[0]);
        }
        return matrix(rows);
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
        'A function of one variable supplies the variable: `Integrate(f)` is an',
        'antiderivative, a function, and `Integrate(f, a, b)` is the integral',
        'of f from a to b.',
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
      signature:
        '(function, limits*) -> number | tensor | tuple | list<tuple> | function',
      examples: [
        'Integrate(x^2, x)',
        'Integrate(Sin(x), (x, 0, Pi))',
        'Integrate(t => t^2, 0, 1)',
      ],
      // By position: the limits are a rest parameter.
      parameters: [
        { description: 'The integrand.', sample: 'x => x^2' },
        {
          description:
            'The variable of integration, alone for an antiderivative or with its bounds as `(x, a, b)`; several limits give a multiple integral. After a function of one variable, the two bounds.',
        },
      ],
      // An integral where a lower or upper bound is a LIST
      // (`∫_{-∞}^{G} f(Z) dZ` with `G = [-1, 0, 1]`) is one integral per
      // element, and its value is the list of those integrals. This applies
      // to a single limit and to several limits alike: with several limits,
      // each element of the list gives one complete multiple integral, and
      // when more than one bound is a list, the lists are paired element by
      // element (`integralOfEachBound()`). Type it as a list so the type agrees with the value.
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
        // The antiderivative of a function given alone is a function.
        if (
          ops.length === 1 &&
          typeof sig === 'object' &&
          sig.kind === 'signature' &&
          takesOneNumber(sig)
        )
          return BoxedType.forResult(
            {
              ...sig,
              optArgs: undefined,
              result: integralTypeOf(integrandType),
            },
            engine._typeResolver
          );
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
        // each of its numbers (`integralOfEachBound`): a list of lists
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

        const limits = canonicalIntegralLimits(ce, ops.slice(1), scope);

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

        // The name of a function is the formula `f(x)`, as in `D(f, x)`.
        if (isSymbol(integrand) && integrand.canonical.type.matches('function'))
          integrand =
            callOfFormulaName('Integrate', [integrand, ...vars]) ?? integrand;

        let f =
          integrandWithOuterSlots(ce, integrand, vars) ??
          canonicalFunctionLiteral(
            integrand,
            // The parameter of a function, or a slot, is a bound variable.
            vars.length > 0 &&
              !isFunction(withoutParentheses(integrand), 'Function')
              ? { params: vars }
              : { liftedBody: true }
          );
        if (!f) return null;
        // The type of the integral reads the function.
        if (isSymbol(f) && isUnivariateFunction(f)) f = f.canonical;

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

        // The variables of a formula are chosen from its canonical body, and
        // those of a function literal are written in its limits before its
        // operands are bound (`nameIntegralLimits()`). In the two cases, each
        // limit names its variable in the canonical form.
        return ce._fn('Integrate', nameIntegralLimits([f, ...limits]));
      },

      ...functionCalculusEvaluation(
        (args, { engine: ce, numericApproximation, expression }) =>
          withSymbolicIntegrand(args, numericApproximation, expression, (ops) =>
            valueOfIntegral(
              new IntegralCall(
                ce,
                ops,
                numericApproximation ?? false,
                expression
              )
            )
          ),
        prepareIntegralInputs,
        { unevaluatedOperands: writtenLimits }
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
        'A function of one variable supplies the variable: Limit(f, a) and',
        'Limit(f, a, direction).',
        'When f is an expression, Limit(f, a) does not write the variable: it',
        'is the first, in sorted order (an uppercase letter before a lowercase',
        'one), of the symbols',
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
      ...functionCalculusEvaluation(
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
              const limit = limitOf(operand, x, numericApproximation, generic);
              return limit && foldFiniteZeroProducts(limit);
            }
            const closedForm = limitOf(operand, x, false, false);
            if (closedForm !== undefined)
              return foldFiniteZeroProducts(closedForm);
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
          const pair = (
            value: Expression,
            points?: ReadonlyArray<Expression>
          ) =>
            withParameterLists(engine, value, points?.length, {
              rowsOfPoints: points !== undefined && holdsRows(points),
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
            // of a matrix of points, the value is a row. A sum such as
            // `p + [1, 2]`, with a parameter `p` that can hold a list, is not
            // written as a list yet, but its value is one.
            const keepsForm = (v: Expression | undefined, i: number) =>
              (v !== undefined &&
                writesList(v, false) &&
                listElements(points[i]) === undefined) ||
              (!readsLists && isFunction(v, 'Tuple'));
            const limitNode = (point: Expression) =>
              engine._fn(
                'Limit',
                dir ? [operand, point, dir] : [operand, point]
              );
            // The limit at point `i` can hold a list that the formula writes,
            // beside a parameter list: `p·x + [2, 4]`. Entry `i` of that list
            // goes with the point. An entry that is a row is not taken: the
            // product of a parameter list and a matrix is not made of rows.
            // A formula that is a list has one limit for each entry.
            const isListFormula = isFunction(
              isFunction(formula, 'Block') && formula.nops === 1
                ? formula.op1
                : formula,
              'List'
            );
            const ownEntry = (v: Expression | undefined, i: number) => {
              if (
                !readsLists ||
                isListFormula ||
                isFunction(v, 'List') ||
                listElements(points[i]) !== undefined
              )
                return undefined;
              const reader = mappedEntryReader(
                engine,
                v ?? limitNode(points[i])
              );
              if (reader?.count !== points.length) return undefined;
              const entry = reader.entryAt(i);
              return writesList(entry, false) ? undefined : entry;
            };
            const limits: (Expression | undefined)[] = [];
            let isWhole = false;
            for (const [i, point] of points.entries()) {
              let v = known?.[i];
              const n = v?.N();
              if (!(n && isNumber(n) && n.isFinite === true))
                v = limitAt(point);
              const entry = ownEntry(v, i);
              limits.push(entry ?? v);
              if (entry === undefined && keepsForm(v, i)) {
                isWhole = true;
                break;
              }
            }
            if (
              !isWhole &&
              (readsLists ||
                whole !== undefined ||
                limits.some((v) => v !== undefined))
            ) {
              const list = engine.function(
                'List',
                limits.map((v, i) => v ?? limitNode(points[i]))
              );
              return readsLists ? pair(list, points) : list;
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
        const x = ops[1];
        // The name of a function is the formula `f(x)`, as in `D(f, x)`.
        const formula =
          isSymbol(ops[0]) && ops[0].canonical.type.matches('function')
            ? callOfFormulaName('Series', ops)
            : undefined;
        const f = (formula ?? ops[0])?.canonical;
        if (!f) return null;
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
                {
                  numericApproximation,
                  scope: expression?.localScope,
                  rowsOfPoints: holdsRows(points),
                }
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
