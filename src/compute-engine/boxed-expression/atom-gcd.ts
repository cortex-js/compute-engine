import { checkDeadline } from '../../common/interruptible.js';
import type { Expression } from '../global-types.js';
import { add } from './arithmetic-add.js';
import { isMergeable } from './effects-of.js';
import { mpolyGCD } from './multivariate-gcd.js';
import { MPoly, igcd } from './multivariate-poly.js';
import { asExactSmallInteger, asRational } from './numerics.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/** The most terms of an operand, expanded. */
const MAX_TERMS = 200;

/** The most unknowns, atoms included. */
const MAX_ATOMS = 12;

/** The largest degree of an operand in one atom. The time of the GCD grows with
 * the degree, and `mpolyGCD()` does not count all of it in its work. */
const MAX_DEGREE = 64;

/** The work of one GCD, in the units of `mpolyGCD()`. */
const MAX_WORK = 100_000;

/**
 * Operators whose calls are not independent unknowns: a product of two such
 * calls folds to another one or to a polynomial (`√x·√x` is `x`, `e^x·e^x` is
 * `e^(2x)`, `|x|·|x|` is `x²` for a real `x`).
 */
const DEPENDENT_OPERATORS = new Set(['Power', 'Sqrt', 'Root', 'Exp', 'Abs']);

/** Thrown when an operand is not a polynomial that this file reads. */
class Unsupported extends Error {}

/** `poly/den`. */
type Fraction = { poly: MPoly; den: bigint };

/**
 * The GCD of `a` and `b`, two polynomials in `variable`, where each symbol and
 * each function call in the coefficients (`sin(u)`) is an unknown of its own.
 *
 * It is the GCD over the field of the rational functions of the other
 * unknowns, as the Euclidean algorithm of `polynomialGCD()` defines it, up to a
 * factor that does not hold `variable`. So the result is `1` when no common
 * factor holds `variable`. It is computed over the integers, where the
 * coefficients stay small; the coefficients of the Euclidean remainders are
 * quotients of expressions whose size grows with each division.
 *
 * The function calls of the result are written as in the operands: a caller
 * divides the operands by it, and `sin(2u + 2v)` does not cancel with
 * `sin(2(u + v))`.
 *
 * Returns `undefined` when the GCD is not known: an operand has a coefficient
 * that is not such a polynomial (a decimal number, a root, an exponential, an
 * absolute value, a quotient by a symbol, a matrix), or the operands are too
 * large.
 */
export function gcdWithAtoms(
  a: Expression,
  b: Expression,
  variable: string
): Expression | undefined {
  checkDeadline(a.engine._deadlineFrame);
  let atoms: Expression[];
  let p: MPoly;
  let q: MPoly;
  try {
    const reader = new PolynomialReader([a, b]);
    atoms = reader.atoms;
    p = reader.polynomial(a);
    q = reader.polynomial(b);
  } catch (e) {
    if (e instanceof Unsupported) return undefined;
    throw e;
  }

  const main = atoms.findIndex((x) => isSymbol(x, variable));
  if (main < 0) return undefined;
  if (areCoprimeIn(p, q, main)) return a.engine.One;

  const gcd = mpolyGCD(p, q, { remaining: MAX_WORK });
  if (gcd === null) return undefined;
  if (gcd.degreeIn(main) === 0) return a.engine.One;
  return toExpression(gcd, atoms);
}

/**
 * True when it is proved that no common factor of `p` and `q` holds the
 * unknown `main`. The other unknowns are replaced by integers. When the leading
 * coefficient of `p` in `main` is not 0 at that point, a common factor keeps
 * its degree in `main`, and its value divides the two values. So the operands
 * have no such factor when the GCD of the two polynomials in one unknown is a
 * constant. This test is much faster than the GCD in all the unknowns.
 */
function areCoprimeIn(p: MPoly, q: MPoly, main: number): boolean {
  for (const seed of [7n, 23n]) {
    let pValue = p;
    let qValue = q;
    for (let i = p.vars.length - 1; i >= 0; i--) {
      if (i === main) continue;
      const value = seed + 6n * BigInt(i);
      pValue = pValue.evalVar(i, value);
      qValue = qValue.evalVar(i, value);
    }
    if (pValue.degreeIn(0) !== p.degreeIn(main) || qValue.isZero()) continue;
    if (mpolyGCD(pValue, qValue)?.degreeIn(0) === 0) return true;
  }
  return false;
}

/** Reads expressions as polynomials with integer coefficients in their symbols
 * and function calls. */
class PolynomialReader {
  readonly atoms: Expression[] = [];
  private readonly names: string[];

