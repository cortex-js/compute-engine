import type { IComputeEngine } from '../types-engine.js';
import type { Expression, ExpressionInput } from '../types-expression.js';
import type { BoxedSubstitution } from '../types-serialization.js';
import { isNumber, isSymbol } from '../boxed-expression/type-guards.js';
import { subsWithCapture } from '../boxed-expression/subs-capture-mode.js';
import type { FungrimMathJson, GuardSpec } from './types.js';

/** The MathJSON payload(s) of a guard (for symbol/wildcard collection). */
export function guardJson(g: GuardSpec): FungrimMathJson {
  if (g.k === 'atan2-range') return ['Arctan2', ...g.coordinates];
  if (g.k === 'independent') return [g.variable, ...g.parameters];
  if (g.k === 'or') return g.branches.map((branch) => branch.map(guardJson));
  if (g.k === 'not') return g.guards.map(guardJson);
  if (g.k === 'type') return g.wc;
  if (g.k === 'cmp') return [g.wc, g.bound];
  if (g.k === 'part-cmp') return [PART_TO_OPERATOR[g.part], g.wc, g.bound];
  if (g.k === 'member') return [g.wc, g.set];
  if (g.k === 'ne') return [g.lhs, g.rhs];
  return g.pred;
}

/** GuardSpec part tags → CE operator heads. */
export const PART_TO_OPERATOR: Record<'re' | 'im' | 'abs' | 'arg', string> = {
  re: 'Real',
  im: 'Imaginary',
  abs: 'Abs',
  arg: 'Argument',
};

export const CMP_TO_OPERATOR: Record<'gt' | 'ge' | 'lt' | 'le', string> = {
  gt: 'Greater',
  ge: 'GreaterEqual',
  lt: 'Less',
  le: 'LessEqual',
};

// ---------------------------------------------------------------------------
// Guard-spec → tri-valued condition closures (§2.2 runtime half)
// ---------------------------------------------------------------------------

/** `true`: definitively satisfied. `false`: definitively violated.
 *  `undefined`: undecidable on this substitution (still blocks firing). */
type GuardResult = boolean | undefined;
type GuardClosure = (sub: BoxedSubstitution) => GuardResult;

// Comparing rounded angles to π can admit a sum just above the cut.
// The sign of the imaginary part of (x + iy)(u ± iv) gives the sign of
// sin(α ± β) exactly for rational coordinates.
function inPrincipalRange(
  [y, x, v, u]: Expression[],
  sign: 1 | -1
): GuardResult {
  for (const c of [y, x, v, u])
    if (!isNumber(c) || !c.isExact || !c.isRational) return undefined;
  if ((x.isSame(0) && y.isSame(0)) || (u.isSame(0) && v.isSame(0)))
    return undefined;

  const alphaPositive = y.isPositive || (y.isSame(0) && x.isNegative);
  const betaPositive = v.isPositive || (v.isSame(0) && u.isNegative);
  const imag = y.mul(u).add(x.mul(v).mul(sign));
  if (!isNumber(imag) || !imag.isExact || !imag.isRational) return undefined;

  // A positive sum can reach π, but two negative real rays give 2π.
  if (alphaPositive && (sign === 1 ? betaPositive : v.isNegative))
    return !(y.isSame(0) && v.isSame(0)) && imag.isNegative === false;
  // A negative sum must be strictly above −π. The difference 0 − π
  // also lands at this excluded endpoint.
  if (
    sign === 1 ? y.isNegative && v.isNegative : !alphaPositive && betaPositive
  )
    return imag.isNegative;
  return true;
}

/** An unknown conjunct cannot hide a later false one. Negation depends on
 *  distinguishing the two even though both block a top-level rule. */
function conjunction(terms: GuardClosure[]): GuardClosure {
  return (sub) => {
    let result: GuardResult = true;
    for (const term of terms) {
      const value = term(sub);
      if (value === false) return false;
      if (value === undefined) result = undefined;
    }
    return result;
  };
}

/**
 * Box guard sub-expressions once per rule at load time (wildcards as typed
 * symbols, declared by the caller's scope); `.subs()`-instantiated per match.
 */
