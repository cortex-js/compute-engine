import type { Expression, RuleStep } from '../global-types.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { mul } from '../boxed-expression/arithmetic-mul-div.js';
import { expand } from '../boxed-expression/expand.js';
import { isMergeable } from '../boxed-expression/effects-of.js';
import { mpolyGCD } from '../boxed-expression/multivariate-gcd.js';
import { MPoly, igcd } from '../boxed-expression/multivariate-poly.js';
import {
  asExactSmallInteger,
  asRational,
} from '../boxed-expression/numerics.js';
import { isValueDef } from '../boxed-expression/utils.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import type { Rational } from '../numerics/types.js';
import {
  add as addRational,
  div as divRational,
  isOne,
  isZero,
  mul as mulRational,
  neg as negRational,
  pow as powRational,
  rationalGcd,
  reducedRational,
} from '../numerics/rationals.js';

/**
 * The exponents of `sin(u)` and `cos(u)` (or `sinh(u)` and `cosh(u)`) that each
 * circular and hyperbolic function of `u` stands for: `tan(u)` is
 * `sin(u)^1·cos(u)^-1`.
 */
const SIN_COS_EXPONENTS: ReadonlyMap<string, [sin: number, cos: number]> =
  new Map<string, [sin: number, cos: number]>([
    ['Sin', [1, 0]],
    ['Cos', [0, 1]],
    ['Tan', [1, -1]],
    ['Cot', [-1, 1]],
    ['Sec', [0, -1]],
    ['Csc', [-1, 0]],
    ['Sinh', [1, 0]],
    ['Cosh', [0, 1]],
    ['Tanh', [1, -1]],
    ['Coth', [-1, 1]],
    ['Sech', [0, -1]],
    ['Csch', [-1, 0]],
  ]);

const HYPERBOLIC = new Set(['Sinh', 'Cosh', 'Tanh', 'Coth', 'Sech', 'Csch']);

/** A limit on the monomials that one `TrigAlgebra` computes. It bounds the time
 * of a rule: an expression that needs more is left as it is. */
const MAX_MONOMIALS = 20_000;

/** A limit on the number of terms of the sum. */
const MAX_TERMS = 64;

/** A limit on the multiple `n` of an angle `n·u`, and on the exponent of a
 * power. */
const MAX_DEGREE = 32;

/** A limit on the numerator and the denominator of the coefficient of an
 * angle, so that the multiples of an angle are exact machine integers. */
const MAX_ANGLE_COEFFICIENT = 1_000_000;

/** The most terms and generators of a polynomial whose common factors with
 * another one are computed. */
const MAX_GCD_TERMS = 200;
const MAX_GCD_GENERATORS = 12;

/** The most work of one call of `withoutCommonFactors()`, and the least work of
 * the comparison of two factors, in the units of `mpolyGCD()`. */
const MAX_GCD_WORK = 100_000;
const MIN_GCD_WORK = 200;

/** Thrown when the sum is not a quotient of polynomials that this file can
 * compute (a decimal number, a list, too many products). */
class Unsupported extends Error {}

/** The exponent of each generator (`TrigAlgebra`), by index. An index after the
 * end has the exponent 0, and the last exponent is not 0. */
type Exponents = ReadonlyArray<number>;

/** A sum of `coefficient · monomial`, keyed by the exponents. A coefficient is
 * never 0. */
type Polynomial = Map<string, { exponents: Exponents; coefficient: Rational }>;

type Quotient = { num: Polynomial; den: Polynomial };

/** `polynomial^exponent`, a factor of a quotient. The exponent is negative in
 * the denominator. `written` is the expression that `polynomial` is read from. */
type PolynomialFactor = {
  polynomial: Polynomial;
  exponent: number;
  written?: Expression;
};

/** `poly^exponent`, where the coefficients of `poly` have no common divisor and
 * the exponent is not negative. `written.expr` is `written.content·poly`. */
type IntegerFactor = {
  poly: MPoly;
  exponent: number;
  written?: { expr: Expression; content: Rational };
};

/** `u = Σ multiple·base`, where `base` has no numeric coefficient. */
type AngleTerm = { base: Expression; multiple: Rational };

/** The generators `sin(unit·base)` at `index` and `cos(unit·base)` at
 * `index + 1`, or the hyperbolic functions. `unit` is the largest positive
 * number such that each multiple of `base` is an integer multiple of
 * `unit·base`. */
type AngleGenerators = {
  base: Expression;
  hyperbolic: boolean;
  unit: Rational;
  index: number;
};

