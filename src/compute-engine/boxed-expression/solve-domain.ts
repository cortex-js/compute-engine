import type { Type } from '../../common/type/types.js';
import { denotesFunction } from './function-form.js';
import { foldZeroProducts } from './maybe-zero.js';
import {
  collectionElementType,
  isBooleanOrBroadcastableBooleanType,
  stripMissingFromType,
} from '../../common/type/utils.js';
import { checkDeadline } from '../../common/interruptible.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  implicitCompile,
  implicitCompileNumeric,
} from '../implicit-compile.js';

import type {
  IComputeEngine as ComputeEngine,
  Expression,
  RuleSteps,
  Scope,
} from '../global-types.js';
import { isFunction, isNumber, isSymbol, sym } from './type-guards.js';
import {
  noteUninitializedRead,
  recordUninitializedReads,
  uninitializedReadIn,
  type Candidate,
} from './uninitialized-read.js';
import { hasDefinedEffect } from './effects-of.js';
import { withLibraryBindings } from './binders.js';
import {
  conditionalValue,
  isRestriction,
  restrictionParts,
} from './conditional-value.js';
import { implicitVariableCandidatesAsWritten } from './implicit-variable-rule.js';
import {
  namesReadByCalledFunctions,
  readValuesAndCalls,
  reduceSolveEquation,
  reduceStructuralIndex,
  renameBindersOfUnknowns,
  withValueShield,
} from './utils.js';
import {
  declaredRange,
  filterRootsByType,
  findUnivariateRoots,
  isDecisiveCheck,
  hasHostSolveRules,
  lambertWForm,
  realRootGuard,
  rootsAsEquations,
  temporaryUnknownName,
  unknownType,
  withConstantExponents,
  withConstantValues,
  withExactIntegerExponents,
} from './solve.js';
import { getPolynomialCoefficients, polynomialDegree } from './polynomials.js';
import { expand } from './expand.js';
import { eqWithinTolerance } from './compare.js';
import { together } from './factor.js';
import { asRational } from './numerics.js';
import { interval } from '../numerics/interval.js';
import { tryDiophantineSolve, isIntegerDomain } from './diophantine.js';
import { contextAssumptions, isFactTrue } from './constraint-subject.js';
import {
  arbitraryConstants,
  arbitraryIntegers,
  hasArbitraryConstant,
  withArbitraryIndexes,
} from './arbitrary-constants.js';
import { holdsKindValue } from './residue-class.js';
import { congruenceResidue, solveCongruence } from './solve-congruence.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  shadowsLibraryName,
  shadowsLibraryOperator,
} from '../library-shadowing.js';
import { halfTurnAngle } from './trigonometry.js';
import { searchMayStillMatch } from '../collection-utils.js';
import { isFiniteCount, smallCount } from './collection-count.js';
import { solverDomain, variableItems } from './quotation.js';
import {
  bundledUnknowns,
  constantUnknowns,
  isReadAsConstant,
} from './constant-unknown.js';

/**
 * Inequality relational operators. A univariate `Solve` of one of these is
 * unsupported and stays inert rather than returning an empty (misleading)
 * root list. Mirrors the local list in `solve-system.ts`.
 */
const INEQUALITY_OPERATORS = ['Less', 'LessEqual', 'Greater', 'GreaterEqual'];

/**
 * Relational operators that mark a `Solve` constraint-set item as a *side
 * condition* (a filter on the solution set) rather than an equation to solve.
 * A boolean-typed non-`Equal` expression is treated the same way.
 */
const SIDE_CONDITION_OPERATORS = new Set([
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'NotEqual',
]);

/**
 * Whether `item` is a side-condition predicate: a relational operator above, or
 * any boolean-typed expression that is not an `Equal` (an `Equal` defines the
 * equation to solve, never a filter). A `broadcastable<boolean>` expression
 * (a connective over a comparison whose operand may be a collection) is a
 * predicate too (`isBooleanOrBroadcastableBooleanType`).
 */
function isSideConditionPredicate(item: Expression): boolean {
  const op = item.operator;
  if (op && SIDE_CONDITION_OPERATORS.has(op)) return true;
  if (op === 'Equal') return false;
  return isBooleanOrBroadcastableBooleanType(item.type.type);
}

/**
 * Whether the operand `eq` of `Solve` is a function or a string, or a list,
 * a set, a tuple or a conjunction that holds one. Such an operand is not an
 * equation, and it has no value that can be 0: a solver that tests the elements
 * of a domain in it would find that none is a solution. An operand whose type
 * is `unknown` can still be a number. So can one of the `unknowns`: its type can
 * come from an assigned value, which the solver does not read.
 */
function holdsNonEquation(
  eq: Expression,
  unknowns: ReadonlySet<string>
): boolean {
  if (
    isFunction(eq, 'List') ||
    isFunction(eq, 'Set') ||
    isFunction(eq, 'Tuple') ||
    isFunction(eq, 'And')
  )
    return eq.ops.some((item) => holdsNonEquation(item, unknowns));
  if (isSymbol(eq) && unknowns.has(eq.symbol)) return false;
  return eq.type.matches('function') || eq.type.matches('string');
}

/**
 * Whether `item` of a `Solve` equation list is a plain expression that is
 * read as `item = 0`: an expression of type `number` that is not an `Equal`.
 * The single-equation case uses the same test on its equation. A relation or
 * a predicate has type `boolean`, so it is not a plain expression.
 */
function isPlainEquationExpression(item: Expression): boolean {
  return item.operator !== 'Equal' && item.type.matches('number');
}

/**
 * In a `List`, `Set` or `Tuple` of equations, read each plain expression `e`
 * (see `isPlainEquationExpression`) as the equation `e = 0`, as `Solve` does
 * when the expression is the only equation. The system solver accepts only
 * `Equal` items, and an `And` of the items accepts only boolean items. Thus
 * `Solve([x + y - 1, x - y], [x, y])` and `Solve([x + y = 1, x - y = 0],
 * [x, y])` have the same solution. A relation or another boolean item (an
 * inequality, a congruence, an `Element` domain constraint) is not a number
 * and is kept as written. Another expression is returned unchanged.
 */
function plainItemsAsEquations(ce: ComputeEngine, eq: Expression): Expression {
  if (
    !isFunction(eq, 'List') &&
    !isFunction(eq, 'Set') &&
    !isFunction(eq, 'Tuple')
  )
    return eq;
  const items = eq.ops;
  if (!items.some((item) => isPlainEquationExpression(item))) return eq;
  return ce.function(
    eq.operator,
    items.map((item) =>
      isPlainEquationExpression(item)
        ? ce.function('Equal', [item, ce.Zero])
        : item
    )
  );
}

/**
 * Evaluate the shared (multi-unknown) side-condition predicates at a concrete
 * substitution. Returns `false` only when some predicate reduces to a definite
 * `False` (the conservative Kleene posture: `True` and undecidable keep the
 * candidate).
 */
function passesSideConditions(
  sideConditions: ReadonlyArray<Expression>,
  subs: Record<string, Expression>
): boolean {
  for (const cond of sideConditions) {
    if (sym(evaluateCondition(cond, subs)) === 'False') return false;
  }
  return true;
}

/**
 * The conditions that are not decided at the candidate `values` (aligned with
 * `specs`), or `undefined` when a domain, a condition or a side condition is
 * decided false there, so that the candidate is not a solution.
 *
 * A candidate can hold a parameter: whether the root `c` of `x = c` satisfies
 * `x > 1` depends on `c`. The caller gives such a solution with the conditions
 * that are not decided (`solutionUnderConditions()`), because a solution with
 * no condition states that it holds for each value of the parameter.
 *
 * The value of a restriction `If(g, v)` is tested at `v`: the condition `g`
 * stays on the solution.
 */
function undecidedConditions(
  specs: ReadonlyArray<SolveSpec>,
  sideConditions: ReadonlyArray<Expression>,
  values: ReadonlyArray<Expression>
): Expression[] | undefined {
  const candidate: Record<string, Expression> = {};
  specs.forEach(({ unknown }, i) => {
    const value = values[i].evaluate();
    candidate[unknown] = restrictionParts(value)?.value ?? value;
  });

  const undecided: Expression[] = [];
  for (const { unknown, domain } of specs) {
    if (domain === undefined) continue;
    const membership = domainMembership(domain, candidate[unknown]);
    if (membership === false) return undefined;
    if (membership === undefined)
      undecided.push(...membershipConditions(domain, candidate[unknown]));
  }
  const conditions = specs.flatMap(({ condition }) => condition ?? []);
  for (const condition of [...conditions, ...sideConditions]) {
    const value = evaluateCondition(condition, candidate);
    if (sym(value) === 'False') return undefined;
    if (sym(value) !== 'True') undecided.push(value);
  }
  return undecided;
}

/**
 * The solution `solution` where each of `conditions` holds: the solution
 * itself when there is no condition, else `If(conditions, solution)`. The
 * condition of a solution that is already a restriction is kept with them.
 * Returns `null` when the conditions exclude each other, so that there is no
 * solution.
 */
function solutionUnderConditions(
  ce: ComputeEngine,
  solution: Expression,
  conditions: ReadonlyArray<Expression>
): Expression | null {
  if (conditions.length === 0) return solution;
  const restriction = restrictionParts(solution);
  const all = restriction
    ? [restriction.condition, ...conditions]
    : [...conditions];
  return conditionalValue(
    ce,
    restriction?.value ?? solution,
    all.length === 1 ? all[0] : ce.function('And', all)
  );
}

/**
 * Solving over a domain (Phase 1, univariate).
 *
 * `Solve(equation, Element(unknown, domain[, condition]))` restricts the
 * unknown to a collection (typically an integer `Range`). See
 * `ARCHITECTURE.md`.
 *
 * Strategy: symbolic solve first (for equations), then filter the roots to the
 * domain. When the symbolic solver comes up empty and the domain is finite and
 * affordable, enumerate — with a compiled predicate when possible, under the
 * engine deadline, and with an exact confirmation stage so a float sieve never
 * lies for large integers.
 */

// Enumeration budgets. A compiled (float) predicate is cheap enough to sweep a
// large range; the interpreted (substitute-and-evaluate) path is capped at the
// same limit as the numeric solver's iteration ceiling (`MAX_ITERATION`).
const MAX_SOLVE_ENUMERATION_COMPILED = 1_000_000;
const MAX_SOLVE_ENUMERATION_INTERPRETED = 10_000;

// Root-family expansion budget (Phase 2.2). When the domain span divided by the
// equation's period exceeds this, the family is too large to materialize (e.g.
// `sin(x) = 0` over `[0, 10^9]`). The principal roots alone are only a part of
// the roots in the domain, and a partial list is not an answer: the expansion
// gives no roots, and the `Solve` stays unevaluated (or a finite integer
// domain is enumerated).
const MAX_PERIODIC_EXPANSION = 1000;

// The numeric check that a periodic root list is complete samples the
// equation this many times over the shortest period of its trig terms.
const PERIODIC_SCAN_SAMPLES_PER_PERIOD = 256;

// The largest `n` tried when the solver looks for a root spacing `T/n` that is
// shorter than the period `T` of the equation (see `rootSetDivisor()`).
const MAX_ROOT_SET_DIVISOR = 12;

// The largest number of cells for which the proof that a root list is
// complete computes an interval enclosure of the equation (see
// `enclosureShowsNoOtherRoot()`). When the proof needs more cells, it is not
// completed, and the list is not an answer.
const MAX_ENCLOSURE_CELLS = 200_000;

/** A validated `Solve` unknown specification. */
export interface SolveSpec {
  /** The unknown's symbol name. */
  unknown: string;
  /** The domain collection (canonical), if this spec is an `Element` form. */
  domain?: Expression;
  /** An optional boolean condition in `unknown` (3rd `Element` operand). */
  condition?: Expression;
}

// Infer from the prepared equation. Stored values of coefficients do
// not contribute additional names.
function implicitSolveUnknown(eq: Expression): string | undefined {
  const names = implicitVariableCandidatesAsWritten(eq);
  if (names.length === 1) return names[0];
  return names.includes('x') ? 'x' : undefined;
}

/**
 * Canonicalize the operands of a `Solve` expression.
 *
 * The equation (`ops[0]`) is held lazily — it must NOT be canonicalized, or an
 * `Equal` collapses to a boolean before solving. Each remaining operand is a
 * prepared name, optionally constrained by
 * `Element(name, collection[, condition])`.
 */
export function canonicalSolve(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  if (ops.length === 1) {
    // A function alone is an ordinary argument (`withFunctionForms()`).
    if (denotesFunction(ce, ops[0])) return ce._fn('Solve', [ops[0].canonical]);
    // `Solve([i^2 = k, i ∈ 1..5])` names its unknown: `k` is a coefficient.
    // When another name also has a domain, the evaluation reads the unknowns
    // from the domains, as for `Solve([a + b = 2, a ∈ 1..3, b ∈ 1..3])`: the
    // other name can be a parameter, which has a value by then.
    const names = constantUnknowns(ops);
    if (names.size > 0) {
      const others = bundledUnknowns(ops[0]).some((x) => {
        const name = sym(x);
        return name !== undefined && !names.has(name);
      });
      if (others) return ce._fn('Solve', ops);
      const unknowns = [...names].map((x) =>
        ce.symbol(x, { canonical: false })
      );
      return ce._fn('Solve', [ops[0], ...unknowns]);
    }
    const unknown = implicitSolveUnknown(ops[0]);
    return ce._fn('Solve', unknown ? [ops[0], ce.symbol(unknown)] : ops);
  }

  if (ops.length < 2) {
    // Reuse the standard arity padding (produces `missing` error operands).
    const padded = [...ops];
    while (padded.length < 2) padded.push(ce.error('missing'));
    return ce._fn('Solve', padded);
  }

  const eq = ops[0]; // keep lazy — do not canonicalize
  // A `List`/`Tuple`/`Set` spec operand (`Solve(eqs, [x, y])`,
  // `Solve(eq, \{a, b, c\})`) is a variable list: splat its elements into
  // individual specs. The splat is on the raw (non-canonical) operand, so the
  // written order — which defines the result-tuple order — is preserved.
  const specOps = ops.slice(1).flatMap((spec) => variableItems('Solve', spec));

  // Mathematica-style trailing bare domain-set spec (`Solve(eq, x, ℤ)`): the
  // LAST spec is not an unknown but a set naming the domain for ALL the
  // unknowns. Only a constant collection names a trailing domain
  // (`Integers`, `Reals`, …), with at least one other spec preceding it, then
  // strip it and wrap every BARE-SYMBOL spec `s` as `Element(s, domain)`. A
  // spec that already carries an explicit `Element` domain keeps it (the
  // explicit domain wins — no intersection).
  if (specOps.length >= 2) {
    const last = specOps[specOps.length - 1];
    if (sym(last) !== undefined) {
      const domain = last.canonical;
      if (domain.isConstant && domain.isCollection) {
        const specs = specOps.slice(0, -1).map((spec) => {
          const s = sym(spec);
          const wrapped =
            s !== undefined
              ? isReadAsConstant(ce, s)
                ? ce.function('Element', [spec, domain], { form: 'raw' })
                : ce.function('Element', [ce.symbol(s), domain])
              : spec;
          return canonicalSolveSpec(ce, wrapped);
        });
        return ce._fn('Solve', [eq, ...specs]);
      }
    }
  }

  const specs = specOps.map((spec) => canonicalSolveSpec(ce, spec));
  return ce._fn('Solve', [eq, ...specs]);
}

/**
 * The value of a `Solve` or an `NSolve` (`head`) with an unknown whose name is
 * read as a constant in the current scope (`constantUnknowns()`), or
 * `undefined` when it has no such unknown.
 *
 * The solver finds an unknown by its name, and the canonical form of
 * `i^2 = 4` is `-1 = 4`, so each such unknown gets a new name first, in the
 * operands `ops`, as written. `solve` gives the value for the new operands. A
 * root does not hold the unknown: `Solve(i^2 = 4, i)` is `[2, -2]`.
 *
 * The operator stays unevaluated, on its operands as written, when it has no
 * answer, or when the answer holds an unknown (`Solve([i + y = 3], [y, i])` is
 * `y = 3 - i`), because no expression of the caller can stand for it. It also
 * stays unevaluated when a function that the equation calls reads the name: it
 * reads the constant, and the solver reads the unknown there. An equation with
 * a `Parse` is not solved, because the names of its text are not known here.
 *
 * `written` is the scope where the call was written (`withWrittenScope()`): the
 * operands of an unevaluated call are not canonical, and their names, such as a
 * local of the function that returns the call, are resolved there.
 */
export function solveForConstants(
  ce: ComputeEngine,
  head: 'Solve' | 'NSolve',
  ops: ReadonlyArray<Expression>,
  written: Scope | undefined,
  solve: (ops: ReadonlyArray<Expression>) => Expression
): Expression | undefined {
  const names = constantUnknowns(ops);
  if (names.size === 0) return undefined;
  const [eq, ...specs] = ops;
  const unevaluated = (first: Expression) =>
    ce._fn(head, [first, ...specs], { scope: written });
  if (eq.has('Parse')) return unevaluated(eq);

  // The free names of the equation are declared around this scope, so that
  // the roots can leave it.
  const scope: Scope = {
    parent: ce.context.lexicalScope,
    bindings: new Map(),
    noAutoDeclare: true,
  };
  return ce._inScope(scope, () => {
    const renamed: Record<string, Expression> = {};
    const original: Record<string, Expression> = {};
    for (const name of names) {
      const unknown = ce.temporaryName(name, eq, ...specs);
      ce.declare(unknown, 'unknown');
      renamed[name] = ce.symbol(unknown, { canonical: false });
      original[unknown] = ce.symbol(name, { canonical: false });
    }
    // Each equation on its own: a `Set` with a domain, `{i^2 = 4, i ∈ 1..5}`,
    // reads as a set-builder, which binds the name.
    const equation = isFunction(eq, 'Set')
      ? ce.function(
          'Set',
          eq.ops.map((op) => op.subs(renamed)),
          { form: 'raw' }
        )
      : eq.subs(renamed);
    const read = namesReadByCalledFunctions(equation.canonical);
    if ([...names].some((name) => read.has(name))) return unevaluated(eq);

    const result = solve([
      equation,
      ...specs.map((spec) => {
        const x = spec.subs(renamed);
        return isFunction(x, 'Element') ? x.canonical : x;
      }),
    ]);
    if (isFunction(result, head)) {
      // An operand that is not an equation is in the result with its error.
      const first = result.op1;
      return unevaluated(
        first.isValid ? eq : first.subs(original, { canonical: false })
      );
    }
    return Object.keys(original).some((unknown) => result.has(unknown))
      ? unevaluated(eq)
      : result;
  });
}

/** Validate/canonicalize a single `Solve` spec operand. */
function canonicalSolveSpec(ce: ComputeEngine, spec: Expression): Expression {
  if (sym(spec) !== undefined) return spec;

  // Keep the name raw until evaluation, including under a domain.
  if (isFunction(spec, 'Element')) {
    // The canonical form of `i ∈ 1..5` holds the imaginary unit: it is made
    // when the unknown has another name (`solveForConstants()`).
    const name = sym(solverDomain(spec)?.op1);
    if (name !== undefined && isReadAsConstant(ce, name)) return spec;
    const c = spec.canonical;
    if (isFunction(c, 'Element') && sym(c.op1) !== undefined) return c;
  }

  return ce.error(
    ['incompatible-type', `'symbol'`, spec.type.toString()],
    spec.toString()
  );
}

/**
 * Whether the values of the unknown `x` are restricted: by an assumption
 * about `x` alone (`assume(x > 0)`), or by a declared type narrower than
 * `number` (`x: integer`), the same types that `filterRootsByType()` in
 * `solve.ts` checks.
 */
export function isRestrictedUnknown(ce: ComputeEngine, x: string): boolean {
  const type = unknownType(ce, x).type;
  if (typeof type !== 'string' || (type !== 'number' && type !== 'unknown'))
    return true;
  for (const [fact, records] of contextAssumptions(ce).entries()) {
    if (!isFactTrue(records)) continue;
    if (fact.unknowns.includes(x)) return true;
  }
  return false;
}

/**
 * The answer of `Solve(equation, x)` when the root finder returned no root.
 *
 * - When the equation does not depend on `x` once it is expanded, it is an
 *   identity (`x = x`, `2(x + 1) = 2x + 2`, `0 = 0`) or a contradiction
 *   (`x + 1 = x + 2`, `1 = 0`). An identity is true for every value of `x`:
 *   the answer is a list with one free parameter, `[ArbitraryConstant(1)]`,
 *   the same form as the parametric answers of the congruence and
 *   diophantine solvers. A contradiction has no solution: `[]`. When the remaining constant has
 *   other unknowns (`a = 0`), the answer depends on them, and `Solve` stays
 *   unevaluated.
 * - When the root finder produced candidate roots and rejected all of them
 *   by a decided check, the empty list is a decision: `[]` (`√x = -1`),
 *   except when a candidate came from a root template that the host added
 *   (`stats.userRule`). When
 *   a rejection was not decided (the residual of the root of
 *   `√(x + a) = -x` cannot be proved zero for a free `a`), `Solve` stays
 *   unevaluated.
 * - A rejection that holds over the real numbers only is not a decision for
 *   an unknown whose type is not declared real (no domain): `sin(x) = 2`
 *   and `e^x = -1` have no real root, but they have complex roots
 *   (`stats.complexRootRemoved`, see `findUnivariateRoots()`), and
 *   `cos(sin(x)) = 0` has complex roots where `sin(x) = ±π/2`. `Solve`
 *   stays unevaluated. For an unknown declared `real`, or with `realDomain`
 *   (the caller solves over `RealNumbers`), the answer is `[]`.
 * - A contradiction that a random number gives (`x + c = x + 3`, with a
 *   constant `c` whose value is a draw) is not a decision
 *   (`isDecisiveCheck()`).
 * - When no strategy of the root finder applied, the empty list is not a
 *   proof: the equation can have roots that the solver cannot find
 *   (`a·x⁵ + x + 1 = 0`, `sin(x) = x³ + eˣ`). `Solve` stays unevaluated.
 *
 * The identity test is limited to equations whose two sides are both
 * polynomial in `x`: there `expand()` only distributes and collects terms,
 * so a residual free of `x` is free of `x` for every value of `x`. The sides
 * are tested, not their difference, because the difference already cancels
 * equal terms: `1/x = 1/x` has the residual `0`, but it is not defined at
 * `x = 0`. Such an equation, and a cancellation such as
 * `(x² − 1)/(x − 1) = x + 1` (not defined at `x = 1`), stay unevaluated.
 *
 * The single free parameter of an identity cannot express a restriction of
 * the unknown, so `Solve` also stays unevaluated when one applies: a side
 * condition (`conditioned`), an assumption about the unknown
 * (`assume(x > 0)`), or a declared type narrower than `number`
 * (`x: integer`).
 *
 * `expr.solve()`, `expr.explain('solve')` and the alternatives of an `Or`
 * (`rootsOfAlternatives()`) use the same answer: `undefined` there gives `null` (or an
 * explanation with no answer), not an empty list.
 */
export function emptyRootsAnswer(
  ce: ComputeEngine,
  equation: Expression,
  x: string,
  stats: {
    candidates: boolean;
    undecided: boolean;
    userRule?: boolean;
    complexRootRemoved?: boolean;
  },
  conditioned: boolean,
  realDomain = false
): Expression | undefined {
  // A chain `a = b = c` holds when each pair of adjacent sides is equal: it
  // is an identity when every pair is one, and a contradiction when one
  // pair is a contradiction.
  const sides = isFunction(equation, 'Equal') ? [...equation.ops] : [equation];
  if (sides.every((side) => polynomialDegree(side, x) >= 0)) {
    const residuals =
      sides.length === 1
        ? [sides[0]]
        : sides.slice(1).map((side, i) => sides[i].sub(side));
    const constants = residuals.map((residual) => expand(residual));
    if (
      constants.some(
        (constant) =>
          !constant.has(x) &&
          isDecisiveCheck(constant) &&
          constant.isEqual(0) === false
      )
    )
      return ce.function('List', []);
    if (constants.every((constant) => !constant.has(x))) {
      if (constants.every((constant) => constant.isSame(0))) {
        if (conditioned || isRestrictedUnknown(ce, x)) return undefined;
        return ce.function('List', arbitraryConstants(ce, equation, 1));
      }
      return undefined;
    }
  }
  // The proofs below show that there is no real root.
  const realUnknown = realDomain || unknownType(ce, x).matches('real');
  if (stats.complexRootRemoved && !realUnknown) return undefined;
  // A candidate of a root template that the host added to `ce.solveRules`
  // (`stats.userRule`) that the check rejected does not show that there is
  // no root: the template can be wrong.
  if (stats.candidates && !stats.undecided && !stats.userRule)
    return ce.function('List', []);
  // A trig function of a periodic argument (`cos(sin(x)) = 0`): the equation
  // is periodic, and a scan of one period with an interval proof can show
  // that it has no real root (`periodicRootsComplete()`). Here `|sin(x)| ≤ 1`,
  // and `cos(u) = 0` needs `|u| ≥ π/2`.
  if (
    realUnknown &&
    equationHasNestedPeriodicHead(equation, x) &&
    !equationHasNonInvertibleHead(equation, x) &&
    periodicRootsComplete(ce, equation, x, [])
  )
    return ce.function('List', []);
  return undefined;
}

/**
 * The roots that several equations in the one unknown `x` have in common.
 *
 * The candidates are the roots of one equation of the list (the source). A
 * candidate is kept when every other equation, with `x` replaced by the
 * candidate, evaluates to `True`, and it is rejected when one of them
 * evaluates to `False`.
 *
 * A polynomial equation is tried first, because the root finder gives all of
 * its roots. Its kept roots are a decision: the answer `[]` states that there
 * is no common root.
 *
 * For another equation, the root finder can give only the principal roots
 * (`sin(x) = 0` gives `[0, π]`), and a common root can be outside that list:
 * `[sin(2x) = 0, cos(x) = -1]` has the root `π`, which is not a principal
 * root of `sin(2x) = 0`. Thus each equation that is not a polynomial is a
 * source, and the answer is the union of their kept roots. The answer then
 * does not depend on the order of the equations. When this union is empty,
 * the answer is `'undecided'`, because a common root can be outside all the
 * principal root lists. The answer is also `'undecided'` when each source
 * that gives candidates gives only a part of its roots: the unknown is in a
 * function that the root finder cannot invert and that is not periodic, or
 * a factor of a product gave no root (`solveByZeroProduct()`).
 *
 * An equation whose root list is empty, or has a symbol that is not in the
 * equations (the parameter of a root family), gives no candidates.
 *
 * Returns `undefined` when no equation gives candidates; the caller then
 * uses the system solver. Returns `'undecided'` when an equation evaluates
 * to neither `True` nor `False` for a candidate: the caller stays inert,
 * because a list without that candidate could be wrong.
 *
 * `conditioned` is `true` when the caller filters the roots with a side
 * condition (`x > 0`). The filter cannot remove the members of a family of
 * roots that the condition excludes (`2πt` holds 0 and the negative roots),
 * thus a list of families is then `'undecided'`.
 */
function commonRoots(
  ce: ComputeEngine,
  equations: ReadonlyArray<Expression>,
  x: string,
  conditioned: boolean
): Expression[] | 'undecided' | undefined {
  const symbols = new Set(equations.flatMap((eq) => eq.unknowns));
  const isPolynomial = (eq: Expression) =>
    isFunction(eq, 'Equal') &&
    polynomialDegree(eq.op1, x) >= 0 &&
    polynomialDegree(eq.op2, x) >= 0;
  // The sources whose candidates are only a part of their roots (see
  // `complete` below).
  const partialSources = new Set<Expression>();
  // The kept roots of `source`, `undefined` when it gives no candidates, or
  // `'undecided'`.
  const keptRoots = (
    source: Expression
  ): Expression[] | 'undecided' | undefined => {
    const stats = { candidates: false, undecided: false };
    const found = findUnivariateRoots(source, x, 0, undefined, stats);
    const candidates = filterRootsByAssumptions(ce, found, x);
    // An assumption on the unknown that is not decided at a root.
    if (candidates === undefined) return 'undecided';
    if (partialRootListReason(source, x, found, stats) !== undefined)
      partialSources.add(source);
    if (
      candidates.length === 0 ||
      !candidates.every((root) =>
        root.unknowns.every((u) => u !== x && symbols.has(u))
      )
    )
      return undefined;

    const others = equations.filter((eq) => eq !== source);
    const kept: Expression[] = [];
    for (const root of candidates) {
      let keep = true;
      for (const eq of others) {
        const value = sym(eq.subs({ [x]: root }).evaluate());
        if (value === 'False') {
          keep = false;
          break;
        }
        if (value !== 'True') return 'undecided';
      }
      if (keep) kept.push(root);
    }
    return kept;
  };

  for (const source of equations.filter((eq) => isPolynomial(eq))) {
    const kept = keptRoots(source);
    if (kept !== undefined) return kept;
  }

  // Equations with a trig function of the unknown: the common roots are
  // families of roots (`periodicCommonRoots()`). A non-empty list holds only
  // families, which a side condition cannot filter.
  if (
    equations.some((eq) => {
      const terms = trigTerms(classifyPredicate(eq).predBody, x);
      return terms === undefined || terms.length > 0;
    })
  ) {
    const families = periodicCommonRoots(ce, equations, x);
    if (conditioned && Array.isArray(families) && families.length > 0)
      return 'undecided';
    return families;
  }

  // A common root is a root of each equation, thus the candidates of one
  // source that gives all its roots (its principal roots, for a periodic
  // equation) hold all the common roots. A source whose candidates are only
  // a part of its roots (`partialSources`) cannot show that: when no other
  // source gives all its roots, the answer is `'undecided'`.
  let hasCandidates = false;
  let complete = false;
  const union: Expression[] = [];
  for (const source of equations.filter((eq) => !isPolynomial(eq))) {
    const kept = keptRoots(source);
    if (kept === undefined) continue;
    if (kept === 'undecided') return 'undecided';
    hasCandidates = true;
    if (!partialSources.has(source)) complete = true;
    for (const root of kept)
      if (!union.some((r) => r.isSame(root))) union.push(root);
  }
  if (!hasCandidates) return undefined;
  if (!complete) return 'undecided';
  return union.length > 0 ? union : 'undecided';
}

/**
 * Evaluate a (canonical) `Solve` expression.
 *
 * Routing:
 * - no domain specs → existing symbolic path (`.solve()`), unchanged;
 * - some (but not all) specs carry a domain → inert (a free unknown has no
 *   univariate/enumeration path);
 * - exactly one domain spec → the univariate domain pipeline below;
 * - several domain specs → the multi-variable enumeration pipeline (Phase 2).
 *
 * When there is no answer, the result is the `Solve` with its equation in
 * canonical form, and never `undefined`. `canonicalSolve()` keeps the
 * equation as written, because `Solve` holds its operands, so an unevaluated
 * `Solve` from a parse kept the parse forms `InvisibleOperator` and
 * `Delimiter` in its MathJSON (CE-150). The canonical form of an equation is
 * still an equation (`x − x = 0` keeps its `Equal`: only evaluation collapses
 * it to a boolean), and the equation is canonicalized here in any case
 * before it is solved. The handler returns this `Solve` also when the
 * equation was already canonical: a host that wraps the handler to try its
 * own method when the solver has no answer then reads one shape, the result
 * whose operator is `Solve` (GitHub issue #486). A deferred pipeline stage
 * (an equation that holds the topic `_`) is returned as written, since `_`
 * is bound only when the stage is applied. A `Solve` with no operands gets
 * its `missing` error operands from `canonicalSolve()`.
 */
export function evaluateSolve(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  // The solver builds its roots by name (`Divide(3, 2)` for `2x = 3`). In a
  // scope where a user definition shadows a library name (a user function
  // `Divide`), it runs where each shadowed name that the operands do not
  // name reads the library definition again (`withLibraryBindings()`, as
  // `expr.solve()` does). A name of the operands, also in an operand held
  // raw (`Simplify(Divide(x, 2))`), keeps the user binding. An equation that
  // holds the topic `_` reads names that its operands do not show (those of
  // the value of `_`), so it is solved in the current scope.
  if (ops[0] === undefined || ops[0].has('_'))
    return evaluateSolveInScope(ce, ops);
  return withLibraryBindings(ce, ops, [], () => evaluateSolveInScope(ce, ops));
}

