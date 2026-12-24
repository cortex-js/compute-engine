import type {
  Expression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import { isFunction, isSymbol, sym } from './type-guards.js';
import {
  solveLinearSystem,
  solvePolynomialSystem,
  solveLinearInequalitySystem,
} from './solve-linear-system.js';
import { congruenceResidue } from './solve-congruence.js';
import { filteredUnknownType, unknownType } from './solve.js';
import {
  arbitraryIntegers,
  hasArbitraryConstant,
} from './arbitrary-constants.js';
import {
  filterRootsByAssumptions,
  jointAssumptions,
  rootsOfSolution,
  unknownAssumptions,
} from './solve-domain.js';
import { getPolynomialCoefficients, polynomialDegree } from './polynomials.js';
import { chineseRemainder, lcm } from '../numerics/numeric-bigint.js';

/** The comparisons that can be a chain: `Less(a, b, c)` is `a < b < c`. */
const CHAIN_COMPARISONS: ReadonlySet<string> = new Set([
  'Equal',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
]);

/**
 * Replace each comparison chain of `equations` by the comparisons of its
 * adjacent operands: `a = b = c` becomes `a = b` and `b = c`. The system
 * solvers read only the first two operands of an equation or an inequality.
 * Without this step, they drop the later links of a chain, and give a
 * solution that does not satisfy them.
 */
function splitComparisonChains(
  ce: ComputeEngine,
  equations: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  if (
    !equations.some(
      (eq) =>
        isFunction(eq) && CHAIN_COMPARISONS.has(eq.operator) && eq.nops > 2
    )
  )
    return equations;
  const result: Expression[] = [];
  for (const eq of equations) {
    if (isFunction(eq) && CHAIN_COMPARISONS.has(eq.operator) && eq.nops > 2) {
      for (let i = 0; i + 1 < eq.nops; i++)
        result.push(ce.function(eq.operator, [eq.ops[i], eq.ops[i + 1]]));
    } else result.push(eq);
  }
  return result;
}

/** Solve a system of equations or inequalities given as an array of
 * expressions (from List or And). Returns null if no solution found.
 *
 * The optional `trace` accumulator is pure observation for
 * `expr.explain('solve')`: when present, the equality strategies record
 * their steps into a provisional local trace that is spliced into `trace`
 * only when that strategy produces the answer (failed strategies leave no
 * steps). The plain `solve()` path passes no accumulator and allocates
 * nothing. */
export function solveSystem(
  ce: ComputeEngine,
  equations: ReadonlyArray<Expression>,
  varNames: string[],
  trace?: RuleSteps
): null | Record<string, Expression> | Array<Record<string, Expression>> {
  equations = splitComparisonChains(ce, equations);
  if (equations && equations.every((eq) => eq.operator === 'Equal')) {
    // Try linear system first
    const linTrace: RuleSteps | undefined = trace ? [] : undefined;
    const linearResult = solveLinearSystem([...equations], varNames, linTrace);
    if (linearResult && filterSolutionByTypes(ce, varNames, linearResult)) {
      // The record is each solution of the system (a parametric record
      // when the system has more than one): a test that is `False` at it
      // leaves no solution.
      const verdict = assumptionVerdict(ce, varNames, linearResult);
      if (verdict === 'undecided') return null;
      if (trace && linTrace) {
        trace.push(...linTrace);
        if (verdict === 'drop')
          trace.push({
            value: candidateAsEquationList(ce, varNames, linearResult),
            because: 'solve.system.reject',
          });
      }
      return verdict === 'keep' ? linearResult : [];
    }

    // Try polynomial system (non-linear)
    const polyTrace: RuleSteps | undefined = trace ? [] : undefined;
    const polyResult = solvePolynomialSystem(
      [...equations],
      varNames,
      polyTrace
    );
    if (polyResult) {
      // An empty list is a decision: the system has no real solution, nor a
      // complex one for unknowns declared `complex`
      // (`solvePolynomialSystem()`), as an empty list is for a system of
      // congruences below.
      if (polyResult.length === 0) {
        if (trace && polyTrace) trace.push(...polyTrace);
        return [];
      }
      const filtered = polyResult.filter((s) =>
        filterSolutionByTypes(ce, varNames, s)
      );
      if (filtered.length > 0) {
        // Only the Gröbner basis strategy gives each solution of the system:
        // the other strategies give one root of each periodic family
        // (`sin(y) = 0`), and only the real roots of an unknown declared
        // `complex`. When the tests remove each solution of the list, there
        // can be a solution that is not in the list: there is no answer.
        // When an equation is not a polynomial in the unknowns, a solution
        // of the list can stand for a family, which can hold a solution
        // that the tests keep (`x = y = 2π` of `[x - y = 0, sin(y) = 0]`
        // for `x > 2`): a removed solution gives no answer.
        const kept = keptByAssumptions(ce, varNames, filtered);
        if (kept === undefined || kept.length === 0) return null;
        if (
          kept.length < filtered.length &&
          !allPolynomial(equations, varNames)
        )
          return null;
        if (trace && polyTrace) {
          trace.push(...polyTrace);
          pushRejections(ce, varNames, filtered, kept, trace);
        }
        return kept;
      }
    }
  }

  // System of simultaneous linear congruences in a single unknown, combined
  // via the Chinese Remainder Theorem (moduli need not be coprime). Each
  // congruence must reduce to a single residue class `x ≡ rᵢ (mod mᵢ)`; the
  // merged solution is `x ≡ x₀ (mod lcm(mᵢ))`, emitted as a parametric family
  // `x₀ + M·t`. Any congruence that declines falls through to the paths below.
  if (
    equations &&
    varNames.length === 1 &&
    equations.length > 0 &&
    equations.every((eq) => eq.operator === 'Congruent')
  ) {
    const residues: bigint[] = [];
    const moduli: bigint[] = [];
    let declined = false;
    for (const eq of equations) {
      const res = congruenceResidue(eq, varNames[0]);
      if (res === undefined) {
        declined = true;
        break;
      }
      // A congruence with no solution: the system has no solution. The
      // answer is an empty list, not `null`, which states that the solver
      // cannot solve the system.
      if (res === 'none') return [];
      residues.push(res.r);
      moduli.push(res.m);
    }
    if (!declined) {
      const combined = chineseRemainder(residues, moduli);
      if (combined === null) return []; // inconsistent system: no solution
      let M = 1n;
      for (const mm of moduli) M = lcm(M, mm);
      const container = ce.function('List', [...equations]);
      const t = arbitraryIntegers(ce, container, 1)[0];
      const root =
        M === 1n
          ? t
          : ce.function('Add', [
              ce.number(combined),
              ce.function('Multiply', [ce.number(M), t]),
            ]);
      // A family is kept only when each test holds for each of its members
      // (`assumptionVerdict()`).
      const solution = { [varNames[0]]: root };
      return assumptionVerdict(ce, varNames, solution) === 'keep'
        ? solution
        : null;
    }
  }

  // Check for inequality systems (Less, LessEqual, Greater, GreaterEqual)
  const inequalityOps = ['Less', 'LessEqual', 'Greater', 'GreaterEqual'];
  if (
    equations &&
    equations.every((eq) => inequalityOps.includes(eq.operator ?? ''))
  ) {
    const inqTrace: RuleSteps | undefined = trace ? [] : undefined;
    const inequalityResult = solveLinearInequalitySystem(
      [...equations],
      varNames,
      inqTrace
    );
    if (inequalityResult) {
      const filtered = inequalityResult.filter((s) =>
        filterSolutionByTypes(ce, varNames, s)
      );
      if (filtered.length > 0) {
        if (!regionWithinAssumptions(ce, varNames, filtered)) return null;
        if (trace && inqTrace) trace.push(...inqTrace);
        return filtered;
      }
    }
  }

  // Mixed equality + inequality system
  if (equations) {
    const equalities = equations.filter((eq) => eq.operator === 'Equal');
    const inequalities = equations.filter((eq) =>
      inequalityOps.includes(eq.operator ?? '')
    );

    // Only handle if all equations are equalities or inequalities (no unknowns)
    if (
      equalities.length > 0 &&
      inequalities.length > 0 &&
      equalities.length + inequalities.length === equations.length
    ) {
      // Provisional trace for the whole mixed branch: the Gaussian-elimination
      // steps, the per-candidate constraint checks, and any rejections. Spliced
      // into `trace` only when this branch produces the returned solution.
      const mixTrace: RuleSteps | undefined = trace ? [] : undefined;

      // Solve equalities first
      const linearResult = solveLinearSystem(
        [...equalities],
        varNames,
        mixTrace
      );
      if (linearResult) {
        // Single parametric solution — check against inequalities
        if (mixTrace)
          mixTrace.push({
            value: constraintsWithCandidate(ce, inequalities, linearResult),
            because: 'solve.system.check-constraints',
          });
        if (satisfiesInequalities(linearResult, inequalities)) {
          if (filterSolutionByTypes(ce, varNames, linearResult)) {
            // The record is each solution of the equalities: a test that is
            // `False` at it leaves no solution.
            const verdict = assumptionVerdict(ce, varNames, linearResult);
            if (verdict === 'undecided') return null;
            if (trace && mixTrace) {
              trace.push(...mixTrace);
              if (verdict === 'drop')
                trace.push({
                  value: candidateAsEquationList(ce, varNames, linearResult),
                  because: 'solve.system.reject',
                });
            }
            return verdict === 'keep' ? linearResult : [];
          }
          return null;
        }
        // Candidate violates a constraint: reject and try the polynomial route.
        if (mixTrace)
          mixTrace.push({
            value: candidateAsEquationList(ce, varNames, linearResult),
            because: 'solve.system.reject',
          });
      }

      // Try polynomial system
      const polyResult = solvePolynomialSystem(
        [...equalities],
        varNames,
        mixTrace
      );
      if (polyResult) {
        const accepted: Array<Record<string, Expression>> = [];
        for (const s of polyResult) {
          let ok =
            satisfiesInequalities(s, inequalities) &&
            filterSolutionByTypes(ce, varNames, s);
          if (ok) {
            const verdict = assumptionVerdict(ce, varNames, s);
            if (verdict === 'undecided') return null;
            // A removed solution can stand for a family that holds a
            // solution (see the polynomial path above): no answer.
            if (verdict === 'drop' && !allPolynomial(equalities, varNames))
              return null;
            ok = verdict === 'keep';
          }
          if (mixTrace)
            mixTrace.push({
              value: constraintsWithCandidate(ce, inequalities, s),
              because: 'solve.system.check-constraints',
            });
          if (ok) accepted.push(s);
          else if (mixTrace)
            mixTrace.push({
              value: candidateAsEquationList(ce, varNames, s),
              because: 'solve.system.reject',
            });
        }
        if (accepted.length > 0) {
          if (trace && mixTrace) trace.push(...mixTrace);
          return accepted;
        }
      }
    }
  }

  return null;
}

/** The list of inequality constraints with a candidate solution substituted
 * (unevaluated, so it shows e.g. `List(Greater(3, 0))` rather than `True`). */
function constraintsWithCandidate(
  ce: ComputeEngine,
  inequalities: ReadonlyArray<Expression>,
  solution: Record<string, Expression>
): Expression {
  return ce.function(
    'List',
    inequalities.map((ineq) => ineq.subs(solution, { canonical: true }))
  );
}

/** A candidate solution record as `List(Equal(x, …), Equal(y, …))` in
 * `varNames` order. */
function candidateAsEquationList(
  ce: ComputeEngine,
  varNames: string[],
  solution: Record<string, Expression>
): Expression {
  const eqs: Expression[] = [];
  for (const v of varNames)
    if (v in solution)
      eqs.push(ce.function('Equal', [ce.symbol(v), solution[v]]));
  return ce.function('List', eqs);
}

/** Check whether a solution record satisfies all inequality constraints.
 * Substitutes the solution into each inequality and evaluates. */
function satisfiesInequalities(
  solution: Record<string, Expression>,
  inequalities: ReadonlyArray<Expression>
): boolean {
  return inequalities.every((ineq) => {
    const substituted = ineq.subs(solution, { canonical: true }).evaluate();
    return isSymbol(substituted, 'True');
  });
}

/** Solve an Or expression by solving each operand independently and merging
 * results. For univariate: collects Expression[], deduplicates via JSON.
 * For multivariate: collects Record[], deduplicates similarly. */
export function solveOr(
  operands: ReadonlyArray<Expression>,
  varNames: string[]
): null | ReadonlyArray<Expression> | Array<Record<string, Expression>> {
  if (varNames.length === 1) {
    // Univariate: collect all roots, deduplicate
    const seen = new Set<string>();
    const results: Expression[] = [];
    for (const op of operands) {
      // An alternative that is a system (`x = 2 ∧ 2x = 4`) gives a record.
      const sol = rootsOfSolution(op.solve(varNames), varNames[0]);
      // An alternative with no answer (the solver cannot solve it, or finds
      // only a part of its roots) can have roots that are not in the other
      // lists: the union is not an answer.
      if (sol === null) return null;
      for (const s of sol) {
        const key = JSON.stringify(s.json);
        if (!seen.has(key)) {
          seen.add(key);
          results.push(s);
        }
      }
    }
    // Each alternative gave all its roots (`op.solve()` returns `null`
    // otherwise, see `emptyRootsAnswer()`), thus the union is the answer,
    // also when it is empty: `e^x = -1 ∨ e^x = -2` has no root.
    return results;
  }

  // Multivariate: collect Record solutions, deduplicate
  const seen = new Set<string>();
  const results: Array<Record<string, Expression>> = [];
  for (const op of operands) {
    const sol = op.solve(varNames);
    if (!sol) continue;
    // Single Record result
    if (!Array.isArray(sol)) {
      const rec = sol as Record<string, Expression>;
      const key = JSON.stringify(
        Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, v.json]))
      );
      if (!seen.has(key)) {
        seen.add(key);
        results.push(rec);
      }
      continue;
    }
    // Array of Records
    for (const s of sol as Array<Record<string, Expression>>) {
      const key = JSON.stringify(
        Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.json]))
      );
      if (!seen.has(key)) {
        seen.add(key);
        results.push(s);
      }
    }
  }
  return results.length > 0 ? results : null;
}

