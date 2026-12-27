import type { Expression, RuleStep } from '../global-types.js';
import { asRational, numericValueOf } from '../boxed-expression/numerics.js';
import {
  branchExponent,
  canAddExponents,
  canMultiplyExponents,
  canNestRoots,
} from '../boxed-expression/branch-exponents.js';
import {
  factorPerfectSquare,
  factorDifferenceOfSquares,
} from '../boxed-expression/factor.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { asFloat, hasFloatOperand } from '../boxed-expression/float-result.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import {
  isEligibleRealRewrite,
  mayBeNonReal,
} from '../function-properties/index.js';
import { staticallyTrue } from '../boxed-expression/static-fact.js';
import { isListValued } from '../collection-utils.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { combineSameBasePowers } from '../boxed-expression/same-base-powers.js';
import {
  isConstantThatMayBeZero,
  isConstantZero,
} from '../boxed-expression/maybe-zero.js';
import {
  isProvablyScalar,
  isSquareMatrixTyped,
  mayBeMatrixProduct,
  mayBeMatrixValued,
  typeMayHoldMatrix,
} from '../boxed-expression/matrix-operand.js';
import { readsPossibleList } from '../boxed-expression/tensor-view.js';

/**
 * The factor `|x|^n` that a perfect power pulls out of an even root:
 * `√(x^{2n}) = |x|^n`, `⁴√(x^{4n}) = |x|^n`. It is `x^n` when `x ≥ 0` or
 * when `n` is even, because `|x|^n = x^n` for a real `x` in both cases;
 * otherwise it is `|x|^n`. The caller checks that `x` is eligible for a real
 * rewrite.
 */
function absPower(base: Expression, n: Expression): Expression {
  if (base.isNonNegative === true || n.isEven === true) return base.pow(n);
  return base.engine._fn('Abs', [base]).pow(n);
}

/**
 * Denest a nested square root √(a + b√c) → √x + sign(b)·√y.
 *
 * With x + y = a and 2√(xy) = |b|√c, the values x, y are the roots of
 * t² − a·t + b²c/4, i.e. x,y = (a ± √(a²−b²c))/2. The denesting is exact
 * (over the rationals) exactly when a²−b²c is a perfect square, in which case
 *   √(a + b√c) = √x + sign(b)·√y       (x ≥ y ≥ 0, principal root, a > 0).
 *
 * `arg` is the radicand: an Add of a rational term `a` and a single surd term
 * `b√c` (a real exact number with integer radical c > 1). Returns the denested
 * expression, or undefined when it does not denest over the rationals.
 *
 * Examples: √(3+2√2) → 1+√2, √(7+4√3) → 2+√3, √(5+2√6) → √2+√3,
 *           √(3−2√2) → √2−1.
 */
function denestSqrt(arg: Expression): Expression | undefined {
  if (!isFunction(arg, 'Add') || arg.nops !== 2) return undefined;
  const ce = arg.engine;
  const [t0, t1] = arg.ops!;
  if (!isNumber(t0) || !isNumber(t1)) return undefined;

  // Exactly one term must be a pure rational `a`, the other a surd `b√c`.
  const r0 = asRational(t0);
  const r1 = asRational(t1);
  const aIsT0 = !!r0 && !r1;
  const aIsT1 = !!r1 && !r0;
  if (!aIsT0 && !aIsT1) return undefined;
  const aTerm = aIsT0 ? t0 : t1;
  const surd = aIsT0 ? t1 : t0;

  // Extract the surd b·√c (exact, real, with an integer radical c > 1).
  const snv = surd.numericValue;
  if (!(snv instanceof ExactNumericValue) || snv.isComplex) return undefined;
  const c = snv.radical;
  if (!Number.isInteger(c) || c <= 1) return undefined;
  const bn = Number(snv.rational[0]);
  const bd = Number(snv.rational[1]);

  const aRat = asRational(aTerm)!;
  const aVal = Number(aRat[0]) / Number(aRat[1]);
  if (!(aVal > 0)) return undefined; // principal root: a + b√c with a > 0

  // D = a² − b²c must be a non-negative perfect square (over the rationals).
  const bSqC = ce.number([bn * bn * c, bd * bd]); // b²·c
  const dExpr = aTerm.mul(aTerm).sub(bSqC);
  const dVal = dExpr.re;
  if (dVal === null || dVal < 0) return undefined;
  const qExpr = dExpr.sqrt();
  if (!asRational(qExpr)) return undefined; // D not a perfect square

  // x = (a + q)/2, y = (a − q)/2 (rationals, x ≥ y ≥ 0).
  const half = ce.number([1, 2]);
  const x = aTerm.add(qExpr).mul(half);
  const y = aTerm.sub(qExpr).mul(half);
  const xN = x.re;
  const yN = y.re;
  if (xN === null || yN === null || xN < 0 || yN < 0) return undefined;

  // Build the result with ce.function so √x + √y stays symbolic (the `.add`
  // method would fold √2 + 1 to a numeric approximation).
  const sign = bn * bd < 0 ? -1 : 1;
  const sqrtX = ce.function('Sqrt', [x]);
  const sqrtY = ce.function('Sqrt', [y]);
  const result = ce.function('Add', [
    sqrtX,
    sign < 0 ? ce.function('Negate', [sqrtY]) : sqrtY,
  ]);

  // Safety gate (pure machine floats, no bignum): the denested form must be
  // the positive principal root of the radicand.
  const argN = aVal + (bn / bd) * Math.sqrt(c);
  const resN = Math.sqrt(xN) + sign * Math.sqrt(yN);
  if (!(resN >= 0)) return undefined;
  if (Math.abs(resN * resN - argN) > 1e-9 * (1 + Math.abs(argN)))
    return undefined;

  return result;
}

/**
 * Denest a three-surd nested radical
 *   √(a + 2√p + 2√q + 2√r) → √x + √y + √z
 * where the radicand is the expansion of (√x + √y + √z)² =
 *   x + y + z + 2√(xy) + 2√(xz) + 2√(yz).
 *
 * From the three cross terms 2√p, 2√q, 2√r (each with coefficient exactly 2),
 * the pairwise products are {xy, xz, yz} = {p, q, r}. Then xyz = √(pqr), and
 * the unknowns are x = xyz/(yz), etc. — i.e. {xyz/p, xyz/q, xyz/r}. Accept only
 * when pqr is a perfect square, each unknown is a positive rational, and their
 * sum equals the rational part a. Verified numerically.
 *
 * Example: √(10 + 2√6 + 2√10 + 2√15) → √2 + √3 + √5.
 */
function denestSqrt3(arg: Expression): Expression | undefined {
  if (!isFunction(arg, 'Add') || arg.nops !== 4) return undefined;
  const ce = arg.engine;

  // Partition the 4 terms into one rational `a` and three surds `2√p`.
  let aTerm: Expression | undefined;
  const radicals: number[] = [];
  for (const t of arg.ops!) {
    if (!isNumber(t)) return undefined;
    const nv = t.numericValue;
    if (!(nv instanceof ExactNumericValue) || nv.isComplex) return undefined;
    if (nv.radical <= 1) {
      if (aTerm) return undefined; // more than one rational term
      aTerm = t;
    } else {
      // Cross term must be exactly 2√p.
      if (Number(nv.rational[0]) !== 2 || Number(nv.rational[1]) !== 1)
        return undefined;
      radicals.push(nv.radical);
    }
  }
  if (!aTerm || radicals.length !== 3) return undefined;

  const aVal = aTerm.re;
  if (aVal === null || !(aVal > 0)) return undefined;

  const [p, q, r] = radicals;
  const prod = p * q * r;
  const xyz = Math.sqrt(prod);
  if (!Number.isInteger(xyz)) return undefined; // pqr not a perfect square

  // x,y,z = xyz/p, xyz/q, xyz/r (exact rationals). Their pairwise products
  // reproduce {p,q,r} automatically.
  const xs = radicals.map((v) => ce.number([xyz, v]));
  const sumXs = xs.reduce((s, x) => s + (x.re ?? NaN), 0);
  if (!Number.isFinite(sumXs)) return undefined;
  if (Math.abs(sumXs - aVal) > 1e-9 * (1 + aVal)) return undefined;

  const result = ce.function(
    'Add',
    xs.map((x) => ce.function('Sqrt', [x]))
  );

  // Numeric safety gate: result must be the positive principal root.
  const argN = aVal + 2 * (Math.sqrt(p) + Math.sqrt(q) + Math.sqrt(r));
  const resN = numericValueOf(result);
  if (resN === undefined || !(resN >= 0)) return undefined;
  if (Math.abs(resN * resN - argN) > 1e-9 * (1 + Math.abs(argN)))
    return undefined;

  return result;
}

