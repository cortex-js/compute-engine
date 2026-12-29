import { antiderivative, withIntegrationStepBudget } from './antiderivative.js';
import type { Expression, Scope } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
  sym,
} from '../boxed-expression/type-guards.js';
import { sameSyntactic } from '../boxed-expression/compare.js';
import {
  isReadAsConstant,
  isReplacedByValue,
} from '../boxed-expression/constant-unknown.js';
import {
  inlineCallsReadingNames,
  withValueShield,
} from '../boxed-expression/utils.js';
import {
  getPolynomialCoefficients,
  polynomialDegree,
} from '../boxed-expression/polynomials.js';
import { formulaOfApplication } from '../boxed-expression/applied-formula.js';
import {
  derivativeOrderOfDependent,
  explicitDerivativeRhs,
  isDependentFunction,
  isDerivativeOfDependent,
  replaceDerivativeOfDependent,
} from '../differential-equation-utils.js';
import { durandKernerRoots } from '../numerics/polynomial-roots.js';
import {
  appendDistinctRoot,
  characteristicPolynomial,
  collectSymbols,
  integrationConstants,
  rootMultiplicity,
  solutionRecord,
} from './solver-utils.js';
import { withRadianConvention } from './angular-unit.js';
import {
  integrationConstantNames,
  withIntegrationConstants,
} from '../boxed-expression/arbitrary-constants.js';
import { isLibraryConstant } from '../library-shadowing.js';

/**
 * The step budget of one variation-of-parameters step of `DSolve`: the two
 * antiderivatives `u₁ = ∫ −y₂·g/(a·W) dx` and `u₂ = ∫ y₁·g/(a·W) dx` of a
 * second-order linear equation, with the simplification of their integrands.
 * A step is one `checkDeadline` call on the engine frame (see
 * `ANTIDERIVATIVE_STEP_BUDGET` in `antiderivative.ts`, which also bounds each
 * of the two antiderivatives).
 *
 * When the budget is spent, this step gives no solution and the equation
 * stays an unevaluated `DSolve`, as when an antiderivative does not close. A
 * deadline or a step budget of a caller still applies inside, and its expiry
 * goes to the caller.
 */
//
// Calibrated with the 93 test files that use `Integrate`, `DSolve` or
// `antiderivative`, rule steps counted: the most steps that one
// variation-of-parameters step took was 1,283 (5 steps were measured, all
// in `differential-equations.test.ts`), and the most steps that one call of
// the antiderivative took was 11,442. The budget is the same as
// `ANTIDERIVATIVE_STEP_BUDGET`, about nine times the larger number, so
// that the step does not stop an integral that the antiderivative alone
// would close.
export const DSOLVE_VARIATION_STEP_BUDGET = 100_000;

/**
 * The step budget that a variation-of-parameters step uses. It is
 * `DSOLVE_VARIATION_STEP_BUDGET`; a test can set a smaller value, to spend
 * the budget in less time.
 *
 * @internal
 */
export const dSolveVariationBudget: { steps: number } = {
  steps: DSOLVE_VARIATION_STEP_BUDGET,
};

/** The label of the span that holds the variation-of-parameters budget. */
const DSOLVE_VARIATION_SPAN = 'dsolve:variation-of-parameters';

/**
 * The steps that the last variation-of-parameters step of `DSolve` spent
 * (see `DSOLVE_VARIATION_STEP_BUDGET`), and if the budget was spent before
 * the step ended. A diagnostic: it is shared by every engine.
 */
export const dSolveVariationStats: { steps: number; spent: boolean } = {
  steps: 0,
  spent: false,
};

/**
 * Run the variation-of-parameters step `fn` within
 * `DSOLVE_VARIATION_STEP_BUDGET`. The result is `undefined` (no solution)
 * when the budget is spent.
 */
function withVariationBudget<T>(
  ce: Expression['engine'],
  fn: () => T | undefined
): T | undefined {
  return withIntegrationStepBudget(
    ce,
    { steps: dSolveVariationBudget.steps, label: DSOLVE_VARIATION_SPAN },
    fn,
    () => undefined,
    dSolveVariationStats
  );
}

interface LinearTermCoefficients {
  derivative: Expression;
  dependent: Expression;
  rest: Expression;
}

interface DerivativeTermCoefficients {
  coefficients: Map<number, Expression>;
  rest: Expression;
}

interface SystemLinearTerms {
  coefficients: Expression[];
  rest: Expression;
}

interface ScalarProblem {
  equation: Expression;
  conditions: readonly Expression[];
}

function functionName(expr: Expression): string | undefined {
  if (!isFunction(expr)) return undefined;
  return expr.operator;
}

/** True when `equation`, or an item of it when it is a `List`, is an
 * `Equal` with more than two operands (a chain `a = b = c`). */
function hasEqualChain(equation: Expression): boolean {
  const items = isFunction(equation, 'List') ? equation.ops : [equation];
  return items.some((item) => isFunction(item, 'Equal') && item.nops > 2);
}

function scalarProblem(
  equation: Expression,
  dependent: Expression
): ScalarProblem {
  if (isFunction(dependent, 'List') || !isFunction(equation, 'List'))
    return { equation, conditions: [] };

  const [ode, ...conditions] = equation.ops;
  return ode ? { equation: ode, conditions } : { equation, conditions: [] };
}

function splitTerm(
  term: Expression,
  dependentName: string,
  independentName: string
): { kind: 'derivative' | 'dependent' | 'rest'; coefficient: Expression } {
  const ce = term.engine;

  if (isDerivativeOfDependent(term, dependentName, independentName))
    return { kind: 'derivative', coefficient: ce.One };

  if (isDependentFunction(term, dependentName, independentName))
    return { kind: 'dependent', coefficient: ce.One };

  if (isFunction(term, 'Negate')) {
    const result = splitTerm(term.op1, dependentName, independentName);
    return { ...result, coefficient: result.coefficient.neg() };
  }

  // A quotient like `y(x)/x` or `y'(x)/x²` is linear with coefficient
  // 1/denominator — but only when the denominator is free of the dependent
  // function (`y'/y` is nonlinear and must stay `rest`).
  if (isFunction(term, 'Divide')) {
    if (referencesDependent(term.op2, dependentName))
      return { kind: 'rest', coefficient: term };
    const result = splitTerm(term.op1, dependentName, independentName);
    if (result.kind === 'rest') return { kind: 'rest', coefficient: term };
    return {
      ...result,
      coefficient: ce.function('Divide', [result.coefficient, term.op2]),
    };
  }

  if (isFunction(term, 'Multiply')) {
    let derivativeIndex = -1;
    let dependentIndex = -1;

    for (let i = 0; i < term.ops.length; i++) {
      if (
        isDerivativeOfDependent(term.ops[i], dependentName, independentName)
      ) {
        if (derivativeIndex >= 0) return { kind: 'rest', coefficient: term };
        derivativeIndex = i;
      } else if (
        isDependentFunction(term.ops[i], dependentName, independentName)
      ) {
        if (dependentIndex >= 0) return { kind: 'rest', coefficient: term };
        dependentIndex = i;
      }
    }

    if (derivativeIndex >= 0 && dependentIndex >= 0)
      return { kind: 'rest', coefficient: term };

    const matchedIndex =
      derivativeIndex >= 0 ? derivativeIndex : dependentIndex;
    if (matchedIndex >= 0) {
      const coefficientFactors = term.ops.filter((_, i) => i !== matchedIndex);
      const coefficient =
        coefficientFactors.length === 0
          ? ce.One
          : ce.function('Multiply', coefficientFactors);
      return {
        kind: derivativeIndex >= 0 ? 'derivative' : 'dependent',
        coefficient,
      };
    }
  }

  return { kind: 'rest', coefficient: term };
}

function hasDependentOrDerivative(
  expr: Expression,
  dependentName: string,
  independentName: string
): boolean {
  if (isDependentFunction(expr, dependentName, independentName)) return true;
  if (
    derivativeOrderOfDependent(expr, dependentName, independentName) !==
    undefined
  )
    return true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((op) =>
    hasDependentOrDerivative(op, dependentName, independentName)
  );
}

/**
 * Whether `expr` contains a derivative (order ≥ 1) of the dependent function
 * anywhere. Unlike `hasDependentOrDerivative`, a bare `y(x)` does not match —
 * only genuine derivative terms do.
 */
function hasDerivativeOfDependent(
  expr: Expression,
  dependentName: string,
  independentName: string
): boolean {
  if (
    derivativeOrderOfDependent(expr, dependentName, independentName) !==
    undefined
  )
    return true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((op) =>
    hasDerivativeOfDependent(op, dependentName, independentName)
  );
}

/**
 * Whether `expr` mentions the dependent function head (or symbol) anywhere,
 * regardless of its argument. Unlike `hasDependentOrDerivative`, this also
 * matches non-standard occurrences such as `y(2x)`, which are not valid
 * forcing terms for the linear first-order solver.
 */
function referencesDependent(expr: Expression, dependentName: string): boolean {
  if (isSymbol(expr, dependentName)) return true;
  if (isFunction(expr)) {
    if (expr.operator === dependentName) return true;
    return expr.ops.some((op) => referencesDependent(op, dependentName));
  }
  return false;
}

/**
 * Build a sum of `terms` without canonicalizing them. Canonical `Add`/`Multiply`
 * type-checks operands, and an unrecognized higher-order derivative term such as
 * `x^2 * y''` (type `expression` when the dependent function is undeclared) would
 * be rewritten to an `Error` node — silently dropping the derivative from the
 * residual. Accumulating structurally preserves the derivative so the guard in
 * `dSolve` can detect it and stay inert.
 */
function structuralSum(
  ce: Expression['engine'],
  terms: Expression[]
): Expression {
  const nonzero = terms.filter((t) => !t.isSame(0));
  if (nonzero.length === 0) return ce.Zero;
  if (nonzero.length === 1) return nonzero[0];
  return ce.function('Add', nonzero, { form: 'structural' });
}

function structuralNeg(expr: Expression): Expression {
  const ce = expr.engine;
  if (expr.isSame(0)) return ce.Zero;
  return ce.function('Negate', [expr], { form: 'structural' });
}

/** Flatten nested `Add`/`Subtract`/`Negate` into a list of addends, so a
 *  spelling like `Subtract(Subtract(y'', y'), y)` splits into individual
 *  terms instead of leaving a compound operand that lands in `rest`. */
function flattenAddends(residual: Expression): Expression[] {
  const terms: Expression[] = [];
  const flatten = (expr: Expression, negate: boolean): void => {
    if (isFunction(expr, 'Add')) for (const op of expr.ops) flatten(op, negate);
    else if (isFunction(expr, 'Subtract')) {
      flatten(expr.op1, negate);
      flatten(expr.op2, !negate);
    } else if (isFunction(expr, 'Negate')) flatten(expr.op1, !negate);
    else terms.push(negate ? expr.neg() : expr);
  };
  flatten(residual, false);
  return terms;
}

function collectLinearTerms(
  residual: Expression,
  dependentName: string,
  independentName: string
): LinearTermCoefficients {
  const ce = residual.engine;
  const terms = flattenAddends(residual);
  let derivative = ce.Zero;
  let dependent = ce.Zero;
  const restTerms: Expression[] = [];

  for (const term of terms) {
    const split = splitTerm(term, dependentName, independentName);
    if (split.kind === 'derivative')
      derivative = derivative.add(split.coefficient);
    else if (split.kind === 'dependent')
      dependent = dependent.add(split.coefficient);
    // Keep the residual structural: a term may still contain a (higher-order)
    // derivative that canonical `Add` would corrupt into an `Error` node.
    else restTerms.push(split.coefficient);
  }

  return { derivative, dependent, rest: structuralSum(ce, restTerms) };
}

function equationCoefficients(
  equation: Expression,
  dependentName: string,
  independentName: string
): LinearTermCoefficients {
  const ce = equation.engine;
  if (!isFunction(equation, 'Equal'))
    return collectLinearTerms(
      equation.structural,
      dependentName,
      independentName
    );

  const lhs = collectLinearTerms(
    equation.op1.structural,
    dependentName,
    independentName
  );
  const rhs = collectLinearTerms(
    equation.op2.structural,
    dependentName,
    independentName
  );

  return {
    derivative: lhs.derivative.sub(rhs.derivative),
    dependent: lhs.dependent.sub(rhs.dependent),
    // Combine residuals structurally so higher-order derivative terms survive
    // for the guard rather than being canonicalized into `Error` nodes.
    rest: structuralSum(ce, [lhs.rest, structuralNeg(rhs.rest)]),
  };
}

function expressionForDependent(
  dependent: Expression,
  independent: Expression
): {
  dependentName: string;
  independentName: string;
  dependentCall: Expression;
} | null {
  const dependentName = sym(dependent) ?? functionName(dependent);
  const independentName = sym(independent);
  if (!dependentName || !independentName) return null;

  const ce = dependent.engine;
  return {
    dependentName,
    independentName,
    dependentCall: ce.function(dependentName, [ce.symbol(independentName)]),
  };
}

function expressionsForDependentSystem(
  dependent: Expression,
  independent: Expression
): {
  dependentNames: string[];
  independentName: string;
  dependentCalls: Expression[];
} | null {
  if (!isFunction(dependent, 'List')) return null;
  const independentName = sym(independent);
  if (!independentName) return null;

  const dependentNames = dependent.ops.map((op) => sym(op));
  if (dependentNames.some((name) => name === undefined)) return null;
  const names = dependentNames as string[];
  if (new Set(names).size !== names.length) return null;

  const ce = dependent.engine;
  return {
    dependentNames: names,
    independentName,
    dependentCalls: names.map((name) =>
      ce.function(name, [ce.symbol(independentName)])
    ),
  };
}

function splitDerivativeTerm(
  term: Expression,
  dependentName: string,
  independentName: string
): { order: number | null; coefficient: Expression } {
  const ce = term.engine;

  if (isDependentFunction(term, dependentName, independentName))
    return { order: 0, coefficient: ce.One };

  const directDerivativeOrder = derivativeOrderOfDependent(
    term,
    dependentName,
    independentName
  );
  if (directDerivativeOrder !== undefined)
    return { order: directDerivativeOrder, coefficient: ce.One };

  if (isFunction(term, 'Negate')) {
    const result = splitDerivativeTerm(
      term.op1,
      dependentName,
      independentName
    );
    return { ...result, coefficient: result.coefficient.neg() };
  }

  if (isFunction(term, 'Multiply')) {
    let matchedIndex = -1;
    let matchedOrder: number | null = null;

    for (let i = 0; i < term.ops.length; i++) {
      let order: number | undefined;
      if (isDependentFunction(term.ops[i], dependentName, independentName))
        order = 0;
      else
        order = derivativeOrderOfDependent(
          term.ops[i],
          dependentName,
          independentName
        );

      if (order !== undefined) {
        if (matchedIndex >= 0) return { order: null, coefficient: term };
        matchedIndex = i;
        matchedOrder = order;
      }
    }

    if (matchedIndex >= 0 && matchedOrder !== null) {
      const coefficientFactors = term.ops.filter((_, i) => i !== matchedIndex);
      const coefficient =
        coefficientFactors.length === 0
          ? ce.One
          : ce.function('Multiply', coefficientFactors);
      return { order: matchedOrder, coefficient };
    }
  }

  return { order: null, coefficient: term };
}

