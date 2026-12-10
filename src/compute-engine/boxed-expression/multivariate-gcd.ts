import type {
  IComputeEngine as ComputeEngine,
  Expression,
} from '../global-types.js';
import {
  MPoly,
  igcd,
  mpolyFromBoxed,
  mpolyToBoxed,
} from './multivariate-poly.js';

/**
 * Multivariate polynomial GCD over ℤ via **Brown's dense modular algorithm**
 * (ROADMAP B11, Stage B).
 *
 * Strategy: compute the GCD modulo a single large prime `p` using Brown's
 * recursive evaluation/interpolation over the field ℤ_p (univariate Euclid at
 * the base, Newton interpolation to climb back up, leading-coefficient scaling
 * to fix the normalization), lift the symmetric representatives to ℤ, take the
 * primitive part, and **verify by exact division**. If verification fails (the
 * prime was too small, or an unlucky evaluation corrupted a step) we retry with
 * a larger prime, then give up — returning `null`, never a wrong answer.
 *
 * Single-prime + retry is used in place of multi-prime CRT: simpler, always
 * correct, and bounded by the prime size (CRT is the future optimization for
 * Fateman-power-7-scale coefficient growth).
 */
export function multivariateGCD(
  ce: ComputeEngine,
  a: Expression,
  b: Expression,
  vars: string[]
): Expression | null {
  const A0 = mpolyFromBoxed(ce, a, vars);
  const B0 = mpolyFromBoxed(ce, b, vars);
  if (!A0 || !B0) return null;
  const g = mpolyGCD(A0, B0);
  return g === null ? null : mpolyToBoxed(ce, g);
}

/**
 * The GCD of two nonzero polynomials over the same `vars`, as
 * {@link multivariateGCD} computes it: primitive (its integer content is 1)
 * and with a positive lexicographic leading coefficient. `null` when either
 * is zero, or when the work budget or the primes run out: never a
 * polynomial that does not divide both.
 *
 * Without `work`, the call has its own work budget. With it, the call
 * spends from `work.remaining` and leaves there what is left, so that a
 * caller that makes several calls bounds their total work.
 */
export function mpolyGCD(
  A: MPoly,
  B: MPoly,
  work?: { remaining: number }
): MPoly | null {
  if (A.isZero() || B.isZero()) return null;
  // Bound total work so that a hard input can't churn (→ null)
  budget = work ? work.remaining : MAX_OPS;
  try {
    return gcdOverIntegers(A, B);
  } catch {
    return null; // the work budget ran out
  } finally {
    if (work) work.remaining = Math.max(budget, 0);
  }
}

/**
 * The primitive GCD of the nonzero `A` and `B` over ℤ[vars], with a positive
 * lexicographic leading coefficient. It is the product of the GCD of their
 * contents in x0 (`vars[0]`), computed over the other variables by
 * recursion, and the GCD of their primitive parts in x0, computed by
 * `primitiveGCD()`.
 */
function gcdOverIntegers(A: MPoly, B: MPoly): MPoly | null {
  const vars = A.vars;
  if (vars.length === 0) return MPoly.constant(vars, 1n);
  const contentA = contentInMainVar(A);
  const contentB = contentInMainVar(B);
  if (contentA === null || contentB === null) return null;
  const content = gcdOverIntegers(contentA, contentB);
  if (content === null) return null;
  const ppA = MPoly.tryDivide(A, liftToVars(contentA, 0, vars));
  const ppB = MPoly.tryDivide(B, liftToVars(contentB, 0, vars));
  if (ppA === null || ppB === null) return null;
  // A primitive part of degree 0 in x0 is an integer.
  const g =
    ppA.degreeIn(0) === 0 || ppB.degreeIn(0) === 0
      ? MPoly.constant(vars, 1n)
      : primitiveGCD(ppA, ppB);
  if (g === null) return null;
  return liftToVars(content, 0, vars).mul(g).primitivePartInteger();
}

