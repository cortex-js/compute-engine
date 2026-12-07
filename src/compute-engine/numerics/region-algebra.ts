// Exact algebra under the Boole-region reduction (boole-region.ts): rational numbers on
// bigint, polynomials in x over them, polynomials in y whose coefficients are polynomials in x,
// squarefree factoring (Yun), the real roots of a polynomial that factors into rational roots,
// quadratics and even quartics, the resultant in y, and the field Q(√d).
// Everything here answers exactly or returns undefined; nothing is a float except `value`s used
// to order roots.

/** n/d in lowest terms, d > 0. */
export type Q = readonly [bigint, bigint];
/** Coefficients from degree 0 up; the zero polynomial is []. */
export type Poly = readonly Q[];
/** A polynomial in y whose coefficient of yʲ is a polynomial in x. */
export type BiPoly = readonly Poly[];

import { gcd as gcdBig } from './numeric-bigint.js';

/** Largest magnitude the factoring routines accept; past it the caller declines. */
const BIG = 10n ** 40n;

/** Largest degree of the gcd chain and of the squarefree (Yun) loop. A
 * polynomial of degree at most `MAX_FACTOR_DEGREE` finishes well before it. */
const MAX_FACTOR_STEPS = 64;

/** Largest trial divisor the rational-root search tries for the constant and
 * leading coefficients; past it the search declines. */
const MAX_DIVISOR_TRIAL = 2_000_000n;

/** Largest number of (numerator, denominator) candidates of the rational-root
 * search; past it the search declines. */
const MAX_ROOT_CANDIDATES = 4_000_000;

/** Largest number of rational roots peeled off before the remaining factor
 * must be a quadratic or an even quartic. */
const MAX_PEELED_ROOTS = 8;

export const q = (n: bigint | number, d: bigint | number = 1n): Q => {
  let [a, b] = [BigInt(n), BigInt(d)];
  if (b < 0n) [a, b] = [-a, -b];
  const g = gcdBig(a, b);
  return g <= 1n ? [a, b] : [a / g, b / g];
};
export const Q0: Q = [0n, 1n];
export const Q1: Q = [1n, 1n];
export const qAdd = (a: Q, b: Q): Q =>
  q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