/** Filter a multivariate solution by the declared types of the variables.
 * Returns true if the solution satisfies all type constraints.
 * Uses `=== false` instead of `!== true` so that symbolic/parametric
 * solutions (where type predicates return `undefined`) pass through.
 *
 * The type of a variable is the one that the solver reads (`unknownType()`):
 * a type inferred from an assigned value is not a type of the unknown. With
 * `x := 5`, the inferred type `integer` dropped the root `5/3` of
 * `[3x² − 2x − 4 = y, y = 1]`. */
export function filterSolutionByTypes(
  ce: ComputeEngine,
  variables: string[],
  solution: Record<string, Expression>
): boolean {
  for (const v of variables) {
    const varTypeObj = unknownType(ce, v);
    // A range (`integer<0..>`) is tested as its base type
    if (filteredUnknownType(ce, v) === undefined) continue;
    const val = solution[v]?.evaluate();
    if (!val) continue;
    if (varTypeObj.matches('integer') && val.isInteger === false) return false;
    if (varTypeObj.matches('rational') && val.isRational === false)
      return false;
    // `isExtendedReal` is membership of the extended real line — a finite
    // real OR one of the signed infinities — but the type name `real` denotes
    // the FINITE reals, so that test alone admitted `±oo` for a variable that
    // cannot hold it. `isInfinity === true` is the second decisive rejection;
    // an undecided value still passes, per the convention above.
    if (
      varTypeObj.matches('real') &&
      (val.isExtendedReal === false || val.isInfinity === true)
    )
      return false;
    // A variable declared `complex` (or `imaginary`) had no arm at all, so
    // `±oo`, `~oo` and `NaN` all passed into it unchecked. Those names, too,
    // denote FINITE values. `real` is a subtype of `complex`, so this test
    // also runs for a real-typed variable, where it rejects nothing the arm
    // above has not already rejected.
    if (
      varTypeObj.matches('complex') &&
      (val.isInfinity === true || val.isNaN === true)
    )
      return false;
  }
  return true;
}

