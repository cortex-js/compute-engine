import type { Expression, RuleStep } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isConstantThatMayBeZero } from '../boxed-expression/maybe-zero.js';
import { MPoly } from '../boxed-expression/multivariate-poly.js';
import {
  asExactSmallInteger,
  asRational,
} from '../boxed-expression/numerics.js';
import { checkDeadline } from '../../common/interruptible.js';

/** The most nodes of a sum that the rule reads. */
const MAX_NODES = 2_000;

/** The largest exponent, in absolute value, of a power that the rule expands. */
const MAX_EXPONENT = 64;

/** The most products of two monomials that one proof computes. It bounds the
 * time of the proof: a sum that needs more is left as it is. */
const MAX_PRODUCTS = 50_000;

/** The most terms of the quotient of two denominators. */
const MAX_QUOTIENT_TERMS = 500;

/** The prime 2^61 − 1, the modulus of the test at one point. */
const PRIME = 2n ** 61n - 1n;

/** Thrown when the sum is not a quotient of polynomials that this file can
 * compute (a decimal number, a list, too many products). */
class Unsupported extends Error {}

/** `num/den`, where `den` is not the zero polynomial. */
type Quotient = { num: MPoly; den: MPoly };

/**
 * Replace a sum of quotients by 0 when it is the zero rational function:
 * `1/(x − 1) − (x + 1)/(x² − 1)` is `0`.
 *
 * A subexpression that is not arithmetic (`cos(u)`, `√x`) is an unknown of the
 * rational function. The numerator of the sum over one denominator is then the
 * zero polynomial, so the result needs no assumption on the unknowns, except
 * at the points where a denominator is 0.
 *
 * The value of the sum is first computed at one point, in the integers modulo a
 * prime. That test takes a time proportional to the size of the sum, and a sum
 * that is not 0 almost never passes it. The polynomials, whose cost is much
 * higher, are computed only for a sum that passes, and they are the proof.
 */
export function simplifyZeroRationalSum(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Add') || !x.ops.some(hasDenominator)) return undefined;
  try {
    const sum = new RationalSum();
    if (sum.valueAtPoint(x) !== 0n) return undefined;
    if (!sum.quotient(x).num.isZero()) return undefined;
  } catch (e) {
    if (e instanceof Unsupported) return undefined;
    throw e;
  }
  return {
    value: x.engine.Zero,
    because: 'put quotients over one denominator',
  };
}

/** True when the arithmetic operators at the top of `expr` hold a quotient or a
 * power with a negative exponent. */
function hasDenominator(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'Divide':
      return true;
    case 'Power':
      return (asExactSmallInteger(expr.op2) ?? 0) < 0;
    case 'Add':
    case 'Multiply':
    case 'Negate':
      return expr.ops.some(hasDenominator);
  }
  return false;
}

/** Throw when a quotient by `den` may be undefined for every value of the
 * unknowns: `0/z` is not 0 when `z` is a constant of value 0. */
function checkDenominator(den: Expression): void {
  if (isConstantThatMayBeZero(den) || hasFactorOfUnknownSign(den))
    throw new Unsupported();
}

/** True when a factor of `expr` is a sum or a call with no unknowns that is
 * not known to be positive or negative: `ln(6) − ln(2) − ln(3)` is 0. */
function hasFactorOfUnknownSign(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'Multiply':
    case 'Divide':
    case 'Negate':
      return expr.ops.some(hasFactorOfUnknownSign);
    case 'Power':
    case 'Sqrt':
    case 'Root':
      return hasFactorOfUnknownSign(expr.op1);
  }
  return (
    expr.unknowns.length === 0 &&
    expr.isPositive !== true &&
    expr.isNegative !== true
  );
}

class RationalSum {
  /** The unknowns, by their hash. Two unknowns can have the same hash. */
  private readonly atoms = new Map<
    number,
    { expr: Expression; index: number }[]
  >();
  /** The value of each unknown at the point of the test. */
  private readonly point: bigint[] = [];
  private names: string[] = [];
  private nodes = 0;
  private products = 0;

  /** The value of `expr` modulo `PRIME`. It is called first, and finds the
   * unknowns. */
  valueAtPoint(expr: Expression): bigint {
    const value = this.modularValue(expr);
    this.names = this.point.map((_, i) => `x${i}`);
    return value;
  }

  private modularValue(expr: Expression): bigint {
    if (++this.nodes > MAX_NODES) throw new Unsupported();
    if (isNumber(expr)) {
      const [num, den] = rational(expr);
      return modulo(num * modularInverse(den));
    }
    if (isFunction(expr)) {
      switch (expr.operator) {
        case 'Add':
          return modulo(
            expr.ops.reduce((sum, op) => sum + this.modularValue(op), 0n)
          );
        case 'Multiply':
          return expr.ops.reduce(
            (product, op) => modulo(product * this.modularValue(op)),
            1n
          );
        case 'Negate':
          return modulo(-this.modularValue(expr.op1));
        case 'Divide':
          checkDenominator(expr.op2);
          return modulo(
            this.modularValue(expr.op1) *
              modularInverse(this.modularValue(expr.op2))
          );
        case 'Power': {
          const n = asExactSmallInteger(expr.op2);
          if (n === null) break;
          if (Math.abs(n) > MAX_EXPONENT) throw new Unsupported();
          // `x^0` is not 1 at every point; canonicalization decides it.
          if (n === 0) throw new Unsupported();
          if (n < 0) checkDenominator(expr.op1);
          const base = this.modularValue(expr.op1);
          return modularPower(n < 0 ? modularInverse(base) : base, Math.abs(n));
        }
      }
    }
    return this.point[this.atomIndex(expr)];
  }

