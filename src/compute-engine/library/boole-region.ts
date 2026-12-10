import {
  type Alg,
  algRational,
  algValue,
  biAdd,
  pAdd,
  sqrtRational,
  biAtY,
  biDegY,
  biEval,
  biMul,
  biScale,
  type BiPoly,
  biDegree,
  biTrim,
  commonFactorY,
  degree,
  isZeroPoly,
  MAX_TOTAL_DEGREE,
  type Poly,
  pEvalNumber,
  pKey,
  pMul,
  pPow,
  pScale,
  pSub,
  type Q,
  q,
  Q0,
  Q1,
  qDiv,
  qEq,
  qIsZero,
  qMul,
  qNeg,
  qToNumber,
  realRoots,
  resultantY,
  squarefreeFactors,
  constPoly,
} from '../numerics/region-algebra.js';

// The reduction of the region {Boole(condition) = 1} inside a box to iterated bounds: a
// cylindrical decomposition for conditions whose atoms are polynomial inequalities of degree at
// most 2 in the inner variable y, joined by And, Or and Not.
//
// The x-axis is cut at every x where the picture of the y-roots can change: the roots of each
// atom's discriminant (D = b² − 4ac, DLMF 1.11.3 for the quadratic formula), of an atom free of y,
// of each atom at a finite y bound, and of the resultant in y of every pair of atoms. Between two
// consecutive cuts the order of the y-roots is fixed, so one sample point decides which of the
// y-segments satisfy the condition. Each satisfying segment becomes an interval whose ends are
// curves y = u(x) + w(x)·√H(x), with H squarefree of degree at most 2.
//
// Anything outside that class declines (`reason`), never a partial answer: an inner degree above 2,
// an inner leading coefficient that depends on x, an atom that is not a polynomial, equalities,
// critical polynomials with an irreducible factor of degree above 2, a radicand of degree
// above 2, a satisfying region that reaches infinity.

/** One end of an x-cell: a finite algebraic number, or infinity. */
export type Endpoint =
  { readonly alg: Alg; readonly value: number } | { readonly infinite: -1 | 1 };

/** A y-curve, y = u(x) + w(x)·√H(x). A constant bound has w = 0. */
export interface Curve {
  readonly u: Poly;
  readonly w: Poly;
  readonly radicand: Poly;
}

export interface Cell {
  readonly from: Endpoint;
  readonly to: Endpoint;
  /** For a region in x alone: whether the cell satisfies the condition. */
  readonly inside: boolean;
  /** For a region in (x, y): the satisfying y-intervals, bottom to top. */
  readonly intervals: ReadonlyArray<{ readonly lo: Curve; readonly hi: Curve }>;
}

export type Bound = { readonly value: Q } | { readonly infinite: -1 | 1 };

type Atom = { readonly kind: 'atom'; readonly p: BiPoly };
export type Condition =
  | Atom
  | { readonly kind: 'and' | 'or'; readonly args: readonly Condition[] }
  | { readonly kind: 'not'; readonly arg: Condition };

export type Reduction =
  | { readonly ok: true; readonly cells: readonly Cell[] }
  | { readonly ok: false; readonly reason: string };

const decline = (reason: string): { ok: false; reason: string } => ({
  ok: false,
  reason,
});

// ── Expressions to polynomials ───────────────────────────────────────────────────

type Json = unknown;

/** Largest exponent expanded into a polynomial; past it the integrand declines. */
const MAX_POWER = 12;

