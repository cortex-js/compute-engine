// Exact algebra under the Boole-region reduction (boole-region.ts): bivariate polynomials (in y
// with coefficients polynomials in x), the resultant in y and the common y-factor of two such
// polynomials, the real roots of a polynomial in x that splits into factors of degree at most 2, and
// the field Q(√d).
// The rational numbers and the univariate polynomials are `rationalField` and `FieldPolynomials`
// (polynomial/exact-field.ts), the factorization is `factorRationalPolynomial`; every operation
// is counted against one `PolynomialWork` budget, installed by `underBudget`.
// Everything here answers exactly or returns undefined; nothing is a float except `value`s used
// to order roots.

import {
  FieldPolynomials,
  PolynomialBudgetExceeded,
  PolynomialWork,
  rationalCoefficient,
  rationalField,
  type RationalCoefficient,
} from '../polynomial/exact-field.js';
import { factorRationalPolynomial } from '../polynomial/factor-rational.js';

export type Q = RationalCoefficient;
/** Coefficients from degree 0 up; the zero polynomial is []. */
export type Poly = readonly Q[];
/** A polynomial in y whose coefficient of yʲ is a polynomial in x. */
export type BiPoly = readonly Poly[];

/** Largest trial divisor the square-part extraction tries; past it the caller declines. */
const MAX_SQUARE_TRIAL = 100_000n;

// ── The work budget ────────────────────────────────────────────────────────────────────────────

let active: FieldPolynomials<Q> | undefined;
const P = (): FieldPolynomials<Q> =>
  active ?? new FieldPolynomials(rationalField);

/** Run `fn` with every polynomial operation inside it counted against one budget of `limit` steps;
 * undefined when the budget runs out (the reduction then declines). */
export function underBudget<T>(limit: number, fn: () => T): T | undefined {
  const saved = active;
  active = new FieldPolynomials(rationalField, new PolynomialWork(limit));
  try {
    return fn();
  } catch (error) {
    if (error instanceof PolynomialBudgetExceeded) return undefined;
    throw error;
  } finally {
    active = saved;
  }
}

// ── Rationals ──────────────────────────────────────────────────────────────────────────────────────

export const q = (n: bigint | number, d: bigint | number = 1n): Q =>
  rationalCoefficient(BigInt(n), BigInt(d));
export const Q0: Q = rationalField.zero;
export const Q1: Q = rationalField.one;
export const qAdd = rationalField.add;
export const qMul = rationalField.mul;
export const qNeg = rationalField.neg;
export const qSub = (a: Q, b: Q): Q => qAdd(a, qNeg(b));
export const qDiv = (a: Q, b: Q): Q => qMul(a, rationalField.inv(b));
export const qIsZero = rationalField.isZero;
export const qSign = (a: Q): number =>
  a.numerator > 0n ? 1 : a.numerator < 0n ? -1 : 0;
export const qEq = (a: Q, b: Q): boolean =>
  a.numerator === b.numerator && a.denominator === b.denominator;
export const qToNumber = (a: Q): number =>
  Number(a.numerator) / Number(a.denominator);

// ── Polynomials in one variable ────────────────────────────────────────────────────────────────

export const trim = (p: Poly): Poly => P().trim(p);
export const degree = (p: Poly): number => trim(p).length - 1;
export const isZeroPoly = (p: Poly): boolean => trim(p).length === 0;
export const constPoly = (c: Q): Poly => trim([c]);
export const pAdd = (a: Poly, b: Poly): Poly => P().add(a, b);
export const pSub = (a: Poly, b: Poly): Poly => P().sub(a, b);
export const pScale = (a: Poly, c: Q): Poly => P().scale(a, c);
export const pMul = (a: Poly, b: Poly): Poly => P().mul(a, b);
export const pPow = (a: Poly, n: number): Poly => {
  let out: Poly = [Q1];
  for (let i = 0; i < n; i++) out = pMul(out, a);
  return out;
};
export const pEval = (p: Poly, x: Q): Q =>
  p.reduceRight((acc, c) => qAdd(qMul(acc, x), c), Q0);
export const pEvalNumber = (p: Poly, x: number): number =>
  p.reduceRight((acc, c) => acc * x + qToNumber(c), 0);
export const pIntegral = (p: Poly): Poly => [
  Q0,
  ...p.map((c, i) => qDiv(c, q(i + 1))),
];
export const pKey = (p: Poly): string =>
  trim(p)
    .map((c) => `${c.numerator}/${c.denominator}`)
    .join(',');

/** Squarefree factorization of a nonzero p: its leading coefficient, and [monic squarefree factor,
 * multiplicity] for each part of positive degree. */
export function squarefreeFactors(p: Poly): {
  lead: Q;
  factors: Array<[Poly, number]>;
} {
  const f = trim(p);
  const lead = f[f.length - 1] ?? Q1;
  return {
    lead,
    factors: P()
      .squareFree(f)
      .map(({ polynomial, multiplicity }) => [polynomial, multiplicity]),
  };
}