/** `evaluateSolve()` in the current scope. */
function evaluateSolveInScope(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  // The solver does not read the values of the unknowns.
  const specs =
    ops[0] === undefined ? undefined : parseSolveSpecs(ops.slice(1));
  const result = withArbitraryIndexes(
    ce,
    ops,
    () => evaluateSolveOperands(ce, ops),
    { unknowns: specs && solveUnknownNames(ops[0], specs) }
  );
  if (result !== undefined) return result;
  const eq = ops[0];
  if (eq === undefined) return canonicalSolve(ce, ops);
  if (eq.has('_')) return ce._fn('Solve', ops);
  return ce._fn('Solve', [eq.canonical, ...ops.slice(1)]);
}

function evaluateSolveOperands(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  // A set of an equation and a domain, `{x^2 = 4, x ∈ 1..5}`, has the operands of
  // a set-builder, whose scope would hide the unknown: a set of equations is
  // read as a tuple.
  const eq =
    isFunction(ops[0], 'Set') && isLibraryOperator(ops[0], 'Set')
      ? ce.function('Tuple', ops[0].ops, { form: 'raw' })
      : ops[0];
  if (eq === undefined) return undefined;
  // An equation that holds a residue class is not solved: the solver works
  // in the numbers, and its check of a root reads the zero class
  // `ResidueClass(0, n)` as not 0, so it would report no solution.
  if (holdsKindValue(eq.canonical)) return undefined;

  // The held equation is non-canonical (`Solve` is lazy). Canonicalize it: an
  // `Equal`/predicate that still contains the free unknown stays symbolic (it
  // is *evaluation*, not canonicalization, that would collapse it), and the
  // downstream solver requires a canonical input.
  //
  // A transformer head (`Solve(Simplify(eq), x)`, e.g. from the pipeline
  // `eq |> Simplify |> Solve`) is then reduced so the solver sees the
  // transformed expression — the solver finds no roots in an expression
  // whose operator is `Simplify`. Full evaluation would be unsound here
  // (relational collapse, unknown-value substitution) — see
  // `reduceTransformerHead`.
  const specs = parseSolveSpecs(ops.slice(1));
  if (specs === undefined) return undefined; // invalid spec → stay inert

  // A nested transformer can fold a value-bound unknown. Hide its
  // assignment during reduction, including in a spliced equation.
  const reduced = reduceWithUnknownsShielded(ce, eq, specs);
  if (reduced === undefined) return undefined;

  // The reduction inlines the body of each called user function, and a
  // free symbol of the body with the name of an unknown is the unknown
  // (`docs/SCOPING-MODEL.md`, "The variable of a formula"): with
  // `g := a ↦ a·x²`, `Solve(g(2) = 8, x)` is `[2, −2]`. A call that the
  // reduction does not inline is opaque, and the solver would take it for a
  // constant: when its body can read an unknown, the `Solve` stays
  // unevaluated. The unknowns are those of the specs and those of the
  // `Element` items of a bundled first operand (`Solve(\{g(k) = 1, k ∈
  // 1..3\})`). The reduced equation is tested, so a call in the held operand
  // of a transformer (`Simplify(h(1))`) has been read by the transformer.
  const read = namesReadByCalledFunctions(reduced);
  for (const name of solveUnknownNames(eq, specs))
    if (read.has(name)) return undefined;

  const unset = uninitializedReadError(reduced, specs, read);
  if (unset !== undefined) return unset;

  // The reduction inlines the calls of user functions: in a scope with a
  // user function `Divide := (u, v) ↦ 1000`, `y + Divide(y, 2) = 1003` is
  // `y + 1000 = 1003`. The names that keep their user binding
  // (`evaluateSolve()`) are those of the operands as written, and the
  // solver builds its roots by name (`Divide(3, 1)`): it built calls of the
  // user `Divide`, its check rejected each root, and the answer `[]` stated
  // that there is no solution. The reduced equation is solved where each
  // shadowed library name that it and the specs do not name reads the
  // library definition again. An equation that holds the topic `_` is
  // solved in the current scope, as in `evaluateSolve()`.
  if (reduced.has('_')) return solveReducedOperands(ce, ops, reduced, specs);
  return withLibraryBindings(ce, [reduced, ...ops.slice(1)], [], () =>
    solveReducedOperands(ce, ops, reduced, specs)
  );
}

/**
 * The value of `Solve(ops)` for the reduced equation `reduced`
 * (`evaluateSolveOperands()`), with the specs `parsedSpecs` of the operands, or
 * `undefined` when there is no answer.
 */
function solveReducedOperands(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  reduced: Expression,
  parsedSpecs: SolveSpec[]
): Expression | undefined {
  let ceq = reduced;
  let specs = parsedSpecs;

  // The canonical form of the held operand can contain an error, for example
  // a `Map` whose operands have the wrong types. Such an operand is not an
  // equation, and the solver finds no root in it: an empty root list would
  // state that there is no solution. Return the operand with its error.
  // A set that was read as a tuple (`evaluateSolveOperands()`) is a set again.
  if (!ceq.isValid)
    return ce._fn('Solve', [
      isFunction(ops[0], 'Set') && isFunction(ceq, 'Tuple')
        ? ce._fn('Set', ceq.ops)
        : ceq,
      ...ops.slice(1),
    ]);

  // The first operand can be a collection only when it is written as a
  // `List`, `Set` or `Tuple` of equations, or as an `And` of equations. A
  // collection of other form is not an equation: a `Range`, a `Linspace`, a
  // `Map`, an `Interval` or a symbol that holds a range. The solver finds no
  // root in such a collection, and an empty root list would state that there
  // is no solution. Report an `incompatible-type` error on the operand. A
  // string is also a collection, but it is a literal value and not a
  // computed collection: `Solve` of a string stays unevaluated.
  if (
    !isFunction(ceq, 'List') &&
    !isFunction(ceq, 'Set') &&
    !isFunction(ceq, 'Tuple') &&
    !isFunction(ceq, 'And') &&
    ceq.isCollection &&
    !ceq.type.matches('string')
  )
    return ce._fn('Solve', [
      ce.typeError(
        { kind: 'union', types: ['boolean', 'number'] },
        ceq.type,
        ceq
      ),
      ...ops.slice(1),
    ]);

  // A function is not solved, with a domain or with none: `Solve(x ↦ 2x = 4,
  // x ∈ 1..5)` stays unevaluated, as `Solve(x ↦ 2x = 4, x)` does.
  if (holdsNonEquation(ceq, solveUnknownNames(ceq, specs))) return undefined;

  // Shared (multi-unknown) side-condition predicates lifted out of a constraint
  // set (e.g. `a < b` in `Solve(\{a+b=5, a<b\}, \{a,b\})`). Single-unknown side
  // conditions merge into their spec's `condition` slot instead; these are the
  // ones that constrain several unknowns at once and so filter whole tuples.
  const sideConditions: Expression[] = [];

  // A collection-shaped (or `And`) first argument may bundle the equations/
  // predicates together with `Element(symbol, collection)` domain constraints
  // (e.g. `Solve(\{eq, a ∈ 1..9, b ∈ 0..9\}, \{a, b\})`). Lift the `Element`
  // items out onto the arg-position specs (spec order defines the result-tuple
  // order), and keep the remaining items as the equation/system to solve.
  //
  // This runs before the arity-1 `_`-inference below so the lifted domains can
  // supply the specs when there is no variable list — `implicitSolveUnknown` cannot
  // pick a single unknown out of a multi-unknown constraint set. A bare `_`
  // pipeline placeholder is a plain symbol (never a collection head), so this
  // guard never intercepts it and the `_` handling stays intact.
  //
  // Each plain expression item is first changed to an equation, because the
  // items can be rebuilt below as an `And`, which accepts only boolean items.
  ceq = plainItemsAsEquations(ce, ceq);
  if (
    isFunction(ceq, 'Set') ||
    isFunction(ceq, 'List') ||
    isFunction(ceq, 'Tuple') ||
    isFunction(ceq, 'And')
  ) {
    // A `List` is rewritten only when it bundles domain constraints or, for a
    // single unknown, holds a single item or a side-condition predicate; an
    // ordinary `List` equation system (and `[x + y = 5]` in two unknowns,
    // whose answer is a parametric tuple) must reach the existing
    // `.solve(names)` path unchanged.
    // A list of one equation is that equation (`Solve([x^2 = 4], x)` is
    // `[-2, 2]`), and `[x^2 = 4, x > 0]` filters the roots as the `Set` and
    // `And` spellings do: the system solver found no root for either and
    // answered `[]`.
    const wasList = isFunction(ceq, 'List');
    const hadArgSpecs = specs.length > 0;

    const lifted: SolveSpec[] = [];
    const remaining: Expression[] = [];
    for (const item of ceq.ops ?? []) {
      // An `Element(symbol, collection[, condition])` item is a lifted domain
      // constraint. Validate it with the same posture as `parseSolveSpecs`:
      // op1 a symbol, op2 a collection, an optional non-`Nothing` 3rd operand
      // a per-candidate condition.
      if (isFunction(item, 'Element')) {
        const u = sym(item.op1);
        const domain = item.op2;
        if (u !== undefined && domain !== undefined && domain.isCollection) {
          const condition =
            item.nops >= 3 && sym(item.op3) !== 'Nothing'
              ? item.op3
              : undefined;
          lifted.push({ unknown: u, domain, condition });
          continue;
        }
      }
      remaining.push(item);
    }

    // A `List` with a domain spec in argument position is rewritten too: the
    // domain solvers accept one equation or predicate, not a `List`, so its
    // equations become an `And` that is tested for each candidate.
    if (
      lifted.length > 0 ||
      !wasList ||
      specs.some((s) => s.domain !== undefined) ||
      (specs.length === 1 &&
        (remaining.length === 1 ||
          remaining.some((item) => isSideConditionPredicate(item))))
    ) {
      if (lifted.length > 0) {
        if (!hadArgSpecs) {
          // No variable list: the lifted `Element`s ARE the specs, in
          // first-argument order.
          specs = lifted;
        } else {
          // Merge each lifted domain into its arg-position spec by unknown
          // name, preserving arg-position order.
          for (const lift of lifted) {
            const target = specs.find((s) => s.unknown === lift.unknown);
            // A lifted domain for an unknown NOT in the explicit variable list
            // would silently change the result-tuple arity → stay inert.
            if (target === undefined) return undefined;
            if (target.domain === undefined) {
              target.domain = lift.domain;
              if (lift.condition !== undefined)
                target.condition = lift.condition;
            } else {
              // The spec already fixes a domain for this unknown: rather than
              // replace it, And-merge the lifted membership (and its optional
              // condition) into the spec's `condition` slot. `conditionValue`
              // evaluates the condition per candidate, so both the arg-position
              // domain and the lifted membership must hold (their intersection).
              const parts: Expression[] = [
                ce.function('Element', [ce.symbol(lift.unknown), lift.domain!]),
              ];
              if (lift.condition !== undefined) parts.push(lift.condition);
              const liftConstraint =
                parts.length === 1 ? parts[0] : ce.function('And', parts);
              target.condition =
                target.condition !== undefined
                  ? ce.function('And', [target.condition, liftConstraint])
                  : liftConstraint;
            }
          }
        }
      }

      // Partition the remaining items into equations and side-condition
      // predicates (inequalities/disequalities/boolean predicates that are not
      // `Equal`). A side condition whose free variables are all spec unknowns
      // restricts the solution set rather than defining it: a single-unknown
      // predicate And-merges into that spec's `condition`; a multi-unknown one
      // (e.g. `a < b`) joins the shared post-filter applied to candidate
      // tuples. A predicate mentioning a non-spec symbol stays an equation
      // (there is nothing to filter it against) — the solver then decides it.
      //
      // Classify first WITHOUT merging: when no equation remains, the
      // predicates are not filters of anything — they ARE what is being solved
      // (`Solve(\{x ≡ 2 mod 5, x ∈ 1..20\}, x)`), so they all stay in the
      // equation slot and `classifyPredicate` routes them to the
      // predicate-enumeration path.
      const specNames = new Set(specs.map((s) => s.unknown));
      let equations: Expression[] = [];
      const sideCandidates: Expression[] = [];
      for (const item of remaining) {
        // A predicate that holds an arbitrary constant (`x ≠ Z(1)`) has a
        // name that is not a spec unknown, as a predicate with a free symbol.
        if (
          isSideConditionPredicate(item) &&
          item.unknowns.every((u) => specNames.has(u)) &&
          !hasArbitraryConstant(item)
        )
          sideCandidates.push(item);
        else equations.push(item);
      }

      if (equations.length === 0) {
        equations = [...remaining];
      } else {
        for (const item of sideCandidates) {
          const free = item.unknowns;
          if (free.length === 1) {
            const target = specs.find((s) => s.unknown === free[0]);
            if (target !== undefined) {
              target.condition =
                target.condition !== undefined
                  ? ce.function('And', [target.condition, item])
                  : item;
              continue;
            }
          }
          // Multi-unknown (or constant) predicate: a shared post-filter.
          sideConditions.push(item);
        }
      }

      // The equations (side conditions removed) are what the solver sees.
      // Nothing at all left (a constraint-only set) → inert.
      if (equations.length === 0) return undefined;
      if (equations.length === 1) {
        ceq = equations[0];
      } else if (specs.some((s) => s.domain !== undefined)) {
        // Several equations with domains present: a conjunction tested per
        // candidate tuple (`classifyPredicate` routes a boolean `And` to the
        // predicate-enumeration path).
        ceq = ce.function('And', equations);
      } else {
        // A pure system with no domains anywhere, spelled as `Set`/`Tuple`/
        // `And`: rebuild as a `List` so it takes the existing multi-equation
        // `.solve(names)` path (fixing the Set-of-equations inertness).
        ceq = ce.function('List', equations);
      }
    }
  }

  // A deferred stage can still contain the topic placeholder. Resolve
  // it before inferring an unknown from the reduced equation.
  if (specs.length === 0) {
    if (ceq.has('_')) {
      const resolved = ceq.evaluate();
      if (resolved.has('_')) return undefined; // still unresolved → inert
      const equation = reduceSolveEquation(resolved.canonical);
      if (equation === undefined) return undefined;
      ceq = equation;
    }
    const unknown = implicitSolveUnknown(ceq);
    if (unknown === undefined) return undefined;
    specs = [{ unknown }];
  }

  // The `_` placeholder resolved above can give a new `List` of equations.
  ceq = plainItemsAsEquations(ce, ceq);

  // Written coefficients stay shielded. Inlined functions and host calls
  // can introduce other bindings and binders that mention an unknown.
  const unknownNames = specs.map((spec) => spec.unknown);
  const read = readValuesAndCalls(ceq, unknownNames);
  if (read === null) return undefined;
  ceq = renameBindersOfUnknowns(read, unknownNames);

  // Indexing into a computed list hides the unknown the same way: project
  // `At(List(…), k)` structurally so the solver can see through `roots[1]`.
  ceq = reduceStructuralIndex(ceq);

  // The solver reads the degree of an equation from its literals.
  ceq = foldZeroProducts(
    withConstantExponents(ceq, unknownNames),
    unknownNames
  );

  const { result, error } = recordUninitializedReads(
    (candidate) => admitsCandidate(ce, specs, sideConditions, candidate),
    () => solveForSpecs(ce, ceq, specs, sideConditions)
  );
  return error ?? result;
}

/**
 * Whether a candidate can be a solution for the specs: no domain, condition,
 * side condition, assumption or declared type excludes the values that
 * `candidate` gives to the unknowns. A candidate for another variable (the new
 * variable of a substitution) is admitted.
 */
function admitsCandidate(
  ce: ComputeEngine,
  specs: ReadonlyArray<SolveSpec>,
  sideConditions: ReadonlyArray<Expression>,
  candidate: Candidate
): boolean {
  for (const { unknown, domain, condition } of specs) {
    const value = candidate[unknown]?.evaluate();
    if (value === undefined) continue;
    if (domain === undefined) {
      const stats = { undecided: false };
      const kept = filterRootsByType(ce, unknown, [value], undefined, stats);
      if (kept.length === 0 && !stats.undecided) return false;
    } else if (domainMembership(domain, value) === false) return false;
    if (condition && conditionValue(condition, unknown, value) === false)
      return false;
    if (filterRootsByAssumptions(ce, [value], unknown)?.length === 0)
      return false;
  }
  return passesSideConditions(sideConditions, candidate);
}

/**
 * The value of a `Solve` of the equation `ceq` for the unknowns of `specs`,
 * once the domains and the conditions written in its first operand are in
 * `specs` and `sideConditions`, or `undefined` when there is no answer.
 */
function solveForSpecs(
  ce: ComputeEngine,
  ceq: Expression,
  specs: SolveSpec[],
  sideConditions: Expression[]
): Expression | undefined {
  const domainSpecs = specs.filter((s) => s.domain !== undefined);

  // No domains: existing behavior.
  if (domainSpecs.length === 0) {
    const names = specs.map((s) => s.unknown);
    // A list of inequalities with no `Equal` has a region as its solution
    // set. A list of points cannot show a region: for a bounded region, the
    // list of its vertices is not the solution set. Thus `Solve` stays
    // unevaluated. When the list also has an `Equal`, the inequalities filter
    // the solutions of the equations, and that answer is a list of points.
    if (
      isFunction(ceq, 'List') &&
      !ceq.ops.some((item) => isFunction(item, 'Equal')) &&
      ceq.ops.some((item) => INEQUALITY_OPERATORS.includes(item.operator))
    )
      return undefined;
    // A condition that draws would be tested with another random number at each
    // root.
    if (
      !areDecisiveChecks(
        [...specs.map((s) => s.condition), ...sideConditions],
        names
      )
    )
      return undefined;
    // A single (string) unknown always yields the univariate root list
    // (`Expression[]`), never the system-solve `Record` shapes.
    if (names.length === 1) {
      // A univariate inequality (`Solve(x^2 < 4, x)`) has no root list.
      // `ceq.solve()` returns `[]`, which would serialize as "no solutions" —
      // misleading, since the request is simply unsupported. Stay inert
      // instead so the caller sees the unevaluated `Solve(...)`.
      if (INEQUALITY_OPERATORS.includes(ceq.operator ?? '')) return undefined;
      const conditioned =
        specs[0].condition !== undefined || sideConditions.length > 0;
      let roots: ReadonlyArray<Expression> | null;
      // Several equations in one unknown: the roots common to all of them.
      // A chain of equalities `a = b = c` is the list of the equalities of
      // its adjacent operands, `[a = b, b = c]`.
      const common =
        isFunction(ceq, 'List') &&
        ceq.nops >= 2 &&
        ceq.ops.every((item) => isFunction(item, 'Equal'))
          ? commonRoots(ce, ceq.ops, names[0], conditioned)
          : isFunction(ceq, 'Equal') && ceq.nops > 2
            ? commonRoots(
                ce,
                ceq.ops
                  .slice(1)
                  .map((rhs, i) => ce.function('Equal', [ceq.ops[i], rhs])),
                names[0],
                conditioned
              )
            : undefined;
      // An unknown whose type is not real is solved over the complex
      // numbers (`emptyRootsAnswer()`).
      const complexUnknown = !unknownType(ce, names[0]).matches('real');
      // Several equations, a chain or alternatives (`e^x = 2 ∨ x = 1`) are
      // solved by strategies that give the real roots only of an
      // exponential or of a trig function of a periodic argument: there is
      // no answer over the complex numbers.
      const singleEquation = isFunction(ceq, 'Equal')
        ? ceq.nops === 2
        : ceq.type.matches('number');
      if (
        complexUnknown &&
        !singleEquation &&
        (hasExponentialOf(ceq, names[0]) ||
          hasNestedPeriodicHead(ceq, names[0]))
      )
        return undefined;
      if (common === 'undecided') return undefined;
      if (common !== undefined) {
        roots = common;
      } else if (
        complexUnknown &&
        (isFunction(ceq, 'Equal') || ceq.type.matches('number')) &&
        hasExponentialOf(ceq, names[0])
      ) {
        // The unknown is in an exponent: the root templates give only the
        // real roots, `ln 2` for `e^x = 2`, and the answer is the families
        // of complex roots (`exponentialRootFamilies()`), `ln 2 + 2πik`. A
        // side condition cannot remove the members of a family.
        const result = exponentialRootFamilies(
          ce,
          ceq,
          names[0],
          (factor, stats) =>
            findUnivariateRoots(factor, names[0], 0, undefined, stats)
        );
        if (result === undefined) return undefined;
        if (result.periodic && conditioned) return undefined;
        roots = result.roots;
      } else if (isFunction(ceq, 'Equal') || ceq.type.matches('number')) {
        // An equation (or a bare expression read as `= 0`): the same two
        // steps as `ceq.solve()`, with the candidate statistics kept. An
        // empty root list is a decision only in some cases, see
        // `emptyRootsAnswer()`.
        const stats = {
          candidates: false,
          undecided: false,
          userRule: false,
          complexRootRemoved: false,
        };
        const found = findUnivariateRoots(ceq, names[0], 0, undefined, stats);
        // A polynomial root with a parameter can be real for some values of
        // the parameter only (`x² + a·x + b = 0`). For an unknown declared
        // `real`, the root finder removed such a root without a decision:
        // the roots are those of `x ∈ RealNumbers`, each with its condition
        // (`guardedRealPolynomialRoots()`). The list holds every root, and
        // the conditions below apply to it.
        const realRoots = stats.undecided
          ? guardedRealPolynomialRoots(
              ce,
              ceq,
              names[0],
              specs[0].condition,
              sideConditions.length > 0
            )
          : undefined;
        // An assumption on the unknown that is not decided at a root gives
        // no answer (`filterRootsByAssumptions()`).
        if (realRoots !== undefined) {
          const kept = filterRootsByAssumptions(ce, realRoots, names[0]);
          if (kept === undefined) return undefined;
          roots = kept;
        } else {
          // A list that is only a part of the roots is not an answer
          // (`partialRootListReason()`): the unknown is in a function that
          // the root finder cannot invert and that is not periodic
          // (`(x - 1)·BesselJ(0, x) = 0` gives only `1`), or a factor of a
          // product gave no root.
          if (partialRootListReason(ceq, names[0], found, stats) !== undefined)
            return undefined;
          // Over the complex numbers, a list from which a strategy removed a
          // root that is not real is only a part of the roots:
          // `(sin(x) - 2)(sin(x) - 1/2) = 0` has the roots of `sin(x) = 2`. So
          // has a trig function of a periodic argument: `sin(sin(x)) = 0`
          // holds where `sin(x) = kπ`, which has complex roots for `k ≠ 0`,
          // and the root finder gives only the real ones.
          if (
            complexUnknown &&
            (stats.complexRootRemoved ||
              equationHasNestedPeriodicHead(ceq, names[0]))
          )
            return undefined;
          // The principal roots of a periodic equation become its families of
          // roots, with a fresh integer parameter (`periodicRootFamilies()`).
          // A side condition cannot remove the members of a family that it
          // excludes (`x > 0` for `πt`): there is then no answer. The
          // assumptions on the unknown apply to the families, not to the
          // principal roots: `x > 0` removes the principal root `0` of
          // `cos(x) = 1`, but not its family `2πt`, which is not decided
          // (`filterRootsByAssumptions()`), thus there is no answer.
          let candidates = found;
          if (found.length > 0) {
            const families = periodicRootFamilies(
              ce,
              ceq,
              names[0],
              found,
              stats.userRule
            );
            if (families === undefined) return undefined;
            if (families.periodic && conditioned) return undefined;
            candidates = families.roots;
          }
          const kept = filterRootsByAssumptions(ce, candidates, names[0]);
          if (kept === undefined) return undefined;
          if (kept.length === 0)
            return emptyRootsAnswer(ce, ceq, names[0], stats, conditioned);
          roots = kept;
        }
      } else if (
        isFunction(ceq, 'Or') &&
        ceq.ops.some((alt) => {
          const terms = trigTerms(classifyPredicate(alt).predBody, names[0]);
          return terms === undefined || terms.length > 0;
        })
      ) {
        // Alternatives with a trig function of the unknown: the union of
        // the families of roots of each alternative. A side condition
        // cannot remove the members of a family.
        if (conditioned) return undefined;
        const union = alternativeRootFamilies(ce, ceq, names[0]);
        if (union === undefined) return undefined;
        roots = union;
      } else {
        // For a `List` of equations, `ceq.solve()` uses the system solver,
        // which can return a record (`{x: 1}` for `[x = 1, 2x = 2]`) or an
        // array of records also for one unknown. Read the value of the
        // unknown from each record. A record without the unknown leaves the
        // unknown free, which a root list cannot show: stay inert.
        const sol = ceq.solve(names[0]);
        if (sol === null) roots = null;
        else {
          const values = valuesOfUnknown(sol, names[0]);
          if (values === undefined) return undefined;
          roots = values;
        }
      }
      // `null`: the solver does not handle this input, which does not prove
      // that there is no solution.
      if (roots === null) return undefined;
      // Apply any spec condition (a single-unknown side condition merged onto
      // the spec) and shared side conditions: drop a root on a definite
      // `False`, and give a root that is not decided with its condition. An
      // empty result AFTER filtering is a decision — roots were found and all
      // excluded — not an inert solve.
      if (!conditioned) return ce.function('List', [...roots]);
      const kept: Expression[] = [];
      for (const root of roots) {
        const conditions = undecidedConditions(specs, sideConditions, [root]);
        if (conditions === undefined) continue;
        const solution = solutionUnderConditions(ce, root, conditions);
        if (solution !== null) kept.push(solution);
      }
      return ce.function('List', kept);
    }
    // Phase 3: a single integer equation in several unknowns that are ALL
    // declared integer-typed has a symbolic diophantine solution — parametric
    // (fresh ℤ parameters) since the domains are unbounded. A plain untyped
    // unknown must NOT dispatch here (that is a real-domain solve): the type
    // check gates it. `undefined` (not a recognized form) keeps the existing
    // inert behavior below.
    if (
      names.length >= 2 &&
      isFunction(ceq, 'Equal') &&
      names.every((nm) => unknownType(ce, nm).matches('integer')) &&
      // A condition/side-condition would have to filter the (possibly
      // parametric, unbounded) diophantine family, which substitution cannot
      // do — defer to the records path below, which filters concrete tuples.
      specs.every((s) => s.condition === undefined) &&
      sideConditions.length === 0
    ) {
      const dio = tryDiophantineSolve(ce, ceq, names, undefined);
      if (dio !== undefined) return ce.function('List', dio);
    }

    // Multi-symbol (no domains): the system solver returns `Record` shapes —
    // one record (linear, possibly parametric) or an array of records (e.g. a
    // polynomial system with several solutions). Shape them as a `List` of
    // `Tuple`s in variable order, the same contract as the multi-domain
    // enumeration path below. `null` stays inert: the solver conflates "no
    // solution" with "cannot solve", so an empty list (a *decision*) would
    // overclaim.
    const sol = ceq.solve(names);
    if (Array.isArray(sol) && sol.every((s) => isExpression(s)))
      return ce.function('List', sol as Expression[]);
    const records = Array.isArray(sol)
      ? (sol as Array<Record<string, Expression>>)
      : sol !== null && typeof sol === 'object'
        ? [sol as Record<string, Expression>]
        : null;
    if (records === null) return undefined;
    const tuples: Expression[] = [];
    for (const rec of records) {
      // An underdetermined system's record omits its free variables
      // (`{x: 5 − y}` for `x + y = 5`): a missing name IS the free variable,
      // so the parametric tuple is `(5 − y, y)`.
      const values = names.map((nm) => rec[nm] ?? ce.symbol(nm));
      // Drop a tuple when a spec condition or shared side condition reduces to
      // a definite `False`. A parametric tuple that is not decided is given
      // with its condition: `If(1 < 5 - y, (5 - y, y))`.
      const conditions = undecidedConditions(specs, sideConditions, values);
      if (conditions === undefined) continue;
      const solution = solutionUnderConditions(
        ce,
        ce.tuple(...values),
        conditions
      );
      if (solution !== null) tuples.push(solution);
    }
    return ce.function('List', tuples);
  }

  // With domains present, EVERY spec must carry one. A bare-symbol spec mixed
  // in (e.g. `Solve(eq, x, Element(y, D))`) leaves `x` unconstrained — there is
  // no univariate or enumeration path for a free unknown — so stay inert.
  if (domainSpecs.length !== specs.length) return undefined;

  // Exactly one domain spec → Phase 1 univariate pipeline.
  if (specs.length === 1) {
    const result = solveOverDomain(ce, ceq, specs[0], sideConditions);
    if (result === undefined) return undefined; // undecidable → stay inert
    return ce.function('List', result);
  }

  // Several domain specs → Phase 2 multi-variable enumeration.
  const tuples = solveOverMultipleDomains(ce, ceq, specs, sideConditions);
  if (tuples === undefined) return undefined; // undecidable → stay inert
  return ce.function('List', tuples);
}

/** The lazy operators that evaluate each operand. */
const READS_ALL_OPERANDS = new Set([
  'Add',
  'Multiply',
  'Equal',
  ...INEQUALITY_OPERATORS,
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'List',
  'Set',
]);

/** Whether `def` is the definition of a variable that a `let` declares and
 * that has no value yet. */
function isUninitialized(def: Expression['valueDefinition']): boolean {
  return def?._requiresInitialization === true && def.storedValue === undefined;
}

/**
 * The `read-before-initialization` error that the equation `reduced`, or the
 * domain of one of `specs`, gives whatever the values of the unknowns, when it
 * reads a variable that a `let` declares without a value; `undefined` when
 * there is none. `calledNames` are the names that the bodies of the functions
 * called in `reduced` read.
 *
 * A linear system is solved with no candidate, so `recordUninitializedReads()`
 * alone does not find its reads.
 *
 * The parts that do not hold an unknown are evaluated, because an occurrence
 * is not always a read: `if k > 3 { a } else { k }` does not read `a` when `k`
 * is 1. For the same reason, an operator that can leave an operand
 * unevaluated (`If`, `Or`, `Sum`) and that holds an unknown is not examined:
 * its reads depend on the candidate. So do those of several equations over a
 * domain, which are a conjunction that each element tests. Without a domain,
 * they are a system, and each equation is examined.
 */
function uninitializedReadError(
  reduced: Expression,
  specs: ReadonlyArray<SolveSpec>,
  calledNames: ReadonlySet<string>
): Expression | undefined {
  const unknowns = solveUnknownNames(reduced, specs);
  // With no unknown, the `Solve` stays unevaluated.
  if (unknowns.size === 0) return undefined;
  const isUnknown = (e: Expression) => isSymbol(e) && unknowns.has(e.symbol);

  const roots: Expression[] = [];
  for (const { domain } of specs) if (domain) roots.push(domain);
  const items =
    isFunction(reduced) &&
    ['List', 'Set', 'Tuple', 'And'].includes(reduced.operator)
      ? reduced.ops
      : undefined;
  for (const item of items ?? [])
    if (isFunction(item, 'Element')) roots.push(item.op2);
  if (items === undefined) roots.push(reduced);
  else if (roots.length === 0) roots.push(...items);
  // An effect must not run one more time. An equation with an effect is not
  // solved, so only a domain can have one here.
  if (roots.some((root) => hasDefinedEffect(root))) return undefined;

  // The evaluation below is needed only when such a variable occurs, or when
  // a called function, whose body has a scope of its own, can read one.
  const visited = new Set<Expression>();
  const occursIn = (expr: Expression): boolean => {
    if (visited.has(expr) || isUnknown(expr)) return false;
    visited.add(expr);
    if (isUninitialized(expr.valueDefinition)) return true;
    return isFunction(expr) && expr.ops.some(occursIn);
  };
  if (calledNames.size === 0 && !roots.some(occursIn)) return undefined;

  const names = [...unknowns];
  visited.clear();
  const readError = (expr: Expression): Expression | undefined => {
    if (visited.has(expr) || isUnknown(expr)) return undefined;
    visited.add(expr);
    if (!expr.has(names) || isUninitialized(expr.valueDefinition))
      return uninitializedReadIn(expr.evaluate());
    if (!isFunction(expr)) return undefined;
    if (expr.operatorDefinition?.lazy && !READS_ALL_OPERANDS.has(expr.operator))
      return undefined;
    return firstReadError(expr.ops);
  };
  const firstReadError = (
    exprs: ReadonlyArray<Expression>
  ): Expression | undefined => {
    for (const expr of exprs) {
      const error = readError(expr);
      if (error !== undefined) return error;
    }
    return undefined;
  };
  return firstReadError(roots);
}