const isCircularOrHyperbolic = (e: Expression): boolean =>
  SIN_COS_EXPONENTS.has(e.operator) && isFunction(e) && e.nops === 1;

/** True when `angle` is built only from numbers and library constants. */
function isConstantAngle(angle: Expression): boolean {
  return angle.symbols.every((name) => {
    const def = angle.engine.lookupDefinition(name);
    return isValueDef(def) && def.value.isConstant;
  });
}

/**
 * The circular and hyperbolic functions of a variable angle that `expr` holds
 * outside of any other function, added to `out`. The function of a constant
 * angle is not one of them: it can be 0 or a pole (`cos(π/2)`), and the
 * identities below divide by it.
 */
function collectCalls(expr: Expression, out: Expression[]): void {
  if (!isFunction(expr)) return;
  if (isCircularOrHyperbolic(expr)) {
    if (!isConstantAngle(expr.op1)) out.push(expr);
    return;
  }
  switch (expr.operator) {
    case 'Add':
    case 'Multiply':
    case 'Negate':
    case 'Divide':
      for (const op of expr.ops) collectCalls(op, out);
      return;
    case 'Power':
      if (asExactSmallInteger(expr.op2) !== null) collectCalls(expr.op1, out);
  }
}

/** Write an exact finite real number as `rational·root`, where `root` is `√n`
 * for an integer `n`, or `undefined` for a rational number. The result is
 * `undefined` for a decimal, a complex or an infinite number. */
function rationalAndRoot(
  expr: Expression
): { rational: Rational; root: Expression | undefined } | undefined {
  // The result of the rule is exact, so it does not replace a decimal number.
  if (!isNumber(expr) || !expr.isExact) return undefined;
  const rational = asRational(expr);
  if (rational !== undefined) return { rational, root: undefined };
  const value = expr.numericValue;
  if (
    !(value instanceof ExactNumericValue) ||
    value.isComplex ||
    expr.isFinite !== true
  )
    return undefined;
  const root = expr.engine.number(value.radical).sqrt();
  return { rational: value.rational, root };
}

/** True when the expansion of `angle` has no more terms than `angle` has
 * operands: no power of a sum, and no product of two sums. */
function expandsToFewTerms(angle: Expression): boolean {
  if (!isFunction(angle)) return true;
  if (angle.operator === 'Power' && isFunction(angle.op1, 'Add')) return false;
  if (
    angle.operator === 'Multiply' &&
    angle.ops.filter((x) => isFunction(x, 'Add')).length > 1
  )
    return false;
  return angle.ops.every(expandsToFewTerms);
}

/** Write `angle` as a sum of rational multiples of expressions. */
function angleTerms(angle: Expression): AngleTerm[] {
  const e = expandsToFewTerms(angle) ? expand(angle) : angle;
  return (isFunction(e, 'Add') ? e.ops : [e]).map((term) => {
    const [value, base] = term.toNumericValue();
    const coefficient = rationalAndRoot(term.engine.number(value));
    // `0.5x` is a base of its own.
    if (
      coefficient === undefined ||
      isZero(coefficient.rational) ||
      coefficient.rational.some(
        (n) => Math.abs(Number(n)) > MAX_ANGLE_COEFFICIENT
      )
    )
      return { base: term, multiple: [1, 1] };
    const { rational, root } = coefficient;
    return {
      base: root === undefined ? base : mul(root, base),
      multiple: reducedRational(rational),
    };
  });
}

/**
 * The quotients of polynomials with rational coefficients, in these
 * generators:
 * - `sin(u)` and `cos(u)`, or `sinh(u)` and `cosh(u)`, for each expression `u`
 *   such that the angles are sums of integer multiples of the `u`;
 * - each other subexpression, which is an unknown.
 *
 * A polynomial is reduced by `sin² = 1 − cos²` and `sinh² = cosh² − 1`, so
 * each sine has the exponent 0 or 1. That form is unique, so a sum that is 0 by
 * the Pythagorean and the angle-addition identities has no monomial. The other
 * direction needs no assumption: these identities hold for every complex
 * angle.
 *
 * With `reducedFunction` equal to `'cos'`, the squares of the cosines are
 * reduced in place of those of the sines. The common factors of two reduced
 * polynomials depend on this choice: `(1 − cos(2u))/sin(u)` is
 * `(2 − 2cos(u)²)/sin(u)` or `2sin(u)²/sin(u)`.
 */