/**
 * Denest a real cube root `∛(a + b√c) = u + v√c` when `a,b,c,u,v` are
 * integers. Taking the quadratic conjugate gives
 * `(a²-b²c) = (u²-v²c)³`; writing `d = ∛(a²-b²c)` then yields
 * `4u³-3du=a` and `v²=(u²-d)/c`. These integer identities provide a small,
 * exact decision procedure with no branch ambiguity (the real cube root is
 * single-valued).
 */
function denestCubeRoot(arg: Expression): Expression | undefined {
  if (!isFunction(arg, 'Add') || arg.nops !== 2) return undefined;
  const ce = arg.engine;
  const [t0, t1] = arg.ops;
  if (!isNumber(t0) || !isNumber(t1)) return undefined;

  const r0 = asRational(t0);
  const r1 = asRational(t1);
  const aTerm = r0 && !r1 ? t0 : r1 && !r0 ? t1 : undefined;
  const surd = aTerm === t0 ? t1 : aTerm === t1 ? t0 : undefined;
  if (!aTerm || !surd) return undefined;

  const aRat = asRational(aTerm);
  const snv = surd.numericValue;
  if (
    !aRat ||
    aRat[1] !== 1 ||
    !(snv instanceof ExactNumericValue) ||
    snv.isComplex ||
    snv.rational[1] !== 1 ||
    !Number.isInteger(snv.radical) ||
    snv.radical <= 1
  )
    return undefined;

  const a = Number(aRat[0]);
  const b = Number(snv.rational[0]);
  const c = snv.radical;
  if (![a, b, c].every(Number.isSafeInteger)) return undefined;

  const norm = a * a - b * b * c;
  if (!Number.isSafeInteger(norm)) return undefined;
  const d = Math.round(Math.cbrt(norm));
  if (BigInt(d) ** 3n !== BigInt(norm)) return undefined;

  // |u| is small relative to the cube root's magnitude. The conservative
  // bound keeps this exact search bounded for machine-safe inputs.
  const bound = Math.min(
    100_000,
    Math.ceil(Math.cbrt(Math.abs(a) + Math.abs(b) * Math.sqrt(c))) + 2
  );
  for (let u = -bound; u <= bound; u++) {
    if (4 * u * u * u - 3 * d * u !== a) continue;
    const vSquaredNumerator = u * u - d;
    if (vSquaredNumerator < 0 || vSquaredNumerator % c !== 0) continue;
    const vAbs = Math.round(Math.sqrt(vSquaredNumerator / c));
    if (vAbs * vAbs * c !== vSquaredNumerator) continue;
    for (const v of vAbs === 0 ? [0] : [vAbs, -vAbs]) {
      if (v * (3 * u * u + v * v * c) !== b) continue;
      return ce.function('Add', [
        ce.number(u),
        ce.function('Multiply', [
          ce.number(v),
          ce.function('Sqrt', [ce.number(c)]),
        ]),
      ]);
    }
  }
  return undefined;
}

/**
 * A term of a radical denominator is "rationalizable" when it is an exact real
 * value whose square is rational — i.e. a rational `a`, or a single surd `r√c`
 * (r rational, c a positive integer). Such a term squares to a rational, so a
 * two-term sum of them has a rational conjugate product.
 */
function squaresToRational(t: Expression): boolean {
  if (!isNumber(t)) return false;
  if (asRational(t)) return true;
  const nv = t.numericValue;
  return nv instanceof ExactNumericValue && !nv.isComplex;
}

/** A genuine surd `r√c` with c > 1 (as opposed to a pure rational). */
function isSurd(t: Expression): boolean {
  if (!isNumber(t)) return false;
  const nv = t.numericValue;
  return nv instanceof ExactNumericValue && !nv.isComplex && nv.radical > 1;
}

/**
 * If `t` is a square root — the `Sqrt` node itself, or a numeric literal
 * folded to the exact surd `r·√a` with rational coefficient r > 0 — return
 * the radicand: `a` for the node, `r²·a` for the surd (since r√a = √(r²a)
 * when r > 0). Simplify may fold `Sqrt(literal)` into that numeric form
 * before the nested-root rules run, so they must recognize both shapes.
 */
function sqrtRadicand(t: Expression): Expression | null {
  if (isFunction(t, 'Sqrt') && t.op1) return t.op1;
  if (isNumber(t)) {
    const nv = t.numericValue;
    if (nv instanceof ExactNumericValue && !nv.isComplex && nv.radical > 1) {
      // By invariant rational is a pair of integers (possibly unreduced).
      const p = BigInt(nv.rational[0]);
      const q = BigInt(nv.rational[1]);
      if (p > 0 === q > 0) {
        const num = p * p * BigInt(nv.radical);
        const den = q * q;
        return den === 1n ? t.engine.number(num) : t.engine.number([num, den]);
      }
    }
  }
  return null;
}

/**
 * The number of minus signs in an expression: one per `Negate` node and one
 * per negative number literal, summed over the operands.
 */
function minusSigns(e: Expression): number {
  if (isNumber(e)) return e.isNegative === true ? 1 : 0;
  if (isFunction(e, 'Negate')) return 1 + minusSigns(e.op1);
  let n = 0;
  for (const op of isFunction(e) ? e.ops : []) n += minusSigns(op);
  return n;
}

/**
 * Rationalize a quotient with a two-term radical denominator:
 *   num / (p + q)  →  num·(p − q) / (p² − q²)
 *
 * Fires when the denominator is a two-term `Add` whose terms each square to a
 * rational (a rational, or a single surd `r√c`), and at least one term is a
 * genuine surd — covering `a + b√c` and `b√c + d√e` forms (either term may be
 * the surd). The conjugate `p − q` makes the denominator rational (p² − q²);
 * the numerator is expanded pairwise and folded to rational + radical terms.
 *
 * Examples: (√3+√2)/(√3−√2) → 5 + 2√6, 1/(1+√2) → √2 − 1,
 *           1/(√5−√3) → (√5+√3)/2. Declines cube roots (Root(2,3) is not an
 *           exact real numeric value here) and 3-term denominators.
 */
function rationalizeRadicalDenominator(x: Expression): Expression | undefined {
  if (!isFunction(x)) return undefined;
  const ce = x.engine;
  const num = x.op1;
  const denom = x.op2;
  if (!num || !denom) return undefined;
  if (!isFunction(denom, 'Add') || denom.nops !== 2) return undefined;

  const [p, q] = denom.ops!;
  if (!squaresToRational(p) || !squaresToRational(q)) return undefined;
  // Require at least one genuine surd; a purely rational denominator would
  // already have been folded by canonicalization.
  if (!isSurd(p) && !isSurd(q)) return undefined;

  // newDenom = p² − q² (a nonzero rational). Fold via ce.function('Add', …) so
  // exact squares combine rather than collapsing to a float.
  const newDenom = ce.function('Add', [p.mul(p), q.mul(q).neg()]);
  if (!isNumber(newDenom) || asRational(newDenom) === null) return undefined;
  if (newDenom.isSame(0)) return undefined;

  // conjugate = p − q
  const conjugate = ce.function('Add', [p, q.neg()]);
  const conjTerms = isFunction(conjugate, 'Add') ? conjugate.ops! : [conjugate];
  const numTerms = isFunction(num, 'Add') ? num.ops! : [num];

  // Expand num · conjugate pairwise. Each pair of exact reals multiplies to a
  // single exact number (e.g. √3·√2 → √6); ce.function('Add', …) then folds
  // like radicals (3 + √6 + √6 + 2 → 5 + 2√6).
  const products: Expression[] = [];
  for (const a of numTerms) for (const b of conjTerms) products.push(a.mul(b));
  const newNum = ce.function('Add', products);

  const result = ce.function('Divide', [newNum, newDenom]);

  // Numeric safety gate: the rationalized form must match the original.
  //
  // Deliberately NOT `numericValueOf()`: the numerator may be symbolic, and
  // this gate's whole job is to numerically probe an expression that carries
  // free variables. `.N()` folds such a probe (partial numericization floats
  // the exponents, so `(⁴√b/⁴√a)² − √b/√a` reaches the literal `0`), which the
  // `.unknowns` gate would discard. See the caveat on `numberLiteralOf`.
  const xN = x.N().re;
  const rN = result.N().re;
  if (Number.isFinite(xN) && Number.isFinite(rN)) {
    if (Math.abs(xN - rN) > 1e-9 * (1 + Math.abs(xN))) return undefined;
  }

  return result;
}

/** An exact rational `[numerator, denominator]`, reduced, denominator > 0. */
type BigQ = [bigint, bigint];

function bigGcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

