import { MPoly } from './multivariate-poly.js';
import { MAX_OPS, mpolyGCD } from './multivariate-gcd.js';

/** The work left to one factorization: GCD calls, and GCD work units. */
type Work = { gcdCalls: number; remaining: number };

/**
 * The square-free factorization of a polynomial over ℤ in several variables:
 * `p = unit · f₁^k₁ · f₂^k₂ · …`, where `unit` is an integer, each `fᵢ` is
 * primitive, square-free, has a positive lexicographic leading coefficient
 * and is not constant, and the `fᵢ` are distinct.
 *
 * Two steps split the polynomial:
 * - The content in each variable: the GCD of the coefficients of `p` seen
 *   as a polynomial in that variable. `x²y + 2xy + x + 2` has the content
 *   `x + 2` in `y`, so it is `(x + 2)(xy + 1)`.
 * - Yun's algorithm in one variable, on a polynomial whose content in each
 *   variable is 1: it gives the product of the factors of each multiplicity.
 *
 * A square-free factor in several variables is not split into irreducible
 * factors: `x² + 2xy + y² + 3x + 3y + 2`, which is `(x + y + 1)(x + y + 2)`,
 * is one factor.
 *
 * `null` when `p` is zero, when the work limit is reached (all the GCDs of
 * one factorization share the budget of one call of `mpolyGCD()`, and there
 * are at most `MAX_GCD_CALLS` of them), or when
 * the product of the factors is not `p`. A `null` result is never wrong:
 * the caller keeps `p` as it is.
 */
export function squareFreeFactorization(
  p: MPoly
): { unit: bigint; factors: [MPoly, number][] } | null {
  if (p.isZero()) return null;
  const lead = p.leadingLex()!;
  const content = p.contentInteger();
  const unit = lead.c < 0n ? -content : content;
  const primitive = p.divExactInteger(unit);

  const found: [MPoly, number][] = [];
  const budget: Work = { gcdCalls: 0, remaining: MAX_OPS };
  if (!splitSquareFree(primitive, 1, found, budget)) return null;

  // Two content steps can give the same factor (`x` from the content in `y`
  // and `x` from the content in `z`): merge their multiplicities.
  const factors: [MPoly, number][] = [];
  for (const [f, k] of found) {
    const same = factors.find(([g]) => g.equals(f));
    if (same) same[1] += k;
    else factors.push([f, k]);
  }

  let product = MPoly.constant(p.vars, unit);
  for (const [f, k] of factors)
    for (let i = 0; i < k; i++) product = product.mul(f);
  if (!product.equals(p)) return null;

  return { unit, factors };
}

/** The most GCD computations that one factorization makes. */
const MAX_GCD_CALLS = 200;

/**
 * Add the square-free factors of `p`, each with its multiplicity times
 * `multiplicity`, to `out`. `p` is primitive and has a positive
 * lexicographic leading coefficient. `false` when a GCD or a division fails
 * or the work limit is reached.
 */
function splitSquareFree(
  p: MPoly,
  multiplicity: number,
  out: [MPoly, number][],
  budget: Work
): boolean {
  const used = usedVariables(p);
  if (used.length === 0) return true;

  // A content that is not constant splits `p` into two polynomials of lower
  // total degree: the content does not have the variable `i`, and the
  // quotient has it.
  for (const i of used) {
    const content = contentIn(p, i, budget);
    if (content === null) return false;
    if (content.asConstant() !== undefined) continue;
    const quotient = MPoly.tryDivide(p, content);
    if (quotient === null) return false;
    return (
      splitSquareFree(content, multiplicity, out, budget) &&
      splitSquareFree(quotient, multiplicity, out, budget)
    );
  }

  // Yun's algorithm in the variable `x`. As `p` has the content 1 in `x`,
  // each factor that it finds over ℚ(other variables)[x] is a factor over
  // ℤ[variables], and the divisions below are exact.
  const x = used[0];
  const dp = derivative(p, x);
  const g = gcd(p, dp, budget);
  if (g === null) return false;
  let c = MPoly.tryDivide(p, g);
  let d = MPoly.tryDivide(dp, g);
  if (c === null || d === null) return false;
  d = d.sub(derivative(c, x));
  for (let k = 1; c.asConstant() === undefined; k++) {
    const a: MPoly | null = d.isZero() ? c : gcd(c, d, budget);
    if (a === null) return false;
    c = MPoly.tryDivide(c, a);
    if (c === null) return false;
    const q = MPoly.tryDivide(d, a);
    if (q === null) return false;
    d = q.sub(derivative(c, x));
    if (a.asConstant() === undefined) out.push([a, k * multiplicity]);
  }
  return true;
}

/**
 * The content of `p` in the variable `i`: the GCD of the coefficients of the
 * powers of `vars[i]`, as a polynomial over all the variables of `p`.
 */
function contentIn(p: MPoly, i: number, budget: Work): MPoly | null {
  let result: MPoly | null = null;
  for (const coefficient of p.coeffsInVar(i)) {
    if (coefficient.isZero()) continue;
    const lifted = MPoly.fromVarCoeffs([coefficient], i, p.vars);
    result =
      result === null
        ? lifted.primitivePartInteger()
        : gcd(result, lifted, budget);
    if (result === null || result.asConstant() !== undefined) return result;
  }
  return result;
}

/**
 * The GCD of `a` and `b`, primitive with a positive lexicographic leading
 * coefficient. It is computed over the variables that `a` or `b` has: the
 * modular GCD needs a positive degree in its first variable.
 */
function gcd(a: MPoly, b: MPoly, budget: Work): MPoly | null {
  if (++budget.gcdCalls > MAX_GCD_CALLS) return null;
  const keep = [...new Set([...usedVariables(a), ...usedVariables(b)])].sort(
    (m, n) => m - n
  );
  // The primitive part of a constant is 1.
  if (keep.length === 0) return MPoly.constant(a.vars, 1n);
  const g = mpolyGCD(restrict(a, keep), restrict(b, keep), budget);
  return g === null ? null : extend(g, keep, a.vars);
}

/** The indices of the variables of `p` that have a positive degree. */
function usedVariables(p: MPoly): number[] {
  return p.vars.map((_, i) => i).filter((i) => p.degreeIn(i) > 0);
}

/** `p` as a polynomial over the variables `keep`, which hold every variable
 * of `p`. */
function restrict(p: MPoly, keep: number[]): MPoly {
  const r = new MPoly(keep.map((i) => p.vars[i]));
  for (const [key, c] of p.terms) {
    const e = MPoly.exp(key);
    r.terms.set(MPoly.key(keep.map((i) => e[i])), c);
  }
  return r;
}

/** The inverse of {@link restrict}: `p` over `vars`, where `p.vars[j]` is
 * `vars[keep[j]]`. */
function extend(p: MPoly, keep: number[], vars: string[]): MPoly {
  const r = new MPoly(vars);
  for (const [key, c] of p.terms) {
    const e = MPoly.exp(key);
    const full = vars.map(() => 0);
    keep.forEach((i, j) => (full[i] = e[j]));
    r.terms.set(MPoly.key(full), c);
  }
  return r;
}

/** The partial derivative of `p` with respect to `vars[i]`. */
function derivative(p: MPoly, i: number): MPoly {
  const r = new MPoly(p.vars);
  for (const [key, c] of p.terms) {
    const e = MPoly.exp(key);
    if (e[i] === 0) continue;
    const c1 = c * BigInt(e[i]);
    e[i] -= 1;
    r.terms.set(MPoly.key(e), c1);
  }
  return r;
}