/**
 * Whether `solution` satisfies the assumptions in effect on each unknown
 * and the bounds of its declared range, as a root of an equation in one
 * unknown does (`filterRootsByAssumptions()`), and the assumptions that
 * relate the unknowns (`jointAssumptions()`): `'drop'` when a test is
 * `False`, `'keep'` when each test is `True`, and `'undecided'` otherwise.
 * An undecided test gives no answer: the solution can be outside the
 * assumption, and it can be a solution.
 *
 * A value that holds an arbitrary constant (`3 + 5k`, with `k` an
 * `ArbitraryInteger`) stands for a family of values: a test that is `False`
 * at it does not show that each member is outside the assumption, thus it
 * is `'undecided'` too.
 */
function assumptionVerdict(
  ce: ComputeEngine,
  varNames: string[],
  solution: Record<string, Expression>
): 'keep' | 'drop' | 'undecided' {
  let undecided = false;
  for (const v of varNames) {
    const value = solution[v];
    if (value === undefined) continue;
    const kept = filterRootsByAssumptions(ce, [value], v);
    if (kept === undefined) undecided = true;
    else if (kept.length === 0) {
      if (!hasArbitraryConstant(value)) return 'drop';
      undecided = true;
    }
  }
  // An assumption that relates unknowns (`x > y`) is tested with the values
  // of each unknown of the solution at once. An unknown that has no value in
  // a parametric solution stays a symbol, which ranges over the values that
  // the assumptions in effect allow, as for the tests above: the test is
  // decided when it holds, or fails, for each of those values. An assumption
  // on the free unknowns only (`y > z` for the solution `{x: 1}`) is such a
  // range, not a test.
  const joint = jointAssumptions(ce, varNames);
  if (joint.length > 0) {
    const values: Record<string, Expression> = {};
    for (const v of varNames)
      if (solution[v] !== undefined) values[v] = solution[v].evaluate();
    const family = Object.values(values).some((x) => hasArbitraryConstant(x));
    for (const a of joint) {
      if (a.unknowns.every((v) => values[v] === undefined)) continue;
      const verdict = sym(a.subs(values).evaluate());
      if (verdict === 'False') {
        if (!family) return 'drop';
        undecided = true;
      } else if (verdict !== 'True') undecided = true;
    }
  }
  return undecided ? 'undecided' : 'keep';
}