/**
 * Reduce the transformer heads in a held `Solve` equation while shielding the
 * value-bound unknowns.
 *
 * A nested transformer (`Simplify`/`Expand`/…) resolves and folds the
 * value-bound symbols in its operand — including an unknown that also carries a
 * global value, which erases the very variable being solved for (`x := 5` makes
 * `Solve(Simplify(x - 2) = 0, x)` reduce to `Solve(1 = 0, x)` → `[]`).
 *
 * Hide those assignments during reduction, leaving declared types
 * available for the subsequent root search.
 */
function reduceWithUnknownsShielded(
  ce: ComputeEngine,
  eq: Expression,
  specs: ReadonlyArray<SolveSpec>
): Expression | undefined {
  const names = solveUnknownNames(eq, specs);
  // The index of a binder with the name of an unknown is renamed first
  // (`renameBindersOfUnknowns()`): `k + Σ_{k=1}^{3} k = 10` is solved as
  // `k + Σ_{k_1=1}^{3} k_1 = 10`, whose root is `4`.
  const renamed = renameBindersOfUnknowns(eq.canonical, [...names]);
  return withValueShield(ce, names, () => reduceSolveEquation(renamed, names));
}

/**
 * The names of the unknowns of a `Solve`: those of `specs`, and those of the
 * `Element` items of a bundled first operand.
 */
export function solveUnknownNames(
  eq: Expression,
  specs: ReadonlyArray<SolveSpec>
): Set<string> {
  const names = new Set(specs.map((spec) => spec.unknown));

  // §D: an arity-1 bundled solve carries its unknowns inside a collection-shaped
  // first argument as `Element(symbol, …)` items — visible on the canonical
  // equation here, but not yet lifted into `specs` (that happens later, AFTER
  // the reduction of `reduceWithUnknownsShielded()`). Discover them now so a
  // value-bound bundled unknown is shielded too. Without this,
  // `Solve(\{Simplify(9 - w²) = 8, w ∈ -3..3\})` with `w := 9` reduced
  // `Simplify(9 - w²)` to `-72` before learning `w` was the solve target, and
  // returned `[]`.
  const canonEq = eq.canonical;
  if (
    isFunction(canonEq, 'Set') ||
    isFunction(canonEq, 'List') ||
    isFunction(canonEq, 'Tuple') ||
    isFunction(canonEq, 'And')
  ) {
    for (const item of canonEq.ops ?? []) {
      if (isFunction(item, 'Element')) {
        const u = sym(item.op1);
        if (u !== undefined) names.add(u);
      }
    }
  }
  return names;
}

function isExpression(x: unknown): x is Expression {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as any).operator === 'string'
  );
}

/** Convert canonical `Solve` spec operands into `SolveSpec`s. */
function parseSolveSpecs(
  specOps: ReadonlyArray<Expression>
): SolveSpec[] | undefined {
  const out: SolveSpec[] = [];
  for (const spec of specOps) {
    const s = sym(spec);
    if (s !== undefined) {
      out.push({ unknown: s });
      continue;
    }
    if (isFunction(spec, 'Element')) {
      const u = sym(spec.op1);
      if (u === undefined) return undefined;
      const domain = spec.op2;
      // A domain we can neither filter nor enumerate (e.g. a type name like
      // `integer`, or an unbound symbol) is not a usable spec.
      if (domain === undefined || !domain.isCollection) return undefined;
      const condition =
        spec.nops >= 3 && sym(spec.op3) !== 'Nothing' ? spec.op3 : undefined;
      out.push({ unknown: u, domain, condition });
      continue;
    }
    return undefined;
  }
  return out;
}

/**
 * Solve `eq` for a single unknown constrained to `spec.domain`.
 *
 * Returns an array of solution VALUES (ascending domain order for the
 * enumeration path), or `undefined` when the problem cannot be decided (over
 * budget, or a non-enumerable domain with no symbolic solution). An empty
 * array is a *decision*: no solutions.
 */
export function solveOverDomain(
  ce: ComputeEngine,
  ceq: Expression,
  spec: SolveSpec,
  sideConditions: ReadonlyArray<Expression> = []
): Expression[] | undefined {
  const { unknown, domain, condition } = spec;
  if (domain === undefined) return undefined;

  // The values that satisfy the constraints `constraints` on the unknown, the
  // side conditions and the assumptions on the unknown. A value at which a
  // constraint or a side condition is not decided is given with that condition.
  // An assumption that is not decided at a value that the conditions do not
  // remove gives no answer (`filterRootsByAssumptions()`).
  const constrained = (
    values: ReadonlyArray<Expression>,
    constraints: SolveSpec
  ): Expression[] | undefined => {
    const candidates: { root: Expression; conditions: Expression[] }[] = [];
    let steps = 0;
    for (const root of values) {
      if ((++steps & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
      const conditions = undecidedConditions([constraints], sideConditions, [
        root,
      ]);
      if (conditions !== undefined) candidates.push({ root, conditions });
    }
    const roots = candidates.map(({ root }) => root);
    const assumed = filterRootsByAssumptions(ce, roots, unknown);
    if (assumed === undefined) return undefined;
    const kept = new Set(assumed);
    return candidates.flatMap(({ root, conditions }) =>
      kept.has(root)
        ? (solutionUnderConditions(ce, root, conditions) ?? [])
        : []
    );
  };

  // `ceq` is the canonical equation/predicate. Classify it: an `Equal` (or a
  // bare numeric expression, read as `= 0`) is an equation and gets a
  // symbolic-first attempt; a boolean-valued expression (`Congruent`,
  // `Divides`, `Less`, `And`, …) goes straight to enumeration.
  const { predBody, isEquation } = classifyPredicate(ceq);

  // Each element or root would be tested with another random number. A domain
  // with no element has no solution in any case.
  if (
    !isEmptyDomain(domain) &&
    !areDecisiveChecks(
      [predBody, domain, condition, ...sideConditions],
      [unknown]
    )
  )
    return undefined;

  // The element type of the domain refines the scratch unknown's type (an
  // integer `Range` → `integer`), so `filterRootsByType` discards non-integer
  // roots before any membership test.
  // The `missing` arm of the element type (a domain `[1, -1, Missing]` is
  // `list<integer | missing>`) is removed: `Missing` is not a value of the
  // unknown, and a declared type may not name `missing`
  // (`declaredTypeNamesMissing()`), so the scratch declaration threw. A
  // domain whose elements are all absent gives `never`, read as `number`.
  const elemType = collectionElementType(domain.type.type);
  const presentType =
    elemType === undefined ? undefined : stripMissingFromType(elemType);
  const refinedType: Type =
    presentType === undefined || presentType === 'never'
      ? 'number'
      : presentType;

  // The evaluation of a predicate with a float compares numbers within the
  // tolerance of the engine: `2 = 2.0000000000001` is `True`. Over a
  // discrete domain (integer or rational elements, or a finite count), an
  // element that is not a root can then satisfy the equation, and a root
  // can be a value that is not an element:
  // - `Solve(x = 2.0000000000001, x ∈ ℤ)` has the root `2.0000000000001`,
  //   which is not an integer, but the equation is `True` at `x = 2`;
  // - `Solve(x = 2.5, x ∈ List(2.5, 2.50000000001))`: the equation is `True`
  //   at each element, not only at the root `2.5`;
  // - `Solve(x = 2.0000000000001, x ∈ Range(0, 10, 0.5))` has the root
  //   `2.0000000000001`, which is not an element: the answer is `[2]`.
  // Thus the symbolic roots are not used. A domain whose count is within the
  // budget of the interpreter is enumerated, and each element is checked by
  // the evaluation. Another domain gives no answer: `Solve(x = 2.5, x ∈ ℤ)`,
  // `Solve(x² = -4.0000000001, x ∈ ℤ)` and
  // `Solve(x = 2.0000000000001, x ∈ Range(0, 100000))` stay unevaluated.
  // The integers near a root are not a test: the tolerance applies to the
  // values of the two sides, not to the value of the unknown. The root of
  // `10^{-12}·x = 5·10^{-13}` (with floats) is `0.5`, and the equation is
  // `True` at each integer from `-99` to `100`.
  // Over a domain of real or complex numbers (`Interval`, `RealNumbers`),
  // the roots are the values of the list, and the values within the
  // tolerance of a root are not listed: over `Interval(-10, 10)` the answer
  // is `[2.0000000000001]`, and a root that the domain removes is not a
  // solution.
  const inexact = hasInexactLiteral(ceq);
  const discreteInexact =
    inexact &&
    (isSubtype(refinedType, 'rational') || isFiniteCount(domain.count));
  if (discreteInexact) {
    const count = smallCount(domain);
    if (
      count === undefined ||
      !Number.isFinite(count) ||
      count > MAX_SOLVE_ENUMERATION_INTERPRETED
    )
      return undefined;
  }

  // 1. Symbolic solve (equations only), then membership filter. A predicate
  // with a float over a discrete domain is enumerated (see above).
  if (isEquation && !discreteInexact) {
    const complexDomain = sym(domain) === 'ComplexNumbers';
    // Over the complex numbers, the unknown in an exponent gives families of
    // roots (`exponentialRootFamilies()`), as with no domain.
    if (complexDomain && hasExponentialOf(ceq, unknown)) {
      const result = exponentialRootFamilies(
        ce,
        ceq,
        unknown,
        (factor, factorStats) =>
          symbolicRoots(ce, factor, unknown, refinedType, factorStats)
      );
      if (result === undefined) return undefined;
      if (
        result.periodic &&
        (condition !== undefined || sideConditions.length > 0)
      )
        return undefined;
      return constrained(result.roots, spec);
    }
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
      complexRootRemoved: false,
    };
    const roots = symbolicRoots(ce, ceq, unknown, refinedType, stats);
    // Over the complex numbers, a root that a strategy removed because it
    // is not real is a root (`(sin(x) - 2)(sin(x) - 1/2) = 0`): the list is
    // only a part of the roots.
    if (complexDomain && stats.complexRootRemoved) return undefined;

    // Phase 2.2: the symbolic trig rules return principal values only. Over a
    // bounded domain, expand each principal root `x₀` into its full `x₀ + k·T`
    // family (and recover the scaled-argument roots the rules miss entirely).
    // `expandPeriodicRoots` returns `undefined` when the equation has no trig
    // function of the unknown, or the domain is unbounded — then the principal
    // roots are used as-is, or (over ℝ or ℂ) they give the families of roots
    // below. It returns `null` when it cannot show that a list
    // holds all the roots in the domain: then the symbolic roots are not
    // used. A list it returns holds all the roots in the domain, thus an
    // empty list is a decision (no solutions).
    // When a factor of a product gave no root and is not shown to have no
    // root (`stats.partial`), the roots can be only a part of the roots
    // (`(x - 2)(x + e^x) = 0` gives only `2`). They are used only when the
    // numeric scan shows that the list is complete: a list from
    // `expandPeriodicRoots()` is checked by the scan, but with `undefined`
    // there was no check.
    // With `stats.partial`, the scan of `expandPeriodicRoots()` can reject
    // the list, but it accepts it only under strict conditions (see `strict`
    // in `rootListIsComplete()`).
    // A candidate root that a check removed without a decision
    // (`stats.undecided`) can be a root: the list is then used the same way
    // as a list that is only a part of the roots.
    const partial = stats.partial || stats.undecided;
    const checked = expandPeriodicRoots(
      ce,
      ceq,
      predBody,
      unknown,
      domain,
      roots,
      stats.userRule && roots.length > 0,
      partial
    );
    // When the families of the whole product cannot be shown to be complete
    // (`sin(x)·sin(a·x) = 0` with `a = 2000000001/2000000000` has the period
    // `4000000000π`, and its principal roots give only a part of its roots
    // in `[0, 10]`), each factor gives its own roots in the domain
    // (`productRootsByFactor()`).
    const expanded =
      checked === null
        ? productRootsByFactor(ce, predBody, unknown, domain)
        : partial && checked === undefined
          ? null
          : checked;
    let finalRoots = expanded === null ? [] : (expanded ?? roots);

    // Over the real or the complex numbers, the principal roots of a
    // periodic equation become its families of roots, with a fresh integer
    // parameter (`periodicRootFamilies()`). A condition cannot remove the
    // members of a family that it excludes: there is then no answer.
    if (
      expanded === undefined &&
      finalRoots.length > 0 &&
      isPrincipalValueDomain(domain)
    ) {
      const families = periodicRootFamilies(
        ce,
        ceq,
        unknown,
        finalRoots,
        stats.userRule,
        (factor, factorStats) =>
          symbolicRoots(ce, factor, unknown, refinedType, factorStats)
      );
      if (families === undefined) return undefined;
      if (
        families.periodic &&
        (condition !== undefined || sideConditions.length > 0)
      )
        return undefined;
      finalRoots = families.roots;
    }

    if (finalRoots.length > 0 || Array.isArray(expanded)) {
      // At least one root, or a list that is known to hold all the roots:
      // return the domain-filtered list and do NOT enumerate. A root whose
      // membership is not decided is given with its condition.
      // Assumptions and the explicit domain restrict conjunctively: also drop
      // roots ruled out by an in-scope bound assumption on the unknown (e.g.
      // `assume(n > 3)` alongside `n ∈ -10..10`).
      return constrained(finalRoots, spec);
    }

    // The type-refined solve found no roots in the domain's element type. For
    // an UNBOUNDED domain (enumeration impossible) a *polynomial* equation is
    // still decidable: its complete real root set is finite, so if none of
    // those roots lies in the domain the answer is a decision `[]`, not inert.
    // This resolves e.g. `Solve(2x=3, x, ℤ)` and `Solve(x²=2, x, ℤ)` → `[]`.
    // Restricted to polynomials so a solver that returns a *partial* root set
    // (transcendental equations) never over-claims "no solutions".
    // A count that is not a safe integer (a `bigint`) is too large to
    // enumerate: `smallCount()` reads it as unknown, so it is unbounded here.
    // An integer-valued float exponent is a degree here, as it is for the
    // root finder (`withExactIntegerExponents()`): `x^{2.0} = -4` is a
    // polynomial equation.
    const domainCount = smallCount(domain);
    const unbounded =
      domainCount === undefined || !Number.isFinite(domainCount);
    if (
      unbounded &&
      getPolynomialCoefficients(
        withExactIntegerExponents(predBody, unknown) ?? predBody,
        unknown
      )
    ) {
      const realRoots = symbolicRoots(ce, ceq, unknown, 'number');
      if (realRoots.length > 0) {
        const inDomain = polynomialRootsInDomain(
          ce,
          domain,
          unknown,
          realRoots,
          condition,
          sideConditions.length > 0
        );
        if (inDomain === undefined) return undefined;
        // The membership is decided, or it is in the condition of the root.
        return constrained(inDomain, { unknown, condition });
      }
    }

    // Over the real or the complex numbers, the solve above is the solve of
    // an unknown declared with the element type of the domain (`real` for
    // `RealNumbers`). An empty list from it is then an answer when it is an
    // answer for such an unknown without a domain (`emptyRootsAnswer()`):
    // `Solve(x^{2.5} = -4, x, RealNumbers)` gives `[]`, as `x^{2.5} = -4`
    // does for an unknown declared `real`. The identity case (a fresh
    // parameter) is not used here: it does not express the domain.
    if (
      unbounded &&
      roots.length === 0 &&
      isPrincipalValueDomain(domain) &&
      partialRootListReason(ceq, unknown, roots, stats) === undefined
    ) {
      const answer = emptyRootsAnswer(
        ce,
        ceq,
        unknown,
        stats,
        true,
        sym(domain) !== 'ComplexNumbers'
      );
      if (isFunction(answer, 'List') && answer.nops === 0) return [];
    }
  }

  // 2. Enumeration fallback. A chain `a = b = c` that cannot be enumerated
  // (an `Interval`, or a domain over budget) is solved by one of its links
  // (`chainRootsByLink()`).
  const count = smallCount(domain);
  if (count === undefined || !Number.isFinite(count))
    return chainRootsByLink(ce, ceq, spec, sideConditions);

  // Compile the predicate as a lambda `unknown ↦ predBody`. Only a genuine
  // compilation (`success`) enables the larger budget and the float sieve; the
  // interpreter fallback (`success: false`) uses the exact path directly.
  // A chain is not compiled (`isUncompiledChain()`). A predicate with a float
  // is not compiled: the float sieve can remove an element that the
  // evaluation accepts within the tolerance. The residual of
  // `x² = 4.0000000001` at `x = 2` is `-1e-10` for the evaluation, which is
  // within the tolerance `1e-10`, but `-1.00000008e-10` for the compiled
  // function, which is not. `x² ≤ 3.9999999999999` is `True` at `x = ±2` for
  // the evaluation, but not for the compiled function. Thus a predicate with
  // a float has the budget of the interpreter: over a `Range` of more than
  // 10,000 elements, it gives no answer.
  const fnLit = ce.function('Function', [predBody, ce.symbol(unknown)]);
  const compiled =
    isUncompiledChain(ceq) || inexact
      ? undefined
      : implicitCompile(ce, fnLit, 'solve-enumeration');
  const useCompiled =
    compiled !== undefined &&
    compiled.success === true &&
    (compiled as any).calling === 'lambda' &&
    typeof (compiled as any).run === 'function';
  const run = useCompiled
    ? ((compiled as any).run as (x: number) => unknown)
    : undefined;

  const budget = useCompiled
    ? MAX_SOLVE_ENUMERATION_COMPILED
    : MAX_SOLVE_ENUMERATION_INTERPRETED;
  // Over budget: stay inert, or solve a chain by one of its links.
  if (count > budget) return chainRootsByLink(ce, ceq, spec, sideConditions);

  const tol = ce.tolerance;

  const results: Expression[] = [];
  let steps = 0;
  for (const item of domain.each()) {
    if ((++steps & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);

    // Compiled (float) sieve: a fast, inexact pre-filter.
    if (run) {
      const r = run(item.re);
      const sievePass = isEquation
        ? typeof r === 'number' && Math.abs(r) <= tol
        : r === true;
      if (!sievePass) continue;
    }

    // Exact confirmation: every sieve-passing candidate (and every candidate at
    // all, on the interpreted path) is re-checked by exact engine evaluation —
    // floats lie for large integers (`2^53`).
    const confirmed = confirmExact(predBody, isEquation, { [unknown]: item });
    if (confirmed === undefined) return undefined;
    if (!confirmed) continue;

    results.push(item);
  }
  // Apply the optional condition (3rd `Element` operand), the side conditions
  // and any in-scope bound assumptions on the unknown conjunctively. This is a
  // post-pass over the (small) result set, NOT a per-candidate cost in the hot
  // enumeration loop: `filterRootsByAssumptions` no-ops when nothing constrains
  // the unknown, so the sweep above is unaffected. (Enumeration candidates are
  // concrete domain members, so an assumption like `n > 3` is usually already
  // implied by the domain — but not always, e.g. `n > 3` with `n ∈ 1..10`.)
  return constrained(results, { unknown, condition });
}

/**
 * Solve a chain of equalities `a = b = c = …` (an `Equal` with 3 or more
 * operands) over the domain of `spec` when the domain cannot be enumerated.
 *
 * A solution of the chain is a root of each of its links `a = b`, `b = c`,
 * …. Thus its solutions are the roots of one link at which the whole chain
 * is `True`. The link is solved over the same domain, with the same
 * condition and side conditions, by `solveOverDomain()`: a list from it
 * holds all the roots of that link in the domain, thus the filtered list
 * holds all the roots of the chain. `Solve(x² = 4 = x + 2, x ∈ [-10, 10])`
 * gives `[2]`: the roots of `x² = 4` are `-2` and `2`, and at `-2` the
 * chain is `4 = 4 = 0`, which is `False`.
 *
 * Each root is checked with the whole chain, not with each other link: the
 * evaluation of a chain compares its first numeric side with each later
 * side, with the tolerance of the engine. Two adjacent links can each be
 * `True` while the chain is `False`: with the tolerance `1e-10`,
 * `2 = 2.00000000008` and `2.00000000008 = 2.00000000016` are `True`, but
 * `2 = 2.00000000008 = 2.00000000016` is `False`. A chain with a float
 * gives no answer here (see below), but the check with the whole chain
 * stays the same check as the enumeration of a `Range` does.
 *
 * The links are tried in order, and the first link that gives an answer is
 * used. A link gives no answer when:
 * - `solveOverDomain()` gives no answer for it: the link has no unknown, it
 *   is an identity (`x = x`), or it has infinitely many roots (`x = |x|`).
 *   `Solve(x = |x| = 2, x ∈ [-10, 10])` gives `[2]` from the link `|x| = 2`;
 * - the value of a root has a symbol that is not a free symbol of the link
 *   (the condition of a root can name a symbol of the domain). Such a
 *   symbol is a parameter that the solver made for a family of roots (`πt`
 *   for `sin(x) = 0`), and its name is chosen from the link only. It can
 *   thus have the name of a symbol of another link: for
 *   `sin(x) = 0 = x − πt`, the root `πt` makes the last link `0 = 0`, but
 *   the `t` of the user is not an integer;
 * - the chain is neither `True` nor `False` at a root (a value that
 *   evaluation cannot decide, or a parameter of the user, such as `a` in
 *   `x² = 4 = x + a`): a list without that root could be wrong.
 *
 * A chain with a number literal that is not exact (a float such as
 * `2.0000000000001`) gives no answer. The evaluation of the chain then
 * accepts values within the tolerance of the engine that are not exact
 * roots of a link, and the roots of a link do not show these values:
 * `Solve(x = 2.0000000000001 = 2, x ∈ ℤ)` would give `[]`, because the root
 * `2.0000000000001` of the first link is not an integer, but the chain is
 * `True` at `x = 2`. The enumeration of a small `Range` checks each element
 * with the chain, and gives `[2]`.
 *
 * Returns `undefined` (no answer) when `ceq` is not a chain, when it has a
 * number literal that is not exact, or when no link gives an answer.
 */
function chainRootsByLink(
  ce: ComputeEngine,
  ceq: Expression,
  spec: SolveSpec,
  sideConditions: ReadonlyArray<Expression>
): Expression[] | undefined {
  if (!isFunction(ceq, 'Equal') || ceq.nops <= 2) return undefined;
  if (hasInexactLiteral(ceq)) return undefined;
  const links = ceq.ops
    .slice(1)
    .map((rhs, i) => ce.function('Equal', [ceq.ops[i], rhs]));
  for (const link of links) {
    const kept = rootsCheckedByChain(ce, link, ceq, spec, sideConditions);
    if (kept !== undefined) return kept;
  }
  return undefined;
}

/**
 * The roots of the link `link` of the chain `chain` over the domain of
 * `spec` at which the whole chain is `True`. Returns `undefined` when the
 * link gives no answer (`chainRootsByLink()` lists the cases).
 */
function rootsCheckedByChain(
  ce: ComputeEngine,
  link: Expression,
  chain: Expression,
  spec: SolveSpec,
  sideConditions: ReadonlyArray<Expression>
): Expression[] | undefined {
  const roots = solveOverDomain(ce, link, spec, sideConditions);
  if (roots === undefined) return undefined;
  const linkSymbols = new Set(link.unknowns);
  const kept: Expression[] = [];
  for (const root of roots) {
    const rootValue = restrictionParts(root)?.value ?? root;
    if (rootValue.unknowns.some((s) => !linkSymbols.has(s))) return undefined;
    const value = sym(chain.subs({ [spec.unknown]: rootValue }).evaluate());
    if (value === 'True') kept.push(root);
    else if (value !== 'False') return undefined;
  }
  return kept;
}

/**
 * Return `true` when `ceq` is a chain of equalities `a = b = c = …` (an
 * `Equal` with 3 or more operands). The enumeration does not compile such a
 * chain for its float sieve. The compiled chain compares its sides with
 * `===`, but the interpreter compares them with the tolerance of the
 * engine: `2 = 2 = 2.0000000000001` is `True` for the interpreter and
 * `false` for the compiled code. The sieve would then remove a solution
 * (`Solve(x = 2 = 2.0000000000001, x ∈ -10..10)` gave `[]`). Each
 * candidate is checked by the interpreter instead, with the budget of the
 * interpreter.
 */
function isUncompiledChain(ceq: Expression): boolean {
  return isFunction(ceq, 'Equal') && ceq.nops > 2;
}

/**
 * Classify a canonical equation/predicate for enumeration:
 * - an `Equal` (or a bare numeric expression read as `= 0`) is an *equation*
 *   whose residual body (`lhs - rhs`) is tested against zero;
 * - a boolean-valued expression (`Congruent`, `Divides`, `Less`, `And`, …) is a
 *   *predicate* tested against `True`.
 */
function classifyPredicate(ceq: Expression): {
  predBody: Expression;
  isEquation: boolean;
} {
  // A chain `a = b = c` has no single residual: `a - b` drops the link
  // `b = c`. It is a predicate, tested against `True` at each candidate of
  // an enumerable domain. Over a domain that cannot be enumerated, the
  // roots of one link are checked with the whole chain
  // (`chainRootsByLink()`): `Solve(x² = 4 = x + 2, x ∈ [-10, 10])` is
  // `[2]`.
  if (isFunction(ceq, 'Equal') && ceq.nops > 2)
    return { predBody: ceq, isEquation: false };
  if (isFunction(ceq, 'Equal'))
    return { predBody: ceq.op1.sub(ceq.op2), isEquation: true };
  // A `broadcastable<boolean>` expression is a predicate as well
  // (`isBooleanOrBroadcastableBooleanType`), not a residual to test against 0.
  if (isBooleanOrBroadcastableBooleanType(ceq.type.type))
    return { predBody: ceq, isEquation: false };
  return { predBody: ceq, isEquation: true };
}

/**
 * Solve `ceq` for several unknowns, each constrained to a finite enumerable
 * domain, by sweeping the cartesian product of the domains.
 *
 * There is no symbolic path for a single equation in several unknowns (the
 * system solver needs several equations), so this is enumeration-only, per
 * design. Returns an array of `Tuple` VALUES in spec order, iterated in
 * lexicographic domain order (first spec outermost); or `undefined` when the
 * problem cannot be decided (a non-finite domain, or a product over budget).
 * An empty array is a *decision*: no solutions.
 */
export function solveOverMultipleDomains(
  ce: ComputeEngine,
  ceq: Expression,
  specs: SolveSpec[],
  sideConditions: ReadonlyArray<Expression> = []
): Expression[] | undefined {
  const { predBody, isEquation } = classifyPredicate(ceq);
  const unknowns = specs.map((s) => s.unknown);

  // The elements of a domain need no membership test.
  const constraints = specs.map(({ unknown, condition }) => ({
    unknown,
    condition,
  }));

  // Each tuple would be tested with another random number. A domain with no
  // element has no solution in any case.
  if (
    !specs.some((s) => s.domain !== undefined && isEmptyDomain(s.domain)) &&
    !areDecisiveChecks(
      [
        predBody,
        ...specs.flatMap((s) => [s.domain, s.condition]),
        ...sideConditions,
      ],
      unknowns
    )
  )
    return undefined;

  // Phase 3: symbolic diophantine dispatch. Before the enumeration budget check,
  // when the equation is an integer equation and every domain is integer-valued
  // (a bounded `Range` or the `Integers` set — not a half-bounded `Range` or a
  // real `Interval`) and carries no extra condition, try a closed-form integer
  // solve. It decides cases enumeration cannot reach (unbounded or over-budget
  // integer systems), returning concrete tuples over a bounded box, a parametric
  // family over ℤ, or an empty `List` for a proven-unsolvable equation. A return
  // of `undefined` (not a recognized diophantine form, or an instantiation over
  // the materialization cap) falls through to enumeration unchanged.
  if (
    isEquation &&
    sideConditions.length === 0 &&
    specs.every(
      (s) =>
        s.domain !== undefined &&
        s.condition === undefined &&
        isIntegerDomain(ce, s.domain)
    )
  ) {
    // The symbolic path bypasses the deadline-checked enumeration loop, so honor
    // the engine deadline here too — an already-elapsed deadline must abort.
    checkDeadline(ce._deadlineFrame);
    const dio = tryDiophantineSolve(
      ce,
      ceq,
      unknowns,
      specs.map((s) => s.domain)
    );
    if (dio !== undefined) return dio;
  }

  // Every domain must be finite; the PRODUCT of the counts bounds the sweep.
  // Accumulate and bail early once the product exceeds the largest budget, so an
  // over-budget request never materializes or sweeps anything.
  let product = 1;
  for (const s of specs) {
    if (s.domain === undefined) return undefined;
    const c = smallCount(s.domain);
    if (c === undefined || !Number.isFinite(c)) return undefined;
    product *= c;
    if (product > MAX_SOLVE_ENUMERATION_COMPILED) return undefined;
  }
  // A zero-count factor (e.g. an empty `Range`) makes the product empty: a
  // decided "no solutions", not an error.
  if (product === 0) return [];

  // Compile the predicate as a multi-parameter lambda `(u₁, u₂, …) ↦ predBody`.
  // The compiled `run` is positional (`calling === 'lambda'`), its arguments in
  // spec order. Only a genuine compilation enables the larger budget and the
  // float sieve; the interpreter fallback uses the exact path directly.
  // A chain is not compiled (`isUncompiledChain()`), and a predicate with a
  // float is not compiled: the float sieve can remove a candidate that the
  // evaluation accepts within the tolerance (see `solveOverDomain()`).
  const fnLit = ce.function('Function', [
    predBody,
    ...unknowns.map((u) => ce.symbol(u)),
  ]);
  const compiled =
    isUncompiledChain(ceq) || hasInexactLiteral(ceq)
      ? undefined
      : implicitCompile(ce, fnLit, 'solve-enumeration');
  const useCompiled =
    compiled !== undefined &&
    compiled.success === true &&
    (compiled as any).calling === 'lambda' &&
    typeof (compiled as any).run === 'function';
  const run = useCompiled
    ? ((compiled as any).run as (...xs: number[]) => unknown)
    : undefined;

  const budget = useCompiled
    ? MAX_SOLVE_ENUMERATION_COMPILED
    : MAX_SOLVE_ENUMERATION_INTERPRETED;
  if (product > budget) return undefined; // over the interpreted budget

  // Materialize each domain's elements up front, then index the cartesian
  // product with a plain odometer. This is bounded and safe: each domain's
  // count individually divides the product (≤ budget), so the total stored is
  // ≤ n · budget. Materializing also sidesteps the cost/subtlety of restarting
  // a lazy `Range` iterator once per outer step.
  const elems: Expression[][] = specs.map((s) => [...s.domain!.each()]);
  const lens = elems.map((e) => e.length);
  const n = specs.length;

  const tol = ce.tolerance;
  const results: Expression[] = [];
  const idx = new Array<number>(n).fill(0);
  let steps = 0;

  // Odometer over the cartesian product. The LAST index advances fastest, so
  // the FIRST spec is the outermost (slowest) loop → lexicographic domain order
  // with the first spec varying slowest.
  for (;;) {
    if ((++steps & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);

    const tuple = idx.map((k, d) => elems[d][k]);

    // Compiled (float) sieve: a fast, inexact pre-filter over the whole tuple.
    let sievePass = true;
    if (run) {
      const r = run(...tuple.map((v) => v.re));
      sievePass = isEquation
        ? typeof r === 'number' && Math.abs(r) <= tol
        : r === true;
    }

    if (sievePass) {
      const subs: Record<string, Expression> = {};
      for (let d = 0; d < n; d++) subs[unknowns[d]] = tuple[d];

      // Exact confirmation of the whole tuple — floats lie for large integers.
      const confirmed = confirmExact(predBody, isEquation, subs);
      if (confirmed === undefined) return undefined;
      if (confirmed) {
        // The per-spec conditions (3rd `Element` operand) and the shared side
        // conditions apply to the whole tuple: drop it on a definite `False`,
        // and give it with each condition that is not decided.
        const conditions = undecidedConditions(
          constraints,
          sideConditions,
          tuple
        );
        const solution =
          conditions &&
          solutionUnderConditions(ce, ce.tuple(...tuple), conditions);
        if (solution) results.push(solution);
      }
    }

    // Advance the odometer (last position fastest); stop when it rolls over.
    let d = n - 1;
    for (; d >= 0; d--) {
      if (++idx[d] < lens[d]) break;
      idx[d] = 0;
    }
    if (d < 0) break;
  }

  return results;
}

//
// Phase 2.2 — root-family expansion for periodic equations over a bounded
// domain.
//
// The symbolic solver's trig rules (`UNIVARIATE_ROOTS`) return *principal*
// values only — `sin(x) = 1/2` yields `[π/6, 5π/6]`, one period's worth — and
// they do not fire at all on a scaled argument like `sin(2x)`. When the domain
// is bounded, we can turn a principal root `x₀` into the full family
// `x₀ + k·T` (T = the equation's period) that lands in the domain, and recover
// the scaled-argument roots via a linearizing substitution.
//
// Conservative by construction: we expand ONLY when the unknown appears solely
// inside trig functions of a *linear* argument (`a·x + b`, `a` a nonzero real),
// and every family member is confirmed by exact substitution before it is kept,
// so an imperfect period can never introduce a wrong answer.
//

// Trig heads and their base period (as a multiple of a half turn, which is π
// in radians): sin/cos and their reciprocals repeat every full turn (2π);
// tan/cot every half turn (π). The haversine `(1 - cos x)/2` repeats every
// full turn, as cos does.
const TRIG_2PI = new Set(['Sin', 'Cos', 'Sec', 'Csc', 'Haversine']);
const TRIG_PI = new Set(['Tan', 'Cot']);

// Heads that the root finder (`findUnivariateRoots()` in `solve.ts`) can
// invert when the unknown is in their operands: arithmetic, powers and
// radicals, exponentials and logarithms, the hyperbolic functions (which are
// made of exponentials), the inverse trig functions (which are monotonic on
// their domain) and `Abs`. A function of the unknown with another head
// (`BesselJ`, `Sinc`, `Gamma`, `Floor`, …) can have roots that the root
// finder does not give, and it can oscillate faster than the samples of the
// scan of `rootListIsComplete()`. The trig heads above are not in this set:
// the scan checks the roots of an equation with trig functions.
const INVERTIBLE_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Square',
  'Sqrt',
  'Root',
  'Exp',
  'Ln',
  'Log',
  'Lb',
  'Lg',
  'Abs',
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
  'Arcsin',
  'Arccos',
  'Arctan',
  'Arccot',
  'Arcsec',
  'Arccsc',
  'Arsinh',
  'Arcosh',
  'Artanh',
  'Arcoth',
  'Arsech',
  'Arcsch',
  // An inert display wrapper (`161_b` is `BaseForm(b² + 6b + 1, b)`): the
  // root finder removes it before it solves the equation.
  'BaseForm',
]);

/**
 * Return `true` when `unknown` is in an operand of a function that the root
 * finder cannot invert: a head that is not a trig head (`TRIG_2PI`,
 * `TRIG_PI`) and not in `INVERTIBLE_HEADS`, or a power whose base and
 * exponent both hold the unknown (`x^x`). For such an equation, the list of
 * the root finder can be a part of the roots, and no numeric scan can show
 * that it is complete.
 *
 * A trig function whose argument is not linear in the unknown
 * (`sin(x^2)`, `sin(e^x)`, `cos(2^x)`, `sin(1/x)`) is such a function too:
 * the equation is not periodic in the unknown, its roots do not form a
 * finite number of families, and the root finder gives only some of them
 * (`sin(x^2) = 0` has the roots `±√(kπ)` for each integer `k ≥ 0`).
 *
 * A trig function whose argument is itself a periodic function of the
 * unknown (the unknown is only in trig functions of a linear argument in
 * it, as in `sin(sin(x))` or `cos(2·cos(x) + 1)`) is not such a function:
 * the equation is periodic, with the period of the inner trig functions.
 * Its operands are examined as the operands of any other head. The root
 * finder can give only a part of the roots of such an equation, thus the
 * callers check its list with a numeric scan and an interval proof
 * (`hasNestedPeriodicHead()`, `periodicRootsComplete()`).
 *
 * A call of a user function that has the name of one of these heads (a user
 * function `Sqrt`, `isLibraryOperator()`) is a call that the root finder
 * cannot invert, as a call of any other user function: the rules of the
 * root finder read a head by its name, so they treat the call as the
 * library operator, and the check of their candidates can reject each of
 * them.
 */
function hasNonInvertibleHead(node: Expression, unknown: string): boolean {
  if (!isFunction(node) || !node.has(unknown)) return false;
  const op = node.operator;
  if (!INVERTIBLE_HEADS.has(op) && !TRIG_2PI.has(op) && !TRIG_PI.has(op))
    return true;
  if (!isLibraryOperator(node)) return true;
  if (
    (TRIG_2PI.has(op) || TRIG_PI.has(op)) &&
    node.ops.some(
      (arg) =>
        arg.has(unknown) &&
        polynomialDegree(arg, unknown) !== 1 &&
        analyzePeriodic(arg, unknown) === undefined
    )
  )
    return true;
  if (op === 'Power' && node.op1.has(unknown) && node.op2.has(unknown))
    return true;
  return node.ops.some((child) => hasNonInvertibleHead(child, unknown));
}

/**
 * True when `node` holds a call of a user definition that has the name of
 * a head that the root finder builds its roots with (`INVERTIBLE_HEADS`,
 * `TRIG_2PI`, `TRIG_PI`) (`shadowsLibraryOperator()`): a call of a user
 * function `Divide` that the `Solve` operator did not inline (a recursive
 * definition), or any such call in an equation of `expr.solve()`, which
 * inlines no call. The root finder builds its roots by name (`Divide(3, 2)`
 * for `2x = 3`), and a name of the equation keeps its user binding while
 * the solver runs (`withLibraryBindings()`): the roots are calls of the
 * user function, and the check of the candidates can reject each of them.
 * With a user `Divide` whose value is `1000`, `2x + Divide(1, 2) = 1003`
 * gave `[]`, which states that there is no root. A user call of another
 * library name (a user operator `ArbitraryInteger`) is a constant term of
 * the equation, as a call of any other user function.
 */
function holdsShadowingCall(node: Expression): boolean {
  if (!isFunction(node)) return false;
  const op = node.operator;
  if (
    (INVERTIBLE_HEADS.has(op) || TRIG_2PI.has(op) || TRIG_PI.has(op)) &&
    shadowsLibraryOperator(node)
  )
    return true;
  return node.ops.some((child) => holdsShadowingCall(child));
}

/**
 * `hasNonInvertibleHead()` for an equation `lhs = rhs` (each side is
 * examined), or for an expression that is read as `expr = 0`.
 */
function equationHasNonInvertibleHead(
  eq: Expression,
  unknown: string
): boolean {
  if (isFunction(eq, 'Equal'))
    return (
      hasNonInvertibleHead(eq.op1, unknown) ||
      hasNonInvertibleHead(eq.op2, unknown)
    );
  return hasNonInvertibleHead(eq, unknown);
}

/**
 * Return `true` when `node` has a trig function (a head of `TRIG_2PI` or
 * `TRIG_PI`) whose argument holds `unknown` and is not linear in it, such
 * as `sin(sin(x))`. When `hasNonInvertibleHead()` is `false`, such an
 * argument is a periodic function of the unknown, and the equation is
 * periodic.
 *
 * The argument can take values in more than one period of the outer
 * function: `sin(4·sin(x)) = 0` holds when `4·sin(x)` is `0`, `π` or `-π`.
 * The root finder solves the outer function for one period of its argument,
 * then adds the roots of the other periods that the inner `sin` or `cos`
 * can reach (`rootsInUnitRange()` in `solve.ts`). It does not do this in
 * every case: for `sin(1000·sin(x)) = 0` there are too many periods, and
 * the list holds only a part of the roots. Thus its list must be checked
 * (`periodicRootsComplete()`).
 */
function hasNestedPeriodicHead(node: Expression, unknown: string): boolean {
  if (!isFunction(node) || !node.has(unknown)) return false;
  const op = node.operator;
  if (
    (TRIG_2PI.has(op) || TRIG_PI.has(op)) &&
    node.ops.some(
      (arg) => arg.has(unknown) && polynomialDegree(arg, unknown) !== 1
    )
  )
    return true;
  return node.ops.some((child) => hasNestedPeriodicHead(child, unknown));
}

/**
 * `hasNestedPeriodicHead()` for an equation `lhs = rhs` (each side is
 * examined), or for an expression that is read as `expr = 0`.
 */
function equationHasNestedPeriodicHead(
  eq: Expression,
  unknown: string
): boolean {
  if (isFunction(eq, 'Equal'))
    return eq.ops.some((side) => hasNestedPeriodicHead(side, unknown));
  return hasNestedPeriodicHead(eq, unknown);
}

/**
 * Return `true` when `roots` hold one root of each family of real roots of
 * the periodic equation `equation` in `unknown` (an `Equal` with two sides,
 * or an expression that is read as `= 0`): each real root of the equation
 * is a value of `roots` plus a multiple of the period `T` of the equation.
 * An empty `roots` is accepted when the equation has no real root.
 *
 * The roots are expanded into all the roots in a window of length `T`, and
 * a numeric scan with an interval proof shows that the window has no other
 * root (`expandPeriodicRoots()`). Each root of the window must then be in
 * the family `r + T·k` of a value `r` of `roots` (`sameRootFamily()`).
 *
 * The result is `false` when this cannot be shown: the equation has a free
 * parameter, a root is not a real number, the unknown is declared complex
 * (the scan finds only the real roots), a user binding shadows `Pi` (the
 * period would hold the library π), or the equation is not periodic.
 */
function periodicRootsComplete(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>
): boolean {
  const type = unknownType(ce, unknown);
  if (type.matches('complex') && !type.matches('real')) return false;
  if (isFunction(equation, 'Equal') && equation.nops !== 2) return false;
  const { predBody, isEquation } = classifyPredicate(equation);
  if (!isEquation) return false;
  if (!predBody.unknowns.every((u) => u === unknown)) return false;
  const terms = analyzePeriodic(predBody, unknown);
  if (terms === undefined || terms.length === 0) return false;
  if (halfTurnAngle(ce).has('Pi') && shadowsLibraryName(ce, 'Pi')) return false;
  const period = combinedPeriod(ce, terms);
  if (
    period === undefined ||
    !Number.isFinite(period.value) ||
    period.value <= 0
  )
    return false;
  const values = roots.map((r) => {
    const v = r.N();
    return v.im === 0 ? v.re : NaN;
  });
  if (values.some((v) => !Number.isFinite(v))) return false;
  // The same window as `periodicEquationFamilies()`: it starts at an
  // irrational fraction of the period, so that a root is not likely to be at
  // an end of the window.
  const lo = -0.4142 * period.value;
  const window = ce.function('Interval', [
    ce.number(lo),
    ce.number(lo + period.value),
  ]);
  const members = expandPeriodicRoots(
    ce,
    equation,
    predBody,
    unknown,
    window,
    roots
  );
  if (!Array.isArray(members)) return false;
  return members.every((member) => {
    const value = member.N().re;
    return roots.some(
      (root, i) =>
        sameRootFamily(
          ce,
          root,
          values[i],
          member,
          value,
          period.expr,
          period.value
        ) === true
    );
  });
}

/**
 * The roots `roots` of the equation `equation` in `unknown` (an `Equal`
 * with two sides, or an expression that is read as `= 0`), without a root
 * that is an earlier root of the list plus a multiple of the period `T` of
 * the equation. `expr.solve()` gives one root of each family of roots in one
 * period, but the root finder can give one root twice: for `sin(x) = -1`,
 * the two roots `arcsin(-1)` and `π - arcsin(-1)` of the root template are
 * `-π/2` and `3π/2`, which differ by `2π`. The first root of each family is
 * kept, in the order of the list.
 *
 * Two roots are in one family only when their difference minus a multiple of
 * `T` evaluates exactly to 0 (`sameRootFamily()`). The list is returned as
 * it is when the equation is not periodic (the unknown is not only in trig
 * functions: `x·sin(x)`), when `T` is not known exactly, or when a user
 * binding shadows `Pi` (the period would hold the library π). A root that is
 * not a real number (it has a free parameter, an imaginary part, or a
 * guard `If(c, r)`) is kept.
 */
export function withoutPeriodicDuplicates(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (roots.length < 2) return roots;
  if (isFunction(equation, 'Equal') && equation.nops !== 2) return roots;
  const { predBody, isEquation } = classifyPredicate(equation);
  if (!isEquation) return roots;
  const terms = analyzePeriodic(predBody, unknown);
  if (terms === undefined || terms.length === 0) return roots;
  if (halfTurnAngle(ce).has('Pi') && shadowsLibraryName(ce, 'Pi')) return roots;
  const period = combinedPeriod(ce, terms);
  if (
    period === undefined ||
    !Number.isFinite(period.value) ||
    period.value <= 0
  )
    return roots;
  const kept: Array<{ root: Expression; value: number }> = [];
  for (const root of roots) {
    const value = isRestriction(root) ? NaN : realRootValue(root);
    if (
      Number.isFinite(value) &&
      kept.some(
        (k) =>
          Number.isFinite(k.value) &&
          sameRootFamily(
            ce,
            k.root,
            k.value,
            root,
            value,
            period.expr,
            period.value
          ) === true
      )
    )
      continue;
    kept.push({ root, value });
  }
  return kept.length === roots.length ? roots : kept.map((k) => k.root);
}

/**
 * Why the roots that `findUnivariateRoots()` gave for the equation `eq` (an
 * `Equal`, or an expression read as `= 0`), with its `stats`, are only a part
 * of the roots, or `undefined` when they are not known to be:
 * - `'factor'`: a factor of a product gave no root, and it is not shown to
 *   have none (`(x - 2)(x + e^x) = 0` gives only `2`);
 * - `'non-invertible'`: the unknown is in a function that the root finder
 *   cannot invert and that is not periodic (`(x - 1)·BesselJ(0, x) = 0`
 *   gives only `1`). Also when the unknown is in a trig function of a
 *   periodic argument and `roots` do not hold one root of each family of
 *   roots (`periodicRootsComplete()`): for `sin(1000·sin(x)) = 0` the root
 *   finder gives only the roots of `1000·sin(x) = 0` and
 *   `1000·sin(x) = π`. A root template that the host added to
 *   `ce.solveRules` is the host's claim of a solution: when one matched
 *   (`stats.userRule`) and `roots` (the result of the root finder) is not
 *   empty, the roots are accepted. A candidate of such a template that the
 *   check against the equation rejected does not show that there is no
 *   root, thus an empty list is not accepted;
 * - `'undecided'`: `roots` is not empty, and a candidate root was removed
 *   by a check that did not decide it (`stats.undecided`): its residual in
 *   the equation cannot be proved zero, or its membership in the declared
 *   type of the unknown is not known. For a real `x`,
 *   `(x - 1)(x - a) = 0` gives `1` and removes `a`, which can be real. An
 *   empty list with this flag is not an answer either (`emptyRootsAnswer()`).
 *
 * The answer is also `'non-invertible'` when the equation holds a call of a
 * user definition that has the name of a library operator
 * (`holdsShadowingCall()`), also with a user root template.
 *
 * Every route that returns the roots of the root finder as an answer uses
 * this test (`Solve`, `expr.solve()`, `expr.explain('solve')`).
 */
export function partialRootListReason(
  eq: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>,
  stats: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
  }
): 'factor' | 'non-invertible' | 'undecided' | undefined {
  if (stats.partial) return 'factor';
  if (stats.undecided && roots.length > 0) return 'undecided';
  if (holdsShadowingCall(eq)) return 'non-invertible';
  if (stats.userRule && roots.length > 0) return undefined;
  if (!isFunction(eq, 'Equal') && !eq.type.matches('number')) return undefined;
  if (equationHasNonInvertibleHead(eq, unknown)) return 'non-invertible';
  // A trig function of a periodic argument (`sin(sin(x))`): the root finder
  // can give only a part of the roots (`hasNestedPeriodicHead()`). The list
  // is accepted when a scan of one period shows that it holds one root of
  // each family. In a product (`x·sin(sin(x))`), each factor with such a
  // function is checked: the roots of the product are the roots of its
  // factors.
  if (equationHasNestedPeriodicHead(eq, unknown)) {
    if (isFunction(eq, 'Equal') && eq.nops !== 2) return 'non-invertible';
    const { predBody } = classifyPredicate(eq);
    if (!isFunction(predBody, 'Multiply'))
      return periodicRootsComplete(eq.engine, eq, unknown, roots)
        ? undefined
        : 'non-invertible';
    for (const factor of predBody.ops) {
      if (!hasNestedPeriodicHead(factor, unknown)) continue;
      // `fⁿ` has the roots of `f` when `n` is a positive integer.
      const base =
        isFunction(factor, 'Power') &&
        !factor.op2.has(unknown) &&
        factor.op2.isInteger === true &&
        factor.op2.isPositive === true
          ? factor.op1
          : factor;
      if (!periodicRootsComplete(eq.engine, base, unknown, roots))
        return 'non-invertible';
    }
  }
  return undefined;
}

