import {
  CancellationError,
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';
import { MPoly } from '../boxed-expression/multivariate-poly.js';

/**
 * Change of monomial order of a zero-dimensional ideal over ℚ, by the FGLM
 * algorithm (Faugère, Gianni, Lazard, Mora, *Efficient computation of
 * zero-dimensional Gröbner bases by change of ordering*, 1993), and the
 * minimal polynomial of a variable modulo such an ideal.
 *
 * The input is the reduced Gröbner basis of the ideal in the graded reverse
 * lexicographic order, as `groebnerBasis()` returns it. The quotient ring
 * ℚ[x]/I is then a vector space of finite dimension `D`, with the basis of
 * the standard monomials (the monomials that no leading monomial divides).
 * The normal form of each monomial is a vector of this space, and the
 * algorithm finds the linear relations between the normal forms of the
 * monomials, taken in increasing order of the target order. A relation is an
 * element of the ideal; the first relation for each new leading monomial is
 * an element of the new reduced basis.
 *
 * Only ℚ is supported: `Solve` is the only caller, and its systems have
 * rational coefficients.
 *
 * The arithmetic is exact. A vector is an array of integers with a common
 * positive denominator. The linear algebra is fraction-free: the elimination
 * multiplies a vector by an integer instead of dividing it, and the rows are
 * kept primitive.
 */

export type FglmOptions = {
  /** Bound on the operations of the call: each entry of a vector written by
   * a linear combination. Default: {@link FGLM_BUDGET}. */
  budget?: number;
  /** Absolute time in milliseconds, or the engine's `_deadlineFrame`. */
  deadline?: number | DeadlineFrame;
};

/**
 * The default bound on the operations of one call. An operation is a
 * product of 64-bit words ({@link mulCost}); on the development machine one
 * takes about 2.6 ns, and a call that spends this budget stops after about
 * 1 s (katsura-6 over ℚ, whose quotient has dimension 64, needs 3·10⁹
 * operations, 3.8 s; katsura-5 needs 3·10⁷, 36 ms).
 */
export const FGLM_BUDGET = 400_000_000;

/** The largest dimension of the quotient ring that the functions accept. A
 * larger one spends the budget. */
const MAX_DIMENSION = 2000;

/**
 * `true` when the ideal of the reduced (or only minimal) Gröbner basis
 * `basis` is zero-dimensional: for each variable, a leading monomial of the
 * basis is a pure power of it. The basis `[1]` (no solution) is
 * zero-dimensional.
 */
export function isZeroDimensional(
  basis: readonly MPoly[],
  vars: readonly string[],
  order: 'lex' | 'grevlex' = 'grevlex'
): boolean {
  const compare = order === 'lex' ? lexCompare : grevlexCompare;
  const leads = basis.map((g) => readPolynomial(g, vars, compare).mons[0]);
  if (leads.some((m) => m.every((e) => e === 0))) return true;
  return vars.every((_, i) =>
    leads.some((m) => m[i] > 0 && m.every((e, j) => j === i || e === 0))
  );
}

/**
 * The reduced Gröbner basis in the lexicographic order (the first variable
 * of `vars` is the largest) of the zero-dimensional ideal whose reduced
 * grevlex basis is `grevlexBasis`.
 *
 * The result has the form of `groebnerBasis()`: primitive integer
 * polynomials with a positive leading coefficient, sorted by decreasing
 * leading monomial.
 *
 * Throws a `RangeError` when the ideal is not zero-dimensional, and a
 * `CancellationError` with the cause `iteration-limit-exceeded` when the
 * budget is spent, or the cause of the deadline when it expires.
 */
export function fglm(
  grevlexBasis: readonly MPoly[],
  vars: readonly string[],
  options: FglmOptions = {}
): MPoly[] {
  return new ZeroDimensionalIdeal(grevlexBasis, vars, options).lexBasis();
}

/**
 * The minimal polynomial of the variable `vars[index]` modulo the
 * zero-dimensional ideal whose reduced grevlex basis is `grevlexBasis`: the
 * univariate polynomial of least degree in the ideal, as primitive integer
 * coefficients from the constant term up, with a positive leading
 * coefficient. Its roots are the values of the variable at the solutions of
 * the system, over ℂ.
 *
 * Returns `[1]` when the ideal is ⟨1⟩. Throws as {@link fglm}.
 */
export function minimalPolynomial(
  grevlexBasis: readonly MPoly[],
  vars: readonly string[],
  index: number,
  options: FglmOptions = {}
): bigint[] {
  return new ZeroDimensionalIdeal(
    grevlexBasis,
    vars,
    options
  ).minimalPolynomial(index);
}

/**
 * A zero-dimensional ideal over ℚ, given by its reduced grevlex basis. The
 * normal forms that one computation finds are kept for the next ones, and
 * the budget of `options` bounds all of them together.
 *
 * The constructor throws a `RangeError` when the ideal is not
 * zero-dimensional; each method throws as {@link fglm}.
 */
export class ZeroDimensionalIdeal {
  private readonly ring: QuotientRing;
  constructor(
    grevlexBasis: readonly MPoly[],
    private readonly vars: readonly string[],
    options: FglmOptions = {}
  ) {
    this.ring = new QuotientRing(grevlexBasis, vars, options);
  }

  /** The dimension of the quotient ring as a vector space over ℚ: the
   * number of solutions over ℂ, counted with their multiplicities. */
  get dimension(): number {
    return this.ring.dimension;
  }

  /** The reduced lex basis, see {@link fglm}. */
  lexBasis(): MPoly[] {
    return lexBasis(this.ring, this.vars);
  }

  /** See {@link minimalPolynomial}. */
  minimalPolynomial(index: number): bigint[] {
    const { ring } = this;
    if (ring.isUnit) return [1n];
    const echelon = new Echelon(ring);
    let form = ring.normalForm(new Array<number>(ring.n).fill(0));
    for (;;) {
      const relation = echelon.add(form);
      if (relation !== undefined) return primitive(relation);
      form = ring.multiply(index, form);
    }
  }
}

function lexBasis(ring: QuotientRing, vars: readonly string[]): MPoly[] {
  if (ring.isUnit) return [MPoly.constant([...vars], 1n)];
  const n = vars.length;

  // The standard monomials of the lex order found so far, with the normal
  // form of each, and the new basis.
  const staircase: Monomial[] = [];
  const forms: Vector[] = [];
  const leads: Monomial[] = [];
  const result: MPoly[] = [];
  const echelon = new Echelon(ring);

  // The candidates: the products of a variable and a standard monomial, with
  // the normal form of that standard monomial and the variable.
  const candidates = new Map<
    string,
    { m: Monomial; from: number; v: number }
  >();
  const one = new Array<number>(n).fill(0);
  let next: { m: Monomial; form: Vector } | undefined = {
    m: one,
    form: ring.normalForm(one),
  };
  while (next !== undefined) {
    const { m, form } = next;
    const relation = echelon.add(form);
    if (relation === undefined) {
      const index = staircase.length;
      staircase.push(m);
      forms.push(form);
      for (let i = 0; i < n; i++) {
        const p = m.slice();
        p[i] += 1;
        const key = p.join(',');
        if (!candidates.has(key) && !leads.some((l) => divides(l, p)))
          candidates.set(key, { m: p, from: index, v: i });
      }
    } else {
      // `relation[k]` is the coefficient of the k-th standard monomial, and
      // the last entry the coefficient of `m`.
      leads.push(m);
      result.push(relationPolynomial(vars, [...staircase, m], relation));
      for (const [key, c] of candidates)
        if (divides(m, c.m)) candidates.delete(key);
    }

    // The least candidate in the lex order.
    next = undefined;
    let best: { m: Monomial; from: number; v: number } | undefined;
    let bestKey = '';
    for (const [key, c] of candidates)
      if (best === undefined || lexCompare(c.m, best.m) < 0) {
        best = c;
        bestKey = key;
      }
    if (best !== undefined) {
      candidates.delete(bestKey);
      next = { m: best.m, form: ring.multiply(best.v, forms[best.from]) };
    }
  }
  // The relations are found in increasing order of their leading monomials.
  return result.reverse();
}

/**
 * The square-free part of the univariate polynomial `p` (integer
 * coefficients from the constant term up, not all zero): the primitive
 * polynomial with a positive leading coefficient that has the roots of `p`,
 * each once.
 *
 * The budget of `options` bounds the products of coefficients, weighted as
 * in {@link FglmOptions}. Throws as {@link fglm}.
 */
export function squarefreePart(
  p: readonly bigint[],
  options: FglmOptions = {}
): bigint[] {
  const meter = new Meter(options);
  const a = trim([...p]);
  if (a.length <= 2) return primitive(a);
  const derivative = a.slice(1).map((c, i) => c * BigInt(i + 1));
  const g = univariateGcd(a, derivative, meter);
  return primitive(pseudoQuotient(a, g, meter));
}

/** A count of operations against a budget, with a check of the deadline
 * every 4096 operations. */
class Meter {
  private operations = 0;
  private nextCheck = 0;
  private readonly budget: number;
  constructor(private readonly options: FglmOptions) {
    this.budget = options.budget ?? FGLM_BUDGET;
  }

  tick(count: number): void {
    this.operations += count;
    if (this.operations > this.budget)
      throw new CancellationError({
        cause: 'iteration-limit-exceeded',
        message: `Square-free part: more than ${this.budget} operations`,
      });
    if (this.operations >= this.nextCheck) {
      this.nextCheck = this.operations + 4096;
      checkDeadline(this.options.deadline);
    }
  }
}

//
// Monomials
//

/** The exponents of the variables, in the order of `vars`. */
type Monomial = number[];

function degree(m: Monomial): number {
  let d = 0;
  for (const e of m) d += e;
  return d;
}

/** Positive when `a > b`; the first variable is the largest. */
function lexCompare(a: Monomial, b: Monomial): number {
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    if (d !== 0) return d;
  }
  return 0;
}

