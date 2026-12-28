/**
 * The limit of an expression as `x → +∞` from its asymptotic expansion in the
 * functions `x^a·(ln x)^b`, times one exponential factor.
 *
 * These functions are enough for the limits of the ratio test, of the root
 * test, of Stirling's formula and of `(1 + c/x)^x`. The growth of the terms
 * does not decide such a limit, because the largest terms cancel:
 * `(x!)^{1/x}/x = exp(ln(x!)/x − ln x)`, where `ln(x!)/x = ln x − 1 + …`.
 *
 * Each expansion is truncated, and it holds the order of the terms that it
 * omits. No numeric sample is used: a limit is given only when the terms that
 * decide it are known, and when the signs and the zeros that it depends on are
 * proved by the caller's tests.
 */
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { checkDeadline } from '../../common/interruptible.js';
import { exactRationalExponent } from '../boxed-expression/numerics.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  libraryFunction,
} from '../library-shadowing.js';
import { bernoulliRational } from '../numerics/bernoulli.js';
import {
  add as addRational,
  mul as mulRational,
  isMachineRational,
  reducedRational,
} from '../numerics/rationals.js';
import type { Rational } from '../numerics/types.js';

/** The tests of a coefficient (an expression that does not contain `x`). */
export interface CoefficientTests {
  /** `c` is proved to be 0. */
  isZero(c: Expression): boolean;
  /** `c` is proved to be different from 0. */
  isNonZero(c: Expression): boolean;
  /** The sign of the real constant `c`: 1, −1, or 0 when it is not known. */
  sign(c: Expression): number;
}

/** A reduced rational power of `x`. */
type Exponent = [number, number];

/** The term `c·x^a·(ln x)^b`. */
type Term = { a: Exponent; b: number; c: Expression };

/**
 * A sum of terms, with the largest first. The omitted terms are
 * `O(x^{rest + ε})` for every `ε > 0`, so a power of `ln x` can multiply
 * `x^rest`. The sum is exact when `rest` is `undefined`.
 */
type Sum = { terms: Term[]; rest: Exponent | undefined };

/**
 * The function `exp(e)·s`. `e` is exact and has only terms that are not
 * bounded. Its terms in `ln x` have a coefficient that is not rational:
 * `exp((p/q)·ln x)` is `x^{p/q}`, and is part of `s`.
 */
type Value = { e: Term[]; s: Sum };

/** Thrown when the expansion does not exist, is not supported or is too short.
 * `isTooShort` tells that more terms can give it. */
class NoExpansion extends Error {
  constructor(readonly isTooShort = false) {
    super();
  }
}

/** The numbers of powers of `x` to compute after the first one. The second
 * number is used when the first one omits a term that the limit needs. */
const WINDOWS = [3, 8];

/** The largest number of terms of a sum. */
const MAX_TERMS = 200;

/** The largest number of powers of `δ` in the expansion of `f(1 + δ)`. */
const MAX_POWERS = 24;

const ZERO: Exponent = [0, 1];
const ONE: Exponent = [1, 1];

function asExponent(r: Rational): Exponent {
  const p = reducedRational(r);
  if (!isMachineRational(p)) throw new NoExpansion();
  return p;
}

const plus = (p: Exponent, q: Exponent): Exponent =>
  asExponent(addRational(p, q));

const times = (p: Exponent, q: Exponent): Exponent =>
  asExponent(mulRational(p, q));

const negated = ([n, d]: Exponent): Exponent => [-n, d];

function compareRationals(p: Exponent, q: Exponent): number {
  return Math.sign(plus(p, negated(q))[0]);
}

function maxRational(
  p: Exponent | undefined,
  q: Exponent | undefined
): Exponent | undefined {
  if (p === undefined) return q;
  if (q === undefined) return p;
  return compareRationals(p, q) >= 0 ? p : q;
}

