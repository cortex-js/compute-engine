// Algebraic numbers as Wolfram has them: PolynomialRoot (Wolfram's Root), MinimalPolynomial,
// IsAlgebraicInteger, AlgebraicNumberNorm and AlgebraicNumberTrace, and the field an algebraic
// number generates: NumberFieldDiscriminant, NumberFieldIntegralBasis, NumberFieldSignature.
// An argument is read as a polynomial in one generator — a radical of a rational, i, the golden
// ratio or a PolynomialRoot. The arithmetic is the engine's `RationalNumberField`. The
// `MinimalPolynomial` of an argument that no one generator holds (radicals of different bases,
// a sum, product, quotient or rational power of them) is built from its operands by resultants;
// anything else is left unevaluated. The reading is checked against the numeric value of the
// argument, so a radical the engine takes on another branch (the real cube root of a negative
// number) is declined, not read as the principal one.

import type {
  Expression,
  IComputeEngine as ComputeEngine,
  SymbolDefinitions,
} from '../global-types.js';
import type { MathJsonExpression } from '../../math-json/types.js';
import { checkDeadlineEvery } from '../../common/interruptible.js';
import { getPolynomialCoefficients } from '../boxed-expression/polynomials.js';
import {
  PolynomialBudgetExceeded,
  rationalCoefficient as q,
  rationalField as Q,
} from '../polynomial/exact-field.js';
import {
  certifiedField,
  validateAlgebraicGenerator,
} from '../polynomial/boxed-number-field.js';
import type {
  NumberFieldElement,
  RationalNumberField,
} from '../polynomial/number-field.js';
import { factorRationalPolynomial } from '../polynomial/factor-rational.js';
import { splittingField } from '../polynomial/splitting-field.js';
import {
  degree,
  hermiteBasis,
  isIntegral,
  maximalOrder,
  minimalPolynomial,
  orderDiscriminant,
  type Order,
  type Poly,
  realRootCount,
} from '../numerics/number-field.js';
import {
  type Complex,
  matchRoots,
  orderedRoots,
  refineRoot,
} from '../numerics/ordered-polynomial-roots.js';
import { gcd } from '../numerics/numeric-bigint.js';

type Json = unknown;

/** A rational, `num / den` with `den > 0`. */
interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

const rational = (num: bigint, den = 1n): Rational => {
  if (den < 0n) [num, den] = [-num, -den];
  const g = gcd(num, den) || 1n;
  return { num: num / g, den: den / g };
};

const rationalJson = (r: Rational): Json =>
  r.den === 1n
    ? numberJson(r.num)
    : ['Rational', numberJson(r.num), numberJson(r.den)];

/** An integer literal, as a string past the doubles' exact range. */
const numberJson = (n: bigint): Json =>
  n <= BigInt(Number.MAX_SAFE_INTEGER) && n >= -BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(n)
    : { num: n.toString() };

/**
 * The name of the library operator of `j` when `j` is its call written with
 * the qualified head (`["Apply", ["Module", "Divide"], …]`): the MathJSON of
 * a number or of a library call in a scope where the user defines `Divide`
 * (CE-1935).
 */
const qualifiedHead = (j: Json): string | undefined => {
  if (!Array.isArray(j) || j[0] !== 'Apply') return undefined;
  const callee = j[1];
  return Array.isArray(callee) &&
    callee.length === 2 &&
    callee[0] === 'Module' &&
    typeof callee[1] === 'string'
    ? callee[1]
    : undefined;
};
const head = (j: Json): string | undefined =>
  qualifiedHead(j) ??
  (Array.isArray(j) && typeof j[0] === 'string' ? j[0] : undefined);
const args = (j: Json): Json[] =>
  !Array.isArray(j) ? [] : j.slice(qualifiedHead(j) === undefined ? 1 : 2);

/** A rational literal, as MathJSON writes one. */
function rationalOf(j: Json): Rational | undefined {
  if (typeof j === 'number')
    return Number.isInteger(j) ? rational(BigInt(j)) : undefined;
  if (typeof j === 'object' && j !== null && !Array.isArray(j) && 'num' in j) {
    const text = String((j as { num: unknown }).num);
    return /^-?\d+$/.test(text) ? rational(BigInt(text)) : undefined;
  }
  const h = head(j);
  if (h === 'Rational') {
    const [a, b] = args(j).map(rationalOf);
    return a && b && a.den === 1n && b.den === 1n && b.num !== 0n
      ? rational(a.num, b.num)
      : undefined;
  }
  if (h === 'Negate') {
    const a = rationalOf(args(j)[0]);
    return a && rational(-a.num, a.den);
  }
  return undefined;
}

// --- the generator --------------------------------------------------------------------------

/** Fields past this degree aren't attempted. */
const MAX_DEGREE = 12;

/** Powers past this, of the generator or of a sum in it, aren't expanded; nested powers multiply. */
const MAX_POWER = 256n;

/** Work the splitting field of one polynomial may take: a degree 4 polynomial with group S₄ stops here, not after seconds. */
const SPLITTING_OPERATIONS = 500_000;

const POLYNOMIAL_ROOT = 'PolynomialRoot';

/**
 * What an argument is written in: one radical bᵐ/ᵏ of a rational, or one PolynomialRoot: the
 * `k`-th root of `polynomial`, a primitive integer polynomial with positive leading coefficient,
 * or an abstract root of it that no embedding picks (`k` is absent).
 */
type Atom = RadicalAtom | RootAtom;

interface RadicalAtom {
  readonly kind: 'radical';
  readonly base: Rational;
  readonly index: number;
  readonly power: number;
}

interface RootAtom {
  readonly kind: 'root';
  /** The expression the root is written as. */
  readonly written: Json;
  readonly polynomial: readonly bigint[];
  readonly k: number | undefined;
}

/** The deadline of the engine's current time limit, checked every so many calls (it throws to stop). */
const tickOf = (ce: ComputeEngine) => () =>
  checkDeadlineEvery(ce._deadlineFrame, 0x3f);

/** The base and exponent of `j` when it is `Sqrt(b)`, `Root(b, k)` or `Power(b, m/k)` with b rational and 0 < m/k, k > 1. */
function radicalParts(
  j: Json
): { base: Rational; exponent: Rational } | undefined {
  const h = head(j);
  const [a, b] = args(j);
  let base: Rational | undefined;
  let exponent: Rational | undefined;
  if (h === 'Sqrt') [base, exponent] = [rationalOf(a), rational(1n, 2n)];
  else if (h === 'Root') {
    const k = rationalOf(b);
    [base, exponent] = [
      rationalOf(a),
      k && k.den === 1n && k.num > 1n ? rational(1n, k.num) : undefined,
    ];
  } else if (h === 'Power') [base, exponent] = [rationalOf(a), rationalOf(b)];
  if (
    base === undefined ||
    exponent === undefined ||
    exponent.den === 1n ||
    exponent.num < 0n
  )
    return undefined;
  return { base, exponent };
}

/**
 * `j` with i, the golden ratio and `Complex(a, b)` written as square roots, i·√c (c > 0) as √−c,
 * so a Gaussian or Eisenstein number is one radical, and the radical of a negative base with an
 * odd index as the engine takes it: (−1)ᵐ times the radical of the positive base (the real root).
 */
