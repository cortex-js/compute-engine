import type {
  Expression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import { polynomialDegree } from './polynomials.js';
import {
  findUnivariateRoots,
  mayDivideByZero,
  rootsAsEquations,
} from './solve.js';
import { expand } from './expand.js';
import { add } from './arithmetic-add.js';
import { isFunction, isSymbol, numericValue } from './type-guards.js';
import { solvePolynomialSystemByGroebnerBasis } from './solve-polynomial-system.js';

//
// ── Solve-system trace ──────────────────────────────────────────────
//
// `expr.explain('solve')` threads an optional `RuleSteps` accumulator
// through the system solvers. The trace is a pure observation channel:
// every recording is guarded on the accumulator being present, and never
// affects control flow or results — the plain `solve()` path passes no
// accumulator and allocates nothing.
//

/** Reconstruct the equation `a1·x1 + … + an·xn = rhs` from a row of the
 * augmented matrix, dropping zero-coefficient terms. Built with
 * `ce.function(...)` (not `.add()`/`.mul()`, which fold exact literals). */
function rowToEquation(
  ce: ComputeEngine,
  coeffs: Expression[],
  rhs: Expression,
  variables: string[]
): Expression {
  const terms: Expression[] = [];
  for (let j = 0; j < variables.length; j++) {
    const c = coeffs[j];
    if (c === undefined || c.isSame(0)) continue;
    const sym = ce.symbol(variables[j]);
    terms.push(c.isSame(1) ? sym : ce.function('Multiply', [c, sym]));
  }
  const lhs =
    terms.length === 0
      ? ce.Zero
      : terms.length === 1
        ? terms[0]
        : ce.function('Add', terms);
  return ce.function('Equal', [lhs, rhs]);
}

/** The whole system as a `List` of equations, reconstructed from the current
 * augmented-matrix rows (columns `0..n-1` are coefficients, column `n` the
 * RHS). */
function augToSystem(
  ce: ComputeEngine,
  aug: Expression[][],
  n: number,
  variables: string[]
): Expression {
  const eqs = aug.map((row) =>
    rowToEquation(ce, row.slice(0, n), row[n], variables)
  );
  return ce.function('List', eqs);
}

function numericRealPart(value: unknown): number | undefined {
  if (typeof value === 'number') return value;

  if (
    value !== null &&
    typeof value === 'object' &&
    're' in value &&
    typeof value.re === 'number'
  ) {
    return value.re;
  }

  return undefined;
}

/**
 * Check if an expression is linear in the given variables.
 * Returns false if any term contains a product of multiple variables (e.g., xy).
 *
 * For example:
 * - `x + 2y + 3` → true (linear)
 * - `x*y + 1` → false (contains product of variables)
 * - `x^2 + 1` → false (quadratic, but caught by polynomialDegree check)
 */
function isLinearInVariables(expr: Expression, variables: string[]): boolean {
  // Count how many of the given variables appear in the expression
  const countVariables = (e: Expression): number => {
    let count = 0;
    for (const v of variables) {
      if (isSymbol(e, v)) return 1;
      if (e.has(v)) count++;
    }
    return count;
  };

  // Check each term
  const checkTerm = (term: Expression): boolean => {
    // If the term doesn't contain any variable, it's fine (constant)
    const varCount = countVariables(term);
    if (varCount === 0) return true;

    // If it's just a symbol that's one of our variables, it's linear
    if (isSymbol(term) && variables.includes(term.symbol)) return true;

    // Handle Multiply: each variable should appear in at most one factor
    if (isFunction(term, 'Multiply')) {
      let varFactorCount = 0;
      for (const factor of term.ops) {
        if (countVariables(factor) > 0) {
          varFactorCount++;
          // If this factor contains multiple variables, it's not linear
          if (countVariables(factor) > 1) return false;
          // If the factor is not just a symbol (e.g., x^2), check if it's linear
          if (!isSymbol(factor) && factor.has(variables[0])) {
            // Check if any variable in the factor has degree > 1
            for (const v of variables) {
              if (factor.has(v) && polynomialDegree(factor, v) > 1)
                return false;
            }
          }
        }
      }
      // If more than one factor contains variables, it's a product like xy
      return varFactorCount <= 1;
    }

    // Handle Add: each term should be linear
    if (isFunction(term, 'Add')) {
      return term.ops.every((t) => checkTerm(t));
    }

    // Handle Negate
    if (isFunction(term, 'Negate')) {
      return checkTerm(term.op1);
    }

    // Handle Subtract
    if (isFunction(term, 'Subtract')) {
      return checkTerm(term.op1) && checkTerm(term.op2);
    }

    // For other operators, if it contains more than one variable, likely not linear
    return varCount <= 1;
  };

  return checkTerm(expr);
}

/**
 * Solve a system of linear equations.
 *
 * @param equations - Array of Expression representing equations (Equal expressions)
 * @param variables - Array of variable names to solve for
 * @returns Object mapping variable names to their solutions, or null if unsolvable
 *
 * For under-determined systems (fewer equations than variables), returns
 * parametric solutions where free variables appear in the expressions.
 *
 * @example
 * ```typescript
 * // Unique solution
 * const e = ce.parse('\\begin{cases}x+y=70\\\\2x-4y=80\\end{cases}');
 * const result = e.solve(['x', 'y']);
 * // result = { x: Expression(60), y: Expression(10) }
 *
 * // Parametric solution (under-determined)
 * const e2 = ce.parse('\\begin{cases}x+y=5\\end{cases}');
 * const result2 = e2.solve(['x', 'y']);
 * // result2 = { x: 5 - y, y: y }
 * ```
 */
export function solveLinearSystem(
  equations: Expression[],
  variables: string[],
  trace?: RuleSteps
): Record<string, Expression> | null {
  if (equations.length === 0 || variables.length === 0) return null;

  const ce = equations[0].engine;
  const n = variables.length;
  const m = equations.length;

  // Build augmented matrix [A|b] where Ax = b
  const matrix = buildAugmentedMatrix(equations, variables);
  if (!matrix) return null;

  const { A, b } = matrix;

  // The elimination divides by a pivot that `isEffectivelyZero()` does not
  // show to be zero. A pivot that can be zero for each value of its
  // parameters (`|a|² - a²`) gives no solution.

  // For under-determined systems, use parametric solver
  if (m < n) {
    const solution = solveParametric(A, b, variables, ce, trace);
    return solution === null || mayDivideByZero(Object.values(solution))
      ? null
      : solution;
  }

  // Solve using Gaussian elimination with partial pivoting
  const solutions = gaussianElimination(A, b, n, ce, variables, trace);
  if (!solutions) return null;

  // Build result object
  const result: Record<string, Expression> = {};
  for (let i = 0; i < n; i++) {
    result[variables[i]] = solutions[i].simplify();
  }

  return mayDivideByZero(Object.values(result)) ? null : result;
}

/**
 * Extract linear coefficients from an equation for given variables.
 * Returns null if the equation is not linear in the variables.
 *
 * For equation: 2x - 4y = 80 (represented as Equal(Add(2x, -4y), 80))
 * With variables ['x', 'y'], returns:
 * { coefficients: [2, -4], constant: -80 }
 *
 * The equation is normalized to form: a1*x1 + a2*x2 + ... + an*xn - c = 0
 * where c is the constant on the RHS
 */
function extractLinearCoefficients(
  equation: Expression,
  variables: string[]
): { coefficients: Expression[]; constant: Expression } | null {
  const ce = equation.engine;

  // Handle Equal(lhs, rhs) -> lhs - rhs = 0
  let expr: Expression;
  if (isFunction(equation, 'Equal')) {
    const lhs = equation.op1;
    const rhs = equation.op2;
    expr = expand(lhs.sub(rhs));
  } else {
    // Assume equation = 0
    expr = expand(equation);
  }

  // Check that all variables appear with degree at most 1 (linear)
  for (const v of variables) {
    const deg = polynomialDegree(expr, v);
    if (deg < 0 || deg > 1) return null; // Not a polynomial or degree > 1
  }

  // Check that no term contains a product of multiple variables (e.g., xy)
  // This catches cases like xy = 6 which has degree 1 in x and y individually
  // but is not a linear equation in the system
  if (!isLinearInVariables(expr, variables)) return null;

  // Extract coefficient for each variable
  const coefficients: Expression[] = [];
  for (const v of variables) {
    const coef = extractCoefficient(expr, v, ce);
    if (coef === null) return null;
    coefficients.push(coef);
  }

  // Extract constant term (terms not containing any variable)
  const constant = extractConstantTerm(expr, variables, ce).neg();

  return { coefficients, constant };
}

/**
 * Extract the coefficient of a single variable from a linear expression.
 * For 2x + 3y + 5, extractCoefficient(expr, 'x') returns 2.
 */
function extractCoefficient(
  expr: Expression,
  variable: string,
  ce: ComputeEngine
): Expression | null {
  // If the expression doesn't contain the variable, coefficient is 0
  if (!expr.has(variable)) return ce.Zero;

  // If it's just the variable, coefficient is 1
  if (isSymbol(expr, variable)) return ce.One;

  // Handle Negate
  if (isFunction(expr, 'Negate')) {
    const inner = extractCoefficient(expr.op1, variable, ce);
    return inner?.neg() ?? null;
  }

  // Handle Multiply: look for variable * coefficient
  if (isFunction(expr, 'Multiply')) {
    const ops = expr.ops;
    let coef: Expression = ce.One;
    let foundVar = false;

    for (const op of ops) {
      if (isSymbol(op, variable)) {
        if (foundVar) return null; // Variable appears twice (non-linear)
        foundVar = true;
      } else if (op.has(variable)) {
        return null; // Variable in complex subexpression
      } else {
        coef = coef.mul(op);
      }
    }

    return foundVar ? coef : ce.Zero;
  }

  // Handle Add: sum the coefficients from each term
  if (isFunction(expr, 'Add')) {
    let totalCoef: Expression = ce.Zero;
    for (const term of expr.ops) {
      const termCoef = extractCoefficient(term, variable, ce);
      if (termCoef === null) return null;
      totalCoef = totalCoef.add(termCoef);
    }
    return totalCoef;
  }

  // Handle Subtract
  if (isFunction(expr, 'Subtract')) {
    const leftCoef = extractCoefficient(expr.op1, variable, ce);
    const rightCoef = extractCoefficient(expr.op2, variable, ce);
    if (leftCoef === null || rightCoef === null) return null;
    return leftCoef.sub(rightCoef);
  }

  // For Power, Divide, etc., check if it contains the variable
  if (expr.has(variable)) {
    // If it contains the variable in a non-linear way, fail
    return null;
  }

  return ce.Zero;
}

/**
 * Extract the constant term (terms not containing any of the variables).
 */
function extractConstantTerm(
  expr: Expression,
  variables: string[],
  ce: ComputeEngine
): Expression {
  // Check if expression contains any variable
  const hasAnyVar = variables.some((v) => expr.has(v));
  if (!hasAnyVar) return expr;

  // Handle Add: collect constant terms
  if (isFunction(expr, 'Add')) {
    let constant: Expression = ce.Zero;
    for (const term of expr.ops) {
      const termHasVar = variables.some((v) => term.has(v));
      if (!termHasVar) {
        constant = constant.add(term);
      }
    }
    return constant;
  }

  // Handle Negate
  if (isFunction(expr, 'Negate')) {
    return extractConstantTerm(expr.op1, variables, ce).neg();
  }

  // Handle Subtract
  if (isFunction(expr, 'Subtract')) {
    const leftConst = extractConstantTerm(expr.op1, variables, ce);
    const rightConst = extractConstantTerm(expr.op2, variables, ce);
    return leftConst.sub(rightConst);
  }

  // If the expression contains variables but is not Add/Subtract, constant is 0
  return ce.Zero;
}

/**
 * Build the augmented matrix [A|b] from a system of linear equations.
 */
function buildAugmentedMatrix(
  equations: Expression[],
  variables: string[]
): { A: Expression[][]; b: Expression[] } | null {
  const m = equations.length;

  const A: Expression[][] = [];
  const b: Expression[] = [];

  for (let i = 0; i < m; i++) {
    const result = extractLinearCoefficients(equations[i], variables);
    if (!result) return null;

    A.push(result.coefficients);
    b.push(result.constant);
  }

  return { A, b };
}

/**
 * Solve Ax = b using Gaussian elimination with partial pivoting.
 * Returns the solution vector or null if no unique solution exists.
 *
 * Uses exact rational arithmetic when possible, preserving fractions
 * throughout the computation for exact results.
 */
function gaussianElimination(
  A: Expression[][],
  b: Expression[],
  n: number,
  ce: ComputeEngine,
  variables: string[],
  trace?: RuleSteps
): Expression[] | null {
  const m = A.length;

  // Create augmented matrix [A|b]
  const aug: Expression[][] = [];
  for (let i = 0; i < m; i++) {
    aug.push([...A[i], b[i]]);
  }

  // Forward elimination with partial pivoting
  for (let col = 0; col < n; col++) {
    const maxRow = pivotRow(aug, col, col);

    // No row has a non-zero entry in this column (singular matrix or no
    // unique solution)
    if (maxRow === undefined) return null;

    // Swap rows if needed
    if (maxRow !== col) {
      [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];
    }

    const pivot = aug[col][col];

    // Eliminate below
    // The division and multiplication preserve exact rationals
    for (let row = col + 1; row < m; row++) {
      const factor = aug[row][col].div(pivot);
      aug[row][col] = ce.Zero;

      for (let j = col + 1; j <= n; j++) {
        aug[row][j] = aug[row][j].sub(factor.mul(aug[col][j]));
      }
    }

    // One step per pivot column: the system after eliminating this variable
    // from the rows below it.
    if (trace)
      trace.push({
        value: augToSystem(ce, aug, n, variables),
        because: 'solve.system.eliminate',
      });
  }

  // Check for inconsistency (non-zero in last column of zero rows)
  for (let row = n; row < m; row++) {
    const lastCol = aug[row][n];
    if (!isEffectivelyZero(lastCol)) {
      // Check if all coefficients in this row are zero
      let allZero = true;
      for (let col = 0; col < n; col++) {
        if (!isEffectivelyZero(aug[row][col])) {
          allZero = false;
          break;
        }
      }
      if (allZero) {
        return null; // Inconsistent system
      }
    }
  }

  // Back substitution
  // Division preserves exact rationals when possible
  const solution: Expression[] = new Array(n);

  for (let i = n - 1; i >= 0; i--) {
    // RHS minus the already-resolved terms, in one n-ary `add()` — an
    // incremental `.sub()` accumulator re-canonicalizes the growing sum
    // at every step (quadratic in the number of unknowns).
    const terms: Expression[] = [aug[i][n]]; // RHS
    for (let j = i + 1; j < n; j++)
      terms.push(aug[i][j].mul(solution[j]).neg());
    const sum = terms.length === 1 ? terms[0] : add(...terms);
    solution[i] = sum.div(aug[i][i]);

    // One step per back-substituted variable: the variables resolved so far,
    // in index order (this iteration resolves `variables[i]`).
    if (trace) {
      const resolved: Expression[] = [];
      for (let j = i; j < n; j++)
        resolved.push(
          ce.function('Equal', [ce.symbol(variables[j]), solution[j]])
        );
      trace.push({
        value: ce.function('List', resolved),
        because: 'solve.system.back-substitute',
      });
    }
  }

  return solution;
}

/**
 * Solve an under-determined linear system (more variables than equations).
 * Returns parametric solutions where free variables appear in expressions.
 *
 * Algorithm:
 * 1. Perform Gaussian elimination with column pivoting
 * 2. Identify pivot columns (variables with unique solutions in terms of others)
 * 3. Identify free columns (variables that can take any value)
 * 4. Express pivot variables in terms of free variables via back-substitution
 *
 * @param A - Coefficient matrix (m×n where m < n)
 * @param b - Right-hand side vector
 * @param variables - Variable names
 * @param ce - ComputeEngine instance
 * @returns Object mapping variable names to their solutions (may contain free variables)
 */
function solveParametric(
  A: Expression[][],
  b: Expression[],
  variables: string[],
  ce: ComputeEngine,
  trace?: RuleSteps
): Record<string, Expression> | null {
  const m = A.length; // number of equations
  const n = variables.length; // number of variables

  // Create augmented matrix [A|b]
  const aug: Expression[][] = [];
  for (let i = 0; i < m; i++) {
    aug.push([...A[i], b[i]]);
  }

  // Track which columns have pivots
  const pivotCol: number[] = []; // pivotCol[row] = column index of pivot in that row
  const isPivotCol: boolean[] = new Array(n).fill(false);

  // Forward elimination with partial pivoting (row and column)
  let currentRow = 0;
  for (let col = 0; col < n && currentRow < m; col++) {
    // Find the best pivot in this column (from currentRow down)
    const maxRow = pivotRow(aug, col, currentRow);

    // If no valid pivot in this column, skip it (it's a free variable)
    if (maxRow === undefined) continue;

    // Swap rows if needed
    if (maxRow !== currentRow) {
      [aug[currentRow], aug[maxRow]] = [aug[maxRow], aug[currentRow]];
    }

    // Record this as a pivot column
    pivotCol[currentRow] = col;
    isPivotCol[col] = true;

    const pivot = aug[currentRow][col];

    // Eliminate below
    for (let row = currentRow + 1; row < m; row++) {
      if (!isEffectivelyZero(aug[row][col])) {
        const factor = aug[row][col].div(pivot);
        aug[row][col] = ce.Zero;

        for (let j = col + 1; j <= n; j++) {
          aug[row][j] = aug[row][j].sub(factor.mul(aug[currentRow][j]));
        }
      }
    }

    currentRow++;
  }

  const rank = currentRow; // Number of pivot rows

  // Check for inconsistency: if any row has all zeros in coefficients but non-zero RHS
  for (let row = 0; row < m; row++) {
    let allZero = true;
    for (let col = 0; col < n; col++) {
      if (!isEffectivelyZero(aug[row][col])) {
        allZero = false;
        break;
      }
    }
    if (allZero && !isEffectivelyZero(aug[row][n])) {
      return null; // Inconsistent system
    }
  }

  // Identify free variables (columns without pivots)
  const freeVars: number[] = [];
  for (let col = 0; col < n; col++) {
    if (!isPivotCol[col]) {
      freeVars.push(col);
    }
  }

  // Build solution: start with free variables as themselves
  const solution: Expression[] = new Array(n);
  for (let col = 0; col < n; col++) {
    if (!isPivotCol[col]) {
      // Free variable: equals itself
      solution[col] = ce.symbol(variables[col]);
    }
  }

  // Back substitution for pivot variables
  // Go through pivot rows in reverse order
  for (let row = rank - 1; row >= 0; row--) {
    const col = pivotCol[row];
    if (col === undefined) continue;

    // RHS minus the contributions from columns to the right, in one n-ary
    // `add()` (see the back-substitution above).
    const terms: Expression[] = [aug[row][n]];
    for (let j = col + 1; j < n; j++) {
      if (!isEffectivelyZero(aug[row][j]))
        terms.push(aug[row][j].mul(solution[j]).neg());
    }
    const expr = terms.length === 1 ? terms[0] : add(...terms);

    // Divide by pivot
    solution[col] = expr.div(aug[row][col]).simplify();
  }

  // Build result object, omitting free variables (self-referential symbols)
  const result: Record<string, Expression> = {};
  for (let i = 0; i < n; i++) {
    const sol = solution[i];
    if (isSymbol(sol, variables[i])) continue;
    result[variables[i]] = sol;
  }

  // A single step expressing the pivot variables in terms of the free ones.
  if (trace) {
    const eqs = Object.entries(result).map(([v, expr]) =>
      ce.function('Equal', [ce.symbol(v), expr])
    );
    trace.push({
      value: ce.function('List', eqs),
      because: 'solve.system.parametric',
    });
  }

  return result;
}

/**
 * The row of the pivot of column `col` of the augmented matrix `aug`, from
 * the row `start` down: of the rows whose entry is not zero, the first one
 * whose entry has the largest absolute value. An entry with a symbol
 * (`L³`) cannot be compared, and the first row with a non-zero entry is kept
 * then. `undefined` when every entry is zero.
 *
 * Zero entries are skipped before the comparison, because an undecided
 * comparison would otherwise keep a zero pivot: the elimination would give
 * up on a column that has a pivot, or make its variable free and lose its
 * terms in the other rows.
 */
function pivotRow(
  aug: ReadonlyArray<ReadonlyArray<Expression>>,
  col: number,
  start: number
): number | undefined {
  let best: number | undefined;
  for (let row = start; row < aug.length; row++) {
    const entry = aug[row][col];
    if (isEffectivelyZero(entry)) continue;
    if (
      best === undefined ||
      compareAbsoluteValues(entry, aug[best][col]) === 1
    )
      best = row;
  }
  return best;
}

/**
 * Compare the absolute values of two BoxedExpressions.
 * Returns:
 *   1 if |a| > |b|
 *   0 if |a| = |b|
 *  -1 if |a| < |b|
 *  undefined if comparison is indeterminate
 *
 * Uses symbolic comparison when possible, falling back to numeric.
 */
function compareAbsoluteValues(
  a: Expression | undefined,
  b: Expression | undefined
): 1 | 0 | -1 | undefined {
  if (!a || !b) return undefined;

  // Get absolute values
  const absA = a.abs();
  const absB = b.abs();

  // Try symbolic comparison first
  // For purely numeric expressions, this should work exactly
  const aNum = numericValue(absA);
  const bNum = numericValue(absB);

  // If both are numeric values (not expressions), compare them exactly
  if (aNum !== undefined && bNum !== undefined) {
    const aRe = numericRealPart(aNum);
    const bRe = numericRealPart(bNum);
    if (aRe !== undefined && bRe !== undefined) {
      if (aRe === bRe) return 0;
      return aRe > bRe ? 1 : -1;
    }
  }

  // Fallback: evaluate numerically
  const aN = absA.N();
  const bN = absB.N();
  const aVal = numericValue(aN);
  const bVal = numericValue(bN);

  if (aVal === undefined || bVal === undefined) return undefined;

  const aReal = numericRealPart(aVal);
  const bReal = numericRealPart(bVal);

  if (typeof aReal !== 'number' || typeof bReal !== 'number') return undefined;
  if (isNaN(aReal) || isNaN(bReal)) return undefined;

  if (aReal === bReal) return 0;
  return aReal > bReal ? 1 : -1;
}

/**
 * Check if a Expression is zero (or effectively zero).
 * Uses symbolic check first, then numeric fallback with tolerance.
 */
function isEffectivelyZero(expr: Expression | undefined): boolean {
  if (!expr) return true;

  // Try symbolic zero check first
  if (expr.isSame(0)) return true;

  // Check if the expression simplifies to zero
  const simplified = expr.simplify();
  if (simplified.isSame(0)) return true;

  // Fallback: check numeric value with small tolerance
  const exprN = expr.N();
  const numVal = numericValue(exprN);
  if (numVal === undefined) return false;

  const re = numericRealPart(numVal);
  if (typeof re === 'number' && Math.abs(re) < 1e-14) return true;

  return false;
}

/**
 * Solve a system of polynomial equations that may be non-linear.
 * The strategies, in this order:
 * 1. Product + sum pattern: xy = p, x + y = s (2 equations, 2 variables)
 * 2. Substitution-reducible: one equation is linear in one variable
 *    (2 equations, 2 variables)
 * 3. A Gröbner basis, for equations that are polynomials with rational
 *    coefficients in two or more unknowns, with finitely many solutions
 *    (see `solvePolynomialSystemByGroebnerBasis()`)
 *
 * Only the real solutions are returned, except that an unknown declared
 * `complex` keeps its non-real values in the Gröbner basis strategy.
 *
 * @param equations - Array of Expression representing equations (Equal expressions)
 * @param variables - Array of variable names to solve for
 * @returns Array of solution objects, or null if unsolvable. An empty array
 * is a decision: the system has no solution in the domains of its unknowns
 * (only the Gröbner basis strategy gives it).
 *
 * @example
 * ```typescript
 * // Product + sum pattern
 * const e = ce.parse('\\begin{cases}xy=6\\\\x+y=5\\end{cases}');
 * const result = e.solve(['x', 'y']);
 * // result = [{ x: 2, y: 3 }, { x: 3, y: 2 }]
 * ```
 */
export function solvePolynomialSystem(
  equations: Expression[],
  variables: string[],
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  if (equations.length === 0 || variables.length < 2) return null;
  const ce = equations[0].engine;

  if (equations.length === 2 && variables.length === 2) {
    const result = solveTwoByTwoPolynomialSystem(
      equations,
      variables,
      ce,
      trace
    );
    if (result !== null) return result;
  }

  // A Gröbner basis. It records into a provisional local trace, as the
  // strategies above do.
  const gbTrace: RuleSteps | undefined = trace ? [] : undefined;
  const result = solvePolynomialSystemByGroebnerBasis(
    ce,
    equations,
    variables,
    gbTrace
  );
  if (result !== null && trace && gbTrace) trace.push(...gbTrace);
  return result;
}

/** The product + sum pattern and the substitution method, for 2 equations
 * in 2 unknowns. */
function solveTwoByTwoPolynomialSystem(
  equations: Expression[],
  variables: string[],
  ce: ComputeEngine,
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  const [x, y] = variables;

  // Normalize equations to lhs - rhs = 0 form
  const normalized = equations.map((eq) => {
    if (isFunction(eq, 'Equal')) {
      const diff = eq.op1.sub(eq.op2);
      return expand(diff).simplify();
    }
    return expand(eq).simplify();
  });

  // Try product + sum pattern first. Each strategy records into a provisional
  // local trace that only joins `trace` when the strategy produces the answer.
  const psTrace: RuleSteps | undefined = trace ? [] : undefined;
  const productSumResult = tryProductSumPattern(normalized, x, y, ce, psTrace);
  if (productSumResult) {
    if (trace && psTrace) trace.push(...psTrace);
    return productSumResult;
  }

  // Try substitution method
  const subTrace: RuleSteps | undefined = trace ? [] : undefined;
  const substitutionResult = trySubstitutionMethod(
    normalized,
    x,
    y,
    ce,
    subTrace
  );
  if (substitutionResult) {
    if (trace && subTrace) trace.push(...subTrace);
    return substitutionResult;
  }

  return null;
}

/**
 * Try to solve using the product + sum pattern.
 * Pattern: xy = p, x + y = s
 * Solution: x and y are roots of t² - st + p = 0
 */
function tryProductSumPattern(
  equations: Expression[],
  x: string,
  y: string,
  ce: ComputeEngine,
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  let productEq: Expression | null = null;
  let sumEq: Expression | null = null;
  let product: Expression | null = null;
  let sum: Expression | null = null;

  for (const eq of equations) {
    // Check if this is a product equation: xy - p = 0 or p - xy = 0
    const productInfo = extractProductEquation(eq, x, y, ce);
    if (productInfo) {
      productEq = eq;
      product = productInfo.product;
      continue;
    }

    // Check if this is a sum equation: x + y - s = 0 or s - x - y = 0
    const sumInfo = extractSumEquation(eq, x, y, ce);
    if (sumInfo) {
      sumEq = eq;
      sum = sumInfo.sum;
      continue;
    }
  }

  if (!productEq || !sumEq || !product || !sum) return null;

  // Now solve: x and y are roots of t² - s*t + p = 0
  // Construct the quadratic: t² - sum*t + product = 0
  const t = '_t';
  const quadratic = ce
    .expr(['Add', ['Square', t], ['Negate', ['Multiply', sum, t]], product])
    .simplify();

  // Both unknowns are the two roots of this quadratic in a fresh variable `t`
  // (displayed under the readable name `t`).
  if (trace)
    trace.push({
      value: ce.function('Equal', [
        quadratic.subs({ _t: ce.symbol('t') }),
        ce.Zero,
      ]),
      because: 'solve.system.product-sum',
    });

  const roots = findUnivariateRoots(quadratic, t);
  if (roots.length === 0) return null;

  // Filter to only real roots (exclude complex numbers)
  const realRoots = filterRealRoots(roots);
  if (realRoots.length === 0) return null;

  // Build solution pairs
  const solutions: Array<Record<string, Expression>> = [];

  if (realRoots.length === 1) {
    // Double root - both x and y have the same value
    const val = realRoots[0].simplify();
    solutions.push({ [x]: val, [y]: val });
  } else if (realRoots.length >= 2) {
    // Two distinct roots - return both orderings
    const r1 = realRoots[0].simplify();
    const r2 = realRoots[1].simplify();
    solutions.push({ [x]: r1, [y]: r2 });
    // Only add second solution if roots are different
    if (!r1.isSame(r2)) {
      solutions.push({ [x]: r2, [y]: r1 });
    }
  }

  return solutions.length > 0 ? solutions : null;
}

/**
 * Extract product equation of the form xy = p.
 * Returns the product value p, or null if not a product equation.
 */
function extractProductEquation(
  eq: Expression,
  x: string,
  y: string,
  ce: ComputeEngine
): { product: Expression } | null {
  // eq is in the form: lhs - rhs = 0 (already expanded)
  // We're looking for: xy - p = 0 or c*xy - p = 0

  // Check if the equation contains both variables
  if (!eq.has(x) || !eq.has(y)) return null;

  // Check if it's a simple product: should have total degree 2 (degree 1 in each var)
  const degX = polynomialDegree(eq, x);
  const degY = polynomialDegree(eq, y);
  if (degX !== 1 || degY !== 1) return null;

  // Extract the coefficient of xy term and the constant term
  const xyCoef = extractXYCoefficient(eq, x, y, ce);
  if (!xyCoef || xyCoef.coef.isSame(0)) return null;

  // The equation is: coef * xy + constant = 0
  // So: xy = -constant / coef
  // Product p = -constant / coef
  const product = xyCoef.constant.neg().div(xyCoef.coef).simplify();

  return { product };
}

/**
 * Extract coefficient of xy term and constant from an expression.
 */
function extractXYCoefficient(
  expr: Expression,
  x: string,
  y: string,
  ce: ComputeEngine
): { coef: Expression; constant: Expression } | null {
  let xyCoef: Expression = ce.Zero;
  let constant: Expression = ce.Zero;

  // Handle Add
  if (isFunction(expr, 'Add')) {
    for (const term of expr.ops) {
      const termResult = extractXYCoefficientFromTerm(term, x, y, ce);
      if (termResult === null) return null;
      xyCoef = xyCoef.add(termResult.coef);
      constant = constant.add(termResult.constant);
    }
    return { coef: xyCoef, constant };
  }

  // Handle single term
  const termResult = extractXYCoefficientFromTerm(expr, x, y, ce);
  if (termResult === null) return null;
  return termResult;
}

/**
 * Extract xy coefficient from a single term.
 */
function extractXYCoefficientFromTerm(
  term: Expression,
  x: string,
  y: string,
  ce: ComputeEngine
): { coef: Expression; constant: Expression } | null {
  const hasX = term.has(x);
  const hasY = term.has(y);

  // Constant term (no variables)
  if (!hasX && !hasY) {
    return { coef: ce.Zero, constant: term };
  }

  // Term with only one variable - not a pure product equation
  if (hasX !== hasY) {
    return null; // Has x but not y, or y but not x - not a pure xy = p form
  }

  // Term has both x and y - should be c*x*y
  if (isFunction(term, 'Multiply')) {
    let coef: Expression = ce.One;
    let foundX = false;
    let foundY = false;

    for (const factor of term.ops) {
      if (isSymbol(factor, x)) {
        if (foundX) return null; // x appears twice
        foundX = true;
      } else if (isSymbol(factor, y)) {
        if (foundY) return null; // y appears twice
        foundY = true;
      } else if (factor.has(x) || factor.has(y)) {
        return null; // Variable in complex subexpression
      } else {
        coef = coef.mul(factor);
      }
    }

    if (foundX && foundY) {
      return { coef, constant: ce.Zero };
    }
    return null;
  }

  // Simple x*y (implicit multiply handled differently?)
  if (isSymbol(term) && (term.symbol === x || term.symbol === y)) {
    return null; // Just x or y alone, not xy
  }

  return null;
}

/**
 * Extract sum equation of the form x + y = s.
 * Returns the sum value s, or null if not a sum equation.
 */
function extractSumEquation(
  eq: Expression,
  x: string,
  y: string,
  ce: ComputeEngine
): { sum: Expression } | null {
  // eq is in the form: lhs - rhs = 0 (already expanded)
  // We're looking for: ax + by - s = 0 where equation is linear in both vars

  // Must have both variables
  if (!eq.has(x) || !eq.has(y)) return null;

  // Must be linear in both
  const degX = polynomialDegree(eq, x);
  const degY = polynomialDegree(eq, y);
  if (degX !== 1 || degY !== 1) return null;

  // Must not have xy term (that would make it non-linear in the system sense)
  if (!isLinearInVariables(eq, [x, y])) return null;

  // Extract coefficients: ax + by + c = 0
  const coefX = extractCoefficient(eq, x, ce);
  const coefY = extractCoefficient(eq, y, ce);
  const constant = extractConstantTerm(eq, [x, y], ce);

  if (coefX === null || coefY === null) return null;

  // For a "sum" equation we need coefX = coefY (both 1 or both equal)
  // Actually, we need ax + by = s, so sum s = -(c/a) when a=b, or we normalize
  // Let's be more flexible: sum = -constant when coefX = coefY = 1
  // Or more generally: if we can write it as x + y = s (possibly after scaling)

  // Check if coefficients are equal (or one is multiple of other)
  const ratio = coefX.div(coefY).simplify();
  if (!ratio.isSame(1) && !ratio.isSame(-1)) {
    // Coefficients are different - not a simple x + y = s form
    // Could still handle ax + by = s but let's start simple
    return null;
  }

  if (ratio.isSame(1)) {
    // coefX = coefY, so ax + ay = -c means x + y = -c/a
    const sum = constant.neg().div(coefX).simplify();
    return { sum };
  } else {
    // ratio is -1: coefX = -coefY, so ax - ay = -c means x - y = -c/a
    // This is not a sum equation
    return null;
  }
}

/**
 * Check if a Expression represents a real value (not complex).
 */
function isRealValue(expr: Expression): boolean {
  const simplified = expr.simplify();
  // Check if it's a complex number
  if (simplified.operator === 'Complex') return false;
  // Check if it has an imaginary part
  const im = simplified.im;
  if (im !== undefined && im !== 0) return false;
  return true;
}

/**
 * Filter roots to only include real values (exclude complex numbers).
 */
function filterRealRoots(roots: ReadonlyArray<Expression>): Expression[] {
  return roots.filter((r) => isRealValue(r));
}

/**
 * Try to solve using the substitution method.
 * If one equation is linear in one variable, solve for that variable
 * and substitute into the other equation.
 */
function trySubstitutionMethod(
  equations: Expression[],
  x: string,
  y: string,
  ce: ComputeEngine,
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  // Try each equation and each variable
  for (let i = 0; i < equations.length; i++) {
    const eq = equations[i];
    const otherEq = equations[1 - i];

    // Try solving for x
    const solveForXResult = trySolveLinearFor(eq, x, y, ce);
    if (solveForXResult) {
      // x = f(y), substitute into other equation
      const substituted = otherEq
        .subs({ [x]: solveForXResult }, { canonical: true })
        .simplify();

      // An equation that vanishes identically leaves y free: the system
      // has infinitely many solutions, which this strategy does not give.
      if (substituted.is(0)) return null;

      // Solve the resulting univariate equation for y
      const yRoots = filterRealRoots(findUnivariateRoots(substituted, y));
      if (yRoots.length > 0) {
        const solutions: Array<Record<string, Expression>> = [];
        for (const yVal of yRoots) {
          const ySimplified = yVal.simplify();
          const xVal = solveForXResult
            .subs({ [y]: ySimplified }, { canonical: true })
            .simplify();
          // Only include if both x and y are real
          if (isRealValue(xVal) && isRealValue(ySimplified)) {
            solutions.push({ [x]: xVal, [y]: ySimplified });
          }
        }
        if (solutions.length > 0) {
          if (trace) {
            trace.push({
              value: ce.function('Equal', [ce.symbol(x), solveForXResult]),
              because: 'solve.system.solve-for',
            });
            trace.push({
              value: ce.function('Equal', [substituted, ce.Zero]),
              because: 'solve.system.substitute',
            });
            trace.push({
              value: rootsAsEquations(ce, y, yRoots),
              because: 'solve.candidates',
            });
          }
          return solutions;
        }
      }
    }

    // Try solving for y
    const solveForYResult = trySolveLinearFor(eq, y, x, ce);
    if (solveForYResult) {
      // y = f(x), substitute into other equation
      const substituted = otherEq
        .subs({ [y]: solveForYResult }, { canonical: true })
        .simplify();

      // An equation that vanishes identically leaves x free: the system
      // has infinitely many solutions, which this strategy does not give.
      if (substituted.is(0)) return null;

      // Solve the resulting univariate equation for x
      const xRoots = filterRealRoots(findUnivariateRoots(substituted, x));
      if (xRoots.length > 0) {
        const solutions: Array<Record<string, Expression>> = [];
        for (const xVal of xRoots) {
          const xSimplified = xVal.simplify();
          const yVal = solveForYResult
            .subs({ [x]: xSimplified }, { canonical: true })
            .simplify();
          // Only include if both x and y are real
          if (isRealValue(xSimplified) && isRealValue(yVal)) {
            solutions.push({ [x]: xSimplified, [y]: yVal });
          }
        }
        if (solutions.length > 0) {
          if (trace) {
            trace.push({
              value: ce.function('Equal', [ce.symbol(y), solveForYResult]),
              because: 'solve.system.solve-for',
            });
            trace.push({
              value: ce.function('Equal', [substituted, ce.Zero]),
              because: 'solve.system.substitute',
            });
            trace.push({
              value: rootsAsEquations(ce, x, xRoots),
              because: 'solve.candidates',
            });
          }
          return solutions;
        }
      }
    }
  }

  return null;
}

/**
 * Try to solve an equation for one variable, assuming it's linear in that variable.
 * Returns the expression for the variable, or null if not linear.
 *
 * For equation ax + f(y) = 0, returns x = -f(y)/a
 */
function trySolveLinearFor(
  eq: Expression,
  solveFor: string,
  otherVar: string,
  ce: ComputeEngine
): Expression | null {
  // Check if the equation is linear in solveFor
  const deg = polynomialDegree(eq, solveFor);
  if (deg !== 1) return null;

  // Extract coefficient of solveFor and the rest
  // eq = a * solveFor + rest(otherVar) = 0
  // solveFor = -rest / a

  // A coefficient that depends on `otherVar` can be zero, and the division
  // below drops that case (`xy = 0` gives `x = 0/y` and loses `y = 0`).
  const coef = extractCoefficient(eq, solveFor, ce);
  if (coef === null || coef.isSame(0) || coef.has(otherVar)) return null;

  // rest = eq - coef * solveFor
  const rest = eq.sub(coef.mul(ce.symbol(solveFor))).simplify();

  // solveFor = -rest / coef
  const solution = rest.neg().div(coef).simplify();

  return solution;
}

/**
 * Inequality operators that we handle
 */
const INEQUALITY_OPERATORS = ['Less', 'LessEqual', 'Greater', 'GreaterEqual'];

/**
 * Check if an operator is an inequality operator
 */
function isInequalityOperator(op: string | undefined): boolean {
  return op !== undefined && INEQUALITY_OPERATORS.includes(op);
}

/**
 * Represents a linear inequality constraint in 2D.
 * Form: a*x + b*y + c <= 0 (or < 0 for strict)
 */
interface LinearConstraint {
  a: number; // coefficient of x
  b: number; // coefficient of y
  c: number; // constant term
  strict: boolean; // true for < or >, false for <= or >=
}

/**
 * Solve a system of linear inequalities in 2 variables.
 * Returns the vertices of the feasible region (convex polygon).
 *
 * @param inequalities - Array of Expression representing inequalities
 * @param variables - Array of exactly 2 variable names
 * @returns Array of vertex coordinate objects, or null if unsolvable/unbounded
 *
 * @example
 * ```typescript
 * const e = ce.parse('\\begin{cases}x+y\\leq 10\\\\x\\geq 0\\\\y\\geq 0\\end{cases}');
 * const result = e.solve(['x', 'y']);
 * // result = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]
 * ```
 */
export function solveLinearInequalitySystem(
  inequalities: Expression[],
  variables: string[],
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  // Only support 2-variable systems
  if (variables.length !== 2) return null;
  if (inequalities.length < 2) return null;

  const ce = inequalities[0].engine;
  const [xVar, yVar] = variables;

  // Extract constraints
  const constraints: LinearConstraint[] = [];
  for (const ineq of inequalities) {
    const constraint = extractLinearConstraint(ineq, xVar, yVar, ce, trace);
    if (!constraint) return null; // Not a linear inequality
    constraints.push(constraint);
  }

  // Find all intersection points of constraint boundaries
  const candidates: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < constraints.length; i++) {
    for (let j = i + 1; j < constraints.length; j++) {
      const intersection = findLineIntersection(constraints[i], constraints[j]);
      if (intersection) {
        candidates.push(intersection);
      }
    }
  }

  // Record the candidate boundary-intersection points.
  if (trace)
    trace.push({
      value: ce.function(
        'List',
        candidates.map((pt) => pointToEquationList(ce, xVar, yVar, pt))
      ),
      because: 'solve.system.intersect-boundaries',
    });

  // Filter candidates: keep only points that satisfy ALL constraints
  const vertices = candidates.filter((pt) =>
    constraints.every((c) => satisfiesConstraint(pt, c))
  );

  if (vertices.length === 0) return null;

  // An unbounded region has a corner list that does not describe it: for
  // `x < 1, y > 0` the only corner is `(1, 0)`. Return null for it.
  if (isUnboundedRegion(constraints)) return null;

  // Remove duplicate vertices
  const uniqueVertices = removeDuplicatePoints(vertices);

  if (uniqueVertices.length === 0) return null;

  // Order vertices in convex hull order (counterclockwise)
  const orderedVertices = orderConvexHull(uniqueVertices);

  // Record the feasible, dedup'd, hull-ordered vertices (the result shape).
  if (trace)
    trace.push({
      value: ce.function(
        'List',
        orderedVertices.map((pt) => pointToEquationList(ce, xVar, yVar, pt))
      ),
      because: 'solve.system.vertices',
    });

  // Convert to Expression result format
  return orderedVertices.map((pt) => ({
    [xVar]: ce.number(pt.x).simplify(),
    [yVar]: ce.number(pt.y).simplify(),
  }));
}