/**
 * The content of the nonzero `P` in x0 (`vars[0]`): the primitive GCD of
 * its coefficients in x0, as a polynomial over `vars[1..]`.
 */
function contentInMainVar(P: MPoly): MPoly | null {
  let g: MPoly | null = null;
  for (const coefficient of P.coeffsInVar(0)) {
    if (coefficient.isZero()) continue;
    g =
      g === null
        ? coefficient.primitivePartInteger()
        : gcdOverIntegers(g, coefficient);
    if (g === null || g.asConstant() !== undefined) return g;
  }
  return g;
}

/**
 * The primitive GCD of `A0` and `B0`, which have the content 1 in x0
 * (`vars[0]`) and a positive degree in it, by Brown's algorithm modulo a
 * prime.
 *
 * Brown's interpolation gives the GCD scaled so that its leading
 * coefficient in x0 is Γ, the GCD over ℤ of the leading coefficients of
 * `A0` and `B0` in x0, which the leading coefficient of the GCD divides. Γ
 * is computed over ℤ, so the image is the image of a polynomial over ℤ, and
 * its symmetric representative is that polynomial when the prime is larger
 * than twice its coefficients. Its primitive part in x0 over ℤ is the GCD.
 */
function primitiveGCD(A0: MPoly, B0: MPoly): MPoly | null {
  const vars = A0.vars;
  const A = A0.primitivePartInteger();
  const B = B0.primitivePartInteger();
  const lcA = leadingCoeffInMainVar(A);
  const lcB = leadingCoeffInMainVar(B);
  const lcGcd = gcdOverIntegers(lcA, lcB);
  if (lcGcd === null) return null;
  // `gcdOverIntegers()` drops the integer content: restore it.
  const Γ = lcGcd.scaleInt(igcd(lcA.contentInteger(), lcB.contentInteger()));

  for (const p of PRIMES) {
    // The prime must not lower the degree in x0 of an operand.
    const Γp = Γ.modP(p);
    if (Γp.isZero() || lcA.modP(p).isZero() || lcB.modP(p).isZero()) continue;

    let H: MPoly | null;
    try {
      H = mgcdScaledModP(A.modP(p), B.modP(p), vars, p, Γp);
    } catch (e) {
      if (budget < 0) throw e;
      H = null;
    }
    if (H === null || H.isZero()) continue;

    const content = contentInMainVar(H);
    if (content === null) continue;
    const quotient = MPoly.tryDivide(H, liftToVars(content, 0, vars));
    if (quotient === null) continue;
    const G = quotient.primitivePartInteger();

    // Verify: G must divide both inputs exactly over ℤ.
    if (MPoly.tryDivide(A, G) !== null && MPoly.tryDivide(B, G) !== null)
      return G;
  }
  return null;
}

// A ladder of primes, smallest first (smaller ⇒ faster bigint arithmetic). The
// driver grows the prime on verification failure — correct for any gcd whose
// integer coefficients fit below p/2. Multi-prime CRT would replace this for the
// large-coefficient (Fateman-scale) regime.
const PRIMES: bigint[] = [
  1000000007n, // 10^9 + 7
  1000000009n, // 10^9 + 9
  998244353n,
  2147483647n, // 2^31 − 1 (Mersenne)
  2305843009213693951n, // 2^61 − 1 (Mersenne)
];

// Total-work budget: Brown's recursion is decremented per multiply; exceeding
// the budget throws, the driver catches it and returns null (a safe defer).
// It is the budget of one call of `mpolyGCD()` without `work`.
export const MAX_OPS = 4_000_000;
let budget = MAX_OPS;
function spend(n: number): void {
  budget -= n;
  if (budget < 0) throw new Error('multivariateGCD: budget exceeded');
}

// ---------------------------------------------------------------------------
// Modular field arithmetic helpers (ℤ_p)
// ---------------------------------------------------------------------------

function mod(a: bigint, p: bigint): bigint {
  const r = a % p;
  return r < 0n ? r + p : r;
}