function normalize(j: Json): Json {
  if (j === 'ImaginaryUnit') return ['Sqrt', -1];
  if (j === 'GoldenRatio')
    return ['Multiply', ['Rational', 1, 2], ['Add', 1, ['Sqrt', 5]]];
  const h = head(j);
  if (h === undefined || h === POLYNOMIAL_ROOT) return j;
  if (h === 'Complex') {
    const [re, im] = args(j);
    return normalize(['Add', re, timesI(im)]);
  }
  const ops = args(j).map(normalize);
  const node = [h, ...ops];
  const parts = radicalParts(node);
  if (
    parts !== undefined &&
    parts.base.num < 0n &&
    parts.exponent.den % 2n === 1n
  ) {
    const positive = [
      'Power',
      rationalJson(rational(-parts.base.num, parts.base.den)),
      rationalJson(parts.exponent),
    ];
    return parts.exponent.num % 2n === 1n ? ['Negate', positive] : positive;
  }
  if (h === 'Multiply') {
    // i·√c = √−c for c > 0: then i and √c are one radical, not two. Only i itself, not Power(−1, 3/2).
    const i = ops.findIndex((o) => {
      const r = radicalOf(o);
      return (
        r?.base.num === -1n &&
        r.base.den === 1n &&
        r.index === 2 &&
        r.power === 1
      );
    });
    const root = ops.findIndex((o, k) => {
      const r = radicalOf(o);
      return (
        k !== i &&
        r !== undefined &&
        r.index === 2 &&
        r.power === 1 &&
        r.base.num > 0n
      );
    });
    if (i >= 0 && root >= 0) {
      const r = radicalOf(ops[root])!;
      const rest = ops.filter((_, k) => k !== i && k !== root);
      return [
        'Multiply',
        ...rest,
        ['Sqrt', rationalJson(rational(-r.base.num, r.base.den))],
      ];
    }
  }
  return node;
}

/**
 * i·y, with i placed among the factors of y: i·(−z) is −(i·z), i·(a/b) is (i·a)/b, and i·(a·b)
 * is a·b·i. A square root of y is then in one product with i, which `normalize` merges: the
 * root of x² + x + 2 is `Complex(0, Negate(Sqrt(7)))` in its sum, and that is i·(−√7) = −√−7.
 */
function timesI(y: Json): Json {
  const h = head(y);
  const ops = args(y);
  if (h === 'Negate') return ['Negate', timesI(ops[0])];
  if (h === 'Divide') return ['Divide', timesI(ops[0]), ops[1]];
  if (h === 'Multiply') return ['Multiply', ...ops, 'ImaginaryUnit'];
  return ['Multiply', y, 'ImaginaryUnit'];
}

/**
 * `j` as bᵐ/ᵏ, b rational, 0 < m < k in lowest terms, on the principal branch. A negative base
 * with an odd index is the real root in the engine, which `normalize` rewrites, so it isn't
 * read here; an index past `MAX_DEGREE` can never be one generator's, so it is declined at once.
 */
function radicalOf(j: Json): RadicalAtom | undefined {
  const parts = radicalParts(j);
  if (parts === undefined) return undefined;
  const { base, exponent } = parts;
  if (
    base.num === 0n ||
    exponent.num > MAX_POWER ||
    exponent.den > BigInt(MAX_DEGREE)
  )
    return undefined;
  if (base.num < 0n && exponent.den % 2n === 1n) return undefined;
  return {
    kind: 'radical',
    base,
    index: Number(exponent.den),
    power: Number(exponent.num),
  };
}

/** The atoms of `j` and the radicals and roots in them; `false` for what isn't read. */
function atomsOf(
  j: Json,
  ce: ComputeEngine,
  into: Atom[],
  scale = 1n
): boolean {
  if (rationalOf(j) !== undefined) return true;
  const radical = radicalOf(j);
  if (radical !== undefined) {
    into.push(radical);
    return true;
  }
  const h = head(j);
  if (h === POLYNOMIAL_ROOT) {
    const [source, x, k] = args(j);
    const root = rootAtom(ce.expr(source as MathJsonExpression), x, k);
    if (root === undefined) return false;
    into.push(root);
    return true;
  }
  if (h === 'Add' || h === 'Multiply' || h === 'Negate' || h === 'Subtract')
    return args(j).every((o) => atomsOf(o, ce, into, scale));
  if (h === 'Divide') return args(j).every((o) => atomsOf(o, ce, into, scale));
  if (h === 'Power' || h === 'Square') {
    const e = h === 'Square' ? rational(2n) : rationalOf(args(j)[1]);
    if (e === undefined || e.den !== 1n) return false;
    const size = e.num < 0n ? -e.num : e.num;
    const next = scale * (size < 1n ? 1n : size);
    return next <= MAX_POWER && atomsOf(args(j)[0], ce, into, next);
  }
  return false;
}

/** A rational polynomial cleared of denominators and content, leading coefficient positive: the same roots. */
function primitivePolynomial(cs: readonly Rational[]): bigint[] {
  const den = cs.reduce((l, c) => (l * c.den) / gcd(l, c.den), 1n);
  const cleared = cs.map((c) => (c.num * den) / c.den);
  const g = cleared.reduce((x, c) => gcd(x, c), 0n);
  const sign = cleared[cleared.length - 1]! < 0n ? -1n : 1n;
  return cleared.map((c) => (sign * c) / g);
}

/**
 * `PolynomialRoot(p, x, k)` as an atom: `p` rational in `x`, `k` an integer from 1 to its degree,
 * or absent for the abstract root. The key leaves the variable's name out, so `x³ − 2` in `x` is
 * `y³ − 2` in `y`.
 */
function rootAtom(p: Expression, x: Json, kj: Json): RootAtom | undefined {
  const cs = coefficientsOf(p, x);
  if (cs === undefined || cs.length > MAX_DEGREE + 1) return undefined;
  const polynomial = primitivePolynomial(cs);
  if (kj === undefined)
    return {
      kind: 'root',
      written: [POLYNOMIAL_ROOT, p.json, x],
      polynomial,
      k: undefined,
    };
  const k = rationalOf(kj);
  if (
    k === undefined ||
    k.den !== 1n ||
    k.num < 1n ||
    k.num > BigInt(cs.length - 1)
  )
    return undefined;
  return {
    kind: 'root',
    written: [POLYNOMIAL_ROOT, p.json, x, Number(k.num)],
    polynomial,
    k: Number(k.num),
  };
}

/** A polynomial's coefficients in the variable `x`, constant first; `undefined` unless rational and free of other unknowns. */
function coefficientsOf(p: Expression, x: Json): Rational[] | undefined {
  if (typeof x !== 'string' || p.unknowns.some((u) => u !== x))
    return undefined;
  const list = getPolynomialCoefficients(p, x);
  if (list === null || list.length < 2) return undefined;
  const cs = list.map((c) => rationalOf(c.json));
  return cs.every((c) => c !== undefined) ? (cs as Rational[]) : undefined;
}