export const qSub = (a: Q, b: Q): Q =>
  q(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
export const qMul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
export const qDiv = (a: Q, b: Q): Q => q(a[0] * b[1], a[1] * b[0]);
export const qNeg = (a: Q): Q => [-a[0], a[1]];
export const qIsZero = (a: Q): boolean => a[0] === 0n;
export const qSign = (a: Q): number => (a[0] > 0n ? 1 : a[0] < 0n ? -1 : 0);
export const qEq = (a: Q, b: Q): boolean => a[0] === b[0] && a[1] === b[1];
export const qToNumber = (a: Q): number => Number(a[0]) / Number(a[1]);
export const qBig = (a: Q): boolean =>
  (a[0] < 0n ? -a[0] : a[0]) > BIG || a[1] > BIG;

// ── Polynomials in one variable ────────────────────────────────────────────────

export const trim = (p: Poly): Poly => {
  let n = p.length;
  while (n > 0 && qIsZero(p[n - 1]!)) n--;
  return n === p.length ? p : p.slice(0, n);
};
export const degree = (p: Poly): number => trim(p).length - 1;
export const isZeroPoly = (p: Poly): boolean => trim(p).length === 0;
export const constPoly = (c: Q): Poly => trim([c]);
export const pAdd = (a: Poly, b: Poly): Poly => {
  const out: Q[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    out.push(qAdd(a[i] ?? Q0, b[i] ?? Q0));
  return trim(out);
};
export const pScale = (a: Poly, c: Q): Poly => trim(a.map((t) => qMul(t, c)));
export const pSub = (a: Poly, b: Poly): Poly => pAdd(a, pScale(b, [-1n, 1n]));
export const pMul = (a: Poly, b: Poly): Poly => {
  if (a.length === 0 || b.length === 0) return [];
  const out: Q[] = Array.from({ length: a.length + b.length - 1 }, () => Q0);
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++)
      out[i + j] = qAdd(out[i + j]!, qMul(a[i]!, b[j]!));
  return trim(out);
};
export const pPow = (a: Poly, n: number): Poly => {
  let out: Poly = [Q1];
  for (let i = 0; i < n; i++) out = pMul(out, a);
  return out;
};
export const pEval = (p: Poly, x: Q): Q =>
  p.reduceRight((acc, c) => qAdd(qMul(acc, x), c), Q0);
export const pEvalNumber = (p: Poly, x: number): number =>
  p.reduceRight((acc, c) => acc * x + qToNumber(c), 0);
export const pDeriv = (p: Poly): Poly =>
  trim(p.slice(1).map((c, i) => qMul(c, q(i + 1))));
export const pIntegral = (p: Poly): Poly => [
  Q0,
  ...p.map((c, i) => qDiv(c, q(i + 1))),
];
export const pSame = (a: Poly, b: Poly): boolean => {
  const [s, t] = [trim(a), trim(b)];
  return s.length === t.length && s.every((c, i) => qEq(c, t[i]!));
};
const pKey = (p: Poly): string =>
  trim(p)
    .map((c) => `${c[0]}/${c[1]}`)
    .join(',');
export { pKey };

/** a = quotient·b + remainder. */
export function pDivMod(a: Poly, b: Poly): [Poly, Poly] {
  const bb = trim(b);
  if (bb.length === 0) throw new Error('division by the zero polynomial');
  let r: Poly = trim(a);
  const quotient: Q[] = Array.from(
    { length: Math.max(r.length - bb.length + 1, 0) },
    () => Q0
  );
  const lead = bb[bb.length - 1]!;
  while (r.length >= bb.length) {
    const k = r.length - bb.length;
    const c = qDiv(r[r.length - 1]!, lead);
    quotient[k] = c;
    r = pSub(r, pMul(Array.from({ length: k }, () => Q0).concat([c]), bb));
  }
  return [trim(quotient), r];
}

const monic = (p: Poly): Poly =>
  p.length === 0 ? p : pScale(p, qDiv(Q1, p[p.length - 1]!));

/** Monic gcd; undefined when the coefficients grow past BIG. */
export function pGcd(a: Poly, b: Poly): Poly | undefined {
  let [s, t] = [trim(a), trim(b)];
  for (let i = 0; i < MAX_FACTOR_STEPS && t.length > 0; i++) {
    [s, t] = [t, pDivMod(s, t)[1]];
    if (t.some(qBig)) return undefined;
  }
  return t.length > 0 ? undefined : monic(s);
}

/** Squarefree factorization (Yun): [factor, multiplicity] with monic squarefree factors, and the
 * leading constant. Undefined past the coefficient cap. */
export function squarefreeFactors(
  p: Poly
): { lead: Q; factors: Array<[Poly, number]> } | undefined {
  const f = trim(p);
  if (f.length === 0) return undefined;
  const lead = f[f.length - 1]!;
  if (f.length === 1) return { lead, factors: [] };
  const fm = monic(f);
  const g0 = pGcd(fm, pDeriv(fm));
  if (g0 === undefined) return undefined;
  let g = g0;
  let w = pDivMod(fm, g)[0];
  const factors: Array<[Poly, number]> = [];
  for (let i = 1; i < MAX_FACTOR_STEPS && degree(w) > 0; i++) {
    const y = pGcd(w, g);
    if (y === undefined) return undefined;
    const z = pDivMod(w, y)[0];
    if (degree(z) > 0) factors.push([monic(z), i]);
    w = y;
    g = pDivMod(g, y)[0];
  }
  return { lead, factors };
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
export const algScale = (x: Alg, c: Q): Alg => ({
  a: qMul(x.a, c),
  b: qMul(x.b, c),
  d: x.d,
});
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
    if (p > MAX_DIVISOR_TRIAL) return undefined;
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
  const split = squareSplit(r[0] * r[1]);
  return split === undefined
    ? undefined
    : { m: q(split[0], r[1]), n: split[1] };
}

// ── Real roots ──────────────────────────────────────────────────────────────────

const divisors = (v: bigint): bigint[] | undefined => {
  v = v < 0n ? -v : v;
  const out: bigint[] = [];
  for (let p = 1n; p * p <= v; p++) {
    if (p > MAX_DIVISOR_TRIAL) return undefined;
    if (v % p === 0n) {
      out.push(p);
      if (p * p !== v) out.push(v / p);
    }
  }
  return out;
};

/** Clear denominators: an integer-coefficient multiple of p. */
function integerCoefficients(p: Poly): bigint[] {
  let den = 1n;
  for (const c of p) den = (den * c[1]) / gcdBig(den, c[1]);
  return p.map((c) => (c[0] * den) / c[1]);
}

/** A rational root of p by the rational-root theorem, or undefined when none exists (or the
 * coefficients are too large to search). */
function rationalRoot(p: Poly): { root: Q | undefined; tooBig: boolean } {
  const ic = integerCoefficients(p);
  const [lo, hi] = [ic[0]!, ic[ic.length - 1]!];
  if (lo === 0n) return { root: Q0, tooBig: false };
  const [ps, qs] = [divisors(lo), divisors(hi)];
  if (
    ps === undefined ||
    qs === undefined ||
    ps.length * qs.length > MAX_ROOT_CANDIDATES
  )
    return { root: undefined, tooBig: true };
  for (const n of ps)
    for (const d of qs)
      for (const s of [1n, -1n]) {
        const c = q(s * n, d);
        if (qIsZero(pEval(p, c))) return { root: c, tooBig: false };
      }
  return { root: undefined, tooBig: false };
}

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

/** The distinct real roots of a squarefree p when p is rational roots times a quadratic or an even quartic
 * whose roots stay in one Q(√d); undefined otherwise. */
function squarefreeRoots(p: Poly): Alg[] | undefined {
  let rest = trim(p);
  const roots: Alg[] = [];
  for (let i = 0; i < MAX_PEELED_ROOTS; i++) {
    const deg = degree(rest);
    if (deg <= 0) return roots;
    if (deg === 1) {
      roots.push(algRational(qNeg(qDiv(rest[0]!, rest[1]!))));
      return roots;
    }
    if (deg === 2) {
      const r = quadraticRoots(rest[2]!, rest[1]!, rest[0]!);
      return r === undefined ? undefined : roots.concat(r);
    }
    const { root, tooBig } = rationalRoot(rest);
    if (tooBig) return undefined;
    if (root === undefined) {
      // Even quartic a·x⁴ + c·x² + e: u = x² solves a quadratic, and both signs of √u share a field.
      if (deg === 4 && qIsZero(rest[1]!) && qIsZero(rest[3]!)) {
        const us = quadraticRoots(rest[4]!, rest[2]!, rest[0]!);
        if (us === undefined || us.some((u) => !qIsZero(u.b))) return undefined;
        for (const u of us) {
          if (qSign(u.a) <= 0) continue;
          const s = sqrtRational(u.a);
          if (s === undefined) return undefined;
          const root =
            s.n === 1n
              ? [algRational(s.m), algRational(qNeg(s.m))]
              : [
                  { a: Q0, b: s.m, d: s.n },
                  { a: Q0, b: qNeg(s.m), d: s.n },
                ];
          roots.push(...root);
        }
        return roots;
      }
      return undefined;
    }
    roots.push(algRational(root));
    rest = pDivMod(rest, [qNeg(root), Q1])[0];
  }
  return undefined;
}

/** Every distinct real root of p (the zero polynomial has none to report), exactly, or undefined. */
export function realRoots(p: Poly): Alg[] | undefined {
  const sf = squarefreeFactors(p);
  if (sf === undefined) return undefined;
  const out: Alg[] = [];
  for (const [factor] of sf.factors) {
    const r = squarefreeRoots(factor);
    if (r === undefined) return undefined;
    out.push(...r);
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