class TrigAlgebra {
  private readonly angles: AngleGenerators[] = [];
  private readonly atoms: { expr: Expression; index: number }[] = [];
  /** For each index, the kind of the generator. Each sine is followed by the
   * cosine of the same angle, and the kind of the one whose square is not
   * reduced is `'other'`. */
  private readonly kinds: ('sin' | 'sinh' | 'cos' | 'cosh' | 'other')[] = [];
  private readonly termsOfAngle = new Map<Expression, AngleTerm[]>();
  private monomials = 0;
  private readonly engine: Expression['engine'];

  /** `calls` holds at least one call. */
  constructor(
    calls: ReadonlyArray<Expression>,
    reducedFunction: 'sin' | 'cos' = 'sin'
  ) {
    this.engine = calls[0].engine;
    for (const call of calls) {
      if (!isFunction(call)) continue;
      const hyperbolic = HYPERBOLIC.has(call.operator);
      const terms = angleTerms(call.op1);
      this.termsOfAngle.set(call.op1, terms);
      for (const { base, multiple } of terms) {
        const unit: Rational = [
          Math.abs(Number(multiple[0])),
          Number(multiple[1]),
        ];
        const known = this.findAngle(base, hyperbolic);
        if (known !== undefined) known.unit = rationalGcd(known.unit, unit);
        else {
          const index = this.kinds.length;
          if (reducedFunction === 'sin')
            this.kinds.push(hyperbolic ? 'sinh' : 'sin', 'other');
          else this.kinds.push('other', hyperbolic ? 'cosh' : 'cos');
          this.angles.push({ base, hyperbolic, unit, index });
        }
      }
    }
  }

  private findAngle(
    base: Expression,
    hyperbolic: boolean
  ): AngleGenerators | undefined {
    return this.angles.find(
      (a) => a.hyperbolic === hyperbolic && a.base.isSame(base)
    );
  }

  /** The value of the sum of `terms`, written without a circular or
   * hyperbolic function of a variable angle, or `undefined` when no such form
   * is found. */
  valueWithoutAngles(terms: ReadonlyArray<Expression>): Expression | undefined {
    const { num, den } = this.sum(terms.map((t) => this.quotient(t)));
    if (den.size === 0) return undefined;
    if (num.size === 0) return terms[0].engine.Zero;

    // Both are `(Σ coefficient·unknowns) · P`, with the same `P` in the sines
    // and the cosines.
    const denominator = this.coefficientsByUnknowns(den);
    const common = denominator[0].angles;
    const quotientOf = (groups: typeof denominator): Expression | undefined => {
      const parts: Expression[] = [];
      for (const { unknowns, angles } of groups) {
        const r = ratioOf(angles, common);
        if (r === undefined) return undefined;
        parts.push(mul(terms[0].engine.number(r), ...unknowns));
      }
      return add(...parts);
    };
    const n = quotientOf(this.coefficientsByUnknowns(num));
    const d = quotientOf(denominator);
    return n === undefined || d === undefined ? undefined : n.div(d);
  }

  /** The terms of `p`, grouped by their factors that are not a sine or a
   * cosine. */
  private coefficientsByUnknowns(
    p: Polynomial
  ): { unknowns: Expression[]; angles: Polynomial }[] {
    // The constructor makes the generators of the angles first.
    const count = 2 * this.angles.length;
    const groups = new Map<
      string,
      { unknowns: Expression[]; angles: Polynomial }
    >();
    for (const { exponents, coefficient } of p.values()) {
      const key = exponents.slice(count).join(',');
      let group = groups.get(key);
      if (group === undefined) {
        const unknowns = this.atoms
          .filter(({ index }) => (exponents[index] ?? 0) > 0)
          .map(({ expr, index }) => expr.pow(exponents[index]));
        group = { unknowns, angles: new Map() };
        groups.set(key, group);
      }
      addMonomial(group.angles, exponents.slice(0, count), coefficient);
    }
    return [...groups.values()];
  }