export function buildGuardClosures(
  ce: IComputeEngine,
  guards: ReadonlyArray<GuardSpec>
): GuardClosure[] {
  const boxGuardExpr = (x: FungrimMathJson): Expression => {
    try {
      const b = ce.expr(x as ExpressionInput);
      if (b.isValid) return b;
    } catch {
      /* fall through to raw boxing */
    }
    return ce.expr(x as ExpressionInput, { form: 'raw' });
  };

  return guards.map((g): GuardClosure => {
    switch (g.k) {
      case 'atan2-range':
        return (sub) => {
          if (g.coordinates.some((wc) => !sub[wc])) return undefined;
          return inPrincipalRange(
            g.coordinates.map((wc) => sub[wc].canonical),
            g.sign
          );
        };
      case 'independent':
        return (sub) => {
          const variable = sub[g.variable];
          if (!isSymbol(variable) || variable.value !== undefined)
            return undefined;
          for (const wc of g.parameters) {
            // An assigned symbol may hide a dependence, and two calls to
            // an impure function need not give the same coefficient.
            const parameter = sub[wc];
            if (isNumber(parameter)) continue;
            if (!isSymbol(parameter) || parameter.value !== undefined)
              return undefined;
            if (parameter.symbol === variable.symbol) return false;
          }
          return true;
        };
      case 'or': {
        const branches = g.branches.map((branch) =>
          conjunction(buildGuardClosures(ce, branch))
        );
        return (sub) => {
          let result: GuardResult = false;
          for (const branch of branches) {
            const value = branch(sub);
            if (value === true) return true;
            if (value === undefined) result = undefined;
          }
          return result;
        };
      }
      case 'not': {
        const test = conjunction(buildGuardClosures(ce, g.guards));
        return (sub) => {
          const value = test(sub);
          return value === undefined ? undefined : !value;
        };
      }
      case 'type': {
        if (g.t === 'complex') {
          // Fungrim CC = FINITE complex numbers. Literal fast path via the
          // type lattice; symbols go through the boxed Element evaluation,
          // which mirrors `ComplexNumbers.contains` and consults the Track-3
          // type refinements made by `assume(Element(z, ComplexNumbers))`.
          const pred = boxGuardExpr(['Element', g.wc, 'ComplexNumbers']);
          return (sub) => {
            const v = sub[g.wc];
            if (v === undefined) return undefined;
            // Fungrim CC = FINITE complex numbers. Under D10 (2026-07-02)
            // `real ⊂ complex`, so a symbol declared complex — or
            // real/rational/integer (or a finite_ variant, all subtypes of
            // `real ⊂ complex`) — satisfies a complex guard through the normal
            // subtype path (`type.matches('complex')`). Fungrim's CC is finite,
            // so exclude a PROVABLY-infinite value (a ±∞ literal has
            // isFinite === false; a plain real/complex symbol's is undefined
            // and is accepted). This replaces the pre-D10 shim that had to
            // special-case `type.matches('real')` because `real ⊄ complex`.
            if (v.isFinite !== false && v.type.matches('complex')) return true;
            try {
              const r = subsWithCapture(pred, sub).evaluate().json;
              if (r === 'True') return true;
              if (r === 'False') return false;
              return undefined; // symbolic residue: undecided
            } catch {
              return undefined;
            }
          };
        }
        return (sub) => {
          const v = sub[g.wc];
          if (v === undefined) return undefined;
          // Fungrim's declared domains (ZZ/QQ/RR) are FINITE, matching the
          // 'complex' guard's finiteness gate above (SYM P3-7). A value
          // PROVABLY non-finite (a ±∞ or ~∞ literal has `isFinite === false`;
          // note `(+∞).isExtendedReal === true`, so without this gate a real
          // guard would fail-open at infinity) is blocked. Unknown finiteness
          // (`isFinite === undefined`, e.g. a plain declared-real symbol)
          // still passes — `!== false` — so ordinary symbols discharge as
          // before; only a known-infinite instance is rejected.
          if (v.isFinite === false) return false;
          if (g.t === 'integer') return v.isInteger;
          if (g.t === 'real') return v.isExtendedReal;
          return v.isRational;
        };
      }
      case 'part-cmp': {
        // Compare a part extractor of the substituted value: a LITERAL
        // substitution folds numerically (Re(1+2i) → 1 > 0); a SYMBOL
        // substitution consults the Track-3 part-bound facts
        // (assume(Re(s) > 1) ⇒ Greater(Re(s), 0) evaluates to True).
        const pred = boxGuardExpr([
          CMP_TO_OPERATOR[g.op],
          [PART_TO_OPERATOR[g.part], g.wc],
          g.bound,
        ]);
        return (sub) => {
          const v = sub[g.wc];
          if (v === undefined) return undefined;
          try {
            const inst = subsWithCapture(pred, sub);
            const r = inst.evaluate().json;
            if (r === 'True') return true;
            if (r === 'False') return false;
            // Composite constant bounds (2π, 1/e, …) do not fold exactly;
            // retry numerically. An unknown stays `undefined` ⇒ the rule
            // does not fire (fail-closed).
            const rN = inst.N().json;
            if (rN === 'True') return true;
            if (rN === 'False') return false;
            return undefined;
          } catch {
            return undefined;
          }
        };
      }
      case 'member': {
        // Membership via the boxed Element evaluation: literals through the
        // set's `contains` handler; symbols through the Track-3
        // stored-membership exact-match path. Inert shells (HH) have no
        // `contains`, so literal substitutions stay undecided there —
        // observable through the onGuardUndecided hook.
        const pred = boxGuardExpr(['Element', g.wc, g.set]);
        return (sub) => {
          const v = sub[g.wc];
          if (v === undefined) return undefined;
          try {
            const r = subsWithCapture(pred, sub).evaluate().json;
            if (r === 'True') return true;
            if (r === 'False') return false;
            return undefined; // symbolic residue: undecided
          } catch {
            return undefined;
          }
        };
      }
      case 'cmp': {
        const bound = boxGuardExpr(g.bound);
        const compare = (v: Expression, b: Expression): boolean | undefined =>
          g.op === 'gt'
            ? v.isGreater(b)
            : g.op === 'ge'
              ? v.isGreaterEqual(b)
              : g.op === 'lt'
                ? v.isLess(b)
                : v.isLessEqual(b);
        return (sub) => {
          const v = sub[g.wc];
          if (v === undefined) return undefined;
          try {
            let b = subsWithCapture(bound, sub);
            if (!b.isCanonical) b = b.canonical;
            let r = compare(v, b);
            // Composite constant bounds (-π, π/2, 1/e, …) are not directly
            // comparable; retry on the numeric evaluations. An unknown stays
            // `undefined` ⇒ the rule does not fire (fail-closed).
            if (r === undefined) r = compare(v.N(), b.N());
            return r;
          } catch {
            return undefined;
          }
        };
      }
      case 'ne': {
        const lhs = boxGuardExpr(g.lhs);
        const rhs = boxGuardExpr(g.rhs);
        return (sub) => {
          try {
            // Provable inequality only: `isIdenticallyEqual` may be
            // `undefined` for symbolic arguments (even under assumptions) —
            // that is the undecided case the onGuardUndecided hook makes
            // observable. Corpus identity validation is the prover's job, so
            // this stays on the prover tier rather than cheap `isEqual()`.
            const eq = subsWithCapture(lhs, sub).isIdenticallyEqual(
              subsWithCapture(rhs, sub)
            );
            if (eq === undefined) return undefined;
            return eq === false;
          } catch {
            return undefined;
          }
        };
      }
      case 'eval': {
        const pred = boxGuardExpr(g.pred);
        return (sub) => {
          try {
            const r = subsWithCapture(pred, sub).evaluate().json;
            if (r === 'True') return true;
            if (r === 'False') return false;
            return undefined; // symbolic residue: undecided
          } catch {
            return undefined;
          }
        };
      }
    }
  });
}