function q(n: bigint, d: bigint = 1n): BigQ {
  if (d < 0n) [n, d] = [-n, -d];
  const g = bigGcd(n, d);
  return g > 1n ? [n / g, d / g] : [n, d];
}
const qAdd = (x: BigQ, y: BigQ) => q(x[0] * y[1] + y[0] * x[1], x[1] * y[1]);
const qMul = (x: BigQ, y: BigQ) => q(x[0] * y[0], x[1] * y[1]);
const qNeg = (x: BigQ): BigQ => [-x[0], x[1]];

/**
 * An element `a + b√c` of a quadratic field, with `a`, `b` rational and `c`
 * a square-free integer greater than 1, or `c = 1` when `b = 0` (a rational
 * that fixes no field yet).
 */
type Quadratic = { a: BigQ; b: BigQ; c: bigint };

/** The common field of `x` and `y`, or `undefined` for two different fields. */
function commonField(x: Quadratic, y: Quadratic): bigint | undefined {
  if (x.c === 1n) return y.c;
  if (y.c === 1n || y.c === x.c) return x.c;
  return undefined;
}

function quadMul(x: Quadratic, y: Quadratic): Quadratic | undefined {
  const c = commonField(x, y);
  if (c === undefined) return undefined;
  return {
    a: qAdd(qMul(x.a, y.a), qMul(qMul(x.b, y.b), [c, 1n])),
    b: qAdd(qMul(x.a, y.b), qMul(x.b, y.a)),
    c,
  };
}

function quadAdd(x: Quadratic, y: Quadratic): Quadratic | undefined {
  const c = commonField(x, y);
  if (c === undefined) return undefined;
  return { a: qAdd(x.a, y.a), b: qAdd(x.b, y.b), c };
}

/** `1/(a + b√c) = (a − b√c)/(a² − b²c)`, or `undefined` for 0. */
function quadInv(x: Quadratic): Quadratic | undefined {
  const norm = qAdd(qMul(x.a, x.a), qNeg(qMul(qMul(x.b, x.b), [x.c, 1n])));
  if (norm[0] === 0n) return undefined;
  const inv: BigQ = [norm[1], norm[0]];
  return {
    a: qMul(x.a, q(inv[0], inv[1])),
    b: qMul(qNeg(x.b), q(inv[0], inv[1])),
    c: x.c,
  };
}

/**
 * `e` as an element `a + b√c` of a quadratic field: an exact rational, an
 * exact surd `r√c`, or a sum, product, quotient or small integer power of those,
 * all in the same field `Q(√c)`. Returns `undefined` for anything else.
 */
function asQuadratic(e: Expression, depth = 0): Quadratic | undefined {
  if (depth > 8) return undefined;
  if (isNumber(e)) {
    // A float that holds an integer (`2.0`) is not exact: it must not become
    // the exact rational 2.
    if (!e.isExact) return undefined;
    const nv = e.numericValue;
    if (nv instanceof ExactNumericValue && !nv.isComplex) {
      const r = q(BigInt(nv.rational[0]), BigInt(nv.rational[1]));
      return nv.radical > 1
        ? { a: [0n, 1n], b: r, c: BigInt(nv.radical) }
        : { a: r, b: [0n, 1n], c: 1n };
    }
    const r = asRational(e);
    return r === undefined
      ? undefined
      : { a: q(BigInt(r[0]), BigInt(r[1])), b: [0n, 1n], c: 1n };
  }
  if (!isFunction(e)) return undefined;
  const ops = e.ops.map((op) => asQuadratic(op, depth + 1));
  if (ops.some((op) => op === undefined)) return undefined;
  const [x, y] = ops as Quadratic[];
  switch (e.operator) {
    case 'Negate':
      return { a: qNeg(x.a), b: qNeg(x.b), c: x.c };
    case 'Add':
      return (ops as Quadratic[]).reduce<Quadratic | undefined>(
        (acc, op) => (acc ? quadAdd(acc, op) : undefined),
        { a: [0n, 1n], b: [0n, 1n], c: 1n }
      );
    case 'Multiply':
      return (ops as Quadratic[]).reduce<Quadratic | undefined>(
        (acc, op) => (acc ? quadMul(acc, op) : undefined),
        { a: [1n, 1n], b: [0n, 1n], c: 1n }
      );
    case 'Divide': {
      const inv = quadInv(y);
      return inv ? quadMul(x, inv) : undefined;
    }
    case 'Power': {
      // A small integer power only: `(a + b√c)^n` for |n| ≤ 8. A higher
      // power gives large coefficients that cancel when the result is
      // evaluated numerically (`(1 + √2)^10` is `3363 + 2378√2`).
      if (y.c !== 1n || y.b[0] !== 0n || y.a[1] !== 1n) return undefined;
      const n = y.a[0];
      if (n < -8n || n > 8n) return undefined;
      const base = n < 0n ? quadInv(x) : x;
      if (!base) return undefined;
      let acc: Quadratic | undefined = { a: [1n, 1n], b: [0n, 1n], c: 1n };
      for (let i = 0n; i < (n < 0n ? -n : n); i++)
        acc = acc ? quadMul(acc, base) : undefined;
      return acc;
    }
  }
  return undefined;
}

/** The factors of a product (`Negate` contributes the factor `−1`). */
function productFactors(e: Expression): Expression[] {
  if (isFunction(e, 'Negate'))
    return [e.engine.NegativeOne, ...productFactors(e.op1)];
  if (isFunction(e, 'Multiply')) return e.ops.flatMap(productFactors);
  return [e];
}

/**
 * Rationalize a quotient whose denominator is in a quadratic field, by
 * computing in `Q(√c)`: `1/(a + b√c) = (a − b√c)/(a² − b²c)`. The factors of
 * the numerator and of the denominator that are in the field (rationals,
 * surds `r√c`, and their sums, products and small integer powers) are
 * combined into one element `A + B√c`; the other factors (`π`, a symbol) are
 * kept. For example
 *   −π(12 − 7√3)/(3 − 2√3)²  →  (√3/3)·π,
 *   (12 − 7√3)/(3(7 − 4√3))  →  √3/3.
 *
 * `rationalizeRadicalDenominator()` handles a two-term denominator of two
 * different surds (`√3 − √2`), which is not in one quadratic field; this
 * function handles a denominator that is a power or a product of field
 * elements, and a numerator that is a product with other factors.
 *
 * Returns `undefined` when the denominator has no factor with a radical in
 * the field, or when the numerical check of the field element fails. A
 * factor in another field (`√2` next to `√3`) is kept as it is.
 */
function rationalizeQuadraticQuotient(x: Expression): Expression | undefined {
  if (!isFunction(x, 'Divide')) return undefined;
  const ce = x.engine;
  let value: Quadratic = { a: [1n, 1n], b: [0n, 1n], c: 1n };
  let denominatorHasRadical = false;
  const numFactors: Expression[] = [];
  const denFactors: Expression[] = [];
  // The factors combined into `value`, for the numeric check below.
  const fieldNum: Expression[] = [];
  const fieldDen: Expression[] = [];
  for (const [factors, inDenominator] of [
    [productFactors(x.op1), false],
    [productFactors(x.op2), true],
  ] as const) {
    for (const f of factors) {
      const field = asQuadratic(f);
      const factor = field && inDenominator ? quadInv(field) : field;
      const next = factor ? quadMul(value, factor) : undefined;
      if (next) {
        value = next;
        (inDenominator ? fieldDen : fieldNum).push(f);
        if (inDenominator && field!.b[0] !== 0n) denominatorHasRadical = true;
      } else (inDenominator ? denFactors : numFactors).push(f);
    }
  }
  if (!denominatorHasRadical) return undefined;

  const rational = (r: BigQ) =>
    r[1] === 1n ? ce.number(r[0]) : ce.number([r[0], r[1]]);
  const element = ce.function('Add', [
    rational(value.a),
    ce.function('Multiply', [
      rational(value.b),
      ce.function('Sqrt', [ce.number(value.c)]),
    ]),
  ]);
  const numerator =
    numFactors.length === 0
      ? element
      : ce.function('Multiply', [element, ...numFactors]);
  const result =
    denFactors.length === 0
      ? numerator
      : ce.function('Divide', [
          numerator,
          denFactors.length === 1
            ? denFactors[0]
            : ce.function('Multiply', denFactors),
        ]);

  // Numeric safety check of the field element alone, real and imaginary
  // parts: the other factors can hold a symbol, which has no numeric value.
  const product = (fs: Expression[]) =>
    fs.length === 0
      ? ce.One
      : fs.length === 1
        ? fs[0]
        : ce.function('Multiply', fs);
  const expected = ce
    .function('Divide', [product(fieldNum), product(fieldDen)])
    .N();
  const actual = element.N();
  if (!isNumber(expected) || !isNumber(actual)) return undefined;
  const d = Math.hypot(expected.re - actual.re, expected.im - actual.im);
  if (!(d <= 1e-9 * (1 + Math.hypot(expected.re, expected.im))))
    return undefined;
  return result;
}