/** The field an argument lives in: θ a root of monic `f`, and the generator the argument is written in. */
interface GeneratedField {
  readonly K: RationalNumberField;
  /** The generator g, as an element of K: θ = scale·g. */
  readonly generator: NumberFieldElement;
  readonly scale: bigint;
  /** The generator as an expression, its power `k` given; absent when no one expression generates the field. */
  readonly power: ((k: number) => Json) | undefined;
  /** The root `k` of a `PolynomialRoot`, as an element, when the field holds several of one polynomial's roots. */
  readonly rootAt?: (k: number) => NumberFieldElement | undefined;
  /** The complex number θ stands for: the embedding the argument's numeric value is read in. `null` for an abstract generator, which has none. */
  readonly theta: () => Complex | undefined | null;
}

const lcm = (a: number, b: number): number =>
  (a * b) / Number(gcd(BigInt(a), BigInt(b)));

/** θ' = aₙ·θ is a root of the monic integer polynomial a₀aₙⁿ⁻¹ + … + x, θ a root of `a`. */
const monicOf = (a: readonly bigint[]): bigint[] => {
  const n = a.length - 1;
  return a.map((c, i) => (i === n ? 1n : c * a[n]! ** BigInt(n - 1 - i)));
};

/** The field of monic `f`, when the engine's factorization proves it irreducible; a proof past its budget is no. */
function certify(
  ce: ComputeEngine,
  f: readonly bigint[]
): RationalNumberField | undefined {
  try {
    return certifiedField(
      f.map((c) => q(c)),
      { check: tickOf(ce) }
    );
  } catch (e) {
    if (e instanceof RangeError || e instanceof PolynomialBudgetExceeded)
      return undefined;
    throw e;
  }
}

/** The integer polynomial with the roots of the rational `m`, primitive. */
function integerMultiple(
  m: readonly { numerator: bigint; denominator: bigint }[]
): bigint[] {
  const den = m.reduce(
    (l, c) => (l * c.denominator) / gcd(l, c.denominator),
    1n
  );
  return m.map((c) => (c.numerator * den) / c.denominator);
}

/**
 * The field several roots of one irreducible polynomial generate: its splitting field, which the
 * engine builds abstractly as ℚ(β). One embedding of ℚ(β) into ℂ is chosen, and each numbered
 * root is the root of the polynomial that sits at the number `orderedRoots` gives it there;
 * every embedding names the roots consistently, so any one serves.
 */
function splittingFieldOf(
  ce: ComputeEngine,
  atoms: readonly RootAtom[]
): GeneratedField | undefined {
  const a = atoms[0]!.polynomial;
  const n = a.length - 1;
  if (n > MAX_DEGREE) return undefined;
  if (certify(ce, monicOf(a)) === undefined) return undefined;
  let split;
  try {
    split = splittingField(
      a.map((c) => q(c)),
      {
        maxFieldDegree: MAX_DEGREE,
        maxOperations: SPLITTING_OPERATIONS,
        check: tickOf(ce),
      }
    );
  } catch (e) {
    if (e instanceof RangeError) return undefined;
    throw e;
  }
  if (
    split.status !== 'complete' ||
    split.roots.length !== n ||
    split.roots.some((r) => r.multiplicity !== 1) ||
    split.field.degree > MAX_DEGREE
  )
    return undefined;
  const K = split.field;
  const roots = split.roots.map((r) => r.value);
  const m = integerMultiple(K.definingPolynomial);
  const zs = orderedRoots(m, ce._deadlineFrame);
  // Which root of the polynomial each element is: proved in ball arithmetic at the embedding.
  const at = matchRoots(
    a,
    m,
    roots.map((r) => r.coefficients),
    ce._deadlineFrame
  );
  if (zs === undefined || at === undefined || at.length !== n) return undefined;
  const theta = zs[0]!;
  return {
    K,
    generator: K.generator,
    scale: 1n,
    power: undefined,
    rootAt: (k) => {
      const j = at.indexOf(k);
      return j >= 0 ? roots[j] : undefined;
    },
    theta: () => theta,
  };
}

/** The field `atoms` generate, when it is one generator's. */
function fieldOf(
  ce: ComputeEngine,
  atoms: readonly Atom[]
): GeneratedField | undefined {
  if (atoms.length === 0) {
    const K = certify(ce, [0n, 1n]);
    return (
      K && {
        K,
        generator: K.zero,
        scale: 1n,
        power: () => 1,
        theta: () => ({ re: 0, im: 0 }),
      }
    );
  }
  const first = atoms[0]!;
  if (first.kind === 'root') {
    if (
      atoms.some(
        (a) =>
          a.kind !== 'root' ||
          a.polynomial.join(',') !== first.polynomial.join(',') ||
          (a.k === undefined) !== (first.k === undefined)
      )
    )
      return undefined;
    if (atoms.some((a) => a.kind === 'root' && a.k !== first.k))
      return splittingFieldOf(ce, atoms as RootAtom[]);
    const a = first.polynomial;
    const n = a.length - 1;
    if (n > MAX_DEGREE) return undefined;
    const lead = a[n]!;
    const K = certify(ce, monicOf(a));
    if (K === undefined) return undefined;
    const k = first.k;
    const theta = (): Complex | undefined | null => {
      if (k === undefined) return null;
      const z = orderedRoots(a, ce._deadlineFrame)?.[k - 1];
      return z && { re: z.re * Number(lead), im: z.im * Number(lead) };
    };
    return {
      K,
      generator: K.element([Q.zero, q(1n, lead)]),
      scale: lead,
      power: (e) => (e === 1 ? first.written : ['Power', first.written, e]),
      theta,
    };
  }
  // Radicals of one base b: the generator is b^(1/L), L the indices' lcm.
  if (
    atoms.some(
      (a) =>
        a.kind !== 'radical' ||
        a.base.num !== first.base.num ||
        a.base.den !== first.base.den
    )
  )
    return undefined;
  const L = atoms.reduce((l, a) => lcm(l, (a as typeof first).index), 1);
  if (L > MAX_DEGREE) return undefined;
  const { num: u, den: v } = first.base;
  // θ' = v·b^(1/L) is a root of x^L − u·v^(L−1).
  const c = u * v ** BigInt(L - 1);
  const K = certify(ce, [-c, ...Array.from({ length: L - 1 }, () => 0n), 1n]);
  if (K === undefined) return undefined;
  const b = rationalJson(first.base);
  return {
    K,
    generator: K.element([Q.zero, q(1n, v)]),
    scale: v,
    power: (k) =>
      L === 2 && k === 1 ? ['Sqrt', b] : ['Power', b, ['Rational', k, L]],
    // The principal L-th root of c: a negative c has only even indices here.
    theta: () => {
      const modulus = Math.pow(Math.abs(Number(c)), 1 / L);
      const angle = c < 0n ? Math.PI / L : 0;
      return { re: modulus * Math.cos(angle), im: modulus * Math.sin(angle) };
    },
  };
}

/** An argument read as an element of the field it generates. */
interface Read {
  readonly field: GeneratedField;
  readonly x: NumberFieldElement;
}