function collectDerivativeTerms(
  residual: Expression,
  dependentName: string,
  independentName: string
): DerivativeTermCoefficients {
  const ce = residual.engine;
  const terms = flattenAddends(residual);
  const coefficients = new Map<number, Expression>();
  let rest = ce.Zero;

  for (const term of terms) {
    const split = splitDerivativeTerm(term, dependentName, independentName);
    if (split.order === null) rest = rest.add(split.coefficient);
    else
      coefficients.set(
        split.order,
        (coefficients.get(split.order) ?? ce.Zero).add(split.coefficient)
      );
  }

  return { coefficients, rest };
}

function negateDerivativeCoefficients(
  coefficients: DerivativeTermCoefficients
): DerivativeTermCoefficients {
  const negated = new Map<number, Expression>();
  for (const [order, coefficient] of coefficients.coefficients)
    negated.set(order, coefficient.neg());
  return { coefficients: negated, rest: coefficients.rest.neg() };
}

function equationDerivativeCoefficients(
  equation: Expression,
  dependentName: string,
  independentName: string
): DerivativeTermCoefficients {
  if (!isFunction(equation, 'Equal'))
    return collectDerivativeTerms(
      equation.structural,
      dependentName,
      independentName
    );

  const lhs = collectDerivativeTerms(
    equation.op1.structural,
    dependentName,
    independentName
  );
  const rhs = negateDerivativeCoefficients(
    collectDerivativeTerms(
      equation.op2.structural,
      dependentName,
      independentName
    )
  );
  const coefficients = new Map(lhs.coefficients);

  for (const [order, coefficient] of rhs.coefficients)
    coefficients.set(
      order,
      (coefficients.get(order) ?? equation.engine.Zero).add(coefficient)
    );

  return { coefficients, rest: lhs.rest.add(rhs.rest) };
}

function isConstantCoefficient(
  expr: Expression,
  dependentName: string,
  independentName: string
): boolean {
  if (expr.has(independentName)) return false;
  return !hasDependentOrDerivative(expr, dependentName, independentName);
}

function expTerm(coefficient: Expression, root: Expression, variable: string) {
  const ce = coefficient.engine;
  const exponent = root.mul(ce.symbol(variable)).simplify();
  return coefficient.mul(ce.function('Exp', [exponent])).simplify();
}

function hasOperator(expr: Expression, operator: string): boolean {
  if (isFunction(expr, operator)) return true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((op) => hasOperator(op, operator));
}

/**
 * Simplify `expr`, additionally collapsing "stuck" exponential products such as
 * `e^x·e^-x → 1` and `e^-x·e^(2x) → e^x`. The general simplifier combines
 * same-base powers (`e^a·e^b → e^(a+b)`) only when its rule scan visits the
 * `Multiply` node — a `Multiply` nested inside an `Add` operand is never
 * scanned (lazy operators only numeric-fold their operands) — and, even when
 * it does fire, it preserves `Power(ExponentialE, …)` subtrees verbatim so the
 * combined exponent's like terms are never collected. This left `y'' − y = eˣ`'s
 * Wronskian as `-2·e^(x−x)` (disabling variation of parameters) and a
 * `-¼·e^(−x)·e^(2x)` term unfolded in the final solution. So: combine every
 * `e^a·e^b` product here directly, with the summed exponent simplified. This
 * is only reached from the lazy `DSolve` handler, so the `.simplify()` calls
 * are outside the simplify-rule recursion hazard.
 */
function foldExponentialExponents(expr: Expression): Expression {
  const ce = expr.engine;
  if (isFunction(expr, 'Power') && isLibraryConstant(expr.op1, 'ExponentialE'))
    return ce.function('Power', [
      expr.op1,
      foldExponentialExponents(expr.op2).simplify(),
    ]);
  if (isFunction(expr, 'Multiply')) {
    // Combine all `e^…` factors into a single exponential with a simplified
    // summed exponent (`e^a·e^b → e^(a+b)`); recurse into the other factors.
    const exponents: Expression[] = [];
    const rest: Expression[] = [];
    for (const op of expr.ops) {
      const folded = foldExponentialExponents(op);
      if (
        isFunction(folded, 'Power') &&
        isLibraryConstant(folded.op1, 'ExponentialE')
      )
        exponents.push(folded.op2);
      else rest.push(folded);
    }
    if (exponents.length > 0) {
      const exponent =
        exponents.length === 1
          ? exponents[0]
          : ce.function('Add', exponents).simplify();
      if (!exponent.isSame(0))
        rest.push(ce.function('Power', [ce.E, exponent]));
    }
    if (rest.length === 0) return ce.One;
    if (rest.length === 1) return rest[0];
    return ce.function('Multiply', rest);
  }
  if (isFunction(expr))
    return ce.function(
      expr.operator,
      expr.ops.map((op) => foldExponentialExponents(op))
    );
  return expr;
}

/**
 * Decompose a product term into a single squared-trig factor and its
 * coefficient: `½·eˣ·sin²(x)` → `{ kind: 'Sin', arg: x, coefficient: ½·eˣ }`.
 * Returns `undefined` when the term is not of the form `A·sin²(u)` or
 * `A·cos²(u)` (with exactly one squared-trig factor).
 */
function splitTrigSquareTerm(
  term: Expression
):
  | { kind: 'Sin' | 'Cos'; arg: Expression; coefficient: Expression }
  | undefined {
  const ce = term.engine;

  const trigSquare = (
    x: Expression
  ): { kind: 'Sin' | 'Cos'; arg: Expression } | undefined => {
    if (
      isFunction(x, 'Power') &&
      x.op2.isSame(2) &&
      (isFunction(x.op1, 'Sin') || isFunction(x.op1, 'Cos'))
    )
      return { kind: x.op1.operator as 'Sin' | 'Cos', arg: x.op1.op1 };
    return undefined;
  };

  const direct = trigSquare(term);
  if (direct) return { ...direct, coefficient: ce.One };

  if (isFunction(term, 'Negate')) {
    const inner = splitTrigSquareTerm(term.op1);
    if (!inner) return undefined;
    return { ...inner, coefficient: inner.coefficient.neg() };
  }

  if (isFunction(term, 'Multiply')) {
    let found: { kind: 'Sin' | 'Cos'; arg: Expression } | undefined;
    const rest: Expression[] = [];
    for (const op of term.ops) {
      const ts = trigSquare(op);
      if (ts) {
        if (found) return undefined; // more than one squared-trig factor
        found = ts;
      } else rest.push(op);
    }
    if (!found) return undefined;
    const coefficient =
      rest.length === 0
        ? ce.One
        : rest.length === 1
          ? rest[0]
          : ce.function('Multiply', rest);
    return { ...found, coefficient };
  }

  return undefined;
}

/**
 * Within every `Add`, collect Pythagorean pairs `A·sin²(u) + A·cos²(u) → A`
 * (same coefficient up to `isSame`, same argument). Variation of parameters
 * with a trig homogeneous basis {cos ωx, sin ωx} structurally produces exactly
 * this shape (y_p = −y₁∫(y₂g/W) + y₂∫(y₁g/W)), e.g. `y'' + y = eˣ` →
 * `… + ½eˣsin²x + ½eˣcos²x`; the shared `½eˣ` factor hides the bare
 * `sin² + cos²` sum from the general Pythagorean simplification rule.
 */
function collectPythagoreanPairs(expr: Expression): Expression {
  const ce = expr.engine;
  if (!isFunction(expr)) return expr;

  const ops = expr.ops.map((op) => collectPythagoreanPairs(op));

  if (isFunction(expr, 'Add')) {
    const terms = [...ops];
    let collected = false;
    for (let i = 0; i < terms.length; i++) {
      const a = splitTrigSquareTerm(terms[i]);
      if (!a) continue;
      for (let j = i + 1; j < terms.length; j++) {
        const b = splitTrigSquareTerm(terms[j]);
        if (
          !b ||
          b.kind === a.kind ||
          !a.arg.isSame(b.arg) ||
          !a.coefficient.isSame(b.coefficient)
        )
          continue;
        // A·sin²(u) + A·cos²(u) → A
        terms.splice(j, 1);
        terms[i] = a.coefficient;
        collected = true;
        break;
      }
    }
    if (collected) {
      if (terms.length === 1) return terms[0];
      return ce.function('Add', terms);
    }
  }

  const changed = ops.some((op, i) => op !== expr.ops[i]);
  if (!changed) return expr;
  return ce.function(expr.operator, ops);
}

function simplifyFoldingExp(expr: Expression): Expression {
  return collectPythagoreanPairs(
    foldExponentialExponents(expr.simplify())
  ).simplify();
}

function dSolveAntiderivative(expr: Expression, variable: string): Expression {
  const ce = expr.engine;
  if (ce._integrationProvider) {
    try {
      // The provider holds radian antiderivatives: in another angular unit
      // it runs on the integrand in the radian convention, as `Integrate`
      // does (`withRadianConvention`).
      const provider = ce._integrationProvider;
      const provided = withRadianConvention(expr, variable, (f) =>
        provider(f, variable)
      );
      if (provided && !hasOperator(provided, 'Integrate')) return provided;
    } catch (e) {
      // A cancellation (a deadline, a spent step budget, an abort) must go
      // to the code that armed it, as in `Integrate`. The name is checked,
      // not `instanceof`: a provider from a plugin bundle (the Rubi
      // integration rules) throws its own copy of the `CancellationError`
      // class. Any other error falls through to the built-in antiderivative.
      if (e instanceof Error && e.name === 'CancellationError') throw e;
    }
  }
  return antiderivative(expr, variable);
}

/** Split a term of a log-bearing antiderivative into `k·ln(u)` parts:
 *  returns `{ exponent, base }` for `ln u`, `−ln u`, and `k·ln u` (numeric
 *  literal k), with `Abs` inside the logarithm dropped; null otherwise. */
function logTermSplit(
  term: Expression
): { exponent: Expression; base: Expression } | null {
  const ce = term.engine;
  const stripAbs = (u: Expression): Expression =>
    isFunction(u, 'Abs') ? u.op1 : u;
  if (isFunction(term, 'Ln') && term.ops.length === 1)
    return { exponent: ce.One, base: stripAbs(term.op1) };
  if (isFunction(term, 'Negate')) {
    const inner = logTermSplit(term.op1);
    return inner ? { ...inner, exponent: inner.exponent.neg() } : null;
  }
  if (isFunction(term, 'Multiply') && term.ops.length === 2) {
    const [a, b] = term.ops;
    const [k, log] = isNumber(a) ? [a, b] : isNumber(b) ? [b, a] : [null, null];
    if (k === null || !isFunction(log, 'Ln') || log.ops.length !== 1)
      return null;
    return { exponent: k, base: stripAbs(log.op1) };
  }
  return null;
}

/** Build the integrating factor `e^{∫p}` from the antiderivative `integralP`,
 *  folding `Exp(Σ kᵢ·ln uᵢ + rest)` → `Π uᵢ^{kᵢ} · e^{rest}` so that
 *  log-valued integrals produce closed-form factors (`e^{−ln|x|}` → `1/x`).
 *  Dropping `Abs` is sound here: an integrating factor is determined only up
 *  to a nonzero constant multiple, and on each connected component of the
 *  domain `|u|^k = ±u^k` (the ± absorbs into the integration constant; the
 *  simplifier already folds the even-power case `|x|² → x²`). */
function integratingFactorExp(integralP: Expression): Expression {
  const ce = integralP.engine;
  const termList = isFunction(integralP, 'Add') ? integralP.ops : [integralP];
  const powers: Expression[] = [];
  const rest: Expression[] = [];
  for (const term of termList) {
    const split = logTermSplit(term);
    if (split) powers.push(ce.function('Power', [split.base, split.exponent]));
    else rest.push(term);
  }
  if (powers.length === 0) return ce.function('Exp', [integralP]).simplify();
  if (rest.length > 0)
    powers.push(ce.function('Exp', [ce.function('Add', rest)]));
  return (
    powers.length === 1 ? powers[0] : ce.function('Multiply', powers)
  ).simplify();
}

function splitSystemTerm(
  term: Expression,
  dependentNames: readonly string[],
  independentName: string
): { index: number | null; coefficient: Expression } {
  const ce = term.engine;

  for (let i = 0; i < dependentNames.length; i++) {
    if (isDependentFunction(term, dependentNames[i], independentName))
      return { index: i, coefficient: ce.One };
  }

  if (isFunction(term, 'Negate')) {
    const result = splitSystemTerm(term.op1, dependentNames, independentName);
    return { ...result, coefficient: result.coefficient.neg() };
  }

  if (isFunction(term, 'Multiply')) {
    let dependentIndex = -1;
    let dependentFactorIndex = -1;

    for (let i = 0; i < term.ops.length; i++) {
      for (let j = 0; j < dependentNames.length; j++) {
        if (
          isDependentFunction(term.ops[i], dependentNames[j], independentName)
        ) {
          if (dependentIndex >= 0) return { index: null, coefficient: term };
          dependentIndex = j;
          dependentFactorIndex = i;
        }
      }
    }

    if (dependentIndex >= 0) {
      const coefficientFactors = term.ops.filter(
        (_, i) => i !== dependentFactorIndex
      );
      return {
        index: dependentIndex,
        coefficient:
          coefficientFactors.length === 0
            ? ce.One
            : ce.function('Multiply', coefficientFactors),
      };
    }
  }

  return { index: null, coefficient: term };
}

function collectSystemLinearTerms(
  rhs: Expression,
  dependentNames: readonly string[],
  independentName: string
): SystemLinearTerms {
  const ce = rhs.engine;
  const terms = isFunction(rhs, 'Add')
    ? rhs.ops
    : isFunction(rhs, 'Subtract')
      ? [rhs.op1, rhs.op2.neg()]
      : [rhs];
  const coefficients = dependentNames.map(() => ce.Zero);
  let rest = ce.Zero;

  for (const term of terms) {
    const split = splitSystemTerm(term, dependentNames, independentName);
    if (split.index === null) rest = rest.add(split.coefficient);
    else
      coefficients[split.index] = coefficients[split.index].add(
        split.coefficient
      );
  }

  return { coefficients, rest };
}

function hasAnyDependentOrDerivative(
  expr: Expression,
  dependentNames: readonly string[],
  independentName: string
): boolean {
  return dependentNames.some((name) =>
    hasDependentOrDerivative(expr, name, independentName)
  );
}