// ── Q(√d) ─────────────────────────────────────────────────────────────────────────

/** a + b·√d, d a squarefree positive integer (b = 0 for a rational). */
export interface Alg {
  readonly a: Q;
  readonly b: Q;
  readonly d: bigint;
}
export const algRational = (a: Q): Alg => ({ a, b: Q0, d: 1n });
export const algValue = (z: Alg): number =>
  qToNumber(z.a) + qToNumber(z.b) * Math.sqrt(Number(z.d));
const algField = (x: Alg, y: Alg): bigint | undefined =>
  qIsZero(x.b) ? y.d : qIsZero(y.b) || x.d === y.d ? x.d : undefined;
export const algAdd = (x: Alg, y: Alg): Alg | undefined => {
  const d = algField(x, y);
  return d === undefined
    ? undefined
    : { a: qAdd(x.a, y.a), b: qAdd(x.b, y.b), d };
};
export const algMul = (x: Alg, y: Alg): Alg | undefined => {
  const d = algField(x, y);
  if (d === undefined) return undefined;
  const dd = q(d);
  return {
    a: qAdd(qMul(x.a, y.a), qMul(qMul(x.b, y.b), dd)),
    b: qAdd(qMul(x.a, y.b), qMul(x.b, y.a)),
    d,
  };
};
export const algEvalPoly = (p: Poly, x: Alg): Alg | undefined => {
  let acc = algRational(Q0);
  for (let i = p.length - 1; i >= 0; i--) {
    const m = algMul(acc, x);
    const s = m === undefined ? undefined : algAdd(m, algRational(p[i]!));
    if (s === undefined) return undefined;
    acc = s;
  }
  return acc;
};

/** Squarefree part of a nonnegative integer as [m, n] with value = m²·n; undefined past the trial bound.
 * `bigPrimeFactors` is not used: it has no cap, and a discriminant of 40 digits would not return. */
function squareSplit(v: bigint): [bigint, bigint] | undefined {
  let [m, n] = [1n, v];
  for (let p = 2n; p * p <= n; p++) {
    if (p > MAX_SQUARE_TRIAL) return undefined;
    while (n % (p * p) === 0n) {
      n /= p * p;
      m *= p;
    }
  }
  return [m, n];
}

/** √r for a positive rational as m·√n, with m rational and n a squarefree integer. */
export function sqrtRational(r: Q): { m: Q; n: bigint } | undefined {
  // √(num/den) = √(num·den)/den.
  const split = squareSplit(r.numerator * r.denominator);
  return split === undefined
    ? undefined
    : { m: q(split[0], r.denominator), n: split[1] };
}

// ── Real roots ──────────────────────────────────────────────────────────────────

const quadraticRoots = (a: Q, b: Q, c: Q): Alg[] | undefined => {
  const disc = qSub(qMul(b, b), qMul(q(4), qMul(a, c)));
  if (qSign(disc) < 0) return [];
  const half = qDiv(Q1, qMul(q(2), a));
  const mid = qMul(qNeg(b), half);
  const root = sqrtRational(disc);
  if (root === undefined) return undefined;
  if (root.n === 1n)
    return [
      algRational(qAdd(mid, qMul(root.m, half))),
      algRational(qSub(mid, qMul(root.m, half))),
    ];
  const r = qMul(root.m, half);
  return [
    { a: mid, b: r, d: root.n },
    { a: mid, b: qNeg(r), d: root.n },
  ];
};

/** Largest degree handed to the factorization; past it the caller declines. */
const MAX_ROOT_DEGREE = 32;

/** Every distinct real root of p (the zero polynomial has none to report), exactly, or undefined
 * when p has an irreducible factor of degree above 2 or the factoring runs out of budget. */
export function realRoots(p: Poly): Alg[] | undefined {
  const work = P().work;
  const factored = factorRationalPolynomial(p, {
    maxOperations: Math.max(work.limit - work.operations, 0),
    maxDegree: MAX_ROOT_DEGREE,
    check: () => work.tick(),
  });
  if (factored.status === 'incomplete') return undefined;
  const out: Alg[] = [];
  for (const { coefficients: c } of factored.factors) {
    if (c.length === 2) out.push(algRational(q(-c[0]!, c[1]!)));
    else if (c.length === 3) {
      const r = quadraticRoots(q(c[2]!), q(c[1]!), q(c[0]!));
      if (r === undefined) return undefined;
      out.push(...r);
    } else return undefined;
  }
  return out;
}

// ── Resultant in y ───────────────────────────────────────────────────────────────

const detPoly = (m: Poly[][]): Poly => {
  const n = m.length;
  if (n === 1) return m[0]![0]!;
  let total: Poly = [];
  for (let j = 0; j < n; j++) {
    if (isZeroPoly(m[0]![j]!)) continue;
    const minor = m.slice(1).map((row) => row.filter((_, k) => k !== j));
    const term = pMul(m[0]![j]!, detPoly(minor));
    total = j % 2 === 0 ? pAdd(total, term) : pSub(total, term);
  }
  return total;
};