/**
 * Return `true` if the same-base powers `factors` (each one `base^e` for an
 * exponent `e` in `exponents`, or the bare `base` for `e = 1`) can be
 * combined into one power: `x^a · x^b -> x^{a+b}` for a product,
 * `x^a / x^b -> x^{a-b}` for a quotient.
 *
 * The base is not required to be non-zero. For a symbol `x`, the engine reads
 * `x/x` as `1` (a generic symbol is treated as non-zero), so `x^a · x^{-a}`
 * is `1` and `x^a / x^b` is `x^{a-b}` for an unconstrained `x`.
 *
 * A base that is the number 0, or a constant whose value may be zero (see
 * `isConstantThatMayBeZero()`), is not a free symbol: its power with an
 * exponent that is not positive has no finite value, and the combined power
 * can have one. `0^x / 0^y` is `0/0` at `x = 2, y = 1`, but `0^{x-y}` is `0`.
 * Such a base is combined only in a product where every exponent is
 * positive: `0^a · 0^b` and `0^{a+b}` are both `0`. A quotient of such
 * powers is never combined.
 *
 * The base must not be provably non-finite (`isFinite === false`, for example
 * a symbol declared `signed_infinity`). At `u = +∞` and `a = 1`, the product
 * `u^a · u^{-a}` is `∞ · 0`, which is indeterminate, not `1`. A base whose
 * finiteness is not known (`isFinite === undefined`) is accepted, so that an
 * ordinary symbol still combines.
 *
 * The combination is refused when a factor, its base or one of its exponents
 * is collection-shaped (a matrix, a list, a tensor). `Multiply` of two
 * matrices is the matrix product, but `Exp` of a matrix and `Power` of a
 * matrix with a non-integer exponent are element-wise. So
 * `Exp(A)·Exp(B) ≠ Exp(A+B)`, `√A·√A ≠ A` and `A^a·A^b ≠ A^{a+b}` for
 * matrices. The one exception is a product where every exponent is a
 * positive integer literal: `A·A` is `A^2`, because a positive integer power
 * of a matrix is the matrix power, and the powers of one matrix commute.
 * A quotient of collections is never combined.
 *
 * Lists are refused too, only to be cautious. For a 1-D list, `Multiply` is
 * element-wise and the combination would be correct, but a value typed
 * `list` can hold a matrix, and the product of two matrices is the matrix
 * product.
 *
 * This function tests one group of same-base factors. It does not know the
 * position of the factors in a product. The caller must combine
 * collection-shaped factors only when no other non-scalar factor is between
 * them: `A·B·A` is not `A^2·B` for matrices.
 *
 * An operand whose type is `unknown` (an undeclared function call `f(x)`) is
 * not collection-shaped, and is treated as a scalar.
 *
 * Rational exponents are not tested here. The caller tests them with
 * `canAddExponents()`: `x^{1/2}·x^{2/3}` is not `x^{7/6}` for a negative `x`.
 *
 * The combination also assumes that the exponents commute (ab = ba). That is
 * true for every scalar exponent. If an operator that gives a non-commuting
 * scalar-typed exponent is added (quaternions), this check must also require
 * real or complex exponents.
 */
export function canCombineSameBase(
  base: Expression,
  exponents: Expression[],
  factors: Expression[],
  kind: 'product' | 'quotient'
): boolean {
  if (base.isFinite === false) return false;
  if (
    isConstantThatMayBeZero(base) &&
    (kind === 'quotient' || !exponents.every((e) => e.isPositive === true))
  )
    return false;
  // A base that draws (`Random()`) is a different value at each occurrence:
  // `Random()^2·Random()` is not `Random()^3`, and `Random()/Random()` is
  // not `1`.
  if (!isMergeable(base)) return false;
  if (exponents.some(isListValued)) return false;
  // A base whose type admits a matrix (`any`, `tensor<number>`) is treated
  // as a collection: `p·p^-1` is the identity matrix, not the number 1.
  if (
    !isListValued(base) &&
    !typeMayHoldMatrix(base) &&
    !factors.some(isListValued)
  )
    return true;
  if (kind === 'quotient') return false;
  return exponents.every(
    (e) => isNumber(e) && e.isInteger === true && e.isPositive === true
  );
}

/**
 * Power simplification rules consolidated from simplify-rules.ts.
 * Handles ~25 patterns for simplifying Power expressions.
 *
 * Categories:
 * - Basic power rules: x^0, x^1, 0^x, 1^x
 * - Power combination: x^n * x^m -> x^{n+m}
 * - Nested powers: (x^n)^m -> x^{n*m}
 * - Root simplifications: sqrt(x^2) -> |x|
 * - Negative exponent in denominator
 *
 * IMPORTANT: Do not call .simplify() on results to avoid infinite recursion.
 */

