import type { Expression } from '../global-types.js';
import { isFunction } from './type-guards.js';
import { asExactSmallInteger } from './numerics.js';

/**
 * The parts of a quotient `√P·m/(P·q)`: a square root factor of the
 * numerator whose radicand `P` is a factor of the denominator.
 *
 * `P` is a product of factors `pᵢ` or `pᵢ^kᵢ` (a positive integer `kᵢ`), and
 * the denominator holds each one with an exponent of at least `kᵢ`:
 * `√(a·t)/(a·t²)` has `root = √(a·t)`, `m = []`, `q = [t]` and
 * `bases = [a, t]`. A radicand with no unknowns is not matched: it is left
 * to the rationalization of radicals (`√2/2`).
 *
 * The match is structural only. The rule that rewrites the quotient
 * (`simplifyDivide()`) checks that each base can be divided out.
 */
export type RadicandInDenominator = {
  /** The square root factor `√P` */
  root: Expression;
  /** The other factors of the numerator */
  m: Expression[];
  /** The factors of the denominator that are left after `P` */
  q: Expression[];
  /** The bases of the factors of `P` */
  bases: Expression[];
};

export function matchRadicandInDenominator(
  x: Expression
): RadicandInDenominator | undefined {
  if (!isFunction(x, 'Divide')) return undefined;
  const num = x.op1;
  const denom = x.op2;

  const numFactors = isFunction(num, 'Multiply') ? num.ops : [num];
  const denomFactors = isFunction(denom, 'Multiply') ? denom.ops : [denom];

  for (let k = 0; k < numFactors.length; k++) {
    const root = numFactors[k];
    if (!isFunction(root, 'Sqrt')) continue;
    const radicand = root.op1;
    if (radicand.unknowns.length === 0) continue;

    // The base of each factor of the denominator, and its exponent that the
    // factors of the radicand have not used
    const remaining = denomFactors.map((f) => integerPower(f));

    const radicandFactors = isFunction(radicand, 'Multiply')
      ? radicand.ops
      : [radicand];
    const bases: Expression[] = [];
    let matched = true;
    for (const p of radicandFactors) {
      const [base, n] = integerPower(p);
      const j = remaining.findIndex(([b, e]) => e >= n && b.isSame(base));
      if (j < 0) {
        matched = false;
        break;
      }
      remaining[j] = [remaining[j][0], remaining[j][1] - n];
      bases.push(base);
    }
    if (!matched) continue;

    return {
      root,
      m: numFactors.filter((_, i) => i !== k),
      q: remaining
        .filter(([, n]) => n > 0)
        .map(([base, n]) => (n === 1 ? base : base.pow(n))),
      bases,
    };
  }
  return undefined;
}

/** `[b, n]` for a factor `b^n` with an exact positive integer `n`, and
 * `[f, 1]` for any other factor `f`, a power with another exponent included.
 * A float exponent (`c^{2.0}`) is not read as an integer: the factor is
 * rebuilt from `[b, n]`, and the float would become the exact `2`. */
function integerPower(f: Expression): [Expression, number] {
  if (!isFunction(f, 'Power')) return [f, 1];
  const n = asExactSmallInteger(f.op2);
  if (n === null || n <= 0) return [f, 1];
  return [f.op1, n];
}
