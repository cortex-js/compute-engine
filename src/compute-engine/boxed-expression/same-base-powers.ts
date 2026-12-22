import type { Expression } from '../global-types.js';
import { isCollectionShaped } from '../collection-utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { typeMayHoldMatrix } from './matrix-operand.js';
import { isFunction, isNumber } from './type-guards.js';

/** The factors of a product or a quotient that are powers of one base. */
export type SameBasePowers = {
  base: Expression;
  /** The exponent of each factor, as it is written in its product */
  exponents: Expression[];
  factors: Expression[];
  /** For each factor, true when it is a factor of the denominator */
  inDenominator: boolean[];
};

type Factors = { num: Expression[]; den: Expression[] };

function isCall(
  x: Expression,
  name: string
): x is Expression & { readonly ops: ReadonlyArray<Expression> } {
  return isFunction(x, name) && isLibraryOperator(x, name);
}

/**
 * The factors of a product or a quotient. A minus sign is a factor `-1`: the
 * canonical form of `-r^n/r^2` is the quotient of `-r^n` by `r^2`.
 */
function factorsOf(x: Expression): Factors | undefined {
  if (isCall(x, 'Negate')) {
    const parts = factorsOf(x.ops[0]);
    return parts && { ...parts, num: [x.engine.NegativeOne, ...parts.num] };
  }
  const factors = (y: Expression): Expression[] => {
    if (isCall(y, 'Negate'))
      return [y.engine.NegativeOne, ...factors(y.ops[0])];
    return isCall(y, 'Multiply') ? [...y.ops] : [y];
  };
  if (isCall(x, 'Divide'))
    return { num: factors(x.ops[0]), den: factors(x.ops[1]) };
  if (isCall(x, 'Multiply')) return { num: [...x.ops], den: [] };
  return undefined;
}

/**
 * The groups of two or more factors of `x`, a product or a quotient with or
 * without a minus sign, that are powers of one base, with at least one exponent
 * that is not a number literal: `r^n/r^2` has one group, of base `r`. The powers
 * with literal exponents only (`r^5/r^2`) are combined by the arithmetic of a
 * product and are not listed.
 *
 * The match is structural only: the caller checks that the powers of a group
 * can be combined. A product or a quotient with a factor that is or may be a
 * collection has no group, because the product of matrices is not commutative.
 */
export function sameBasePowers(x: Expression): SameBasePowers[] {
  const parts = factorsOf(x);
  if (parts === undefined) return [];

  const groups: SameBasePowers[] = [];
  const all = [...parts.num, ...parts.den];
  // Most sums have no power with a symbolic exponent
  if (!all.some((f) => isFunction(f, 'Power') && !isNumber(f.op2))) return [];
  if (all.some((f) => isCollectionShaped(f) || typeMayHoldMatrix(f))) return [];

  all.forEach((factor, i) => {
    // A number literal is a coefficient, not a base
    if (isNumber(factor)) return;
    const [base, exponent] = isCall(factor, 'Power')
      ? factor.ops
      : [factor, factor.engine.One];
    let group = groups.find((g) => g.base.isSame(base));
    if (group === undefined) {
      group = { base, exponents: [], factors: [], inDenominator: [] };
      groups.push(group);
    }
    group.exponents.push(exponent);
    group.factors.push(factor);
    group.inDenominator.push(i >= parts.num.length);
  });

  return groups.filter(
    (g) => g.factors.length > 1 && g.exponents.some((e) => !isNumber(e))
  );
}

/**
 * `x`, a product or a quotient, with one power in place of each group of
 * `sameBasePowers()` that `canCombine` accepts: `a·r^n/(b·r^2)` is
 * `a·r^(n-2)/b`. The result is `undefined` when no group is combined.
 *
 * The power is a factor of the numerator, unless every factor of the group is
 * in the denominator.
 *
 * `addExponents` makes the sum of the exponents. It is a parameter because
 * `add()` cannot be imported here: `arithmetic-add.ts` imports `compare.ts`,
 * which imports this file.
 */
export function combineSameBasePowers(
  x: Expression,
  canCombine: (group: SameBasePowers) => boolean,
  addExponents: (exponents: Expression[]) => Expression
): Expression | undefined {
  const groups = sameBasePowers(x).filter(canCombine);
  if (groups.length === 0) return undefined;

  const ce = x.engine;
  const { num, den } = factorsOf(x)!;
  const combined = new Set(groups.flatMap((g) => g.factors));
  const newNum = num.filter((f) => !combined.has(f));
  const newDen = den.filter((f) => !combined.has(f));
  for (const { base, exponents, inDenominator } of groups) {
    const onlyInDenominator = inDenominator.every((d) => d);
    const exponent = addExponents(
      exponents.map((e, i) =>
        inDenominator[i] && !onlyInDenominator ? e.neg() : e
      )
    );
    (onlyInDenominator ? newDen : newNum).push(base.pow(exponent));
  }

  const product = (factors: Expression[]) =>
    factors.length === 0
      ? ce.One
      : factors.length === 1
        ? factors[0]
        : ce.function('Multiply', factors);
  return newDen.length === 0
    ? product(newNum)
    : ce.function('Divide', [product(newNum), product(newDen)]);
}