/**
 * Return `true` when `domain` is the whole real line (`RealNumbers`, or an
 * interval from -∞ to +∞) or the complex numbers. For a periodic equation
 * over these domains, the answer is the list of its families of roots with
 * an integer parameter, made from the principal roots
 * (`periodicRootFamilies()`). Over another domain that is not
 * bounded (`Integers`, a half-line, a union), the principal roots are not
 * all the roots in the domain, and there is no answer.
 */
function isPrincipalValueDomain(domain: Expression): boolean {
  const name = sym(domain);
  if (name === 'RealNumbers' || name === 'ComplexNumbers') return true;
  const int = interval(domain);
  return int !== undefined && int.start === -Infinity && int.end === Infinity;
}

/**
 * Return `true` when a user binding gives the name `Pi` another value
 * (`ce.declare('Pi', { value: 3 })`) and one of `roots` holds the symbol
 * `Pi`. A root written with the library π names `Pi` in its MathJSON, and
 * it has the user value when it is boxed again. Thus such a root is not an
 * answer.
 *
 * With `bounds`, a root whose numeric value is clearly outside
 * `[bounds.lo, bounds.hi]` is not examined: the caller removes it from the
 * answer (`(x - 1)·sin(x) = 0` over `[0.5, 2]` has the solver roots `1`,
 * `0` and `π`, and only `1` is in the domain).
 */
function rootsHoldShadowedPi(
  ce: ComputeEngine,
  roots: ReadonlyArray<Expression>,
  bounds?: { lo: number; hi: number }
): boolean {
  const inBounds = (r: Expression): boolean => {
    if (bounds === undefined) return true;
    const v = r.N().re;
    if (!Number.isFinite(v)) return true;
    const margin = 1e-9 * Math.max(1, Math.abs(v));
    return v >= bounds.lo - margin && v <= bounds.hi + margin;
  };
  return (
    roots.some((r) => r.has('Pi') && inBounds(r)) &&
    shadowsLibraryName(ce, 'Pi')
  );
}

/**
 * The numeric value of a half turn in the angular unit of the engine: π
 * (rad), 180 (deg), 200 (grad) or 1/2 (turn). A trig function reads its
 * argument in that unit, thus the periods of the trig terms of an equation
 * are multiples of this value.
 */
function halfTurnValue(ce: ComputeEngine): number {
  return halfTurnAngle(ce).N().re;
}

/** The shortest period of the trig terms `terms`. */
function shortestTermPeriod(ce: ComputeEngine, terms: TrigTerm[]): number {
  const halfTurn = halfTurnValue(ce);
  return Math.min(
    ...terms.map((t) => (t.baseMult * halfTurn) / Math.abs(t.aNum))
  );
}

/** A trig occurrence of the unknown with a linear argument `a·x + b`. */
interface TrigTerm {
  /**
   * Base period as a multiple of a half turn: 2 for sin/cos/sec/csc, 1 for
   * tan/cot.
   */
  baseMult: number;
  /** The linear coefficient `a` (exact). */
  aExpr: Expression;
  /** The numeric value of `a` (nonzero, finite). */
  aNum: number;
  /** The constant term `b` (exact, free of the unknown). */
  bExpr: Expression;
  /** The (shared) argument expression `a·x + b`. */
  arg: Expression;
}

function gcdInt(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

function lcmInt(a: number, b: number): number {
  return Math.abs(a * b) / gcdInt(a, b);
}

/**
 * Walk `node` and collect the trig occurrences of `unknown`.
 *
 * Returns:
 * - `[]` when `node` is free of the unknown (contributes no period);
 * - a list of `TrigTerm`s when every occurrence of the unknown sits inside a
 *   trig function of a *linear* argument. That trig function can be inside
 *   the argument of another trig function (`sin(sin(x))` gives the term of
 *   `sin(x)`): a function of a periodic function is periodic;
 * - `undefined` when the unknown appears outside such a trig function (a bare
 *   `x`, a polynomial term, or a trig function of an argument that is not
 *   linear and not periodic, such as `sin(x^2)`) — the equation is then NOT
 *   a candidate for periodic expansion.
 */
function analyzePeriodic(
  node: Expression,
  unknown: string
): TrigTerm[] | undefined {
  if (!node.has(unknown)) return [];

  if (isFunction(node)) {
    const op = node.operator;
    const baseMult = TRIG_2PI.has(op) ? 2 : TRIG_PI.has(op) ? 1 : 0;
    if (baseMult !== 0 && node.nops === 1) {
      const arg = node.op1;
      // The argument is linear in the unknown: `a·x + b`, degree exactly 1.
      // Or it is itself a periodic function of the unknown (`sin(sin(x))`):
      // then any function of it is periodic too, and its terms are the
      // terms of the argument.
      const coeffs = getPolynomialCoefficients(arg, unknown);
      if (!coeffs || coeffs.length !== 2) {
        const inner = analyzePeriodic(arg, unknown);
        return inner !== undefined && inner.length > 0 ? inner : undefined;
      }
      const aExpr = coeffs[1];
      const aNum = aExpr.N().re;
      if (!Number.isFinite(aNum) || Math.abs(aNum) < 1e-12) return undefined;
      return [{ baseMult, aExpr, aNum, bExpr: coeffs[0], arg }];
    }

    // A function containing the unknown but not itself a linear-argument trig:
    // its operands must each be well-behaved (free of `x`, or nested trig).
    const out: TrigTerm[] = [];
    for (const child of node.ops) {
      const r = analyzePeriodic(child, unknown);
      if (r === undefined) return undefined;
      out.push(...r);
    }
    return out;
  }

  // A non-function node containing the unknown is the bare symbol itself: the
  // unknown appears outside any trig function → not expandable.
  return undefined;
}

/**
 * The combined period of the collected trig terms, as an exact expression plus
 * its numeric value. A single distinct per-term period is used directly (valid
 * for any real `a`); several distinct periods are combined by the least common
 * multiple of their π-rational multiples, which requires rational `a` — if any
 * coefficient is irrational the periods may be incommensurable and we decline.
 *
 * The period is a multiple of a half turn in the angular unit of the engine
 * (`halfTurnAngle()`): the library constant `ce.Pi` in radians, 180 in
 * degrees, 200 in gradians and 1/2 in turns. A trig function reads its
 * argument in that unit, thus the period of `sin(x)` is 360 in degree mode.
 * In radians, the name `Pi` (`ce.symbol('Pi')`) is not used: it gives the
 * value of a user binding of `Pi`. The caller does not call this function
 * when a user binding shadows `Pi`.
 */
function combinedPeriod(
  ce: ComputeEngine,
  terms: TrigTerm[]
): { expr: Expression; value: number } | undefined {
  const halfTurn = halfTurnAngle(ce);
  const halfTurnNum = halfTurn.N().re;
  const tol = 1e-9;

  const periods = terms.map((t) => ({
    value: (t.baseMult * halfTurnNum) / Math.abs(t.aNum),
    baseMult: t.baseMult,
    aNum: t.aNum,
    aExpr: t.aExpr,
  }));

  // Distinct per-term periods. Two periods with exact coefficients are the
  // same only when `baseMult/|a|` is exactly the same: the periods `2π` and
  // `2π/a` with `a = 2000000001/2000000000` are nearer than any tolerance,
  // but they are not the same. A float coefficient is compared numerically.
  const samePeriod = (
    d: (typeof periods)[number],
    p: (typeof periods)[number]
  ) => {
    if (hasInexactLiteral(d.aExpr) || hasInexactLiteral(p.aExpr))
      return Math.abs(d.value - p.value) <= tol * Math.max(1, p.value);
    const ratio = ce
      .function('Divide', [
        ce.function('Multiply', [
          ce.number(d.baseMult),
          ce.function('Abs', [p.aExpr]),
        ]),
        ce.function('Multiply', [
          ce.number(p.baseMult),
          ce.function('Abs', [d.aExpr]),
        ]),
      ])
      .evaluate();
    return ratio.isSame(1);
  };
  const distinct: typeof periods = [];
  for (const p of periods)
    if (!distinct.some((d) => samePeriod(d, p))) distinct.push(p);

  if (distinct.length === 1) {
    const p = distinct[0];
    // T = baseMult·π / |a|  (exact; e.g. 2π/2 → π). Evaluate to fold the `|a|`
    // and Divide away while staying symbolic in π.
    const expr = ce
      .function('Divide', [
        ce.function('Multiply', [ce.number(p.baseMult), halfTurn]),
        ce.function('Abs', [p.aExpr]),
      ])
      .evaluate();
    return { expr, value: p.value };
  }

  // Several distinct periods: T = lcm of the π-rational multiples. Each term's
  // period is (baseMult/|a|)·π; the lcm of rationals is lcm(numerators) /
  // gcd(denominators). Requires a rational `a`: for `a = p/q`, the period is
  // (baseMult·q/|p|)·π.
  const fracs: Array<[num: number, den: number]> = [];
  for (const p of distinct) {
    const rational = asRational(p.aExpr);
    let aNum: number;
    let aDen = 1;
    if (rational !== undefined) {
      aNum = Math.abs(Number(rational[0]));
      aDen = Math.abs(Number(rational[1]));
    } else {
      // An exact coefficient that is not rational (`√2`) can be near an
      // integer without being one: only a float is rounded.
      if (!hasInexactLiteral(p.aExpr)) return undefined;
      aNum = Math.round(p.aNum);
      if (Math.abs(p.aNum - aNum) > tol) return undefined;
      aNum = Math.abs(aNum);
    }
    if (aNum === 0 || !Number.isSafeInteger(aNum * p.baseMult * aDen))
      return undefined;
    let n = p.baseMult * aDen;
    let d = aNum;
    const g = gcdInt(n, d);
    n /= g;
    d /= g;
    fracs.push([n, d]);
  }
  const lcmNum = fracs.reduce((acc, [n]) => lcmInt(acc, n), 1);
  const gcdDen = fracs.reduce((acc, [, d]) => gcdInt(acc, d), fracs[0][1]);
  const value = (lcmNum / gcdDen) * halfTurnNum;
  const expr = ce
    .function('Divide', [
      ce.function('Multiply', [ce.number(lcmNum), halfTurn]),
      ce.number(gcdDen),
    ])
    .evaluate();
  return { expr, value };
}

/**
 * Finite `[lo, hi]` bounding range of a domain, or `undefined` for an unbounded
 * or non-numeric one. Both `Range` (integer/real) and `Interval` (real) are
 * supported; known interval-like sets (`RealNumbers`, …) fall through
 * `interval()` and are rejected for having an infinite endpoint.
 */
function domainBoundingRange(
  domain: Expression
): { lo: number; hi: number } | undefined {
  if (isFunction(domain, 'Range')) {
    let lo: number;
    let hi: number;
    if (domain.nops >= 2) {
      lo = domain.op1.N().re;
      hi = domain.op2.N().re;
    } else {
      lo = 1;
      hi = domain.op1.N().re;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined;
    return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
  }

  const int = interval(domain);
  if (int === undefined) return undefined;
  if (!Number.isFinite(int.start) || !Number.isFinite(int.end))
    return undefined;
  return { lo: Math.min(int.start, int.end), hi: Math.max(int.start, int.end) };
}

/**
 * Recover principal roots for a scaled-argument equation the symbolic trig
 * rules miss (they only match `Sin(x)`, never `Sin(2x)`). When every trig term
 * shares ONE linear argument `L = a·x + b`, the substitution `x = (u − b)/a`
 * turns each `trig(L)` into `trig(u)`, which the solver DOES handle; its
 * `u`-roots map back to `x = (u₀ − b)/a`. Returns `undefined` when the terms do
 * not share a single argument (no clean linearizing substitution). `stats`
 * gets the statistics of the root finder for the equation in `u`.
 */
function substitutionRoots(
  ce: ComputeEngine,
  ceq: Expression,
  unknown: string,
  terms: TrigTerm[],
  stats?: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
  }
): Expression[] | undefined {
  const arg0 = terms[0].arg;
  if (!terms.every((t) => t.arg.isSame(arg0))) return undefined;

  const a = terms[0].aExpr;
  const b = terms[0].bExpr;

  ce.pushScope();
  try {
    const uName = '_periodic_u';
    ce.declare(uName, 'real');
    const u = ce.symbol(uName);
    // x = (u − b)/a  →  every `trig(a·x + b)` collapses to `trig(u)`.
    const xExpr = ce.function('Divide', [ce.function('Subtract', [u, b]), a]);
    const subEq = ceq.subs({ [unknown]: xExpr });
    // The substitution must have eliminated the original unknown entirely.
    if (subEq.has(unknown)) return undefined;
    const uRoots = findUnivariateRoots(subEq, uName, 0, undefined, stats);
    if (!uRoots || uRoots.length === 0) return undefined;
    // Map each `u`-root back: x = (u₀ − b)/a (exact).
    return uRoots.map((u0) =>
      ce.function('Divide', [ce.function('Subtract', [u0, b]), a]).evaluate()
    );
  } finally {
    ce.popScope();
  }
}

/**
 * Expand the principal roots of a periodic equation into the full root family
 * that lands in a bounded domain.
 *
 * Returns `undefined` when the equation has no trig function of the unknown,
 * or the domain is the whole real line or the complex numbers
 * (`isPrincipalValueDomain()`) — the caller then makes the families of roots
 * from the principal roots (`periodicRootFamilies()`). Otherwise returns the exact family members, sorted ascending and
 * de-duplicated (membership + condition filtering is applied by the caller).
 * The list holds all the roots in the domain: an empty list is a decision
 * (the equation has no root in the domain).
 *
 * Returns `null` (no answer) when the list cannot be shown to hold all the
 * roots in the domain. The caller then enumerates a finite domain, or leaves
 * the `Solve` unevaluated. This is the case:
 * - when the domain is not bounded, and it is not the whole real line or the
 *   complex numbers (`Integers`, a half-line, a union): the principal roots
 *   are only a part of the roots in the domain (`sin(πx) = 0` has a root at
 *   each integer, and the solver gives only `0`);
 * - when the unknown is in a function that the root finder cannot invert
 *   (`hasNonInvertibleHead()`): `(x - 1)·BesselJ(0, x) = 0` gives only `1`,
 *   and the scan cannot check such a function (see `rootListIsComplete()`).
 *   This is also the result over the whole real line and the complex
 *   numbers: such a function is not periodic, and principal roots do not
 *   represent its roots;
 * - when the family would be larger than `MAX_PERIODIC_EXPANSION` periods:
 *   the principal roots alone are only a part of the roots in the domain, and
 *   a partial list is not an answer;
 * - when the numeric values of two principal roots cannot show whether they
 *   give the same family or two families (`sameRootFamily()`);
 * - when a numeric scan of the domain finds a root that is not in the list,
 *   or cannot show that it found all the roots (`rootListIsComplete()`).
 *
 * When the solver finds no root, the result is `[]` if the scan finds no root
 * in the domain, else `null`. When the periods of the trig terms have no
 * common multiple, there is no family, and the result is the principal roots
 * if the scan finds no other root, else `null`.
 *
 * When the unknown also appears outside a trig function of a linear argument
 * (`x·sin(x) = 0`), there is no family to expand. The result is then the
 * principal roots when a numeric scan shows that they are all the roots in
 * the domain, else `null` (see `checkNonPeriodicRoots()`).
 *
 * Returns `null` when a user binding gives the name `Pi` another value
 * (`ce.declare('Pi', { value: 3 })`), and the half turn of the angular unit
 * or a root of the result holds `Pi` (`rootsHoldShadowedPi()`). In radians,
 * the period is a multiple of the library π, and an exact root written with
 * π would name `Pi` in its MathJSON and have the user value when it is boxed
 * again. The principal roots alone are not used: they are not all the roots
 * in the domain, and when none of them is in the domain the answer would be
 * the empty list. With no roots, the caller enumerates a finite domain, or
 * leaves the `Solve` unevaluated. In degrees, grads and turns, the half turn
 * is a number (180, 200, 1/2), and a root list that does not hold `Pi` is an
 * answer.
 */
function expandPeriodicRoots(
  ce: ComputeEngine,
  ceq: Expression,
  predBody: Expression,
  unknown: string,
  domain: Expression,
  symbolicRootList: ReadonlyArray<Expression>,
  userRule = false,
  strict = false
): Expression[] | null | undefined {
  // The principal roots give the answer (the families of roots) over the
  // whole real line or the complex numbers, but not over another domain
  // that has no bounds.
  const principalOrNone = (): undefined | null =>
    isPrincipalValueDomain(domain) && !rootsHoldShadowedPi(ce, symbolicRootList)
      ? undefined
      : null;

  // A function that the root finder cannot invert is not periodic, and its
  // roots are not represented by principal roots: no answer, also over the
  // whole real line. When a root template that the host added to
  // `ce.solveRules` gave the roots (`userRule`), they are the host's claim of
  // a solution, and they are used.
  if (!userRule && hasNonInvertibleHead(predBody, unknown)) return null;

  // Detect the periodic structure on the residual `f(x) = lhs − rhs`.
  const terms = analyzePeriodic(predBody, unknown);
  if (terms === undefined)
    return checkNonPeriodicRoots(
      ce,
      predBody,
      unknown,
      domain,
      symbolicRootList,
      strict
    );
  if (terms.length === 0) return undefined;

  const bounds = domainBoundingRange(domain);
  if (bounds === undefined) return principalOrNone(); // cannot expand

  // In radians, the period is a multiple of the library π (see the comment
  // of this function).
  if (halfTurnAngle(ce).has('Pi') && shadowsLibraryName(ce, 'Pi')) return null;

  // A period that is not a finite positive number gives no family. The
  // principal roots alone are not known to be all the roots in the domain.
  const period = combinedPeriod(ce, terms);
  if (
    period !== undefined &&
    (!Number.isFinite(period.value) || period.value <= 0)
  )
    return null;

  // Principal roots: the symbolic solver's (a = 1, direct-argument) roots when
  // it found any, else the scaled-argument substitution.
  let principal: Expression[] = [...symbolicRootList];
  if (principal.length === 0) {
    const subStats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
    };
    principal = substitutionRoots(ce, ceq, unknown, terms, subStats) ?? [];
    // The roots of the substituted equation are only a part of its roots,
    // or a candidate was removed by a check that did not decide it: the scan
    // must use its strict conditions.
    if (subStats.partial || subStats.undecided) strict = true;
  }

  // The principal roots are not always all the roots in one period: for
  // `sin x + cos x = 0` the solver gives only `-π/4`, and `3π/4` is a root
  // too. A numeric scan of the domain checks the final list. When the scan
  // finds a root that is not in the list, the result is `null`, and the
  // caller leaves the `Solve` unevaluated (or enumerates a finite domain).
  // The shortest period of a trig term sets the density of the scan.
  const termPeriod = shortestTermPeriod(ce, terms);
  const fn = realFunction(ce, predBody, unknown);
  const complete = (
    roots: Expression[],
    periodNum?: number
  ): Expression[] | null =>
    !rootsHoldShadowedPi(ce, roots, bounds) &&
    rootListIsComplete(ce, fn, bounds, termPeriod, roots, periodNum, strict)
      ? roots
      : null;

  // The solver found no root (`sin x = 2`). When the scan finds no root
  // either, the equation has no root in the domain, and the empty list is
  // the answer.
  if (principal.length === 0) return complete([]);

  // The periods of the trig terms have no common multiple (an irrational
  // ratio): there is no family to expand, and the principal roots are the
  // answer only when the scan finds no other root.
  if (period === undefined) return complete(principal);
  const { expr: T, value: Tnum } = period;

  // Safety cap: never materialize a very large family (a `[0, 10^9]` domain
  // must not generate ~10^8 roots). The principal roots alone are a partial
  // list, thus there is no answer: the `Solve` stays unevaluated (or the
  // caller enumerates a finite integer domain).
  const span = bounds.hi - bounds.lo;
  if (span / Tnum > MAX_PERIODIC_EXPANSION) return null;

  // The roots repeat with the period `T` of the equation, but often also with
  // a shorter spacing `T/n`: `sin x + cos x` has the period 2π, and its roots
  // are π apart because `f(x + π) = -f(x)`. Expand each principal root with
  // this shorter spacing.
  const divisor = rootSetDivisor(fn.f, bounds.lo, Tnum);
  const spacing =
    divisor === 1
      ? T
      : ce.function('Divide', [T, ce.number(divisor)]).evaluate();
  const spacingNum = Tnum / divisor;

  const tol = ce.tolerance;
  const out: Expression[] = [];
  // The principal roots expanded so far, with their numeric values. Two
  // principal roots give the same family when their difference is an exact
  // multiple of the spacing.
  const families: Array<{ root: Expression; value: number }> = [];
  for (const x0 of principal) {
    const x0num = x0.N().re;
    if (!Number.isFinite(x0num)) {
      // A symbolic/non-finite principal root cannot be positioned in the
      // domain; keep it as-is and let membership filtering decide.
      out.push(x0);
      continue;
    }
    const same = families.map((f) =>
      sameRootFamily(ce, f.root, f.value, x0, x0num, spacing, spacingNum)
    );
    // The numeric values cannot show whether `x0` gives a new family: a
    // family can be lost, thus there is no answer.
    if (same.some((s) => s === undefined)) return null;
    if (same.some((s) => s === true)) continue;
    families.push({ root: x0, value: x0num });
    const kmin = Math.ceil((bounds.lo - x0num) / spacingNum - tol);
    const kmax = Math.floor((bounds.hi - x0num) / spacingNum + tol);
    // Above 2^53, `k + 1` is not always a different float: the loop would
    // not end (`sin x = 0` over `[10^17, 10^17 + 64]`), and the float `k` is
    // not the exact index of the root. There is no answer.
    if (!Number.isSafeInteger(kmin) || !Number.isSafeInteger(kmax)) return null;
    for (let k = kmin; k <= kmax; k++) {
      const member =
        k === 0
          ? x0
          : ce
              .function('Add', [
                x0,
                ce.function('Multiply', [ce.number(k), spacing]),
              ])
              .evaluate();
      // Confirm by substitution — guards an imperfect period and never
      // admits a wrong answer. The residual at a computed member is zero
      // within the engine tolerance.
      if (
        eqWithinTolerance(
          predBody.subs({ [unknown]: member }).evaluate(),
          0,
          true
        ) !== true
      )
        continue;
      out.push(member);
    }
  }

  // Sort ascending by numeric value, then drop duplicates. The members of two
  // different families are different values, thus only a value that is the
  // same expression is a duplicate. Two values that are nearer than the
  // tolerance can be two roots (`(sin x - 1/2)(sin x - 1/2 - 10^-10) = 0`).
  out.sort((p, q) => p.N().re - q.N().re);
  const deduped: Expression[] = [];
  for (const e of out) {
    const last = deduped[deduped.length - 1];
    if (last && last.isSame(e)) continue;
    deduped.push(e);
  }
  return complete(deduped, Tnum);
}

