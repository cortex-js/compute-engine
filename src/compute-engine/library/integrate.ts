/** The evaluation of `Integrate`: the preparation of its bounds, the steps that
 *  give its value (`INTEGRAL_STEPS`), and the exact and numeric methods. The
 *  definition of the operator is in `calculus.ts`. */
import { pendingFormula } from '../boxed-expression/quotation.js';
import { integrateBooleRegion } from './boole-integrate.js';
import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import {
  collectionElementType,
  functionResult,
} from '../../common/type/utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import {
  rebindEscaping,
  liftIntegrand,
  inlineCallsAtVariables,
  hasSymbolicTranscendental,
  inlineLambdaApplications,
  holdsLiteralReadingTwice,
  namesReadByCalledFunctions,
  userFunctionLiteral,
  withValueShield,
  isValueDef,
  callsImpureHostOperator,
  formulaSymbols,
  valueDefinitionOfOccurrence,
} from '../boxed-expression/utils.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import {
  ANONYMOUS_SLOT_NAMES,
  freeAnonymousSlots,
  functionLiteralParameterName,
  functionLiteralParameterNames,
  isFunctionLiteralParameter,
} from '../boxed-expression/function-literal.js';
import { hasDefinedEffect } from '../boxed-expression/effects-of.js';
import { indefiniteIntegralVariables } from '../boxed-expression/binding-sites.js';
import { continuousDistributionClosedForms } from './distributions.js';
import { implicitVariableCandidatesAsWritten } from '../boxed-expression/implicit-variable-rule.js';
import {
  conditionalValue,
  restrictionParts,
  isRestriction,
} from '../boxed-expression/conditional-value.js';
import {
  binderBindingOf,
  boundVariableNamesInOperand,
  freeParts,
  mapFreeParts,
  markBinderVariable,
  readsActivationHalf,
  rewriteWithBinders,
  sameBindingDef,
} from '../boxed-expression/binders.js';
import {
  inFormulaCaller,
  isEnclosingCoefficient,
  valueIsHidden,
} from '../boxed-expression/hidden-values.js';
import { negatedArgument } from '../boxed-expression/negated-argument.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  applicable,
  canonicalFunctionLiteral,
  canonicalFunctionLiteralArguments,
  renameBinderCapturingValues,
} from '../function-utils.js';
import { tailReachesInfinity } from '../numerics/divergent-tail.js';
import { monteCarloEstimate } from '../numerics/monte-carlo.js';
import { rationalize } from '../numerics/rationals.js';
import { throwIfCallerCancellation } from '../../common/interruptible.js';
import { mixTags } from '../numerics/random.js';
import {
  adaptiveQuadrature,
  initialPanelsForDimensions,
  quadratureBeatsMonteCarlo,
} from '../numerics/gauss-kronrod.js';
import { blockValue } from '../symbolic/derivative.js';
import {
  MAX_SIZE_EAGER_COLLECTION,
  typeCouldBeCollection,
} from '../collection-utils.js';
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
import { exactSign } from '../symbolic/contour.js';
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
  occurrenceOf,
  symbolicExponentBaseZeros,
  symbolicPoleMayBeInside,
  type PoleVerdict,
} from '../symbolic/interior-pole.js';
import { symbolicLimit } from '../symbolic/limit.js';
import { freshSymbolName } from '../symbolic/solver-utils.js';
import { canonicalLimitsSequence } from './utils.js';
import {
  asWrittenList,
  holdsRows,
  isDimensionError,
  isLongList,
  listElements,
  listLengthError,
  mappedListLength,
  mapsOperand,
  readsParameterList,
  splitLongLists,
  withParameterLists,
} from './parameter-lists.js';
import { implicitCompile } from '../implicit-compile.js';
import { withSeparateCanonicalReads } from '../boxed-expression/transient-canonical.js';
import {
  implicitIntegrationVariable,
  unusedVariableName,
} from '../boxed-expression/integration-variables.js';
import { holdsKindValue } from '../boxed-expression/residue-class.js';
import { isLibraryConstant, isLibraryOperator } from '../library-shadowing.js';
import {
  LIST_OF_ANY_TYPE,
  rebindVariablesOfResult,
  rebindEscapingBinderResult,
  renamedApartFromLists,
  variableOfLimit,
  integrationVariableNames,
  constantListReader,
  withParameterCalls,
  withOperandBindings,
  type IntegrationRange,
  enclosingRangesOf,
  enclosingRanges,
  withAssignedValues,
  listIntegrandShape,
  limitVariable,
  threadedListIntegrands,
  NO_BOUND_NAMES,
  shadowedCallsIn,
  inlineShadowedCalls,
  withoutParentheses,
  expandFormulaCalls,
  formulaVariableNames,
  readsNamesOfTwoBindings,
} from './calculus-formulas.js';
import {
  numericIntegrandParts,
  exactDivergenceOverLimits,
  exactDivergenceValue,
  withLogSpaceFallback,
  poleVerdictValue,
  interpretedSampler,
  integrandPartsOf,
  endpointHalves,
  trigProductParts,
  integrateRealPart,
} from './integrand-quadrature.js';

export const LIST_OF_LISTS_TYPE = parseType('list<list<any>>');
export const LIST_OF_LISTS_OF_LISTS_TYPE = parseType('list<list<list<any>>>');
export const EMPTY_LIST_TYPE = parseType('list<never>');

/** The operands of `Integrate` with each bound replaced by its value, in the
 * scope where the bound is written (`boundValueInCaller()`). The bounds are
 * evaluated here only: the reductions and the quadrature read the values, and
 * hide the names of the integration variables, which the values do not read.
 * The values are exact also under `N()`, except those of a sum, a product or an
 * integral: a bound `2π` selects the residue method, and the quadrature takes
 * the decimal value of an exact number.
 *
 * The integral stays unevaluated when the value of a bound cannot be told
 * apart from an integration variable. That bound is then left as written, so
 * its effects run again when the result is evaluated. The other bounds with an
 * effect keep their values. */
export function* prepareIntegralInputs(
  ops: readonly Expression[]
): Generator<
  Expression | { exact: Expression },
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

/**
 * The value of the bound `bound` of the limit at index `k` of
 * `Integrate(...ops)`, with the integration variables `variables`, computed
 * once in the caller. A name in the bound that the integral binds is the
 * variable of an enclosing limit and stays a symbol; any other name is read in
 * the caller, also when it is spelled as a variable: with `x := 5`, the upper
 * bound of `∫₀ˣ 2x dx` is `5`.
 *
 * A function that the bound calls can read a global by the name of a variable
 * that is also in the arguments of the call: with `x := 5` and `h := t ↦ x +
 * t`, the bound `h(x)` of `Limits(y, 0, h(x))` after `Limits(x, 0, 1)` is `5 +
 * x`, where `5` is the global `x` and `x` is the variable. The two are told
 * apart by name here: the occurrences of the variable in the bound are renamed
 * to a fresh symbol, the bound is computed, and the fresh symbol is renamed
 * back.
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
): Generator<
  Expression | { exact: Expression },
  Expression | undefined,
  Expression
> {
  const written = bound.canonical;
  if (isNumber(written) || sym(written) === 'Nothing') return written;
  const effectful = hasDefinedEffect(bound);
  const read = namesReadByCalledFunctions(written);
  const ce = written.engine;
  const limits = ops.slice(1);

  // A symbol of the bound is a variable of the integral when it has the binding
  // of a variable that a limit names, or the name of a variable that an outer
  // limit takes from an integrand that is a single name. Another symbol of the
  // same name (the upper bound of `∫₀ᵏ k dk`) is read in the caller.
  const implicit = limits
    .slice(0, k)
    .map((l, i) => (limitVariable(l) ? undefined : variableOfLimit(ops, i)));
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

  // The exact value of a long sum can take much more time than its decimal
  // value, and no route needs it under `N()`. A function with an effect can
  // have a value under `N()` only, and must not run again for each route.
  const result = yield effectful || renamed.has(['Sum', 'Product', 'Integrate'])
    ? renamed
    : { exact: renamed };
  let value = withCallerValues(withListsWrittenOut(ce, result), variables);
  // The names of the enclosing variables, without one that keeps its name in
  // a bound with an effect. Each occurrence of the others was renamed, so one
  // of these names in `value` is the symbol of the caller, and it has no
  // value. It comes from the body of a called function, or from the value of a
  // name: with `a := x`, `a` and `k(a)` hold the global `x`.
  const outer = [...limits.keys()]
    .slice(0, k)
    .map((i) => variableOfLimit(ops, i))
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
  if (fresh.size === 0) return value;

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
    shadowed?.has(s.symbol) || !variables.includes(s.symbol) ? s : s.evaluate()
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

/** The bounds of each of the `limits`, whose values are computed
 * (`prepareIntegralInputs()`), with a list written out. `undefined` for an
 * operand that is not a `Limits`. */
function listedBounds(
  ce: ComputeEngine,
  limits: ReadonlyArray<Expression>
): (Expression[] | undefined)[] {
  return limits.map((l) =>
    isFunction(l, 'Limits')
      ? [l.op2, l.op3].map((b) =>
          sym(b) === 'Nothing' ? b : asWrittenList(ce, b)
        )
      : undefined
  );
}

/** The `limits` for the element `i` of the list bounds: `bounds` is their
 * `listedBounds()`. A bound that is not a list stays as it is. */
function limitsAtElement(
  ce: ComputeEngine,
  limits: ReadonlyArray<Expression>,
  bounds: ReadonlyArray<ReadonlyArray<Expression> | undefined>,
  i: number
): Expression[] {
  return limits.map((l, k) => {
    const b = bounds[k];
    if (!isFunction(l, 'Limits') || b === undefined) return l;
    const [lo, hi] = b.map((x) =>
      isFunction(x, 'List') ? asWrittenList(ce, x.ops[i]) : x
    );
    return ce.function('Limits', [l.op1, lo, hi]);
  });
}

/** The prepared operands `ops` of the integral `expression` with its bounds as
 * written, except a bound with an effect, which keeps its value. */
export function writtenLimits(
  ops: ReadonlyArray<Expression>,
  expression: Expression | undefined
): ReadonlyArray<Expression> {
  if (!isFunction(expression)) return ops;
  return ops.map((op, i) => {
    const limit = expression.ops[i];
    if (!isFunction(op, 'Limits') || !isFunction(limit) || op === limit)
      return op;
    const bounds = limit.ops.map((b, j) =>
      j > 0 && hasDefinedEffect(b) ? op.ops[j] : b
    );
    return bounds.every((b, j) => b === limit.ops[j])
      ? limit
      : op.engine._fn('Limits', bounds);
  });
}

/**
 * The value `value` of the integral `expression` with the prepared operands
 * `ops`. In an integral over the same limits, also one nested in another or an
 * element of a list or a tuple, the bounds are the ones of `expression` again,
 * so that it reads the names of the caller when it is evaluated later: with
 * `a := 5`, `∫₁ᵃ xˣ dx` stays `∫₁ᵃ xˣ dx`. A bound with an effect keeps its
 * value, and so do the bounds of the integral for one element of a list bound,
 * which is not one of the limits.
 */
function withWrittenBounds(
  value: Expression | undefined,
  ops: ReadonlyArray<Expression>,
  expression: Expression | undefined
): Expression | undefined {
  if (!isFunction(expression)) return value;
  const limits = writtenLimits(ops, expression).slice(1);
  if (!value) {
    // The integral stays unevaluated. An effect that ran does not run again.
    if (limits.every((l, i) => l === expression.ops[i + 1])) return undefined;
    return expression.engine._fn('Integrate', [expression.op1, ...limits], {
      scope: expression.localScope,
    });
  }
  // The limits are compared by their form: a name in a limit that was built
  // again can have another binding, which `isSame()` tells apart.
  const formOf = (l: Expression) => JSON.stringify(l.json);
  type Written = { form: string; limit: Expression };
  const written: Written[] = [];
  const restore = (
    node: Expression,
    left: ReadonlyArray<Written>
  ): Expression => {
    if (left.length === 0 || !isFunction(node)) return node;
    const ce = node.engine;
    if (node.operator === 'List' || node.operator === 'Tuple') {
      const elements = node.ops.map((x) => restore(x, left));
      return elements.every((x, i) => x === node.ops[i])
        ? node
        : ce.function(node.operator, elements);
    }
    if (node.operator !== 'Integrate') return node;
    // Each limit is put back once, the outermost first: an integral that is
    // written in the integrand can have the same limits.
    const rest = [...left];
    const limits = node.ops.slice(1).map((l) => {
      const form = formOf(l);
      const k = rest.findIndex((x) => x.form === form);
      return k < 0 ? l : rest.splice(k, 1)[0].limit;
    });
    const inner = liftIntegrand(node.op1);
    const integrand = isFunction(inner, 'Integrate')
      ? restore(inner, rest)
      : inner;
    if (integrand === inner && limits.every((l, i) => l === node.ops[i + 1]))
      return node;
    return ce.function('Integrate', [
      integrand === inner ? node.op1 : integrand,
      ...limits,
    ]);
  };
  if (!['Integrate', 'List', 'Tuple'].includes(value.operator)) return value;
  limits.forEach((limit, i) => {
    if (limit !== ops[i + 1]) written.push({ form: formOf(ops[i + 1]), limit });
  });
  return restore(value, written);
}