function grevlexCompare(a: Monomial, b: Monomial): number {
  const d = degree(a) - degree(b);
  if (d !== 0) return d;
  for (let i = a.length - 1; i >= 0; i--) {
    const e = a[i] - b[i];
    if (e !== 0) return -e;
  }
  return 0;
}

/** `a | b` */
function divides(a: Monomial, b: Monomial): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] > b[i]) return false;
  return true;
}

type Polynomial = { mons: Monomial[]; coefs: bigint[] };

/** The terms of `p` over `vars`, sorted by decreasing monomial. */
function readPolynomial(
  p: MPoly,
  vars: readonly string[],
  compare: (a: Monomial, b: Monomial) => number
): Polynomial {
  const index = p.vars.map((v) => {
    const i = vars.indexOf(v);
    if (i < 0)
      throw new RangeError(`The variable \`${v}\` is not in the variable list`);
    return i;
  });
  const terms: [Monomial, bigint][] = [];
  for (const [key, c] of p.terms) {
    if (c === 0n) continue;
    const m: Monomial = new Array(vars.length).fill(0);
    MPoly.exp(key).forEach((e, k) => (m[index[k]] += e));
    terms.push([m, c]);
  }
  terms.sort((a, b) => compare(b[0], a[0]));
  return { mons: terms.map((t) => t[0]), coefs: terms.map((t) => t[1]) };
}

