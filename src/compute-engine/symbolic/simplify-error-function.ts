import type { Expression, RuleStep } from '../global-types.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { mul } from '../boxed-expression/arithmetic-mul-div.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isCollectionShaped } from '../collection-utils.js';
import { shadowsLibraryName } from '../library-shadowing.js';

/**
 * Combine two terms of a sum when one is `c·Erfc(u)`:
 *
 * - `c·Erfc(u) + c·Erfc(−u)` is `2c`;
 * - `c·Erfc(u) − c·Erfc(−u)` is `−2c·Erf(u)`;
 * - `c·Erfc(u) + c·Erf(u)`, or `c·Erfc(u) − c·Erf(−u)`, is `c`;
 * - `c·Erfc(u) − c` is `−c·Erf(u)`.
 *
 * The CDF of a normal distribution is `Erfc(−z)/2`, so these identities give
 * `P(X ≤ x) + P(X ≤ −x) = 1` and `P(−1 < X ≤ 1) = Erf(√2/2)`. They hold for
 * every complex `u`, since `Erfc(u) = 1 − Erf(u)` and `Erf` is odd.
 *
 * `Erfc(u)` is not written as `1 − Erf(u)` when the terms do not combine:
 * for a large `u`, the value of `1 − Erf(u)` loses the digits of `Erfc(u)`.
 *
 * IMPORTANT: Do not call .simplify() on the result, to avoid an infinite
 * recursion.
 */
export function simplifyErfcSum(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Add')) return undefined;
  const factors = x.ops.map(errorFunctionFactor);
  if (!factors.some((f) => f?.name === 'Erfc')) return undefined;
  if (x.ops.some(isCollectionShaped)) return undefined;
  const ce = x.engine;
  if (shadowsLibraryName(ce, 'Erf') || shadowsLibraryName(ce, 'Erfc'))
    return undefined;

  // Two terms that are both error functions are combined first: a constant
  // that could combine with one of them can then combine with the result.
  for (const combine of [combineFunctions, combineWithCofactor]) {
    for (const [i, f] of factors.entries()) {
      if (f?.name !== 'Erfc') continue;
      for (const [j, term] of x.ops.entries()) {
        if (i === j) continue;
        const combined = combine(f, term, factors[j]);
        if (!combined || !isMergeable(x.ops[i]) || !isMergeable(term)) continue;
        const rest = x.ops.filter((_, k) => k !== i && k !== j);
        return {
          value: add(combined, ...rest),
          because: 'erfc(x) = 1 - erf(x) in a sum',
        };
      }
    }
  }
  return undefined;
}

/** The term `cofactor·name(arg)` of a sum. */
type ErrorFunctionTerm = {
  name: 'Erf' | 'Erfc';
  arg: Expression;
  cofactor: Expression;
};

/** The sum of the term `f`, a multiple of `Erfc`, and of the term `g`, when
 * the two combine into one term. */
function combineFunctions(
  f: ErrorFunctionTerm,
  _term: Expression,
  g: ErrorFunctionTerm | undefined
): Expression | undefined {
  if (!g) return undefined;
  const c = f.cofactor;
  const sameCofactor = c.isSame(g.cofactor);
  if (!sameCofactor && !c.isSame(g.cofactor.neg())) return undefined;
  if (g.name === 'Erf')
    return (sameCofactor ? f.arg : f.arg.neg()).isSame(g.arg) ? c : undefined;
  if (!f.arg.neg().isSame(g.arg)) return undefined;
  return sameCofactor ? c.mul(2) : erfMultiple(c.mul(-2), f.arg);
}

/** The sum of the term `f`, `c·Erfc(u)`, and of the term `−c`. */
function combineWithCofactor(
  f: ErrorFunctionTerm,
  term: Expression
): Expression | undefined {
  const negated = f.cofactor.neg();
  return negated.isSame(term) ? erfMultiple(negated, f.arg) : undefined;
}

function erfMultiple(c: Expression, u: Expression): Expression {
  return mul(c, c.engine._fn('Erf', [u]));
}

/** The term `t` as a multiple of one `Erf` or `Erfc` of one argument, or
 * `undefined`. */
function errorFunctionFactor(t: Expression): ErrorFunctionTerm | undefined {
  const ce = t.engine;
  if (isFunction(t, 'Negate')) {
    const f = errorFunctionFactor(t.op1);
    return f && { ...f, cofactor: f.cofactor.neg() };
  }
  const ops = isFunction(t, 'Multiply') ? t.ops : [t];
  const index = ops.findIndex(isErrorFunction);
  if (index < 0) return undefined;
  const fn = ops[index];
  // `Erf(a, b)` is the generalized error function.
  if (!isFunction(fn) || fn.nops !== 1) return undefined;
  const others = ops.filter((_, i) => i !== index);
  return {
    name: fn.operator as 'Erf' | 'Erfc',
    arg: fn.op1,
    cofactor: others.length === 0 ? ce.One : mul(...others),
  };
}

function isErrorFunction(x: Expression): boolean {
  return x.operator === 'Erf' || x.operator === 'Erfc';
}
