import { MPoly } from '../boxed-expression/multivariate-poly.js';
import {
  rationalCoefficient,
  rationalField,
  type ExactField,
  type RationalCoefficient,
} from './exact-field.js';
import type { MonomialOrder } from './groebner.js';

/**
 * A check of a result of `groebnerBasis()`, for the tests. It shares no code
 * with the algorithm: the polynomials are maps from exponent vectors to
 * coefficients, and the reduction is the plain division algorithm.
 *
 * What it checks:
 * - `reduced`: every element is nonzero and normalized (over GF(p) monic,
 *   with every coefficient of the result a residue in [0, p); over ℚ a
 *   primitive integer polynomial with a positive leading coefficient), and
 *   no term of an element is divisible by the leading monomial of another
 *   element;
 * - `inputsReduceToZero`: every input reduces to 0 modulo the basis, so the
 *   ideal of the inputs is contained in the ideal of the basis;
 * - `sPairsReduceToZero`: the S-polynomial of every pair of elements reduces
 *   to 0 modulo the basis (Buchberger's criterion), so the basis is a Gröbner
 *   basis of its own ideal.
 *
 * Not checked here: that each element of the basis is in the ideal of the
 * inputs. With the three checks, the ideal of the basis contains the ideal
 * of the inputs, and a basis that generates a larger ideal passes.
 * {@link basisInIdealOfInputs} checks the other inclusion, on small systems.
 */
export function verifyGroebnerBasis(
  inputs: readonly MPoly[],
  basis: readonly MPoly[],
  vars: readonly string[],
  options: { order?: MonomialOrder; characteristic?: number | bigint } = {}
): {
  reduced: boolean;
  inputsReduceToZero: boolean;
  sPairsReduceToZero: boolean;
} {
  const p = BigInt(options.characteristic ?? 0);
  const field: ExactField<RationalCoefficient> =
    p === 0n ? rationalField : primeField(p);
  const greater =
    (options.order ?? 'grevlex') === 'lex' ? lexGreater : grevlexGreater;
  const read = (f: MPoly): Poly => readPoly(f, vars, field);
  const g = basis.map(read);
  const leads = g.map((f) => leadingMonomial(f, greater));

  const reduced =
    // Over GF(p), the coefficients of the result are residues in [0, p),
    // checked before `read()` reduces them.
    (p === 0n ||
      basis.every((f) =>
        [...f.terms.values()].every((c) => c >= 0n && c < p)
      )) &&
    g.every((f, i) => {
      if (f.size === 0) return false;
      const lc = f.get(leads[i].join(','))!;
      if (p !== 0n) return lc.numerator === 1n && lc.denominator === 1n;
      let content = 0n;
      for (const c of f.values()) {
        if (c.denominator !== 1n) return false;
        content = gcd(content, c.numerator);
      }
      return lc.numerator > 0n && content === 1n;
    }) &&
    g.every((f, i) =>
      [...f.keys()].every((key) => {
        const e = exponents(key);
        return leads.every((l, j) => j === i || !divides(l, e));
      })
    );

  // The division algorithm with monic divisors.
  const monic = g.map((f, i) =>
    scale(f, field.inv(f.get(leads[i].join(','))!), field)
  );
  const remainderIsZero = (f: Poly): boolean => {
    const rest = new Map(f);
    while (rest.size > 0) {
      const m = leadingMonomial(rest, greater);
      const c = rest.get(m.join(','))!;
      const k = leads.findIndex((l) => divides(l, m));
      if (k < 0) return false;
      const shift = m.map((x, i) => x - leads[k][i]);
      for (const [key, d] of monic[k]) {
        const e = exponents(key).map((x, i) => x + shift[i]);
        add(rest, e.join(','), field.neg(field.mul(c, d)), field);
      }
    }
    return true;
  };

  const inputsReduceToZero = inputs.every((f) => remainderIsZero(read(f)));

  let sPairsReduceToZero = true;
  for (let i = 0; i < monic.length && sPairsReduceToZero; i++)
    for (let j = i + 1; j < monic.length && sPairsReduceToZero; j++) {
      const lcm = leads[i].map((x, k) => Math.max(x, leads[j][k]));
      const s: Poly = new Map();
      for (const [index, sign] of [
        [i, field.one],
        [j, field.neg(field.one)],
      ] as const) {
        const shift = lcm.map((x, k) => x - leads[index][k]);
        for (const [key, d] of monic[index]) {
          const e = exponents(key).map((x, k) => x + shift[k]);
          add(s, e.join(','), field.mul(sign, d), field);
        }
      }
      sPairsReduceToZero = remainderIsZero(s);
    }

  return { reduced, inputsReduceToZero, sPairsReduceToZero };
}