//
// Integers
//

function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** `v` divided by the gcd of its entries, with a positive last nonzero
 * entry. */
function primitive(v: readonly bigint[]): bigint[] {
  let g = 0n;
  for (const c of v) {
    g = gcd(g, c);
    if (g === 1n) break;
  }
  let last = v.length - 1;
  while (last >= 0 && v[last] === 0n) last -= 1;
  if (g === 0n) return [...v];
  if (v[last] < 0n) g = -g;
  return g === 1n ? [...v] : v.map((c) => c / g);
}

//
// The quotient ring
//

/** A vector of the quotient ring: `num / den`, with `den > 0`. */
type Vector = { num: bigint[]; den: bigint; bits: number };

/** The bit length of the largest absolute value of `v`, rounded up to a
 * multiple of 4. */
function maxBits(v: readonly bigint[]): number {
  let m = 0n;
  for (const x of v) {
    const a = x < 0n ? -x : x;
    if (a > m) m = a;
  }
  return 4 * m.toString(16).length;
}

/**
 * The cost of a product of integers of `a` and `b` bits, in operations: an
 * operation is a product of 64-bit words, and the product takes about
 * `k·l` of them for `k` and `l` words. Measured with this weight, a budget
 * bounds the time also when the coefficients grow, as they do over ℚ.
 */
