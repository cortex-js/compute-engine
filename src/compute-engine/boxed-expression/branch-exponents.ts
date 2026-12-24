import type { Expression, FunctionInterface } from '../global-types.js';
import type { Rational } from '../numerics/types.js';
import {
  add,
  inverse,
  isInteger,
  isNeg,
  isZero,
  mul,
  neg,
  reducedRational,
} from '../numerics/rationals.js';
import {
  realPowerBranchTerms,
  realPowerReconstructionDigits,
} from '../numerics/real-power.js';
import type { NumericValue } from '../numeric-value/types.js';
import { exactRationalExponent } from './numerics.js';
import { staticallyTrue } from './static-fact.js';
import { isFunction, isNumber } from './type-guards.js';
import { isEligibleRealRewrite } from '../function-properties/index.js';

// A power of a negative real base with a rational exponent has one of two
// values, selected by the denominator of the reduced exponent:
//
// - an odd denominator (an integer included): the real root. `(-8)^(2/3)`
//   is `4`;
// - an even denominator: the principal value, `|x|^s·e^(iπs)`. `(-8)^(1/2)`
//   is `2.83i`.
//
// So the exponents of two powers of a base that can be negative cannot always
// be added: `x^(1/2)·x^(2/3)` is not `x^(7/6)`, and `x^(1/2)·x^(1/6)` is the
// principal value with the exponent 2/3, which `x^(2/3)` is not. The functions
// of this file give the exponents that keep the value. For a base that is not
// real every power is the principal value, and these exponents are correct
// too, because their sum does not change.

const HALF: Rational = [1, 2];

/** Is the power with the exponent `r`, a reduced rational, the principal
 * value for a negative base? */
function isPrincipal(r: Rational): boolean {
  const q = BigInt(r[1]);
  return q !== 0n && q % 2n === 0n;
}

/**
 * Two exponents with an even denominator and the sign of `s`, whose sum is
 * `s`. `s` is a reduced rational with an odd denominator, and not an integer.
 * The product of the two powers is the principal value with the exponent `s`,
 * which one power cannot write: `2/3` gives `1/2` and `1/6`, and `1/3` gives
 * `1/6` and `1/6`.
 */
function splitPrincipal(s: Rational): Rational[] {
  const [p, q] = [BigInt(s[0]), BigInt(s[1])];
  const size: Rational =
    2n * (p < 0n ? -p : p) > q ? HALF : reducedRational([1n, 2n * q]);
  const first = isNeg(s) ? neg(size) : size;
  return [first, reducedRational(add(s, neg(first)))];
}

/** The number in `[0, 1)`, or in `(-1, 0]` when `negative` is true, that
 * differs from `r` by an integer. */
function fractionalPart(r: Rational, negative: boolean): Rational {
  const [p, q] = [BigInt(r[0]), BigInt(r[1])];
  const n = ((p % q) + q) % q;
  return reducedRational([negative && n !== 0n ? n - q : n, q]);
}

/**
 * The exponents of the powers whose product is the product of the powers of
 * one base with the exponents `exponents`, for a base that can be negative.
 * The result has one exponent when the exponents can be added, and at most
 * three.
 *
 * The result depends only on the sum of the exponents and on the sum, modulo
 * 1, of the ones with an even denominator, so it is the same for every order
 * and grouping of the factors: `x·x^(1/2)·x^(2/3)` and `x^(3/2)·x^(2/3)` both
 * have the exponents `5/3` and `1/2`.
 */
export function combinedExponents(
  exponents: ReadonlyArray<Rational>
): Rational[] {
  let total: Rational = [0, 1];
  let principal: Rational = [0, 1];
  for (const e of exponents) {
    const r = reducedRational(e);
    total = reducedRational(add(total, r));
    if (isPrincipal(r)) principal = reducedRational(add(principal, r));
  }
  // The exponent of `Root(x, 0)` has the denominator 0
  if (BigInt(total[1]) === 0n) return [total];

  // The integer part of the principal exponent goes to the other power, since
  // a power with an integer exponent has the same value in both conventions.
  // With the sign of the sum, no factor gets a pole at 0 when all the
  // exponents are positive.
  principal = fractionalPart(principal, isNeg(total));
  if (isZero(principal)) return [total];

  const principalPowers = (r: Rational): Rational[] =>
    isPrincipal(r) ? [r] : splitPrincipal(r);

  const real = reducedRational(add(total, neg(principal)));
  if (isInteger(real)) return principalPowers(total);
  return [real, ...principalPowers(principal)];
}

/**
 * The exponents of the powers whose product is `(x^inner)^outer`, for a base
 * `x` that can be negative, when `outer` is an integer or `inner` is the
 * exponent `1/k` of a root. The result has two exponents when
 * `(x^inner)^outer` is not `x^(inner·outer)`: at -8, `(x^(1/6))^2` is the
 * principal value `1 + 1.73i`, and `x^(1/3)` is -2.
 *
 * The result is `undefined` when `(x^inner)^outer` is not a product of powers
 * of `x`: `√(∛x)` is `√2·i` at -8, and `x^(1/6)` is `1.22 + 0.71i`.
 */