/** A single candidate point `{x, y}` as `List(Equal(x, vx), Equal(y, vy))` —
 * the shape used by the solve-system explanation trace. */
function pointToEquationList(
  ce: ComputeEngine,
  xVar: string,
  yVar: string,
  pt: { x: number; y: number }
): Expression {
  return ce.function('List', [
    ce.function('Equal', [ce.symbol(xVar), ce.number(pt.x).simplify()]),
    ce.function('Equal', [ce.symbol(yVar), ce.number(pt.y).simplify()]),
  ]);
}

/**
 * Extract a linear constraint from an inequality expression.
 * Normalizes to form: a*x + b*y + c <= 0 (or < 0)
 *
 * When a `trace` accumulator is present (from `expr.explain('solve')`),
 * records the symbolic normalized form `expr < 0` / `expr ≤ 0`.
 */
function extractLinearConstraint(
  ineq: Expression,
  xVar: string,
  yVar: string,
  ce: ComputeEngine,
  trace?: RuleSteps
): LinearConstraint | null {
  const op = ineq.operator;
  if (!isInequalityOperator(op)) return null;

  // Get lhs and rhs
  if (!isFunction(ineq)) return null;
  const lhs = ineq.op1;
  const rhs = ineq.op2;
  if (!lhs || !rhs) return null;

  // Normalize: move everything to left side
  // For Less/LessEqual: lhs < rhs => lhs - rhs < 0
  // For Greater/GreaterEqual: lhs > rhs => rhs - lhs < 0
  let expr: Expression;
  let strict: boolean;

  if (op === 'Less' || op === 'LessEqual') {
    const diff1 = lhs.sub(rhs);
    expr = expand(diff1).simplify();
    strict = op === 'Less';
  } else {
    // Greater or GreaterEqual: flip to Less form
    const diff2 = rhs.sub(lhs);
    expr = expand(diff2).simplify();
    strict = op === 'Greater';
  }

  // Record the symbolic normalized inequality `expr < 0` / `expr ≤ 0`.
  if (trace)
    trace.push({
      value: ce.function(strict ? 'Less' : 'LessEqual', [expr, ce.Zero]),
      because: 'solve.system.normalize-inequality',
    });

  // Check if linear in both variables
  const degX = polynomialDegree(expr, xVar);
  const degY = polynomialDegree(expr, yVar);
  if (degX > 1 || degY > 1) return null;
  if (!isLinearInVariables(expr, [xVar, yVar])) return null;

  // Extract coefficients
  const coefX = extractCoefficient(expr, xVar, ce);
  const coefY = extractCoefficient(expr, yVar, ce);
  const constant = extractConstantTerm(expr, [xVar, yVar], ce);

  if (coefX === null || coefY === null) return null;

  // Get numeric values (handle both plain numbers and ExactNumericValue objects)
  const coefXN = coefX.N();
  const coefYN = coefY.N();
  const constantN = constant.N();
  const aVal = numericValue(coefXN);
  const bVal = numericValue(coefYN);
  const cVal = numericValue(constantN);

  // Extract real number from numericValue (may be number or object with 're' property)
  const toNumber = (val: unknown): number | null => {
    if (typeof val === 'number') return val;
    if (val && typeof val === 'object' && 're' in val) {
      const re = (val as { re: number }).re;
      if (typeof re === 'number') return re;
    }
    return null;
  };

  const a = toNumber(aVal);
  const b = toNumber(bVal);
  const c = toNumber(cVal);

  if (a === null || b === null || c === null) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c))
    return null;

  return { a, b, c, strict };
}