function mulCost(a: number, b: number): number {
  return 1 + Math.floor((1 + Math.floor(a / 64)) * (1 + Math.floor(b / 64)));
}

class QuotientRing {
  readonly n: number;
  /** ℚ[x]/I is zero: the ideal is ⟨1⟩. */
  readonly isUnit: boolean;
  /** The standard monomials of the grevlex order. */
  private readonly standard: Monomial[] = [];
  private readonly standardIndex = new Map<string, number>();
  private readonly basis: Polynomial[];
  private readonly memo = new Map<string, Vector>();
  private operations = 0;
  private nextCheck = 0;
  private readonly budget: number;

  constructor(
    grevlexBasis: readonly MPoly[],
    vars: readonly string[],
    private readonly options: FglmOptions
  ) {
    this.n = vars.length;
    this.budget = options.budget ?? FGLM_BUDGET;
    this.basis = grevlexBasis
      .map((g) => readPolynomial(g, vars, grevlexCompare))
      .filter((g) => g.mons.length > 0);
    this.isUnit = this.basis.some((g) => degree(g.mons[0]) === 0);
    if (this.isUnit) return;
    if (!isZeroDimensional(grevlexBasis, vars))
      throw new RangeError('The ideal is not zero-dimensional');

    // The standard monomials, by a walk from 1 that multiplies by each
    // variable and stops at a multiple of a leading monomial.
    const leads = this.basis.map((g) => g.mons[0]);
    const pending: Monomial[] = [new Array<number>(this.n).fill(0)];
    while (pending.length > 0) {
      const m = pending.pop()!;
      const key = m.join(',');
      if (this.standardIndex.has(key)) continue;
      if (leads.some((l) => divides(l, m))) continue;
      this.standardIndex.set(key, this.standard.length);
      this.standard.push(m);
      if (this.standard.length > MAX_DIMENSION) this.spend();
      this.tick(this.n);
      for (let i = 0; i < this.n; i++) {
        const p = m.slice();
        p[i] += 1;
        pending.push(p);
      }
    }
  }

  get dimension(): number {
    return this.standard.length;
  }

  private spend(): never {
    throw new CancellationError({
      cause: 'iteration-limit-exceeded',
      message: `FGLM: more than ${this.budget} operations`,
    });
  }

  /** Count `count` operations against the budget, and check the deadline
   * every 4096 operations. */
  tick(count: number): void {
    this.operations += count;
    if (this.operations > this.budget) this.spend();
    if (this.operations >= this.nextCheck) {
      this.nextCheck = this.operations + 4096;
      checkDeadline(this.options.deadline);
    }
  }

  /** The normal form of the monomial `m`. */
  normalForm(m: Monomial): Vector {
    const key = m.join(',');
    const known = this.memo.get(key);
    if (known !== undefined) return known;
    const D = this.dimension;
    let result: Vector;
    const index = this.standardIndex.get(key);
    if (index !== undefined) {
      const num = new Array<bigint>(D).fill(0n);
      num[index] = 1n;
      result = { num, den: 1n, bits: 4 };
    } else {
      // `m = q·lm(g)`, thus `lc(g)·m ≡ −q·tail(g)`: each term of `q·tail(g)`
      // is less than `m`, and the recursion stops.
      const g = this.basis.find((g) => divides(g.mons[0], m))!;
      const q = m.map((e, i) => e - g.mons[0][i]);
      const sum = new LinearCombination(D, this);
      for (let k = 1; k < g.mons.length; k++)
        sum.add(
          -g.coefs[k],
          this.normalForm(q.map((e, i) => e + g.mons[k][i]))
        );
      result = sum.result(g.coefs[0]);
    }
    this.memo.set(key, result);
    return result;
  }