/**
 * The solutions of `solutions` that satisfy the assumptions and the
 * declared ranges of the unknowns (`assumptionVerdict()`), or `undefined`
 * when a test is not decided at a solution that no test removes.
 */
function keptByAssumptions(
  ce: ComputeEngine,
  varNames: string[],
  solutions: Array<Record<string, Expression>>
): Array<Record<string, Expression>> | undefined {
  const kept: Array<Record<string, Expression>> = [];
  let undecided = false;
  for (const s of solutions) {
    const verdict = assumptionVerdict(ce, varNames, s);
    if (verdict === 'keep') kept.push(s);
    else if (verdict === 'undecided') undecided = true;
  }
  return undecided ? undefined : kept;
}

/** Whether each equation of `equations` is a polynomial in each unknown of
 * `varNames` (`polynomialDegree()`). */
function allPolynomial(
  equations: ReadonlyArray<Expression>,
  varNames: string[]
): boolean {
  return equations.every((eq) => {
    if (!isFunction(eq) || eq.nops !== 2) return false;
    const diff = eq.op1.sub(eq.op2);
    return varNames.every((v) => polynomialDegree(diff, v) >= 0);
  });
}

/** Push a `solve.system.reject` step to `trace` for each solution of
 * `solutions` that is not in `kept`. */