/**
 * Whether every element of `basis` is in the ideal of `inputs`, for the
 * tests: a slow reference that shares no code with `groebnerBasis()`.
 *
 * It runs Buchberger's algorithm on the inputs, writing each polynomial it
 * makes as a combination `Σ cᵢ·fᵢ` of the inputs `fᵢ`. Each element `b` of
 * `basis` is then reduced by these polynomials, and the quotients give
 * cofactors with `b = Σ cᵢ·fᵢ`. The result is `true` only when that
 * identity holds after expansion: the cofactor tracking only finds the
 * cofactors, and the expansion proves the membership. `false` when an element
 * does not reduce to 0 or when the reference makes more than `maxPairs`
 * S-polynomials.
 */
export function basisInIdealOfInputs(
  inputs: readonly MPoly[],
  basis: readonly MPoly[],
  vars: readonly string[],
  options: {
    order?: MonomialOrder;
    characteristic?: number | bigint;
    maxPairs?: number;
  } = {}
): boolean {
  const p = BigInt(options.characteristic ?? 0);
  const field: ExactField<RationalCoefficient> =
    p === 0n ? rationalField : primeField(p);
  const greater =
    (options.order ?? 'grevlex') === 'lex' ? lexGreater : grevlexGreater;
  const zeroKey = vars.map(() => 0).join(',');
  const f = inputs.map((x) => readPoly(x, vars, field));
  const n = f.length;

  // A polynomial `poly` with `poly = base + Σ cof[i]·f[i]`, where `base` is
  // 0 for the polynomials of the reference and the element being reduced
  // for a reduction.
  type Combination = { poly: Poly; cof: Poly[] };
  const g: Combination[] = f.map((poly, i) => ({
    poly: new Map(poly),
    cof: f.map((_, j) =>
      i === j ? new Map([[zeroKey, field.one]]) : new Map()
    ),
  }));
  const leadOf = (x: Combination) => leadingMonomial(x.poly, greater);

  // Subtract `c·x^shift·y` from `x`, with its cofactors.
  const subtract = (
    x: Combination,
    c: RationalCoefficient,
    shift: number[],
    y: Combination
  ): void => {
    const minus = field.neg(c);
    addShifted(x.poly, minus, shift, y.poly, field);
    for (let i = 0; i < n; i++)
      addShifted(x.cof[i], minus, shift, y.cof[i], field);
  };

  // Reduce the leading term of `x` by `g` while one divides it.
  const reduce = (x: Combination): void => {
    while (x.poly.size > 0) {
      const m = leadingMonomial(x.poly, greater);
      const k = g.findIndex((y) => divides(leadOf(y), m));
      if (k < 0) return;
      const l = leadOf(g[k]);
      const c = field.mul(
        x.poly.get(m.join(','))!,
        field.inv(g[k].poly.get(l.join(','))!)
      );
      subtract(
        x,
        c,
        m.map((e, i) => e - l[i]),
        g[k]
      );
    }
  };

  // Buchberger's algorithm, with the product criterion.
  for (let i = g.length - 1; i >= 0; i--)
    if (g[i].poly.size === 0) g.splice(i, 1);
  const pairs: [number, number][] = [];
  for (let j = 1; j < g.length; j++)
    for (let i = 0; i < j; i++) pairs.push([i, j]);
  let count = 0;
  while (pairs.length > 0) {
    if (++count > (options.maxPairs ?? 2000)) return false;
    const [i, j] = pairs.shift()!;
    const li = leadOf(g[i]);
    const lj = leadOf(g[j]);
    if (li.every((e, k) => e === 0 || lj[k] === 0)) continue;
    const lcm = li.map((e, k) => Math.max(e, lj[k]));
    const s: Combination = {
      poly: new Map(),
      cof: f.map(() => new Map()),
    };
    subtract(
      s,
      field.neg(field.inv(g[i].poly.get(li.join(','))!)),
      lcm.map((e, k) => e - li[k]),
      g[i]
    );
    subtract(
      s,
      field.inv(g[j].poly.get(lj.join(','))!),
      lcm.map((e, k) => e - lj[k]),
      g[j]
    );
    reduce(s);
    if (s.poly.size > 0) {
      for (let k = 0; k < g.length; k++) pairs.push([k, g.length]);
      g.push(s);
    }
  }

  return basis.every((b) => {
    const target = readPoly(b, vars, field);
    const x: Combination = {
      poly: new Map(target),
      cof: f.map(() => new Map()),
    };
    reduce(x);
    if (x.poly.size > 0) return false;
    // The proof: b + Σ cof[i]·f[i] expands to 0.
    const sum: Poly = new Map(target);
    for (let i = 0; i < n; i++)
      for (const [key, c] of x.cof[i])
        addShifted(sum, c, exponents(key), f[i], field);
    return sum.size === 0;
  });
}