/** Res_y(f, g) as a polynomial in x (Sylvester determinant). */
export function resultantY(f: BiPoly, g: BiPoly): Poly {
  const [df, dg] = [f.length - 1, g.length - 1];
  const n = df + dg;
  if (df < 1 || dg < 1) return [];
  const row = (poly: BiPoly, deg: number, shift: number): Poly[] => {
    const r: Poly[] = Array.from({ length: n }, () => []);
    for (let k = 0; k <= deg; k++) r[shift + k] = poly[deg - k] ?? [];
    return r;
  };
  const rows: Poly[][] = [];
  for (let i = 0; i < dg; i++) rows.push(row(f, df, i));
  for (let i = 0; i < df; i++) rows.push(row(g, dg, i));
  return detPoly(rows);
}

// ── Bivariate arithmetic ──────────────────────────────────────────────────────────

export const biTrim = (p: BiPoly): BiPoly => {
  let n = p.length;
  while (n > 0 && isZeroPoly(p[n - 1]!)) n--;
  return p.slice(0, n).map(trim);
};
export const biAdd = (a: BiPoly, b: BiPoly): BiPoly => {
  const out: Poly[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    out.push(pAdd(a[i] ?? [], b[i] ?? []));
  return biTrim(out);
};
export const biScale = (a: BiPoly, c: Q): BiPoly =>
  biTrim(a.map((t) => pScale(t, c)));
export const biMul = (a: BiPoly, b: BiPoly): BiPoly => {
  if (a.length === 0 || b.length === 0) return [];
  const out: Poly[] = Array.from({ length: a.length + b.length - 1 }, () => []);
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++)
      out[i + j] = pAdd(out[i + j]!, pMul(a[i]!, b[j]!));
  return biTrim(out);
};
/** p(x, y₀) for a rational y₀ as a polynomial in x. */
export const biAtY = (p: BiPoly, y0: Q): Poly => {
  let acc: Poly = [];
  for (let j = p.length - 1; j >= 0; j--) acc = pAdd(pScale(acc, y0), p[j]!);
  return acc;
};
export const biEval = (p: BiPoly, x: number, y: number): number =>
  p.reduceRight((acc, c) => acc * y + pEvalNumber(c, x), 0);
export const biDegY = (p: BiPoly): number => biTrim(p).length - 1;

/** Largest total degree (in x and y) a polynomial built from an expression may reach. */
export const MAX_TOTAL_DEGREE = 48;
/** Total degree of a bivariate polynomial. */
export const biDegree = (p: BiPoly): number =>
  p.reduce((m, c, j) => (isZeroPoly(c) ? m : Math.max(m, j + degree(c))), 0);

/** (f − f mod g)/g and f mod g for g monic in y. */
function biDivMonic(f: BiPoly, g: BiPoly): [BiPoly, BiPoly] {
  const dg = g.length - 1;
  const r: Poly[] = f.map((c) => c);
  const quotient: Poly[] = [];
  for (let d = r.length - 1; d >= dg; d--) {
    const c = r[d] ?? [];
    quotient[d - dg] = c;
    if (isZeroPoly(c)) continue;
    for (let i = 0; i <= dg; i++)
      r[d - dg + i] = pSub(r[d - dg + i] ?? [], pMul(c, g[i]!));
  }
  return [biTrim(quotient.map((c) => c ?? [])), biTrim(r.slice(0, dg))];
}

/** The monic (in y) common factor of two polynomials with constant leading coefficient in y, and
 * what is left of each: a = lead·g·ha, b = lead·g·hb. Undefined when they have none of positive
 * degree. A common factor of two such polynomials has polynomial coefficients (Gauss), so the
 * quotients are exact. */
export function commonFactorY(
  a: BiPoly,
  b: BiPoly
): { g: BiPoly; ha: BiPoly; hb: BiPoly } | undefined {
  const monicOf = (p: BiPoly): BiPoly | undefined => {
    const t = biTrim(p);
    const lead = t[t.length - 1];
    return t.length < 2 || lead === undefined || lead.length !== 1
      ? undefined
      : biScale(t, qDiv(Q1, lead[0]!));
  };
  const [ma, mb] = [monicOf(a), monicOf(b)];
  if (ma === undefined || mb === undefined) return undefined;
  const [s, t] = ma.length >= mb.length ? [ma, mb] : [mb, ma];
  const r = biDivMonic(s, t)[1];
  let g: BiPoly | undefined = t;
  if (r.length > 0) {
    // g divides r = r₁y + r₀ and is monic of degree 1: y + r₀/r₁.
    if (r.length !== 2) return undefined;
    const [c, rem] = P().divrem(r[0]!, r[1]!);
    if (rem.length > 0) return undefined;
    g = [c, [Q1]];
    if (biDivMonic(t, g)[1].length > 0 || biDivMonic(s, g)[1].length > 0)
      return undefined;
  }
  return { g, ha: biDivMonic(ma, g)[0], hb: biDivMonic(mb, g)[0] };
}