export function simplifyPower(x: Expression): RuleStep | undefined {
  const op = x.operator;
  const ce = x.engine;

  // Handle Root operator
  if (op === 'Root' && isFunction(x)) {
    const arg = x.op1;
    const rootIndex = x.op2;

    if (!arg || !rootIndex) return undefined;

    if (rootIndex.isSame(3)) {
      const denested = denestCubeRoot(arg);
      if (denested)
        return {
          value: denested,
          because: 'denest ∛(a+b√c) -> u+v√c',
        };
    }

    // An index of 0 has no value: `Root(x, 0)` is `x^(1/0) = x^~oo`, which
    // the evaluate route answers with a violated-precondition Error. This
    // rule declines — the evaluate route owns the error (it used to
    // rewrite to NaN).
    if (rootIndex.isSame(0)) return undefined;

    // Let exact numeric root evaluation expose perfect-power structure during
    // simplify as well as evaluate (`Root(4,3) -> 2^(2/3)`). An INFINITE
    // literal operand takes the same delegation: `Root(x, n)` is
    // `Power(x, 1/n)` at every point (ruled 2026-09-01), and the evaluate
    // route folds those exact values (`Root(2, ±∞) = 1`, `Root(0, +∞) =
    // NaN`, `Root(+∞, +∞) = NaN`, `Root(~oo, 3) = ~oo`) — the
    // hand-written arms this rule used to keep for them had drifted.
    if (
      isNumber(arg) &&
      (rootIndex.isInteger === true ||
        (isNumber(rootIndex) &&
          (arg.isFinite === false || rootIndex.isFinite === false)))
    ) {
      const evaluated = x.evaluate();
      if (!evaluated.isSame(x))
        return {
          value: evaluated,
          because: 'normalize exact numeric root',
          purpose: 'transform',
        };
    }

    // Edge case: root(0, n) — a positive index gives 0; a negative one is
    // the pole `0^(−1/n) = ~oo` (the evaluate route's value; this arm
    // used to say NaN); an index of unknown sign declines.
    if (arg.isSame(0)) {
      if (rootIndex.isPositive === true) {
        return { value: ce.Zero, because: 'root(0, n) -> 0 when n > 0' };
      }
      if (rootIndex.isNegative === true) {
        return {
          value: ce.ComplexInfinity,
          because: 'root(0, n) -> ~oo when n < 0',
        };
      }
      return undefined;
    }

    // Edge case: root(1, n) = 1 for all nonzero n
    if (arg.isSame(1)) {
      return { value: ce.One, because: 'root(1, n) -> 1' };
    }

    // Edge case: root(+inf, n) -> +inf when n > 0
    if (arg.isInfinity === true && arg.isPositive === true) {
      if (rootIndex.isPositive === true) {
        return {
          value: ce.PositiveInfinity,
          because: 'root(+inf, n) -> +inf when n > 0',
        };
      }
      if (rootIndex.isNegative === true) {
        return { value: ce.Zero, because: 'root(+inf, n) -> 0 when n < 0' };
      }
    }

    // Sign extraction for odd roots: root(-a, n) -> -root(a, n) when n is odd.
    // Only when the negation removes at least as many minus signs as it adds
    // (`root(-sin 4, 3)` extracts, `root(sin 4, 3)` has no sign to extract):
    // otherwise arithmetic pulls the Negate back out and the rules loop.
    // A sum is exempt: its `Negate` terms stay inside it, and extracting lets
    // roots of opposite sums cancel.
    if (
      rootIndex.isOdd === true &&
      arg.isNegative === true &&
      (isFunction(arg, 'Add') || minusSigns(arg.neg()) <= minusSigns(arg))
    ) {
      // Cost-gate exempt (mathematically preferred normalization): the
      // `purpose: 'transform'` tag replaces the former `root(-` label match in
      // simplify.ts.
      return {
        value: ce._fn('Root', [arg.neg(), rootIndex]).neg(),
        because: 'root(-a, n) -> -root(a, n) when n odd',
        purpose: 'transform',
      };
    }

    // root(sqrt(x), n) -> x^{1/(2n)} (nth root of square root)
    const sqrtArg = sqrtRadicand(arg);
    if (sqrtArg) {
      return {
        value: sqrtArg.pow(ce.One.div(ce.number(2).mul(rootIndex))),
        because: 'root(sqrt(x), n) -> x^{1/(2n)}',
      };
    }

    // root(root(x, m), n) -> x^{1/(m*n)} (nested roots)
    if (isFunction(arg, 'Root') && arg.op1 && arg.op2) {
      const innerBase = arg.op1;
      const innerRootIndex = arg.op2;
      // root(root(x, m), n) = x^{1/(m*n)}, but not for a base that can be
      // negative, an odd m and an even n
      if (canNestRoots(innerBase, innerRootIndex, rootIndex))
        return {
          value: innerBase.pow(ce.One.div(innerRootIndex.mul(rootIndex))),
          because: 'root(root(x, m), n) -> x^{1/(m*n)}',
        };
    }

    // Root(x^n, n) -> |x| or x depending on n
    if (isFunction(arg, 'Power')) {
      const base = arg.op1;
      const exp = arg.op2;

      if (base && exp?.isSame(rootIndex)) {
        // Even root of a real: return |x|
        if (rootIndex.isEven === true && isEligibleRealRewrite(base)) {
          return {
            value: ce._fn('Abs', [base]),
            because: 'root(x^n, n) -> |x| when n even',
          };
        }
        // Odd root of a real or x >= 0: return x. An odd root of a
        // declared-complex base is the principal value: `∛(z³)` is not `z`
        // at z = -1 + i.
        if (
          (rootIndex.isOdd === true && isEligibleRealRewrite(base)) ||
          base.isNonNegative === true
        ) {
          return { value: base, because: 'root(x^n, n) -> x when n odd' };
        }
      }

      // Generalized root simplification: root(x^m, n) -> x^{m/n} or |x|^{m/n}
      // Examples: root(x^6, 4) -> |x|^{3/2}, root(x^6, 3) -> x^2, root(x^8, 4) -> x^2
      if (base && exp) {
        // Get the resulting exponent m/n
        const resultExp = exp.div(rootIndex);

        // For even root index, we need |x|^{m/n}.
        //
        // The `|·|` form is valid only on the reals: `⁴√(z²) = √|z|` fails for
        // a complex base — at z = i it gives 1 where the principal value is
        // e^{iπ/4} ≈ 0.707 + 0.707i. Bail on a declared-complex / provably
        // non-real base, matching the sibling `√(x²) → |x|` rewrites (SYM
        // P0-4 / D4). Until this guard was added the rewrite was unsound for a
        // complex base and only the cost gate — which rejected `√|z|` as more
        // expensive than `⁴√(z²)` — kept it from firing.
        if (rootIndex.isEven === true && isEligibleRealRewrite(base)) {
          // Only simplify if m/n is simpler than root form
          // (i.e., m/n is a rational with smaller denominator than n, or an integer)
          if (resultExp.isInteger === true) {
            // root(x^m, n) -> |x|^k when m/n = k is integer (x^k when
            // x >= 0 or k is even)
            return {
              value: absPower(base, resultExp),
              because: 'root(x^m, n) -> |x|^{m/n} when m/n is integer',
              // Cost-gate exempt, with the rest of the `|·|`-extraction
              // family: introducing an `Abs` always grows the expression
              // (`⁴√(x²)` is 8, `√|x|` is 11), so this is kept because it is
              // the reduced real-domain form, not because it is smaller.
              purpose: 'transform',
            };
          }
          // For non-integer m/n, still simplify to |x|^{m/n} form
          // This is simpler than root(x^m, n)
          const rat = asRational(resultExp);
          if (rat) {
            const [, denom] = rat;
            const rootN = asRational(rootIndex);
            // Only simplify if the new denominator is smaller
            if (rootN && Number(denom) < Number(rootN[0])) {
              return {
                value: ce._fn('Abs', [base]).pow(resultExp),
                because: 'root(x^m, n) -> |x|^{m/n}',
                purpose: 'transform',
              };
            }
          }
        }

        // For odd root index: root(x^m, n) -> x^{m/n}
        // Odd roots are single-valued for all real numbers, so this is valid
        // for a real base, not for a declared-complex one
        if (
          rootIndex.isOdd === true &&
          exp.isInteger === true &&
          isEligibleRealRewrite(base)
        ) {
          return {
            value: base.pow(resultExp),
            because: 'root(x^m, n) -> x^{m/n} when n is odd',
          };
        }

        // If x is non-negative, we can always simplify
        if (base.isNonNegative === true) {
          if (resultExp.isInteger === true) {
            return {
              value: base.pow(resultExp),
              because: 'root(x^m, n) -> x^{m/n} when x >= 0',
            };
          }
        }
      }
    }

    // Root of Multiply: root(a*b*..., n) -> root(a,n) * root(b,n) * ...
    // Distribute root over product when some factors have perfect nth roots
    if (isFunction(arg, 'Multiply') && arg.ops.length >= 2) {
      const n = rootIndex.re;
      if (n !== undefined && Number.isInteger(n) && n >= 2) {
        const insideRoot: Expression[] = [];
        const outsideRoot: Expression[] = [];
        // When a factor can be non-real, only a factor that is not negative
        // is taken out: for x = -1, ∛(i·x³) is not x·∛i.
        const allReal = !arg.ops.some((f) => mayBeNonReal(f));

        for (const factor of arg.ops) {
          if (!allReal && !staticallyTrue(factor, (f) => f.isNonNegative)) {
            insideRoot.push(factor);
            continue;
          }
          // Try to simplify root(factor, n) individually
          const rootOfFactor = ce._fn('Root', [factor, rootIndex]);
          const simplified = simplifyPower(rootOfFactor);
          if (simplified && !simplified.value.isSame(rootOfFactor)) {
            outsideRoot.push(simplified.value);
          } else {
            // Check if factor is a numeric perfect nth power
            const numVal = factor.re;
            if (numVal !== undefined && numVal > 0) {
              const nthRoot = Math.round(Math.pow(numVal, 1 / n));
              if (Math.pow(nthRoot, n) === numVal) {
                outsideRoot.push(ce.number(nthRoot));
                continue;
              }
            }
            insideRoot.push(factor);
          }
        }

        if (outsideRoot.length > 0) {
          const outside =
            outsideRoot.length === 1
              ? outsideRoot[0]
              : ce._fn('Multiply', outsideRoot);
          if (insideRoot.length === 0) {
            return {
              value: outside,
              because: 'root(product, n) -> factored',
            };
          }
          const inside =
            insideRoot.length === 1
              ? insideRoot[0]
              : ce._fn('Multiply', insideRoot);
          return {
            value: ce._fn('Multiply', [
              outside,
              ce._fn('Root', [inside, rootIndex]),
            ]),
            because: 'root(product, n) -> factored',
          };
        }
      }
    }
  }

  // Handle Sqrt operator
  if (op === 'Sqrt' && isFunction(x)) {
    const arg = x.op1;
    if (!arg) return undefined;

    // Edge case: sqrt(+inf) -> +inf
    if (arg.isInfinity === true && arg.isPositive === true) {
      return { value: ce.PositiveInfinity, because: 'sqrt(+inf) -> +inf' };
    }

    // Try factoring perfect square trinomials and difference of squares first
    // This enables simplification of sqrt(x^2+2x+1) -> |x+1|
    if (arg.operator === 'Add') {
      // Try perfect square trinomial: a² ± 2ab + b² → (a±b)²
      const perfectSquare = factorPerfectSquare(arg);
      if (perfectSquare !== null) {
        // We have (a±b)², so sqrt((a±b)²) = |a±b| — valid only on the reals
        // (D4); a complex factor bails (fall through).
        const base = isFunction(perfectSquare)
          ? perfectSquare.op1
          : perfectSquare;
        if (isEligibleRealRewrite(base)) {
          return {
            value: ce._fn('Abs', [base]),
            because: 'sqrt(perfect square trinomial) -> |factor|',
          };
        }
      }

      // Try difference of squares: a² - b² → (a-b)(a+b)
      const diffSquares = factorDifferenceOfSquares(arg);
      if (diffSquares !== null) {
        // We have (a-b)(a+b), so sqrt((a-b)(a+b)) = sqrt(a²-b²)
        // This doesn't simplify further directly, but we return the factored form
        // wrapped in sqrt for further simplification
        return {
          value: ce._fn('Sqrt', [diffSquares]),
          because: 'sqrt(a²-b²) -> sqrt((a-b)(a+b))',
        };
      }

      // Denest a nested radical: √(a + b√c) → √x + √y when a²−b²c is a
      // perfect square (e.g. √(3+2√2) → 1+√2).
      const denested = denestSqrt(arg);
      if (denested !== undefined) {
        return { value: denested, because: 'denest √(a+b√c) -> √x+√y' };
      }

      // Denest a three-surd nested radical:
      // √(a + 2√p + 2√q + 2√r) → √x + √y + √z.
      const denested3 = denestSqrt3(arg);
      if (denested3 !== undefined) {
        return {
          value: denested3,
          because: 'denest √(a+2√p+2√q+2√r) -> √x+√y+√z',
        };
      }
    }

    // sqrt(sqrt(x)) -> x^{1/4} (nested square roots)
    const nestedRadicand = sqrtRadicand(arg);
    if (nestedRadicand) {
      // No cost-gate exemption needed. This used to carry
      // `purpose: 'transform'` because the cost function priced a radical
      // LITERAL by its machine-float value, making `√(2√3)` (7) look cheaper
      // than the collapsed `⁴√12` (8). Radical literals are now priced as
      // radicals, so the collapsed form wins on its own merits (11 vs 8) and
      // the tag came off.
      return {
        value: nestedRadicand.pow(ce.number([1, 4])),
        because: 'sqrt(sqrt(x)) -> x^{1/4}',
      };
    }

    // sqrt(root(x, n)) -> x^{1/(2n)} (square root of nth root)
    if (isFunction(arg, 'Root') && arg.op1 && arg.op2) {
      const innerBase = arg.op1;
      const rootIndex = arg.op2;
      // sqrt(root(x, n)) = x^{1/(2n)}, but not for a base that can be negative
      // and an odd n: at -8, sqrt(root(x, 3)) is √2·i
      if (canNestRoots(innerBase, rootIndex, ce.number(2)))
        return {
          value: innerBase.pow(ce.One.div(ce.number(2).mul(rootIndex))),
          because: 'sqrt(root(x, n)) -> x^{1/(2n)}',
        };
    }

    if (isFunction(arg, 'Power')) {
      const base = arg.op1;
      const exp = arg.op2;

      if (base && exp) {
        // sqrt(x^2) -> x when x is non-negative (sound for any base)
        if (exp.isSame(2) && base.isNonNegative === true) {
          return { value: base, because: 'sqrt(x^2) -> x when x >= 0' };
        }

        // The |x|-forms below are valid only on the reals: √(z²) = |z| fails
        // for a complex base (√(i²) = i ≠ 1). Bail on a provably-non-real /
        // declared-complex base (SYM P0-4 / D4); unconstrained bases keep the
        // generic-real convention.
        if (isEligibleRealRewrite(base)) {
          // sqrt(x^2) -> |x| (general case)
          if (exp.isSame(2)) {
            return {
              value: ce._fn('Abs', [base]),
              because: 'sqrt(x^2) -> |x|',
              // Cost-gate exempt, with the whole `|·|`-extraction family
              // below: pulling an `Abs` out from under a radical is a
              // real-domain correctness rewrite (√(x²) is |x|, not x) and it
              // ALWAYS grows the expression, so it can never win on cost. The
              // `Sqrt` cost penalties that used to force it have been removed.
              purpose: 'transform',
            };
          }

          // sqrt(x^{2n}) -> |x|^n for an integer n that is not 0 (x^n when
          // x >= 0 or n is even)
          if (
            exp.isEven === true &&
            (exp.isPositive === true || exp.isNegative === true)
          ) {
            return {
              value: absPower(base, exp.div(2)),
              because: 'sqrt(x^{2n}) -> |x|^n',
              purpose: 'transform',
            };
          }

          // sqrt(x^{2n+1}) -> |x|^n * sqrt(x) for positive integer n
          // e.g., sqrt(x^3) = sqrt(x^2 * x) = |x| * sqrt(x), and
          // sqrt(x^5) = x^2 * sqrt(x) (x^n when x >= 0 or n is even)
          if (
            exp.isOdd === true &&
            exp.isInteger === true &&
            exp.isPositive === true
          ) {
            const n = exp.sub(ce.One).div(2);
            if (n.isPositive === true) {
              return {
                value: absPower(base, n).mul(ce._fn('Sqrt', [base])),
                because: 'sqrt(x^{2n+1}) -> |x|^n * sqrt(x)',
                // Cost-gate exempt: this is a branch-cut correctness rewrite
                // (it is what keeps √(x³) real-valued as |x|√x), not a
                // size optimisation. See branch-cut-guards.test.ts.
                purpose: 'transform',
              };
            }
          }
        }
      }
    }

    // sqrt(a * b * ...) -> factor out perfect squares
    // sqrt(x^2 * y) -> |x| * sqrt(y)
    // sqrt(x^{2n} * y) -> |x|^n * sqrt(y)
    if (isFunction(arg, 'Multiply')) {
      const perfectSquares: Expression[] = [];
      const remaining: Expression[] = [];

      for (const factor of arg.ops) {
        // The |x|-extraction below is valid only on the reals (D4): a complex
        // factor is left inside the radical unchanged.
        if (
          isFunction(factor, 'Power') &&
          factor.op1 &&
          factor.op2 &&
          isEligibleRealRewrite(factor.op1)
        ) {
          const base = factor.op1;
          const exp = factor.op2;
          // x^2 -> |x| outside (x when x >= 0), nothing inside
          if (exp.isSame(2)) {
            perfectSquares.push(absPower(base, ce.One));
          }
          // x^{2n} -> |x|^n outside for an integer n that is not 0 (x^n when
          // x >= 0 or n is even), nothing inside
          else if (
            exp.isEven === true &&
            (exp.isPositive === true || exp.isNegative === true)
          ) {
            perfectSquares.push(absPower(base, exp.div(2)));
          }
          // x^{2n+1} -> |x|^n outside, x inside (for positive even part)
          else if (
            exp.isInteger === true &&
            exp.isPositive === true &&
            exp.isOdd === true
          ) {
            // Split: x^{2n+1} = x^{2n} * x
            // sqrt(x^{2n+1}) = |x|^n * sqrt(x)
            const n = exp.sub(ce.One).div(2);
            if (n.isPositive === true) {
              perfectSquares.push(absPower(base, n));
            }
            remaining.push(base);
          } else {
            remaining.push(factor);
          }
        } else {
          remaining.push(factor);
        }
      }

      // Only simplify if we found at least one perfect square
      if (perfectSquares.length > 0) {
        const outsideSqrt =
          perfectSquares.length === 1
            ? perfectSquares[0]
            : ce._fn('Multiply', perfectSquares);

        if (remaining.length === 0) {
          return {
            value: outsideSqrt,
            because: 'sqrt(a^2 * ...) -> |a| * ...',
            purpose: 'transform',
          };
        }

        const insideSqrt =
          remaining.length === 1 ? remaining[0] : ce._fn('Multiply', remaining);

        return {
          value: outsideSqrt.mul(ce._fn('Sqrt', [insideSqrt])),
          because: 'sqrt(a^2 * b) -> |a| * sqrt(b)',
          purpose: 'transform',
        };
      }
    }
  }

  // Handle Power operator
  if (op === 'Power' && isFunction(x)) {
    const base = x.op1;
    const exp = x.op2;

    if (!base || !exp) return undefined;

    // x^1 -> x. Only for the exact exponent `1`: a float exponent `1.0` is
    // not an identity, and `x^{1.0}` keeps its float.
    if (isNumber(exp) && exp.isExact && exp.isSame(1)) {
      return { value: base, because: 'x^1 -> x' };
    }

    // 0^x -> 0 when x is positive (including symbolic like π)
    // Note: 0^0 = 1 and 0^(-x) = ComplexInfinity are handled elsewhere
    // A float base or exponent (`0.0^x`, `0^{2.5}`) gives the float `0`, as
    // `canonicalPower` does for a number exponent.
    if (base.isSame(0) && exp.isPositive === true) {
      return {
        value: hasFloatOperand([base, exp]) ? asFloat(ce.Zero) : ce.Zero,
        because: '0^x -> 0 when x > 0',
      };
    }

    // (-1)^{p/q} -> -1 when both p and q are odd (real odd root of -1)
    // This handles the literal -1 case (not Negate(1))
    if (base.isSame(-1)) {
      const rat = asRational(exp);
      if (rat) {
        const [num, denom] = rat;
        const numN = Number(num);
        const denomN = Number(denom);
        // Both numerator and denominator odd means real root exists
        if (numN % 2 !== 0 && denomN % 2 !== 0) {
          return {
            value: ce.number(-1),
            because: '(-1)^{p/q} -> -1 when p,q odd',
          };
        }
      }
    }

    // (negative * b * ...)^{p/q} -> -(positive * b * ...)^{p/q} when p,q odd
    // e.g., (-2x)^{3/5} -> -(2x)^{3/5}
    // This handles products like Multiply(-2, x) raised to a rational power
    if (isFunction(base, 'Multiply')) {
      const rat = asRational(exp);
      if (rat) {
        const [num, denom] = rat;
        const numN = Number(num);
        const denomN = Number(denom);
        const numIsOdd = numN % 2 !== 0;
        const denomIsOdd = denomN % 2 !== 0;

        // Only for real factors: for a declared-complex `z`, `(-2z)^{1/3}`
        // is the principal value, not `-(2z)^{1/3}`
        if (numIsOdd && denomIsOdd && !base.ops.some((f) => mayBeNonReal(f))) {
          // Find if there's a negative numeric coefficient
          let negativeIndex = -1;
          for (let i = 0; i < base.ops.length; i++) {
            const factor = base.ops[i];
            if (isNumber(factor) && factor.isNegative === true) {
              negativeIndex = i;
              break;
            }
          }

          if (negativeIndex >= 0) {
            // Factor out the sign: (-a * b)^{p/q} = -(a * b)^{p/q} when p,q odd
            const negFactor = base.ops[negativeIndex];
            const posFactor = negFactor.neg();
            const newFactors = base.ops.map((f, i) =>
              i === negativeIndex ? posFactor : f
            );
            const posBase =
              newFactors.length === 1
                ? newFactors[0]
                : ce._fn('Multiply', newFactors);
            return {
              value: posBase.pow(exp).neg(),
              because: '(-a*b)^{p/q} -> -(a*b)^{p/q} when p,q odd',
            };
          }
        }
      }
    }

    // (a * b * ...)^n -> a^n * b^n * ... when n is an integer
    // Distribute exponent over product
    // Two factors or more that may be matrices do not commute: `(A·B)^2` is
    // not `A^2·B^2`. Only the exponent −1 is distributed, in the reverse
    // order: `(A·B)^-1 = B^-1·A^-1`. Another exponent stays a power.
    const matrixFactors =
      isFunction(base, 'Multiply') && exp.isInteger === true
        ? base.ops.some(mayBeMatrixValued) || mayBeMatrixProduct(base.ops)
          ? base.ops.filter((f) => !isProvablyScalar(f) || readsPossibleList(f))
          : []
        : [];
    if (matrixFactors.length >= 2 && isFunction(base, 'Multiply')) {
      if (exp.isSame(-1) && matrixFactors.every(isSquareMatrixTyped)) {
        const scalars = base.ops.filter((f) => !matrixFactors.includes(f));
        return {
          value: ce._fn('Multiply', [
            ...scalars.map((f) => f.pow(exp)),
            ...matrixFactors.reverse().map((f) => f.pow(exp)),
          ]),
          because: '(A*B)^-1 -> B^-1 * A^-1',
          purpose: 'transform',
        };
      }
    } else if (isFunction(base, 'Multiply') && exp.isInteger === true) {
      const newFactors = base.ops.map((factor) => factor.pow(exp));
      // Cost-gate exempt: distributing the exponent is the preferred form
      // (pinned by the POWER DISTRIBUTION GUARDS tests), but it is not the
      // cheaper one — `a^2·b^2` costs 11 against `(ab)^2` at 10, since each
      // distributed factor now pays for its own base. The `Power` cost used
      // to weight a `Multiply` base specifically so this rewrite would win;
      // that was a price standing in for a preference, so the preference is
      // declared here instead.
      return {
        value: ce._fn('Multiply', newFactors),
        because: '(a*b)^n -> a^n * b^n',
        purpose: 'transform',
      };
    }

    // (-x)^n -> x^n when n is even, (-x)^n -> -x^n when n is odd
    if (isFunction(base, 'Negate')) {
      const innerBase = base.op1;

      // Handle integer exponents
      if (exp.isEven === true) {
        // (-x)^{even} -> x^{even}
        return {
          value: innerBase.pow(exp),
          because: '(-x)^n -> x^n when n is even',
        };
      }
      if (exp.isOdd === true) {
        // (-x)^{odd} -> -(x^{odd})
        return {
          value: innerBase.pow(exp).neg(),
          because: '(-x)^n -> -x^n when n is odd',
        };
      }

      // Handle rational exponents n/m where we can determine parity
      // Rational exponents may be stored as Number with rational numericValue.
      // An odd root is the real root only for a real base: for a
      // declared-complex `z`, `(-z)^{1/3}` is not `-z^{1/3}`.
      const rat = isEligibleRealRewrite(innerBase)
        ? asRational(exp)
        : undefined;
      if (rat) {
        const [num, denom] = rat;
        // Convert to Number for modulo operation (safe for small integers)
        const numN = Number(num);
        const denomN = Number(denom);
        const numIsEven = numN % 2 === 0;
        const numIsOdd = numN % 2 !== 0;
        const denomIsOdd = denomN % 2 !== 0;

        // (-x)^{even/odd} -> x^{even/odd} (e.g., (-x)^{4/3} -> x^{4/3})
        if (numIsEven && denomIsOdd) {
          return {
            value: innerBase.pow(exp),
            because: '(-x)^{n/m} -> x^{n/m} when n is even and m is odd',
          };
        }
        // (-x)^{odd/odd} -> -(x^{odd/odd}) (e.g., (-x)^{3/5} -> -(x^{3/5}))
        if (numIsOdd && denomIsOdd) {
          return {
            value: innerBase.pow(exp).neg(),
            because: '(-x)^{n/m} -> -x^{n/m} when n and m are odd',
          };
        }
        // NOTE: (-x)^{odd/even} is NOT rewritten. An even root of a negative
        // base is complex (e.g. for x > 0, (-x)^{3/4} is complex), whereas
        // x^{3/4} is a real positive — the two are not equal, so collapsing the
        // sign here would change the expression's meaning.
      }
    }

    // (sqrt(x))^n -> x^{n/2}
    const sqrtBase = sqrtRadicand(base);
    if (sqrtBase) {
      // sqrt(x)^n = x^{n/2}
      // Safe when: n is even (result is integer power), or x is non-negative
      if (exp.isEven === true) {
        // sqrt(x)^{2k} = x^k - always valid
        return {
          value: sqrtBase.pow(exp.div(2)),
          because: 'sqrt(x)^n -> x^{n/2} when n is even',
        };
      }
      if (sqrtBase.isNonNegative === true) {
        // sqrt(x)^n = x^{n/2} when x >= 0
        return {
          value: sqrtBase.pow(exp.div(2)),
          because: 'sqrt(x)^n -> x^{n/2} when x >= 0',
        };
      }
    }

    // (root(x, k))^n -> x^{n/k}
    if (isFunction(base, 'Root')) {
      const innerBase = base.op1;
      const rootIndex = base.op2;
      // root(x, k)^n = x^{n/k}
      // Safe when result exponent is integer, or x is non-negative
      const resultExp = exp.div(rootIndex);
      if (resultExp.isInteger === true || innerBase.isNonNegative === true) {
        return {
          value: innerBase.pow(resultExp),
          because: 'root(x, k)^n -> x^{n/k}',
        };
      }
    }

    // (x^n)^m -> x^{n*m} under certain conditions
    if (isFunction(base, 'Power')) {
      const innerBase = base.op1;
      const innerExp = base.op2;

      if (innerBase && innerExp) {
        // (a^n)^m -> a^{n*m} only when mathematically safe:
        // - base is non-negative (no sign info to lose), or
        // - outer exponent m is integer (repeated multiplication is safe).
        // An odd inner exponent n is NOT sufficient: on the principal branch
        // (a^n)^m differs from a^{nm} by a phase factor when a < 0 and m is
        // non-integer (e.g. (x^3)^{1/2} = √(x^3), not x^{3/2}). See the note
        // in canonicalPower (arithmetic-power.ts).
        const baseNonNeg = innerBase.isNonNegative === true;
        const outerIsInteger =
          exp.isInteger === true &&
          canMultiplyExponents(innerBase, branchExponent(innerExp), exp);

        if (baseNonNeg || outerIsInteger) {
          return {
            value: innerBase.pow(innerExp.mul(exp)),
            because: '(x^n)^m -> x^{n*m}',
          };
        }
      }
    }

    // (a/b)^{-n} -> (b/a)^n
    // Not for a quotient that can be a matrix: it is element-wise, and its
    // negative power is the matrix inverse.
    if (
      isFunction(base, 'Divide') &&
      base.op2.isSame(0) === false &&
      !mayBeMatrixValued(base)
    ) {
      const num = base.op1;
      const denom = base.op2;

      if (isFunction(exp, 'Negate')) {
        return {
          value: denom.div(num).pow(exp.op1),
          because: '(a/b)^{-n} -> (b/a)^n',
        };
      }

      // (a/b)^{-1} -> b/a
      if (exp.isSame(-1)) {
        return { value: denom.div(num), because: '(a/b)^{-1} -> b/a' };
      }

      // (a/b)^{negative number} -> (b/a)^{positive number}
      // Handle numeric negative exponents like (a/b)^{-2} -> (b/a)^2
      if (exp.isNegative === true && isNumber(exp)) {
        return {
          value: denom.div(num).pow(exp.neg()),
          because: '(a/b)^{-n} -> (b/a)^n',
        };
      }
    }
  }

  // Handle Divide with negative exponent in denominator
  if (op === 'Divide' && isFunction(x)) {
    const num = x.op1;
    const denom = x.op2;

    if (!num || !denom) return undefined;

    // Rationalize a two-term radical denominator: num / (p + q) ->
    // num·(p − q) / (p² − q²). E.g. (√3+√2)/(√3−√2) → 5 + 2√6.
    const rationalized =
      rationalizeRadicalDenominator(x) ?? rationalizeQuadraticQuotient(x);
    if (rationalized !== undefined) {
      return {
        value: rationalized,
        because: 'rationalize radical denominator',
      };
    }

    // Same-base division: a^m / a^n -> a^{m-n}
    if (
      isFunction(num, 'Power') &&
      denom.operator === 'Power' &&
      isFunction(denom)
    ) {
      const baseNum = num.op1;
      const expNum = num.op2;
      const baseDenom = denom.op1;
      const expDenom = denom.op2;

      if (
        baseNum?.isSame(baseDenom) &&
        expNum &&
        expDenom &&
        canAddExponents(baseNum, [expNum, expDenom.neg()]) &&
        canCombineSameBase(
          baseNum,
          [expNum, expDenom],
          [num, denom],
          'quotient'
        )
      ) {
        // Use symbolic Add to preserve exact forms (e.g., sqrt(2) - 3)
        // instead of .sub() which evaluates numerically
        const diffExp = ce.function('Add', [expNum, expDenom.neg()]);
        return {
          value: baseNum.pow(diffExp),
          because: 'a^m / a^n -> a^{m-n}',
        };
      }

      // `0^n / 0^n` is `0/0`, `∞/∞` or `NaN/NaN` for each `n`, so its value
      // is `NaN`. The rule above does not combine a base that is zero, so
      // that `0^x / 0^y` keeps its value at each point.
      if (
        baseNum?.isSame(baseDenom) &&
        expNum?.isSame(expDenom) &&
        isConstantZero(baseNum) &&
        baseNum.type.matches('number')
      )
        return { value: ce.NaN, because: '0^n / 0^n -> NaN' };
    }

    // a^m / a -> a^{m-1}
    if (
      isFunction(num, 'Power') &&
      num.op1.isSame(denom) &&
      canCombineSameBase(denom, [num.op2], [num, denom], 'quotient')
    ) {
      const diffExp = ce.function('Add', [num.op2, ce.NegativeOne]);
      return {
        value: denom.pow(diffExp),
        because: 'a^m / a -> a^{m-1}',
      };
    }

    // a / a^n -> a^{1-n}
    if (
      isFunction(denom, 'Power') &&
      denom.op1.isSame(num) &&
      canCombineSameBase(num, [denom.op2], [num, denom], 'quotient')
    ) {
      const diffExp = ce.function('Add', [ce.One, denom.op2.neg()]);
      return {
        value: num.pow(diffExp),
        because: 'a / a^n -> a^{1-n}',
      };
    }

    // (c·a^m) / (d·a^n) -> c·a^{m-n} / d
    const combined = combineSameBasePowers(
      x,
      ({ base, exponents, factors, inDenominator }) =>
        canAddExponents(
          base,
          exponents.map((e, i) => (inDenominator[i] ? e.neg() : e))
        ) &&
        canCombineSameBase(
          base,
          exponents,
          factors,
          inDenominator.every((d) => d === inDenominator[0])
            ? 'product'
            : 'quotient'
        ),
      // The like terms are collected here: the simplification of a product
      // does not simplify the exponent of a factor
      (exponents) => add(...exponents)
    );
    if (combined !== undefined)
      return {
        value: combined,
        because: '(c·a^m) / (d·a^n) -> c·a^{m-n} / d',
      };

    // a / b^{-n} -> a * b^n
    if (isFunction(denom, 'Power') && denom.op1.isSame(0) === false) {
      const base = denom.op1;
      const exp = denom.op2;

      if (isFunction(exp, 'Negate')) {
        return {
          value: num.mul(base.pow(exp.op1)),
          because: 'a / b^{-n} -> a * b^n',
        };
      }
    }

    // a / (d * b^{-n}) -> (a/d) * b^n
    if (isFunction(denom, 'Multiply')) {
      for (let i = 0; i < denom.ops.length; i++) {
        const factor = denom.ops[i];
        if (
          isFunction(factor, 'Power') &&
          factor.op1.isSame(0) === false &&
          factor.op2.operator === 'Negate' &&
          isFunction(factor.op2)
        ) {
          const base = factor.op1;
          const posExp = factor.op2.op1;
          const otherFactors = denom.ops.filter((_, idx) => idx !== i);
          const d =
            otherFactors.length === 1
              ? otherFactors[0]
              : ce._fn('Multiply', otherFactors);
          return {
            value: num.div(d).mul(base.pow(posExp)),
            because: 'a / (d * b^{-n}) -> (a/d) * b^n',
          };
        }
      }
    }

    // a / (b/c)^d -> a * (c/b)^d
    if (
      isFunction(denom, 'Power') &&
      denom.op1.operator === 'Divide' &&
      isFunction(denom.op1) &&
      !mayBeMatrixValued(denom.op1) &&
      denom.op1.op2.isSame(0) !== true
    ) {
      const fracNum = denom.op1.op1;
      const fracDenom = denom.op1.op2;
      const exp = denom.op2;
      // Cost-gate exempt (eliminates a nested fraction): the
      // `purpose: 'transform'` tag replaces the former `a / (b/c)^d` label match
      // in simplify.ts.
      return {
        value: num.mul(fracDenom.div(fracNum).pow(exp)),
        because: 'a / (b/c)^d -> a * (c/b)^d',
        purpose: 'transform',
      };
    }
  }

  // Handle Multiply for power combination
  //
  // Every rewrite below is cost-gate exempt (`purpose: 'transform'`): power
  // combination is mathematically preferred even when it scores structurally
  // larger — `2·2^x -> 2^(x+1)` goes from cost 4 to cost 5. This matches the
  // sibling implementation in `simplify-rules.ts` ('combined powers with same
  // base'), which has carried the tag since the label-matching cost-gate
  // whitelist was replaced. These three had been left untagged and were
  // instead riding the gate's growth tolerance, so the same rewrite obeyed two
  // different policies depending on which implementation caught it.
  //
  // `canCombineSameBase()` states when same-base powers can be combined: the
  // base is not required to be non-zero, and no factor can be a matrix or
  // another collection (the matrix product is not element-wise). Adding the
  // exponents also assumes that they commute (ab = ba), which is true for
  // every scalar exponent.
  if (op === 'Multiply' && isFunction(x) && x.ops.length >= 2) {
    // x^n * x^m -> x^{n+m}
    // This is a more complex rule that needs to find matching bases
    // The main rule file has a more complete implementation for 3+ operands
    // Here we handle the simple 2-operand case

    if (x.ops.length === 2) {
      const [a, b] = x.ops;

      // Both are powers
      if (isFunction(a, 'Power') && b.operator === 'Power' && isFunction(b)) {
        const baseA = a.op1;
        const expA = a.op2;
        const baseB = b.op1;
        const expB = b.op2;

        if (
          baseA?.isSame(baseB) &&
          expA &&
          expB &&
          canAddExponents(baseA, [expA, expB]) &&
          canCombineSameBase(baseA, [expA, expB], [a, b], 'product')
        ) {
          // Use symbolic Add to preserve exact forms (e.g., 1 + sqrt(2))
          // instead of .add() which evaluates numerically
          const sumExp = ce.function('Add', [expA, expB]);
          return {
            value: baseA.pow(sumExp),
            because: 'x^n * x^m -> x^{n+m}',
            purpose: 'transform',
          };
        }
      }

      // x * x^n -> x^{n+1}
      if (
        isFunction(b, 'Power') &&
        a.isSame(b.op1) &&
        canCombineSameBase(a, [ce.One, b.op2], [a, b], 'product')
      ) {
        return {
          value: a.pow(ce.function('Add', [b.op2, ce.One])),
          because: 'x * x^n -> x^{n+1}',
          purpose: 'transform',
        };
      }

      // x^n * x -> x^{n+1}
      if (
        isFunction(a, 'Power') &&
        b.isSame(a.op1) &&
        canCombineSameBase(b, [a.op2, ce.One], [a, b], 'product')
      ) {
        return {
          value: b.pow(ce.function('Add', [a.op2, ce.One])),
          because: 'x^n * x -> x^{n+1}',
          purpose: 'transform',
        };
      }
    }
  }

  return undefined;
}