/** `x` at θ, and the sum of its terms' sizes (what a cancellation in it can cost). */
function approximate(
  x: NumberFieldElement,
  theta: Complex
): { value: Complex; size: number } | undefined {
  let value: Complex = { re: 0, im: 0 };
  let power: Complex = { re: 1, im: 0 };
  let size = 0;
  for (const c of x.coefficients) {
    const t = Number(c.numerator) / Number(c.denominator);
    value = { re: value.re + t * power.re, im: value.im + t * power.im };
    size += Math.abs(t) * Math.hypot(power.re, power.im);
    power = {
      re: power.re * theta.re - power.im * theta.im,
      im: power.re * theta.im + power.im * theta.re,
    };
  }
  return Number.isFinite(value.re) &&
    Number.isFinite(value.im) &&
    Number.isFinite(size)
    ? { value, size }
    : undefined;
}

/**
 * Whether `x` in `field` is the number the engine has for `arg`: the reading assumes one branch
 * for every radical, and a branch it didn't read (a root of a negative number, an index of a
 * PolynomialRoot) shows up here as a different value. An abstract generator has no value to check.
 */
function agreesWith(
  arg: Expression,
  field: GeneratedField,
  x: NumberFieldElement
): boolean {
  const theta = field.theta();
  if (theta === null) return true;
  const mine = theta && approximate(x, theta);
  const n = arg.N();
  if (mine === undefined || !Number.isFinite(n.re) || !Number.isFinite(n.im))
    return false;
  const gap = Math.hypot(n.re - mine.value.re, n.im - mine.value.im);
  return gap <= 1e-9 * (mine.size + Math.hypot(n.re, n.im));
}

/** Runs `f`, and declines (`undefined`) when an exact computation runs past its budget. */
function withinBudget<T>(f: () => T | undefined): T | undefined {
  try {
    return f();
  } catch (e) {
    if (e instanceof PolynomialBudgetExceeded) return undefined;
    throw e;
  }
}

function read(ce: ComputeEngine, arg: Expression): Read | undefined {
  // Exactly: a PolynomialRoot of degree 2 or less is written as the radicals it evaluates to.
  const exact = arg.evaluate();
  const j = normalize(exact.json);
  const atoms: Atom[] = [];
  if (!atomsOf(j, ce, atoms)) return undefined;
  return withinBudget(() => {
    const field = fieldOf(ce, atoms);
    if (field === undefined) return undefined;
    const x = elementOf(ce, j, field);
    return x !== undefined && agreesWith(exact, field, x)
      ? { field, x }
      : undefined;
  });
}

function elementOf(
  ce: ComputeEngine,
  j: Json,
  { K, generator, rootAt }: GeneratedField
): NumberFieldElement | undefined {
  const tick = tickOf(ce);
  const constant = (r: Rational): NumberFieldElement =>
    K.element([q(r.num, r.den)]);
  // Square and multiply: a power of a sum costs its exponent's bits, not the exponent.
  const pow = (x: NumberFieldElement, k: number): NumberFieldElement => {
    let out = K.one;
    let square = x;
    for (let e = k; e > 0; e >>= 1) {
      tick();
      if (e & 1) out = K.mul(out, square);
      if (e > 1) square = K.mul(square, square);
    }
    return out;
  };
  const go = (e: Json): NumberFieldElement | undefined => {
    const r = rationalOf(e);
    if (r !== undefined) return constant(r);
    const radical = radicalOf(e);
    if (radical !== undefined)
      return pow(generator, (radical.power * K.degree) / radical.index);
    const h = head(e);
    const ops = args(e);
    if (h === POLYNOMIAL_ROOT) {
      if (rootAt === undefined || ops.length < 3) return generator;
      const k = rationalOf(ops[2]);
      return k && rootAt(Number(k.num));
    }
    if (h === 'Add' || h === 'Subtract') {
      const xs = ops.map(go);
      if (xs.some((x) => x === undefined)) return undefined;
      return xs.reduce((s, x, i) =>
        K.add(s!, h === 'Subtract' && i > 0 ? K.neg(x!) : x!)
      );
    }
    if (h === 'Negate') {
      const x = go(ops[0]);
      return x && K.neg(x);
    }
    if (h === 'Multiply') {
      const xs = ops.map(go);
      if (xs.some((x) => x === undefined)) return undefined;
      return xs.reduce((p, x) => K.mul(p!, x!), K.one);
    }
    if (h === 'Divide') {
      const [x, d] = ops.map(go);
      return x && d && !K.isZero(d) ? K.mul(x, K.inv(d)) : undefined;
    }
    if (h === 'Power' || h === 'Square') {
      const k = h === 'Square' ? 2 : Number(rationalOf(ops[1])!.num);
      const x = go(ops[0]);
      if (x === undefined) return undefined;
      if (k >= 0) return pow(x, k);
      return K.isZero(x) ? undefined : pow(K.inv(x), -k);
    }
    return undefined;
  };
  return go(j);
}

// --- what the heads answer ------------------------------------------------------------------

const polynomialIn = (coefficients: readonly bigint[], x: Json): Json => [
  'Add',
  ...coefficients.flatMap((c, i) =>
    c === 0n
      ? []
      : [
          i === 0
            ? numberJson(c)
            : ['Multiply', numberJson(c), i === 1 ? x : ['Power', x, i]],
        ]
  ),
];

/** `x`'s minimal polynomial over ℚ, primitive, positive leading coefficient, constant first. */
const minimalOf = ({ field, x }: Read, ce: ComputeEngine): bigint[] =>
  minimalPolynomial(field.K, x, ce._deadlineFrame);

/**
 * The field ℚ(a) of the argument a read: the monic polynomial of y = lead·a (a's minimal
 * polynomial scaled).
 */
interface Subfield {
  readonly f: Poly;
  readonly lead: bigint;
}

function subfieldOf(r: Read, ce: ComputeEngine): Subfield {
  const m = minimalOf(r, ce);
  const d = degree(m);
  const lead = m[d]!;
  return {
    f: m.map((c, i) => (i === d ? 1n : c * lead ** BigInt(d - 1 - i))),
    lead,
  };
}

/**
 * O_K's basis as Wolfram writes it: lower triangular on the powers of a, where the order's
 * coordinates are on those of y = v·a; the i-th is led by aⁱ/dᵢ, each lower coefficient in
 * [0, 1/dₖ) by the k-th.
 */
function triangular(o: Order, v: bigint, ce: ComputeEngine): bigint[][] {
  // On a's powers coordinate i scales by vⁱ; the Hermite form on reversed columns is lower
  // triangular, each row reduced by the rows of lower degree.
  const scaled = o.rows.map((r) => r.map((c, i) => c * v ** BigInt(i)));
  return hermiteBasis(
    scaled.map((r) => [...r].reverse()),
    ce._deadlineFrame
  )
    .map((r) => [...r].reverse())
    .reverse();
}

/**
 * A ℤ-basis of the ring of integers of ℚ(a), as expressions on the powers of the generator read
 * (the basis is triangular on the powers of a, which are written on that generator's).
 */
