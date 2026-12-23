import type { Expression, RuleStep } from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { isLibraryOperator } from '../library-shadowing.js';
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

/** The most square roots whose square is replaced by the radicand. The values
 * at the point of the test have up to 2^n coefficients for n square roots. In a
 * sum with more, a square root is only an unknown (`RationalSum.isZero()`). */
const MAX_RADICALS = 4;

/** The prime 2^61 − 1, the modulus of the test at one point. */
const PRIME = 2n ** 61n - 1n;

/** Thrown when the sum is not a quotient of polynomials that this file can
 * compute (a decimal number, a list, too many products). */
class Unsupported extends Error {}

/** `num/den`, where `den` is not the zero polynomial. */
type Quotient = { num: MPoly; den: MPoly };

/**
 * A value modulo `PRIME`, with square roots `w₀`, `w₁`, … adjoined. The
 * coefficient at index `i` is the one of the product of the `wⱼ` for which the
 * bit `j` of `i` is 1. The length is a power of 2, and the upper half is not
 * all 0, except when the length is 1.
 */
type ModularValue = readonly bigint[];

/** `√radicand`, an unknown of the rational function. */
type Radical = {
  radicand: Expression;
  /** The index of the square root in the unknowns. */
  index: number;
  value: ModularValue;
  /** False when the radicand is not a rational function that this file can
   * compute, or when `MAX_RADICALS` square roots are already reducible. The
   * square root is then an unknown with no relation to the others. */
  isReducible: boolean;
};

/**
 * Replace a sum of quotients by 0 when it is the zero rational function:
 * `1/(x − 1) − (x + 1)/(x² − 1)` is `0`.
 *
 * A subexpression that is not arithmetic (`cos(u)`) is an unknown of the
 * rational function. A square root `w = √u` is an unknown whose square is `u`,
 * and `u^(3/2)` is `w³`. This holds for every complex `u`. The numerator of the
 * sum over one denominator is then the zero polynomial, so the result needs no
 * assumption on the unknowns, except at the points where a denominator is 0.
 *
 * The value of the sum is first computed at one point, in the integers modulo a
 * prime. That test takes a time proportional to the size of the sum, and a sum
 * that is not 0 almost never passes it. The polynomials, whose cost is much
 * higher, are computed only for a sum that passes, and they are the proof.
 *
 * The numerator of a quotient is read too when the quotient holds a square
 * root: `together()` of such a sum does not replace `√u·√u` by `u`.
 */
export function simplifyZeroRationalSum(x: Expression): RuleStep | undefined {
  if (isFunction(x, 'Divide')) {
    if (!isFunction(x.op1, 'Add') || !hasSquareRoot(x.op1)) return undefined;
  } else if (!isFunction(x, 'Add') || !x.ops.some(hasDenominator))
    return undefined;
  try {
    const sum = new RationalSum();
    if (!isZeroValue(sum.valueAtPoint(x))) return undefined;
    if (!sum.isZero(sum.quotient(x).num)) return undefined;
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
      return (
        (asExactSmallInteger(expr.op2) ?? halfPower(expr)?.exponent ?? 0) < 0
      );
    case 'Add':
    case 'Multiply':
    case 'Negate':
      return expr.ops.some(hasDenominator);
  }
  return false;
}

/** True when the arithmetic operators at the top of `expr` hold a power of a
 * square root. */
function hasSquareRoot(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'Add':
    case 'Multiply':
    case 'Negate':
    case 'Divide':
      return expr.ops.some(hasSquareRoot);
    case 'Power':
      if (asExactSmallInteger(expr.op2) !== null)
        return hasSquareRoot(expr.op1);
  }
  return halfPower(expr) !== undefined;
}