/**
 * Compare the families `a + k·spacing` and `b + k·spacing` of two principal
 * roots `a` and `b` (`aNum` and `bNum` are their numeric values).
 *
 * Returns `true` when `b - a` is an exact integer multiple of `spacing`:
 * the two roots give the same family. Returns `false` when the numeric
 * values show that it is not. Returns `undefined` when the difference does
 * not simplify to 0 but is too small for its numeric value to show that it
 * is not 0.
 *
 * Two roots can be very near each other: `sin(x) = 1/2` and
 * `sin(x) = 1/2 + 10^-10` have roots `1.15·10^-10` apart. A comparison of
 * the numeric values only would merge them, and a root would be lost.
 */
function sameRootFamily(
  ce: ComputeEngine,
  a: Expression,
  aNum: number,
  b: Expression,
  bNum: number,
  spacing: Expression,
  spacingNum: number
): boolean | undefined {
  const q = (bNum - aNum) / spacingNum;
  const k = Math.round(q);
  // The rounding error of `q` is much smaller than this limit.
  if (Math.abs(q - k) > 1e-6) return false;
  const difference = (p: Expression, r: Expression): Expression =>
    ce
      .function('Subtract', [
        r,
        ce.function('Add', [
          p,
          ce.function('Multiply', [ce.number(k), spacing]),
        ]),
      ])
      .evaluate();
  const diff = difference(a, b);
  if (diff.isSame(0)) return true;
  // The numeric value of the exact difference has an error of a few units
  // of `|x|·ε`. A value much larger than that is not 0.
  const d = diff.N().re;
  const scale = Math.max(1, Math.abs(aNum), Math.abs(bNum));
  if (Number.isFinite(d) && Math.abs(d) > 1e-12 * scale) return false;
  // `evaluate()` does not write `arccos(-c)` as `π - arccos(c)`: the roots
  // `-arccos(-1/3)` and `arccos(1/3) - π` of `cos(x)^2 = 1/9` have a
  // difference that does not evaluate to 0. Compare them again with each
  // `arccos` of a negative constant rewritten (`arccosOfNonNegative()`).
  const a2 = arccosOfNonNegative(ce, a);
  const b2 = arccosOfNonNegative(ce, b);
  if ((a2 !== a || b2 !== b) && difference(a2, b2).isSame(0)) return true;
  return undefined;
}

/**
 * `expr` with each `arccos(c)` whose argument `c` is a negative constant
 * written as `H - arccos(-c)`, where `H` is a half turn in the angular unit
 * of the engine (`halfTurnAngle()`: π in radians). The identity
 * `arccos(-z) = π - arccos(z)` holds for each complex `z` with the principal
 * branch, because `arccos(z) = π/2 - arcsin(z)` and `arcsin` is odd. Thus
 * the sign test only chooses which `arccos` to rewrite, and its numeric
 * fallback (the sign of `-arccos(9/10)` is not known from its type) cannot
 * make the result wrong. Returns `expr` itself when nothing is rewritten.
 */
function arccosOfNonNegative(ce: ComputeEngine, expr: Expression): Expression {
  if (!isFunction(expr)) return expr;
  const ops = expr.ops.map((op) => arccosOfNonNegative(ce, op));
  if (
    expr.operator === 'Arccos' &&
    ops.length === 1 &&
    ops[0].unknowns.length === 0 &&
    (ops[0].isNegative === true || ops[0].N().re < 0)
  )
    return ce.function('Subtract', [
      halfTurnAngle(ce),
      ce.function('Arccos', [ce.function('Negate', [ops[0]])]),
    ]);
  if (ops.every((op, i) => op === expr.ops[i])) return expr;
  return ce.function(expr.operator, ops);
}

/**
 * The trig functions of `unknown` in `node`, each with a linear argument
 * `a·x + b`. The unknown can also appear outside a trig function: those
 * occurrences are ignored. Returns `undefined` when a trig function of the
 * unknown has an argument that is not linear in the unknown (`sin(x^2)`).
 */
function trigTerms(node: Expression, unknown: string): TrigTerm[] | undefined {
  if (!isFunction(node) || !node.has(unknown)) return [];
  const op = node.operator;
  if ((TRIG_2PI.has(op) || TRIG_PI.has(op)) && node.nops === 1)
    return analyzePeriodic(node, unknown);
  const out: TrigTerm[] = [];
  for (const child of node.ops) {
    const r = trigTerms(child, unknown);
    if (r === undefined) return undefined;
    out.push(...r);
  }
  return out;
}

/**
 * Check the root list of an equation that is not periodic because the
 * unknown is not only in trig functions of a linear argument (`x·sin(x) = 0`,
 * `(x - 1)·sin(x) = 0`, `sin(x^2) = 0`). Such an equation has no root family
 * to expand, and the root finder often gives only some of its roots: for
 * `x·sin(x) = 0` it gives `0` and `π`, but each `k·π` is a root.
 *
 * Returns `undefined` when the equation has no trig function of the unknown,
 * or the domain is the whole real line or the complex numbers
 * (`isPrincipalValueDomain()`), or the domain is bounded and `roots` is
 * empty: the caller then uses `roots` as they are. Returns `null` (no
 * answer) for another domain that is not bounded (`Integers`, a half-line):
 * the roots of the solver are only a part of the roots there.
 *
 * Over a bounded domain, returns `roots` when a numeric scan of the domain
 * finds no other root (`rootListIsComplete()`), else `null`. The scan
 * samples each trig function at a density set by its period, thus a trig
 * function of an argument that is not linear (`sin(x^2)`) has no such
 * density and also gives `null`. With `null`, the caller enumerates a finite
 * domain, or leaves the `Solve` unevaluated.
 *
 * Also returns `null` when a user binding gives the name `Pi` another value
 * and a root holds `Pi` (`rootsHoldShadowedPi()`).
 *
 * When `predBody` is a product, each factor that is periodic (the unknown is
 * only in trig functions of a linear argument) gives its family of roots in
 * the domain (`expandPeriodicRoots()` on that factor), and the scan checks
 * the union of the families and of `roots`: `(x - 1)·cos(x) = 0` over
 * `[0, 5]` gives `1`, `π/2` and `3π/2`. `strict` is passed to the scan (see
 * `rootListIsComplete()`).
 */
function checkNonPeriodicRoots(
  ce: ComputeEngine,
  predBody: Expression,
  unknown: string,
  domain: Expression,
  roots: ReadonlyArray<Expression>,
  strict = false
): Expression[] | null | undefined {
  const terms = trigTerms(predBody, unknown);
  if (terms !== undefined && terms.length === 0) return undefined;
  const bounds = domainBoundingRange(domain);
  if (rootsHoldShadowedPi(ce, roots, bounds)) return null;
  if (bounds === undefined)
    return isPrincipalValueDomain(domain) ? undefined : null;
  if (roots.length === 0) return undefined;
  if (terms === undefined) return null;
  const all = withFactorFamilies(ce, predBody, unknown, domain, roots);
  const termPeriod = shortestTermPeriod(ce, terms);
  const fn = realFunction(ce, predBody, unknown);
  return rootListIsComplete(ce, fn, bounds, termPeriod, all, undefined, strict)
    ? all
    : null;
}

/**
 * The roots `roots` of the product `predBody`, with the family of roots in
 * the bounded `domain` of each factor that is periodic in `unknown` (the
 * unknown is only in trig functions of a linear argument): for
 * `(x - 1)·cos(x)` over `[0, 5]`, the roots `1`, `π/2` and `-π/2` of the
 * root finder, and the family `π/2`, `3π/2` of `cos(x)`. A factor `fⁿ` with
 * a positive constant `n` gives the family of `f`. The values are sorted
 * when a family adds one, and a value that is equal to a value of the list
 * is not added.
 *
 * Returns `roots` when `predBody` is not a product. A factor whose family
 * cannot be shown to be complete (`expandPeriodicRoots()` gives `null`)
 * adds no value: the caller scans the whole product, and the scan rejects a
 * list that misses a root.
 */
function withFactorFamilies(
  ce: ComputeEngine,
  predBody: Expression,
  unknown: string,
  domain: Expression,
  roots: ReadonlyArray<Expression>
): Expression[] {
  const out = [...roots];
  if (!isFunction(predBody, 'Multiply')) return out;
  let added = false;
  for (const factor of predBody.ops) {
    const base =
      isFunction(factor, 'Power') &&
      !factor.op2.has(unknown) &&
      factor.op2.isPositive === true
        ? factor.op1
        : factor;
    const terms = analyzePeriodic(base, unknown);
    if (terms === undefined || terms.length === 0) continue;
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
    };
    const factorRoots = findUnivariateRoots(base, unknown, 0, undefined, stats);
    const family = expandPeriodicRoots(
      ce,
      base,
      base,
      unknown,
      domain,
      factorRoots,
      false,
      stats.partial || stats.undecided
    );
    // No family: the scan of the whole product still checks the list.
    if (family === null || family === undefined) continue;
    for (const r of family) {
      if (
        out.some((o) => o.isSame(r) || eqWithinTolerance(o, r, false) === true)
      )
        continue;
      out.push(r);
      added = true;
    }
  }
  if (added) out.sort((p, q) => p.N().re - q.N().re);
  return out;
}

/**
 * All the roots in the bounded `domain` of the product `predBody` whose
 * factors that contain `unknown` are each periodic (the unknown is only in
 * trig functions of a linear argument): the union of the roots of each
 * factor, sorted by value. A product is zero when one of its factors is
 * zero, thus the union holds all the roots of the product. A factor `fⁿ`
 * with a positive constant `n` gives the roots of `f`.
 *
 * Each factor gives its roots with `expandPeriodicRoots()`, which shows that
 * its list holds all the roots of the factor in the domain. Two roots of two
 * factors are the same root only when their exact difference is `0`: two
 * roots can be nearer than any tolerance and still be different (`π` and
 * `π/a` with `a = 2000000001/2000000000` are about `1.6·10^-9` apart). Each
 * root is then checked in the product: a root of a factor where another
 * factor has no value (a pole of `cot(x)`) is not a root.
 *
 * Returns `null` when `predBody` is not such a product, when the domain is
 * not bounded, when the list of a factor is not shown to be complete, when
 * the numeric values cannot show whether two roots are different, or when
 * the check of a root in the product is not decided.
 */
function productRootsByFactor(
  ce: ComputeEngine,
  predBody: Expression,
  unknown: string,
  domain: Expression
): Expression[] | null {
  if (!isFunction(predBody, 'Multiply')) return null;
  if (domainBoundingRange(domain) === undefined) return null;
  const factors = predBody.ops.filter((op) => op.has(unknown));
  if (factors.length < 2) return null;

  const all: Array<{ root: Expression; value: number }> = [];
  for (const factor of factors) {
    const base =
      isFunction(factor, 'Power') &&
      !factor.op2.has(unknown) &&
      factor.op2.isPositive === true
        ? factor.op1
        : factor;
    const terms = analyzePeriodic(base, unknown);
    if (terms === undefined || terms.length === 0) return null;
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
    };
    const factorRoots = findUnivariateRoots(base, unknown, 0, undefined, stats);
    if (stats.userRule) return null;
    const family = expandPeriodicRoots(
      ce,
      base,
      base,
      unknown,
      domain,
      factorRoots,
      false,
      stats.partial || stats.undecided
    );
    if (!Array.isArray(family)) return null;

    for (const root of family) {
      const value = root.N().re;
      if (!Number.isFinite(value)) return null;
      let duplicate = false;
      for (const other of all) {
        const same = sameRootValue(ce, other.root, other.value, root, value);
        if (same === undefined) return null;
        if (same) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) all.push({ root, value });
    }
  }

  const roots: Expression[] = [];
  for (const { root } of all.sort((p, q) => p.value - q.value)) {
    const residual = predBody.subs({ [unknown]: root }).evaluate();
    if (residual.isNaN === true) continue;
    // The residual at a computed root is zero within the engine tolerance.
    const zero = eqWithinTolerance(residual, 0, true);
    if (zero === undefined) return null;
    if (zero) roots.push(root);
  }
  return roots;
}

/**
 * Whether the roots `a` and `b` (with the numeric values `aNum` and `bNum`)
 * are the same value. Two exact roots are the same only when their exact
 * difference is `0`; when the difference is not `0` but its numeric value
 * is too small to show that, the answer is `undefined`. A float root is the
 * same as a root whose value is equal within the engine tolerance, relative
 * to the size of the values.
 */
function sameRootValue(
  ce: ComputeEngine,
  a: Expression,
  aNum: number,
  b: Expression,
  bNum: number
): boolean | undefined {
  if (a.isSame(b)) return true;
  const scale = Math.max(1, Math.abs(aNum), Math.abs(bNum));
  const exact = (e: Expression): boolean => !isNumber(e) || e.isExact;
  if (!exact(a) || !exact(b))
    return Math.abs(aNum - bNum) <= ce.tolerance * scale;
  const diff = ce.function('Subtract', [a, b]).evaluate();
  if (diff.isSame(0)) return true;
  // The numeric value of the exact difference has an error of a few units
  // of `|x|·ε`. A value much larger than that is not 0.
  const d = diff.N().re;
  if (Number.isFinite(d) && Math.abs(d) > 1e-12 * scale) return false;
  return undefined;
}

//
// ─── Root families over an unbounded domain ─────────────────────────────────
//
// With no domain, or over the real or the complex numbers, a periodic
// equation has infinitely many roots. The answer of `Solve` is then a list of
// families `x₀ + T·t`, one for each class of roots, where `t` is a new
// integer parameter `ArbitraryInteger(k)`, as for the diophantine solver
// (`arbitrary-constants.ts`): `sin(x) = 1/2` gives `[π/6 + 2πt, 5π/6 + 2πt]`. Each family holds only
// roots, and together the families hold every root.
//
// A product of factors gives the families of each factor, with the period of
// that factor: `sin(2x)·cos(3x) = 0` gives `πt/2` (the roots of `sin(2x)`)
// and `π/6 + πt/3` (the roots of `cos(3x)`). A polynomial factor gives its
// roots as they are: `(x - 1)·sin(x) = 0` gives `[1, πt]`.
//

/** The roots `root + k·spacing` of an equation, for each integer `k`. */
interface RootFamily {
  /** One root of the family. */
  root: Expression;
  /** The numeric value of `root`, or `NaN` when it is not a real number. */
  value: number;
  /** The distance between two adjacent roots of the family (exact). */
  spacing: Expression;
  /** The numeric value of `spacing` (finite and positive). */
  spacingValue: number;
}

/**
 * The heads that make an entire function of entire operands: a function
 * that has a finite value at each real value of the unknown. `Power` and
 * `Divide` are examined separately.
 */
const ENTIRE_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Square',
  'Exp',
  'Sin',
  'Cos',
  'Haversine',
  'Sinh',
  'Cosh',
]);

/**
 * Return `true` when `node` has a finite value at each real value of
 * `unknown`: it is made of sums, products, powers with a constant
 * non-negative integer exponent, exponentials, `sin` and `cos` (and the
 * other heads of `ENTIRE_HEADS`) of such expressions. `tan(x)` and `1/x` are
 * not. The node `leaf` (when given) counts as an entire function, whatever
 * its head.
 */
function isEntireIn(
  node: Expression,
  unknown: string,
  leaf?: Expression
): boolean {
  if (!node.has(unknown)) return true;
  if (leaf !== undefined && node === leaf) return true;
  if (!isFunction(node)) return true; // the unknown itself
  const op = node.operator;
  if (op === 'Power') {
    if (!node.op2.has(unknown))
      return (
        node.op2.isInteger === true &&
        node.op2.isNonNegative === true &&
        isEntireIn(node.op1, unknown, leaf)
      );
    return (
      !node.op1.has(unknown) &&
      node.op1.isPositive === true &&
      isEntireIn(node.op2, unknown, leaf)
    );
  }
  if (op === 'Divide')
    return !node.op2.has(unknown) && isEntireIn(node.op1, unknown, leaf);
  if (!ENTIRE_HEADS.has(op)) return false;
  return node.ops.every((child) => isEntireIn(child, unknown, leaf));
}

/**
 * The only trig function of `unknown` in `node` (a function of `TRIG_2PI`
 * or `TRIG_PI` whose operand holds the unknown), or `undefined` when there
 * is none, or more than one.
 */
function singleTrigNode(
  node: Expression,
  unknown: string
): Expression | undefined {
  const found: Expression[] = [];
  const visit = (n: Expression): void => {
    if (found.length > 1 || !isFunction(n) || !n.has(unknown)) return;
    if (TRIG_2PI.has(n.operator) || TRIG_PI.has(n.operator)) {
      found.push(n);
      return;
    }
    n.ops.forEach(visit);
  };
  visit(node);
  return found.length === 1 ? found[0] : undefined;
}

/** Return `true` when `expr` holds a number literal that is not exact. */
function hasInexactLiteral(expr: Expression): boolean {
  if (isNumber(expr)) return !expr.isExact;
  return isFunction(expr) && expr.ops.some((op) => hasInexactLiteral(op));
}

/**
 * Return `true` when the roots of `a` and of `b` are the same roots: `b`
 * is `a` plus an integer multiple of `spacing`. Returns `undefined` when
 * this cannot be decided.
 *
 * Exact roots are compared exactly (`sameRootFamily()`). A root that holds
 * a float is compared numerically, because the exact difference of a float
 * and a multiple of π is a small float, not 0. A root that is not a real
 * number (a root with a free parameter, such as `arcsin(a)`) is the same as
 * another root only when the two expressions are the same.
 */
function sameFamilyRoot(
  ce: ComputeEngine,
  a: { root: Expression; value: number },
  b: { root: Expression; value: number },
  spacing: Expression,
  spacingValue: number
): boolean | undefined {
  if (!Number.isFinite(a.value) || !Number.isFinite(b.value))
    return a.root.isSame(b.root);
  const same = sameRootFamily(
    ce,
    a.root,
    a.value,
    b.root,
    b.value,
    spacing,
    spacingValue
  );
  if (same !== undefined) return same;
  if (!hasInexactLiteral(a.root) && !hasInexactLiteral(b.root))
    return undefined;
  const q = (b.value - a.value) / spacingValue;
  return Math.abs(q - Math.round(q)) <= 1e-9;
}

/**
 * The numeric value of a root, or `NaN` when the root is not a real number:
 * it has a free parameter, or an imaginary part.
 */
function realRootValue(root: Expression): number {
  const v = root.N();
  if (v.im !== 0) return NaN;
  return v.re;
}

/**
 * The exact ratio `a / b` of two spacings, or `undefined` when it is not an
 * exact rational number (a spacing holds a float, or the ratio is
 * irrational). Spacings that are only numerically near each other must not
 * be treated as the same: `π` and `π/a` with `a = 2000000001/2000000000`
 * are nearer than any tolerance, but the families `πt` and `πt/a` are
 * different sets of roots.
 */
function exactSpacingRatio(
  ce: ComputeEngine,
  a: Expression,
  b: Expression
): ReturnType<typeof asRational> {
  if (hasInexactLiteral(a) || hasInexactLiteral(b)) return undefined;
  const ratio = ce.function('Divide', [a, b]).evaluate();
  if (!isNumber(ratio) || !ratio.isExact) return undefined;
  return asRational(ratio);
}

/** The largest power of ten that `decimalValueOfLiteral()` writes. */
const MAX_DECIMAL_EXPONENT = 10000;

/**
 * The exact rational value of the decimal that the real float literal `x`
 * holds: the digits that `String()` prints for a machine float (`0.2` is
 * `1/5`, not the binary value of the double), the significand and exponent
 * of a big decimal. `undefined` for a value that is not a finite real
 * number, or whose decimal exponent is larger than `MAX_DECIMAL_EXPONENT` in
 * magnitude.
 */
function decimalValueOfLiteral(x: Expression): [bigint, bigint] | undefined {
  // `isComplex` and not `im !== 0`: the machine value of a very small
  // imaginary part (`1e-800`) is 0.
  if (!isNumber(x) || x.isComplex !== false) return undefined;
  const nv = x.numericValue;
  const big = typeof nv === 'number' ? undefined : nv.bignumRe;
  let n: bigint;
  let e: number;
  if (big !== undefined) {
    if (!big.isFinite()) return undefined;
    n = big.significand;
    e = big.exponent;
  } else {
    const v = x.re;
    if (!Number.isFinite(v)) return undefined;
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(v));
    if (m === null) return undefined;
    const fraction = m[3] ?? '';
    n = BigInt(m[2] + fraction) * (m[1] === '-' ? -1n : 1n);
    e = Number(m[4] ?? 0) - fraction.length;
  }
  // A big decimal can have a very large exponent (`1e1000000000`): its
  // power of ten would be a very large `bigint`.
  if (Math.abs(e) > MAX_DECIMAL_EXPONENT) return undefined;
  return e >= 0 ? [n * 10n ** BigInt(e), 1n] : [n, 10n ** BigInt(-e)];
}

/**
 * `expr` with each float literal written as the exact rational value of its
 * decimal (`decimalValueOfLiteral()`), or `undefined` when a float literal
 * has no such value.
 */
function withExactDecimals(
  ce: ComputeEngine,
  expr: Expression
): Expression | undefined {
  if (isNumber(expr)) {
    if (expr.isExact) return expr;
    const r = decimalValueOfLiteral(expr);
    return r === undefined ? undefined : ce.number(r);
  }
  if (!isFunction(expr) || !hasInexactLiteral(expr)) return expr;
  const ops: Expression[] = [];
  for (const op of expr.ops) {
    const exact = withExactDecimals(ce, op);
    if (exact === undefined) return undefined;
    ops.push(exact);
  }
  return ce.function(expr.operator, ops);
}

/**
 * The exact ratio `a / b` of two coefficients of the unknown in exponents,
 * for `exponentialFactorFamilies()`, as `exactSpacingRatio()` gives it. A
 * float literal in `a` or `b` (`e^(-0.5·t)`) is read as the decimal it
 * holds: `0.2 / 0.5` is `2/5`. Two floats that differ give a ratio other
 * than 1, also when they differ only in the last digit (`0.5` and
 * `0.5000000000001`), so that two distinct rates are never merged.
 */
function exponentCoefficientRatio(
  ce: ComputeEngine,
  a: Expression,
  b: Expression
): ReturnType<typeof asRational> {
  const exactA = withExactDecimals(ce, a);
  const exactB = withExactDecimals(ce, b);
  if (exactA === undefined || exactB === undefined) return undefined;
  return exactSpacingRatio(ce, exactA, exactB);
}

/** Return `true` when the spacings `a` and `b` are the same exact value. */
function sameSpacing(ce: ComputeEngine, a: Expression, b: Expression): boolean {
  if (a.isSame(b)) return true;
  const r = exactSpacingRatio(ce, a, b);
  return r !== undefined && r[0] === r[1];
}

/**
 * Remove from `families` a family that has the same roots as a family
 * before it (the two have the same spacing). Returns `undefined` when this
 * cannot be decided.
 */
function distinctFamilies(
  ce: ComputeEngine,
  families: ReadonlyArray<RootFamily>
): RootFamily[] | undefined {
  const out: RootFamily[] = [];
  for (const f of families) {
    let found = false;
    for (const g of out) {
      const same = sameFamilyRoot(ce, g, f, g.spacing, g.spacingValue);
      if (same === undefined) return undefined;
      if (same) {
        found = true;
        break;
      }
    }
    if (!found) out.push(f);
  }
  return out;
}

/**
 * Write `families` with the fewest families, and give each family its root
 * nearest to 0. Returns `undefined` when two families cannot be compared.
 *
 * - Two families that have the same roots become one.
 * - When the `m` families of a spacing `S` are `n` groups of `n` families
 *   `r, r + S/n, …, r + (n − 1)·S/n`, each group is one family with the
 *   spacing `S/n`: `sin(x) = 0` gives `0 + 2πt` and `π + 2πt`, that is
 *   `πt`. This is exact: each group is the same set of roots as the new
 *   family.
 * - A family whose roots are all in another family is removed: `πt` is in
 *   `πt/2`.
 * - The root of each family is moved into `(−S/2, S/2]`, where `S` is its
 *   spacing: `7π/6 + 2πt` becomes `−5π/6 + 2πt`.
 *
 * The families are sorted by the value of their root. A family whose root
 * is not a real number (it has a free parameter) is not reduced or moved.
 */
