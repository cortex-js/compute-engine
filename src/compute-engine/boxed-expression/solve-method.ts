import type {
  Expression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import { foldZeroProducts } from './maybe-zero.js';
import { withArbitraryIndexes } from './arbitrary-constants.js';
import { withLibraryBindings } from './binders.js';
import { holdsKindValue } from './residue-class.js';
import {
  rootsOfEquation,
  valuesOfUnknown,
  type IncompleteReason,
} from './solve-domain.js';
import { withConstantExponents } from './solve.js';
import { solveOr, solveSystem } from './solve-system.js';
import { isFunction } from './type-guards.js';
import {
  normalizedUnknownsForSolve,
  readValuesAndCalls,
  renameBindersOfUnknowns,
} from './utils.js';

/** The result of `expr.solve()`: see `Expression.solve()`. */
export type Solution =
  | null
  | ReadonlyArray<Expression>
  | Record<string, Expression>
  | Array<Record<string, Expression>>;

/**
 * Why `solve()` has no answer for an equation: a reason of
 * `rootsOfEquation()`, or a reason of `equationForSolve()`:
 * - `'unread-value'`: the equation calls a function whose body reads an
 *   unknown and that cannot be inlined, or the values of its symbols are
 *   nested too deeply;
 * - `'residue-class'`: the equation holds a residue class.
 */
export type NoAnswerReason =
  IncompleteReason | 'unread-value' | 'residue-class';

/** The body of `expr.solve()`, for each kind of expression. */
export function solveExpression(
  expr: Expression,
  vars?: Iterable<string> | string | Expression | Iterable<Expression>
): Solution {
  const ce = expr.engine;
  // An operation runs in an operation environment of its own (rule 8 of
  // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
  // `ce._opensOperation()`).
  if (ce._opensOperation(false))
    return ce._withOperation(expr, () => solveExpression(expr, vars));
  // `vars` is read once: an iterator is exhausted after one pass.
  const names =
    vars === undefined || vars === null
      ? undefined
      : normalizedUnknownsForSolve(vars);
  // The unknowns of `x + 0·y = 0` are those of `x = 0`
  const defaultNames = () => {
    const unknowns = foldZeroProducts(expr).unknowns;
    return normalizedUnknownsForSolve(
      unknowns.length > 0 ? unknowns : expr.unknowns
    );
  };
  // The arbitrary constants of the result are numbered for this operation
  // (`arbitrary-constants.ts`).
  return withArbitraryIndexes(
    ce,
    [expr],
    () =>
      withSolverBindings(expr, names, () =>
        solveInOperation(expr, names ?? defaultNames())
      ),
    { unknowns: names ?? [] }
  );
}

/**
 * Run `solve` where the solver can build calls of the library operators. The
 * solver builds its roots by name (`Divide(3, 2)` for `2x = 3`): in a scope
 * where a user function `Divide` shadows the library operator, each shadowed
 * library name that `expr` and the unknowns do not name reads the library
 * definition again (`withLibraryBindings()`).
 */
export function withSolverBindings<T>(
  expr: Expression,
  unknowns: ReadonlyArray<string> | undefined,
  solve: () => T
): T {
  return withLibraryBindings(expr.engine, [expr], unknowns ?? [], solve);
}

function solveInOperation(expr: Expression, varNames: string[]): Solution {
  const ce = expr.engine;
  const read = equationForSolve(expr, varNames);
  if (typeof read === 'string') return null;
  const { equation } = read;

  // A system of equations.
  if (isFunction(equation, 'List') || isFunction(equation, 'And')) {
    const solution = solveSystem(ce, equation.ops, varNames);
    if (solution !== null) return solution;
  }

  if (varNames.length !== 1)
    return isFunction(equation, 'Or') ? solveOr(equation.ops, varNames) : null;

  // A reason (a string) means that there is no answer: `null`.
  const roots = isFunction(equation, 'Or')
    ? rootsOfAlternatives(ce, equation.ops, varNames[0])
    : rootsOfEquation(ce, equation, varNames[0]);
  return typeof roots === 'string' ? null : roots;
}

/**
 * `expr` as the solver reads it, for the unknowns `varNames`, or the reason
 * why it is not solved. `valuesRead` is `true` when the value of a symbol or
 * the body of a called function was written in the equation.
 * `expr.solve()` and `expr.explain('solve')` both use this function.
 *
 * The body of a called user function is read by name, as by the `Solve`
 * operator: a free symbol of the body with the name of an unknown is the
 * unknown (`docs/SCOPING-MODEL.md`, "The variable of a formula"). With
 * `g := a ↦ a·x²`, `g(2) = 8` solved for `x` is `[2, −2]`. A call that is not
 * inlined and whose body can read an unknown is opaque
 * (`inlineCallsReadingNames()`).
 *
 * A symbol whose value reads an unknown, as a symbol or through a called
 * body, is replaced by its value, and the calls of the value are inlined in
 * the same way: with `G := g(2)`, `G + x = 3` is `2x² + x = 3`. The solver
 * would otherwise take the symbol for a constant, and the evaluation of a
 * root would then read its value (`3 − G` would give `3 − 2x²`). Another
 * symbol keeps its name. The values of an inlined body are read in turn
 * (`readValuesAndCalls()`).
 *
 * The index of a binder of the equation with the name of an unknown is
 * renamed: the solver reads the unknowns by name, and took the `k` of
 * `Σ_{k=1}^{3} k` for the unknown `k` (`renameBindersOfUnknowns()`). It is
 * renamed before the values are read, so that a value of the equation is not
 * read into a binder of an unknown, and after, for a binder that a value
 * brings in (`S := Σ_{k=1}^{n} sin(k)`).
 *
 * An exponent of a power of an unknown that is computed from constants is
 * replaced by its value, because the solver reads the degree of an equation
 * from its literals (`withConstantExponents()`).
 *
 * An equation that holds a residue class is not solved (see
 * `evaluateSolve()`): there is no answer, and not an empty list of roots.
 */
export function equationForSolve(
  expr: Expression,
  varNames: ReadonlyArray<string>
):
  | { equation: Expression; valuesRead: boolean }
  | 'unread-value'
  | 'residue-class' {
  const renamed = renameBindersOfUnknowns(expr, varNames);
  const read = readValuesAndCalls(renamed, varNames, 'method');
  if (read === null) return 'unread-value';
  const free = renameBindersOfUnknowns(read, varNames);
  const equation = foldZeroProducts(
    withConstantExponents(free, varNames),
    varNames
  );
  if (holdsKindValue(equation)) return 'residue-class';
  return { equation, valuesRead: read !== renamed || equation !== free };
}

/**
 * The roots of the alternatives `alternatives` (the operands of an `Or`) in
 * the one unknown `x`: the union of the roots of each one, or the reason why
 * there is no answer. An alternative with no answer can have roots that are
 * not in the other lists: the union is then not an answer. When there is a
 * `trace`, a `'solve.case'` step starts the steps of each alternative.
 *
 * The union is an answer also when it is empty: `e^x = -1 ∨ e^x = -2` has no
 * real root.
 */
export function rootsOfAlternatives(
  ce: ComputeEngine,
  alternatives: ReadonlyArray<Expression>,
  x: string,
  trace?: RuleSteps
): ReadonlyArray<Expression> | IncompleteReason {
  const seen = new Set<string>();
  const union: Expression[] = [];
  for (const alternative of alternatives) {
    trace?.push({ value: asStatement(alternative), because: 'solve.case' });
    const roots = rootsOfAlternative(ce, alternative, x, trace);
    if (typeof roots === 'string') return roots;
    for (const root of roots) {
      const key = JSON.stringify(root.json);
      if (seen.has(key)) continue;
      seen.add(key);
      union.push(root);
    }
  }
  return union;
}

function rootsOfAlternative(
  ce: ComputeEngine,
  alternative: Expression,
  x: string,
  trace?: RuleSteps
): ReadonlyArray<Expression> | IncompleteReason {
  if (isFunction(alternative, 'Or'))
    return rootsOfAlternatives(ce, alternative.ops, x, trace);
  if (isFunction(alternative, 'And') || isFunction(alternative, 'List')) {
    // The solution of a system is a record: `x = 2 ∧ 2x = 4` gives `{x: 2}`.
    const solution = solveSystem(ce, alternative.ops, [x], trace);
    if (solution !== null) return valuesOfUnknown(solution, x) ?? 'undecided';
  }
  // A symbol that is not canonical has no type: `True` would be read as a
  // number.
  return rootsOfEquation(
    ce,
    isFunction(alternative) ? alternative : alternative.canonical,
    x,
    trace
  );
}

/** The operators that make a statement, also when an operand of type `any`
 * gives the expression a type that is not `boolean`. */
const STATEMENT_OPERATORS: ReadonlySet<string> = new Set([
  'Equal',
  'NotEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'Congruent',
  'Element',
  'And',
  'Or',
  'Not',
  'List',
]);

/**
 * What is solved, as a statement: an expression `f` is read as `f = 0`, and a
 * relation, a predicate or a list of equations is kept as written.
 */
export function asStatement(expr: Expression): Expression {
  if (STATEMENT_OPERATORS.has(expr.operator) || expr.type.matches('boolean'))
    return expr;
  return expr.engine.function('Equal', [expr, expr.engine.Zero]);
}