/** `√u` and `u^(p/2)`, with `p` an odd integer, as the power `p` of `√u`. */
function halfPower(
  expr: Expression
): { radicand: Expression; exponent: number } | undefined {
  if (isFunction(expr, 'Sqrt') && isLibraryOperator(expr))
    return { radicand: expr.op1, exponent: 1 };
  if (!isFunction(expr, 'Power') || !isLibraryOperator(expr)) return undefined;
  if (!isNumber(expr.op2) || !expr.op2.isExact) return undefined;
  const value = asRational(expr.op2);
  if (value === undefined || Number(value[1]) !== 2) return undefined;
  const exponent = Number(value[0]);
  if (Math.abs(exponent) > MAX_EXPONENT) return undefined;
  return { radicand: expr.op1, exponent };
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
  /** The value of each unknown at the point of the test. The entry of a
   * reducible square root is not used. */
  private readonly point: bigint[] = [];
  /** The square roots. One that is in the radicand of another is before it. */
  private readonly radicals: Radical[] = [];
  /** The value of the radicand of each reducible square root. */
  private readonly radicands: ModularValue[] = [];
  private names: string[] = [];
  private nodes = 0;
  /** The nodes that were read in radicands. */
  private radicandNodes = 0;
  private products = 0;

  /** The value of `expr` modulo `PRIME`. It is called first, and finds the
   * unknowns. */
  valueAtPoint(expr: Expression): ModularValue {
    const value = this.modularValue(expr);
    this.names = this.point.map((_, i) => `x${i}`);
    return value;
  }

  private modularValue(expr: Expression): ModularValue {
    if (++this.nodes > MAX_NODES) throw new Unsupported();
    if (isNumber(expr)) {
      const [num, den] = rational(expr);
      return [modulo(num * modularInverse(den))];
    }
    // A call of an operator that the user defined again is an unknown.
    if (isFunction(expr) && isLibraryOperator(expr)) {
      switch (expr.operator) {
        case 'Add':
          return expr.ops.reduce<ModularValue>(
            (sum, op) => addValues(sum, this.modularValue(op)),
            [0n]
          );
        case 'Multiply':
          return expr.ops.reduce<ModularValue>(
            (product, op) =>
              this.multiplyValues(product, this.modularValue(op)),
            [1n]
          );
        case 'Negate':
          return scaleValue(this.modularValue(expr.op1), -1n);
        case 'Divide':
          checkDenominator(expr.op2);
          return this.multiplyValues(
            this.modularValue(expr.op1),
            this.inverseValue(this.modularValue(expr.op2))
          );
        case 'Power': {
          const n = asExactSmallInteger(expr.op2);
          if (n === null) break;
          if (Math.abs(n) > MAX_EXPONENT) throw new Unsupported();
          // `x^0` is not 1 at every point; canonicalization decides it.
          if (n === 0) throw new Unsupported();
          if (n < 0) checkDenominator(expr.op1);
          return this.powerValue(this.modularValue(expr.op1), n);
        }
      }
      const power = halfPower(expr);
      if (power !== undefined) {
        if (power.exponent < 0) checkDenominator(power.radicand);
        const { value } = this.radical(expr, power.radicand);
        return this.powerValue(value, power.exponent);
      }
    }
    return [this.point[this.atomIndex(expr)]];
  }

  private multiplyValues(a: ModularValue, b: ModularValue): ModularValue {
    if (a.length === 1) return scaleValue(b, a[0]);
    if (b.length === 1) return scaleValue(a, b[0]);
    // (a₀ + a₁w)(b₀ + b₁w) = (a₀b₀ + a₁b₁w²) + (a₀b₁ + a₁b₀)w
    const half = Math.max(a.length, b.length) / 2;
    const [a0, a1] = splitValue(a, half);
    const [b0, b1] = splitValue(b, half);
    const square = this.radicands[Math.log2(half)];
    return joinValue(
      addValues(
        this.multiplyValues(a0, b0),
        this.multiplyValues(this.multiplyValues(a1, b1), square)
      ),
      addValues(this.multiplyValues(a0, b1), this.multiplyValues(a1, b0)),
      half
    );
  }

  /** The inverse of `a`. It throws when `a` is 0 for one choice of the signs of
   * the square roots, as `√(x²) − x` is: a quotient by `a` is then undefined on
   * a whole region. */
  private inverseValue(a: ModularValue): ModularValue {
    if (a.length === 1) return [modularInverse(a[0])];
    // 1/(a₀ + a₁w) = (a₀ − a₁w)/(a₀² − a₁²w²)
    const half = a.length / 2;
    const [a0, a1] = splitValue(a, half);
    const square = this.radicands[Math.log2(half)];
    const norm = addValues(
      this.multiplyValues(a0, a0),
      scaleValue(this.multiplyValues(this.multiplyValues(a1, a1), square), -1n)
    );
    const factor = this.inverseValue(norm);
    return joinValue(
      this.multiplyValues(a0, factor),
      scaleValue(this.multiplyValues(a1, factor), -1n),
      half
    );
  }

  private powerValue(base: ModularValue, exponent: number): ModularValue {
    let result: ModularValue = [1n];
    let b = exponent < 0 ? this.inverseValue(base) : base;
    for (let n = Math.abs(exponent); n > 0; n = Math.floor(n / 2)) {
      if (n % 2 === 1) result = this.multiplyValues(result, b);
      if (n > 1) b = this.multiplyValues(b, b);
    }
    return result;
  }

  /** The square root of `radicand`, which is added to the unknowns when it is
   * new. `expr` is the power of the square root that is read. */
  private radical(expr: Expression, radicand: Expression): Radical {
    const known = this.radicals.find(
      (r) => r.radicand.hash === radicand.hash && r.radicand.isSame(radicand)
    );
    if (known !== undefined) return known;
    checkUnknown(expr);

    // The nodes of a radicand do not count in the size of the sum: a sum whose
    // radicands are too large can still be 0 with the roots as unknowns.
    let square: ModularValue | undefined;
    if (
      this.radicands.length < MAX_RADICALS &&
      this.radicandNodes <= MAX_NODES
    ) {
      const nodes = this.nodes;
      try {
        square = this.modularValue(radicand);
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
      }
      this.radicandNodes += this.nodes - nodes;
      this.nodes = nodes;
    }

    const index = this.addToPoint();
    const isReducible =
      square !== undefined && this.radicands.length < MAX_RADICALS;
    let value: ModularValue = [this.point[index]];
    if (isReducible) {
      const half = 2 ** this.radicands.length;
      value = joinValue([0n], [1n], half);
      this.radicands.push(square!);
    }
    const result = { radicand, index, value, isReducible };
    this.radicals.push(result);
    return result;
  }

  /** The index of `expr` in the unknowns, to which it is added when it is new. */
  private atomIndex(expr: Expression): number {
    let bucket = this.atoms.get(expr.hash);
    const known = bucket?.find((atom) => atom.expr.isSame(expr));
    if (known !== undefined) return known.index;

    checkUnknown(expr);
    const index = this.addToPoint();
    if (bucket === undefined) {
      bucket = [];
      this.atoms.set(expr.hash, bucket);
    }
    bucket.push({ expr, index });
    return index;
  }

  /** Add an unknown, and return its index. */
  private addToPoint(): number {
    this.point.push(
      modulo(
        (this.point.at(-1) ?? 0x1f3d5b79a2c4e687n) * 0x2545f4914f6cdd1dn +
          0x9e3779b97f4a7c15n
      )
    );
    return this.point.length - 1;
  }

  /** `expr` as a quotient of polynomials in the unknowns. */
  quotient(expr: Expression): Quotient {
    checkDeadline(expr.engine._deadlineFrame);
    const one = this.constant(1n);
    if (isNumber(expr)) {
      const [num, den] = rational(expr);
      return { num: this.constant(num), den: this.constant(den) };
    }
    if (isFunction(expr) && isLibraryOperator(expr)) {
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
      const power = halfPower(expr);
      if (power !== undefined) {
        const { index } = this.radical(expr, power.radicand);
        const num = this.monomial(index, Math.abs(power.exponent));
        return power.exponent < 0 ? { num: one, den: num } : { num, den: one };
      }
    }
    return { num: this.monomial(this.atomIndex(expr), 1), den: one };
  }

  /** True when `p` is 0 after the square of each square root is replaced by the
   * radicand. */
  isZero(p: MPoly): boolean {
    if (p.isZero()) return true;
    // `inverseValue()` cannot find that a denominator such as `√(y²) − y` is 0
    // for one sign of a square root when that root is not reducible.
    if (this.radicals.some((radical) => !radical.isReducible)) return false;
    // A radicand holds only square roots that are before its own.
    for (let i = this.radicals.length - 1; i >= 0 && !p.isZero(); i--)
      p = this.reduce(p, this.radicals[i]);
    return p.isZero();
  }

  /** `p` with `w²` replaced by the radicand `n/d` of the square root `w`, times
   * a power of `d`. The degree of the result in `w` is at most 1. */
  private reduce(p: MPoly, { radicand, index }: Radical): MPoly {
    // `p` is the sum of `parts[j]·w^(2j)`
    const parts: MPoly[] = [];
    for (const [key, coefficient] of p.terms) {
      const exponents = MPoly.exp(key);
      const j = Math.floor(exponents[index] / 2);
      exponents[index] %= 2;
      // Nested powers can have a degree of many millions.
      if (j >= parts.length) this.count(j - parts.length + 1);
      while (parts.length <= j) parts.push(MPoly.zero(this.names));
      parts[j].terms.set(MPoly.key(exponents), coefficient);
    }
    if (parts.length <= 1) return p;
    const { num, den } = this.quotient(radicand);
    let result = parts[parts.length - 1];
    let scale = this.constant(1n);
    for (let j = parts.length - 2; j >= 0; j--) {
      scale = this.product(scale, den);
      result = this.product(result, num).add(this.product(parts[j], scale));
    }
    return result;
  }

  private monomial(index: number, exponent: number): MPoly {
    const exponents = this.names.map((_, i) => (i === index ? exponent : 0));
    return new MPoly(this.names, new Map([[MPoly.key(exponents), 1n]]));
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

/** Throw when `expr` cannot be an unknown of the rational function. */
function checkUnknown(expr: Expression): void {
  // A matrix does not commute in a product, and a list, a quantity or a value
  // that can be absent does not cancel to the number 0. A symbol with no type
  // is a number, as in the other rules.
  if (!expr.type.matches('number') && !(isSymbol(expr) && expr.type.isUnknown))
    throw new Unsupported();
  // Two occurrences of `Random()` are two values.
  if (!isMergeable(expr) || !expr.isValid) throw new Unsupported();
  // `∞ − ∞` is not 0.
  if (expr.isFinite === false) throw new Unsupported();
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

function isZeroValue(a: ModularValue): boolean {
  return a.every((c) => c === 0n);
}

function addValues(a: ModularValue, b: ModularValue): ModularValue {
  if (a.length < b.length) [a, b] = [b, a];
  return trimValue(a.map((c, i) => (i < b.length ? modulo(c + b[i]) : c)));
}

/** `a` without the upper halves that are all 0. */
function trimValue(a: ModularValue): ModularValue {
  let length = a.length;
  while (length > 1 && isZeroValue(a.slice(length / 2, length))) length /= 2;
  return length === a.length ? a : a.slice(0, length);
}

function scaleValue(a: ModularValue, factor: bigint): ModularValue {
  return factor === 0n ? [0n] : a.map((c) => modulo(c * factor));
}

/** `a₀` and `a₁`, where `a` is `a₀ + a₁w` and `w` is the square root whose
 * coefficient is at the index `half`. */
function splitValue(
  a: ModularValue,
  half: number
): [ModularValue, ModularValue] {
  if (a.length <= half) return [a, [0n]];
  return [trimValue(a.slice(0, half)), trimValue(a.slice(half))];
}

/** `a₀ + a₁w`, where `w` is the square root whose coefficient is at the index
 * `half`. */
function joinValue(
  a0: ModularValue,
  a1: ModularValue,
  half: number
): ModularValue {
  if (isZeroValue(a1)) return trimValue(a0);
  const result = new Array<bigint>(2 * half).fill(0n);
  a0.forEach((c, i) => (result[i] = c));
  a1.forEach((c, i) => (result[half + i] = c));
  return result;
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