function reduceRootFamilies(
  ce: ComputeEngine,
  families: ReadonlyArray<RootFamily>
): RootFamily[] | undefined {
  // Group the families by spacing. Two spacings are in one group only when
  // they are exactly the same (`sameSpacing()`).
  const groups: RootFamily[][] = [];
  for (const f of families) {
    const group = groups.find((g) => sameSpacing(ce, g[0].spacing, f.spacing));
    if (group) group.push({ ...f, spacing: group[0].spacing });
    else groups.push([f]);
  }

  let out: RootFamily[] = [];
  for (const group of groups) {
    let classes = distinctFamilies(ce, group);
    if (classes === undefined) return undefined;
    if (classes.every((f) => Number.isFinite(f.value))) {
      const { spacing, spacingValue } = classes[0];
      for (
        let n = Math.min(classes.length, MAX_ROOT_SET_DIVISOR);
        n >= 2;
        n--
      ) {
        if (classes.length % n !== 0) continue;
        const shorter = ce
          .function('Divide', [spacing, ce.number(n)])
          .evaluate();
        const reduced = distinctFamilies(
          ce,
          classes.map((f) => ({
            ...f,
            spacing: shorter,
            spacingValue: spacingValue / n,
          }))
        );
        if (reduced === undefined) return undefined;
        if (reduced.length * n === classes.length) {
          classes = reduced;
          break;
        }
      }
    }
    out.push(...classes);
  }

  // Remove a family whose roots are all in another family: its spacing is
  // an integer multiple of the spacing of the other family, and its root is
  // in the other family.
  out = out.filter(
    (f) =>
      !out.some((g) => {
        if (g === f || !Number.isFinite(f.value) || !Number.isFinite(g.value))
          return false;
        // The ratio of the spacings must be an exact integer: a ratio that is
        // only numerically near an integer does not show that `f` is in `g`.
        const ratio = exactSpacingRatio(ce, f.spacing, g.spacing);
        if (
          ratio === undefined ||
          Number(ratio[1]) !== 1 ||
          Number(ratio[0]) < 2
        )
          return false;
        return sameFamilyRoot(ce, g, f, g.spacing, g.spacingValue) === true;
      })
  );

  // Move each root into `(−S/2, S/2]`.
  out = out.map((f) => {
    if (!Number.isFinite(f.value)) return f;
    const k = Math.floor(0.5 - f.value / f.spacingValue + 1e-9);
    if (k === 0) return f;
    const root = ce
      .function('Add', [
        f.root,
        ce.function('Multiply', [ce.number(k), f.spacing]),
      ])
      .evaluate();
    return { ...f, root, value: f.value + k * f.spacingValue };
  });

  const key = (f: RootFamily) =>
    Number.isFinite(f.value) ? f.value : Infinity;
  return out.sort((p, q) => key(p) - key(q));
}

/**
 * The families of roots of the periodic equation `body = 0`, given its
 * principal roots `roots` (the roots that `findUnivariateRoots()` gave).
 * `terms` are the trig terms of `body` (`analyzePeriodic()`). Returns
 * `undefined` when the families cannot be shown to hold every root.
 *
 * The principal roots are not always one root for each family with the
 * period `T` of the equation: for `sin(2x)/cos(x) = 0` (period 2π) the
 * root finder gives `0` from the roots `0` and `π/2` of `sin(2x)` (period
 * π), and the root `π` is in no family `0 + 2πt`. Thus the roots in one
 * period are found and checked first:
 *
 * - When the unknown is in one trig function only, that function has a
 *   linear argument, and `body` is an entire
 *   function of that trig function (`isEntireIn()`), such as
 *   `sin(x) - a` or `cos(2x)^2 - 1/4`, the root finder inverts the trig
 *   function for a full period, and no root is rejected: the principal
 *   roots are one root of each family. This also applies when `body` has a
 *   free parameter (`sin(x) = a`).
 * - Otherwise `body` must have no free parameter. The principal roots are
 *   expanded into all the roots in a window of length `T`, and a numeric
 *   scan with an interval proof shows that the window has no other root
 *   (`expandPeriodicRoots()`). Each root of the window gives a family with
 *   the spacing `T`.
 */
function periodicEquationFamilies(
  ce: ComputeEngine,
  equation: Expression,
  body: Expression,
  unknown: string,
  terms: TrigTerm[],
  roots: ReadonlyArray<Expression>,
  userRule: boolean
): RootFamily[] | undefined {
  const period = combinedPeriod(ce, terms);
  if (
    period === undefined ||
    !Number.isFinite(period.value) ||
    period.value <= 0
  )
    return undefined;
  const family = (root: Expression): RootFamily => ({
    root,
    value: realRootValue(root),
    spacing: period.expr,
    spacingValue: period.value,
  });

  // The root finder inverts the trig function for a full period only when
  // its argument is linear. For a periodic argument (`sin(sin(x))`), the
  // argument can take values in more than one period of the trig function
  // (`hasNestedPeriodicHead()`), and the roots are checked in a window below.
  const trig = singleTrigNode(body, unknown);
  if (
    trig !== undefined &&
    !hasNestedPeriodicHead(trig, unknown) &&
    isEntireIn(body, unknown, trig)
  )
    return roots.map((r) => family(r));

  if (!body.unknowns.every((u) => u === unknown)) return undefined;
  // The window starts at an irrational fraction of the period, so that a
  // root is not likely to be at an end of the window.
  const lo = -0.4142 * period.value;
  const window = ce.function('Interval', [
    ce.number(lo),
    ce.number(lo + period.value),
  ]);
  const members = expandPeriodicRoots(
    ce,
    equation,
    body,
    unknown,
    window,
    roots,
    userRule
  );
  if (!Array.isArray(members) || members.length === 0) return undefined;
  return members.map((r) => family(r));
}

/**
 * The families of roots of a periodic equation with no domain, or over the
 * real or the complex numbers (see the comment at the start of this
 * section).
 *
 * `roots` are the roots that `findUnivariateRoots()` gave for `equation`
 * (an `Equal`, or an expression read as `= 0`), with no restriction of the
 * unknown. `solveFactor` gives the roots of a factor of the equation, with
 * the statistics of the root finder.
 *
 * Returns:
 * - `{ periodic: false, roots }` when the equation has no trig function of
 *   the unknown: `roots` is the answer;
 * - `{ periodic: true, roots }` with the families, and the roots of the
 *   polynomial factors that are in no family;
 * - `undefined` when the families cannot be shown to hold every root, and
 *   the `Solve` stays unevaluated. This is the case when the unknown is
 *   also outside a trig function in a factor that is not a polynomial
 *   (`x·sin(x) - x`, `sin(x)/x`), when the unknown has a type narrower than
 *   `real` or an assumption (a family cannot express a restriction), when
 *   a user binding shadows `Pi` (the period would hold the library π), and
 *   when the periods of the trig functions of one factor have no common
 *   multiple.
 *
 * Each factor of a product gives its own families when every periodic
 * factor is an entire function (`isEntireIn()`), or when there is only one
 * periodic factor. Otherwise a factor can be undefined at a root of
 * another factor (`cos(x)·tan(x)` at `π/2`), and the families are those of
 * the whole product, with its period.
 */
function rootFamilies(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>,
  userRule: boolean,
  solveFactor: (
    factor: Expression,
    stats: {
      candidates: boolean;
      undecided: boolean;
      partial: boolean;
      userRule: boolean;
    }
  ) => ReadonlyArray<Expression>
):
  | { periodic: false }
  | { periodic: true; families: RootFamily[]; isolated: Expression[] }
  | undefined {
  const { predBody, isEquation } = classifyPredicate(equation);
  if (!isEquation) return { periodic: false };
  const allTerms = trigTerms(predBody, unknown);
  if (allTerms === undefined) return undefined;
  if (allTerms.length === 0) return { periodic: false };

  // A family ranges over the real line: it cannot express a type narrower
  // than `real` or an assumption about the unknown.
  if (!isSubtype('real', unknownType(ce, unknown).type)) return undefined;
  for (const [fact, records] of contextAssumptions(ce).entries())
    if (isFactTrue(records) && fact.unknowns.includes(unknown))
      return undefined;
  // In radians, the period is a multiple of the library π, which a user
  // binding of `Pi` would replace after a JSON round trip.
  if (halfTurnAngle(ce).has('Pi') && shadowsLibraryName(ce, 'Pi'))
    return undefined;

  // Classify the factors of the residual.
  type PeriodicFactor = {
    base: Expression;
    terms: TrigTerm[];
    hasRoots: boolean;
    entire: boolean;
  };
  const periodic: PeriodicFactor[] = [];
  let hasPolynomial = false;
  const factors = isFunction(predBody, 'Multiply') ? predBody.ops : [predBody];
  for (const factor of factors) {
    if (!factor.has(unknown)) continue;
    let base = factor;
    let hasRoots = true;
    if (isFunction(factor, 'Power') && !factor.op2.has(unknown)) {
      // `fⁿ` has the roots of `f` when `n` is a positive integer, and no
      // root (only the poles of `f`) when `n ≤ 0`.
      const n = factor.op2;
      if (n.isInteger === true && n.isPositive === true) base = factor.op1;
      else if (n.isNonPositive === true) {
        base = factor.op1;
        hasRoots = false;
      } else return undefined;
    }
    const factorTrig = trigTerms(base, unknown);
    if (factorTrig === undefined) return undefined;
    if (factorTrig.length === 0) {
      // A factor with no trig function: its roots are a finite list, and it
      // must have a value everywhere.
      if (!hasRoots || getPolynomialCoefficients(base, unknown) === null)
        return undefined;
      hasPolynomial = true;
      continue;
    }
    const terms = analyzePeriodic(base, unknown);
    if (terms === undefined) return undefined;
    periodic.push({
      base,
      terms,
      hasRoots,
      entire: hasRoots && isEntireIn(base, unknown),
    });
  }

  const families: RootFamily[] = [];
  if (periodic.length === 1 || periodic.every((p) => p.entire)) {
    for (const p of periodic) {
      if (!p.hasRoots) continue;
      let factorRoots = roots;
      if (p.base !== predBody) {
        const stats = {
          candidates: false,
          undecided: false,
          partial: false,
          userRule: false,
        };
        factorRoots = solveFactor(p.base, stats);
        if (partialRootListReason(p.base, unknown, factorRoots, stats))
          return undefined;
        // A factor with no root: the empty list must be a decision.
        if (factorRoots.length === 0) {
          if (stats.candidates && !stats.undecided && !stats.userRule) continue;
          return undefined;
        }
      }
      const found = periodicEquationFamilies(
        ce,
        p.base === predBody ? equation : p.base,
        p.base,
        unknown,
        p.terms,
        factorRoots,
        userRule
      );
      if (found === undefined) return undefined;
      families.push(...found);
    }
  } else {
    // The whole product, with the common period of its factors.
    if (hasPolynomial) return undefined;
    const found = periodicEquationFamilies(
      ce,
      equation,
      predBody,
      unknown,
      periodic.flatMap((p) => p.terms),
      roots,
      userRule
    );
    if (found === undefined) return undefined;
    families.push(...found);
  }

  const reduced = reduceRootFamilies(ce, families);
  if (reduced === undefined) return undefined;

  // The roots of the polynomial factors that are in no family.
  const isolated: Expression[] = [];
  for (const root of roots) {
    const r = { root, value: realRootValue(root) };
    let inFamily = false;
    for (const f of reduced) {
      const same = sameFamilyRoot(ce, f, r, f.spacing, f.spacingValue);
      if (same === undefined) return undefined;
      if (same) {
        inFamily = true;
        break;
      }
    }
    if (!inFamily && !isolated.some((o) => o.isSame(root))) isolated.push(root);
  }
  return { periodic: true, families: reduced, isolated };
}

/**
 * The roots that the equations `equations` in `x` have in common, when one
 * of them has a trig function of `x` and none is a polynomial equation (see
 * `commonRoots()`): a list of families of roots with a fresh integer
 * parameter. `[sin(2x) = 0, cos(x) = -1]` gives `[π + 2πt]`.
 *
 * Each equation must be periodic (`analyzePeriodic()`), and the periods of
 * all the trig terms must have a common multiple `T`. The families of the
 * first equation whose roots are all known (`rootFamilies()`) hold all the
 * common roots. Each family `r + S·t` of that equation has `T/S` roots in a
 * period `T`. A root that every equation accepts gives a family with the
 * spacing `T`, as every equation repeats with the period `T`.
 *
 * Returns `'undecided'` when there is no such answer, or when an equation
 * evaluates to neither `True` nor `False` at a root.
 */
function periodicCommonRoots(
  ce: ComputeEngine,
  equations: ReadonlyArray<Expression>,
  x: string
): Expression[] | 'undecided' {
  const allTerms: TrigTerm[] = [];
  for (const eq of equations) {
    const terms = analyzePeriodic(classifyPredicate(eq).predBody, x);
    if (terms === undefined) return 'undecided';
    allTerms.push(...terms);
  }
  const period = combinedPeriod(ce, allTerms);
  if (
    period === undefined ||
    !Number.isFinite(period.value) ||
    period.value <= 0
  )
    return 'undecided';

  for (const source of equations) {
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
    };
    const found = findUnivariateRoots(source, x, 0, undefined, stats);
    if (partialRootListReason(source, x, found, stats) !== undefined) continue;
    if (found.length === 0) {
      return stats.candidates && !stats.undecided && !stats.userRule
        ? []
        : 'undecided';
    }
    const result = rootFamilies(
      ce,
      source,
      x,
      found,
      stats.userRule,
      (factor, factorStats) =>
        findUnivariateRoots(factor, x, 0, undefined, factorStats)
    );
    if (result === undefined || !result.periodic) return 'undecided';
    if (result.isolated.length > 0) return 'undecided';

    const families: RootFamily[] = [];
    for (const f of result.families) {
      if (!Number.isFinite(f.value)) return 'undecided';
      // The period `T` must be an exact integer multiple `n·S` of the
      // spacing `S` of the family: then `n` members of the family hold all
      // its roots, modulo `T`.
      const ratio = exactSpacingRatio(ce, period.expr, f.spacing);
      if (ratio === undefined || Number(ratio[1]) !== 1) return 'undecided';
      const n = Number(ratio[0]);
      if (n < 1 || n > 64) return 'undecided';
      for (let k = 0; k < n; k++) {
        const member =
          k === 0
            ? f.root
            : ce
                .function('Add', [
                  f.root,
                  ce.function('Multiply', [ce.number(k), f.spacing]),
                ])
                .evaluate();
        let keep = true;
        for (const eq of equations) {
          if (eq === source) continue;
          const value = sym(eq.subs({ [x]: member }).evaluate());
          if (value === 'False') {
            keep = false;
            break;
          }
          if (value !== 'True') return 'undecided';
        }
        if (keep)
          families.push({
            root: member,
            value: realRootValue(member),
            spacing: period.expr,
            spacingValue: period.value,
          });
      }
    }
    const reduced = reduceRootFamilies(ce, families);
    if (reduced === undefined) return 'undecided';
    const t = arbitraryIntegers(ce, ce.function('List', [...equations]), 1)[0];
    return reduced.map((f) => familyExpression(ce, f, t));
  }
  return 'undecided';
}

/**
 * The roots of `Or(a, b, …)` in `x` when an alternative has a trig function
 * of `x`: the union of the families of roots (`rootFamilies()`) and of the
 * other roots of each alternative, with one fresh integer parameter.
 * `sin(x) = 0 ∨ x = 2` gives `[2, πt]`.
 *
 * Each alternative must be an equation whose roots are all known, as in
 * `rootsOfAlternatives()`. Returns `undefined` when there is no such answer.
 */
function alternativeRootFamilies(
  ce: ComputeEngine,
  alternatives: Expression,
  x: string
): Expression[] | undefined {
  const families: RootFamily[] = [];
  const others: Expression[] = [];
  if (!isFunction(alternatives)) return undefined;
  for (const alt of alternatives.ops) {
    if (!isFunction(alt, 'Equal') && !alt.type.matches('number'))
      return undefined;
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
    };
    const found = findUnivariateRoots(alt, x, 0, undefined, stats);
    if (partialRootListReason(alt, x, found, stats) !== undefined)
      return undefined;
    if (found.length === 0) {
      // Only a decided empty list (not the free parameter of an identity).
      const answer = emptyRootsAnswer(ce, alt, x, stats, false);
      if (isFunction(answer, 'List') && answer.nops === 0) continue;
      return undefined;
    }
    const result = rootFamilies(
      ce,
      alt,
      x,
      found,
      stats.userRule,
      (factor, factorStats) =>
        findUnivariateRoots(factor, x, 0, undefined, factorStats)
    );
    if (result === undefined) return undefined;
    if (!result.periodic) {
      const kept = filterRootsByAssumptions(ce, found, x);
      if (kept === undefined) return undefined;
      others.push(...kept);
      continue;
    }
    families.push(...result.families);
    others.push(...result.isolated);
  }
  const reduced = reduceRootFamilies(ce, families);
  if (reduced === undefined) return undefined;
  const isolated: Expression[] = [];
  for (const root of others) {
    if (isolated.some((r) => r.isSame(root))) continue;
    const r = { root, value: realRootValue(root) };
    let inFamily = false;
    for (const f of reduced) {
      const same = sameFamilyRoot(ce, f, r, f.spacing, f.spacingValue);
      if (same === undefined) return undefined;
      if (same) {
        inFamily = true;
        break;
      }
    }
    if (!inFamily) isolated.push(root);
  }
  const t = arbitraryIntegers(ce, alternatives, 1)[0];
  return [...isolated, ...reduced.map((f) => familyExpression(ce, f, t))];
}

/**
 * The expression of the roots of `family` with the integer parameter `t` (an
 * `ArbitraryInteger` call):
 * `root + spacing·t`. A root `If(guard, r)` gives
 * `If(guard, r + spacing·t)`.
 */
function familyExpression(
  ce: ComputeEngine,
  family: RootFamily,
  t: Expression
): Expression {
  const step = ce.function('Multiply', [family.spacing, t]);
  const withStep = (root: Expression): Expression =>
    root.isSame(0) ? step : ce.function('Add', [root, step]);
  const { root } = family;
  const restriction = restrictionParts(root);
  return restriction !== undefined
    ? ce.function('If', [restriction.condition, withStep(restriction.value)])
    : withStep(root);
}

/**
 * The answer of `Solve` for the equation `equation` in `unknown`, with no
 * domain or over the real or the complex numbers, given the roots `roots`
 * of the root finder: for a periodic equation, the list of its families of
 * roots with a fresh integer parameter (`rootFamilies()`), else `roots`.
 * `periodic` tells which. Returns `undefined` when there is no answer.
 *
 * `solveFactor` gives the roots of a factor of a product (by default,
 * `findUnivariateRoots()`).
 */
function periodicRootFamilies(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>,
  userRule = false,
  solveFactor?: (
    factor: Expression,
    stats: {
      candidates: boolean;
      undecided: boolean;
      partial: boolean;
      userRule: boolean;
    }
  ) => ReadonlyArray<Expression>
): { periodic: boolean; roots: Expression[] } | undefined {
  const result = rootFamilies(
    ce,
    equation,
    unknown,
    roots,
    userRule,
    solveFactor ??
      ((factor, stats) =>
        findUnivariateRoots(factor, unknown, 0, undefined, stats))
  );
  if (result === undefined) return undefined;
  if (!result.periodic) return { periodic: false, roots: [...roots] };
  const t = arbitraryIntegers(ce, equation, 1)[0];
  return {
    periodic: true,
    roots: [
      ...result.isolated,
      ...result.families.map((f) => familyExpression(ce, f, t)),
    ],
  };
}

//
// ─── Root families of an exponential equation over the complex numbers ─────
//
// For a complex `z`, `b^z = e^(z·ln b)` repeats with the period `2πi/ln b`:
// `e^x = 2` has the roots `ln 2 + 2πik`, and `e^x = -1` the roots
// `πi + 2πik`, for each integer `k`. The root templates of `solve.ts` give
// only the real root (`ln 2`), or no root. With no domain or over
// `ComplexNumbers`, for an unknown that is not declared real, an equation
// in which the unknown is in an exponent or in a hyperbolic function (a sum
// of exponentials) gets its families of roots from
// `exponentialRootFamilies()`, or no answer.
//

/** The hyperbolic functions, which `withExponentials()` rewrites. */
const HYPERBOLIC_HEADS = new Set([
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
]);

/**
 * Return `true` when `unknown` is in an exponent of `expr` (`e^x`, `2^x`,
 * `x^x`) or in the argument of a hyperbolic function (`sinh(x)`).
 */
export function hasExponentialOf(expr: Expression, unknown: string): boolean {
  if (!isFunction(expr) || !expr.has(unknown)) return false;
  const op = expr.operator;
  if (op === 'Exp' || HYPERBOLIC_HEADS.has(op)) return true;
  if (op === 'Power' && expr.op2.has(unknown)) return true;
  return expr.ops.some((child) => hasExponentialOf(child, unknown));
}

/**
 * `expr` with each hyperbolic function of `unknown` written with
 * exponentials (`sinh(g)` is `(e^g - e^(-g))/2`, `tanh(g)` is
 * `(e^(2g) - 1)/(e^(2g) + 1)`), and each `Exp(g)` written as `e^g`. A
 * quotient has no negative power of `e^g`, so that its denominator is a
 * polynomial in `e^g` (`exponentialFactorFamilies()`).
 */
function withExponentials(
  ce: ComputeEngine,
  expr: Expression,
  unknown: string
): Expression {
  if (!isFunction(expr) || !expr.has(unknown)) return expr;
  const ops = expr.ops.map((op) => withExponentials(ce, op, unknown));
  const op = expr.operator;
  if (op === 'Exp' && ops.length === 1) return ce.E.pow(ops[0]);
  if (HYPERBOLIC_HEADS.has(op) && ops.length === 1) {
    const p = ce.E.pow(ops[0]);
    const m = ce.E.pow(ops[0].neg());
    const p2 = ce.E.pow(ops[0].mul(2));
    if (op === 'Sinh') return p.sub(m).div(2);
    if (op === 'Cosh') return p.add(m).div(2);
    if (op === 'Tanh') return p2.sub(ce.One).div(p2.add(ce.One));
    if (op === 'Coth') return p2.add(ce.One).div(p2.sub(ce.One));
    if (op === 'Sech') return p.mul(2).div(p2.add(ce.One));
    return p.mul(2).div(p2.sub(ce.One));
  }
  if (ops.every((o, i) => o === expr.ops[i])) return expr;
  return ce.function(op, ops);
}

/** A power `base^(a·x + d)` of a constant base, with `x` the unknown. */
type ExponentialNode = {
  node: Expression;
  base: Expression;
  a: Expression;
  d: Expression;
};

/**
 * Add to `out` each power of `expr` whose exponent holds `unknown`. Returns
 * `false` when such a power has a base that holds `unknown`, or an exponent
 * that is not linear in `unknown`.
 */
function exponentialNodes(
  expr: Expression,
  unknown: string,
  out: ExponentialNode[]
): boolean {
  if (!isFunction(expr) || !expr.has(unknown)) return true;
  if (expr.operator === 'Power' && expr.op2.has(unknown)) {
    if (expr.op1.has(unknown)) return false;
    const coeffs = getPolynomialCoefficients(expr.op2, unknown);
    if (coeffs === null || coeffs.length !== 2) return false;
    out.push({ node: expr, base: expr.op1, a: coeffs[1], d: coeffs[0] });
    return true;
  }
  return expr.ops.every((op) => exponentialNodes(op, unknown, out));
}

/** The largest exponent of a power of `u` in `exponentialFactorFamilies()`. */
const MAX_EXPONENTIAL_DEGREE = 64;

/**
 * The largest common denominator `L` of the ratios of the coefficients of
 * the unknown in `exponentialFactorFamilies()`.
 */
const MAX_EXPONENT_DENOMINATOR = 64;

/**
 * Return `true` when each power in `expr` whose base holds `u` has a
 * constant integer exponent of at most `MAX_EXPONENTIAL_DEGREE` in
 * magnitude.
 */
function hasSmallPowers(expr: Expression, u: string): boolean {
  if (!isFunction(expr) || !expr.has(u)) return true;
  if (expr.operator === 'Power' && expr.op1.has(u)) {
    const n = expr.op2.re;
    if (
      expr.op2.has(u) ||
      !Number.isInteger(n) ||
      Math.abs(n) > MAX_EXPONENTIAL_DEGREE
    )
      return false;
  }
  return expr.ops.every((op) => hasSmallPowers(op, u));
}

/** `expr` with each node of `nodes` replaced by its replacement. */
function replaceNodes(
  ce: ComputeEngine,
  expr: Expression,
  nodes: ReadonlyArray<[Expression, Expression]>
): Expression {
  for (const [node, replacement] of nodes)
    if (node === expr) return replacement;
  if (!isFunction(expr)) return expr;
  const ops = expr.ops.map((op) => replaceNodes(ce, op, nodes));
  if (ops.every((o, i) => o === expr.ops[i])) return expr;
  return ce.function(expr.operator, ops);
}

/**
 * The principal value of the logarithm of the complex number `u`:
 * `ln|u| + i·arg(u)`, with `arg(u)` in `(-π, π]`. `ln 2`, `ln 2 + iπ` for
 * `-2`, `iπ/2` for `i`. A form that is not checked numerically stays
 * `Ln(u)`, which is the principal value too.
 */
function principalLog(ce: ComputeEngine, u: Expression): Expression {
  const ln = ce.function('Ln', [u]);
  if (u.isPositive === true) return ln;
  if (u.isNegative === true)
    return ce
      .function('Add', [ce.function('Ln', [u.neg()]), ce.I.mul(ce.Pi)])
      .evaluate();
  if (u.unknowns.length > 0) return ln;
  const parts = ce
    .function('Add', [
      ce.function('Ln', [ce.function('Abs', [u])]),
      ce.I.mul(ce.function('Arg', [u])),
    ])
    .evaluate();
  if (parts.has('Arg') || parts.has('Argument')) return ln;
  const a = parts.N();
  const b = ln.N();
  if (
    !Number.isFinite(a.re) ||
    !Number.isFinite(a.im) ||
    Math.abs(a.re - b.re) > 1e-9 * Math.max(1, Math.abs(b.re)) ||
    Math.abs(a.im - b.im) > 1e-9 * Math.max(1, Math.abs(b.im))
  )
    return ln;
  return parts;
}

/**
 * The families of the roots of `factor` in `unknown`, a factor in which
 * `unknown` is only in powers `bᵍ` of one constant base `b` (`e`, or a
 * positive real number other than 1), each with an exponent `g = aᵢ·x + dᵢ`
 * linear in `unknown`, where the ratios of the coefficients `aᵢ` are
 * rational numbers (a float is read as the decimal it holds:
 * `exponentCoefficientRatio()`). With `a₀` the coefficient of the first
 * power (made positive when its sign is known) and `L` the least common
 * denominator of the ratios `aᵢ/a₀`, each power is `b^dᵢ·uⁿⁱ`, with `u = b^(a₀·x/L)` and
 * the integer `nᵢ = L·aᵢ/a₀`. The factor is then a rational function
 * `N(u)/D(u)`, and each root `uⱼ` of the polynomial `N` where `uⱼ ≠ 0` and
 * `D(uⱼ) ≠ 0` gives the family `x = (Ln uⱼ + 2πik)·L/(a₀·ln b)`
 * (`principalLog()`). The coefficient `a₀` must be known to be nonzero.
 *
 * Returns an empty list when the factor has no root (`e^x`, `tanh(x) - 1`),
 * and `undefined` when the factor is not of this form or its roots are not
 * all known.
 */
function exponentialFactorFamilies(
  ce: ComputeEngine,
  factor: Expression,
  unknown: string
): { root: Expression; spacing: Expression }[] | undefined {
  const nodes: ExponentialNode[] = [];
  if (!exponentialNodes(factor, unknown, nodes) || nodes.length === 0)
    return undefined;
  const base = nodes[0].base;
  const natural = isLibraryConstant(base, 'ExponentialE');
  if (!natural && (base.isPositive !== true || base.isEqual(1) !== false))
    return undefined;
  if (!nodes.every((n) => n.base.isSame(base))) return undefined;
  // `u = e^x` and not `e^(-x)` for `sinh(x)`: the roots are then written
  // with `ln uⱼ` and not `-ln uⱼ`.
  const a0 = nodes[0].a.isNegative === true ? nodes[0].a.neg() : nodes[0].a;
  if (a0.isEqual(0) !== false) return undefined;
  const ratios: [number, number][] = [];
  for (const n of nodes) {
    const r = exponentCoefficientRatio(ce, n.a, a0);
    if (r === undefined) return undefined;
    const [num, den] = [Number(r[0]), Number(r[1])];
    if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || den === 0)
      return undefined;
    ratios.push([num, den]);
  }
  const gcd = (p: number, q: number): number => (q === 0 ? p : gcd(q, p % q));
  let lcd = 1;
  for (const [, den] of ratios)
    lcd = (lcd * Math.abs(den)) / gcd(lcd, Math.abs(den));
  if (lcd > MAX_EXPONENT_DENOMINATOR) return undefined;

  // When each exponent is `aᵢ·(x + c)` for one constant `c`
  // (`2e^(3x + 1) = 5`), `u = b^(a₀·(x + c)/L)`, and the roots are written
  // with `x + c`: `(ln(5/2) + 2πik)/3 - 1/3`. Else each power is
  // `b^dᵢ·uⁿⁱ`.
  const c = nodes[0].d.div(nodes[0].a).evaluate();
  const shared = nodes.every(
    (n) => n.d.sub(n.a.mul(c)).evaluate().isEqual(0) === true
  );

  const uName = temporaryUnknownName(factor, unknown);
  if (uName === undefined) return undefined;
  // `u` is declared in a new scope, so that an outer value or type of the
  // name does not apply to it.
  ce.pushScope();
  try {
    ce.declare(uName, 'complex');
    const u = ce.symbol(uName);
    const replaced = replaceNodes(
      ce,
      factor,
      nodes.map((n, i) => {
        const power = u.pow((ratios[i][0] * lcd) / ratios[i][1]);
        if (shared || n.d.isSame(0)) return [n.node, power];
        return [n.node, base.pow(n.d).mul(power)];
      })
    );
    if (replaced.has(unknown)) return undefined;
    // The expansion below is dense: a large power of `u`, or of a sum that
    // holds `u` (`(1 + e^(64x))^1000000`), would make a polynomial of a very
    // large degree.
    if (!hasSmallPowers(replaced, uName)) return undefined;
    // Multiplied by `u^m`, the factor has no negative power of `u`: its roots
    // are the same, since `u ≠ 0`.
    const m = Math.max(0, ...ratios.map(([num, den]) => (-num * lcd) / den));
    const [numerator, d] = together(
      expand(m === 0 ? replaced : replaced.mul(u.pow(m)))
    ).numeratorDenominator;
    const n = expand(numerator);
    const denominator = expand(d);
    if (getPolynomialCoefficients(n, uName) === null) return undefined;
    if (getPolynomialCoefficients(denominator, uName) === null)
      return undefined;
    if (!n.has(uName)) return n.isEqual(0) === false ? [] : undefined;
    const stats = {
      candidates: false,
      undecided: false,
      partial: false,
      userRule: false,
      complexRootRemoved: false,
    };
    const uRoots = findUnivariateRoots(n, uName, 0, undefined, stats);
    if (
      uRoots.length === 0 ||
      stats.complexRootRemoved ||
      partialRootListReason(n, uName, uRoots, stats) !== undefined
    )
      return undefined;

    // u = b^(s·x), with s = a₀/L
    const scale = a0.div(lcd);
    const lnBase = natural ? ce.One : ce.function('Ln', [base]);
    const spacing = ce
      .number(2)
      .mul(ce.Pi)
      .mul(ce.I)
      .div(scale.mul(lnBase))
      .evaluate();
    const families: { root: Expression; spacing: Expression }[] = [];
    for (const ur of uRoots) {
      if (ur.has(uName) || isRestriction(ur)) return undefined;
      const zero = ur.isEqual(0);
      if (zero === true) continue;
      if (zero !== false) return undefined;
      if (denominator.has(uName)) {
        const pole = denominator
          .subs({ [uName]: ur })
          .evaluate()
          .isEqual(0);
        if (pole === true) continue;
        if (pole !== false) return undefined;
      }
      const log =
        !natural && ur.isPositive === true
          ? ce.function('Log', [ur, base])
          : principalLog(ce, ur).div(lnBase);
      const root = log.div(scale);
      families.push({
        root: (shared && !c.isSame(0) ? root.sub(c) : root).evaluate(),
        spacing,
      });
    }
    return families;
  } finally {
    ce.popScope();
  }
}

/**
 * The answer of `Solve` for the equation `equation` (an `Equal`, or an
 * expression read as `= 0`) in `unknown` over the complex numbers, when
 * `unknown` is in an exponent or in a hyperbolic function
 * (`hasExponentialOf()`): the families of roots of each exponential factor
 * (`exponentialFactorFamilies()`) with a fresh integer parameter, and the
 * roots of each polynomial factor that are in no family. `solveFactor`
 * gives the roots of a polynomial factor.
 *
 * `periodic` is `true` when the list holds a family. Returns `undefined`
 * when the roots are not all known: a factor is neither polynomial nor
 * exponential (`x·e^x - 1`, `e^(x²) - 2`, `sin(x)·e^x`), an exponential
 * factor has a pole and there is another factor, or an assumption is about
 * `unknown` (a family cannot express a restriction).
 */