  /**
   * The quotient `x` with the common factors of its numerator and its
   * denominator cancelled, or `undefined` when no common factor is found.
   *
   * A common factor is found between two factors. `sin² = 1 − cos²` relates
   * two factors that hold a sine, so the result depends on whether they are
   * multiplied: `sin(2u)²/sin(u)` cancels factor by factor, and
   * `sin(u)·sin(2u)/(1 − cos(2u))` cancels after the product of the two sines
   * is reduced. With `multiplyReduced`, the factors that hold a function whose
   * square is reduced (`kinds`) are multiplied.
   */
  withoutCommonFactors(
    x: Expression,
    multiplyReduced: boolean
  ): Expression | undefined {
    let factors = this.factors(x, 1);
    if (multiplyReduced) {
      const holdsReduced = (f: PolynomialFactor) =>
        [...f.polynomial.values()].some(({ exponents }) =>
          exponents.some((e, i) => e > 0 && this.kinds[i] !== 'other')
        );
      const reduced = factors.filter(holdsReduced);
      factors = factors.filter((f) => !reduced.includes(f));
      for (const sign of [1, -1]) {
        let product = ONE;
        for (const f of reduced)
          if (Math.sign(f.exponent) === sign)
            product = this.product(
              product,
              this.power({ num: f.polynomial, den: ONE }, Math.abs(f.exponent))
                .num
            );
        factors.push({ polynomial: product, exponent: sign });
      }
    }

    const { coefficient, num, den } = this.integerFactors(factors);
    if (!den.every(({ poly }) => this.isNotZeroFunction(poly)))
      throw new Unsupported();
    if (!this.cancel(num, den)) return undefined;

    let scale = coefficient;
    const write = (list: ReadonlyArray<IntegerFactor>, sign: number) =>
      list.map(({ poly, exponent, written }) => {
        if (written === undefined) return this.write(poly).pow(exponent);
        // `coefficient` counts the content of each factor.
        scale = mulRational(
          scale,
          powRational(written.content, -sign * exponent)
        );
        return written.expr.pow(exponent);
      });
    const ce = this.engine;
    const numerator = write(num, 1);
    const denominator = write(den, -1);
    const [p, q] = reducedRational(scale);
    return ce
      .function('Multiply', [ce.number(p), ...numerator])
      .div(ce.function('Multiply', [ce.number(q), ...denominator]));
  }

  /** The factors of `expr` to the power `exponent`. */
  private factors(expr: Expression, exponent: number): PolynomialFactor[] {
    if (isFunction(expr)) {
      switch (expr.operator) {
        case 'Multiply':
          return expr.ops.flatMap((x) => this.factors(x, exponent));
        case 'Negate':
          return [
            { polynomial: constant([-1, 1]).num, exponent },
            ...this.factors(expr.op1, exponent),
          ];
        case 'Divide':
          return [
            ...this.factors(expr.op1, exponent),
            ...this.factors(expr.op2, -exponent),
          ];
        case 'Power': {
          const n = asExactSmallInteger(expr.op2);
          if (n === null) break;
          if (n === 0 || Math.abs(n * exponent) > MAX_DEGREE)
            throw new Unsupported();
          return this.factors(expr.op1, n * exponent);
        }
      }
    }
    const { num, den } = this.quotient(expr);
    if (num.size === 0) throw new Unsupported();
    if (den === ONE) return [{ polynomial: num, exponent, written: expr }];
    return [
      { polynomial: num, exponent },
      { polynomial: den, exponent: -exponent },
    ];
  }

  /** `factors` with integer coefficients that have no common divisor, and the
   * number that multiplies them. */
  private integerFactors(factors: ReadonlyArray<PolynomialFactor>): {
    coefficient: Rational;
    num: IntegerFactor[];
    den: IntegerFactor[];
  } {
    if (this.kinds.length > MAX_GCD_GENERATORS) throw new Unsupported();
    const names = this.kinds.map((_, i) => `x${i}`);
    const num: IntegerFactor[] = [];
    const den: IntegerFactor[] = [];
    let coefficient: Rational = [1, 1];
    for (const { polynomial, exponent, written } of factors) {
      if (polynomial.size > MAX_GCD_TERMS) throw new Unsupported();
      let lcm = 1n;
      for (const { coefficient: c } of polynomial.values()) {
        const d = BigInt(c[1]);
        lcm *= d / igcd(lcm, d);
      }
      const terms = new Map<string, bigint>();
      for (const { exponents, coefficient: c } of polynomial.values())
        terms.set(
          MPoly.key(names.map((_, i) => exponents[i] ?? 0)),
          BigInt(c[0]) * (lcm / BigInt(c[1]))
        );
      const scaled = new MPoly(names, terms);
      const poly = scaled.primitivePartInteger();
      const divisor = scaled.leadingLex()!.c / poly.leadingLex()!.c;
      const content: Rational = reducedRational([divisor, lcm]);
      coefficient = mulRational(coefficient, powRational(content, exponent));
      if (poly.asConstant() !== undefined) continue;
      (exponent > 0 ? num : den).push({
        poly,
        exponent: Math.abs(exponent),
        written: written && { expr: written, content },
      });
    }
    return { coefficient, num, den };
  }