  /** The normal form of `x_i·v`. */
  multiply(i: number, v: Vector): Vector {
    const sum = new LinearCombination(this.dimension, this);
    for (let j = 0; j < v.num.length; j++) {
      if (v.num[j] === 0n) continue;
      const m = this.standard[j].slice();
      m[i] += 1;
      sum.add(v.num[j], this.normalForm(m));
    }
    return sum.result(v.den);
  }
}

/** A sum `Σ c·v` of vectors with integer factors `c`. */
class LinearCombination {
  private num: bigint[];
  private den = 1n;
  private bits = 0;
  constructor(
    D: number,
    private readonly ring: QuotientRing
  ) {
    this.num = new Array<bigint>(D).fill(0n);
  }

  add(c: bigint, v: Vector): void {
    // `num/den + c·v.num/v.den`, over the lcm of the denominators.
    const g = gcd(this.den, v.den);
    const s = v.den / g;
    const t = (this.den / g) * c;
    const tBits = maxBits([t]);
    this.ring.tick(
      v.num.length * (mulCost(tBits, v.bits) + mulCost(maxBits([s]), this.bits))
    );
    this.bits = Math.max(this.bits + maxBits([s]), tBits + v.bits) + 1;
    if (s !== 1n) for (let j = 0; j < this.num.length; j++) this.num[j] *= s;
    for (let j = 0; j < this.num.length; j++) this.num[j] += t * v.num[j];
    this.den *= s;
  }

  /** The sum divided by the nonzero integer `d`. */
  result(d: bigint): Vector {
    let num = this.num;
    let den = this.den * d;
    if (den < 0n) {
      num = num.map((c) => -c);
      den = -den;
    }
    let g = den;
    for (const c of num) {
      if (g === 1n) break;
      g = gcd(g, c);
    }
    if (g !== 1n) {
      num = num.map((c) => c / g);
      den /= g;
    }
    this.ring.tick(num.length * mulCost(this.bits, this.bits));
    return { num, den, bits: Math.max(maxBits(num), maxBits([den])) };
  }
}

/**
 * The vectors added so far, in row echelon form, each with its expression as
 * a combination of the added vectors (`comb[k]` is the factor of the k-th
 * added vector, scaled to an integer vector by its denominator).
 */
class Echelon {
  private readonly rows: {
    row: bigint[];
    pivot: number;
    comb: bigint[];
    bits: number;
  }[] = [];
  private count = 0;
  constructor(private readonly ring: QuotientRing) {}

  /**
   * Add the vector `v`. When it is a combination of the vectors added
   * before, return the relation: the factors of the added vectors, the last
   * one for `v`, such that `Σ factor·vector = 0`. Otherwise keep it and
   * return `undefined`.
   */
  add(v: Vector): bigint[] | undefined {
    const index = this.count;
    let row = v.num.slice();
    // The relation is between the vectors, not their integer numerators:
    // `num = den·vector`.
    let comb = new Array<bigint>(index + 1).fill(0n);
    comb[index] = v.den;
    let bits = v.bits;
    for (const r of this.rows) {
      const c = row[r.pivot];
      if (c === 0n) continue;
      const p = r.row[r.pivot];
      const g = gcd(p, c);
      const s = p / g;
      const t = c / g;
      // The products, and the gcds of the content.
      this.ring.tick(
        (row.length + comb.length) *
          (mulCost(maxBits([s]), bits) +
            mulCost(maxBits([t]), r.bits) +
            mulCost(bits, bits))
      );
      row = row.map((x, j) => s * x - t * r.row[j]);
      comb = comb.map(
        (x, j) => s * x - (j < r.comb.length ? t * r.comb[j] : 0n)
      );
      // Keep the row and its combination primitive together.
      let h = 0n;
      for (const x of row) if ((h = gcd(h, x)) === 1n) break;
      if (h !== 1n) for (const x of comb) if ((h = gcd(h, x)) === 1n) break;
      if (h > 1n) {
        row = row.map((x) => x / h);
        comb = comb.map((x) => x / h);
      }
      bits = Math.max(maxBits(row), maxBits(comb));
    }
    const pivot = row.findIndex((x) => x !== 0n);
    if (pivot < 0) return comb;
    this.rows.push({ row, pivot, comb, bits });
    this.count += 1;
    return undefined;
  }
}