function modInverse(a: bigint, p: bigint): bigint {
  let [old_r, r] = [mod(a, p), p];
  let [old_s, s] = [1n, 0n];
  while (r !== 0n) {
    const q = old_r / r;
    [old_r, r] = [r, old_r - q * r];
    [old_s, s] = [s, old_s - q * s];
  }
  if (old_r !== 1n) throw new Error('modInverse: not invertible');
  return mod(old_s, p);
}

// ---------------------------------------------------------------------------
// Brown's recursive modular GCD over ℤ_p[vars]
// ---------------------------------------------------------------------------

/** Leading coefficient of `P` in its main variable (index 0), over the others. */
function leadingCoeffInMainVar(P: MPoly): MPoly {
  return P.coeffsInVar(0).at(-1) ?? MPoly.zero(P.vars.slice(1));
}

/**
 * GCD of A, B in ℤ_p[vars]; both nonzero, reduced mod p. Returns a poly mod
 * p, defined up to a nonzero factor of ℤ_p.
 */
function mgcdModP(A: MPoly, B: MPoly, vars: string[], p: bigint): MPoly | null {
  spend(A.nbTerms + B.nbTerms + 1);
  if (vars.length === 0) return MPoly.constant([], 1n); // both nonzero constants
  if (vars.length === 1) return univariateGcdModP(A, B, p);

  // Content with respect to the main variable x0 (= gcd of its coefficients,
  // over the remaining variables), then reduce to primitive parts.
  const rest = vars.slice(1);
  const coA = A.coeffsInVar(0);
  const coB = B.coeffsInVar(0);
  const cA = foldGcdModP(coA, rest, p);
  const cB = foldGcdModP(coB, rest, p);
  if (!cA || !cB) return null;
  const cG = mgcdModP(cA, cB, rest, p);
  if (!cG) return null;

  const ppA = divCoeffsByModP(A, cA, p);
  const ppB = divCoeffsByModP(B, cB, p);
  if (!ppA || !ppB) return null;

  // A primitive part of degree 0 in x0 is a constant.
  let ppG: MPoly | null = MPoly.constant(vars, 1n);
  if (ppA.degreeIn(0) > 0 && ppB.degreeIn(0) > 0) {
    // Brown's interpolation gives the GCD times a factor over vars[1..]
    // (its leading coefficient in x0 is Γ): remove that factor.
    const H = brownPrimitiveModP(ppA, ppB, vars, p);
    ppG = H && primitivePartModP(H, vars, p);
    if (!ppG) return null;
  }

  // gcd = contentGcd · primitivePartGcd
  return mulModP(liftToVars(cG, 0, vars), ppG, p).modP(p);
}

/**
 * GCD of two primitive-in-x0 polynomials via evaluation/interpolation in the
 * last var, scaled so that its leading coefficient in x0 is the GCD of
 * theirs.
 */
function brownPrimitiveModP(
  A: MPoly,
  B: MPoly,
  vars: string[],
  p: bigint
): MPoly | null {
  const rest = vars.slice(1);
  // Γ = gcd of leading coefficients in x0 — fixes the interpolation lc problem.
  const lcA = A.coeffsInVar(0).at(-1)!;
  const lcB = B.coeffsInVar(0).at(-1)!;
  const Γ = mgcdModP(lcA, lcB, rest, p);
  if (!Γ) return null;
  return mgcdScaledModP(A, B, vars, p, Γ);
}

/**
 * GCD of A, B (primitive in x0) over ℤ_p[vars], normalized so its leading
 * coefficient in x0 equals `Γ` (a polynomial over vars[1..]). Interpolates the
 * last variable; recurses on the rest; monic-univariate at the base.
 */
