import type { Expression, RuleStep } from '../global-types.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import {
  dividesByForm,
  isOnExtendedRealLine,
  isSymbolicInteger,
} from '../boxed-expression/operand-facts.js';

/** The rounding functions that return an integer operand unchanged. */
const ROUNDING = new Set(['Floor', 'Ceil', 'Round', 'Truncate']);

/**
 * The integer terms of the sum `x` and its other terms, when it has both;
 * otherwise `undefined`. An integer term is one that its type proves to be an
 * integer (a number literal, a symbol declared `integer`).
 */
function splitIntegerTerms(
  x: Expression
): { integers: Expression[]; rest: Expression } | undefined {
  if (!isFunction(x, 'Add')) return undefined;
  const integers: Expression[] = [];
  const others: Expression[] = [];
  for (const term of x.ops)
    (term.isInteger === true ? integers : others).push(term);
  if (integers.length === 0 || others.length === 0) return undefined;
  const rest =
    others.length === 1 ? others[0] : x.engine.function('Add', others);
  return { integers, rest };
}

/**
 * Rules of `simplify()` for an operand with a fact that its type, its sign or
 * its form proves.
 *
 * The first group gives the result of `evaluate()` for the same expression
 * (`boxed-expression/operand-facts.ts`): `Floor`, `Ceil`, `Round` and
 * `Truncate` of an integer are the integer and its `Fract` is 0; `Real` and
 * `Conjugate` of a real are the real and its `Imaginary` is 0; `Divides(a, b)`
 * is `True` when the form of `b` shows a multiple of `a`.
 *
 * The second group is a change of form, which `evaluate()` does not make: an
 * integer term leaves `Floor` and `Ceil` (`Floor(x + n) = Floor(x) + n` for
 * every real `x` and integer `n`) and is dropped from `Fract`
 * (`Fract(x + n) = Fract(x)`). `Round` and `Truncate` are not in this group:
 * `Round(x + n)` differs from `Round(x) + n` at a tie when ties go to the even
 * integer, and `Truncate(x + n)` differs from `Truncate(x) + n` when `x` and
 * `x + n` have opposite signs (`Truncate(-1/2 + 1)` is 0, `Truncate(-1/2) + 1`
 * is 1).
 */
export function simplifyOperandFacts(x: Expression): RuleStep | undefined {
  if (!isFunction(x)) return undefined;
  const op = x.operator;
  const ce = x.engine;

  if (x.nops === 1) {
    const operand = x.op1;
    if (ROUNDING.has(op)) {
      if (isSymbolicInteger(operand))
        return { value: operand, because: `${op} of an integer` };
      if (op !== 'Floor' && op !== 'Ceil') return undefined;
      const split = splitIntegerTerms(operand);
      if (split === undefined) return undefined;
      return {
        value: ce.function('Add', [
          ce.function(op, [split.rest]),
          ...split.integers,
        ]),
        because: `an integer term leaves ${op}`,
      };
    }
    if (op === 'Fract') {
      if (isSymbolicInteger(operand))
        return { value: ce.Zero, because: 'Fract of an integer' };
      const split = splitIntegerTerms(operand);
      if (split === undefined) return undefined;
      return {
        value: ce.function('Fract', [split.rest]),
        because: 'an integer term leaves Fract',
      };
    }
    if (op === 'Real' || op === 'Conjugate')
      return isOnExtendedRealLine(operand)
        ? { value: operand, because: `${op} of a real` }
        : undefined;
    if (op === 'Imaginary')
      return isOnExtendedRealLine(operand)
        ? { value: ce.Zero, because: 'Imaginary of a real' }
        : undefined;
    return undefined;
  }

  if (op === 'Divides' && x.nops === 2) {
    const [a, b] = x.ops;
    if (a.isInteger !== true || b.isInteger !== true) return undefined;
    if (!dividesByForm(a, b)) return undefined;
    return { value: ce.True, because: 'a factor divides a product' };
  }
  return undefined;
}