/**
 * The limit of `body` as `x → +∞`, or `undefined` when its expansion does not
 * decide it.
 */
export function limitFromAsymptoticExpansion(
  body: Expression,
  x: string,
  tests: CoefficientTests
): Expression | undefined {
  return readExpansion(body, x, tests, (expansion, v) => expansion.limit(v));
}

/**
 * The sign of `body` for every large enough `x`: `1` or `−1`, or `0` when its
 * expansion does not prove it.
 */
export function signFromAsymptoticExpansion(
  body: Expression,
  x: string,
  tests: CoefficientTests
): number {
  return (
    readExpansion(body, x, tests, (expansion, v) => expansion.sign(v)) ?? 0
  );
}

/** The result of `read` for the expansion of `body`, with more terms when it
 * is too short, or `undefined` when there is none. */
function readExpansion<T>(
  body: Expression,
  x: string,
  tests: CoefficientTests,
  read: (expansion: AsymptoticExpansion, v: Value) => T
): T | undefined {
  if (!isTransitivelyPure(body)) return undefined;
  for (const window of WINDOWS) {
    const expansion = new AsymptoticExpansion(body.engine, x, tests, window);
    try {
      return read(expansion, expansion.expand(body));
    } catch (e) {
      if (!(e instanceof NoExpansion)) throw e;
      // More terms do not give the sign of a coefficient.
      if (!e.isTooShort) return undefined;
    }
  }
  return undefined;
}

class AsymptoticExpansion {
  constructor(
    private readonly ce: ComputeEngine,
    private readonly x: string,
    private readonly tests: CoefficientTests,
    private readonly window: number
  ) {}

  // ── The limit of an expansion ──────────────────────────────────────────

  limit(v: Value): Expression | undefined {
    const { ce, tests } = this;
    const [lead] = v.s.terms;
    if (lead === undefined) {
      if (v.s.rest === undefined) return ce.Zero;
      const vanishes = v.e.length === 0 && compareRationals(v.s.rest, ZERO) < 0;
      if (!vanishes) throw new NoExpansion(true);
      return ce.Zero;
    }

    // `exp(e)·x^a = exp(e + a·ln x)`. The factor `(ln x)^b` is smaller than
    // each term of that exponent.
    const exponent = this.add(
      { terms: v.e, rest: undefined },
      { terms: this.logPower(lead.a), rest: undefined }
    ).terms;
    if (exponent.length > 0) {
      const direction = tests.sign(exponent[0].c);
      if (direction < 0) return ce.Zero;
      // With a term that is not real, as in `exp(x² + i·x)`, the direction of
      // the value in the complex plane turns, and the limit is no signed
      // infinity.
      if (direction === 0 || !isRealSum(exponent)) return undefined;
      return this.infinity(lead.c);
    }
    if (lead.b > 0) return this.infinity(lead.c);
    if (lead.b < 0) return ce.Zero;
    return lead.c.simplify();
  }

  /** The sign of `v` for a large `x`: the one of its first coefficient,
   * because `exp(e)`, the powers of `x` and those of `ln x` are positive. */
  sign(v: Value): number {
    const [lead] = v.s.terms;
    if (lead === undefined) {
      if (v.s.rest === undefined) return 0;
      throw new NoExpansion(true);
    }
    return isRealSum(v.e) ? this.tests.sign(lead.c) : 0;
  }

  private infinity(c: Expression): Expression | undefined {
    const sign = this.tests.sign(c);
    if (sign === 0) return undefined;
    return sign > 0 ? this.ce.PositiveInfinity : this.ce.NegativeInfinity;
  }

  // ── The expansion of an expression ─────────────────────────────────────

