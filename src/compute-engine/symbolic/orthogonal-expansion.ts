import type { Expression } from '../global-types.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import { asSmallInteger } from '../boxed-expression/numerics.js';
import { isLibraryOperator } from '../library-shadowing.js';

const ORTHOGONAL_POLYNOMIALS = new Set([
  'ChebyshevT',
  'ChebyshevU',
  'HermiteH',
  'LegendreP',
  'LaguerreL',
]);

/** The largest degree written out as a polynomial before `Series`, `D` and
 * `Integrate` read it: past it the call stays as it is, so that the expansion
 * does not grow a polynomial with hundreds of terms. */
export const MAX_EXPANDED_ORTHOGONAL_DEGREE = 64;

/**
 * The polynomial of an orthogonal polynomial call of a literal degree
 * `0 ≤ n ≤ MAX_EXPANDED_ORTHOGONAL_DEGREE` (`ChebyshevT(3, x)` is
 * `4x³ − 3x`), and `undefined` for any other call: a degree that is symbolic,
 * negative or not an integer, a host operator of the same name, or a call
 * that the library's evaluation leaves unevaluated. The 3-operand
 * `LegendreP(n, m, x)` is the associated Legendre function, not a
 * polynomial for an odd `m`; its expansion is still its closed form.
 *
 * `Series`, `D` and `Integrate` read their operand without evaluating it, so
 * they see the head, which has no Taylor coefficients, derivative or
 * antiderivative of its own.
 */
export function expandOrthogonalPolynomial(
  e: Expression
): Expression | undefined {
  if (!isFunction(e) || !ORTHOGONAL_POLYNOMIALS.has(e.operator))
    return undefined;
  if (e.nops < 2 || e.nops > 3 || !isLibraryOperator(e, e.operator))
    return undefined;
  const degree = asSmallInteger(e.ops[0]);
  if (degree === null || degree < 0 || degree > MAX_EXPANDED_ORTHOGONAL_DEGREE)
    return undefined;
  const expanded = e.evaluate();
  return isFunction(expanded) && expanded.operator === e.operator
    ? undefined
    : expanded;
}

/** `f` with every orthogonal polynomial call of a literal degree that
 * mentions `x` written as its polynomial; `f` itself when there is none. */
export function expandOrthogonalPolynomials(
  f: Expression,
  x: string
): Expression {
  if (!isFunction(f) || !f.has(x)) return f;
  let changed = false;
  const ops = f.ops.map((op) => {
    const r = expandOrthogonalPolynomials(op, x);
    if (r !== op) changed = true;
    return r;
  });
  const g = changed ? f.engine.function(f.operator, ops) : f;
  return expandOrthogonalPolynomial(g) ?? g;
}