/** The expression's MathJSON as a polynomial in x and y with rational coefficients, or undefined. */
export function toBiPoly(
  json: Json,
  x: string,
  y: string | undefined
): BiPoly | undefined {
  const one = (c: Q): BiPoly => biTrim([constPoly(c)]);
  if (typeof json === 'number') {
    if (Number.isInteger(json)) return one(q(json));
    const s = String(json);
    const m = /^(-?\d+)\.(\d+)$/.exec(s);
    return m
      ? one(q(BigInt(m[1]! + m[2]!), 10n ** BigInt(m[2]!.length)))
      : undefined;
  }
  if (typeof json === 'string') {
    if (json === x) return [[Q0, Q1]];
    if (y !== undefined && json === y) return [[], [Q1]];
    return undefined;
  }
  if (!Array.isArray(json)) {
    const num = (json as { num?: unknown } | null)?.num;
    return typeof num === 'string' && /^-?\d+$/.test(num)
      ? one(q(BigInt(num)))
      : undefined;
  }
  const [head, ...args] = json as [string, ...Json[]];
  const kids = args.map((a) => toBiPoly(a, x, y));
  if (kids.some((k) => k === undefined)) return undefined;
  const k = kids as BiPoly[];
  switch (head) {
    case 'Add':
      return k.reduce((acc, t) => biAdd(acc, t), [] as BiPoly);
    case 'Subtract':
      return k.length === 2 ? biAdd(k[0]!, biScale(k[1]!, q(-1))) : undefined;
    case 'Negate':
      return k.length === 1 ? biScale(k[0]!, q(-1)) : undefined;
    case 'Multiply': {
      let out = one(Q1);
      for (const t of k) {
        if (biDegree(out) + biDegree(t) > MAX_TOTAL_DEGREE) return undefined;
        out = biMul(out, t);
      }
      return out;
    }
    case 'Square':
      return k.length === 1 && 2 * biDegree(k[0]!) <= MAX_TOTAL_DEGREE
        ? biMul(k[0]!, k[0]!)
        : undefined;
    case 'Rational': {
      const [n, d] = args;
      return Number.isInteger(n) && Number.isInteger(d) && d !== 0
        ? one(q(n as number, d as number))
        : undefined;
    }
    case 'Divide': {
      const d = k[1] && biTrim(k[1]);
      if (
        k.length !== 2 ||
        d === undefined ||
        d.length !== 1 ||
        d[0]!.length !== 1
      )
        return undefined;
      return biScale(k[0]!, qDiv(Q1, d[0]![0]!));
    }
    case 'Power': {
      const e = args[1];
      if (
        !Number.isInteger(e) ||
        (e as number) < 0 ||
        (e as number) > MAX_POWER
      )
        return undefined;
      // Powers multiply degrees: past the cap the expansion is not tried.
      if (biDegree(k[0]!) * (e as number) > MAX_TOTAL_DEGREE) return undefined;
      let out = one(Q1);
      for (let i = 0; i < (e as number); i++) out = biMul(out, k[0]!);
      return out;
    }
    default:
      return undefined;
  }
}

/** The condition's MathJSON as a tree of polynomial atoms `p < 0` (strictness is immaterial to a measure). */
export function toCondition(
  json: Json,
  x: string,
  y: string | undefined
): Condition | undefined {
  if (!Array.isArray(json)) return undefined;
  const [head, ...args] = json as [string, ...Json[]];
  switch (head) {
    case 'And':
    case 'Or': {
      const kids = args.map((a) => toCondition(a, x, y));
      return kids.length > 0 && kids.every((c) => c !== undefined)
        ? { kind: head === 'And' ? 'and' : 'or', args: kids as Condition[] }
        : undefined;
    }
    case 'Not': {
      const c = args.length === 1 ? toCondition(args[0], x, y) : undefined;
      return c === undefined ? undefined : { kind: 'not', arg: c };
    }
    case 'Less':
    case 'LessEqual':
    case 'Greater':
    case 'GreaterEqual': {
      if (args.length < 2) return undefined;
      const sides = args.map((a) => toBiPoly(a, x, y));
      if (sides.some((s) => s === undefined)) return undefined;
      const sign = head.startsWith('Less') ? q(1) : q(-1);
      const atoms: Atom[] = [];
      for (let i = 0; i + 1 < sides.length; i++) {
        const diff = biAdd(sides[i]!, biScale(sides[i + 1]!, q(-1)));
        // An identically zero difference is decided by the comparison: `-1 < 0` is true, `1 < 0` false.
        if (diff.length === 0) {
          const holds = head.endsWith('Equal');
          atoms.push({ kind: 'atom', p: [constPoly(q(holds ? -1 : 1))] });
        } else atoms.push({ kind: 'atom', p: biScale(diff, sign) });
      }
      return atoms.length === 1 ? atoms[0]! : { kind: 'and', args: atoms };
    }
    default:
      return undefined;
  }
}

const atomsOf = (c: Condition): Atom[] =>
  c.kind === 'atom'
    ? [c]
    : c.kind === 'not'
      ? atomsOf(c.arg)
      : c.args.flatMap(atomsOf);