  expand(e: Expression): Value {
    const { ce, x } = this;
    checkDeadline(ce._deadlineFrame);
    if (!e.has(x)) return this.value(this.constant(this.coefficient(e)));
    if (isSymbol(e)) return this.value(this.monomial(ONE, 0, ce.One));
    if (!isFunction(e) || !isLibraryOperator(e)) throw new NoExpansion();

    const { ops } = e;
    const arg = (i: number): Value => this.expand(ops[i]);
    switch (e.operator) {
      case 'Add':
        return ops.map((op) => this.expand(op)).reduce(this.addValues);
      case 'Subtract':
        if (ops.length !== 2) break;
        return this.addValues(arg(0), this.negate(arg(1)));
      case 'Negate':
        return this.negate(arg(0));
      case 'Multiply':
        return ops.map((op) => this.expand(op)).reduce(this.mulValues);
      case 'Divide':
        if (ops.length !== 2) break;
        return this.mulValues(arg(0), this.rationalPower(arg(1), [-1, 1]));
      case 'Sqrt':
        return this.rationalPower(arg(0), [1, 2]);
      case 'Root':
        if (ops.length !== 2) break;
        return this.power(ops[0], this.call('Divide', [ce.One, ops[1]]));
      case 'Power':
        if (ops.length !== 2) break;
        return this.power(ops[0], ops[1]);
      case 'Exp':
        return this.exp(this.plain(arg(0)));
      case 'Sin':
      case 'Cos': {
        // compose requires a negative leading power. In particular, it
        // refuses sin(x) at infinity but expands sin(1/x) inside a log.
        if (ce.angularUnit !== 'rad' || ops.length !== 1)
          throw new NoExpansion();
        const u = this.plain(arg(0));
        let factorial = 1n;
        const odd = e.operator === 'Sin' ? 1 : 0;
        const series = this.compose(u, (k) => {
          if (k > 0) factorial *= BigInt(k);
          if (k % 2 !== odd) return ZERO;
          return [k % 4 < 2 ? 1n : -1n, factorial];
        });
        return this.value(series);
      }
      case 'Ln':
      case 'Log': {
        // `Ln(u)` is the natural logarithm, and `Log(u)` has the base 10.
        const log = this.ln(arg(0));
        if (e.operator === 'Ln' && ops.length === 1) return this.value(log);
        const base =
          ops.length > 1 ? this.ln(arg(1)) : this.lnOf(ce.number(10));
        return this.mulValues(
          this.value(log),
          this.rationalPower(this.value(base), [-1, 1])
        );
      }
      case 'Factorial':
        return this.exp(this.lnGamma(this.increment(arg(0))));
      case 'Gamma':
        if (ops.length !== 1) break;
        return this.exp(this.lnGamma(this.plain(arg(0))));
      case 'GammaLn': {
        if (ops.length !== 1) break;
        // The value of `GammaLn` is the principal logarithm of `Γ`. It is the
        // sum of Stirling's series only for a real argument: for `x + i` the
        // imaginary part of that sum grows, and the one of `GammaLn` does not.
        const u = this.plain(arg(0));
        if (!isRealSum(u.terms)) throw new NoExpansion();
        return this.value(this.lnGamma(u));
      }
      case 'Digamma':
        return this.value(this.digamma(this.plain(arg(0))));
      case 'HarmonicNumber': {
        if (ops.length !== 1) break;
        // `H(u) = ψ(u + 1) + γ`
        const gamma = this.constant(
          ce._librarySymbol('EulerGamma') ?? ce.symbol('EulerGamma')
        );
        const psi = this.digamma(this.increment(arg(0)));
        return this.value(this.add(psi, gamma));
      }
    }
    throw new NoExpansion();
  }

  /** A call of the library operator `name`, also when a program gives this
   * name another definition. */
  private call(name: string, ops: ReadonlyArray<Expression>): Expression {
    return libraryFunction<Expression>(this.ce, name, ops);
  }

  private coefficient(e: Expression): Expression {
    const c = e.evaluate();
    if (
      !c.isValid ||
      c.isNaN === true ||
      c.isFinite === false ||
      !(c.type.isUnknown || c.type.matches('number'))
    )
      throw new NoExpansion();
    return c;
  }

