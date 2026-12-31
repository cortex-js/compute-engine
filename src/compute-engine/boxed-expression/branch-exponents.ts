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
import { typeFromSymbolTypes, typeWithFacts } from './constraint-subject.js';
import { isLibraryOperator } from '../library-shadowing.js';
import {
  intervalOfType,
  type Interval,
} from '../numerics/interval-arithmetic.js';
import {
  collectionElementType,
  unionMembers,
} from '../../common/type/utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import type { BoxedType } from '../../common/type/boxed-type.js';
import type { Type } from '../../common/type/types.js';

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
 * Can `e^(b·ln a)` be written `a^b`? For a base that is not positive, `a^b`
 * is the principal value only when `b` is an integer or has an even
 * denominator: `(-8)^(1/3)` is -2, and `e^(ln(-8)/3)` is `1 + 1.73i`. A base
 * whose sign is not known keeps the rewrite. An exponent that is neither an
 * integer nor a rational is declined for a base that is not positive.
 */
export function canWritePowerOfLog(a: Expression, b: Expression): boolean {
  if (a.isNonPositive !== true) return true;
  if (b.isInteger === true) return true;
  const r = branchExponent(b);
  if (r === undefined) return false;
  const reduced = reducedRational(r);
  return isInteger(reduced) || isPrincipal(reduced);
}

/** An operand of a function and the interval where it must be for the function
 * to be real. A negative index counts from the last operand, and `outside`
 * takes the values that are not between `lo` and `hi`. */
type RealDomain = { index: number; lo: number; hi: number; outside?: true };

const FIRST_NON_NEGATIVE: RealDomain[] = [{ index: 0, lo: 0, hi: Infinity }];
const LAST_NON_NEGATIVE: RealDomain[] = [{ index: -1, lo: 0, hi: Infinity }];
const ALL_NON_NEGATIVE = [...FIRST_NON_NEGATIVE, ...LAST_NON_NEGATIVE];
const TAIL_NON_NEGATIVE: RealDomain[] = [
  { index: 1, lo: 0, hi: Infinity },
  ...LAST_NON_NEGATIVE,
];
const LAST_AT_MOST_ONE: RealDomain[] = [{ index: -1, lo: -Infinity, hi: 1 }];
const FIRST_IN_UNIT_INTERVAL: RealDomain[] = [{ index: 0, lo: 0, hi: 1 }];
const FIRST_WITHIN_ONE: RealDomain[] = [{ index: 0, lo: -1, hi: 1 }];
const FIRST_BEYOND_ONE: RealDomain[] = [
  { index: 0, lo: -1, hi: 1, outside: true },
];

/** The first double above `-1/e`: `-1/Math.E` is below the branch point, where
 * `W` is not real. */
const LAMBERT_W_BRANCH_POINT = -0.3678794411714423;

/**
 * The functions that are not real for some real operands, with a domain where
 * they are real. `Power` and `Root` are not here, because their domain depends
 * on the exponent (`isNonRealForRealOperands()`).
 */
const REAL_DOMAINS: ReadonlyMap<string, RealDomain[]> = new Map([
  ['Sqrt', FIRST_NON_NEGATIVE],
  ['Ln', ALL_NON_NEGATIVE],
  // The second operand is the base: `log_b(x)` is `ln(x)/ln(b)`
  ['Log', ALL_NON_NEGATIVE],
  ['LogGamma', FIRST_NON_NEGATIVE],
  ['LogBarnesG', FIRST_NON_NEGATIVE],
  ['LogIntegral', FIRST_NON_NEGATIVE],
  ['CosIntegral', FIRST_NON_NEGATIVE],
  ['CoshIntegral', FIRST_NON_NEGATIVE],
  ['AGM', ALL_NON_NEGATIVE],
  ['LambertW', [{ index: 0, lo: LAMBERT_W_BRANCH_POINT, hi: Infinity }]],
  ['Arcsin', FIRST_WITHIN_ONE],
  ['Arccos', FIRST_WITHIN_ONE],
  ['Artanh', FIRST_WITHIN_ONE],
  ['Arcsec', FIRST_BEYOND_ONE],
  ['Arccsc', FIRST_BEYOND_ONE],
  ['Arcoth', FIRST_BEYOND_ONE],
  ['Arcosh', [{ index: 0, lo: 1, hi: Infinity }]],
  ['Arsech', FIRST_IN_UNIT_INTERVAL],
  ['InverseHaversine', FIRST_IN_UNIT_INTERVAL],
  ['BesselJ', LAST_NON_NEGATIVE],
  ['BesselI', LAST_NON_NEGATIVE],
  ['BesselK', LAST_NON_NEGATIVE],
  ['BesselY', LAST_NON_NEGATIVE],
  ['ExpIntegralE', LAST_NON_NEGATIVE],
  ['HurwitzZeta', LAST_NON_NEGATIVE],
  ['StieltjesGamma', LAST_NON_NEGATIVE],
  // The operand is the parameter `m`
  ['EllipticK', LAST_AT_MOST_ONE],
  ['EllipticE', LAST_AT_MOST_ONE],
  ['EllipticF', LAST_AT_MOST_ONE],
  ['EllipticPi', LAST_AT_MOST_ONE],
  ['PolyLog', LAST_AT_MOST_ONE],
  ['Hypergeometric2F1', LAST_AT_MOST_ONE],
  // The incomplete functions `Γ(s, x)` and `Γ(s, x, y)`
  ['Gamma', TAIL_NON_NEGATIVE],
  ['GammaRegularized', TAIL_NON_NEGATIVE],
  ['LerchPhi', [{ index: 0, lo: -Infinity, hi: 1 }, ...LAST_NON_NEGATIVE]],
]);