export function exponentialRootFamilies(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  solveFactor: (
    factor: Expression,
    stats: {
      candidates: boolean;
      undecided: boolean;
      partial: boolean;
      userRule: boolean;
      complexRootRemoved: boolean;
    }
  ) => ReadonlyArray<Expression>
): { periodic: boolean; roots: Expression[] } | undefined {
  const { predBody, isEquation } = classifyPredicate(equation);
  if (!isEquation) return undefined;
  // A family ranges over the complex plane: it cannot express a type
  // narrower than `complex` (`imaginary`) or an assumption about the
  // unknown.
  if (!isSubtype('complex', unknownType(ce, unknown).type)) return undefined;
  for (const [fact, records] of contextAssumptions(ce).entries())
    if (isFactTrue(records) && fact.unknowns.includes(unknown))
      return undefined;
  // A Lambert form `(a·x + b)·e^(c·x + d) = r`: every root is a value of a
  // branch of `LambertW`, `W_t(z)/scale − shift` for an integer `t`
  // (`lambertWForm()`). The forms with `x^n`, `n > 1`, have `n` roots for each
  // branch and are not given.
  const lambert = lambertWForm(predBody, unknown);
  if (lambert !== null && lambert.n === 1) {
    const t = arbitraryIntegers(ce, equation, 1)[0];
    return {
      periodic: true,
      roots: [
        ce.function('Subtract', [
          ce.function('Divide', [
            ce.function('LambertW', [lambert.z, t]),
            lambert.scale,
          ]),
          lambert.shift,
        ]),
      ],
    };
  }
  const body = withExponentials(ce, predBody, unknown);
  const factors = isFunction(body, 'Multiply') ? body.ops : [body];
  const withUnknown = factors.filter((f) => f.has(unknown));
  // The residual has no unknown (`e^x = e^x` is `0 = 0`): an identity or a
  // contradiction, which `emptyRootsAnswer()` decides for a polynomial only.
  if (withUnknown.length === 0) return undefined;

  const families: { root: Expression; spacing: Expression }[] = [];
  const polynomialRoots: Expression[] = [];
  for (const factor of withUnknown) {
    // `fⁿ` has the roots of `f` when `n` is a positive integer.
    let f = factor;
    if (isFunction(factor, 'Power') && !factor.op2.has(unknown)) {
      if (factor.op2.isInteger !== true || factor.op2.isPositive !== true)
        return undefined;
      f = factor.op1;
    }
    if (!hasExponentialOf(f, unknown)) {
      if (getPolynomialCoefficients(f, unknown) === null) return undefined;
      const stats = {
        candidates: false,
        undecided: false,
        partial: false,
        userRule: false,
        complexRootRemoved: false,
      };
      const roots = solveFactor(f, stats);
      if (
        stats.complexRootRemoved ||
        partialRootListReason(f, unknown, roots, stats) !== undefined
      )
        return undefined;
      if (roots.length === 0 && polynomialDegree(f, unknown) > 0)
        return undefined;
      polynomialRoots.push(...roots);
      continue;
    }
    // A pole of this factor can be a root of another factor.
    if (withUnknown.length > 1 && f.denominator.has(unknown)) return undefined;
    const found = exponentialFactorFamilies(ce, f, unknown);
    if (found === undefined) return undefined;
    families.push(...found);
  }

  // Each family root must make the equation 0 when it is a number.
  for (const family of families) {
    for (const k of [0, 1]) {
      const value = family.root.add(family.spacing.mul(k));
      if (value.unknowns.length > 0) break;
      const residual = predBody.subs({ [unknown]: value }).N();
      if (!isNumber(residual)) return undefined;
      const r = Math.hypot(residual.re, residual.im);
      if (!(r <= 1e-8)) return undefined;
    }
  }

  // The roots of the polynomial factors that are in no family.
  const isolated: Expression[] = [];
  for (const root of polynomialRoots) {
    const inFamily = families.some(
      (f) => root.sub(f.root).div(f.spacing).evaluate().isInteger === true
    );
    if (!inFamily && !isolated.some((o) => o.isSame(root))) isolated.push(root);
  }
  if (families.length === 0) return { periodic: false, roots: isolated };
  const t = arbitraryIntegers(ce, equation, 1)[0];
  return {
    periodic: true,
    roots: [
      ...isolated,
      ...families.map((f) =>
        familyExpression(
          ce,
          { root: f.root, value: NaN, spacing: f.spacing, spacingValue: NaN },
          t
        )
      ),
    ],
  };
}

/**
 * The result of an interval evaluation of a real function over a cell
 * `[lo, hi]`, as the `interval-js` compilation target gives it
 * (`IntervalResult` in `interval/types.ts`): `value` encloses each real value
 * of the function on the cell. `kind` is `'empty'` when the function has no
 * real value on the cell, `'entire'` or `'singular'` with no `value` when it
 * is not bounded on the cell (a pole).
 */
type CellEnclosure = {
  kind: string;
  value?: { lo: number; hi: number };
};

/**
 * A numeric version of the real function `body` of `unknown`, for the checks
 * of `expandPeriodicRoots()`. It is compiled when possible. Otherwise each
 * call substitutes the value and evaluates `body` numerically, which is much
 * slower: `compiled` tells the caller which version it has. A value that is
 * not a finite real number (a pole, a complex value, a free symbol) is `NaN`.
 *
 * `rootFree(lo, hi)` is `true` when interval arithmetic proves that the
 * function has no real root in the cell `[lo, hi]` (see
 * `cellHasNoRootProof()`).
 */
function realFunction(
  ce: ComputeEngine,
  body: Expression,
  unknown: string
): {
  f: (x: number) => number;
  compiled: boolean;
  rootFree: (lo: number, hi: number) => boolean;
} {
  const rootFree = cellHasNoRootProof(ce, body, unknown);
  const run = implicitCompileNumeric(ce, body, 'periodic-roots');
  if (run !== undefined) {
    return {
      f: (x) => {
        try {
          return run({ [unknown]: x });
        } catch {
          return NaN;
        }
      },
      compiled: true,
      rootFree,
    };
  }
  return {
    f: (x) => {
      const v = body.subs({ [unknown]: ce.number(x) }).N();
      return Math.abs(v.im) > 1e-12 ? NaN : v.re;
    },
    compiled: false,
    rootFree,
  };
}

/**
 * A test that proves, by interval arithmetic, that the real function `body`
 * of `unknown` has no real root in a cell `[lo, hi]`. The test is `true`
 * only when it has a proof:
 * - the interval enclosure of `body` over the cell is real and does not
 *   hold 0 (`enclosureExcludesZero()`), or `body` is shown to be not real
 *   where the enclosure has no value (`nonRealWhereRestrictedIs()`) and its
 *   real values do not hold 0. The enclosure comes from the `interval-js` compilation target, whose
 *   interval arithmetic rounds each bound outward;
 * - or the enclosure of the numerator `N` of `body`, written as one fraction
 *   `N/D` (`numeratorOfFraction()`), does not hold 0. Each real root of
 *   `body` is a root of `N`. This proof also applies to a cell that holds a
 *   pole: the enclosure of `tan(x) - 1` is not bounded on a cell that holds
 *   `π/2`, but the enclosure of its numerator `sin(x) - cos(x)` is near 1
 *   there.
 *
 * Each of the two enclosures is compiled when the test first needs it. A
 * function that does not compile to the target gives no proof.
 */
function cellHasNoRootProof(
  ce: ComputeEngine,
  body: Expression,
  unknown: string
): (lo: number, hi: number) => boolean {
  type Enclose = (lo: number, hi: number) => CellEnclosure | undefined;
  let direct: Enclose | null | undefined;
  let numerator: Enclose | null | undefined;
  // The enclosure of the factor `B` of `body = A + B·D(u)` (see
  // `nonRealWhereRestrictedIs()`), or `null` when `body` has not this form.
  let factor: Enclose | null | undefined;
  return (lo, hi) => {
    if (direct === undefined)
      direct = intervalFunction(ce, body, unknown) ?? null;
    const r = direct === null ? undefined : direct(lo, hi);
    if (enclosureExcludesZero(r)) return true;
    // The function is not real on all of the cell (`'empty'`), or on a part
    // of it (`'partial'`, whose value holds its real values). The cell has
    // no root when the part where it is real has no root, and the function
    // is shown to be not real where the interval target gives no value.
    if (
      r !== undefined &&
      (r.kind === 'empty' ||
        (r.kind === 'partial' &&
          r.value !== undefined &&
          (r.value.lo > 0 || r.value.hi < 0)))
    ) {
      if (factor === undefined) {
        const b = nonRealWhereRestrictedIs(body, unknown);
        factor =
          b === undefined ? null : (intervalFunction(ce, b, unknown) ?? null);
      }
      if (factor !== null && enclosureExcludesZero(factor(lo, hi))) return true;
    }
    if (numerator === undefined) {
      const n = numeratorOfFraction(body);
      numerator = n.isSame(body)
        ? null
        : (intervalFunction(ce, n, unknown) ?? null);
    }
    return numerator !== null && enclosureExcludesZero(numerator(lo, hi));
  };
}

// The heads that are real for each real value of their operands (a pole
// aside). A function made only of these heads and of the unknown is real
// where it is defined.
const REAL_FOR_REAL_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Exp',
  'Abs',
  'Sinh',
  'Cosh',
  'Tanh',
  'Arctan',
  'Haversine',
]);

// The heads that give a value that is not real (its imaginary part is not 0)
// for a real operand outside their real domain: `√u` for `u < 0`, `ln(u)`
// for `u < 0`, `arcsin(u)` and `arccos(u)` for `|u| > 1`.
const NON_REAL_OUTSIDE_DOMAIN_HEADS = new Set([
  'Sqrt',
  'Ln',
  'Arcsin',
  'Arccos',
]);

/**
 * When `body` is `A + B·D(u)`, where `D` is the only head of `body` that can
 * give a value that is not real (`NON_REAL_OUTSIDE_DOMAIN_HEADS`), and `A`,
 * `B` and `u` are real for each real value of the unknown (only
 * `REAL_FOR_REAL_HEADS`), return `B`. Otherwise `undefined`.
 *
 * Where `D(u)` is not real, the imaginary part of `body` is `B` times the
 * imaginary part of `D(u)`, thus `body` is not real, and is not a root,
 * where `B ≠ 0`. The interval target gives no value for a cell, or a part
 * of a cell, where `D(u)` is not real. Thus such a cell, or part of a cell,
 * has no root when the enclosure of `B` excludes 0
 * (`cellHasNoRootProof()`). For `x·√(cos(x) + 0.99)`, `B` is `x`; for
 * `√(cos(x) + 0.99) + 1`, `B` is `1`.
 */
function nonRealWhereRestrictedIs(
  body: Expression,
  unknown: string
): Expression | undefined {
  const isReal = (e: Expression): boolean =>
    !e.has(unknown)
      ? e.isExtendedReal === true
      : !isFunction(e)
        ? true
        : (REAL_FOR_REAL_HEADS.has(e.operator) ||
            (e.operator === 'Power' &&
              isFunction(e) &&
              e.op2.isInteger === true &&
              !e.op2.has(unknown))) &&
          e.ops.every(isReal);
  // `B` for a term `B·D(u)`, `undefined` when the term has not this form.
  const factorOf = (term: Expression): Expression | undefined => {
    if (isFunction(term, 'Negate')) {
      const b = factorOf(term.op1);
      return b === undefined ? undefined : b.neg();
    }
    const factors = isFunction(term, 'Multiply') ? term.ops : [term];
    const restricted = factors.filter((f) => !isReal(f));
    if (restricted.length !== 1) return undefined;
    const d = restricted[0];
    if (
      !isFunction(d) ||
      !NON_REAL_OUTSIDE_DOMAIN_HEADS.has(d.operator) ||
      d.nops !== 1 ||
      !isReal(d.op1)
    )
      return undefined;
    const rest = factors.filter((f) => f !== d);
    return rest.length === 0
      ? body.engine.One
      : rest.length === 1
        ? rest[0]
        : body.engine.function('Multiply', rest);
  };
  const terms = isFunction(body, 'Add') ? body.ops : [body];
  const restricted = terms.filter((t) => !isReal(t));
  if (restricted.length !== 1) return undefined;
  return factorOf(restricted[0]);
}

/**
 * The numerator `N` of `body` written as one fraction `N/D` (`together()`),
 * after `tan(u)`, `cot(u)`, `sec(u)` and `csc(u)` are written with `sin(u)`
 * and `cos(u)`, and `hav(u)` as `(1 - cos(u))/2`. `body` and `N/D` are
 * equal where `body` is defined, and `D` is not 0 there (a factor of `D` is
 * a denominator of `body`, or a factor that `N` also has). Thus each real
 * root of `body` is a root of `N`. When the result is not a fraction, it is
 * returned whole: it is `body` with the rewrites above.
 *
 * `together()` writes a product of fractions as one fraction whose
 * numerator and denominator are products (`(sin(x)·cos(x))/cos(x)` for
 * `tan(x)·cos(x)`). A factor that is in the numerator and in the
 * denominator is removed from both: the numerator of `tan(x)·cos(x)` is
 * `sin(x)`. This removes only zeros of `N` at points where a denominator of
 * `body` is 0, where `body` is not defined, thus each real root of `body`
 * is still a root of `N`. The numerator is only used to show that a cell
 * has no root, never to give a root.
 */
function numeratorOfFraction(body: Expression): Expression {
  const ce = body.engine;
  const rewrite = (node: Expression): Expression => {
    if (!isFunction(node)) return node;
    const ops = node.ops.map(rewrite);
    const sin = () => ce.function('Sin', [ops[0]]);
    const cos = () => ce.function('Cos', [ops[0]]);
    switch (node.operator) {
      case 'Tan':
        return ce.function('Divide', [sin(), cos()]);
      case 'Cot':
        return ce.function('Divide', [cos(), sin()]);
      case 'Sec':
        return ce.function('Divide', [ce.One, cos()]);
      case 'Csc':
        return ce.function('Divide', [ce.One, sin()]);
      case 'Haversine':
        return ce.function('Divide', [
          ce.function('Subtract', [ce.One, cos()]),
          ce.number(2),
        ]);
    }
    return ops.every((op, i) => op === node.ops[i])
      ? node
      : ce.function(node.operator, ops);
  };
  const fraction = together(rewrite(body));
  // The factors of the numerator and of the denominator of `fraction`
  const numerator: Expression[] = [];
  const denominator: Expression[] = [];
  const collect = (node: Expression, inNumerator: boolean): void => {
    if (isFunction(node, 'Multiply')) {
      for (const op of node.ops) collect(op, inNumerator);
    } else if (isFunction(node, 'Divide')) {
      collect(node.op1, inNumerator);
      collect(node.op2, !inNumerator);
    } else (inNumerator ? numerator : denominator).push(node);
  };
  collect(fraction, true);
  for (const d of denominator) {
    const i = numerator.findIndex((n) => n.isSame(d));
    if (i >= 0) numerator.splice(i, 1);
  }
  if (numerator.length === 0) return ce.One;
  return numerator.length === 1
    ? numerator[0]
    : ce.function('Multiply', numerator);
}

/**
 * The interval enclosure of the real function `body` of `unknown` (see
 * `realFunction()`), or `undefined` when `body` does not compile to the
 * `interval-js` target. The enclosure is `undefined` for a cell where the
 * compiled function throws or gives a value of an unexpected shape.
 */
function intervalFunction(
  ce: ComputeEngine,
  body: Expression,
  unknown: string
): ((lo: number, hi: number) => CellEnclosure | undefined) | undefined {
  const compiled = implicitCompile(ce, body, 'interval-proof', {
    to: 'interval-js',
  });
  if (!compiled?.success || typeof compiled.run !== 'function')
    return undefined;
  const run = compiled.run as (vars: Record<string, unknown>) => unknown;
  return (lo, hi) => {
    let r: unknown;
    try {
      r = run({ [unknown]: { lo, hi } });
    } catch {
      return undefined;
    }
    if (typeof r !== 'object' || r === null) return undefined;
    if ('kind' in r && typeof r.kind === 'string') return r as CellEnclosure;
    // A bare interval `{ lo, hi }`
    if (
      'lo' in r &&
      'hi' in r &&
      typeof r.lo === 'number' &&
      typeof r.hi === 'number'
    )
      return { kind: 'interval', value: { lo: r.lo, hi: r.hi } };
    return undefined;
  };
}

/**
 * Return `true` when the enclosure `r` of a function over a cell shows that
 * the function has no real root in the cell: the function is real on the
 * whole cell, and the enclosure of its values does not hold 0.
 *
 * Only an enclosure of a function that is real on the whole cell is a
 * proof: `'interval'`, or `'singular'` with a bounded `value` (a jump). The
 * interval target reads a value that is not real at an intermediate step as
 * no value (`'empty'`, or `'partial'` with the real part only). But the
 * expression can be real there: `√x·√(x - 1)` is `-√2` at `x = -1`, where
 * both square roots are not real. Thus `'empty'` and `'partial'` show
 * nothing, and neither does an enclosure that is not bounded (a pole in the
 * cell).
 */
function enclosureExcludesZero(r: CellEnclosure | undefined): boolean {
  if (r === undefined || r.value === undefined) return false;
  if (r.kind !== 'interval' && r.kind !== 'singular') return false;
  const { lo, hi } = r.value;
  // `NaN` bounds fail both tests.
  return lo > 0 || hi < 0;
}

/**
 * Return `true` when interval arithmetic proves that each real root of the
 * function in `[lo, hi]` is within `windowTol(v)` of a value `v` of
 * `values` (sorted in ascending order). This is the proof that the list of
 * the values holds all the roots, to that tolerance.
 *
 * The window is cut into cells. A cell that is in the window
 * `[v - windowTol(v), v + windowTol(v)]` of a value `v` needs no proof: the
 * value accounts for it. For another cell, `rootFree` must prove that the
 * function has no root in the cell (`cellHasNoRootProof()`). When it
 * cannot, the cell is cut in two halves, and each half is examined. The
 * result is `false` when a cell without a proof is narrower than a quarter
 * of the window tolerance at its position (the function can have a root
 * there that is not in the list), or when the proof needs more than
 * `MAX_ENCLOSURE_CELLS` cells.
 *
 * Point samples cannot replace this proof: a narrow feature between two
 * samples can hold roots (`sin(x) - 2·e^(-10¹²·(sin(x) - 1/2)²)` has two
 * roots near `π/6` that are `2.7·10⁻⁶` apart).
 */
function enclosureShowsNoOtherRoot(
  ce: ComputeEngine,
  rootFree: (lo: number, hi: number) => boolean,
  lo: number,
  hi: number,
  values: ReadonlyArray<number>,
  windowTol: (x: number) => number
): boolean {
  // True if a window of a value holds the cell `[a, b]`.
  const inWindow = (a: number, b: number): boolean => {
    // Binary search for the first value `>= a`. A window that holds the cell
    // belongs to that value or to the value before it.
    let i = 0;
    let j = values.length;
    while (i < j) {
      const m = (i + j) >> 1;
      if (values[m] < a) i = m + 1;
      else j = m;
    }
    for (const k of [i - 1, i]) {
      if (k < 0 || k >= values.length) continue;
      const v = values[k];
      const t = windowTol(v);
      if (v - t <= a && b <= v + t) return true;
    }
    return false;
  };
  const cells: Array<[number, number]> = [[lo, hi]];
  let count = 0;
  while (cells.length > 0) {
    const [a, b] = cells.pop()!;
    if (inWindow(a, b)) continue;
    count += 1;
    if (count > MAX_ENCLOSURE_CELLS) return false;
    if ((count & 0x3ff) === 0) checkDeadline(ce._deadlineFrame);
    if (rootFree(a, b)) continue;
    const m = a + (b - a) / 2;
    if (m <= a || m >= b || b - a < windowTol(m) / 4) return false;
    cells.push([m, b], [a, m]);
  }
  return true;
}

/**
 * The largest `n` (at most `MAX_ROOT_SET_DIVISOR`) such that the roots of
 * `f` repeat every `period / n`, or 1 when no such `n` is found.
 *
 * `period` is a period of `f`. When `f(x + period/n)` is `f(x)` or `-f(x)`
 * for all `x`, each root of `f` gives another root `period/n` away. The test
 * compares the two values at a few sample points, so it is not a proof. The
 * caller confirms each root it makes with this spacing by exact substitution,
 * and checks the final list with `rootListIsComplete()`.
 */
function rootSetDivisor(
  f: (x: number) => number,
  start: number,
  period: number
): number {
  // Sample points at irregular fractions of the period, so that they do not
  // fall on a pattern of the function.
  const fractions = [0.1234, 0.2718, 0.3142, 0.4142, 0.5772, 0.6931, 0.866];
  for (let n = MAX_ROOT_SET_DIVISOR; n >= 2; n--) {
    const shift = period / n;
    let same = true;
    let opposite = true;
    let count = 0;
    for (const t of fractions) {
      const x = start + t * period;
      const a = f(x);
      const b = f(x + shift);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      count += 1;
      const tol = 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
      if (Math.abs(b - a) > tol) same = false;
      if (Math.abs(b + a) > tol) opposite = false;
    }
    if (count >= 4 && (same || opposite)) return n;
  }
  return 1;
}

/**
 * Return `true` when a numeric scan of `[bounds.lo, bounds.hi]` finds no real
 * root of `fn.f` that is not in `roots`, and interval arithmetic then proves
 * that each real root is near a value of `roots`
 * (`enclosureShowsNoOtherRoot()`).
 *
 * The scan can only REJECT the list: a root that it finds and that is not in
 * the list makes the result `false`. Samples cannot show that there is no
 * other root, because a narrow feature of the function between two samples
 * can hold roots. Thus the scan does not accept the list: the proof by
 * interval enclosures does. A cell that this proof examines is free of roots
 * only when the enclosure of `fn` over the cell does not hold 0. The proof
 * uses the same tolerance as the scan to match a root to a value of the
 * list (`matchTol` below, or the smaller `strictTol` with `strict`): a root
 * nearer than this tolerance to a value of the list is not seen.
 *
 * The scan samples `f` `PERIODIC_SCAN_SAMPLES_PER_PERIOD` times per
 * `termPeriod` (the shortest period of a trig term of `f`). It finds a root
 * where the sign of `f` changes (refined by bisection), and a root where `f`
 * touches zero without a sign change (a local minimum of `|f|`, refined by a
 * golden-section search). A sign change at a pole (`tan x` at `π/2`) is not a
 * root: there `|f|` becomes very large.
 *
 * The search for a minimum of `|f|` also examines the first and the last
 * cell of the scan (between an end of the window and the sample next to it):
 * a root that touches zero there (`sin(13x)^2·cos(x)` at `6π/13`, just
 * after `lo = 1.4499`) does not show as a local minimum of the samples.
 *
 * The scan also finds a root at the edge of a region where `f` is not real
 * (`x·√(cos(x) + 0.99)` is not real between `arccos(-0.99)` and
 * `2π - arccos(-0.99)`, and it is 0 at both ends of that region). Between
 * each sample that is a finite number and a sample that is `NaN`, a bisection
 * finds the edge. A value of `|f|` at the edge that is close to zero is a
 * root: the list must hold it.
 *
 * A value found by the scan matches a value of the list when they are
 * closer than a tolerance. The tolerance grows with `|x|`, because the
 * rounding error of a root grows with `|x|`, but it stays much smaller than
 * the distance between two samples. A larger tolerance at a large `|x|`
 * (near `10^8`) would let a root that is not in the list match a near root
 * that is in the list.
 *
 * A root where `f` touches zero can be flat: near the root `π` of
 * `sin(x)^10`, `|f|` is less than `10^-16` on an interval of width 0.05, and
 * a sample in that interval is not the position of the root. For a sample
 * where `|f|` is close to zero, or a minimum of `|f|` that is close to zero,
 * the scan does not record a point. Bisections find the interval around it
 * where `|f|` stays below the threshold, and the list must hold a value in
 * that interval (to the tolerance above). For a simple root, the interval
 * is very small. For a root of high multiplicity, it is wider: the
 * multiplicity makes the position of the root less certain. An interval
 * longer than 1/8 of `termPeriod` is not clear: `f` is then close to zero
 * on a large part of the domain.
 *
 * What the scan can and cannot show. The density of the samples comes only
 * from the periods of the trig terms. Thus the scan can check an equation
 * whose other parts (polynomials, radicals, exponentials, logarithms) do not
 * oscillate faster than its trig terms. A function that can oscillate
 * faster (`BesselJ(0, 50x)`, `Sinc`, a trig function of an argument that is
 * not linear) can have roots between two samples. The callers do not call
 * the scan for such an equation: `expandPeriodicRoots()` returns no answer
 * when the unknown is in a function that the root finder cannot invert
 * (`hasNonInvertibleHead()`), and `checkNonPeriodicRoots()` when a trig
 * function has an argument that is not linear and not periodic. A trig
 * function of a periodic argument (`sin(10·sin(x))`) can oscillate faster
 * than the inner trig function too. The scan can then miss a root, but the
 * interval proof below does not accept a list that misses one: the
 * enclosure of `f` over a cell that holds a root holds 0. Also, the scan cannot tell
 * apart two roots that are in one interval where `|f|` is close to zero, or
 * that are in one cell of the scan with no sign change of `f` at the
 * samples: it finds only one of them. This occurs near a double root (a
 * near tangency, `sin(x) = 1 - 10^-18`). The caller makes sure that two
 * principal roots that are near each other are both expanded
 * (`sameRootFamily()`).
 *
 * When `period` (a period of `f`) is given and the domain is longer than it,
 * the scan covers only the first period `[lo, lo + period]`. Each root of `f`
 * in the domain is then a root of that window plus a multiple of `period`, so
 * the list must also hold `r + period` for each of its roots `r` when
 * `r + period` is in the domain. This keeps the cost of the scan independent
 * of the length of the domain.
 *
 * The result is `false` (the list cannot be shown to be complete) when:
 * - the list does not hold `r + period` for one of its roots `r`;
 * - the scan needs more samples than the budget (the enumeration budgets of
 *   `Solve`, compiled or interpreted);
 * - more than a tenth of the samples are not finite real numbers;
 * - a refined point is neither clearly a root nor clearly not a root;
 * - the rounding error of `x` at the largest `|x|` of the domain is not much
 *   smaller than the tolerance: the scan cannot tell two near roots apart.
 *
 * With `strict`, the list is known to be only a part of the roots of the
 * root finder (a factor of a product gave no root: `stats.partial`). A root
 * that the root finder did not find can then be very near a root of the
 * list: `sin(x)·(x + e^x - 1 - 10^-8) = 0` has the roots `0` and about
 * `5·10^-9`, and the tolerance above matches both to `0`. The result is
 * `true` only when each root that the scan finds is a crossing of zero (a
 * change of sign of `f`) that is located to less than `10^-9·max(1, |x|)`,
 * and it matches exactly one value of the list, which no other root that
 * the scan finds matches. A root where `f` touches zero without a change of
 * sign, or a zone where `|f|` is close to zero that is wider than that, can
 * hide two roots: the result is then `false`. The scan still cannot tell an
 * odd number of roots in one cell of the scan (three roots in a cell show as
 * one change of sign) from one root.
 */