  private power(base: Expression, exponent: Expression): Value {
    if (!exponent.has(this.x)) {
      const k = this.coefficient(exponent);
      const r = exactRationalExponent(k);
      if (r !== undefined)
        return this.rationalPower(this.expand(base), asExponent(r));
    }
    const v = this.plain(this.expand(exponent));
    if (isLibraryConstant(base, 'ExponentialE') && !base.has(this.x))
      return this.exp(v);
    return this.exp(this.mul(v, this.ln(this.expand(base))));
  }

  // ── Functions of an expansion ──────────────────────────────────────────

  /** `v^r`. An integer power has one value for every `v`. Another power needs
   * a positive `v`, so that `(exp(e)·s)^r` is `exp(r·e)·s^r`. */
  private rationalPower(v: Value, r: Exponent): Value {
    const { ce, tests } = this;
    if (r[0] === 0) return this.value(this.constant(ce.One));
    if (r[0] === 1 && r[1] === 1) return v;
    const isInteger = r[1] === 1;
    if (!isInteger) this.assertReal(v.e);
    const e = this.scale(v.e, ce.number(r));

    // A small power of an exact sum is exact.
    if (isInteger && r[0] > 0 && r[0] <= 4 && v.s.rest === undefined) {
      let s = v.s;
      for (let i = 1; i < r[0]; i++) s = this.mul(s, v.s);
      return { e, s };
    }

    const { lead, delta } = this.factorLead(v.s);
    if (isInteger ? !tests.isNonZero(lead.c) : tests.sign(lead.c) <= 0)
      throw new NoExpansion();
    const b = (lead.b * r[0]) / r[1];
    if (!Number.isSafeInteger(b)) throw new NoExpansion();
    const c = this.call('Power', [lead.c, ce.number(r)]).evaluate();
    const s = this.compose(delta, (k) => {
      // The binomial coefficient `r(r − 1)…(r − k + 1)/k!`
      let binomial: Rational = ONE;
      for (let i = 0; i < k; i++)
        binomial = reducedRational(
          mulRational(binomial, times(plus(r, [-i, 1]), [1, i + 1]))
        );
      return binomial;
    });
    return { e, s: this.mul(this.monomial(times(lead.a, r), b, c), s) };
  }

  /** `ln v`, for a positive `v`. */
  private ln(v: Value): Sum {
    this.assertReal(v.e);
    const { lead, delta } = this.factorLead(v.s);
    // `ln ln x` is not a function of the scale.
    if (lead.b !== 0 || this.tests.sign(lead.c) <= 0) throw new NoExpansion();
    const log = this.compose(delta, (k) =>
      k === 0 ? ZERO : [k % 2 === 1 ? 1 : -1, k]
    );
    return [
      { terms: v.e, rest: undefined },
      { terms: this.logPower(lead.a), rest: undefined },
      this.lnOf(lead.c),
      log,
    ].reduce(this.add);
  }

  /** `ln c`, for a positive constant `c`. */
  private lnOf(c: Expression): Sum {
    return this.constant(this.call('Ln', [c]).simplify().evaluate());
  }

  /** `exp c`, for a constant `c`. The factor for a term `r·ln u` of `c` is
   * `u^r`, so that `exp(½·ln 2 + ½·ln π)` is `√(2π)`. */
  private expOf(c: Expression): Expression {
    const { ce } = this;
    const terms = isFunction(c, 'Add') && isLibraryOperator(c) ? c.ops : [c];
    const factors = terms.map((term) => {
      const [k, t] = term.toNumericValue();
      const isLog = isFunction(t, 'Ln') && t.nops === 1 && isLibraryOperator(t);
      return isLog
        ? this.call('Power', [t.op1, ce.number(k)])
        : this.call('Exp', [term]);
    });
    return this.call('Multiply', factors).simplify().evaluate();
  }

