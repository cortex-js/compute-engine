import type {
  Expression,
  IComputeEngine as ComputeEngine,
  RuleSteps,
} from '../global-types.js';
import {
  CancellationError,
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { groebnerBasis, GROEBNER_TERM_BUDGET } from '../polynomial/groebner.js';
import {
  FGLM_BUDGET,
  isZeroDimensional,
  squarefreePart,
  ZeroDimensionalIdeal,
} from '../polynomial/fglm.js';
import {
  MPoly,
  mpolyAndDenominatorFromExpanded,
  mpolyToBoxed,
} from './multivariate-poly.js';
import { expand } from './expand.js';
import { findUnivariateRoots, unknownType } from './solve.js';
import { isFunction, isNumber } from './type-guards.js';

/**
 * The bounds of the work of one solve: a system that needs more declines.
 * The Gröbner basis in the grevlex order takes milliseconds for the systems
 * of a textbook, and the change of order too; with these bounds a system
 * that is too large for them declines after about a second.
 */
const SOLVE_GROEBNER_BUDGET = GROEBNER_TERM_BUDGET / 4;
const SOLVE_FGLM_BUDGET = FGLM_BUDGET / 2;

/** A value or a residual is decided zero below this relative size, decided
 * nonzero above {@link NONZERO}, and not decided between them. */
const ZERO = 1e-9;
const NONZERO = 1e-5;

/** A bound on the relative rounding error of one floating-point operation,
 * with a margin. */
const EPSILON = 2 ** -50;

/** A complex number as two doubles. */
type Complex = { re: number; im: number };

/**
 * The solutions of a system of polynomial equations with rational
 * coefficients in the unknowns `variables`, by a Gröbner basis.
 *
 * The method:
 * 1. The reduced Gröbner basis in the grevlex order. When it is `[1]`, the
 *    system has no solution, also over ℂ: the result is `[]`.
 * 2. When the ideal is not zero-dimensional (the system has infinitely many
 *    solutions over ℂ), the solver declines: `x² + y² = 1` alone, or
 *    `xy = 0, x(y − 1) = 0`, whose solutions include the line `x = 0`.
 * 3. The lexicographic basis, by the FGLM change of order. It is triangular:
 *    its elements whose largest variable is `x_k` hold no variable larger
 *    than `x_k`.
 * 4. For each unknown, its minimal polynomial modulo the ideal: a univariate
 *    polynomial with rational coefficients whose roots are the values of
 *    that unknown at the solutions. Its roots come from the univariate
 *    solver. The solver declines when they are not all exact and distinct:
 *    `x³ − 3x + 1 = 0, y = x` has three real solutions, but the univariate
 *    solver gives them only as floating-point numbers. Each root has a
 *    double-precision value and a radius: a disk about the value that holds
 *    the root and no other root of the polynomial.
 * 5. The solutions, from the last unknown to the first: a partial solution
 *    `(x_{k+1}, …, x_n)` extends with each root `r` of the minimal polynomial
 *    of `x_k` at which the elements of the lexicographic basis whose largest
 *    variable is `x_k` vanish. The test is numeric: a candidate is rejected
 *    only when its residual is larger than the change that the radii of the
 *    roots and the rounding can make, and a residual that is neither clearly
 *    zero nor clearly nonzero declines. A candidate accepted wrongly is not
 *    a solution, and the exact check of step 6 declines on it. Each partial
 *    solution has at least one extension over ℂ (the variety is finite, so
 *    its projections are closed): one with none declines.
 * 6. The solutions, checked exactly: each equation, with the values
 *    substituted, must simplify to `0`. A solution that the solver cannot
 *    show to be one declines: dropping it would give a part of the
 *    solutions.
 *
 * Only the real solutions are returned, as for the other nonlinear
 * strategies: `x² + y² = −1, x = y` gives `[]`. A solution in which an
 * unknown that can take a value that is not real (declared `complex` or
 * `imaginary`) has such a value is kept: the univariate solver keeps the
 * complex roots of a polynomial for such an unknown too.
 *
 * Returns `null` (decline) when an equation is not a polynomial in the
 * unknowns with rational coefficients (`x² + y² = a`, `x^{1/2} = y`), and
 * when a budget is spent. An expired deadline propagates.
 */
export function solvePolynomialSystemByGroebnerBasis(
  ce: ComputeEngine,
  equations: ReadonlyArray<Expression>,
  variables: string[],
  trace?: RuleSteps
): Array<Record<string, Expression>> | null {
  if (variables.length === 0) return null;

  // The equations as polynomials `lhs − rhs` with integer coefficients.
  const polys: MPoly[] = [];
  for (const eq of equations) {
    if (!isFunction(eq, 'Equal') || eq.nops !== 2) return null;
    const result = mpolyAndDenominatorFromExpanded(
      expand(eq.op1.sub(eq.op2)),
      variables
    );
    if (result === null) return null;
    if (!result.poly.isZero()) polys.push(result.poly);
  }
  if (polys.length === 0) return null;

  try {
    const deadline = ce._deadlineFrame;
    const basis = groebnerBasis(polys, variables, {
      budget: SOLVE_GROEBNER_BUDGET,
      deadline,
    });
    if (basis.length === 1 && basis[0].asConstant() !== undefined) {
      // The ideal is ⟨1⟩: the system has no solution.
      if (trace)
        trace.push({
          value: basisAsEquations(ce, basis),
          because: 'solve.system.groebner',
        });
      return [];
    }
    if (!isZeroDimensional(basis, variables)) return null;

    const ideal = new ZeroDimensionalIdeal(basis, variables, {
      budget: SOLVE_FGLM_BUDGET,
      deadline,
    });
    const lex = ideal.lexBasis();
    if (trace)
      trace.push({
        value: basisAsEquations(ce, lex),
        because: 'solve.system.groebner',
      });

    // The roots of the minimal polynomial of each unknown.
    const roots: Root[][] = [];
    for (let i = 0; i < variables.length; i++) {
      const minimal = ideal.minimalPolynomial(i);
      const r = exactRoots(
        ce,
        squarefreePart(minimal, { budget: SOLVE_FGLM_BUDGET, deadline })
      );
      if (r === undefined) return null;
      roots.push(r);
    }

    // There are at most `dimension` solutions over ℂ.
    const tuples = solutionsOfTriangularBasis(
      lex,
      variables,
      roots,
      ideal.dimension,
      deadline
    );
    if (tuples === undefined) return null;

    // Each tuple must be a solution of the equations, numerically: the
    // conclusion that a system has no real solution relies on the complex
    // solutions too.
    for (const t of tuples)
      if (!polys.every((p) => vanishesAt(p, variables, t, roots) === true))
        return null;

    // The solutions to return: a value that is not real only for an unknown
    // that can take one.
    const complexUnknown = variables.map((v) => {
      const type = unknownType(ce, v);
      return type.matches('complex') && !type.matches('real');
    });
    // An unknown declared `imaginary` would need a test that the real part
    // of each value is 0: not done, the system declines.
    if (variables.some((v) => unknownType(ce, v).matches('imaginary')))
      return null;
    const kept: Root[][] = [];
    for (const t of tuples) {
      let keep = true;
      for (let i = 0; i < t.length; i++) {
        if (complexUnknown[i]) continue;
        const root = roots[i][t[i]];
        const isReal = realness(root.value, root.radius);
        if (isReal === undefined) return null;
        if (!isReal) keep = false;
      }
      if (keep) kept.push(t.map((k, i) => roots[i][k]));
    }
    kept.sort((a, b) => {
      for (let i = 0; i < a.length; i++) {
        const d =
          a[i].value.re - b[i].value.re || a[i].value.im - b[i].value.im;
        if (d !== 0) return d;
      }
      return 0;
    });

    const solutions: Array<Record<string, Expression>> = [];
    for (const t of kept) {
      // No prototype: an unknown can be named `__proto__`.
      const record: Record<string, Expression> = Object.create(null);
      variables.forEach((v, i) => (record[v] = t[i].root));
      if (!equations.every((eq) => isExactSolution(eq, record))) return null;
      solutions.push(record);
    }
    return solutions;
  } catch (e) {
    // A spent budget declines; an expired deadline propagates.
    if (
      e instanceof CancellationError &&
      e.cause === 'iteration-limit-exceeded'
    )
      return null;
    throw e;
  }
}

/**
 * A root of a univariate polynomial: its exact value, an approximation, and
 * a radius: the disk of this radius about the approximation holds the root
 * and no other root of the polynomial.
 */
type Root = { root: Expression; value: Complex; radius: number };

/** The polynomials of `basis` as the equations `p = 0`. */
function basisAsEquations(ce: ComputeEngine, basis: MPoly[]): Expression {
  return ce.function(
    'List',
    basis.map((p) => ce.function('Equal', [mpolyToBoxed(ce, p), ce.Zero]))
  );
}

/**
 * The roots of the square-free polynomial `p` (integer coefficients from the
 * constant term up), each exact, or `undefined` when the univariate solver
 * does not give all of them exactly, or when the disks of their radii are
 * not disjoint.
 *
 * Each disk holds a root (`rootRadius()`), and the `n` disks are disjoint,
 * thus each holds one of the `n` roots. The approximation of an exact root
 * is its value to about double precision, thus the root in its disk is that
 * root.
 */
function exactRoots(ce: ComputeEngine, p: bigint[]): Root[] | undefined {
  const degree = p.length - 1;
  if (degree < 1) return undefined;
  let found: ReadonlyArray<Expression>;
  const stats = { candidates: false, undecided: false, partial: false };
  // The unknown is declared in a scope of its own: a type or a value of a
  // symbol of the same name does not apply to it, and its roots are not
  // restricted to the real numbers.
  ce.pushScope();
  try {
    ce.declare('t', 'unknown');
    const t = ce.symbol('t');
    const terms: Expression[] = [];
    p.forEach((c, k) => {
      if (c === 0n) return;
      const coef = ce.number(c);
      terms.push(
        k === 0
          ? coef
          : ce.function('Multiply', [
              coef,
              k === 1 ? t : ce.function('Power', [t, ce.number(k)]),
            ])
      );
    });
    const poly = terms.length === 1 ? terms[0] : ce.function('Add', terms);
    found = findUnivariateRoots(poly, 't', 0, undefined, stats);
  } finally {
    ce.popScope();
  }
  if (stats.partial || stats.undecided) return undefined;

  const result: Root[] = [];
  for (const root of found) {
    if (!isExactTree(root)) return undefined;
    const value = approximation(root);
    if (value === undefined) return undefined;
    // A root that the solver gives twice, in two forms.
    if (result.some((r) => close(r.value, value))) continue;
    if (polynomialResidual(p, value) > ZERO) return undefined;
    const radius = rootRadius(p, value);
    if (radius === undefined) return undefined;
    result.push({ root, value, radius });
  }
  if (result.length !== degree) return undefined;
  for (let i = 0; i < result.length; i++)
    for (let j = 0; j < i; j++) {
      const a = result[i].value;
      const b = result[j].value;
      if (
        Math.hypot(a.re - b.re, a.im - b.im) <=
        result[i].radius + result[j].radius
      )
        return undefined;
    }
  return result;
}

/**
 * The solutions of the system whose reduced lex basis is `lex`, as indices
 * into `roots[i]`, the roots of the minimal polynomial of `variables[i]`.
 * `undefined` when a numeric test is not decided, when a partial solution
 * has no extension, or when there are more than `limit` partial solutions.
 *
 * The partial solutions are distinct projections of the solutions: when
 * the system has at most `limit` solutions, a longer list holds a candidate
 * accepted wrongly, and the enumeration stops before it grows further.
 */
function solutionsOfTriangularBasis(
  lex: MPoly[],
  variables: string[],
  roots: Root[][],
  limit: number,
  deadline: number | DeadlineFrame | undefined
): number[][] | undefined {
  const n = variables.length;
  // The elements of the basis by their largest variable.
  const byLead: MPoly[][] = variables.map(() => []);
  for (const g of lex) {
    const k = largestVariable(g, variables);
    if (k === undefined) return undefined;
    byLead[k].push(g);
  }

  // A partial solution is the indices of the roots of the unknowns
  // `k, …, n − 1`; `undefined` stands for an unknown not yet given.
  let partial: (number | undefined)[][] = [new Array(n).fill(undefined)];
  let steps = 0;
  for (let k = n - 1; k >= 0; k--) {
    const next: (number | undefined)[][] = [];
    for (const t of partial) {
      let extensions = 0;
      for (let r = 0; r < roots[k].length; r++) {
        if ((++steps & 255) === 0) checkDeadline(deadline);
        const candidate = t.slice();
        candidate[k] = r;
        let accepted = true;
        for (const g of byLead[k]) {
          const zero = vanishesAt(g, variables, candidate, roots);
          if (zero === undefined) return undefined;
          if (!zero) {
            accepted = false;
            break;
          }
        }
        if (accepted) {
          next.push(candidate);
          if (next.length > limit) return undefined;
          extensions += 1;
        }
      }
      if (extensions === 0) return undefined;
    }
    partial = next;
  }
  return partial as number[][];
}

/** The index of the largest variable (the first in `variables`) of `p`. */
function largestVariable(p: MPoly, variables: string[]): number | undefined {
  let best: number | undefined;
  for (const key of p.terms.keys())
    MPoly.exp(key).forEach((e, i) => {
      if (e === 0) return;
      const k = variables.indexOf(p.vars[i]);
      if (best === undefined || k < best) best = k;
    });
  return best;
}

/**
 * Whether `p` vanishes at the point whose coordinates are the roots
 * `roots[i][point[i]]` (a coordinate `undefined` is not read), from the
 * value of `p` at their approximations, else `undefined`.
 *
 * `true` when the value is small relative to the sum of the absolute values
 * of the terms. `false` only when the value is also larger than the change
 * that the radii of the roots and the rounding can make: the value of `p` at
 * the exact roots is then not zero. A term `c·Π xᵢ^eᵢ` changes by at most
 * `|c|·(Π (|xᵢ| + rᵢ)^eᵢ − Π |xᵢ|^eᵢ)` when each `xᵢ` moves by at most
 * `rᵢ`.
 */
function vanishesAt(
  p: MPoly,
  variables: string[],
  point: (number | undefined)[],
  roots: Root[][]
): boolean | undefined {
  const index = p.vars.map((v) => variables.indexOf(v));
  // The coefficients scaled to doubles: they can be larger than the largest
  // double.
  const coefs = scaledCoefficients([...p.terms.values()]);
  if (coefs === undefined) return undefined;
  let re = 0;
  let im = 0;
  let scale = 0;
  // The bound on the change of the value at the exact roots.
  let spread = 0;
  let degree = 0;
  let k = 0;
  for (const key of p.terms.keys()) {
    let term: Complex = { re: coefs[k++], im: 0 };
    let size = Math.abs(term.re);
    let bound = size;
    let termDegree = 0;
    MPoly.exp(key).forEach((e, i) => {
      if (e === 0) return;
      const r = point[index[i]];
      if (r === undefined) throw new Error('Unexpected unassigned variable');
      const { value: x, radius } = roots[index[i]][r];
      for (let j = 0; j < e; j++) term = multiply(term, x);
      const m = Math.hypot(x.re, x.im);
      size *= m ** e;
      bound *= (m + radius) ** e;
      termDegree += e;
    });
    re += term.re;
    im += term.im;
    scale += size;
    spread += bound - size;
    degree = Math.max(degree, termDegree);
  }
  if (scale === 0) return true;
  const value = Math.hypot(re, im);
  const residual = value / scale;
  if (!Number.isFinite(residual) || !Number.isFinite(spread)) return undefined;
  if (residual <= ZERO) return true;
  const uncertainty =
    spread + 4 * (p.terms.size + degree) * EPSILON * (scale + spread);
  if (residual > NONZERO && value > 2 * uncertainty) return false;
  return undefined;
}

/**
 * Whether the root whose approximation is `z` and whose disk has the radius
 * `radius` (see {@link Root}) is real: `undefined` when it is not decided.
 *
 * A disk centered on the real axis holds a real root: the conjugate of a
 * root that is not real is another root, in the same disk. A disk that does
 * not meet the real axis holds a root that is not real.
 */
function realness(z: Complex, radius: number): boolean | undefined {
  if (z.im === 0) return true;
  const size = Math.max(1, Math.abs(z.re));
  if (Math.abs(z.im) > radius && Math.abs(z.im) > NONZERO * size) return false;
  return undefined;
}

/**
 * Whether the record of values is an exact solution of the equation: `lhs −
 * rhs`, with the values substituted, simplifies to `0`.
 */
function isExactSolution(
  eq: Expression,
  record: Record<string, Expression>
): boolean {
  if (!isFunction(eq, 'Equal')) return false;
  const residual = eq.op1.sub(eq.op2).subs(record, { canonical: true });
  if (residual.simplify().isSame(0)) return true;
  return expand(residual).simplify().isSame(0);
}

/**
 * The coefficients divided by a common power of 2 that makes the largest
 * one a double of about 2⁶⁰ (they can be larger than the largest double),
 * each with a relative error of at most 2⁻⁵². `undefined` when a nonzero
 * coefficient is too small, against the largest, for a normal double.
 */
function scaledCoefficients(coefs: readonly bigint[]): number[] | undefined {
  const bits = coefs.map((c) => (c < 0n ? -c : c).toString(2).length);
  let shift = 0;
  for (const b of bits) shift = Math.max(shift, b - 60);
  const result: number[] = [];
  for (let k = 0; k < coefs.length; k++) {
    // Each coefficient keeps its 60 leading bits before the common shift.
    const s = Math.max(0, bits[k] - 60);
    const x = Number(coefs[k] >> BigInt(s)) * 2 ** (s - shift);
    if (coefs[k] !== 0n && Math.abs(x) < 2 ** -1000) return undefined;
    result.push(x);
  }
  return result;
}

/** The relative residual `|p(z)| / Σ|c_k|·|z|^k`. */
function polynomialResidual(p: bigint[], z: Complex): number {
  const coefs = scaledCoefficients(p);
  if (coefs === undefined) return Infinity;
  let value: Complex = { re: 0, im: 0 };
  let scale = 0;
  const r = Math.hypot(z.re, z.im);
  // Horner's scheme, from the leading coefficient down.
  for (let k = coefs.length - 1; k >= 0; k--) {
    value = multiply(value, z);
    value = { re: value.re + coefs[k], im: value.im };
    scale = scale * r + Math.abs(coefs[k]);
  }
  if (scale === 0) return 0;
  const residual = Math.hypot(value.re, value.im) / scale;
  return Number.isFinite(residual) ? residual : Infinity;
}

/**
 * The radius of a disk about `z` that holds a root of `p` (integer
 * coefficients from the constant term up, of degree `n`), or `undefined`.
 * Since `p'/p = Σ 1/(z − r_k)`, a root `r_k` is within `n·|p(z)|/|p'(z)|` of
 * `z`. The bound adds the rounding error of `p(z)` to `|p(z)|`, and
 * subtracts the rounding error of `p'(z)` from `|p'(z)|`.
 */
function rootRadius(p: bigint[], z: Complex): number | undefined {
  const coefs = scaledCoefficients(p);
  if (coefs === undefined) return undefined;
  const n = coefs.length - 1;
  const r = Math.hypot(z.re, z.im);
  let value: Complex = { re: 0, im: 0 };
  let derivative: Complex = { re: 0, im: 0 };
  let scale = 0;
  // `Σ k·|c_k|·|z|^(k−1)`, the scale of the rounding error of `p'(z)`
  let derivativeScale = 0;
  // Horner's scheme for `p` and `p'`, from the leading coefficient down.
  for (let k = n; k >= 0; k--) {
    const d = multiply(derivative, z);
    derivative = { re: d.re + value.re, im: d.im + value.im };
    derivativeScale = derivativeScale * r + scale;
    value = multiply(value, z);
    value = { re: value.re + coefs[k], im: value.im };
    scale = scale * r + Math.abs(coefs[k]);
  }
  const error = Math.hypot(value.re, value.im) + 4 * (n + 1) * EPSILON * scale;
  const slope =
    Math.hypot(derivative.re, derivative.im) -
    4 * (n + 1) * EPSILON * derivativeScale;
  if (!(slope > 0)) return undefined;
  const radius = (n * error) / slope;
  return Number.isFinite(radius) ? radius : undefined;
}

function multiply(a: Complex, b: Complex): Complex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

/** Two approximations of the same number. */
function close(a: Complex, b: Complex): boolean {
  const size = Math.max(1, Math.hypot(a.re, a.im), Math.hypot(b.re, b.im));
  return Math.hypot(a.re - b.re, a.im - b.im) <= ZERO * size;
}

/** A double-precision approximation of an exact constant, or `undefined`. */
function approximation(x: Expression): Complex | undefined {
  const v = x.N();
  const re = v.re;
  const im = v.im;
  if (!Number.isFinite(re) || !Number.isFinite(im)) return undefined;
  return { re, im };
}

/** No number of the tree is a floating-point number. */
function isExactTree(e: Expression): boolean {
  return isNumber(e) ? e.isExact : !isFunction(e) || e.ops.every(isExactTree);
}
