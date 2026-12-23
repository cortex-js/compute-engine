import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isFunction, isSymbol, sym } from '../boxed-expression/type-guards.js';
import { functionLiteralParameterName } from '../boxed-expression/function-literal.js';
import { isShadowedSymbol } from '../library-shadowing.js';
import { fromRadianConvention } from '../symbolic/angular-unit.js';
import {
  type Bound,
  type Cell,
  type Condition,
  type Curve,
  boundValue,
  reduceRegion,
  toBiPoly,
  toCondition,
} from './boole-region.js';
import {
  type Alg,
  algEvalPoly,
  algMul,
  algValue,
  qEq,
  type BiPoly,
  biTrim,
  type Poly,
  pAdd,
  pIntegral,
  pKey,
  pMul,
  pPow,
  pScale,
  pSub,
  q,
  Q0,
  Q1,
  qDiv,
  qIsZero,
  qMul,
  qNeg,
  qSign,
  type Q,
  qSub,
  isZeroPoly,
  degree,
  qAdd,
  underBudget,
} from '../numerics/region-algebra.js';

// ∫∫ f(x, y)·Boole(condition) dy dx over a box, exactly: boole-region.ts reduces the region to
// x-cells with y-intervals bounded by curves y = u(x) + w(x)·√H(x); the y integral of a polynomial
// f is a polynomial in y at the two curves, giving A(x) + B(x)·√H(x) per radicand H, and the x
// integral of B·√H for H of degree ≤ 2 is closed form (below). Where any step falls outside its
// class the whole integral declines: no part of a region is ever answered alone.
//
// ∫ xᵏ√H dx for H = αx² + βx + γ: with J_k = P_k·√H + C_k·W and W = ∫ dx/√H,
//   (k + 2)·α·J_k = xᵏ⁻¹·H^{3/2} − (k + ½)·β·J_{k−1} − (k − 1)·γ·J_{k−2},
//   J_0 = (2αx + β)√H/(4α) − Δ/(8α)·W,  Δ = β² − 4αγ   (DLMF 1.11.3 and its derivative).
//   W = −asin((2αx + β)/√Δ)/√(−α) for α < 0, and ln|2√α√H + 2αx + β|/√α for α > 0.
// For H = αx + β, w = H gives xᵏ = ((w − β)/α)ᵏ, so ∫ xᵏ√H dx = Σⱼ C(k,j)(−β)ᵏ⁻ʲ/αᵏ⁺¹ · 2Hʲ⁺¹√H/(2j + 3).

type Json = object | string | number;
class Decline extends Error {}
const fail = (): never => {
  throw new Decline();
};

/** A rational is written into the answer only when its parts are exact machine integers. */
const isSafe = (v: bigint): boolean => v >= -(2n ** 53n) && v <= 2n ** 53n;

const qJson = (a: Q): Json => {
  const { numerator: n, denominator: d } = a;
  if (!isSafe(n) || !isSafe(d)) return fail();
  return d === 1n ? Number(n) : ['Rational', Number(n), Number(d)];
};
const algJson = (z: Alg): Json => {
  if (qIsZero(z.b)) return qJson(z.a);
  const radical = ['Multiply', qJson(z.b), ['Sqrt', Number(z.d)]];
  return qIsZero(z.a) ? radical : ['Add', qJson(z.a), radical];
};

// ── Radical antiderivatives ────────────────────────────────────────────────────────────────

interface Antiderivative {
  readonly P: Poly; // coefficient of √H
  readonly C: Q; // coefficient of W (0 for degree ≤ 1)
}