/** `value` with each list in it written out, when it is not too long: the
 * elements of a lazy list (`Map(g, Range(1, 3))`) are computed here. A list of
 * more than `MAX_SIZE_EAGER_COLLECTION` elements stays lazy, because the
 * integral over it is a lazy list too (`integrateLongLists()`), unless it has an
 * effect, which must run once. */
function withListsWrittenOut(ce: ComputeEngine, value: Expression): Expression {
  if (
    !isFunction(value, 'List') &&
    isListBound(value) &&
    (value.count ?? 0) > MAX_SIZE_EAGER_COLLECTION &&
    isTransitivelyPure(value)
  )
    return value;
  const list = asWrittenList(ce, value);
  if (!isFunction(list, 'List')) return value;
  const rows = list.ops.map((x) => withListsWrittenOut(ce, x));
  return rows.every((x, i) => x === list.ops[i])
    ? list
    : ce.function('List', rows);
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
 *
 * With `variables`, the variables of the program that hold a list are replaced
 * too.
 */
function withConstantLists(
  ce: ComputeEngine,
  body: Expression,
  variables = false
): Expression {
  const listOf = constantListReader(ce, variables);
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
          l.ops.slice(1).some((b) => isListBound(b) && !isShortList(b))
      ))
  )
    return undefined;

  // The bounds are values already (`prepareIntegralInputs()`), so a later
  // assignment does not change an element.
  const bounds = limits.flatMap((l) =>
    (l as Expression & FunctionInterface).ops.slice(1)
  );
  const hasListBound = bounds.some(
    (b) => b.isIndexedCollection && !isFunction(b, 'Tuple')
  );

  // Each element of a list or a tuple has an integral of its own.
  if (isWritten) {
    if (hasListBound) return null;
    return ce.function(
      formula.operator,
      formula.ops.map((e) => valueOf(componentIntegral(ce, e, limits)))
    );
  }

  const hasLongBound = bounds.some(isLongList);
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
      const exact = ce.function('Integrate', [integrand, ...limits]).evaluate();
      if (!exact.has('Integrate')) return exact.N();
    }
    if (!isLazy || asOneClosedForm) return undefined;
  }

  const parts = split(formula, bounds, holdsNoLongList);
  if (!parts) {
    if (!holdsNoLongList) return parts;
    // The lengths are compared here, before the elements of a lazy list are
    // computed.
    const counts = [...limits]
      .reverse()
      .flatMap((l) =>
        (l as Expression & FunctionInterface).ops
          .slice(1)
          .flatMap((b) => (isListBound(b) ? (b.count ?? []) : []))
      );
    const other = counts.find((n) => n !== counts[0]);
    if (other !== undefined)
      return ce.error('incompatible-dimensions', `${counts[0]} vs ${other}`);
    // A list that can be written out has one integral for each element
    // (`integralOfEachBound()`).
    return parts === null && hasLongBound ? null : undefined;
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
          componentIntegral(ce, f, limits).evaluate().isFinite === true
      )
    ) {
      if (!numericApproximation) return undefined;
      // The quadrature cannot sample the whole list.
      const exact = ce.function('Integrate', [integrand, ...limits]).evaluate();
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
    ...limits.map((l, i) =>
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
    const def = valueDefinitionOfOccurrence(s);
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
  return partsOfClosedForm(ce, value).some((part) => {
    const written = withConstantValues(ce, part, variables);
    if (written === part || !isTransitivelyPure(part)) return false;
    // `arctan(1/c)` at zero is an error as soon as it is written.
    if (part.isValid && !written.isValid) return true;
    return lacksFiniteValue(written);
  });
}

/** The parts of `value`, an integral, that must each have a finite value: the
 * formula and the integrand of each integral with no closed form in it. */
function partsOfClosedForm(ce: ComputeEngine, value: Expression): Expression[] {
  // The evaluation of an integral with no closed form would integrate again:
  // a number stands for it. Its integrand is checked on its own, since it can
  // be the closed form of an inner integral.
  const parts = [value];
  if (value.has('Integrate'))
    for (const e of value.getSubexpressions('Integrate'))
      if (isFunction(e)) parts.push(liftIntegrand(e.op1));
  return parts.map((e) =>
    !e.has('Integrate')
      ? e
      : rewriteWithBinders(
          e,
          (s) => s,
          undefined,
          false,
          undefined,
          (app) => (app.operator === 'Integrate' ? ce.Pi : undefined)
        )
  );
}

/** True when the exact or the approximate value of `e` has a part with no finite
 * value (`hasPartWithoutValue()`). */
function lacksFiniteValue(e: Expression): boolean {
  const exact = e.evaluate();
  return hasPartWithoutValue(exact) || hasPartWithoutValue(exact.N());
}

/** The operands `ops` of an integral with each call of a user function in the
 * integrand replaced by the body of the function, or `undefined` when there is
 * no such call. A list that a call receives is not known to be read element by
 * element, but a list in the body is: `x^n` for `h(x, n)`. */
function withCallsInlined(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> | undefined {
  const formula = liftIntegrand(ops[0]);
  const inlined = inlineLambdaApplications(formula);
  if (inlined === formula || inlined.isSame(formula)) return undefined;
  const integral = ce.function('Integrate', [inlined, ...ops.slice(1)]);
  return isFunction(integral, 'Integrate') ? integral.ops : undefined;
}

/**
 * `whole`, the closed form `value` of the integral of `ops` with the lists of
 * the parameters of the running call in it, or a list with one integral for each
 * element of these lists, when the closed form has no finite value for one of
 * them. With `f(n) = ∫₁² xⁿ dx`, the closed form `(2^(n + 1) − 1)/(n + 1)` has no
 * value for the element −1 of `f([-1, 2])`, whose integral is `ln(2)`.
 *
 * `integrate` gives the integral for one element. An element of a definite
 * integral with a value keeps it, and is not integrated again. The value of an
 * antiderivative is only used for the test, since it can hold the value of the
 * integration variable. Each entry of a tuple or of a list that the integrand
 * writes is an integral of its own.
 */
function withValueAtElements(
  ce: ComputeEngine,
  value: Expression,
  whole: Expression,
  ops: ReadonlyArray<Expression>,
  integrate: (ops: ReadonlyArray<Expression>) => Expression | undefined,
  options: Parameters<typeof withParameterLists>[3]
): Expression {
  const limits = ops.slice(1);
  const integrand = withCallsInlined(ce, ops)?.[0] ?? ops[0];
  const formula = liftIntegrand(integrand);
  if (isFunction(formula, 'Tuple') || isFunction(formula, 'List')) {
    if (!isFunction(whole, formula.operator) || whole.nops !== formula.nops)
      return whole;
    const entries = whole.ops.map((x, i) => {
      const entry = componentIntegral(ce, formula.ops[i], limits);
      return isFunction(entry)
        ? withValueAtElements(ce, x, x, entry.ops, integrate, options)
        : x;
    });
    return entries.every((x, i) => x === whole.ops[i])
      ? whole
      : ce.function(formula.operator, entries);
  }
  if (!readsParameterList(ce, formula)) return whole;
  const count = mappedListLength(ce, formula);
  if (!count) return whole;
  const general =
    isFunction(whole, 'List') && whole.nops === count
      ? whole
      : withParameterLists(ce, value, count, options);
  if (!isFunction(general, 'List')) return whole;
  const lacksValue = general.ops.map(
    (e) =>
      isTransitivelyPure(e) && partsOfClosedForm(ce, e).some(lacksFiniteValue)
  );
  if (!lacksValue.includes(true)) return whole;
  const isDefinite = limits.every(
    (l) => isFunction(l, 'Limits') && sym(l.op2) !== 'Nothing'
  );
  let index = 0;
  return (
    withParameterLists(ce, integrand, count, {
      scope: options.scope,
      each: true,
      compute: (e) => {
        const i = index++;
        const known = general.ops[i];
        if (isDefinite && !lacksValue[i] && !known.has('Integrate'))
          return known;
        return (
          integrate([e, ...limits]) ?? ce.function('Integrate', [e, ...limits])
        );
      },
    }) ?? whole
  );
}

/**
 * `value`, the integral of a formula that keeps the names of the constants of
 * the program, or `again()`, the integral of the formula with the values of
 * these constants, when `value` has no finite value for them
 * (`lacksValueAtConstants()`), or, with `retriesOpen`, when it is not a closed
 * form: it is `undefined`, or a part of it is an integral. With no closed form
 * for the values either, the integral keeps the names. Each element of a list
 * or of a tuple is an integral of its own: an element that has a value keeps
 * the names.
 */
function withValueAtConstants(
  value: Expression | undefined,
  lacksValue: (value: Expression) => boolean,
  again: () => Expression | undefined,
  retriesOpen: boolean
): Expression | undefined {
  if (!isFunction(value, 'List') && !isFunction(value, 'Tuple')) {
    if (value && lacksValue(value)) return again();
    if (!retriesOpen || (value && !value.has('Integrate'))) return value;
    const closed = again();
    return closed && !closed.has('Integrate') ? closed : value;
  }
  let list: { value: Expression | undefined } | undefined;
  const ops: Expression[] = [];
  for (const [i, op] of value.ops.entries()) {
    const element = withValueAtConstants(
      op,
      lacksValue,
      () => {
        list ??= { value: again() };
        return isFunction(list.value, value.operator) &&
          list.value.nops === value.nops
          ? list.value.ops[i]
          : undefined;
      },
      retriesOpen
    );
    if (element === undefined) return list?.value;
    ops.push(element);
  }
  return list === undefined
    ? value
    : value.engine.function(value.operator, ops);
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
 * When the integral has no closed form, or has one with no value for the values
 * of the constants of the program, of the loop indices and of the locals
 * (`lacksValueAtConstants()`), the integral is computed again with these values
 * in the integrand: with `const c = -1`, `∫₁² x^c dx` is `ln(2)` and
 * `∫₀¹ x^c dx` is `+∞`, and the integral of `cos(k·r)` is `r` for the index
 * `k = 0`, not `sin(0r)/0`. */
export function withSymbolicIntegrand(
  ops: readonly Expression[],
  numeric: boolean | undefined,
  expression: Expression | undefined,
  integrate: (prepared: readonly Expression[]) => Expression | undefined
): Expression | undefined {
  const value = symbolicIntegral(ops, numeric, expression, integrate);
  return withWrittenBounds(
    value && isFunction(value, 'List') ? withDecidedElements(value) : value,
    ops,
    expression
  );
}

/** The list `value` of integrals, with the condition of an element
 * (`If(0 < √(s⁻²), …)`) decided with the values of its symbols, which are hidden
 * while an integral is computed. An operator that maps over the list, as in
 * `2·∫₀^{[1, 2]} f dx`, does not evaluate the elements again, as it does the
 * value of one integral. A condition that is false stays, as it does in the
 * value of one integral: the closed form is not the one for these values, and
 * the integral can still have a value. */
function withDecidedElements(
  value: Expression & FunctionInterface
): Expression {
  const ops = value.ops.map((x) =>
    isFunction(x, 'List')
      ? withDecidedElements(x)
      : isFunction(x, 'If') &&
          isTransitivelyPure(x) &&
          sym(x.op1.evaluate()) === 'True'
        ? x.op2.evaluate()
        : x
  );
  return ops.every((x, i) => x === value.ops[i])
    ? value
    : value.engine.function('List', ops);
}

/** The value of `withSymbolicIntegrand()`, with the prepared bounds. */
function symbolicIntegral(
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
    // The search for a closed form computes other integrals, and so does an
    // integral of an integral. The value of a constant in only one of them would
    // be mixed with its name in the others, so only the outer integral is
    // computed again when it has no closed form. An integral in the operand of
    // `D` or `Solve`, which hides these values too, is not computed again.
    const isPartOfFormula = [...(hidden ?? [])].some((name) => {
      const def = ce.lookupDefinition(name);
      return (
        isValueDef(def) &&
        (valueIsHidden(def.value) || isEnclosingCoefficient(def.value))
      );
    });
    let value = hidden ? compute(prepared) : integral(prepared);
    if (hidden) {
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
          return written === formula ? undefined : compute([written, ...rest]);
        },
        !isPartOfFormula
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
      if (!readsLists || sym(b) === 'Nothing') return b;
      const value = asWrittenList(ce, b);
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
    // With a list bound, a variable of the program that holds a list is read as a
    // constant: with `q := [1, 2]`, the integral of `q·t` up to `[1, 2]` is
    // `[1/2, 4]`. An element such as `2q` would be a list when it is read again.
    const hasListBound = listedBounds(ce, limits).some((limit) =>
      limit?.some((b) => isFunction(b, 'List'))
    );
    let written = withConstantLists(ce, body, hasListBound);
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
  const options = {
    numericApproximation: numeric,
    scope: expression?.localScope,
  };
  const total = count;
  if (total === undefined) {
    const value = compute();
    if (value === undefined) return undefined;
    // The end of the call puts the lists in an antiderivative.
    const whole = readsLists
      ? (withParameterLists(ce, value, undefined, options) ?? value)
      : value;
    // With no list in the running call, the integrand is not built again: that
    // reads the value of a constant, which can call a function of the host.
    const holdsList = [...names].some((name) => {
      const def = ce.lookupDefinition(name);
      return (
        isValueDef(def) &&
        readsActivationHalf(def.value) &&
        listElements(def.value.value) !== undefined
      );
    });
    if (!holdsList) return whole;
    return withValueAtElements(
      ce,
      value,
      whole,
      [body, ...prepared],
      (element) => run(element, names),
      options
    );
  }
  const pair = ([integrand, ...limits]: ReadonlyArray<Expression>) =>
    integralsOverPairedLists(ce, integrand, limits, expression, false);
  const paired = pair([body, ...prepared]);
  if (paired !== undefined) return paired;
  const inlined = withCallsInlined(ce, [body, ...prepared]);
  const pairedInBody = inlined && pair(inlined);
  if (pairedInBody !== undefined) return pairedInBody;
  // An operator reads a whole list (`Sort(p)`): the lists are put in the closed
  // form.
  const value = compute();
  const rowsOfPoints = prepared.some(
    (l) => isFunction(l, 'Limits') && l.ops.slice(1).some(isMatrixBound)
  );
  return (
    value &&
    (withParameterLists(ce, value, total, { ...options, rowsOfPoints }) ??
      value)
  );
}

/** True when the bound `b`, with a list written out, is a list with a row. */
function isMatrixBound(b: Expression): boolean {
  return isFunction(b, 'List') && holdsRows(b.ops);
}

/** One integral of `integrand` for each element of the list bounds of `limits`,
 * in which a symbol of `integrand` that holds a list has its element of the same
 * position. With a matrix, element `i` goes with row `i`, and the integral over
 * the row pairs the two again. Lists of different lengths are an error.
 * `undefined` when no bound is a list, or when the elements cannot be put in
 * (`withParameterLists()`). */
function integralsOverPairedLists(
  ce: ComputeEngine,
  integrand: Expression,
  limits: ReadonlyArray<Expression>,
  expression: Expression | undefined,
  numericApproximation: boolean
): Expression | undefined {
  const bounds = listedBounds(ce, limits);
  const count = lengthOfListBounds(ce, bounds);
  if (count === undefined) return undefined;
  if (typeof count === 'object') return count.error;
  const integrals = Array.from({ length: count }, (_, i) =>
    ce.function('Integrate', [
      integrand,
      ...limitsAtElement(ce, limits, bounds, i),
    ])
  );
  const whole = ce.function('Integrate', [integrand, ...limits]);
  return (
    listLengthError(ce, whole, count) ??
    withParameterLists(ce, ce.function('List', integrals), count, {
      scope: expression?.localScope,
      each: true,
      rowsOfPoints: bounds.some((limit) => limit?.some(isMatrixBound)),
      compute: (e) => e.evaluate({ numericApproximation }),
    })
  );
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

/** Collect the kinks of `expr` in `variable` (see `IntegrandKink`). An `Abs`
 * or `Sign` whose argument is not linear in the variable is not collected;
 * its own argument is still searched. Only the parts where the variable is
 * free are searched (`freeParts()`): in `∫_0^1 (∫_{−a}^{a} |x| cos x dx) dx`,
 * the `|x|` belongs to the inner integral. */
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
  for (const part of freeParts(expr, variable))
    collectIntegrandKinks(part, variable, out);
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
      const ops = mapFreeParts(e, variable, resolve);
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
        // The symbol of the exponent, not a new one: in the body of `f(n, b)`,
        // the `b` of the argument in `f(b, 2)` is not the parameter `b`.
        const unknown = occurrenceOf(exponent, unknowns[0]);
        if (unknown !== undefined)
          return ce.function('NotEqual', [unknown, at]);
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
 * variable. The value is `c·(upper − lower)`, where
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
 * The type of the integral of an integrand of type `t`. An integrand whose
 * value is a list (`∫ [x, 2x] dx`) gives one integral per element, so the
 * integral of a list is a list of the same shape, with number elements. Any
 * other integrand gives a number.
 */
export function integralTypeOf(t: Readonly<Type> | undefined): Type {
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
 * The canonical limits of `Integrate(f, ...clauses)`.
 *
 * A symbol such as `i` or `e` is replaced by the value of its library constant
 * when it is made canonical, unless a scope binds its name. The scope of the
 * operator, `scope`, binds only the variable that the first limit names before
 * the limits are made canonical. When another limit has a variable with the
 * name of a constant, its name is declared in `scope` after its own limit, so
 * that the bounds of the later limits read the variable: in
 * `Integrate(Function(1, x, i, y), Limits(x, 0, 1), Limits(i, 0, 1), Limits(y,
 * 0, i))`, the last bound is the parameter `i`. The bounds of a limit are
 * outside the scope of its variable, so they still read the constant.
 */
export function canonicalIntegralLimits(
  ce: ComputeEngine,
  clauses: ReadonlyArray<Expression>,
  scope: Scope | undefined
): Expression[] {
  const limits = canonicalLimitsSequence(clauses, { engine: ce });
  if (scope === undefined) return limits;

  const names = limits.map((l) =>
    isFunction(l, 'Limits') ? limitVariable(l) : undefined
  );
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
      return limit;
    });
  } finally {
    scope.noAutoDeclare = wasNoAutoDeclare;
  }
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
  // bound that refers to an outer integration variable.
  const names = limits.flatMap((l) => limitVariable(l) ?? []);
  // Every name a parameter binds: an annotated parameter, a parameter with
  // a default value and a destructuring pattern are read through their
  // wrappers.
  if (isFunction(integrand, 'Function'))
    for (const p of integrand.ops.slice(1))
      names.push(...functionLiteralParameterNames(p));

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
        return integrateTupleIntegrand(ce, value, limits, numericApproximation);
      // Two lists of different lengths in the integrand.
      if (isDimensionError(value)) return value;
      // The value of a long list expression is a lazy collection.
      elements = listElements(value);
      if (elements === undefined) return undefined;
    }
    const count = elements.length;

    // A list bound is paired with the integrand.
    const bounds = listedBounds(ce, limits);
    for (const b of bounds.flatMap((bs) => bs ?? []))
      if (isFunction(b, 'List') && b.nops !== count)
        return ce.error('incompatible-dimensions', `${count} vs ${b.nops}`);

    const results = elements.map((element, i) => {
      const integral = componentIntegral(
        ce,
        element,
        limitsAtElement(ce, limits, bounds, i)
      );
      return numericApproximation ? integral.N() : integral.evaluate();
    });
    return ce.function('List', results);
  });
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

  // The length of the list bounds.
  let count: number | undefined;
  const bounds = listedBounds(ce, limits);
  for (const b of bounds.flatMap((bs) => bs ?? [])) {
    if (!isFunction(b, 'List')) continue;
    if (count === undefined) count = b.nops;
    else if (count !== b.nops)
      return ce.error('incompatible-dimensions', `${count} vs ${b.nops}`);
  }

  const limitsAt = (i: number) => limitsAtElement(ce, limits, bounds, i);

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
  // The variables given to the limits that name none. The integrand does not
  // depend on them.
  const constantVars = new Set<string>();
  for (const l of limits) {
    if (!isFunction(l)) return undefined;
    let v = sym(l.op1);
    // The integrand is constant in the dimension of a limit that names no
    // variable: the dimension gets a variable that the integrand does not
    // read.
    if (v === 'Nothing') {
      v = unusedVariableName([f, ...limits], constantVars);
      constantVars.add(v);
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
    inlineCallsAtVariables(
      isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr,
      vars
    ),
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
  // Whether the integrand had an infinite value, and whether the quadrature of
  // a level over an infinite range was then not a number (see `integrateDim`).
  let infiniteSample = false;
  let overflow = false;
  // The value of the exact route for a divergence or an overflow with no sign,
  // on an infinite range (`∫₀^∞ ∫₀² y dy dx`) or at a pole whose sign depends
  // on another variable (`∫₀¹ ∫₀¹ y/x dy dx`), as for one limit
  // (`quadratureOverLimit`). `undefined` when it gives none. It gets the values
  // of the assigned symbols, since it keeps their names (`+∞·b`). A bound is
  // passed as written, since a rounded bound can hide that an inner integral is
  // 0 (`∫₀^√2 (3y² − 2) dy`), except when it must not be evaluated again
  // (`Random()`) or has the name of a variable (see `mkBound`). The sign of the
  // inner integrals on the tail (`divergentTailSign`) is not used: an inner
  // integral that is 0 (`∫₀² x·(y − 1) dy`) is a rounding error that grows with
  // `x`.
  let exactValue: Expression | undefined | null = null;
  // The common sign of the inner levels that diverge, `undefined` when none
  // does. It is `0` when two of them have different signs, or when one is not
  // known because the integrand of the level changes sign. The integral can
  // then have no value, while the exact route gives an infinity:
  // `∫₀² ∫₀^∞ (y − ½) dx dy` is `−∞` for `y < ½` and `+∞` for `y > ½`.
  let innerSign: 1 | -1 | 0 | undefined;
  // The direction of the ranges from the second level to each level. A range
  // whose bound reads an outer variable can change direction with it.
  const directions: number[] = [];
  const exactDivergence = (): Expression | undefined => {
    if (innerSign === 0) return undefined;
    if (exactValue === null)
      exactValue = integrand.sawImaginary()
        ? undefined
        : exactDivergenceOverLimits(
            ce,
            isFunction(fnExpr, 'Function')
              ? ce.function('Function', [body, ...fnExpr.ops.slice(1)])
              : body,
            limits.map((l, d) => {
              if (!isFunction(l)) return l;
              const [lower, upper] = [l.op2, l.op3].map((b, i) => {
                const value = evaluatedBounds?.[d]?.[i];
                return value !== undefined &&
                  isNumber(value) &&
                  (b.has(vars) || !isTransitivelyPure(b))
                  ? value
                  : b;
              });
              return ce.function('Limits', [ce.symbol(vars[d]), lower, upper]);
            })
          );
    return exactValue;
  };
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
    // The last point where the integrand was infinite, at the innermost level.
    let infiniteAt: number | undefined;
    const g = (t: number): number => {
      argv[slots[dim]] = t;
      outerVals[dim] = t;
      if (dim === last) {
        const v =
          sampling > 0 ? integrand.uncached(jsf)(...argv) : jsf(...argv);
        if (v === Infinity || v === -Infinity) {
          infiniteSample = true;
          infiniteAt = t;
        }
        if (v > 0) innerPositive = true;
        if (v < 0) innerNegative = true;
        return v;
      }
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
    const bounded = Number.isFinite(span);
    directions[dim] =
      dim === 0 ? 1 : directions[dim - 1] * Math.sign(upper - lower);
    const innerDiverges = () => {
      if (dim === 0) return;
      let sign: 1 | -1 | 0 = 0;
      if (innerPositive !== innerNegative)
        sign = innerPositive === directions[dim] > 0 ? 1 : -1;
      innerSign = innerSign === undefined || innerSign === sign ? sign : 0;
    };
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
        innerDiverges();
        levelFailed();
      }
      return { estimate: NaN, error: NaN };
    }
    // The integrand overflows on an infinite range, as `y·eˣ` does on `x > 0`,
    // or on an interval of a finite one, as `eˣ` does on `0 < x < 800`. An
    // integrand that is infinite at one point only (`|x − ½|^(−½)`) can have a
    // finite integral.
    // When the innermost integrand is infinite on the tail, a finite
    // Monte-Carlo mean would be random (see `integrateRealPart`), and it would
    // be computed again at each outer node. The outermost level asks the exact
    // route before it samples the inner integrals, for the same reason.
    const overflows = (): boolean => {
      if (dim === last && bounded) {
        // The quadrature leaves out the panels where the integrand is
        // infinite, so its estimate can be finite.
        const at = infiniteAt;
        return (
          at !== undefined &&
          [-1e-6, 1e-6].every((x) => Math.abs(g(at + x * span)) === Infinity)
        );
      }
      if (Number.isFinite(gk.estimate)) return false;
      if (dim === last) return infiniteAt !== undefined;
      return bounded ? overflow : infiniteSample;
    };
    if (overflows()) {
      overflow = true;
      innerDiverges();
      if (
        (dim === last && (bounded || tailReachesInfinity(g, lower, upper))) ||
        (dim === 0 && firstPass && exactDivergence() !== undefined)
      ) {
        levelFailed();
        return { estimate: NaN, error: NaN };
      }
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
  if ((divergent || overflow || unconverged) && dependentPoles !== undefined)
    return ce.NaN;
  if ((divergent || overflow) && Number.isNaN(r.estimate)) {
    const exact = exactDivergence();
    if (exact !== undefined) return exact;
  }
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
export function integrandWithOuterSlots(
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
export function implicitLiteralParameters(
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
 * What the steps that evaluate an integral read ({@link INTEGRAL_STEPS}): the
 * prepared operands of `Integrate` and what several steps derive from them. A
 * step does not change it.
 */
export class IntegralCall {
  readonly integrand: Expression;
  readonly limits: ReadonlyArray<Expression & FunctionInterface>;
  /** Whether the bounds are values (`prepareIntegralInputs()`). */
  readonly hasBoundValues: boolean;
  /** Whether each operand after the integrand is a limit. */
  readonly isReadable: boolean;
  /** The variables that the limits name. */
  readonly limitNames: ReadonlyArray<string>;
  /** The variables of the limits and the parameters of the integrand. The
   * integral binds these names: an assignment of the same name (`x := 5`) must
   * not replace the variable in the integrand, in the antiderivative or in the
   * result, so the methods run with their values hidden (`withValueShield()`).
   * `∫ x² dx` stays `x³/3`, not `125/3`. The quadrature needs it too: the
   * parameter of a function literal outside a call reads the value of the
   * assigned symbol, so `x ↦ |x| cos x` compiled with `x := 5` saw a positive
   * `x`, and its integral from `−π` to `π` was `0` instead of `−4`. */
  readonly names: ReadonlyArray<string>;
  /** Whether no limit has bounds. An indefinite integral has no interval for a
   * quadrature: its antiderivative is computed also under `N()`. */
  readonly indefinite: boolean;
  /** The value of the integrand when its body is a block of several statements
   * (`severalStatementsBody()`). */
  readonly statements: Expression | undefined;

  private _lifted: Expression | undefined;
  private _shadowedCalls: ReturnType<typeof shadowedCallsIn> | undefined;

  constructor(
    readonly ce: ComputeEngine,
    readonly ops: ReadonlyArray<Expression>,
    readonly numeric: boolean,
    readonly expression: Expression | undefined
  ) {
    this.integrand = ops[0];
    // A formula that was rewritten and not made canonical can have a limit as it
    // was written: `NDSolve` evaluates `Integrate(s·t, (s, 0, 1))` with the
    // tuple. Its bounds are then not values yet (`prepareIntegralInputs()`).
    const written = ops.slice(1);
    this.hasBoundValues = written.every((l) => isFunction(l, 'Limits'));
    const limits = this.hasBoundValues
      ? written
      : canonicalLimitsSequence(written, { engine: ce });
    this.limits = limits.filter((l) => isFunction(l, 'Limits'));
    this.isReadable = this.limits.length === limits.length;
    this.limitNames = this.limits.flatMap((l) => limitVariable(l) ?? []);
    // A typed parameter (`Typed(x, 'real')`) binds its name.
    const parameters = isFunction(this.integrand, 'Function')
      ? this.integrand.ops
          .slice(1)
          .flatMap((p) => functionLiteralParameterName(p) || [])
      : [];
    this.names = [...this.limitNames, ...parameters];
    this.indefinite =
      this.limits.length > 0 && this.limits.every(isIndefiniteLimit);
    this.statements = severalStatementsBody(this.integrand);
  }

  /** The integrand out of its function literal (`liftIntegrand()`), computed
   * once: the lift builds the body again in canonical form. It is read in the
   * scope of the call, where the lift gives the same expression every time.
   * Code inside a value shield lifts the integrand itself, because the names
   * have other definitions there. */
  get lifted(): Expression {
    return (this._lifted ??= liftIntegrand(this.integrand));
  }

  /** Whether the integrand calls a user function that has the name of a library
   * function (`Sin := t ↦ t + 1`). A method that selects a function by its name
   * would integrate the library function. */
  get shadowedCalls(): ReturnType<typeof shadowedCallsIn> {
    return (this._shadowedCalls ??= shadowedCallsIn(
      this.ce,
      this.integrand.canonical
    ));
  }

  /** The value of the integral of `integrand` over the same limits. */
  valueWith(
    integrand: Expression,
    limits: ReadonlyArray<Expression> = this.limits
  ): Expression {
    return this.ce
      .function('Integrate', [integrand, ...limits])
      .evaluate({ numericApproximation: this.numeric });
  }

  /** The exact value of the integral, on the values of the bounds. */
  exactValue(): Expression {
    return this.ce
      ._fn('Integrate', [...this.ops], { scope: this.expression?.localScope })
      .evaluate();
  }
}

/** The answer of a step: the value of the integral, `'unevaluated'` when no
 * later step may try it, or `undefined` when the step does not apply. */
type IntegralAnswer = Expression | 'unevaluated' | undefined;

/** The steps that evaluate an integral, in order. The order is part of the
 * behavior: a step relies on what the steps before it refused. A step that
 * changes the integrand evaluates a new integral, which goes through all of
 * them again. */
const INTEGRAL_STEPS: ReadonlyArray<(call: IntegralCall) => IntegralAnswer> = [
  // The integrals that no method may read.
  declinedIntegral,
  // The integrand is replaced by one with the same values.
  integralOfBlock,
  integralInItsOwnVariable,
  integralWithParameterCalls,
  integralOfDistribution,
  integralWithInlinedCalls,
  // One integral for each element, or no integral at all.
  integralWithNoValue,
  integralOfEachElement,
  integralOverEqualBounds,
  integralWithShadowedCalls,
  // The methods.
  integralOverRegion,
  integralByResidues,
  declinedByMethods,
  integralByQuadrature,
  integralByAntiderivative,
];

/** The value of the integral `call`, or `undefined` when it stays
 * unevaluated. */
export function valueOfIntegral(call: IntegralCall): Expression | undefined {
  for (const step of INTEGRAL_STEPS) {
    const answer = step(call);
    if (answer === 'unevaluated') return undefined;
    if (answer !== undefined) return answer;
  }
  return undefined;
}

/** Whether the limit `l` has no bounds. */
function isIndefiniteLimit(l: Expression & FunctionInterface): boolean {
  return sym(l.op2) === 'Nothing' && sym(l.op3) === 'Nothing';
}

/** The integral of `integrand` in `variable` from `lower` to `upper`, not
 * evaluated: an integral that the method leaves as it is. */
function unevaluatedIntegral(
  integrand: Expression,
  variable: string,
  lower: Expression,
  upper: Expression
): Expression {
  const ce = integrand.engine;
  return ce.function('Integrate', [
    integrand,
    ce.function('Limits', [ce.symbol(variable), lower, upper]),
  ]);
}

/** The function literal `integrand` with `variable` as its only parameter, when
 * the limits name all its parameters (`names`). The integrals over the other
 * limits bind the other parameters, and the numeric method declines a parameter
 * that no limit names. A literal that has such a parameter keeps it: without it,
 * the name would read a value of the caller. */
function inVariable(
  integrand: Expression,
  variable: string,
  names: ReadonlyArray<string>
): Expression {
  if (!isFunction(integrand, 'Function') || integrand.nops <= 2)
    return integrand;
  const parameters = integrand.ops.slice(1);
  const nameOf = functionLiteralParameterName;
  if (!parameters.every((p) => names.includes(nameOf(p) ?? '')))
    return integrand;
  const parameter = parameters.find((p) => nameOf(p) === variable);
  const body = liftIntegrand(integrand);
  return parameter === undefined || body.operator === 'Function'
    ? integrand
    : integrand.engine.function('Function', [body, parameter]);
}

/** The common length of the lists in `bounds`, the bounds of each limit, or
 * `undefined` when none is a list. Lists of different lengths are an error. The
 * lengths are compared from the last limit to the first, the lower bound before
 * the upper one, so that `evaluate()` and `N()` name them in one order. */
function lengthOfListBounds(
  ce: ComputeEngine,
  bounds: ReadonlyArray<ReadonlyArray<Expression> | undefined>
): number | { error: Expression } | undefined {
  let count: number | undefined;
  for (const b of [...bounds].reverse().flatMap((limit) => limit ?? [])) {
    if (!isFunction(b, 'List')) continue;
    if (count !== undefined && count !== b.nops)
      return {
        error: ce.error('incompatible-dimensions', `${count} vs ${b.nops}`),
      };
    count = b.nops;
  }
  return count;
}

/** The integrals that stay unevaluated under `evaluate()` and `N()` alike. */
function declinedIntegral(call: IntegralCall): IntegralAnswer {
  const { integrand, limits } = call;
  if (!call.isReadable) return 'unevaluated';

  // An integrand that calls a host function declared with an effect stays
  // unevaluated, under `evaluate()` and `N()` alike
  // (`callsImpureHostOperator()`). The values of the integration variables are
  // not read.
  if (callsImpureHostOperator(integrand.canonical, new Set(call.limitNames)))
    return 'unevaluated';

  // A limit with only one bound (`\int^2 f\,dy`, `\int_0 f\,dy`,
  // `Limits(y, Nothing, 2)`): the integral is neither indefinite nor definite,
  // and no default is chosen for the missing bound. The integral stays
  // unevaluated, under `evaluate()` and `N()` alike. Without this, the symbolic
  // route read the antiderivative at the missing bound as 1 (`\int^2 y^2\,dy`
  // was 7/3).
  if (
    limits.some(
      (l) => (sym(l.op2) === 'Nothing') !== (sym(l.op3) === 'Nothing')
    )
  )
    return 'unevaluated';

  // A limit that names no variable (`implicitIntegrationVariable()`). The
  // integral stays unevaluated, under `evaluate()` and `N()` alike, when that
  // variable cannot be read (a destructuring parameter, a bare-symbol integrand
  // whose value is a function), and for an indefinite limit with no variable
  // for an integrand with no parameter (`Integrate(2, Nothing)`): its
  // antiderivative was taken with respect to the symbol `Nothing`.
  for (const [i, l] of limits.entries()) {
    if (sym(l.op1) !== 'Nothing') continue;
    const implicit = implicitIntegrationVariable(integrand, limits, i);
    if (implicit === null || (implicit === undefined && isIndefiniteLimit(l)))
      return 'unevaluated';
  }
  return undefined;
}

/**
 * A block of several statements that only assigns local variables before its
 * value (`Block(c := 2, c·x)`) has the integral of that value, under
 * `evaluate()` and `N()` alike, also when it is a part of the integrand, as a
 * branch of an `If`. Any other block declines in `declinedByMethods()`.
 */
function integralOfBlock(call: IntegralCall): IntegralAnswer {
  const value = blockIntegrandValue(call.integrand, call.lifted, call.limits);
  return value && call.valueWith(value);
}

/**
 * A bare-symbol integrand that is the variable of a limit that names no
 * variable (`x` in `\int_0^1 x`): the integral is the one with the variable
 * named, `\int_0^1 x\,dx`. That form binds `x` in the scope of the integral.
 * Without it, the evaluation made the held symbol canonical, which declared `x`
 * in the enclosing scope.
 */
function integralInItsOwnVariable(call: IntegralCall): IntegralAnswer {
  const { ce, integrand, limits } = call;
  if (!isSymbol(integrand)) return undefined;
  const named = limits.map((l, i) =>
    sym(l.op1) === 'Nothing' &&
    implicitIntegrationVariable(integrand, limits, i) === integrand.symbol
      ? ce.function('Limits', [integrand, l.op2, l.op3], { form: 'raw' })
      : l
  );
  return named.some((l, i) => l !== limits[i])
    ? call.valueWith(integrand, named)
    : undefined;
}

/**
 * An explicit application supplies a function to call, even if the callee is a
 * parameter. Other names in the formula stay literal.
 */
function integralWithParameterCalls(call: IntegralCall): IntegralAnswer {
  const replaced = new Set<string>();
  const applied = withParameterCalls(call.ce, call.lifted, replaced, true);
  return applied === call.lifted
    ? undefined
    : withOperandBindings(call.ce, applied, replaced, () =>
        call.valueWith(applied)
      );
}

/**
 * A density or a distribution function of a continuous distribution is
 * integrated in its closed form:
 * `∫_{−∞}^{+∞} PDF(NormalDistribution(0, 1), x) dx` is `1`
 * (`continuousDistributionClosedForms`). When the integral of the closed form
 * does not evaluate, the integral keeps the integrand as written, and the later
 * steps try it. This needs bounds with no effect, since the later steps
 * evaluate them again: with a bound such as `Random()`, the result stands as it
 * is, and an integral that does not evaluate shows the closed form.
 */
function integralOfDistribution(call: IntegralCall): IntegralAnswer {
  const closed = continuousDistributionClosedForms(
    call.lifted,
    call.limitNames
  );
  if (closed === call.lifted) return undefined;
  const value = call.valueWith(closed);
  return value.operator !== 'Integrate' ||
    call.limits.some((l) => l.isPure !== true)
    ? value
    : undefined;
}

/**
 * The body of a user function called in the integrand is read by name: a free
 * symbol of the body with the name of an integration variable is that variable
 * (`docs/SCOPING-MODEL.md`, "The variable of a formula"). The integral of the
 * integrand with the bodies inlined is computed instead, and its canonical form
 * binds these symbols to the variables, as for the value of a symbol. With
 * `g := a ↦ a·x²`, `∫₀¹ g(2) dx` is `2/3`. A call that is not inlined (a body
 * of several statements, a recursive function) is opaque, and the integrator
 * would take it for a constant: when its body can read a variable, the integral
 * stays unevaluated, under `evaluate()` and `N()` alike
 * (`inlineCallsReadingNames()`). The variables are those of the limits and the
 * parameters of the integrand; with neither (`\int_0^1 g(2)`), the canonical
 * form of the integral with the bodies inlined chooses the variable from its
 * symbols (`formulaVariableNames()`).
 */
function integralWithInlinedCalls(call: IntegralCall): IntegralAnswer {
  const { ce, lifted, numeric } = call;
  const names = formulaVariableNames(call.integrand, lifted, call.limitNames);
  const inlined = expandFormulaCalls(lifted, names);
  if (inlined === null || holdsLiteralReadingTwice(lifted, names))
    return 'unevaluated';
  if (inlined === undefined) return undefined;
  if (numeric && readsNamesOfTwoBindings(inlined, names)) return 'unevaluated';
  // Use the original formula's shield. A free name introduced by an inlined
  // function still reads the function's own binding.
  // `valueWith()` does not do this: with `k := 2` and `g := t ↦ 2k·x`,
  // `∫₀¹ Σₖ g(k) dx` over 3 terms would be `3k` and not 6.
  const expanded = ce.function('Integrate', [inlined, ...call.limits]);
  // Quadrature uses the expanded call itself for exact probes.
  const value =
    !numeric && isFunction(expanded, 'Integrate')
      ? valueOfIntegral(
          new IntegralCall(ce, expanded.ops, numeric, call.expression)
        )
      : expanded.evaluate({ numericApproximation: numeric });
  return value === undefined || isFunction(value, 'Integrate')
    ? 'unevaluated'
    : value;
}

/** An integrand that is not a real number: a residue class, or `NaN`. */
function integralWithNoValue(call: IntegralCall): IntegralAnswer {
  const { ce, integrand, limits } = call;
  // A held integrand can be the raw symbol `NaN`: `.canonical` makes it the
  // number literal (and does not substitute assigned values). The body of a
  // function literal can be a `Block` of one expression.
  let body = (isFunction(integrand, 'Function') ? integrand.op1 : integrand)
    .canonical;
  while (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
  // An integrand that holds a residue class is not integrated: a class is not a
  // real number, and the bounds are real numbers, not elements of its ring
  // (`1/2` is not the class `2⁻¹`). The integral stays unevaluated, under
  // `evaluate()` and `N()` alike.
  if (holdsKindValue(body)) return 'unevaluated';

  // The integral of `NaN` has no value, on the exact and the numeric route
  // alike, with or without bounds. `Integrate` is lazy, so the NaN-policy step
  // of evaluation does not run for it. The answer is `NaN`.
  if (!isNumber(body) || body.isNaN !== true) return undefined;
  const perBound = integralOfEachBound(call);
  if (perBound !== undefined) return perBound;
  // A bound typed as a list whose value is not a list: no answer.
  return limits.some((l) =>
    [l.op2, l.op3].some((b) => isSubtype(b.type.type, 'list<any>'))
  )
    ? 'unevaluated'
    : ce.NaN;
}

/** One integral for each element of a list integrand, paired with the elements
 * of a list bound, or for each element of a list bound. */
function integralOfEachElement(call: IntegralCall): IntegralAnswer {
  const { ce, integrand, limits, numeric } = call;
  return (
    integrateListIntegrand(ce, integrand, limits, numeric) ??
    integralOfEachBound(call)
  );
}

/**
 * The integral of a scalar integrand with a list bound: one integral for each
 * element, `∫₀^{[1, 2]} x dx` is `[1/2, 2]`. The list bounds of all the limits
 * are paired element by element, and their lengths must agree. Each integral is
 * the integral over single bounds, so a list has the values that its elements
 * have alone: a method would put the whole list in the antiderivative, where the
 * tests for a pole do not see an element. An integral with no closed form gives
 * a list of integrals.
 *
 * A row of a matrix is a list bound again: `∫₀^{[[1, 2], [3, 4]]} t dt` is
 * `[[1/2, 2], [9/2, 8]]`. A bound typed as a matrix that has no value leaves the
 * integral unevaluated: its square in an antiderivative is the matrix product.
 */
function integralOfEachBound(call: IntegralCall): IntegralAnswer {
  const { ce, integrand, limits, numeric } = call;
  const bounds = listedBounds(ce, limits);
  const count = lengthOfListBounds(ce, bounds);
  if (count === undefined)
    return limits.some((l) =>
      [l.op2, l.op3].some(
        (b) =>
          sym(b) !== 'Nothing' && isSubtype(b.type.type, LIST_OF_LISTS_TYPE)
      )
    )
      ? 'unevaluated'
      : undefined;
  if (typeof count === 'object') return count.error;

  // Under `evaluate()`, the caller of the steps pairs the lists of the running
  // call (`symbolicIntegral()`).
  const body = isFunction(integrand, 'Function') ? integrand.op1 : integrand;
  const paired =
    numeric && readsParameterList(ce, body)
      ? integralsOverPairedLists(ce, integrand, limits, call.expression, true)
      : undefined;
  if (paired !== undefined) return paired;

  // The steps run in this call, and not in an `Integrate` for each element: the
  // value of a coefficient that holds a list (`q·t` with `q := [1, 2]` in a
  // function body) is put in the whole result, where it is paired too.
  let isMatrix = false;
  const values = Array.from({ length: count }, (_, i) => {
    const element = limitsAtElement(ce, limits, bounds, i);
    isMatrix ||= element.some(
      (l) => isFunction(l) && l.ops.some((b) => isFunction(b, 'List'))
    );
    const ops = [integrand, ...element];
    return (
      valueOfIntegral(new IntegralCall(ce, ops, numeric, call.expression)) ??
      ce.function('Integrate', ops)
    );
  });
  // Lists of different lengths in the integrand are one error, not one for each
  // element. A matrix bound gives one for each row that does not match.
  const error = isMatrix ? undefined : values.find(isDimensionError);
  return error ?? ce.function('List', values);
}

/**
 * Over structurally equal bounds (`∫_a^a`, `∫_1^1`) the integral is zero. This
 * is decided before the numeric route too, which cannot evaluate a symbolic
 * bound and would keep the integral unevaluated. Only the structural test is
 * used here: deciding the sign of `hi − lo` would evaluate each bound once
 * more, and a bound with an effect (`∫_0^{Random()}`) must be evaluated exactly
 * once, by the route that consumes it. `integralKnownFromLimit()` still
 * decides a zero difference for bounds that are equal in value but not in form.
 */
function integralOverEqualBounds(call: IntegralCall): IntegralAnswer {
  return call.limits.some(
    (l) => sym(l.op2) !== 'Nothing' && l.op2.isSame(l.op3)
  )
    ? call.ce.Zero
    : undefined;
}

/**
 * A call of a user function that has the name of a library function
 * (`Sin := t ↦ t + 1`): the residue method and the antiderivative select a
 * function by its name and would integrate the library function. Under
 * `evaluate()`, the integral of the body of the user function is computed
 * instead. When the body cannot replace the call (a name that a local scope of
 * the integrand shadows, a user function that is not a function literal), the
 * integral stays unevaluated. The numeric route compiles the user function and
 * is correct, so under `N()` only the residue method is not used.
 */
function integralWithShadowedCalls(call: IntegralCall): IntegralAnswer {
  const { ce, integrand, shadowedCalls } = call;
  if (shadowedCalls === 'none' || call.numeric) return undefined;
  const inlined =
    shadowedCalls === 'call'
      ? inlineShadowedCalls(ce, liftIntegrand(integrand.canonical), [
          ...call.names,
        ])
      : undefined;
  return inlined === undefined ? 'unevaluated' : call.valueWith(inlined);
}

/**
 * `Boole(condition)` times a polynomial over a box: the region is reduced to
 * iterated bounds and integrated in closed form (`integrateBooleRegion`). A
 * region outside that class declines, and the later steps go on as for any
 * other integrand.
 */
function integralOverRegion(call: IntegralCall): IntegralAnswer {
  if (call.shadowedCalls !== 'none' || call.statements !== undefined)
    return undefined;
  return integrateBooleRegion(
    call.ce,
    call.integrand,
    call.limits,
    call.numeric
  );
}

/**
 * Use the exact residue result for both `evaluate()` and `.N()`, after the
 * real-line driver has verified the closing arc and all poles.
 */
function integralByResidues(call: IntegralCall): IntegralAnswer {
  if (
    call.shadowedCalls !== 'none' ||
    call.statements !== undefined ||
    call.limits.length !== 1
  )
    return undefined;
  const { ce, numeric } = call;
  const [x, lo, hi] = call.limits[0].ops;
  const variable = sym(x);
  // An indefinite integral has the bounds `Nothing`, for which the residue
  // method has no answer (it applies over `[0, ∞)`, `[0, π]` and `[0, 2π]`): it
  // is not called, and the integrand is not lifted for it.
  if (!variable || call.indefinite) return undefined;
  const inRequestedForm = (value: Expression) => (numeric ? value.N() : value);
  if (
    lo.isInfinity === true &&
    hi.isInfinity === true &&
    ((lo.sgn === 'negative' && hi.sgn === 'positive') ||
      (lo.sgn === 'positive' && hi.sgn === 'negative'))
  ) {
    const r = ce.contourIntegrate(call.lifted, variable, { kind: 'real-line' });
    // A pole on the real axis: the integral is +∞ or −∞ when the integrand
    // keeps one sign next to every such pole, and has no value when it changes
    // sign. When neither could be decided, the other methods are tried.
    const divergent =
      r.status === 'pole-on-contour'
        ? divergentIntegralValue(ce, r.divergence, lo.sgn === 'negative')
        : undefined;
    if (divergent) return inRequestedForm(divergent);
    if (r.value)
      return inRequestedForm(lo.sgn === 'negative' ? r.value : r.value.neg());
  }
  const value = definiteIntegralByResidues(call.lifted, variable, lo, hi);
  return value && inRequestedForm(value);
}

/** The integrals that neither the quadrature nor the antiderivative may try. */
function declinedByMethods(call: IntegralCall): IntegralAnswer {
  if (call.limits.length === 0) return 'unevaluated';
  // A block that `integralOfBlock()` did not reduce has no closed form: its
  // statements can branch, or change a variable outside the block. Only the
  // quadrature, which runs the block at each sample, gives its integral. With
  // no variable at all (`Integrate(Function(Block(1, 2)), Limits(Nothing, 0,
  // 2))`), the integrand is a constant (`constantIntegral()`).
  if (
    call.statements !== undefined &&
    call.names.length > 0 &&
    (!call.numeric || call.indefinite)
  )
    return 'unevaluated';
  // A call whose head was defined as a data symbol after the call was boxed
  // (`g(x)`, then `ce.declare('g', 'real')`) is an error once the integrand is
  // boxed again, as `liftIntegrand` does. The samples of the quadrature are
  // errors, which are not numbers, so it would keep the integral unevaluated,
  // while `evaluate()` reports the error. `N()` reports that error too. The
  // exact value decides, because an invalid integrand can still have a value:
  // the call in `If(x > 2, g(x), x^x)` is not reached over `[0, 1]`, and the
  // quadrature integrates the other branch.
  if (call.numeric && !call.indefinite && !call.lifted.isValid) {
    const exact = call.exactValue();
    if (isFunction(exact, 'Error')) return exact;
  }
  return undefined;
}

/** The numerical value of a definite integral, as `NIntegrate` computes it. */
function integralByQuadrature(call: IntegralCall): IntegralAnswer {
  const { ce, limits } = call;
  if (!call.numeric || call.indefinite) return undefined;
  // A bound that was not evaluated in the caller can name the variable of
  // another limit, which has a value here.
  if (!call.hasBoundValues) return 'unevaluated';
  const f = integrandForQuadrature(call);
  if (f === undefined) return 'unevaluated';

  const bounds = limits.map((l) => [l.op2, l.op3].map((b) => b.N()));
  // A bound that is not a real number (`Limits(t, i, 0)`): the quadrature runs
  // over a real interval and would read the real part of the bound only
  // (`∫_i^0 t dt` was 0). The closed form of the exact route gives the value;
  // without one, the integral stays unevaluated.
  if (bounds.flat().some((b) => isNumber(b) && b.im !== 0)) {
    const exact = call.exactValue();
    return exact.has('Integrate') ? 'unevaluated' : exact.N();
  }

  // Multiple limits (`Integrate(f, Limits(x,…), Limits(y,…))`): iterated
  // quadrature over every limit. `quadratureOverLimit()` reads one limit only.
  // The bound values computed above are passed on, so that a bound is not
  // evaluated a second time.
  const value =
    limits.length > 1
      ? withValueShield(ce, call.names, () =>
          nIntegrateMultiple(ce, f, limits, bounds)
        )
      : quadratureOverLimit(call, f, bounds[0]);
  return value ?? 'unevaluated';
}

/**
 * The integrand that the quadrature samples, or `undefined` when a free symbol
 * leaves nothing to integrate numerically.
 *
 * A free symbol in the integrand — a parameter with no value, e.g. `a` in
 * `∫₀¹ a·sin(x) dx` or an unassigned slider in `∫ n(x,q) dx` — leaves nothing
 * to integrate numerically, so stay symbolic. Not merely a quality guard:
 * without it the integrand is handed to `implicitCompile`, whose generated body
 * reads the free symbol from a scope slot that the numeric caller never
 * supplies, and the raw `ReferenceError: _ is not defined` escapes out of
 * generated code to the caller of `.N()`.
 *
 * `unknowns` is a SURFACE property: for `∫ n(x) dx` where `n = x ↦ q + x`, it
 * reports nothing, because `q` lives in `n`'s body. Look through user-defined
 * operator heads (Tycho item 131 — the shape that actually reached this
 * `ReferenceError`, since the surface guard never fired on it). The variables
 * are passed IN rather than used to filter the result: they bind the surface
 * only, so a callee's capture that happens to share an integration variable's
 * name is not mistaken for it. A free symbol can be the variable of a held
 * operator whose value does not read it: in `∫₀¹ D(y·z², y) dz`, `y` is free
 * (the derivative is taken at `y`), but the value of the `D` is `z²`. The
 * scalar route evaluates such an operator before it integrates
 * (`evaluateInnerIntegrals`), so `.evaluate()` gives 1/3. Evaluate it here too,
 * under the same shield of the integration variables, and integrate the value
 * when it has no free symbol left. When a free symbol is left, stay symbolic as
 * above. An integrand with no free symbol is integrated as it is, so this
 * changes nothing for it. The integrand is a `Function` literal of the
 * variables: its body is lifted out (`liftIntegrand`) and evaluated, and the
 * value replaces the literal. The quadrature wraps a bare integrand in a
 * literal of the variables of the limits, so the value replaces the literal
 * only when its parameters are these variables, in the order of the limits. A
 * literal with other parameters, or a limit that names no variable, stays
 * symbolic. The inner operators are evaluated only when the evaluation can
 * remove every free symbol: the integrand is transitively pure (an effect in
 * the value of a symbol counts), and no free symbol is outside the operators
 * that `evaluateInnerIntegrals` replaces (`withoutEvaluatedFirst`). In
 * `∫₀¹ a·(Σ_{k=1}^{3} k·z) dz` the free `a` stays, so the sum is not evaluated
 * for a value that is then discarded; in `∫₀¹ (a + Σ Random()) dz` no effect
 * runs. The inner integrals are evaluated knowing the ranges of this integral
 * and of the enclosing ones, as on the exact route.
 */
function integrandForQuadrature(call: IntegralCall): Expression | undefined {
  const { ce, integrand: f, lifted, limits } = call;
  const variables = new Set(call.limitNames);
  if (transitiveUnknowns(f, variables).length === 0) return f;

  const limitVariables = limits.map(limitVariable);
  const parameters = isFunction(f, 'Function')
    ? f.ops.slice(1).map((p) => functionLiteralParameterName(p))
    : limitVariables;
  if (
    (isFunction(f, 'Function') && lifted === f) ||
    parameters.length !== limitVariables.length ||
    parameters.some((p, k) => p === undefined || p !== limitVariables[k])
  )
    return undefined;
  if (
    !isTransitivelyPure(lifted) ||
    transitiveUnknowns(withoutEvaluatedFirst(lifted), variables).length > 0
  )
    return undefined;
  const ranges = [...outerRanges(limits), ...enclosingRanges(ce)];
  const value = withValueShield(ce, call.names, () =>
    withEnclosingRanges(ce, ranges, () =>
      evaluateInnerIntegrals(lifted, [
        ...variables,
        ...ranges.map((r) => r.name),
      ])
    )
  );
  return value === lifted || transitiveUnknowns(value, variables).length > 0
    ? undefined
    : value;
}

/** The quadrature of `f` over the only limit of `call`, whose bounds have the
 * values `bounds`, or `undefined` when the integral stays unevaluated. */
function quadratureOverLimit(
  call: IntegralCall,
  f: Expression,
  [lowerValue, upperValue]: ReadonlyArray<Expression>
): Expression | undefined {
  const { ce, names } = call;
  const limit = call.limits[0];
  const [lower, upper] = [lowerValue.re, upperValue.re];
  if (isNaN(lower) || isNaN(upper)) return undefined;

  // The integrand is a constant when the limit names no variable: the integral
  // is `integrand·(upper − lower)`, as on the exact route, with no quadrature
  // (`constantIntegral`). Quadrature gave this value only when it recognized
  // the constant tail of an infinite interval.
  const variable = sym(limit.op1);
  if (variable === undefined) return undefined;
  if (variable === 'Nothing')
    return constantIntegral(ce, liftIntegrand(f), lowerValue, upperValue, true);

  const fnExpr = integrandLiteral(ce, f, variable);
  if (fnExpr === undefined) return undefined;
  const body = isFunction(fnExpr, 'Function') ? fnExpr.op1 : fnExpr;
  const shield = <T>(run: () => T): T => withValueShield(ce, names, run);

  // A pole strictly inside the bounds: the integral diverges, and no quadrature
  // can say otherwise — the adaptive Gauss–Kronrod below would report a finite
  // `Measurement` with a confident error bar (`∫₀² sec t dt` →
  // `8.316585 ± 0.000016`), since its error estimate is blind to a singularity
  // it happens to straddle. Answer what the integral actually is: `+∞`/`−∞`
  // when the integrand keeps one sign across every pole, `NaN` when it changes
  // sign (no value, not even an infinite one). Placed AFTER the check of the
  // parameters (`integrandLiteral()`), so the body examined binds nothing but
  // the integration variable (a spare formal parameter could otherwise read a
  // same-named global). The iterated form runs the same check per dimension in
  // `nIntegrateMultiple`. The values of the other assigned symbols are
  // substituted first: the compiled integrand reads them, so the check must
  // examine the same function (see `withAssignedValues`).
  // The check reads the bodies of the called functions; the samples call them.
  const checked = shield(() =>
    withAssignedValues(ce, inlineCallsAtVariables(body, [variable]), [variable])
  );
  const pole = shield(() =>
    interiorPoleVerdict(checked, variable, lower, upper, ce)
  );
  if (pole !== undefined) return poleVerdictValue(ce, pole);

  // An integrand that does not depend on the variable and whose value is
  // infinite — typically the inner integral of a nested integral that diverges
  // (`∫₀² ∫₀² (y − 1)⁻² dy dx`, whose inner integral is `+∞`) — gives that
  // infinity, negated for reversed bounds. Quadrature cannot answer it: every
  // sample is infinite and the weighted sum is `NaN`. The integrand is
  // evaluated here only when it is pure, so that an effect (`Random()`) is not
  // run once more.
  const infinite = infiniteConstantIntegral(
    ce,
    body,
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

  const { integrand, compiled } = integrandPartsOf(ce, fnExpr, shield);
  const halves = endpointHalves(
    ce,
    fnExpr,
    {
      lowerBound: limit.op2,
      upperBound: limit.op3,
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
  const draw = ce._substream(mixTags(f.hash, limit.hash));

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
      replayed: isTransitivelyPure(fnExpr) ? integrand.replayed : undefined,
      draw,
      nested,
      halves: () => halves(part),
      trigProduct: () => trigProduct(part),
    });

  const re = integrateReal('re');
  // A real integrand that diverges on an infinite tail with one sign
  // (`∫₀^∞ x dx`, `∫₀^∞ eˣ dx`) is `+∞` or `−∞`, as on the exact route.
  if (re.infinite !== undefined && !integrand.sawImaginary())
    return re.infinite > 0 ? ce.PositiveInfinity : ce.NegativeInfinity;
  // The quadrature found a divergence, which has no sign. A pole AT
  // a bound (`∫₀¹ t⁻² dt`) gives the sign: the integral diverges with
  // the sign of the integrand next to that bound, inside the
  // interval, as on the exact route (see `endpointPoleVerdict`). Not
  // when the quadrature could not tell a divergence from a
  // convergence (`undecided`): the convergent
  // `∫₀^½ dt/(t·(−ln t)^1.001) = 1000.37` also has a pole at 0 by
  // that test, and it was `+∞`.
  if (re.divergent && re.undecided !== true) {
    const endpoint = shield(() =>
      endpointPoleVerdict(checked, variable, lower, upper, ce)
    );
    if (endpoint !== undefined) return poleVerdictValue(ce, endpoint);
  }
  // A divergence or an overflow with no sign: the exact route decides
  // it when it can (`exactDivergenceValue`), as compiled code does
  // with the closed form: `∫₀^∞ (x − 1) dx` is `+∞`. The bounds are
  // passed as values, so that they are not evaluated again.
  if ((re.divergent || re.overflow) && !integrand.sawImaginary()) {
    const exact = exactDivergenceValue(ce, fnExpr, lowerValue, upperValue);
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
    return integrand.sawOnlyUndefinedValues() ? ce.NaN : undefined;
  if (!integrand.sawImaginary()) return measurementFromParts(ce, value);
  const im = integrateReal('im');
  return measurementFromParts(ce, value, im.unconfirmed ?? im);
}

/** The integrand `f` as a function literal of `variable`, which the quadrature
 * compiles: `x` becomes `(x) ↦ x`. `undefined` when `f` is a literal with other
 * parameters. */
function integrandLiteral(
  ce: ComputeEngine,
  f: Expression,
  variable: string
): Expression | undefined {
  const literal =
    f.operator === 'Function' ? f : ce.expr(['Function', f, { sym: variable }]);
  // A user-supplied `Function` literal may declare parameters the single limit
  // does not supply — `Integrate(Function(x+q, x, q), Limits(x,0,1))`. Those
  // are FORMAL parameters, so `f.unknowns` is empty and the free-symbol check
  // passes; the literal then compiles two-arity, is invoked unary, and
  // quadrature reads `NaN`. Mirror the parameter/variable agreement check
  // `nIntegrateMultiple` already performs, and stay symbolic instead. A literal
  // with no parameter is a constant function, and is integrated as one when its
  // body does not read a symbol with the name of the variable. With `x := 4`,
  // the literal `() ↦ √x` with the limit `Limits(x, 0, 1)` reads `x`, which the
  // limit binds: the exact route integrates it with respect to `x`, so it is
  // not integrated as a constant here.
  if (isFunction(literal, 'Function')) {
    const parameters = literal.ops
      .slice(1)
      .map((p) => functionLiteralParameterName(p));
    const isConstant =
      parameters.length === 0 && !literal.op1.symbols.includes(variable);
    if (!isConstant && (parameters.length !== 1 || parameters[0] !== variable))
      return undefined;
  }
  return literal;
}

/** The value of an integral from antiderivatives, one limit at a time, from the
 * last limit to the first. The value over a limit is the integrand of the
 * next one. */
function integralByAntiderivative(call: IntegralCall): IntegralAnswer {
  const { ce, limits, numeric } = call;
  return withValueShield(ce, call.names, () => {
    let value = call.integrand;
    for (let i = limits.length - 1; i >= 0; i--) {
      // An inner integral with a list bound gives a LIST integrand for the
      // remaining (outer) limits: one integral per element, paired with the
      // elements of an outer list bound.
      if (isFunction(value, 'List')) {
        const remaining = limits.slice(0, i + 1);
        return (
          integrateListIntegrand(ce, value, remaining, false) ??
          ce.function('Integrate', [value, ...remaining])
        );
      }
      value = integrateOverLimit(call, i, value);
    }
    if (value.operator === 'Integrate') return value;
    if (!call.indefinite)
      return value.evaluate({ numericApproximation: numeric });
    // For indefinite integrals with symbolic transcendental constants (like
    // ln(2)), don't call evaluate/simplify as it would convert them to numeric
    // values. Otherwise, simplify for cleaner output.
    if (hasSymbolicTranscendental(value)) return value;
    return simplifyIndefiniteResult(ce, value);
  });
}

/** What the steps for one definite limit read. */
type DefiniteLimit = {
  readonly ce: ComputeEngine;
  /** The integrand of the integral that is written back: the one that the limit
   * before gave, as a function of `variable` (`inVariable()`). */
  readonly written: Expression;
  /** The integrand out of its function literal, with its inner integrals
   * evaluated. */
  readonly integrand: Expression;
  readonly variable: string;
  readonly lower: Expression;
  readonly upper: Expression;
  /** The ranges of the enclosing integrals. */
  readonly ranges: ReturnType<typeof enclosingRanges>;
  readonly numeric: boolean;
};

/** The integral of `written` over the limit `i` of `call`: a value, or an
 * `Integrate` when no method gives one. */
function integrateOverLimit(
  call: IntegralCall,
  i: number,
  written: Expression
): Expression {
  const { ce, limits, numeric } = call;
  const [index, lower, upper] = limits[i].ops;
  const variable = sym(index) ?? 'Nothing';
  const isDefinite = !isIndefiniteLimit(limits[i]);
  // Work on the LIFTED integrand: both paths below unwrap the
  // `Function`/`Block` scaffolding anyway, and lifting it here re-binds its
  // symbols to the caller's, so they agree with the occurrences these paths
  // mint themselves (`liftIntegrand`). The integrand of an iterated integral
  // written as nested integrals (`\int\int |x-y|\,dx\,dy` on the parse route)
  // is, or contains, an unevaluated inner `Integrate`
  // (`∫_0^1 x ∫_{−1}^{1} |x| dx dx`). Evaluate each inner integral first, so
  // that the split at the kinks and the antiderivative below see its closed
  // form (see `evaluateInnerIntegrals`). The inner integrals are evaluated
  // knowing the range of this integral and of the enclosing ones (see
  // `enclosingRangesOf`).
  const ranges = [...outerRanges(limits.slice(0, i)), ...enclosingRanges(ce)];
  // The antiderivative of a call is the one of the body, so the checks for a pole
  // must read the body too (`inlineCallsAtVariables()`).
  const lifted = liftIntegrand(written);
  const formula = isDefinite
    ? inlineCallsAtVariables(lifted, [variable])
    : lifted;
  const integrand = withEnclosingRanges(
    ce,
    isDefinite ? [{ name: variable, lower, upper }, ...ranges] : ranges,
    () =>
      evaluateInnerIntegrals(formula, [
        variable,
        ...call.names,
        ...ranges.map((r) => r.name),
      ])
  );
  // The antiderivative, resolved (a closed form) or left inert (an `Integrate`,
  // or an `Add` such as `5x + Integrate(g, x)` when only some terms integrate).
  if (!isDefinite) {
    const primitive = providerAntiderivative(ce, integrand, variable);
    return primitive && !primitive.has('Integrate')
      ? primitive
      : antiderivative(integrand, variable);
  }

  const limit: DefiniteLimit = {
    ce,
    written: inVariable(written, variable, call.limitNames),
    integrand,
    variable,
    lower,
    upper,
    ranges,
    numeric,
  };
  const value = integralKnownFromLimit(limit);
  if (value !== undefined) return value;
  // Read after the step above, which evaluates the bounds: a bound can be an
  // integral with such a closed form.
  const unstableBefore = unstableClosedForms.count;
  return (
    integralByPieces(limit) ??
    integralFromAntiderivative(
      limit,
      definiteAntiderivative(limit),
      unstableBefore
    ) ??
    unevaluatedIntegral(limit.written, variable, lower, upper)
  );
}

/** The integral over `limit` when the bounds are equal or the integrand is a
 * constant, or `undefined`. */
function integralKnownFromLimit(limit: DefiniteLimit): Expression | undefined {
  const { ce, written, integrand, variable, lower, upper, numeric } = limit;
  const inert = () => unevaluatedIntegral(written, variable, lower, upper);
  // Over proven-equal bounds (`∫_1^1`, `∫_a^a`) the integral is zero. This is
  // decided first: the split below declines an empty interval, and the
  // whole-interval antiderivative can have a `Sign(u)` term, which leaves the
  // integral unevaluated.
  const orientation = () =>
    decidedSign(ce.function('Subtract', [upper, lower]));
  if (lower.isSame(upper) || orientation() === 0) return ce.Zero;
  // An infinite constant integrand — typically the value of a divergent inner
  // integral (`∫₀² ∫₀² (y − 1)⁻² dy dx`) — over an interval of nonzero length
  // is that infinity, negated for reversed bounds. The antiderivative `+∞·x`
  // cannot be differenced at the bounds (`+∞·2 − +∞·0` has no value), so this
  // is decided before it. A held integrand can be the raw symbol
  // `PositiveInfinity`: `.canonical` makes it the number.
  const infinite = integrand.canonical;
  if (isNumber(infinite) && infinite.isInfinity === true) {
    const sign = orientation();
    return sign === 1 ? infinite : sign === -1 ? infinite.neg() : inert();
  }
  const scaled = integralOfInfiniteMultiple(limit);
  if (scaled !== undefined) return scaled;
  // A limit that names no variable, for an integrand with no parameter for it:
  // the integrand does not depend on the variable, and the integral is
  // `integrand·(upper − lower)`. Without this, the integrand was integrated
  // with respect to the symbol `Nothing`, and `\int_0^1 2` was `0`. See
  // `constantIntegral` for the zero, `NaN` and equal-bound cases.
  if (variable === 'Nothing')
    return constantIntegral(ce, integrand, lower, upper, numeric) ?? inert();
  return undefined;
}

/** The integral of `±∞·g`, or `undefined`. It is infinite when `g` has one sign on
 * the interval, that is when `|∫g|` is `∫|g|` and is not 0: `∫₀² ∞·y dy` is `∞`, and
 * `∫₋₁² ∞·y dy` has no value. */
function integralOfInfiniteMultiple(
  limit: DefiniteLimit
): Expression | undefined {
  const { ce, variable, lower, upper } = limit;
  const integrand = limit.integrand.canonical;
  if (!isFunction(integrand, 'Multiply')) return undefined;
  const isInfinite = (x: Expression) =>
    isNumber(x) && x.isInfinity === true && decidedSign(x) !== undefined;
  const infinite = integrand.ops.filter(isInfinite);
  if (infinite.length === 0) return undefined;
  const rest = ce.function(
    'Multiply',
    integrand.ops.filter((x) => !isInfinite(x))
  );
  if (!rest.has(variable)) return undefined;
  const over = (g: Expression) =>
    unevaluatedIntegral(g, variable, lower, upper).evaluate();
  const value = over(rest);
  const sign = decidedSign(value);
  if (value.has('Integrate') || (sign !== 1 && sign !== -1)) return undefined;
  const size = over(ce.function('Abs', [rest]));
  if (decidedSign(ce.function('Subtract', [size.abs(), value.abs()])) !== 0)
    return undefined;
  return ce.function('Multiply', [...infinite, ce.number(sign)]).evaluate();
}

/** The integral over `limit` as a sum over the parts of the interval, or
 * `undefined` when one antiderivative serves the whole interval. */
function integralByPieces(limit: DefiniteLimit): Expression | undefined {
  const { ce, written, integrand, variable, lower, upper, numeric } = limit;
  // Splitting discontinuities precedes endpoint subtraction: a local primitive
  // can jump at a kink or a symbolic-exponent zero. A definite integral whose
  // integrand has `Abs(u)` or `Sign(u)` with `u` linear in the variable is
  // integrated piece by piece between the points where `u` changes sign. The
  // whole-interval antiderivative can have a jump at those points, and the
  // fundamental theorem of calculus would add the jump to the result (see
  // `integrateAcrossKinks`).
  const split =
    (hasLargeIntegrationPower(integrand, variable)
      ? generalizedBeta(integrand, variable, lower, upper)?.value
      : undefined) ??
    (hasHighDegreeReciprocalDenominator(integrand, variable)
      ? integrateReciprocalRational(integrand, variable, lower, upper)
      : undefined) ??
    integratePiecewise(ce, integrand, variable, lower, upper) ??
    (!polygammaDomainKnown(integrand, variable, lower, upper)
      ? 'inert'
      : undefined) ??
    integrateAcrossKinks(ce, integrand, variable, lower, upper, numeric) ??
    integrateAtSymbolicExponentZeros(
      ce,
      integrand,
      variable,
      lower,
      upper,
      numeric
    );
  return split === 'inert'
    ? (definiteReduction(limit) ??
        unevaluatedIntegral(written, variable, lower, upper))
    : split;
}

/** The value of a definite integral by an exact reduction that needs no
 * antiderivative. These are expensive: they are tried only when the
 * antiderivative gives no value. */
function definiteReduction(limit: DefiniteLimit): Expression | undefined {
  const { ce, integrand, variable, lower, upper } = limit;
  if (isElementaryIntegrationFunction(integrand, variable, false))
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
    integrateDefiniteElementary(integrand, variable, lower, upper) ??
    logarithmicParameterDifference(integrand, variable, lower, upper) ??
    integrateReciprocalRational(integrand, variable, lower, upper) ??
    integrateComposition(
      integrand,
      variable,
      (body, name, bounds) =>
        ce
          .function('Integrate', [
            body,
            ce.function('Limits', [ce.symbol(name), ...bounds!]),
          ])
          .evaluate(),
      [lower, upper]
    ) ??
    integrateBySubstitution(integrand, variable, lower, upper, [
      generalizedBeta,
      betaLogMoment,
      logarithmicParameter,
      logarithmicSeriesMoment,
      integratedPowerSeries,
      telescopingProduct,
      infiniteTelescopingProduct,
    ])?.value ??
    integrateBetaMoment(integrand, variable, lower, upper) ??
    integrateTrigPolynomial(integrand, variable, lower, upper) ??
    integrateRationalTrig(integrand, variable, lower, upper)?.value ??
    integrateDiscreteMoments(integrand, variable, lower, upper) ??
    integrateDiscreteAlgebra(integrand, variable, lower, upper) ??
    integrateDiscreteReciprocal(integrand, variable, lower, upper) ??
    integrateWeightedDiscrete(integrand, variable, lower, upper) ??
    integrateDefiniteSeries(integrand, variable, lower, upper) ??
    integratePolynomialSeries(integrand, variable, lower, upper) ??
    integrateProductDerivative(integrand, variable, lower, upper) ??
    integrateBoseMoment(integrand, variable, lower, upper);
  if (candidate === undefined) return undefined;
  // Check the original integrand before accepting a transformed answer.
  const verdict = interiorPoleOf(limit);
  if (verdict)
    return verdict.sign === 'unknown'
      ? undefined
      : poleVerdictValue(ce, verdict);
  // Each reduction proves its parameter and interval conditions. The
  // speculative symbolic-pole scan used for generic primitives cannot override
  // those proofs: it treats a bound product index as a free parameter, e.g.
  // k>=1 in (1+x/(k+1))/(1+x/k).
  return candidate;
}

/** The verdict on a pole of the integrand strictly inside the bounds. The
 * bounds are differenced with the values of the assigned symbols, so the check
 * must see those values too: with `q := 1`, `∫₀² (y − q)⁻² dy` has its pole at
 * `y = 1`. */
function interiorPoleOf(
  limit: DefiniteLimit
): ReturnType<typeof interiorPoleVerdict> {
  const { ce, variable, lower, upper } = limit;
  const integrand = integrandWithValues(limit);
  return (
    interiorPoleVerdict(integrand, variable, lower, upper, ce) ??
    // A free symbol in a constant factor (`1/(a·t)`): see
    // `constantFactorPoleVerdict`.
    constantFactorPoleVerdict(ce, integrand, variable, lower, upper)
  );
}

/** The integrand with the values of the assigned symbols. */
function integrandWithValues(limit: DefiniteLimit): Expression {
  return withAssignedValues(limit.ce, limit.integrand, [limit.variable]);
}

/** The antiderivative of `integrand` that the opt-in provider gives, or `null`
 * when there is no provider or it has no result. */
function providerAntiderivative(
  ce: ComputeEngine,
  integrand: Expression,
  variable: string
): Expression | null {
  const provider = ce._integrationProvider;
  if (!provider) return null;
  try {
    // The provider's rules are the radian ones, as the built-in
    // antiderivative's are: in another angular unit it runs on the integrand
    // rewritten to the radian convention (`withRadianConvention`).
    return withRadianConvention(integrand, variable, (f) =>
      provider(f, variable)
    );
  } catch (e) {
    // A cancellation (deadline/interrupt) thrown inside the provider must
    // propagate — swallowing it would turn a timeout into a silent fall-through
    // to the built-in antiderivative. The name is checked instead of
    // `instanceof`: a provider from a plugin bundle (the Rubi integration
    // rules) throws its own copy of the `CancellationError` class.
    if (e instanceof Error && e.name === 'CancellationError') throw e;
    return null;
  }
}

/** An antiderivative for a definite integral. */
type Antiderivative = {
  readonly primitive: Expression;
  /** Its value between the bounds, when it is known. */
  readonly value?: Expression;
  /** Whether it was made continuous where a `Sign(u)` term jumps. */
  readonly isContinuous?: boolean;
};

/** The antiderivative for `limit`: the one of the opt-in provider when it has a
 * usable value between the bounds, or the built-in one. */
function definiteAntiderivative(limit: DefiniteLimit): Antiderivative {
  const { ce, integrand, variable, lower, upper } = limit;
  const provided = providerAntiderivative(ce, integrand, variable);
  let result: Antiderivative;
  if (!provided || provided.has('Integrate'))
    result = { primitive: antiderivative(integrand, variable) };
  else if (provided.isPure && integrand.isPure && lower.isPure && upper.isPure)
    result = usableAntiderivative(limit, provided);
  else result = { primitive: provided };

  // An antiderivative with a `Sign(u)` term that jumps at a point whose
  // position relative to the bounds is not known (the split of
  // `integrateAcrossKinks` declined) is replaced by one that is continuous
  // there (see `continuousAcrossSigns`).
  const { primitive } = result;
  if (!primitive.has('Integrate') && hasVariableSign(primitive, variable)) {
    const continuous = continuousAcrossSigns(ce, primitive, variable);
    if (continuous !== undefined)
      return { primitive: continuous, isContinuous: true };
  }
  return result;
}

/**
 * The antiderivative `provided` of the provider with its value between the
 * bounds, or the built-in one when that value is not usable.
 *
 * A closed provider primitive need not have usable endpoint values (or may
 * contain a variable Sign). Prefer a closed built-in alternative in that case;
 * it still passes all the checks of `integralFromAntiderivative()`. Do not
 * temporarily unregister the provider: nested evaluations must retain their
 * engine configuration.
 */
function usableAntiderivative(
  limit: DefiniteLimit,
  provided: Expression
): Antiderivative {
  const { ce, integrand, variable, lower, upper, numeric } = limit;
  const candidate = valueBetweenBounds(limit, provided);
  const lostExactness = losesExactness(limit, candidate);
  if (
    lostExactness ||
    hasVariableSign(provided, variable) ||
    !candidate.isValid ||
    candidate.isNaN === true ||
    candidate.isInfinity === true ||
    candidate.has(['EvaluateAt', 'Limit', 'Integrate']) ||
    // The built-in primitive may give the real value.
    isWronglyComplex(limit, candidate)
  ) {
    const alternative = antiderivative(integrand, variable);
    return alternative.isValid &&
      alternative.isNaN !== true &&
      !alternative.has('Integrate') &&
      !hasVariableSign(alternative, variable) &&
      (!lostExactness || exactExpression(alternative))
      ? { primitive: alternative }
      : { primitive: provided, value: candidate };
  }
  if (!hasNonRealTerms(candidate))
    return { primitive: provided, value: candidate };

  // A real value written with terms that are not real, whose imaginary parts
  // cancel: with Rubi loaded, `∫₂^∞ 1/(x²−1) dx` was `iπ/2 + artanh(2)`, which
  // is `ln(3)/2`. Use the built-in primitive when its value at the bounds is
  // the same number with real terms only.
  const alternative = antiderivative(integrand, variable);
  let value =
    alternative.isValid &&
    !alternative.has('Integrate') &&
    !hasVariableSign(alternative, variable)
      ? valueBetweenBounds(limit, alternative)
      : undefined;
  // An indeterminate form at an infinite bound (`∞ − ∞`) is resolved as a
  // limit, as `antiderivativeAtBounds()` does.
  if (value?.isNaN === true)
    value = improperEndpointValue(
      alternative,
      variable,
      lower,
      upper,
      ce,
      numeric
    );
  return value !== undefined &&
    value.isValid &&
    value.isNaN !== true &&
    value.isFinite === true &&
    !value.has(['EvaluateAt', 'Limit', 'Integrate']) &&
    !hasImaginaryPart(value) &&
    !hasNonRealTerms(value) &&
    exactExpression(value) === exactExpression(candidate) &&
    sameNumericValue(value, candidate)
    ? { primitive: alternative, value }
    : { primitive: provided, value: candidate };
}

/** `primitive` at the upper bound minus `primitive` at the lower one.
 * `EvaluateAt` also reads symbolic bounds: `∫₀^a x dx` is `a²/2`. */
function valueBetweenBounds(
  { ce, variable, lower, upper, numeric }: DefiniteLimit,
  primitive: Expression
): Expression {
  return ce
    .expr([
      'EvaluateAt',
      ['Function', primitive, { sym: variable }],
      lower,
      upper,
    ])
    .evaluate({ numericApproximation: numeric });
}

/** Whether `value` is not exact although the integrand and the bounds are, for
 * an exact request. */
function losesExactness(
  { integrand, lower, upper, numeric }: DefiniteLimit,
  value: Expression
): boolean {
  return (
    !numeric &&
    exactExpression(integrand) &&
    exactExpression(lower) &&
    exactExpression(upper) &&
    !exactExpression(value)
  );
}

/**
 * Whether `value` has an imaginary part although the integrand is proven real
 * between the bounds.
 *
 * The integral of an integrand that is real on a real interval is real. An
 * antiderivative that is singular, or crosses a branch cut, inside the interval
 * can give a difference of endpoint values with an imaginary part. With Rubi
 * loaded, `∫₁²⁰¹¹ √x/(√(2012−x)+√x) dx` gave
 * `1005 − 503 ln(−1005) + 503 ln(1005)`, which is `1005 − 1580.2i`: the
 * primitive's `ln(x − 1006)` and `artanh` terms are singular at `x = 1006`.
 * Such a value is refused, as `NaN`: a bounded definite reduction
 * (`definiteReduction()`) can still give the value, and otherwise the integral
 * stays unevaluated. A value is refused only when the integrand is proven real
 * on the interval (`provenRealOnInterval`), so a correct complex value
 * (`∫₋₁³ √x dx`) is kept.
 */
function isWronglyComplex(limit: DefiniteLimit, value: Expression): boolean {
  return (
    hasImaginaryPart(value) &&
    provenRealOnInterval(
      integrandWithValues(limit),
      limit.variable,
      limit.lower,
      limit.upper
    )
  );
}

/** The integral over `limit` from the antiderivative `found`, or `undefined`
 * when the integral stays unevaluated. */
function integralFromAntiderivative(
  limit: DefiniteLimit,
  found: Antiderivative,
  /** `unstableClosedForms.count` before the antiderivative was computed. */
  unstableBefore: number
): Expression | undefined {
  const { ce, variable, lower, upper } = limit;
  // The antiderivative could NOT be fully found — the result is either an inert
  // `Integrate` (e.g. an unknown integrand, or `√(1−x²)/(1+x²)`) or an `Add`
  // that still contains one (e.g. `∫ (g(x) + 5) dx → 5x + Integrate(g, x)`).
  // Keep the definite integral inert; do NOT wrap it in `EvaluateAt`.
  // Beta-reducing the integrand at the bounds would capture the integration
  // variable and silently collapse the integral to a wrong finite value (∫₋₁¹
  // √(1−x²)/(1+x²) dx → 0, the `+5` case → 10, etc.). The `.N()` path
  // (NIntegrate quadrature) still gives the value. See CORRECTNESS_FINDINGS
  // P0-1.
  //
  // The same applies when the antiderivative has a `Sign(u)` term with `u`
  // depending on the variable that the integral could not be split at and
  // `continuousAcrossSigns` could not make continuous (`u` is not linear in the
  // variable). That term jumps where `u` changes sign, and if that point is
  // between the bounds, `F(b) − F(a)` includes the jump and is wrong.
  if (
    found.primitive.has('Integrate') ||
    (!found.isContinuous && hasVariableSign(found.primitive, variable))
  )
    return definiteReduction(limit);

  // The integrand is unbounded at a point STRICTLY INSIDE the bounds, so the
  // fundamental theorem of calculus does not apply and the integral diverges.
  // Differencing the antiderivative anyway would report a finite value for a
  // divergent integral (∫₋₁¹ dt/t → 0, ∫₋₁¹ dt/t² → −2). When the integrand
  // keeps one sign on both sides of every pole the integral diverges to that
  // infinity (∫₋₁¹ dt/t² → +∞, as ∫₀¹ dt/t → +∞ already does). When it changes
  // sign (`mixed`) the integral has no value, not even an infinite one: `NaN`.
  // When the direction of the divergence is not established (`unknown`) the
  // integral stays inert, as when the antiderivative is not fully found.
  // `interiorPoleVerdict` only answers for a proven pole, so a correct closed
  // form is never lost this way.
  const pole = interiorPoleOf(limit);
  if (pole)
    return pole.sign === 'unknown' ? undefined : poleVerdictValue(ce, pole);

  // The integrand may have a pole between the bounds, at a point whose position
  // depends on a symbol with no value: `(y − a)⁻²` over `[0, 4]` has its pole
  // inside for `0 ≤ a ≤ 4`, where the integral is `+∞`, but the antiderivative
  // difference `−1/a − 1/(4 − a)` is finite. The integral stays unevaluated,
  // unless the declared type of the symbol or an assumption proves the pole
  // outside the bounds (`a > 4`). The integration variable of an enclosing
  // integral is examined over its range: the inner integral of
  // `∫₀¹⁰ ∫₃⁴ (y − x)⁻² dx dy` stays unevaluated (the pole `x = y` is in
  // `[3, 4]` for some `y`), so the outer one does too, while
  // `∫₅¹⁰ ∫₃⁴ (y − x)⁻² dx dy` is evaluated.
  if (
    symbolicPoleMayBeInside(
      integrandWithValues(limit),
      variable,
      lower,
      upper,
      ce,
      limit.ranges
    )
  )
    return undefined;

  // The closed form of a polynomial of degree above 8 times exp, sin or cos
  // (`unstableClosedForms`) is exact, but its terms at a bound other than 0 or
  // ±∞ reach about `n!/|a|ⁿ⁺¹` and cancel under `.N()`: `∫₀²⁰ x¹⁰⁰·e⁻ˣ dx` gave
  // 0 for about 6.43e120 (CE-1311). Keep the integral inert, as before the
  // closed form existed; `.N()` takes the quadrature. The count also changes
  // when a closed form is computed and then not kept (a provider alternative,
  // an attempt inside `antiderivative()`): the integral is then inert too,
  // which gives no wrong value. The pole checks above come first: they do not
  // use the closed form.
  if (
    unstableClosedForms.count !== unstableBefore &&
    ![lower, upper].every(
      (bound) =>
        (isNumber(bound) && bound.isSame(0)) || bound.isInfinity === true
    )
  )
    return undefined;

  return antiderivativeAtBounds(limit, found);
}

/**
 * The value of the closed form `found` between the bounds, or `undefined` when
 * the integral stays unevaluated.
 *
 * Resolve any parameter-dependent endpoint indeterminate left by FTC at a
 * limit-point bound (0, ±∞): emit a convergence-guarded restriction, or keep
 * the integral inert (fail closed) rather than leak an indeterminate form
 * (`0^…`, `∞^…`).
 */
function antiderivativeAtBounds(
  limit: DefiniteLimit,
  { primitive, value }: Antiderivative
): Expression | undefined {
  const { ce, integrand, variable, lower, upper, numeric } = limit;
  let raw = value ?? valueBetweenBounds(limit, primitive);
  // An antiderivative with no value at a bound can evaluate to an error rather
  // than `NaN` (`cos(1/t)` at `0` is `cos(~∞)`, an incompatible-type error): it
  // is no value either, and is read as `NaN` so that the integral stays
  // unevaluated below instead of returning the error.
  if (!raw.isValid) raw = ce.NaN;
  // FTC at an infinite bound can leave a `poly(var)·e^{−c·var}`-type `∞·0`
  // product that naive substitution collapses to NaN, and so can a finite bound
  // (`t·ln t − t` at `0`). Re-resolve each such endpoint as a genuine limit of
  // the antiderivative (see `improperEndpointValue`).
  if (raw.isNaN === true)
    raw =
      improperEndpointValue(primitive, variable, lower, upper, ce, numeric) ??
      raw;
  // A pole AT a finite bound: the antiderivative is not finite there (`−1/t` at
  // `0` gives `~∞`), so the difference has no sign. The integral is the
  // one-sided limit from inside the interval, which diverges with the sign of
  // the integrand next to the bound (`∫₀¹ t⁻² dt` is `+∞`). Poles at both
  // bounds with different signs give an integral with no value, `NaN`, as for
  // an interior pole that changes sign. The check runs only when the
  // antiderivative difference is not finite: it alone cannot tell an integrable
  // singularity of order close to 1 (`t^(−0.95)`) from a pole (see
  // `endpointPoleVerdict`).
  if (raw.isNaN === true || raw.isInfinity === true) {
    const valued = integrandWithValues(limit);
    const endpoint =
      endpointPoleVerdict(valued, variable, lower, upper, ce) ??
      halfLinePoleVerdict(ce, valued, primitive, variable, lower, upper);
    if (endpoint?.sign === 'mixed') return ce.NaN;
    if (endpoint !== undefined) raw = poleVerdictValue(ce, endpoint);
    // A complex infinity (`~∞`) is not the value of the integral of a real
    // integrand over a real interval: that integral is a real number, `+∞`,
    // `−∞`, or has no value. Without a verdict, the integral stays unevaluated
    // (`NaN` makes it inert below).
    else if (
      raw.isSame(ce.ComplexInfinity) &&
      isRealOnInterval(valued, variable, lower, upper, ce)
    )
      raw = ce.NaN;
  }
  // `definiteReduction()` can still give the value.
  if (raw.isNaN !== true && isWronglyComplex(limit, raw)) raw = ce.NaN;

  // A NaN result is an unresolved indeterminate, not a leak-free value — fail
  // closed (inert) rather than leak the NaN.
  let resolved = raw.isNaN === true ? null : resolveEndpointLeaks(raw, ce);
  // A resolved leak can leave an `∞·0` product, which evaluates to `NaN`:
  // `−∞·e^{(−∞)·s}/s` for `∫₀^∞ t·e^{−st} dt`. The limit of a polynomial times
  // an exponential is then taken term by term (`polyExpEndpointValue`).
  let resolvedValue =
    resolved === null || isSymbol(resolved.guard, 'True')
      ? undefined
      : resolved.value.evaluate({ numericApproximation: numeric });
  if (resolved === null || resolvedValue?.isNaN === true) {
    const viaTerms = polyExpEndpointValue(
      primitive,
      variable,
      lower,
      upper,
      ce,
      numeric
    );
    // With no value, `resolved` is `null`, as for a leak that has no limit.
    resolved = viaTerms ?? null;
    resolvedValue = viaTerms?.value;
    if (viaTerms !== undefined) raw = viaTerms.value;
  }

  if (
    resolved === null ||
    raw.has(['Integrate', 'Limit', 'EvaluateAt']) ||
    losesExactness(limit, raw)
  ) {
    const reduced = definiteReduction(limit);
    if (reduced !== undefined) return reduced;
  }
  if (resolved === null) return undefined;

  if (isSymbol(resolved.guard, 'True')) {
    // Leak-free: `raw` is the value, and is not evaluated a second time (that
    // pass was about 35–40% of the evaluation of a definite Gaussian integral).
    //
    // A closed form from the power rule with a symbolic exponent is the value
    // only when the exponent is not `−1` (`∫₁² t^(−n) dt` is `ln 2` at
    // `n = 1`): the condition is carried as a guard (see
    // `powerRuleParameterGuard`). When the exponent IS `−1` (an assumption
    // `n = 1`), the closed form is not the value and the integral stays
    // unevaluated.
    const parameterGuard = powerRuleParameterGuard(ce, integrand, variable);
    return parameterGuard === undefined
      ? raw
      : (conditionalValue(ce, raw, parameterGuard) ?? undefined);
  }
  // The resolved value is `raw` with each leak replaced by its limit, which can
  // leave like terms uncollected (`½√(π/a) + ½√(π/a)` for
  // `∫_{−∞}^{∞} e^{−az²} dz`): evaluate it once more before it is wrapped.
  const guarded = conditionalValue(
    ce,
    resolvedValue ?? resolved.value.evaluate({ numericApproximation: numeric }),
    resolved.guard
  );
  // A value with no condition left: the convergence condition `1 - p < 0`
  // holds, and `-1/(1 - p)` is `1/(p - 1)`.
  return guarded === null ? undefined : withoutNegativeNumerator(guarded);
}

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