function integralBasis(
  ce: ComputeEngine,
  r: Read,
  sub: Subfield
): Json[] | undefined {
  const { field } = r;
  if (sub.f.length === 2) return [1];
  // Written on the powers of an expression: a field of several roots has none.
  const power = field.power;
  if (power === undefined) return undefined;
  const K = certify(ce, sub.f);
  if (K === undefined) return undefined;
  const o = maximalOrder(K, ce._deadlineFrame);
  // Σ cᵢ·aⁱ in the field read, a's powers by multiplication.
  const powers: NumberFieldElement[] = [field.K.one];
  for (let i = 1; i < sub.f.length - 1; i++)
    powers.push(field.K.mul(powers[i - 1]!, r.x));
  return triangular(o, sub.lead, ce).map((row) =>
    expressionOnPowers(
      power,
      field,
      row.reduce(
        (s, c, i) =>
          field.K.add(
            s,
            field.K.mul(field.K.element([q(c, o.den)]), powers[i]!)
          ),
        field.K.zero
      )
    )
  );
}

/** Σ (cᵢ/den)·gⁱ for the element `x`, whose coordinates are on the powers of θ = scale·g, `power(i)` writing gⁱ. */
function expressionOnPowers(
  power: (k: number) => Json,
  { scale }: GeneratedField,
  x: NumberFieldElement
): Json {
  const terms = x.coefficients.flatMap((c, i): Json[] => {
    if (c.numerator === 0n) return [];
    const r = rational(c.numerator * scale ** BigInt(i), c.denominator);
    const qr = rationalJson(r);
    return [
      i === 0
        ? qr
        : r.num === 1n && r.den === 1n
          ? power(i)
          : ['Multiply', qr, power(i)],
    ];
  });
  return terms.length === 0
    ? 0
    : terms.length === 1
      ? terms[0]
      : ['Add', ...terms];
}

const boxed = (ce: ComputeEngine, j: Json): Expression =>
  ce.expr(j as MathJsonExpression);

interface Options {
  readonly engine: ComputeEngine;
  readonly expression?: Expression;
  readonly numericApproximation?: boolean;
  readonly precision?: number;
}

/**
 * The operands of a head of one number or two, read as written: held, in an operator that is
 * not lazy, so `N` doesn't turn an argument into a float, and a declined call is rebuilt by the
 * engine from the operands it was given.
 */
const held = (count: number) => () =>
  Array.from({ length: count }, () => ({ kind: 'held' as const }));

/**
 * An evaluate handler for a head of one number: `answer` gets it read, and `undefined` declines.
 * The answer is exact; under `N()` it is approximated (a rational norm is a float), and the
 * argument is still read exactly.
 */
const ofNumber =
  (answer: (r: Read, ce: ComputeEngine) => Json | undefined) =>
  (
    ops: readonly Expression[],
    { engine: ce, numericApproximation }: Options
  ) => {
    const result = withinBudget(() => {
      const r = read(ce, ops[0]!);
      return r && answer(r, ce);
    });
    if (result === undefined) return undefined;
    const exact = boxed(ce, result);
    return numericApproximation ? exact.N() : exact;
  };

// --- sums, products and powers of algebraic numbers --------------------------------------------

/** A combination whose resultant has more roots than this isn't attempted (Σ of three square roots is 8, four is 16). */
const MAX_COMBINED_DEGREE = 24;

/** Integer powers past this aren't taken as one resultant (its matrix grows with the exponent). */
const MAX_COMBINED_POWER = 24;

/** An algebraic number: its minimal polynomial (primitive, positive leading coefficient) and the complex number it stands for. */
interface Algebraic {
  readonly poly: readonly bigint[];
  readonly z: Complex;
}

const complexMultiply = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});

const complexInverse = (a: Complex): Complex => {
  const d = a.re * a.re + a.im * a.im;
  return { re: a.re / d, im: -a.im / d };
};

/** Principal `n`-th root. */
function principalRoot(a: Complex, n: number): Complex {
  const r = Math.pow(Math.hypot(a.re, a.im), 1 / n);
  const t = Math.atan2(a.im, a.re) / n;
  return { re: r * Math.cos(t), im: r * Math.sin(t) };
}

const rationalAdd = (a: Rational, b: Rational): Rational =>
  rational(a.num * b.den + b.num * a.den, a.den * b.den);
const rationalMul = (a: Rational, b: Rational): Rational =>
  rational(a.num * b.num, a.den * b.den);

const polyMulInt = (a: readonly bigint[], b: readonly bigint[]): bigint[] => {
  const out = new Array<bigint>(a.length + b.length - 1).fill(0n);
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) out[i + j]! += a[i]! * b[j]!;
  return out;
};

/** The resultant of `a` and `b` taken at their stated degrees (a leading zero stays a row of the matrix), by Bareiss elimination. */
function resultantOf(a: readonly bigint[], b: readonly bigint[]): bigint {
  const m = a.length - 1;
  const n = b.length - 1;
  const size = m + n;
  const M: bigint[][] = [];
  for (let i = 0; i < n; i++) {
    const row = new Array<bigint>(size).fill(0n);
    for (let j = 0; j <= m; j++) row[i + j] = a[m - j]!;
    M.push(row);
  }
  for (let i = 0; i < m; i++) {
    const row = new Array<bigint>(size).fill(0n);
    for (let j = 0; j <= n; j++) row[i + j] = b[n - j]!;
    M.push(row);
  }
  let sign = 1n;
  let previous = 1n;
  for (let k = 0; k < size - 1; k++) {
    if (M[k]![k] === 0n) {
      const swap = M.findIndex((row, i) => i > k && row[k] !== 0n);
      if (swap < 0) return 0n;
      [M[k], M[swap]] = [M[swap]!, M[k]!];
      sign = -sign;
    }
    for (let i = k + 1; i < size; i++)
      for (let j = k + 1; j < size; j++)
        M[i]![j] = (M[i]![j]! * M[k]![k]! - M[i]![k]! * M[k]![j]!) / previous;
    previous = M[k]![k]!;
  }
  return sign * M[size - 1]![size - 1]!;
}

/**
 * The polynomial in x of degree `d` that `value(x0)` takes at x0 = 0…d, by Newton interpolation:
 * an integer polynomial up to a common denominator, as a primitive one.
 */
function interpolate(d: number, value: (x0: bigint) => bigint): bigint[] {
  const xs = Array.from({ length: d + 1 }, (_, i) => BigInt(i));
  const c = xs.map((x) => rational(value(x)));
  // Divided differences, in place.
  for (let k = 1; k <= d; k++)
    for (let i = d; i >= k; i--)
      c[i] = rationalMul(
        rationalAdd(c[i]!, rational(-c[i - 1]!.num, c[i - 1]!.den)),
        rational(1n, xs[i]! - xs[i - k]!)
      );
  // Horner on the Newton form: p = p·(x − xₖ) + cₖ.
  let p: Rational[] = [c[d]!];
  for (let k = d - 1; k >= 0; k--) {
    const next: Rational[] = new Array(p.length + 1).fill(rational(0n));
    p.forEach((t, i) => {
      next[i + 1] = rationalAdd(next[i + 1]!, t);
      next[i] = rationalAdd(next[i]!, rationalMul(t, rational(-xs[k]!)));
    });
    next[0] = rationalAdd(next[0]!, c[k]!);
    p = next;
  }
  while (p.length > 1 && p[p.length - 1]!.num === 0n) p.pop();
  return primitivePolynomial(p);
}