/** ∫ B(x)·√H(x) dx = P·√H + C·W for H of degree ≤ 2 with rational coefficients. */
function radicalAntiderivative(B: Poly, H: Poly): Antiderivative {
  const deg = degree(H);
  if (deg <= 0) return { P: pIntegral(B), C: Q0 };
  if (deg === 1) {
    const [beta, alpha] = [H[0]!, H[1]!];
    let P: Poly = [];
    B.forEach((bk, k) => {
      for (let j = 0; j <= k; j++) {
        let binom = Q1;
        for (let i = 0; i < j; i++) binom = qMul(binom, q(k - i, i + 1));
        let pw = Q1;
        for (let i = 0; i < k - j; i++) pw = qMul(pw, qNeg(beta));
        let ap = Q1;
        for (let i = 0; i < k + 1; i++) ap = qMul(ap, alpha);
        const coef = qMul(qMul(bk, qDiv(qMul(binom, pw), ap)), q(2, 2 * j + 3));
        P = pAdd(P, pScale(pPow(H, j + 1), coef));
      }
    });
    return { P, C: Q0 };
  }
  const [gamma, beta, alpha] = [H[0]!, H[1]!, H[2]!];
  const delta = qSub(qMul(beta, beta), qMul(q(4), qMul(alpha, gamma)));
  const Ps: Poly[] = [];
  const Cs: Q[] = [];
  Ps[0] = pScale([beta, qMul(q(2), alpha)], qDiv(Q1, qMul(q(4), alpha)));
  Cs[0] = qNeg(qDiv(delta, qMul(q(8), alpha)));
  for (let k = 1; k < B.length; k++) {
    const den = qMul(q(k + 2), alpha);
    const half = qMul(q(2 * k + 1, 2), beta);
    const lower = k >= 2 ? qMul(q(k - 1), gamma) : Q0;
    let Pk = pSub(pMul(pPow([Q0, Q1], k - 1), H), pScale(Ps[k - 1]!, half));
    let Ck = qNeg(qMul(half, Cs[k - 1]!));
    if (k >= 2) {
      Pk = pSub(Pk, pScale(Ps[k - 2]!, lower));
      Ck = qSub(Ck, qMul(lower, Cs[k - 2]!));
    }
    Ps[k] = pScale(Pk, qDiv(Q1, den));
    Cs[k] = qDiv(Ck, den);
  }
  let P: Poly = [];
  let C = Q0;
  B.forEach((bk, k) => {
    P = pAdd(P, pScale(Ps[k]!, bk));
    C = qAdd(C, qMul(bk, Cs[k]!));
  });
  return { P, C };
}

/** Angle (in π) whose sine squared is s, for the exactly known sines 0, 1/2, √2/2, √3/2, 1. */
const SINE_SQUARED_TURNS: ReadonlyArray<readonly [Q, Q]> = [
  [Q0, Q0],
  [q(1, 4), q(1, 6)],
  [q(1, 2), q(1, 4)],
  [q(3, 4), q(1, 3)],
  [Q1, q(1, 2)],
];

/** asin(lin/√Δ), as a rational multiple of π when the sine is one of the exact values above. */
function asinOver(lin: Alg, delta: Q): Json {
  const square = algMul(lin, lin);
  if (square !== undefined && qIsZero(square.b)) {
    const ratio = qDiv(square.a, delta);
    const hit = SINE_SQUARED_TURNS.find(([s]) => qEq(s, ratio));
    if (hit !== undefined) {
      const sign = algValue(lin) < 0 ? -1 : 1;
      return qIsZero(hit[1])
        ? 0
        : ['Multiply', qJson(qMul(hit[1], q(sign))), 'Pi'];
    }
  }
  return ['Arcsin', ['Divide', algJson(lin), ['Sqrt', qJson(delta)]]];
}

/** The antiderivative's value at the algebraic point e, as a MathJSON term. */
function atEndpoint(e: Alg, H: Poly, anti: Antiderivative): Json {
  const h = algEvalPoly(H, e) ?? fail();
  const sqrtH: Json = qIsZero(h.a) && qIsZero(h.b) ? 0 : ['Sqrt', algJson(h)];
  const P = algEvalPoly(anti.P, e) ?? fail();
  const terms: Json[] = [['Multiply', algJson(P), sqrtH]];
  if (!qIsZero(anti.C)) {
    const [gamma, beta, alpha] = [H[0]!, H[1]!, H[2]!];
    const delta = qSub(qMul(beta, beta), qMul(q(4), qMul(alpha, gamma)));
    const lin = algEvalPoly([beta, qMul(q(2), alpha)], e) ?? fail();
    const W: Json =
      qSign(alpha) < 0
        ? [
            'Negate',
            ['Divide', asinOver(lin, delta), ['Sqrt', qJson(qNeg(alpha))]],
          ]
        : [
            'Divide',
            [
              'Ln',
              [
                'Abs',
                [
                  'Add',
                  ['Multiply', 2, ['Sqrt', qJson(alpha)], sqrtH],
                  algJson(lin),
                ],
              ],
            ],
            ['Sqrt', qJson(alpha)],
          ];
    terms.push(['Multiply', qJson(anti.C), W]);
  }
  return ['Add', ...terms];
}

// ── Integrating cells ─────────────────────────────────────────────────────────────────────────────────

type RS = readonly [Poly, Poly]; // A + B·s with s² = H

const rsMul = (a: RS, b: RS, H: Poly): RS => [
  pAdd(pMul(a[0], b[0]), pMul(pMul(a[1], b[1]), H)),
  pAdd(pMul(a[0], b[1]), pMul(a[1], b[0])),
];