/**
 * Whether a non-empty region `a·x + b·y + c ≤ 0` (for each constraint) is
 * unbounded.
 *
 * A non-empty convex region is unbounded if and only if there is a direction
 * `d ≠ 0` with `a·d.x + b·d.y ≤ 0` for every constraint: from a point of the
 * region, the half-line in the direction `d` stays in the region. These
 * directions make a convex cone. When the cone is not only `{0}`, one of its
 * edges is on the boundary line `a·d.x + b·d.y = 0` of some constraint, so it
 * is sufficient to test the two directions `(-b, a)` and `(b, -a)` of each
 * constraint. Strict and non-strict constraints have the same directions.
 */
function isUnboundedRegion(
  constraints: ReadonlyArray<LinearConstraint>
): boolean {
  const normals = constraints.filter((c) => c.a !== 0 || c.b !== 0);
  // No constraint limits x or y: the region is the whole plane.
  if (normals.length === 0) return true;
  for (const c of normals) {
    for (const [dx, dy] of [
      [-c.b, c.a],
      [c.b, -c.a],
    ]) {
      const scale = Math.hypot(dx, dy);
      if (
        normals.every(
          (k) => (k.a * dx + k.b * dy) / (scale * Math.hypot(k.a, k.b)) <= 1e-12
        )
      )
        return true;
    }
  }
  return false;
}