  /** Remove the common factors of the products `num` and `den`, in place.
   * Return false when there is none. */
  private cancel(num: IntegerFactor[], den: IntegerFactor[]): boolean {
    const work = { remaining: MAX_GCD_WORK };
    let changed = false;
    // A factor that is added to `num` is compared with each factor of `den`.
    for (let i = 0; i < num.length; i++) {
      for (let j = 0; j < den.length && num[i].exponent > 0; j++) {
        const p = num[i];
        const q = den[j];
        if (q.exponent === 0) continue;
        // `mpolyGCD()` does not count the work of a small comparison.
        work.remaining -= MIN_GCD_WORK;
        if (work.remaining < 0) throw new Unsupported();
        const g = mpolyGCD(p.poly, q.poly, work);
        if (g === null) throw new Unsupported();
        if (g.asConstant() !== undefined) continue;
        changed = true;
        // p = gᵃ·(p/g)ᵃ and q = gᵇ·(q/g)ᵇ
        const n = Math.min(p.exponent, q.exponent);
        for (const [list, k, factor] of [
          [num, i, p],
          [den, j, q],
        ] as const) {
          const rest = MPoly.tryDivide(factor.poly, g);
          if (rest === null) throw new Unsupported();
          const exponent = factor.exponent - n;
          if (rest.asConstant() !== undefined)
            list[k] = { ...factor, exponent };
          else {
            list[k] = { poly: rest, exponent: factor.exponent };
            if (exponent > 0) list.push({ poly: g, exponent });
          }
        }
        // The factor at `i` or `j` can still have a common factor with the
        // other one: `j` starts again.
        j = -1;
      }
    }
    for (const list of [num, den])
      list.splice(0, list.length, ...list.filter((f) => f.exponent > 0));
    return changed;
  }

  /**
   * True when `p` is known not to be 0 for every value of the variables. A
   * generator can be a constant of value 0, such as `cos(π/2)`, which comes
   * from `cos(u + π/2)`. A quotient by `cos(u)·cos(π/2)` has no value, so
   * nothing cancels in it.
   *
   * `p` is a polynomial in the variable generators whose coefficients are
   * polynomials in the constant ones. One coefficient whose numeric value is
   * not close to 0 is enough.
   */
  private isNotZeroFunction(p: MPoly): boolean {
    // The value of each constant generator, `NaN` when it is not a real number
    const constants = this.kinds.map((_, i) => {
      const angle = this.angles.find((a) => a.index === i || a.index + 1 === i);
      const expr = this.generatorExpression(i);
      if (!isConstantAngle(angle?.base ?? expr)) return undefined;
      const value = expr.N();
      return isNumber(value) && value.im === 0 ? value.re : NaN;
    });
    // The value of each coefficient, and the sum of the absolute values of its
    // terms, by the exponents of the variables
    const coefficients = new Map<string, { value: number; size: number }>();
    for (const [key, integer] of p.terms) {
      const variables: number[] = [];
      let term = Number(integer);
      MPoly.exp(key).forEach((e, i) => {
        const constant = constants[i];
        if (constant === undefined) variables.push(e);
        else if (e > 0) term *= constant ** e;
      });
      const known = coefficients.get(variables.join());
      coefficients.set(variables.join(), {
        value: (known?.value ?? 0) + term,
        size: (known?.size ?? 0) + Math.abs(term),
      });
    }
    return [...coefficients.values()].some(
      ({ value, size }) => Math.abs(value) > 1e-10 * Math.max(1, size)
    );
  }

  /** `p` as an expression. */
  private write(p: MPoly): Expression {
    return add(
      ...[...p.terms].map(([key, coefficient]) =>
        mul(
          this.engine.number(coefficient),
          ...MPoly.exp(key).flatMap((n, i) =>
            n === 0 ? [] : [this.generatorExpression(i).pow(n)]
          )
        )
      )
    );
  }

  private generatorExpression(index: number): Expression {
    const atom = this.atoms.find((a) => a.index === index);
    if (atom !== undefined) return atom.expr;
    const {
      base,
      hyperbolic,
      unit,
      index: sine,
    } = this.angles.find((a) => a.index === index || a.index + 1 === index)!;
    const name = (index === sine ? 'Sin' : 'Cos') + (hyperbolic ? 'h' : '');
    return this.engine.function(name, [mul(this.engine.number(unit), base)]);
  }

