/** What the calculus operators share: the variables and the formulas of an
 *  operand, the lists it reads, and the calls it holds. Used by `calculus.ts`
 *  and `integrate.ts`; imports neither. */
import { formulaEvaluation } from '../boxed-expression/prepare-quotation.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import {
  formulaParameters,
  formulaVariableNames as formulaOperatorVariables,
  isFormulaHead,
  isMeaning,
} from '../boxed-expression/quotation.js';
import { freeNameHomeScope } from '../binding-unit.js';
import { sameSyntactic } from '../boxed-expression/compare.js';
import type {
  BoxedDefinition,
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
  BoxedValueDefinition,
} from '../global-types.js';
import type { Type } from '../../common/type/types.js';
import {
  functionResult,
  stripMissingFromType,
} from '../../common/type/utils.js';
import { cannotHoldAList, isSubtype } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import {
  rebindEscapingCurrentScope,
  liftIntegrand,
  inlineCallsReadingNames,
  holdsLiteralReadingTwice,
  namesReadByCalledFunctions,
  namesReadThroughValues as namesReadByFunction,
  rebuildCall,
  formulaLiteralApart,
  leavingParameters,
  namesInUse,
  valueDefinitionOfOccurrence,
  withValueShield,
  isOperatorDef,
  isValueDef,
  reduceParseHeads,
  formulaSymbols,
} from '../boxed-expression/utils.js';
import {
  isDictionary,
  isFunction,
  isSymbol,
  sym,
  readBinding,
} from '../boxed-expression/type-guards.js';
import {
  functionLiteralParameterName,
  functionLiteralParameterNames,
  isFunctionLiteralParameter,
} from '../boxed-expression/function-literal.js';
import {
  broadcastableParamSlots,
  type BroadcastSlotPlan,
} from '../boxed-expression/boxed-function.js';
import { pointVariableNames } from '../boxed-expression/binding-sites.js';
import {
  binderBindingOf,
  boundVariableNames,
  calledParameterValue,
  callableBindingInContext,
  isBinderVariable,
  parameterActivationValue,
  readsActivation,
  readsActivationHalf,
  rewriteWithBinders,
  sameBindingDef,
  valueDefinitionInContext,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import { endedCallVariable } from '../boxed-expression/ambient-chain.js';
import {
  inFormulaCaller,
  isEnclosingCoefficient,
  withVisibleValues,
} from '../boxed-expression/hidden-values.js';
import { inScopeContext } from '../boxed-expression/lazy-view-context.js';
import {
  isTransitivelyPure,
  repeatsWithoutEffect,
} from '../boxed-expression/transitive-purity.js';
import {
  renamedApartFromCalls,
  functionWithReachableNames,
  isApplicableDef,
  renameBinderCapturingValues,
  valueBinderNames,
  calculusNodesAtValues,
  calculusPointValues,
  OPERATORS_WITH_POINT,
} from '../function-utils.js';
import {
  expandHiddenReads,
  withCoefficientsApart,
} from '../symbolic/derivative.js';
import {
  MAX_SIZE_EAGER_COLLECTION,
  typeCouldBeCollection,
  isTupleShapedType,
} from '../collection-utils.js';
import { freshSymbolName } from '../symbolic/solver-utils.js';
import { resolveDerivativeFunctionLiteral } from '../derivative-function-literal.js';
import {
  asWrittenList,
  isLongList,
  listElements,
  nestedListLength,
  rebuildWithBinding,
  withParameterLists,
  readsListWhole,
  writesList,
} from './parameter-lists.js';
import { implicitIntegrationVariable } from '../boxed-expression/integration-variables.js';
import {
  isLibraryOperator,
  libraryNameHiddenInContext,
  libraryNamesShadowedIn,
  libraryRuleBlocked,
  shadowsLibraryOperator,
  withLibraryBindings,
} from '../library-shadowing.js';

/** `list<any>`, parsed once when the module loads, so the list tests below
 * do not parse the string on each call. */
export const LIST_OF_ANY_TYPE = parseType('list<any>');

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
export function rebindVariablesOfResult(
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
 * Whether the evaluation of `expr` computes an `NIntegrate` or an `NLimit`
 * whose function reads a name that has no value. Such a call gives `NaN`
 * (`docs/SCOPING-MODEL.md`, "The arguments of a call").
 *
 * These calls do not count, because their evaluation gives no `NaN`: a call
 * with a bound or a point that has no value stays unevaluated, and so does the
 * operand of a `D`. A name that `expr` binds around the call (the index of a
 * `Sum`) gets its value in the evaluation: it is not in the `unknowns` of the
 * node that binds it, so it is removed from the free names `enclosing` there.
 */
function holdsNumericalCallWithNoValue(
  expr: Expression,
  enclosing?: ReadonlyArray<string>
): boolean {
  if (!isFunction(expr) || !expr.has(['NIntegrate', 'NLimit'])) return false;
  if (isLibraryOperator(expr, 'D')) return false;
  const free = enclosing
    ? expr.unknowns.filter((name) => enclosing.includes(name))
    : expr.unknowns;
  const readsFree = (e: Expression) =>
    e.unknowns.some((name) => free.includes(name));
  if (
    (isLibraryOperator(expr, 'NIntegrate') ||
      isLibraryOperator(expr, 'NLimit')) &&
    !expr.ops.slice(1).some(readsFree)
  ) {
    if (readsFree(expr.op1)) return true;
    // The names that the body of a called function or a stored formula reads.
    const own = expr.op1.unknowns;
    const literal = resolveDerivativeFunctionLiteral(expr.op1) ?? expr.op1;
    for (const name of namesReadByFunction(literal))
      if (
        !own.includes(name) &&
        (expr.engine.lookupDefinition(name) === undefined ||
          expr.engine.symbol(name).unknowns.length > 0)
      )
        return true;
  }
  return expr.ops.some((op) => holdsNumericalCallWithNoValue(op, free));
}

/**
 * The evaluation of an open expression, such as the derivative
 * `x·D(F, x) + F` of `x·F` with `F = NIntegrate(t ↦ t·x², 0, 1)`. A part that
 * would be `NaN` only because a name has no value yet
 * (`holdsNumericalCallWithNoValue()`) stays as it is written. The elements of
 * a list or a tuple and the terms of a sum are separate parts.
 */
export function evaluateOpenExpression(
  expr: Expression,
  options?: { numericApproximation?: boolean }
): Expression {
  if (!holdsNumericalCallWithNoValue(expr)) return expr.evaluate(options);
  if (!isFunction(expr)) return expr;
  const ce = expr.engine;
  if (isLibraryOperator(expr, 'List') || isLibraryOperator(expr, 'Tuple'))
    return ce.function(
      expr.operator,
      expr.ops.map((op) => evaluateOpenExpression(op, options))
    );
  if (isLibraryOperator(expr, 'Add')) {
    const isOpen = (op: Expression) => holdsNumericalCallWithNoValue(op);
    const settled = expr.ops.filter((op) => !isOpen(op));
    if (settled.length > 0)
      return ce.function('Add', [
        ...expr.ops.filter(isOpen),
        ce.function('Add', settled).evaluate(options),
      ]);
  }
  return expr;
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
export function rebindEscapingBinderResult(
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
        evaluateOpenExpression(inlined, { numericApproximation })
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
  if (
    length === undefined &&
    !call.op1.has(['D', 'Limit', 'Series', 'Integrate'])
  )
    return undefined;
  const points = listsAtVariables(expression);
  const outer = new Set(points.keys());
  // A nested derivative or indefinite integral can have its own point.
  // Shield it with the outer points until the formula is computed, then
  // apply the same index to all of them, including an unsolved integral.
  let canPair = true;
  const nestedPoints = (node: Expression): number | undefined => {
    let size: number | undefined;
    for (const [name, value] of calculusPointValues(node)) {
      if (points.has(name)) continue;
      if (!value.isIndexedCollection || isFunction(value, 'Tuple')) continue;
      const elements = isTransitivelyPure(value)
        ? listElements(value)
        : undefined;
      if (!elements) {
        canPair = false;
        continue;
      }
      points.set(name, elements);
      size ??= elements.length;
    }
    return size;
  };
  const count = length ?? nestedListLength(ce, call, outer, nestedPoints);
  if (count === undefined || !canPair) return undefined;
  if (points.size > outer.size) {
    if (
      !repeatsWithoutEffect([call], new Set()) ||
      readsListWhole(call.op1, new Set(points.keys()))
    )
      return undefined;
    for (const elements of points.values())
      if (
        elements.some((x) => x.isIndexedCollection && !isFunction(x, 'Tuple'))
      )
        return undefined;
  } else if (length === undefined && !isTransitivelyPure(call))
    return undefined;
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
export function calculusEvaluation(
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
export function holdsHiddenLibraryDerivative(expr: Expression): boolean {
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
export function renamedApartFromLists(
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

/** The variable of the limit at index `i` of `Integrate(...ops)` before the
 * evaluation writes the variable of an integrand that is a single name. */
export function variableOfLimit(
  ops: readonly Expression[],
  i: number
): string | undefined {
  const [integrand, ...limits] = ops;
  return (
    limitVariable(limits[i]) ??
    (isSymbol(integrand) &&
    isFunction(limits[i]) &&
    sym(limits[i].op1) === 'Nothing'
      ? (implicitIntegrationVariable(integrand, limits, i) ?? undefined)
      : undefined)
  );
}

/** The names of the integration variables of `Integrate(...ops)`: the
 * variable of each limit (`variableOfLimit()`) and the names that the
 * parameters of a function-literal integrand bind. */
export function integrationVariableNames(ops: readonly Expression[]): string[] {
  const [integrand, ...limits] = ops;
  if (integrand === undefined) return [];
  const names: string[] = [];
  for (const i of limits.keys()) {
    const v = variableOfLimit(ops, i);
    if (v) names.push(v);
  }
  if (isFunction(integrand, 'Function'))
    for (const p of integrand.ops.slice(1))
      names.push(...functionLiteralParameterNames(p));
  return names;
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

/** The reader of the lists that the constants of the program hold: the list
 * that the constant `s` holds, or `undefined`. A list that is too long to be
 * written out (`isLongList()`) is a lazy collection. With `variables`, it reads
 * the variables of the program too, but not a parameter or a local. */
export function constantListReader(
  ce: ComputeEngine,
  variables = false
): (s: Expression & { symbol: string }) => Expression | undefined {
  const lists = new Map<object, Expression | undefined>();
  return (s) => {
    const def = valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
    if (def === undefined) return undefined;
    if (!def.isConstant && (!variables || readsActivationHalf(def)))
      return undefined;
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

/** Symbolic calculus resolves a callable parameter only in call position.
 * Integration also reduces literal applications before retrying the integral. */
export function withParameterCalls(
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
export type FormulaValueAt = (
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
export function rewriteFormula(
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

export const NO_NAMES: ReadonlySet<string> = new Set();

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
export function withOperandBindings<T>(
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
 * The value or operator definition that `def` holds. Two
 * `BoxedDefinition` objects can hold the same definition:
 * `callableBindingInContext()` returns a new one for a call whose scope was
 * popped.
 */
export function definitionOf(
  def: BoxedDefinition | undefined
): object | undefined {
  if (def === undefined) return undefined;
  return 'value' in def ? def.value : def.operator;
}

/** An integration variable and its bounds. */
export type IntegrationRange = {
  name: string;
  lower: Expression;
  upper: Expression;
};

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
export const enclosingRangesOf = new WeakMap<
  ComputeEngine,
  ReadonlyArray<IntegrationRange>
>();

/** The ranges of the integrals that enclose the one that `ce` evaluates
 * (see `enclosingRangesOf`). */
export function enclosingRanges(
  ce: ComputeEngine
): ReadonlyArray<IntegrationRange> {
  return enclosingRangesOf.get(ce) ?? [];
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
 * no value, and a constant of the library (`Pi`, `ExponentialE`), are left as
 * they are.
 *
 * A constant of the program is replaced by its value, also when the value is
 * hidden: the exact route hides the values of the coefficients, so that the
 * closed form keeps their names (`withSymbolicIntegrand()`). The value of a
 * constant does not change, so the check gives the answer for the integrand
 * written with the number. The value of a visible constant is also necessary:
 * the search for poles reads an exponent only when it is a number, so it does
 * not find the pole of `x^c` with `const c = -1`. A variable with a hidden
 * value stays a symbol.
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
export function withAssignedValues(
  ce: ComputeEngine,
  body: Expression,
  variables: readonly string[],
  onlyCaptured = false
): Expression {
  const values: Record<string, Expression> = {};
  const isWholeFormula = singleNameOf(body) !== undefined;
  const apart = apartFromVariables(ce, body, variables);
  const system = ce.contextStack[0]?.lexicalScope;
  // The value to write in place of the name `name` with the definition `def`,
  // or `undefined` when the name stays.
  const valueOf = (
    name: string,
    def: BoxedValueDefinition
  ): Expression | undefined => {
    const isConstant = def.isConstant === true;
    const holdsFormula = isWholeFormula || isFunctionLiteralParameter(def);
    if (!holdsFormula && !def._hasValueProvider) {
      const stored = isConstant ? def.storedValue : def.value;
      const separate = stored && apart(stored);
      if (separate !== stored) return separate;
    }
    if (onlyCaptured) return undefined;
    const library = system?.bindings.get(name);
    if (isConstant && isValueDef(library) && library.value === def)
      return undefined;
    const value = isConstant ? def.storedValue : def.value;
    if (value === undefined || value === null) return undefined;
    // The value of a constant can read another constant, hidden or not, in the
    // scope of its declaration: it is evaluated with the coefficients
    // visible. A value with an effect (a stored `Random()`) is not read:
    // the check would run the effect at each sample.
    const read = !isConstant
      ? value
      : inFormulaCaller(() =>
          isTransitivelyPure(value) ? value.evaluate() : undefined
        );
    return read === undefined || holdsFormula ? read : apart(read);
  };

  const formula = onlyCaptured
    ? body
    : withOtherBindingsApart(ce, body, variables, valueOf, values);
  for (const name of formula.symbols) {
    if (variables.includes(name)) continue;
    const def = ce.lookupDefinition(name);
    if (!isValueDef(def)) continue;
    const value = valueOf(name, def.value);
    if (value !== undefined) values[name] = value;
  }
  return Object.keys(values).length > 0 ? formula.subs(values) : body;
}

/** A name for the variable `name` of the program that no name of `used` and no
 * definition has. It is added to `used`. Only the checks for a pole read this
 * name: it is not in their answer. */
function programVariableName(
  ce: ComputeEngine,
  name: string,
  used: Set<string>
): string {
  for (;;) {
    const other = freshSymbolName(`ProgramVariable_${name}`, used);
    used.add(other);
    if (ce.lookupDefinition(other) === undefined) return other;
  }
}

/**
 * `body` with a new name for each symbol that reads another definition than the
 * one its name has in the current scope, or that reads none when its name has
 * one there. The value that `valueOf` gives for the definition is added to
 * `values` with the new name. The variable of an enclosing binder keeps its
 * name.
 *
 * The body of a called function written in the integrand
 * (`inlineCallsAtVariables()`) has such symbols. With `a = 1`,
 * `g(t) = 1/(t - a)^2` and `f(a) = Integrate(g(x), Limits(x, 0, 5))`, the pole of
 * the integral of `f(7)` is at 1: the `a` of `g` is not the parameter of `f`.
 */
function withOtherBindingsApart(
  ce: ComputeEngine,
  body: Expression,
  variables: readonly string[],
  valueOf: (name: string, def: BoxedValueDefinition) => Expression | undefined,
  values: Record<string, Expression>
): Expression {
  // By definition, and by name for the symbols that read none.
  const renamed = new Map<BoxedValueDefinition | string, Expression>();
  let used: Set<string> | undefined;
  return rewriteWithBinders(body, (s, shadowed) => {
    const name = s.symbol;
    if (shadowed?.has(name) || variables.includes(name)) return s;
    const def = valueDefinitionOfOccurrence(s);
    const here = ce.lookupDefinition(name);
    if (sameBindingDef(isValueDef(here) ? here.value : undefined, def))
      return s;
    if (def !== undefined && isBinderVariable(def)) return s;
    const key = def ?? name;
    let symbol = renamed.get(key);
    if (symbol === undefined) {
      used ??= new Set([...namesReadThroughValues(ce, body), ...variables]);
      const other = programVariableName(ce, name, used);
      const value = def && valueOf(name, def);
      if (value !== undefined) values[other] = value;
      symbol = ce.symbol(other);
      renamed.set(key, symbol);
    }
    return symbol;
  });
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
    used ??= new Set([...namesReadThroughValues(ce, body), ...names]);
    return programVariableName(ce, name, used);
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
export function listIntegrandShape(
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
 * The variable that the limit `l` of an integral names, or `undefined`. The
 * canonical form of `Integrate` writes the variable of each limit, also when
 * the source names none (`nameIntegralLimits()`), except for an integrand
 * that does not have one: a constant, or a single name (`\int_0^1 x`), whose
 * variable `Integrate` writes when it is evaluated.
 */
export function limitVariable(l: Expression): string | undefined {
  const v = isFunction(l) ? sym(l.op1) : undefined;
  return v === 'Nothing' ? undefined : v;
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
export function threadedListIntegrands(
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

/** No names are bound: used at a definition boundary that binds none. */
export const NO_BOUND_NAMES: ReadonlySet<string> = new Set<string>();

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
export function shadowedCallsIn(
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
export function inlineShadowedCalls(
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

/** The expression that a parenthesized operand holds. A sequence of one
 * expression is that expression. */
export function withoutParentheses(
  f: Expression | undefined
): Expression | undefined {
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
 * A call can read a variable through a stored formula, which may itself
 * call a function. Expand both together with a bound on the number of
 * rounds, as `solve()` does. Rebuilding the calculus operator after each
 * expansion would never stop with P := g(2) + x and g(a) := a·P.
 * D has its own rules for a call that reads the variable directly.
 */
export function expandFormulaCalls(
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
export function formulaVariableNames(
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
export function readsNamesOfTwoBindings(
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