function mgcdScaledModP(
  A: MPoly,
  B: MPoly,
  vars: string[],
  p: bigint,
  Γ: MPoly
): MPoly | null {
  if (vars.length === 1) {
    // Univariate in x0: monic gcd, then scale so lc == Γ (a constant here).
    const g = univariateGcdModP(A, B, p);
    if (!g) return null;
    const γ = Γ.asConstant();
    if (γ === undefined) return null;
    return scaleByScalarModP(g, mod(γ, p), p).modP(p);
  }

  const lastIdx = vars.length - 1;
  const lastInRest = lastIdx - 1; // index of last var within vars[1..]
  const restVars = vars.filter((_, j) => j !== lastIdx);

  // Degree bound of the gcd in the interpolation variable.
  const dLast = Math.min(A.degreeIn(lastIdx), B.degreeIn(lastIdx));
  // Expected degree of the gcd in x0 (the main var), for bad-point detection.
  let expectDeg0 = -1;

  const points: bigint[] = [];
  const images: MPoly[] = [];

  // The scaled gcd has lc `Γ` in x0, so its degree in the last variable can
  // exceed `dLast` by the degree of `Γ` in it: past that many points, a
  // candidate that still does not divide comes from images that are wrong at
  // the same degree, and the GCD is deferred.
  const maxPoints = dLast + Γ.degreeIn(lastInRest) + 3;
  let failedPoints = 0;

  for (let a = 0n; a < p; a++) {
    // Skip points where the leading-coefficient image vanishes.
    const Γa = evalVarModP(Γ, lastInRest, a, p);
    if (Γa.isZero()) continue;
    const Aa = evalVarModP(A, lastIdx, a, p);
    const Ba = evalVarModP(B, lastIdx, a, p);
    if (Aa.degreeIn(0) < A.degreeIn(0) || Ba.degreeIn(0) < B.degreeIn(0))
      continue; // evaluation dropped the main degree → unlucky point

    // An image with no answer is an unlucky point too: at it, `Aa` and `Ba`
    // can share a factor whose leading coefficient does not divide `Γa`, so
    // no candidate with that leading coefficient divides them. A failure
    // that repeats costs up to `maxPoints` nested searches at each level;
    // `spend()` bounds the total, which is shared by all the primes.
    const ga = mgcdScaledModP(Aa, Ba, restVars, p, Γa);
    if (!ga) {
      if (++failedPoints >= maxPoints) return null;
      continue;
    }
    const deg0 = ga.degreeIn(0);

    if (expectDeg0 < 0 || deg0 < expectDeg0) {
      // First image, or a lower-degree (so previous points were unlucky): reset.
      expectDeg0 = deg0;
      points.length = 0;
      images.length = 0;
    } else if (deg0 > expectDeg0) {
      continue; // unlucky point: gcd degree too high
    }
    points.push(a);
    images.push(ga);
    if (points.length <= dLast) continue;

    // An unlucky point can give an image of too high a degree in x0 that no
    // other point has shown yet: with `dLast = 0` it is the only point. At
    // `y = 0`, `gcd((3xy² + 2x + 6)·x², x³·(x + 3))` has the image
    // `x²·(x + 3)`. A candidate is kept only when its primitive part divides
    // both operands; otherwise more points are taken, and a point with a
    // lower degree discards the unlucky ones.
    const H = newtonInterpolateModP(points, images, lastIdx, vars, p);
    if (dividesBothModP(H, A, B, vars, p)) return H;
    if (points.length >= maxPoints) return null;
  }

  return null;
}

/**
 * Whether the primitive part of `H` in x0 (`vars[0]`) divides `A` and `B`
 * over ℤ_p.
 */
function dividesBothModP(
  H: MPoly,
  A: MPoly,
  B: MPoly,
  vars: string[],
  p: bigint
): boolean {
  if (H.isZero()) return false;
  const pp = primitivePartModP(H, vars, p);
  if (!pp) return false;
  return divExactModP(A, pp, p) !== null && divExactModP(B, pp, p) !== null;
}