/** The polynomial `Σ relation[k]·monomials[k]`, primitive with a positive
 * leading coefficient (the last monomial is the largest). */
function relationPolynomial(
  vars: readonly string[],
  monomials: readonly Monomial[],
  relation: readonly bigint[]
): MPoly {
  const coefs = primitive(relation);
  const p = new MPoly([...vars]);
  for (let k = 0; k < monomials.length; k++)
    if (coefs[k] !== 0n) p.terms.set(MPoly.key(monomials[k]), coefs[k]);
  return p;
}

//
// Univariate polynomials over ℤ, from the constant term up
//

function trim(p: bigint[]): bigint[] {
  while (p.length > 0 && p[p.length - 1] === 0n) p.pop();
  return p;
}

/** The pseudo-remainder of `a` by `b` (`b` not zero). */
function pseudoRemainder(
  a: bigint[],
  b: readonly bigint[],
  meter: Meter
): bigint[] {
  let r = trim([...a]);
  const lb = b[b.length - 1];
  const lbBits = maxBits([lb]);
  const bBits = maxBits(b);
  while (r.length >= b.length) {
    const lr = r[r.length - 1];
    // The products, and the gcds of `primitive()`.
    const rBits = maxBits(r);
    meter.tick(
      r.length * (mulCost(rBits, lbBits) + mulCost(rBits, rBits)) +
        b.length * mulCost(maxBits([lr]), bBits)
    );
    const shift = r.length - b.length;
    r = r.map((c) => c * lb);
    for (let k = 0; k < b.length; k++) r[k + shift] -= lr * b[k];
    trim(r);
    r = primitive(r);
  }
  return r;
}

/** The primitive gcd of `a` and `b`, not both zero. */
function univariateGcd(a: bigint[], b: bigint[], meter: Meter): bigint[] {
  let p = primitive(trim([...a]));
  let q = primitive(trim([...b]));
  while (q.length > 0) {
    const r = pseudoRemainder(p, q, meter);
    p = q;
    q = r.length > 0 ? primitive(r) : r;
  }
  return primitive(p);
}

/** The exact quotient of `a` by its divisor `b`, up to a constant factor. */
function pseudoQuotient(
  a: readonly bigint[],
  b: readonly bigint[],
  meter: Meter
): bigint[] {
  const r = [...a];
  const lb = b[b.length - 1];
  const lbBits = maxBits([lb]);
  const bBits = maxBits(b);
  const q = new Array<bigint>(a.length - b.length + 1).fill(0n);
  // `scale·a = q·b + r`, with `scale` a power of `lb`: each step multiplies
  // the remainder and the quotient by `lb`.
  for (let shift = a.length - b.length; shift >= 0; shift--) {
    const lr = r[shift + b.length - 1];
    const bits = Math.max(maxBits(r), maxBits(q));
    meter.tick(
      (r.length + q.length) * mulCost(bits, lbBits) +
        b.length * mulCost(maxBits([lr]), bBits)
    );
    for (let k = 0; k < r.length; k++) r[k] *= lb;
    for (let k = 0; k < q.length; k++) q[k] *= lb;
    q[shift] += lr;
    for (let k = 0; k < b.length; k++) r[k + shift] -= lr * b[k];
  }
  return trim(q);
}