  /** `exp s`. */
  private exp(s: Sum): Value {
    const { ce } = this;
    if (s.rest !== undefined && compareRationals(s.rest, ZERO) >= 0)
      throw new NoExpansion(true);
    const e: Term[] = [];
    const small: Term[] = [];
    let factor = this.constant(ce.One);
    for (const t of s.terms) {
      const order = compareRationals(t.a, ZERO);
      if (order < 0) small.push(t);
      else if (order > 0 || t.b > 1) e.push(t);
      else if (t.b === 1) {
        const r = exactRationalExponent(t.c);
        if (r === undefined) e.push(t);
        else factor = this.mul(factor, this.monomial(asExponent(r), 0, ce.One));
      } else if (t.b === 0) {
        factor = this.mul(factor, this.constant(this.expOf(t.c)));
      } else throw new NoExpansion(); // `exp(1/ln x)`
    }
    let factorial = 1n;
    const series = this.compose({ terms: small, rest: s.rest }, (k) => {
      if (k > 0) factorial *= BigInt(k);
      return [1n, factorial];
    });
    return { e, s: this.mul(factor, series) };
  }

  /** `ln Γ(u)` for `u → +∞`, by Stirling's series (DLMF 5.11.1). */
  private lnGamma(u: Sum): Sum {
    const { ce } = this;
    const log = this.ln(this.value(u));
    const half = this.constant(ce.number([-1, 2]));
    const lnTwoPi = this.lnOf(
      this.call('Multiply', [ce.number(2), ce.Pi]).evaluate()
    );
    return [
      this.mul(this.add(u, half), log),
      this.mul(this.constant(ce.NegativeOne), u),
      this.mul(this.constant(ce.number([1, 2])), lnTwoPi),
      this.bernoulliSeries(u, -1, (k) => 2 * k * (2 * k - 1)),
    ].reduce(this.add);
  }

  /** `ψ(u)` for `u → +∞` (DLMF 5.11.2). */
  private digamma(u: Sum): Sum {
    const { ce } = this;
    const inverse = this.plain(this.rationalPower(this.value(u), [-1, 1]));
    return [
      this.ln(this.value(u)),
      this.mul(this.constant(ce.number([-1, 2])), inverse),
      this.bernoulliSeries(u, 0, (k) => -2 * k),
    ].reduce(this.add);
  }

  /** `Σ_{k≥1} B_{2k}/d(k)·u^{−2k − shift}` for `u → +∞`. */
  private bernoulliSeries(
    u: Sum,
    shift: number,
    d: (k: number) => number
  ): Sum {
    const { ce } = this;
    const [lead] = u.terms;
    if (lead === undefined) throw new NoExpansion(u.rest !== undefined);
    if (compareRationals(lead.a, ZERO) <= 0) throw new NoExpansion();
    const power = (k: number): Exponent => times(lead.a, [-2 * k - shift, 1]);
    let sum: Sum = { terms: [], rest: undefined };
    let k = 1;
    for (; k <= MAX_POWERS; k++) {
      if (compareRationals(power(k), [-this.window, 1]) <= 0) break;
      const [n, m] = bernoulliRational(2 * k);
      const c = ce.number([n, m * BigInt(d(k))]);
      const p = this.rationalPower(this.value(u), [-2 * k - shift, 1]);
      sum = this.add(sum, this.mul(this.constant(c), this.plain(p)));
    }
    return this.truncate(sum, power(k));
  }