/** `p` at `z`, and the sum of its terms' sizes. */
function evaluateAt(
  p: readonly bigint[],
  z: Complex
): { value: Complex; size: number } {
  let value: Complex = { re: 0, im: 0 };
  let size = 0;
  for (let i = p.length - 1; i >= 0; i--) {
    const t = Number(p[i]!);
    value = complexMultiply(value, z);
    value = { re: value.re + t, im: value.im };
  }
  let power: Complex = { re: 1, im: 0 };
  for (const c of p) {
    size += Math.abs(Number(c)) * Math.hypot(power.re, power.im);
    power = complexMultiply(power, z);
  }
  return { value, size };
}

/**
 * The irreducible factor of `p` that vanishes at `z`: `undefined` unless exactly one does, so two
 * conjugates too close for the double `z` to tell apart decline rather than guess.
 */
function factorAt(
  ce: ComputeEngine,
  p: readonly bigint[],
  z: Complex
): bigint[] | undefined {
  let factors;
  try {
    factors = factorRationalPolynomial(
      p.map((c) => q(c)),
      { check: tickOf(ce), maxDegree: MAX_COMBINED_DEGREE }
    );
  } catch (e) {
    if (e instanceof RangeError || e instanceof PolynomialBudgetExceeded)
      return undefined;
    throw e;
  }
  if (factors.status !== 'complete') return undefined;
  const hits = factors.factors
    .map((f) => [...f.coefficients])
    .filter((f) => {
      const { value, size } = evaluateAt(f, z);
      return Math.hypot(value.re, value.im) <= 1e-9 * size;
    });
  return hits.length === 1 ? hits[0] : undefined;
}

const rationalAlgebraic = (r: Rational): Algebraic => ({
  poly: [-r.num, r.den],
  z: { re: Number(r.num) / Number(r.den), im: 0 },
});

const isZero = (a: Algebraic): boolean =>
  a.poly.length === 2 && a.poly[0] === 0n;

function negateAlgebraic(a: Algebraic): Algebraic {
  const flipped = a.poly.map((c, i) => (i % 2 === 0 ? c : -c));
  const sign = flipped[flipped.length - 1]! < 0n ? -1n : 1n;
  return {
    poly: flipped.map((c) => sign * c),
    z: { re: -a.z.re, im: -a.z.im },
  };
}

function reciprocalAlgebraic(a: Algebraic): Algebraic | undefined {
  if (isZero(a)) return undefined;
  const reversed = [...a.poly].reverse();
  const sign = reversed[reversed.length - 1]! < 0n ? -1n : 1n;
  return { poly: reversed.map((c) => sign * c), z: complexInverse(a.z) };
}

/** α + β or α·β: the factor of the resultant over α's conjugates that vanishes at the combined number. */
function combine(
  ce: ComputeEngine,
  a: Algebraic,
  b: Algebraic,
  op: 'sum' | 'product'
): Algebraic | undefined {
  if (op === 'product' && (isZero(a) || isZero(b)))
    return { poly: [0n, 1n], z: { re: 0, im: 0 } };
  const m = a.poly.length - 1;
  const n = b.poly.length - 1;
  if (m * n > MAX_COMBINED_DEGREE) return undefined;
  const tick = tickOf(ce);
  const resultant = interpolate(m * n, (x0) => {
    tick();
    if (op === 'product') {
      // yⁿ·q(x₀/y)
      return resultantOf(
        a.poly,
        b.poly.map((c, i) => c * x0 ** BigInt(i)).reverse()
      );
    }
    // q(x₀ − y)
    let g: bigint[] = [0n];
    let power: bigint[] = [1n];
    b.poly.forEach((c) => {
      g = g.map((t, i) => t + c * (power[i] ?? 0n));
      if (power.length > g.length)
        g = [...g, ...power.slice(g.length).map((t) => c * t)];
      power = polyMulInt(power, [x0, -1n]);
    });
    while (g.length < n + 1) g.push(0n);
    return resultantOf(a.poly, g);
  });
  const z =
    op === 'sum'
      ? { re: a.z.re + b.z.re, im: a.z.im + b.z.im }
      : complexMultiply(a.z, b.z);
  const poly = factorAt(ce, resultant, z);
  return poly && { poly, z };
}

/** αᵏ, 1 < k ≤ `MAX_COMBINED_POWER`: the factor of Res_y(p(y), x − yᵏ) that vanishes at it. */
function powerOfAlgebraic(
  ce: ComputeEngine,
  a: Algebraic,
  k: number
): Algebraic | undefined {
  const d = a.poly.length - 1;
  const tick = tickOf(ce);
  const resultant = interpolate(d, (x0) => {
    tick();
    const g = new Array<bigint>(k + 1).fill(0n);
    g[0] = x0;
    g[k] = -1n;
    return resultantOf(a.poly, g);
  });
  let z: Complex = { re: 1, im: 0 };
  for (let i = 0; i < k; i++) z = complexMultiply(z, a.z);
  const poly = factorAt(ce, resultant, z);
  return poly && { poly, z };
}

/** The principal `n`-th root, n > 1: the factor of p(xⁿ) that vanishes at it. */
function rootOfAlgebraic(
  ce: ComputeEngine,
  a: Algebraic,
  n: number
): Algebraic | undefined {
  if (isZero(a)) return a;
  const d = a.poly.length - 1;
  if (d * n > MAX_COMBINED_DEGREE) return undefined;
  const spread = new Array<bigint>(d * n + 1).fill(0n);
  a.poly.forEach((c, i) => (spread[i * n] = c));
  const z = principalRoot(a.z, n);
  const poly = factorAt(ce, spread, z);
  return poly && { poly, z };
}

/**
 * `j` as an algebraic number, built from rationals and `PolynomialRoot`s by sums, products,
 * quotients and rational powers; `undefined` for anything else, or where the degrees run past
 * `MAX_COMBINED_DEGREE`. Roots are principal, as the engine's are; the caller checks the result
 * against the engine's value of the whole.
 */