  /** The index of `expr` in the unknowns, to which it is added when it is new. */
  private atomIndex(expr: Expression): number {
    let bucket = this.atoms.get(expr.hash);
    const known = bucket?.find((atom) => atom.expr.isSame(expr));
    if (known !== undefined) return known.index;

    // A matrix does not commute in a product, and a list, a quantity or a value
    // that can be absent does not cancel to the number 0. A symbol with no type
    // is a number, as in the other rules.
    if (
      !expr.type.matches('number') &&
      !(isSymbol(expr) && expr.type.isUnknown)
    )
      throw new Unsupported();
    // Two occurrences of `Random()` are two values.
    if (!isMergeable(expr) || !expr.isValid) throw new Unsupported();
    // `∞ − ∞` is not 0.
    if (expr.isFinite === false) throw new Unsupported();

    const index = this.point.length;
    this.point.push(
      modulo(
        (this.point.at(-1) ?? 0x1f3d5b79a2c4e687n) * 0x2545f4914f6cdd1dn +
          0x9e3779b97f4a7c15n
      )
    );
    if (bucket === undefined) {
      bucket = [];
      this.atoms.set(expr.hash, bucket);
    }
    bucket.push({ expr, index });
    return index;
  }

  /** `expr` as a quotient of polynomials in the unknowns. */
  quotient(expr: Expression): Quotient {
    checkDeadline(expr.engine._deadlineFrame);
    const one = this.constant(1n);
    if (isNumber(expr)) {
      const [num, den] = rational(expr);
      return { num: this.constant(num), den: this.constant(den) };
    }
    if (isFunction(expr)) {
      switch (expr.operator) {
        case 'Add':
          return expr.ops
            .map((op) => this.quotient(op))
            .reduce((a, b) => this.add(a, b));
        case 'Multiply':
          return expr.ops
            .map((op) => this.quotient(op))
            .reduce((a, b) => this.multiply(a, b));
        case 'Negate': {
          const { num, den } = this.quotient(expr.op1);
          return { num: num.neg(), den };
        }
        case 'Divide':
          return this.multiply(
            this.quotient(expr.op1),
            inverse(this.quotient(expr.op2))
          );
        case 'Power': {
          const n = asExactSmallInteger(expr.op2);
          if (n === null) break;
          const base = this.quotient(expr.op1);
          const factor = n < 0 ? inverse(base) : base;
          let result: Quotient = { num: one, den: one };
          for (let i = 0; i < Math.abs(n); i++)
            result = this.multiply(result, factor);
          return result;
        }
      }
    }
    const index = this.atomIndex(expr);
    const exponents = this.names.map((_, i) => (i === index ? 1 : 0));
    const num = new MPoly(this.names, new Map([[MPoly.key(exponents), 1n]]));
    return { num, den: one };
  }

  private constant(value: bigint): MPoly {
    return MPoly.constant(this.names, value);
  }

  private add(a: Quotient, b: Quotient): Quotient {
    // The denominators of a sum are often powers of one polynomial. The product
    // of `(s² + 1)^4` and `(s² + 1)^3` is not needed when one divides the other.
    const p = this.divide(a.den, b.den);
    if (p !== null)
      return { num: a.num.add(this.product(b.num, p)), den: a.den };
    const q = this.divide(b.den, a.den);
    if (q !== null)
      return { num: this.product(a.num, q).add(b.num), den: b.den };
    return {
      num: this.product(a.num, b.den).add(this.product(b.num, a.den)),
      den: this.product(a.den, b.den),
    };
  }

  private multiply(a: Quotient, b: Quotient): Quotient {
    return { num: this.product(a.num, b.num), den: this.product(a.den, b.den) };
  }

  private product(a: MPoly, b: MPoly): MPoly {
    this.count(a.nbTerms * b.nbTerms);
    return a.mul(b);
  }

  /** `a/b`, or `null` when `b` does not divide `a` or the division is long. */
  private divide(a: MPoly, b: MPoly): MPoly | null {
    this.count(a.nbTerms * b.nbTerms);
    return MPoly.tryDivide(a, b, MAX_QUOTIENT_TERMS);
  }

  private count(products: number): void {
    this.products += products;
    if (this.products > MAX_PRODUCTS) throw new Unsupported();
  }
}

function inverse({ num, den }: Quotient): Quotient {
  if (num.isZero()) throw new Unsupported();
  return { num: den, den: num };
}

/** The numerator and the denominator of an exact rational number. The result of
 * the rule is exact, so it does not replace a decimal number. */
function rational(expr: Expression): [num: bigint, den: bigint] {
  const value = isNumber(expr) && expr.isExact ? asRational(expr) : undefined;
  if (value === undefined) throw new Unsupported();
  return [BigInt(value[0]), BigInt(value[1])];
}

function modulo(a: bigint): bigint {
  const r = a % PRIME;
  return r < 0n ? r + PRIME : r;
}

function modularPower(base: bigint, exponent: number | bigint): bigint {
  let result = 1n;
  for (let n = BigInt(exponent), b = base; n > 0n; n >>= 1n) {
    if (n & 1n) result = (result * b) % PRIME;
    b = (b * b) % PRIME;
  }
  return result;
}

/** The inverse of `a` modulo `PRIME`, by Fermat's little theorem. */
function modularInverse(a: bigint): bigint {
  if (a === 1n) return a;
  const value = modulo(a);
  // The denominator is the zero polynomial, or the point is one of its roots.
  if (value === 0n) throw new Unsupported();
  return modularPower(value, PRIME - 2n);
}