/** What the proofs of one walk found, so that the walk reads a shared operand
 * once. It is valid only while the hidden values stay the same. */
export type DomainFacts = {
  types: Map<Expression, BoxedType>;
  nonNegative: Map<Expression, boolean>;
};

export function newDomainFacts(): DomainFacts {
  return { types: new Map(), nonNegative: new Map() };
}

/**
 * Is `x` a function that is not real for some real values of its operands,
 * such as a logarithm, an even root or an arcsine? Operands that are known to
 * be in the domain where the function is real (`ln(|x|)`) give `false`. Only
 * the function itself is tested, not its operands.
 *
 * Without `facts`, each operand is read with the values of its variables
 * hidden. A caller that walks an expression hides the values once for the whole
 * walk, and gives `facts`.
 */
export function isNonRealForRealOperands(
  x: Expression & FunctionInterface,
  facts?: DomainFacts
): boolean {
  if (x.nops === 0) return false;
  const proves: Proof = (op, pred) =>
    facts
      ? pred(op, facts)
      : staticallyTrue(op, (y) => pred(y, newDomainFacts()));

  let domains = REAL_DOMAINS.get(x.operator);
  if (x.operator === 'Power' || x.operator === 'Root') {
    const r = branchExponent(x.op2);
    if (r === undefined) {
      // `x^s` is not real for `s = 1/2`
      if (x.operator === 'Power' && proves(x.op2, isIntegerIfFinite))
        return false;
    } else if (
      isZero(r) ||
      !isPrincipal(reducedRational(x.operator === 'Root' ? inverse(r) : r))
    )
      return false;
    domains = FIRST_NON_NEGATIVE;
  }
  if (domains === undefined || !isLibraryOperator(x)) return false;
  return !domainsForOrder(x, domains, proves).every((domain) =>
    proves(x.ops.at(domain.index)!, (op, facts) =>
      isInDomain(op, domain, facts)
    )
  );
}

/** Does `pred` hold for the operand `op`, for all the values of its
 * variables? */
type Proof = (
  op: Expression,
  pred: (op: Expression, facts: DomainFacts) => boolean
) => boolean;

/** The domains of the call `x`, whose table entry is `domains`: the order of a
 * function (`n` in `J_n(x)`) can make it real for more operands, or for none. */