function algebraicOf(ce: ComputeEngine, j: Json): Algebraic | undefined {
  tickOf(ce)();
  const r = rationalOf(j);
  if (r !== undefined) return rationalAlgebraic(r);
  const h = head(j);
  const ops = args(j);
  const fold = (
    xs: readonly Algebraic[],
    op: 'sum' | 'product'
  ): Algebraic | undefined => {
    let acc: Algebraic | undefined = xs[0];
    for (const x of xs.slice(1)) acc = acc && combine(ce, acc, x, op);
    return acc;
  };
  const all = (): Algebraic[] | undefined => {
    const xs = ops.map((o) => algebraicOf(ce, o));
    return xs.every((x) => x !== undefined) ? (xs as Algebraic[]) : undefined;
  };
  const power = (a: Algebraic, e: Rational): Algebraic | undefined => {
    let x: Algebraic | undefined = a;
    const k = e.num < 0n ? -e.num : e.num;
    if (e.den > BigInt(MAX_DEGREE) || k > BigInt(MAX_COMBINED_POWER))
      return undefined;
    if (e.den > 1n) x = rootOfAlgebraic(ce, a, Number(e.den));
    if (x === undefined) return undefined;
    if (k === 0n) return rationalAlgebraic(rational(1n));
    if (k > 1n) x = powerOfAlgebraic(ce, x, Number(k));
    return e.num < 0n && x ? reciprocalAlgebraic(x) : x;
  };
  switch (h) {
    case POLYNOMIAL_ROOT: {
      // Only a numbered root has a value to pick a factor by.
      if (ops.length < 3) return undefined;
      const expr = ce.expr(j as MathJsonExpression);
      const rd = read(ce, expr);
      const n = expr.N();
      return (
        rd && {
          poly: minimalOf(rd, ce),
          z: { re: n.re, im: n.im },
        }
      );
    }
    case 'Add': {
      const xs = all();
      return xs && fold(xs, 'sum');
    }
    case 'Subtract': {
      const xs = all();
      return xs && fold([xs[0]!, ...xs.slice(1).map(negateAlgebraic)], 'sum');
    }
    case 'Negate': {
      const x = algebraicOf(ce, ops[0]);
      return x && negateAlgebraic(x);
    }
    case 'Multiply': {
      const xs = all();
      return xs && fold(xs, 'product');
    }
    case 'Divide': {
      const xs = all();
      const inverted = xs && xs.slice(1).map(reciprocalAlgebraic);
      return (
        (xs &&
          inverted!.every((x) => x !== undefined) &&
          fold([xs[0]!, ...(inverted as Algebraic[])], 'product')) ||
        undefined
      );
    }
    case 'Sqrt': {
      const x = algebraicOf(ce, ops[0]);
      return x && power(x, rational(1n, 2n));
    }
    case 'Root': {
      const x = algebraicOf(ce, ops[0]);
      const n = rationalOf(ops[1]);
      return x && n && n.den === 1n && n.num > 0n
        ? power(x, rational(1n, n.num))
        : undefined;
    }
    case 'Square': {
      const x = algebraicOf(ce, ops[0]);
      return x && power(x, rational(2n));
    }
    case 'Power': {
      const x = algebraicOf(ce, ops[0]);
      const e = rationalOf(ops[1]);
      return x && e ? power(x, e) : undefined;
    }
  }
  return undefined;
}

/**
 * The minimal polynomial of an argument that no one generator holds (radicals of different
 * bases, a sum or product of them), when the engine's value of it is the number built.
 * A combination that is 0 is answered only when its evaluation folds it to 0: the factor `x`
 * vanishes at the double value only when that value is exactly 0, so a rounding residue
 * (`√2 + √3 − √(5 + 2√6)`) leaves the call unevaluated.
 */
function minimalOfCombination(
  ce: ComputeEngine,
  arg: Expression
): bigint[] | undefined {
  const exact = arg.evaluate();
  const a = algebraicOf(ce, normalize(exact.json));
  if (a === undefined) return undefined;
  const n = exact.N();
  if (!Number.isFinite(n.re) || !Number.isFinite(n.im)) return undefined;
  const gap = Math.hypot(n.re - a.z.re, n.im - a.z.im);
  return gap <= 1e-9 * (1 + Math.hypot(n.re, n.im)) ? [...a.poly] : undefined;
}

const fractionJson = (num: bigint, den: bigint): Json =>
  rationalJson(rational(num, den));

/** The `k`-th root of the integer polynomial `a` to `digits` digits, as a number expression. */
function numericRoot(
  ce: ComputeEngine,
  a: readonly bigint[],
  k: number,
  digits: number
): Expression | undefined {
  const refined = refineRoot(a, k, digits, ce._deadlineFrame);
  if (refined === undefined) return undefined;
  const re = { num: refined.re };
  return refined.im === '0'
    ? boxed(ce, re)
    : boxed(ce, ['Complex', re, { num: refined.im }]);
}