function listOps(expr: Expression): readonly Expression[] | undefined {
  return isFunction(expr, 'List') ? expr.ops : undefined;
}

/**
 * First-order linear system `x′ = A·x` whose eigenvalues are not all
 * distinct. Two shapes are handled:
 *
 * - a diagonal `A` (fully decoupled, any size): `yᵢ = cᵢ·e^{Aᵢᵢ·x}`;
 * - a 2×2 with a single repeated eigenvalue λ and `A ≠ λI`: defective by
 *   Cayley–Hamilton (`(A−λI)² = 0`), so a generalized eigenvector `w` with
 *   `v = (A−λI)·w ≠ 0` gives the basis `v·e^{λx}`, `(w + x·v)·e^{λx}`.
 *
 * Anything else (larger defective or partially-repeated systems) stays
 * inert.
 */
function solveRepeatedEigenvalueSystem(
  equation: Expression,
  rows: Expression[][],
  distinctEigenvalues: Expression[],
  dependentCalls: Expression[],
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const n = dependentCalls.length;
  const constants = integrationConstants(equation, n);
  const x = ce.symbol(independentName);

  const isDiagonal = rows.every((row, i) =>
    row.every((entry, j) => i === j || entry.isSame(0))
  );
  if (isDiagonal)
    return ce.function(
      'List',
      dependentCalls.map((call, i) =>
        ce.function('Equal', [
          call,
          constants[i]
            .mul(ce.function('Exp', [rows[i][i].mul(x).simplify()]))
            .simplify(),
        ])
      )
    );

  if (n !== 2 || distinctEigenvalues.length !== 1) return undefined;

  const lambda = distinctEigenvalues[0];
  const shifted = rows.map((row, i) =>
    row.map((entry, j) => (i === j ? entry.sub(lambda).simplify() : entry))
  );
  const applyShifted = (vector: Expression[]) =>
    shifted.map((row) =>
      row[0].mul(vector[0]).add(row[1].mul(vector[1])).simplify()
    );

  // The generalized-eigenvector construction is only valid when λ is an
  // exact double eigenvalue, i.e. (A−λI)² = 0. Near-repeated numeric
  // eigenvalues that `Eigen` clustered fail this check and stay inert
  // rather than producing an approximately-wrong solution.
  for (let i = 0; i < 2; i++) {
    const squaredRow = applyShifted([shifted[0][i], shifted[1][i]]);
    if (!squaredRow.every((entry) => entry.isSame(0))) return undefined;
  }

  let w = [ce.One, ce.Zero];
  let v = applyShifted(w);
  if (v.every((component) => component.isSame(0))) {
    w = [ce.Zero, ce.One];
    v = applyShifted(w);
  }
  if (v.every((component) => component.isSame(0))) return undefined;

  const exponential = ce.function('Exp', [lambda.mul(x).simplify()]);
  const solutions = [0, 1].map((i) =>
    constants[0]
      .mul(v[i])
      .add(constants[1].mul(w[i].add(x.mul(v[i]))))
      .mul(exponential)
      .simplify()
  );
  return ce.function(
    'List',
    dependentCalls.map((call, i) => ce.function('Equal', [call, solutions[i]]))
  );
}

function solveLinearHomogeneousSystem(
  equation: Expression,
  dependent: Expression,
  independent: Expression
): Expression | undefined {
  const system = expressionsForDependentSystem(dependent, independent);
  if (!system || !isFunction(equation, 'List')) return undefined;

  const { dependentNames, independentName, dependentCalls } = system;
  const ce = equation.engine;
  if (
    dependentNames.length === 0 ||
    equation.ops.length !== dependentNames.length
  )
    return undefined;

  const rows: Expression[][] = [];
  for (let i = 0; i < equation.ops.length; i++) {
    const rhsInfo = explicitDerivativeRhs(
      equation.ops[i].structural,
      dependentNames[i],
      independentName
    );
    if (!rhsInfo || rhsInfo.order !== 1) return undefined;

    const row = collectSystemLinearTerms(
      rhsInfo.rhs.structural,
      dependentNames,
      independentName
    );
    if (!row.rest.simplify().isSame(0)) return undefined;
    if (
      row.coefficients.some(
        (coefficient) =>
          coefficient.has(independentName) ||
          hasAnyDependentOrDerivative(
            coefficient,
            dependentNames,
            independentName
          )
      )
    )
      return undefined;

    rows.push(row.coefficients.map((coefficient) => coefficient.simplify()));
  }

  const matrix = ce
    ._fn(
      'List',
      rows.map((row) => ce._fn('List', row))
    )
    .evaluate();
  const eigen = ce.expr(['Eigen', matrix]).evaluate();
  if (!isFunction(eigen, 'Tuple') || eigen.nops !== 2) return undefined;

  const eigenvalues = listOps(eigen.op1);
  const eigenvectors = listOps(eigen.op2);
  if (
    !eigenvalues ||
    !eigenvectors ||
    eigenvalues.length !== dependentNames.length ||
    eigenvectors.length !== dependentNames.length
  )
    return undefined;

  const distinctEigenvalues: Expression[] = [];
  for (const eigenvalue of eigenvalues)
    appendDistinctRoot(distinctEigenvalues, eigenvalue);
  // `Eigen` duplicates eigenvectors for repeated eigenvalues, so the
  // repeated case needs its own eigenspace construction.
  if (distinctEigenvalues.length !== eigenvalues.length)
    return solveRepeatedEigenvalueSystem(
      equation,
      rows,
      distinctEigenvalues,
      dependentCalls,
      independentName
    );

  const constants = integrationConstants(equation, dependentNames.length);
  const x = ce.symbol(independentName);
  const solutions = dependentNames.map((_, componentIndex) => {
    const terms: Expression[] = [];
    for (let i = 0; i < eigenvalues.length; i++) {
      const vector = listOps(eigenvectors[i]);
      if (!vector || vector.length !== dependentNames.length) return undefined;
      terms.push(
        constants[i]
          .mul(vector[componentIndex])
          .mul(ce.function('Exp', [eigenvalues[i].mul(x).simplify()]))
      );
    }
    return ce.function('Add', terms).simplify();
  });
  if (solutions.some((solution) => solution === undefined)) return undefined;

  return ce.function(
    'List',
    dependentCalls.map((call, i) =>
      ce.function('Equal', [call, solutions[i] as Expression])
    )
  );
}

function productExpression(ce: Expression['engine'], factors: Expression[]) {
  if (factors.length === 0) return ce.One;
  if (factors.length === 1) return factors[0];
  return ce.function('Multiply', factors).simplify();
}

function sameArgument(
  lhs: Expression | undefined,
  rhs: Expression | undefined
): boolean {
  return lhs !== undefined && rhs !== undefined && lhs.isSame(rhs);
}

function normalizeVariationIntegrand(
  expr: Expression,
  independentName: string
): Expression {
  const ce = expr.engine;
  if (isFunction(expr, 'Negate'))
    return normalizeVariationIntegrand(expr.op1, independentName)
      .neg()
      .simplify();

  if (!isFunction(expr, 'Multiply')) return expr;

  const factors = expr.ops.map((op) =>
    normalizeVariationIntegrand(op, independentName)
  );

  for (let i = 0; i < factors.length; i++) {
    for (let j = i + 1; j < factors.length; j++) {
      const a = factors[i];
      const b = factors[j];
      const rest = factors.filter((_, k) => k !== i && k !== j);
      const trigProduct = normalizedTrigProduct(a, b, independentName);
      if (!trigProduct) continue;
      return productExpression(ce, [...rest, trigProduct]).simplify();
    }
  }

  return ce.function('Multiply', factors).simplify();
}

function normalizedTrigProduct(
  lhs: Expression,
  rhs: Expression,
  independentName: string
): Expression | undefined {
  const ce = lhs.engine;
  const ordered =
    isFunction(lhs, 'Tan') && !isFunction(rhs, 'Tan') ? [rhs, lhs] : [lhs, rhs];
  const [a, b] = ordered;
  if (!isFunction(b, 'Tan') || b.op1.has(independentName) === false)
    return undefined;

  if (isFunction(a, 'Cos') && sameArgument(a.op1, b.op1))
    return ce.function('Sin', [a.op1]).simplify();

  if (isFunction(a, 'Sin') && sameArgument(a.op1, b.op1)) {
    const sec = ce.function('Sec', [a.op1]);
    const cos = ce.function('Cos', [a.op1]);
    return sec.sub(cos).simplify();
  }

  return undefined;
}

function numericCharacteristicCoefficients(
  coefficients: Map<number, Expression>,
  order: number,
  ce: Expression['engine']
): number[] | undefined {
  const result: number[] = [];
  for (let i = 0; i <= order; i++) {
    const value = (coefficients.get(i) ?? ce.Zero).N();
    if (!Number.isFinite(value.re) || Math.abs(value.im) > 1e-12)
      return undefined;
    result.push(value.re);
  }
  return result;
}

// Tolerance for treating a numeric root as real (|im| below this) and for
// pairing conjugates. Kept consistent so a conjugate is never orphaned.
const NUMERIC_ROOT_IM_TOL = 1e-7;

interface NumericRootCluster {
  re: number;
  im: number;
  multiplicity: number;
}

/**
 * Group nearly-coincident numeric roots (as returned by Durand–Kerner for a
 * multiple root) into (representative, multiplicity) clusters. A double or
 * triple root shows up as several roots spread by numeric noise (~1e-8 for a
 * double, larger for higher multiplicity); each cluster's representative is the
 * mean of its members.
 */