function truth(c: Condition, x: number, y: number): boolean {
  switch (c.kind) {
    case 'atom':
      return biEval(c.p, x, y) < 0;
    case 'not':
      return !truth(c.arg, x, y);
    case 'and':
      return c.args.every((a) => truth(a, x, y));
    default:
      return c.args.some((a) => truth(a, x, y));
  }
}

// ── Curves ────────────────────────────────────────────────────────────────────────────

interface RootCurve {
  readonly curve: Curve;
  readonly value: number;
}

/** The y-roots of an atom at x₀ as curves, or a reason to decline. */
function atomCurves(p: BiPoly, x0: number): RootCurve[] | string {
  const deg = biDegY(p);
  const constantOf = (c: Poly): Q | undefined =>
    c.length === 1 ? c[0]! : undefined;
  const lead = constantOf(p[deg] ?? []);
  if (deg === 1) {
    if (lead === undefined) return 'inner coefficient depends on x';
    const u = pScale(p[0]!, qNeg(qDiv(Q1, lead)));
    return [{ curve: { u, w: [], radicand: [Q1] }, value: pEvalNumber(u, x0) }];
  }
  if (deg !== 2) return deg > 2 ? 'inner degree above 2' : [];
  if (lead === undefined) return 'inner coefficient depends on x';
  const [c, b] = [p[0]!, p[1] ?? []];
  const twoA = qMul(q(2), lead);
  const D = pSub(pMul(b, b), pScale(pMul([lead], c), q(4)));
  const u = pScale(b, qNeg(qDiv(Q1, twoA)));
  const uValue = pEvalNumber(u, x0);
  if (isZeroPoly(D))
    return [{ curve: { u, w: [], radicand: [Q1] }, value: uValue }];
  const dx = pEvalNumber(D, x0);
  if (dx <= 0) return [];
  // D = lead·g²·hh with hh squarefree: √D = sign(g)·g·√H on the cell, H = lead·hh > 0 there.
  const sf = squarefreeFactors(D);
  let g: Poly = [Q1];
  let radicand: Poly = [sf.lead];
  for (const [f, m] of sf.factors) {
    g = pMul(g, pPow(f, Math.floor(m / 2)));
    if (m % 2 === 1) radicand = pMul(radicand, f);
  }
  if (degree(radicand) > 2) return 'radicand above degree 2';
  const sg = pEvalNumber(g, x0) < 0 ? -1 : 1;
  const w = pScale(g, qDiv(q(sg), twoA));
  const sqrtH = Math.sqrt(Math.max(pEvalNumber(radicand, x0), 0));
  const wValue = pEvalNumber(w, x0) * sqrtH;
  return [
    { curve: { u, w, radicand }, value: uValue + wValue },
    { curve: { u, w: pScale(w, q(-1)), radicand }, value: uValue - wValue },
  ];
}

// ── The decomposition ───────────────────────────────────────────────────────────────

/** Two critical values (or curves) closer than this are one when they are exactly equal, and
 * otherwise the cells between them are too thin to sample, so the reduction declines. */
const GAP = 1e-9;

/** Whether two algebraic numbers are equal: `Alg` is canonical (d squarefree, b = 0 for a rational). */
const algEq = (u: Alg, v: Alg): boolean =>
  qEq(u.a, v.a) && qEq(u.b, v.b) && (qIsZero(u.b) || u.d === v.d);

/** Whether two curves are the same function on a cell where both radicands are positive and the
 * sign of each `w` is that of its value at x₀. A constant radicand that is a rational square is
 * first folded into u; then u + w√H = u′ + w′√H′ when u = u′, w²H = w′²H′ and w, w′ have one sign
 * (1 and an irrational √H are independent over Q(x)). */
function curveEq(m: Curve, n: Curve, x0: number): boolean {
  const fold = (c: Curve): Curve => {
    if (isZeroPoly(c.w) || degree(c.radicand) > 0) return c;
    const r = sqrtRational(c.radicand[0] ?? Q0);
    return r === undefined || r.n !== 1n
      ? c
      : { u: pAdd(c.u, pScale(c.w, r.m)), w: [], radicand: [Q1] };
  };
  const [a, b] = [fold(m), fold(n)];
  const wwH = (c: Curve): string => pKey(pMul(pMul(c.w, c.w), c.radicand));
  return (
    pKey(a.u) === pKey(b.u) &&
    wwH(a) === wwH(b) &&
    Math.sign(pEvalNumber(a.w, x0)) === Math.sign(pEvalNumber(b.w, x0))
  );
}