function pushRejections(
  ce: ComputeEngine,
  varNames: string[],
  solutions: Array<Record<string, Expression>>,
  kept: Array<Record<string, Expression>>,
  trace: RuleSteps
): void {
  for (const s of solutions)
    if (!kept.includes(s))
      trace.push({
        value: candidateAsEquationList(ce, varNames, s),
        because: 'solve.system.reject',
      });
}

/** The sets that hold each real number: a membership of an unknown in one
 * of them holds on each region of the real plane. */
const REAL_SUPERSETS: ReadonlySet<string> = new Set([
  'RealNumbers',
  'ExtendedRealNumbers',
  'ComplexNumbers',
  'ExtendedComplexNumbers',
]);

/**
 * Whether the region of a system of linear inequalities, given by its
 * `vertices`, is inside the assumptions and the declared ranges of the
 * unknowns (`unknownAssumptions()`).
 *
 * The region is the convex polygon of its vertices. A test that is a
 * comparison of a polynomial of degree one in its unknown (`x < 3`) holds
 * on a half-plane: when it is `True` at each vertex, it is `True` on the
 * region, and so does a membership in a set that holds each real number
 * (`x ∈ ℝ`). Any other test (`x ≠ 3`, `x ∈ ℤ`, `x² > 1`) can remove a part of
 * the region, which the list of vertices cannot show, and a test that is
 * not `True` at a vertex removes a part of it: there is then no answer.
 */