/**
 * Find the intersection of two lines given by constraints.
 * Line 1: a1*x + b1*y + c1 = 0
 * Line 2: a2*x + b2*y + c2 = 0
 */
function findLineIntersection(
  c1: LinearConstraint,
  c2: LinearConstraint
): { x: number; y: number } | null {
  // Using Cramer's rule
  const det = c1.a * c2.b - c2.a * c1.b;

  // Lines are parallel (no intersection)
  if (Math.abs(det) < 1e-14) return null;

  const x = (c1.b * c2.c - c2.b * c1.c) / det;
  const y = (c2.a * c1.c - c1.a * c2.c) / det;

  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  return { x, y };
}

/**
 * Check if a point satisfies a constraint.
 */
function satisfiesConstraint(
  pt: { x: number; y: number },
  c: LinearConstraint
): boolean {
  const val = c.a * pt.x + c.b * pt.y + c.c;

  if (c.strict) {
    // Strict inequality: val < 0, but allow small tolerance at boundary
    return val < 1e-10;
  } else {
    // Non-strict: val <= 0
    return val <= 1e-10;
  }
}

/**
 * Remove duplicate points (within tolerance)
 */
function removeDuplicatePoints(
  points: Array<{ x: number; y: number }>
): Array<{ x: number; y: number }> {
  const tolerance = 1e-10;
  const result: Array<{ x: number; y: number }> = [];

  for (const pt of points) {
    const isDuplicate = result.some(
      (existing) =>
        Math.abs(existing.x - pt.x) < tolerance &&
        Math.abs(existing.y - pt.y) < tolerance
    );
    if (!isDuplicate) {
      result.push(pt);
    }
  }

  return result;
}

/**
 * Order points in counterclockwise convex hull order.
 * Uses Graham scan algorithm.
 */
function orderConvexHull(
  points: Array<{ x: number; y: number }>
): Array<{ x: number; y: number }> {
  if (points.length <= 2) return points;

  // Find centroid
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;

  // Sort by angle from centroid
  return [...points].sort((a, b) => {
    const angleA = Math.atan2(a.y - cy, a.x - cx);
    const angleB = Math.atan2(b.y - cy, b.x - cx);
    return angleA - angleB;
  });
}