  private quotient(expr: Expression): Quotient {
    if (isNumber(expr)) return this.number(expr);

    if (isFunction(expr)) {
      if (isCircularOrHyperbolic(expr) && !isConstantAngle(expr.op1))
        return this.call(expr.operator, expr.op1);
      switch (expr.operator) {
        case 'Add':
          return this.sum(expr.ops.map((x) => this.quotient(x)));
        case 'Negate':
          return this.multiply(constant([-1, 1]), this.quotient(expr.op1));
        case 'Multiply':
          return expr.ops
            .map((x) => this.quotient(x))
            .reduce((a, b) => this.multiply(a, b));
        case 'Divide':
          return this.multiply(
            this.quotient(expr.op1),
            inverse(this.quotient(expr.op2))
          );
        case 'Power': {
          const n = asExactSmallInteger(expr.op2);
          if (n !== null) return this.power(this.quotient(expr.op1), n);
        }
      }
    }
    return this.atom(expr);
  }

  /** An exact real number is `r·√n`, with `√n` as an unknown. */
  private number(expr: Expression): Quotient {
    const parts = rationalAndRoot(expr);
    if (parts === undefined) throw new Unsupported();
    const rational = constant(parts.rational);
    if (parts.root === undefined) return rational;
    return this.multiply(rational, this.atom(parts.root));
  }

  private atom(expr: Expression): Quotient {
    // A list, a point, a quantity or a value that can be absent does not
    // cancel to the number 0.
    if (!expr.type.isUnknown && !expr.type.matches('number'))
      throw new Unsupported();
    let atom = this.atoms.find((a) => a.expr.isSame(expr));
    if (atom === undefined) {
      atom = { expr, index: this.kinds.length };
      this.kinds.push('other');
      this.atoms.push(atom);
    }
    return { num: generator(atom.index, 1), den: ONE };
  }

  /** `op(angle)`, in the sine and the cosine of the parts of the angle. */
  private call(op: string, angle: Expression): Quotient {
    if (!angle.type.isUnknown && !angle.type.matches('number'))
      throw new Unsupported();
    const hyperbolic = HYPERBOLIC.has(op);

    // sin(A+u) = sin A cos u + cos A sin u
    // cos(A+u) = cos A cos u − sin A sin u (`+` for cosh)
    let S: Polynomial = new Map();
    let C: Polynomial = ONE;
    // The constructor read the same nodes (`collectCalls()`).
    for (const { base, multiple } of this.termsOfAngle.get(angle)!) {
      const { index, unit } = this.findAngle(base, hyperbolic)!;
      // Both quotients are integers.
      const n =
        (Number(multiple[0]) / Number(unit[0])) *
        (Number(unit[1]) / Number(multiple[1]));
      if (Math.abs(n) > MAX_DEGREE) throw new Unsupported();
      const sinU = generator(index, Math.sign(n));
      const cosU = generator(index + 1, 1);
      for (let i = 0; i < Math.abs(n); i++) {
        const nextS = plus(this.product(S, cosU), this.product(C, sinU));
        const sines = this.product(S, sinU);
        C = plus(
          this.product(C, cosU),
          hyperbolic ? sines : scale(sines, [-1, 1])
        );
        S = nextS;
      }
    }

    const [s, c] = SIN_COS_EXPONENTS.get(op)!;
    return this.multiply(
      this.power({ num: S, den: ONE }, s),
      this.power({ num: C, den: ONE }, c)
    );
  }

  private sum(terms: ReadonlyArray<Quotient>): Quotient {
    let result: Quotient = { num: new Map(), den: ONE };
    for (const term of terms) {
      if (samePolynomial(result.den, term.den))
        result = { num: plus(result.num, term.num), den: result.den };
      else
        result = {
          num: plus(
            this.product(result.num, term.den),
            this.product(term.num, result.den)
          ),
          den: this.product(result.den, term.den),
        };
    }
    return result;
  }

  private multiply(a: Quotient, b: Quotient): Quotient {
    return { num: this.product(a.num, b.num), den: this.product(a.den, b.den) };
  }

  private power(base: Quotient, n: number): Quotient {
    if (Math.abs(n) > MAX_DEGREE) throw new Unsupported();
    if (n < 0) return this.power(inverse(base), -n);
    let result: Quotient = { num: ONE, den: ONE };
    for (let i = 0; i < n; i++) result = this.multiply(result, base);
    return result;
  }