  constructor(operands: Expression[]) {
    for (const x of operands) this.collectAtoms(x);
    this.names = this.atoms.map((_, i) => `x${i}`);
  }

  /** `expr` times an integer, which does not change a GCD. */
  polynomial(expr: Expression): MPoly {
    return this.read(expr).poly;
  }

  private collectAtoms(expr: Expression): void {
    if (isNumber(expr)) return;
    if (isFunction(expr)) {
      switch (expr.operator) {
        case 'Add':
        case 'Multiply':
        case 'Negate':
          expr.ops.forEach((op) => this.collectAtoms(op));
          return;
        case 'Divide':
          this.collectAtoms(expr.op1);
          return;
        case 'Power':
          exponentOf(expr.op2);
          this.collectAtoms(expr.op1);
          return;
      }
    }
    if (this.atoms.some((x) => x.isSame(expr))) return;
    if (this.atoms.length >= MAX_ATOMS) throw new Unsupported();
    if (!isSymbol(expr)) {
      if (!isFunction(expr) || DEPENDENT_OPERATORS.has(expr.operator))
        throw new Unsupported();
      // Two occurrences of `Random()` are two values.
      if (!expr.isValid || !isMergeable(expr)) throw new Unsupported();
    }
    // The factors of a product of matrices do not commute.
    if (!expr.type.isUnknown && !expr.type.matches('number'))
      throw new Unsupported();
    this.atoms.push(expr);
  }

  private read(expr: Expression): Fraction {
    if (isNumber(expr)) {
      const [num, den] = exactRational(expr);
      return { poly: MPoly.constant(this.names, num), den };
    }
    if (isFunction(expr)) {
      switch (expr.operator) {
        case 'Add':
          return expr.ops
            .map((op) => this.read(op))
            .reduce((a, b) => {
              const lcm = (a.den / igcd(a.den, b.den)) * b.den;
              const poly = a.poly
                .scaleInt(lcm / a.den)
                .add(b.poly.scaleInt(lcm / b.den));
              return { poly: checkSize(poly), den: lcm };
            });
        case 'Multiply':
          return expr.ops.map((op) => this.read(op)).reduce(product);
        case 'Negate': {
          const { poly, den } = this.read(expr.op1);
          return { poly: poly.neg(), den };
        }
        case 'Divide': {
          const [num, den] = exactRational(expr.op2);
          if (num === 0n) throw new Unsupported();
          const inverse = MPoly.constant(this.names, num < 0n ? -den : den);
          return product(this.read(expr.op1), {
            poly: inverse,
            den: num < 0n ? -num : num,
          });
        }
        case 'Power': {
          const base = this.read(expr.op1);
          let result = base;
          for (let n = exponentOf(expr.op2); n > 1; n--)
            result = product(result, base);
          return result;
        }
      }
    }
    const index = this.atoms.findIndex((x) => x.isSame(expr));
    const key = MPoly.key(this.names.map((_, i) => (i === index ? 1 : 0)));
    return { poly: new MPoly(this.names, new Map([[key, 1n]])), den: 1n };
  }
}

function product(a: Fraction, b: Fraction): Fraction {
  return { poly: checkSize(a.poly.mul(b.poly)), den: a.den * b.den };
}

/** `poly`, or throw when it is larger than the GCD accepts. */
function checkSize(poly: MPoly): MPoly {
  if (poly.nbTerms > MAX_TERMS) throw new Unsupported();
  for (let i = 0; i < poly.vars.length; i++)
    if (poly.degreeIn(i) > MAX_DEGREE) throw new Unsupported();
  return poly;
}

/** The value of the exponent `expr`, a positive integer. */
function exponentOf(expr: Expression): number {
  const n = asExactSmallInteger(expr);
  if (n === null || n < 1 || n > MAX_DEGREE) throw new Unsupported();
  return n;
}

/** The numerator and the positive denominator of an exact rational number. */
function exactRational(expr: Expression): [num: bigint, den: bigint] {
  const value = isNumber(expr) && expr.isExact ? asRational(expr) : undefined;
  if (value === undefined) throw new Unsupported();
  return [BigInt(value[0]), BigInt(value[1])];
}

function toExpression(poly: MPoly, atoms: Expression[]): Expression {
  const ce = atoms[0].engine;
  return add(
    ...[...poly.terms].map(([key, coefficient]) => {
      const factors: Expression[] = [ce.number(coefficient)];
      MPoly.exp(key).forEach((n, i) => {
        if (n === 1) factors.push(atoms[i]);
        else if (n > 1)
          factors.push(ce.function('Power', [atoms[i], ce.number(n)]));
      });
      return ce.function('Multiply', factors);
    })
  );
}