export function nestedExponents(
  inner: Rational,
  outer: Rational
): Rational[] | undefined {
  const [r, s] = [reducedRational(inner), reducedRational(outer)];
  const product = reducedRational(mul(r, s));
  if (isPrincipal(r))
    return isPrincipal(product) || isInteger(product)
      ? [product]
      : splitPrincipal(product);
  // The real root of a negative number is negative, so its power has the
  // convention of `outer`
  return isPrincipal(s) ? undefined : [product];
}

/**
 * The exponent `x` as a rational, to find the value of its power for a
 * negative base. A float is read as the evaluation of the power reads it
 * (`realPowerBranchTerms()`): `x^(5/6)` has a float exponent after `N()`.
 * `undefined` for an exponent that is not a number or not a rational.
 */
export function branchExponent(x: Expression): Rational | undefined {
  const exact = exactRationalExponent(x);
  if (exact !== undefined || !isNumber(x) || x.isComplex) return exact;
  if (Number.isInteger(x.re)) return [x.re, 1];
  return realPowerBranchTerms(
    undefined,
    x.re,
    realPowerReconstructionDigits(x.engine.precision)
  );
}

/**
 * Can the powers of `base` with the exponents `exponents` be written as one
 * power with the sum of the exponents? Only the rational exponents are
 * tested: a symbolic exponent has no known denominator.
 */
export function canAddExponents(
  base: Expression,
  exponents: ReadonlyArray<Expression>
): boolean {
  const rationals = exponents
    .map(branchExponent)
    .filter((r) => r !== undefined);
  return (
    combinedExponents(rationals).length === 1 ||
    staticallyTrue(base, (x) => x.isNonNegative)
  );
}

/**
 * Can `(base^inner)^n`, with an integer `n`, be written `base^(inner·n)`?
 * See `nestedExponents()`. An exponent that is not a rational is accepted,
 * because its denominator is not known. The caller reads `inner` with
 * `branchExponent()`.
 */
export function canMultiplyExponents(
  base: Expression,
  inner: Rational | undefined,
  n: Expression
): boolean {
  if (inner === undefined || isInteger(reducedRational(inner))) return true;
  const m = branchExponent(n);
  return (
    m === undefined ||
    nestedExponents(inner, m)?.length === 1 ||
    staticallyTrue(base, (x) => x.isNonNegative)
  );
}

/**
 * Can `x` have a non-real value for real values of its variables? A symbol
 * that is not declared stands for a real number, but `ln(x)`, `√x` and
 * `x^(3/2)` are not real for a negative `x`, also when their type is
 * `number`. An operand of a part that is real (`|ln(x)|`) does not count.
 */
export function mayBeNonReal(x: Expression): boolean {
  if (!isEligibleRealRewrite(x)) return true;
  const seen = new Set<Expression>();
  const visit = (x: Expression): boolean => {
    if (!isFunction(x) || x.isExtendedReal === true || seen.has(x))
      return false;
    seen.add(x);
    return isNonRealBelowZero(x) || x.ops.some(visit);
  };
  return visit(x);
}

/** Is `x` a logarithm or a principal power whose first operand can be
 * negative? */
function isNonRealBelowZero(x: Expression & FunctionInterface): boolean {
  if (x.nops === 0) return false;
  if (x.operator === 'Power' || x.operator === 'Root') {
    const r = branchExponent(x.op2);
    if (r === undefined) {
      // `x^s` is not real for `s = 1/2`
      if (x.operator === 'Power' && staticallyTrue(x.op2, (y) => y.isInteger))
        return false;
    } else if (
      isZero(r) ||
      !isPrincipal(reducedRational(x.operator === 'Root' ? inverse(r) : r))
    )
      return false;
  } else if (x.operator === 'Log')
    // The second operand is the base: `log_b(x)` is `ln(x)/ln(b)`
    return !x.ops.every((op) => staticallyTrue(op, (y) => y.isNonNegative));
  else if (x.operator !== 'Sqrt' && x.operator !== 'Ln') return false;
  return !staticallyTrue(x.op1, (y) => y.isNonNegative);
}

/**
 * Is `(coef·rest)^e`, with `e` not an integer, a different value from
 * `coef^e·rest^e` for some value of `rest`, because `coef` is not real? For
 * `x = -1`, `√(i·x)` is `√(-i)`, and `√i·√x` is `-√(-i)`. The two are the same
 * when `rest` is not negative. The sign of `rest` is read from what an
 * assignment cannot change. The infinity `~oo` has no direction, so it is
 * taken out for any `rest`.
 */
export function keepsComplexFactor(
  coef: NumericValue,
  rest: Expression
): boolean {
  return (
    coef.isComplex &&
    !coef.isComplexInfinity &&
    !staticallyTrue(rest, (x) => x.isNonNegative)
  );
}

/** Can `Root(Root(base, m), n)` be written `Root(base, m·n)`? See
 * `nestedExponents()`. An index that is not an exact rational is accepted. */
export function canNestRoots(
  base: Expression,
  m: Expression,
  n: Expression
): boolean {
  const [r, s] = [exactRationalExponent(m), exactRationalExponent(n)];
  return (
    r === undefined ||
    s === undefined ||
    nestedExponents(inverse(r), inverse(s))?.length === 1 ||
    staticallyTrue(base, (x) => x.isNonNegative)
  );
}