export function boundValue(b: Bound): number {
  return 'infinite' in b ? b.infinite * Infinity : qToNumber(b.value);
}

const constCurve = (c: Q): Curve => ({
  u: constPoly(c),
  w: [],
  radicand: [Q1],
});

/** Reduce {condition} ∩ box to cells. `x` is the outer variable; the box's `y` is present for a region in the plane. */
export function reduceRegion(
  condition: Condition,
  box: { xLo: Bound; xHi: Bound; y?: { lo: Bound; hi: Bound } }
): Reduction {
  const atoms = atomsOf(condition);
  const inner = box.y !== undefined;
  const degs = atoms.map((a) => biDegY(a.p));
  if (!inner && degs.some((d) => d > 0))
    return decline('a condition in y over a region in x alone');
  if (degs.some((d) => d > 2)) return decline('inner degree above 2');

  // Critical polynomials in x.
  const critical: Poly[] = [];
  for (const [i, a] of atoms.entries()) {
    const deg = degs[i]!;
    if (deg <= 0) critical.push(a.p[0] ?? []);
    else {
      const lead = a.p[deg]!;
      if (lead.length !== 1) return decline('inner coefficient depends on x');
      if (deg === 2)
        critical.push(
          pSub(
            pMul(a.p[1] ?? [], a.p[1] ?? []),
            pScale(pMul(lead, a.p[0]!), q(4))
          )
        );
      for (const bnd of [box.y?.lo, box.y?.hi])
        if (bnd !== undefined && !('infinite' in bnd))
          critical.push(biAtY(a.p, bnd.value));
    }
    for (let j = i + 1; j < atoms.length; j++) {
      if (deg <= 0 || degs[j]! <= 0) continue;
      const b = atoms[j]!.p;
      const res = resultantY(a.p, b);
      if (!isZeroPoly(res)) {
        critical.push(res);
        continue;
      }
      // A resultant of 0 means a common factor g in y: the curves of g are shared, and the
      // other curves cross each other and the shared ones where these resultants vanish.
      const common = commonFactorY(a.p, b);
      if (common === undefined) return decline('atoms with a common factor');
      const { g, ha, hb } = common;
      const pairs: Array<readonly [BiPoly, BiPoly]> = [];
      for (const h of [ha, hb]) if (biDegY(h) > 0) pairs.push([h, g]);
      if (biDegY(ha) > 0 && biDegY(hb) > 0) pairs.push([ha, hb]);
      for (const [u, v] of pairs) {
        const r = resultantY(u, v);
        if (isZeroPoly(r))
          return decline('atoms with a repeated common factor');
        critical.push(r);
      }
    }
  }
  const cuts: Array<{ alg: Alg; value: number }> = [];
  const addCut = (alg: Alg): void =>
    void cuts.push({ alg, value: algValue(alg) });
  for (const poly of critical) {
    if (isZeroPoly(poly)) continue;
    const roots = realRoots(poly);
    if (roots === undefined)
      return decline(
        'a critical polynomial has an irreducible factor of degree above 2'
      );
    roots.forEach(addCut);
  }
  const [xlo, xhi] = [boundValue(box.xLo), boundValue(box.xHi)];
  if (!(xlo < xhi)) return decline('empty x range');
  const finite = (b: Bound): { alg: Alg; value: number } | undefined =>
    'infinite' in b
      ? undefined
      : { alg: algRational(b.value), value: qToNumber(b.value) };
  const first = finite(box.xLo);
  const last = finite(box.xHi);
  // A cut within GAP of a finite x bound is that bound when it is exactly equal; otherwise the
  // float values cannot place it, and the reduction declines.
  const inRange: typeof cuts = [];
  for (const c of cuts) {
    const near = [first, last].find(
      (e) => e !== undefined && Math.abs(c.value - e.value) < GAP
    );
    if (near !== undefined) {
      if (!algEq(c.alg, near.alg))
        return decline('a critical value is nearly equal to a bound');
    } else if (c.value > xlo && c.value < xhi) inRange.push(c);
  }
  const ends: Endpoint[] = [];
  ends.push(first ?? { infinite: -1 });
  inRange.sort((a, b) => a.value - b.value);
  for (const c of inRange) {
    const prev = ends[ends.length - 1]!;
    const pv = 'infinite' in prev ? -Infinity : prev.value;
    if (c.value - pv < GAP) {
      if ('infinite' in prev || !algEq(c.alg, prev.alg))
        return decline('two critical values are nearly equal');
      continue;
    }
    ends.push({ alg: c.alg, value: c.value });
  }
  ends.push(last ?? { infinite: 1 });

  const cells: Cell[] = [];
  for (let i = 0; i + 1 < ends.length; i++) {
    const [from, to] = [ends[i]!, ends[i + 1]!];
    const [a, b] = [
      'infinite' in from ? -Infinity : from.value,
      'infinite' in to ? Infinity : to.value,
    ];
    const x0 =
      Number.isFinite(a) && Number.isFinite(b)
        ? (a + b) / 2
        : Number.isFinite(a)
          ? a + 1 + Math.abs(a)
          : Number.isFinite(b)
            ? b - 1 - Math.abs(b)
            : 0;
    const unbounded = !Number.isFinite(a) || !Number.isFinite(b);
    if (!inner) {
      const inside = truth(condition, x0, 0);
      if (inside && unbounded) return decline('the region is unbounded');
      cells.push({ from, to, inside, intervals: [] });
      continue;
    }
    const yBox = box.y!;
    const [ylo, yhi] = [boundValue(yBox.lo), boundValue(yBox.hi)];
    const roots: RootCurve[] = [];
    for (const atom of atoms) {
      const r = atomCurves(atom.p, x0);
      if (typeof r === 'string') return decline(r);
      roots.push(...r);
    }
    const loCurve: Curve | undefined =
      'infinite' in yBox.lo ? undefined : constCurve(yBox.lo.value);
    const hiCurve: Curve | undefined =
      'infinite' in yBox.hi ? undefined : constCurve(yBox.hi.value);
    // A curve equal to a bound or to another curve on the whole cell is one curve (a resultant
    // that vanishes identically); two distinct curves, or a curve and a bound, closer than GAP
    // cannot be separated by the sample, and the reduction declines.
    const inBox: RootCurve[] = [];
    for (const r of roots) {
      const near = [
        { curve: loCurve, value: ylo },
        { curve: hiCurve, value: yhi },
      ].find((e) => e.curve !== undefined && Math.abs(r.value - e.value) < GAP);
      if (near !== undefined) {
        if (!curveEq(r.curve, near.curve!, x0))
          return decline('a curve meets the box edge');
      } else if (r.value > ylo && r.value < yhi) inBox.push(r);
    }
    inBox.sort((m, n) => m.value - n.value);
    const distinct: RootCurve[] = [];
    for (const r of inBox) {
      const prev = distinct[distinct.length - 1];
      if (prev !== undefined && r.value - prev.value < GAP) {
        if (!curveEq(r.curve, prev.curve, x0))
          return decline('two curves are nearly equal');
        continue;
      }
      distinct.push(r);
    }
    const edges: Array<{ curve?: Curve; value: number }> = [
      { curve: loCurve, value: ylo },
      ...distinct,
      { curve: hiCurve, value: yhi },
    ];
    const intervals: Array<{ lo: Curve; hi: Curve }> = [];
    let open: Curve | undefined;
    let openActive = false;
    for (let k = 0; k + 1 < edges.length; k++) {
      const [e0, e1] = [edges[k]!, edges[k + 1]!];
      const mid =
        Number.isFinite(e0.value) && Number.isFinite(e1.value)
          ? (e0.value + e1.value) / 2
          : Number.isFinite(e0.value)
            ? e0.value + 1 + Math.abs(e0.value)
            : Number.isFinite(e1.value)
              ? e1.value - 1 - Math.abs(e1.value)
              : 0;
      const yes = truth(condition, x0, mid);
      if (
        yes &&
        (unbounded || e0.curve === undefined || e1.curve === undefined)
      )
        return decline('the region is unbounded');
      if (yes && !openActive) {
        open = e0.curve;
        openActive = true;
      }
      if (openActive && (!yes || k + 2 === edges.length)) {
        intervals.push({ lo: open!, hi: yes ? e1.curve! : e0.curve! });
        openActive = false;
      }
    }
    cells.push({ from, to, inside: intervals.length > 0, intervals });
  }
  return { ok: true, cells };
}