function clusterNumericRoots(
  roots: readonly { re: number; im: number }[]
): NumericRootCluster[] {
  const clusters: { sumRe: number; sumIm: number; count: number }[] = [];

  for (const root of roots) {
    let placed = false;
    for (const cluster of clusters) {
      const re = cluster.sumRe / cluster.count;
      const im = cluster.sumIm / cluster.count;
      const scale = Math.max(
        1,
        Math.hypot(re, im),
        Math.hypot(root.re, root.im)
      );
      if (Math.hypot(root.re - re, root.im - im) < 1e-6 * scale) {
        cluster.sumRe += root.re;
        cluster.sumIm += root.im;
        cluster.count += 1;
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push({ sumRe: root.re, sumIm: root.im, count: 1 });
  }

  return clusters.map((cluster) => ({
    re: denoiseComponent(cluster.sumRe / cluster.count),
    im: denoiseComponent(cluster.sumIm / cluster.count),
    multiplicity: cluster.count,
  }));
}

/**
 * Snap a numeric root component to a nearby integer when it is within
 * tolerance, removing Durand–Kerner noise. This turns a double root at
 * `1 ± 1e-15` into `1` (so `e^x` rather than `e^(1.000000000000006x)`) and a
 * spurious real part of `3.8e-9` on a `±i` pair into `0`.
 */
function denoiseComponent(value: number): number {
  const rounded = Math.round(value);
  if (Math.abs(value - rounded) < 1e-7 * Math.max(1, Math.abs(value)))
    return rounded;
  return value;
}

function solveHigherOrderWithNumericRoots(
  equation: Expression,
  dependentCall: Expression,
  coefficients: Map<number, Expression>,
  order: number,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const coeffs = numericCharacteristicCoefficients(coefficients, order, ce);
  if (!coeffs) return undefined;

  // CE's exact polynomial root helper can miss complex roots in degree >= 3.
  // When that happens, use numeric roots rather than returning no solution;
  // exact recovery of values like sqrt(3)/2 is a future improvement.
  const roots = durandKernerRoots(coeffs, ce._deadline);
  if (!roots || roots.length !== order) return undefined;

  // Cluster coincident roots so a multiple root emits `x^k e^(rx)` modes
  // instead of several numerically-dependent copies.
  const clusters = clusterNumericRoots(roots);

  const realClusters = clusters
    .filter((c) => Math.abs(c.im) < NUMERIC_ROOT_IM_TOL)
    .sort((a, b) => a.re - b.re);
  const complexClusters = clusters
    .filter((c) => Math.abs(c.im) >= NUMERIC_ROOT_IM_TOL)
    .sort((a, b) => a.re - b.re || Math.abs(b.im) - Math.abs(a.im));

  const x = ce.symbol(independentName);
  const basis: Expression[] = [];

  // Real roots: x^k e^(rx), k = 0 .. multiplicity - 1.
  for (const cluster of realClusters) {
    const root = ce.number(cluster.re);
    for (let k = 0; k < cluster.multiplicity; k++) {
      const coefficient = k === 0 ? ce.One : x.pow(k);
      basis.push(expTerm(coefficient, root, independentName));
    }
  }

  // Complex roots: pair each a+bi (b > 0) with its conjugate and emit
  // x^k e^(ax) cos(bx) and x^k e^(ax) sin(bx), k = 0 .. multiplicity - 1.
  const usedComplex = new Set<number>();
  for (let i = 0; i < complexClusters.length; i++) {
    if (usedComplex.has(i)) continue;
    const cluster = complexClusters[i];
    if (cluster.im <= 0) continue; // consumed via its positive-im conjugate

    const conjugateIndex = complexClusters.findIndex(
      (candidate, j) =>
        j !== i &&
        !usedComplex.has(j) &&
        Math.abs(candidate.re - cluster.re) < NUMERIC_ROOT_IM_TOL &&
        Math.abs(candidate.im + cluster.im) < NUMERIC_ROOT_IM_TOL &&
        candidate.multiplicity === cluster.multiplicity
    );
    if (conjugateIndex < 0) return undefined;
    usedComplex.add(i);
    usedComplex.add(conjugateIndex);

    const alpha = ce.number(cluster.re);
    const beta = ce.number(Math.abs(cluster.im));
    const betaX = beta.mul(x).simplify();
    const cos = ce.function('Cos', [betaX]);
    const sin = ce.function('Sin', [betaX]);
    for (let k = 0; k < cluster.multiplicity; k++) {
      const power = k === 0 ? ce.One : x.pow(k);
      basis.push(expTerm(power.mul(cos).simplify(), alpha, independentName));
      basis.push(expTerm(power.mul(sin).simplify(), alpha, independentName));
    }
  }

  // Structural self-check: the basis must span exactly `order` distinct
  // functions. If clustering mis-grouped roots (too few modes) or produced a
  // duplicate, stay inert rather than return a degenerate general solution.
  if (basis.length !== order) return undefined;
  for (let i = 0; i < basis.length; i++)
    for (let j = i + 1; j < basis.length; j++)
      if (basis[i].isSame(basis[j])) return undefined;

  const constants = integrationConstants(equation, order);
  let solution = ce.Zero;
  for (let i = 0; i < basis.length; i++)
    solution = solution.add(constants[i].mul(basis[i]));
  solution = solution.simplify();
  return ce.function('List', [ce.function('Equal', [dependentCall, solution])]);
}

function solveHigherOrderHomogeneousConstantCoefficient(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (!collected.rest.isSame(0)) return undefined;

  const order = Math.max(...collected.coefficients.keys());
  if (order < 3) return undefined;
  const leading = (collected.coefficients.get(order) ?? ce.Zero).simplify();
  if (leading.isSame(0)) return undefined;
  if (
    ![...collected.coefficients.values()].every((coefficient) =>
      isConstantCoefficient(coefficient, dependentName, independentName)
    )
  )
    return undefined;

  const rootVariable = ce.temporaryName('dsolveroot', equation);
  const polynomial = characteristicPolynomial(
    collected.coefficients,
    rootVariable,
    ce
  );
  const foundRoots = polynomial.polynomialRoots(rootVariable);
  if (!foundRoots || foundRoots.length === 0)
    return solveHigherOrderWithNumericRoots(
      equation,
      dependentCall,
      collected.coefficients,
      order,
      independentName
    );

  const roots: Expression[] = [];
  for (const root of foundRoots) appendDistinctRoot(roots, root.simplify());

  const rootMultiplicities = roots.map((root) => ({
    root,
    multiplicity: rootMultiplicity(polynomial, rootVariable, root, order),
  }));
  if (rootMultiplicities.some(({ multiplicity }) => multiplicity === 0))
    return solveHigherOrderWithNumericRoots(
      equation,
      dependentCall,
      collected.coefficients,
      order,
      independentName
    );

  const totalMultiplicity = rootMultiplicities.reduce(
    (sum, { multiplicity }) => sum + multiplicity,
    0
  );
  if (totalMultiplicity !== order)
    return solveHigherOrderWithNumericRoots(
      equation,
      dependentCall,
      collected.coefficients,
      order,
      independentName
    );

  const constants = integrationConstants(equation, order);
  const x = ce.symbol(independentName);
  let constantIndex = 0;
  const terms: Expression[] = [];

  // A complex root `a + bi` and its conjugate give the real modes
  // `xᵏ·e^(ax)·cos(bx)` and `xᵏ·e^(ax)·sin(bx)` (`k` below the multiplicity),
  // with `a` and `b` exact (`Re`, `Im`): the characteristic polynomial
  // `r³ − 1` has the roots `1` and `(−1 ± i√3)/2`, and the solution is
  // `c₁eˣ + c₂e^(−x/2)cos(√3x/2) + c₃e^(−x/2)sin(√3x/2)`. The roots of a
  // polynomial come in conjugate pairs only when its coefficients are real:
  // the pairing is done only when each coefficient is decided real (a
  // number, or an expression whose type is real), and it reads two roots as
  // conjugates when their numeric values are. With a coefficient that is not
  // decided real (`i`, or a free parameter), and for a complex root with no
  // conjugate in the list, the complex exponential is kept.
  const realCoefficients = [...collected.coefficients.values()].every((c) => {
    const v = c.N();
    return (Number.isFinite(v.re) && v.im === 0) || c.isExtendedReal === true;
  });
  const used = new Set<number>();
  for (let i = 0; i < rootMultiplicities.length; i++) {
    if (used.has(i)) continue;
    const { root, multiplicity } = rootMultiplicities[i];
    const value = root.N();
    const conjugateIndex =
      realCoefficients && Math.abs(value.im) > 1e-12 * (1 + Math.abs(value.re))
        ? rootMultiplicities.findIndex((candidate, j) => {
            if (j === i || used.has(j)) return false;
            if (candidate.multiplicity !== multiplicity) return false;
            const other = candidate.root.N();
            return (
              Math.hypot(other.re - value.re, other.im + value.im) <=
              1e-9 * (1 + Math.hypot(value.re, value.im))
            );
          })
        : -1;
    if (conjugateIndex < 0) {
      for (let power = 0; power < multiplicity; power++) {
        const coefficient =
          power === 0
            ? constants[constantIndex]
            : constants[constantIndex].mul(x.pow(power)).simplify();
        terms.push(expTerm(coefficient, root, independentName));
        constantIndex += 1;
      }
      continue;
    }
    used.add(i);
    used.add(conjugateIndex);
    const representative =
      value.im > 0 ? root : rootMultiplicities[conjugateIndex].root;
    const alpha = ce.function('Re', [representative]).evaluate();
    const beta = ce.function('Im', [representative]).evaluate();
    const betaX = beta.mul(x).simplify();
    const cos = ce.function('Cos', [betaX]);
    const sin = ce.function('Sin', [betaX]);
    for (let power = 0; power < multiplicity; power++) {
      const xPower = power === 0 ? ce.One : x.pow(power);
      terms.push(
        expTerm(
          constants[constantIndex].mul(xPower).mul(cos).simplify(),
          alpha,
          independentName
        )
      );
      constantIndex += 1;
      terms.push(
        expTerm(
          constants[constantIndex].mul(xPower).mul(sin).simplify(),
          alpha,
          independentName
        )
      );
      constantIndex += 1;
    }
  }

  const solution = ce.function('Add', terms).simplify();
  return ce.function('List', [ce.function('Equal', [dependentCall, solution])]);
}

function homogeneousEquationFromCoefficients(
  equation: Expression,
  coefficients: Map<number, Expression>,
  dependentName: string,
  independentName: string
): Expression {
  const ce = equation.engine;
  const x = ce.symbol(independentName);
  const dependentCall = ce.function(dependentName, [x]);
  const terms: Expression[] = [];

  for (const [order, coefficient] of coefficients) {
    let term = dependentCall;
    for (let i = 0; i < order; i++)
      term = ce.function('D', [term, x], { form: 'structural' });
    terms.push(coefficient.mul(term).simplify());
  }

  const lhs = terms.length === 1 ? terms[0] : ce.function('Add', terms);
  return ce.function('Equal', [lhs, ce.Zero]);
}

function solveHigherOrderNonhomogeneousConstantCoefficient(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  const order = Math.max(...collected.coefficients.keys());
  if (order < 3 || collected.rest.isSame(0)) return undefined;
  const leading = (collected.coefficients.get(order) ?? ce.Zero).simplify();
  if (leading.isSame(0)) return undefined;
  if (
    hasDependentOrDerivative(collected.rest, dependentName, independentName) ||
    ![...collected.coefficients.values()].every((coefficient) =>
      isConstantCoefficient(coefficient, dependentName, independentName)
    )
  )
    return undefined;

  const particular = undeterminedCoefficientParticularSolution(
    equation,
    collected,
    independentName
  );
  if (!particular) return undefined;

  const homogeneousEquation = homogeneousEquationFromCoefficients(
    equation,
    collected.coefficients,
    dependentName,
    independentName
  );
  const homogeneous = solveHigherOrderHomogeneousConstantCoefficient(
    homogeneousEquation,
    dependentCall,
    dependentName,
    independentName
  );
  if (!homogeneous || !isFunction(homogeneous, 'List')) return undefined;

  const solutionEquation = homogeneous.op1;
  if (!isFunction(solutionEquation, 'Equal')) return undefined;
  const solution = solutionEquation.op2.add(particular).simplify();
  return ceListSolution(dependentCall, solution);
}

function solveSecondOrderHomogeneousConstantCoefficient(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const basis = secondOrderConstantCoefficientBasis(
    equation,
    dependentName,
    independentName
  );
  if (!basis) return undefined;

  const constants = integrationConstants(equation, 2);
  const solution = constants[0]
    .mul(basis[0])
    .add(constants[1].mul(basis[1]))
    .simplify();
  return ceListSolution(dependentCall, solution);
}

function ceListSolution(
  dependentCall: Expression,
  solution: Expression
): Expression {
  return dependentCall.engine.function('List', [
    dependentCall.engine.function('Equal', [dependentCall, solution]),
  ]);
}

function dependentAtPoint(
  expr: Expression,
  dependentName: string
): { point: Expression } | undefined {
  return isFunction(expr) && expr.operator === dependentName && expr.nops === 1
    ? { point: expr.op1 }
    : undefined;
}

function derivativeAtPoint(
  expr: Expression,
  dependentName: string,
  independentName: string
): { order: number; point: Expression } | undefined {
  expr = formulaOfApplication(expr) ?? expr;
  if (isFunction(expr, 'Apply') && isFunction(expr.op1, 'Derivative')) {
    if (!isSymbol(expr.op1.op1, dependentName) || expr.nops !== 2)
      return undefined;

    const order = expr.op1.op2 === undefined ? 1 : expr.op1.op2.N().re;
    if (!Number.isInteger(order) || order <= 0) return undefined;
    return { order, point: expr.op2 };
  }

  if (isFunction(expr, 'D') && expr.nops >= 2) {
    const direct = dependentAtPoint(expr.op1, dependentName);
    if (!direct) return undefined;
    if (!expr.ops.slice(1).every((op) => isSymbol(op, independentName)))
      return undefined;
    return { order: expr.nops - 1, point: direct.point };
  }

  return undefined;
}

function replaceDependentCall(
  expr: Expression,
  dependentCall: Expression,
  replacement: Expression
): Expression {
  // `dependentCall` is a TEMPLATE the solver builds from names (`y(x)`
  // re-boxed in the solver's context), while `expr` comes from the held
  // equation, whose occurrences carry their own bindings. Which binding a
  // symbol denotes is not the question here — the spelling is — so compare
  // syntactically (see `sameSyntactic`).
  if (sameSyntactic(expr, dependentCall)) return replacement;
  if (
    isFunction(expr) &&
    isFunction(dependentCall) &&
    expr.operator === dependentCall.operator &&
    expr.nops === dependentCall.nops &&
    expr.ops.every((op, i) => sameSyntactic(op, dependentCall.ops[i]))
  )
    return replacement;
  if (!isFunction(expr)) return expr;
  return expr.engine._fn(
    expr.operator,
    expr.ops.map((op) => replaceDependentCall(op, dependentCall, replacement))
  );
}

function replaceSymbol(
  expr: Expression,
  name: string,
  replacement: Expression
): Expression {
  if (isSymbol(expr, name)) return replacement;
  if (!isFunction(expr)) return expr;
  return expr.engine._fn(
    expr.operator,
    expr.ops.map((op) => replaceSymbol(op, name, replacement))
  );
}

function conditionEquationForSolution(
  condition: Expression,
  solutionEquation: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  if (!isFunction(condition, 'Equal') || !isFunction(solutionEquation, 'Equal'))
    return undefined;

  const ce = condition.engine;
  const x = ce.symbol(independentName);
  const dependentCall = ce.function(dependentName, [x]);

  const direct =
    dependentAtPoint(condition.op1, dependentName) ??
    dependentAtPoint(condition.op2, dependentName);
  if (direct) {
    const value = dependentAtPoint(condition.op1, dependentName)
      ? condition.op2
      : condition.op1;
    let lhs = replaceDependentCall(solutionEquation.op1, dependentCall, value);
    let rhs = replaceDependentCall(solutionEquation.op2, dependentCall, value);
    lhs = replaceSymbol(lhs, dependentName, value)
      .subs({ [independentName]: direct.point })
      .simplify();
    rhs = replaceSymbol(rhs, dependentName, value)
      .subs({ [independentName]: direct.point })
      .simplify();
    return ce.function('Equal', [lhs, rhs]);
  }

  const derivative =
    derivativeAtPoint(condition.op1, dependentName, independentName) ??
    derivativeAtPoint(condition.op2, dependentName, independentName);
  if (!derivative) return undefined;
  // Template comparison, as in `replaceDependentCall`.
  if (!sameSyntactic(solutionEquation.op1, dependentCall)) return undefined;

  const value = derivativeAtPoint(condition.op1, dependentName, independentName)
    ? condition.op2
    : condition.op1;
  let differentiated = solutionEquation.op2;
  for (let i = 0; i < derivative.order; i++)
    differentiated = ce.function('D', [differentiated, x]).evaluate();

  return ce.function('Equal', [
    differentiated.subs({ [independentName]: derivative.point }).simplify(),
    value,
  ]);
}

function applyScalarConditions(
  solution: Expression,
  conditions: readonly Expression[],
  dependentName: string,
  independentName: string
): Expression | undefined {
  if (conditions.length === 0) return solution;
  if (!isFunction(solution, 'List') || solution.nops !== 1) return undefined;

  const solutionEquation = solution.op1;
  if (!isFunction(solutionEquation, 'Equal')) return undefined;
  const equations: Expression[] = [];
  for (const condition of conditions) {
    const equation = conditionEquationForSolution(
      condition,
      solutionEquation,
      dependentName,
      independentName
    );
    if (!equation) return undefined;
    equations.push(equation.canonical);
  }

  // The constants of integration are the names that
  // `integrationConstants()` gave, not every name spelled `c_k`: a parameter
  // of the user `c_1` is not solved for (CE-1253).
  const given = new Set(integrationConstantNames(solution.engine));
  const constantNames = [...collectSymbols(solution)].filter((name) =>
    given.has(name)
  );
  if (constantNames.length === 0) return undefined;

  const result = solution.engine
    .function('List', equations)
    .solve(constantNames);
  const solved = solutionRecord(result);
  if (!solved) return undefined;

  const conditioned = solutionEquation.op2.subs(solved).simplify();
  if (constantNames.some((name) => conditioned.has(name))) return undefined;
  return ceListSolution(solutionEquation.op1, conditioned);
}

function splitSeparableRhs(
  rhs: Expression,
  dependentName: string,
  independentName: string
): { xPart: Expression; yPart: Expression } | undefined {
  const ce = rhs.engine;
  const factors = isFunction(rhs, 'Multiply')
    ? rhs.ops
    : isFunction(rhs, 'Divide')
      ? [rhs.op1, ce._fn('Power', [rhs.op2, ce.number(-1)])]
      : [rhs];
  const xFactors: Expression[] = [];
  const yFactors: Expression[] = [];

  for (const factor of factors) {
    const hasX = hasIndependentOutsideDependent(
      factor,
      dependentName,
      independentName
    );
    const hasY = hasDependentOrDerivative(
      factor,
      dependentName,
      independentName
    );
    if (hasX && hasY) return undefined;
    if (hasY) yFactors.push(factor);
    else xFactors.push(factor);
  }

  if (yFactors.length === 0) return undefined;
  return {
    xPart: productExpression(ce, xFactors),
    yPart: productExpression(ce, yFactors),
  };
}

function hasIndependentOutsideDependent(
  expr: Expression,
  dependentName: string,
  independentName: string
): boolean {
  if (isDependentFunction(expr, dependentName, independentName)) return false;
  if (derivativeOrderOfDependent(expr, dependentName, independentName))
    return false;
  if (isSymbol(expr, independentName)) return true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((op) =>
    hasIndependentOutsideDependent(op, dependentName, independentName)
  );
}

function reciprocal(expr: Expression): Expression {
  if (isFunction(expr, 'Power') && expr.op2.N().re === -1) return expr.op1;
  return expr.pow(-1).simplify();
}

function solveSeparableFirstOrder(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const rhsInfo = explicitDerivativeRhs(
    equation.structural,
    dependentName,
    independentName
  );
  if (!rhsInfo || rhsInfo.order !== 1) return undefined;

  const separated = splitSeparableRhs(
    rhsInfo.rhs.structural,
    dependentName,
    independentName
  );
  if (!separated) return undefined;

  const ce = equation.engine;
  const ySymbolName = ce.temporaryName('dsolvey', equation);
  const y = ce.symbol(ySymbolName);
  const yPart = replaceDependentCall(
    separated.yPart,
    dependentCall,
    y
  ).simplify();
  // Template comparison, as in `replaceDependentCall` above.
  if (sameSyntactic(separated.yPart, dependentCall)) return undefined;
  if (yPart.has(independentName) || yPart.isSame(0)) return undefined;

  const left = dSolveAntiderivative(reciprocal(yPart), ySymbolName);
  const right = dSolveAntiderivative(separated.xPart, independentName);
  if (hasOperator(left, 'Integrate') || hasOperator(right, 'Integrate'))
    return undefined;

  const [c] = integrationConstants(equation, 1);
  const implicitLeft = replaceSymbol(
    left,
    ySymbolName,
    dependentCall
  ).simplify();
  const implicitRight = right.add(c).simplify();
  return ce.function('List', [
    ce.function('Equal', [implicitLeft, implicitRight]),
  ]);
}

function solveHomogeneousFirstOrder(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const rhsInfo = explicitDerivativeRhs(
    equation.structural,
    dependentName,
    independentName
  );
  if (!rhsInfo || rhsInfo.order !== 1) return undefined;

  const ce = equation.engine;
  const ratioName = ce.temporaryName('dsolvev', equation);
  const x = ce.symbol(independentName);
  const v = ce.symbol(ratioName);
  const substituted = replaceDependentCall(
    rhsInfo.rhs.structural,
    dependentCall,
    ce.function('Multiply', [v, x], { form: 'structural' })
  );
  const reduced = cancelHomogeneousRatio(
    substituted,
    ratioName,
    independentName
  ).simplify();
  if (reduced.has(independentName)) return undefined;

  const denominator = reduced.sub(v).simplify();
  if (denominator.isSame(0)) return undefined;
  const left = dSolveAntiderivative(denominator.pow(-1).simplify(), ratioName);
  if (hasOperator(left, 'Integrate')) return undefined;

  const [c] = integrationConstants(equation, 1);
  const ratio = dependentCall.div(x).simplify();
  const implicitLeft = replaceSymbol(left, ratioName, ratio).simplify();
  const implicitRight = ce.function('Ln', [x]).add(c).simplify();
  return ce.function('List', [
    ce.function('Equal', [implicitLeft, implicitRight]),
  ]);
}

function cancelHomogeneousRatio(
  expr: Expression,
  ratioName: string,
  independentName: string
): Expression {
  const ce = expr.engine;
  // `v` and `x` are re-boxed here from names, so they carry the solver's
  // bindings, not the equation's — a template comparison (see
  // `replaceDependentCall`).
  const v = ce.symbol(ratioName);
  const x = ce.symbol(independentName);

  if (
    isFunction(expr, 'Divide') &&
    sameSyntactic(expr.op2, x) &&
    isFunction(expr.op1, 'Multiply') &&
    expr.op1.ops.some((op) => sameSyntactic(op, v)) &&
    expr.op1.ops.some((op) => sameSyntactic(op, x))
  ) {
    const remaining = expr.op1.ops.filter((op) => !sameSyntactic(op, x));
    return productExpression(ce, remaining);
  }

  if (!isFunction(expr)) return expr;
  return ce.function(
    expr.operator,
    expr.ops.map((op) => cancelHomogeneousRatio(op, ratioName, independentName))
  );
}

function termDependentPower(
  term: Expression,
  dependentCall: Expression
): { power: Expression; coefficient: Expression } | undefined {
  const ce = term.engine;

  // Template comparisons, as in `replaceDependentCall`.
  if (sameSyntactic(term, dependentCall))
    return { power: ce.One, coefficient: ce.One };
  if (
    isFunction(term, 'Power') &&
    (sameSyntactic(term.op1, dependentCall) ||
      (isFunction(term.op1) &&
        isFunction(dependentCall) &&
        term.op1.operator === dependentCall.operator &&
        term.op1.nops === dependentCall.nops &&
        term.op1.ops.every((op, i) => sameSyntactic(op, dependentCall.ops[i]))))
  )
    return { power: term.op2, coefficient: ce.One };

  if (isFunction(term, 'Negate')) {
    const result = termDependentPower(term.op1, dependentCall);
    return result
      ? { ...result, coefficient: result.coefficient.neg() }
      : undefined;
  }

  // A term like `y(x)/x` stays a `Divide` after simplification. Fold it into a
  // coefficient of the same power, provided the denominator is free of the
  // dependent function (otherwise the division would shift the power).
  if (isFunction(term, 'Divide')) {
    const numerator = termDependentPower(term.op1, dependentCall);
    if (!numerator) return undefined;
    if (isFunction(dependentCall) && term.op2.has(dependentCall.operator))
      return undefined;
    return {
      power: numerator.power,
      coefficient: numerator.coefficient.div(term.op2).simplify(),
    };
  }

  if (!isFunction(term, 'Multiply')) return undefined;

  let power: Expression | undefined;
  const coefficientFactors: Expression[] = [];
  for (const factor of term.ops) {
    const factorPower = termDependentPower(factor, dependentCall);
    if (factorPower && factorPower.coefficient.isSame(1)) {
      if (power) return undefined;
      power = factorPower.power;
    } else coefficientFactors.push(factor);
  }
  if (!power) return undefined;

  return {
    power,
    coefficient: productExpression(ce, coefficientFactors).simplify(),
  };
}

/**
 * Isolate `y'` from a first-order ODE, returning the explicit right-hand side
 * `f` of `y' = f(x, y)`.
 *
 * The fast path handles a derivative already alone on one side (`y' = f` or
 * `f = y'`). Otherwise it normalizes a general first-order equation — e.g.
 * `y' + y = x·y³` — by splitting it into `a·y' + b·y + rest = 0` and returning
 * `-(b·y + rest)/a`, provided the derivative coefficient `a` is nonzero and
 * free of the dependent function, and no higher-order derivative survives (this
 * is a *first*-order normalizer).
 */
function firstOrderExplicitRhs(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const rhsInfo = explicitDerivativeRhs(
    equation.structural,
    dependentName,
    independentName
  );
  if (rhsInfo) return rhsInfo.order === 1 ? rhsInfo.rhs : undefined;

  if (!isFunction(equation, 'Equal')) return undefined;

  const { derivative, dependent, rest } = equationCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (
    derivative.isSame(0) ||
    hasDependentOrDerivative(derivative, dependentName, independentName) ||
    hasDerivativeOfDependent(dependent, dependentName, independentName) ||
    hasDerivativeOfDependent(rest, dependentName, independentName)
  )
    return undefined;

  return dependent
    .mul(dependentCall)
    .add(rest)
    .neg()
    .div(derivative)
    .simplify();
}

function solveBernoulliFirstOrder(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const rhs = firstOrderExplicitRhs(
    equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (rhs === undefined) return undefined;

  const ce = equation.engine;
  const terms = isFunction(rhs, 'Add') ? rhs.ops : [rhs];
  let linearCoefficient = ce.Zero;
  let nonlinearCoefficient: Expression | undefined;
  let nonlinearPower: Expression | undefined;

  for (const term of terms) {
    const split = termDependentPower(term, dependentCall);
    if (!split) return undefined;
    // Coefficients may be constants or functions of x, but not y-dependent.
    if (
      hasDependentOrDerivative(
        split.coefficient,
        dependentName,
        independentName
      )
    )
      return undefined;

    if (split.power.isSame(1))
      linearCoefficient = linearCoefficient.add(split.coefficient).simplify();
    else {
      if (nonlinearPower && !nonlinearPower.isSame(split.power.simplify()))
        return undefined;
      nonlinearPower = split.power.simplify();
      nonlinearCoefficient = (nonlinearCoefficient ?? ce.Zero)
        .add(split.coefficient)
        .simplify();
    }
  }

  if (!nonlinearPower || !nonlinearCoefficient) return undefined;
  if (
    nonlinearPower.has(independentName) ||
    hasDependentOrDerivative(nonlinearPower, dependentName, independentName) ||
    nonlinearPower.isSame(0) ||
    nonlinearPower.isSame(1)
  )
    return undefined;

  const oneMinusN = ce.One.sub(nonlinearPower).simplify();
  const p = oneMinusN.neg().mul(linearCoefficient).simplify();
  const r = oneMinusN.mul(nonlinearCoefficient).simplify();
  const integralP = dSolveAntiderivative(p, independentName);
  if (hasOperator(integralP, 'Integrate')) return undefined;
  const integratingFactor = integratingFactorExp(integralP);
  const integralR = dSolveAntiderivative(
    integratingFactor.mul(r).simplify(),
    independentName
  );
  if (hasOperator(integralR, 'Integrate')) return undefined;

  const [c] = integrationConstants(equation, 1);
  const transformed = c.add(integralR).div(integratingFactor).simplify();
  const exponent = ce.One.div(oneMinusN).simplify();
  const solution = transformed.pow(exponent).simplify();
  return ceListSolution(dependentCall, solution);
}

function riccatiCoefficients(
  rhs: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
):
  | { quadratic: Expression; linear: Expression; constant: Expression }
  | undefined {
  const ce = rhs.engine;
  const terms = flattenAddends(rhs);
  const quadraticTerms: Expression[] = [];
  const linearTerms: Expression[] = [];
  const constantTerms: Expression[] = [];

  for (const term of terms) {
    const split = termDependentPower(term, dependentCall);
    if (!split) {
      if (hasDependentOrDerivative(term, dependentName, independentName))
        return undefined;
      constantTerms.push(term);
      continue;
    }

    if (
      hasDependentOrDerivative(
        split.coefficient,
        dependentName,
        independentName
      )
    )
      return undefined;

    if (split.power.isSame(2)) quadraticTerms.push(split.coefficient);
    else if (split.power.isSame(1)) linearTerms.push(split.coefficient);
    else return undefined;
  }

  const quadratic = structuralSum(ce, quadraticTerms);
  const linear = structuralSum(ce, linearTerms);
  const constant = structuralSum(ce, constantTerms);
  if (quadratic.isSame(0)) return undefined;
  return { quadratic, linear, constant };
}

function constantRiccatiParticularSolution(coefficients: {
  quadratic: Expression;
  linear: Expression;
  constant: Expression;
}): Expression | undefined {
  const ce = coefficients.quadratic.engine;
  const candidates = [-2, -1, 0, 1, 2].map((n) => ce.number(n));
  for (const candidate of candidates) {
    const residual = coefficients.quadratic
      .mul(candidate.pow(2))
      .add(coefficients.linear.mul(candidate))
      .add(coefficients.constant)
      .simplify();
    if (residual.isSame(0)) return candidate;
  }
  return undefined;
}

function solveRiccatiWithConstantParticular(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const rhsInfo = explicitDerivativeRhs(
    equation.structural,
    dependentName,
    independentName
  );
  if (!rhsInfo || rhsInfo.order !== 1) return undefined;

  const coefficients = riccatiCoefficients(
    rhsInfo.rhs.structural,
    dependentCall,
    dependentName,
    independentName
  );
  if (!coefficients) return undefined;

  const particular = constantRiccatiParticularSolution(coefficients);
  if (!particular) return undefined;

  const p = structuralSum(equation.engine, [
    coefficients.quadratic.mul(particular).mul(2),
    coefficients.linear,
  ]).simplify();
  const q = coefficients.quadratic.neg().simplify();
  const integralP = dSolveAntiderivative(p, independentName);
  if (hasOperator(integralP, 'Integrate')) return undefined;
  const integratingFactor = integratingFactorExp(integralP);
  const integralQ = dSolveAntiderivative(
    integratingFactor.mul(q).simplify(),
    independentName
  );
  if (hasOperator(integralQ, 'Integrate')) return undefined;

  const [c] = integrationConstants(equation, 1);
  const solution = structuralSum(equation.engine, [
    particular,
    integratingFactor.div(c.add(integralQ)).simplify(),
  ]).simplify();
  return ceListSolution(dependentCall, solution);
}

/**
 * Riccati equation with a linear forcing and no linear term:
 * `y′ = q0(x) + q2·y²` with constant `q2 ≠ 0` and `q0` linear in `x` with a
 * nonzero slope. The standard linearization `y = −u′/(q2·u)` turns it into
 * the Airy-form equation `u″ = −q2·q0(x)·u`; with `t = c·x + Q/c²`
 * (`c³ = −q2·slope(q0)`, `Q = −q2·q0(0)`), the one-parameter solution family
 * is
 *
 *   `y = −c·(Ai′(t) + C·Bi′(t)) / (q2·(Ai(t) + C·Bi(t)))`.
 *
 * (The boundary member `C → ∞`, `y = −c·Bi′/(q2·Bi)`, is not representable —
 * the conventional trade-off for a single-constant Riccati family.)
 */
function solveRiccatiAiry(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const rhsInfo = explicitDerivativeRhs(
    equation.structural,
    dependentName,
    independentName
  );
  if (!rhsInfo || rhsInfo.order !== 1) return undefined;

  const coefficients = riccatiCoefficients(
    rhsInfo.rhs.structural,
    dependentCall,
    dependentName,
    independentName
  );
  if (!coefficients) return undefined;
  if (!coefficients.linear.simplify().isSame(0)) return undefined;

  const q2 = coefficients.quadratic.simplify();
  if (q2.has(independentName)) return undefined;
  const q0 = coefficients.constant.simplify();
  // `riccatiCoefficients` only rejects the literal `y(x)`/`y′(x)` forms — a
  // nonstandard reference such as `y(0)` must not be treated as a constant.
  if (
    referencesDependent(q2, dependentName) ||
    referencesDependent(q0, dependentName)
  )
    return undefined;
  const poly = getPolynomialCoefficients(q0, independentName);
  if (!poly || poly.length !== 2) return undefined;

  const slope = ce.function('Multiply', [q2.neg(), poly[1]]).simplify();
  const shift = ce.function('Multiply', [q2.neg(), poly[0]]).simplify();
  if (slope.isSame(0)) return undefined;

  let c: Expression;
  if (slope.isPositive === true)
    c = ce.function('Root', [slope, ce.number(3)]).simplify();
  else if (slope.isNegative === true)
    c = ce
      .function('Root', [slope.neg(), ce.number(3)])
      .neg()
      .simplify();
  else return undefined;

  const x = ce.symbol(independentName);
  const t = c
    .mul(x)
    .add(shift.div(c.pow(2)))
    .simplify();
  const [constant] = integrationConstants(equation, 1);
  const numerator = c
    .neg()
    .mul(
      ce
        .function('AiryAiPrime', [t])
        .add(constant.mul(ce.function('AiryBiPrime', [t])))
    );
  const denominator = q2.mul(
    ce.function('AiryAi', [t]).add(constant.mul(ce.function('AiryBi', [t])))
  );
  const solution = numerator.div(denominator).simplify();
  return ceListSolution(dependentCall, solution);
}

function solveExactFirstOrder(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (
    [...collected.coefficients.keys()].some((order) => order > 1) ||
    !collected.coefficients.has(1)
  )
    return undefined;

  const ySymbolName = ce.temporaryName('dsolvey', equation);
  const x = ce.symbol(independentName);
  const y = ce.symbol(ySymbolName);
  const mTerm = collected.rest
    .add((collected.coefficients.get(0) ?? ce.Zero).mul(dependentCall))
    .simplify();
  const m = replaceDependentCall(mTerm, dependentCall, y).simplify();
  const n = replaceDependentCall(
    collected.coefficients.get(1) ?? ce.Zero,
    dependentCall,
    y
  ).simplify();
  if (m.isSame(0) || n.isSame(0)) return undefined;
  if (!m.has(ySymbolName) && !n.has(ySymbolName)) return undefined;
  if (
    hasDependentOrDerivative(m, dependentName, independentName) ||
    hasDependentOrDerivative(n, dependentName, independentName)
  )
    return undefined;

  const mY = ce.function('D', [m, y]).evaluate().simplify();
  const nX = ce.function('D', [n, x]).evaluate().simplify();
  if (!mY.sub(nX).simplify().isSame(0)) return undefined;

  const mIntegral = dSolveAntiderivative(m, independentName);
  if (hasOperator(mIntegral, 'Integrate')) return undefined;
  const correction = n
    .sub(ce.function('D', [mIntegral, y]).evaluate())
    .simplify();
  const correctionIntegral = dSolveAntiderivative(correction, ySymbolName);
  if (hasOperator(correctionIntegral, 'Integrate')) return undefined;

  const [c] = integrationConstants(equation, 1);
  const potential = replaceSymbol(
    mIntegral.add(correctionIntegral).simplify(),
    ySymbolName,
    dependentCall
  ).simplify();
  return ce.function('List', [ce.function('Equal', [potential, c])]);
}

/** Match the `x·y'` term of a Clairaut equation: a product of exactly the
 *  independent variable and a first derivative of the dependent function
 *  (unit coefficient — `2x·y'` is Lagrange/d'Alembert, not Clairaut).
 *  Literal `1` factors are ignored in case a structural form retains them. */
function isClairautLinearTerm(
  term: Expression,
  dependentName: string,
  independentName: string
): boolean {
  if (!isFunction(term, 'Multiply')) return false;
  const factors = term.ops.filter((op) => !op.isSame(1));
  return (
    factors.length === 2 &&
    // By NAME: the term's `x` carries the equation's binding, and re-boxing
    // the name here would carry the solver's — a template comparison.
    factors.some((op) => isSymbol(op, independentName)) &&
    factors.some((op) =>
      isDerivativeOfDependent(op, dependentName, independentName)
    )
  );
}

function solveClairautFirstOrder(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  if (!isFunction(equation, 'Equal')) return undefined;

  const ce = equation.engine;
  // Template comparison, as in `replaceDependentCall`.
  const [lhs, rhs] = sameSyntactic(equation.op1, dependentCall)
    ? [equation.op1, equation.op2]
    : sameSyntactic(equation.op2, dependentCall)
      ? [equation.op2, equation.op1]
      : [undefined, undefined];
  if (!lhs || !rhs) return undefined;

  const terms = isFunction(rhs, 'Add') ? rhs.ops : [rhs];
  const linearTerms = terms.filter((term) =>
    isClairautLinearTerm(term, dependentName, independentName)
  );
  if (linearTerms.length !== 1) return undefined;

  const restTerms = terms.filter((term) => term !== linearTerms[0]);
  if (restTerms.length === 0) return undefined;
  const rest = structuralSum(ce, restTerms);
  if (!hasDependentOrDerivative(rest, dependentName, independentName))
    return undefined;

  const pName = ce.temporaryName('dsolvep', equation);
  const p = ce.symbol(pName);
  const restInP = replaceDerivativeOfDependent(
    rest,
    dependentName,
    independentName,
    1,
    p
  ).simplify();
  if (
    restInP.has(independentName) ||
    hasDependentOrDerivative(restInP, dependentName, independentName) ||
    !restInP.has(pName)
  )
    return undefined;

  const [c] = integrationConstants(equation, 1);
  const solution = c
    .mul(ce.symbol(independentName))
    .add(replaceSymbol(restInP, pName, c))
    .simplify();
  return ceListSolution(dependentCall, solution);
}

function besselOrderFromSquare(expr: Expression): Expression | undefined {
  const ce = expr.engine;
  const square = expr.simplify();
  if (square.isSame(0)) return ce.Zero;
  // A provably negative square would yield a complex order (e.g.
  // `x²y'' + xy' + (x² + 1)y = 0` → order `i`), which CE cannot evaluate or
  // verify — stay inert rather than emit `BesselJ(i, x)`.
  if (square.isNegative) return undefined;
  if (isFunction(square, 'Power') && square.op2.isSame(2)) return square.op1;
  return ce.function('Sqrt', [square]).simplify();
}

/** Recognize the ordinary (`x²y'' + xy' + (x² − ν²)y = 0`) and modified
 *  (`x²y'' + xy' − (x² + ν²)y = 0`) Bessel equations.
 *
 *  Matching is exact-form only: the equation must be homogeneous with
 *  derivative coefficients literally `x²` and `x` (after per-coefficient
 *  simplification). Scaled forms like `2x²y'' + 2xy' + …`, the normalized
 *  `y'' + y'/x + …`, and generalized arguments (`x² − λx²`) are not
 *  recognized. */
function solveSecondOrderBesselFamily(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (!collected.rest.isSame(0)) return undefined;
  for (const order of collected.coefficients.keys()) {
    if (order > 2) return undefined;
  }

  const ce = equation.engine;
  const x = ce.symbol(independentName);
  const xSquared = x.pow(2).simplify();
  const second = (collected.coefficients.get(2) ?? ce.Zero).simplify();
  const first = (collected.coefficients.get(1) ?? ce.Zero).simplify();
  const dependent = (collected.coefficients.get(0) ?? ce.Zero).simplify();

  if (!second.isSame(xSquared) || !first.isSame(x)) return undefined;

  const ordinaryOrderSquared = xSquared.sub(dependent).simplify();
  if (
    !ordinaryOrderSquared.has(independentName) &&
    !hasDependentOrDerivative(
      ordinaryOrderSquared,
      dependentName,
      independentName
    )
  ) {
    const order = besselOrderFromSquare(ordinaryOrderSquared);
    if (!order) return undefined;
    const [c1, c2] = integrationConstants(equation, 2);
    return ceListSolution(
      dependentCall,
      c1
        .mul(ce.function('BesselJ', [order, x]))
        .add(c2.mul(ce.function('BesselY', [order, x])))
        .simplify()
    );
  }

  const modifiedOrderSquared = dependent.neg().sub(xSquared).simplify();
  if (
    !modifiedOrderSquared.has(independentName) &&
    !hasDependentOrDerivative(
      modifiedOrderSquared,
      dependentName,
      independentName
    )
  ) {
    const order = besselOrderFromSquare(modifiedOrderSquared);
    if (!order) return undefined;
    const [c1, c2] = integrationConstants(equation, 2);
    return ceListSolution(
      dependentCall,
      c1
        .mul(ce.function('BesselI', [order, x]))
        .add(c2.mul(ce.function('BesselK', [order, x])))
        .simplify()
    );
  }

  return undefined;
}

/**
 * Airy-form second-order equation: `a₂·y″ + a₀(x)·y = 0` with constant `a₂`
 * and `a₀` linear in `x`, i.e. `y″ = (p·x + q)·y` with constant `p ≠ 0`, `q`.
 * With the real cube root `c` (`c³ = p`) and `t = c·x + q/c²`, the solutions
 * are the Airy functions: `y = c₁·Ai(t) + c₂·Bi(t)` (`(Ai(t))″ = c²·t·Ai(t)
 * = (p·x + q)·Ai(t)`).
 */
function solveSecondOrderAiry(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (!collected.rest.isSame(0)) return undefined;
  if ([...collected.coefficients.keys()].some((order) => order > 2))
    return undefined;

  const a2 = (collected.coefficients.get(2) ?? ce.Zero).simplify();
  const a1 = (collected.coefficients.get(1) ?? ce.Zero).simplify();
  const a0 = (collected.coefficients.get(0) ?? ce.Zero).simplify();
  if (a2.isSame(0) || !a1.isSame(0)) return undefined;
  if (!isConstantCoefficient(a2, dependentName, independentName))
    return undefined;
  // Reject any reference to the dependent function (including nonstandard
  // calls such as `y(0)`, which are not caught by the derivative-term
  // collectors and must not be treated as constants).
  if (
    referencesDependent(a2, dependentName) ||
    referencesDependent(a0, dependentName)
  )
    return undefined;

  const rhsCoefficient = a0.neg().div(a2).simplify();
  const poly = getPolynomialCoefficients(rhsCoefficient, independentName);
  if (!poly || poly.length !== 2) return undefined;
  const q = poly[0].simplify();
  const p = poly[1].simplify();
  if (p.isSame(0)) return undefined;
  if (
    ![p, q].every((coefficient) =>
      isConstantCoefficient(coefficient, dependentName, independentName)
    )
  )
    return undefined;

  // Real cube root: `Root` is the principal (real-branch) root for positive
  // arguments; take `−Root(−p, 3)` for negative `p`. An undecidable sign
  // stays inert.
  let c: Expression;
  if (p.isPositive === true)
    c = ce.function('Root', [p, ce.number(3)]).simplify();
  else if (p.isNegative === true)
    c = ce
      .function('Root', [p.neg(), ce.number(3)])
      .neg()
      .simplify();
  else return undefined;

  const x = ce.symbol(independentName);
  const t = c
    .mul(x)
    .add(q.div(c.pow(2)))
    .simplify();
  const [c1, c2] = integrationConstants(equation, 2);
  const solution = c1
    .mul(ce.function('AiryAi', [t]))
    .add(c2.mul(ce.function('AiryBi', [t])))
    .simplify();
  return ceListSolution(dependentCall, solution);
}

function secondOrderConstantCoefficientBasis(
  equation: Expression,
  dependentName: string,
  independentName: string
): [Expression, Expression] | undefined {
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if (!collected.rest.isSame(0)) return undefined;
  for (const order of collected.coefficients.keys()) {
    if (order > 2) return undefined;
  }

  return secondOrderConstantCoefficientBasisFromCoefficients(
    equation,
    collected.coefficients,
    dependentName,
    independentName
  );
}

function secondOrderConstantCoefficientBasisFromCoefficients(
  equation: Expression,
  coefficients: Map<number, Expression>,
  dependentName: string,
  independentName: string
): [Expression, Expression] | undefined {
  const ce = equation.engine;
  const a = (coefficients.get(2) ?? ce.Zero).simplify();
  const b = (coefficients.get(1) ?? ce.Zero).simplify();
  const c0 = (coefficients.get(0) ?? ce.Zero).simplify();
  if (a.isSame(0)) return undefined;
  if (
    ![a, b, c0].every((coefficient) =>
      isConstantCoefficient(coefficient, dependentName, independentName)
    )
  )
    return undefined;

  const x = ce.symbol(independentName);
  const twoA = a.mul(2).simplify();
  const discriminant = b.pow(2).sub(a.mul(c0).mul(4)).simplify();

  if (discriminant.isSame(0)) {
    const root = b.neg().div(twoA).simplify();
    const exponential = expTerm(ce.One, root, independentName);
    return [exponential, x.mul(exponential).simplify()];
  }

  if (discriminant.isPositive === true) {
    const sqrtDiscriminant = ce.function('Sqrt', [discriminant]).simplify();
    const root1 = ce.function('Divide', [
      ce.function('Add', [b.neg(), sqrtDiscriminant]),
      twoA,
    ]);
    const root2 = ce.function('Divide', [
      ce.function('Subtract', [b.neg(), sqrtDiscriminant]),
      twoA,
    ]);
    return [
      expTerm(ce.One, root1, independentName),
      expTerm(ce.One, root2, independentName),
    ];
  }

  if (discriminant.isNegative === true) {
    const alpha = b.neg().div(twoA).simplify();
    const beta = ce.function('Sqrt', [discriminant.neg()]).div(twoA).simplify();
    const exponential = expTerm(ce.One, alpha, independentName);
    return [
      exponential.mul(ce.function('Cos', [beta.mul(x).simplify()])).simplify(),
      exponential.mul(ce.function('Sin', [beta.mul(x).simplify()])).simplify(),
    ];
  }

  return undefined;
}

function solveSecondOrderNonhomogeneousConstantCoefficient(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  const a = (collected.coefficients.get(2) ?? ce.Zero).simplify();
  if (a.isSame(0) || collected.rest.isSame(0)) return undefined;
  if ([...collected.coefficients.keys()].some((order) => order > 2))
    return undefined;
  if (
    hasDependentOrDerivative(collected.rest, dependentName, independentName) ||
    ![...collected.coefficients.values()].every((coefficient) =>
      isConstantCoefficient(coefficient, dependentName, independentName)
    )
  )
    return undefined;

  const basis = secondOrderConstantCoefficientBasisFromCoefficients(
    equation,
    collected.coefficients,
    dependentName,
    independentName
  );
  if (!basis) return undefined;

  const [y1, y2] = basis;
  const [c1, c2] = integrationConstants(equation, 2);
  const undeterminedParticular = undeterminedCoefficientParticularSolution(
    equation,
    collected,
    independentName
  );
  if (undeterminedParticular) {
    const solution = c1
      .mul(y1)
      .add(c2.mul(y2))
      .add(undeterminedParticular)
      .simplify();
    return ceListSolution(dependentCall, solution);
  }

  const y1Prime = ce.function('D', [y1, ce.symbol(independentName)]).evaluate();
  const y2Prime = ce.function('D', [y2, ce.symbol(independentName)]).evaluate();
  // Fold exponential products (`e^x·e^-x → 1`) that the general simplifier
  // otherwise leaves as `e^(x−x)`, which would keep the Wronskian and the
  // integrands from reducing and silently disable variation of parameters.
  const wronskian = simplifyFoldingExp(y1.mul(y2Prime).sub(y1Prime.mul(y2)));
  if (wronskian.isSame(0)) return undefined;

  const g = collected.rest.neg().simplify();
  const denominator = a.mul(wronskian).simplify();
  const integrals = withVariationBudget(ce, () => {
    const u1Integrand = normalizeVariationIntegrand(
      simplifyFoldingExp(y2.neg().mul(g).div(denominator)),
      independentName
    );
    const u2Integrand = normalizeVariationIntegrand(
      simplifyFoldingExp(y1.mul(g).div(denominator)),
      independentName
    );
    return [
      dSolveAntiderivative(u1Integrand, independentName),
      dSolveAntiderivative(u2Integrand, independentName),
    ];
  });
  if (!integrals) return undefined;
  const [u1, u2] = integrals;

  if (hasOperator(u1, 'Integrate') || hasOperator(u2, 'Integrate'))
    return undefined;

  const solution = simplifyFoldingExp(
    c1.mul(y1).add(c2.mul(y2)).add(y1.mul(u1)).add(y2.mul(u2))
  );
  return ceListSolution(dependentCall, solution);
}

function polynomialParticularSolution(
  equation: Expression,
  collected: DerivativeTermCoefficients,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const rhs = collected.rest.neg().simplify();
  const rhsDegree = polynomialDegree(rhs, independentName);
  if (rhsDegree < 0) return undefined;

  const order = Math.max(...collected.coefficients.keys());
  let zeroRootMultiplicity = 0;
  while (
    zeroRootMultiplicity <= order &&
    (collected.coefficients.get(zeroRootMultiplicity) ?? ce.Zero)
      .simplify()
      .isSame(0)
  )
    zeroRootMultiplicity += 1;
  if (zeroRootMultiplicity > order) return undefined;

  const coefficientNames = Array.from({ length: rhsDegree + 1 }, (_, i) =>
    ce.temporaryName(`dsolvep_${i}`, equation)
  );
  const x = ce.symbol(independentName);
  const terms = coefficientNames.map((name, i) =>
    ce
      .symbol(name)
      .mul(x.pow(i + zeroRootMultiplicity))
      .simplify()
  );
  const ansatz = ce.function('Add', terms).simplify();
  return solveParticularAnsatz(
    equation,
    collected,
    independentName,
    ansatz,
    coefficientNames,
    (residual) => polynomialResidualExpressions(residual, independentName)
  );
}

function solveParticularAnsatz(
  equation: Expression,
  collected: DerivativeTermCoefficients,
  independentName: string,
  ansatz: Expression,
  coefficientNames: string[],
  residualExpressions: (residual: Expression) => Expression[] | undefined
): Expression | undefined {
  const ce = equation.engine;
  const x = ce.symbol(independentName);
  const residual = [...collected.coefficients.entries()]
    .reduce((sum, [order, coefficient]) => {
      let derivative = ansatz;
      for (let i = 0; i < order; i++)
        derivative = ce.function('D', [derivative, x]).evaluate();
      return sum.add(coefficient.mul(derivative)).simplify();
    }, collected.rest)
    .simplify();
  const expressions = residualExpressions(simplifyFoldingExp(residual));
  if (!expressions) return undefined;

  const equations = expressions.map((coefficient) =>
    ce.function('Equal', [coefficient.simplify(), ce.Zero])
  );
  const result = ce.function('List', equations).solve(coefficientNames);
  const solution = solutionRecord(result);
  if (!solution) return undefined;

  const particular = ansatz.subs(solution).simplify();
  if (coefficientNames.some((name) => particular.has(name))) return undefined;
  return particular;
}

function polynomialResidualExpressions(
  residual: Expression,
  independentName: string
): Expression[] | undefined {
  const residualCoefficients = getPolynomialCoefficients(
    residual,
    independentName
  );
  return residualCoefficients ?? undefined;
}

function exponentialArgument(expr: Expression): Expression | undefined {
  if (isFunction(expr, 'Exp')) return expr.op1;
  if (isFunction(expr, 'Power') && isLibraryConstant(expr.op1, 'ExponentialE'))
    return expr.op2;
  return undefined;
}

function splitScaledExponential(
  expr: Expression,
  independentName: string
): { coefficient: Expression; lambda: Expression } | undefined {
  const ce = expr.engine;
  const direct = exponentialArgument(expr);
  if (direct) {
    const lambda = direct.div(ce.symbol(independentName)).simplify();
    if (lambda.has(independentName)) return undefined;
    return { coefficient: ce.One, lambda };
  }

  if (isFunction(expr, 'Negate')) {
    const inner = splitScaledExponential(expr.op1, independentName);
    return inner
      ? { ...inner, coefficient: inner.coefficient.neg() }
      : undefined;
  }

  if (!isFunction(expr, 'Multiply')) return undefined;

  let exponential: Expression | undefined;
  const rest: Expression[] = [];
  for (const op of expr.ops) {
    if (exponentialArgument(op)) {
      if (exponential) return undefined;
      exponential = op;
    } else rest.push(op);
  }
  if (!exponential) return undefined;

  const argument = exponentialArgument(exponential);
  if (!argument) return undefined;
  const lambda = argument.div(ce.symbol(independentName)).simplify();
  if (lambda.has(independentName)) return undefined;
  const coefficient = productExpression(ce, rest).simplify();
  if (coefficient.has(independentName)) return undefined;
  return { coefficient, lambda };
}

function exponentialParticularSolution(
  equation: Expression,
  collected: DerivativeTermCoefficients,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const rhs = simplifyFoldingExp(collected.rest.neg());
  const split = splitScaledExponential(rhs, independentName);
  if (!split) return undefined;

  const order = Math.max(...collected.coefficients.keys());
  const coefficientName = ce.temporaryName('dsolvea', equation);
  const x = ce.symbol(independentName);
  const base = split.coefficient
    .mul(ce.symbol(coefficientName))
    .mul(ce.function('Exp', [split.lambda.mul(x).simplify()]))
    .simplify();

  for (let resonance = 0; resonance <= order; resonance++) {
    const ansatz =
      resonance === 0 ? base : base.mul(x.pow(resonance)).simplify();
    const particular = solveParticularAnsatz(
      equation,
      collected,
      independentName,
      ansatz,
      [coefficientName],
      (residual) => {
        const scaled = simplifyFoldingExp(
          residual.div(ce.function('Exp', [split.lambda.mul(x).simplify()]))
        );
        return polynomialResidualExpressions(scaled, independentName);
      }
    );
    if (particular) return particular;
  }

  return undefined;
}

function splitScaledTrig(
  expr: Expression
):
  | { kind: 'Sin' | 'Cos'; arg: Expression; coefficient: Expression }
  | undefined {
  const ce = expr.engine;
  if (isFunction(expr, 'Sin') || isFunction(expr, 'Cos'))
    return {
      kind: expr.operator as 'Sin' | 'Cos',
      arg: expr.op1,
      coefficient: ce.One,
    };

  if (isFunction(expr, 'Negate')) {
    const inner = splitScaledTrig(expr.op1);
    return inner
      ? { ...inner, coefficient: inner.coefficient.neg() }
      : undefined;
  }

  if (!isFunction(expr, 'Multiply')) return undefined;

  let trig: Expression | undefined;
  const rest: Expression[] = [];
  for (const op of expr.ops) {
    if (isFunction(op, 'Sin') || isFunction(op, 'Cos')) {
      if (trig) return undefined;
      trig = op;
    } else rest.push(op);
  }
  if (!trig || (!isFunction(trig, 'Sin') && !isFunction(trig, 'Cos')))
    return undefined;

  return {
    kind: trig.operator as 'Sin' | 'Cos',
    arg: trig.op1,
    coefficient: productExpression(ce, rest).simplify(),
  };
}

function splitSinusoidalRhs(
  rhs: Expression,
  independentName: string
): { arg: Expression; sin: Expression; cos: Expression } | undefined {
  const ce = rhs.engine;
  const terms = isFunction(rhs, 'Add') ? rhs.ops : [rhs];
  let arg: Expression | undefined;
  let sin = ce.Zero;
  let cos = ce.Zero;

  for (const term of terms) {
    const split = splitScaledTrig(term);
    if (!split) return undefined;
    if (!split.arg.has(independentName)) return undefined;
    if (split.coefficient.has(independentName)) return undefined;
    if (arg && !sameArgument(arg, split.arg)) return undefined;
    arg = split.arg;
    if (split.kind === 'Sin') sin = sin.add(split.coefficient).simplify();
    else cos = cos.add(split.coefficient).simplify();
  }

  return arg ? { arg, sin, cos } : undefined;
}

function trigResidualExpressions(
  residual: Expression,
  arg: Expression,
  independentName: string
): Expression[] | undefined {
  const ce = residual.engine;
  const terms = isFunction(residual, 'Add') ? residual.ops : [residual];
  let sin = ce.Zero;
  let cos = ce.Zero;
  let rest = ce.Zero;

  for (const term of terms) {
    const split = splitScaledTrig(term);
    if (split && sameArgument(split.arg, arg)) {
      if (split.kind === 'Sin') sin = sin.add(split.coefficient).simplify();
      else cos = cos.add(split.coefficient).simplify();
    } else rest = rest.add(term).simplify();
  }

  const expressions: Expression[] = [];
  for (const expr of [sin, cos, rest]) {
    const coefficients = polynomialResidualExpressions(expr, independentName);
    if (!coefficients) return undefined;
    expressions.push(...coefficients);
  }
  return expressions;
}

function sinusoidalParticularSolution(
  equation: Expression,
  collected: DerivativeTermCoefficients,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const rhs = simplifyFoldingExp(collected.rest.neg());
  const split = splitSinusoidalRhs(rhs, independentName);
  if (!split) return undefined;

  const order = Math.max(...collected.coefficients.keys());
  const sinName = ce.temporaryName('dsolvesin', equation);
  const cosName = ce.temporaryName('dsolvecos', equation, sinName);
  const x = ce.symbol(independentName);
  const base = ce
    .symbol(sinName)
    .mul(ce.function('Sin', [split.arg]))
    .add(ce.symbol(cosName).mul(ce.function('Cos', [split.arg])))
    .simplify();

  for (let resonance = 0; resonance <= order; resonance++) {
    const ansatz =
      resonance === 0 ? base : base.mul(x.pow(resonance)).simplify();
    const particular = solveParticularAnsatz(
      equation,
      collected,
      independentName,
      ansatz,
      [sinName, cosName],
      (residual) =>
        trigResidualExpressions(residual, split.arg, independentName)
    );
    if (particular) return particular;
  }

  return undefined;
}

function undeterminedCoefficientParticularSolution(
  equation: Expression,
  collected: DerivativeTermCoefficients,
  independentName: string
): Expression | undefined {
  return (
    polynomialParticularSolution(equation, collected, independentName) ??
    exponentialParticularSolution(equation, collected, independentName) ??
    sinusoidalParticularSolution(equation, collected, independentName)
  );
}

function coefficientWithoutPowerOfX(
  coefficient: Expression,
  independentName: string,
  power: number
): Expression | undefined {
  const ce = coefficient.engine;
  const x = ce.symbol(independentName);
  const xPower = power === 0 ? ce.One : power === 1 ? x : x.pow(power);
  const scaled = coefficient.div(xPower).simplify();
  if (scaled.has(independentName)) return undefined;
  return scaled;
}

function splitPowerOfXTerm(
  term: Expression,
  independentName: string
): { coefficient: Expression; power: Expression } | undefined {
  const ce = term.engine;
  if (!term.has(independentName)) return { coefficient: term, power: ce.Zero };

  if (isFunction(term, 'Negate')) {
    const inner = splitPowerOfXTerm(term.op1, independentName);
    return inner
      ? { coefficient: inner.coefficient.neg(), power: inner.power }
      : undefined;
  }

  if (sym(term) === independentName)
    return { coefficient: ce.One, power: ce.One };

  if (
    isFunction(term, 'Power') &&
    sym(term.op1) === independentName &&
    isNumber(term.op2)
  )
    return { coefficient: ce.One, power: term.op2 };

  if (!isFunction(term, 'Multiply')) return undefined;

  let power: Expression | undefined;
  const rest: Expression[] = [];
  for (const factor of term.ops) {
    if (!factor.has(independentName)) {
      rest.push(factor);
      continue;
    }
    if (power !== undefined) return undefined;
    const split = splitPowerOfXTerm(factor, independentName);
    if (!split || !split.coefficient.isSame(1)) return undefined;
    power = split.power;
  }
  if (power === undefined) return undefined;
  return { coefficient: productExpression(ce, rest), power };
}

/**
 * Undetermined-coefficient particular solution for a Cauchy–Euler equation
 * `a·x²y″ + b·x·y′ + c0·y = g` with `g` a sum of `k·x^m` terms: each term
 * contributes `k/P(m)·x^m` where `P(m) = a·m(m−1) + b·m + c0` is the indicial
 * polynomial. Declines on resonance (`P(m) = 0`, handled by variation of
 * parameters via the `ln x` factor) and on non-power forcing terms.
 */
function cauchyEulerPowerParticular(
  g: Expression,
  a: Expression,
  b: Expression,
  c0: Expression,
  independentName: string
): Expression | undefined {
  const ce = g.engine;
  const x = ce.symbol(independentName);
  const terms = isFunction(g, 'Add') ? g.ops : [g];
  const parts: Expression[] = [];
  for (const term of terms) {
    const split = splitPowerOfXTerm(term.simplify(), independentName);
    if (!split) return undefined;
    if (split.coefficient.has(independentName) || !isNumber(split.power))
      return undefined;
    const m = split.power;
    const indicial = a
      .mul(m)
      .mul(m.sub(ce.One))
      .add(b.mul(m))
      .add(c0)
      .simplify();
    if (indicial.isSame(0)) return undefined;
    parts.push(split.coefficient.mul(x.pow(m)).div(indicial).simplify());
  }
  if (parts.length === 0) return undefined;
  return structuralSum(ce, parts).simplify();
}

function solveSecondOrderCauchyEuler(
  equation: Expression,
  dependentCall: Expression,
  dependentName: string,
  independentName: string
): Expression | undefined {
  const ce = equation.engine;
  const collected = equationDerivativeCoefficients(
    equation,
    dependentName,
    independentName
  );
  if ([...collected.coefficients.keys()].some((order) => order > 2))
    return undefined;
  if (hasDependentOrDerivative(collected.rest, dependentName, independentName))
    return undefined;

  const a = coefficientWithoutPowerOfX(
    collected.coefficients.get(2) ?? ce.Zero,
    independentName,
    2
  )?.simplify();
  const b = coefficientWithoutPowerOfX(
    collected.coefficients.get(1) ?? ce.Zero,
    independentName,
    1
  )?.simplify();
  const c0 = coefficientWithoutPowerOfX(
    collected.coefficients.get(0) ?? ce.Zero,
    independentName,
    0
  )?.simplify();
  if (!a || !b || !c0 || a.isSame(0)) return undefined;
  // Reject any reference to the dependent function (including nonstandard
  // calls such as `y(0)`) in the coefficients or the forcing.
  if (
    [a, b, c0, collected.rest].some((expr) =>
      referencesDependent(expr, dependentName)
    )
  )
    return undefined;

  const [c1, c2] = integrationConstants(equation, 2);
  const x = ce.symbol(independentName);
  const effectiveB = b.sub(a).simplify();
  const twoA = a.mul(2).simplify();
  const discriminant = effectiveB.pow(2).sub(a.mul(c0).mul(4)).simplify();

  let homogeneous: Expression | undefined;
  let basis: [Expression, Expression] | undefined;
  if (discriminant.isSame(0)) {
    const root = effectiveB.neg().div(twoA).simplify();
    const power = x.pow(root).simplify();
    homogeneous = c1
      .add(c2.mul(ce.function('Ln', [x])))
      .mul(x.pow(root))
      .simplify();
    basis = [power, power.mul(ce.function('Ln', [x])).simplify()];
  } else if (discriminant.isPositive === true) {
    const sqrtDiscriminant = ce.function('Sqrt', [discriminant]).simplify();
    const root1 = ce.function('Divide', [
      ce.function('Add', [effectiveB.neg(), sqrtDiscriminant]),
      twoA,
    ]);
    const root2 = ce.function('Divide', [
      ce.function('Subtract', [effectiveB.neg(), sqrtDiscriminant]),
      twoA,
    ]);
    homogeneous = c1
      .mul(x.pow(root1))
      .add(c2.mul(x.pow(root2)))
      .simplify();
    basis = [x.pow(root1).simplify(), x.pow(root2).simplify()];
  } else if (discriminant.isNegative === true) {
    const alpha = effectiveB.neg().div(twoA).simplify();
    const beta = ce.function('Sqrt', [discriminant.neg()]).div(twoA).simplify();
    const logX = ce.function('Ln', [x]);
    const oscillatory = c1
      .mul(ce.function('Cos', [beta.mul(logX).simplify()]))
      .add(c2.mul(ce.function('Sin', [beta.mul(logX).simplify()])))
      .simplify();
    homogeneous = x.pow(alpha).mul(oscillatory).simplify();
    basis = [
      x
        .pow(alpha)
        .mul(ce.function('Cos', [beta.mul(logX).simplify()]))
        .simplify(),
      x
        .pow(alpha)
        .mul(ce.function('Sin', [beta.mul(logX).simplify()]))
        .simplify(),
    ];
  }
  if (!homogeneous || !basis) return undefined;

  if (collected.rest.isSame(0))
    return ceListSolution(dependentCall, homogeneous);

  const g = collected.rest.neg().simplify();
  const powerParticular = cauchyEulerPowerParticular(
    g,
    a,
    b,
    c0,
    independentName
  );
  if (powerParticular)
    return ceListSolution(
      dependentCall,
      homogeneous.add(powerParticular).simplify()
    );

  // Nonhomogeneous: variation of parameters with the Cauchy–Euler basis and
  // leading coefficient A(x) = a·x². The antiderivatives must close — a
  // residual `Integrate` keeps the equation inert rather than wrong.
  const [y1, y2] = basis;
  const y1Prime = ce.function('D', [y1, x]).evaluate();
  const y2Prime = ce.function('D', [y2, x]).evaluate();
  const wronskian = y1.mul(y2Prime).sub(y1Prime.mul(y2)).simplify();
  if (wronskian.isSame(0)) return undefined;

  const denominator = a.mul(x.pow(2)).mul(wronskian).simplify();
  const integrals = withVariationBudget(ce, () => {
    const u1Integrand = normalizeVariationIntegrand(
      y2.neg().mul(g).div(denominator).simplify(),
      independentName
    );
    const u2Integrand = normalizeVariationIntegrand(
      y1.mul(g).div(denominator).simplify(),
      independentName
    );
    return [
      dSolveAntiderivative(u1Integrand, independentName),
      dSolveAntiderivative(u2Integrand, independentName),
    ];
  });
  if (!integrals) return undefined;
  const [u1, u2] = integrals;
  if (hasOperator(u1, 'Integrate') || hasOperator(u2, 'Integrate'))
    return undefined;

  const solution = homogeneous.add(y1.mul(u1)).add(y2.mul(u2)).simplify();
  return ceListSolution(dependentCall, solution);
}

/**
 * Solve a small linear ODE subset:
 *
 *   y'(x) + p(x)y(x) = q(x)
 *   ay''(x) + by'(x) + cy(x) = 0
 *
 * The returned expression is a `List` of `Equal` expressions for `y(x)`.
 * Unsupported equations return `undefined`, allowing the `DSolve` operator to
 * remain inert. Each constant of integration of the result is an
 * `ArbitraryConstant` call (`withIntegrationConstants()`).
 */
export function dSolve(
  equation: Expression,
  dependent: Expression,
  independent: Expression
): Expression | undefined {
  const { dependentNames, independentName } = variableNames(
    dependent,
    independent
  );
  const ce = equation.engine;
  // The solution is an expression in the variable and in the unknown functions.
  // No expression of the caller can stand for it when the name of the variable
  // is replaced by its value (`i^2` is `-1`), or when an unknown function has
  // the name of a constant (`docs/SCOPING-MODEL.md`, "Binders").
  if (
    dependentNames.some((name) => isReadAsConstant(ce, name)) ||
    (independentName !== undefined && isReplacedByValue(ce, independentName))
  )
    return undefined;
  const names =
    independentName === undefined
      ? dependentNames
      : [...dependentNames, independentName];
  return withValueShield(ce, names, () => {
    const inlined = inlineCallsReadingVariables(
      equation,
      names,
      dependentNames
    );
    if (inlined === null) return undefined;
    return withIntegrationConstants(ce, [inlined, dependent, independent], () =>
      dSolveWithConstants(inlined, dependent, independent)
    );
  });
}

/**
 * The names of the unknown functions and of the independent variable of a
 * `DSolve`: `y` and `x` for `DSolve(…, y, x)`, also when the unknown is
 * written `y(x)` or is a list of names.
 */
function variableNames(
  dependent: Expression,
  independent: Expression
): { dependentNames: string[]; independentName: string | undefined } {
  const dependentNames: string[] = [];
  const dependents = isFunction(dependent, 'List')
    ? dependent.ops
    : [dependent];
  for (const op of dependents) {
    const name = sym(op) ?? functionName(op);
    if (name !== undefined) dependentNames.push(name);
  }
  return { dependentNames, independentName: sym(independent) };
}

/**
 * `equation` with the calls of user functions inlined, when the body of a
 * called function reads a free symbol with one of the `names` (the unknown
 * functions and the independent variable). `equation` itself when no called
 * function reads such a symbol, and `null` when a call that is not inlined
 * (a body of several statements, a recursive function) still reads one, or
 * when the inlining removes an unknown function or reads its name as a
 * value.
 *
 * The solvers select the independent variable by its name, and do not see
 * through a call: with `g := a ↦ a·x²`, the equation `y' = g(2)` was
 * classified with the call `g(2)` as a function of `y` and `x`, and the
 * answer was a relation that does not solve `y' = 2x²`. `DSolve` reads the
 * body of a called function by name, as `D`, `Integrate`, `Limit` and
 * `Solve` do (`docs/SCOPING-MODEL.md`, "The variable of a formula"), so the
 * answer is that of `y' = 2x²`. A call that stays opaque and reads one of
 * the names would be taken for a constant in the variable: `DSolve` stays
 * unevaluated.
 *
 * The inlining is that of `Integrate` and `Limit`
 * (`inlineCallsReadingNames()`), made with each of the `dependentNames`
 * declared as a function with no definition.
 */
function inlineCallsReadingVariables(
  equation: Expression,
  names: ReadonlyArray<string>,
  dependentNames: ReadonlyArray<string>
): Expression | null {
  const ce = equation.engine;
  // An unknown function is not the function that its name has in the scope
  // of the caller: with `y := a ↦ a·x`, the `y(x)` of `DSolve(y' = y, y, x)`
  // is the unknown, and inlining it removed the unknown from the equation.
  // The equation is made canonical in a scope that declares each unknown as
  // a function with no definition, which the reduction does not inline.
  // `DSolve` holds its equation as written: the calls are bound, and their
  // functions known, in the canonical form only.
  const scope: Scope = {
    parent: ce.context.lexicalScope,
    bindings: new Map(),
    noAutoDeclare: true,
  };
  return ce._inScope(scope, () => {
    // A name given twice (`[y, y]`) is declared once: the system solver
    // declines it.
    for (const name of new Set(dependentNames)) ce.declare(name, 'function');
    const canonical = equation.canonical;
    const reduced = inlineCallsReadingNames(canonical, names);
    if (reduced === undefined) return equation;
    if (reduced === null) return null;
    // An equation boxed before this scope keeps the bindings of its calls,
    // and the reduction can inline an unknown that is also a user function:
    // the unknown is then gone from the equation, and `DSolve` stays
    // unevaluated.
    if (callsOf(reduced, dependentNames) < callsOf(canonical, dependentNames))
      return null;
    // A body that reads the name of an unknown function as a value
    // (`a ↦ a·y`) gives an equation that is not a differential equation in
    // that function.
    if (!reduced.isValid) return null;
    const before = new Set(canonical.symbols);
    if (
      dependentNames.some(
        (name) => !before.has(name) && reduced.symbols.includes(name)
      )
    )
      return null;
    return reduced;
  });
}

/** The number of calls in `expr` whose operator is one of `names`. */
function callsOf(expr: Expression, names: ReadonlyArray<string>): number {
  if (!isFunction(expr)) return 0;
  let count = names.includes(expr.operator) ? 1 : 0;
  for (const op of expr.ops) count += callsOf(op, names);
  return count;
}

function dSolveWithConstants(
  equation: Expression,
  dependent: Expression,
  independent: Expression
): Expression | undefined {
  // A chain `y' = y = 2x` is two equations. The solvers below read only the
  // first two operands of an `Equal`, so they would drop the later links.
  // Decline a chain, as the equation or as an item of a list.
  if (hasEqualChain(equation)) return undefined;
  const system = solveLinearHomogeneousSystem(equation, dependent, independent);
  if (system) return system;

  const problem = scalarProblem(equation, dependent);
  const names = expressionForDependent(dependent, independent);
  if (!names) return undefined;

  const { dependentName, independentName, dependentCall } = names;
  const ce = equation.engine;
  const finalize = (
    solution: Expression | undefined
  ): Expression | undefined =>
    solution
      ? applyScalarConditions(
          solution,
          problem.conditions,
          dependentName,
          independentName
        )
      : undefined;

  const higherOrder = solveHigherOrderHomogeneousConstantCoefficient(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (higherOrder) return finalize(higherOrder);

  const cauchyEuler = solveSecondOrderCauchyEuler(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (cauchyEuler) return finalize(cauchyEuler);

  const besselFamily = solveSecondOrderBesselFamily(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (besselFamily) return finalize(besselFamily);

  const airy = solveSecondOrderAiry(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (airy) return finalize(airy);

  const higherOrderNonhomogeneous =
    solveHigherOrderNonhomogeneousConstantCoefficient(
      problem.equation,
      dependentCall,
      dependentName,
      independentName
    );
  if (higherOrderNonhomogeneous) return finalize(higherOrderNonhomogeneous);

  const secondOrderNonhomogeneous =
    solveSecondOrderNonhomogeneousConstantCoefficient(
      problem.equation,
      dependentCall,
      dependentName,
      independentName
    );
  if (secondOrderNonhomogeneous) return finalize(secondOrderNonhomogeneous);

  // Keep order 2 separate from the general constant-coefficient solver so
  // quadratic radical and complex roots stay exact when possible.
  const secondOrder = solveSecondOrderHomogeneousConstantCoefficient(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (secondOrder) return finalize(secondOrder);

  const clairaut = solveClairautFirstOrder(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (clairaut) return finalize(clairaut);

  const separable = solveSeparableFirstOrder(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (separable) return finalize(separable);

  const bernoulli = solveBernoulliFirstOrder(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (bernoulli) return finalize(bernoulli);

  const riccati = solveRiccatiWithConstantParticular(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (riccati) return finalize(riccati);

  const riccatiAiry = solveRiccatiAiry(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (riccatiAiry) return finalize(riccatiAiry);

  const homogeneousFirstOrder = solveHomogeneousFirstOrder(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (homogeneousFirstOrder) return finalize(homogeneousFirstOrder);

  const exact = solveExactFirstOrder(
    problem.equation,
    dependentCall,
    dependentName,
    independentName
  );
  if (exact) return finalize(exact);

  const coefficients = equationCoefficients(
    problem.equation,
    dependentName,
    independentName
  );

  if (coefficients.derivative.isSame(0)) return undefined;
  // An `Error` node anywhere in the collected coefficients means the linear
  // split could not be trusted (e.g. a higher-order derivative term was
  // corrupted). Stay inert rather than "solving" garbage.
  if (
    hasOperator(coefficients.derivative, 'Error') ||
    hasOperator(coefficients.dependent, 'Error') ||
    hasOperator(coefficients.rest, 'Error')
  )
    return undefined;
  if (
    hasDependentOrDerivative(
      coefficients.derivative,
      dependentName,
      independentName
    ) ||
    hasDependentOrDerivative(
      coefficients.dependent,
      dependentName,
      independentName
    ) ||
    hasDependentOrDerivative(coefficients.rest, dependentName, independentName)
  )
    return undefined;

  const p = coefficients.dependent.div(coefficients.derivative).simplify();
  const q = coefficients.rest.neg().div(coefficients.derivative).simplify();
  // Forcing (or a variable coefficient) that references the dependent function
  // with a non-standard argument, e.g. `y'(x) = y(2x)`, is not a supported
  // linear ODE. `hasDependentOrDerivative` only matches the literal `y(x)`, so
  // guard the broader case here.
  if (
    referencesDependent(p, dependentName) ||
    referencesDependent(q, dependentName)
  )
    return undefined;

  const [c] = integrationConstants(problem.equation, 1);

  let solution: Expression;
  if (p.isSame(0)) {
    const integral = dSolveAntiderivative(q, independentName);
    solution = c.add(integral).simplify();
  } else {
    const integralP = dSolveAntiderivative(p, independentName);
    const integratingFactor = integratingFactorExp(integralP);
    const weightedRhs = integratingFactor.mul(q).simplify();
    const integral = dSolveAntiderivative(weightedRhs, independentName);
    solution = c.add(integral).div(integratingFactor).simplify();
  }

  // A leftover, unresolved antiderivative that still references the dependent
  // function is not a real solution — mirror the second-order path and stay
  // inert.
  if (
    hasOperator(solution, 'Integrate') &&
    referencesDependent(solution, dependentName)
  )
    return undefined;

  return finalize(
    ce.function('List', [ce.function('Equal', [dependentCall, solution])])
  );
}
