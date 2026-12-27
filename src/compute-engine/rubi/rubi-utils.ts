// Rubi predicate and utility layer — the section-1.1.1 cut
// (docs/rubi/RUBI.md §4C), with semantics transcribed from
// Rubi/IntegrationUtilityFunctions.m (see per-function notes).
//
// Two entry points, both interpreting raw corpus MathJSON over a binding
// environment:
//   evalCondition(json, env)  — three-valued-collapsed-to-boolean,
//                               FAIL-CLOSED: can't decide ⇒ false
//   build(json, env)          — construct the (boxed) RHS value; throws
//                               RuleFail when a utility can't apply, which
//                               makes the driver try the next rule.

import type { Expr as Expression, Json } from './types.js';
import type { IComputeEngine as ComputeEngine } from '../types-engine.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  shadowsLibraryName,
} from '../library-shadowing.js';
import { throwIfCallerCancellation } from '../../common/interruptible.js';
import { beginStoreGuard } from '../boxed-expression/store-guard.js';

import { expand } from '../boxed-expression/expand.js';
import { togetherReduced } from '../boxed-expression/factor.js';

import type { Env } from './match.js';
import { toTimesPower, recanonicalize } from './normal-form.js';
import { CUT_POWER, cutPower } from './principal-powers.js';

export class RuleFail extends Error {
  constructor(reason: string) {
    super(reason);
  }
}

export type Hooks = {
  /** recursive integration; null = could not integrate */
  int: (integrand: Expression) => Expression | null;
};

export type Ctx = {
  ce: ComputeEngine;
  env: Env;
  /** integration variable name */
  x: string;
  hooks: Hooks;
  /** driver-scoped caches (zeroQ/simplify results recur across rules:
   * every (a+bx)^m(c+dx)^n rule re-tests the same b·c−a·d expressions) */
  caches?: { zeroQ: Map<string, boolean>; simplify: Map<string, Expression> };
};

const fail = (why: string): never => {
  throw new RuleFail(why);
};

// ---------------------------------------------------------------------------
// Builder: corpus MathJSON + bindings → Expression
// ---------------------------------------------------------------------------

/** Structural ReplaceAll: return `u` with every subexpression structurally
 * equal to `target` replaced by `replacement` (Mathematica `u /. target ->
 * replacement`). Used by the general form of Rubi's `Subst` (see the Subst
 * case in build). If `target` does not occur, `u` is returned unchanged — a
 * safe outcome for the back-substitution rules, whose pre-substitution form
 * differs from the intended one only by a branch-constant offset in the log
 * argument (equal on the positive-real verification domain). */
function replaceSubexpr(
  u: Expression,
  target: Expression,
  replacement: Expression
): Expression {
  if (u.isSame(target)) return replacement;
  const ops = u.ops;
  if (!ops) return u;
  let changed = false;
  const newOps = ops.map((op) => {
    const r = replaceSubexpr(op, target, replacement);
    if (r !== op) changed = true;
    return r;
  });
  if (!changed) return u;
  return u.engine.function(u.operator, newOps);
}

export function build(json: Json, ctx: Ctx): Expression {
  const { ce, env } = ctx;
  if (typeof json === 'number') return ce.number(json);
  if (typeof json === 'string') {
    const bound = env.get(json);
    if (bound !== undefined) return bound;
    return ce.symbol(json);
  }
  const [head, ...args] = json;
  if (typeof head !== 'string') return fail('non-symbol head in RHS');

  switch (head) {
    case 'Int': {
      // Int[f, x] — recursive integration; an unsolved subproblem stays
      // inert (reduction formulas legitimately leave residual integrals).
      const f = build(args[0], ctx);
      return ctx.hooks.int(f) ?? ce._fn('Integrate', [f, ce.symbol(ctx.x)]);
    }
    case 'Subst': {
      // Subst[u, y, v]: integrate/transform u, then substitute y → v.
      // When u is itself Int[…], a failed inner integration fails the
      // rule (substituting into an inert integral is not useful).
      if (args.length !== 3) return fail('Subst arity');
      let u: Expression;
      if (Array.isArray(args[0]) && args[0][0] === 'Int') {
        const f = build((args[0] as Json[])[1], ctx);
        const F = ctx.hooks.int(f);
        // a residual inert Integrate inside F would have its integration
        // variable substituted too, producing a malformed integral
        if (F === null || F.has('Integrate'))
          return fail('Subst: inner Int unsolved');
        u = F;
      } else u = build(args[0], ctx);
      const v = build(args[2], ctx);
      // Rubi's Subst has two forms. The common one, Subst[u, x, v], has the
      // integration variable as its middle argument and substitutes x → v.
      // The general form Subst[u, expr, v] := u /. expr -> v replaces the
      // subexpression `expr` (a non-variable, e.g. the expanded log argument
      // c·dⁿ·(e+f·x)^{m·n}) with `v` — used by the 6 "power-in-log" /
      // radical back-substitution rules (1.1.3.1 #44/#45, 1.1.3.2 #103/#104,
      // 3.2.2 #15, 3.3 #60). Dispatching on args[1] here is essential:
      // substituting ctx.x for those compound middles rewrites `x` itself and
      // corrupts the antiderivative (spurious powers in the log argument).
      const target = build(args[1], ctx);
      if (target.symbol === ctx.x) return u.subs({ [ctx.x]: v }).evaluate();
      return replaceSubexpr(u, target, v).evaluate();
    }
    case 'Rational':
      // NOTE: ce.number() does not accept a MathJSON array (spins) — box
      return ce.expr(json as any);
    case CUT_POWER:
      // A power that cancels the branch cut of a special function (marked
      // by `markCutPowers` when the rule was compiled).
      return cutPower(ce, build(args[0], ctx), build(args[1], ctx));
    case 'List':
      return ce.function(
        'List',
        args.map((a) => build(a, ctx))
      );
  }

  const valueFn = VALUE_FNS[head];
  if (valueFn) return valueFn(args, ctx);
  if (PRED_FNS[head] || head === 'And' || head === 'Or' || head === 'Not')
    return ce.symbol(evalCondition(json, ctx) ? 'True' : 'False');

  // ordinary mathematical head (already CE-named by the translator)
  return ce.function(
    head,
    args.map((a) => build(a, ctx))
  );
}

// ---------------------------------------------------------------------------
// numeric helpers
// ---------------------------------------------------------------------------

/** real machine value of an expression, or null if not a real number */
function realNum(e: Expression): number | null {
  const n = e.N();
  if (!isNumber(n)) return null;
  const re = n.re;
  const im = n.im;
  if (typeof re !== 'number' || typeof im !== 'number') return null;
  if (!Number.isFinite(re) || im !== 0) return null;
  return re;
}

// ---------------------------------------------------------------------------
// rational collapse
//
// Several Rubi normalization rules (e.g. 1.1.1.2 #46) rewrite coefficients
// into nested rationals like c′ = b·c/(b·c−a·d) and rely on Mathematica's
// automatic Together to collapse follow-up guards (b/(b·c′−a·d′) = 1) so
// the terminating rule fires. CE's simplify has no multivariate rational
// cancellation, so without this the normalization rule refires on its own
// output until the cycle guard kills it.
// ---------------------------------------------------------------------------

function asNumDen(e: Expression): { num: Expression; den: Expression } {
  const ce = e.engine;
  const ops = e.ops;
  switch (e.operator) {
    case 'Divide': {
      const u = asNumDen(ops![0]);
      const v = asNumDen(ops![1]);
      return { num: u.num.mul(v.den), den: u.den.mul(v.num) };
    }
    case 'Negate': {
      const u = asNumDen(ops![0]);
      return { num: u.num.neg(), den: u.den };
    }
    case 'Multiply': {
      let num = ce.One;
      let den = ce.One;
      for (const op of ops!) {
        const r = asNumDen(op);
        num = num.mul(r.num);
        den = den.mul(r.den);
      }
      return { num, den };
    }
    case 'Add': {
      const rs = ops!.map(asNumDen);
      let den = ce.One;
      for (const r of rs) den = den.mul(r.den);
      let num = ce.Zero;
      for (let i = 0; i < rs.length; i++) {
        let t = rs[i].num;
        for (let j = 0; j < rs.length; j++) if (j !== i) t = t.mul(rs[j].den);
        num = num.add(t);
      }
      return { num, den };
    }
    case 'Subtract': {
      const u = asNumDen(ops![0]);
      const v = asNumDen(ops![1]);
      return {
        num: u.num.mul(v.den).sub(v.num.mul(u.den)),
        den: u.den.mul(v.den),
      };
    }
    case 'Power': {
      const k = ops![1].re;
      if (
        ops![1].isInteger &&
        typeof k === 'number' &&
        Number.isInteger(k) &&
        k !== 0 &&
        Math.abs(k) <= 6
      ) {
        const r = asNumDen(ops![0]);
        if (k > 0) return { num: r.num.pow(k), den: r.den.pow(k) };
        return { num: r.den.pow(-k), den: r.num.pow(-k) };
      }
      return { num: e, den: ce.One };
    }
    default:
      return { num: e, den: ce.One };
  }
}

/** If e is identically a rational constant p/q (a multivariate rational
 * identity, e.g. b/(b·(bc/(bc−ad)) − a·(bd/(bc−ad))) = 1), return that
 * constant; else null. Sample-then-verify: a numeric sample guesses the
 * constant, polynomial expansion verifies the identity exactly. */
function ratConstant(e: Expression): number | null {
  if (e.isNumberLiteral || leafCount(e) > 300) return null;
  const ce = e.engine;
  const { num, den } = asNumDen(e);
  if (den.isSame(ce.One)) return null;
  const n = expand(num);
  const d = expand(den);
  if (n.isSame(d)) return 1;
  // guess the ratio at a fixed generic assignment of the free symbols
  const assign: Record<string, number> = {};
  let i = 0;
  const POINTS = [1.37, 2.11, 0.59, 3.23, 1.93, 0.83, 2.71, 1.13];
  for (const s of new Set([...n.symbols, ...d.symbols]))
    assign[s] = POINTS[i++ % POINTS.length];
  const nv = realNum(n.subs(assign));
  const dv = realNum(d.subs(assign));
  if (nv === null || dv === null || dv === 0) return null;
  const c = nv / dv;
  // accept only small rationals (Rubi guard collapses are simple ratios)
  for (let q = 1; q <= 12; q++) {
    const p = Math.round(c * q);
    if (
      Math.abs(p) > 1000 ||
      Math.abs(c - p / q) > 1e-9 * Math.max(1, Math.abs(c))
    )
      continue;
    const diff = expand(n.mul(q).sub(d.mul(p)));
    if (diff.isSame(0)) return p / q;
    break;
  }
  return null;
}

// ---------------------------------------------------------------------------
// x-aware polynomial toolkit
//
// CE's polynomialDegree/getPolynomialCoefficients reject polynomials whose
// coefficients contain division by parameters (e.g. `d²/b·x²`), which is
// exactly what Rubi reduction RHSs produce. These versions treat any
// x-free subexpression as a coefficient.
// ---------------------------------------------------------------------------

export function polyDegreeX(u: Expression, x: string): number {
  if (!u.has(x)) return 0;
  if (u.symbol === x) return 1;
  const ops = u.ops;
  if (!ops) return -1;
  switch (u.operator) {
    case 'Add': {
      let m = 0;
      for (const t of ops) {
        const d = polyDegreeX(t, x);
        if (d < 0) return -1;
        m = Math.max(m, d);
      }
      return m;
    }
    case 'Multiply': {
      let s = 0;
      for (const t of ops) {
        const d = polyDegreeX(t, x);
        if (d < 0) return -1;
        s += d;
      }
      return s;
    }
    case 'Negate':
      return polyDegreeX(ops[0], x);
    case 'Subtract': {
      const d0 = polyDegreeX(ops[0], x);
      const d1 = polyDegreeX(ops[1], x);
      return d0 < 0 || d1 < 0 ? -1 : Math.max(d0, d1);
    }
    case 'Power': {
      const e = realNum(ops[1]);
      if (e === null || !Number.isInteger(e) || e < 0) return -1;
      const d = polyDegreeX(ops[0], x);
      return d < 0 ? -1 : d * e;
    }
    case 'Divide':
      return ops[1].has(x) ? -1 : polyDegreeX(ops[0], x);
  }
  return -1;
}

/** monomial decomposition: u = Σ coeff·x^deg, coefficients x-free.
 * Returns null when u is not a polynomial in x. */
function monomialsX(u: Expression, x: string): [Expression, number][] | null {
  const ce = u.engine;
  if (!u.has(x)) return [[u, 0]];
  if (u.symbol === x) return [[ce.One, 1]];
  const ops = u.ops;
  if (!ops) return null;
  switch (u.operator) {
    case 'Add': {
      const out: [Expression, number][] = [];
      for (const t of ops) {
        const m = monomialsX(t, x);
        if (m === null) return null;
        out.push(...m);
      }
      return out;
    }
    case 'Negate': {
      const m = monomialsX(ops[0], x);
      return m === null ? null : m.map(([c, d]) => [c.neg(), d]);
    }
    case 'Subtract': {
      const m0 = monomialsX(ops[0], x);
      const m1 = monomialsX(ops[1], x);
      if (m0 === null || m1 === null) return null;
      return [
        ...m0,
        ...m1.map(([c, d]) => [c.neg(), d] as [Expression, number]),
      ];
    }
    case 'Divide': {
      if (ops[1].has(x)) return null;
      const m = monomialsX(ops[0], x);
      return m === null ? null : m.map(([c, d]) => [c.div(ops[1]), d]);
    }
    case 'Power': {
      const e = realNum(ops[1]);
      if (e === null || !Number.isInteger(e) || e < 0) return null;
      if (ops[0].symbol === x) return [[ce.One, e]];
      // expand (base)^e and retry, guarding against non-expansion
      const ex: Expression = expand(u);
      if (ex.operator === 'Power' && ex.ops?.[0].isSame(ops[0])) return null;
      return monomialsX(ex, x);
    }
    case 'Multiply': {
      let acc: [Expression, number][] = [[ce.One, 0]];
      for (const f of ops) {
        const m = monomialsX(f, x);
        if (m === null) return null;
        const next: [Expression, number][] = [];
        for (const [c1, d1] of acc)
          for (const [c2, d2] of m) next.push([c1.mul(c2), d1 + d2]);
        if (next.length > 256) return null;
        acc = next;
      }
      return acc;
    }
  }
  return null;
}

/** ascending coefficient array, or null if not a polynomial in x */
export function polyCoeffsX(u: Expression, x: string): Expression[] | null {
  const ce = u.engine;
  const ms = monomialsX(u, x);
  if (ms === null) return null;
  const deg = ms.reduce((m, [, d]) => Math.max(m, d), 0);
  const coeffs: Expression[] = new Array(deg + 1).fill(ce.Zero);
  for (const [c, d] of ms) coeffs[d] = coeffs[d].add(c);
  return coeffs.map((c) => c.evaluate());
}

/** effective degree after dropping provably-zero leading coefficients */
function trimZeros(coeffs: Expression[]): Expression[] {
  let last = coeffs.length - 1;
  while (last > 0 && zeroQ(coeffs[last])) last--;
  return coeffs.slice(0, last + 1);
}

/** long division P / L over symbolic coefficients → [quotient, remainder] */
export function polyDivideX(
  P: Expression,
  L: Expression,
  x: string
): [Expression, Expression] | null {
  const ce = P.engine;
  const pc0 = polyCoeffsX(P, x);
  const lc0 = polyCoeffsX(L, x);
  if (pc0 === null || lc0 === null) return null;
  const lc = trimZeros(lc0);
  if (lc.length === 1 && zeroQ(lc[0])) return null; // division by zero
  let pc = trimZeros(pc0);
  const q: Expression[] = new Array(
    Math.max(0, pc.length - lc.length + 1)
  ).fill(ce.Zero);
  while (pc.length >= lc.length && !(pc.length === 1 && zeroQ(pc[0]))) {
    const shift = pc.length - lc.length;
    const lead = safeSimplify(pc[pc.length - 1].div(lc[lc.length - 1]));
    q[shift] = q[shift].add(lead);
    for (let i = 0; i < lc.length; i++)
      pc[shift + i] = pc[shift + i].sub(lead.mul(lc[i]));
    pc = trimZeros(pc.slice(0, pc.length - 1));
  }
  const X = ce.symbol(x);
  const toExpr = (cs: Expression[]): Expression => {
    const terms = cs
      .map((c, i) => (zeroQ(c) ? null : safeSimplify(c).mul(X.pow(i))))
      .filter((t): t is Expression => t !== null);
    if (terms.length === 0) return ce.Zero;
    if (terms.length === 1) return terms[0];
    return ce.function('Add', terms);
  };
  return [toExpr(q), toExpr(pc)];
}

// simplify() now respects the engine deadline (a `withTimeLimit` span), so runaway
// cases (radical-tower polynomial GCD) get interrupted instead of running
// for minutes. The cap is kept only as a fast-path skip for clearly
// oversized expressions (raised from the old correctness-trading 120).
const SIMPLIFY_LEAF_CAP = 500;

// module-level cache hooks, installed per top-level int() call by the
// driver (see installCaches); fall back to uncached when absent
let activeCaches: Ctx['caches'] | undefined;

export function installCaches(caches: Ctx['caches']): void {
  activeCaches = caches;
}

/** Snapshot the currently-installed caches so a re-entrant driver call can
 * restore the outer call's warm caches after installing its own (see the
 * native-rational fallback re-entry in driver.ts). */
export function getActiveCaches(): Ctx['caches'] | undefined {
  return activeCaches;
}

/** How many times `safeSimplify` returned an unsimplified form because a
 * cancellation cut the simplification short. A caller that caches a value
 * derived from `safeSimplify` (such as `zeroQ`) compares this count before
 * and after, and does not cache when it changed. */
let safeSimplifyCancellations = 0;

function safeSimplify(e: Expression): Expression {
  if (leafCount(e) > SIMPLIFY_LEAF_CAP) return e;
  const key = activeCaches ? e.toString() : '';
  const cached = activeCaches?.simplify.get(key);
  if (cached !== undefined) return cached;
  const t0 = Date.now();
  let r: Expression;
  let cancelled = false;
  const guard = beginStoreGuard();
  try {
    r = e.simplify();
  } catch (err) {
    // Deadline exceeded (CancellationError): fall back to the
    // unsimplified expression — same fail-closed behavior as the leaf cap.
    //
    // A timeout of the time span that encloses this call is not ours to
    // absorb: `checkDeadline` throws the cancellation of that span, so that
    // the span owner (the caller, or a Rubi span with its own catch) decides.
    // A cancellation labelled by a span that is not a Rubi span is also
    // thrown again. The name is checked instead of `instanceof`, because a
    // plugin bundle has its own copy of the `CancellationError` class. A
    // cancellation that is not a timeout (an abort, an iteration or
    // recursion limit) is thrown again too.
    if (err instanceof Error && err.name === 'CancellationError') {
      throwIfCallerCancellation(err, e.engine._deadlineFrame);
      const attribution = (err as { attribution?: string }).attribution;
      if (attribution !== undefined && !attribution.startsWith('rubi:'))
        throw err;
      cancelled = true;
      safeSimplifyCancellations += 1;
    }
    r = e;
  }
  const ms = Date.now() - t0;
  if (ms > 1000 && process.env.RUBI_DEBUG)
    console.error(`slow simplify ${ms}ms: ${e.toString().slice(0, 120)}`);
  // A result that a cancellation cut short depends on the time that was
  // left, so it is not cached: a later call with more time can simplify it.
  // Nor is a result computed while host code that does not state its purity
  // ran, or from a provisional answer (`store-guard.ts`): the simplification
  // evaluates constant calls of host operators.
  if (!cancelled && guard.allowsStore()) activeCaches?.simplify.set(key, r);
  return r;
}

/** Rubi PossibleZeroQ: canonical zero, simplified zero, or numerically ~0
 *
 * The `.N()` below must stay UNGATED — do not funnel it through
 * `numericValueOf`/`numberLiteralOf` (`boxed-expression/numerics.ts`), whose
 * `.unknowns` gate declines anything carrying a free variable. Deciding a
 * *symbolic* zero is this predicate's entire job, and `.N()` does it by
 * floating the exponents: `(⁴√b/⁴√a)² − √b/√a` numericizes to `0` (both terms
 * become `b^0.5·a^-0.5`) where `simplify()` sees nothing. Gating it made this
 * return `false` for a true zero and cost the R28a mixed-parity split its
 * closed form (integration-rules #544). Same reasoning for `posAux` below. */
export function zeroQ(d: Expression): boolean {
  if (d.isSame(0)) return true;
  const key = activeCaches ? d.toString() : '';
  const cached = activeCaches?.zeroQ.get(key);
  if (cached !== undefined) return cached;
  let result = false;
  const cancellationsBefore = safeSimplifyCancellations;
  const guard = beginStoreGuard();
  const s = safeSimplify(d);
  if (s.isSame(0)) result = true;
  else {
    const n = s.N();
    if (isNumber(n) && typeof n.re === 'number' && typeof n.im === 'number')
      result = Math.abs(n.re) < 1e-12 && Math.abs(n.im) < 1e-12;
  }
  // Do not cache a result computed from a simplification that a cancellation
  // cut short, or computed while host code that does not state its purity
  // ran (`.N()` and `simplify()` evaluate host operators), or from a
  // provisional answer (`store-guard.ts`).
  if (safeSimplifyCancellations === cancellationsBefore && guard.allowsStore())
    activeCaches?.zeroQ.set(key, result);
  return result;
}

function isLiteralInteger(e: Expression): boolean {
  return isNumber(e) && e.isInteger === true;
}
function isLiteralRational(e: Expression): boolean {
  return isNumber(e) && e.isRational === true;
}

/** literal rational → [numerator, denominator] as machine numbers */
function ratParts(e: Expression): [number, number] | null {
  if (!isLiteralRational(e)) return null;
  const num = e.numerator.re;
  const den = e.denominator.re;
  if (typeof num !== 'number' || typeof den !== 'number') return null;
  return [num, den];
}

/** Rubi NumericFactor/NonnumericFactors split of a term: the leading
 * rational coefficient and the remaining (non-numeric) factors. */
function splitNumericFactor(u: Expression): {
  coef: number;
  rest: Expression;
} {
  const ce = u.engine;
  const r = ratParts(u);
  if (r) return { coef: r[0] / r[1], rest: ce.One };
  if (u.operator === 'Negate' && u.ops) {
    const inner = splitNumericFactor(u.ops[0]);
    return { coef: -inner.coef, rest: inner.rest };
  }
  if (u.operator === 'Multiply' && u.ops) {
    let coef = 1;
    const rest: Expression[] = [];
    for (const f of u.ops) {
      const fr = ratParts(f);
      if (fr) coef *= fr[0] / fr[1];
      else rest.push(f);
    }
    return {
      coef,
      rest:
        rest.length === 0
          ? ce.One
          : rest.length === 1
            ? rest[0]
            : ce.function('Multiply', rest),
    };
  }
  return { coef: 1, rest: u };
}

/** Rubi SumSimplerAuxQ — recursion over (expanded) sum terms:
 * - v a sum: every term of v is rational or aux-simpler wrt u
 * - u a sum: some term of u is aux-simpler wrt v
 * - both terms: v ≠ 0, same non-numeric factors, and the numeric-factor
 *   ratio nf(u)/nf(v) < −1/2 (or = −1/2 with nf(u) < 0) */
function sumSimplerAuxQ(u: Expression, v: Expression): boolean {
  if (v.operator === 'Add' && v.ops)
    return v.ops.every((t) => isLiteralRational(t) || sumSimplerAuxQ(u, t));
  if (u.operator === 'Add' && u.ops)
    return u.ops.some((t) => sumSimplerAuxQ(t, v));
  if (v.isSame(0)) return false;
  const su = splitNumericFactor(u);
  const sv = splitNumericFactor(v);
  if (!su.rest.isSame(sv.rest)) return false;
  const q = su.coef / sv.coef;
  return q < -0.5 || (q === -0.5 && su.coef < 0);
}

// ---------------------------------------------------------------------------
// Predicates — FAIL-CLOSED (undecidable ⇒ false)
// ---------------------------------------------------------------------------

type PredFn = (args: Json[], ctx: Ctx) => boolean;

export function evalCondition(json: Json, ctx: Ctx): boolean {
  if (typeof json === 'string') {
    if (json === 'True') return true;
    if (json === 'False') return false;
    // SimplifyFlag and friends — not in steps mode
    return fail(`bare symbol condition '${json}'`);
  }
  if (!Array.isArray(json)) return fail('non-predicate condition');
  const [head, ...args] = json;
  if (head === 'And') return args.every((a) => evalCondition(a, ctx));
  if (head === 'Or') return args.some((a) => evalCondition(a, ctx));
  if (head === 'Not') return !evalCondition(args[0], ctx);
  if (head === 'If') {
    const branch = evalCondition(args[0], ctx) ? args[1] : args[2];
    return branch === undefined ? false : evalCondition(branch, ctx);
  }
  const f = PRED_FNS[head as string];
  if (!f) return fail(`unimplemented predicate ${head}`);
  return f(args, ctx);
}

/** Identify the first failing conjunct of a condition (for trace census).
 * Returns a short head-path like "Not(GtQ)" or "IntLinearQ". */
export function findFailingConjunct(json: Json, ctx: Ctx): string {
  try {
    if (Array.isArray(json)) {
      const [head, ...args] = json;
      if (head === 'And') {
        for (const a of args)
          if (!evalCondition(a, ctx)) return findFailingConjunct(a, ctx);
        return 'And(?)';
      }
      if (head === 'Or') {
        // all disjuncts failed; report the first's diagnosis
        return `Or(${args.length === 0 ? '?' : findFailingConjunct(args[0], ctx)})`;
      }
      if (head === 'Not') {
        const inner = args[0];
        const ih = Array.isArray(inner) ? String(inner[0]) : String(inner);
        return `Not(${ih})`;
      }
      return String(head);
    }
    return String(json);
  } catch (e) {
    return `throw:${String(e).slice(0, 40)}`;
  }
}

/** u − v for binary EqQ/NeQ, or just u for the unary form (compare to 0). */
function eqDelta(args: Json[], ctx: Ctx): Expression {
  const u = build(args[0], ctx);
  return args.length >= 2 ? u.sub(build(args[1], ctx)) : u;
}

const PRED_FNS: Record<string, PredFn> = {
  // FreeQ[u, x] / FreeQ[{u1, u2, …}, x]
  FreeQ: (args, ctx) => {
    const targets =
      Array.isArray(args[0]) && args[0][0] === 'List'
        ? (args[0] as Json[]).slice(1)
        : [args[0]];
    return targets.every((t) => !build(t, ctx).has(ctx.x));
  },

  // InertTrigFreeQ[u] := FreeQ of every inert trig head (sin/cos/…). Gates the
  // Chapter-4 dispatch rules that must only fire on a fully inert working form.
  InertTrigFreeQ: (args, ctx) => !hasInertTrig(build(args[0], ctx)),

  // FalseQ[u] := u === False. A predicate sub-expression collapses to the
  // True/False symbol when built (build() dispatches PRED_FNS that way), so a
  // structural identity check suffices.
  FalseQ: (args, ctx) => build(args[0], ctx).symbol === 'False',

  // TrueQ[u] := u === True (WL: True only when u is literally the symbol True).
  // The Chapter-2 rules gate on TrueQ[$UseGamma]: $UseGamma is unset (a global
  // defaulting to False), so TrueQ[$UseGamma] is False and the
  // Not[TrueQ[$UseGamma]] ExpandIntegrand branch fires (the Gamma-form branch is
  // its $UseGamma=True counterpart). Without this the whole Px·Fᵛ
  // polynomial×exponential family fails closed on an unimplemented predicate.
  TrueQ: (args, ctx) => build(args[0], ctx).symbol === 'True',

  // InverseFunctionFreeQ[u, x] := u contains no inverse function, logarithm,
  // hypergeometric, or calculus head involving x.
  InverseFunctionFreeQ: (args, ctx) =>
    inverseFunctionFreeQ(build(args[0], ctx), ctx.x),

  // FunctionOfQ[v, u, x, pure?] — gates the trig-substitution rules 4.7.5
  // #15–#34: is u a (pure) function of the trig substitution variable v?
  // Restricted to the pure sin/cos/tan/cot targets this slice handles (the
  // 4-arg `…,True` form); declines (false) otherwise. See substFor below.
  FunctionOfQ: (args, ctx) => {
    const pure = args.length >= 4 && args[3] === 'True';
    return functionOfQ(
      ctx.ce,
      build(args[0], ctx),
      build(args[1], ctx),
      ctx.x,
      pure
    );
  },

  // FunctionOfExponentialQ[u, x] — u is a function of a single F^v (F constant,
  // v linear in x) with an explicit exponential present. Gates the master
  // exponential-substitution rule 2.3#97.
  FunctionOfExponentialQ: (args, ctx) =>
    functionOfExponentialQ(build(args[0], ctx), ctx.x),

  // HyperbolicQ[u] — u's head is a hyperbolic function (Sinh/Cosh/…). Used by
  // the Chapter-6 dispatch and the FunctionOfExponential hyperbolic branch.
  HyperbolicQ: (args, ctx) =>
    HYPERBOLIC_HEADS.has(build(args[0], ctx).operator),

  // EqQ[u, v] := PossibleZeroQ[u - v]; NeQ is its negation. Rubi also
  // defines the unary forms EqQ[u] := PossibleZeroQ[u] (test u == 0) and
  // NeQ[u] := !PossibleZeroQ[u], used e.g. by 1.2.1.4#11 (NeQ[e²−4df]) and
  // 1.2.4.2#4 (EqQ[m+1/2]) — handle the missing second operand as 0.
  EqQ: (args, ctx) => zeroQ(eqDelta(args, ctx)),
  NeQ: (args, ctx) => !zeroQ(eqDelta(args, ctx)),

  // GtQ/LtQ/GeQ/LeQ: real-number comparisons (2- and 3-arg chained);
  // symbolic operands ⇒ false (Rubi's RealNumberQ gate, Refine omitted)
  GtQ: (args, ctx) => cmpChain(args, ctx, (a, b) => a > b),
  LtQ: (args, ctx) => cmpChain(args, ctx, (a, b) => a < b),
  GeQ: (args, ctx) => cmpChain(args, ctx, (a, b) => a >= b),
  LeQ: (args, ctx) => cmpChain(args, ctx, (a, b) => a <= b),

  IntegerQ: (args, ctx) => isLiteralInteger(build(args[0], ctx).evaluate()),
  IntegersQ: (args, ctx) =>
    args.every((a) => isLiteralInteger(build(a, ctx).evaluate())),
  // RationalQ: literal integer or rational (each argument)
  RationalQ: (args, ctx) =>
    args.every((a) => isLiteralRational(build(a, ctx).evaluate())),
  // FractionQ: literal Rational with denominator ≠ 1 (each argument)
  FractionQ: (args, ctx) =>
    args.every((a) => {
      const e = build(a, ctx).evaluate();
      return isLiteralRational(e) && e.isInteger === false;
    }),
  // HalfIntegerQ[u__] := every argument is a Rational with denominator 2
  // (i.e. an odd multiple of 1/2). Gates the 5.1.3/5.1.4 arcsin power rules
  // that reduce (d+e·x²)^p with p a half-integer. (IntegrationUtilityFunctions.m)
  HalfIntegerQ: (args, ctx) =>
    args.every((a) => {
      const r = ratParts(build(a, ctx).evaluate());
      return r !== null && Math.abs(r[1]) === 2;
    }),

  // IGtQ[u,n] := IntegerQ[u] && u > n, and family
  IGtQ: (args, ctx) => intCmp(args, ctx, (a, b) => a > b),
  ILtQ: (args, ctx) => intCmp(args, ctx, (a, b) => a < b),
  IGeQ: (args, ctx) => intCmp(args, ctx, (a, b) => a >= b),
  ILeQ: (args, ctx) => intCmp(args, ctx, (a, b) => a <= b),

  // PosQ/NegQ — sign heuristics (Rubi PosAux); symbols count as positive
  PosQ: (args, ctx) => posQ(safeSimplify(build(args[0], ctx))),
  NegQ: (args, ctx) => {
    const u = safeSimplify(build(args[0], ctx));
    return !posQ(u) && !zeroQ(u);
  },

  // PolyQ[u, x] / PolyQ[u, x, n] / PolyQ[u, x^k] — the x^k form means
  // "polynomial in x^k": only exponents divisible by k. (Treating it as
  // plain poly-in-x made 1.1.2.11#4 fire on −2b−K·x, whose tail the
  // PolynomialQuotient by x² then silently discarded — dropped ArcTanh
  // terms in the 1.1.1.6 #19/#38/#39 family.)
  PolyQ: (args, ctx) => {
    const u = build(args[0], ctx);
    const v = build(args[1], ctx);
    if (v.symbol === ctx.x) {
      const deg = polyDegreeX(u, ctx.x);
      if (args.length === 2) return deg >= 0;
      const n = realNum(build(args[2], ctx));
      if (n === null || deg !== n) return false;
      const coeffs = polyCoeffsX(u, ctx.x);
      return coeffs !== null && !coeffs[deg].evaluate().isSame(0);
    }
    if (v.operator === 'Power' && v.ops && v.ops[0].symbol === ctx.x) {
      const k = realNum(v.ops[1]);
      if (k === null || !Number.isInteger(k) || k < 1) return false;
      const coeffs = polyCoeffsX(u, ctx.x);
      if (coeffs === null) return false;
      if (!coeffs.every((c, i) => i % k === 0 || c.isSame(0) || zeroQ(c)))
        return false;
      if (args.length === 2) return true;
      const n = realNum(build(args[2], ctx));
      const t = trimZeros(coeffs);
      return n !== null && t.length - 1 === k * n;
    }
    // PolyQ[u, v] for an arbitrary expression v — unsupported, fail closed
    return false;
  },
  LinearQ: (args, ctx) => mapList(args[0], ctx, (u) => linearQ(u, ctx)),
  // LinearMatchQ: matches the *literal* form a. + b.*x (stricter than
  // LinearQ, which allows anything that simplifies to linear)
  LinearMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => linearMatchQ(u, ctx)),
  MonomialQ: (args, ctx) => mapList(args[0], ctx, (u) => monomialQ(u, ctx)),

  // SimplerQ[u, v] — is u simpler than v (drives canonical swaps);
  // transcribed integer/fraction cases, leaf-count fallback
  SimplerQ: (args, ctx) =>
    simplerQ(build(args[0], ctx).evaluate(), build(args[1], ctx).evaluate()),

  // SumSimplerQ[u, v] — is u+v simpler than u (reduction direction);
  // exact transcription of Rubi's definition (rational case + the
  // SumSimplerAuxQ recursion over expanded sum terms), so symbolic
  // reductions like SumSimplerQ[-m-2, 1] hold (−m−1 is simpler)
  SumSimplerQ: (args, ctx) => {
    const u = build(args[0], ctx).evaluate();
    const v = build(args[1], ctx).evaluate();
    const ur = realNum(u);
    const vr = realNum(v);
    if (
      ur !== null &&
      vr !== null &&
      isLiteralRational(u) &&
      isLiteralRational(v)
    ) {
      if (vr === 0) return false;
      return vr > 0 ? ur < -1 : ur >= -vr;
    }
    return sumSimplerAuxQ(expand(u), expand(v));
  },

  // IntLinearQ[a,b,c,d,m,n,x] — gate for (a+bx)^m(c+dx)^n reductions:
  // IntegerQ[m] || IntegerQ[n] || IntegersQ[3m,3n] || IntegersQ[4m,4n] ||
  // IntegersQ[2m,2n] || IntegersQ[m+n] (Rubi 4.17 definition)
  IntLinearQ: (args, ctx) => {
    const m = build(args[4], ctx).evaluate();
    const n = build(args[5], ctx).evaluate();
    const ints = (k: number): boolean =>
      isLiteralInteger(m.mul(k).evaluate()) &&
      isLiteralInteger(n.mul(k).evaluate());
    return (
      isLiteralInteger(m) ||
      isLiteralInteger(n) ||
      ints(3) ||
      ints(4) ||
      ints(2) ||
      isLiteralInteger(m.add(n).evaluate())
    );
  },

  // The inverse substitutions test r_.*f_^w_ with an x-independent base f.
  // This is distinct from the algebraic constant-times-product predicate.
  MatchQ: (args, ctx) => {
    const u = build(args[0], ctx);
    const pattern = args[1];
    if (Array.isArray(pattern) && pattern[0] === 'Condition') {
      const body = pattern[1];
      const guard = pattern[2];
      if (
        Array.isArray(body) &&
        body[0] === 'Multiply' &&
        body.length === 3 &&
        Array.isArray(body[1]) &&
        body[1][0] === 'BlankOptional' &&
        Array.isArray(body[2]) &&
        body[2][0] === 'Power' &&
        Array.isArray(body[2][1]) &&
        body[2][1][0] === 'Blank' &&
        Array.isArray(body[2][2]) &&
        body[2][2][0] === 'Blank' &&
        Array.isArray(guard) &&
        guard[0] === 'FreeQ' &&
        guard[1] === body[2][1][1]
      ) {
        const factors = u.operator === 'Multiply' ? u.ops! : [u];
        return factors.some(
          (factor) =>
            factor.operator === 'Power' &&
            factor.op1 !== undefined &&
            !factor.op1.has(ctx.x)
        );
      }
    }
    if (u.operator !== 'Multiply' || !u.ops) return false;
    return u.ops.some((op) => !op.has(ctx.x));
  },

  // --- binomial/trinomial form predicates (BinomialParts et al.) ---

  // BinomialQ[u, x] / BinomialQ[u, x, n] (first arg may be a List)
  BinomialQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => {
      const p = binomialPartsX(u, ctx.x);
      if (p === null) return false;
      if (args.length < 3) return true;
      return zeroQ(p.n.sub(build(args[2], ctx)));
    }),
  TrinomialQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => {
      if (trinomialPartsX(u, ctx.x) === null) return false;
      if (quadraticQX(u, ctx.x)) return false;
      // Not[MatchQ[u, w_^2 /; BinomialQ[w,x]]]
      if (
        u.operator === 'Power' &&
        u.ops &&
        realNum(u.ops[1]) === 2 &&
        binomialPartsX(u.ops[0], ctx.x) !== null
      )
        return false;
      return true;
    }),
  GeneralizedBinomialQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => genBinomialPartsX(u, ctx.x) !== null),
  GeneralizedTrinomialQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => genTrinomialPartsX(u, ctx.x) !== null),
  QuadraticQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => quadraticQX(u, ctx.x)),
  PolynomialQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => polyDegreeX(u, ctx.x) >= 0),

  BinomialMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => binomialMatchQ(u, ctx.x)),
  QuadraticMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => quadraticMatchQ(u, ctx.x)),
  TrinomialMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => trinomialMatchQ(u, ctx.x)),
  GeneralizedBinomialMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => genBinomialMatchQ(u, ctx.x)),
  GeneralizedTrinomialMatchQ: (args, ctx) =>
    mapList(args[0], ctx, (u) => genTrinomialMatchQ(u, ctx.x)),

  // LinearPairQ[u,v,x] — u,v linear, u ≠ x, u/v constant in x
  LinearPairQ: (args, ctx) => {
    const x = ctx.x;
    const u = build(args[0], ctx);
    const v = build(args[1], ctx);
    if (polyDegreeX(u, x) !== 1 || polyDegreeX(v, x) !== 1) return false;
    if (zeroQ(u.sub(ctx.ce.symbol(x)))) return false;
    const uc = polyCoeffsX(u, x);
    const vc = polyCoeffsX(v, x);
    if (uc === null || vc === null) return false;
    return zeroQ(uc[0].mul(vc[1]).sub(uc[1].mul(vc[0])));
  },

  PseudoBinomialQ: (args, ctx) =>
    pseudoBinomialPartsX(build(args[0], ctx), ctx.x) !== null,
  PseudoBinomialPairQ: (args, ctx) => {
    const p1 = pseudoBinomialPartsX(build(args[0], ctx), ctx.x);
    if (p1 === null) return false;
    const p2 = pseudoBinomialPartsX(build(args[1], ctx), ctx.x);
    if (p2 === null) return false;
    return (
      p1.n === p2.n &&
      (p1.c.isSame(p2.c) || zeroQ(p1.c.sub(p2.c))) &&
      (p1.d.isSame(p2.d) || zeroQ(p1.d.sub(p2.d)))
    );
  },

  // --- integrability gates (defined in the Rubi rule files) ---

  // IntBinomialQ — 3 arities: [a,b,c,n,m,p,x], [a,b,c,d,n,p,q,x],
  // [a,b,c,d,e,m,n,p,q,x]
  IntBinomialQ: (args, ctx) => {
    const ce = ctx.ce;
    const v = args.map((a) => build(a, ctx));
    const third = ce.expr(['Rational', 1, 3]) as Expression;
    const half = ce.expr(['Rational', 1, 2]) as Expression;
    if (args.length === 7) {
      const [, , , n, m, p] = v;
      return (
        igtQE(p, 0) ||
        (isLiteralRational(m.evaluate()) && intsQE(n, p.mul(2))) ||
        intQE(safeSimplify(m.add(1).div(n).add(p))) ||
        ((eqNum(n, 2) || eqNum(n, 4)) && intsQE(m.mul(2), p.mul(4))) ||
        (eqNum(n, 2) && intQE(p.mul(6)) && (intQE(m) || intQE(m.sub(p)))) ||
        (eqNum(n, 3) && intQE(m) && intQE(safeSimplify(m.add(1).div(n).add(p))))
      );
    }
    if (args.length === 8) {
      const [a, b, c, d, n, p, q] = v;
      return (
        intsQE(p, q) ||
        igtQE(p, 0) ||
        igtQE(q, 0) ||
        ((eqNum(n, 2) || eqNum(n, 4)) &&
          (intsQE(p, q.mul(4)) || intsQE(p.mul(4), q))) ||
        (eqNum(n, 2) &&
          (intsQE(p.mul(2), q.mul(2)) ||
            (intsQE(p.mul(3), q) && zeroQ(b.mul(c).add(a.mul(d).mul(3)))) ||
            (intsQE(p, q.mul(3)) && zeroQ(b.mul(c).mul(3).add(a.mul(d)))))) ||
        (eqNum(n, 3) && (intsQE(p.add(third), q) || intsQE(q.add(third), p))) ||
        (eqNum(n, 3) &&
          (intsQE(p.add(third.mul(2)), q) || intsQE(q.add(third.mul(2)), p)) &&
          zeroQ(b.mul(c).add(a.mul(d))))
      );
    }
    if (args.length === 10) {
      const [a, b, c, d, , m, n, p, q] = v;
      const bc = b.mul(c);
      const ad = a.mul(d);
      return (
        intsQE(p, q) ||
        igtQE(p, 0) ||
        igtQE(q, 0) ||
        (eqNum(n, 2) &&
          (intsQE(m, p.mul(2), q.mul(2)) ||
            intsQE(m.mul(2), p, q.mul(2)) ||
            intsQE(m.mul(2), p.mul(2), q))) ||
        (eqNum(n, 4) && (intsQE(m, p, q.mul(2)) || intsQE(m, p.mul(2), q))) ||
        (eqNum(n, 2) &&
          intsQE(m.div(2), p.add(third), q) &&
          (zeroQ(bc.add(ad.mul(3))) || zeroQ(bc.sub(ad.mul(9))))) ||
        (eqNum(n, 2) &&
          intsQE(m.div(2), q.add(third), p) &&
          (zeroQ(ad.add(bc.mul(3))) || zeroQ(ad.sub(bc.mul(9))))) ||
        (eqNum(n, 3) &&
          intsQE(m.add(-1).div(3), q, p.sub(half)) &&
          (zeroQ(bc.sub(ad.mul(4))) ||
            zeroQ(bc.add(ad.mul(8))) ||
            zeroQ(
              bc
                .pow(2)
                .sub(a.mul(b).mul(c).mul(d).mul(20))
                .sub(a.pow(2).mul(d.pow(2)).mul(8))
            ))) ||
        (eqNum(n, 3) &&
          intsQE(m.add(-1).div(3), p, q.sub(half)) &&
          (zeroQ(bc.mul(4).sub(ad)) ||
            zeroQ(bc.mul(8).add(ad)) ||
            zeroQ(
              bc
                .pow(2)
                .mul(8)
                .add(a.mul(b).mul(c).mul(d).mul(20))
                .sub(a.pow(2).mul(d.pow(2)))
            ))) ||
        (eqNum(n, 3) &&
          (intsQE(m, q, p.mul(3)) || intsQE(m, p, q.mul(3))) &&
          zeroQ(bc.add(ad))) ||
        (eqNum(n, 3) &&
          (intsQE(m.add(2).div(3), p.add(third.mul(2)), q) ||
            intsQE(m.add(2).div(3), q.add(third.mul(2)), p))) ||
        (eqNum(n, 3) &&
          (intsQE(m.div(3), p.add(third), q) ||
            intsQE(m.div(3), q.add(third), p)))
      );
    }
    return false;
  },

  // IntQuadraticQ[a,b,c,d,e,m,p,x] — (d+e·x)^m (a+b·x+c·x²)^p gate
  IntQuadraticQ: (args, ctx) => {
    const v = args.map((a) => build(a, ctx));
    const [a, b, c, d, e, m, p] = v;
    const third = ctx.ce.expr(['Rational', 1, 3]) as Expression;
    const k = (j: number, l: number, r: number) =>
      c
        .pow(2)
        .mul(d.pow(2))
        .add(b.mul(c).mul(d).mul(e).mul(j))
        .add(b.pow(2).mul(e.pow(2)).mul(l))
        .add(a.mul(c).mul(e.pow(2)).mul(r));
    return (
      intQE(p) ||
      igtQE(m, 0) ||
      intsQE(m.mul(2), p.mul(2)) ||
      intsQE(m, p.mul(4)) ||
      (intsQE(m, p.add(third)) && (zeroQ(k(-1, 1, -3)) || zeroQ(k(-1, -2, 9))))
    );
  },

  // --- sqrt-form predicates ---

  NiceSqrtQ: (args, ctx) => {
    const u = build(args[0], ctx).evaluate();
    if (isLiteralRational(u)) return (realNum(u) ?? 0) > 0;
    return niceSqrtAux(u);
  },
  FractionalPowerFactorQ: (args, ctx) => fracPowerFactorQ(build(args[0], ctx)),
  SimplerSqrtQ: (args, ctx) =>
    simplerSqrtQ(
      build(args[0], ctx).evaluate(),
      build(args[1], ctx).evaluate()
    ),

  // --- function-class predicates ---

  RationalFunctionQ: (args, ctx) => rationalFnQ(build(args[0], ctx), ctx.x),
  AlgebraicFunctionQ: (args, ctx) =>
    algebraicFnQ(
      build(args[0], ctx),
      ctx.x,
      args.length > 2 ? evalCondition(args[2], ctx) : false
    ),

  // --- WL structural/numeric builtins used in rule conditions ---

  SumQ: (args, ctx) => {
    const u = build(args[0], ctx);
    return u.operator === 'Add' || u.operator === 'Subtract';
  },
  NonsumQ: (args, ctx) => {
    const u = build(args[0], ctx);
    return u.operator !== 'Add' && u.operator !== 'Subtract';
  },
  // ProductQ[u] := u is a Times expression (IntegrationUtilityFunctions.m).
  ProductQ: (args, ctx) => build(args[0], ctx).operator === 'Multiply',
  // MemberQ[{e1,…,en}, u] := u is structurally one of the list elements.
  // Chapter-3 uses it to test whether a captured head F is an inverse
  // trig/hyperbolic function (ArcSin/ArcCos/ArcSinh/ArcCosh).
  MemberQ: (args, ctx) => {
    const list = args[0];
    if (!Array.isArray(list) || list[0] !== 'List') return false;
    const elem = build(args[1], ctx);
    return (list as Json[]).slice(1).some((e) => build(e, ctx).isSame(elem));
  },
  // IntegralFreeQ[u] := u contains no inert integral node
  // (IntegrationUtilityFunctions.m: FreeQ of Int/Integral/Unintegrable/
  // CannotIntegrate). Gates a Chapter-3 rule on its IntHide result closing.
  IntegralFreeQ: (args, ctx) => !build(args[0], ctx).has('Integrate'),
  AtomQ: (args, ctx) => !build(args[0], ctx).ops,
  OddQ: (args, ctx) => {
    const r = realNum(build(args[0], ctx).evaluate());
    return r !== null && Number.isInteger(r) && Math.abs(r % 2) === 1;
  },
  EvenQ: (args, ctx) => {
    const r = realNum(build(args[0], ctx).evaluate());
    return r !== null && Number.isInteger(r) && r % 2 === 0;
  },
  // raw relational heads (older Rubi guards; symbolic operands ⇒ false)
  Less: (args, ctx) => cmpChain(args, ctx, (a, b) => a < b),
  Greater: (args, ctx) => cmpChain(args, ctx, (a, b) => a > b),
  LessEqual: (args, ctx) => cmpChain(args, ctx, (a, b) => a <= b),
  GreaterEqual: (args, ctx) => cmpChain(args, ctx, (a, b) => a >= b),
  Equal: (args, ctx) => cmpChain(args, ctx, (a, b) => a === b),
  Unequal: (args, ctx) => cmpChain(args, ctx, (a, b) => a !== b),
};

// IntegerQ-style helpers over built expressions (IntBinomialQ/IntQuadraticQ)
function intQE(e: Expression): boolean {
  return isLiteralInteger(e.evaluate());
}
function intsQE(...es: Expression[]): boolean {
  return es.every(intQE);
}
function igtQE(e: Expression, k: number): boolean {
  const ev = e.evaluate();
  return isLiteralInteger(ev) && (realNum(ev) ?? -Infinity) > k;
}
function eqNum(e: Expression, k: number): boolean {
  const r = realNum(e.evaluate());
  return r !== null ? r === k : zeroQ(e.sub(e.engine.number(k)));
}

/** Rubi QuadraticQ (scalar case): PolyQ[u,x,2] and not a pure c·x² */
function quadraticQX(u: Expression, x: string): boolean {
  const c = polyCoeffsX(u, x);
  if (c === null) return false;
  const t = trimZeros(c);
  if (t.length !== 3) return false;
  return !(t[0].isSame(0) && t[1].isSame(0));
}

function cmpChain(
  args: Json[],
  ctx: Ctx,
  cmp: (a: number, b: number) => boolean
): boolean {
  // numeric first; fall back to simplification (symbolic ratios like
  // b/(b·c−a·d) after a normalization step can simplify to a number —
  // several Rubi guards rely on this to stop rule refiring), then to
  // multivariate rational collapse (nested-rational identities that
  // Mathematica's automatic Together would have flattened)
  const vals = args.map((a) => {
    const e = build(a, ctx);
    return realNum(e) ?? realNum(safeSimplify(e)) ?? ratConstant(e);
  });
  for (let i = 0; i + 1 < vals.length; i++) {
    const a = vals[i];
    const b = vals[i + 1];
    if (a === null || b === null || !cmp(a, b)) return false;
  }
  return true;
}

function intCmp(
  args: Json[],
  ctx: Ctx,
  cmp: (a: number, b: number) => boolean
): boolean {
  const u = build(args[0], ctx).evaluate();
  if (!isLiteralInteger(u)) return false;
  const a = realNum(u);
  const b = realNum(build(args[1], ctx));
  return a !== null && b !== null && cmp(a, b);
}

// Rubi PosAux (sign heuristic): numbers by value; symbols positive;
// products multiply signs; sums take the first term; even powers positive.
function posAux(u: Expression): boolean {
  const r = realNum(u);
  if (r !== null) return r > 0;
  const n = u.N();
  if (isNumber(n) && typeof n.re === 'number' && typeof n.im === 'number') {
    return n.re !== 0 ? n.re > 0 : n.im > 0;
  }
  if (u.symbol) return true;
  if (u.operator === 'Power' && u.ops) {
    const e = u.ops[1];
    if (isLiteralInteger(e)) {
      const k = realNum(e);
      return k !== null && k % 2 === 0 ? true : posAux(u.ops[0]);
    }
    return true;
  }
  if (u.operator === 'Multiply' && u.ops)
    return u.ops.reduce((sign, op) => (posAux(op) ? sign : !sign), true);
  // Quotients follow the same sign algebra as products. Without this case
  // −1/b (canonical ["Divide", -1, "b"]) fell through to the default
  // `true`, so PosQ[a/b] mis-routed ∫1/(a+b·x²) to the ArcTan rule where
  // the ArcTanh rule applies — a SIGN-FLIPPED antiderivative (3 of the 4
  // "solved-wrong" results in the 1.1.1 sample).
  if (u.operator === 'Divide' && u.ops)
    return posAux(u.ops[0]) === posAux(u.ops[1]);
  if (u.operator === 'Negate' && u.ops) return !posAux(u.ops[0]);
  // Rubi: PosAux[u_ + v_] := PosAux[First[u]] — but First[] under
  // MATHEMATICA's Plus ordering: terms compare by their sorted symbol
  // sequence read from the END (reverse-lexicographic), constants first,
  // numeric coefficients ignored. Examples that pin this down: x + y + x·y
  // (y before x·y), and b·c − a·d ≡ Plus[b·c, −a·d] (b·c first, because
  // c < d at the last position) — which is why Rubi sources write the
  // discriminant as b·c − a·d and treat it as having "positive form".
  // CE's canonical order differs, which mis-routed branch-sensitive
  // rules (∫1/√(a+b·x⁴) NegQ vs PosQ chains).
  if (u.operator === 'Add' && u.ops) return posAux(mmaFirstTerm(u.ops));
  return true;
}

/** Rubi PosQ[u] := PosAux[TogetherSimplify[u]] — the Together step is
 * semantic, not cosmetic: PosAux[a − bc/d] has First = a (positive form)
 * while the together'd (a·d − b·c)/d has First = −b·c (negative form).
 * Emulated with the asNumDen/expand rational normalizer. */
function posQ(e: Expression): boolean {
  try {
    const { num, den } = asNumDen(e);
    if (den.isSame(e.engine.One)) return posAux(expand(num));
    return posAux(expand(num)) === posAux(expand(den));
  } catch {
    return posAux(e);
  }
}

function mmaFirstTerm(ops: readonly Expression[]): Expression {
  let best: Expression | null = null;
  let bestKey: string[] = [];
  for (const op of ops) {
    const key = mmaTermKey(op);
    if (best === null || mmaKeyLess(key, bestKey)) {
      best = op;
      bestKey = key;
    }
  }
  return best!;
}

/** sorted symbol leaves of a term, reversed (MMA compares monomials from
 * their trailing factor) */
function mmaTermKey(e: Expression): string[] {
  const syms: string[] = [];
  collectSymbolLeaves(e, syms);
  syms.sort();
  syms.reverse();
  return syms;
}

function mmaKeyLess(a: string[], b: string[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return a.length < b.length;
}

function collectSymbolLeaves(e: Expression, out: string[]): void {
  if (e.symbol) {
    out.push(e.symbol);
    return;
  }
  // monomial degree matters: a·d² keys as [a,d,d] (else it compares
  // equal-prefix-shorter against b·c·d and steals First[] from it)
  if (e.operator === 'Power' && e.ops) {
    const k = e.ops[1].re;
    if (e.ops[1].isInteger && typeof k === 'number' && k > 1 && k <= 16) {
      const inner: string[] = [];
      collectSymbolLeaves(e.ops[0], inner);
      for (let i = 0; i < k; i++) out.push(...inner);
      return;
    }
  }
  if (e.ops) for (const op of e.ops) collectSymbolLeaves(op, out);
}

function mapList(arg: Json, ctx: Ctx, f: (u: Expression) => boolean): boolean {
  const items =
    Array.isArray(arg) && arg[0] === 'List' ? (arg as Json[]).slice(1) : [arg];
  return items.every((a) => f(build(a, ctx)));
}

function linearQ(u: Expression, ctx: Ctx): boolean {
  return polyDegreeX(u, ctx.x) === 1;
}

// literal a. + b.*x shape (no Together-normalization)
function linearMatchQ(u: Expression, ctx: Ctx): boolean {
  const x = ctx.x;
  const isBX = (t: Expression): boolean => {
    if (t.symbol === x) return true;
    return (
      t.operator === 'Multiply' &&
      !!t.ops &&
      t.ops.filter((o) => o.symbol === x).length === 1 &&
      t.ops.every((o) => o.symbol === x || !o.has(x))
    );
  };
  if (!u.has(x)) return false;
  if (isBX(u)) return true;
  return (
    u.operator === 'Add' &&
    !!u.ops &&
    u.ops.filter((t) => !t.has(x)).length === u.ops.length - 1 &&
    u.ops.some((t) => isBX(t))
  );
}

function monomialQ(u: Expression, ctx: Ctx): boolean {
  const x = ctx.x;
  if (u.symbol === x) return true;
  if (u.operator === 'Power' && u.ops)
    return u.ops[0].symbol === x && !u.ops[1].has(x);
  if (u.operator === 'Multiply' && u.ops)
    return (
      u.ops.filter((o) => o.has(x)).length === 1 &&
      u.ops.every((o) => !o.has(x) || monomialQ(o, ctx))
    );
  return false;
}

// Rubi SimplerQ — integer < fraction < complex < everything; ties by
// magnitude; non-numbers by leaf count.
function simplerQ(u: Expression, v: Expression): boolean {
  if (isLiteralInteger(u)) {
    if (!isLiteralInteger(v)) return true;
    const a = realNum(u)!;
    const b = realNum(v)!;
    if (a === b) return false;
    if (a === -b) return b < 0;
    return Math.abs(a) < Math.abs(b);
  }
  if (isLiteralInteger(v)) return false;
  const ur = ratParts(u);
  const vr = ratParts(v);
  if (ur) {
    if (!vr) return true;
    if (ur[1] === vr[1]) return Math.abs(ur[0]) < Math.abs(vr[0]);
    return ur[1] < vr[1];
  }
  if (vr) return false;
  return leafCount(u) < leafCount(v);
}

function leafCount(e: Expression): number {
  if (!e.ops) return 1;
  return 1 + e.ops.reduce((s, op) => s + leafCount(op), 0);
}

// ---------------------------------------------------------------------------
// Binomial/trinomial decomposition (Rubi BinomialParts/TrinomialParts and
// the generalized/pseudo variants) — see IntegrationUtilityFunctions.m.
// All return null where Rubi returns False (fail-closed).
// ---------------------------------------------------------------------------

/** Rt[u, n] = RtAux[TogetherSimplify[u], n] — Rubi's canonical n-th root.
 * RtAux DISTRIBUTES the root over products/quotients and pairs sign flips
 * with negative-form sum factors. This composition is branch-unsound in
 * general; it is exactly Mathematica's principal-branch rendering, which
 * Rubi's rules rely on so that paired complex factors cancel phases (the
 * elliptic branch-phase cluster: e^{iπ/4} errors came from taking the root
 * of the whole quotient instead of the split). */
function rtExpr(u: Expression, n: number | Expression): Expression {
  const ce = u.engine;
  const nn = typeof n === 'number' ? ce.number(n) : n;
  const nv = realNum(nn);
  // ≈ TogetherSimplify. The cancellation runs after the simplification, and
  // only on a product or a quotient: put back over a common denominator, a
  // sum that `simplify` spread out would be split into more roots and the
  // answer would grow (1.2.1.3 #1475 went from 6,562 to 17,264 leaves).
  const s = safeSimplify(u);
  const v = rtFactors(s).length > 1 ? togetherCancel(s) : s;
  if (nv === null || !Number.isInteger(nv) || nv < 1)
    return v.pow(ce.One.div(nn)).evaluate();
  return rtAux(v, nv);
}

/** Mathematica `Together`: put each sum over a common denominator and cancel
 * the common factors of the numerator and the denominator, at every level of
 * products, quotients and integer powers. `RtAux` splits the root over the
 * factors of the result, so a factor that cancels must be gone first: the
 * argument `−((c·f² − d·f·p)/(c·f − d·p))·(f·g − h·p)/(f·h)` of a rule-#42
 * root is `(h·p − f·g)/h`, and split without the cancellation it gave the
 * product `√(f·g − h·p)·√(−f)/(√f·√h)`, the negative of the root when
 * `f·g − h·p < 0` (CE-2018). */
function togetherCancel(u: Expression): Expression {
  if (leafCount(u) > SIMPLIFY_LEAF_CAP) return u;
  const deep = (e: Expression): Expression => {
    const ops = e.ops;
    if (!ops) return e;
    switch (e.operator) {
      case 'Add':
        return togetherReduced(e.engine.function('Add', ops.map(deep)));
      case 'Multiply':
        return ops.map(deep).reduce((a, b) => a.mul(b));
      case 'Divide':
        return deep(ops[0]).div(deep(ops[1]));
      case 'Negate':
        return deep(ops[0]).neg();
      case 'Power':
        return ops[1].isInteger === true ? deep(ops[0]).pow(ops[1]) : e;
      default:
        return e;
    }
  };
  try {
    return togetherReduced(deep(u));
  } catch (err) {
    if (err instanceof Error && err.name === 'CancellationError') throw err;
    return u;
  }
}

/** literal principal root u^(1/n) (Rubi NthRoot) */
function nthRoot(u: Expression, n: number): Expression {
  const ce = u.engine;
  if (n === 1) return u;
  return u.pow(ce.expr(['Rational', 1, n]) as Expression).evaluate();
}

/** True when `e` holds the imaginary unit or a number that is not real. */
function hasNonRealNumber(e: Expression): boolean {
  if (isLibraryConstant(e, 'ImaginaryUnit')) return true;
  if (isNumber(e)) return e.isComplex;
  return (e.ops ?? []).some(hasNonRealNumber);
}

/** flatten Multiply/Divide/Negate into a factor list (denominator factors
 * become synthetic Power(f, −1) so the RtAux power/odd-exponent logic
 * sees them) */
function rtFactors(u: Expression): Expression[] {
  const ce = u.engine;
  const out: Expression[] = [];
  const walk = (e: Expression, inv: boolean): void => {
    if (e.operator === 'Multiply' && e.ops) {
      for (const f of e.ops) walk(f, inv);
      return;
    }
    if (e.operator === 'Divide' && e.ops) {
      walk(e.ops[0], inv);
      walk(e.ops[1], !inv);
      return;
    }
    if (e.operator === 'Negate' && e.ops) {
      out.push(ce.NegativeOne);
      walk(e.ops[0], inv);
      return;
    }
    // unit factors regenerate the same product after canonical mul
    // (1/(d·w) → [1, d⁻¹, w⁻¹] → pull 1 → rest re-canonicalizes to u) —
    // skip them in either position
    if (e.isSame(1)) return;
    if (!inv) {
      out.push(e);
      return;
    }
    if (e.operator === 'Power' && e.ops)
      out.push(ce._fn('Power', [e.ops[0], e.ops[1].neg()]));
    else out.push(ce._fn('Power', [e, ce.NegativeOne]));
  };
  walk(u, false);
  return out;
}

const productOf = (ce: ComputeEngine, fs: Expression[]): Expression =>
  fs.length === 0
    ? ce.One
    : fs.length === 1
      ? fs[0]
      : fs.reduce((p, f) => p.mul(f));

// Rubi NegQ[u] over a term (negative form per the PosAux heuristics)
function negFormQ(u: Expression): boolean {
  return !posQ(u) && !zeroQ(u);
}

/** sum terms of a base (Add/Subtract), through odd literal powers
 * (Rubi SumBaseQ companions); null when not a sum base */
function sumBaseTerms(u: Expression): Expression[] | null {
  if (u.operator === 'Add' || u.operator === 'Subtract') return sumTermsX(u);
  if (u.operator === 'Power' && u.ops) {
    const k = realNum(u.ops[1]);
    if (k !== null && Number.isInteger(k) && Math.abs(k % 2) === 1)
      return sumBaseTerms(u.ops[0]);
  }
  return null;
}
const sumBaseQ = (u: Expression): boolean => sumBaseTerms(u) !== null;
const negSumBaseQ = (u: Expression): boolean => {
  const ts = sumBaseTerms(u);
  return ts !== null && negFormQ(mmaFirstTerm(ts));
};
const allNegTermQ = (u: Expression): boolean => {
  const ts = sumBaseTerms(u);
  if (ts !== null) return ts.every(negFormQ);
  return negFormQ(u);
};
const someNegTermQ = (u: Expression): boolean => {
  const ts = sumBaseTerms(u);
  if (ts !== null) return ts.some(negFormQ);
  return negFormQ(u);
};
const atomBaseQ = (u: Expression): boolean => {
  if (!u.ops) return true;
  if (u.operator === 'Power' && u.ops) {
    const k = realNum(u.ops[1]);
    if (k !== null && Number.isInteger(k) && Math.abs(k % 2) === 1)
      return atomBaseQ(u.ops[0]);
  }
  return false;
};

/** Rubi RtAux[u, n] (TrigSquare and the complex-integer basis case
 * omitted — not exercised by Chapter 1) */
let rtAuxDepth = 0;
function rtAux(u: Expression, n: number): Expression {
  // recursion backstop: the WL definition recurses through rewritten
  // forms whose CE canonicalizations can re-create each other — fall
  // back to the literal principal root rather than overflow
  if (rtAuxDepth > 40) {
    if (process.env.RUBI_DEBUG_RT)
      console.error(`rtAux depth cap: ${u.toString().slice(0, 120)}`);
    return nthRoot(u, n);
  }
  rtAuxDepth++;
  try {
    return rtAuxBody(u, n);
  } finally {
    rtAuxDepth--;
  }
}

function rtAuxBody(u: Expression, n: number): Expression {
  const ce = u.engine;
  // PowerQ: base^(exp/n)
  if (u.operator === 'Power' && u.ops)
    return u.ops[0].pow(u.ops[1].div(n)).evaluate();
  if (u.operator === 'Sqrt' && u.ops)
    return u.ops[0]
      .pow((ce.expr(['Rational', 1, 2]) as Expression).div(n))
      .evaluate();
  if (u.operator === 'Root' && u.ops && realNum(u.ops[1]) !== null)
    return u.ops[0].pow(ce.One.div(u.ops[1]).div(n)).evaluate();

  const fs = rtFactors(u);
  if (fs.length > 1) {
    // GtQ/LtQ-style numeric value (covers exact irrationals like √2)
    const numVal = (f: Expression): number | null => {
      const r = realNum(f.evaluate());
      if (r !== null) return Number.isFinite(r) ? r : null;
      const nv = f.N();
      if (isNumber(nv) && typeof nv.re === 'number' && !nv.isComplex)
        return Number.isFinite(nv.re) ? nv.re : null;
      return null;
    };
    // 1. pull a provably-positive factor out
    const iPos = fs.findIndex((f) => {
      const r = numVal(f);
      return r !== null && r > 0;
    });
    if (iPos >= 0)
      return rtAux(fs[iPos], n).mul(
        rtAux(
          productOf(
            ce,
            fs.filter((_, i) => i !== iPos)
          ),
          n
        )
      );
    // An even root is split no further over a factor that holds a non-real
    // number: the principal root of the product is taken whole.
    // `√(z·w) = √z·√w` can fail by a sign for complex `z` and `w`, and two
    // roots of one value that reach `Rt` in two forms (`−(b·e − a·f)/d` and
    // `−(b·c − a·d)/d` of 1.1.1.3 #42, equal after #43 normalizes its
    // integrand) were split differently: for `√(a + b·x)/√(1 + x²)` the
    // antiderivative was the negative of the correct one when `a > b`
    // (CE-2390). An odd root keeps the sign steps below.
    if (n % 2 === 0 && fs.some(hasNonRealNumber)) return nthRoot(u, n);
    // 2. a numeric-negative factor
    const iNeg = fs.findIndex((f) => {
      const r = numVal(f);
      return r !== null && r < 0;
    });
    if (iNeg >= 0) {
      const c = fs[iNeg];
      const rest = fs.filter((_, i) => i !== iNeg);
      if (c.isSame(-1)) {
        // single inverted power: -1/w^k → 1/RtAux[-w^k] — push the sign
        // inside the inversion. The sign applies to the power, not to its
        // base (Rubi's `-v[[1]]^(-v[[2]])`): for an even k, (-w)^k = w^k
        // drops it, and Rt[-1/c², 2] came out 1/c instead of the imaginary
        // 1/Rt[-c², 2].
        if (rest.length === 1 && rest[0].operator === 'Power' && rest[0].ops) {
          const [w, k] = rest[0].ops;
          const kv = realNum(k);
          if (kv !== null && kv < 0)
            return ce.One.div(rtAux(w.pow(-kv).neg().evaluate(), n));
        }
        if (rest.length > 1) {
          // pair the -1 with the best sum-base factor
          const pickBy = (...preds: ((f: Expression) => boolean)[]): number => {
            for (const p of preds) {
              const i = rest.findIndex(p);
              if (i >= 0) return i;
            }
            return -1;
          };
          let i = -1;
          if (rest.some(sumBaseQ))
            i = pickBy(
              (f) => sumBaseQ(f) && allNegTermQ(f),
              (f) => negSumBaseQ(f),
              (f) => sumBaseQ(f) && someNegTermQ(f),
              sumBaseQ
            );
          if (i < 0) i = pickBy(atomBaseQ);
          if (i < 0) i = 0;
          return rtAux(rest[i].neg().evaluate(), n).mul(
            rtAux(
              productOf(
                ce,
                rest.filter((_, j) => j !== i)
              ),
              n
            )
          );
        }
        // -1 · single non-power factor
        if (n % 2 === 1) return rtAux(productOf(ce, rest), n).neg();
        return nthRoot(u, n);
      }
      // c < 0, c ≠ -1: RtAux[-c]·RtAux[-rest]
      return rtAux(c.neg().evaluate(), n).mul(
        rtAux(productOf(ce, rest).neg().evaluate(), n)
      );
    }
    // 3./4. double sign-flip pairings across two sum-base factors
    const iAll = fs.findIndex((f) => sumBaseQ(f) && allNegTermQ(f));
    if (iAll >= 0 && fs.some((f, i) => i !== iAll && sumBaseQ(f))) {
      const rest = productOf(
        ce,
        fs.filter((_, i) => i !== iAll)
      );
      return rtAux(fs[iAll].neg().evaluate(), n).mul(
        rtAux(rest.neg().evaluate(), n)
      );
    }
    const iNegSum = fs.findIndex(negSumBaseQ);
    if (iNegSum >= 0 && fs.some((f, i) => i !== iNegSum && negSumBaseQ(f))) {
      const rest = productOf(
        ce,
        fs.filter((_, i) => i !== iNegSum)
      );
      return rtAux(fs[iNegSum].neg().evaluate(), n).mul(
        rtAux(rest.neg().evaluate(), n)
      );
    }
    // 5. distribute the root over every factor
    return productOf(
      ce,
      fs.map((f) => rtAux(f, n))
    );
  }

  // non-product
  const r = realNum(u);
  if (n % 2 === 1 && r !== null && r < 0)
    return rtAux(u.neg().evaluate(), n).neg();
  if (n % 2 === 1 && negFormQ(u) && posQ(safeSimplify(u.neg())))
    return rtAux(safeSimplify(u.neg()), n).neg();
  return nthRoot(u, n);
}

/** structural monomial split u = coef·x^exp (coef and exp x-free; exp may
 * be symbolic). No expansion — mirrors Mathematica's literal matching of
 * a_.*x_^n_. terms over CE canonical form (Divide/Negate/Sqrt present). */
function monoPartsX(
  u: Expression,
  x: string
): { coef: Expression; exp: Expression } | null {
  const ce = u.engine;
  if (!u.has(x)) return { coef: u, exp: ce.Zero };
  if (u.symbol === x) return { coef: ce.One, exp: ce.One };
  const ops = u.ops;
  if (!ops) return null;
  switch (u.operator) {
    case 'Power': {
      if (ops[1].has(x)) return null;
      if (ops[0].symbol === x) return { coef: ce.One, exp: ops[1] };
      const k = realNum(ops[1]);
      if (k !== null && Number.isInteger(k)) {
        const m = monoPartsX(ops[0], x);
        if (m !== null)
          return {
            coef: m.coef.pow(k).evaluate(),
            exp: m.exp.mul(k).evaluate(),
          };
      }
      return null;
    }
    case 'Sqrt':
      if (ops[0].symbol === x)
        return { coef: ce.One, exp: ce.expr(['Rational', 1, 2]) };
      return null;
    case 'Root': {
      if (ops[0].symbol === x && !ops[1].has(x))
        return { coef: ce.One, exp: ce.One.div(ops[1]).evaluate() };
      return null;
    }
    case 'Negate': {
      const m = monoPartsX(ops[0], x);
      return m === null ? null : { coef: m.coef.neg(), exp: m.exp };
    }
    case 'Multiply': {
      let coef = ce.One;
      let exp: Expression = ce.Zero;
      for (const f of ops) {
        if (!f.has(x)) {
          coef = coef.mul(f);
          continue;
        }
        const m = monoPartsX(f, x);
        if (m === null) return null;
        coef = coef.mul(m.coef);
        exp = exp.add(m.exp);
      }
      return { coef: coef.evaluate(), exp: exp.evaluate() };
    }
    case 'Divide': {
      const mn = monoPartsX(ops[0], x);
      const md = monoPartsX(ops[1], x);
      if (mn === null || md === null) return null;
      return {
        coef: mn.coef.div(md.coef).evaluate(),
        exp: mn.exp.sub(md.exp).evaluate(),
      };
    }
  }
  return null;
}

/** flatten a sum into its terms (Add/Subtract/Negate normalized) */
function sumTermsX(u: Expression): Expression[] {
  if (u.operator === 'Add' && u.ops) return u.ops.flatMap(sumTermsX);
  if (u.operator === 'Subtract' && u.ops)
    return [...sumTermsX(u.ops[0]), ...sumTermsX(u.ops[1]).map((t) => t.neg())];
  if (u.operator === 'Negate' && u.ops)
    return sumTermsX(u.ops[0]).map((t) => t.neg());
  return [u];
}

/** group the structural sum terms of u into (exponent → summed coefficient)
 * classes; null when some term is not a structural monomial in x */
function monoClassesX(
  u: Expression,
  x: string
): { exp: Expression; coef: Expression }[] | null {
  const classes: { exp: Expression; coef: Expression }[] = [];
  for (const t of sumTermsX(u)) {
    const m = monoPartsX(t, x);
    if (m === null) return null;
    const cls = classes.find(
      (c) => c.exp.isSame(m.exp) || zeroQ(c.exp.sub(m.exp))
    );
    if (cls) cls.coef = cls.coef.add(m.coef).evaluate();
    else classes.push({ exp: m.exp, coef: m.coef });
  }
  return classes.filter((c) => !c.coef.isSame(0));
}

type BinParts = { a: Expression; b: Expression; n: Expression };
type TriParts = {
  a: Expression;
  b: Expression;
  c: Expression;
  n: Expression;
};

/** Rubi BinomialParts[u,x] → {a,b,n} with u ≡ a + b·x^n (n ≠ 0, b ≠ 0) */
function binomialPartsX(u: Expression, x: string): BinParts | null {
  const ce = u.engine;
  if (!u.has(x)) return null;

  // polynomial branch (Rubi: Exponent/Coefficient, auto-expands; on
  // failure does NOT fall through to the structural branches)
  const coeffs = polyCoeffsX(u, x);
  if (coeffs !== null) {
    const nz: number[] = [];
    for (let i = 1; i < coeffs.length; i++)
      if (!coeffs[i].isSame(0) && !zeroQ(coeffs[i])) nz.push(i);
    if (nz.length !== 1) return null;
    return { a: coeffs[0], b: coeffs[nz[0]], n: ce.number(nz[0]) };
  }

  // structural monomial b·x^n (symbolic/fractional exponent)
  const m = monoPartsX(u, x);
  if (m !== null)
    return m.exp.isSame(0) ? null : { a: ce.Zero, b: m.coef, n: m.exp };

  const ops = u.ops;
  if (!ops) return null;
  switch (u.operator) {
    case 'Negate': {
      const p = binomialPartsX(ops[0], x);
      return p === null
        ? null
        : { a: p.a.neg().evaluate(), b: p.b.neg().evaluate(), n: p.n };
    }
    case 'Divide': {
      if (ops[1].has(x)) return null;
      const p = binomialPartsX(ops[0], x);
      return p === null
        ? null
        : {
            a: p.a.div(ops[1]).evaluate(),
            b: p.b.div(ops[1]).evaluate(),
            n: p.n,
          };
    }
    case 'Multiply': {
      let scale = ce.One;
      const parts: BinParts[] = [];
      for (const f of ops) {
        if (!f.has(x)) {
          scale = scale.mul(f);
          continue;
        }
        const p = binomialPartsX(f, x);
        if (p === null) return null;
        parts.push(p);
      }
      if (parts.length === 0) return null;
      let acc: BinParts | null = parts[0];
      for (let i = 1; i < parts.length && acc !== null; i++)
        acc = combineBinProduct(acc, parts[i]);
      if (acc === null) return null;
      return {
        a: scale.mul(acc.a).evaluate(),
        b: scale.mul(acc.b).evaluate(),
        n: acc.n,
      };
    }
    case 'Add':
    case 'Subtract': {
      let constA = ce.Zero;
      let acc: BinParts | null = null;
      for (const t of sumTermsX(u)) {
        if (!t.has(x)) {
          constA = constA.add(t);
          continue;
        }
        const p = binomialPartsX(t, x);
        if (p === null) return null;
        if (acc === null) acc = p;
        else if (zeroQ(acc.n.sub(p.n)))
          acc = {
            a: acc.a.add(p.a).evaluate(),
            b: acc.b.add(p.b).evaluate(),
            n: acc.n,
          };
        else return null;
      }
      if (acc === null) return null;
      return { a: acc.a.add(constA).evaluate(), b: acc.b, n: acc.n };
    }
  }
  return null;
}

/** Rubi FunctionOfLog[u,x] → {f, v, n} with u ≡ f(Log[v]), v = a·x^n (n≠0), or
 * null. Faithful port of IntegrationUtilityFunctions.m FunctionOfLog: detects
 * that u is a function of a single Log[a·x^n], returning the substituted body
 * f (each Log[a·x^n] leaf → the substitution variable x), the log argument v,
 * and the exponent n. Every Log leaf must share the same argument v; a bare
 * integration variable outside a log, or any calculus head, fails closed
 * (null). Drives the 3.5 `∫F(Log[a·x^n]) [/x]` rules (Miscellaneous
 * logarithms), whose reduction is `1/n·Subst[∫f dx, x, Log[v]]`. */
/** Integer power of x appearing as a factor of a single product term (0 if x
 * is not a monomial factor, e.g. it sits inside Log). */
function xPowerOfTerm(t: Expression, x: string): number {
  if (t.symbol === x) return 1;
  if (t.operator === 'Negate' && t.ops) return xPowerOfTerm(t.ops[0], x);
  if (t.operator === 'Power' && t.ops) {
    if (t.ops[0].symbol !== x) return 0;
    const e = t.ops[1].re;
    return typeof e === 'number' && Number.isInteger(e) && e > 0 ? e : 0;
  }
  if (t.operator === 'Multiply' && t.ops)
    return t.ops.reduce((s, f) => s + xPowerOfTerm(f, x), 0);
  return 0;
}

/** Signed x-power of a single monomial term (negative for a `1/x^k` /
 * `Divide(_, x^k)` term). Unlike `xPowerOfTerm`, it does NOT clamp negatives to
 * 0 — used to detect and clear the residual negative powers that `(x±1/x)^n`
 * folds leave when the hyperbolic power is ≥ 2 (R30). */
function xPowerOfTermSigned(t: Expression, x: string): number {
  if (t.symbol === x) return 1;
  if (t.operator === 'Negate' && t.ops) return xPowerOfTermSigned(t.ops[0], x);
  if (t.operator === 'Power' && t.ops) {
    if (t.ops[0].symbol !== x) return 0;
    const e = t.ops[1].re;
    return typeof e === 'number' && Number.isInteger(e) ? e : 0;
  }
  if (t.operator === 'Divide' && t.ops)
    return xPowerOfTermSigned(t.ops[0], x) - xPowerOfTermSigned(t.ops[1], x);
  if (t.operator === 'Multiply' && t.ops)
    return t.ops.reduce((s, f) => s + xPowerOfTermSigned(f, x), 0);
  return 0;
}

/** Signed minimum x-power over the additive terms of e (can be negative). */
function minXPowerSigned(e: Expression, x: string): number {
  const terms = e.operator === 'Add' && e.ops ? e.ops : [e];
  let m = Infinity;
  for (const t of terms) m = Math.min(m, xPowerOfTermSigned(t, x));
  return Number.isFinite(m) ? m : 0;
}

/** Minimum power of x dividing every additive term of e (0 if some term is
 * x-free as a monomial). */
function minXPower(e: Expression, x: string): number {
  const terms = e.operator === 'Add' && e.ops ? e.ops : [e];
  let m = Infinity;
  for (const t of terms) {
    m = Math.min(m, xPowerOfTerm(t, x));
    if (m <= 0) return 0;
  }
  return Number.isFinite(m) ? m : 0;
}

/** Cancel the common x^k monomial factor between numerator and denominator —
 * the rational cancellation Mathematica's `Cancel[x*u]` performs but CE's
 * `simplify` does not (e.g. x/(x+x·Log²) → 1/(1+Log²)). Scoped to the
 * FunctionOfLog entry point (the 3.5 `∫F(Log[a·x^n])/x` rules always feed it
 * `Cancel[x*u]`). Divides each additive term by x^k structurally. */
function cancelCommonXPower(e: Expression, x: string): Expression {
  const { num, den } = asNumDen(e);
  const k = Math.min(minXPower(num, x), minXPower(den, x));
  if (k <= 0) return e;
  const ce = e.engine;
  const xk = ce.function('Power', [ce.symbol(x), ce.number(k)]);
  const divTerms = (u: Expression): Expression => {
    const terms = u.operator === 'Add' && u.ops ? u.ops : [u];
    const out = terms.map((t) => t.div(xk));
    return out.length === 1 ? out[0] : ce.function('Add', out);
  };
  return divTerms(num).div(divTerms(den));
}

/** R26B: rewrite a (possibly deeply nested) rational function of `x` into a
 * single FLAT `N/D` whose numerator and denominator are fully-expanded
 * polynomials in `x` sharing no common `x^k` monomial factor. Used by the
 * hyperbolic function-of-exponential fallback: the `t = e^x` substitution
 * lands `∫1/(a+b·sinh x)` at the nested shape `1/(x·(a + b/2·(x − 1/x)))`,
 * which no bundled rule matches, whereas the flat equivalent `2/(b·x²+2a·x−b)`
 * closes via the 1.2.1.1 quadratic-denominator rules.
 *
 * `asNumDen` cross-multiplies the nested Divide/Subtract/Power structure into a
 * single fraction; `expand` turns each side into a polynomial in x; the common
 * `x^k` factor (introduced by the outer `1/x` of the substitution) is cancelled
 * the way `Cancel` would. Returns null when the result is NOT a rational
 * function of x (some expanded side is not a polynomial in x, or the
 * denominator vanishes), so the caller can fall back to the un-normalized form.
 */
export function rationalNormalFormX(
  e: Expression,
  x: string,
  clearNegatives = false
): Expression | null {
  const ce = e.engine;
  const divByXk = (u: Expression, kk: number): Expression => {
    if (kk <= 0) return u;
    const xk = ce.function('Power', [ce.symbol(x), ce.number(kk)]);
    const terms = u.operator === 'Add' && u.ops ? u.ops : [u];
    const out = terms.map((t) => t.div(xk));
    return expand(out.length === 1 ? out[0] : ce.function('Add', out));
  };
  const { num, den } = asNumDen(e);
  let n = expand(num);
  let d = expand(den);
  if (d.isSame(0)) return null;
  // R30: a hyperbolic power ≥ 2 substitutes to `(½(x∓1/x))^k` folds whose
  // expansion carries genuine NEGATIVE x-powers (`x^-1`, `x^-2`, …); the outer
  // `1/x` of the substitution clears only ONE of them, so the residual is a
  // Laurent (not ordinary) polynomial and `polyCoeffsX` below rejects it,
  // leaving these rows unsolved. Multiply num & den through by `x^(-negShift)`
  // (the shared factor preserves the fraction's value) so both become genuine
  // polynomials in x; the biquadratic/trinomial denominator that results is
  // exactly what the bundled 1.2.x rules close. Gated (default off) so R26B and
  // ch2 stay byte-identical unless the caller opts in.
  if (clearNegatives) {
    const negShift = Math.min(0, minXPowerSigned(n, x), minXPowerSigned(d, x));
    if (negShift < 0) {
      const xs = ce.function('Power', [ce.symbol(x), ce.number(-negShift)]);
      n = expand(n.mul(xs));
      d = expand(d.mul(xs));
    }
  }
  // Cancel the common `x^k` monomial factor shared by numerator and denominator
  // (introduced by the substitution's outer `1/x`).
  const k = Math.min(minXPower(n, x), minXPower(d, x));
  n = divByXk(n, k);
  d = divByXk(d, k);
  if (polyCoeffsX(n, x) === null) return null;
  // Keep the residual `x^m` monomial of the denominator FACTORED rather than
  // expanded: the partial-fraction rules match `poly/(x^m·R)` (e.g. tanh's
  // `(x²+1)/(x·((a+b)x²+(a−b)))`) but NOT the same denominator expanded into a
  // single cubic. When m = 0 the denominator is already a single polynomial
  // (e.g. sinh's flat quadratic), which is exactly the shape those rules want.
  const m = minXPower(d, x);
  const R = divByXk(d, m);
  if (polyCoeffsX(R, x) === null) return null;
  const denExpr =
    m > 0
      ? ce.function('Multiply', [
          ce.function('Power', [ce.symbol(x), ce.number(m)]),
          R,
        ])
      : R;
  return n.div(denExpr);
}

/** Keep substitution searches finite and never rewrite across a bound variable. */
function substitutionTreeQ(u: Expression): boolean {
  let left = 128;
  const walk = (e: Expression): boolean => {
    if (
      --left < 0 ||
      CALCULUS_FNS.has(e.operator) ||
      e.localScope?.bindings.size ||
      ['Function', 'Block', 'Lambda', 'Hold', 'Int', 'Subst'].includes(
        e.operator
      )
    )
      return false;
    if (
      e.operator === 'Power' &&
      e.op2 &&
      isNumber(e.op2) &&
      Math.abs(e.op2.re) > 32
    )
      return false;
    return (e.ops ?? []).every(walk);
  };
  // Rubi's lowercase trig heads are intentionally undefined/inert in CE.
  // Check effects on their active counterparts only after bounding the tree.
  return walk(u) && activateTrig(u.engine, u).isPure;
}

function substitutionLinearParts(
  u: Expression,
  x: string
): Expression[] | null {
  if (polyDegreeX(u, x) !== 1) return null;
  const c = polyCoeffsX(u, x);
  // Unknown slopes require a conditional result, which these tuple helpers do
  // not represent. Literal nonzero rational slopes are sufficient here.
  return c?.length === 2 &&
    isNumber(c[1]) &&
    c[1].isRational === true &&
    !c[1].isSame(0)
    ? c
    : null;
}

const INVERSE_SUBSTITUTION_HEADS: Record<string, string> = {
  Ln: 'Exp',
  Arcsin: 'Sin',
  Arccos: 'Cos',
  Arctan: 'Tan',
  Arccot: 'Cot',
  Arsinh: 'Sinh',
  Arcosh: 'Cosh',
  Artanh: 'Tanh',
  Arcoth: 'Coth',
};

/** Find an inverse function of an affine argument without crossing a binder. */
export function inverseFunctionOfLinear(
  u: Expression,
  x: string
): Expression | null {
  if (!substitutionTreeQ(u)) return null;
  const walk = (e: Expression): Expression | null => {
    if (!e.has(x)) return null;
    if (
      INVERSE_SUBSTITUTION_HEADS[e.operator] &&
      e.ops?.length === 1 &&
      substitutionLinearParts(e.ops[0], x)
    )
      return e;
    for (const op of e.ops ?? []) {
      const found = walk(op);
      if (found) return found;
    }
    return null;
  };
  return walk(u);
}

/** Replace the selected inverse before replacing bare x; no inverse-of-forward
 * cancellation is used, since that would erase principal-branch information. */
export function substituteInverseFunction(
  u: Expression,
  v: Expression,
  x: string
): Expression | null {
  if (!substitutionTreeQ(u) || !substitutionTreeQ(v)) return null;
  const forward = INVERSE_SUBSTITUTION_HEADS[v.operator];
  if (!forward || v.ops?.length !== 1) return null;
  const coeffs = substitutionLinearParts(v.ops[0], x);
  if (!coeffs) return null;
  const ce = u.engine;
  const X = ce.symbol(x);
  const replacement = ce.function('Divide', [
    ce.function('Subtract', [ce.function(forward, [X]), coeffs[0]]),
    coeffs[1],
  ]);
  const walk = (e: Expression): Expression => {
    if (e.isSame(v)) return X;
    if (e.symbol === x) return replacement;
    if (!e.ops || !e.has(x)) return e;
    return ce.function(e.operator, e.ops.map(walk));
  };
  return walk(u);
}

/** Rubi's {transformed integrand, root degree, affine base, scale} contract.
 * The caller supplies the degree and scale outside the transformed integral. */
function fractionalLinearTuple(u: Expression, x: string): Expression | null {
  if (!substitutionTreeQ(u)) return null;
  const ce = u.engine;
  const norm = toTimesPower(ce, recanonicalize(ce, u));
  let base: Expression | null = null;
  let degree = 1;
  let valid = true;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const scan = (e: Expression): void => {
    if (!e.has(x)) return;
    if (e.operator === 'Power' && e.op1 && e.op2) {
      const q = ratParts(e.op2);
      if (q && q[1] > 1 && substitutionLinearParts(e.op1, x)) {
        if (base && !base.isSame(e.op1)) {
          valid = false;
          return;
        }
        base = e.op1;
        degree = (degree / gcd(degree, q[1])) * q[1];
        if (!Number.isSafeInteger(degree) || degree > 12) valid = false;
      }
    }
    (e.ops ?? []).forEach(scan);
  };
  scan(norm);
  if (!valid || base === null || degree === 1) return null;
  const L: Expression = base;
  const [a, b] = substitutionLinearParts(L, x)!;
  const X = ce.symbol(x);
  const replacement = ce.function('Divide', [X.pow(degree).sub(a), b]);
  const walk = (e: Expression): Expression => {
    if (e.operator === 'Power' && e.op1?.isSame(L) && e.op2) {
      const q = ratParts(e.op2);
      if (!q || !Number.isInteger((degree * q[0]) / q[1])) {
        valid = false;
        return e;
      }
      return X.pow((degree * q[0]) / q[1]);
    }
    if (e.isSame(L)) return X.pow(degree);
    if (e.symbol === x) return replacement;
    if (!e.ops || !e.has(x)) return e;
    return ce.function(e.operator, e.ops.map(walk));
  };
  const transformed = walk(norm);
  if (!valid) return null;
  return ce.function('List', [
    ce.function('Multiply', [X.pow(degree - 1), transformed]),
    ce.number(degree),
    L,
    ce.function('Divide', [ce.One, b]),
  ]);
}

function functionOfLog(
  u: Expression,
  x: string
): { f: Expression; v: Expression; n: Expression } | null {
  const ce = u.engine;
  u = cancelCommonXPower(u, x);
  // (vAcc,nAcc) accumulate the shared log argument and exponent; vAcc===null
  // is Rubi's `False` sentinel meaning "not yet bound".
  let vAcc: Expression | null = null;
  let nAcc: Expression | null = null;
  const rec = (e: Expression): Expression | null => {
    // AtomQ[u]: a constant passes through; the bare integration variable
    // (u===x) cannot be expressed as a function of a log → False.
    if (e.ops == null || e.ops.length === 0) return e.symbol === x ? null : e;
    const head = e.operator;
    if (CALCULUS_FNS.has(head)) return null; // CalculusQ[u] → False
    // Log[a·x^n] leaf (zero constant term): substitute → x, record (v,n).
    if (head === 'Ln' || (head === 'Log' && e.ops.length === 1)) {
      const bp = binomialPartsX(e.ops[0], x);
      if (bp !== null && (bp.a.isSame(0) || zeroQ(bp.a))) {
        if (vAcc === null || e.ops[0].isSame(vAcc)) {
          vAcc = e.ops[0];
          nAcc = bp.n;
          return ce.symbol(x);
        }
        return null; // a second, distinct log argument → False
      }
      // otherwise fall through: recurse structurally into the log's argument
    }
    // Map FunctionOfLog over the operands, threading (v,n), reconstruct head.
    const parts: Expression[] = [];
    for (const op of e.ops) {
      const r = rec(op);
      if (r === null) return null; // Throw[False]
      parts.push(r);
    }
    return ce.function(head, parts);
  };
  const f = rec(u);
  if (f === null || vAcc === null) return null;
  return { f, v: vAcc, n: nAcc! };
}

/** Rubi BinomialParts product combination: (a+b·x^m)·(c+d·x^n) */
function combineBinProduct(p: BinParts, q: BinParts): BinParts | null {
  const aZ = p.a.isSame(0) || zeroQ(p.a);
  const cZ = q.a.isSame(0) || zeroQ(q.a);
  const { b, n: m } = p;
  const { b: d, n } = q;
  if (aZ && cZ)
    return {
      a: p.a.engine.Zero,
      b: b.mul(d).evaluate(),
      n: m.add(n).evaluate(),
    };
  if (aZ && zeroQ(m.add(n)))
    return { a: b.mul(d).evaluate(), b: b.mul(q.a).evaluate(), n: m };
  if (cZ && zeroQ(m.add(n)))
    return { a: b.mul(d).evaluate(), b: p.a.mul(d).evaluate(), n };
  if (zeroQ(m.sub(n)) && zeroQ(p.a.mul(d).add(b.mul(q.a))))
    return {
      a: p.a.mul(q.a).evaluate(),
      b: b.mul(d).evaluate(),
      n: m.mul(2).evaluate(),
    };
  return null;
}

/** Rubi TrinomialParts[u,x] → {a,b,c,n} with u ≡ a + b·x^n + c·x^(2n) */
function trinomialPartsX(u: Expression, x: string): TriParts | null {
  const ce = u.engine;
  if (!u.has(x)) return null;

  const coeffs0 = polyCoeffsX(u, x);
  if (coeffs0 !== null) {
    const coeffs = trimZeros(coeffs0);
    const L = coeffs.length;
    if (L < 3 || L % 2 === 0) return null;
    const mid = (L - 1) / 2;
    if (coeffs[mid].isSame(0) || zeroQ(coeffs[mid])) return null;
    for (let i = 1; i < L - 1; i++)
      if (i !== mid && !(coeffs[i].isSame(0) || zeroQ(coeffs[i]))) return null;
    return {
      a: coeffs[0],
      b: coeffs[mid],
      c: coeffs[L - 1],
      n: ce.number(mid),
    };
  }

  const ops = u.ops;
  if (!ops) return null;
  const scaleTri = (s: Expression, t: TriParts): TriParts => ({
    a: s.mul(t.a).evaluate(),
    b: s.mul(t.b).evaluate(),
    c: s.mul(t.c).evaluate(),
    n: t.n,
  });
  switch (u.operator) {
    case 'Power': {
      // w^2 with w a binomial (a ≠ 0) → (a + b·x^n)² trinomial
      if (realNum(ops[1]) !== 2) return null;
      const p = binomialPartsX(ops[0], x);
      if (p === null || p.a.isSame(0) || zeroQ(p.a)) return null;
      return {
        a: p.a.pow(2).evaluate(),
        b: p.a.mul(p.b).mul(2).evaluate(),
        c: p.b.pow(2).evaluate(),
        n: p.n,
      };
    }
    case 'Negate': {
      const t = trinomialPartsX(ops[0], x);
      return t === null ? null : scaleTri(ce.NegativeOne, t);
    }
    case 'Divide': {
      if (ops[1].has(x)) return null;
      const t = trinomialPartsX(ops[0], x);
      return t === null ? null : scaleTri(ce.One.div(ops[1]), t);
    }
    case 'Multiply': {
      let scale = ce.One;
      const dep: Expression[] = [];
      for (const f of ops) {
        if (!f.has(x)) scale = scale.mul(f);
        else dep.push(f);
      }
      if (dep.length === 1) {
        const t = trinomialPartsX(dep[0], x);
        return t === null ? null : scaleTri(scale, t);
      }
      if (dep.length === 2) {
        const p1 = binomialPartsX(dep[0], x);
        const p2 = binomialPartsX(dep[1], x);
        if (p1 === null || p2 === null || !zeroQ(p1.n.sub(p2.n))) return null;
        const mid = p1.a.mul(p2.b).add(p1.b.mul(p2.a)).evaluate();
        if (zeroQ(mid)) return null;
        return scaleTri(scale, {
          a: p1.a.mul(p2.a).evaluate(),
          b: mid,
          c: p1.b.mul(p2.b).evaluate(),
          n: p1.n,
        });
      }
      return null;
    }
    case 'Add':
    case 'Subtract': {
      // fold terms through a mixed binomial/trinomial accumulator,
      // transcribing the Rubi sum cases
      let constA = ce.Zero;
      type Acc =
        { kind: 'bin'; p: BinParts } | { kind: 'tri'; p: TriParts } | null;
      let acc: Acc = null;
      for (const t of sumTermsX(u)) {
        if (!t.has(x)) {
          constA = constA.add(t);
          continue;
        }
        const tri = trinomialPartsX(t, x);
        const next: Acc = tri
          ? { kind: 'tri', p: tri }
          : ((): Acc => {
              const bin = binomialPartsX(t, x);
              return bin ? { kind: 'bin', p: bin } : null;
            })();
        if (next === null) return null;
        if (acc === null) {
          acc = next;
          continue;
        }
        acc = combineTriSum(acc, next);
        if (acc === null) return null;
      }
      if (acc === null || acc.kind !== 'tri') return null;
      return {
        a: acc.p.a.add(constA).evaluate(),
        b: acc.p.b,
        c: acc.p.c,
        n: acc.p.n,
      };
    }
  }
  return null;
}

function combineTriSum(
  u: { kind: 'bin'; p: BinParts } | { kind: 'tri'; p: TriParts },
  v: { kind: 'bin'; p: BinParts } | { kind: 'tri'; p: TriParts }
): { kind: 'bin'; p: BinParts } | { kind: 'tri'; p: TriParts } | null {
  // bin + bin → trinomial when one exponent doubles the other
  if (u.kind === 'bin' && v.kind === 'bin') {
    const { a: a3, b: b3, n: m } = u.p;
    const { a: a4, b: b4, n: k } = v.p;
    if (zeroQ(m.sub(k.mul(2))))
      return {
        kind: 'tri',
        p: { a: a3.add(a4).evaluate(), b: b4, c: b3, n: k },
      };
    if (zeroQ(k.sub(m.mul(2))))
      return {
        kind: 'tri',
        p: { a: a3.add(a4).evaluate(), b: b3, c: b4, n: m },
      };
    // same exponent merges to a binomial accumulator
    if (zeroQ(m.sub(k)))
      return {
        kind: 'bin',
        p: { a: a3.add(a4).evaluate(), b: b3.add(b4).evaluate(), n: m },
      };
    return null;
  }
  if (u.kind === 'bin' && v.kind === 'tri') return combineTriSum(v, u);
  if (u.kind === 'tri' && v.kind === 'bin') {
    const { a: a1, b: b1, c: c1, n } = u.p;
    const { a: a4, b: b4, n: k } = v.p;
    if (zeroQ(k.sub(n))) {
      const b = b1.add(b4).evaluate();
      if (zeroQ(b)) return null;
      return { kind: 'tri', p: { a: a1.add(a4).evaluate(), b, c: c1, n } };
    }
    if (zeroQ(k.sub(n.mul(2)))) {
      const c = c1.add(b4).evaluate();
      if (zeroQ(c)) return null;
      return { kind: 'tri', p: { a: a1.add(a4).evaluate(), b: b1, c, n } };
    }
    return null;
  }
  // tri + tri
  if (u.kind === 'tri' && v.kind === 'tri') {
    if (!zeroQ(u.p.n.sub(v.p.n))) return null;
    const b = u.p.b.add(v.p.b).evaluate();
    const c = u.p.c.add(v.p.c).evaluate();
    if (zeroQ(b) || zeroQ(c)) return null;
    return {
      kind: 'tri',
      p: { a: u.p.a.add(v.p.a).evaluate(), b, c, n: u.p.n },
    };
  }
  return null;
}

type GenBinParts = {
  a: Expression;
  b: Expression;
  n: Expression;
  q: Expression;
};
type GenTriParts = {
  a: Expression;
  b: Expression;
  c: Expression;
  n: Expression;
  q: Expression;
};

/** Rubi GeneralizedBinomialParts → {a,b,n,q}: u ≡ a·x^q + b·x^n, PosQ[n−q] */
function genBinomialPartsX(u: Expression, x: string): GenBinParts | null {
  if (!u.has(x)) return null;
  const classes = monoClassesX(u, x);
  if (classes !== null) {
    if (classes.length !== 2) return null;
    const [c1, c2] = classes;
    if (c1.exp.isSame(0) || c2.exp.isSame(0)) return null;
    // n is the "larger" exponent (PosQ[n−q])
    const nFirst = posQ(safeSimplify(c1.exp.sub(c2.exp)));
    const [qc, nc] = nFirst ? [c2, c1] : [c1, c2];
    return { a: qc.coef, b: nc.coef, n: nc.exp, q: qc.exp };
  }
  // unexpanded product s·x^m·v with v (generalized) binomial
  const split = splitMonoFactor(u, x);
  if (split === null) return null;
  const { scale, exp: mExp, rest } = split;
  if (rest === null) return null;
  const gp = genBinomialPartsX(rest, x);
  if (gp !== null) {
    const n = mExp.add(gp.n).evaluate();
    const q = mExp.add(gp.q).evaluate();
    if (zeroQ(n) || zeroQ(q)) return null;
    return {
      a: scale.mul(gp.a).evaluate(),
      b: scale.mul(gp.b).evaluate(),
      n,
      q,
    };
  }
  const bp = binomialPartsX(rest, x);
  if (bp !== null && !mExp.isSame(0)) {
    if (bp.a.isSame(0) || zeroQ(bp.a)) return null;
    const n = mExp.add(bp.n).evaluate();
    if (zeroQ(n)) return null;
    return {
      a: scale.mul(bp.a).evaluate(),
      b: scale.mul(bp.b).evaluate(),
      n,
      q: mExp,
    };
  }
  return null;
}

/** Rubi GeneralizedTrinomialParts → {a,b,c,n,q}:
 * u ≡ a·x^q + b·x^n + c·x^(2n−q) */
function genTrinomialPartsX(u: Expression, x: string): GenTriParts | null {
  if (!u.has(x)) return null;
  const classes = monoClassesX(u, x);
  if (classes !== null) {
    if (classes.length !== 3) return null;
    if (classes.some((c) => c.exp.isSame(0))) return null;
    // find the middle exponent n with 2n = q + r
    for (let i = 0; i < 3; i++) {
      const [j, k] = [0, 1, 2].filter((idx) => idx !== i);
      const ei = classes[i].exp;
      const ej = classes[j].exp;
      const ek = classes[k].exp;
      if (!zeroQ(ei.mul(2).sub(ej.add(ek)))) continue;
      // q is the smaller of the two outer exponents (Plus ordering)
      const jNum = realNum(ej);
      const kNum = realNum(ek);
      const jIsQ =
        jNum !== null && kNum !== null
          ? jNum < kNum
          : !posQ(safeSimplify(ej.sub(ek)));
      const [qc, rc] = jIsQ
        ? [classes[j], classes[k]]
        : [classes[k], classes[j]];
      return { a: qc.coef, b: classes[i].coef, c: rc.coef, n: ei, q: qc.exp };
    }
    return null;
  }
  const split = splitMonoFactor(u, x);
  if (split === null || split.rest === null) return null;
  const { scale, exp: mExp, rest } = split;
  const gt = genTrinomialPartsX(rest, x);
  if (gt !== null) {
    return {
      a: scale.mul(gt.a).evaluate(),
      b: scale.mul(gt.b).evaluate(),
      c: scale.mul(gt.c).evaluate(),
      n: mExp.add(gt.n).evaluate(),
      q: mExp.add(gt.q).evaluate(),
    };
  }
  const tp = trinomialPartsX(rest, x);
  if (tp !== null && !mExp.isSame(0)) {
    if (tp.a.isSame(0) || zeroQ(tp.a)) return null;
    return {
      a: scale.mul(tp.a).evaluate(),
      b: scale.mul(tp.b).evaluate(),
      c: scale.mul(tp.c).evaluate(),
      n: mExp.add(tp.n).evaluate(),
      q: mExp,
    };
  }
  return null;
}

/** split u = scale·x^m·rest where scale and m are x-free and rest is the
 * single non-monomial x-dependent factor (null when u has no such shape) */
function splitMonoFactor(
  u: Expression,
  x: string
): { scale: Expression; exp: Expression; rest: Expression | null } | null {
  const ce = u.engine;
  if (u.operator !== 'Multiply' || !u.ops) return null;
  let scale = ce.One;
  let exp: Expression = ce.Zero;
  let rest: Expression | null = null;
  for (const f of u.ops) {
    if (!f.has(x)) {
      scale = scale.mul(f);
      continue;
    }
    const m = monoPartsX(f, x);
    if (m !== null) {
      scale = scale.mul(m.coef);
      exp = exp.add(m.exp);
      continue;
    }
    if (rest !== null) return null;
    rest = f;
  }
  return { scale: scale.evaluate(), exp: exp.evaluate(), rest };
}

type PseudoBinParts = {
  a: Expression;
  b: Expression;
  c: Expression;
  d: Expression;
  n: number;
};

/** Rubi PseudoBinomialParts → {a,1,c,d,n}: u ≡ a + (c+d·x)^n, n > 2 */
function pseudoBinomialPartsX(u: Expression, x: string): PseudoBinParts | null {
  const ce = u.engine;
  const coeffs0 = polyCoeffsX(u, x);
  if (coeffs0 === null) return null;
  const coeffs = trimZeros(coeffs0);
  const n = coeffs.length - 1;
  if (n <= 2) return null;
  const d = rtExpr(coeffs[n], n);
  const c = coeffs[n - 1].div(ce.number(n).mul(d.pow(n - 1))).evaluate();
  const X = ce.symbol(x);
  const a = safeSimplify(u.sub(c.add(d.mul(X)).pow(n)));
  if (zeroQ(a) || a.has(x)) return null;
  return { a, b: ce.One, c, d, n };
}

/** Rubi FractionalPowerFactorQ: a factor of u is a complex constant or a
 * fractional power */
function fracPowerFactorQ(u: Expression): boolean {
  if (!u.ops) return isNumber(u) && typeof u.im === 'number' && u.isComplex;
  switch (u.operator) {
    case 'Power': {
      const e = u.ops[1];
      return isLiteralRational(e) && e.isInteger === false;
    }
    case 'Sqrt':
      return true;
    case 'Root':
      return true;
    case 'Negate':
      return fracPowerFactorQ(u.ops[0]);
    case 'Multiply':
    case 'Divide':
      return u.ops.some(fracPowerFactorQ);
  }
  return false;
}

/** NiceSqrtQ body for non-rational u: would Rt[u,2] be free of fractional
 * powers and complex factors? Mathematica's RtAux extracts even powers
 * (Rt[b²,2] = b); CE's sound Power fold keeps √(b²), so test the even-power
 * structure directly instead of inspecting the folded root. */
function niceSqrtAux(u: Expression): boolean {
  if (isLiteralRational(u))
    return (realNum(u) ?? -1) > 0 && isLiteralRational(rtExpr(u, 2));
  if (u.operator === 'Power' && u.ops) {
    const k = realNum(u.ops[1]);
    return k !== null && Number.isInteger(k) && k % 2 === 0;
  }
  if (u.operator === 'Multiply' && u.ops) return u.ops.every(niceSqrtAux);
  return !fracPowerFactorQ(rtExpr(u, 2));
}

/** Rubi SimplerSqrtQ[u,v] — is √u simpler than √v */
function simplerSqrtQ(u: Expression, v: Expression): boolean {
  const ltZero = (e: Expression): boolean => {
    const r = realNum(e) ?? realNum(safeSimplify(e));
    return r !== null && r < 0;
  };
  if (ltZero(v) && !ltZero(u)) return true;
  if (ltZero(u) && !ltZero(v)) return false;
  const su = rtExpr(u, 2);
  const sv = rtExpr(v, 2);
  if (isLiteralInteger(su))
    return isLiteralInteger(sv) ? realNum(su)! < realNum(sv)! : true;
  if (isLiteralInteger(sv)) return false;
  if (isLiteralRational(su))
    return isLiteralRational(sv) ? realNum(su)! < realNum(sv)! : true;
  if (isLiteralRational(sv)) return false;
  if (posQ(u)) return posQ(v) ? leafCount(su) < leafCount(sv) : true;
  if (posQ(v)) return false;
  if (leafCount(su) < leafCount(sv)) return true;
  if (leafCount(sv) < leafCount(su)) return false;
  // ~ Not[OrderedQ[{v,u}]] — canonical-order tiebreak
  return u.toString() < v.toString();
}

/** Rubi RationalFunctionQ — u is a rational function of x */
export function rationalFnQ(u: Expression, x: string): boolean {
  if (!u.ops || !u.has(x)) return true;
  switch (u.operator) {
    case 'Power':
      return isLiteralInteger(u.ops[1]) && rationalFnQ(u.ops[0], x);
    case 'Add':
    case 'Subtract':
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return u.ops.every((o) => rationalFnQ(o, x));
  }
  return false;
}

/** Rubi AlgebraicFunctionQ — u is an algebraic function of x */
function algebraicFnQ(u: Expression, x: string, flag: boolean): boolean {
  if (!u.ops || !u.has(x)) return true;
  switch (u.operator) {
    case 'Power': {
      const e = u.ops[1];
      if (isLiteralRational(e.evaluate()) || (flag && !e.has(x)))
        return algebraicFnQ(u.ops[0], x, flag);
      return false;
    }
    case 'Sqrt':
      return algebraicFnQ(u.ops[0], x, flag);
    case 'Root':
      return !u.ops[1].has(x) && algebraicFnQ(u.ops[0], x, flag);
    case 'Add':
    case 'Subtract':
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return u.ops.every((o) => algebraicFnQ(o, x, flag));
  }
  return false;
}

// --- structural (MatchQ-style) form predicates: literal shape, no
// Together/expansion — these gate Rubi's normalization rules, whose point
// is exactly "equivalent to the form but not already in it"

function binomialMatchQ(u: Expression, x: string): boolean {
  const cls = monoClassesX(u, x);
  if (cls === null) return false;
  const nz = cls.filter((c) => !c.exp.isSame(0));
  return nz.length === 1 && cls.length <= 2;
}

function quadraticMatchQ(u: Expression, x: string): boolean {
  const cls = monoClassesX(u, x);
  if (cls === null) return false;
  const exps = cls.map((c) => realNum(c.exp));
  return exps.every((e) => e === 0 || e === 1 || e === 2) && exps.includes(2);
}

function trinomialMatchQ(u: Expression, x: string): boolean {
  const cls = monoClassesX(u, x);
  if (cls === null) return false;
  const nz = cls.filter((c) => !c.exp.isSame(0));
  if (nz.length !== 2 || cls.length - nz.length > 1) return false;
  const [e1, e2] = [nz[0].exp, nz[1].exp];
  return zeroQ(e2.sub(e1.mul(2))) || zeroQ(e1.sub(e2.mul(2)));
}

function genBinomialMatchQ(u: Expression, x: string): boolean {
  const cls = monoClassesX(u, x);
  return cls !== null && cls.length === 2 && cls.every((c) => !c.exp.isSame(0));
}

function genTrinomialMatchQ(u: Expression, x: string): boolean {
  const cls = monoClassesX(u, x);
  if (cls === null || cls.length !== 3) return false;
  if (cls.some((c) => c.exp.isSame(0))) return false;
  for (let i = 0; i < 3; i++) {
    const [j, k] = [0, 1, 2].filter((idx) => idx !== i);
    if (zeroQ(cls[i].exp.mul(2).sub(cls[j].exp.add(cls[k].exp)))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Inert ↔ active trig bridge (docs/rubi/RUBI.md §1, the Chapter-4 "inert
// trig" machinery). Rubi's trig rules match against INERT lowercase heads
// (`sin`/`cos`/…) that its dispatcher produces from the user's ACTIVE
// `Sin`/`Cos` via DeactivateTrig, and converts results back with
// ActivateTrig[u] := ReplaceAll[u,{sin->Sin,…}]. CE preserves the
// inert/active split (it boxes `cos[x]` as a distinct `"cos"` head), so the
// bridge is a pure head-swap.
//
// This is the MINIMAL bridge: it swaps trig heads anywhere in the tree but
// does NOT implement Rubi's FixInertTrigFunction / UnifyInertTrigFunction
// argument-unification layer (needed for products/powers/shifted arguments
// in the broader chapter, measured separately). It is exact for the
// `(a+b cos+c sin)^n` family, whose trig arguments are already linear.
// ---------------------------------------------------------------------------

const TO_INERT: Record<string, string> = {
  Sin: 'sin',
  Cos: 'cos',
  Tan: 'tan',
  Cot: 'cot',
  Sec: 'sec',
  Csc: 'csc',
};
const TO_ACTIVE: Record<string, string> = {
  sin: 'Sin',
  cos: 'Cos',
  tan: 'Tan',
  cot: 'Cot',
  sec: 'Sec',
  csc: 'Csc',
};

/** True if any node carries an ACTIVE trig head (`Sin`/`Cos`/…). Lets the
 * driver gate the bridge to a strict no-op for trig-free integrands. */
export function hasActiveTrig(e: Expression): boolean {
  if (TO_INERT[e.operator] !== undefined) return true;
  return e.ops?.some(hasActiveTrig) ?? false;
}

/** True if any node carries an INERT trig head (`sin`/`cos`/…). Underlies
 * Rubi's `InertTrigFreeQ` (the working-form purity test that gates many
 * Chapter-4 dispatch rules). */
function hasInertTrig(e: Expression): boolean {
  if (TO_ACTIVE[e.operator] !== undefined) return true;
  return e.ops?.some(hasInertTrig) ?? false;
}

// Inverse functions (CE names: inverse trig `Arcsin…`, inverse hyperbolic
// `Arsinh…`, logarithms) + calculus heads. `InverseFunctionFreeQ[u, x]` is
// True when none of these appear with `x` inside — a guard Rubi uses to keep
// reduction rules from firing on already-integrated-looking subexpressions.
const INVERSE_FNS = new Set([
  'Arcsin',
  'Arccos',
  'Arctan',
  'Arccot',
  'Arcsec',
  'Arccsc',
  'Arsinh',
  'Arcosh',
  'Artanh',
  'Arcoth',
  'Arsech',
  'Arcsch',
  'Ln',
  'Log',
]);
const CALCULUS_FNS = new Set([
  'Integrate',
  'D',
  'Derivative',
  'Sum',
  'Product',
  'Limit',
]);
function inverseFunctionFreeQ(u: Expression, x: string): boolean {
  const op = u.operator;
  if (
    INVERSE_FNS.has(op) ||
    CALCULUS_FNS.has(op) ||
    op === 'Hypergeometric2F1' ||
    op === 'AppellF1'
  )
    return !u.has(x);
  return u.ops?.every((o) => inverseFunctionFreeQ(o, x)) ?? true;
}

/** Rewrite trig heads through `map`, preserving object identity wherever no
 * descendant changed (so trig-free subtrees pass through untouched and the
 * non-trig case is a true no-op). Rebuilt nodes are re-canonicalized, which
 * is what aligns the deactivated integrand with the canonically-boxed
 * inert-head patterns. */
function mapTrigHeads(
  ce: ComputeEngine,
  e: Expression,
  map: Record<string, string>
): Expression {
  const ops = e.ops;
  if (!ops || ops.length === 0) return e;
  const newOps = ops.map((o) => mapTrigHeads(ce, o, map));
  const newHead = map[e.operator] ?? e.operator;
  if (newHead === e.operator && newOps.every((o, i) => o === ops[i])) return e;
  return ce.function(newHead, newOps);
}

/** True if `u` contains a `Power(base, p)` whose base is LINEAR in `x` and
 * whose exponent `p` is a POSITIVE non-integer literal (`√(c+d·x)`,
 * `(c+d·x)^(3/2)`) — the linear-inner shape whose substitution reduction
 * (4.1.12 #81-86) lands an elementary sin/cos·poly antiderivative. Distinguishes
 * `√(c+d·x)` (kept active) from a reciprocal `b/x` / `(c+d·x)^(-1)` (negative
 * exponent ⇒ NOT matched ⇒ deactivated, so the reciprocal declines cleanly). */
function fractionalLinearInnerQ(u: Expression, x: string): boolean {
  // `√(c+d·x)` canonicalizes to a `Sqrt` head, not `Power`.
  if (u.operator === 'Sqrt' && u.ops && polyDegreeX(u.ops[0], x) === 1)
    return true;
  if (u.operator === 'Power' && u.ops) {
    const [base, exp] = u.ops;
    if (polyDegreeX(base, x) === 1 && exp.isNumberLiteral) {
      const e = exp.re;
      if (typeof e === 'number' && e > 0 && !Number.isInteger(e)) return true;
    }
  }
  return (u.ops ?? []).some((o) => fractionalLinearInnerQ(o, x));
}

/** Active → inert: `Cos[x]` → `cos[x]`. Applied to integrands on driver entry.
 *
 * Rubi-faithful `DeactivateTrigAux` (with one deliberate CE refinement): a trig
 * head is deactivated when its argument is LINEAR in `x`, x-free, or a BARE
 * MONOMIAL `c+d·xᵏ`. A trig of a COMPOSITE nonlinear argument — a linear base
 * raised to a power (`Sin[a+b·(c+d·x)ⁿ]`, `Sin[a+b·√(c+d·x)]`) or a genuine
 * quadratic/polynomial (`Sin[a+b·x+c·x²]`) — is left ACTIVE, because the
 * substitution / completing-the-square rules that reduce such arguments to
 * linear form (4.1.11/4.1.12 #11-14/#81-86, 4.1.13) are authored on the ACTIVE
 * `Sin`/`Cos` head (Mathematica keeps them un-inerted until the argument is
 * linear). Deactivating them unconditionally (the previous behavior) made those
 * rules structurally unmatchable, stranding the Fresnel / Si-Ci
 * `∫(e+f·x)ᵐ·sin(c+d·(e+f·x)ⁿ)` families (docs/rubi/RUBI.md §5, Phase R14).
 *
 * The CE refinement vs. Rubi: a bare-monomial argument (`Sin[c+d·xⁿ]`) is also
 * deactivated, even though Rubi keeps it active. Rubi's own bare-monomial
 * exp-rewrite rules (#37-40) then emit a raw `(±i·d·xⁿ)^((m+1)/n)`
 * incomplete-Γ form whose fractional-power branch reads WRONG at negative x
 * (and carries float coefficients); the driver's own trig→exp fallback
 * (`expandTrigToExp` + `cleanExpansionResult`) produces the SAME antiderivative
 * in a simplified, branch-consistent form that verifies cleanly. So bare
 * monomials are routed to that fallback (deactivated here → rules decline →
 * fallback), while composite arguments — which the fallback's monomial gate
 * declines — go to the substitution rules. Both land at the same place; this
 * split just picks the correct-verifying representative per shape.
 *
 * Passing no `x` (undefined) performs the legacy FULL deactivation (every trig
 * head), which the driver's trig→exp fallback uses to normalize a residual
 * (possibly still-active) nonlinear-argument integrand before rewriting it. */
export function deactivateTrig(
  ce: ComputeEngine,
  e: Expression,
  x?: string
): Expression {
  if (x === undefined) return mapTrigHeads(ce, e, TO_INERT);
  const walk = (u: Expression): Expression => {
    const ops = u.ops;
    if (!ops || ops.length === 0) return u;
    const newOps = ops.map(walk);
    let head = u.operator;
    if (TO_INERT[head] !== undefined && ops.length === 1) {
      const arg = ops[0];
      const deg = polyDegreeX(arg, x);
      // Leave ACTIVE only a composite argument whose substitution / completing-
      // the-square reduction lands a VERIFYING closed form:
      //   • deg 2 (quadratic, incl. `b·(c+d·x)²`) → 4.1.13 completes the square
      //     to a real FresnelS/FresnelC — clean (e.g. #156).
      //   • a positive-fractional power of a LINEAR inner (`√(c+d·x)`) → an
      //     elementary sin/cos·poly reduction (e.g. #187).
      // Everything else is deactivated so the inert rules + the driver's own
      // trig→exp fallback handle it:
      //   • deg 0/1 — x-free / linear (the ordinary inert path);
      //   • bare monomial `c+d·xᵏ` (incl. the reciprocal `a+b/x`, k<0) — the
      //     fallback's simplified, branch-consistent form / clean decline
      //     (keeps #62 verifying, `∫x·sin(a+b/x)` unsolved);
      //   • deg ≥ 3 integer composite (`(c+d·x)³`) — its substitution reduces to
      //     a COMPLEX-argument incomplete-Γ whose fractional-power branch reads
      //     wrong at negative x (#172); deactivating leaves it cleanly unsolved
      //     (the fallback's monomial gate declines a non-monomial argument) —
      //     "unsolved beats a branch-fragile wrong".
      const monomial = trigArgMonomialExponent(arg, x) !== null;
      const composite =
        !monomial && (deg === 2 || fractionalLinearInnerQ(arg, x));
      if (!composite) head = TO_INERT[head];
    }
    if (head === u.operator && newOps.every((o, i) => o === ops[i])) return u;
    return ce.function(head, newOps);
  };
  return walk(e);
}

/** Inert → active: `cos[x]` → `Cos[x]`. Applied to results (RHSs already emit
 * active heads; this catches inert leaves carried over from the integrand). */
export function activateTrig(ce: ComputeEngine, e: Expression): Expression {
  return mapTrigHeads(ce, e, TO_ACTIVE);
}

// ---------------------------------------------------------------------------
// Cofunction deactivation shift (the runtime-faithful mirror of Rubi's
// DeactivateTrig — ReduceInertTrig ∘ UnifyInertTrigFunction, verified under
// wolframscript). Rubi authors the reciprocal-trig REDUCTION rules in ONE head
// of each cofunction pair — the sec/csc pair in inert `csc` (the "4.5 Secant"
// chapter), the tan/cot pair in inert `tan` (the "4.3 Tangent" chapter). It has
// NO Cosine/Cotangent/Cosecant reduction chapter. At integration time the OTHER
// head of each pair is reflected onto the authored one via a quarter-period
// argument shift — the "Cosecant to secant" / "Cotangent to tangent" sections
// of UnifyInertTrigFunction (IntegrationUtilityFunctions.m):
//
//   (a + b·sec[e+f·x])^n  →  (a + b·csc[e + π/2 + f·x])^n     (no sign flip)
//   (a + b·cot[e+f·x])^n  →  (a − b·tan[e + π/2 + f·x])^n     (sign flip on b)
//
// These are pure functional identities — `sec θ = csc(θ+π/2)` and
// `cot θ = −tan(θ+π/2)` — so they are value-exact for EVERY power (integer or
// fractional; no branch hazard), which lets a bare node-level rewrite compose
// correctly through Add / Multiply / Power: reflecting the `sec`/`cot` LEAF
// carries the shift (and, for cot, the −1) into whatever binomial/product/power
// context encloses it. So `(a+b·sec)^m (c+d·sec)^n → (a+b·csc[+π/2])^m
// (c+d·csc[+π/2])^n` with a COMMON shifted argument, exactly matching the csc
// rule family. Verified: DeactivateTrig[Sqrt[b*Sec[x]],x] → Sqrt[b*csc[π/2+x]].
//
// Only LINEAR arguments are reflected (Rubi's `LinearQ[u[[1]],x]` guard in
// DeactivateTrigAux); an x-free or nonlinear-argument sec/cot is left as-is.
//
// LIMITATION vs. Rubi: a MIXED cross-pair integrand (e.g. `csc·cot`, a sec/csc
// factor times a tan/cot factor) needs Rubi's per-clause ±π/2 choice to land
// both factors on a COMMON argument; the uniform +π/2 leaf reflection here can
// leave their arguments differing by π/2. Those cases (4.5.1.4 (d tan)^n(a+b
// sec)^m and the like) also require the not-yet-bundled 4.3 Tangent rules, so
// they decline cleanly rather than mis-routing.
//
// The shifted `csc[·+π/2]` / `tan[·+π/2]` RESULT reads back cleanly: results are
// re-activated and run through `simplifyTrig`, whose PI_HALF_PLUS table already
// folds `Csc(θ+π/2)→Sec(θ)` and `Tan(θ+π/2)→−Cot(θ)` (see driver `cleanTrig`).
//
// SCOPE (R12): BOTH `sec→csc` and `cot→tan` are enabled by default (R12 bundled
// the 4.3 Tangent chapter that is the `cot→tan` reflection's target). The
// `cot→tan` reflection is the exact tan/cot mirror of `sec→csc`, and the SAME
// firing-scope guard makes it safe: the MIXED cross-pair 4.1 Sine
// `(g·cot)^p (a+b·sin)^m` families (4.1.1.3) carry a co-present `sin`/`cos`
// (a MIXED head — see MIXED_TRIG_HEADS below, which is auto-derived from
// COFUNCTION_SHIFT and now excludes both cofunction pairs), so `cofunctionShift`
// DECLINES on them and leaves them to `unifyInertTrig`'s matched-±π/2
// `(g cot)^p (a+b cos)^m` product clause — no leaf desync, no regression.
// A pure-cot integrand (no sin/cos partner) reflects cleanly onto the bundled
// 4.3 `tan` rule family, exactly as pure-sec reflects onto 4.5's `csc` rules.
//
// Toggles (mirroring `RUBI_NO_COFN`, which disables the whole shift in
// driver.ts): set `RUBI_NO_COFN_COT` to disable ONLY the `cot→tan` half and
// reproduce the pre-R12 sec-only behavior (used for A/B measurement); the
// `sec→csc` half stays on.
const COFUNCTION_SHIFT_SEC: Record<string, { fn: string; sign: number }> = {
  sec: { fn: 'csc', sign: 1 },
};
const COFUNCTION_SHIFT_ALL: Record<string, { fn: string; sign: number }> = {
  sec: { fn: 'csc', sign: 1 },
  cot: { fn: 'tan', sign: -1 },
};
const COFN_COT = process.env.RUBI_NO_COFN_COT === undefined;
const COFUNCTION_SHIFT = COFN_COT ? COFUNCTION_SHIFT_ALL : COFUNCTION_SHIFT_SEC;

/** True if a shiftable (`sec`, and — when enabled — `cot`) inert head appears
 * anywhere (gates the shift to a strict no-op for integrands that carry none). */
function hasCofunctionTrig(e: Expression): boolean {
  if (COFUNCTION_SHIFT[e.operator] !== undefined) return true;
  return e.ops?.some(hasCofunctionTrig) ?? false;
}

// CROSS-pair heads that, if present, make the integrand a MIXED form for which
// the uniform leaf reflection would desynchronize arguments (see the block
// comment's LIMITATION): a co-present `sin`/`cos` (the 4.1 `(d·sin)^n
// (a+b·sec)^m` families) or `tan`/`cot` (4.5.1.4 `(d·tan)^n (a+b·sec)^m`) is
// left to `unifyInertTrig`'s matched-±π/2 product clauses and the bundled mixed
// rules — reflecting it here regresses those. The shift SOURCE(s) and TARGET(s)
// of the active pair(s) are excluded (a pure-sec integrand reflects cleanly, and
// its csc-bearing recursive subproblems still benefit — a large share of the
// 4.5 win is in the recursion).
const SHIFT_SOURCE_HEADS = new Set(Object.keys(COFUNCTION_SHIFT));
const SHIFT_TARGET_HEADS = new Set(
  Object.values(COFUNCTION_SHIFT).map((m) => m.fn)
);
const MIXED_TRIG_HEADS = new Set(
  ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'].filter(
    (h) => !SHIFT_SOURCE_HEADS.has(h) && !SHIFT_TARGET_HEADS.has(h)
  )
);
function hasMixedPartnerTrig(e: Expression): boolean {
  if (MIXED_TRIG_HEADS.has(e.operator)) return true;
  return e.ops?.some(hasMixedPartnerTrig) ?? false;
}

/** Collect the (stringified) arguments of every shift-TARGET head (`csc`, and —
 * when cot enabled — `tan`) in the tree, into `out`. */
function collectTargetArgs(e: Expression, out: Set<string>): void {
  if (SHIFT_TARGET_HEADS.has(e.operator) && e.ops?.length === 1)
    out.add(e.ops[0].toString());
  if (e.ops) for (const o of e.ops) collectTargetArgs(o, out);
}

/** True if the tree carries a target head at 2+ DISTINCT arguments — the
 * signature of a desynchronized within-pair reflection (`csc[θ]·csc[θ+π/2]`
 * from `csc[θ]·sec[θ]`). A pure-source reflection lands every target on the SAME
 * `arg+π/2`, so this stays false; a genuine `csc·sec` mix trips it and the
 * reflection is reverted. */
function hasDesyncedTargetArgs(e: Expression): boolean {
  const args = new Set<string>();
  collectTargetArgs(e, args);
  return args.size >= 2;
}

// The inert working form is not canonical, and `.add()`, `.mul()` and `.neg()`
// require canonical operands: the rewrites below build their sums and products
// with `ce.function`, which canonicalizes its operands.

/** `arg + sign·π/2`. */
function shiftArg(
  ce: ComputeEngine,
  arg: Expression,
  sign: 1 | -1
): Expression {
  // π/2 is canonical, so `.div()` and `.neg()` are safe on it; it is spelled
  // as `isReflectedReciprocal` spells it.
  const piHalf = ce.Pi.div(2);
  return ce.function('Add', [arg, sign === 1 ? piHalf : piHalf.neg()]);
}

/** `-e`. */
function inertNeg(ce: ComputeEngine, e: Expression): Expression {
  return ce.function('Negate', [e]);
}

function cofunctionShiftRec(
  ce: ComputeEngine,
  e: Expression,
  x: string
): Expression {
  const map = COFUNCTION_SHIFT[e.operator];
  if (map && e.ops?.length === 1 && polyDegreeX(e.ops[0], x) === 1) {
    const shifted = ce.function(map.fn, [shiftArg(ce, e.ops[0], 1)]);
    return map.sign === 1 ? shifted : inertNeg(ce, shifted);
  }
  const ops = e.ops;
  if (!ops || ops.length === 0) return e;
  const newOps = ops.map((o) => cofunctionShiftRec(ce, o, x));
  if (newOps.every((o, i) => o === ops[i])) return e;
  return ce.function(e.operator, newOps);
}

/** Reflect an inert `sec` (and, unless `RUBI_NO_COFN_COT`, `cot`) onto the
 * authored `csc`/`tan` cofunction via the quarter-period shift (identity when none
 * appears). See the block comment. Runs at deactivation time, before
 * `reciprocalToPower`, so a fractional-power `sec` reflects to a `csc` that
 * survives to the 4.5 csc rule family. If the reflection would desynchronize a
 * within-pair `csc·sec` mix into a target head at two different arguments (the
 * 4.1.0 `Csc^2·(b·Sec)^(5/2)` case), it is reverted — leaving those to the
 * fractional-reciprocal freeze and the bundled mixed rules. */
export function cofunctionShift(
  ce: ComputeEngine,
  e: Expression,
  x: string
): Expression {
  if (!hasCofunctionTrig(e)) return e;
  if (hasMixedPartnerTrig(e)) return e; // mixed cross-pair: leave to unifyInertTrig
  const shifted = cofunctionShiftRec(ce, e, x);
  if (hasDesyncedTargetArgs(shifted)) return e; // within-pair arg desync: revert
  return shifted;
}

// Reciprocal inert heads → negative power of their base cofunction: `csc→1/sin`,
// `sec→1/cos`. Unlike Mathematica Rubi — which keeps `csc`/`sec` as distinct
// inert heads and carries a full parallel family of `(b·csc)^n`/`(b·sec)^n`
// rules — this port routes reciprocal-head integrands through the sine/cosine
// POWER rules, which already handle negative exponents (`∫sin·cos^-5` closes
// but `∫sin·sec^5` did not, because `sec` is an opaque head no `(d·cos)^n`
// pattern matches). Rewriting the reciprocal to a negative power collapses
// products like `sin·csc^5 → sin^-4` and exposes `cos·csc^5 → cos·sin^-5` to
// the odd-power substitution, so the whole `(g cos)^p (a+b sin)^m (c+d sin)^n`
// (§4.1.2.2) and bare `∫csc^n`/`∫sec^n` families close. Value-preserving.
const RECIP_BASE: Record<string, string> = { csc: 'sin', sec: 'cos' };

// R13 — sec-specific binomial routing. A `csc` produced by the R11
// `sec[θ]→csc[θ+π/2]` reflection carries a +π/2 term in its (linear) argument —
// the structural signature of a reflection-produced head. The default
// `reciprocalToPower` rewrite would convert such a csc to `1/sin[θ+π/2]`; inside
// a binomial (`a + b·sec → a + b·csc[θ+π/2] → a + b/sin[θ+π/2]`) that matches NO
// csc-binomial rule, so `∫1/(a+b·sec)`, `∫(a+b·sec)^n`, `∫sec^k/(a+a·sec)` and
// their pure-sec relatives stay inert. Keeping the reflected csc RAW instead
// leaves the `(a+b·csc)` / `(d·csc)^n (a+b·csc)^m` forms the 4.5.1 csc-binomial
// rule family matches. Because `cofunctionShift` fires only for pure-source
// (pure-sec) integrands, the reflected csc appears only in a pure-sec context;
// natural (unshifted) csc/sec heads carry no +π/2 term and always convert, so
// the 4.1 Sine csc-binomial families that RELY on `csc→1/sin` are untouched
// (R11 measured a −20 regression from the naive GLOBAL Add-summand exemption).
// Only the sec→csc reflection produces the +π/2 signature; the cot→tan
// reflection produces `tan`, which is not a reciprocal head and never reaches
// this code — so this is inherently sec-specific.
//
// The carve-out is kept raw across the WHOLE integrand (so its reduction-chain
// subproblems — bare `csc^k` factors with no binomial present — also stay raw),
// UNLESS the integrand carries a POWER of a pure `a+b·sec^2` binomial:
// `(a+b·sec^2)^p` with an `Add` base that has a reflected-csc summand of power
// ≥2 and NO power-1 reflected-csc summand. That is the 4.5.7
// `(d trig)^m (a+b·(c·sec)^n)^p` family, which routes through the sin/cos-power
// rules via `sec^2→cos^-2` — keeping it raw there leaves it inert. Everything
// else keeps the raw form: the `a+b·sec` linear binomials (4.5.1), the
// `A+B·sec+C·sec^2` trinomials (4.5.4, which carry a power-1 sec term), AND a
// bare `A+C·sec^2` polynomial FACTOR at power +1 (4.5.4, not a `Power` base).
// Gated by RUBI_NO_SECBIN for A/B.
const NO_SECBIN = process.env.RUBI_NO_SECBIN !== undefined;

// RUBI_NO_R25: disable the ExpandIntegrand `(d+e·x^(n/2))/(a+b·x^n)` guard
// (Phase R25 symbolic-quartic closer) — for A/B measuring its effect.
const NO_R25 = process.env.RUBI_NO_R25 !== undefined;

/** True if `e` is a shift-TARGET reciprocal head (`csc`) whose single argument
 * carries the +π/2 reflection signature (a linear arg plus a π/2 summand), i.e.
 * a head produced by `cofunctionShift`'s `sec→csc[·+π/2]` reflection. */
function isReflectedReciprocal(ce: ComputeEngine, e: Expression): boolean {
  if (RECIP_BASE[e.operator] === undefined) return false; // csc/sec heads only
  if (!SHIFT_TARGET_HEADS.has(e.operator)) return false; // reflection target (csc)
  const arg = e.ops?.[0];
  if (!arg || arg.operator !== 'Add') return false;
  const piHalf = ce.Pi.div(2);
  return arg.ops?.some((t) => t.isSame(piHalf)) ?? false;
}

/** The power at which a reflected csc appears in `f` (a single `Add` summand,
 * up to a scalar `Multiply` coefficient): 1 for `b·csc`, ≥2 for `b·csc^n`, and
 * 0 if `f` carries no reflected csc. */
function reflectedCscDegree(ce: ComputeEngine, f: Expression): number {
  if (isReflectedReciprocal(ce, f)) return 1;
  if (f.operator === 'Power' && f.ops?.length === 2) {
    const [base, exp] = f.ops;
    if (isReflectedReciprocal(ce, base) && isLiteralInteger(exp)) {
      const n = exp.re;
      return typeof n === 'number' ? Math.abs(n) : 0;
    }
    return 0;
  }
  if (f.operator === 'Multiply')
    return Math.max(0, ...(f.ops?.map((g) => reflectedCscDegree(ce, g)) ?? []));
  return 0;
}

/** True if `add` is a PURE non-linear reflected-csc binomial: an `Add` with a
 * reflected-csc summand of power ≥2 and no power-1 reflected-csc summand
 * (`a+b·sec^2`, no linear `sec` term). */
function isPureQuadraticReflectedBinomial(
  ce: ComputeEngine,
  add: Expression
): boolean {
  if (add.operator !== 'Add') return false;
  let hasLinear = false;
  let hasHigher = false;
  for (const o of add.ops ?? []) {
    const d = reflectedCscDegree(ce, o);
    if (d === 1) hasLinear = true;
    else if (d >= 2) hasHigher = true;
  }
  return hasHigher && !hasLinear;
}

/** True if the tree contains a POWER whose base is a pure `a+b·sec^2` binomial
 * (`(a+b·sec^2)^p`) — the 4.5.7 signature that switches the R13 carve-out OFF
 * for this integrand, so the reflected csc convert and route to the sin/cos
 * rules. A bare `A+C·sec^2` polynomial factor at power +1 (a `Multiply` term,
 * not a `Power` base — 4.5.4) does NOT trip this and keeps the raw form. */
function hasReflectedNonLinearBinomial(
  ce: ComputeEngine,
  e: Expression
): boolean {
  if (
    e.operator === 'Power' &&
    e.ops?.length === 2 &&
    isPureQuadraticReflectedBinomial(ce, e.ops[0])
  )
    return true;
  return e.ops?.some((o) => hasReflectedNonLinearBinomial(ce, o)) ?? false;
}

/** Rewrite one node. `frozen` is set inside the base of a NON-integer power:
 * there the reciprocal must NOT be converted, because `(b·sec[θ])^(1/2)` and
 * `(b·cos[θ]^-1)^(1/2)` disagree on the principal branch (the √ of a reciprocal
 * ≠ the reciprocal of the √ where the base is negative) — converting there
 * flips the sign on part of the real axis (observed as wrong magnitudes on the
 * half-integer `√(b·sec)` cases). Only integer powers of a reciprocal head are
 * branch-safe, and those still fold. `keepRaw` (R13) holds back every reflected
 * `csc` from conversion when the integrand carries a linear-in-sec binomial. */
function reciprocalToPowerRec(
  ce: ComputeEngine,
  e: Expression,
  frozen: boolean,
  keepRaw: boolean
): Expression {
  if (e.operator === 'Power' && e.ops?.length === 2) {
    const [base, exp] = e.ops;
    const expInt = isLiteralInteger(exp);
    const recip = RECIP_BASE[base.operator];
    if (
      !frozen &&
      !(keepRaw && isReflectedReciprocal(ce, base)) &&
      expInt &&
      recip !== undefined &&
      base.ops?.length === 1
    )
      return ce.function('Power', [
        ce.function(recip, [
          reciprocalToPowerRec(ce, base.ops[0], false, keepRaw),
        ]),
        exp.neg(),
      ]);
    const newBase = reciprocalToPowerRec(ce, base, frozen || !expInt, keepRaw);
    const newExp = reciprocalToPowerRec(ce, exp, frozen, keepRaw);
    if (newBase === base && newExp === exp) return e;
    return ce.function('Power', [newBase, newExp]);
  }
  const recip = RECIP_BASE[e.operator];
  if (
    !frozen &&
    !(keepRaw && isReflectedReciprocal(ce, e)) &&
    recip !== undefined &&
    e.ops?.length === 1
  )
    return ce.function('Power', [
      ce.function(recip, [reciprocalToPowerRec(ce, e.ops[0], false, keepRaw)]),
      ce.NegativeOne,
    ]);
  const ops = e.ops;
  if (!ops || ops.length === 0) return e;
  const newOps = ops.map((o) => reciprocalToPowerRec(ce, o, frozen, keepRaw));
  if (newOps.every((o, i) => o === ops[i])) return e;
  return ce.function(e.operator, newOps);
}

/** True if a `csc`/`sec` reciprocal head appears anywhere in the tree. */
function hasReciprocalTrig(e: Expression): boolean {
  if (RECIP_BASE[e.operator] !== undefined) return true;
  return e.ops?.some(hasReciprocalTrig) ?? false;
}

/** True if a `csc`/`sec` head appears raised to a NON-integer power (including
 * under `Sqrt`, or as `(coef·sec)^(1/2)`). Converting such a reciprocal to a
 * cosine/sine power is branch-unsafe — `√(b·sec) ≠ √(b/cos)` off the principal
 * branch — and even a branch-safe INTEGER `csc`/`sec` factor sharing the
 * integrand with such a half-integer reciprocal exposes it to elliptic rules
 * that return branch-wrong forms. So skip the whole rewrite for those
 * (R3 half-integer-power territory). A fractional power of a *plain* sin/cos
 * (with only integer csc/sec present) is unaffected — that conversion is safe
 * and closes real cases (e.g. `csc/(d·cos)^(7/2)`). */
function hasFractionalReciprocalTrig(e: Expression): boolean {
  if (e.operator === 'Sqrt')
    return e.ops?.[0] ? hasReciprocalTrig(e.ops[0]) : false;
  if (e.operator === 'Power' && e.ops?.length === 2) {
    const [base, exp] = e.ops;
    if (!isLiteralInteger(exp) && hasReciprocalTrig(base)) return true;
  }
  return e.ops?.some(hasFractionalReciprocalTrig) ?? false;
}

/** Rewrite inert reciprocal trig heads to negative powers: `csc[θ]→sin[θ]^-1`,
 * `sec[θ]→cos[θ]^-1` (identity when neither appears). See the block comment.
 * Only branch-safe (integer-exponent) occurrences are converted, and the whole
 * rewrite is skipped for integrands carrying a half-integer csc/sec power. */
export function reciprocalToPower(
  ce: ComputeEngine,
  e: Expression
): Expression {
  if (hasFractionalReciprocalTrig(e)) return e;
  // R13: keep reflected csc raw across the integrand for the 4.5.1 csc-binomial
  // rules, unless it carries a `a+b·sec^2` non-linear binomial (→ 4.5.7, which
  // needs the sin/cos-power routing). Disabled entirely under RUBI_NO_SECBIN.
  const keepRaw = !NO_SECBIN && !hasReflectedNonLinearBinomial(ce, e);
  return reciprocalToPowerRec(ce, e, false, keepRaw);
}

// ---------------------------------------------------------------------------
// UnifyInertTrigFunction (cofunction-shift subset) — the last step of Rubi's
// DeactivateTrig pipeline (IntegrationUtilityFunctions.m). Rubi has NO Cosine
// chapter: a STANDALONE cosine is rewritten to a sine of a shifted argument so
// it routes to the sine rules. The clause (verified against Rubi via
// wolframscript, source line 6576):
//
//   (a + b·cos[e+f·x])^n  →  (a + b·sin[e + π/2 + f·x])^n   /; FreeQ[{a,b,e,f,n}]
//
// So bare `∫cos^n` becomes `∫sin[π/2+x]^n` → the bare-sine power rule 4.1.1.1#1,
// and `∫(a+b·cos)^n` routes to the sine-binomial rules. It fires ONLY when
// cosine is the sole x-dependent trig: a *mixed* sin·cos integrand keeps its
// cosine (handled by the `(g cos)^p (a+b sin)^m` rules), exactly as Rubi's
// `DeactivateTrig[(1+sin)·cos^4]` keeps `cos^4·(1+sin)`.
// ---------------------------------------------------------------------------

/** A term `(x-free coef)·cos[linear arg]` (or bare `cos[linear arg]`): returns
 * `{coef, arg}`, else null. */
function cosTermParts(
  t: Expression,
  x: string
): { coef: Expression; arg: Expression } | null {
  if (t.operator === 'cos' && t.ops) {
    return polyDegreeX(t.ops[0], x) === 1
      ? { coef: t.engine.One, arg: t.ops[0] }
      : null;
  }
  if (t.operator === 'Multiply' && t.ops) {
    const cosFactors = t.ops.filter((o) => o.operator === 'cos');
    const rest = t.ops.filter((o) => o.operator !== 'cos');
    if (cosFactors.length !== 1 || rest.some((o) => o.has(x))) return null;
    const c = cosFactors[0];
    if (!c.ops || polyDegreeX(c.ops[0], x) !== 1) return null;
    const coef =
      rest.length === 0
        ? t.engine.One
        : rest.length === 1
          ? rest[0]
          : t.engine.function('Multiply', rest);
    return { coef, arg: c.ops[0] };
  }
  return null;
}

/** `a + b·cos[arg]` → `a + b·sin[arg + π/2]` when the base's only x-dependence
 * is a single linear-argument cosine (the standalone-cosine clause); else null. */
function cosBaseToSin(
  ce: ComputeEngine,
  base: Expression,
  x: string
): Expression | null {
  const terms = base.operator === 'Add' && base.ops ? base.ops : [base];
  const xfree: Expression[] = [];
  const cosCoefs: Expression[] = [];
  let cosArg: Expression | null = null;
  for (const t of terms) {
    if (!t.has(x)) {
      xfree.push(t);
      continue;
    }
    const parts = cosTermParts(t, x);
    if (parts === null) return null; // an x-dependent non-cosine term ⇒ not standalone
    if (cosArg === null) cosArg = parts.arg;
    else if (!cosArg.isSame(parts.arg)) return null;
    cosCoefs.push(parts.coef);
  }
  if (cosArg === null) return null; // no cosine present
  const cosCoef =
    cosCoefs.length === 1 ? cosCoefs[0] : ce.function('Add', cosCoefs);
  const shifted = ce.function('sin', [shiftArg(ce, cosArg, 1)]);
  const sinTerm = cosCoef.isSame(1)
    ? shifted
    : ce.function('Multiply', [cosCoef, shifted]);
  const a = ce.function('Add', xfree.length === 0 ? [ce.Zero] : xfree);
  return a.isSame(0) ? sinTerm : ce.function('Add', [...xfree, sinTerm]);
}

// Inert trig heads (lowercase), as produced by DeactivateTrig.
const INERT_TRIG = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc']);

// A single trig monomial `coef·trig[arg]` (`{ head, coef, arg }`) or a binomial
// `a + b·trig[arg]` (`{ head, a, b, arg }`), as recognized inside a product
// factor's base. `coef`/`a`/`b` are x-free; `arg` is linear in x.
type TrigMono = { head: string; coef: Expression; arg: Expression };
type TrigBinom = {
  head: string;
  a: Expression;
  b: Expression;
  arg: Expression;
};

/** `coef·trig[linear arg]` (or bare `trig[linear arg]`) → `{head, coef, arg}`,
 * else null. `coef` must be x-free. */
function trigMonoParts(e: Expression, x: string): TrigMono | null {
  if (INERT_TRIG.has(e.operator) && e.ops) {
    return polyDegreeX(e.ops[0], x) === 1
      ? { head: e.operator, coef: e.engine.One, arg: e.ops[0] }
      : null;
  }
  if (e.operator === 'Multiply' && e.ops) {
    const trig = e.ops.filter((o) => INERT_TRIG.has(o.operator));
    const rest = e.ops.filter((o) => !INERT_TRIG.has(o.operator));
    if (trig.length !== 1 || rest.some((o) => o.has(x))) return null;
    const t = trig[0];
    if (!t.ops || polyDegreeX(t.ops[0], x) !== 1) return null;
    const coef =
      rest.length === 0
        ? e.engine.One
        : rest.length === 1
          ? rest[0]
          : e.engine.function('Multiply', rest);
    return { head: t.operator, coef, arg: t.ops[0] };
  }
  return null;
}

/** `a + b·trig[linear arg]` (x-free constant part `a`, single trig term) →
 * `{head, a, b, arg}`, else null. */
function trigBinomParts(
  ce: ComputeEngine,
  e: Expression,
  x: string
): TrigBinom | null {
  if (e.operator !== 'Add' || !e.ops) return null;
  const xfree: Expression[] = [];
  let mono: TrigMono | null = null;
  for (const t of e.ops) {
    if (!t.has(x)) {
      xfree.push(t);
      continue;
    }
    if (mono !== null) return null; // a second x-dependent term ⇒ not a binomial
    mono = trigMonoParts(t, x);
    if (mono === null) return null;
  }
  if (mono === null) return null;
  const a = xfree.length === 0 ? ce.Zero : ce.function('Add', xfree);
  return { head: mono.head, a, b: mono.coef, arg: mono.arg };
}

// A product factor `(base)^exp` classified as monomial or binomial. `exp` is
// x-free (default 1).
type Factor =
  | {
      kind: 'mono';
      head: string;
      coef: Expression;
      arg: Expression;
      exp: Expression;
    }
  | {
      kind: 'binom';
      head: string;
      a: Expression;
      b: Expression;
      arg: Expression;
      exp: Expression;
    };

/** Classify a single product factor into a trig monomial or binomial power,
 * else null. */
function classifyFactor(
  ce: ComputeEngine,
  f: Expression,
  x: string
): Factor | null {
  let exp: Expression = ce.One;
  let base = f;
  if (f.operator === 'Power' && f.ops) {
    if (f.ops[1].has(x)) return null; // exponent must be x-free
    exp = f.ops[1];
    base = f.ops[0];
  }
  const m = trigMonoParts(base, x);
  if (m) return { kind: 'mono', head: m.head, coef: m.coef, arg: m.arg, exp };
  const bi = trigBinomParts(ce, base, x);
  if (bi)
    return { kind: 'binom', head: bi.head, a: bi.a, b: bi.b, arg: bi.arg, exp };
  return null;
}

/** Build `(coef·head[arg])^exp` (dropping a unit coefficient / exponent). */
function buildMono(
  ce: ComputeEngine,
  coef: Expression,
  head: string,
  arg: Expression,
  exp: Expression
): Expression {
  const node = ce.function(head, [arg]);
  const base = coef.isSame(1) ? node : ce.function('Multiply', [coef, node]);
  return exp.isSame(1) ? base : ce.function('Power', [base, exp]);
}

/** Build `(a + b·head[arg])^exp` (dropping a zero constant / unit exponent). */
function buildBinom(
  ce: ComputeEngine,
  a: Expression,
  b: Expression,
  head: string,
  arg: Expression,
  exp: Expression
): Expression {
  const node = ce.function(head, [arg]);
  const term = b.isSame(1) ? node : ce.function('Multiply', [b, node]);
  const base = a.isSame(0) ? term : ce.function('Add', [a, term]);
  return exp.isSame(1) ? base : ce.function('Power', [base, exp]);
}

// Two-factor cofunction-shift clauses (IntegrationUtilityFunctions.m §1.0,
// 1.1.2, 1.1.3). Rubi has no Cosine chapter, so a cos *binomial* `(a+b·cos)` —
// or a cos/cofunction *monomial* product (cos·csc, cos·sec) with no sine —
// must be rewritten so the sine rules apply. The two factors share a single
// linear argument θ; the shift θ→θ±π/2 turns cos into sin (or sin into cos)
// while carrying the paired monomial along so both keep a common argument.
function unifyProductClauses(
  ce: ComputeEngine,
  f1: Expression,
  f2: Expression,
  x: string
): Expression | null {
  const c1 = classifyFactor(ce, f1, x);
  const c2 = classifyFactor(ce, f2, x);
  if (c1 === null || c2 === null) return null;
  if (!c1.arg.isSame(c2.arg)) return null;
  const argP = shiftArg(ce, c1.arg, 1); // θ + π/2
  const argM = shiftArg(ce, c1.arg, -1); // θ − π/2

  for (const [g, h] of [
    [c1, c2],
    [c2, c1],
  ] as const) {
    if (g.kind === 'mono' && h.kind === 'mono') {
      // (a Cos)^m (b Csc)^n == (a Sin[θ+π/2])^m (-b Sec[θ+π/2])^n
      if (g.head === 'cos' && h.head === 'csc')
        return ce.function('Multiply', [
          buildMono(ce, g.coef, 'sin', argP, g.exp),
          buildMono(ce, inertNeg(ce, h.coef), 'sec', argP, h.exp),
        ]);
      // (a Cos)^m (b Sec)^n == (a Sin[θ+π/2])^m (b Csc[θ+π/2])^n
      if (g.head === 'cos' && h.head === 'sec')
        return ce.function('Multiply', [
          buildMono(ce, g.coef, 'sin', argP, g.exp),
          buildMono(ce, h.coef, 'csc', argP, h.exp),
        ]);
    }
    if (g.kind === 'mono' && h.kind === 'binom' && h.head === 'cos') {
      const binomM = buildBinom(ce, h.a, inertNeg(ce, h.b), 'sin', argM, h.exp); // a − b Sin[θ−π/2]
      const binomP = buildBinom(ce, h.a, h.b, 'sin', argP, h.exp); //       a + b Sin[θ+π/2]
      // (g Sin)^p (a+b Cos)^m == (g Cos[θ−π/2])^p (a−b Sin[θ−π/2])^m
      if (g.head === 'sin')
        return ce.function('Multiply', [
          buildMono(ce, g.coef, 'cos', argM, g.exp),
          binomM,
        ]);
      // (g Csc)^p (a+b Cos)^m == (g Sec[θ−π/2])^p (a−b Sin[θ−π/2])^m
      if (g.head === 'csc')
        return ce.function('Multiply', [
          buildMono(ce, g.coef, 'sec', argM, g.exp),
          binomM,
        ]);
      // (g Cot)^p (a+b Cos)^m == (-g Tan[θ−π/2])^p (a−b Sin[θ−π/2])^m
      if (g.head === 'cot')
        return ce.function('Multiply', [
          buildMono(ce, inertNeg(ce, g.coef), 'tan', argM, g.exp),
          binomM,
        ]);
      // (g Tan)^p (a+b Cos)^m == (-g Cot[θ+π/2])^p (a+b Sin[θ+π/2])^m
      if (g.head === 'tan')
        return ce.function('Multiply', [
          buildMono(ce, inertNeg(ce, g.coef), 'cot', argP, g.exp),
          binomP,
        ]);
    }
  }
  return null;
}

// Standalone-cosine leaf shift (the poly·cos generalization of cosBaseToSin).
// Rubi's DeactivateTrig reflects a lone linear-argument cosine onto the sine
// chapter (`cos[e+f·x] → sin[e+π/2+f·x]`, source line 6576) as a LEAF identity —
// it applies regardless of what x-dependent factors (a polynomial (c+d·x)^m, a
// reciprocal (c+d·x)^-k, …) multiply the cosine. `cosBaseToSin`/`unifyInertTrig`
// only cover the base of a `(a+b·cos)^n` power (x-free coefficient), so a
// poly·cos product (`∫(c+d·x)^m·cos`, `∫cos/(c+d·x)^k`) was NOT reflected and
// stranded — the sine-chapter reduction `∫(c+d·x)^m·sin → …+∫(c+d·x)^(m-1)·cos`
// (4.1.10 #1) bottoms out in exactly such a `poly·cos` sub-integral whose
// closing rule lives in the unbundled Cosine chapter. This full-tree leaf
// rewrite closes it. Gated to fire ONLY when cosine is the SOLE trig head: any
// other inert trig (sin/tan/cot/sec/csc) means a mixed cross-pair form where a
// blind reflection desyncs arguments or steals a mixed-rule match — left to the
// two-factor clauses in `unifyInertTrig` and the bundled mixed rules.
const NON_COS_INERT_TRIG = new Set(['sin', 'tan', 'cot', 'sec', 'csc']);
function hasNonCosInertTrig(e: Expression): boolean {
  if (NON_COS_INERT_TRIG.has(e.operator)) return true;
  return e.ops?.some(hasNonCosInertTrig) ?? false;
}
function hasLinearArgCos(e: Expression, x: string): boolean {
  if (
    e.operator === 'cos' &&
    e.ops?.length === 1 &&
    polyDegreeX(e.ops[0], x) === 1
  )
    return true;
  return e.ops?.some((o) => hasLinearArgCos(o, x)) ?? false;
}
function cosLeafShiftRec(
  ce: ComputeEngine,
  e: Expression,
  x: string
): Expression {
  if (
    e.operator === 'cos' &&
    e.ops?.length === 1 &&
    polyDegreeX(e.ops[0], x) === 1
  )
    return ce.function('sin', [shiftArg(ce, e.ops[0], 1)]);
  const ops = e.ops;
  if (!ops || ops.length === 0) return e;
  const newOps = ops.map((o) => cosLeafShiftRec(ce, o, x));
  if (newOps.every((o, i) => o === ops[i])) return e;
  return ce.function(e.operator, newOps);
}

/** Rubi DeactivateTrig standalone-cosine reflection as a full-tree LEAF rewrite:
 * when cosine (with a linear argument) is the SOLE x-dependent trig head, map
 * every `cos[e+f·x] → sin[e+π/2+f·x]` so the integrand routes to the sine
 * chapter (Rubi has no Cosine chapter). Generalizes `unifyInertTrig`'s
 * base-only cos→sin to poly·cos products (`∫(c+d·x)^m·cos`, `∫cos/(c+d·x)^k`).
 * A strict no-op when any other inert trig head is present (mixed cross-pair,
 * handled by the two-factor clauses) or no linear-argument cosine appears. */
export function standaloneCosineShift(
  ce: ComputeEngine,
  e: Expression,
  x: string
): Expression {
  if (hasNonCosInertTrig(e)) return e;
  if (!hasLinearArgCos(e, x)) return e;
  return cosLeafShiftRec(ce, e, x);
}

/** UnifyInertTrigFunction[u, x] (cofunction-shift subset): rewrites a
 * standalone inert cosine power/binomial `(a+b·cos)^n` to the sine cofunction
 * `(a+b·sin[arg+π/2])^n`, and the two-factor cos/cofunction product clauses
 * (`(a cos)^m (b csc/sec)^n`, `(g sin/csc/cot/tan)^p (a+b cos)^m`) to their
 * sine-chapter forms. A no-op otherwise (incl. mixed sin·cos integrands that
 * the sine rules already handle). */
export function unifyInertTrig(
  ce: ComputeEngine,
  u: Expression,
  x: string
): Expression {
  // Rubi: UnifyInertTrigFunction[a_*u_,x] := a*UnifyInertTrigFunction[u,x] /;
  // FreeQ[a,x] — split off x-free factors, then match the two-factor product
  // clauses on the x-dependent factors. Anything else falls through to the
  // single-factor path below (which still handles a lone `coef·cos` monomial).
  if (u.operator === 'Multiply' && u.ops) {
    const xfree = u.ops.filter((o) => !o.has(x));
    const dep = u.ops.filter((o) => o.has(x));
    if (dep.length === 2) {
      const conv = unifyProductClauses(ce, dep[0], dep[1], x);
      if (conv !== null)
        return xfree.length === 0
          ? conv
          : ce.function('Multiply', [...xfree, conv]);
    }
  }

  let base = u;
  let n: Expression | null = null;
  if (u.operator === 'Power' && u.ops) {
    if (u.ops[1].has(x)) return u; // exponent must be x-free
    base = u.ops[0];
    n = u.ops[1];
  }
  const conv = cosBaseToSin(ce, base, x);
  if (conv === null) return u;
  return n === null ? conv : ce.function('Power', [conv, n]);
}

// Active trig single-node test (one of Sin/Cos/Tan/Cot/Sec/Csc), used by the
// reverse-chain and FunctionOfTrig utilities below (which run on ACTIVE heads,
// the rules pre-wrap their arguments in ActivateTrig).
function activeTrigHeadQ(e: Expression): boolean {
  return TO_INERT[e.operator] !== undefined;
}

// ---------------------------------------------------------------------------
// Reverse chain rule: EasyDQ + DerivativeDivides (4.7.5 #64–#67).
//
// DerivativeDivides[y, u, x] (IntegrationUtilityFunctions.m): if d/dx(y)
// divides u with an x-free quotient q, returns q — so ∫ u·y^m dx = q·y^(m+1)/
// (m+1) (e.g. ∫cos·sin⁴ has y=sin, u=cos, q = cos/cos = 1). Otherwise returns
// the symbol `False`. The 4.7.5 rules gate via `With[{q=DerivativeDivides[…]},
// … /; Not[FalseQ[q]]]`, so the non-applicable branch MUST return the False
// *symbol*, never RuleFail (a throw would abort the whole rule, not just this
// binding).
//
// Performance (the naive port stalled the benchmark — it ran D+Simplify on
// every wrong AC binding of every integrand): (1) `easyDQ` short-circuits any
// y that is not cheap to differentiate before any D/Simplify; (2) the quotient
// u/v is formed canonically first and only `safeSimplify`d when it still
// carries x (the common trig case `cos/cos`, `sec²/sec²` reduces in canonical
// form, so Simplify is skipped entirely).
// ---------------------------------------------------------------------------

/** Rubi EasyDQ — conservative: true iff y is cheap to differentiate wrt x.
 * Fail-closed (unknown shapes → false), which only makes DerivativeDivides
 * decline a binding; it never produces a wrong quotient. */
function easyDQ(u: Expression, x: string): boolean {
  if (!u.ops || u.ops.length === 0 || !u.has(x)) return true; // atom / x-free
  const op = u.operator;
  if (CALCULUS_FNS.has(op)) return false;
  if (op === 'Power') return !u.ops[1].has(x) && easyDQ(u.ops[0], x);
  if (op === 'Divide') return u.ops.every((o) => easyDQ(o, x));
  if (u.ops.length === 1) return easyDQ(u.ops[0], x); // Sin[v], Cos[v], Negate…
  if (op === 'Multiply') {
    const nonfree = u.ops.filter((o) => o.has(x));
    return nonfree.length <= 1 && nonfree.every((o) => easyDQ(o, x));
  }
  if (op === 'Add') return u.ops.every((o) => easyDQ(o, x));
  return false;
}

/** DerivativeDivides[y, u, x] — see block comment. Returns the x-free quotient
 * or the `False` symbol. */
function derivativeDivides(y: Expression, u: Expression, ctx: Ctx): Expression {
  const ce = ctx.ce;
  const x = ctx.x;
  const FALSE = ce.symbol('False');
  // Rubi: MatchQ[y, a_.*x /; FreeQ[a,x]] → False (degree-1 monomial, no
  // constant term: the trivial linear case handled by polynomial rules).
  const ydeg = polyDegreeX(y, x);
  if (ydeg === 1) {
    const yc = polyCoeffsX(y, x);
    if (yc !== null && yc.length === 2 && zeroQ(yc[0])) return FALSE;
  }
  // Rubi: If[PolynomialQ[y], PolynomialQ[u] && Exponent[u]==Exponent[y]-1,
  // EasyDQ[y]] — a hard gate before any differentiation.
  if (ydeg >= 0) {
    const udeg = polyDegreeX(u, x);
    if (!(udeg >= 0 && udeg === ydeg - 1)) return FALSE;
  } else if (!easyDQ(y, x)) {
    return FALSE;
  }
  const v = ce.function('D', [y, ce.symbol(x)]).evaluate();
  if (zeroQ(v)) return FALSE;
  let q = u.div(v); // canonical quotient: cos/cos → 1, sin⁴/(−sin) → −sin³
  if (!q.has(x)) return q;
  q = safeSimplify(q);
  if (!q.has(x)) return q;
  return FALSE;
}

// ---------------------------------------------------------------------------
// FunctionOfTrig[u, x] (IntegrationUtilityFunctions.m): returns the linear
// argument v such that u is a function of trig functions all sharing v
// (commensurate arguments), else the `False` symbol. It gates the universal
// tan-half substitution rule 4.7.5#83. Without it, `Not[FalseQ[FunctionOfTrig
// [u,x]]]` was vacuously true (the unimplemented head built an inert node, not
// False), so #83 fired on EVERY integrand — even pure-algebraic ones like x⁴ —
// and recursed via SubstFor to the depth cap, exhausting the driver budget
// before earlier reverse-chain rules could fire. Implemented fail-closed: a
// non-trig subterm of x (an unknown function, a bare x, a polynomial in x)
// makes the whole thing False, matching Rubi.
// ---------------------------------------------------------------------------

// false = incompatible (Rubi False); null = no trig seen yet (Rubi Null);
// Expression = the common argument found so far.
type FotState = Expression | null | false;

function fotAux(u: Expression, v: FotState, x: string): FotState {
  if (v === false) return false;
  if (!u.ops || u.ops.length === 0) {
    // atom: a bare x kills it (not a function *of* trig); else propagate v
    return u.symbol === x ? false : v;
  }
  if (activeTrigHeadQ(u) && polyDegreeX(u.ops[0], x) === 1) {
    const arg = u.ops[0];
    if (v === null) return arg;
    if (arg.isSame(v)) return v; // fast path: identical arguments
    // commensurate-argument check (Sin[x] with Sin[2x] etc.):
    // v=a+b·x, arg=c+d·x; need a·d−b·c = 0 and b/d rational.
    const vc = polyCoeffsX(v, x);
    const ac = polyCoeffsX(arg, x);
    if (vc === null || ac === null || vc.length > 2 || ac.length > 2)
      return false;
    const a = vc[0] ?? u.engine.Zero;
    const b = vc[1] ?? u.engine.Zero;
    const c = ac[0] ?? u.engine.Zero;
    const d = ac[1] ?? u.engine.Zero;
    if (!zeroQ(a.mul(d).sub(b.mul(c)))) return false;
    const bd = safeSimplify(b.div(d));
    if (!(bd.isNumberLiteral && bd.isRational === true)) return false;
    const num = bd.numerator;
    return a.div(num).add(b.div(num).mul(u.engine.symbol(x)));
  }
  if (CALCULUS_FNS.has(u.operator)) return false;
  // recurse over operands, threading the argument state
  let w: FotState = v;
  for (const op of u.ops) {
    w = fotAux(op, w, x);
    if (w === false) return false;
  }
  return w;
}

/** FunctionOfTrig[u, x]: the common linear trig argument, or the False symbol. */
function functionOfTrig(
  ce: ComputeEngine,
  u: Expression,
  x: string
): Expression {
  const r = fotAux(activateTrig(ce, u), null, x);
  return r === null || r === false ? ce.symbol('False') : r;
}

// ---------------------------------------------------------------------------
// FunctionOfExponential family (IntegrationUtilityFunctions.m): recognize when
// an integrand u is a function of a single F^v (F constant, v linear in x) and
// rewrite F^v → x, for the master exponential-substitution rule 2.3#97:
//   Int[u] = v/D[v,x] · Subst[Int[FunctionOfExponentialFunction[u]/x, x], x, v]
// Rubi threads fluid $base$/$expon$/$exponFlag$; here the state is explicit.
// Hyperbolic heads count as exponentials (Sinh[w] ≡ (E^w−E^−w)/2), so the same
// machinery serves the Chapter-6 active-hyperbolic integrands.
// ---------------------------------------------------------------------------

const HYPERBOLIC_HEADS = new Set([
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
]);

/** Does u contain a hyperbolic function head anywhere in its tree? Used by the
 *  driver's Chapter-6 exponential fallback to decide whether to attempt it. */
export function containsHyperbolic(u: Expression): boolean {
  if (HYPERBOLIC_HEADS.has(u.operator)) return true;
  return (u.ops ?? []).some(containsHyperbolic);
}

type FoeState = {
  base: Expression | null; // F (the common exponential base)
  expon: Expression | null; // v (the linear exponent), reduced to primitive
  flag: boolean; // an explicit exponential (Power) occurred
};

const linX = (u: Expression, x: string): boolean => polyDegreeX(u, x) === 1;

/** Coefficient of xᵏ in a constant/linear expr (0 when absent). */
function coeffX(u: Expression, x: string, k: number): Expression {
  const c = polyCoeffsX(u, x);
  return c && c[k] !== undefined ? c[k] : u.engine.Zero;
}

/** FunctionOfExponentialTestAux: register the first exponential, or
 *  commensurate-check a later base^expon against the running state. */
function foeTestAux(
  base: Expression,
  expon: Expression,
  x: string,
  st: FoeState
): boolean {
  const ce = base.engine;
  if (st.base === null) {
    st.base = base;
    st.expon = expon;
    return true;
  }
  // tmp = Log[base]·Coeff[expon,x,1] / (Log[$base$]·Coeff[$expon$,x,1]).
  // The exponentials share a common base iff tmp is rational.
  let tmp = safeSimplify(
    base
      .ln()
      .mul(coeffX(expon, x, 1))
      .div(st.base.ln().mul(coeffX(st.expon!, x, 1)))
  );
  if (!(tmp.isNumberLiteral && tmp.isRational === true)) return false;

  // Do the constant terms share the same ratio? (skip when $expon$ has none)
  const e0 = coeffX(st.expon!, x, 0);
  let constCommensurate = false;
  if (!zeroQ(e0)) {
    const tmp0 = safeSimplify(
      base
        .ln()
        .mul(coeffX(expon, x, 0))
        .div(st.base.ln().mul(e0))
    );
    constCommensurate = tmp.isSame(tmp0);
  }

  // Base normalization for positive-integer bases (e.g. 2^x with 4^x): keep the
  // smaller base, invert tmp.
  if (
    isLiteralInteger(base) &&
    base.isPositive &&
    isLiteralInteger(st.base) &&
    st.base.isPositive &&
    base.isLess(st.base) === true
  ) {
    st.base = base;
    st.expon = expon;
    tmp = safeSimplify(ce.One.div(tmp));
  }

  const denom = tmp.denominator;
  if (!zeroQ(e0) && constCommensurate) {
    // constant terms commensurate: keep the full exponent, reduced
    st.expon = safeSimplify(st.expon!.div(denom));
  } else {
    // no/incommensurate constant: keep only the linear term, reduced
    st.expon = safeSimplify(
      coeffX(st.expon!, x, 1).mul(ce.symbol(x)).div(denom)
    );
  }
  if (tmp.isNegative === true && coeffX(st.expon!, x, 1).isNegative === true)
    st.expon = st.expon!.neg();
  return true;
}

/** FunctionOfExponentialTest: walk u, registering exponential bases/exponents.
 *  Returns true iff u is a function of a single common F^v. */
function foeTest(u: Expression, x: string, st: FoeState): boolean {
  const ce = u.engine;
  if (!u.has(x)) return true; // FreeQ[u,x]
  if (u.symbol === x || CALCULUS_FNS.has(u.operator)) return false;

  if (u.operator === 'Power' && u.ops && !u.ops[0].has(x)) {
    const exp = u.ops[1];
    if (linX(exp, x)) {
      st.flag = true;
      return foeTestAux(u.ops[0], exp, x, st);
    }
    // F^(a+b+…) → F^a · F^b · … : test each summand
    if (exp.operator === 'Add' && exp.ops) {
      st.flag = true;
      return exp.ops.every((t) =>
        foeTest(ce.function('Power', [u.ops![0], t]), x, st)
      );
    }
  }
  if (HYPERBOLIC_HEADS.has(u.operator) && u.ops && linX(u.ops[0], x))
    return foeTestAux(ce.E, u.ops[0], x, st);

  for (const op of u.ops ?? []) if (!foeTest(op, x, st)) return false;
  return true;
}

/** FunctionOfExponentialFunctionAux: u with F^v → x (the new integration
 *  variable), using the registered $base$/$expon$. */
function foeFunctionAux(u: Expression, x: string, st: FoeState): Expression {
  const ce = u.engine;
  if (!u.ops || u.ops.length === 0) return u; // atom

  if (u.operator === 'Power' && !u.ops[0].has(x)) {
    const G = u.ops[0];
    const w = u.ops[1];
    if (linX(w, x)) {
      const p = safeSimplify(
        G.ln()
          .mul(coeffX(w, x, 1))
          .div(st.base!.ln().mul(coeffX(st.expon!, x, 1)))
      );
      const xp = ce.symbol(x).pow(p);
      // G^(const of w) · x^p when $expon$ has no constant term, else x^p
      return zeroQ(coeffX(st.expon!, x, 0))
        ? ce.function('Power', [G, coeffX(w, x, 0)]).mul(xp)
        : xp;
    }
    if (w.operator === 'Add' && w.ops) {
      return w.ops
        .map((t) => foeFunctionAux(ce.function('Power', [G, t]), x, st))
        .reduce((a, b) => a.mul(b));
    }
  }

  if (HYPERBOLIC_HEADS.has(u.operator) && linX(u.ops[0], x)) {
    const w = u.ops[0];
    const p = safeSimplify(
      coeffX(w, x, 1).div(st.base!.ln().mul(coeffX(st.expon!, x, 1)))
    );
    const t = ce.symbol(x).pow(p);
    const inv = ce.One.div(t);
    const two = ce.box(2);
    switch (u.operator) {
      case 'Sinh':
        return t.sub(inv).div(two);
      case 'Cosh':
        return t.add(inv).div(two);
      case 'Tanh':
        return t.sub(inv).div(t.add(inv));
      case 'Coth':
        return t.add(inv).div(t.sub(inv));
      case 'Sech':
        return two.div(t.add(inv));
      case 'Csch':
        return two.div(t.sub(inv));
    }
  }

  return ce.function(
    u.operator,
    u.ops.map((op) => foeFunctionAux(op, x, st))
  );
}

/** FunctionOfExponentialQ[u,x] — u is a function of F^v with an explicit
 *  exponential present (not merely a hyperbolic). */
function functionOfExponentialQ(u: Expression, x: string): boolean {
  const st: FoeState = { base: null, expon: null, flag: false };
  return foeTest(u, x, st) && st.flag;
}

/** FunctionOfExponential[u,x] — the substitution exponential F^v. */
export function functionOfExponential(u: Expression, x: string): Expression {
  const st: FoeState = { base: null, expon: null, flag: false };
  foeTest(u, x, st);
  if (st.base === null) return u.engine.symbol('False');
  return u.engine.function('Power', [st.base, st.expon!]);
}

/** FunctionOfExponentialFunction[u,x] — u with F^v replaced by x. */
export function functionOfExponentialFunction(
  u: Expression,
  x: string
): Expression {
  const st: FoeState = { base: null, expon: null, flag: false };
  foeTest(u, x, st);
  if (st.base === null) return u;
  return foeFunctionAux(u, x, st);
}

/** If `u` is PURELY a function of a single exponential F^v with v linear in x
 *  (Rubi's `FunctionOfExponentialTest` returning true), return `{ v: F^v,
 *  g: u with F^v → x }` for the rule-2.3#97 substitution; otherwise null.
 *
 *  Unlike `functionOfExponential`, this REQUIRES the test to pass — so it
 *  rejects integrands with a bare-x factor (e.g. `Tanh[x]/x²`) or a non-linear
 *  hyperbolic argument (e.g. `Sech[c+d·x²]`), where the substitution would be
 *  invalid. It also drops Rubi's `$exponFlag$` gate (which demands an explicit
 *  exponential): the Chapter-6 fallback applies this to pure hyperbolics, whose
 *  bare-power reductions are not standalone corpus rules. Both v and g come from
 *  the SAME registered base/exponent, so they are consistent. */
export function functionOfExponentialSubstitution(
  u: Expression,
  x: string
): { v: Expression; g: Expression } | null {
  const st: FoeState = { base: null, expon: null, flag: false };
  if (!foeTest(u, x, st) || st.base === null || st.expon === null) return null;
  const ce = u.engine;
  return {
    v: ce.function('Power', [st.base, st.expon]),
    g: foeFunctionAux(u, x, st),
  };
}

/** True iff every Sinh/Cosh subterm of `u` has an argument that is a polynomial
 *  in x. The Chapter-6 exponential expansion is only a valid closed form when
 *  the hyperbolic arguments are polynomial (so each `∫ poly·e^(poly)` resolves
 *  via the Chapter-2 rules); a rational argument like `Sinh[(a+b·x)/(c+d·x)]`
 *  integrates to a CoshIntegral the expansion cannot produce, so the fallback
 *  must decline it. */
export function sinhCoshArgsPolynomialQ(u: Expression, x: string): boolean {
  if ((u.operator === 'Sinh' || u.operator === 'Cosh') && u.ops?.[0]?.has(x))
    if (polyDegreeX(u.ops[0], x) < 0) return false;
  return (u.ops ?? []).every((o) => sinhCoshArgsPolynomialQ(o, x));
}

// ---------------------------------------------------------------------------
// Pure-trig substitution: FunctionOfQ + SubstFor / SubstForTrig (4.7.5 #15–#34).
//
// These rules integrate `∫ u·F(c(a+b·x)) dx` where the explicit trig factor F
// supplies the differential and the rest `u` is a function of one inner trig
// (e.g. ∫cos·g(sin) dx → t=sin → ∫g(t) dt). `FunctionOfQ[t, u, x, True]` is the
// gate (u is a *pure* function of t); `SubstFor[w, t, u, x]` performs t→x.
//
// SCOPE (this slice): the pure sin/cos/tan/cot substitution targets with the
// inner trig arguments all *equal* to the substitution argument (the common
// case). The commensurate-multiple branch (Sin[2v] in terms of Sin[v] via
// TrigExpand) and the half-angle product special case are fail-closed
// (RuleFail) — the rule then falls through, never produces a wrong result.
// The substituted sub-integral is algebraic, so it relies on the driver's
// (now recursive) native rational fallback to close.
// ---------------------------------------------------------------------------

const SIN_HEADS = new Set(['Sin', 'Csc']);
const COS_HEADS = new Set(['Cos', 'Sec']);
const TAN_HEADS = new Set(['Tan', 'Cot']);

/** PureFunctionOf{Sin,Cos,Tan}Q: every trig subterm of argument `v` has a head
 * in `allowed`, and no bare `x` appears (IntegrationUtilityFunctions.m). */
function pureFunctionOfTrigQ(
  u: Expression,
  v: Expression,
  x: string,
  allowed: Set<string>
): boolean {
  if (!u.ops || u.ops.length === 0) return u.symbol !== x; // atom: not x
  if (CALCULUS_FNS.has(u.operator)) return false;
  if (activeTrigHeadQ(u) && u.ops[0].isSame(v)) return allowed.has(u.operator);
  return u.ops.every((o) => pureFunctionOfTrigQ(o, v, x, allowed));
}

/** The substitution target trig node of `v` (the rule passes `trig(arg)/d`);
 * returns the bare trig node after dropping x-free factors, or null. */
function substTrigNode(
  v: Expression,
  x: string,
  ce: ComputeEngine
): Expression | null {
  let vt = v;
  if (v.operator === 'Multiply' || v.operator === 'Divide')
    vt = selectFactors(v, x, ce, false); // NonfreeFactors[v, x]
  return activeTrigHeadQ(vt) && vt.ops ? vt : null;
}

/** FunctionOfQ[v, u, x, pure] — restricted to the pure trig-substitution
 * targets this slice handles; false (decline) otherwise. */
function functionOfQ(
  ce: ComputeEngine,
  v: Expression,
  u: Expression,
  x: string,
  pure: boolean
): boolean {
  if (!u.has(x)) return false; // FreeQ[u, x]
  if (!v.ops || v.ops.length === 0) return true; // AtomQ[v]
  if (!pure) return false; // non-pure dispatch not yet ported
  const vt = substTrigNode(v, x, ce);
  if (vt === null) return false;
  const arg = vt.ops![0];
  const au = activateTrig(ce, u);
  const head = vt.operator;
  if (SIN_HEADS.has(head)) return pureFunctionOfTrigQ(au, arg, x, SIN_HEADS);
  if (COS_HEADS.has(head)) return pureFunctionOfTrigQ(au, arg, x, COS_HEADS);
  if (TAN_HEADS.has(head)) return pureFunctionOfTrigQ(au, arg, x, TAN_HEADS);
  return false;
}

/** SubstForTrig[u, sinE, cosE, v, x] — replace every trig of argument `v` by
 * its image (Sin→sinE, Cos→cosE, Tan→sinE/cosE, …). Fail-closed on the
 * commensurate-argument (TrigExpand) branch. */
function substForTrig(
  u: Expression,
  sinE: Expression,
  cosE: Expression,
  v: Expression,
  ce: ComputeEngine
): Expression {
  if (!u.ops || u.ops.length === 0) return u;
  if (activeTrigHeadQ(u)) {
    if (!u.ops[0].isSame(v))
      throw new RuleFail('SubstForTrig: commensurate argument');
    switch (u.operator) {
      case 'Sin':
        return sinE;
      case 'Cos':
        return cosE;
      case 'Tan':
        return sinE.div(cosE);
      case 'Cot':
        return cosE.div(sinE);
      case 'Sec':
        return ce.One.div(cosE);
      case 'Csc':
        return ce.One.div(sinE);
    }
  }
  return ce.function(
    u.operator,
    u.ops.map((o) => substForTrig(o, sinE, cosE, v, ce))
  );
}

/** SubstFor[v, u, x] — u with the trig subexpression `v` replaced by `x`
 * (u is a function of v). Returns null when v isn't a handled trig target. */
function substFor3(v: Expression, u: Expression, ctx: Ctx): Expression | null {
  const ce = ctx.ce;
  const X = ce.symbol(ctx.x);
  const vt = substTrigNode(v, ctx.x, ce);
  if (vt === null) return null;
  // d ≠ 1 (a free factor on the substitution variable) is not handled here.
  if (!selectFactors(v, ctx.x, ce, true).isSame(1)) return null;
  const arg = vt.ops![0];
  const sqrt1m = ce.function('Sqrt', [ce.One.sub(X.pow(2))]); // √(1−x²)
  const sqrt1p = ce.function('Sqrt', [ce.One.add(X.pow(2))]); // √(1+x²)
  switch (vt.operator) {
    case 'Sin':
      return substForTrig(u, X, sqrt1m, arg, ce);
    case 'Cos':
      return substForTrig(u, sqrt1m, X, arg, ce);
    case 'Tan':
      return substForTrig(u, X.div(sqrt1p), ce.One.div(sqrt1p), arg, ce);
    case 'Cot':
      return substForTrig(u, ce.One.div(sqrt1p), X.div(sqrt1p), arg, ce);
    default:
      return null;
  }
}

// FreeFactors[u, x] / NonfreeFactors[u, x] (IntegrationUtilityFunctions.m):
// the product of the factors of u that are free of x (resp. not free of x).
// Rubi maps over a Product replacing the complementary factors with 1; a
// non-product is u-or-1 by FreeQ. The (a+b cos+c sin) Weierstrass rules bind
// f = FreeFactors[Tan[(d+e x)/2], x] to pull the constant out before Subst;
// without it the inert FreeFactors(…) head poisons the substituted integrand
// (the "linear" coefficient is no longer x-free) and the inner Int never closes.
function selectFactors(
  u: Expression,
  x: string,
  ce: ComputeEngine,
  free: boolean
): Expression {
  if (u.operator === 'Multiply' && u.ops) {
    const kept = u.ops.filter((f) => !f.has(x) === free);
    if (kept.length === 0) return ce.One;
    return kept.length === 1 ? kept[0] : ce.function('Multiply', kept);
  }
  if (!u.has(x)) return free ? u : ce.One;
  return free ? ce.One : u;
}

// ---------------------------------------------------------------------------
// Hyperbolic product/power reduction (Chapter 6, ExpandTrigReduce /
// ExpandTrigToExp).
//
// Rubi's `ExpandTrigReduce[u,x] = Expand[TrigReduce[u]]` uses Mathematica's
// TrigReduce to turn products/powers of Sinh/Cosh into a linear combination of
// multiple-angle hyperbolics. We instead expand the equivalent EXPONENTIAL
// form: rewrite each Sinh/Cosh/… to E^(±w) (`hyperbolicToExp`) and multiply
// out (`deepExpand`), so every resulting term is `coef·∏E^(kᵢ·argᵢ)`. The
// already-ported Chapter-2 exponential rules (incl. the incomplete-Γ / Erf
// kernels) then close each term, and the driver's `toTimesPower` normal form
// folds same-base products E^p·E^q → E^(p+q) per sub-integral. The resulting
// antiderivative is in exponential rather than hyperbolic form, but is
// mathematically identical (verified numerically). Restricted to the heads
// Rubi feeds ExpandTrigReduce — positive-integer powers of Sinh/Cosh and
// (a+b·Sinh/Cosh)^p — leaving reciprocal/fractional powers untouched.
// ---------------------------------------------------------------------------

/** TrigToExp for Sinh/Cosh: rewrite Sinh/Cosh[w] → exp form in E^(±w), with the
 *  ½ coefficient DISTRIBUTED into the two terms so a power base stays a pure Add
 *  (CE's Expand will not pull a scalar out of a power base). The argument w is
 *  kept symbolic; all other heads — including the reciprocal hyperbolics
 *  Tanh/Coth/Sech/Csch — recurse UNCHANGED. Restricting to Sinh/Cosh is
 *  deliberate: (1) Rubi only feeds Sinh/Cosh products to ExpandTrigReduce /
 *  ExpandTrigToExp; (2) the reciprocals convert to exp *quotients* whose
 *  positive-and-negative-power expansion is a hard rational-in-E^x form the
 *  driver's exponential fallback would grind on (it is the FunctionOfExponential
 *  rule's job, not this expander's) — leaving them as heads makes the fallback's
 *  `containsHyperbolic` guard skip such integrands fast. */
function hyperbolicToExp(ce: ComputeEngine, u: Expression): Expression {
  const ops = u.ops;
  if (ops?.length === 1 && (u.operator === 'Sinh' || u.operator === 'Cosh')) {
    const w = hyperbolicToExp(ce, ops[0]);
    const ew = ce.E.pow(w);
    const en = ce.E.pow(w.neg());
    const half = ce.number([1, 2]);
    // Sinh: ½E^w − ½E^−w ;  Cosh: ½E^w + ½E^−w
    return u.operator === 'Sinh'
      ? half.mul(ew).add(half.neg().mul(en))
      : half.mul(ew).add(half.mul(en));
  }
  if (!ops || ops.length === 0) return u;
  return ce.function(
    u.operator,
    ops.map((op) => hyperbolicToExp(ce, op))
  );
}

/** Collect same-base exponential factors of a product: E^p·E^q → E^(p+q). CE's
 *  canonical Multiply does not fuse symbolic-exponent powers (it would change
 *  `x²·y²`), so a raw product of `E^(±w)` factors stays unfused and bloats the
 *  expansion. Folding here keeps each distributed term a single `c·E^(k·w)`, so
 *  the canonical Add merges equal multiples and the expansion stays compact. */
function foldEPowers(ce: ComputeEngine, term: Expression): Expression {
  if (term.operator !== 'Multiply' || !term.ops) return term;
  let eExp: Expression | null = null;
  const others: Expression[] = [];
  for (const f of term.ops) {
    if (
      f.operator === 'Power' &&
      f.ops &&
      isLibraryConstant(f.ops[0], 'ExponentialE')
    )
      eExp = eExp === null ? f.ops[1] : eExp.add(f.ops[1]);
    else if (isLibraryConstant(f, 'ExponentialE'))
      eExp = eExp === null ? ce.One : eExp.add(ce.One);
    else others.push(f);
  }
  if (eExp === null) return term;
  const epow = ce.E.pow(eExp);
  return others.length === 0
    ? epow
    : ce.function('Multiply', [...others, epow]);
}

/** Distribute a product of factors across any Add operands → a flat sum (or a
 *  single product if no factor is a sum). Factors are taken as-is (already
 *  deep-expanded by the caller); each product term has its exponentials folded
 *  (foldEPowers) so the running expansion does not blow up. */
function distributeProduct(
  ce: ComputeEngine,
  factors: Expression[]
): Expression {
  let terms: Expression[] = [ce.One];
  for (const f of factors) {
    const fTerms = f.operator === 'Add' && f.ops ? f.ops : [f];
    const next: Expression[] = [];
    for (const t of terms)
      for (const ft of fTerms) next.push(foldEPowers(ce, t.mul(ft)));
    terms = next;
  }
  return terms.length === 1 ? terms[0] : ce.function('Add', terms);
}

/** Recursively expand products and positive-integer powers of sums into a flat
 *  sum, treating every leaf (E^…, symbols, x-powers) as opaque. Used after
 *  `hyperbolicToExp` because CE's `Expand` is shallow — it will not expand a
 *  Power(Add, n) that sits as a factor inside a Multiply. Non-integer/symbolic
 *  exponents are left as-is. */
function deepExpand(ce: ComputeEngine, e: Expression): Expression {
  const op = e.operator;
  if (op === 'Add' && e.ops)
    return ce.function(
      'Add',
      e.ops.map((t) => deepExpand(ce, t))
    );
  if (op === 'Multiply' && e.ops)
    return distributeProduct(
      ce,
      e.ops.map((t) => deepExpand(ce, t))
    );
  if (op === 'Power' && e.ops) {
    const base = deepExpand(ce, e.ops[0]);
    const n = e.ops[1];
    const ni = n.re;
    if (
      typeof ni === 'number' &&
      Number.isInteger(ni) &&
      ni >= 1 &&
      n.isSame(ni)
    ) {
      let acc = base;
      for (let i = 1; i < ni; i++) acc = distributeProduct(ce, [acc, base]);
      return acc;
    }
    return ce.function('Power', [base, n]);
  }
  return e;
}

// ---------------------------------------------------------------------------
// Circular product-to-sum reduction (ExpandTrigReduce for Sin/Cos).
//
// The hyperbolic ExpandTrigReduce above routes Sinh/Cosh through E^(±w). Rubi
// ALSO feeds ExpandTrigReduce products/powers of *circular* Sin/Cos — the
// inverse-sine substitution rules (5.1.2#7/#8, and the inner integrals of
// 5.1.2#11 / 5.1.4#45 which reach 4.1.10#17/#18) reduce `∫θⁿ·Sin[u]^m·Cos[u]^k`
// to a linear combination of `θⁿ·Cos[j·u]` / `θⁿ·Sin[j·u]`, each of which
// closes to CosIntegral/SinIntegral (n=−1) or a poly×trig antiderivative.
//
// We do this in REAL trig form via the pairwise product-to-sum identities
// (Cos·Cos, Sin·Sin, Sin·Cos), NOT through exponentials: the θⁿ·Cos[j·u] rules
// and the ∫Cos[j·u]/θ → CosIntegral fallback match Cos/Sin heads, not E^(i·w).
// SCOPED to the ExpandTrigReduce call sites (rule RHSs); it is never wired as a
// global driver fallback — a chapter-wide exp/trig reduction preempts the
// trig-form rules (the R9 lesson).
// ---------------------------------------------------------------------------

/** An atom of a real-trig linear combination: `coef` (a numeric/symbolic
 *  scalar) times `Cos[arg]` / `Sin[arg]`, or a bare constant (`kind` = null). */
type TrigAtom = {
  coef: Expression;
  kind: 'Sin' | 'Cos' | null;
  arg: Expression;
};

/** True iff any active circular Sin/Cos head appears in `u`. */
function containsCircularSinCos(u: Expression): boolean {
  if ((u.operator === 'Sin' || u.operator === 'Cos') && u.ops?.length === 1)
    return true;
  return (u.ops ?? []).some(containsCircularSinCos);
}

/** `Sin[w]`/`Cos[w]` (single arg) → {'Sin'|'Cos', w}, else null. */
function asSinCos(
  f: Expression
): { head: 'Sin' | 'Cos'; arg: Expression } | null {
  if ((f.operator === 'Sin' || f.operator === 'Cos') && f.ops?.length === 1)
    return { head: f.operator, arg: f.ops[0] };
  return null;
}

/** Multiply every atom of `atoms` by a single `Sin[w]` / `Cos[w]` factor,
 *  applying the product-to-sum identities (verified numerically):
 *    Cos·Cos = ½Cos[a−w] + ½Cos[a+w];  Sin·Sin = ½Cos[a−w] − ½Cos[a+w];
 *    Sin·Cos = ½Sin[a+w] + ½Sin[a−w];  Cos·Sin = ½Sin[a+w] − ½Sin[a−w].
 *  Bare constants become the factor itself. Args are combined with add/sub
 *  (exact linear folding, no simplify); `Cos[0]`→constant, `Sin[0]`→dropped. */
function mulAtomsByTrig(
  ce: ComputeEngine,
  atoms: TrigAtom[],
  head: 'Sin' | 'Cos',
  w: Expression
): TrigAtom[] {
  const half = ce.number([1, 2]);
  const out: TrigAtom[] = [];
  const push = (
    coef: Expression,
    kind: 'Sin' | 'Cos',
    arg: Expression
  ): void => {
    if (arg.isSame(0)) {
      if (kind === 'Cos') out.push({ coef, kind: null, arg: ce.One });
      // Sin[0] = 0 — drop
      return;
    }
    out.push({ coef, kind, arg });
  };
  for (const a of atoms) {
    const c = a.coef;
    const ch = half.mul(c);
    if (a.kind === null) {
      out.push({ coef: c, kind: head, arg: w });
    } else if (a.kind === 'Cos' && head === 'Cos') {
      push(ch, 'Cos', a.arg.sub(w));
      push(ch, 'Cos', a.arg.add(w));
    } else if (a.kind === 'Sin' && head === 'Sin') {
      push(ch, 'Cos', a.arg.sub(w));
      push(ch.neg(), 'Cos', a.arg.add(w));
    } else if (a.kind === 'Sin' && head === 'Cos') {
      push(ch, 'Sin', a.arg.add(w));
      push(ch, 'Sin', a.arg.sub(w));
    } else {
      // a.kind === 'Cos' && head === 'Sin'
      push(ch, 'Sin', a.arg.add(w));
      push(ch.neg(), 'Sin', a.arg.sub(w));
    }
  }
  return out;
}

/** Reduce ONE additive term `scalar·∏Sin[uᵢ]^aᵢ·∏Cos[vⱼ]^bⱼ` to a real-trig
 *  linear combination. Non-trig factors accumulate into the scalar; each
 *  circular Sin/Cos of INTEGER power ≥1 is folded in pairwise. Returns null if
 *  the term carries an unreducible circular trig factor (non-integer power),
 *  so the caller can keep it verbatim (a safe no-op). */
function reduceTrigTerm(
  ce: ComputeEngine,
  term: Expression
): TrigAtom[] | null {
  const factors = term.operator === 'Multiply' && term.ops ? term.ops : [term];
  const scalars: Expression[] = [];
  const trigFactors: { head: 'Sin' | 'Cos'; arg: Expression }[] = [];
  for (const f of factors) {
    const sc = asSinCos(f);
    if (sc) {
      trigFactors.push(sc);
      continue;
    }
    if (
      f.operator === 'Power' &&
      f.ops &&
      asSinCos(f.ops[0]) &&
      isNumber(f.ops[1])
    ) {
      const n = f.ops[1];
      const ni = n.re;
      if (
        typeof ni !== 'number' ||
        !Number.isInteger(ni) ||
        ni < 1 ||
        !n.isSame(ni)
      )
        return null; // non-integer / reciprocal circular power — unreducible
      const sc2 = asSinCos(f.ops[0])!;
      for (let i = 0; i < ni; i++) trigFactors.push(sc2);
      continue;
    }
    // any remaining factor that still hides a circular trig head is unsafe to
    // treat as an opaque scalar (it would leave an unreduced Sin/Cos product)
    if (containsCircularSinCos(f)) return null;
    scalars.push(f);
  }
  const scalar =
    scalars.length === 0
      ? ce.One
      : scalars.length === 1
        ? scalars[0]
        : ce.function('Multiply', scalars);
  let atoms: TrigAtom[] = [{ coef: ce.One, kind: null, arg: ce.One }];
  for (const t of trigFactors) atoms = mulAtomsByTrig(ce, atoms, t.head, t.arg);
  // fold the term scalar into every atom's coefficient
  return atoms.map((a) => ({
    coef: scalar.isSame(1) ? a.coef : ce.function('Multiply', [scalar, a.coef]),
    kind: a.kind,
    arg: a.arg,
  }));
}

/** Materialize a list of trig atoms as a canonical Add. */
function atomsToExpr(ce: ComputeEngine, atoms: TrigAtom[]): Expression {
  const terms = atoms.map((a) =>
    a.kind === null
      ? a.coef
      : ce.function('Multiply', [a.coef, ce.function(a.kind, [a.arg])])
  );
  if (terms.length === 0) return ce.Zero;
  if (terms.length === 1) return terms[0];
  return ce.function('Add', terms);
}

/** ExpandTrigReduce for circular Sin/Cos: product-to-sum into a real-trig
 *  linear combination. `deepExpand` first distributes products and expands
 *  integer powers of sums, then each additive term is reduced. A term that
 *  cannot be reduced (unexpected shape) is kept verbatim — a safe no-op.
 *  Exported for the rubi-utils unit test (the reduction is an exact identity). */
export function circularTrigReduce(
  ce: ComputeEngine,
  u: Expression
): Expression {
  const expanded = deepExpand(ce, u);
  const terms =
    expanded.operator === 'Add' && expanded.ops ? expanded.ops : [expanded];
  const out: Expression[] = [];
  for (const t of terms) {
    const atoms = reduceTrigTerm(ce, t);
    out.push(atoms === null ? t : atomsToExpr(ce, atoms));
  }
  if (out.length === 0) return ce.Zero;
  if (out.length === 1) return out[0];
  return ce.function('Add', out);
}

/** ExpandTrigReduce[u,x] (2-arg) — product/power reduction of u. Circular
 *  Sin/Cos reduce to a real multiple-angle sum (`circularTrigReduce`);
 *  Sinh/Cosh route through the exponential expansion (see the section
 *  comment). Returns a sum the linearity prelude integrates termwise. */
function expandTrigReduce(ce: ComputeEngine, u: Expression): Expression {
  if (containsCircularSinCos(u)) return circularTrigReduce(ce, u);
  return deepExpand(ce, hyperbolicToExp(ce, u));
}

/** Driver Chapter-6 fallback: rewrite a hyperbolic integrand to exponential
 *  form and expand it into a sum, so the bundled Chapter-2 exponential rules
 *  close each term. Used only when no Rubi rule closed the integrand — Rubi's
 *  bare `(a+b·Sinh[linear])^n` / `(c+d·x)^m·Sinh^n` recurrences live in shared
 *  machinery that is not a standalone corpus rule, so this self-contained
 *  reducer keeps those linear-argument families integrable. The antiderivative
 *  is exponential-form but numerically identical to Rubi's hyperbolic form. */
export function expandHyperbolicToExp(
  ce: ComputeEngine,
  u: Expression
): Expression {
  return deepExpand(ce, hyperbolicToExp(ce, u));
}

// ---------------------------------------------------------------------------
// Trig → exponential fallback for NONLINEAR-argument sin/cos (4.1.11 / 4.1.12).
//
// The direct analog of the Chapter-6 hyperbolic→exp fallback. Rubi's
// nonlinear-argument sine rules (4.1.12 #5/#15 `∫Sin[c+d·xⁿ] → I/2·∫E^… − …`,
// #29 the t=xⁿ substitution) route `∫xᵐ·sin(a+b·xⁿ)` to `∫xᵐ·E^(k·xⁿ)`, closed
// by the bundled Chapter-2 incomplete-Γ kernel — exactly like the hyperbolic
// `Sinh[a+b·xⁿ]` cases. CE's structural matcher does not bind those Subst /
// linear-inner-match rules (the `(e+f·x)ⁿ` base defaulting to `xⁿ` and the
// `Simplify[(m+1)/n]` exponent are Mathematica-simplifier dependent), so this
// self-contained reducer supplies the same capability: rewrite sin/cos → E^(±i·w)
// and expand, so every term is `coef·xᵏ·E^(k·xⁿ)`.
//
// Gated (`sinCosArgNonlinearExpandableQ`) to fire ONLY when a sin/cos of a
// NONLINEAR monomial argument (`c + d·xᵏ`, k≠1 — incl. k<0 for sin(a+b/x)) is
// present and EVERY x-dependent sin/cos argument is such a monomial. Linear-
// argument sin/cos is left to the sine chapter (it never reaches this fallback —
// the rules close it first); a multi-term / non-monomial argument (quadratic
// `a+b·x+c·x²`, `(e+f·x)ⁿ`) is declined, so those stay with their own rules.
// ---------------------------------------------------------------------------

/** TrigToExp for inert sin/cos: `sin[w] → (i/2)E^(−i·w) − (i/2)E^(i·w)`,
 *  `cos[w] → (1/2)E^(i·w) + (1/2)E^(−i·w)`, with the scalar DISTRIBUTED into
 *  the two terms so a power base stays a pure Add (mirrors hyperbolicToExp).
 *  Only sin/cos convert; every other head recurses unchanged. */
function trigToExp(ce: ComputeEngine, u: Expression): Expression {
  const ops = u.ops;
  if (ops?.length === 1 && (u.operator === 'sin' || u.operator === 'cos')) {
    const w = trigToExp(ce, ops[0]);
    const i = ce.I;
    const ewPos = ce.E.pow(i.mul(w)); // E^(i·w)
    const ewNeg = ce.E.pow(i.neg().mul(w)); // E^(−i·w)
    const half = ce.number([1, 2]);
    if (u.operator === 'cos') return half.mul(ewPos).add(half.mul(ewNeg));
    // sin[w] = (E^(i·w) − E^(−i·w))/(2i) = −(i/2)E^(i·w) + (i/2)E^(−i·w)
    const hi = half.mul(i);
    return hi.neg().mul(ewPos).add(hi.mul(ewNeg));
  }
  if (!ops || ops.length === 0) return u;
  return ce.function(
    u.operator,
    ops.map((op) => trigToExp(ce, op))
  );
}

/** The exponent k of a single `d·xᵏ` term (d x-free): bare `x`→1, `x^k`→k,
 *  `d·x`/`d·x^k`→1/k. Null if `t` is not one x-free-scaled power of x. */
function xPowerExponent(t: Expression, x: string): Expression | null {
  if (t.symbol === x) return t.engine.One;
  if (
    t.operator === 'Power' &&
    t.ops &&
    t.ops[0].symbol === x &&
    !t.ops[1].has(x)
  )
    return t.ops[1];
  if (t.operator === 'Multiply' && t.ops) {
    const dep = t.ops.filter((o) => o.has(x));
    if (dep.length !== 1) return null;
    return xPowerExponent(dep[0], x);
  }
  return null;
}

// For w = W(a xⁿ), q = (m+1)/n, write a primitive of
// xᵐ (c w)ᵖ/(1+w) as x^(m+1) (c w)ᵖ R(p+q)/n. Then
// w R′(v) + (v+qw) R(v) = 1, where the derivative is with respect to w.
// The recurrence v R(v) + qw R(v+1) = 1 raises negative indices.
// Keep (c w)ᵖ intact so fractional powers keep their original branch.
function lambertMoment(
  w: Expression,
  q: Expression,
  index: Expression
): Expression {
  const ce = w.engine;
  if (q.isSame(0)) return index.isSame(0) ? w.ln() : ce.One.div(index);
  const z = w.mul(q);
  if (index.isSame(0))
    return ce.function('ExpIntegralEi', [z]).div(ce.E.pow(z));
  if (isNumber(index) && index.re < 0)
    return ce.One.sub(z.mul(lambertMoment(w, q, index.add(1)))).div(index);
  // Fungrim a61f01 gives R(v) = ₁F₁(1; v+1; −qw)/v. The regular
  // solution is finite at w = 0. For symbolic v this formula assumes
  // v is not a nonpositive integer. Literal exceptions use the cases above.
  return ce
    .function('Hypergeometric1F1', [ce.One, index.add(1), z.neg()])
    .div(index);
}

/** Rubi §8.9. Also handle W(a+bx) by expanding xᵐ in powers of a+bx. */
export function lambertIntegral(u: Expression, x: string): Expression | null {
  if (!u.has('LambertW') || !u.isPure) return null;
  const ce = u.engine;
  let weightPower: Expression = ce.Zero;
  let p: Expression = ce.Zero;
  let scale: Expression = ce.One;
  let power: Expression = ce.One;
  let w: Expression | undefined;
  let divisor: Expression | undefined;
  let scaled = false;
  for (const t of u.operator === 'Multiply' ? (u.ops ?? []) : [u]) {
    const base = t.operator === 'Power' ? t.op1 : t;
    const k = t.operator === 'Power' ? t.op2 : ce.One;
    if (!base || !k) return null;
    if (base.symbol === x && !k.has(x) && weightPower.isSame(0)) {
      weightPower = recanonicalize(ce, k);
      continue;
    }
    if (k.has(x)) return null;
    if (
      isNumber(k)
        ? !k.isExact || Math.abs(k.re) > 8 || !k.mul(2).isInteger
        : k.unknowns.length === 0
    )
      return null;
    if (base.operator === 'Add' && k.isSame(-1) && !divisor) {
      if (base.ops?.length !== 2) return null;
      const [a, b] = base.ops;
      divisor = a.isSame(1) ? b : b.isSame(1) ? a : undefined;
      // Multiplication can distribute x^j over 1+w in the denominator.
      if (!divisor) {
        const [weight, product] = a.operator === 'Multiply' ? [b, a] : [a, b];
        const j =
          weight.symbol === x
            ? ce.One
            : weight.operator === 'Power' && weight.op1?.symbol === x
              ? weight.op2
              : null;
        if (product.operator !== 'Multiply' || product.ops?.length !== 2)
          return null;
        const [l, r] = product.ops;
        divisor = l.isSame(weight) ? r : r.isSame(weight) ? l : undefined;
        if (!weight.has(x)) {
          if (zeroQ(weight)) return null;
          scale = recanonicalize(ce, weight);
        } else {
          if (
            !weightPower.isSame(0) ||
            !isNumber(j) ||
            !j.isInteger ||
            Math.abs(j.re) > 8
          )
            return null;
          weightPower = j.neg();
        }
      }
      if (divisor?.operator !== 'LambertW') return null;
      continue;
    }
    const dep =
      base.operator === 'Multiply' ? base.ops?.filter((f) => f.has(x)) : [base];
    if (w || dep?.length !== 1 || dep[0].operator !== 'LambertW') return null;
    w = dep[0];
    scaled = base !== w;
    p = recanonicalize(ce, k);
    power = recanonicalize(ce, t);
  }
  w ??= divisor;
  if (
    !w?.op1 ||
    (divisor && !divisor.isSame(w)) ||
    !isLibraryOperator(w, 'LambertW', { calculus: true }) ||
    (w.ops?.length !== 1 &&
      !(w.ops?.length === 2 && w.op2?.isInteger && !w.op2.has(x)))
  )
    return null;
  const arg = w.op1;
  const W = recanonicalize(ce, w);
  // For positive integral q and v, cancel powers of w analytically.
  // z^q w^p R(v) = exp(qw) Pᵥ(w) with z = w exp(w) and Pᵥ = w^v R(v).
  // This polynomial has no removable division by W(0).
  const polynomial = (ratio: Expression): Expression | null => {
    if (!isNumber(p) || !isNumber(ratio)) return null;
    const q = ratio.re;
    const v = p.re + q;
    if (
      scaled ||
      q <= 0 ||
      !Number.isInteger(q) ||
      !Number.isInteger(v) ||
      v < 1 ||
      v > 17
    )
      return null;
    let r = ce.One.div(q);
    for (let i = 1; i < v; i++) r = W.pow(i).sub(r.mul(i)).div(q);
    if (!divisor) r = W.pow(v).sub(r.mul(p)).div(q);
    return ce.E.pow(W.mul(q)).mul(r);
  };
  const moment = (q: Expression) => {
    const index = p.add(q);
    // Large opposite symbolic offsets can cancel to a large negative
    // integer even when neither exponent is a literal.
    if (isNumber(index) && index.re < -17) return null;
    const r = lambertMoment(W, q, index);
    if (divisor) return r;
    // Multiplying by 1+w adds w R(p+q+1). Use the recurrence for q ≠ 0.
    if (q.isSame(0)) return r.add(W.mul(lambertMoment(W, q, p.add(1))));
    return ce.One.sub(r.mul(p)).div(q);
  };
  const exponent = xPowerExponent(arg, x);
  if (exponent) {
    const n = recanonicalize(ce, exponent);
    if (n.isSame(0) || (isNumber(n) ? !n.isExact : n.unknowns.length === 0))
      return null;
    const total = weightPower.add(1);
    const q = total.div(n);
    // Bound the numeric recurrence. Leave independent parameters symbolic.
    if (isNumber(q)) {
      if (
        !q.isExact ||
        !q.mul(2).isInteger ||
        Math.abs(q.re) > 9 ||
        !n.mul(q).isSame(total)
      )
        return null;
    } else if (q.unknowns.length === 0) return null;
    const regular = polynomial(q);
    if (regular) {
      const a =
        arg.operator === 'Multiply' && arg.ops
          ? ce.function(
              'Multiply',
              arg.ops.filter((f) => !f.has(x))
            )
          : ce.One;
      return regular.div(a.pow(q)).div(n).div(scale);
    }
    const factor = moment(q);
    if (!factor) return null;
    return ce.symbol(x).pow(total).mul(power).mul(factor).div(n).div(scale);
  }
  if (!isNumber(weightPower) || !weightPower.isExact || !weightPower.isInteger)
    return null;
  const m = weightPower.re;
  if (m < 0 || m > 4 || polyDegreeX(arg, x) !== 1) return null;
  const coeffs = polyCoeffsX(arg, x);
  if (coeffs?.length !== 2 || zeroQ(coeffs[1])) return null;
  const [a, b] = coeffs;
  const z = recanonicalize(ce, arg);
  let sum = ce.Zero;
  let choose = 1;
  for (let j = 0; j <= m; j++) {
    const q = ce.number(j + 1);
    let term = polynomial(q);
    if (!term) {
      const factor = moment(q);
      if (!factor) return null;
      term = z
        .pow(j + 1)
        .mul(factor)
        .mul(power);
    }
    sum = sum.add(term.mul(a.neg().pow(m - j)).mul(choose));
    choose = (choose * (m - j)) / (j + 1);
  }
  return sum.div(b.pow(m + 1)).div(scale);
}

/** Close two residuals of §8.3. Rules 7 and 8 reach E₀ after parts.
 * Rule 5 has nonpositive lower parameters in its series when n > 2. */
function generalizedExponentialMoment(
  f: Expression,
  weight: Expression,
  x: string,
  integrate: Hooks['int']
): Expression | null {
  if (
    f.ops?.length !== 2 ||
    !f.isPure ||
    !weight.isPure ||
    !isLibraryOperator(f, 'ExpIntegralE', { calculus: true }) ||
    weight.operator !== 'Power' ||
    weight.ops?.length !== 2
  )
    return null;
  const [n, arg] = f.ops;
  const [base, m] = weight.ops;
  if (
    !isNumber(n) ||
    !isNumber(m) ||
    !m.isExact ||
    !n.isExact ||
    !(m.re < 0 && m.re >= -8)
  )
    return null;
  const zeroOrder = n.isSame(0) && m.isInteger;
  const lowerOrder =
    n.type.matches('rational') &&
    !n.isInteger &&
    n.re > 2 &&
    n.add(m).isSame(0);
  if (!zeroOrder && !lowerOrder) return null;
  if (polyDegreeX(arg, x) !== 1 || polyDegreeX(base, x) !== 1) return null;
  const zc = polyCoeffsX(arg, x);
  const yc = polyCoeffsX(base, x);
  if (zc?.length !== 2 || yc?.length !== 2) return null;
  const [a, b] = zc;
  const [c, d] = yc;
  if (zeroQ(b) || zeroQ(d)) return null;
  const ce = f.engine;
  const z = recanonicalize(ce, arg);
  const y = recanonicalize(ce, base);
  const E = (order: Expression, t: Expression) =>
    ce.function('ExpIntegralE', [order, t]);
  if (lowerOrder) {
    if (!a.isSame(0) || !c.isSame(0)) return null;
    // Lower the order until the two equal lower parameters 2−n are positive.
    const next = y.pow(m.add(1));
    const linear = ce.symbol(x).mul(b);
    const rest = integrate(next.mul(E(n.sub(ce.One), linear)));
    if (!rest || rest.has('Integrate')) return null;
    return next
      .mul(E(n, linear))
      .add(b.mul(rest))
      .div(d.mul(m.add(1)));
  }

  // t = (b/d)y, z = t+h. For k = −m, Iₖ = ∫ exp(−z)/(z tᵏ) dt.
  // Then h Iₖ = −exp(−h) t^(1−k) Eₖ(t) − Iₖ₋₁, I₀ = −E₁(z).
  const k = -m.re;
  const ratio = b.div(d);
  const t = ratio.mul(y);
  const h = a.sub(ratio.mul(c));
  if (zeroQ(h))
    return y
      .pow(m)
      .mul(E(ce.number(k + 1), z))
      .neg()
      .div(b);
  const scale = ce.E.pow(h.neg());
  let integral = E(ce.One, z).neg();
  for (let j = 1; j <= k; j++)
    integral = scale
      .mul(t.pow(1 - j))
      .mul(E(ce.number(j), t))
      .neg()
      .sub(integral)
      .div(h);
  return ratio.pow(k).mul(integral).div(b);
}

// Return x z′ for z = d(a + b ln(c xⁿ)), without splitting the logarithm.
function logSlope(z: Expression, x: string): Expression | null {
  if (!z.ops) return null;
  if (
    z.operator === 'Ln' &&
    z.ops.length === 1 &&
    isLibraryOperator(z, 'Ln', { calculus: true })
  )
    return xPowerExponent(z.ops[0], x);
  if (z.operator !== 'Add' && z.operator !== 'Multiply') return null;
  const dep = z.ops.filter((t) => t.has(x));
  if (dep.length !== 1) return null;
  let h = logSlope(dep[0], x);
  if (!h || z.operator === 'Add') return h;
  for (const t of z.ops)
    if (t !== dep[0]) h = h.mul(recanonicalize(z.engine, t));
  return h;
}

// §8.3 #20–22. For weight (e x)^m, Y = x (e x)^m and q = m+1,
// Y exp(−q z/h) is locally constant. Keep the original power intact.
function logarithmicEi(
  f: Expression,
  weight: Expression | null,
  x: string
): Expression | null {
  if (
    !f.isPure ||
    f.ops?.length !== 1 ||
    !isLibraryOperator(f, 'ExpIntegralEi', { calculus: true })
  )
    return null;
  const ce = f.engine;
  const h = logSlope(f.ops[0], x);
  if (!h || zeroQ(h)) return null;
  const m =
    weight === null
      ? ce.Zero
      : weight.symbol === x
        ? ce.One
        : weight.operator === 'Power' &&
            weight.ops?.length === 2 &&
            xPowerExponent(weight.ops[0], x)?.isSame(1) &&
            !weight.ops[1].has(x)
          ? recanonicalize(ce, weight.ops[1])
          : null;
  if (!m) return null;
  const z = recanonicalize(ce, f.ops[0]);
  const ei = ce.function('ExpIntegralEi', [z]);
  const Y = ce.symbol(x).mul(weight ? recanonicalize(ce, weight) : ce.One);
  const q = safeSimplify(m.add(1));
  // The substitution in upstream #21 still needs an integral of Ei.
  if (q.isSame(0)) return Y.mul(z.mul(ei).sub(ce.E.pow(z))).div(h);
  const sum = safeSimplify(h.add(q));
  const residual = sum.isSame(0)
    ? z.ln()
    : ce.function('ExpIntegralEi', [z.mul(sum).div(h)]);
  return Y.mul(ei.sub(ce.E.pow(z.mul(q).div(h).neg()).mul(residual))).div(q);
}

// Base case of #19 for equal slopes, d(Ei(bx)²)/dx = 2 exp(bx) Ei(bx)/x.
function exponentialEiQuotient(u: Expression, x: string): Expression | null {
  const f = u.ops?.find((t) => t.operator === 'ExpIntegralEi');
  if (
    !f ||
    f.ops?.length !== 1 ||
    !f.isPure ||
    !isLibraryOperator(f, 'ExpIntegralEi', { calculus: true })
  )
    return null;
  const exp = u.ops!.find(
    (t) => t.operator === 'Power' && isLibraryConstant(t.op1, 'ExponentialE')
  );
  if (
    !exp?.op2 ||
    !exp.isPure ||
    !u.ops!.some(
      (t) => t.operator === 'Power' && t.op1?.symbol === x && t.op2?.isSame(-1)
    )
  )
    return null;
  const ce = u.engine;
  const z = recanonicalize(ce, f.ops[0]);
  if (!xPowerExponent(z, x)?.isSame(1)) return null;
  const delta = safeSimplify(recanonicalize(ce, exp.op2).sub(z));
  if (delta.has(x)) return null;
  return ce.E.pow(delta)
    .mul(ce.function('ExpIntegralEi', [z]).pow(2))
    .div(2);
}

// §8.6 #11–15, 18–19. Repeated integration by parts lowers the
// polygamma order once per step. Stop at the degree of the weight.
export function polygammaIntegral(u: Expression, x: string): Expression | null {
  const ce = u.engine;
  if (u.operator === 'Add' && u.ops?.length === 2) {
    // #16 can leave two equal and opposite unsolved integrals. Recognize
    // −(ψ⁽ⁿ⁾(a+bx)/x)′ before the driver integrates its terms separately.
    for (const term of u.ops) {
      if (term.operator !== 'Multiply' || term.ops?.length !== 2) continue;
      const f = term.ops.find((t) => t.operator === 'PolyGamma');
      if (
        !f?.op2 ||
        !f.op1 ||
        f.op1.has(x) ||
        !f.isPure ||
        !isLibraryOperator(f, 'PolyGamma', { calculus: true })
      )
        continue;
      const X = ce.symbol(x);
      const z = recanonicalize(ce, f.op2);
      if (polyDegreeX(z, x) !== 1) continue;
      const b = polyCoeffsX(z, x)?.[1];
      if (!b || b.has(x)) continue;
      const g = recanonicalize(ce, f);
      const next = ce.function('PolyGamma', [
        recanonicalize(ce, f.op1).add(1),
        z,
      ]);
      const other = u.ops[0] === term ? u.ops[1] : u.ops[0];
      if (
        term.isSame(toTimesPower(ce, g.div(X.pow(2)))) &&
        other.isSame(toTimesPower(ce, b.mul(next).neg().div(X)))
      )
        return g.neg().div(X);
    }
    return null;
  }
  const factors = u.operator === 'Multiply' ? u.ops : [u];
  if (!factors || factors.length > 2) return null;
  const f = factors.find(
    (t) =>
      ['PolyGamma', 'LogGamma', 'Digamma', 'Trigamma'].includes(t.operator) ||
      (t.operator === 'Ln' &&
        t.op1?.operator === 'Gamma' &&
        t.op1.ops?.length === 1)
  );
  if (
    !f?.op1 ||
    !f.isPure ||
    !isLibraryOperator(f, undefined, { calculus: true })
  )
    return null;
  const principal = f.operator === 'Ln';
  if (principal && !isLibraryOperator(f.op1, 'Gamma', { calculus: true }))
    return null;
  const poly = f.operator === 'PolyGamma';
  if (f.ops?.length !== (poly ? 2 : 1)) return null;
  const z = recanonicalize(ce, poly ? f.op2! : principal ? f.op1.op1! : f.op1);
  const n = poly
    ? recanonicalize(ce, f.op1)
    : ce.number(
        f.operator === 'Trigamma' ? 1 : f.operator === 'Digamma' ? 0 : -1
      );
  if (n.has(x) || polyDegreeX(z, x) !== 1) return null;
  const b = polyCoeffsX(z, x)?.[1];
  if (!b || b.has(x) || zeroQ(b)) return null;
  const weight =
    factors.length === 2 ? factors[factors[0] === f ? 1 : 0] : undefined;
  const power = weight?.operator === 'Power' && weight.ops?.length === 2;
  const base = power ? weight.op1! : weight;
  const m = power ? recanonicalize(ce, weight.op2!) : weight ? ce.One : ce.Zero;
  if (m.has(x)) return null;
  if (base && (base.operator === 'Gamma' || base.operator === 'Factorial')) {
    if (
      !n.isSame(0) ||
      base.ops?.length !== 1 ||
      !isLibraryOperator(base, undefined, { calculus: true }) ||
      zeroQ(m)
    )
      return null;
    const a = recanonicalize(ce, base.ops[0]);
    if (!z.isSame(base.operator === 'Gamma' ? a : a.add(1))) return null;
    return recanonicalize(ce, weight!).div(b.mul(m));
  }
  if (!isNumber(m) || !m.isInteger || m.re < 0 || m.re > 8) return null;
  const y = base ? recanonicalize(ce, base) : ce.One;
  if (base && polyDegreeX(y, x) !== 1) return null;
  const d = base ? polyCoeffsX(y, x)?.[1] : ce.One;
  if (!d || d.has(x) || zeroQ(d)) return null;
  if (['LogGamma', 'PolyGamma'].some((name) => shadowsLibraryName(ce, name)))
    return null;
  const log = ce.function('LogGamma', [z]);
  // Ln(Gamma(z)) and LogGamma(z) can differ by a locally constant
  // multiple of 2πi. Integrate that difference with its weight.
  let sum = principal
    ? recanonicalize(ce, f)
        .sub(log)
        .mul(base ? y.pow(m.re + 1).div(d.mul(m.re + 1)) : ce.symbol(x))
    : ce.Zero;
  let coefficient = ce.One.div(b);
  for (let j = 0; j <= m.re; j++) {
    const order = n.sub(ce.number(j + 1));
    let lower: Expression;
    if (order.isSame(-1)) lower = log;
    else if (
      order.isSame(-2) &&
      j === m.re &&
      !['LogBarnesG', 'Pi', 'Ln'].some((name) => shadowsLibraryName(ce, name))
    ) {
      // (ln G)′ = (z−1)ψ(z) − z + (1+ln(2π))/2. Use this form
      // only for the final term, where the integration constant is free.
      lower = z
        .sub(ce.One)
        .mul(log)
        .sub(ce.function('LogBarnesG', [z]))
        .add(z.mul(ce.Pi.mul(2).ln().sub(z).add(1)).div(2));
    } else lower = ce.function('PolyGamma', [order, z]);
    sum = sum.add(coefficient.mul(y.pow(m.re - j)).mul(lower));
    if (j < m.re)
      coefficient = coefficient
        .mul(d)
        .mul(j - m.re)
        .div(b);
  }
  return sum;
}

// §8.6 #2–5. Integrate Γ(n,z)/z in z. For integer orders reduce to
// Γ(1,z) = exp(−z) or the logarithmic series for Γ(0,z).
function gammaQuotient(n: Expression, z: Expression): Expression | null {
  const ce = z.engine;
  const gamma = (j: number) => ce.function('Gamma', [ce.number(j), z]);
  const series = (a: Expression[], b: Expression[]) =>
    ce.function('HypergeometricPFQ', [
      ce.function('List', a),
      ce.function('List', b),
      z.neg(),
    ]);
  if (!isNumber(n) || !n.isInteger) {
    const next = n.add(1);
    return ce
      .function('Gamma', [n])
      .mul(z.ln())
      .sub(
        cutPower(ce, z, n)
          .mul(series([n, n], [next, next]))
          .div(n.pow(2))
      );
  }
  if (Math.abs(n.re) > 12) return null;
  if (n.re >= 1) {
    let sum = gamma(0).neg();
    for (let j = 1; j < n.re; j++) sum = sum.mul(j).sub(gamma(j));
    return sum;
  }
  const two = ce.number(2);
  let sum = z
    .mul(series([ce.One, ce.One, ce.One], [two, two, two]))
    .sub(ce.symbol('EulerGamma').mul(z.ln()))
    .sub(z.ln().pow(2).div(2));
  for (let j = -1; j >= n.re; j--) sum = sum.add(gamma(j)).div(j);
  return sum;
}

// §8.6 #7–9. Write y=c+dx, z=a+bx and t=by/d=z−A. Integration
// by parts leaves an exponential times powers of t and z. Bound all
// finite expansions and retain the original powers on their own branches.
function gammaMoment(
  f: Expression,
  weight: Expression | null,
  x: string
): Expression | null {
  if (
    f.ops?.length !== 2 ||
    !f.isPure ||
    !isLibraryOperator(f, 'Gamma', { calculus: true }) ||
    f.ops[0].has(x)
  )
    return null;
  const ce = f.engine;
  const n = recanonicalize(ce, f.ops[0]);
  const z = recanonicalize(ce, f.ops[1]);
  const gamma = (s: Expression, arg = z) => ce.function('Gamma', [s, arg]);
  const power = weight?.operator === 'Power' && weight.ops?.length === 2;
  const y = power ? weight.op1! : weight;
  const m = power ? recanonicalize(ce, weight.op2!) : weight ? ce.One : ce.Zero;
  if (m.has(x)) return null;
  const q = safeSimplify(m.add(1));
  const h = logSlope(f.ops[1], x);
  if (h && !zeroQ(h) && (!y || xPowerExponent(y, x)?.isSame(1))) {
    // §8.6 #20–22. Y exp(−qz/h) is locally constant for Y=x (ex)^m.
    const Y = ce.symbol(x).mul(weight ? recanonicalize(ce, weight) : ce.One);
    if (q.isSame(0)) return Y.mul(z.mul(gamma(n)).sub(gamma(n.add(1)))).div(h);
    const scale = safeSimplify(h.sub(q));
    const zp = cutPower(ce, z, n);
    if (scale.isSame(0)) {
      const r = n.isSame(0) ? z.ln() : zp.div(n);
      return Y.mul(gamma(n).add(ce.E.pow(z.neg()).mul(r))).div(q);
    }
    const w = z.mul(scale).div(h);
    const r = ce.E.pow(z.mul(q).div(h).neg())
      .mul(zp)
      .mul(gamma(n, w))
      .div(cutPower(ce, w, n));
    return Y.mul(gamma(n).sub(r)).div(q);
  }
  if (!y || polyDegreeX(z, x) !== 1) return null;
  const base = recanonicalize(ce, y);
  if (polyDegreeX(base, x) !== 1) return null;
  const Z = polyCoeffsX(z, x),
    B = polyCoeffsX(base, x);
  if (Z?.length !== 2 || B?.length !== 2 || [...Z, ...B].some((c) => c.has(x)))
    return null;
  const [a, b] = Z,
    [c, d] = B;
  if (zeroQ(b) || zeroQ(d)) return null;
  const A = safeSimplify(a.sub(b.mul(c).div(d)));
  if (A.isSame(0)) {
    if (q.isSame(0)) return gammaQuotient(n, z)?.div(d) ?? null;
    // The unshifted case already has a direct rule (#6).
    if (a.isSame(0) && c.isSame(0)) return null;
    return base
      .pow(q)
      .mul(gamma(n).sub(gamma(n.add(q)).div(cutPower(ce, z, q))))
      .div(d.mul(q));
  }
  const t = b.mul(base).div(d);
  const exp = ce.E.pow(A.neg());
  if (isNumber(n) && n.isInteger && n.re >= 1 && n.re <= 8) {
    // Γ(n,z) = exp(−z) Σ (n−1)! zʲ/j!. Expand z=t+A.
    let sum = ce.Zero;
    let factor = 1;
    for (let j = n.re - 1; j >= 0; j--) {
      let choose = 1;
      for (let k = 0; k <= j; k++) {
        sum = sum.add(
          gamma(q.add(k), t)
            .mul(A.pow(j - k))
            .mul(factor * choose)
        );
        choose = (choose * (j - k)) / (k + 1);
      }
      factor *= j;
    }
    const ratio =
      isNumber(m) && m.isInteger
        ? d.div(b).pow(m)
        : base.pow(m).div(cutPower(ce, t, m));
    return exp.neg().mul(ratio).mul(sum).div(b);
  }
  if (!isNumber(m) || !m.isInteger || Math.abs(m.re) > 8 || m.re === -1)
    return null;
  const k = m.re + 1;
  let residual = ce.Zero;
  if (k > 0) {
    // Expand (z−A)^k against z^(n−1) exp(−z).
    let choose = 1;
    for (let j = 0; j <= k; j++) {
      residual = residual.sub(
        gamma(n.add(j))
          .mul(A.neg().pow(k - j))
          .mul(choose)
      );
      choose = (choose * (k - j)) / (j + 1);
    }
  } else {
    if (!isNumber(n) || !n.isInteger || n.re > 0 || n.re < -6 || zeroQ(A))
      return null;
    // Partial fractions of 1/(tʳ zˢ). Expand (t+A)^(−s) at t=0
    // and (z−A)^(−r) at z=0, retaining just the negative powers.
    const r = -k;
    const s = 1 - n.re;
    let choose = 1;
    for (let j = 0; j < r; j++) {
      residual = residual.sub(
        exp
          .mul(gamma(ce.number(1 - r + j), t))
          .mul(choose)
          .div(A.pow(s + j))
      );
      choose = (-choose * (s + j)) / (j + 1);
    }
    choose = r % 2 ? -1 : 1;
    for (let j = 0; j < s; j++) {
      residual = residual.sub(
        gamma(ce.number(1 - s + j))
          .mul(choose)
          .div(A.pow(r + j))
      );
      choose = (choose * (r + j)) / (j + 1);
    }
  }
  return base
    .pow(k)
    .mul(gamma(n))
    .add(d.div(b).pow(k).mul(residual))
    .div(d.mul(k));
}

/** Moments and residual integrals for §8.3 and §8.6. */
export function exponentialIntegralProduct(
  u: Expression,
  x: string,
  integrate: Hooks['int']
): Expression | null {
  if (u.operator === 'Gamma') return gammaMoment(u, null, x);
  if (u.operator === 'ExpIntegralEi') return logarithmicEi(u, null, x);
  if (u.ops?.length === 3) return exponentialEiQuotient(u, x);
  if (u.ops?.length !== 2) return null;
  const [a, b] = u.ops;
  if (a.operator === 'Gamma') return gammaMoment(a, b, x);
  if (b.operator === 'Gamma') return gammaMoment(b, a, x);
  if (a.operator === 'ExpIntegralE')
    return generalizedExponentialMoment(a, b, x, integrate);
  if (b.operator === 'ExpIntegralE')
    return generalizedExponentialMoment(b, a, x, integrate);
  const [f, weight] =
    a.operator === 'ExpIntegralEi' || a.operator === 'LogIntegral'
      ? [a, b]
      : [b, a];
  if (
    (f.operator !== 'ExpIntegralEi' && f.operator !== 'LogIntegral') ||
    f.ops?.length !== 1 ||
    !f.isPure ||
    !isLibraryOperator(f, undefined, { calculus: true })
  )
    return null;
  if (f.operator === 'ExpIntegralEi') {
    const result = logarithmicEi(f, weight, x);
    if (result) return result;
  }
  const ce = u.engine;
  const X = ce.symbol(x);
  const z = recanonicalize(ce, f.ops[0]);
  const m =
    weight.symbol === x
      ? ce.One
      : weight.operator === 'Power' &&
          weight.ops?.length === 2 &&
          weight.ops[0].symbol === x
        ? weight.ops[1]
        : null;
  if (!isNumber(m) || !m.isInteger || polyDegreeX(z, x) !== 1) return null;
  const coeffs = polyCoeffsX(z, x);
  if (coeffs?.length !== 2 || zeroQ(coeffs[1])) return null;
  const [shift, slope] = coeffs;
  if (shift.has(x) || slope.has(x)) return null;
  if (f.operator === 'ExpIntegralEi') {
    if (m.re <= -2 && m.re >= -8 && !zeroQ(shift)) {
      // Integration by parts leaves Jᵣ = ∫ exp(z)/(xʳ z) dx, z = a+bx.
      // Partial fractions give a Jⱼ = exp(a) Kⱼ − b Jⱼ₋₁, Kⱼ = ∫ exp(bx)/xʲ dx.
      const r = -m.re - 1;
      const ei = ce.function('ExpIntegralEi', [z]);
      const bx = slope.mul(X);
      let J = ei.div(slope);
      let K = ce.function('ExpIntegralEi', [bx]);
      for (let j = 1; j <= r; j++) {
        J = ce.E.pow(shift).mul(K).sub(slope.mul(J)).div(shift);
        if (j < r)
          K = slope
            .mul(K)
            .sub(ce.E.pow(bx).div(X.pow(j)))
            .div(j);
      }
      return slope
        .mul(J)
        .sub(ei.div(X.pow(r)))
        .div(r);
    }
    if (!m.isSame(-1) || !shift.isSame(0)) return null;
    // Sₖ(z) = Σ zⁿ/(n! n^(k−1)), n ≥ 1. For z = bx, S₃′ = S₂/x
    // and (Ei(z) − S₂)′ = 1/x. Retain Ei itself on the negative axis.
    const series = (k: number) =>
      z.mul(
        ce.function('HypergeometricPFQ', [
          ce.function('List', Array(k).fill(ce.One)),
          ce.function('List', Array(k).fill(ce.number(2))),
          z,
        ])
      );
    return ce
      .function('ExpIntegralEi', [z])
      .sub(series(2))
      .pow(2)
      .div(2)
      .add(series(3));
  }
  // After parts, expand (z − shift)ⁿ. Each zʲ/ln(z) integrates to
  // Ei((j+1)ln(z)). Bound the expansion and leave unshifted cases to Rubi.
  if (m.re < 1 || m.re > 8 || shift.isSame(0)) return null;
  const n = m.re + 1;
  const log = z.ln();
  let sum = ce.Zero;
  let choose = 1;
  for (let j = 0; j <= n; j++) {
    const ei = ce.function('ExpIntegralEi', [log.mul(j + 1)]);
    sum = sum.add(ei.mul(shift.neg().pow(n - j)).mul(choose));
    choose = (choose * (n - j)) / (j + 1);
  }
  return X.pow(n)
    .mul(ce.function('LogIntegral', [z]))
    .sub(sum.div(slope.pow(n)))
    .div(n);
}

/** Apply 8.1 #4–6 in the affine argument itself. Otherwise the by-parts
 * residual contains exp(±(a+bx)²) where #34–36 require exp(c+dx²). */
export function affineErrorSquare(
  u: Expression,
  x: string,
  integrate: Hooks['int']
): Expression | null {
  const f = u.op1;
  if (
    !f ||
    !['Erf', 'Erfc', 'Erfi'].includes(f.operator) ||
    f.ops?.length !== 1 ||
    u.ops?.length !== 2 ||
    !u.ops[1].isSame(2) ||
    !isLibraryOperator(u, 'Power', { calculus: true }) ||
    !isLibraryOperator(f, undefined, { calculus: true })
  )
    return null;
  const w = recanonicalize(u.engine, f.ops[0]);
  if (w.symbol === x || !w.isPure || polyDegreeX(w, x) !== 1) return null;
  const slope = polyCoeffsX(w, x)?.[1];
  if (!slope || zeroQ(slope)) return null;
  const g = u.engine.function(f.operator, [u.engine.symbol(x)]);
  const F = integrate(g.pow(2));
  if (!F || F.has('Integrate')) return null;
  return F.subs({ [x]: w }).div(slope);
}

/** For w = a + bx, S = sin(w), C = cos(w), and J′(w) = ln(S),
 * 4b ∫ S² ln(S) dx = 2J(w) + w + SC (1 − 2 ln(S)).
 * Integration by parts in w keeps the original logarithm on its branch.
 * The driver's cofunction shift presents cosine as sine of w + π/2. */
export function logSineSquare(
  u: Expression,
  x: string,
  integrate: Hooks['int']
): Expression | null {
  if (u.operator !== 'Multiply' || u.ops?.length !== 2) return null;
  const [a, b] = u.ops;
  const [log, square] = a.operator === 'Ln' ? [a, b] : [b, a];
  if (
    log.operator !== 'Ln' ||
    log.ops?.length !== 1 ||
    log.op1?.operator !== 'sin' ||
    log.op1.ops?.length !== 1 ||
    square.operator !== 'Power' ||
    square.ops?.length !== 2 ||
    !isNumber(square.ops[1]) ||
    !square.ops[1].isSame(2) ||
    !square.ops[0].isSame(log.op1) ||
    !isLibraryOperator(log, 'Ln', { calculus: true }) ||
    !isLibraryOperator(square, 'Power', { calculus: true })
  )
    return null;
  const ce = u.engine;
  const w = recanonicalize(ce, log.op1.ops[0]);
  if (!w.isPure || polyDegreeX(w, x) !== 1) return null;
  const slope = polyCoeffsX(w, x)?.[1];
  if (!slope || zeroQ(slope)) return null;
  const s = ce.function('Sin', [w]);
  const c = ce.function('Cos', [w]);
  const L = ce.function('Ln', [s]);
  if (
    ![s, c, L].every((f) => isLibraryOperator(f, undefined, { calculus: true }))
  )
    return null;
  const J = integrate(ce.function('Ln', [ce.function('Sin', [ce.symbol(x)])]));
  if (!J || J.has('Integrate')) return null;
  return J.subs({ [x]: w })
    .mul(2)
    .add(w)
    .add(s.mul(c).mul(ce.One.sub(L.mul(2))))
    .div(slope.mul(4));
}

/** Match the two terms in d(F · Li_s(c x^q)). The lower-order term
 * must have coefficient q F/x. Its integral can be unsolvable on its own,
 * so test this identity before the driver splits a sum. */
export function polyLogProduct(
  terms: readonly Expression[],
  x: string,
  integrate: Hooks['int']
): Expression | null {
  if (terms.length !== 2 || !terms.every((t) => t.has('PolyLog'))) return null;
  const ce = terms[0].engine;
  const split = (t: Expression) => {
    const factors = t.operator === 'Multiply' ? t.ops! : [t];
    const li = factors.find((f) =>
      isLibraryOperator(f, 'PolyLog', { calculus: true })
    );
    if (li?.ops?.length !== 2 || li.ops[0].has(x) || !li.isPure) return null;
    const rest = factors.filter((f) => f !== li);
    if (rest.some((f) => f.has('PolyLog') || !f.isPure)) return null;
    return {
      li: recanonicalize(ce, li),
      coefficient: recanonicalize(ce, ce._fn('Multiply', rest)),
    };
  };
  const a = split(terms[0]);
  const b = split(terms[1]);
  if (!a || !b || !a.li.op2!.isSame(b.li.op2!)) return null;
  const q = xPowerExponent(a.li.op2!, x);
  if (!q) return null;
  for (const [upper, lower] of [
    [a, b],
    [b, a],
  ]) {
    // A symbolic order avoids rounding s−1 to s for large machine numbers.
    if (
      !upper.li.op1!.symbol ||
      !upper.li.op1!.sub(ce.One).isSame(lower.li.op1!)
    )
      continue;
    const F = integrate(upper.coefficient);
    if (!F || F.has('Integrate')) return null;
    const required = recanonicalize(
      ce,
      toTimesPower(ce, F.mul(q).div(ce.symbol(x)))
    );
    if (required.isSame(lower.coefficient)) return F.mul(upper.li);
  }
  return null;
}

/** For a trig argument `arg`: the exponent k if `arg = c + d·xᵏ` (x-free c, one
 *  x-monomial term), else null. */
function trigArgMonomialExponent(
  arg: Expression,
  x: string
): Expression | null {
  const terms = arg.operator === 'Add' && arg.ops ? arg.ops : [arg];
  let k: Expression | null = null;
  for (const t of terms) {
    if (!t.has(x)) continue;
    const e = xPowerExponent(t, x);
    if (e === null) return null;
    if (k !== null) return null; // two x-dependent terms ⇒ not a monomial
    k = e;
  }
  return k;
}

/** Gate for `expandTrigToExp`: every x-dependent sin/cos argument in the
 *  integrand is a NONLINEAR monomial `c + d·xᵏ` (k≠1) and at least one such
 *  nonlinear trig appears — the 4.1.11/4.1.12 `∫xᵐ·sin(a+b·xⁿ)` family (incl.
 *  the `(c·sin³)^(1/3)` cube-root form of #328/#329, and the RECIPROCAL-argument
 *  `∫xᵐ·sin(a+b/x)` family of 4.1.12, k<0). A linear (k=1) argument is ignored —
 *  the sine rules close it first, so it never reaches this fallback.
 *
 *  R18: negative (reciprocal) exponents are now ADMITTED. They rewrite to a
 *  complex-argument `ExpIntegralEi` / negative-order incomplete Γ, which the
 *  2026-07-09 complex kernels evaluate; the fallback's own numeric-evaluability
 *  check (`driver`) still drops any result whose special-function form CE
 *  cannot evaluate, so an over-inclusive gate here only costs a wasted
 *  expansion, never a not-evaluable. */
export function sinCosArgNonlinearExpandableQ(
  u: Expression,
  x: string
): boolean {
  let sawNonlinear = false;
  const walk = (e: Expression): boolean => {
    if ((e.operator === 'sin' || e.operator === 'cos') && e.ops?.[0]?.has(x)) {
      const k = trigArgMonomialExponent(e.ops[0], x);
      if (k === null) return false; // non-monomial x-argument ⇒ decline
      if (!k.isSame(1)) sawNonlinear = true;
    }
    return (e.ops ?? []).every(walk);
  };
  return walk(u) && sawNonlinear;
}

/** True iff `F` evaluates to a finite complex number under a random assignment
 *  of all its free symbols (excluding the known constants) and `x`. The
 *  trig→exp fallback uses it to REJECT a result whose special-function form CE
 *  cannot evaluate numerically (a complex-argument `ExpIntegralEi`, a negative-
 *  order incomplete Γ): such a result is symbolically an antiderivative but
 *  unverifiable, so the fallback declines it (leaving the problem unsolved)
 *  rather than emitting an inert-verifying not-evaluable. Cheap: one sample. */
export function numericallyEvaluable(F: Expression, x: string): boolean {
  const known = new Set([
    'Pi',
    'ExponentialE',
    'ImaginaryUnit',
    'GoldenRatio',
    'EulerGamma',
    'CatalanConstant',
    'True',
    'False',
    'Nothing',
  ]);
  const sub: Record<string, number> = {};
  let seed = 0.37;
  const collect = (e: Expression): void => {
    if (e.symbol && !known.has(e.symbol)) {
      if (!(e.symbol in sub)) {
        sub[e.symbol] = seed;
        seed += 0.53;
      }
    }
    (e.ops ?? []).forEach(collect);
  };
  collect(F);
  sub[x] = 1.31;
  try {
    const v = F.subs(sub).N();
    if (!(isNumber(v) && v.isNumberLiteral)) return false;
    const re = v.re;
    const im = v.im ?? 0;
    return (
      typeof re === 'number' &&
      Number.isFinite(re) &&
      typeof im === 'number' &&
      Number.isFinite(im)
    );
  } catch {
    return false;
  }
}

/** True if any inert sin/cos head appears (guards the fallback re-entry). */
export function containsInertSinCos(u: Expression): boolean {
  if (u.operator === 'sin' || u.operator === 'cos') return true;
  return (u.ops ?? []).some(containsInertSinCos);
}

/** True if any inert trig head (sin/cos/tan/cot/sec/csc) appears. */
export function containsInertTrig(u: Expression): boolean {
  if (INERT_TRIG.has(u.operator)) return true;
  return (u.ops ?? []).some(containsInertTrig);
}

/** R16 structural matcher: recognize a single factor that is the reciprocal
 *  SQUARE of a sine or cosine of a LINEAR argument — `csc(u)²` / `sin(u)^-2`
 *  (kind `'sin'`, antiderivative `-cot(u)/b`) or `sec(u)²` / `cos(u)^-2`
 *  (kind `'cos'`, antiderivative `tan(u)/b`), with `u` linear in `x`. Returns
 *  `{ kind, arg }` or null. The factor must be a fully deactivated inert head
 *  (lowercase); both the reciprocal-head power (`csc²`) and the negative sine
 *  power (`sin^-2`) forms are accepted, since the reciprocal normalization may
 *  or may not have rewritten it before the fallback runs. Used by the driver's
 *  `∫P(x)·csc(u)²` / `∫P(x)·sec(u)²` integration-by-parts fallback (R16). */
export function inverseSquareTrigFactor(
  f: Expression,
  x: string
): { kind: 'sin' | 'cos'; arg: Expression } | null {
  if (f.operator !== 'Power' || !f.ops || f.ops.length !== 2) return null;
  const [base, exp] = f.ops;
  if (!base.ops || base.ops.length !== 1) return null;
  const arg = base.ops[0];
  if (polyDegreeX(arg, x) !== 1) return null;
  const h = base.operator;
  if ((h === 'csc' && exp.isSame(2)) || (h === 'sin' && exp.isSame(-2)))
    return { kind: 'sin', arg };
  if ((h === 'sec' && exp.isSame(2)) || (h === 'cos' && exp.isSame(-2)))
    return { kind: 'cos', arg };
  return null;
}

/** Driver fallback: rewrite a nonlinear-argument trig integrand to exponential
 *  form and expand it into a sum, so the bundled Chapter-2 exponential rules
 *  (incl. the incomplete-Γ kernel) close each `coef·xᵏ·E^(k·xⁿ)` term. The
 *  antiderivative is exponential/incomplete-Γ form — mathematically identical
 *  to Rubi's (verified numerically). */
export function expandTrigToExp(ce: ComputeEngine, u: Expression): Expression {
  return deepExpand(ce, trigToExp(ce, u));
}

/** Tidy the residual exponential artifacts CE's in-context simplify leaves in
 *  the Chapter-6 fallback results: `Ln(ExponentialE) → 1` (the Chapter-2 rules
 *  emit `Log[F]` literally, and with base F = ExponentialE that is a stray
 *  `ln(e)` in denominators) and `E^(0·…) → 1` (the exponential substitution can
 *  leave a `e^(0·x)` constant term). Both fold to 1 in isolation but CE's
 *  simplify does not always reach them in a large product/quotient. Sound,
 *  structural, cheap. */
export function foldLnExponentialE(
  ce: ComputeEngine,
  e: Expression
): Expression {
  const op = e.operator;
  if (
    (op === 'Ln' || op === 'Log') &&
    e.ops?.length === 1 &&
    isLibraryConstant(e.ops[0], 'ExponentialE')
  )
    return ce.One;
  // E^(0·…) → 1 (the exponent canonicalizes to a literal 0 multiple)
  if (
    op === 'Power' &&
    e.ops?.length === 2 &&
    isLibraryConstant(e.ops[0], 'ExponentialE')
  )
    if (e.ops[1].N().isSame(0)) return ce.One;
  if (!e.ops || e.ops.length === 0) return e;
  return ce.function(
    op,
    e.ops.map((o) => foldLnExponentialE(ce, o))
  );
}

// ---------------------------------------------------------------------------
// Value utilities
// ---------------------------------------------------------------------------

type ValueFn = (args: Json[], ctx: Ctx) => Expression;

const VALUE_FNS: Record<string, ValueFn> = {
  // Simp[u, x] — Rubi's local normalizer; approximated by simplify()
  Simp: (args, ctx) => safeSimplify(build(args[0], ctx)),
  Simplify: (args, ctx) => safeSimplify(build(args[0], ctx)),
  // §2.3 #24 requests FunctionExpand[Γ(n,z)]. For a small positive
  // integer n the upper incomplete gamma is exp(−z) times a polynomial.
  // Larger orders and other functions keep their unexpanded value.
  FunctionExpand: (args, ctx) => {
    const f = build(args[0], ctx);
    if (
      f.ops?.length !== 2 ||
      !isLibraryOperator(f, 'Gamma', { calculus: true })
    )
      return f;
    const [n, z] = f.ops;
    if (!isNumber(n) || !n.isInteger || n.re < 1 || n.re > 12) return f;
    let p = ctx.ce.One;
    let coefficient = 1;
    for (let j = n.re - 1; j > 0; j--) {
      coefficient *= j;
      p = p.mul(z).add(coefficient);
    }
    return p.mul(ctx.ce.function('Exp', [z.neg()]));
  },
  Identity: (args, ctx) => build(args[0], ctx),

  // Rt[u, n] := RtAux[TogetherSimplify[u], n] — canonical n-th root;
  // approximated by simplify + exact Power fold
  Rt: (args, ctx) => {
    const u = build(args[0], ctx);
    const n = build(args[1], ctx);
    const r = rtExpr(u, n);
    if (process.env.RUBI_DEBUG_RT)
      console.error(
        `Rt[${u.toString().slice(0, 90)}, ${n.toString()}] -> ${r.toString().slice(0, 90)}`
      );
    return r;
  },

  // IntPart/FracPart: rational → integer/fractional part (toward zero);
  // sums map; otherwise 0 / u  (IntegrationUtilityFunctions.m)
  IntPart: (args, ctx) =>
    intFracPart(build(args[0], ctx).evaluate(), ctx.ce, 'int'),
  FracPart: (args, ctx) =>
    intFracPart(build(args[0], ctx).evaluate(), ctx.ce, 'frac'),

  // ExpandToSum[u, x] — expand to a sum of monomials with COLLECTED
  // coefficients (Mathematica: Σ Coeff[u,x,k]·x^k). The collection matters:
  // normalization rules like Int[u_^m_] := Int[ExpandToSum[u,x]^m,x] rely
  // on the result matching a_.+b_.*x_ afterwards, and rule RHSs emit
  // Divide-wrapped linear forms (e.g. (b·d·a²·x+d·a³)/b − a·b·c·x − c·a²)
  // that plain expansion leaves structurally unmatchable.
  // ExpandToSum[u, v, x] — distribute u over the expansion of v
  ExpandToSum: (args, ctx) => {
    if (args.length === 2) {
      const u = build(args[0], ctx);
      const coeffs = polyCoeffsX(u, ctx.x);
      if (coeffs !== null) {
        const X = ctx.ce.symbol(ctx.x);
        const terms: Expression[] = [];
        coeffs.forEach((c, k) => {
          if (!c.isSame(0)) terms.push(k === 0 ? c : c.mul(X.pow(k)));
        });
        if (terms.length === 0) return ctx.ce.Zero;
        return terms.length === 1 ? terms[0] : ctx.ce.function('Add', terms);
      }
      return expand(u);
    }
    const u = build(args[0], ctx);
    const v: Expression = expand(build(args[1], ctx));
    if (v.operator === 'Add' && v.ops)
      return ctx.ce.function(
        'Add',
        v.ops.map((t) => u.mul(t))
      );
    return u.mul(v);
  },

  // ExpandIntegrand[u, x] — partial-fraction/distribution expansion.
  // Covers: plain distribution, and P(x)·linⁿ (n a negative integer) via
  // repeated polynomial division (P·Lⁿ = r·Lⁿ + q·Lⁿ⁺¹). Other shapes
  // fail the rule (coverage gap measured by the harness).
  ExpandIntegrand: (args, ctx) => {
    const ce = ctx.ce;
    if (args.length === 3) {
      // ExpandIntegrand[u, v, x] := DistributeOverTerms[u, ExpandIntegrand[v, x], x]
      // — expand v, then multiply every resulting term by u. Used by the
      // Chapter-2 Px·Fᵛ rules (Px a polynomial, Fᵛ an exponential): the
      // polynomial expands into monomials, each multiplied by Fᵛ, so the
      // driver integrates Σ cₖ xᵏ Fᵛ term-by-term.
      const w = build(['ExpandIntegrand', args[1], args[2]], ctx);
      const z = build(args[0], ctx);
      if (w.operator === 'Add' && w.ops)
        return ce.function(
          'Add',
          w.ops.map((t) => z.mul(t))
        );
      return z.mul(w);
    }
    if (args.length !== 2) return fail('ExpandIntegrand arity');
    const u = build(args[0], ctx);
    // Proper rational Pq/(a+b·x^n) with n an even integer ≥ 4 and the
    // denominator a pure binomial: DON'T distribute. The `expand` branch
    // below would split the sum-numerator over the shared denominator
    // (e.g. (√a+√b·x²)/(a+b·x⁴) → √a/(a+b·x⁴) + √b·x²/(a+b·x⁴)); those
    // monomial pieces route to the 1.1.3.1/1.1.3.2 binomial rules, which
    // split `1/(a+b·x⁴)` and `x²/(a+b·x⁴)` right back into a quadratic-
    // numerator `(r±s·x²)/(a+b·x⁴)` — the exact shape we started from — so
    // ExpandIntegrand and the binomial split ping-pong and the family never
    // closes (Rubi relies on the 1.2.2.3 trinomial `(d+e·x²)/(a+c·x⁴)`
    // terminal rules to break out to `∫1/(quadratic)` → ArcTan/Log). Failing
    // here lets the driver fall through to those terminal rules. Branch-safe:
    // the binomial/trinomial closers carry their own PosQ/NegQ/GtQ sign
    // guards, so no unconditional √(a/b) factorization is imposed. Only pure
    // binomials are affected (a real-factorable trinomial or a denominator
    // with rational linear factors keeps the normal ExpandIntegrand path).
    if (!NO_R25 && isProperRationalOverEvenBinomial(u, ctx.x))
      return fail('ExpandIntegrand: binomial denominator → binomial rules');
    const e = expand(u);
    if (e.operator === 'Add') return e;
    return expandPolyOverLinear(u, ctx);
  },

  // RemoveContent[u, x] — drops a constant content factor; returning u
  // unchanged is antiderivative-safe (differs by a constant)
  RemoveContent: (args, ctx) => build(args[0], ctx),

  // ActivateTrig[u] / DeactivateTrig[u, x] — rule-invoked inert↔active trig
  // bridge (127×/1× across Chapter 4). Some rule RHSs wrap their result in
  // ActivateTrig[…] to turn the inert working form back into Sin/Cos.
  ActivateTrig: (args, ctx) => activateTrig(ctx.ce, build(args[0], ctx)),
  DeactivateTrig: (args, ctx) => deactivateTrig(ctx.ce, build(args[0], ctx)),

  // DerivativeDivides[y, u, x] — reverse chain rule (4.7.5 #64–#67). The rules
  // bind it in `With[{q=…}, … /; Not[FalseQ[q]]]`, so it returns the x-free
  // quotient on success or the `False` symbol otherwise (never RuleFail).
  DerivativeDivides: (args, ctx) => {
    if (args.length < 3) return fail('DerivativeDivides arity');
    return derivativeDivides(build(args[0], ctx), build(args[1], ctx), ctx);
  },

  // FunctionOfTrig[u, x] — the common linear trig argument or the `False`
  // symbol. Gates the universal tan-half substitution rule 4.7.5#83 (and
  // FunctionOfTrigOfLinearQ); fail-closed so #83 cannot fire on non-trig
  // integrands (which previously recursed via SubstFor to the depth cap).
  FunctionOfTrig: (args, ctx) =>
    functionOfTrig(ctx.ce, build(args[0], ctx), ctx.x),

  // FunctionOfExponential[u, x] — the substitution exponential F^v; and
  // FunctionOfExponentialFunction[u, x] — u with F^v replaced by x. Drive the
  // master exponential-substitution rule 2.3#97.
  FunctionOfExponential: (args, ctx) =>
    functionOfExponential(build(args[0], ctx), ctx.x),
  FunctionOfExponentialFunction: (args, ctx) =>
    functionOfExponentialFunction(build(args[0], ctx), ctx.x),

  // SimplifyIntegrand[u, x] — Rubi's integrand simplifier; map to the rubi-safe
  // simplifier (referenced by the exponential/log rules).
  SimplifyIntegrand: (args, ctx) => safeSimplify(build(args[0], ctx)),

  // IntHide[u, x] := Block[{$ShowSteps=False}, Int[u,x]] — integrate u with
  // steps hidden. The Chapter-3 by-parts log rules bind `u = IntHide[…]` (the
  // antiderivative of the non-log factor), then emit `u·log(…) − ∫u·D[log]`.
  // Recurse through the driver's `int` hook; a sub-integral that does not close
  // (null, or a residual inert Integrate) must FAIL the rule rather than leave
  // an inert integral in the binding — otherwise the by-parts result would
  // carry an unusable `Integrate` node (mirrors the Subst inner-Int guard).
  IntHide: (args, ctx) => {
    const F = ctx.hooks.int(build(args[0], ctx));
    if (F === null || F.has('Integrate'))
      return fail('IntHide: sub-integral did not close');
    return F;
  },

  // Cancel[u] — Mathematica's rational-function common-factor canceller;
  // FullSimplify[u] — its deepest simplifier. Both approximated by the
  // rubi-safe bounded simplifier (never raw .simplify(), which can recurse).
  Cancel: (args, ctx) => safeSimplify(build(args[0], ctx)),
  FullSimplify: (args, ctx) => safeSimplify(build(args[0], ctx)),

  // Part[list, n] — 1-indexed element extraction (WL lst[[n]]). Used to read
  // RationalFunctionExponents[u,x][[2]] (the denominator degree).
  Part: (args, ctx) => {
    const list = build(args[0], ctx);
    const n = realNum(build(args[1], ctx));
    if (!list.ops || n === null || !Number.isInteger(n))
      return fail('Part: not a list / bad index');
    const idx = n < 0 ? list.ops.length + n : n - 1;
    if (idx < 0 || idx >= list.ops.length)
      return fail('Part: index out of range');
    return list.ops[idx];
  },

  // RationalFunctionExponents[u, x] := {numerator-degree, denominator-degree}
  // of u as a rational function of x (IntegrationUtilityFunctions.m). Drives
  // the ∫Pq^m·Log[u] → PolyLog[2,1-u] rule's degree guard. Fails closed when u
  // is not a rational function of x.
  RationalFunctionExponents: (args, ctx) => {
    const u = build(args[0], ctx);
    const { num, den } = asNumDen(u);
    const dn = polyDegreeX(num, ctx.x);
    const dd = polyDegreeX(den, ctx.x);
    if (dn < 0 || dd < 0)
      return fail('RationalFunctionExponents: not a rational function');
    return ctx.ce.function('List', [ctx.ce.number(dn), ctx.ce.number(dd)]);
  },

  // FunctionOfLog supplies the substitution used by the F(Log[a·x^n])/x rules.
  FunctionOfLog: (args, ctx) => {
    const r = functionOfLog(build(args[0], ctx), ctx.x);
    return r === null
      ? ctx.ce.symbol('False')
      : ctx.ce.function('List', [r.f, r.v, r.n]);
  },
  SubstForFractionalPowerOfLinear: (args, ctx) =>
    fractionalLinearTuple(build(args[0], ctx), ctx.x) ?? ctx.ce.symbol('False'),

  // ── Chapter-5 (inverse trig) utilities ──────────────────────────────────
  // Discriminant[v, x] — the discriminant b²−4ac of a quadratic
  // v = a + b·x + c·x². Only referenced by the 5.3.7 #27/#28
  // ArcTan/ArcCot-substitution rules, always behind a `QuadraticQ[v,x]` gate
  // (so v is a genuine quadratic here). Fed to `NegQ[Discriminant[v,x]]`.
  Discriminant: (args, ctx) => {
    const v = build(args[0], ctx);
    const c0 = coeffX(v, ctx.x, 0);
    const c1 = coeffX(v, ctx.x, 1);
    const c2 = coeffX(v, ctx.x, 2);
    return c1.pow(2).sub(c0.mul(c2).mul(4));
  },

  // The corpus compares these heads to Wolfram symbols, not CE operator names.
  Head: (args, ctx) => {
    const head = build(args[0], ctx).operator;
    const names: Record<string, string> = {
      Arctan: 'ArcTan',
      Arccot: 'ArcCot',
      Artanh: 'ArcTanh',
      Arcoth: 'ArcCoth',
    };
    return ctx.ce.symbol(names[head] ?? head);
  },

  // FunctionOfLinear[u, x] — Rubi detects u ≡ F(a+b·x) and, on success,
  // returns {subst, a, b} so a linear substitution rule can fire; on failure
  // it returns False. In the bundled corpus it appears ONLY as the guard
  // `FalseQ[FunctionOfLinear[v·(a+b·ArcTan[u]),x]]` on the 5.3.7 #73/#74
  // integration-by-parts rules (v·ArcTan/ArcCot via IntHide) — there is NO
  // bundled rule that consumes a non-False result (Rubi's linear-substitution
  // rule lives in 9.3, out of scope). Returning False therefore lets the
  // by-parts rules fire (they are exact and numerically D-verified), whereas a
  // faithful non-False detection would only STRAND those integrands as inert
  // Integrals. A faithful port is also unbounded here (it needs CommonFactors /
  // MonomialFactor / LeadFactor). So: return False (fail-open guard). See
  // RUBI.md §5 R20.
  FunctionOfLinear: (_args, ctx) => ctx.ce.symbol('False'),

  // PowerVariableExpn[u, m, x] — Rubi detects u ≡ f(x^k) (k>1) for a
  // power-variable substitution; else False. Referenced ONLY as the guard
  // `FalseQ[PowerVariableExpn[u,m+1,x]]` on 5.3.7 #71/#72 (the (c+d·x)^m·ArcTan
  // by-parts rules); as with FunctionOfLinear, no bundled rule consumes a
  // non-False result, so returning False lets the exact by-parts rules fire
  // rather than stranding the integrand. Return False (fail-open guard).
  PowerVariableExpn: (_args, ctx) => ctx.ce.symbol('False'),

  InverseFunctionOfLinear: (args, ctx) =>
    inverseFunctionOfLinear(build(args[0], ctx), ctx.x) ??
    ctx.ce.symbol('False'),
  SubstForInverseFunction: (args, ctx) => {
    if (args.length !== 3)
      return fail('SubstForInverseFunction: expected three arguments');
    return (
      substituteInverseFunction(
        build(args[0], ctx),
        build(args[1], ctx),
        ctx.x
      ) ?? fail('SubstForInverseFunction: unsupported inverse or argument')
    );
  },

  // SplitProduct[func, u] — {first factor v of u with func[v], u/v}, else the
  // atom `False` (IntegrationUtilityFunctions.m). In the bundled corpus it
  // appears ONLY inside `AtomQ[SplitProduct[SumBaseQ, a]]` guards on the
  // Chapter-1 biquadratic rules 1.1.3.1 #10 / 1.1.3.2 #36 (the ∫xᵐ/(a+b·x⁴)
  // POSITIVE-ratio branch), so only the atom-vs-list outcome is consumed.
  // Discovered during R20: while it stayed an inert head, `AtomQ[…]` was always
  // false, so for a symbolic positive ratio (where `GtQ[a/b,0]` can't prove
  // positivity) the wrong NEGATIVE-ratio rule (#37 / #11, the `1/(r±s·x²)`
  // split of `a−b·x⁴`) fired instead — mis-integrating e.g. ∫x²/(1+a²·x⁴) and
  // hence the ch5 by-parts residual of ∫arctan/arccot(a·x²). See RUBI.md §5 R20.
  SplitProduct: (args, ctx) => {
    const pred = args[0] === 'SumBaseQ' ? sumBaseQ : undefined;
    if (pred === undefined)
      return fail(`SplitProduct: unsupported predicate ${String(args[0])}`);
    const ce = ctx.ce;
    const u = build(args[1], ctx);
    const factors = u.operator === 'Multiply' && u.ops ? u.ops : null;
    if (factors) {
      for (let i = 0; i < factors.length; i++) {
        if (pred(factors[i])) {
          const rest = factors.filter((_, j) => j !== i);
          const restExpr =
            rest.length === 0
              ? ce.One
              : rest.length === 1
                ? rest[0]
                : ce.function('Multiply', rest);
          return ce.function('List', [factors[i], restExpr]);
        }
      }
      return ce.symbol('False');
    }
    return pred(u) ? ce.function('List', [u, ce.One]) : ce.symbol('False');
  },

  // SubstFor[w, v, u, x] / SubstFor[v, u, x] — substitute the trig
  // subexpression v by x in u (times w), for the trig-substitution rules
  // 4.7.5 #15–#34. Handles the pure sin/cos/tan/cot targets with inner
  // arguments equal to v's; the commensurate-argument (TrigExpand) and
  // tan-half universal (#83) branches stay fail-closed (RuleFail → the rule
  // falls through). See substFor3/substForTrig.
  SubstFor: (args, ctx) => {
    if (args.length >= 4) {
      const w = build(args[0], ctx);
      const v = build(args[1], ctx);
      const u = activateTrig(ctx.ce, build(args[2], ctx));
      const r = substFor3(v, u, ctx);
      if (r === null) return fail('SubstFor: unhandled substitution');
      return safeSimplify(w.mul(r));
    }
    if (args.length === 3) {
      const v = build(args[0], ctx);
      const u = activateTrig(ctx.ce, build(args[1], ctx));
      const r = substFor3(v, u, ctx);
      return r === null ? fail('SubstFor: unhandled substitution') : r;
    }
    return fail('SubstFor arity');
  },

  // FreeFactors[u, x] / NonfreeFactors[u, x] — the x-free (resp. x-dependent)
  // factor product; needed by the Weierstrass tan(x/2) substitution rules.
  FreeFactors: (args, ctx) =>
    selectFactors(build(args[0], ctx), ctx.x, ctx.ce, true),
  NonfreeFactors: (args, ctx) =>
    selectFactors(build(args[0], ctx), ctx.x, ctx.ce, false),

  // ExpandTrig[u, x] := ActivateTrig[ExpandIntegrand[u, x]] — expand a
  // (polynomial-in-trig) integrand so each trig power integrates via a
  // reduction rule. The 3-arg form ExpandTrig[u, v, x] distributes
  // ActivateTrig[u] over ExpandTrig[v, x] (IntegrationUtilityFunctions.m).
  ExpandTrig: (args, ctx) => {
    const ce = ctx.ce;
    if (args.length === 3) {
      const w = activateTrig(
        ce,
        build(['ExpandIntegrand', args[1], args[2]], ctx)
      );
      const z = activateTrig(ce, build(args[0], ctx));
      if (w.operator === 'Add' && w.ops)
        return ce.function(
          'Add',
          w.ops.map((t) => z.mul(t))
        );
      return z.mul(w);
    }
    return activateTrig(ce, build(['ExpandIntegrand', args[0], args[1]], ctx));
  },

  // ExpandTrigReduce[u,x] = Expand[TrigReduce[u]] — product/power reduction of
  // hyperbolic integrands (Chapter 6). The 3-arg form ExpandTrigReduce[u,v,x]
  // reduces v then distributes the (polynomial) factor u over the result
  // (IntegrationUtilityFunctions.m). See the hyperbolicToExp section comment.
  ExpandTrigReduce: (args, ctx) => {
    const ce = ctx.ce;
    if (args.length === 3) {
      const w = expandTrigReduce(ce, build(args[1], ctx));
      const u = build(args[0], ctx);
      if (w.operator === 'Add' && w.ops)
        return ce.function(
          'Add',
          w.ops.map((t) => u.mul(t))
        );
      return u.mul(w);
    }
    return expandTrigReduce(ce, build(args[0], ctx));
  },

  // ExpandTrigToExp[u,v,x] — rewrite v to exponential form, multiply by u, and
  // expand (IntegrationUtilityFunctions.m). The 2-arg ExpandTrigToExp[u,x] is
  // ExpandTrigToExp[1,u,x]. Same exponential-expansion engine as
  // ExpandTrigReduce; the distinction (multiple-angle vs raw exp) is moot once
  // we route everything through exponentials.
  ExpandTrigToExp: (args, ctx) => {
    const ce = ctx.ce;
    const [u, v] =
      args.length === 3
        ? [build(args[0], ctx), build(args[1], ctx)]
        : [ce.One, build(args[0], ctx)];
    return deepExpand(ce, u.mul(hyperbolicToExp(ce, v)));
  },

  Coefficient: (args, ctx) => coeff(args, ctx),
  Coeff: (args, ctx) => coeff(args, ctx),
  // Expon[u, x] = degree; Expon[u, x, Min] = minimum exponent.
  // Expon[u, x^k] counts in units of x^k: Expon[d + e·x², x²] = 1. A rule
  // such as 1.2.2.6 #7 tests `GtQ[Expon[Px, x²], 1]` and then removes the
  // term `Coeff[Px, x², q]·x^(2q)`; the degree in x (2) made it fire on
  // d + e·x² and add a term of degree 4 that it did not remove, so each
  // recursive call doubled the degree until the time limit stopped it.
  Expon: (args, ctx) => {
    const u = build(args[0], ctx);
    const k = powerFormDegree(build(args[1], ctx), ctx.x);
    if (k === null) return fail('Expon: unsupported variable form');
    if (k > 1) {
      const coeffs = coeffsInPowerForm(u, ctx.x, k);
      if (coeffs === null) return fail('Expon: not a polynomial in x^k');
      // Exact zero tests: `zeroQ` also takes a number below 1e-12 as zero,
      // which would give the wrong degree for x² + x⁴/10¹³.
      if (args.length >= 3 && args[2] === 'Min') {
        const min = coeffs.findIndex((c) => !c.isSame(0));
        return ctx.ce.number(min < 0 ? 0 : min);
      }
      let deg = coeffs.length - 1;
      while (deg > 0 && coeffs[deg].isSame(0)) deg--;
      return ctx.ce.number(deg);
    }
    const d = polyDegreeX(u, ctx.x);
    if (d < 0) return fail('Expon: not a polynomial');
    if (args.length >= 3 && args[2] === 'Min') {
      const coeffs = polyCoeffsX(u, ctx.x);
      if (coeffs === null) return fail('Expon: not a polynomial');
      const min = coeffs.findIndex((c) => !c.evaluate().isSame(0));
      return ctx.ce.number(min < 0 ? 0 : min);
    }
    return ctx.ce.number(d);
  },
  PolynomialQuotient: (args, ctx) => polyDiv(args, ctx)[0],
  PolynomialRemainder: (args, ctx) => polyDiv(args, ctx)[1],
  Denominator: (args, ctx) => build(args[0], ctx).denominator,
  Numerator: (args, ctx) => build(args[0], ctx).numerator,
  // Rubi's own abbreviations (IntegrationUtilityFunctions.m): Numer[u]/Denom[u]
  // are numerator/denominator that DISTRIBUTE over radicals
  // (Numer[(b/a)^(1/3)] = b^(1/3)). CE's .numerator/.denominator already split
  // radicals the same way, so these alias directly. The cube/sixth-root Int
  // rules (e.g. 1.1.3.1#14 ∫1/√(a+b·x³)) bind r=Numer[Rt[b/a,3]],
  // s=Denom[Rt[b/a,3]]; without these the bindings stayed inert `Numer(…)`
  // heads that poisoned the residual integrand and blocked closure.
  Numer: (args, ctx) => build(args[0], ctx).numerator,
  Denom: (args, ctx) => build(args[0], ctx).denominator,

  // The native differentiator knows Tan, while the rule matcher uses tan.
  D: (args, ctx) =>
    ctx.ce
      .function('D', [
        activateTrig(ctx.ce, build(args[0], ctx)),
        ctx.ce.symbol(ctx.x),
      ])
      .evaluate(),

  // End the order-lowering recurrence with a rational integrand.
  PolyLog: (args, ctx) => {
    if (args.length !== 2) return fail('PolyLog arity');
    const order = build(args[0], ctx);
    const z = build(args[1], ctx);
    const li = ctx.ce.function('PolyLog', [order, z]);
    if (
      isNumber(order) &&
      order.isSame(0) &&
      isLibraryOperator(li, 'PolyLog', { calculus: true })
    )
      return z.div(ctx.ce.One.sub(z));
    return li;
  },

  IntegerPart: (args, ctx) => {
    const r = realNum(build(args[0], ctx));
    if (r === null) return fail('IntegerPart: not numeric');
    return ctx.ce.number(Math.trunc(r));
  },
  FractionalPart: (args, ctx) => {
    const r = realNum(build(args[0], ctx));
    if (r === null) return fail('FractionalPart: not numeric');
    return ctx.ce.number(r - Math.trunc(r));
  },

  // degree accessors over the parts decompositions — failing the rule
  // when the form does not apply (Rubi would have returned False[[k]])
  BinomialDegree: (args, ctx) => {
    const p = binomialPartsX(build(args[0], ctx), ctx.x);
    return p === null ? fail('BinomialDegree: not a binomial') : p.n;
  },
  TrinomialDegree: (args, ctx) => {
    const p = trinomialPartsX(build(args[0], ctx), ctx.x);
    return p === null ? fail('TrinomialDegree: not a trinomial') : p.n;
  },
  GeneralizedBinomialDegree: (args, ctx) => {
    const p = genBinomialPartsX(build(args[0], ctx), ctx.x);
    if (p === null) return fail('GeneralizedBinomialDegree: no parts');
    return p.n.sub(p.q).evaluate();
  },
  GeneralizedTrinomialDegree: (args, ctx) => {
    const p = genTrinomialPartsX(build(args[0], ctx), ctx.x);
    if (p === null) return fail('GeneralizedTrinomialDegree: no parts');
    return p.n.sub(p.q).evaluate();
  },
  NormalizePseudoBinomial: (args, ctx) => {
    const u = build(args[0], ctx);
    const p = pseudoBinomialPartsX(u, ctx.x);
    if (p === null) return fail('NormalizePseudoBinomial: no parts');
    const X = ctx.ce.symbol(ctx.x);
    return p.a.add(p.b.mul(p.c.add(p.d.mul(X)).pow(p.n)));
  },
  If: (args, ctx) =>
    evalCondition(args[0], ctx)
      ? build(args[1], ctx)
      : args[2] !== undefined
        ? build(args[2], ctx)
        : fail('If: no else branch'),

  // Rubi gives up explicitly — fail the rule; the driver then returns
  // its own inert form
  CannotIntegrate: () => fail('CannotIntegrate'),
  // Unintegrable[u, x] is Rubi's other give-up head (the integral is known
  // to have no closed form in terms of the supported functions). Letting it
  // through as an ordinary function node produces huge pseudo-results that
  // blow up verification — fail the rule instead.
  Unintegrable: () => fail('Unintegrable'),
};

function intFracPart(
  u: Expression,
  ce: ComputeEngine,
  part: 'int' | 'frac'
): Expression {
  const r = ratParts(u);
  if (r) {
    const [num, den] = r;
    const ip = Math.trunc(num / den);
    return part === 'int'
      ? ce.number(ip)
      : ce.expr(['Rational', num - ip * den, den] as any).evaluate();
  }
  if (u.operator === 'Add' && u.ops)
    return ce.function(
      'Add',
      u.ops.map((t) => intFracPart(t, ce, part))
    );
  return part === 'int' ? ce.Zero : u;
}

// P(x) · L(x)ⁿ with n a literal non-natural exponent (negative integer or
// any rational) and L a polynomial: expand P in powers of L by repeated
// division — P·Lⁿ = r₀·Lⁿ + q₀·Lⁿ⁺¹ = r₀·Lⁿ + r₁·Lⁿ⁺¹ + … . This is the
// workhorse of Rubi's ExpandIntegrand for (a+bx)^m (c+dx)^n shapes.
function expandPolyOverLinear(u: Expression, ctx: Ctx): Expression {
  const ce = ctx.ce;
  const x = ctx.x;
  // canonical construction reintroduces Divide forms — re-normalize
  u = toTimesPower(ce, u);
  const factors = u.operator === 'Multiply' && u.ops ? [...u.ops] : [u];

  let divisor: Expression | null = null;
  let n: Expression | null = null;
  const polyParts: Expression[] = [];
  for (const f of factors) {
    // expandable divisor: L^e with e either a literal rational that is NOT
    // a non-negative integer (negative integer, or any fraction), or a
    // symbolic exponent free of x (Rubi's ExpandLinearProduct shape:
    // P(x)·(a+bx)^n expands by the same repeated division, with the
    // exponents n, n+1, … kept symbolic)
    const e = f.operator === 'Power' && f.ops ? f.ops[1] : null;
    const isExpandableBase =
      e !== null &&
      polyDegreeX(f.ops![0], x) >= 1 &&
      (isNumber(e)
        ? e.isRational === true &&
          !(e.isInteger === true && (realNum(e) ?? 0) >= 0)
        : !e.has(x));
    if (isExpandableBase) {
      if (divisor !== null) {
        // multiple denominators → partial fractions over linear factors
        return expandPartialFractions(u, ctx);
      }
      divisor = f.ops![0];
      n = f.ops![1];
    } else if (polyDegreeX(f, x) >= 0) polyParts.push(f);
    else return fail('ExpandIntegrand: non-polynomial factor');
  }
  if (divisor === null || n === null)
    return fail('ExpandIntegrand: no expansion shape');

  let P = expand(
    polyParts.length === 0
      ? ce.One
      : polyParts.length === 1
        ? polyParts[0]
        : ce.function('Multiply', polyParts)
  );
  if (polyDegreeX(P, x) < 0)
    return fail('ExpandIntegrand: numerator not a polynomial');

  const terms: Expression[] = [];
  let k = 0;
  for (let guard = 0; !P.isSame(0) && guard < 64; guard++) {
    const exponent = n.add(k).evaluate();
    if (polyDegreeX(P, x) < polyDegreeX(divisor, x)) {
      terms.push(P.mul(powOrOne(divisor, exponent)));
      P = ce.Zero;
      break;
    }
    const qr = polyDivideX(P, divisor, x);
    if (qr === null) return fail('ExpandIntegrand: division failed');
    const [q, r] = qr;
    if (!r.isSame(0)) terms.push(r.evaluate().mul(powOrOne(divisor, exponent)));
    P = q.evaluate();
    k++;
  }
  if (terms.length === 0) return ce.Zero;
  if (terms.length === 1) return terms[0];
  return ce.function('Add', terms);
}

// True iff u is a proper rational Pq(x)/(a+b·x^n) where the denominator is a
// pure binomial (only the constant and the x^n term non-zero) with n an even
// integer ≥ 4, AND the numerator is a polynomial in x^(n/2) (only the constant
// and x^(n/2) terms non-zero) — i.e. the exact `(d + e·x^(n/2))/(a+b·x^n)`
// shape. Gates the ExpandIntegrand distribution guard above.
//
// The guard is deliberately narrow: it is ONLY this shape that ping-pongs.
// `∫x^(n/2)/(a+b·x^n)` is split by rule 1.1.3.2 into `(d±e·x^(n/2))/(a+b·x^n)`,
// which distribution turns back into `{1/(a+b·x^n), x^(n/2)/(a+b·x^n)}` — the
// cycle. A numerator with any OTHER exponent (e.g. the linear `a+b·x` residual
// of a P(x)/(a+b·x⁴) reduction) must still distribute normally: `∫x/(a+b·x⁴)`
// closes directly (arctan of x²) with no cycle, and blocking its split would
// strand the P(x) family. Restricting to the x^(n/2)-polynomial numerator keeps
// both behaviours correct.
function isProperRationalOverEvenBinomial(u: Expression, x: string): boolean {
  const { num, den } = asNumDen(u);
  const dn = polyDegreeX(den, x);
  const nn = polyDegreeX(num, x);
  if (dn < 4 || dn % 2 !== 0) return false;
  if (nn < 0 || nn >= dn) return false; // must be a proper fraction
  const dc = polyCoeffsX(den, x);
  if (dc === null) return false;
  for (let i = 1; i < dn; i++) if (!dc[i]?.isSame(0)) return false;
  // numerator must be a polynomial in x^(n/2): non-zero only at 0 and n/2
  const nc = polyCoeffsX(num, x);
  if (nc === null) return false;
  const half = dn / 2;
  for (let i = 0; i < nc.length; i++)
    if (i !== 0 && i !== half && !nc[i]?.isSame(0)) return false;
  return true;
}

function powOrOne(base: Expression, exp: Expression): Expression {
  if (exp.isSame(0)) return base.engine.One;
  if (exp.isSame(1)) return base;
  return base.pow(exp);
}

// P(x) / ∏ Lᵢ(x)^{kᵢ} with distinct linear factors Lᵢ = aᵢ + bᵢ·x and
// positive integer multiplicities kᵢ: classic partial fractions via the
// Heaviside derivative formula. Returns a sum of polynomial terms (from
// the leading division) and cᵢⱼ·Lᵢ^{−j} fraction terms.
function expandPartialFractions(u: Expression, ctx: Ctx): Expression {
  const ce = ctx.ce;
  const x = ctx.x;
  const X = ce.symbol(x);
  const factors = u.operator === 'Multiply' && u.ops ? [...u.ops] : [u];

  const divisors: { L: Expression; a: Expression; b: Expression; k: number }[] =
    [];
  const polyParts: Expression[] = [];
  for (const f of factors) {
    const e = f.operator === 'Power' && f.ops ? f.ops[1] : null;
    // A negative-integer power counts as a denominator factor only when its
    // base is x-DEPENDENT; an x-free `const^{−k}` (e.g. the `b^{−1}` leading-
    // coefficient reciprocal the R18 complex-linear split emits) is a constant
    // coefficient — route it to polyParts, mirroring `expandPolyOverLinear`.
    if (
      e !== null &&
      isLiteralInteger(e) &&
      (realNum(e) ?? 0) < 0 &&
      f.ops![0].has(x)
    ) {
      const base = f.ops![0];
      if (polyDegreeX(base, x) !== 1)
        return fail('ExpandIntegrand: non-linear denominator factor');
      const coeffs = polyCoeffsX(base, x);
      if (coeffs === null) return fail('ExpandIntegrand: bad denominator');
      divisors.push({
        L: base,
        a: coeffs[0].evaluate(),
        b: coeffs[1].evaluate(),
        k: -(realNum(e) ?? 0),
      });
    } else if (polyDegreeX(f, x) >= 0) polyParts.push(f);
    else return fail('ExpandIntegrand: non-polynomial factor (pf)');
  }
  if (divisors.length < 2) return fail('ExpandIntegrand: pf needs ≥2 factors');

  // distinct roots: bᵢ·aₗ − bₗ·aᵢ ≠ 0 for every pair (fail-closed only on
  // a provable shared root; symbolic parameters are assumed distinct, the
  // calling rules guard with NeQ anyway)
  for (let i = 0; i < divisors.length; i++)
    for (let l = i + 1; l < divisors.length; l++) {
      const det = divisors[i].b
        .mul(divisors[l].a)
        .sub(divisors[l].b.mul(divisors[i].a))
        .evaluate();
      if (zeroQ(det)) return fail('ExpandIntegrand: repeated linear factor');
    }

  let P = expand(
    polyParts.length === 0
      ? ce.One
      : polyParts.length === 1
        ? polyParts[0]
        : ce.function('Multiply', polyParts)
  );
  if (polyDegreeX(P, x) < 0)
    return fail('ExpandIntegrand: numerator not a polynomial (pf)');

  const terms: Expression[] = [];

  // leading polynomial part: divide P by the full denominator
  const totalK = divisors.reduce((s, d) => s + d.k, 0);
  if (polyDegreeX(P, x) >= totalK) {
    let den: Expression = ce.One;
    for (const d of divisors) den = den.mul(d.L.pow(d.k));
    const qr = polyDivideX(P, expand(den), x);
    if (qr === null) return fail('ExpandIntegrand: pf division failed');
    const [q, r] = qr;
    const qx: Expression = expand(q.evaluate());
    if (qx.operator === 'Add' && qx.ops) terms.push(...qx.ops);
    else if (!qx.isSame(0)) terms.push(qx);
    P = r.evaluate();
  }

  // Heaviside coefficients: r̃ = P / ∏ bᵢ^{kᵢ} over monic factors
  let B: Expression = ce.One;
  for (const d of divisors) B = B.mul(d.b.pow(d.k));
  for (let i = 0; i < divisors.length; i++) {
    const di = divisors[i];
    const root = di.a.neg().div(di.b).evaluate();
    // gᵢ = (P/B) · ∏_{l≠i} (x − x_l)^{−k_l}
    let g = P.div(B);
    for (let l = 0; l < divisors.length; l++) {
      if (l === i) continue;
      const rl = divisors[l].a.neg().div(divisors[l].b).evaluate();
      g = g.mul(X.sub(rl).pow(-divisors[l].k));
    }
    let fact = 1;
    for (let m = 0; m < di.k; m++) {
      const j = di.k - m; // power of Lᵢ in this term
      const c = safeSimplify(
        g
          .subs({ [x]: root })
          .evaluate()
          .div(fact)
      );
      if (!c.isSame(0))
        terms.push(c.mul(di.b.pow(j)).mul(powOrOne(di.L, ce.number(-j))));
      if (m + 1 < di.k) {
        g = ce.function('D', [g, X]).evaluate();
        fact *= m + 1;
      }
    }
  }
  if (terms.length === 0) return ce.Zero;
  if (terms.length === 1) return terms[0];
  return ce.function('Add', terms);
}

/** True iff every x-DEPENDENT denominator factor of the rational function `r`
 *  is LINEAR in x (degree exactly 1), and at least one such factor exists.
 *  Fail-closed gate for `expandRationalOverLinears`: a denominator factor of
 *  degree ≥ 2 (an irreducible quadratic like `a+b·x²`, or a higher power) would
 *  need complex/irrational roots to split, which the linear-only
 *  partial-fraction machinery can't do soundly — decline. x-free (constant
 *  coefficient) denominator factors are ignored. */
function allXDenominatorsLinearQ(
  ce: ComputeEngine,
  r: Expression,
  x: string
): boolean {
  const u = toTimesPower(ce, r);
  const factors = u.operator === 'Multiply' && u.ops ? [...u.ops] : [u];
  let hasXDenom = false;
  for (const f of factors) {
    if (f.operator !== 'Power' || !f.ops) continue;
    const [base, e] = f.ops;
    if (!(isNumber(e) && typeof e.re === 'number' && e.re < 0)) continue;
    if (!base.has(x)) continue; // constant/coefficient denominator — ignore
    hasXDenom = true;
    if (polyDegreeX(base, x) !== 1) return false;
  }
  return hasXDenom;
}

/** R15 support: expand a rational function `r` of `x` into a sum of pieces —
 *  each a single polynomial monomial or a `c·L^{−j}` term over a LINEAR factor
 *  L — via the ExpandIntegrand poly-over-linear / partial-fraction machinery.
 *  Returns the list of pieces, or `null` when:
 *    • `r` is not a rational function of x;
 *    • some x-dependent denominator factor is NON-LINEAR (irreducible
 *      quadratic or higher — the complex-root case the caller must decline);
 *    • there is no x-dependent denominator (degree-0 denominator); or
 *    • the expansion does not actually SPLIT (< 2 pieces — a single-piece
 *      rational the caller must not re-enter).
 *  Fail-closed: any `RuleFail` from the expansion machinery returns null. */
export function expandRationalOverLinears(
  ce: ComputeEngine,
  r: Expression,
  x: string
): Expression[] | null {
  if (!rationalFnQ(r, x)) return null;
  if (!allXDenominatorsLinearQ(ce, r, x)) return null;
  let expanded: Expression;
  try {
    const ctx: Ctx = { ce, env: new Map(), x, hooks: { int: () => null } };
    expanded = expandPolyOverLinear(r, ctx);
  } catch (e) {
    if (e instanceof RuleFail) return null;
    throw e;
  }
  const pieces =
    expanded.operator === 'Add' && expanded.ops
      ? [...expanded.ops]
      : [expanded];
  if (pieces.length < 2) return null;
  return pieces;
}

/** R18 support: rewrite the irreducible/reducible-QUADRATIC x-dependent
 *  denominator factors of `r` over their complex-conjugate linear roots
 *  `(x−r₁)(x−r₂)` (via the quadratic formula in `factorLinearsY`), then feed the
 *  all-linear-denominator rational to the same ExpandIntegrand partial-fraction
 *  machinery `expandRationalOverLinears` uses. This turns `R(x)·sin(c+d·x)` with
 *  an `a+b·x²` denominator into pieces `c·(x−rₖ)^{−j}·sin`, each of which the
 *  linear-arg Si/Ci rules close to (now-evaluable) COMPLEX SinIntegral/
 *  CosIntegral — the conjugate pair recombines to a real antiderivative on the
 *  real axis, so the driver's numeric D-check accepts it.
 *
 *  Returns null when: `r` is not a rational function of x; there is no
 *  x-dependent quadratic denominator factor (nothing this path adds over the
 *  plain linear expansion — decline so the caller doesn't double-count); a
 *  quadratic factor has a REPEATED root (perfect square — the distinct-root
 *  partial fraction can't split it); any x-dependent denominator factor has
 *  degree ≥ 3, or a quadratic carries a non-integer negative exponent (the
 *  integer-multiplicity partial fraction can't handle it); or the resulting
 *  expansion does not split into ≥ 2 pieces. Fail-closed on any `RuleFail`. */
export function expandRationalOverComplexLinears(
  ce: ComputeEngine,
  r: Expression,
  x: string
): Expression[] | null {
  if (!rationalFnQ(r, x)) return null;
  // Rewrite each quadratic x-denominator factor `(base)^e` (e a negative
  // integer) as `lead^e · (x−r₁)^e · (x−r₂)^e`. Linear denominators, the
  // numerator, and constant factors pass through unchanged.
  const u = toTimesPower(ce, r);
  const factors = u.operator === 'Multiply' && u.ops ? [...u.ops] : [u];
  const out: Expression[] = [];
  let hasQuadratic = false;
  for (const f of factors) {
    if (f.operator === 'Power' && f.ops) {
      const [base, e] = f.ops;
      const negInt =
        isNumber(e) && e.isInteger === true && (realNum(e) ?? 0) < 0;
      if (negInt && base.has(x)) {
        const deg = polyDegreeX(base, x);
        if (deg === 2) {
          const fac = factorLinearsY(ce, base, x);
          if (fac === null || fac.roots.length !== 2) return null;
          const [r1, r2] = fac.roots;
          if (zeroQ(r1.sub(r2).evaluate())) return null; // repeated root
          hasQuadratic = true;
          out.push(powOrOne(fac.lead, e)); // lead^e (x-free constant)
          out.push(ce.function('Add', [ce.symbol(x), r1.neg()]).pow(e));
          out.push(ce.function('Add', [ce.symbol(x), r2.neg()]).pow(e));
          continue;
        }
        if (deg >= 3) return null; // cubic+ x-denominator — decline
      }
    }
    out.push(f);
  }
  if (!hasQuadratic) return null; // no quadratic to split — leave to linear path
  const linearized = out.length === 1 ? out[0] : ce.function('Multiply', out);
  let expanded: Expression;
  try {
    const ctx: Ctx = { ce, env: new Map(), x, hooks: { int: () => null } };
    expanded = expandPolyOverLinear(linearized, ctx);
  } catch (err) {
    if (err instanceof RuleFail) return null;
    throw err;
  }
  const pieces =
    expanded.operator === 'Add' && expanded.ops
      ? [...expanded.ops]
      : [expanded];
  if (pieces.length < 2) return null;
  return pieces;
}

// ---------------------------------------------------------------------------
// R17: single-angle trig-rational → single-exponential normalization fallback.
//
// For `∫P(x)·R(trig(w)) dx` with P a polynomial in x, w = e+f·x LINEAR, and R a
// rational function of trig heads (sin/cos/tan/cot/sec/csc) all sharing the SAME
// linear argument w, rewrite every trig factor via the single exponential
// y = E^{i·w} (`sin w = (y-1/y)/(2i)`, `cos w = (y+1/y)/2`, …). The trig part
// becomes a rational function Q(y); its denominator (from `a+b·sin`, `csc`, …)
// factors into LINEAR factors in y (roots `i·(a±√(a²−b²))/b` and ±1, ±i). A
// linear-factor partial fraction of Q(y) (reusing `expandRationalOverLinears`)
// then yields pieces `c·y^k/(y−r)^s`, and substituting back y = E^{i·w} turns
// each into `∫P(x)·E^{k·i·w}/(a+b·E^{i·w})^s` — the Chapter-2 §2.2 / Chapter-3 /
// §8.8 PolyLog telescope the bundle already closes.
//
// Rubi reaches these via ExpandIntegrand's E^{ix} expansion of ACTIVE linear-arg
// Sin; CE deliberately INERTS linear-arg trig (`deactivateTrig`, load-bearing
// for the whole chapter), so those rules can't fire — hence this driver-level
// fallback. Declines fast (and fail-closed with the driver's numeric D-check) on
// anything but the single-angle rational shape.
// ---------------------------------------------------------------------------

/** For an inert trig head, the pair [N(y), D(y)] with `head(w) = N(y)/D(y)` at
 *  y = E^{i·w}: `sin=(y²−1)/(2i·y)`, `cos=(y²+1)/(2y)`, `tan=−i(y²−1)/(y²+1)`,
 *  `cot=i(y²+1)/(y²−1)`, `sec=2y/(y²+1)`, `csc=2i·y/(y²−1)`. */
function trigHeadYForm(
  ce: ComputeEngine,
  head: string,
  y: Expression
): [Expression, Expression] | null {
  const y2 = y.pow(2);
  const I = ce.I;
  const two = ce.number(2);
  const yPlus = (k: number): Expression =>
    ce.function('Add', [y2, ce.number(k)]);
  switch (head) {
    case 'sin':
      return [yPlus(-1), two.mul(I).mul(y)];
    case 'cos':
      return [yPlus(1), two.mul(y)];
    case 'tan':
      return [I.neg().mul(yPlus(-1)), yPlus(1)];
    case 'cot':
      return [I.mul(yPlus(1)), yPlus(-1)];
    case 'sec':
      return [two.mul(y), yPlus(1)];
    case 'csc':
      return [two.mul(I).mul(y), yPlus(-1)];
  }
  return null;
}

/** Factor a polynomial in `y` of degree ≤ 2 into its leading coefficient and
 *  its (linear-factor) roots — `c₂(y−r₁)(y−r₂)`, `c₁(y−r₀)`, or a constant `c₀`.
 *  Degree-2 roots come from the quadratic formula (roots may be complex or carry
 *  a symbolic surd `√(…)`). Returns null when `poly` is not a polynomial in `y`
 *  or has degree > 2 (the "messy roots" decline). */
function factorLinearsY(
  ce: ComputeEngine,
  poly: Expression,
  yName: string
): { lead: Expression; roots: Expression[] } | null {
  const coeffs = polyCoeffsX(poly, yName);
  if (coeffs === null) return null;
  let d = coeffs.length - 1;
  while (d > 0 && zeroQ(coeffs[d])) d--;
  if (d === 0) return { lead: coeffs[0], roots: [] };
  if (d === 1)
    return {
      lead: coeffs[1],
      roots: [coeffs[0].neg().div(coeffs[1]).evaluate()],
    };
  if (d === 2) {
    const [c0, c1, c2] = coeffs;
    // Normalize to monic (b₁ = c₁/c₂, b₀ = c₀/c₂) BEFORE the quadratic formula:
    // the roots are the same, but the monic discriminant `b₁²−4b₀` keeps a
    // symbolic surd in a form the residue simplify collapses cleanly (e.g.
    // `√(1−a²/b²)`), whereas `√(c₁²−4c₂c₀)` leaves a `√(…)/c₂` the §2.2 matcher
    // can't see through after the partial fraction.
    const b1 = c1.div(c2).evaluate();
    const b0 = c0.div(c2).evaluate();
    const disc = b1.pow(2).sub(ce.number(4).mul(b0)).evaluate();
    const sq = ce.function('Sqrt', [disc]);
    const two = ce.number(2);
    return {
      lead: c2,
      roots: [
        b1.neg().add(sq).div(two).evaluate(),
        b1.neg().sub(sq).div(two).evaluate(),
      ],
    };
  }
  return null;
}

/** The single shared LINEAR trig argument `w` of every inert trig head in the
 *  (deactivated) expression, or null if the heads disagree, some argument is
 *  non-linear in `x`, or no trig head appears (mixed-angle / nonlinear decline). */
function sharedLinearTrigArg(u: Expression, x: string): Expression | null {
  let w: Expression | null = null;
  let ok = true;
  const walk = (e: Expression): void => {
    if (!ok) return;
    if (INERT_TRIG.has(e.operator) && e.ops?.length === 1) {
      const arg = e.ops[0];
      if (polyDegreeX(arg, x) !== 1) {
        ok = false;
        return;
      }
      if (w === null) w = arg;
      else if (!w.isSame(arg)) {
        ok = false;
        return;
      }
    }
    (e.ops ?? []).forEach(walk);
  };
  walk(u);
  return ok ? w : null;
}

/** Split one term of an additive trig atom (`a + b·trig(w)`) into either a
 *  trig-free constant (`head: null`) or `coef · trig(w)` (bare, power-1). Returns
 *  null on anything else (x-dependent coefficient, a trig power, a nested trig,
 *  a wrong argument). */
function splitTrigTerm(
  ce: ComputeEngine,
  t: Expression,
  w: Expression,
  x: string
): { head: string | null; coef: Expression } | null {
  t = toTimesPower(ce, t);
  if (!containsInertTrig(t)) {
    if (t.has(x)) return null; // x-dependent additive term ⇒ not (a+b·trig)
    return { head: null, coef: t };
  }
  if (INERT_TRIG.has(t.operator) && t.ops?.length === 1)
    return t.ops[0].isSame(w) ? { head: t.operator, coef: ce.One } : null;
  if (t.operator === 'Multiply' && t.ops) {
    let head: string | null = null;
    const rest: Expression[] = [];
    for (const f of t.ops) {
      if (INERT_TRIG.has(f.operator) && f.ops?.length === 1) {
        if (head !== null) return null; // two trig factors in one term
        if (!f.ops[0].isSame(w)) return null;
        head = f.operator;
      } else if (containsInertTrig(f))
        return null; // trig power / nested trig
      else if (f.has(x))
        return null; // x-dependent coefficient
      else rest.push(f);
    }
    if (head === null) return null;
    return {
      head,
      coef: rest.length === 0 ? ce.One : ce.function('Multiply', rest),
    };
  }
  return null;
}

/** Rewrite one trig atom's `base` as the y-rational `num(y)/den(y)` (both
 *  polynomials in y). Handles a bare trig head `trig(w)` and an additive
 *  `a + b·trig(w)` whose trig terms all share ONE head with argument w. Returns
 *  null for mixed-head sums, wrong argument, or a non-additive/non-trig base. */
function trigAtomNumDen(
  ce: ComputeEngine,
  base: Expression,
  w: Expression,
  y: Expression,
  x: string
): { num: Expression; den: Expression } | null {
  if (INERT_TRIG.has(base.operator) && base.ops?.length === 1) {
    if (!base.ops[0].isSame(w)) return null;
    const nd = trigHeadYForm(ce, base.operator, y);
    return nd === null ? null : { num: nd[0], den: nd[1] };
  }
  if (base.operator === 'Add' && base.ops) {
    let head: string | null = null;
    let coefSum: Expression = ce.Zero;
    let constSum: Expression = ce.Zero;
    for (const t of base.ops) {
      const info = splitTrigTerm(ce, t, w, x);
      if (info === null) return null;
      if (info.head === null) constSum = constSum.add(info.coef);
      else {
        if (head !== null && head !== info.head) return null; // mixed heads
        head = info.head;
        coefSum = coefSum.add(info.coef);
      }
    }
    if (head === null) return null;
    const nd = trigHeadYForm(ce, head, y);
    if (nd === null) return null;
    const [N, D] = nd;
    return {
      num: ce.function('Add', [constSum.mul(D), coefSum.mul(N)]),
      den: D,
    };
  }
  return null;
}

/** Pick a symbol name for the exponential variable y that does not occur in the
 *  integrand (nor is the integration variable). */
function freshYSymbol(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression {
  const used = new Set<string>([x]);
  const collect = (e: Expression): void => {
    if (e.symbol) used.add(e.symbol);
    (e.ops ?? []).forEach(collect);
  };
  collect(integrand);
  for (const n of ['y', 't', 's', 'u', 'ξ', 'ζ', 'η', 'θ', 'ψ', 'ω'])
    if (!used.has(n)) return ce.symbol(n);
  return ce.symbol('yRubi');
}

/** Analyze `∫P(x)·R(trig(w))` into the polynomial part P, the exponential
 *  variable name, and the factored y-rational tally `{C, roots}` of R (so that
 *  R(trig(w)) = C·∏(y−root)^exp at y = E^{i·w}). Returns null unless the
 *  integrand is a product of a nontrivial polynomial in x and single-angle trig
 *  factors with an additive denominator or a ratio with simple poles. This
 *  distinguishes this fallback from the pure reciprocal-square (R16) and
 *  rational×sin/cos (R15) families. */
function analyzeSingleAngleTrigRational(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): {
  w: Expression;
  P: Expression;
  C: Expression;
  roots: Map<string, { root: Expression; exp: number }>;
  yName: string;
} | null {
  const inert = toTimesPower(ce, deactivateTrig(ce, integrand, x));
  if (inert.operator !== 'Multiply' || !inert.ops) return null;
  const w = sharedLinearTrigArg(inert, x);
  if (w === null) return null;
  const y = freshYSymbol(ce, integrand, x);
  const yName = y.symbol!;
  let C: Expression = ce.One;
  const roots = new Map<string, { root: Expression; exp: number }>();
  const addRoot = (r: Expression, e: number): void => {
    const k = r.toString();
    const cur = roots.get(k);
    roots.set(k, { root: r, exp: (cur?.exp ?? 0) + e });
  };
  const pFactors: Expression[] = [];
  let hasAddDenom = false;
  let trigFactors = 0;
  for (const f of inert.ops) {
    if (!containsInertTrig(f)) {
      if (f.has(x)) pFactors.push(f);
      else C = C.mul(f);
      continue;
    }
    let base = f;
    let p = 1;
    if (f.operator === 'Power' && f.ops) {
      const pn = f.ops[1];
      if (!(isNumber(pn) && pn.isInteger === true)) return null;
      const pv = realNum(pn);
      if (pv === null) return null;
      base = f.ops[0];
      p = pv;
    }
    trigFactors++;
    const nd = trigAtomNumDen(ce, base, w, y, x);
    if (nd === null) return null;
    if (base.operator === 'Add' && p < 0) hasAddDenom = true;
    const fn = factorLinearsY(ce, nd.num, yName);
    const fd = factorLinearsY(ce, nd.den, yName);
    if (fn === null || fd === null) return null;
    C = C.mul(fn.lead.div(fd.lead).pow(p));
    for (const r of fn.roots) addRoot(r, p);
    for (const r of fd.roots) addRoot(r, -p);
  }
  if (!hasAddDenom) {
    // Logarithmic derivatives such as cos(w)/sin(w) and sec²(w)/tan(w)
    // have simple poles after common factors cancel. Leave a lone csc or
    // sec to its dedicated rules and bound the polynomial expansion.
    if (trigFactors < 2 || [...roots.values()].some(({ exp }) => exp > 2))
      return null;
    const poles = [...roots.values()].filter(({ exp }) => exp < 0);
    if (poles.length === 0 || poles.some(({ exp }) => exp < -1)) return null;
  }
  const P =
    pFactors.length === 0
      ? ce.One
      : pFactors.length === 1
        ? pFactors[0]
        : ce.function('Multiply', pFactors);
  const degree = polyDegreeX(P, x);
  if (degree < 1 || (!hasAddDenom && degree > 3)) return null;
  if (polyCoeffsX(P, x) === null) return null;
  return { w, P, C, roots, yName };
}

/** Check for an additive denominator or a potential logarithmic
 * derivative before factoring the single-angle rational function. */
export function hasSingleAngleTrigRationalCandidate(e: Expression): boolean {
  if (e.operator === 'tan' || e.operator === 'cot') return true;
  if (
    e.operator === 'Power' &&
    e.op2 &&
    isNumber(e.op2) &&
    e.op2.isSame(-1) &&
    (e.op1?.operator === 'sin' || e.op1?.operator === 'cos')
  )
    return true;
  if (e.operator === 'Power' && e.ops && e.ops.length === 2) {
    const [base, exp] = e.ops;
    if (
      base.operator === 'Add' &&
      isNumber(exp) &&
      typeof exp.re === 'number' &&
      exp.re < 0 &&
      (containsInertTrig(base) || hasActiveTrig(base))
    )
      return true;
  }
  // Also match the raw (un-normalized) `Divide(_, Add-with-trig)` form: the
  // driver normalizes to `Power(Add,−1)` before calling this, but a caller may
  // pass a parsed integrand directly.
  if (e.operator === 'Divide' && e.ops && e.ops.length === 2) {
    const den = e.ops[1];
    if (
      den.operator === 'Add' &&
      (containsInertTrig(den) || hasActiveTrig(den))
    )
      return true;
  }
  return (e.ops ?? []).some(hasSingleAngleTrigRationalCandidate);
}

/** True iff `integrand` is `∫P(x)·R(trig(w))` in the single-angle trig-rational
 *  shape the R17 fallback handles (nontrivial polynomial P in x, all trig heads
 *  sharing one linear argument w, with an additive denominator or simple poles).
 *  Declines pure reciprocal-square (`poly·csc²`, R16 territory), nonlinear trig
 *  arguments, and mixed-angle trig. The gate for the fallback and its tests. */
export function singleAngleTrigRationalQ(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): boolean {
  return analyzeSingleAngleTrigRational(ce, integrand, x) !== null;
}

/** R17 support: expand `∫P(x)·R(trig(w))` into the list of x-integrand pieces
 *  `P(x)·(c·y^k/(y−r)^s)[y → E^{i·w}]` — each a Chapter-2 §2.2 / §8.8 shape the
 *  bundled rules close. Rewrites R to the y-rational tally, builds Q(y), partial-
 *  fractions it over its linear y-factors (reusing `expandRationalOverLinears`),
 *  and substitutes y = E^{i·w}. Returns null when the integrand is not in the
 *  single-angle rational shape. */
export function singleAngleExponentialPieces(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression[] | null {
  const info = analyzeSingleAngleTrigRational(ce, integrand, x);
  if (info === null) return null;
  const { w, P, C, roots, yName } = info;
  const y = ce.symbol(yName);
  // Build Q(y) WITHOUT the (y-free) constant C: a symbolic C carrying a
  // parameter in a denominator (e.g. `−4/a`, `i/b`) is a `Power(a,−1)` factor
  // that `expandPolyOverLinear` rejects as non-polynomial. Partial fraction is
  // linear, so factoring C out and multiplying it back into each piece is exact.
  const factors: Expression[] = [];
  for (const { root, exp } of roots.values()) {
    if (exp === 0) continue;
    const lin = ce.function('Add', [y, root.neg()]); // (y − root)
    factors.push(exp === 1 ? lin : lin.pow(exp));
  }
  const Qy =
    factors.length === 0
      ? ce.One
      : factors.length === 1
        ? factors[0]
        : ce.function('Multiply', factors);
  // Linear-factor partial fraction in y (reuses R15's machinery). When it does
  // not split (single piece — a proper `c/(y−r)^s`), integrate the whole thing;
  // that single piece is still a §2.2 shape and, being trig-free after the
  // y = E^{i·w} substitution, cannot re-enter this fallback.
  const pieces = expandRationalOverLinears(ce, Qy, yName) ?? [Qy];
  const Y = ce.E.pow(ce.I.mul(w)); // E^{i·w}
  return pieces.map((pc) => {
    // Collapse each piece's (possibly messy surd) residue coefficient to a clean
    // constant BEFORE the substitution: a symbolic-root residue like
    // `1/(r₁−r₂)` otherwise leaves the denominator an un-collected sum that the
    // §2.2 matcher can't see as `a+b·E^{i·w}`. The piece is a small rational
    // function of y, so this simplify is cheap; a deadline throw propagates to
    // the driver's fallback try/catch. Value-preserving.
    const pcs = pc.simplify();
    return ce.function('Multiply', [P, C, pcs.subs({ [yName]: Y })]);
  });
}

// ---------------------------------------------------------------------------
// R8: poly × single-angle HYPERBOLIC-rational → single-exponential PolyLog
// fallback — the exact REAL-exponential analog of the R17 trig fallback above.
//
// For `∫P(x)·R(hyp(w)) dx` with P a NONTRIVIAL polynomial in x, w = c+d·x LINEAR,
// and R a rational function of hyperbolic heads (Sinh/Cosh/Tanh/Coth/Sech/Csch)
// all sharing the SAME linear argument w, rewrite every hyperbolic factor via the
// single REAL exponential y = E^{w} (`sinh w = (y−1/y)/2`, `cosh w = (y+1/y)/2`,
// …; NO factor of i anywhere — that is the only difference from R17). The
// hyperbolic part becomes a rational function Q(y); its denominator (from
// `a+b·sinh`, `csch`, …) factors into LINEAR factors in y (roots
// `(−a±√(a²+b²))/b` — real surds, cleaner than trig's `√(a²−b²)`). A linear-
// factor partial fraction of Q(y) (reusing `expandRationalOverLinears`) then
// yields pieces `c·y^k/(y−r)^s`, and substituting back y = E^{w} turns each into
// `∫P(x)·E^{k·w}/(a+b·E^{w})^s` — the Chapter-2 §2.2 / Chapter-3 / §8.8 PolyLog
// telescope the bundle already closes.
//
// Unlike trig (which CE deliberately INERTS via `deactivateTrig`), hyperbolics
// stay ACTIVE (`Sinh`, `Cosh`, …), so we walk the integrand as-is via
// `toTimesPower` and match the active capitalized heads (`HYPERBOLIC_HEADS`).
// Declines fast (and fail-closed with the driver's branch-safe numeric D-check)
// on anything but the single-angle rational shape.
// ---------------------------------------------------------------------------

/** For an active hyperbolic head, the pair [N(y), D(y)] with `head(w) = N(y)/D(y)`
 *  at y = E^{w}: `sinh=(y²−1)/(2y)`, `cosh=(y²+1)/(2y)`, `tanh=(y²−1)/(y²+1)`,
 *  `coth=(y²+1)/(y²−1)`, `sech=2y/(y²+1)`, `csch=2y/(y²−1)`. (Numerically
 *  verified — no factor of i, unlike the trig `trigHeadYForm`.) */
export function hyperbolicHeadYForm(
  ce: ComputeEngine,
  head: string,
  y: Expression
): [Expression, Expression] | null {
  const y2 = y.pow(2);
  const two = ce.number(2);
  const yPlus = (k: number): Expression =>
    ce.function('Add', [y2, ce.number(k)]);
  switch (head) {
    case 'Sinh':
      return [yPlus(-1), two.mul(y)];
    case 'Cosh':
      return [yPlus(1), two.mul(y)];
    case 'Tanh':
      return [yPlus(-1), yPlus(1)];
    case 'Coth':
      return [yPlus(1), yPlus(-1)];
    case 'Sech':
      return [two.mul(y), yPlus(1)];
    case 'Csch':
      return [two.mul(y), yPlus(-1)];
  }
  return null;
}

/** The single shared LINEAR hyperbolic argument `w` of every hyperbolic head in
 *  the expression, or null if the heads disagree, some argument is non-linear in
 *  `x`, or no hyperbolic head appears (mixed-angle / nonlinear decline). */
function sharedLinearHyperbolicArg(
  u: Expression,
  x: string
): Expression | null {
  let w: Expression | null = null;
  let ok = true;
  const walk = (e: Expression): void => {
    if (!ok) return;
    if (HYPERBOLIC_HEADS.has(e.operator) && e.ops?.length === 1) {
      const arg = e.ops[0];
      if (polyDegreeX(arg, x) !== 1) {
        ok = false;
        return;
      }
      if (w === null) w = arg;
      else if (!w.isSame(arg)) {
        ok = false;
        return;
      }
    }
    (e.ops ?? []).forEach(walk);
  };
  walk(u);
  return ok ? w : null;
}

/** Split one term of an additive hyperbolic atom (`a + b·hyp(w)`) into either a
 *  hyperbolic-free constant (`head: null`) or `coef · hyp(w)` (bare, power-1).
 *  Returns null on anything else (x-dependent coefficient, a hyperbolic power, a
 *  nested hyperbolic, a wrong argument). */
function splitHyperbolicTerm(
  ce: ComputeEngine,
  t: Expression,
  w: Expression,
  x: string
): { head: string | null; coef: Expression } | null {
  t = toTimesPower(ce, t);
  if (!containsHyperbolic(t)) {
    if (t.has(x)) return null; // x-dependent additive term ⇒ not (a+b·hyp)
    return { head: null, coef: t };
  }
  if (HYPERBOLIC_HEADS.has(t.operator) && t.ops?.length === 1)
    return t.ops[0].isSame(w) ? { head: t.operator, coef: ce.One } : null;
  if (t.operator === 'Multiply' && t.ops) {
    let head: string | null = null;
    const rest: Expression[] = [];
    for (const f of t.ops) {
      if (HYPERBOLIC_HEADS.has(f.operator) && f.ops?.length === 1) {
        if (head !== null) return null; // two hyperbolic factors in one term
        if (!f.ops[0].isSame(w)) return null;
        head = f.operator;
      } else if (containsHyperbolic(f))
        return null; // hyperbolic power / nested hyperbolic
      else if (f.has(x))
        return null; // x-dependent coefficient
      else rest.push(f);
    }
    if (head === null) return null;
    return {
      head,
      coef: rest.length === 0 ? ce.One : ce.function('Multiply', rest),
    };
  }
  return null;
}

/** Rewrite one hyperbolic atom's `base` as the y-rational `num(y)/den(y)` (both
 *  polynomials in y). Handles a bare hyperbolic head `hyp(w)` and an additive
 *  `a + b·hyp(w)` whose hyperbolic terms all share ONE head with argument w.
 *  Returns null for mixed-head sums, wrong argument, or a non-additive/non-
 *  hyperbolic base. */
function hyperbolicAtomNumDen(
  ce: ComputeEngine,
  base: Expression,
  w: Expression,
  y: Expression,
  x: string
): { num: Expression; den: Expression } | null {
  if (HYPERBOLIC_HEADS.has(base.operator) && base.ops?.length === 1) {
    if (!base.ops[0].isSame(w)) return null;
    const nd = hyperbolicHeadYForm(ce, base.operator, y);
    return nd === null ? null : { num: nd[0], den: nd[1] };
  }
  if (base.operator === 'Add' && base.ops) {
    let head: string | null = null;
    let coefSum: Expression = ce.Zero;
    let constSum: Expression = ce.Zero;
    for (const t of base.ops) {
      const info = splitHyperbolicTerm(ce, t, w, x);
      if (info === null) return null;
      if (info.head === null) constSum = constSum.add(info.coef);
      else {
        if (head !== null && head !== info.head) return null; // mixed heads
        head = info.head;
        coefSum = coefSum.add(info.coef);
      }
    }
    if (head === null) return null;
    const nd = hyperbolicHeadYForm(ce, head, y);
    if (nd === null) return null;
    const [N, D] = nd;
    return {
      num: ce.function('Add', [constSum.mul(D), coefSum.mul(N)]),
      den: D,
    };
  }
  return null;
}

/** Analyze `∫P(x)·R(hyp(w))` into the polynomial part P, the exponential variable
 *  name, and the factored y-rational tally `{C, roots}` of R (so that
 *  R(hyp(w)) = C·∏(y−root)^exp at y = E^{w}). Returns null unless the integrand is
 *  a product of a NONTRIVIAL polynomial in x and single-angle hyperbolic factors
 *  with an additive denominator or reciprocal head. This distinguishes
 *  this R8 fallback from the pure rational-in-hyperbolic P=1 family (R30). */
function analyzeSingleAngleHyperbolicRational(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): {
  w: Expression;
  P: Expression;
  C: Expression;
  roots: Map<string, { root: Expression; exp: number }>;
  yName: string;
} | null {
  const u = toTimesPower(ce, integrand);
  if (u.operator !== 'Multiply' || !u.ops) return null;
  const w = sharedLinearHyperbolicArg(u, x);
  if (w === null) return null;
  const y = freshYSymbol(ce, integrand, x);
  const yName = y.symbol!;
  let C: Expression = ce.One;
  const roots = new Map<string, { root: Expression; exp: number }>();
  const addRoot = (r: Expression, e: number): void => {
    const k = r.toString();
    const cur = roots.get(k);
    roots.set(k, { root: r, exp: (cur?.exp ?? 0) + e });
  };
  let hasAddDenom = false;
  const pFactors: Expression[] = [];
  for (const f of u.ops) {
    if (!containsHyperbolic(f)) {
      if (f.has(x)) pFactors.push(f);
      else C = C.mul(f);
      continue;
    }
    let base = f;
    let p = 1;
    if (f.operator === 'Power' && f.ops) {
      const pn = f.ops[1];
      if (!(isNumber(pn) && pn.isInteger === true)) return null;
      const pv = realNum(pn);
      if (pv === null) return null;
      base = f.ops[0];
      p = pv;
    }
    if (
      base.operator === 'Add' &&
      (p < 0 || containsReciprocalHyperbolic(base))
    )
      hasAddDenom = true;
    const nd = hyperbolicAtomNumDen(ce, base, w, y, x);
    if (nd === null) return null;
    const fn = factorLinearsY(ce, nd.num, yName);
    const fd = factorLinearsY(ce, nd.den, yName);
    if (fn === null || fd === null) return null;
    C = C.mul(fn.lead.div(fd.lead).pow(p));
    for (const r of fn.roots) addRoot(r, p);
    for (const r of fd.roots) addRoot(r, -p);
  }
  // Csch² gives repeated roots ±1 and Tanh gives complex roots ±i.
  // Keep a reciprocal even if its poles cancel, as in Sinh/Tanh.
  // Bound the extra cases before partial fractions differentiate a high power.
  if (hasAddDenom) {
    if (![...roots.values()].some(({ root, exp }) => exp < 0 && !zeroQ(root)))
      return null;
  } else {
    if (!containsReciprocalHyperbolic(u)) return null;
    if ([...roots.values()].some(({ exp }) => Math.abs(exp) > 2)) return null;
  }
  const P =
    pFactors.length === 0
      ? ce.One
      : pFactors.length === 1
        ? pFactors[0]
        : ce.function('Multiply', pFactors);
  const degree = polyDegreeX(P, x);
  if (degree < 1 || (!hasAddDenom && degree > 3)) return null;
  if (polyCoeffsX(P, x) === null) return null;
  return { w, P, C, roots, yName };
}

/** The hyperbolic heads whose `y = E^w` form has a NONZERO-root denominator
 *  (`y²±1`), so an additive block containing one denominates even at positive
 *  power. Sinh/Cosh have only a monomial `2y` denominator and are excluded. */
const RECIPROCAL_HYPERBOLIC_HEADS = new Set(['Tanh', 'Coth', 'Sech', 'Csch']);

function containsReciprocalHyperbolic(u: Expression): boolean {
  if (RECIPROCAL_HYPERBOLIC_HEADS.has(u.operator)) return true;
  return (u.ops ?? []).some(containsReciprocalHyperbolic);
}

/** A reciprocal hyperbolic head or a sum in the denominator can
 * yield poles away from zero after the exponential substitution. */
export function hasSingleAngleHyperbolicRationalCandidate(
  e: Expression
): boolean {
  if (RECIPROCAL_HYPERBOLIC_HEADS.has(e.operator)) return true;
  if (e.operator === 'Power' && e.ops && e.ops.length === 2) {
    const [base, exp] = e.ops;
    if (
      base.operator === 'Add' &&
      isNumber(exp) &&
      typeof exp.re === 'number' &&
      exp.re < 0 &&
      containsHyperbolic(base)
    )
      return true;
  }
  // Also match the raw (un-normalized) `Divide(_, Add-with-hyperbolic)` form: the
  // driver normalizes to `Power(Add,−1)` before calling this, but a caller may
  // pass a parsed integrand directly.
  if (e.operator === 'Divide' && e.ops && e.ops.length === 2) {
    const den = e.ops[1];
    if (den.operator === 'Add' && containsHyperbolic(den)) return true;
  }
  return (e.ops ?? []).some(hasSingleAngleHyperbolicRationalCandidate);
}

/** R8 support: expand `∫P(x)·R(hyp(w))` into the list of x-integrand pieces
 *  `P(x)·(c·y^k/(y−r)^s)[y → E^{w}]` — each a Chapter-2 §2.2 / §8.8 shape the
 *  bundled rules close. Rewrites R to the y-rational tally, builds Q(y), partial-
 *  fractions it over its linear y-factors (reusing `expandRationalOverLinears`),
 *  and substitutes y = E^{w}. Returns null when the integrand is not in the
 *  single-angle rational shape. */
export function singleAngleHyperbolicExponentialPieces(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression[] | null {
  const info = analyzeSingleAngleHyperbolicRational(ce, integrand, x);
  if (info === null) return null;
  const { w, P, C, roots, yName } = info;
  const y = ce.symbol(yName);
  // Build Q(y) WITHOUT the (y-free) constant C: a symbolic C carrying a
  // parameter in a denominator (e.g. `−4/a`, `1/b`) is a `Power(a,−1)` factor
  // that `expandPolyOverLinear` rejects as non-polynomial. Partial fraction is
  // linear, so factoring C out and multiplying it back into each piece is exact.
  const factors: Expression[] = [];
  for (const { root, exp } of roots.values()) {
    if (exp === 0) continue;
    const lin = ce.function('Add', [y, root.neg()]); // (y − root)
    factors.push(exp === 1 ? lin : lin.pow(exp));
  }
  const Qy =
    factors.length === 0
      ? ce.One
      : factors.length === 1
        ? factors[0]
        : ce.function('Multiply', factors);
  // Linear-factor partial fraction in y (reuses R15's machinery). When it does
  // not split (single piece — a proper `c/(y−r)^s`), integrate the whole thing;
  // that single piece is still a §2.2 shape and, being hyperbolic-free after the
  // y = E^{w} substitution, cannot re-enter this fallback.
  const pieces = expandRationalOverLinears(ce, Qy, yName) ?? [Qy];
  const Y = ce.E.pow(w); // E^{w}
  return pieces.map((pc) => {
    // Collapse each piece's (possibly messy surd) residue coefficient to a clean
    // constant BEFORE the substitution: a symbolic-root residue like
    // `1/(r₁−r₂)` otherwise leaves the denominator an un-collected sum that the
    // §2.2 matcher can't see as `a+b·E^{w}`. The piece is a small rational
    // function of y, so this simplify is cheap; a deadline throw propagates to
    // the driver's fallback try/catch. Value-preserving.
    const pcs = pc.simplify();
    return ce.function('Multiply', [P, C, pcs.subs({ [yName]: Y })]);
  });
}

/** A single sin/cos power factor `sin/cos[arg]` or `(sin/cos[arg])^k` (k a
 *  positive integer): its head, argument, and integer degree, else null. */
function trigPowerFactor(
  f: Expression
): { head: 'sin' | 'cos'; arg: Expression; power: number } | null {
  if ((f.operator === 'sin' || f.operator === 'cos') && f.ops?.length === 1)
    return { head: f.operator, arg: f.ops[0], power: 1 };
  if (f.operator === 'Power' && f.ops && f.ops.length === 2) {
    const [b, e] = f.ops;
    if (
      (b.operator === 'sin' || b.operator === 'cos') &&
      b.ops?.length === 1 &&
      isNumber(e) &&
      e.isInteger === true &&
      typeof e.re === 'number' &&
      e.re >= 1
    )
      return { head: b.operator, arg: b.ops[0], power: e.re };
  }
  return null;
}

/** R27 support: `∫ P(x)·Sin[u]^m·Cos[u]^k dx` (u linear in x, P a trig-free
 *  factor) — expand the SAME-ANGLE circular trig product to a real multiple-
 *  angle sum (`circularTrigReduce` — `sin²u·cos u → ¼cos u − ¼cos 3u`, etc.)
 *  and distribute P, returning the list of `P·c_j·sin/cos(j·u)` (and pure
 *  `P·const`) pieces. Each emitted piece is a single-trig (or trig-free)
 *  integrand the R15 Si/Ci fallback (`∫sin/cos(linear)/x → Si/Ci`) and the
 *  poly×sin by-parts rules (`∫xᵏ·sin/cos(linear)`) close.
 *
 *  This is the `Subst` inner integral of the inverse-sine reciprocal family
 *  (Rubi 5.1.2 #11 / 5.1.4 #45): `∫xᵐ·(a+b·ArcSin[c·x])ⁿ` and its
 *  `(1−c²x²)^p` variant reduce to `∫xⁿ·sinᵐ[u]·cos^{2p+1}[u]` (n = the arcsin
 *  power, typically −1 after the reciprocal by-parts), a product of trig
 *  POWERS that R15's single-sin/cos gate and R16's csc²/sec² gate both
 *  decline.
 *
 *  Returns null unless the (deactivated, normal-form) integrand is a product
 *  whose trig factors are all sin/cos powers of one common LINEAR argument
 *  with total degree ≥ 2 (a genuine product/power — the single-trig degree-1
 *  shape is R15's domain and is declined here), and whose remaining factors
 *  are trig-free. The caller routes each piece back through the driver and
 *  fail-closes on a piece that does not integrate or a failing numeric
 *  D-check. */
export function polyTrigProductPieces(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression[] | null {
  const inert = toTimesPower(ce, deactivateTrig(ce, integrand, x));
  if (inert.operator !== 'Multiply' || !inert.ops) return null;
  let arg: Expression | null = null;
  let degree = 0;
  const trigParts: { head: 'sin' | 'cos'; power: number }[] = [];
  const rest: Expression[] = [];
  for (const f of inert.ops) {
    const t = trigPowerFactor(f);
    if (t === null) {
      rest.push(f);
      continue;
    }
    if (arg === null) arg = t.arg;
    else if (!arg.isSame(t.arg)) return null; // mixed trig angles
    degree += t.power;
    trigParts.push({ head: t.head, power: t.power });
  }
  // No trig, or only a single sin/cos^1 (R15's domain): decline.
  if (arg === null || degree < 2) return null;
  // The common trig argument must be linear in x (so the reduced multiple-
  // angle pieces are `sin/cos(linear)`, which R15 / by-parts close).
  if (polyDegreeX(arg, x) !== 1) return null;
  // Every non-trig factor must itself be trig-free (the `P` coefficient).
  if (rest.some((f) => containsInertTrig(f))) return null;
  const P =
    rest.length === 0
      ? ce.One
      : rest.length === 1
        ? rest[0]
        : ce.function('Multiply', rest);
  // Rebuild the trig product with ACTIVE heads (circularTrigReduce recognizes —
  // and emits — active Sin/Cos; the partition above ran on the deactivated
  // form). The reduced multiple-angle sum comes back active and is re-
  // deactivated as each routed piece re-enters intRec.
  const factors = trigParts.map(({ head, power }) => {
    const t = ce.function(head === 'sin' ? 'Sin' : 'Cos', [arg!]);
    return power === 1 ? t : t.pow(power);
  });
  const prod =
    factors.length === 1 ? factors[0] : ce.function('Multiply', factors);
  // `simplify` COLLECTS the like multiple-angle terms circularTrigReduce leaves
  // uncombined (`sin³·cos⁶` folds to ~130 raw atoms sharing a handful of
  // distinct angles); collecting them keeps the routed-piece count — and the
  // assembled result — small. A deadline throw propagates to the driver's
  // fallback try/catch.
  const reduced = circularTrigReduce(ce, prod).simplify();
  // circularTrigReduce accumulates each multiple-angle argument by repeated
  // add/sub, leaving it an uncollected sum (`x·b⁻¹ + 6·x·b⁻¹`) that the R15
  // Si/Ci matcher cannot bind. Rewrite every Sin/Cos argument into its
  // collected linear `c₀ + c₁·x` form so each routed piece is a clean
  // `∫P·sin/cos(linear)`.
  const linearized = linearizeTrigArgs(ce, reduced, x);
  const terms =
    linearized.operator === 'Add' && linearized.ops
      ? linearized.ops
      : [linearized];
  return terms.map((t) => ce.function('Multiply', [P, t]));
}

/** Rewrite every `Sin/Cos[arg]` node in `e` with its collected linear form
 *  `c₀ + c₁·x` (via `polyCoeffsX`), so a same-angle-reduced multiple-angle
 *  argument that circularTrigReduce left as an uncollected sum becomes a clean
 *  `c+d·x` the R15 Si/Ci fallback can bind. Non-linear (degree > 1) or
 *  non-polynomial arguments are left untouched. */
function linearizeTrigArgs(
  ce: ComputeEngine,
  e: Expression,
  x: string
): Expression {
  if ((e.operator === 'Sin' || e.operator === 'Cos') && e.ops?.length === 1) {
    const c = polyCoeffsX(e.ops[0], x);
    if (c !== null && c.length <= 2) {
      const c0 = c[0] ?? ce.Zero;
      const c1 = c[1] ?? ce.Zero;
      return ce.function(e.operator, [c0.add(c1.mul(ce.symbol(x)))]);
    }
    return e;
  }
  if (!e.ops) return e;
  return ce.function(
    e.operator,
    e.ops.map((o) => linearizeTrigArgs(ce, o, x))
  );
}

/** True iff `f` (a normal-form factor) is a single binomial-radical factor
 *  `(a + b·xⁿ)^p` with `a`, `b` x-free (both nonzero), `n ≥ 2` integer, and
 *  `p` a NON-INTEGER rational (half-integer, positive or negative). This is the
 *  radical whose mixed-parity polynomial-numerator companions Rubi rule 2424
 *  (bundled 1.1.3.7 #37 / 1.1.3.8 #17) regroups by residue classes mod n/2 —
 *  a regrouping CE's compiled-rule layer cannot perform, so the whole integrand
 *  strands. The bundled `(a+b·xⁿ)^p` rules DO close each individual
 *  `xʲ·(a+b·xⁿ)^p` monomial piece; R28a exploits that via linearity. */
function isRadicalBinomialFactor(
  ce: ComputeEngine,
  f: Expression,
  x: string
): boolean {
  if (f.operator !== 'Power' || !f.ops || f.ops.length !== 2) return false;
  const [base, expo] = f.ops;
  if (!isNumber(expo) || expo.isInteger === true || expo.isRational !== true)
    return false;
  if (base.operator !== 'Add') return false;
  const n = polyDegreeX(base, x);
  if (n < 2) return false;
  const coeffs = polyCoeffsX(base, x);
  if (coeffs === null || coeffs.length !== n + 1) return false;
  // Genuine binomial: nonzero only at the constant term and the xⁿ term.
  for (let i = 0; i < coeffs.length; i++)
    if (!zeroQ(coeffs[i]) && i !== 0 && i !== n) return false;
  return !zeroQ(coeffs[0]) && !zeroQ(coeffs[n]);
}

/** Recursive Laurent-monomial decomposition: `u = Σ cⱼ·xʲ` with x-free `cⱼ`
 *  and integer `j` (possibly NEGATIVE, so `x^(-k)` sub-factors are admitted).
 *  Unlike `polyCoeffsX` (ordinary polynomials only), this admits negative
 *  x-powers anywhere in the tree — needed because the bundled binomial
 *  reduction rules leave the numerator as a genuine Laurent polynomial (an
 *  `Add` with `poly·x^(-1)` terms, etc.) before this fallback re-splits it.
 *  Returns null when `u` is not a Laurent polynomial in x (e.g. a fractional
 *  power of x, or a negative power of a non-monomial base). Convolution is
 *  size-capped to bound the cost. */
function laurentMonomialsX(
  ce: ComputeEngine,
  u: Expression,
  x: string
): [Expression, number][] | null {
  if (!u.has(x)) return [[u, 0]];
  if (u.symbol === x) return [[ce.One, 1]];
  const ops = u.ops;
  if (!ops) return null;
  switch (u.operator) {
    case 'Add': {
      const out: [Expression, number][] = [];
      for (const t of ops) {
        const m = laurentMonomialsX(ce, t, x);
        if (m === null) return null;
        out.push(...m);
      }
      return out;
    }
    case 'Negate': {
      const m = laurentMonomialsX(ce, ops[0], x);
      return m === null ? null : m.map(([c, d]) => [c.neg(), d]);
    }
    case 'Subtract': {
      const m0 = laurentMonomialsX(ce, ops[0], x);
      const m1 = laurentMonomialsX(ce, ops[1], x);
      if (m0 === null || m1 === null) return null;
      return [
        ...m0,
        ...m1.map(([c, d]) => [c.neg(), d] as [Expression, number]),
      ];
    }
    case 'Multiply': {
      let acc: [Expression, number][] = [[ce.One, 0]];
      for (const f of ops) {
        const m = laurentMonomialsX(ce, f, x);
        if (m === null) return null;
        const next: [Expression, number][] = [];
        for (const [c1, d1] of acc)
          for (const [c2, d2] of m)
            next.push([ce.function('Multiply', [c1, c2]), d1 + d2]);
        if (next.length > 256) return null;
        acc = next;
      }
      return acc;
    }
    case 'Divide': {
      const num = laurentMonomialsX(ce, ops[0], x);
      if (num === null) return null;
      const den = ops[1];
      if (!den.has(x)) return num.map(([c, d]) => [c.div(den), d]);
      const dm = laurentMonomialsX(ce, den, x);
      // Only a single-monomial denominator (c·xᵏ) keeps the quotient Laurent.
      if (dm === null || dm.length !== 1) return null;
      const [dc, dd] = dm[0];
      return num.map(([c, d]) => [c.div(dc), d - dd]);
    }
    case 'Power': {
      const [b, e] = ops;
      const k = realNum(e);
      if (k === null || !Number.isInteger(k)) return null;
      if (b.symbol === x) return [[ce.One, k]];
      const mb = laurentMonomialsX(ce, b, x);
      if (mb === null) return null;
      if (k >= 0) {
        let acc: [Expression, number][] = [[ce.One, 0]];
        for (let i = 0; i < k; i++) {
          const next: [Expression, number][] = [];
          for (const [c1, d1] of acc)
            for (const [c2, d2] of mb)
              next.push([ce.function('Multiply', [c1, c2]), d1 + d2]);
          if (next.length > 256) return null;
          acc = next;
        }
        return acc;
      }
      // Negative power: only a single-monomial base (c·xᵈ) stays Laurent.
      if (mb.length !== 1) return null;
      const [c, d] = mb[0];
      return [[ce.function('Power', [c, ce.number(k)]), d * k]];
    }
  }
  return null;
}

/** R28a support: `∫ P(x)·x^m·(a+b·xⁿ)^p dx` — the mixed-parity
 *  polynomial-numerator linearity split. Splits the numerator `P(x)·x^m` into
 *  Laurent monomials and returns the list of `cⱼ·xʲ·(a+b·xⁿ)^p` pieces, each of
 *  which the bundled binomial rules integrate on its own (Rubi rule 2424's RHS
 *  regroups the numerator by residue classes mod n/2 using non-functional
 *  `Sum`/`Coeff`/`Expon` operators, so the combined integrand never fires in
 *  CE — but linearity over the monomials is exact and each monomial piece
 *  closes).
 *
 *  Returns null unless the (normal-form) integrand is a product with EXACTLY
 *  one binomial-radical factor `(a+b·xⁿ)^p` (p non-integer, n ≥ 2), whose other
 *  factors form a Laurent polynomial in x with ≥ 2 distinct monomials (the
 *  mixed-parity gate — a single monomial is a bare `xʲ·radical` the bundled
 *  rules already handle, and admitting it would let an emitted piece re-enter
 *  this fallback). The caller routes each piece through the driver and
 *  fail-closes on any piece that does not integrate or a failing numeric
 *  D-check; each piece has a single-monomial numerator, so it cannot re-match
 *  this gate. */
export function mixedParityRadicalPieces(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression[] | null {
  const nf = toTimesPower(ce, integrand);
  if (nf.operator !== 'Multiply' || !nf.ops) return null;
  let radical: Expression | null = null;
  const rest: Expression[] = [];
  for (const f of nf.ops) {
    if (radical === null && isRadicalBinomialFactor(ce, f, x)) radical = f;
    else rest.push(f);
  }
  if (radical === null) return null;
  // Exactly one binomial-radical factor.
  if (rest.some((f) => isRadicalBinomialFactor(ce, f, x))) return null;
  // Distribute the numerator (product of the non-radical factors) into Laurent
  // monomials.
  const numerator =
    rest.length === 0
      ? ce.One
      : rest.length === 1
        ? rest[0]
        : ce._fn('Multiply', rest);
  const acc = laurentMonomialsX(ce, numerator, x);
  if (acc === null) return null;
  // Collect like degrees.
  const byDeg = new Map<number, Expression>();
  for (const [c, d] of acc) {
    const prev = byDeg.get(d);
    byDeg.set(d, prev ? ce.function('Add', [prev, c]) : c);
  }
  const monos = [...byDeg.entries()].filter(([, c]) => !zeroQ(c));
  // Mixed-parity gate: at least two distinct monomials. A single monomial is a
  // bare `xʲ·radical` the bundled rules already tried (this fallback is late);
  // requiring ≥ 2 also prevents an emitted piece from re-entering here.
  if (monos.length < 2) return null;
  return monos.map(([d, c]) => {
    const factors: Expression[] = [];
    if (!c.isSame(1)) factors.push(c);
    if (d === 1) factors.push(ce.symbol(x));
    else if (d !== 0)
      factors.push(ce._fn('Power', [ce.symbol(x), ce.number(d)]));
    factors.push(radical!);
    return factors.length === 1 ? factors[0] : ce._fn('Multiply', factors);
  });
}

/** Fast O(nodes) syntactic pre-filter for the R28a mixed-parity linearity
 *  split: does the (normal-form) integrand look like `Add-numerator ×
 *  binomial-radical`? Requires a `Multiply` with (a) a `Power` factor whose
 *  base is an `Add` and whose exponent is a non-integer number (the radical)
 *  and (b) an `Add` factor (the polynomial numerator). Purely structural (no
 *  allocation / factoring) so the fallback stays a near-zero-cost no-op off its
 *  shape. */
export function hasMixedParityRadicalCandidate(e: Expression): boolean {
  if (e.operator !== 'Multiply' || !e.ops) return false;
  let hasRadical = false;
  let hasAdd = false;
  for (const f of e.ops) {
    if (
      f.operator === 'Power' &&
      f.ops &&
      f.ops.length === 2 &&
      f.ops[0].operator === 'Add' &&
      isNumber(f.ops[1]) &&
      f.ops[1].isInteger !== true
    )
      hasRadical = true;
    if (f.operator === 'Add') hasAdd = true;
  }
  return hasRadical && hasAdd;
}

// ---------------------------------------------------------------------------
// R29 — algebraic-in-hyperbolic substitution plumbing
//
// A ch6 integrand that is ALGEBRAIC (half-integer power) in a single hyperbolic
// family with a common LINEAR argument `v = c+d·x` — `(a+b·Sinh[v]²)^(p/2)`,
// `√(a+b·Tanh[v])`, `Csch[v]/(a+b·Sinh[v]²)^(3/2)`, half-integer hyperbolic
// powers — is NOT a rational function of `e^v`, so the exp-substitution
// fallback (`functionOfExponentialFallback`) declines it (its `intRec` on the
// substituted radical-of-exponential never closes) and it strands as an inert
// `Integrate`. Under the substitution `u = Sinh[v]` (du = d·Cosh[v] dx,
// Cosh = √(1+u²)), `u = Cosh[v]`, or `u = Tanh[v]` (du = d·Sech[v]² dx,
// Sech² = 1−u²) the integrand becomes `∫R(u, √(a+b·u²)) du`, whose terminals
// the bundled 1.1.2 quadratic-radical rules close in ELEMENTARY artanh-of-
// radical form (probes confirm; the R28 diagnosis established these are NOT
// elliptic — only ~2 ch6 rows, #463/#500, genuinely need elliptic kernels).
// Viable only since R28b: the resulting `artanh(>1)`/complex-branch forms now
// numericize, so they D-verify.

/** Fast O(nodes) syntactic pre-filter for the R29 algebraic-in-hyperbolic
 *  substitution fallback: does the integrand contain a hyperbolic head AND a
 *  fractional (non-integer rational) power whose base contains a hyperbolic
 *  head? That is the algebraic-in-hyperbolic signature — `(a+b·Sinh²)^(p/2)`,
 *  `√(a+b·Tanh)`, `(a·Sinh⁴)^(3/2)`, `(Sinh·Tanh)^(1/2)`, `(Sech²)^(1/2)`.
 *  Purely structural (no allocation), so the fallback stays a near-zero-cost
 *  no-op off its shape. */
export function hasAlgebraicHyperbolicCandidate(e: Expression): boolean {
  return containsHyperbolic(e) && fracPowerOfHyperbolic(e);
}
function fracPowerOfHyperbolic(e: Expression): boolean {
  // `Sqrt(hyp)` (the raw canonical form) and `Power(hyp, p)` with p a
  // non-integer rational (the Times/Power normal form the driver passes) both
  // count — the pre-filter runs before AND after `toTimesPower` folds Sqrt→Power.
  if (e.operator === 'Sqrt' && e.ops && containsHyperbolic(e.ops[0]))
    return true;
  if (
    e.operator === 'Power' &&
    e.ops &&
    e.ops.length === 2 &&
    isNumber(e.ops[1]) &&
    e.ops[1].isInteger !== true &&
    e.ops[1].isRational === true &&
    containsHyperbolic(e.ops[0])
  )
    return true;
  return (e.ops ?? []).some(fracPowerOfHyperbolic);
}

/** The common argument of every x-containing hyperbolic head in `e`, or null if
 *  there is none or they disagree (a mixed-angle integrand R29 cannot handle
 *  with one substitution). */
function commonHyperbolicArg(e: Expression, x: string): Expression | null {
  let arg: Expression | null = null;
  let ok = true;
  const walk = (u: Expression): void => {
    if (!ok) return;
    if (HYPERBOLIC_HEADS.has(u.operator) && u.ops?.length === 1) {
      const a = u.ops[0];
      if (a.has(x)) {
        if (arg === null) arg = a;
        else if (!arg.isSame(a)) ok = false;
      }
    }
    (u.ops ?? []).forEach(walk);
  };
  walk(e);
  return ok ? arg : null;
}

/** True iff every occurrence of `x` in `e` sits inside a hyperbolic head's
 *  argument — the pure-algebraic-in-hyperbolic gate. A bare `x` factor (a
 *  `(e+f·x)` polynomial coefficient, an `x^k` — the poly×hyperbolic /
 *  nonlinear-argument families) makes the `u = hyp(v)` change of variable
 *  invalid (the leftover `x` would silently become the new variable). */
function onlyXInHyperbolic(e: Expression, x: string): boolean {
  if (!e.has(x)) return true;
  if (HYPERBOLIC_HEADS.has(e.operator)) return true; // arg may carry x
  if (e.symbol === x) return false;
  if (!e.ops) return false;
  return e.ops.every((o) => onlyXInHyperbolic(o, x));
}

/** Build the R29 substituted integrand `g(u)` for `u = kind(v)` (kind ∈
 *  {Sinh,Cosh,Tanh}), reusing `x` as the new variable `u`: replace every
 *  hyperbolic head of the common argument `v` by its `u`-expression (Cosh =
 *  √(1+u²) for u=Sinh, etc.) and divide by the Jacobian `du/dx`. Returns null
 *  if any hyperbolic head survives (a residual different-angle head) or the
 *  build throws. Branch handling: `u=Sinh` and `u=Tanh` are branch-EXACT on the
 *  real axis (Cosh = +√(1+u²) ≥ 1; Sech = +√(1−u²) > 0), so the identities hold
 *  for all real v; `u=Cosh` uses Sinh = √(u²−1), which drops the sign for v<0,
 *  but a surviving `√(u²−1)` (odd net Sinh power) leaves a second radical the
 *  algebraic rules cannot close AND fails the caller's mixed-sign D-check, so it
 *  is rejected there. */
function substituteHyperbolic(
  ce: ComputeEngine,
  e: Expression,
  x: string,
  v: Expression,
  kind: 'Sinh' | 'Cosh' | 'Tanh',
  d: Expression
): Expression | null {
  const X = ce.symbol(x);
  const one = ce.One;
  let jac: Expression;
  let map: Record<string, Expression>;
  if (kind === 'Sinh') {
    const R = ce.function('Sqrt', [X.pow(2).add(one)]); // Cosh = √(1+u²)
    map = {
      Sinh: X,
      Cosh: R,
      Tanh: X.div(R),
      Coth: R.div(X),
      Sech: one.div(R),
      Csch: one.div(X),
    };
    jac = d.mul(R);
  } else if (kind === 'Cosh') {
    const R = ce.function('Sqrt', [X.pow(2).sub(one)]); // Sinh = √(u²−1)
    map = {
      Cosh: X,
      Sinh: R,
      Tanh: R.div(X),
      Coth: X.div(R),
      Sech: one.div(X),
      Csch: one.div(R),
    };
    jac = d.mul(R);
  } else {
    const R = ce.function('Sqrt', [one.sub(X.pow(2))]); // Sech = √(1−u²)
    map = {
      Tanh: X,
      Coth: one.div(X),
      Sinh: X.div(R),
      Cosh: one.div(R),
      Sech: R,
      Csch: R.div(X),
    };
    jac = d.mul(one.sub(X.pow(2)));
  }
  const walk = (u: Expression): Expression => {
    if (!u.has(x)) return u;
    if (
      HYPERBOLIC_HEADS.has(u.operator) &&
      u.ops?.length === 1 &&
      u.ops[0].isSame(v)
    )
      return map[u.operator];
    if (u.symbol === x || !u.ops) return u;
    return ce.function(u.operator, u.ops.map(walk));
  };
  try {
    const g = recanonicalize(ce, walk(e).div(jac));
    if (containsHyperbolic(g)) return null;
    return g;
  } catch {
    return null;
  }
}

/** R29 support: `∫ R(hyp(v)) dx` for an integrand algebraic in a single
 *  hyperbolic family with a common LINEAR argument `v = c+d·x`. Returns the list
 *  of `{ g, back }` candidate substitutions `u = Sinh[v]` / `Cosh[v]` /
 *  `Tanh[v]`, where `g` is the (pure algebraic, in the reused variable `x`)
 *  integrand `f(x)·dx/du` and `back` is the expression to substitute for `x` in
 *  the antiderivative (`Sinh[v]` etc.). Empty unless the integrand's ONLY
 *  x-dependence is through hyperbolic heads of one common linear argument. The
 *  caller routes each `g` through the driver and fail-closes on a non-closing
 *  piece or a failing branch-safe (mixed-sign) numeric D-check, so a
 *  branch-wrong `u=Cosh` result and a double-radical (elliptic) shape are both
 *  rejected.
 *
 *  `signArg` is `v` on the `u = Cosh[v]` candidate when every hyperbolic head
 *  of the integrand is `Cosh` or `Sech`. That integrand is even in `v`, and
 *  `g` divides it by `√(u²−1) = |Sinh[v]|`, so the antiderivative `G` in `u`
 *  gives `G(Cosh[v])`, which is even in `v` and the negative of an
 *  antiderivative where `v < 0`. The caller returns
 *  `Sign[v]·(G(Cosh[v]) − G(1))` instead, which is continuous at `v = 0`. */
export function algebraicHyperbolicSubstitutions(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): { g: Expression; back: Expression; signArg?: Expression }[] {
  const v = commonHyperbolicArg(integrand, x);
  if (v === null || polyDegreeX(v, x) !== 1) return [];
  if (!onlyXInHyperbolic(integrand, x)) return [];
  const coeffs = polyCoeffsX(v, x);
  if (coeffs === null || coeffs.length < 2 || zeroQ(coeffs[1])) return [];
  const d = coeffs[1];
  const out: { g: Expression; back: Expression; signArg?: Expression }[] = [];
  for (const kind of ['Sinh', 'Cosh', 'Tanh'] as const) {
    const g = substituteHyperbolic(ce, integrand, x, v, kind, d);
    if (g === null) continue;
    const back = ce.function(kind, [v]);
    if (kind === 'Cosh' && onlyEvenHyperbolicHeads(integrand))
      out.push({ g, back, signArg: v });
    else out.push({ g, back });
  }
  return out;
}

/** Every hyperbolic head in `e` is `Cosh` or `Sech`, the heads that are even
 *  in their argument. */
function onlyEvenHyperbolicHeads(e: Expression): boolean {
  if (HYPERBOLIC_HEADS.has(e.operator))
    return e.operator === 'Cosh' || e.operator === 'Sech';
  return (e.ops ?? []).every(onlyEvenHyperbolicHeads);
}

// ---------------------------------------------------------------------------
// R30 — rational-in-hyperbolic via cyclotomic-factored exp substitution
//
// A ch6 integrand that is a RATIONAL function (integer powers) of hyperbolics of
// a common LINEAR argument `v = c+d·x` becomes a rational function of `t = e^v`
// under the substitution. `functionOfExponentialFallback`'s R26B retry flattens
// it to `N/D` via `rationalNormalFormX`, but for a hyperbolic power ≥ 2 the
// denominator `D` is a HIGH-degree polynomial (e.g. `(a+b·tanh²)³·csch²` lands a
// degree-13 D) that the bundled 1.2.x rational rules cannot factor over the free
// parameters, so it strands. Diagnosis (probe-confirmed): D ALWAYS factors as
//   x^m · (x²+1)^p · (x²−1)^q · S(x)
// with the cyclotomic factors NUMERIC (they come from the `sinh/cosh = (t∓1/t)/2`
// substitution) and S a LOW-degree residual carrying the `(a+b·hyp)` parameters.
// The bundled partial-fraction rules DO close the FACTORED form (they cannot the
// expanded one), so the fix is to keep the cyclotomic factors factored rather
// than let `rationalNormalFormX` expand D into one polynomial. Fail-closed at the
// caller with a branch-safe (mixed-sign, multi-parameter-seed) D-check, since the
// residual quadratic's `√(β²−4αγ)` arctan/artanh form is branch-hazardous.

/** Exact division of a symbolic polynomial (coefficient array `nc`, index =
 *  power of x) by a NUMERIC divisor (`dc`, e.g. `[1,0,1]` for x²+1). Returns the
 *  quotient coefficient array, or null when the division is not exact. The
 *  divisor's numeric leading coefficient makes every quotient coefficient
 *  well-defined even though the dividend carries free parameters; exactness is
 *  checked by expanding each remainder coefficient to 0. */
function divIfExactNumeric(
  ce: ComputeEngine,
  nc: Expression[],
  dc: number[]
): Expression[] | null {
  const dn = dc.length - 1;
  const nn = nc.length - 1;
  if (nn < dn) return null;
  const lead = dc[dn];
  const r = [...nc];
  const q: Expression[] = new Array(nn - dn + 1).fill(ce.Zero);
  for (let i = nn; i >= dn; i--) {
    const c = r[i].div(lead);
    q[i - dn] = c;
    for (let j = 0; j <= dn; j++)
      r[i - dn + j] = r[i - dn + j].sub(c.mul(ce.number(dc[j])));
  }
  for (let i = 0; i < dn; i++) if (!zeroCoeffQ(r[i])) return null;
  return q;
}

/** A polynomial coefficient is (symbolically) zero: structural, else zero after
 *  expansion (the residuals from `divIfExactNumeric`'s subtraction are small
 *  parameter expressions that `expand` collapses). */
function zeroCoeffQ(c: Expression): boolean {
  if (c.isSame(0)) return true;
  try {
    return expand(c).isSame(0);
  } catch {
    return false;
  }
}

/** Rebuild a polynomial in x from a coefficient array (index = power). */
function coeffsToPolyX(
  ce: ComputeEngine,
  c: Expression[],
  x: string
): Expression {
  const X = ce.symbol(x);
  const terms: Expression[] = [];
  c.forEach((co, k) => {
    if (zeroCoeffQ(co)) return;
    terms.push(
      k === 0
        ? co
        : ce._fn('Multiply', [
            co,
            k === 1 ? X : ce._fn('Power', [X, ce.number(k)]),
          ])
    );
  });
  if (terms.length === 0) return ce.Zero;
  return terms.length === 1 ? terms[0] : ce._fn('Add', terms);
}

/** Fast O(nodes) syntactic pre-filter for the R30 fallback: a hyperbolic head
 *  occurs and NO fractional (non-integer rational) power occurs anywhere — a
 *  RATIONAL (integer-power) hyperbolic. Fractional powers are R29's algebraic
 *  domain (and `rationalNormalFormX` rejects them), so excluding them keeps R30
 *  a near-zero-cost no-op off its shape. Purely structural. */
export function hasHyperbolicRationalCandidate(e: Expression): boolean {
  return containsHyperbolic(e) && !anyFractionalPowerQ(e);
}
function anyFractionalPowerQ(e: Expression): boolean {
  if (e.operator === 'Sqrt') return true;
  if (
    e.operator === 'Power' &&
    e.ops &&
    e.ops.length === 2 &&
    isNumber(e.ops[1]) &&
    e.ops[1].isInteger !== true &&
    e.ops[1].isRational === true
  )
    return true;
  return (e.ops ?? []).some(anyFractionalPowerQ);
}

/** R30: `∫R(hyp(v)) dx`, R a rational (integer-power) function of hyperbolics of
 *  a common LINEAR argument `v`. Returns `{ form, ratio, v }` where `form` is the
 *  substituted rational in the reused variable x (≡ `t = e^v`) with its
 *  denominator kept FACTORED as `x^m·(x²+1)^p·(x²−1)^q·S(x)` (bundled rules close
 *  the factored — not the expanded — form), `ratio = v/v′` (x-free) and `v =
 *  e^(linear)`. Null off-shape (not a function of one exponential, x-dependent
 *  Jacobian, non-rational normal form, or a denominator that does not reduce).
 *  The caller integrates `form`, back-substitutes `x → v`, and fail-closes on a
 *  branch-safe D-check. */
export function hyperbolicRationalFactoredForm(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): { form: Expression; ratio: Expression; v: Expression } | null {
  const sub = functionOfExponentialSubstitution(integrand, x);
  if (sub === null) return null;
  const { v, g } = sub;
  const dv = ce.function('D', [v, ce.symbol(x)]).evaluate();
  if (dv.isSame(0)) return null;
  const ratio = v.div(dv);
  if (ratio.has(x)) return null;
  const nf = rationalNormalFormX(g.div(ce.symbol(x)), x, true);
  if (nf === null || nf.operator !== 'Divide' || !nf.ops) return null;
  const nc = polyCoeffsX(expand(nf.ops[0]), x);
  const dc = polyCoeffsX(expand(nf.ops[1]), x);
  if (nc === null || dc === null) return null;
  const den = factorDenominatorByCyclotomics(ce, nc, dc, x);
  if (den === null) return null;
  return { form: coeffsToPolyX(ce, den.num, x).div(den.den), ratio, v };
}

/** Peel the numeric cyclotomic factors `x`, `x²+1`, `x²−1`, `x−1`, `x+1` from a
 *  substituted denominator (coefficient array `dc`), cancelling the leading `x^k`
 *  it shares with the numerator `nc`, and return the remaining numerator array +
 *  the FACTORED denominator expression. Null when the denominator does not reduce
 *  (degree ≤ 0 residual with nothing peeled — nothing for R30 to do). */
function factorDenominatorByCyclotomics(
  ce: ComputeEngine,
  nc: Expression[],
  dc: Expression[],
  x: string
): { num: Expression[]; den: Expression } | null {
  const X = ce.symbol(x);
  let num = [...nc];
  let d = [...dc];
  // Cancel the common leading x^k monomial (index-0 zero coefficients).
  let cancel = 0;
  while (
    cancel < num.length - 1 &&
    cancel < d.length - 1 &&
    zeroCoeffQ(num[cancel]) &&
    zeroCoeffQ(d[cancel])
  )
    cancel++;
  num = num.slice(cancel);
  d = d.slice(cancel);
  // Peel the residual x^m monomial of the denominator.
  let m = 0;
  while (d.length > 1 && zeroCoeffQ(d[0])) {
    d = d.slice(1);
    m++;
  }
  // Peel the cyclotomic factors (bounded loop; each is an exact numeric divide).
  const parts: Expression[] = [];
  if (m > 0) parts.push(m === 1 ? X : ce._fn('Power', [X, ce.number(m)]));
  const divisors: [number[], Expression][] = [
    [[1, 0, 1], ce._fn('Add', [ce._fn('Power', [X, ce.number(2)]), ce.One])],
    [
      [-1, 0, 1],
      ce._fn('Add', [ce._fn('Power', [X, ce.number(2)]), ce.NegativeOne]),
    ],
    [[-1, 1], X.sub(ce.One)],
    [[1, 1], X.add(ce.One)],
  ];
  for (const [dvCoeffs, factor] of divisors) {
    let p = 0;
    let guard = 0;
    let q = divIfExactNumeric(ce, d, dvCoeffs);
    while (q !== null && d.length > dvCoeffs.length - 1 && guard++ < 64) {
      d = q;
      p++;
      q = divIfExactNumeric(ce, d, dvCoeffs);
    }
    if (p > 0)
      parts.push(p === 1 ? factor : ce._fn('Power', [factor, ce.number(p)]));
  }
  const residual = coeffsToPolyX(ce, d, x);
  if (!residual.isSame(1)) parts.push(residual);
  // Nothing peeled and residual == whole denominator: R30 has no factored form
  // to offer beyond what the bundled rules already declined.
  if (parts.length === 0) return null;
  const den = parts.length === 1 ? parts[0] : ce._fn('Multiply', parts);
  return { num, den };
}

// ---------------------------------------------------------------------------
// R31 — nested-radical substitution fallback
//
// A nested-radical integrand — a fractional power whose argument itself contains
// a fractional power of a LINEAR expression (in x or in 1/x), e.g.
// `√(x+√(x+1))/x²`, `√(1/x+√(1/x+1))`, `√(x+1)/(x+√(√(x+1)+1))` — is not a
// rational function of x nor of any single radical, so no bundled algebraic rule
// (and none of the R28/R29/R30 fallbacks) closes it. Two levers rationalize the
// family:
//
//  A — fractional-power-of-linear substitution. Substitute `u = (a+b·x)^(1/k)`
//      (x = (u^k−a)/b, dx = (k/b)·u^(k−1) du; the Laurent case `u = (a+b/x)^(1/k)`
//      is `x = b/(u^k−a)`, dx = −b·k·u^(k−1)/(u^k−a)² du) at the INNERMOST such
//      radical, removing one nesting level. Applied iteratively — the two-radical
//      cases (`√(√(x+1)+1)`) need a second substitution — until the integrand is
//      a rational function of the new variable, whose denominator is then kept
//      FACTORED (`x^m·(x−1)·(x²+…)`, the R26B lesson: the bundled partial-fraction
//      rules close the factored form, never the expanded high-degree polynomial).
//      Single-quadratic-radical residuals (`2u·√(u²+u−1)/(u²−1)²`, cases #17/#18)
//      are routed as-is — the bundled 1.1.2 quadratic-radical rules close those.
//
//  B — conjugate rationalization. `(c₁√L₁+c₂√L₂)^(−n)` (L₁,L₂ linear) times the
//      conjugate `(c₁√L₁−c₂√L₂)^n` clears the sum-of-radicals denominator to the
//      polynomial `(c₁²L₁−c₂²L₂)^n`, leaving a single quadratic radical the rules
//      close (case #2, `(√(x+1)+√(1−x))⁻² → (1−√(1−x²))/(2x²)`).
//
// The caller (driver `nestedRadicalFallback`) routes the produced integrand
// through `intRec`, back-substitutes, and fail-closes on a numeric D-check at
// sample points inside the family's domain. The pre-filter is tight — it fires
// ONLY on genuine nesting or the conjugate shape, never on a bare `√(a+b·x)` —
// so the rung stays structurally inert on the (radical-heavy but un-nested)
// binomial-product corpus.

/** If `u` is a fractional (non-integer rational) power `B^(p/k)` — as an explicit
 *  `Power`, a `Sqrt`, or a `Root` (`\sqrt[k]{B}`, the shape a raw parse produces)
 *  — return its base and the exponent denominator `k`. */
function asFracPower(u: Expression): { base: Expression; k: number } | null {
  if (u.operator === 'Sqrt' && u.ops && u.ops.length === 1)
    return { base: u.ops[0], k: 2 };
  if (u.operator === 'Root' && u.ops && u.ops.length === 2) {
    const n = u.ops[1];
    if (
      isNumber(n) &&
      n.isInteger === true &&
      typeof n.re === 'number' &&
      n.re > 1
    )
      return { base: u.ops[0], k: n.re };
  }
  if (u.operator === 'Power' && u.ops && u.ops.length === 2) {
    const q = u.ops[1];
    if (isNumber(q) && q.isRational === true && q.isInteger !== true) {
      const rp = ratParts(q);
      if (rp !== null && rp[1] > 1) return { base: u.ops[0], k: rp[1] };
    }
  }
  return null;
}

/** Classify a base `B` as linear in x (`a+b·x`, non-Laurent) or linear in 1/x
 *  (`a+b/x`, Laurent), returning `{ a, b, laurent }` with `b ≠ 0`, else null. */
function linearBaseInfo(
  B: Expression,
  x: string
): { a: Expression; b: Expression; laurent: boolean } | null {
  const c = polyCoeffsX(B, x);
  if (c !== null && c.length === 2 && !zeroQ(c[1]))
    return { a: c[0], b: c[1], laurent: false };
  // Laurent: B·x is linear in x with a nonzero constant term (the 1/x coeff).
  const ce = B.engine;
  const cx = polyCoeffsX(expand(B.mul(ce.symbol(x))), x);
  if (cx !== null && cx.length === 2 && !zeroQ(cx[0]))
    return { a: cx[1], b: cx[0], laurent: true };
  return null;
}

/** True iff `e` is itself a fractional power of a linear (in x or 1/x) base. */
function isFracPowerOfLinear(e: Expression, x: string): boolean {
  const fp = asFracPower(e);
  return fp !== null && fp.base.has(x) && linearBaseInfo(fp.base, x) !== null;
}

/** True iff `e` contains (anywhere) a fractional power of a linear base. */
function containsFracPowerOfLinear(e: Expression, x: string): boolean {
  if (isFracPowerOfLinear(e, x)) return true;
  return (e.ops ?? []).some((o) => containsFracPowerOfLinear(o, x));
}

/** True iff `t` is a `c·√(linear)` term: exactly one x-carrying factor, and that
 *  factor is a fractional power of a linear base (the constant coefficient `c` is
 *  x-free). Backs the conjugate-shape detector. */
function isRadicalLinearTerm(t: Expression, x: string): boolean {
  const factors = t.operator === 'Multiply' && t.ops ? t.ops : [t];
  const carriers = factors.filter((f) => f.has(x));
  if (carriers.length !== 1) return false;
  return isFracPowerOfLinear(carriers[0], x);
}

/** True iff `B` is a two-term sum of `c·√(linear)` radicals — the conjugate
 *  denominator shape `c₁√L₁ + c₂√L₂`. */
function conjugateSumQ(B: Expression, x: string): boolean {
  return (
    B.operator === 'Add' &&
    B.ops !== undefined &&
    B.ops.length === 2 &&
    B.ops.every((t) => isRadicalLinearTerm(t, x))
  );
}

/** True iff `e` is a `(c₁√L₁+c₂√L₂)^(−n)` conjugate-rationalizable power. */
function isConjugatePower(e: Expression, x: string): boolean {
  if (e.operator !== 'Power' || !e.ops || e.ops.length !== 2) return false;
  const n = e.ops[1];
  if (!(
    isNumber(n) &&
    n.isInteger === true &&
    typeof n.re === 'number' &&
    n.re < 0
  ))
    return false;
  // Bound the exponent magnitude: `conjugateRadicalRationalization` EAGERLY
  // `expand()`s `(c₁√L₁−c₂√L₂)^n`, so a large `n` would fire a runaway binomial
  // expansion (~|n|·… terms) before expand's deadline checkpoint. The conjugate
  // family only ever needs n=2..3; cap at 4 for a small margin.
  if (-n.re > 4) return false;
  return conjugateSumQ(e.ops[0], x);
}

/** True iff `e` contains a nested radical: a fractional power whose base itself
 *  contains a fractional power of a linear base. Purely structural. */
function hasNestedFracPower(e: Expression, x: string): boolean {
  const fp = asFracPower(e);
  if (fp !== null && fp.base.has(x) && containsFracPowerOfLinear(fp.base, x))
    return true;
  return (e.ops ?? []).some((o) => hasNestedFracPower(o, x));
}

/** True iff `e` contains a `(c₁√L₁+c₂√L₂)^(−n)` conjugate power. */
function hasConjugateRadical(e: Expression, x: string): boolean {
  if (isConjugatePower(e, x)) return true;
  return (e.ops ?? []).some((o) => hasConjugateRadical(o, x));
}

// ---------------------------------------------------------------------------
// R32 — Euler-substitution lever ("Lever C") for √(quadratic)-nested radicals.
//
// R31's linear-radical machinery does not recognize a fractional power whose
// inner radical is a √ of a genuine QUADRATIC (`√(x+√(x²+1))`, Bondarenko #9):
// its pre-filter fires only on fractional powers of a LINEAR base. Lever C adds
// an Euler I substitution — `t = √a·x + √Q`, `Q = a·x²+b·x+c` with `a>0` — that
// rationalizes `√Q` (and, when the outer radical is `√(x+√Q)`, collapses it to a
// √-of-linear the existing Lever A then removes). The step reuses `x` as the new
// variable `t` and leaves a residual whose remaining radical is √-of-linear, so
// the driver's iterated Lever A loop composes with it directly.

/** The radicand `Q` iff `u` is EXACTLY a square root of `Q` — `Sqrt(Q)`,
 *  `Root(Q, 2)`, or `Power(Q, 1/2)`. Unlike `asFracPower` (whose `k` is only the
 *  exponent DENOMINATOR, so `k === 2` also matches `Q^(3/2)`, `Q^(−1/2)`, …),
 *  this recognizes a plain square root only — so the Euler rewrite never
 *  mis-substitutes the `√Q` t-form for a higher or negative half power. Null
 *  otherwise. Purely structural. */
function sqrtRadicandOf(u: Expression): Expression | null {
  if (u.operator === 'Sqrt' && u.ops && u.ops.length === 1) return u.ops[0];
  if (u.operator === 'Root' && u.ops && u.ops.length === 2) {
    const n = u.ops[1];
    if (isNumber(n) && n.isInteger === true && n.re === 2) return u.ops[0];
  }
  if (u.operator === 'Power' && u.ops && u.ops.length === 2) {
    const q = u.ops[1];
    if (isNumber(q) && q.isRational === true && q.isInteger !== true) {
      const rp = ratParts(q);
      if (rp !== null && rp[0] === 1 && rp[1] === 2) return u.ops[0];
    }
  }
  return null;
}

/** True iff `u` is a `√Q` with `Q = a·x²+b·x+c` a genuine quadratic in x
 *  (degree exactly 2, nonzero leading coefficient). Purely structural. */
function isSqrtOfQuadratic(u: Expression, x: string): boolean {
  const base = sqrtRadicandOf(u);
  if (base === null || !base.has(x)) return false;
  const c = polyCoeffsX(base, x);
  return c !== null && c.length === 3 && !zeroQ(c[2]);
}

/** True iff `e` contains (anywhere) a `√(quadratic in x)`. */
function containsSqrtOfQuadratic(e: Expression, x: string): boolean {
  if (isSqrtOfQuadratic(e, x)) return true;
  return (e.ops ?? []).some((o) => containsSqrtOfQuadratic(o, x));
}

/** True iff `e` contains an Euler-nested radical: a `√B` whose base `B` itself
 *  contains a `√(quadratic in x)`. A bare `√(a·x²+b·x+c)` (not nested inside
 *  another radical) does NOT qualify. Purely structural, O(nodes). */
function hasEulerNestedRadical(e: Expression, x: string): boolean {
  const fp = asFracPower(e);
  if (
    fp !== null &&
    fp.k === 2 &&
    fp.base.has(x) &&
    containsSqrtOfQuadratic(fp.base, x)
  )
    return true;
  return (e.ops ?? []).some((o) => hasEulerNestedRadical(o, x));
}

/** Fast O(nodes) syntactic pre-filter for the R31 nested-radical fallback: does
 *  the integrand contain a genuine NESTED radical (a fractional power whose
 *  argument contains another fractional power of a linear-in-x-or-1/x base) OR
 *  the two-radical CONJUGATE shape (`(c₁√L₁+c₂√L₂)^(−n)`)? Deliberately tight —
 *  a bare `√(a+b·x)` (the binomial-product corpus's staple) does NOT qualify, so
 *  the fallback stays a near-zero-cost no-op off its family. Purely structural.
 *  Note: the driver call site normalizes the integrand via `toTimesPower` first
 *  (so `Sqrt`/`Power`/`Root` heads are unified); `asFracPower` still handles a
 *  raw `Root` head directly for callers that skip that normalization.
 *  `includeEuler` (default true) also admits the R32 Euler-nested shape (a `√B`
 *  whose base contains a `√(quadratic)`, `√(x+√(x²+1))`); the driver passes
 *  `!NO_R32` for a clean A/B toggle. */
export function hasNestedRadicalCandidate(
  e: Expression,
  x: string,
  includeEuler = true
): boolean {
  return (
    hasNestedFracPower(e, x) ||
    hasConjugateRadical(e, x) ||
    (includeEuler && hasEulerNestedRadical(e, x))
  );
}

/** Locate the innermost fractional power of a linear base (a `√(a+b·x)` or
 *  `√(a+b/x)`) in `e` — pre-order, so the first found is topmost; a linear base
 *  contains no sub-radical, so any such node IS an innermost one. */
function findInnermostLinearRadical(
  e: Expression,
  x: string
): {
  L: Expression;
  a: Expression;
  b: Expression;
  k: number;
  laurent: boolean;
} | null {
  let found: {
    L: Expression;
    a: Expression;
    b: Expression;
    k: number;
    laurent: boolean;
  } | null = null;
  const walk = (u: Expression): void => {
    if (found !== null) return;
    const fp = asFracPower(u);
    if (fp !== null && fp.base.has(x)) {
      const lin = linearBaseInfo(fp.base, x);
      if (lin !== null) {
        found = {
          L: fp.base,
          a: lin.a,
          b: lin.b,
          k: fp.k,
          laurent: lin.laurent,
        };
        return;
      }
    }
    (u.ops ?? []).forEach(walk);
  };
  walk(e);
  return found;
}

/** R31 Lever A: one fractional-power-of-linear substitution. Finds the innermost
 *  `u = (a+b·x)^(1/k)` (or Laurent `u = (a+b/x)^(1/k)`), rewrites `integrand·dx`
 *  as a function of `u` (REUSING `x` as the new variable), and returns `{ g,
 *  back }` — `g` the substituted integrand and `back = (a+b·x)^(1/k)` the
 *  expression (in the current x) to substitute for the reused variable in the
 *  antiderivative. Null when there is no such radical or the substitution would
 *  leave a mixed (non-integer `k·q`) radical of the same base. */
export function fractionalPowerOfLinearSubstitution(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): { g: Expression; back: Expression } | null {
  // Recanonicalize first so every occurrence of the linear base has an IDENTICAL
  // canonical form (the driver hands integrands whose Add args can differ in
  // order between subterms — e.g. numerator `√(1+x)` vs a nested `√(x+1)` — which
  // would break the structural `isSame(L)` match in the walk below).
  const norm = toTimesPower(ce, recanonicalize(ce, integrand));
  const info = findInnermostLinearRadical(norm, x);
  if (info === null) return null;
  const { L, a, b, k, laurent } = info;
  const X = ce.symbol(x);
  const Xk = X.pow(k);
  const kNum = ce.number(k);
  let inv: Expression; // x_old expressed in the new variable
  let jac: Expression; // dx_old/du
  if (laurent) {
    const denom = Xk.sub(a); // u^k − a
    // Build with canonical Multiply/Divide/Negate/Power so exact operands (an
    // irrational coefficient `b`, e.g. √2) stay exact — chained `.mul()`/`.div()`
    // fold exact literals to floats and `mul()` distributes over sums.
    inv = ce.function('Divide', [b, denom]);
    jac = ce.function('Divide', [
      ce.function('Multiply', [ce.function('Negate', [b]), kNum, X.pow(k - 1)]),
      ce.function('Power', [denom, ce.number(2)]),
    ]);
  } else {
    inv = ce.function('Divide', [Xk.sub(a), b]);
    jac = ce.function('Divide', [
      ce.function('Multiply', [kNum, X.pow(k - 1)]),
      b,
    ]);
  }
  let failed = false;
  const walk = (u: Expression): Expression => {
    if (failed) return u;
    // A power of the substitution base L → u^(k·q).
    if (
      u.operator === 'Power' &&
      u.ops &&
      u.ops.length === 2 &&
      u.ops[0].isSame(L)
    ) {
      const kq = kNum.mul(u.ops[1]).evaluate();
      if (!(isNumber(kq) && kq.isInteger === true)) {
        failed = true;
        return u;
      }
      return X.pow(kq);
    }
    if (u.operator === 'Sqrt' && u.ops && u.ops[0].isSame(L)) {
      if (k % 2 !== 0) {
        failed = true;
        return u;
      }
      return X.pow(k / 2);
    }
    if (u.isSame(L)) return Xk;
    if (u.symbol === x) return inv;
    if (!u.ops) return u;
    return ce.function(u.operator, u.ops.map(walk));
  };
  const rewritten = walk(norm);
  if (failed) return null;
  const g = recanonicalize(ce, ce.function('Multiply', [rewritten, jac]));
  const back = ce.function('Power', [L, ce.number(1).div(kNum)]);
  return { g, back };
}

/** Locate the FIRST `√Q` (Q a genuine quadratic in x) in `e` in PRE-ORDER
 *  (a node before its children), returning the sqrt node and Q's coefficients
 *  `a·x²+b·x+c`. For the Euler-nested target family the pre-order-first match is
 *  the inner quadratic radical because the outer nesting radical's base is
 *  non-polynomial (`polyCoeffsX` returns null there, so `sqrtRadicandOf`'s base
 *  is not a quadratic and the outer node is skipped). */
function findSqrtOfQuadratic(
  e: Expression,
  x: string
): { node: Expression; a: Expression; b: Expression; c: Expression } | null {
  let found: {
    node: Expression;
    a: Expression;
    b: Expression;
    c: Expression;
  } | null = null;
  const walk = (u: Expression): void => {
    if (found !== null) return;
    const base = sqrtRadicandOf(u);
    if (base !== null && base.has(x)) {
      const coeffs = polyCoeffsX(base, x);
      if (coeffs !== null && coeffs.length === 3 && !zeroQ(coeffs[2])) {
        found = { node: u, a: coeffs[2], b: coeffs[1], c: coeffs[0] };
        return;
      }
    }
    (u.ops ?? []).forEach(walk);
  };
  walk(e);
  return found;
}

/** R32 Lever C: one Euler I substitution for a √(quadratic)-nested radical.
 *  Finds the innermost `√Q`, `Q = a·x²+b·x+c` with `a>0`, and substitutes the
 *  new variable `t = √a·x + √Q` (REUSING `x` as `t`), under which
 *
 *    x = (t²−c)/(2√a·t+b),  √Q = (√a·t²+b·t+√a·c)/(2√a·t+b),
 *    dx/dt = 2·(√a·t²+b·t+√a·c)/(2√a·t+b)².
 *
 *  Returns `{ g, back }` — `g` the substituted integrand (`√Q` replaced by its
 *  t-form, every bare `x` replaced by `inv`, times the Jacobian) and
 *  `back = √a·x + √Q` (in the ORIGINAL x) the expression to substitute for the
 *  reused variable when unwinding the antiderivative. Declines (null) unless Q
 *  is a genuine quadratic with `a>0` that is not a perfect square (Euler II/III
 *  are out of scope for R32). */
export function eulerQuadraticSubstitution(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): { g: Expression; back: Expression } | null {
  // Unify radical head forms and Add-arg order so `isSame` matches (as Lever A).
  const norm = toTimesPower(ce, recanonicalize(ce, integrand));
  // Only fire on a genuinely NESTED Euler radical (a `√B` whose base contains a
  // `√(quadratic)`). A bare `√(a·x²+b·x+c)` residual — e.g. the single-quadratic-
  // radical `2u·√(u²+u−1)/(u²−1)²` that Lever A leaves for #17/#18 — must be
  // routed as-is to the bundled 1.1.2 rules, NOT Euler-substituted.
  if (!hasEulerNestedRadical(norm, x)) return null;
  const info = findSqrtOfQuadratic(norm, x);
  if (info === null) return null;
  const { node: Qnode, a, b, c } = info;
  // Euler I requires a > 0.
  const aN = a.N();
  if (!(isNumber(aN) && typeof aN.re === 'number' && aN.re > 0)) return null;
  if (isNumber(aN) && typeof aN.im === 'number' && Math.abs(aN.im) > 1e-12)
    return null;
  // Decline a perfect square (`√Q` is then rational — discriminant b²−4ac = 0).
  const disc = ce.function('Subtract', [
    ce.function('Power', [b, ce.number(2)]),
    ce.function('Multiply', [ce.number(4), a, c]),
  ]);
  if (zeroQ(disc)) return null;

  const X = ce.symbol(x); // reused as the new variable t
  const two = ce.number(2);
  const sqrtA = ce.function('Sqrt', [a]);
  const t2 = ce.function('Power', [X, two]);
  // Build with canonical Multiply/Divide/Add/Power so exact operands (an
  // irrational a/b/c, e.g. √2) stay exact — chained `.mul()`/`.add()` fold
  // exact literals to floats and `mul()` distributes over sums.
  const denom = ce.function('Add', [
    ce.function('Multiply', [two, sqrtA, X]),
    b,
  ]); // 2√a·t + b
  const inv = ce.function('Divide', [ce.function('Subtract', [t2, c]), denom]); // (t²−c)/(2√a·t+b)
  const sqrtQnum = ce.function('Add', [
    ce.function('Multiply', [sqrtA, t2]),
    ce.function('Multiply', [b, X]),
    ce.function('Multiply', [sqrtA, c]),
  ]); // √a·t² + b·t + √a·c
  const sqrtQ_in_t = ce.function('Divide', [sqrtQnum, denom]);
  const jac = ce.function('Divide', [
    ce.function('Multiply', [two, sqrtQnum]),
    ce.function('Power', [denom, two]),
  ]); // 2·(√a·t²+b·t+√a·c)/(2√a·t+b)²

  const walk = (u: Expression): Expression => {
    if (u.isSame(Qnode)) return sqrtQ_in_t; // do NOT descend into √Q
    if (u.symbol === x) return inv;
    if (!u.ops) return u;
    return ce.function(u.operator, u.ops.map(walk));
  };
  const rewritten = walk(norm);
  // Collapse each radical's ARGUMENT: the Euler substitution merges `x+√Q`
  // (and any other radical base) into a single fraction that `recanonicalize`
  // alone does not combine, so the residual `√(rational)` hides the `√(linear)`
  // the driver's next Lever A step must see (e.g. #9's outer radical becomes
  // `√((x²−1)/(2x)+(x²+1)/(2x))` = `√x`). Simplify ONLY the base of each
  // fractional power — a full `simplify()` would rationalize the whole integrand
  // (folding the `√t+1` denominator away) and defeat the composition.
  const collapseRadicalArgs = (u: Expression): Expression => {
    if (u.symbol || !u.ops) return u;
    const fp = asFracPower(u);
    if (fp !== null)
      return ce.function(
        u.operator,
        u.ops.map((o) => (o.isSame(fp.base) ? o.simplify() : o))
      );
    return ce.function(u.operator, u.ops.map(collapseRadicalArgs));
  };
  const g = recanonicalize(
    ce,
    ce.function('Multiply', [collapseRadicalArgs(rewritten), jac])
  );
  // The new variable t expressed in the ORIGINAL x: t = √a·x + √Q.
  const back = ce.function('Add', [ce.function('Multiply', [sqrtA, X]), Qnode]);
  return { g, back };
}

/** R31 Lever B: conjugate rationalization of a `(c₁√L₁+c₂√L₂)^(−n)` factor.
 *  Multiplies the factor by `(c₁√L₁−c₂√L₂)^n / (c₁√L₁−c₂√L₂)^n`, clearing the
 *  sum-of-radicals denominator to `(c₁²L₁−c₂²L₂)^n` (a polynomial). `expand()`
 *  leaves the numerator's radicals as an UNMERGED product of linear radicals
 *  (e.g. `√(x+1)·√(1−x)`, NOT merged to the single quadratic radical `√(1−x²)`);
 *  closure then comes from the bundled product-of-linear-radicals rules. Returns
 *  the rewritten integrand (same variable, no substitution), or null when no
 *  conjugate factor occurs. */
export function conjugateRadicalRationalization(
  ce: ComputeEngine,
  integrand: Expression,
  x: string
): Expression | null {
  const factors =
    integrand.operator === 'Multiply' && integrand.ops
      ? integrand.ops
      : [integrand];
  let target: Expression | null = null;
  const rest: Expression[] = [];
  for (const f of factors) {
    if (target === null && isConjugatePower(f, x)) target = f;
    else rest.push(f);
  }
  if (target === null || !target.ops) return null;
  const sum = target.ops[0];
  const n = -(target.ops[1].re as number);
  if (!sum.ops || sum.ops.length !== 2) return null;
  const [A, B] = sum.ops;
  // (c₁√L₁)² − (c₂√L₂)² = c₁²L₁ − c₂²L₂, a linear polynomial in x.
  const diffSq = expand(
    ce
      .function('Power', [A, ce.number(2)])
      .sub(ce.function('Power', [B, ce.number(2)]))
  );
  if (diffSq.isSame(0)) return null;
  const numer = expand(
    ce.function('Power', [ce.function('Subtract', [A, B]), ce.number(n)])
  );
  const denom = ce.function('Power', [diffSq, ce.number(n)]);
  let g = numer.div(denom);
  if (rest.length > 0) g = ce.function('Multiply', [...rest, g]);
  return recanonicalize(ce, g);
}

/** R31 factored presentation: normalize a rational integrand `g` to `N/D` and
 *  return it with `D` kept FACTORED (`x^m·(x−1)·(x+1)·…·residual`, via the shared
 *  cyclotomic/rational-root peeler), so the bundled partial-fraction rules close
 *  it (they match `poly/(x^m·factored)`, never the expanded high-degree
 *  denominator). Null when `g` is not a rational function of x or the denominator
 *  does not reduce. */
export function factoredRationalPresentation(
  ce: ComputeEngine,
  g: Expression,
  x: string
): Expression | null {
  const nf = rationalNormalFormX(g, x, true);
  if (nf === null || nf.operator !== 'Divide' || !nf.ops) return null;
  const nc = polyCoeffsX(expand(nf.ops[0]), x);
  const dc = polyCoeffsX(expand(nf.ops[1]), x);
  if (nc === null || dc === null) return null;
  const fac = factorDenominatorByCyclotomics(ce, nc, dc, x);
  if (fac === null) return null;
  return coeffsToPolyX(ce, fac.num, x).div(fac.den);
}

/** The power k of the variable form `v` of `Expon[u, v]` or
 *  `Coeff[u, v, n]`: 1 for `x`, k for `x^k` with k a positive integer, and
 *  null for every other form, which the caller refuses. */
function powerFormDegree(v: Expression, x: string): number | null {
  if (v.symbol === x) return 1;
  if (v.operator !== 'Power' || !v.ops || v.ops[0].symbol !== x) return null;
  const k = realNum(v.ops[1]);
  return k !== null && Number.isInteger(k) && k >= 1 ? k : null;
}

/** The ascending coefficients of `u` as a polynomial in `x^k`: element j is
 *  the coefficient of x^(k·j). Null when `u` is not a polynomial in x, or
 *  when it has a term whose exponent k does not divide and whose
 *  coefficient is not exactly 0 (the coefficients are evaluated, so a
 *  symbolic cancellation such as b − b is 0 here). Rubi calls
 *  `Expon[u, x^k]` and `Coeff[u, x^k, n]` only after `PolyQ[u, x^k]`, so a
 *  refusal there costs no rule that Rubi fires. */
function coeffsInPowerForm(
  u: Expression,
  x: string,
  k: number
): Expression[] | null {
  const coeffs = polyCoeffsX(u, x);
  if (coeffs === null) return null;
  const out: Expression[] = [];
  for (let i = 0; i < coeffs.length; i++) {
    if (i % k === 0) out.push(coeffs[i]);
    else if (!coeffs[i].isSame(0)) return null;
  }
  return out;
}

function coeff(args: Json[], ctx: Ctx): Expression {
  const u = build(args[0], ctx);
  const n = args.length >= 3 ? (realNum(build(args[2], ctx)) ?? NaN) : 1;
  if (!Number.isInteger(n)) return fail('Coefficient: non-integer degree');
  // Coeff[u, x^k, n] is the coefficient of x^(k·n), not of x^n (see
  // `Expon`).
  const k = powerFormDegree(build(args[1], ctx), ctx.x);
  if (k === null) return fail('Coefficient: unsupported variable form');
  const coeffs =
    k === 1 ? polyCoeffsX(u, ctx.x) : coeffsInPowerForm(u, ctx.x, k);
  if (coeffs === null) return fail('Coefficient: not a polynomial');
  return (coeffs[n] ?? ctx.ce.Zero).evaluate();
}

function polyDiv(args: Json[], ctx: Ctx): [Expression, Expression] {
  const q = polyDivideX(build(args[0], ctx), build(args[1], ctx), ctx.x);
  if (q === null) return fail('PolynomialQuotient: division failed');
  return q;
}