function regionWithinAssumptions(
  ce: ComputeEngine,
  varNames: string[],
  vertices: Array<Record<string, Expression>>
): boolean {
  for (const v of varNames) {
    for (const a of unknownAssumptions(ce, v)) {
      if (!isFunction(a) || a.nops !== 2) return false;
      // `x ∈ ℝ` holds on each real region.
      if (
        a.operator === 'Element' &&
        isSymbol(a.op1, v) &&
        isSymbol(a.op2) &&
        REAL_SUPERSETS.has(a.op2.symbol)
      )
        continue;
      if (
        !['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(a.operator)
      )
        return false;
      const degree = polynomialDegree(a.op1.sub(a.op2), v);
      if (degree < 0 || degree > 1) return false;
      for (const vertex of vertices) {
        const value = vertex[v];
        if (value === undefined) return false;
        if (!isSymbol(a.subs({ [v]: value.evaluate() }).evaluate(), 'True'))
          return false;
      }
    }
  }
  // An assumption that relates unknowns (`x > y`) holds on a half-plane when
  // it is a comparison of a polynomial of degree one in the unknowns taken
  // together: the coefficient of each unknown holds no other unknown.
  for (const a of jointAssumptions(ce, varNames)) {
    if (!isFunction(a) || a.nops !== 2) return false;
    if (!['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(a.operator))
      return false;
    const diff = a.op1.sub(a.op2);
    for (const v of a.unknowns) {
      const coefficients = getPolynomialCoefficients(diff, v);
      if (coefficients === null || coefficients.length > 2) return false;
      const slope = coefficients[1];
      if (slope !== undefined && varNames.some((w) => slope.has(w)))
        return false;
    }
    for (const vertex of vertices) {
      const values: Record<string, Expression> = {};
      for (const v of a.unknowns) {
        const value = vertex[v];
        if (value === undefined) return false;
        values[v] = value.evaluate();
      }
      if (!isSymbol(a.subs(values).evaluate(), 'True')) return false;
    }
  }
  return true;
}