  /**
   * `s = lead·(1 + delta)`, where `delta → 0`. The first power of `x` must
   * have one term: `ln x + 1` has two, and `1/(ln x + 1)` is not a finite sum
   * of powers of `ln x`.
   */
  private factorLead(s: Sum): { lead: Term; delta: Sum } {
    const [lead, next] = s.terms;
    if (lead === undefined) throw new NoExpansion(s.rest !== undefined);
    if (next !== undefined && compareRationals(next.a, lead.a) === 0)
      throw new NoExpansion();
    if (s.terms.length === 1 && s.rest === undefined)
      return { lead, delta: { terms: [], rest: undefined } };
    if (!this.tests.isNonZero(lead.c)) throw new NoExpansion();
    const inverse = this.call('Divide', [this.ce.One, lead.c]);
    const delta = this.mul(
      this.monomial(negated(lead.a), -lead.b, inverse.evaluate()),
      { terms: s.terms.slice(1), rest: s.rest }
    );
    return { lead, delta };
  }

  /** `Σ_{k≥0} f(k)·delta^k`, where `delta → 0`. `f` is called with
   * `k = 0, 1, 2, …` in this order. */
  private compose(delta: Sum, f: (k: number) => Rational): Sum {
    const { ce } = this;
    let sum = this.constant(ce.number(f(0)));
    if (delta.terms.length === 0 && delta.rest === undefined) return sum;
    const order = delta.terms[0]?.a ?? delta.rest!;
    if (compareRationals(order, ZERO) >= 0) throw new NoExpansion();

    const small = this.truncate(delta, [-this.window, 1]);
    let power = this.constant(ce.One);
    let k = 1;
    for (; k <= MAX_POWERS; k++) {
      if (compareRationals(times(order, [k, 1]), [-this.window, 1]) <= 0) break;
      power = this.truncate(this.mul(power, small), [-this.window, 1]);
      sum = this.add(sum, this.mul(this.constant(ce.number(f(k))), power));
    }
    // The first omitted power is `delta^k`.
    return this.truncate(sum, times(order, [k, 1]));
  }

  // ── Arithmetic ─────────────────────────────────────────────────────────

  private monomial(a: Exponent, b: number, c: Expression): Sum {
    if (this.tests.isZero(c)) return { terms: [], rest: undefined };
    return { terms: [{ a, b, c }], rest: undefined };
  }

  private constant(c: Expression): Sum {
    return this.monomial(ZERO, 0, c);
  }

  private value(s: Sum): Value {
    return { e: [], s };
  }

  /** The terms of `a·ln x`. */
  private logPower(a: Exponent): Term[] {
    return this.monomial(ZERO, 1, this.ce.number(a)).terms;
  }

  /** The sum of a value that has no exponential factor. */
  private plain(v: Value): Sum {
    if (v.e.length > 0) throw new NoExpansion();
    return v.s;
  }

  private increment(v: Value): Sum {
    return this.add(this.plain(v), this.constant(this.ce.One));
  }

  private scale(terms: Term[], c: Expression): Term[] {
    return this.mul({ terms, rest: undefined }, this.constant(c)).terms;
  }

  /** `ln exp(e) = e` only for a real `e`. */
  private assertReal(terms: Term[]): void {
    if (!isRealSum(terms)) throw new NoExpansion();
  }

  private negate(v: Value): Value {
    return { e: v.e, s: this.mul(this.constant(this.ce.NegativeOne), v.s) };
  }

  private truncate(s: Sum, rest: Exponent): Sum {
    const r = maxRational(s.rest, rest)!;
    return {
      terms: s.terms.filter((t) => compareRationals(t.a, r) > 0),
      rest: r,
    };
  }

  private readonly add = (s: Sum, t: Sum): Sum =>
    this.collect([...s.terms, ...t.terms], maxRational(s.rest, t.rest));

  private mul(s: Sum, t: Sum): Sum {
    const isZero = (u: Sum) => u.terms.length === 0 && u.rest === undefined;
    if (isZero(s) || isZero(t)) return { terms: [], rest: undefined };
    // The order of the product of the omitted terms of `u` and of `v`
    const omitted = (u: Sum, v: Sum): Exponent | undefined =>
      u.rest === undefined
        ? undefined
        : plus(u.rest, maxRational(v.terms[0]?.a, v.rest)!);
    const products: Term[] = [];
    for (const p of s.terms)
      for (const q of t.terms)
        products.push({
          a: plus(p.a, q.a),
          b: p.b + q.b,
          c: p.c.mul(q.c).evaluate(),
        });
    return this.collect(products, maxRational(omitted(s, t), omitted(t, s)));
  }