  private product(a: Polynomial, b: Polynomial): Polynomial {
    if (a === ONE) return b;
    if (b === ONE) return a;
    const result: Polynomial = new Map();
    for (const x of a.values())
      for (const y of b.values()) {
        const n = Math.max(x.exponents.length, y.exponents.length);
        const exponents: number[] = [];
        for (let i = 0; i < n; i++)
          exponents.push((x.exponents[i] ?? 0) + (y.exponents[i] ?? 0));
        this.addReduced(
          result,
          exponents,
          mulRational(x.coefficient, y.coefficient)
        );
      }
    return result;
  }

  /** Add a monomial to `p`, reduced by the Pythagorean identities. The factors
   * are reduced, so a reduced function has at most the exponent 2 here. */
  private addReduced(
    p: Polynomial,
    exponents: number[],
    coefficient: Rational
  ): void {
    // Each reduction is counted: the square of a product of the sines of `n`
    // angles has `2ⁿ` monomials.
    if (++this.monomials > MAX_MONOMIALS) throw new Unsupported();
    const i = exponents.findIndex(
      (e, k) => e >= 2 && this.kinds[k] !== 'other'
    );
    if (i < 0) {
      addMonomial(p, exponents, coefficient);
      return;
    }
    // sin² = 1 − cos², sinh² = −1 + cosh²
    // cos² = 1 − sin², cosh² = 1 + sinh²
    const minus = negRational(coefficient);
    const kind = this.kinds[i];
    const one = [...exponents];
    one[i] -= 2;
    const square = [...one];
    const other = kind === 'sin' || kind === 'sinh' ? i + 1 : i - 1;
    square[other] = (square[other] ?? 0) + 2;
    this.addReduced(p, one, kind === 'sinh' ? minus : coefficient);
    this.addReduced(
      p,
      square,
      kind === 'sin' || kind === 'cos' ? minus : coefficient
    );
  }
}

function addMonomial(
  p: Polynomial,
  exponents: ReadonlyArray<number>,
  coefficient: Rational
): void {
  let n = exponents.length;
  while (n > 0 && exponents[n - 1] === 0) n -= 1;
  const trimmed = exponents.slice(0, n);
  const key = trimmed.join(',');
  const known = p.get(key);
  const total = reducedRational(
    known === undefined
      ? coefficient
      : addRational(known.coefficient, coefficient)
  );
  if (isZero(total)) p.delete(key);
  else p.set(key, { exponents: trimmed, coefficient: total });
}

const ONE: Polynomial = new Map([
  ['', { exponents: [], coefficient: [1, 1] as Rational }],
]);

/** `coefficient · g`, where `g` is the generator at `index`. */
function generator(index: number, coefficient: number): Polynomial {
  const result: Polynomial = new Map();
  const exponents = new Array<number>(index + 1).fill(0);
  exponents[index] = 1;
  addMonomial(result, exponents, [coefficient, 1]);
  return result;
}

function constant(r: Rational): Quotient {
  const num: Polynomial = new Map();
  addMonomial(num, [], r);
  return { num, den: ONE };
}

function inverse({ num, den }: Quotient): Quotient {
  // The quotient has no value.
  if (num.size === 0) throw new Unsupported();
  return { num: den, den: num };
}

function plus(a: Polynomial, b: Polynomial): Polynomial {
  const result = new Map(a);
  for (const { exponents, coefficient } of b.values())
    addMonomial(result, exponents, coefficient);
  return result;
}

function scale(p: Polynomial, r: Rational): Polynomial {
  const result: Polynomial = new Map();
  for (const { exponents, coefficient } of p.values())
    addMonomial(result, exponents, mulRational(coefficient, r));
  return result;
}

/** The number `r` such that `a` is `r·b`, or `undefined`. */
function ratioOf(a: Polynomial, b: Polynomial): Rational | undefined {
  if (a.size !== b.size) return undefined;
  let ratio: Rational | undefined;
  for (const [key, { coefficient }] of a) {
    const other = b.get(key);
    if (other === undefined) return undefined;
    const r = divRational(coefficient, other.coefficient);
    if (ratio === undefined) ratio = reducedRational(r);
    else if (!isZero(addRational(r, negRational(ratio)))) return undefined;
  }
  return ratio;
}

function samePolynomial(a: Polynomial, b: Polynomial): boolean {
  if (a === b) return true;
  const ratio = ratioOf(a, b);
  return ratio !== undefined && isOne(ratio);
}