type Poly = Map<string, RationalCoefficient>;

/** `f` over `vars`, with its coefficients in `field`. */
function readPoly(
  f: MPoly,
  vars: readonly string[],
  field: ExactField<RationalCoefficient>
): Poly {
  const r: Poly = new Map();
  for (const [key, c] of f.terms) {
    const e = vars.map((v) => {
      const i = f.vars.indexOf(v);
      return i < 0 ? 0 : MPoly.exp(key)[i];
    });
    add(r, e.join(','), field.fromInteger(c), field);
  }
  return r;
}

/** Add `c·x^shift·g` to `f`. */
function addShifted(
  f: Poly,
  c: RationalCoefficient,
  shift: number[],
  g: Poly,
  field: ExactField<RationalCoefficient>
): void {
  for (const [key, d] of g) {
    const e = exponents(key).map((x, i) => x + shift[i]);
    add(f, e.join(','), field.mul(c, d), field);
  }
}

function exponents(key: string): number[] {
  return key === '' ? [] : key.split(',').map(Number);
}

function add(
  f: Poly,
  key: string,
  c: RationalCoefficient,
  field: ExactField<RationalCoefficient>
): void {
  const sum = field.add(f.get(key) ?? field.zero, c);
  if (field.isZero(sum)) f.delete(key);
  else f.set(key, sum);
}

function scale(
  f: Poly,
  c: RationalCoefficient,
  field: ExactField<RationalCoefficient>
): Poly {
  const r: Poly = new Map();
  for (const [key, d] of f) r.set(key, field.mul(c, d));
  return r;
}

function leadingMonomial(
  f: Poly,
  greater: (a: number[], b: number[]) => boolean
): number[] {
  let best: number[] | undefined;
  for (const key of f.keys()) {
    const e = exponents(key);
    if (best === undefined || greater(e, best)) best = e;
  }
  return best!;
}

function divides(a: number[], b: number[]): boolean {
  return a.every((x, i) => x <= b[i]);
}

function lexGreater(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function grevlexGreater(a: number[], b: number[]): boolean {
  const da = a.reduce((s, x) => s + x, 0);
  const db = b.reduce((s, x) => s + x, 0);
  if (da !== db) return da > db;
  for (let i = a.length - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

/** GF(p) with residues in `[0, p)` stored as rationals of denominator 1. */
function primeField(p: bigint): ExactField<RationalCoefficient> {
  const mod = (a: bigint) => rationalCoefficient(((a % p) + p) % p);
  const power = (a: bigint, e: bigint): bigint => {
    let r = 1n;
    a %= p;
    while (e > 0n) {
      if (e & 1n) r = (r * a) % p;
      a = (a * a) % p;
      e >>= 1n;
    }
    return r;
  };
  return {
    zero: rationalCoefficient(0n),
    one: rationalCoefficient(1n),
    add: (a, b) => mod(a.numerator + b.numerator),
    neg: (a) => mod(-a.numerator),
    mul: (a, b) => mod(a.numerator * b.numerator),
    // Fermat: a^(p-2) is the inverse of a nonzero residue.
    inv: (a) => mod(power(a.numerator, p - 2n)),
    isZero: (a) => a.numerator === 0n,
    fromInteger: (a) => mod(a),
  };
}