function rootListIsComplete(
  ce: ComputeEngine,
  fn: {
    f: (x: number) => number;
    compiled: boolean;
    rootFree: (lo: number, hi: number) => boolean;
  },
  bounds: { lo: number; hi: number },
  termPeriod: number,
  roots: ReadonlyArray<Expression>,
  period?: number,
  strict = false
): boolean {
  const { f } = fn;
  const values = roots
    .map((r) => r.N().re)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);

  const step = termPeriod / PERIODIC_SCAN_SAMPLES_PER_PERIOD;
  if (!(step > 0)) return false;
  // Two values closer than `matchTol(x)` are the same root (see above).
  const matchTol = (x: number): number =>
    Math.min(1e-6 * Math.max(1, Math.abs(x)), step / 16);
  // The rounding error of a value near `x` is about 3 units of `|x|·ε`: the
  // float of an exact root, a root refined by bisection to two adjacent
  // floats, and the rounding of `x` and of the argument `a·x + b`. When it is
  // larger than the tolerance at the largest `|x|` of the domain, a match
  // cannot tell two near roots apart (near `10^17`, two adjacent floats are
  // farther apart than the roots of `sin(x)`).
  const xMax = Math.max(Math.abs(bounds.lo), Math.abs(bounds.hi));
  if (4 * Number.EPSILON * Math.max(1, xMax) > matchTol(xMax)) return false;

  // True if the list holds a value in `[l, r]` (to the precision of the
  // scan).
  const listHolds = (l: number, r: number): boolean => {
    const start = l - matchTol(l);
    // Binary search for the first value `>= start`.
    let a = 0;
    let b = values.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (values[m] < start) a = m + 1;
      else b = m;
    }
    return a < values.length && values[a] <= r + matchTol(r);
  };
  // True if the list holds a value at `x` (to the precision of the scan).
  const inList = (x: number): boolean => listHolds(x, x);

  const { lo } = bounds;
  let { hi } = bounds;
  if (period !== undefined && lo + period < hi) {
    const edge = hi - matchTol(hi);
    for (const v of values)
      if (v + period <= edge && !inList(v + period)) return false;
    hi = lo + period;
  }

  const budget = fn.compiled
    ? MAX_SOLVE_ENUMERATION_COMPILED
    : MAX_SOLVE_ENUMERATION_INTERPRETED;
  const n = Math.max(1, Math.ceil((hi - lo) / step));
  if (n > budget) return false;

  const xs = new Float64Array(n + 1);
  const ys = new Float64Array(n + 1);
  let finiteCount = 0;
  for (let i = 0; i <= n; i++) {
    if ((i & 0x3ff) === 0x3ff) checkDeadline(ce._deadlineFrame);
    xs[i] = i === n ? hi : lo + ((hi - lo) * i) / n;
    ys[i] = f(xs[i]);
    if (Number.isFinite(ys[i])) finiteCount += 1;
  }
  if (finiteCount < 0.9 * (n + 1)) return false;

  // The median of `|f|` is the scale for the thresholds below. The median is
  // used, not the maximum, because a sample near a pole is very large.
  const mags = Array.from(ys)
    .filter((y) => Number.isFinite(y))
    .map((y) => Math.abs(y))
    .sort((a, b) => a - b);
  const scale = mags[mags.length >> 1] || 1;
  const zeroTol = 1e-12 * scale;
  const isZero = (y: number) => Math.abs(y) <= zeroTol;

  // The interval around `[l, r]` where `|f| <= t` (see the comment of this
  // function). `|f| <= t` at `l` and `r`, and `a <= l <= r <= b`. A
  // bisection between `a` and `l` finds the left end, and a bisection
  // between `r` and `b` the right end. Returns `undefined` when `|f| <= t`
  // also at `a` or `b`, and that point is not an end of the window: the
  // interval then goes past the cells of the scan next to it, and the scan
  // cannot locate the root. Also returns `undefined` when the interval is
  // longer than 1/8 of `termPeriod`.
  const zeroInterval = (
    a: number,
    l: number,
    r: number,
    b: number,
    t: number
  ): [number, number] | undefined => {
    // A value that is not a finite number is outside the interval.
    const outside = (x: number): boolean => !(Math.abs(f(x)) <= t);
    const end = (out: number, inside: number): number | undefined => {
      if (out === inside) return out;
      if (!outside(out))
        return out === xs[0] || out === xs[n] ? out : undefined;
      for (let k = 0; k < 100; k++) {
        const m = inside + (out - inside) / 2;
        if (m === inside || m === out) break;
        if (outside(m)) out = m;
        else inside = m;
      }
      return out;
    };
    const left = end(a, l);
    const right = end(b, r);
    if (left === undefined || right === undefined) return undefined;
    if (right - left > termPeriod / 8) return undefined;
    return [left, right];
  };

  // Each root found by the scan is an interval that holds it: a point for a
  // root where `f` changes sign.
  const found: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const y = ys[i];
    if (!Number.isFinite(y)) continue;
    if (isZero(y)) {
      // A run of samples `i..j` where `|f|` is close to zero holds a root.
      // Find the interval around the run where `|f|` stays close to zero.
      let j = i;
      while (j < n && Number.isFinite(ys[j + 1]) && isZero(ys[j + 1])) j++;
      // With `strict`, the zone must be a crossing of zero: the samples next
      // to it have opposite signs. Otherwise, it can hide two roots.
      if (strict) {
        const before = i > 0 ? ys[i - 1] : NaN;
        const after = j < n ? ys[j + 1] : NaN;
        if (
          !Number.isFinite(before) ||
          !Number.isFinite(after) ||
          isZero(before) ||
          isZero(after) ||
          before > 0 === after > 0
        )
          return false;
      }
      const zone = zeroInterval(
        xs[i > 0 ? i - 1 : 0],
        xs[i],
        xs[j],
        xs[j < n ? j + 1 : n],
        zeroTol
      );
      if (zone === undefined) return false;
      found.push(zone);
      i = j;
      continue;
    }

    // A sign change between this sample and the next one: bisect.
    const y1 = i < n ? ys[i + 1] : NaN;
    if (Number.isFinite(y1) && !isZero(y1) && y > 0 !== y1 > 0) {
      let a = xs[i];
      let b = xs[i + 1];
      let fa = y;
      let fb = y1;
      for (let k = 0; k < 100 && b - a > 0; k++) {
        const m = a + (b - a) / 2;
        if (m <= a || m >= b) break;
        const fm = f(m);
        if (Number.isNaN(fm)) return false;
        // An infinite value is a pole, not a root.
        if (!Number.isFinite(fm)) {
          fa = fm;
          fb = fm;
          break;
        }
        if (fm > 0 === fa > 0) [a, fa] = [m, fm];
        else [b, fb] = [m, fm];
      }
      const [x, fx] = Math.abs(fa) <= Math.abs(fb) ? [a, fa] : [b, fb];
      // A crossing root refines to the rounding error of `f`, and a pole
      // refines to a very large value. Any other value (a jump of `f` across
      // zero) is not clear.
      if (Math.abs(fx) <= 1e-6 * scale) found.push([x, x]);
      else if (Math.abs(fx) <= 1e6 * scale) return false;
      continue;
    }

    // A local minimum of `|f|` with no sign change: `f` can touch zero
    // (`sin(x)^2 = 1` at `π/2`). Search the minimum of `|f|` in the two cells
    // next to the sample. The first and the last sample have only one cell in
    // the window: when `|f|` decreases toward the end of the window, the
    // minimum is in that cell or at the end, and the search examines it.
    let a: number;
    let b: number;
    if (i === 0 || i === n) {
      const j = i === 0 ? 1 : n - 1;
      const yj = ys[j];
      if (!Number.isFinite(yj) || yj > 0 !== y > 0) continue;
      if (Math.abs(y) > Math.abs(yj)) continue;
      [a, b] = i === 0 ? [xs[0], xs[1]] : [xs[n - 1], xs[n]];
    } else {
      const y0 = ys[i - 1];
      if (!Number.isFinite(y0) || !Number.isFinite(y1)) continue;
      if (y0 > 0 !== y > 0 || y1 > 0 !== y > 0) continue;
      if (Math.abs(y) > Math.abs(y0) || Math.abs(y) > Math.abs(y1)) continue;
      [a, b] = [xs[i - 1], xs[i + 1]];
    }
    const [cellStart, cellEnd] = [a, b];
    const g = (Math.sqrt(5) - 1) / 2;
    let c = b - g * (b - a);
    let d = a + g * (b - a);
    let fc = Math.abs(f(c));
    let fd = Math.abs(f(d));
    for (let k = 0; k < 100 && b - a > 0; k++) {
      if (fc <= fd) {
        b = d;
        d = c;
        fd = fc;
        c = b - g * (b - a);
        fc = Math.abs(f(c));
      } else {
        a = c;
        c = d;
        fc = fd;
        d = a + g * (b - a);
        fd = Math.abs(f(d));
      }
    }
    const [x, fx] = fc <= fd ? [c, fc] : [d, fd];
    if (!Number.isFinite(fx)) return false;
    // A minimum close to zero is a root. The list must hold a value in the
    // interval around it where `|f|` stays close to zero: for a flat root,
    // the position `x` of the minimum is not precise. A minimum too close to
    // zero to tell a root from a near miss is not clear.
    if (fx <= 1e-9 * scale) {
      // With `strict`, a root where `f` touches zero can be two near roots.
      if (strict) return false;
      const zone = zeroInterval(
        cellStart,
        x,
        x,
        cellEnd,
        Math.max(zeroTol, 2 * fx)
      );
      if (zone === undefined) return false;
      found.push(zone);
    } else if (fx < 1e-6 * scale) return false;
  }

  // A root at the edge of a region where `f` is not real: `f` can go to zero
  // at the edge (`√u` where `u` goes to 0), with no sign change and no
  // local minimum of the samples. Between a finite sample and a `NaN` sample,
  // bisect to the last point where `f` is finite. A value of `|f|` there
  // that is close to zero is a root, and the list must hold it. A value
  // that is small, but not clearly a root (the edge of `u^(1/8)`), is not
  // clear.
  for (let i = 0; i < n; i++) {
    let a: number;
    let b: number;
    if (Number.isFinite(ys[i]) && Number.isNaN(ys[i + 1]))
      [a, b] = [xs[i], xs[i + 1]];
    else if (Number.isNaN(ys[i]) && Number.isFinite(ys[i + 1]))
      [a, b] = [xs[i + 1], xs[i]];
    else continue;
    checkDeadline(ce._deadlineFrame);
    // `a` is on the side where `f` is finite, `b` on the other side.
    let fa = f(a);
    for (let k = 0; k < 100; k++) {
      const m = a + (b - a) / 2;
      if (m === a || m === b) break;
      const fm = f(m);
      if (Number.isFinite(fm)) [a, fa] = [m, fm];
      else b = m;
    }
    if (Math.abs(fa) <= 1e-6 * scale) found.push([a, a]);
    else if (Math.abs(fa) < 1e-2 * scale) return false;
  }

  // The scan found no root that is not in the list. Prove that there is no
  // other root (see the comment of this function).
  if (!strict)
    return (
      found.every(([l, r]) => listHolds(l, r)) &&
      enclosureShowsNoOtherRoot(ce, fn.rootFree, lo, hi, values, matchTol)
    );

  // `strict`: each root found matches exactly one value of the list, at a
  // tolerance much smaller than `matchTol`, and no two roots found match
  // the same value (see the comment of this function).
  const strictTol = (x: number): number => 1e-9 * Math.max(1, Math.abs(x));
  const used = new Set<number>();
  for (const [l, r] of found) {
    if (r - l > strictTol(l)) return false;
    const matches: number[] = [];
    for (let k = 0; k < values.length; k++)
      if (values[k] >= l - strictTol(l) && values[k] <= r + strictTol(r))
        matches.push(k);
    if (matches.length !== 1 || used.has(matches[0])) return false;
    used.add(matches[0]);
  }
  return enclosureShowsNoOtherRoot(ce, fn.rootFree, lo, hi, values, strictTol);
}

/**
 * Run the symbolic univariate solver with the unknown's type refined to
 * `refinedType`, so `findUnivariateRoots` → `filterRootsByType` drops roots of
 * the wrong numeric kind (e.g. the irrational root of a quadratic when the
 * domain is integer). With `stats`, `stats.partial` tells when the roots are
 * known to be only a part of the roots (see `findUnivariateRoots()`).
 */
function symbolicRoots(
  ce: ComputeEngine,
  eq: Expression,
  unknown: string,
  refinedType: Type,
  stats?: {
    candidates: boolean;
    undecided: boolean;
    partial?: boolean;
    userRule?: boolean;
  }
): ReadonlyArray<Expression> {
  ce.pushScope();
  try {
    ce.declare(unknown, refinedType);
    return findUnivariateRoots(eq, unknown, 0, undefined, stats);
  } finally {
    ce.popScope();
  }
}

// Assumption operators that carry a filterable constraint on a single symbol.
// Bound assumptions are stored *normalized* to `Less`/`LessEqual` (with the
// subject on the lhs and `0` on the rhs — `assume.ts`), disequalities as
// `NotEqual`, and inert set memberships as `Element`/`NotElement`; equalities
// (`Equal`) are intentionally excluded (they assign a value, not a filter, and
// `verify()` has known quirks with assumed equalities — repo memory).
const FILTERABLE_ASSUMPTION_OPS = new Set([
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'NotEqual',
  'Element',
  'NotElement',
]);

/**
 * The assumptions in effect that constrain only `unknown`, with an operator
 * of `FILTERABLE_ASSUMPTION_OPS` (see `filterRootsByAssumptions()`).
 *
 * The finite bounds of a declared range (`declaredRange()`) are in the list
 * too, as inequalities: a `u` declared `real<0..>` gives `u ≥ 0`, and one
 * declared `real<..<3>` gives `u < 3`. A root outside the range is then
 * removed as a root outside an assumption is.
 */
export function unknownAssumptions(
  ce: ComputeEngine,
  unknown: string
): Expression[] {
  const relevant: Expression[] = [];
  const range = declaredRange(ce, unknown);
  if (range !== undefined) {
    const u = ce.symbol(unknown);
    if (range.lower !== undefined && Number.isFinite(range.lower))
      relevant.push(
        ce.function(range.lowerOpen === true ? 'Greater' : 'GreaterEqual', [
          u,
          ce.number(range.lower),
        ])
      );
    if (range.upper !== undefined && Number.isFinite(range.upper))
      relevant.push(
        ce.function(range.upperOpen === true ? 'Less' : 'LessEqual', [
          u,
          ce.number(range.upper),
        ])
      );
  }
  for (const [a, records] of contextAssumptions(ce).entries()) {
    if (!isFactTrue(records)) continue;
    const op = a.operator;
    if (!op || !FILTERABLE_ASSUMPTION_OPS.has(op)) continue;
    const free = a.unknowns;
    if (free.length !== 1 || free[0] !== unknown) continue;
    relevant.push(a);
  }
  return relevant;
}

/**
 * The assumptions in effect, with an operator of `FILTERABLE_ASSUMPTION_OPS`,
 * whose free symbols are two or more of `unknowns` and no other symbol: the
 * assumptions that relate the unknowns of a system (`x > y`), which
 * `unknownAssumptions()` does not give.
 */
export function jointAssumptions(
  ce: ComputeEngine,
  unknowns: ReadonlyArray<string>
): Expression[] {
  const result: Expression[] = [];
  for (const [a, records] of contextAssumptions(ce).entries()) {
    if (!isFactTrue(records)) continue;
    const op = a.operator;
    if (!op || !FILTERABLE_ASSUMPTION_OPS.has(op)) continue;
    const free = a.unknowns;
    if (free.length < 2 || !free.every((s) => unknowns.includes(s))) continue;
    result.push(a);
  }
  return result;
}

/**
 * The roots of `roots` that satisfy the assumptions in effect on `unknown`,
 * or `undefined` when this is not decided: there is then no answer.
 *
 * For each assumption in the current context whose ONLY free symbol is
 * `unknown` and whose operator is a filterable constraint (inequality,
 * disequality, or set membership), each root is substituted and the
 * assumption is evaluated. A root at which an assumption is `False` is
 * removed. A root at which each assumption is `True` is kept. When an
 * assumption is not decided at a root that no assumption removes, the result
 * is `undefined`: the root is not kept, because it can be outside the
 * assumption (`x > 0` and the root `-√a` of `x² = a`), and it is not removed,
 * because it can be a solution (`x > 0` and the root `√a`). This is the
 * posture of `polynomialRootsInDomain()` for a guarded root.
 *
 * Assumptions mentioning any other free symbol are skipped: substituting the
 * root would leave them symbolic (undecidable), so they can never decide a drop.
 *
 * This reads whatever assumptions are in effect at call time; because
 * assumptions are lexically scoped (`pushScope`/`popScope`), a popped assumption
 * is simply not seen here — no explicit teardown is needed.
 */
export function filterRootsByAssumptions(
  ce: ComputeEngine,
  roots: ReadonlyArray<Expression>,
  unknown: string
): ReadonlyArray<Expression> | undefined {
  const relevant = unknownAssumptions(ce, unknown);
  if (relevant.length === 0) return roots;

  const kept: Expression[] = [];
  let undecided = false;
  for (const root of roots) {
    const value = root.evaluate();
    const verdicts = relevant.map((a) =>
      sym(a.subs({ [unknown]: value }).evaluate())
    );
    if (verdicts.includes('False')) continue;
    if (verdicts.some((v) => v !== 'True')) undecided = true;
    else kept.push(root);
  }
  return undecided ? undefined : kept;
}

/**
 * The roots `roots` of `equation` in `unknown` that satisfy the assumptions
 * in effect on `unknown` (`filterRootsByAssumptions()`), or `undefined` when
 * there is no answer.
 *
 * When the unknown is in a trig function of the equation (`trigTerms()`),
 * also in a factor of a product, a root can stand for its family of roots
 * (`withoutPeriodicDuplicates()`). An assumption that removes a root does
 * not remove the members of its family for which the assumption holds:
 * `x > 0` removes the root `0` of `cos(x) = 1`, and its family holds `2π`.
 * The result is then `undefined`, unless each family of `roots` still has a
 * kept root: `x > 0` removes `-π/2` of `sin(x) = -1` and keeps `3π/2`, of
 * the same family. The families are counted with
 * `withoutPeriodicDuplicates()`, which keeps one root of each family: as
 * the kept roots are a part of `roots`, an equal count means that no family
 * is lost. When the equation is not periodic (`(x - 5)(cos(x) - 1) = 0`),
 * `withoutPeriodicDuplicates()` keeps each root, and a removed root gives
 * `undefined`.
 */
export function filterPeriodicRootsByAssumptions(
  ce: ComputeEngine,
  equation: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>
): ReadonlyArray<Expression> | undefined {
  const kept = filterRootsByAssumptions(ce, roots, unknown);
  if (kept === undefined || kept.length === roots.length) return kept;
  // A trig function of the unknown anywhere in the equation, also in a
  // factor of a product: `(x - 5)(cos(x) - 1) = 0` has the family `2πt`.
  const terms = trigTerms(classifyPredicate(equation).predBody, unknown);
  if (terms !== undefined && terms.length === 0) return kept;
  const families = (list: ReadonlyArray<Expression>) =>
    withoutPeriodicDuplicates(ce, equation, unknown, list).length;
  return families(kept) === families(roots) ? kept : undefined;
}

/**
 * The conditions under which `value` is an element of `domain`, for a
 * membership that is not decided (`domainMembership()`).
 *
 * For an `Interval`, they are the comparisons with its bounds that are not
 * decided: `2 ∈ Interval(0, a)` is `2 ≤ a`, and it has no condition when
 * `a > 3` is assumed. Each comparison is false for a value that is not real. A
 * lower bound of -∞ or an upper bound of +∞ gives no comparison, because a root
 * is finite. For another domain, the condition is the membership itself.
 *
 * There is no condition for the real line and for the complex numbers
 * (`isPrincipalValueDomain()`): the root finder gives a root of a real unknown
 * only when it is real for real parameters, or with the condition where it is
 * real, and it reads a parameter with no declared type as real
 * (`filterRootsByType()`).
 */
function membershipConditions(
  domain: Expression,
  value: Expression
): Expression[] {
  const ce = domain.engine;
  if (isPrincipalValueDomain(domain)) return [];
  domain = withConstantValues(domain);
  value = withConstantValues(value).evaluate();
  if (isFunction(domain, 'Interval') && domain.nops === 2) {
    const [lower, upper] = domain.ops;
    const compare = (bound: Expression, isLower: boolean): Expression[] => {
      const open = isFunction(bound, 'Open');
      const end = open || isFunction(bound, 'Closed') ? bound.op1 : bound;
      if (end.isSame(isLower ? -Infinity : Infinity)) return [];
      const c = ce
        .function(
          open ? 'Less' : 'LessEqual',
          isLower ? [end, value] : [value, end]
        )
        .evaluate();
      return sym(c) === 'True' ? [] : [c];
    };
    return [...compare(lower, true), ...compare(upper, false)];
  }
  return [ce.function('Element', [value, domain]).evaluate()];
}

/**
 * Whether the evaluated root `value` is an element of `domain`: `true` or
 * `false` when this is decided, `undefined` otherwise. The answer is that of
 * `domain.contains()`, of `contains()` for the numeric value, or else that
 * of the `Element` operator: `-2` is not in `Interval(0, a)`, and `2` is not
 * decided.
 */
function domainMembership(
  domain: Expression,
  value: Expression
): boolean | undefined {
  domain = withConstantValues(domain);
  value = withConstantValues(value);
  if (!isDecisiveCheck(domain) || !isDecisiveCheck(value)) return undefined;
  value = value.evaluate();
  let contained = domain.contains(value);
  // A concrete-valued root that the (exact) membership test cannot decide —
  // e.g. an expanded periodic root `2π` against an integer `Range`'s step grid,
  // which `contains` leaves `undefined` for a symbolic target — is decided
  // numerically. The numeric fallback only flips an `undefined` when the value
  // is a finite real number; a truly symbolic value (with free variables) still
  // yields `NaN` and is not decided.
  if (contained === undefined) {
    const n = value.N();
    if (Number.isFinite(n.re) && n.im === 0) contained = domain.contains(n);
  }
  if (contained === true) return true;
  // The `Element` operator decides more than `contains()`: it compares the
  // value with each bound of an `Interval` or a `Range` on its own, so `-2`
  // is not in `Interval(0, a)` for each value of `a`, as it is below the
  // lower bound.
  const element = sym(value.engine._fn('Element', [value, domain]).evaluate());
  if (element === 'True') return true;
  if (element === 'False') return false;
  // `contains()` is false for a value that is not found as written, although a
  // parameter can make it an element: `2 ∈ [1, a]`, `c ∈ [1, 3]`.
  const elements = isSymbol(domain) ? domain.evaluate() : domain;
  if (contained === false && !searchMayStillMatch(elements, value))
    return false;
  // A `Filter` holds only elements of its source, whatever its predicate is.
  if (
    isFunction(domain, 'Filter') &&
    domainMembership(domain.op1, value) === false
  )
    return false;
  return undefined;
}

/**
 * The roots `roots` of a polynomial equation in `unknown`, which the root
 * finder gave for an unknown of type `number` (the complex roots included),
 * that are in `domain` and satisfy `condition`. A root whose membership is
 * decided false is removed, and a root whose membership is decided true is
 * kept.
 *
 * A root with a parameter whose membership is not decided is not kept as
 * it is: `x² = a` has the roots `√a` and `-√a`, which are not real for
 * `a < 0`. Over the real line (`RealNumbers`, or an interval from -∞ to +∞),
 * the root is kept with the condition on its parameters that holds where it
 * is real (`realRootGuard()`): `If(0 ≤ a, √a)`. The condition goes through
 * `conditionalValue()`, thus an assumption that decides it gives the bare
 * root (`a > 0`) or removes the root (`a < 0`). Over another domain, or when
 * no such condition is found, the result is `undefined`: there is no answer,
 * and the `Solve` stays unevaluated.
 *
 * The guard states only where the root is real. Thus a guarded root also
 * needs each other constraint on the unknown to be decided true at the root:
 * `condition`, and each assumption that constrains only the unknown. When
 * one of them is not decided (`x² = a` with the condition `x < -5`), or when
 * the `Solve` has side conditions (`hasSideConditions`), the result is
 * `undefined`.
 */
function polynomialRootsInDomain(
  ce: ComputeEngine,
  domain: Expression,
  unknown: string,
  roots: ReadonlyArray<Expression>,
  condition: Expression | undefined,
  hasSideConditions: boolean
): Expression[] | undefined {
  const realLine =
    isPrincipalValueDomain(domain) && sym(domain) !== 'ComplexNumbers';
  const result: Expression[] = [];
  for (const root of roots) {
    const value = root.evaluate();
    const contained = domainMembership(domain, value);
    if (contained === false) continue;
    const satisfies =
      condition === undefined || conditionValue(condition, unknown, value);
    if (satisfies === false) continue;
    if (contained === true) {
      result.push(root);
      continue;
    }
    if (
      !realLine ||
      satisfies !== true ||
      hasSideConditions ||
      unknownAssumptions(ce, unknown).some(
        (a) => sym(a.subs({ [unknown]: value }).evaluate()) !== 'True'
      )
    )
      return undefined;
    const guard = realRootGuard(value);
    if (guard === undefined) return undefined;
    const guarded = conditionalValue(ce, root, guard);
    if (guarded !== null) result.push(guarded);
  }
  return result;
}

/**
 * The roots of the polynomial equation `equation` for the unknown `x`
 * declared `real`, the same roots as for `x ∈ RealNumbers`
 * (`polynomialRootsInDomain()`): a root whose realness depends on a
 * parameter is kept with the condition on the parameter that holds where
 * the root is real. `x² + a·x + b = 0` gives `If(0 ≤ a² − 4b, (−a ± √(a² −
 * 4b))/2)`, and `x² = a` gives `If(0 ≤ a, ±√a)`.
 *
 * The root finder removes such a root for an unknown declared real, because
 * its type does not show that it is real (`filterRootsByType()`), and the
 * list is then not an answer. Here the polynomial is solved for an unknown
 * of type `number`, which gives all its roots, and each root is decided as
 * over `RealNumbers`.
 *
 * The result is `undefined` when this does not apply or does not decide: the
 * type of `x` is not exactly `real` (`integer`, `real<0..1>`, or a type
 * narrowed by an assumption), `equation` is not a polynomial in `x`, the
 * list of its roots is not complete (`partialRootListReason()`), or a root
 * has no such condition (`polynomialRootsInDomain()`). It is also
 * `undefined` when the host added root templates to `ce.solveRules`
 * (`hasHostSolveRules()`): the second solve would run their conditions and
 * replacements again, and a host callback runs once for each solve.
 */
export function guardedRealPolynomialRoots(
  ce: ComputeEngine,
  equation: Expression,
  x: string,
  condition: Expression | undefined,
  hasSideConditions: boolean
): Expression[] | undefined {
  if (unknownType(ce, x).type !== 'real' || hasHostSolveRules(ce))
    return undefined;
  const { predBody, isEquation } = classifyPredicate(equation);
  if (
    !isEquation ||
    !getPolynomialCoefficients(
      withExactIntegerExponents(predBody, x) ?? predBody,
      x
    )
  )
    return undefined;
  const stats = {
    candidates: false,
    undecided: false,
    partial: false,
    userRule: false,
  };
  const roots = symbolicRoots(ce, equation, x, 'number', stats);
  if (
    roots.length === 0 ||
    stats.userRule ||
    partialRootListReason(equation, x, roots, stats) !== undefined
  )
    return undefined;
  return polynomialRootsInDomain(
    ce,
    ce.symbol('RealNumbers'),
    x,
    roots,
    condition,
    hasSideConditions
  );
}

/**
 * The values of the one unknown `x` in a solution: the roots themselves, or
 * the value of `x` in each record of a system (`{x: 1}` for
 * `[x = 1, 2x = 2]`). A record without `x` leaves it free, which a list of
 * roots cannot show: the result is then `undefined`.
 */
export function valuesOfUnknown(
  solution:
    | ReadonlyArray<Expression>
    | Record<string, Expression>
    | Array<Record<string, Expression>>,
  x: string
): Expression[] | undefined {
  const values: Expression[] = [];
  for (const item of Array.isArray(solution) ? solution : [solution]) {
    const value = isExpression(item)
      ? item
      : (item as Record<string, Expression>)[x];
    if (value === undefined) return undefined;
    values.push(value);
  }
  return values;
}

/**
 * Why there is no answer for an equation (`rootsOfEquation()`): a reason of
 * `partialRootListReason()`, or `'no-roots'` when the root finder gave no
 * root and the equation is not shown to have none (`emptyRootsAnswer()`).
 */
export type IncompleteReason =
  'factor' | 'non-invertible' | 'undecided' | 'no-roots';

/**
 * The roots of the single equation `equation` in `x`, or the reason why there
 * is no answer. A `Congruent` is a congruence, and another `equation` that
 * is not an `Equal` is read as `equation = 0`.
 *
 * `expr.solve()` and `expr.explain('solve')` both use this function, so that
 * an explanation has the roots that `solve()` gives. When there is a `trace`,
 * the steps of the root finder and a step for each group of removed roots are
 * added to it. The step that names the solutions is left to the caller.
 */
export function rootsOfEquation(
  ce: ComputeEngine,
  equation: Expression,
  x: string,
  trace?: RuleSteps
): ReadonlyArray<Expression> | IncompleteReason {
  const traceRemoved = (
    because: string,
    before: ReadonlyArray<Expression>,
    after: ReadonlyArray<Expression>
  ) => {
    if (!trace || after.length >= before.length) return;
    const removed = before.filter((r) => !after.some((a) => a.isSame(r)));
    trace.push({ value: rootsAsEquations(ce, x, removed), because });
  };

  // A symbol or a literal that is not a number (`True`, a string) is not an
  // equation.
  if (
    !isFunction(equation) &&
    !isSymbol(equation, x) &&
    !equation.type.isUnknown &&
    !equation.type.matches('number')
  )
    return 'no-roots';

  // A linear congruence gives one family of roots: `3x ≡ 2 (mod 7)` is
  // `x ≡ 3 (mod 7)`, thus `3 + 7k`. A congruence that is not linear goes to
  // the root finder, which gives no answer.
  const residues = solveCongruence(ce, equation, x);
  if (residues !== undefined) {
    const residue = trace ? congruenceResidue(equation, x) : undefined;
    if (residue === 'none')
      trace!.push({
        value: rootsAsEquations(ce, x, []),
        because: 'solve.congruence-none',
      });
    else if (residue !== undefined)
      trace!.push({
        value: ce.function('Congruent', [
          ce.symbol(x),
          ce.number(residue.r),
          ce.number(residue.m),
        ]),
        because: 'solve.congruence',
      });
    return filterRootsByAssumptions(ce, residues, x) ?? 'undecided';
  }

  const stats = { candidates: false, undecided: false };
  const roots = findUnivariateRoots(equation, x, 0, trace, stats);

  // For an unknown declared `real`, a polynomial root that is real for some
  // values of a parameter only is kept with its condition, as the `Solve`
  // operator does (`guardedRealPolynomialRoots()`).
  const realRoots = stats.undecided
    ? guardedRealPolynomialRoots(ce, equation, x, undefined, false)
    : undefined;
  if (realRoots !== undefined)
    return filterRootsByAssumptions(ce, realRoots, x) ?? 'undecided';

  // A list that is only a part of the roots is not an answer:
  // `(x - 1)·BesselJ(0, x) = 0` gives only `1`, and `(x - 2)(x + e^x) = 0`
  // gives only `2` (`partialRootListReason()`).
  const reason = partialRootListReason(equation, x, roots, stats);
  if (reason !== undefined) return reason;

  // The assumptions on the unknown: `n > 0` removes the negative root of
  // `n^2 = 16`. They are applied here and not in `findUnivariateRoots()`,
  // which calls itself with other variables. There is no answer when an
  // assumption is not decided at a root, or when it removes a root of a
  // periodic equation whose family can hold other roots
  // (`filterPeriodicRootsByAssumptions()`).
  const kept = filterPeriodicRootsByAssumptions(ce, equation, x, roots);
  if (kept === undefined) return 'undecided';
  traceRemoved('solve.filter-domain', roots, kept);

  // An empty list states that there is no root. It is the answer only when
  // the `Solve` operator gives it too (`emptyRootsAnswer()`): `e^x = x + 2`
  // has roots that the root finder cannot find. An identity (`x = x`) gives
  // a list with one free parameter. When a test of a candidate was not
  // decided (the type `real` at `±√a`), the reason is `'undecided'`.
  if (kept.length === 0) {
    const answer = emptyRootsAnswer(ce, equation, x, stats, false);
    if (answer === undefined) return stats.undecided ? 'undecided' : 'no-roots';
    return isFunction(answer) ? answer.ops : [];
  }

  // One root of each family of a periodic equation: `sin(x) = -1` gives
  // `-π/2` and not also `3π/2` (`withoutPeriodicDuplicates()`).
  const unique = withoutPeriodicDuplicates(ce, equation, x, kept);
  traceRemoved('solve.periodic-duplicate', kept, unique);
  return unique;
}

/**
 * Exact confirmation of a candidate: substitute the unknown(s) and evaluate
 * with the engine (not the compiled float). For an equation, the residual must
 * be exactly zero; for a boolean predicate, it must evaluate to `True`. The
 * substitution is a record so the same check serves the univariate path (one
 * unknown) and the multi-variable path (a whole candidate tuple at once).
 *
 * Returns `undefined` when the check does not decide because the value
 * still has a call that was not computed (`holdsOpenCall()`: `x + g(2) = 9`
 * at `x = 1` is `g(2) - 8`), or a free symbol: a parameter with no value.
 * `x − a = 0` at `x = 1` is `1 − a`, which is zero for `a = 1` only, and
 * `x > a` at `x = 1` is `1 > a`. Such a candidate is not a non-root, and the
 * caller stays inert: before, each candidate was dropped, and
 * `Solve(x − a = 0, x ∈ 1..5)` and `Solve(x > a, x ∈ 1..5)` were `[]`,
 * which states that there is no solution.
 *
 * A predicate that is neither `True` nor `False` and whose free symbols are
 * all collections is read as `False`, as before: `n > 17 ∨ sin(P) > 5` over
 * `1..20`, with `P` an abstract collection, gives `[18, 19, 20]`.
 */
function confirmExact(
  predBody: Expression,
  isEquation: boolean,
  subs: Record<string, Expression>
): boolean | undefined {
  const written = predBody.subs(subs);
  const checked = withConstantValues(written);
  const v = checked.evaluate();
  noteUninitializedRead(v, subs);
  // The name of a constant can also be the unknown of a nested `Solve`, where
  // its value is an error.
  if (checked !== written && !v.isValid) return undefined;
  if (isEquation) {
    if (v.isIdenticallyEqual(0) === true) return true;
    return v.unknowns.length > 0 || hasArbitraryConstant(v) || holdsOpenCall(v)
      ? undefined
      : false;
  }
  const s = sym(v);
  if (s === 'True') return true;
  if (s === 'False') return false;
  const ce = v.engine;
  return hasArbitraryConstant(v) ||
    holdsOpenCall(v) ||
    v.unknowns.some((name) => !ce.symbol(name).type.matches('collection<any>'))
    ? undefined
    : false;
}

/** Whether the evaluated expression `e` holds a call that the evaluation did
 * not compute: a call of an undeclared function, of one declared with a type
 * only, or of one whose handler gives no value. The value of the call is not
 * known, and `unknowns` does not hold the name of the function. A call of a
 * library operator is not such a call, nor is a collection. An `Error` is not
 * entered: its trace is made of heads with no definition. */
function holdsOpenCall(e: Expression): boolean {
  if (!isFunction(e) || e._numericStore !== undefined) return false;
  if (e.operator === 'Error') return false;
  if (e.ops.some(holdsOpenCall)) return true;
  return (
    !isLibraryOperator(e, e.operator) &&
    e.operatorDefinition?.collection === undefined
  );
}

/** Whether no expression of `exprs`, with the values of the constants, draws a
 * random number (`isDecisiveCheck()`). */
function areDecisiveChecks(
  exprs: ReadonlyArray<Expression | undefined>,
  unknowns: ReadonlyArray<string>
): boolean {
  return exprs.every(
    (e) => e === undefined || isDecisiveCheck(withConstantValues(e), unknowns)
  );
}

/** Whether `domain` has no element, and its bounds do not draw a random
 * number. */
function isEmptyDomain(domain: Expression): boolean {
  return (
    smallCount(domain) === 0 && isDecisiveCheck(withConstantValues(domain))
  );
}

/**
 * Evaluate a condition predicate where `candidate` gives the values of the
 * unknowns.
 */
function evaluateCondition(
  condition: Expression,
  candidate: Record<string, Expression>
): Expression {
  const c = withConstantValues(condition.subs(candidate)).evaluate();
  noteUninitializedRead(c, candidate);
  return c;
}

/**
 * The value of a condition predicate at `value`: `true`/`false` for a decided
 * boolean, `undefined` when it does not reduce to a boolean.
 */
function conditionValue(
  condition: Expression,
  unknown: string,
  value: Expression
): boolean | undefined {
  const s = sym(evaluateCondition(condition, { [unknown]: value }));
  if (s === 'True') return true;
  if (s === 'False') return false;
  return undefined;
}