/** The primitive part of the nonzero `H` in x0 (`vars[0]`) over ℤ_p. */
function primitivePartModP(H: MPoly, vars: string[], p: bigint): MPoly | null {
  const content = foldGcdModP(H.coeffsInVar(0), vars.slice(1), p);
  return content && divCoeffsByModP(H, content, p);
}

/** Fold a list of polynomials (over `vars`) into their GCD mod p. */
function foldGcdModP(polys: MPoly[], vars: string[], p: bigint): MPoly | null {
  const nz = polys.filter((q) => !q.isZero());
  if (nz.length === 0) return MPoly.zero(vars);
  let g = nz[0];
  for (let i = 1; i < nz.length; i++) {
    const ng = mgcdModP(g, nz[i], vars, p);
    if (!ng) return null;
    g = ng;
    if (g.asConstant() !== undefined) break; // constant gcd: done
  }
  return g;
}

// ---------------------------------------------------------------------------
// Univariate GCD over ℤ_p (dense)
// ---------------------------------------------------------------------------

function univariateGcdModP(A: MPoly, B: MPoly, p: bigint): MPoly | null {
  const vars = A.vars;
  let a = toDense(A, p);
  let b = toDense(B, p);
  while (b.length > 0) {
    const r = remDenseModP(a, b, p);
    a = b;
    b = r;
  }
  // Make monic.
  a = monicDense(a, p);
  return fromDense(a, vars, p);
}

/** Dense coefficient array (index = exponent of the single variable), [0,p). */
function toDense(P: MPoly, p: bigint): bigint[] {
  const d = P.degreeIn(0);
  const out = new Array<bigint>(d + 1).fill(0n);
  for (const [k, c] of P.terms) out[MPoly.exp(k)[0]] = mod(c, p);
  return trimDense(out);
}

function fromDense(d: bigint[], vars: string[], p: bigint): MPoly {
  const r = new MPoly(vars);
  for (let i = 0; i < d.length; i++) {
    const c = mod(d[i], p);
    if (c !== 0n) {
      let v = c;
      if (v > p / 2n) v -= p; // symmetric representative
      r.terms.set(String(i), v);
    }
  }
  return r;
}

function trimDense(d: bigint[]): bigint[] {
  let n = d.length;
  while (n > 0 && d[n - 1] === 0n) n--;
  return d.slice(0, n);
}

function monicDense(d: bigint[], p: bigint): bigint[] {
  if (d.length === 0) return d;
  const inv = modInverse(d[d.length - 1], p);
  return d.map((c) => mod(c * inv, p));
}

/** Remainder of a / b for dense univariate polynomials over ℤ_p. */
function remDenseModP(a: bigint[], b: bigint[], p: bigint): bigint[] {
  const r = a.slice();
  const db = b.length - 1;
  const invLeadB = modInverse(b[db], p);
  for (let i = r.length - 1; i >= db; i--) {
    if (r[i] === 0n) continue;
    const factor = mod(r[i] * invLeadB, p);
    for (let j = 0; j <= db; j++)
      r[i - db + j] = mod(r[i - db + j] - factor * b[j], p);
  }
  return trimDense(r);
}

// ---------------------------------------------------------------------------
// Newton interpolation over ℤ_p with MPoly (over restVars) coefficients
// ---------------------------------------------------------------------------

/**
 * Reconstruct a polynomial over `fullVars` from its images at `points` along
 * the variable `interpIdx`. Each image is a polynomial over fullVars minus that
 * variable. Newton's divided differences over the ring ℤ_p[restVars].
 */