export const ALGEBRAIC_NUMBERS_LIBRARY: SymbolDefinitions = {
  PolynomialRoot: {
    description:
      "The root of the polynomial p in the variable x (bound, as in Wolfram's Root[Function[x, p], k]). " +
      'With an index, `PolynomialRoot(p, x, k)` is the k-th root: real roots first in increasing order, then complex roots by increasing real part, each conjugate pair together with the lower one first, and the pairs that share a real part by increasing |imaginary part|, as Mathematica does. ' +
      'It is a numbered embedding, a particular complex number, the one `N()` gives, and its other roots are other numbers; a root that cannot be numbered with certainty stays unevaluated. ' +
      'The root of a polynomial of degree 1 or 2 is a rational or a radical; past that it stays `PolynomialRoot` until `N()`. ' +
      'Without an index, `PolynomialRoot(p, x)` is the abstract root of the irreducible polynomial p, with no complex embedding selected: it has no numeric value, and its other roots are indistinguishable from it.',
    // The polynomial is kept as written, its variable is bound, the index is a value.
    operands: () => [{ kind: 'held' }, { kind: 'clause' }, { kind: 'value' }],
    signature: '(polynomial: any, variable: any, index: integer?) -> number',
    parameters: {
      polynomial: {
        description: 'The polynomial, with rational coefficients.',
        sample: 'x^3 - x - 1',
      },
      variable: {
        description: 'The variable of the polynomial, bound by the call.',
        sample: 'x',
      },
      index: {
        description:
          'Which root, from 1 to the degree; without it, the abstract root of an irreducible polynomial.',
        sample: '1',
      },
    },
    examples: [
      'PolynomialRoot(x^2 - 2, x, 2)  // sqrt(2)',
      'N(PolynomialRoot(x^3 - x - 1, x, 1))  // 1.324717957244746',
      'PolynomialRoot(x^2 + x + 1, x, 1)  // 1/2 * (-1 - sqrt(3) * i)',
    ],
    evaluate: (
      ops: readonly Expression[],
      { engine: ce, expression, numericApproximation, precision }: Options
    ) => {
      // The abstract root: valid when its polynomial is rational and irreducible.
      if (ops.length === 2) {
        const generator = expression ?? ce.function(POLYNOMIAL_ROOT, ops);
        return validateAlgebraicGenerator(generator) ?? generator;
      }
      const cs = coefficientsOf(ops[0]!, ops[1]!.json);
      const kj = rationalOf(ops[2]!.json);
      const d = (cs?.length ?? 1) - 1;
      if (
        cs === undefined ||
        kj === undefined ||
        kj.den !== 1n ||
        kj.num < 1n ||
        kj.num > BigInt(d)
      )
        return undefined;
      const k = Number(kj.num);
      // Degree 1 and 2 are rationals and radicals; past them the root is its own name, and a number under N.
      if (d === 1) {
        const root = boxed(
          ce,
          fractionJson(-cs[0]!.num * cs[1]!.den, cs[0]!.den * cs[1]!.num)
        );
        return numericApproximation ? root.N() : root;
      }
      if (d === 2) {
        if (numericApproximation) {
          // With a positive leading coefficient the roots use −√D and +√D
          // in that order. Where the radical would cancel −b, use the
          // equivalent 2c/(−b ∓ √D). Keep the direct formula at b = 0
          // because the alternate denominator vanishes at a double zero.
          const [c, b, a] = primitivePolynomial(cs);
          const disc = b * b - 4n * a * c;
          if (disc >= 0n && (k === 2 ? b > 0n : b < 0n))
            return boxed(ce, [
              'Divide',
              numberJson(2n * c),
              [
                'Add',
                numberJson(-b),
                ['Multiply', k === 2 ? -1 : 1, ['Sqrt', numberJson(disc)]],
              ],
            ]).N();
        }
        // ax² + bx + c: (−b ∓ √(b² − 4ac)) / 2a, the smaller real root (or lower imaginary part) first.
        const [c, b, a] = cs.map(rationalJson);
        const disc = ['Subtract', ['Power', b, 2], ['Multiply', 4, a, c]];
        const aPositive = cs[2]!.num > 0n;
        const sign = (k === 1) === aPositive ? -1 : 1;
        const root = boxed(ce, [
          'Divide',
          ['Add', ['Negate', b], ['Multiply', sign, ['Sqrt', disc]]],
          ['Multiply', 2, a],
        ]).evaluate();
        return numericApproximation ? root.N() : root;
      }
      if (numericApproximation) {
        const digits = Math.max(
          precision ?? (typeof ce.precision === 'number' ? ce.precision : 15),
          15
        );
        return numericRoot(ce, primitivePolynomial(cs), k, digits);
      }
      return undefined;
    },
  },

  MinimalPolynomial: {
    description:
      'The minimal polynomial of the algebraic number a in x: primitive over ℤ, positive leading coefficient.',
    signature: '(a: number, variable: any) -> expression',
    parameters: {
      a: {
        description:
          'The algebraic number: a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`), or a sum, product, quotient or rational power of such numbers; another value stays unevaluated.',
        sample: 'sqrt(2)',
      },
      variable: {
        description: 'The variable of the polynomial.',
        sample: 'x',
      },
    },
    examples: [
      'MinimalPolynomial(Sqrt(2), x)  // x^2 - 2',
      'MinimalPolynomial(1 + Root(2, 3), x)  // x^3 - 3x^2 + 3x - 3',
      'MinimalPolynomial(Sqrt(2) + Sqrt(3), x)  // x^4 - 10x^2 + 1',
    ],
    operands: held(2),
    evaluate: (ops: readonly Expression[], { engine: ce }: Options) => {
      const result = withinBudget(() => {
        const r = read(ce, ops[0]!);
        const m = r ? minimalOf(r, ce) : minimalOfCombination(ce, ops[0]!);
        return m && polynomialIn(m, ops[1]!.json);
      });
      return result === undefined ? undefined : boxed(ce, result);
    },
  },

  IsAlgebraicInteger: {
    description:
      'Whether a is an algebraic integer: a root of a monic polynomial over ℤ.',
    examples: [
      'IsAlgebraicInteger((1 + Sqrt(5)) / 2)  // "True"',
      'IsAlgebraicInteger(Sqrt(2) / 2)  // "False"',
    ],
    signature: '(number) -> boolean',
    parameters: [
      {
        description:
          'The algebraic number, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: '(1 + sqrt(5)) / 2',
      },
    ],
    operands: held(1),
    evaluate: ofNumber((r, ce) =>
      isIntegral(r.field.K, r.x, ce._deadlineFrame) ? 'True' : 'False'
    ),
  },

  AlgebraicNumberNorm: {
    description:
      'The norm of a over ℚ in the field ℚ(a): (−1)ᵈ times its minimal polynomial’s constant term over its leading one.',
    examples: [
      'AlgebraicNumberNorm(1 + Sqrt(2))  // -1',
      'AlgebraicNumberNorm(3 + Sqrt(2))  // 7',
    ],
    signature: '(broadcastable<number>) -> number',
    parameters: [
      {
        description:
          'The algebraic number, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: '1 + sqrt(2)',
      },
    ],
    operands: held(1),
    evaluate: ofNumber((r, ce) => {
      const m = minimalOf(r, ce);
      const d = degree(m);
      return fractionJson(d % 2 === 0 ? m[0]! : -m[0]!, m[d]!);
    }),
  },

  AlgebraicNumberTrace: {
    description:
      'The trace of a over ℚ in the field ℚ(a): minus its minimal polynomial’s second coefficient over its leading one.',
    examples: [
      'AlgebraicNumberTrace(1 + Sqrt(2))  // 2',
      'AlgebraicNumberTrace(1 + Sqrt(3) / 2)  // 2',
    ],
    signature: '(broadcastable<number>) -> number',
    parameters: [
      {
        description:
          'The algebraic number, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: '1 + sqrt(2)',
      },
    ],
    operands: held(1),
    evaluate: ofNumber((r, ce) => {
      const m = minimalOf(r, ce);
      const d = degree(m);
      return fractionJson(-m[d - 1]!, m[d]!);
    }),
  },

  NumberFieldDiscriminant: {
    description: 'The discriminant of the field ℚ(a): of its ring of integers.',
    signature: '(broadcastable<number>) -> integer',
    parameters: [
      {
        description:
          'The algebraic number that generates the field, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: 'sqrt(2)',
      },
    ],
    examples: [
      'NumberFieldDiscriminant(Sqrt(2))  // 8',
      'NumberFieldDiscriminant(Sqrt(5))  // 5',
    ],
    operands: held(1),
    evaluate: ofNumber((r, ce) => {
      const { f } = subfieldOf(r, ce);
      if (f.length === 2) return 1;
      const K = certify(ce, f);
      return (
        K &&
        numberJson(
          orderDiscriminant(
            maximalOrder(K, ce._deadlineFrame),
            ce._deadlineFrame
          )
        )
      );
    }),
  },

  NumberFieldIntegralBasis: {
    description:
      'A ℤ-basis of the ring of integers of ℚ(a), written on the powers of the generator read (the radical or root a is written in), as Wolfram writes it.',
    signature: '(broadcastable<number>) -> list<number>',
    parameters: [
      {
        description:
          'The algebraic number that generates the field, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: 'sqrt(2)',
      },
    ],
    examples: ['NumberFieldIntegralBasis(Sqrt(5))  // [1, 1/2 + sqrt(5)/2]'],
    operands: held(1),
    evaluate: ofNumber((r, ce) => {
      const basis = integralBasis(ce, r, subfieldOf(r, ce));
      return basis && ['List', ...basis];
    }),
  },

  NumberFieldSignature: {
    description:
      'The signature (r₁, r₂) of ℚ(a): its real embeddings and its pairs of complex ones.',
    signature: '(broadcastable<number>) -> list<integer>',
    parameters: [
      {
        description:
          'The algebraic number that generates the field, a polynomial in one generator (a radical of a rational, `i`, the golden ratio or a `PolynomialRoot`); another value stays unevaluated.',
        sample: 'sqrt(2)',
      },
    ],
    examples: ['NumberFieldSignature(Root(2, 3))  // [1, 1]'],
    operands: held(1),
    evaluate: ofNumber((r, ce) => {
      const { f } = subfieldOf(r, ce);
      const n = f.length - 1;
      const r1 = n === 1 ? 1 : realRootCount(f);
      return ['List', r1, (n - r1) / 2];
    }),
  },
};
