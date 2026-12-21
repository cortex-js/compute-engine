import type { Expression, RuleStep } from '../global-types.js';
import { checkDeadline } from '../../common/interruptible.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { mulFactoredArray } from '../boxed-expression/arithmetic-mul-div.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isCollectionShaped } from '../collection-utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { EVEN_TRIG, ODD_INVERSE_TRIG, ODD_TRIG } from './simplify-trig.js';
import {
  EVEN_HYPERBOLIC,
  ODD_HYPERBOLIC,
  ODD_INVERSE_HYPERBOLIC,
} from './simplify-hyperbolic.js';

/** Odd special functions of one argument: f(-x) = -f(x). Each is entire and
 * odd, so the identity is true for every complex x. */
export const ODD_SPECIAL_FUNCTIONS = new Set([
  'SinIntegral',
  'SinhIntegral',
  'Erf',
  'Erfi',
  'FresnelS',
  'FresnelC',
]);

/** True for an odd function of one argument, false for an even one, and
 * `undefined` for every other name. `Abs` is even for every complex x. */
function parity(name: string): boolean | undefined {
  if (
    ODD_TRIG.has(name) ||
    ODD_HYPERBOLIC.has(name) ||
    ODD_INVERSE_TRIG.has(name) ||
    ODD_INVERSE_HYPERBOLIC.has(name) ||
    ODD_SPECIAL_FUNCTIONS.has(name)
  )
    return true;
  if (EVEN_TRIG.has(name) || EVEN_HYPERBOLIC.has(name) || name === 'Abs')
    return false;
  return undefined;
}

/** A term of a sum, read as `sign · factors[0] · factors[1] · …`. */
type Term = { negated: boolean; factors: ReadonlyArray<Expression> };

function readTerm(term: Expression): Term {
  const negated = isFunction(term, 'Negate');
  const body = negated ? term.op1 : term;
  return {
    negated,
    factors: isFunction(body, 'Multiply') ? body.ops : [body],
  };
}

/** True when `expr` is a call of a library function of one argument that is
 * odd or even. A user definition that shadows the library function has no
 * sign rule. */
function isParityCall(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    expr.nops === 1 &&
    parity(expr.operator) !== undefined &&
    isLibraryOperator(expr)
  );
}

/**
 * True when the value of `v` is the negation of the value of `u`, read from
 * their forms: `v` is `u.neg()`, or `u` and `v` are both sums, products or
 * quotients and `v` negates `u` part by part. Then `a − b` and `b − a` are
 * negations, and so are `c(a − b)` and `c(b − a)`, which `u.neg()` writes
 * `−c(a − b)`.
 *
 * - Two sums: each term of `v` is the negation of one term of `u`.
 * - Two products: they have the same factors at the same positions but one,
 *   and that factor of `v` is the negation of the one of `u`.
 * - Two quotients: the numerators are negations and the denominators are
 *   the same, or the reverse.
 *
 * The test is sound, not complete: `false` means "not shown".
 */
export function isNegationOf(u: Expression, v: Expression): boolean {
  if (u.neg().isSame(v)) return true;
  if (isFunction(u, 'Negate')) return u.op1.isSame(v);
  if (isFunction(v, 'Negate')) return v.op1.isSame(u);
  if (!isFunction(u) || !isFunction(v)) return false;
  if (u.operator !== v.operator || u.nops !== v.nops) return false;
  switch (u.operator) {
    case 'Add': {
      const rest = [...v.ops];
      for (const t of u.ops) {
        const k = rest.findIndex((s) => isNegationOf(t, s));
        if (k < 0) return false;
        rest.splice(k, 1);
      }
      return true;
    }
    case 'Multiply': {
      // The factors are compared by position, so that a product that does
      // not commute (of matrices, or with `Multiply` declared not
      // commutative) is never read as the negation of another order.
      const different = u.ops.flatMap((t, k) =>
        t.isSame(v.ops[k]) ? [] : [k]
      );
      return (
        different.length === 1 &&
        isNegationOf(u.ops[different[0]], v.ops[different[0]])
      );
    }
    case 'Divide':
      return (
        (isNegationOf(u.op1, v.op1) && u.op2.isSame(v.op2)) ||
        (u.op1.isSame(v.op1) && isNegationOf(u.op2, v.op2))
      );
  }
  return false;
}

/**
 * Combine two terms of a sum that hold calls `f(u)` and `f(v)` of one odd or
 * even function, when `v` is the negation of `u` (`isNegationOf()`). The
 * rule of `f(−x)` moves the sign out only of an argument written with a minus
 * sign in front (`negatedArgument()`), and neither `a − b` nor `b − a` is
 * written so. With this rule, `erf(a − b) + erf(b − a)` is `0`,
 * `cos(a − b) − cos(b − a)` is `0` and `sin(c(a − b)) + sin(c(b − a))` is
 * `0`.
 *
 * The call `f(v)` becomes `−f(u)` for an odd `f` and `f(u)` for an even `f`,
 * and the terms are added again. The rule returns the result only when it has
 * fewer terms than the sum: no sign is moved when no term combines, so
 * `sin(1 − x) + sin(x − 2)` is not rewritten.
 *
 * Each call is a factor of a term: the term itself, the operand of a
 * `Negate`, or a factor of a product (`2x·sin(a − b)`).
 *
 * IMPORTANT: Do not call .simplify() on the result, to avoid an infinite
 * recursion.
 */
export function simplifyOddEvenSum(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Add') || x.nops < 2) return undefined;
  const terms = x.ops.map(readTerm);
  const calls = terms.map((t) =>
    t.factors.flatMap((f, k) => (isParityCall(f) ? [k] : []))
  );
  if (calls.filter((c) => c.length > 0).length < 2) return undefined;
  if (x.ops.some(isCollectionShaped)) return undefined;

  // The pairs are quadratic in the number of terms, and this loop does not
  // return to the per-node deadline check of `simplifyExpression()`, so it
  // checks the deadline itself. Each pair is visited once: which of its two
  // calls is rewritten does not change whether the terms combine.
  const ce = x.engine;
  for (const [i, ki] of calls.entries()) {
    if (ki.length > 0) checkDeadline(ce._deadlineFrame);
    for (const k of ki) {
      const fu = terms[i].factors[k];
      if (!isFunction(fu)) continue;
      for (const [j, kj] of calls.entries()) {
        if (j <= i) continue;
        for (const l of kj) {
          const fv = terms[j].factors[l];
          if (!isFunction(fv) || fv.operator !== fu.operator) continue;
          if (!isNegationOf(fu.op1, fv.op1)) continue;
          // Two draws of `Random()` are two independent values.
          if (!isMergeable(x.ops[i]) || !isMergeable(x.ops[j])) continue;
          const replacement = parity(fu.operator) ? fu.neg() : fu;
          const factors = terms[j].factors.map((f, m) =>
            m === l ? replacement : f
          );
          // `mul()` would distribute a number over a sum factor, so that the
          // term no longer combines with the other, which is still factored.
          const product = mulFactoredArray(factors);
          const term = terms[j].negated ? product.neg() : product;
          const value = add(...x.ops.map((t, m) => (m === j ? term : t)));
          if (isFunction(value, 'Add') && value.nops >= x.nops) continue;
          return {
            value,
            because: `${fu.operator}(-x) = ${
              parity(fu.operator) ? '-' : ''
            }${fu.operator}(x) between two terms of a sum`,
          };
        }
      }
    }
  }
  return undefined;
}