function newtonInterpolateModP(
  points: bigint[],
  images: MPoly[],
  interpIdx: number,
  fullVars: string[],
  p: bigint
): MPoly {
  const m = points.length;
  const dd = images.map((im) => im.modP(p)); // divided-difference table (in place)
  for (let level = 1; level < m; level++) {
    for (let i = m - 1; i >= level; i--) {
      const denomInv = modInverse(mod(points[i] - points[i - level], p), p);
      dd[i] = scaleByScalarModP(dd[i].sub(dd[i - 1]), denomInv, p).modP(p);
    }
  }
  // Horner from the top: H = (((d_m)(x-α_{m-1}) + d_{m-1})(x-α_{m-2}) + …) + d_0
  let H = liftToVars(dd[m - 1], interpIdx, fullVars);
  for (let k = m - 2; k >= 0; k--) {
    const xMinus = xMinusAlpha(interpIdx, points[k], fullVars, p);
    H = mulModP(H, xMinus, p)
      .add(liftToVars(dd[k], interpIdx, fullVars))
      .modP(p);
  }
  return H.modP(p);
}

/** The polynomial (x_interpIdx − α) over fullVars, mod p. */
function xMinusAlpha(
  interpIdx: number,
  alpha: bigint,
  fullVars: string[],
  p: bigint
): MPoly {
  const r = new MPoly(fullVars);
  const e1 = fullVars.map((_, i) => (i === interpIdx ? 1 : 0));
  r.terms.set(MPoly.key(e1), 1n);
  const a = mod(-alpha, p);
  if (a !== 0n)
    r.terms.set(MPoly.key(fullVars.map(() => 0)), a > p / 2n ? a - p : a);
  return r;
}

// ---------------------------------------------------------------------------
// MPoly modular utilities
// ---------------------------------------------------------------------------

function mulModP(a: MPoly, b: MPoly, p: bigint): MPoly {
  spend(a.nbTerms * b.nbTerms + 1);
  return a.mul(b).modP(p);
}

function evalVarModP(a: MPoly, i: number, value: bigint, p: bigint): MPoly {
  // Reduce coefficients mod p as we evaluate (value already a field element).
  return a.evalVar(i, value).modP(p);
}

function scaleByScalarModP(a: MPoly, s: bigint, p: bigint): MPoly {
  return a.scaleInt(mod(s, p)).modP(p);
}

/** Lift a polynomial over fullVars-minus-`insertIdx` to fullVars (exponent 0). */
function liftToVars(poly: MPoly, insertIdx: number, fullVars: string[]): MPoly {
  return MPoly.fromVarCoeffs([poly], insertIdx, fullVars);
}

/**
 * Divide A (over `vars`) by `c` (over vars[1..]) where `c` divides every
 * x0-coefficient of A exactly over ℤ_p. Returns the quotient over `vars`.
 */
function divCoeffsByModP(A: MPoly, c: MPoly, p: bigint): MPoly | null {
  const coeffs = A.coeffsInVar(0);
  const cConst = c.asConstant();
  const out: MPoly[] = [];
  for (const co of coeffs) {
    if (co.isZero()) {
      out.push(co);
      continue;
    }
    if (cConst !== undefined) {
      out.push(scaleByScalarModP(co, modInverse(cConst, p), p));
    } else {
      const q = divExactModP(co, c, p);
      if (!q) return null;
      out.push(q);
    }
  }
  return MPoly.fromVarCoeffs(out, 0, A.vars);
}

/** Exact division a / b over ℤ_p[a.vars] (field coefficients), or null. */
function divExactModP(a: MPoly, b: MPoly, p: bigint): MPoly | null {
  if (b.isZero()) return null;
  const lb = b.leadingLex()!;
  const invLb = modInverse(lb.c, p);
  let r = a.modP(p);
  const q = new MPoly(a.vars);
  let guard = 0;
  while (!r.isZero()) {
    if (++guard > 200000) return null;
    spend(b.nbTerms + 1);
    const lr = r.leadingLex()!;
    if (!lr.exp.every((x, i) => x >= lb.exp[i])) return null;
    const fe = lr.exp.map((x, i) => x - lb.exp[i]);
    const fc = mod(lr.c * invLb, p);
    const term = new MPoly(a.vars);
    term.terms.set(MPoly.key(fe), fc);
    q.terms.set(MPoly.key(fe), fc > p / 2n ? fc - p : fc);
    r = r.sub(b.mul(term)).modP(p);
  }
  return q;
}