/**
 * Replace a sum of circular or hyperbolic functions by an equal expression
 * without such a function, when there is one: `cos(2x) − (1 − 2sin(x)²)` and
 * `tan(x)·cos(x) − sin(x)` are 0, `y + cos(2x) + 2sin(x)²` is `y + 1` and
 * `r²·sinh(x)² − r²·cosh(x)²` is `−r²`.
 *
 * The terms are compared as polynomials in the sines and the cosines
 * (`TrigAlgebra`), so the rule decides each identity that follows from the
 * Pythagorean and the angle-addition identities, with exact real coefficients
 * and a limited size. It does not look for a shorter form of a sum whose value depends on an angle:
 * `cos(x)⁴ − sin(x)⁴` stays as it is, and `cos(x)⁴ − sin(x)⁴ − cos(2x)` is 0.
 *
 * As for the other rules, the value of the result at a pole of a term is not
 * the value of the sum (`docs/SIMPLIFY.md`, "Undefined points and
 * collections").
 */
export function simplifyTrigSum(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Add') || x.nops > MAX_TERMS) return undefined;

  const calls: Expression[] = [];
  const trigTerms: Expression[] = [];
  const otherTerms: Expression[] = [];
  for (const term of x.ops) {
    const n = calls.length;
    collectCalls(term, calls);
    (calls.length > n ? trigTerms : otherTerms).push(term);
  }
  // One call cannot cancel, and neither can the terms of a sum with one term.
  if (calls.length < 2 || trigTerms.length < 2) return undefined;
  // Two draws of `Random()` are two independent values.
  if (!trigTerms.every((t) => isMergeable(t))) return undefined;

  const ce = x.engine;
  const algebra = new TrigAlgebra(calls);
  const step = (
    terms: ReadonlyArray<Expression>,
    rest: ReadonlyArray<Expression>
  ): RuleStep | undefined => {
    let value: Expression | undefined;
    try {
      value = algebra.valueWithoutAngles(terms);
    } catch (e) {
      if (e instanceof Unsupported) return undefined;
      throw e;
    }
    if (value === undefined) return undefined;
    value = add(value, ...rest);
    // The value is expanded: `(a + b)⁹·cos(2x) + 2(a + b)⁹·sin(x)²` would get
    // ten terms.
    if (ce.costFunction(value) >= ce.costFunction(x)) return undefined;
    return {
      value,
      because: 'sum of trigonometric functions without an angle',
    };
  };

  const result = step(trigTerms, otherTerms);
  if (result !== undefined || otherTerms.length === 0) return result;
  // The other terms can cancel a value that is a quotient:
  // `cos(x)/(a + cos(x)) + a/(a + cos(x)) − 1`.
  return otherTerms.every((t) => isMergeable(t)) ? step(x.ops, []) : undefined;
}

/**
 * Cancel the common factors of a quotient that holds circular or hyperbolic
 * functions of two or more angles: `sin(2u)/sin(u)` is `2cos(u)`, and
 * `(sin(u)·sin(2u)/2 + cos(u)³)/(c·cos(u))` is `1/c`.
 *
 * The numerator and the denominator are read as polynomials in the sines and
 * the cosines of the largest common submultiples of the angles
 * (`TrigAlgebra`), so a factor that shows only after `sin(2u)` is written
 * `2sin(u)·cos(u)` cancels. The result is kept only when it costs less. A
 * quotient of functions of one angle is left to the other rules.
 *
 * It does not find each quotient that can be reduced: the polynomials of
 * `cos(2u)/(cos(u) − sin(u))` have no common factor, and the value is
 * `cos(u) + sin(u)`.
 */
export function simplifyTrigQuotient(x: Expression): RuleStep | undefined {
  if (!isFunction(x, 'Divide')) return undefined;

  const denominatorCalls: Expression[] = [];
  collectCalls(x.op2, denominatorCalls);
  if (denominatorCalls.length === 0) return undefined;
  const calls = [...denominatorCalls];
  collectCalls(x.op1, calls);
  const angle = (call: Expression) => (isFunction(call) ? call.op1 : call);
  if (calls.every((call) => angle(call).isSame(angle(calls[0]))))
    return undefined;
  if (calls.length > MAX_TERMS) return undefined;
  // Two draws of `Random()` are two independent values.
  if (!isMergeable(x)) return undefined;

  const cost = x.engine.costFunction;
  let best: Expression | undefined;
  for (const reducedFunction of ['sin', 'cos'] as const) {
    const algebra = new TrigAlgebra(calls, reducedFunction);
    for (const multiplyReduced of [false, true]) {
      try {
        const value = algebra.withoutCommonFactors(x, multiplyReduced);
        if (value !== undefined && cost(value) < cost(best ?? x)) best = value;
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
      }
    }
  }
  if (best === undefined) return undefined;
  return {
    value: best,
    because: 'cancel common trigonometric factors',
  };
}