/** Φ(curve) = Σⱼ fⱼ(x)·yʲ⁺¹/(j + 1) at y = u + w·s, as A + B·s. */
function primitiveAtCurve(f: BiPoly, c: Curve): RS {
  const y: RS = [c.u, c.w];
  let power: RS = y; // y^(j+1)
  let total: RS = [[], []];
  for (let j = 0; j < f.length; j++) {
    const k = q(1, j + 1);
    total = [
      pAdd(total[0], pScale(pMul(f[j]!, power[0]), k)),
      pAdd(total[1], pScale(pMul(f[j]!, power[1]), k)),
    ];
    power = rsMul(power, y, c.radicand);
  }
  return total;
}

interface Accumulator {
  poly: Poly;
  radicals: Map<string, { H: Poly; B: Poly }>;
}

function cellIntegrand(f: BiPoly, cell: Cell): Accumulator {
  const acc: Accumulator = { poly: [], radicals: new Map() };
  const add = (rs: RS, H: Poly, sign: Q): void => {
    acc.poly = pAdd(acc.poly, pScale(rs[0], sign));
    if (isZeroPoly(rs[1])) return;
    const key = pKey(H);
    const prev = acc.radicals.get(key) ?? { H, B: [] };
    acc.radicals.set(key, { H, B: pAdd(prev.B, pScale(rs[1], sign)) });
  };
  for (const { lo, hi } of cell.intervals) {
    add(primitiveAtCurve(f, hi), hi.radicand, Q1);
    add(primitiveAtCurve(f, lo), lo.radicand, q(-1));
  }
  return acc;
}

/** The integral over the reduced region, as MathJSON, or undefined when it declines. */
export function integrateReduction(
  f: BiPoly,
  cells: readonly Cell[],
  inner: boolean
): Json | undefined {
  try {
    const terms: Json[] = [];
    for (const cell of cells) {
      if (inner ? cell.intervals.length === 0 : !cell.inside) continue;
      if ('infinite' in cell.from || 'infinite' in cell.to) return undefined;
      const [a, b] = [cell.from.alg, cell.to.alg];
      const acc = inner
        ? cellIntegrand(f, cell)
        : {
            poly: f[0] ?? [],
            radicals: new Map<string, { H: Poly; B: Poly }>(),
          };
      const F = pIntegral(acc.poly);
      const value = (e: Alg): Json => {
        const parts: Json[] = [algJson(algEvalPoly(F, e) ?? fail())];
        for (const { H, B } of acc.radicals.values())
          parts.push(atEndpoint(e, H, radicalAntiderivative(B, H)));
        return ['Add', ...parts];
      };
      terms.push(['Subtract', value(b), value(a)]);
    }
    return terms.length === 0 ? 0 : ['Add', ...terms];
  } catch (error) {
    if (error instanceof Decline) return undefined;
    throw error;
  }
}

// ── The Integrate entry point ──────────────────────────────────────────────────────────────

const INFINITY: Record<string, 1 | -1> = {
  PositiveInfinity: 1,
  NegativeInfinity: -1,
};

/** The most variables of a region this reduction handles (x outer, y inner). */
const MAX_REGION_DIMENSION = 2;

function parseBound(bound: Expression): Bound | undefined {
  // The MathJSON of a variable named `PositiveInfinity` is that of the
  // constant. A bound that is not a constant is outside the reduction.
  const base = isFunction(bound, 'Negate') ? bound.op1 : bound;
  if (isSymbol(base) && isShadowedSymbol(base)) return undefined;
  const json = bound.json;
  if (typeof json === 'string' && json in INFINITY)
    return { infinite: INFINITY[json]! };
  if (
    Array.isArray(json) &&
    json[0] === 'Negate' &&
    json[1] === 'PositiveInfinity'
  )
    return { infinite: -1 };
  const p = toBiPoly(json, '', undefined);
  const c = p === undefined ? undefined : biTrim(p);
  return c !== undefined && c.length === 1 && c[0]!.length === 1
    ? { value: c[0]![0]! }
    : c !== undefined && c.length === 0
      ? { value: Q0 }
      : undefined;
}

/** Whether a number written with a decimal point or an exponent appears in the MathJSON. */
function hasFloatLiteral(json: Json): boolean {
  if (typeof json === 'number') return !Number.isInteger(json);
  if (Array.isArray(json)) return json.some(hasFloatLiteral);
  const num = (json as { num?: unknown } | null)?.num;
  return typeof num === 'string' && /[.eE]/.test(num);
}