function domainsForOrder(
  x: Expression & FunctionInterface,
  domains: RealDomain[],
  proves: Proof
): RealDomain[] {
  const isInteger = (n: Expression) => proves(n, isIntegerIfFinite);
  const isNonPositiveInteger = (n: Expression) =>
    isInteger(n) &&
    proves(n, (y, facts) =>
      isInDomain(y, { index: 0, lo: -Infinity, hi: 0 }, facts)
    );
  switch (x.operator) {
    case 'Gamma':
    case 'GammaRegularized':
      // `Γ(s)` is real, and `Γ(n, x)` is a polynomial times `e^(-x)`
      return x.nops === 1 ||
        (isInteger(x.op1) &&
          proves(x.op1, (y, facts) =>
            isInDomain(y, { index: 0, lo: 1, hi: Infinity }, facts)
          ))
        ? []
        : domains;
    case 'BesselJ':
    case 'BesselI':
    case 'HurwitzZeta':
      return isInteger(x.op1) ? [] : domains;
    case 'LerchPhi':
      return isInteger(x.op2) ? domains.slice(0, 1) : domains;
    case 'PolyLog':
    case 'ExpIntegralE':
      return isNonPositiveInteger(x.op1) ? [] : domains;
    case 'Hypergeometric2F1':
      // The series ends: a polynomial in the last operand
      return isNonPositiveInteger(x.op1) || isNonPositiveInteger(x.op2)
        ? []
        : domains;
    case 'LambertW':
      if (x.nops === 1 || x.op2.isSame(0)) return domains;
      // Only the branches 0 and -1 have real values
      return [
        { index: 0, lo: LAMBERT_W_BRANCH_POINT, hi: 0 },
        { index: 1, lo: -1, hi: -1 },
      ];
  }
  return domains;
}

/** Is `x` an integer, or not a finite number? */
function isIntegerIfFinite(x: Expression, facts: DomainFacts): boolean {
  return x.isInteger === true || isSubtype(finiteType(x, facts), 'integer');
}

/** Is `x` a function that is real for each complex operand? Its type does not
 * tell it when the type of an operand admits `NaN`. */
export function isRealForComplexOperands(
  x: Expression & FunctionInterface
): boolean {
  return (
    ['Abs', 'Real', 'Imaginary', 'Argument'].includes(x.operator) &&
    isLibraryOperator(x)
  );
}

/** The type of `x` without `NaN` and the infinities, when its symbols are
 * finite. */
function finiteType(x: Expression, facts: DomainFacts): Type {
  return finitePart(typeFromSymbolTypes(x, finiteRealType, facts.types).type);
}

/** Is `x` in the domain, or not a finite number? */
function isInDomain(
  x: Expression,
  domain: RealDomain,
  facts: DomainFacts
): boolean {
  const { lo, hi, outside } = domain;
  if (lo === 0 && hi === Infinity) return isNonNegativeIfFinite(x, facts);
  const interval = finiteInterval(x, facts);
  if (interval === undefined) return false;
  if (outside) return interval.lo >= hi || interval.hi <= lo;
  return interval.lo >= lo && interval.hi <= hi;
}

/** Is `x` not negative, or not a finite number? The type of `1/p`, with `p` not
 * negative, has no sign because of the pole at 0, so the operands of a sum, a
 * product, a quotient and a square root are tested too. */
function isNonNegativeIfFinite(x: Expression, facts: DomainFacts): boolean {
  const known = facts.nonNegative.get(x);
  if (known !== undefined) return known;
  let result = x.isNonNegative === true;
  if (!result) {
    const interval = finiteInterval(x, facts);
    result = interval !== undefined && interval.lo >= 0;
  }
  if (!result && isFunction(x) && x.nops > 0 && isLibraryOperator(x))
    result =
      ['Add', 'Multiply', 'Divide', 'Sqrt'].includes(x.operator) &&
      x.ops.every((op) => isNonNegativeIfFinite(op, facts));
  facts.nonNegative.set(x, result);
  return result;
}

/** The interval of the finite values of `x`, or of its elements when `x` is a
 * list, because a function of a list applies to each element. */
function finiteInterval(
  x: Expression,
  facts: DomainFacts
): Readonly<Interval> | undefined {
  const type = typeFromSymbolTypes(x, finiteRealType, facts.types).type;
  return intervalOfType(finitePart(collectionElementType(type) ?? type));
}

/** The type of the symbol `x` without `NaN` and the infinities. The type
 * `number` is read as `real`, as `isEligibleRealRewrite()` reads it. */
function finiteRealType(x: Expression): BoxedType {
  const type = typeWithFacts(x);
  if (type.type === 'number') return x.engine.type('real');
  const finite = finitePart(type.type);
  return finite === type.type ? type : x.engine.type(finite);
}

/** `t` without its members `NaN` and the infinities, or `t` when it has no
 * other member. */
function finitePart(t: Type): Type {
  const members = unionMembers(t);
  const finite = members.filter(
    (m) => !isSubtype(m, 'nan') && !isSubtype(m, 'infinity')
  );
  if (finite.length === 0 || finite.length === members.length) return t;
  return finite.length === 1 ? finite[0] : { kind: 'union', types: finite };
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
