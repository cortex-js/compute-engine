import type {
  Expression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import { isFunction, isSymbol } from './type-guards.js';
import {
  solveLinearSystem,
  solvePolynomialSystem,
  solveLinearInequalitySystem,
} from './solve-linear-system.js';
import { congruenceResidue } from './solve-congruence.js';
import { filteredUnknownType, unknownType } from './solve.js';
import { arbitraryIntegers } from './arbitrary-constants.js';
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
      if (trace && linTrace) trace.push(...linTrace);
      return linearResult;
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
        if (trace && polyTrace) trace.push(...polyTrace);
        return filtered;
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
      return { [varNames[0]]: root };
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
            if (trace && mixTrace) trace.push(...mixTrace);
            return linearResult;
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
          const ok =
            satisfiesInequalities(s, inequalities) &&
            filterSolutionByTypes(ce, varNames, s);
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
      const sol = op.solve(varNames) as ReadonlyArray<Expression> | null;
      // An alternative with no answer (the solver cannot solve it, or finds
      // only a part of its roots) can have roots that are not in the other
      // lists: the union is not an answer.
      if (sol === null) return null;
      if (!Array.isArray(sol)) continue;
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