  /** The sum of `terms`, with the terms of the same function added. */
  private collect(terms: Term[], rest: Exponent | undefined): Sum {
    checkDeadline(this.ce._deadlineFrame);
    const groups = new Map<string, Term[]>();
    for (const t of terms) {
      if (rest !== undefined && compareRationals(t.a, rest) <= 0) continue;
      const key = `${t.a[0]}/${t.a[1]}|${t.b}`;
      const group = groups.get(key);
      if (group) group.push(t);
      else groups.set(key, [t]);
    }
    const result: Term[] = [];
    for (const group of groups.values()) {
      const c = this.sumOfCoefficients(group.map((t) => t.c));
      if (!this.tests.isZero(c)) result.push({ ...group[0], c });
    }
    if (result.length > MAX_TERMS) throw new NoExpansion();
    result.sort((p, q) => compareRationals(q.a, p.a) || q.b - p.b);
    return { terms: result, rest };
  }

  private sumOfCoefficients(cs: Expression[]): Expression {
    if (cs.length === 1) return cs[0];
    const c = this.call('Add', cs).evaluate();
    // A sum of decimal numbers that cancel is a rounding error, and its sign
    // has no meaning.
    if (cs.some(hasInexactNumber)) {
      const size = Math.max(...cs.map((t) => magnitude(t)));
      if (!(magnitude(c) > 1e-9 * size)) throw new NoExpansion();
    }
    return c;
  }

  private readonly mulValues = (u: Value, v: Value): Value => ({
    e: this.add(
      { terms: u.e, rest: undefined },
      { terms: v.e, rest: undefined }
    ).terms,
    s: this.mul(u.s, v.s),
  });

  private readonly addValues = (u: Value, v: Value): Value => {
    const isZero = (w: Value) =>
      w.s.terms.length === 0 && w.s.rest === undefined;
    if (isZero(u)) return v;
    if (isZero(v)) return u;
    const difference = this.add(
      { terms: u.e, rest: undefined },
      { terms: this.scale(v.e, this.ce.NegativeOne), rest: undefined }
    ).terms;
    if (difference.length === 0) return { e: u.e, s: this.add(u.s, v.s) };

    // The value with the smaller exponential is smaller than every power of
    // `x` times the other one. A difference `c·ln x` is only a power of `x`.
    const [lead] = difference;
    if (compareRationals(lead.a, ZERO) === 0 && lead.b === 1)
      throw new NoExpansion();
    const sign = this.tests.sign(lead.c);
    if (sign === 0) throw new NoExpansion();
    const larger = sign > 0 ? u : v;
    const [top] = larger.s.terms;
    if (top === undefined) throw new NoExpansion(true);
    return {
      e: larger.e,
      s: this.truncate(larger.s, plus(top.a, [-this.window, 1])),
    };
  };
}

/** Whether each coefficient is known to be real. The type of `1/a` is not
 * `real`, because `a` can be 0, but a coefficient with a sign is real. */
function isRealSum(terms: Term[]): boolean {
  return terms.every(
    ({ c }) =>
      c.type.matches('real') || c.isPositive === true || c.isNegative === true
  );
}

function hasInexactNumber(e: Expression): boolean {
  if (isNumber(e)) return !e.isExact;
  return isFunction(e) && e.ops.some(hasInexactNumber);
}

/** The absolute value of a constant, or `NaN` when it has no numeric value. */
function magnitude(c: Expression): number {
  const v = c.N();
  return isNumber(v) ? Math.hypot(v.re, v.im) : NaN;
}