/** Split the integrand into its Boole conditions and a polynomial factor. */
function splitBoole(
  body: Json,
  x: string,
  y: string | undefined
): { condition: Condition; f: BiPoly } | undefined {
  const factors =
    Array.isArray(body) && body[0] === 'Multiply'
      ? (body.slice(1) as Json[])
      : [body];
  const conditions: Condition[] = [];
  const rest: Json[] = [];
  for (const factor of factors) {
    if (Array.isArray(factor) && factor[0] === 'Boole' && factor.length === 2) {
      const c = toCondition(factor[1], x, y);
      if (c === undefined) return undefined;
      conditions.push(c);
    } else rest.push(factor);
  }
  if (conditions.length === 0) return undefined;
  const f = toBiPoly(rest.length === 0 ? 1 : ['Multiply', ...rest], x, y);
  if (f === undefined) return undefined;
  return {
    condition:
      conditions.length === 1
        ? conditions[0]!
        : { kind: 'and', args: conditions },
    f,
  };
}

/** Counted polynomial steps one integral may spend in expansion, decomposition and integration; past it the
 * integral declines. */
const WORK_BUDGET = 300_000;

/** ∫ Boole(condition)·f over a box, as MathJSON of the exact value, or undefined (the caller declines).
 * A reversed range is the negated integral over the swapped one. */
export function booleIntegralJson(
  body: Json,
  variables: readonly string[],
  bounds: readonly (readonly [Bound, Bound])[]
): Json | undefined {
  const [x, y] = variables;
  if (
    x === undefined ||
    variables.length > MAX_REGION_DIMENSION ||
    bounds.length !== variables.length
  )
    return undefined;
  let negate = false;
  const [xb, yb] = bounds.map(([lo, hi]): readonly [Bound, Bound] => {
    if (!(boundValue(lo) > boundValue(hi))) return [lo, hi];
    negate = !negate;
    return [hi, lo];
  });
  const exact = underBudget(WORK_BUDGET, () => {
    const split = splitBoole(body, x, y);
    if (split === undefined) return undefined;
    const reduction = reduceRegion(split.condition, {
      xLo: xb![0],
      xHi: xb![1],
      y: yb === undefined ? undefined : { lo: yb[0], hi: yb[1] },
    });
    if (!reduction.ok) return undefined;
    return integrateReduction(split.f, reduction.cells, y !== undefined);
  });
  return exact === undefined || !negate ? exact : ['Negate', exact];
}

/** The body of a function literal, without the `Block` of one expression that wraps it. */
function literalBody(fn: Expression): Expression {
  let body = isFunction(fn, 'Function') ? fn.op1 : fn;
  while (isFunction(body, 'Block') && body.nops === 1) body = body.op1;
  return body;
}

/**
 * `Integrate(f, limits…)` where the body of `f` is `Boole(condition)` times a polynomial, over one or two
 * finite or infinite limits: the exact value, or `undefined` when the integral is outside the reduction
 * (the caller then goes on as for any other integrand). A nested `Integrate(Integrate(f, y), x)`, which
 * is what `\int\int` parses to, is the multiple integral. A decimal literal in the integrand or a bound
 * gives a float result under `evaluate()`, as everywhere else.
 */
export function integrateBooleRegion(
  ce: ComputeEngine,
  integrand: Expression,
  limits: readonly Expression[],
  numericApproximation: boolean | undefined
): Expression | undefined {
  const names: string[] = [];
  const bounds: Array<readonly [Bound, Bound]> = [];
  let float = false;
  let [fn, level] = [integrand, limits];
  let body = literalBody(fn);
  // Outer limits come first, so the outermost variable is the x of the reduction.
  for (;;) {
    if (!isFunction(fn, 'Function') || level.length === 0) return undefined;
    const levelNames: string[] = [];
    for (const l of level) {
      if (!isFunction(l, 'Limits')) return undefined;
      const name = sym(l.op1);
      if (
        name === undefined ||
        name === 'Nothing' ||
        names.includes(name) ||
        levelNames.includes(name)
      )
        return undefined;
      const [a, b] = [parseBound(l.op2), parseBound(l.op3)];
      if (a === undefined || b === undefined) return undefined;
      float ||= hasFloatLiteral(l.op2.json) || hasFloatLiteral(l.op3.json);
      levelNames.push(name);
      bounds.push([a, b]);
    }
    const declared = fn.ops
      .slice(1)
      .map((p) => functionLiteralParameterName(p));
    if (
      declared.length !== levelNames.length ||
      !declared.every((n) => levelNames.includes(n))
    )
      return undefined;
    names.push(...levelNames);
    if (names.length > MAX_REGION_DIMENSION) return undefined;
    if (!isFunction(body, 'Integrate') || body.nops < 2) break;
    [fn, level] = [body.op1, body.ops.slice(1)];
    body = literalBody(fn);
  }
  float ||= hasFloatLiteral(body.json);
  const exact = booleIntegralJson(body.json, names, bounds);
  if (exact === undefined) return undefined;
  // The `Arcsin` of the closed form is in radians: it is rescaled to the engine's angular unit.
  const result = fromRadianConvention(ce.box(exact as never));
  return numericApproximation || float ? result.N() : result.evaluate();
}
