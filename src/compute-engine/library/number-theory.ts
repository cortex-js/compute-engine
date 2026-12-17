import { BoxedType } from '../../common/type/boxed-type.js';
import { powerModHookAnswer } from '../boxed-expression/evaluate-mod.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  OperatorDefinition,
  SymbolDefinitions,
} from '../global-types.js';
import { rotateBits, shiftBits } from '../numerics/bigint.js';
import { bitLength } from '../../big-decimal/utils.js';
import { asRational, toBigint } from '../boxed-expression/numerics.js';
import { isFunction, isNumber } from '../boxed-expression/type-guards.js';
import { dividesByForm } from '../boxed-expression/operand-facts.js';
import type { Type } from '../../common/type/types.js';
import { nonNegativeSign } from '../boxed-expression/sgn.js';
import { broadcastOperandType, operandSgn } from './type-handlers.js';
import { parseType } from '../../common/type/parse.js';
import { checkTypes } from '../boxed-expression/validate.js';
import { rationalize } from '../numerics/rationals.js';
import {
  canEnumerateOperand,
  groundEnumerationOperand,
  isWalkableFiniteCollection,
} from '../collection-utils.js';
import {
  gcd,
  lcm,
  extGcd,
  chineseRemainder,
  modularInverse,
} from '../numerics/numeric-bigint.js';
import { bigPrimeFactors, isPrimeBigint, modPow } from '../numerics/primes.js';
import { jacobiSymbol } from '../numerics/factoring-arithmetic.js';
import {
  generalizedMultiplicativeOrder,
  leastPowerModRoot,
  powerModList,
  primitiveRootList,
  rationalReconstruction,
} from '../numerics/modular.js';
import {
  DIRICHLET_MAX_MODULUS,
  dirichletCharacterCount,
  dirichletCharacterExponent,
  dirichletLNearOne,
} from '../numerics/dirichlet-character.js';
import { bernoulliPolynomialRational } from '../numerics/bernoulli.js';
import { shouldNumericize } from '../boxed-expression/apply.js';
import {
  floatIfFloatOperand,
  floatNumbersIfFloatOperand,
  floatResultIfFloatOperand,
  hasFloatOperand,
} from '../boxed-expression/float-result.js';
import {
  MAX_CONTINUED_FRACTION_TERMS,
  certifiedTerms,
  rational,
  surdAdd,
  surdFromPeriodicTerms,
  surdFromRational,
  surdFromRoot,
  surdInverse,
  surdMultiply,
  surdNegate,
  surdPeriodicTerms,
  surdTerms,
  type Surd,
} from '../numerics/continued-fractions.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { Complex } from 'complex.js';
import { isSubtype } from '../../common/type/subtype.js';
import { BigDecimal } from '../../big-decimal/index.js';
import type { BigNum } from '../numerics/types.js';
import {
  bigDirichletL,
  bigHurwitzZeta,
  digamma,
} from '../numerics/special-functions.js';
import { hurwitzZetaComplexWithError } from '../numerics/numeric-complex.js';
import {
  boxBignumApprox,
  boxComplexResult,
  bigRealOperand,
} from './arithmetic.js';
import {
  CancellationError,
  checkDeadline,
  type DeadlineFrame,
} from '../../common/interruptible.js';

/**
 * Iteration budget for the number-theory loops whose length scales with the
 * *value* of their operand rather than its size (`PrimePi`, which has no
 * closed form to fall back on, and `PrimitiveRoot`'s search loop, bounded by
 * the smallest primitive root — small in practice but unbounded worst-case;
 * the divisor/totient functions are computed from the prime factorization
 * instead, in ~O(√n)).
 *
 * Without it such a loop is bounded only by the evaluation deadline, so a
 * call made with no deadline armed runs unbounded. This is deliberately a
 * dedicated constant and NOT `engine.iterationLimit`: that cap defaults to
 * 1024 and governs collection/iterator length, a different budget entirely
 * (mirrors the dedicated-epsilon convention in `GCD`/`LCM` on reals).
 *
 * 10⁷ keeps `PrimePi(10⁷)` (~1s) working while bounding the no-deadline case.
 */
const MAX_VALUE_SCALED_ITERATIONS = 1e7;

/**
 * The step backstop of a loop whose length scales with an operand VALUE.
 * Call it once per iteration with the running step count: every 1024 steps
 * it polls the deadline, and past `MAX_VALUE_SCALED_ITERATIONS` it throws
 * `iteration-limit-exceeded` — the same answer `NextPrime` and `PrimePi`
 * give inline. Without it such a loop is bounded only by the deadline, and a
 * call made with no deadline armed (the compile-time constant fold, a plain
 * `evaluate()`) runs unbounded.
 */
function valueScaledStep(
  head: string,
  steps: number,
  deadline: number | DeadlineFrame | undefined
): void {
  if ((steps & 0x3ff) !== 0) return;
  checkDeadline(deadline);
  if (steps > MAX_VALUE_SCALED_ITERATIONS)
    throw new CancellationError({
      message: `${head}: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
      cause: 'iteration-limit-exceeded',
    });
}

/**
 * Above this much estimated work — recurrence states times result digits —
 * an exact recurrence value (`Eulerian`, `Stirling`, `StirlingS1`,
 * `NPartition`, `BernoulliB`) stays symbolic. Each state is one big-integer
 * operation on a value of up to the result's size, so the product is the
 * running time; a step cap alone is not enough, because the work per step
 * grows with the operands (`Stirling(4000, 2000)` is a few million steps on
 * integers of ten thousand digits). Measured: `BernoulliB(800)` is 6·10⁸
 * digit-steps in 0.28 s and `Stirling(1000, 500)` is 7·10⁸ in 0.04 s, so
 * 10⁹ digit-steps is under a second. A dedicated per-file constant, as for
 * `MAX_VALUE_SCALED_ITERATIONS`.
 */
const MAX_EXACT_RECURRENCE_WORK = 1e9;

/** An upper bound on the decimal digits of `n!` (Stirling's formula). */
function log10Factorial(n: number): number {
  if (n < 2) return 1;
  return n * Math.log10(n / Math.E) + 0.5 * Math.log10(2 * Math.PI * n) + 1;
}

/** Does a recurrence over `states` states, each on an integer of at most
 * `digits` decimal digits, exceed `MAX_EXACT_RECURRENCE_WORK`? A non-finite
 * count — an operand too large for a `number` — is too large. */
function exactRecurrenceTooLarge(states: number, digits: number): boolean {
  if (!Number.isFinite(states) || !Number.isFinite(digits)) return true;
  return states * Math.max(digits, 1) > MAX_EXACT_RECURRENCE_WORK;
}

/**
 * The number of states a one-row-at-a-time walk over a triangle visits: row
 * `r` has `min(r, m)` cells, so the total over `n` rows is the full
 * triangle up to row `m` plus a band of width `m` below it.
 */
function triangleWalkStates(n: number, m: number): number {
  if (m >= n) return (n * (n + 1)) / 2;
  return (m * (m + 1)) / 2 + (n - m) * m;
}

/**
 * Above this many decimal digits, an exact sequence value (`LucasL`,
 * `CatalanNumber`) is impractical to materialize — the loop's bigint
 * operands grow with every iteration, so a STEP cap cannot bound the work.
 * Stay symbolic above it instead. Mirrors `MAX_EXACT_COMBINATORICS_DIGITS`
 * in `library/combinatorics.ts` (same value, same convention — dedicated
 * per-file constants, as for `MAX_VALUE_SCALED_ITERATIONS` above).
 */
const MAX_EXACT_RESULT_DIGITS = 1_000_000;

/** log10(φ): L(n), like F(n), has ≈ n·log10(φ) decimal digits. */
const LOG10_GOLDEN_RATIO = Math.log10((1 + Math.sqrt(5)) / 2);

/** log10(4): the Catalan number C(n) ~ 4^n/n^{3/2} has ≈ n·log10(4) digits. */
const LOG10_4 = Math.log10(4);

/**
 * Above this many digits (in the target base), materializing or iterating an
 * integer's digit representation (`IntegerDigits`, `DigitCount`, `DigitSum`)
 * is impractical — stay symbolic instead (mirrors `MAX_EXACT_POW_DIGITS` in
 * `boxed-expression/arithmetic-power.ts` and
 * `MAX_EXACT_COMBINATORICS_DIGITS` in `library/combinatorics.ts`). See
 * WP-2.18 / P0-19 residual: `DigitSum(2^1000000)` (a real 301,030-digit
 * bigint, itself under the exact-power guard) used to hang because the
 * naive repeated mod/divide loop is O(digits²) — quadratic enough to turn
 * that into a 30s+ hang.
 */
const MAX_DIGIT_ITERATION_DIGITS = 1_000_000;

/** The most digits `FromDigits` combines when the base or a digit is not an integer. */
const MAX_FROM_DIGITS_TERMS = 10_000;

/** A number or an unknown symbol: what `FromDigits` can combine into a sum. */
function isNumericOperand(x: Expression): boolean {
  return x.type.matches('number') || x.type.isUnknown;
}

/** Is `FromDigits(digits, base)` an integer by its operand types? */
function fromDigitsIsInteger(
  digitsOp: OperandDescriptor | undefined,
  baseOp: OperandDescriptor | undefined
): boolean {
  if (baseOp !== undefined && !isSubtype(baseOp.type, 'integer')) return false;
  return digitsOp !== undefined && isSubtype(digitsOp.type, 'list<integer>');
}

/** The most elements `finiteElements()` reads from a collection operand. */
const MAX_ENUMERATED_ELEMENTS = 1_000_000;

/**
 * The elements of a collection operand, or `undefined` when the operand is
 * missing, is not known to be a finite collection (`Range(1, ∞)`), or has
 * more than `MAX_ENUMERATED_ELEMENTS` elements. Reading every element of
 * an infinite or very long collection would exhaust memory, so the caller
 * stays unevaluated instead.
 */
function finiteElements(op: Expression | undefined): Expression[] | undefined {
  if (op === undefined || !isWalkableFiniteCollection(op)) return undefined;
  const elements: Expression[] = [];
  for (const x of op.each()) {
    if (elements.length >= MAX_ENUMERATED_ELEMENTS) return undefined;
    elements.push(x);
  }
  return elements;
}

/**
 * `x` as `a + b·√d` with rational `a`, `b`, when it is an exact quadratic
 * irrational written with the four operations and square roots of rationals
 * (`√2`, `(1 + √5)/2`, `3 − √7/2`); `undefined` otherwise. A sum or product
 * of two different radicals is not one quadratic field, so it is declined.
 */
function quadraticSurd(x: Expression): Surd | undefined {
  if (isNumber(x)) {
    if (!x.isExact) return undefined;
    if (x.isRational) {
      const n = toBigint(x.numerator);
      const d = toBigint(x.denominator);
      return n === null || d === null || d === 0n
        ? undefined
        : surdFromRational(rational(n, d));
    }
    const nv = x.numericValue;
    if (!(nv instanceof ExactNumericValue) || nv.im !== 0) return undefined;
    const [n, d] = nv.rational;
    return surdFromRoot(rational(BigInt(n), BigInt(d)), BigInt(nv.radical));
  }
  if (!isFunction(x)) return undefined;
  const ops = x.ops.map(quadraticSurd);
  if (ops.some((o) => o === undefined)) return undefined;
  const [a, b] = ops as Surd[];
  switch (x.operator) {
    case 'Add':
      return (ops as Surd[])
        .slice(1)
        .reduce<Surd | undefined>((acc, o) => acc && surdAdd(acc, o), a);
    case 'Multiply':
      return (ops as Surd[])
        .slice(1)
        .reduce<Surd | undefined>((acc, o) => acc && surdMultiply(acc, o), a);
    case 'Negate':
      return ops.length === 1 ? surdNegate(a) : undefined;
    case 'Subtract':
      return ops.length === 2 ? surdAdd(a, surdNegate(b)) : undefined;
    case 'Divide': {
      const inv = ops.length === 2 ? surdInverse(b) : undefined;
      return inv && surdMultiply(a, inv);
    }
    case 'Sqrt':
      return ops.length === 1 ? rationalSquareRoot(a) : undefined;
    case 'Root':
    case 'Power': {
      const e = x.ops[1];
      const half =
        x.operator === 'Root'
          ? isNumber(e) && e.isSame(2)
          : isNumber(e) && e.isSame(x.engine.number([1, 2]));
      return half ? rationalSquareRoot(a) : undefined;
    }
  }
  return undefined;
}

/** `√r` for a positive rational `r = n/m`, as `√(nm)/m`. */
function rationalSquareRoot(r: Surd): Surd | undefined {
  if (r.b[0] !== 0n || r.a[0] <= 0n) return undefined;
  return surdFromRoot(rational(1n, r.a[1]), r.a[0] * r.a[1]);
}

/** The digits past which a real number is not expanded to certified terms. */
const MAX_CERTIFIED_DIGITS = 20_000;

/**
 * The first `n` terms of the real number `x`, each vouched for by an
 * interval: `x` is computed to `d` digits, the terms common to both ends of
 * the interval it is known to lie in are kept, and the terms are returned
 * only when the same `n` come out of `2d` digits. `undefined` when `n`
 * terms are not reached within `MAX_CERTIFIED_DIGITS` or the two precisions
 * disagree: a term the working precision cannot vouch for is not given.
 */
function certifiedExpansion(
  ce: ComputeEngine,
  x: Expression,
  n: number
): bigint[] | undefined {
  if (n > MAX_CONTINUED_FRACTION_TERMS) return undefined;
  const termsAt = (digits: number): bigint[] | undefined =>
    ce._withTransientPrecision(digits, () => {
      const v = x.N();
      if (!isNumber(v) || v.isComplex === true) return undefined;
      const bd = v.bignumRe;
      if (bd === undefined || !bd.isFinite()) return undefined;
      // |x - v| < (|⌊v⌋| + 2) · 10^-(digits - 3): the last few digits of a
      // kernel are not vouched for.
      const scale = 10n ** BigInt(digits - 3);
      const shift = bd.exponent < 0 ? 10n ** BigInt(-bd.exponent) : 1n;
      const sig =
        bd.exponent < 0
          ? bd.significand
          : bd.significand * 10n ** BigInt(bd.exponent);
      const whole = sig / shift;
      const slack = (whole < 0n ? -whole : whole) + 2n;
      const den = shift * scale;
      return certifiedTerms(
        rational(sig * scale - slack * shift, den),
        rational(sig * scale + slack * shift, den),
        n
      );
    });
  for (let digits = 2 * n + 30; digits <= MAX_CERTIFIED_DIGITS; digits *= 2) {
    const terms = termsAt(digits);
    if (terms === undefined) return undefined;
    if (terms.length < n) continue;
    const again = termsAt(2 * digits);
    if (again === undefined || again.length < n) return undefined;
    return terms.every((t, i) => t === again[i]) ? terms : undefined;
  }
  return undefined;
}

/**
 * The expansion of an exact real `x` that is not a rational: the periodic
 * form of a quadratic irrational (`√2` is `[1, [2]]`, Lagrange's theorem)
 * or its first `n` terms, and the certified terms of another real
 * (`ExponentialE`), `n` defaulting to 20. `undefined` declines; `null` is
 * an operand for the rational and float expansions.
 */
function irrationalExpansion(
  ce: ComputeEngine,
  x: Expression,
  n: number | undefined
): Expression | undefined | null {
  if (x.isRational || (isNumber(x) && !x.isExact)) return null;
  const list = (terms: bigint[] | undefined) =>
    terms &&
    ce.function(
      'List',
      terms.map((t) => ce.number(t))
    );
  const surd = quadraticSurd(x);
  if (surd === undefined || surd.b[0] === 0n)
    return list(certifiedExpansion(ce, x, n ?? 20));
  if (n !== undefined) return list(surdTerms(surd, n));
  const p = surdPeriodicTerms(surd);
  return (
    p &&
    ce.function('List', [
      ...p.pre.map((t) => ce.number(t)),
      ce.function(
        'List',
        p.period.map((t) => ce.number(t))
      ),
    ])
  );
}

/**
 * The value of the terms `[a₀, …, [p₀, …]]` whose last element is the
 * repeating period: a quadratic irrational (Lagrange's theorem). `null`
 * when the last element is not a list, `undefined` when it cannot be read
 * (a non-integer term, an empty period).
 */
function fromPeriodicTerms(
  ce: ComputeEngine,
  elements: Expression[],
  numericApproximation: boolean | undefined
): Expression | undefined | null {
  const tail = elements[elements.length - 1];
  if (tail === undefined || !isFunction(tail) || tail.operator !== 'List')
    return null;
  const preOps = elements.slice(0, -1);
  const periodOps = finiteElements(tail);
  if (periodOps === undefined) return undefined;
  const integers = (ops: Expression[]) => {
    const ts = ops.map((t) => (t.isInteger === true ? toBigint(t) : null));
    return ts.includes(null) ? undefined : (ts as bigint[]);
  };
  const pre = integers(preOps);
  const period = integers(periodOps);
  if (pre === undefined || period === undefined) return undefined;
  const x = surdFromPeriodicTerms(pre, period);
  if (x === undefined) return undefined;
  // a + b√d, the way `1/2 (1 + √5)` is written
  const value = ce
    .function('Add', [
      ce.number(x.a),
      ce.function('Multiply', [
        ce.number(x.b),
        ce.function('Sqrt', [ce.number(x.d)]),
      ]),
    ])
    .evaluate();
  return numericApproximation || hasFloatOperand([...preOps, ...periodOps])
    ? value.N()
    : value;
}

/** `canEnumerate` acceptance for `Divisors`/`PrimeFactors`: a nonzero
 * integer (0 declines — infinitely many divisors / no factorization). The
 * same test that guards the evaluate handlers, on the ground operand. */
function nonzeroIntegerGround(g: Expression): boolean {
  const k = toBigint(g);
  return k !== null && k !== 0n;
}

/**
 * Is the divisor scan of `m` (O(√m) steps, `divisorsAscending`) within
 * `MAX_VALUE_SCALED_ITERATIONS`? Decided from the cheap bit length: √m fits
 * the budget when m has at most twice the budget's bits (10⁷ ≈ 2²³·², so
 * m < 2⁴⁸ passes and m ≥ 2⁵² does not; the band between is admitted, which
 * costs at most 2⁶ times the budget in the worst case before the backstop).
 */
function withinDivisorScanBudget(m: bigint): boolean {
  return (
    approximateBitLength(m) <= 2 * Math.log2(MAX_VALUE_SCALED_ITERATIONS) + 4
  );
}

/**
 * The `Divisors` ground predicate, for its `canEnumerate` promise: `true`
 * for a nonzero integer whose divisor scan is within the step budget (the
 * evaluate handler's cheap route), `false` for zero (infinitely many
 * divisors, never evaluated), and `undefined` past the scan budget — there
 * the handler builds the list from the factorization, which may or may not
 * run out of its own budget, so whether evaluation declines cannot be told
 * cheaply. A `false` promise here would make the collection routes (`at`,
 * `Filter`, `Take`) skip an operand that `evaluate()` serves.
 */
function divisorScanGround(g: Expression): boolean | undefined {
  const k = toBigint(g);
  if (k === null || k === 0n) return false;
  return withinDivisorScanBudget(k < 0n ? -k : k) ? true : undefined;
}

/**
 * Cheap (O(digits), not O(digits²)) approximate bit length of a bigint's
 * magnitude, via its hex string: each hex digit is a fixed-width
 * reinterpretation of the underlying binary limbs (no arithmetic, unlike
 * base-10 conversion), so this stays linear even for huge inputs.
 */
function approximateBitLength(m: bigint): number {
  if (m === 0n) return 0;
  const h = (m < 0n ? -m : m).toString(16);
  return h.length * 4;
}

/**
 * Approximate digit count of `m`'s magnitude in the given `base`, derived
 * from the cheap bit-length estimate above. Used as a pre-check — before
 * materializing a digit array or summing digits — so a pathologically large
 * input stays symbolic rather than grinding through an O(digits) (or worse)
 * loop.
 */
function approximateDigitCount(m: bigint, base: bigint): number {
  const bits = approximateBitLength(m);
  if (bits === 0) return 1;
  return Math.ceil((bits * Math.LN2) / Math.log(Number(base))) + 1;
}

/** Decimal value of a base-36 digit character ('0'-'9', 'a'-'z'). */
function charToDigit(code: number): bigint {
  return BigInt(code <= 57 ? code - 48 : code - 87);
}

/**
 * Decompose `|m|` into digits in the given `base`, least-significant first.
 *
 * For base 2..36 this delegates to bigint's native `toString(base)` — a
 * linear-time, digit-by-digit reinterpretation of the binary representation
 * — instead of the naive repeated-mod-and-divide loop, which is O(digits²):
 * quadratic enough to turn a several-hundred-thousand-digit input into a
 * many-second hang (WP-2.18). For base > 36 (not supported by `toString`),
 * falls back to the mod/divide loop, guarded by `checkDeadline`.
 */
function bigintDigitsLSB(
  m: bigint,
  base: bigint,
  deadline: number | undefined
): bigint[] {
  if (m === 0n) return [0n];
  if (base <= 36n) {
    const s = m.toString(Number(base));
    const digits = new Array<bigint>(s.length);
    for (let i = 0; i < s.length; i++) {
      if ((i & 0xffff) === 0) checkDeadline(deadline);
      digits[s.length - 1 - i] = charToDigit(s.charCodeAt(i));
    }
    return digits;
  }
  const digits: bigint[] = [];
  let x = m;
  // Unlike the base<=36 loop above, each step here is a bigint mod/div
  // against an arbitrary (possibly itself huge) `base` — its cost is not a
  // fixed small constant, so check the deadline every iteration rather than
  // amortizing over a stride.
  while (x > 0n) {
    checkDeadline(deadline);
    digits.push(x % base);
    x /= base;
  }
  return digits;
}

/**
 * Sum of the digits of `|m|` in the given base, in a single O(digits) pass
 * (via native `toString(base)` for base 2..36, else a `checkDeadline`-
 * guarded mod/divide loop for larger bases) — see `bigintDigitsLSB` for the
 * same base-36 cutoff rationale. Avoids materializing an intermediate digit
 * array since `DigitSum` only needs the running total.
 */
function bigintDigitSum(
  m: bigint,
  base: bigint,
  deadline: number | undefined
): bigint {
  if (m === 0n) return 0n;
  if (base <= 36n) {
    const s = m.toString(Number(base));
    let sum = 0n;
    for (let i = 0; i < s.length; i++) {
      if ((i & 0xffff) === 0) checkDeadline(deadline);
      sum += charToDigit(s.charCodeAt(i));
    }
    return sum;
  }
  let sum = 0n;
  let x = m;
  // Same rationale as bigintDigitsLSB's fallback loop: check every
  // iteration since `base` (and thus the per-step cost) is unbounded here.
  while (x > 0n) {
    checkDeadline(deadline);
    sum += x % base;
    x /= base;
  }
  return sum;
}

/** The operand types of `PowerMod` and `PowerModList`: base, exponent, modulus, or a list of each. */
const POWER_MOD_OPERAND_TYPES: Type[] = [
  parseType('rational | list<rational>'),
  parseType('rational | list<rational>'),
  parseType('integer | list<integer>'),
];
const POWER_MOD_SIGNATURE =
  '(base: rational | list<rational>, exponent: rational | list<rational>, modulus: integer | list<integer>) -> integer | list<integer>';
const POWER_MOD_SIGNATURE_LIST =
  '(base: rational | list<rational>, exponent: rational | list<rational>, modulus: integer | list<integer>) -> list<integer> | list<list<integer>>';

/** Does one of the operands of a `PowerMod` call hold a list? */
function powerModHasList(...ops: (OperandDescriptor | undefined)[]): boolean {
  return ops.some((x) => x !== undefined && isSubtype(x.type, 'list'));
}

/**
 * The residue of the base `a` modulo `m > 0`: an integer as it is, a rational
 * `p/q` as `p` times the inverse of `q`; `null` when `a` is neither, or `q` has
 * no inverse modulo `m` (`PowerMod(1/2, 2, 4)`).
 */
function baseResidue(a: Expression, m: bigint): bigint | null {
  if (a.isInteger === true) return toBigint(a);
  const q = asRational(a);
  if (q === undefined || m < 1n) return null;
  const inverse = modularInverse(BigInt(q[1]), m);
  if (inverse === null) return null;
  const p = ((BigInt(q[0]) % m) + m) % m;
  return (p * inverse) % m;
}

/** The values of operands that are all integers, or `undefined`.
 *  `toBigint` alone rounds a non-integer (`2.5` to `3`). */
function integerOperands(ops: ReadonlyArray<Expression>): bigint[] | undefined {
  const values: bigint[] = [];
  for (const op of ops) {
    const v = op.isInteger === true ? toBigint(op) : null;
    if (v === null) return undefined;
    values.push(v);
  }
  return values;
}

/** The definition of the bitwise operation `op` of two or more integers. */
function bitwiseFold(
  name: 'BitAnd' | 'BitOr' | 'BitXor',
  op: (a: bigint, b: bigint) => bigint,
  description: string,
  example: string
): OperatorDefinition {
  return {
    description,
    keywords: ['bitwise', 'binary'],
    signature: '(broadcastable<integer>, broadcastable<integer>+) -> integer',
    parameters: [
      {
        description:
          'An integer; a negative one is read in two’s complement, with infinitely many leading 1 bits.',
        sample: '12',
      },
      {
        description: `A further integer, combined with the result of the integers before it by \`${name}\`.`,
        sample: '10',
      },
    ],
    examples: [example],
    evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
      const values = integerOperands(ops);
      if (values === undefined) return undefined;
      return ce.number(values.reduce(op));
    }),
  };
}

/** The definition of `BitRotateLeft` (`direction` 1n) or `BitRotateRight`
 *  (`direction` -1n). */
function bitRotation(
  direction: 1n | -1n,
  description: string,
  examples: string[]
): OperatorDefinition {
  return {
    description,
    keywords: ['bitwise', 'binary', 'rotate', 'circular shift'],
    signature:
      '(n: broadcastable<integer>, k: broadcastable<integer>, width: integer) -> integer<0..>',
    parameters: {
      n: {
        description:
          'The integer whose bits are rotated, read modulo `2^width`: a negative one is read in two’s complement.',
        sample: '1',
      },
      k: {
        description:
          'The number of places, read modulo `width`; a negative number rotates the other way.',
        sample: '1',
      },
      width: {
        description: 'The number of bits of the word: a positive integer.',
        sample: '8',
      },
    },
    examples,
    evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
      const values = integerOperands(ops);
      if (values === undefined) return undefined;
      const [n, k, width] = values;
      if (width <= 0n)
        return ce.error('expected-positive-integer', ops[2].toString());
      const result = rotateBits(n, direction * k, width);
      return result === undefined ? undefined : ce.number(result);
    }),
  };
}

/**
 * A `PowerMod` or `PowerModList` call with a list among its evaluated
 * operands, threaded over them: the lists must have one length, a scalar
 * is held fixed, and the call stays unevaluated when the lengths differ.
 */
function threadPowerMod(
  ce: ComputeEngine,
  head: 'PowerMod' | 'PowerModList',
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  const lists = ops.filter((x) => isFunction(x, 'List'));
  if (lists.length === 0) return undefined;
  const length = lists[0].nops;
  if (lists.some((x) => x.nops !== length)) return undefined;
  return ce.function(
    'List',
    Array.from({ length }, (_, i) =>
      ce
        .function(
          head,
          ops.map((x) => (isFunction(x, 'List') ? x.ops[i] : x))
        )
        .evaluate()
    )
  );
}

export const NUMBER_THEORY_LIBRARY: SymbolDefinitions[] = [
  {
    FactorInteger: {
      description:
        'Return the prime factorization of an integer `n` as a list of `[prime, exponent]` tuples, ordered by ascending prime. For a negative `n`, a leading `[-1, 1]` tuple carries the sign. A rational `p/q` is factored as `p` and `q`, the exponents of the primes of `q` being negative. The integers 0, 1 and -1 have no prime factor, and give the one tuple `[0, 1]`, `[1, 1]` and `[-1, 1]` (the convention of Mathematica), so a tuple can hold a value that is not a prime: a product over the tuples, such as a multiplicative function, must skip the tuples whose first element is less than 2.',
      signature: '(broadcastable<rational>) -> list<tuple<integer, integer>>',
      parameters: [
        {
          description:
            'The integer or rational to factor; 0 and ±1 give `[(0, 1)]`, `[(1, 1)]` and `[(-1, 1)]`.',
          sample: '360',
        },
      ],
      examples: [
        'FactorInteger(360)  // [(2, 3), (3, 2), (5, 1)]',
        'FactorInteger(12/35)  // [(2, 2), (3, 1), (5, -1), (7, -1)]',
        'FactorInteger(1)  // [(1, 1)]',
      ],
      // Complete precondition: any integer (0 and ±1 have defined
      // degenerate factorizations) — see `canEnumerate` (types-definitions.ts).
      canEnumerate: (expr) =>
        isFunction(expr)
          ? canEnumerateOperand(expr.op1, (g) => toBigint(g) !== null)
          : undefined,
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const tuple = (prime: bigint, exponent: number) =>
          ce._fn('Tuple', [ce.number(prime), ce.number(exponent)]);

        // A proper fraction: the numerator's primes, then the denominator's
        // with negated exponents (the fraction is in lowest terms, so no
        // prime is in both).
        const q = bigRationalOf(n);
        if (q !== undefined && q[1] !== 1n) {
          const [p, d] = q;
          const entries: [bigint, number][] = [];
          if (p < 0n) entries.push([-1n, 1]);
          const factorsOf = (m: bigint, sign: 1 | -1) => {
            if (m === 1n) return;
            for (const [prime, e] of bigPrimeFactors(m, ce._deadlineFrame))
              entries.push([prime, sign * e]);
          };
          factorsOf(p < 0n ? -p : p, 1);
          factorsOf(d, -1);
          entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
          return ce.function(
            'List',
            entries.map(([prime, e]) => tuple(prime, e))
          );
        }

        const k = toBigint(n);
        if (k === null) return undefined;

        // Match Mathematica's conventions for the degenerate inputs:
        //   FactorInteger(0)  -> [(0, 1)]
        //   FactorInteger(1)  -> [(1, 1)]
        //   FactorInteger(-1) -> [(-1, 1)]
        if (k === 0n) return ce.function('List', [tuple(0n, 1)]);
        if (k === 1n) return ce.function('List', [tuple(1n, 1)]);

        const result: Expression[] = [];
        let m = k;
        if (m < 0n) {
          result.push(tuple(-1n, 1));
          m = -m;
        }

        // `m` is now >= 1; when it is 1 (i.e. k === -1) there are no prime
        // factors and only the leading `[-1, 1]` tuple remains.
        if (m > 1n) {
          const factors = bigPrimeFactors(m, ce._deadlineFrame);
          // Sort by ascending prime so the result is canonical regardless of
          // the order in which the factors were discovered.
          const primes = [...factors.keys()].sort((a, b) =>
            a < b ? -1 : a > b ? 1 : 0
          );
          for (const p of primes) result.push(tuple(p, factors.get(p)!));
        }

        return ce.function('List', result);
      }),
    },

    Divides: {
      description:
        '`Divides(a, b)` returns `True` if `a` divides `b` (i.e. `b` is an integer multiple of `a`), corresponding to the notation `a ∣ b`. Both operands are integers. A symbolic operand keeps the relation unevaluated, unless the form of `b` shows a multiple of `a`: `Divides(a, a·b)` is `True` for integers `a` and `b`.',
      complexity: 1200,
      // Divisibility is a relation on the integers, so both slots take the
      // `integer` carrier, like the other number-theory heads (`Sigma0`,
      // `NthPrime`, `Divisors`). A provably non-integer operand is rejected at
      // the signature with `incompatible-type` (ruling L9(a): an argument
      // outside the operator's mathematical domain is the declared contract's
      // to refuse). This does NOT close the symbolic route: validation rejects
      // only what the types PROVE disjoint, so every symbolic operand is still
      // admitted — `Divides(a, b)`, and a compound such as `Divides(2, 2^n)`
      // whose type is the wide `number`, all reach the handler and stay
      // unevaluated there.
      //
      // The wide `(number)` carrier that `IsPrime`/`IsOdd` use is the
      // MEMBERSHIP-PREDICATE convention (`docs/SIGNATURE-GUIDELINES.md` §3.3),
      // which applies to a predicate that answers `False` for a non-member.
      // `Divides` is not one: whether a non-integer divides an integer has no
      // ring-independent answer (in the rationals every non-zero element
      // divides every element), so there is no `False` to give and the
      // question itself is out of domain.
      signature: '(broadcastable<integer>, broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The divisor; 0 divides only 0.',
          sample: '3',
        },
        {
          description: 'The integer to test for divisibility.',
          sample: '12',
        },
      ],
      examples: ['Divides(3, 12)  // "True"'],
      evaluate: ([aOp, bOp], { engine: ce }) => {
        // Exact-integrality gate: `toBigint` ROUNDS a non-integer (2.5 → 3),
        // so without this gate `Divides(2.5, 3)` answered the rounded
        // question `3 | 3` → `True` (same guard family as the `Mod` modular
        // reduction). The `integer` parameters now refuse a literal `2.5`
        // before the handler runs, but the gate still earns its place: a
        // SYMBOLIC operand is admitted by the signature and reaches here with
        // its integrality undecided.
        if (aOp.isInteger !== true || bOp.isInteger !== true) return undefined;
        const a = toBigint(aOp);
        const b = toBigint(bOp);
        if (a === null || b === null)
          return dividesByForm(aOp, bOp) ? ce.True : undefined;
        // 0 divides only 0; every non-zero integer divides 0.
        if (a === 0n) return b === 0n ? ce.True : ce.False;
        return b % a === 0n ? ce.True : ce.False;
      },
    },

    NotDivides: {
      description:
        '`NotDivides(a, b)` returns `True` if `a` does not divide `b`, corresponding to the notation `a ∤ b`.',
      complexity: 1200,
      // Params match `Divides`: the canonical rewrite to `Not(Divides(…))`
      // means `Divides`' declared signature is what governs after
      // canonicalization, so the two spellings must agree or the stricter one
      // would silently decide both.
      signature: '(broadcastable<integer>, broadcastable<integer>) -> boolean',
      // By position, as `Divides`, whose parameters have no names.
      parameters: [
        { description: 'The divisor `a`; 0 divides only 0.', sample: '3' },
        { description: 'The integer `b` to divide.', sample: '10' },
      ],
      examples: ['NotDivides(3, 10)  // True'],
      canonical: (ops, { engine }) => engine.expr(['Not', ['Divides', ...ops]]),
    },

    Divisors: {
      description:
        'Return the sorted list of positive divisors of an integer `n`. The sign of `n` is ignored.',
      signature: '(broadcastable<integer>) -> list<integer>',
      examples: ['Divisors(12)  // [1, 2, 3, 4, 6, 12]'],
      parameters: [
        {
          description:
            'The integer whose divisors are listed; its sign is ignored, and 0 stays unevaluated.',
          sample: '12',
        },
      ],
      // Complete precondition (the evaluate guard on the ground operand) —
      // see `canEnumerate` (types-definitions.ts).
      canEnumerate: (expr) =>
        isFunction(expr)
          ? canEnumerateOperand(expr.op1, divisorScanGround)
          : undefined,
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        // 0 has infinitely many divisors; leave it unevaluated.
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined;
        // Within budget, the O(√n) scan is cheapest.
        if (withinDivisorScanBudget(m))
          return ce.function(
            'List',
            divisorsAscending(m, ce._deadlineFrame).map((d) => ce.number(d))
          );
        // Past it, build the divisors from the factorization. A factorization
        // that runs out of budget leaves the call unevaluated — after the
        // full Pollard rho budget (about 10⁷ iterations, the same cost as
        // `FactorInteger` of the operand), where the scan-budget check
        // alone used to decline at once. So does a divisor count past the
        // step budget.
        try {
          const factors = bigPrimeFactors(m, ce._deadlineFrame);
          const divisors = divisorsFromFactorization(
            factors,
            ce._deadlineFrame
          );
          if (divisors === undefined) return undefined;
          return ce.function(
            'List',
            divisors.map((d) => ce.number(d))
          );
        } catch (e) {
          if (
            e instanceof CancellationError &&
            e.cause === 'iteration-limit-exceeded'
          )
            return undefined;
          throw e;
        }
      }),
    },

    NthPrime: {
      description:
        'Return the nth prime number (1-based): `NthPrime(1)` is 2, `NthPrime(2)` is 3, …',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The rank of the prime, from 1; it stays unevaluated below 1.',
          sample: '10',
        },
      ],
      examples: ['NthPrime(10)  // 29'],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null || k < 1n) return undefined;
        if (k === 1n) return ce.number(2);
        // 2 is already counted; scan the odd candidates 3, 5, 7, … until the
        // kth prime is reached.
        let count = 1n;
        let candidate = 1n;
        let steps = 0;
        while (count < k) {
          candidate += 2n;
          if ((++steps & 0x3ff) === 0) {
            checkDeadline(ce._deadlineFrame);
            // Backstop: this loop scales with the VALUE of `n`, so without
            // a budget it is bounded only by the deadline — a no-deadline
            // route (compile-time constant folding included) ran unbounded
            // (see MAX_VALUE_SCALED_ITERATIONS; same shape as `PrimePi`).
            if (steps > MAX_VALUE_SCALED_ITERATIONS)
              throw new CancellationError({
                message: `NthPrime: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
                cause: 'iteration-limit-exceeded',
              });
          }
          if (isPrimeBigint(candidate)) count += 1n;
        }
        return ce.number(candidate);
      }),
    },

    NextPrime: {
      description:
        'Return the smallest prime greater than `n`. With a second argument `k`, return the kth prime after `n` (`k < 0` returns the |k|th prime before `n`). A non-integer real or rational `n` is allowed: `NextPrime(7/2)` is 5.',
      // `n` is a real, not an integer: a non-integer `n` has a next prime too.
      signature:
        '(n: broadcastable<real>, k: broadcastable<integer>?) -> integer',
      parameters: {
        n: {
          description:
            'The starting point, which is not counted even when it is prime.',
          sample: '10',
        },
        k: {
          description:
            'Which prime after `n` to return, 1 by default; a negative `k` counts the primes before `n`, and 0 stays unevaluated.',
          sample: '2',
        },
      },
      examples: [
        'NextPrime(10)  // 11',
        'NextPrime(10, -1)  // 7',
        'NextPrime(7/2)  // 5',
      ],
      evaluate: floatResultIfFloatOperand(([n, kArg], { engine: ce }) => {
        const k = kArg === undefined ? 1n : toBigint(kArg);
        if (k === null || k === 0n) return undefined;
        // `toBigint` rounds, so a non-integer `n` is anchored exactly instead.
        const start =
          n.isInteger === true
            ? toBigint(n)
            : n.isInteger === false
              ? nonIntegerPrimeAnchor(n, k > 0n ? 1 : -1)
              : null;
        if (start === null || start === undefined) return undefined;

        let p = start;
        let steps = 0;
        // Backstop, as in `NthPrime`: the scan scales with `k` (and with the
        // prime gaps it crosses), so without a budget a no-deadline route
        // runs unbounded (see MAX_VALUE_SCALED_ITERATIONS).
        const step = () => {
          if ((++steps & 0x3ff) === 0) {
            checkDeadline(ce._deadlineFrame);
            if (steps > MAX_VALUE_SCALED_ITERATIONS)
              throw new CancellationError({
                message: `NextPrime: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
                cause: 'iteration-limit-exceeded',
              });
          }
        };
        if (k > 0n) {
          for (let i = 0n; i < k; i++) {
            do {
              p += 1n;
              step();
            } while (!isPrimeBigint(p));
          }
        } else {
          for (let i = 0n; i > k; i--) {
            do {
              p -= 1n;
              step();
              if (p < 2n) return undefined; // no prime below 2
            } while (!isPrimeBigint(p));
          }
        }
        return ce.number(p);
      }),
    },

    PrimeFactors: {
      description:
        'Return the sorted list of distinct prime factors of an integer `n`. The sign of `n` is ignored; `PrimeFactors(1)` is the empty list.',
      signature: '(broadcastable<integer>) -> list<integer>',
      examples: ['PrimeFactors(360)  // [2, 3, 5]'],
      parameters: [
        {
          description:
            'The integer to factor. Its sign is ignored; it stays unevaluated at 0.',
          sample: '360',
        },
      ],
      // Complete precondition — see `Divisors`.
      canEnumerate: (expr) =>
        isFunction(expr)
          ? canEnumerateOperand(expr.op1, nonzeroIntegerGround)
          : undefined,
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined; // 0 has no well-defined factorization
        const primes = [...bigPrimeFactors(m, ce._deadlineFrame).keys()]
          .filter((p) => p !== 1n)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return ce.function(
          'List',
          primes.map((p) => ce.number(p))
        );
      }),
    },

    PrimeNu: {
      description:
        'Return ω(n), the number of distinct prime factors of `n`. The sign of `n` is ignored; `PrimeNu(1)` is 0.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['PrimeNu(360)  // 3'],
      parameters: [
        {
          description:
            'The integer whose distinct prime factors are counted. Its sign is ignored; it stays unevaluated at 0.',
          sample: '360',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined;
        if (m === 1n) return ce.number(0);
        return ce.number(bigPrimeFactors(m, ce._deadlineFrame).size);
      }),
    },

    PrimeOmega: {
      description:
        'Return Ω(n), the number of prime factors of `n` counted with multiplicity. The sign of `n` is ignored; `PrimeOmega(1)` is 0.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['PrimeOmega(360)  // 6'],
      parameters: [
        {
          description:
            'The integer whose prime factors are counted. Its sign is ignored; it stays unevaluated at 0.',
          sample: '360',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined;
        if (m === 1n) return ce.number(0);
        let total = 0;
        for (const e of bigPrimeFactors(m, ce._deadlineFrame).values())
          total += e;
        return ce.number(total);
      }),
    },

    MoebiusMu: {
      description:
        'Return the Möbius function μ(n): 0 if `n` is divisible by a perfect square > 1, otherwise (-1) raised to the number of distinct prime factors. The sign of `n` is ignored.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['MoebiusMu(30)  // -1'],
      parameters: [
        {
          description:
            'The argument of μ. Its sign is ignored; it stays unevaluated at 0.',
          sample: '30',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined;
        if (m === 1n) return ce.number(1);
        const factors = bigPrimeFactors(m, ce._deadlineFrame);
        for (const e of factors.values()) if (e > 1) return ce.number(0);
        return ce.number(factors.size % 2 === 0 ? 1 : -1);
      }),
    },

    IsSquareFree: {
      description:
        'Return `"True"` if `n` is square-free (not divisible by any perfect square > 1). The sign of `n` is ignored. A rational is square-free when its numerator and denominator are.',
      signature: '(broadcastable<rational>) -> boolean',
      parameters: [
        {
          description:
            'The integer or rational to test; its sign is ignored, and 0 is not square-free.',
          sample: '30',
        },
      ],
      examples: [
        'IsSquareFree(30)  // "True"',
        'IsSquareFree(6/35)  // "True"',
      ],
      evaluate: ([n], { engine: ce }) => {
        const q = bigRationalOf(n);
        if (q === undefined) return undefined;
        const squareFree = (k: bigint): boolean => {
          const m = k < 0n ? -k : k;
          if (m === 1n) return true;
          for (const e of bigPrimeFactors(m, ce._deadlineFrame).values())
            if (e > 1) return false;
          return true;
        };
        // Every square divides 0.
        if (q[0] === 0n) return ce.False;
        return ce.symbol(
          squareFree(q[0]) && squareFree(q[1]) ? 'True' : 'False'
        );
      },
    },

    Radical: {
      description:
        'Return the radical of `n` (its square-free kernel): the product of its distinct prime factors. The sign of `n` is ignored; `Radical(1)` is 1.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['Radical(360)  // 30'],
      parameters: [
        {
          description:
            'The integer whose radical is returned. Its sign is ignored; it stays unevaluated at 0.',
          sample: '360',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m === 0n) return undefined;
        if (m === 1n) return ce.number(1);
        let product = 1n;
        for (const p of bigPrimeFactors(m, ce._deadlineFrame).keys())
          product *= p;
        return ce.number(product);
      }),
    },

    PowerMod: {
      description:
        'Return `a^b mod m` (modular exponentiation). A negative `b` uses the modular inverse of `a`; the result is undefined when that inverse does not exist (i.e. when `a` and `m` are not coprime). The result is in the range [0, m). A rational base `p/q` is `p` times the modular inverse of `q`, so `PowerMod(1/2, 2, 7)` is 2. A rational exponent `s/r` gives the least `x` with `x^r ≡ a^s (mod m)`, the first entry of `PowerModList(a, s/r, m)`. It is undefined when there is none, when `m` cannot be factored, or when there are too many roots to list and none of them is less than 100000. A list operand threads: `PowerMod([2, 3], 2, 7)` is `[4, 2]`.',
      signature: POWER_MOD_SIGNATURE,
      parameters: {
        base: {
          description:
            'The base `a`; a rational `p/q` is `p` times the modular inverse of `q`.',
          sample: '2',
        },
        exponent: {
          description:
            'The exponent `b`; a negative one uses the inverse of the base, and a rational `s/r` asks for an `r`-th root of `a^s`.',
          sample: '10',
        },
        modulus: {
          description: 'The modulus `m`, at least 1; the result is in [0, m).',
          sample: '1000',
        },
      },
      type: ([a, b, m], context) =>
        BoxedType.forResult(
          powerModHasList(a, b, m) ? 'list<integer>' : 'integer',
          context.engine._typeResolver
        ),
      examples: [
        'PowerMod(2, 10, 1000)  // 24',
        'PowerMod(4, 1/2, 7)  // 2',
        'PowerMod(1/2, 2, 7)  // 2',
      ],
      // Lazy so that `.N()` leaves an exact rational exponent exact: the
      // operands are evaluated here, without the numeric approximation that
      // would turn `1/2` into `0.5`. A lazy head canonicalizes and checks its
      // own operands.
      lazy: true,
      canonical: (ops, { engine: ce }) =>
        ce._fn(
          'PowerMod',
          checkTypes(
            ce,
            ops.map((x) => x.canonical),
            POWER_MOD_OPERAND_TYPES
          )
        ),
      // All three operands are evaluated, and nothing else is read of them.
      evaluatesOperands: true,
      evaluate: (ops, { engine: ce, numericApproximation }) => {
        // A base whose operator has an `evaluateMod` hook is reduced through
        // it, before any operand is evaluated.
        if (!numericApproximation) {
          const hooked = powerModHookAnswer(ops, ce);
          if (hooked !== undefined) return hooked;
        }
        const evaluated = ops.map((x) => x.evaluate());
        const [aOp, bOp, mOp] = evaluated;
        const threaded = threadPowerMod(ce, 'PowerMod', evaluated);
        if (threaded !== undefined) return threaded;
        // The result is a float when an evaluated operand is a float. The
        // held operands are not used for that test: a symbol whose value is
        // `2.0` is a float only once it is evaluated.
        const result = (x: bigint | number) =>
          floatNumbersIfFloatOperand(evaluated, ce.number(x));
        if (bOp.isInteger !== true) {
          // The signature admits a rational exponent; `toBigint` would round it.
          const exponent = asRational(bOp);
          const m = mOp.isInteger === true ? toBigint(mOp) : null;
          const a = m === null ? null : baseResidue(aOp, m);
          if (exponent === undefined || a === null || m === null)
            return undefined;
          const root = leastPowerModRoot(
            a,
            BigInt(exponent[0]),
            BigInt(exponent[1]),
            m,
            ce._deadlineFrame
          );
          return root === undefined ? undefined : result(root);
        }
        // `toBigint` rounds a non-integer, so integrality is checked first.
        if (mOp.isInteger !== true) return undefined;
        const b = toBigint(bOp);
        const m = toBigint(mOp);
        if (b === null || m === null) return undefined;
        if (m <= 0n) return undefined; // modulus must be positive
        const a = baseResidue(aOp, m);
        if (a === null) return undefined;
        if (m === 1n) return result(0);
        if (b >= 0n) return result(modPow(a, b, m));
        // Negative exponent: invert `a` modulo `m`, then raise to `-b`.
        const base = ((a % m) + m) % m;
        const [g, s] = extGcd(base, m);
        if (g !== 1n) return undefined; // inverse does not exist
        const inv = ((s % m) + m) % m;
        return result(modPow(inv, -b, m));
      },
    },

    PowerModList: {
      description:
        'Return the sorted list of every `x` in [0, m) with `x^r ≡ a^s (mod m)`, for the exponent `s/r`. An integer exponent gives the single value `a^s mod m`, a negative one using the modular inverse of `a`. A rational base is read as `p` times the inverse of `q`. A list operand threads: `PowerModList([2, 3], 2, 7)` is `[[4], [2]]`. The list is empty when `a^s` is not an `r`-th power mod `m`. Undefined for a modulus `m < 1`, when the inverse of `a` does not exist, or when `m` cannot be factored or there are too many roots to list.',
      signature: POWER_MOD_SIGNATURE_LIST,
      parameters: {
        base: {
          description:
            'The base `a`; a rational `p/q` is `p` times the modular inverse of `q`.',
          sample: '3',
        },
        exponent: {
          description:
            'The exponent `s/r`: the result lists the `x` with `x^r` congruent to `a^s`; an integer exponent gives one value.',
          sample: '1/2',
        },
        modulus: {
          description: 'The modulus `m`, at least 1; the roots are in [0, m).',
          sample: '11',
        },
      },
      type: ([a, s, m], context) =>
        BoxedType.forResult(
          powerModHasList(a, s, m) ? 'list<list<integer>>' : 'list<integer>',
          context.engine._typeResolver
        ),
      examples: [
        'PowerModList(3, 1/2, 11)  // [5, 6]',
        'PowerModList(1, 1/3, 7)  // [1, 2, 4]',
      ],
      // Lazy for the same reason as `PowerMod`: `.N()` keeps `s/r` exact.
      lazy: true,
      canonical: (ops, { engine: ce }) =>
        ce._fn(
          'PowerModList',
          checkTypes(
            ce,
            ops.map((x) => x.canonical),
            POWER_MOD_OPERAND_TYPES
          )
        ),
      // All three operands are evaluated, and nothing else is read of them.
      evaluatesOperands: true,
      evaluate: (ops, { engine: ce }) => {
        const evaluated = ops.map((x) => x.evaluate());
        const [aOp, sOp, mOp] = evaluated;
        const threaded = threadPowerMod(ce, 'PowerModList', evaluated);
        if (threaded !== undefined) return threaded;
        const exponent = asRational(sOp);
        const m = mOp.isInteger === true ? toBigint(mOp) : null;
        const a = m === null || m < 1n ? null : baseResidue(aOp, m);
        if (exponent === undefined || a === null || m === null)
          return undefined;
        const roots = powerModList(
          a,
          BigInt(exponent[0]),
          BigInt(exponent[1]),
          m,
          ce._deadlineFrame
        );
        if (roots === undefined) return undefined;
        // A float among the evaluated operands makes every root a float
        // (see `PowerMod`).
        return floatNumbersIfFloatOperand(
          evaluated,
          ce.function(
            'List',
            roots.map((x) => ce.number(x))
          )
        );
      },
    },

    ModularInverse: {
      description:
        'Return the modular multiplicative inverse of `a` modulo `m`: the integer `x` with `a·x ≡ 1 (mod m)`. The sign of `x` follows the sign of `m` (the same floored-division convention as `Mod`). Undefined when `a` and `m` are not coprime.',
      signature:
        '(a: broadcastable<integer>, modulus: broadcastable<integer>) -> integer',
      parameters: {
        a: {
          description:
            'The integer to invert; it must be coprime to the modulus.',
          sample: '3',
        },
        modulus: {
          description:
            'The modulus `m`, not 0; a negative modulus gives a result in (m, 0].',
          sample: '7',
        },
      },
      examples: ['ModularInverse(3, 7)  // 5', 'ModularInverse(3, -7)  // -2'],
      evaluate: floatResultIfFloatOperand(([aOp, mOp], { engine: ce }) => {
        const a = toBigint(aOp);
        const m = toBigint(mOp);
        if (a === null || m === null || m === 0n) return undefined; // modulus must be nonzero
        if (m === 1n || m === -1n) return ce.number(0); // everything ≡ 0 (mod ±1)
        const inv = modularInverse(a, m);
        if (inv === null) return undefined; // inverse does not exist
        return ce.number(inv);
      }),
    },

    ExtendedGCD: {
      description:
        'Return the extended GCD of integers `a₁, …, aₙ` as a tuple `(g, [x₁, …, xₙ])`: `g = gcd(a₁, …, aₙ)` is non-negative and the list holds the Bézout coefficients, with `Σ aᵢ·xᵢ = g`. For one integer the result is `(|a|, [sign a])`, and `(0, [0])` for zero.',
      signature: '(broadcastable<integer>, broadcastable<integer>*) -> tuple',
      parameters: [
        {
          description:
            'The first integer; its Bézout coefficient is the first entry of the coefficient list.',
          sample: '12',
        },
        {
          description:
            'A further integer; its Bézout coefficient follows those of the integers before it in the coefficient list.',
          sample: '18',
        },
      ],
      // `(g, [x₁, …, xₙ])`: one coefficient for each operand.
      type: (ops, context) =>
        BoxedType.forResult(
          `tuple<integer, list<integer^${ops.length}>>` as Type,
          context.engine._typeResolver
        ),
      examples: [
        'ExtendedGCD(12, 18)  // (6, [-1, 1])',
        'ExtendedGCD(12, 18, 27)  // (3, [4, -4, 1])',
        'ExtendedGCD(-12)  // (12, [-1])',
      ],
      // Complete precondition (the evaluate guard on every ground operand):
      // integers always yield the Bézout tuple.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        for (const op of expr.ops) {
          const ground = canEnumerateOperand(op, (g) => toBigint(g) !== null);
          if (ground !== true) return ground;
        }
        return true;
      },
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = ops.map((op) => toBigint(op));
        if (values.some((v) => v === null)) return undefined;
        // Fold pairwise: after each step the gcd so far carries the
        // coefficients of every earlier operand along.
        let g = values[0]!;
        let coefficients = [1n];
        for (const v of values.slice(1)) {
          const [ng, p, q] = extGcd(g, v!);
          coefficients = [...coefficients.map((c) => c * p), q];
          g = ng;
        }
        if (g < 0n) {
          g = -g;
          coefficients = coefficients.map((c) => -c);
        }
        // All zeros has no Bézout identity to carry: every coefficient is 0.
        if (g === 0n) coefficients = coefficients.map(() => 0n);
        return ce._fn('Tuple', [
          ce.number(g),
          ce._fn(
            'List',
            coefficients.map((c) => ce.number(c))
          ),
        ]);
      }),
    },

    IntegerSqrt: {
      description:
        'Return the integer square root of `n`, i.e. the largest integer `m` such that `m² ≤ n`. Undefined for negative `n`.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['IntegerSqrt(17)  // 4'],
      parameters: [
        {
          description:
            'The integer whose square root is rounded down; a negative one stays unevaluated.',
          sample: '17',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null || k < 0n) return undefined;
        return ce.number(bigintSqrt(k));
      }),
    },

    ChineseRemainder: {
      description:
        'Solve a system of simultaneous congruences: return the smallest non-negative integer `x` such that `x ≡ residues[i] (mod moduli[i])` for every `i`. With a third argument `lower`, return the smallest solution `x ≥ lower`. Undefined if the system is inconsistent or the two lists differ in length.',
      signature:
        '(residues: collection<integer>, moduli: collection<integer>, lower: integer?) -> integer',
      parameters: {
        residues: {
          description: 'The integer residues, one for each modulus.',
          sample: '[2, 3, 2]',
        },
        moduli: {
          description:
            'The integer moduli, as many as residues; they need not be coprime, and an inconsistent system stays unevaluated.',
          sample: '[3, 5, 7]',
        },
        lower: {
          description:
            'The least value of the solution; without it the solution is the smallest non-negative one.',
          sample: '100',
        },
      },
      examples: [
        'ChineseRemainder([2, 3, 2], [3, 5, 7])  // 23',
        'ChineseRemainder([2, 3, 2], [3, 5, 7], 100)  // 128',
      ],
      evaluate: ([residuesOp, moduliOp, offsetOp], { engine: ce }) => {
        const residueOps = finiteElements(residuesOp);
        const moduliOps = finiteElements(moduliOp);
        if (residueOps === undefined || moduliOps === undefined)
          return undefined;
        // `toBigint` ROUNDS a non-integer (2.5 → 3), so a non-integer
        // element declines instead of solving for the rounded value.
        const exact = (t: Expression) =>
          t.isInteger === true ? toBigint(t) : null;
        const residues = residueOps.map(exact);
        const moduli = moduliOps.map(exact);
        if (residues.length === 0 || residues.length !== moduli.length)
          return undefined;
        if (residues.includes(null) || moduli.includes(null)) return undefined;
        const x = chineseRemainder(residues as bigint[], moduli as bigint[]);
        if (x === null) return undefined;
        let result = x;
        if (offsetOp !== undefined) {
          // The solutions are `x + k·lcm(moduli)`: the smallest one that
          // is at least `d`.
          const d = offsetOp.isInteger === true ? toBigint(offsetOp) : null;
          if (d === null) return undefined;
          const period = (moduli as bigint[]).reduce(lcm, 1n);
          const gap = d - x;
          const steps =
            gap >= 0n ? (gap + period - 1n) / period : -(-gap / period);
          result = x + steps * period;
        }
        // A float element (`2.0`) makes the result a float.
        return floatIfFloatOperand(
          [...residueOps, ...moduliOps],
          ce.number(result)
        );
      },
    },

    CarmichaelLambda: {
      description:
        'Return the Carmichael function λ(n) (the reduced totient): the smallest positive integer `m` such that `a^m ≡ 1 (mod n)` for every `a` coprime to `n`. Defined for `n ≥ 1`.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['CarmichaelLambda(15)  // 4'],
      parameters: [
        {
          description:
            'The modulus, at least 1; a smaller one stays unevaluated.',
          sample: '15',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null || k < 1n) return undefined;
        return ce.number(carmichaelLambda(k, ce._deadlineFrame));
      }),
    },

    LucasL: {
      description:
        'Return the nth Lucas number: `LucasL(0)` is 2, `LucasL(1)` is 1, and `LucasL(n) = LucasL(n-1) + LucasL(n-2)`. Negative indices follow `LucasL(-n) = (-1)^n · LucasL(n)`.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['LucasL(10)  // 123'],
      parameters: [
        {
          description: 'The index of the Lucas number, which may be negative.',
          sample: '10',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const neg = k < 0n;
        const kk = neg ? -k : k;
        // L(n) has ~n·log10(φ) digits, like F(n): for huge n the loop below
        // would grind out an unusable number — stay symbolic instead
        // (mirrors `Fibonacci` in `library/combinatorics.ts`; a step counter
        // cannot bound this loop, since the bigint operands themselves grow
        // with every iteration).
        if (Number(kk) * LOG10_GOLDEN_RATIO > MAX_EXACT_RESULT_DIGITS)
          return undefined;
        let a = 2n;
        let b = 1n;
        let steps = 0;
        for (let i = 0n; i < kk; i++) {
          if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
          [a, b] = [b, a + b];
        }
        return ce.number(neg && kk % 2n === 1n ? -a : a);
      }),
    },

    Lucas: {
      description:
        '`Lucas` is an alias for `LucasL`, which is the preferred name. Returns the nth Lucas number.',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description: 'The index of the Lucas number, which may be negative.',
          sample: '10',
        },
      ],
      examples: ['Lucas(10)  // 123'],
      // `ce.function()` validates the operands against the `LucasL`
      // signature, so the alias fails where `LucasL` fails. `_fn()` skipped
      // that check and accepted a string operand.
      canonical: (ops, { engine: ce }) => ce.function('LucasL', ops),
    },

    CatalanNumber: {
      description:
        'Return the nth Catalan number `C(n) = (2n)! / ((n+1)! · n!)`: 1, 1, 2, 5, 14, 42, … Defined for `n ≥ 0`. A positive rational `n` is taken through the Gamma function, `C(n) = Γ(2n+1) / (Γ(n+1) Γ(n+2))`: `CatalanNumber(1/2)` is `8/(3π)`.',
      signature: '(broadcastable<real>) -> number',
      parameters: [
        {
          description:
            'The index, an integer at least 0 or a positive rational; a negative value stays unevaluated.',
          sample: '5',
        },
      ],
      type: ([n], context) =>
        BoxedType.forResult(
          n !== undefined && isSubtype(broadcastOperandType(n), 'integer')
            ? 'integer'
            : 'number',
          context.engine._typeResolver
        ),
      examples: ['CatalanNumber(5)  // 42', 'CatalanNumber(1/2)  // 8/(3π)'],
      evaluate: floatResultIfFloatOperand(
        ([n], { engine: ce, numericApproximation }) => {
          // A positive non-integer: the Gamma ratio has no pole there. The
          // negative ones stay unevaluated (a pole at every negative
          // half-integer).
          if (n.isInteger === false && n.isPositive === true) {
            const exact = bigRationalOf(n);
            if (exact !== undefined && !numericApproximation)
              return halfIntegerCatalan(exact, ce);
            // An exact operand that is not a half-integer has no closed form,
            // so only a float, or `.N()`, goes through Gamma.
            if (!isNumber(n) || (n.isExact && !numericApproximation))
              return undefined;
            const gamma = (x: Expression) => ce.function('Gamma', [x]);
            return ce
              .function('Divide', [
                gamma(n.mul(2).add(1)),
                ce.function('Multiply', [gamma(n.add(1)), gamma(n.add(2))]),
              ])
              .N();
          }
          // `toBigint` rounds, so a negative non-integer (`-0.4`) is not read
          // as `C(0)`.
          if (n.isInteger !== true) return undefined;
          const k = toBigint(n);
          if (k === null || k < 0n) return undefined;
          // C(n) ~ 4^n / n^{3/2}, so the result has ~n·log10(4) digits: for
          // huge n the loop below would grind out an unusable number — stay
          // symbolic instead (the `Fibonacci`/`LucasL` digit-cap convention; a
          // step counter cannot bound a loop whose bigint operands grow with
          // every iteration).
          if (Number(k) * LOG10_4 > MAX_EXACT_RESULT_DIGITS) return undefined;
          let c = 1n;
          let steps = 0;
          for (let i = 0n; i < k; i++) {
            if ((++steps & 0xfff) === 0) checkDeadline(ce._deadlineFrame);
            c = (c * 2n * (2n * i + 1n)) / (i + 2n);
          }
          return ce.number(c);
        }
      ),
    },

    IsPerfectPower: {
      description:
        'Return `"True"` if `n` is a perfect power `a^b` for integers `a` and `b ≥ 2` (a negative `n` requires an odd exponent). The smallest perfect power is 4.',
      signature: '(broadcastable<integer>) -> boolean',
      examples: ['IsPerfectPower(64)  // "True"'],
      parameters: [
        {
          description:
            'The integer to test; 0 and ±1 are not perfect powers, and a negative one is a perfect power when it is an odd power.',
          sample: '64',
        },
      ],
      evaluate: ([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        const m = k < 0n ? -k : k;
        if (m < 4n) return ce.False;
        return ce.symbol(
          isPerfectPowerBigint(m, k < 0n, ce._deadline) ? 'True' : 'False'
        );
      },
    },

    ContinuedFraction: {
      description:
        'Return the continued-fraction expansion of `x` as a list of integer terms `[a0, a1, …]`. An exact rational is expanded fully. An exact quadratic irrational (`Sqrt(2)`) is expanded to its periodic form `[a0, …, [period]]` (`[1, [2]]`), or to the optional `count` terms. Another exact real (`ExponentialE`) is expanded to `count` terms (default 20), each computed at a precision that vouches for it. An inexact value is expanded as its best rational approximation at working precision (see `Rationalize`), truncated to `count` terms (default 20).',
      // The value is a FINITE real: the expansion needs the order of the
      // real line and an infinity has no expansion, so every infinity and
      // every non-real number is off-carrier — an `incompatible-type`
      // error at boxing (no `canonical` handler, no fast path; a non-real
      // operand used to be expanded from its real part). The result is a
      // list, not a number, so a NaN cannot speak the codomain's vocabulary:
      // `NaN` in either slot is a contract violation, `reject` (the derived
      // policy for both slots, declared explicitly). The term count must be
      // a positive integer: `requires` decides it for a literal count (an
      // evaluation error; it used to stay inert) and leaves a symbolic one
      // to the handler. Ruling recorded in
      // `docs/plans/2026-08-30-error-model-implementation.md`, Phase F
      // batch 10.
      signature:
        '(x: broadcastable<real>, count: integer?) -> list<integer | list<integer>>',
      parameters: {
        x: {
          description: 'The finite real number to expand.',
          sample: 'sqrt(2)',
        },
        count: {
          description:
            'The largest number of terms, at least 1; a periodic expansion is then written out term by term.',
          sample: '5',
        },
      },
      nanBehavior: ['reject', 'reject'],
      requires: ([, n]) => {
        // Decided for an INTEGER literal only: a non-integer value is outside
        // the `integer` carrier, and the carrier refuses it — a `false` here
        // would answer the precondition error for a value a symbol holds,
        // because the precondition gate runs before the dispatch conformance
        // re-test.
        if (n === undefined || !isNumber(n) || n.isInteger !== true)
          return undefined;
        return n.re >= 1;
      },
      examples: [
        'ContinuedFraction(43/19)  // [2, 3, 1, 4]',
        'ContinuedFraction(Sqrt(2))  // [1, [2]]',
      ],
      // Decline-only: the provable declines are a definitively unavailable
      // `x`, and a term count that `Number(toBigint(nOp) ?? 0n)` puts below 1
      // (a valueless symbol included). Success on a ground `x` further
      // depends on the branch taken (exact Euclidean expansion vs. the
      // rational approximation of a float, which declines on a non-finite
      // value), so this never answers `true`.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const x = groundEnumerationOperand(expr.ops[0]);
        if (x === null) return false;
        if (expr.ops[1] !== undefined) {
          const n = groundEnumerationOperand(expr.ops[1]);
          if (n !== undefined) {
            const k = n === null ? null : toBigint(n);
            if (k === null || k < 1n) return false;
          }
        }
        return undefined;
      },
      evaluate: floatResultIfFloatOperand(([operand, nOp], options) => {
        const { engine: ce, expression } = options;
        if (operand === undefined) return undefined;
        const maxTerms =
          nOp === undefined ? undefined : Number(toBigint(nOp) ?? 0n);
        if (maxTerms !== undefined && maxTerms < 1) return undefined;

        // An exact operand is expanded as written: `.N()` has made it a
        // float by here, and a float has no terms past its precision.
        let xOp = operand;
        if (options.numericApproximation && isFunction(expression)) {
          const written = expression.ops[0]?.evaluate();
          if (written !== undefined && !hasFloatOperand([written]))
            xOp = written;
        }
        const irrational = irrationalExpansion(ce, xOp, maxTerms);
        if (irrational !== null) return irrational;

        // The expansion is the exact Euclidean expansion of a rational
        // `a / b`: the operand itself when it is exact, and its best
        // rational approximation at working precision (`rationalize`: the
        // last continued-fraction convergent the float can resolve) when
        // it is not. Expanding the double directly, term by term, mixes
        // rounding noise into the tail: `7/3` arriving as
        // `2.3333333333333335` under `.N()` came out as `[2, 2, 1]` where
        // `evaluate()` answers `[2, 3]`, and `π` to machine precision had
        // seven meaningless terms after the thirteenth. The approximant is
        // a true convergent of the value (Legendre's criterion: its
        // denominator is below `1/√(2δ)` for the float's half-ulp `δ`), so
        // every term is a term of the value's own expansion, written in
        // canonical form — a final `…, a, 1` is spelled `…, a + 1`.
        let a: bigint | null;
        let b: bigint | null;
        let cap = maxTerms;
        if (xOp.isRational) {
          a = toBigint(xOp.numerator);
          b = toBigint(xOp.denominator);
        } else {
          const val = xOp.re;
          if (!Number.isFinite(val)) return undefined;
          const approximant = rationalize(val);
          if (typeof approximant === 'number') {
            a = BigInt(approximant);
            b = 1n;
          } else {
            a = BigInt(approximant[0]);
            b = BigInt(approximant[1]);
          }
          cap ??= 20;
        }
        if (a === null || b === null || b === 0n) return undefined;
        if (b < 0n) {
          a = -a;
          b = -b;
        }
        const terms: bigint[] = [];
        while (b !== 0n) {
          // Floor division (bigint `/` truncates toward zero).
          let q: bigint = a / b;
          if (a % b !== 0n && a < 0n !== b < 0n) q -= 1n;
          terms.push(q);
          [a, b] = [b, a - q * b];
          if (cap !== undefined && terms.length >= cap) break;
        }
        return ce.function(
          'List',
          terms.map((t) => ce.number(t))
        );
      }),
    },

    FromContinuedFraction: {
      description:
        'Reconstruct the value of a continued fraction given its list of integer terms `[a0, a1, …]`. A last element that is a list is the repeating period, `[1, [2]]`: the quadratic irrational `Sqrt(2)`.',
      signature: '(collection<any>) -> number',
      parameters: [
        {
          description:
            'The integer terms, from the integer part on; a last element that is a list is the period, and an empty list stays unevaluated.',
          sample: '[1, [2]]',
        },
      ],
      examples: [
        'FromContinuedFraction([2, 3, 1, 4])  // 43/19',
        'FromContinuedFraction([1, [2]])  // Sqrt(2)',
      ],
      evaluate: ([listOp], { engine: ce, numericApproximation }) => {
        // `toBigint` ROUNDS a non-integer (2.5 → 3), so gate each term on
        // exact integrality: a non-integer term declines instead of silently
        // reconstructing from the rounded value.
        const termOps = finiteElements(listOp);
        if (termOps === undefined) return undefined;
        const periodic = fromPeriodicTerms(ce, termOps, numericApproximation);
        if (periodic !== null) return periodic;
        const terms = termOps.map((t) =>
          t.isInteger === true ? toBigint(t) : null
        );
        if (terms.length === 0 || terms.includes(null)) return undefined;
        let p = 1n;
        let q = 0n;
        for (let i = terms.length - 1; i >= 0; i--)
          [p, q] = [terms[i]! * p + q, p];
        if (q === 0n) return undefined;
        // An exact rational under `evaluate`, a float under `.N()` or when
        // a term is a float (`2.0`).
        const r = ce.number([p, q]);
        return floatIfFloatOperand(termOps, numericApproximation ? r.N() : r);
      },
    },

    BitAnd: bitwiseFold(
      'BitAnd',
      (a, b) => a & b,
      'Return the bitwise AND of two or more integers: a bit of the result is 1 when that bit is 1 in every integer. A negative integer is read in two’s complement.',
      'BitAnd(12, 10)  // 8'
    ),

    BitOr: bitwiseFold(
      'BitOr',
      (a, b) => a | b,
      'Return the bitwise OR of two or more integers: a bit of the result is 1 when that bit is 1 in at least one integer. A negative integer is read in two’s complement.',
      'BitOr(12, 10)  // 14'
    ),

    BitXor: bitwiseFold(
      'BitXor',
      (a, b) => a ^ b,
      'Return the bitwise exclusive OR of two or more integers: a bit of the result is 1 when that bit is 1 in an odd number of the integers. A negative integer is read in two’s complement.',
      'BitXor(12, 10)  // 6'
    ),

    BitNot: {
      description:
        'Return the bitwise NOT of an integer `n`: each bit of its two’s complement is inverted, which gives `-n - 1`.',
      keywords: ['bitwise', 'binary', 'complement'],
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description: 'The integer whose bits are inverted.',
          sample: '12',
        },
      ],
      examples: ['BitNot(12)  // -13'],
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = integerOperands(ops);
        if (values === undefined) return undefined;
        return ce.number(~values[0]);
      }),
    },

    BitShiftLeft: {
      description:
        'Return the integer `n` shifted `k` bits to the left: `n · 2^k`. A negative `k` shifts to the right, as `BitShiftRight(n, -k)`.',
      keywords: ['bitwise', 'binary', 'shift'],
      signature:
        '(n: broadcastable<integer>, k: broadcastable<integer>) -> integer',
      parameters: {
        n: { description: 'The integer to shift.', sample: '3' },
        k: {
          description:
            'The number of bits; a negative number shifts to the right.',
          sample: '4',
        },
      },
      examples: ['BitShiftLeft(3, 4)  // 48'],
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = integerOperands(ops);
        if (values === undefined) return undefined;
        const result = shiftBits(values[0], values[1]);
        return result === undefined ? undefined : ce.number(result);
      }),
    },

    BitShiftRight: {
      description:
        'Return the integer `n` shifted `k` bits to the right: `n / 2^k` rounded toward negative infinity, so that a negative `n` stays negative (`BitShiftRight(-5, 1)` is -3). A negative `k` shifts to the left, as `BitShiftLeft(n, -k)`.',
      keywords: ['bitwise', 'binary', 'shift'],
      signature:
        '(n: broadcastable<integer>, k: broadcastable<integer>) -> integer',
      parameters: {
        n: { description: 'The integer to shift.', sample: '48' },
        k: {
          description:
            'The number of bits; a negative number shifts to the left.',
          sample: '4',
        },
      },
      examples: ['BitShiftRight(48, 4)  // 3', 'BitShiftRight(-5, 1)  // -3'],
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = integerOperands(ops);
        if (values === undefined) return undefined;
        const result = shiftBits(values[0], -values[1]);
        return result === undefined ? undefined : ce.number(result);
      }),
    },

    BitGet: {
      description:
        'Return the bit `k` of the integer `n`, 0 or 1: the coefficient of `2^k` in the binary form of `n`. The index `k` starts at 0, the least significant bit, because it is the exponent of the power of two; an index of a list starts at 1. A negative `n` is read in two’s complement, with infinitely many leading 1 bits. A negative `k` is an error.',
      keywords: ['bitwise', 'binary', 'bit', 'digit'],
      signature:
        '(n: broadcastable<integer>, k: broadcastable<integer>) -> integer<0..1>',
      parameters: {
        n: {
          description:
            'The integer whose bit is read; a negative one is read in two’s complement.',
          sample: '10',
        },
        k: {
          description:
            'The index of the bit: 0 for the least significant bit. It must not be negative.',
          sample: '1',
        },
      },
      examples: [
        'BitGet(10, 1)  // 1',
        'BitGet(10, 0)  // 0',
        'BitGet(-1, 100)  // 1',
      ],
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = integerOperands(ops);
        if (values === undefined) return undefined;
        const [n, k] = values;
        if (k < 0n)
          return ce.error('expected-non-negative-integer', ops[1].toString());
        return ce.number((n >> k) & 1n);
      }),
    },

    BitLength: {
      description:
        'Return the number of bits of the integer `n`: the smallest `b ≥ 0` with `n < 2^b`, so 0 for 0. A negative `n` gives `BitLength(BitNot(n))`, the number of bits of its two’s complement without the sign bit: `BitLength(-8)` is 3.',
      keywords: ['bitwise', 'binary', 'bit', 'length', 'digit'],
      signature: '(broadcastable<integer>) -> integer<0..>',
      parameters: [
        {
          description:
            'The integer whose bits are counted; a negative one is read in two’s complement.',
          sample: '255',
        },
      ],
      examples: [
        'BitLength(255)  // 8',
        'BitLength(256)  // 9',
        'BitLength(0)  // 0',
        'BitLength(-8)  // 3',
      ],
      evaluate: floatResultIfFloatOperand((ops, { engine: ce }) => {
        const values = integerOperands(ops);
        if (values === undefined) return undefined;
        const n = values[0];
        return ce.number(bitLength(n < 0n ? ~n : n));
      }),
    },

    BitRotateLeft: bitRotation(
      1n,
      'Return the `width` bits of the integer `n` rotated `k` places to the left: a bit that leaves the word on the left enters it on the right. `n` is read modulo `2^width`, so a negative `n` is read in two’s complement, and the result is in `0..2^width - 1`. `k` is read modulo `width`; a negative `k` rotates to the right, as `BitRotateRight(n, -k, width)`. A `width` that is not positive is an error.',
      ['BitRotateLeft(1, 1, 8)  // 2', 'BitRotateLeft(128, 1, 8)  // 1']
    ),

    BitRotateRight: bitRotation(
      -1n,
      'Return the `width` bits of the integer `n` rotated `k` places to the right: a bit that leaves the word on the right enters it on the left. `n` is read modulo `2^width`, so a negative `n` is read in two’s complement, and the result is in `0..2^width - 1`. `k` is read modulo `width`; a negative `k` rotates to the left, as `BitRotateLeft(n, -k, width)`. A `width` that is not positive is an error.',
      ['BitRotateRight(1, 1, 8)  // 128', 'BitRotateRight(-1, 3, 8)  // 255']
    ),

    IntegerDigits: {
      description:
        'Return the digits of `n` in the given `base` (default 10), most-significant first. The sign of `n` is ignored. With a third argument `length`, the result is zero-padded on the left (or truncated to its least-significant digits) to that length.',
      signature:
        '(n: broadcastable<integer>, base: integer?, length: integer?) -> list<integer>',
      parameters: {
        n: {
          description:
            'The integer whose digits are listed; its sign is ignored.',
          sample: '255',
        },
        base: {
          description: 'The base, at least 2; 10 by default.',
          sample: '16',
        },
        length: {
          description:
            'The length of the result, at least 0: zeros pad it on the left, or its most-significant digits are dropped.',
          sample: '8',
        },
      },
      examples: ['IntegerDigits(255, 16)  // [15, 15]'],
      // Complete precondition, mirroring every decline in the evaluate
      // handler: integer `n`, integer base >= 2 (default 10), digit-count cap,
      // and a non-negative integer pad length when given.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const n = groundEnumerationOperand(expr.ops[0]);
        if (n === undefined) return undefined;
        const k = n === null ? null : toBigint(n);
        if (k === null) return false;

        let base = 10n;
        if (expr.ops[1] !== undefined) {
          const b = groundEnumerationOperand(expr.ops[1]);
          if (b === undefined) return undefined;
          const bb = b === null ? null : toBigint(b);
          if (bb === null || bb < 2n) return false;
          base = bb;
        }

        const m = k < 0n ? -k : k;
        if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
          return false;

        if (expr.ops[2] !== undefined) {
          const l = groundEnumerationOperand(expr.ops[2]);
          if (l === undefined) return undefined;
          const len = l === null ? null : toBigint(l);
          if (len === null || len < 0n || len > MAX_DIGIT_ITERATION_DIGITS)
            return false;
        }
        return true;
      },
      evaluate: floatResultIfFloatOperand(
        ([nOp, baseOp, lenOp], { engine: ce }) => {
          const k = toBigint(nOp);
          if (k === null) return undefined;
          const base = baseOp === undefined ? 10n : toBigint(baseOp);
          if (base === null || base < 2n) return undefined;

          const m = k < 0n ? -k : k;
          // Pre-check: stay symbolic rather than materialize a pathologically
          // large digit list (see MAX_DIGIT_ITERATION_DIGITS).
          if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
            return undefined;
          let digits = bigintDigitsLSB(m, base, ce._deadline).reverse();

          if (lenOp !== undefined) {
            const len = toBigint(lenOp);
            if (len === null || len < 0n || len > MAX_DIGIT_ITERATION_DIGITS)
              return undefined;
            const L = Number(len);
            if (digits.length > L) digits.splice(0, digits.length - L);
            // A spread into `unshift()` passes each zero as an argument and
            // overflows the stack past about 100,000 of them.
            else
              digits = [
                ...Array<bigint>(L - digits.length).fill(0n),
                ...digits,
              ];
          }
          return ce.function(
            'List',
            digits.map((d) => ce.number(d))
          );
        }
      ),
    },

    DigitCount: {
      description:
        'Count digits of `n` in the given `base` (default 10); the sign of `n` is ignored. With a third argument `digit`, return how many times that digit occurs. Otherwise return a list `[count of 1, count of 2, …, count of base-1, count of 0]`. With a fourth argument `length`, the digits are first zero-padded on the left (or cut to their last `length`), so `DigitCount(5, 2, 0, 8)` is 6.',
      signature:
        '(n: broadcastable<integer>, base: integer?, digit: broadcastable<integer>?, length: integer?) -> integer | list<integer>',
      parameters: {
        n: {
          description:
            'The integer whose digits are counted; its sign is ignored.',
          sample: '122',
        },
        base: {
          description: 'The base, at least 2; 10 by default.',
          sample: '10',
        },
        digit: {
          description:
            'The digit to count, from 0 to `base - 1`; without it the result lists the count of every digit.',
          sample: '2',
        },
        length: {
          description:
            'The number of digits counted, at least 0: zeros pad the digits on the left, or their most-significant ones are dropped.',
          sample: '8',
        },
      },
      // One count, or the list of the counts of every digit.
      type: ([, , digit], context) =>
        BoxedType.forResult(
          digit !== undefined ? 'integer' : 'list<integer>',
          context.engine._typeResolver
        ),
      examples: [
        'DigitCount(122, 10, 2)  // 2',
        'DigitCount(5, 2, 0, 8)  // 6',
      ],
      evaluate: floatResultIfFloatOperand(
        ([nOp, baseOp, digitOp, lengthOp], { engine: ce }) => {
          const k = toBigint(nOp);
          if (k === null) return undefined;
          const base = baseOp === undefined ? 10n : toBigint(baseOp);
          if (base === null || base < 2n) return undefined;

          const m = k < 0n ? -k : k;
          // Pre-check: stay symbolic rather than iterate a pathologically
          // large number of digits (see MAX_DIGIT_ITERATION_DIGITS).
          if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
            return undefined;
          const counts = new Map<bigint, number>();
          let digitsLSB = bigintDigitsLSB(m, base, ce._deadline);
          if (lengthOp !== undefined) {
            const length = toBigint(lengthOp);
            if (
              length === null ||
              length < 0n ||
              length > MAX_DIGIT_ITERATION_DIGITS
            )
              return undefined;
            const L = Number(length);
            digitsLSB =
              digitsLSB.length >= L
                ? digitsLSB.slice(0, L)
                : [
                    ...digitsLSB,
                    ...Array<bigint>(L - digitsLSB.length).fill(0n),
                  ];
          }
          for (const d of digitsLSB) counts.set(d, (counts.get(d) ?? 0) + 1);

          if (digitOp !== undefined) {
            const d = toBigint(digitOp);
            if (d === null || d < 0n || d >= base) return undefined;
            return ce.number(counts.get(d) ?? 0);
          }
          // List form: counts of 1..base-1, then the count of 0 last.
          const list: ReturnType<typeof ce.number>[] = [];
          for (let d = 1n; d < base; d++)
            list.push(ce.number(counts.get(d) ?? 0));
          list.push(ce.number(counts.get(0n) ?? 0));
          return ce.function('List', list);
        }
      ),
    },

    RandomPrime: {
      description:
        'Return a random prime. `RandomPrime(n)` draws a prime in [2, n]; `RandomPrime(m, n)` draws a prime in [m, n]. Undefined if the range contains no prime.',
      // Draws from the ambient seeded stream: the `random` label.
      signature: '(integer, integer?) random -> integer',
      // By position: the meaning of the first argument depends on the count.
      parameters: [
        {
          description:
            'Alone, the upper bound `n` of the range; with a second argument, its lower bound `m` (a lower bound below 2 is read as 2).',
          sample: '100',
        },
        { description: 'The upper bound `n` of the range.', sample: '200' },
      ],
      examples: ['RandomPrime(100)  // e.g. 47'],
      evaluate: floatResultIfFloatOperand(([aOp, bOp], { engine: ce }) => {
        let lo: bigint | null;
        let hi: bigint | null;
        if (bOp === undefined) {
          lo = 2n;
          hi = toBigint(aOp);
        } else {
          lo = toBigint(aOp);
          hi = toBigint(bOp);
        }
        if (lo === null || hi === null) return undefined;
        if (lo < 2n) lo = 2n;
        if (hi < lo) return undefined;

        const range = hi - lo + 1n;
        const attempts = 100 + 20 * hi.toString().length;
        for (let i = 0; i < attempts; i++) {
          const r = lo + randomBigintBelow(range, () => ce._random());
          if (isPrimeBigint(r)) return ce.number(r);
        }
        // Safety net: a deterministic scan guarantees a result when the range
        // does contain a prime (only reached when sampling keeps missing).
        for (let p = lo; p <= hi; p++) {
          checkDeadline(ce._deadlineFrame);
          if (isPrimeBigint(p)) return ce.number(p);
        }
        return undefined;
      }),
    },

    PrimePi: {
      description:
        'Return π(n), the prime-counting function: the number of primes less than or equal to `n`.',
      signature: '(broadcastable<real>) -> integer',
      examples: ['PrimePi(10)  // 4'],
      parameters: [
        {
          description:
            'The upper bound, which need not be an integer; below 2 the count is 0.',
          sample: '10',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const x = n?.re;
        if (x === undefined || !Number.isFinite(x)) return undefined;
        const bound = BigInt(Math.floor(x));
        if (bound < 2n) return ce.number(0);
        let count = 1; // 2 is prime
        let steps = 0;
        for (let k = 3n; k <= bound; k += 2n) {
          if ((++steps & 0x3ff) === 0) {
            checkDeadline(ce._deadlineFrame);
            // Backstop: this loop scales with `bound`, so without a budget it
            // is bounded only by the deadline (see
            // MAX_VALUE_SCALED_ITERATIONS).
            if (steps > MAX_VALUE_SCALED_ITERATIONS)
              throw new CancellationError({
                message: `PrimePi: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
                cause: 'iteration-limit-exceeded',
              });
          }
          if (isPrimeBigint(k)) count++;
        }
        return ce.number(count);
      }),
    },

    BernoulliB: {
      description:
        'Return the nth Bernoulli number Bₙ as an exact rational, using the convention B₁ = -1/2. Odd `n > 1` give 0.',
      signature: '(broadcastable<integer>) -> rational',
      parameters: [
        {
          description:
            'The index, at least 0; a negative one stays unevaluated.',
          sample: '2',
        },
      ],
      examples: ['BernoulliB(2)  // 1/6'],
      evaluate: floatResultIfFloatOperand(
        ([n], { engine: ce, numericApproximation }) => {
          const k = toBigint(n);
          if (k === null || k < 0n) return undefined;
          if (k === 0n) return ce.number(1);
          // An exact rational under `evaluate`, a float under `.N()`.
          if (k === 1n)
            return numericApproximation ? ce.number(-0.5) : ce.number([-1, 2]);
          if (k % 2n === 1n) return ce.number(0);
          // The recurrence is O(n²) rational steps on integers of about
          // log₁₀(n!) digits: past the work estimate the value stays
          // symbolic.
          const N = Number(k);
          if (exactRecurrenceTooLarge((N * N) / 2, log10Factorial(N)))
            return undefined;
          const [num, den] = bernoulliNumber(N, ce._deadline);
          const r = ce.number([num, den]);
          return numericApproximation ? r.N() : r;
        }
      ),
    },

    EulerE: {
      description:
        'Return the nth Euler number Eₙ (1, 0, -1, 0, 5, 0, -61, …) for `EulerE(n)`, or the Euler polynomial Eₙ(x) for `EulerE(n, x)`. Odd-index Euler numbers are 0. Eₙ = 2ⁿ·Eₙ(1/2). A negative or non-integer `n` stays symbolic.',
      signature:
        '(n: broadcastable<integer>, x: broadcastable<number>?) -> number',
      parameters: {
        n: {
          description:
            'The index, at least 0; a negative one stays unevaluated.',
          sample: '4',
        },
        x: {
          description:
            'The point at which the Euler polynomial is evaluated, a number or a symbol; without it the result is the Euler number.',
          sample: '1/2',
        },
      },
      // An integer without the polynomial argument.
      type: ([, x], context) =>
        BoxedType.forResult(
          x === undefined ? 'integer' : 'number',
          context.engine._typeResolver
        ),
      examples: ['EulerE(4)  // 5', 'EulerE(2, x)  // x^2 - x'],
      evaluate: floatResultIfFloatOperand(
        ([n, x], { engine: ce, numericApproximation }) => {
          const k = toBigint(n);
          if (k === null || k < 0n) return undefined;
          // A real or complex literal `x` whose parts are rational or float
          // gives a value; an exact literal with a radical (`√2`, `√2·i`)
          // and anything but a number give a polynomial in `x`; an infinite
          // or NaN literal declines.
          let point: GaussianRational | undefined;
          if (x !== undefined && isNumber(x)) {
            if (x.isFinite !== true) return undefined;
            point = literalAsGaussianRational(x);
            if (point === undefined && !x.isExact) return undefined;
          }
          if (x === undefined && k % 2n === 1n) return ce.number(0);
          // O(n²) bigint steps on integers of about log₁₀(n!) digits: past
          // the work estimate the value stays symbolic.
          const N = Number(k);
          if (exactRecurrenceTooLarge((N * N) / 2, log10Factorial(N)))
            return undefined;
          const E = eulerNumbers(N, ce._deadline);
          let result: Expression;
          if (x === undefined) result = ce.number(E[N]);
          else if (point !== undefined) {
            const [re, im] = eulerPolynomialAtGaussian(E, N, point);
            result =
              im[0] === 0n
                ? ce.number(re)
                : ce.number(re).add(ce.number(im).mul(ce.I));
          } else {
            const coeffs = eulerPolynomialCoefficients(E, N, ce._deadline);
            const terms = coeffs.flatMap(([num, den], j) =>
              num === 0n
                ? []
                : [
                    j === 0
                      ? ce.number([num, den])
                      : ce.function('Multiply', [
                          ce.number([num, den]),
                          j === 1
                            ? x!
                            : ce.function('Power', [x!, ce.number(j)]),
                        ]),
                  ]
            );
            return ce.function('Add', terms);
          }
          return numericApproximation ? result.N() : result;
        }
      ),
    },

    FromDigits: {
      description:
        'Reconstruct a number from its digits (most-significant first) in the given `base` (default 10). The inverse of `IntegerDigits`. Digits outside `[0, base)` are combined positionally, and the base may be any number or symbol: `FromDigits([1, 1, 0], -2)` is 2 and `FromDigits([a, b, c], x)` is `a x^2 + b x + c`.',
      signature: '(digits: collection<any>, base: number?) -> number',
      parameters: {
        digits: {
          description:
            'The digits, most-significant first; an empty list gives 0.',
          sample: '[1, 2, 3, 4]',
        },
        base: {
          description: 'The base, 10 by default; any number or symbol.',
          sample: '2',
        },
      },
      type: ([digitsOp, baseOp], context) =>
        BoxedType.forResult(
          fromDigitsIsInteger(digitsOp, baseOp) ? 'integer' : 'number',
          context.engine._typeResolver
        ),
      examples: [
        'FromDigits([1, 2, 3, 4])  // 1234',
        'FromDigits([1, 1, 0], -2)  // 2',
        'FromDigits([a, b, c], x)  // a x^2 + b x + c',
      ],
      evaluate: ([digitsOp, baseOp], { engine: ce, numericApproximation }) => {
        const digitOps = finiteElements(digitsOp);
        if (digitOps === undefined) return undefined;
        const base = baseOp ?? ce.number(10);

        // Integer digits in an integer base: one exact bigint Horner pass.
        const digits = digitOps.map((t) =>
          t.isInteger === true ? toBigint(t) : null
        );
        const radix = base.isInteger === true ? toBigint(base) : null;
        if (radix !== null && !digits.includes(null)) {
          let result = 0n;
          for (const d of digits) result = result * radix + d!;
          // A float digit or base (`2.0`) makes the result a float.
          return floatIfFloatOperand([...digitOps, baseOp], ce.number(result));
        }

        // Any other number or symbol: the sum of d·base^k, left to the
        // arithmetic. Past the cap the call stays unevaluated.
        if (digitOps.length > MAX_FROM_DIGITS_TERMS) return undefined;
        if (!isNumericOperand(base) || !digitOps.every(isNumericOperand))
          return undefined;
        const n = digitOps.length;
        const sum = ce.function(
          'Add',
          digitOps.map((d, i) => {
            const k = n - 1 - i;
            // `Power(base, 0)` and `Power(base, 1)` are left to no rule,
            // so a symbolic base would keep them as written.
            if (k === 0) return d;
            const power =
              k === 1 ? base : ce.function('Power', [base, ce.number(k)]);
            return ce.function('Multiply', [d, power]);
          })
        );
        return numericApproximation ? sum.N() : sum.evaluate();
      },
    },

    DigitSum: {
      description:
        'Return the sum of the digits of `n` in the given `base` (default 10). The sign of `n` is ignored. With a third argument `count`, sum only the first `count` digits (most-significant first), or the last `|count|` when `count` is negative; a `count` past the digit count sums them all.',
      signature:
        '(n: broadcastable<integer>, base: integer?, count: broadcastable<integer>?) -> integer',
      parameters: {
        n: {
          description:
            'The integer whose digits are summed; its sign is ignored.',
          sample: '1234',
        },
        base: {
          description: 'The base, at least 2; 10 by default.',
          sample: '10',
        },
        count: {
          description:
            'The number of digits summed, the first ones, or the last ones when it is negative.',
          sample: '2',
        },
      },
      examples: ['DigitSum(1234)  // 10', 'DigitSum(1234, 10, 2)  // 3'],
      evaluate: floatResultIfFloatOperand(
        ([nOp, baseOp, kOp], { engine: ce }) => {
          const k = toBigint(nOp);
          if (k === null) return undefined;
          const base = baseOp === undefined ? 10n : toBigint(baseOp);
          if (base === null || base < 2n) return undefined;
          const m = k < 0n ? -k : k;
          // Pre-check: stay symbolic rather than iterate a pathologically
          // large number of digits (see MAX_DIGIT_ITERATION_DIGITS). Below
          // the threshold, `bigintDigitSum` is a single O(digits) pass (not
          // the O(digits²) naive mod/divide loop this used to be).
          if (approximateDigitCount(m, base) > MAX_DIGIT_ITERATION_DIGITS)
            return undefined;
          if (kOp !== undefined) {
            const count = toBigint(kOp);
            if (count === null) return undefined;
            const digits = bigintDigitsLSB(m, base, ce._deadline).reverse();
            const taken =
              count >= 0n
                ? digits.slice(
                    0,
                    count > BigInt(digits.length)
                      ? digits.length
                      : Number(count)
                  )
                : digits.slice(
                    -count > BigInt(digits.length)
                      ? 0
                      : digits.length + Number(count)
                  );
            return ce.number(taken.reduce((sum, d) => sum + d, 0n));
          }
          return ce.number(bigintDigitSum(m, base, ce._deadline));
        }
      ),
    },

    DivisorSigma: {
      description:
        'The divisor function σ_k(n) = Σ_{d | n} dᵏ over the positive divisors of `n`. σ₀ counts divisors, σ₁ sums them. A negative `k` sums reciprocal powers, a rational: `DivisorSigma(-1, 12)` is 7/3. The sign of `n` is ignored, as for `Divisors` and `PrimeOmega`; `DivisorSigma(k, 0)` is undefined.',
      signature:
        '(k: broadcastable<integer>, n: broadcastable<integer>) -> rational',
      parameters: {
        k: {
          description:
            'The power of each divisor; 0 counts the divisors, and a negative one sums reciprocal powers.',
          sample: '2',
        },
        n: {
          description:
            'The integer whose positive divisors are summed; its sign is ignored, and 0 stays unevaluated.',
          sample: '6',
        },
      },
      // An integer for `k ≥ 0`, a rational below.
      type: ([k], context) =>
        BoxedType.forResult(
          k !== undefined && nonNegativeSign(operandSgn(k)) === true
            ? 'integer'
            : 'rational',
          context.engine._typeResolver
        ),
      examples: ['DivisorSigma(2, 6)  // 50', 'DivisorSigma(-1, 12)  // 7/3'],
      evaluate: floatResultIfFloatOperand(([kOp, nOp], { engine: ce }) => {
        const k = toBigint(kOp);
        const signed = toBigint(nOp);
        if (k === null || signed === null) return undefined;
        // The positive divisors of `-n` are those of `n`, so the sign is
        // ignored, as `Divisors`, `EulerPhi`, `PrimeOmega` and `MoebiusMu` do
        // (Mathematica's `DivisorSigma[1, -12]` is 28). Zero has no finite
        // divisor sum (issue #449).
        const n = signed < 0n ? -signed : signed;
        if (n === 0n) return undefined;
        if (n === 1n) return ce.number(1);
        // σ_{-j}(n) = σ_j(n) / n^j. The denominator has about j·log10(n)
        // digits, so a large j stays unevaluated rather than grind.
        const j = k < 0n ? -k : k;
        if (
          k < 0n &&
          Number(j) * Math.log10(Number(n)) > MAX_EXACT_RESULT_DIGITS
        )
          return undefined;
        let result = 1n;
        for (const [p, e] of bigPrimeFactors(n, ce._deadlineFrame)) {
          if (j === 0n) result *= BigInt(e + 1);
          else {
            const pj = p ** j;
            result *= (pj ** BigInt(e + 1) - 1n) / (pj - 1n);
          }
        }
        if (k >= 0n) return ce.number(result);
        const [num, den] = reduceRat(result, n ** j);
        return ce.number([num, den]);
      }),
    },

    JacobiSymbol: {
      description:
        'The Jacobi symbol (a/n) for an odd `n > 0`. Returns -1, 0, or 1. Undefined when `n` is even or non-positive.',
      signature:
        '(a: broadcastable<integer>, n: broadcastable<integer>) -> integer',
      parameters: {
        a: {
          description: 'The integer on top of the symbol.',
          sample: '5',
        },
        n: {
          description:
            'The odd positive integer at the bottom of the symbol; another one stays unevaluated.',
          sample: '21',
        },
      },
      examples: ['JacobiSymbol(5, 21)  // 1'],
      evaluate: floatResultIfFloatOperand(([aOp, nOp], { engine: ce }) => {
        const a = toBigint(aOp);
        const n = toBigint(nOp);
        if (a === null || n === null) return undefined;
        if (n <= 0n || n % 2n === 0n) return undefined;
        return ce.number(jacobiSymbol(a, n));
      }),
    },

    LegendreSymbol: {
      description:
        'The Legendre symbol (a/p) for an odd prime `p`. Returns -1, 0, or 1. Undefined when `p` is not an odd prime.',
      signature:
        '(a: broadcastable<integer>, p: broadcastable<integer>) -> integer',
      parameters: {
        a: {
          description:
            'The integer on top of the symbol; 0 when `p` divides it.',
          sample: '3',
        },
        p: {
          description:
            'The odd prime at the bottom of the symbol; another integer stays unevaluated.',
          sample: '7',
        },
      },
      examples: ['LegendreSymbol(3, 7)  // -1'],
      evaluate: floatResultIfFloatOperand(([aOp, pOp], { engine: ce }) => {
        const a = toBigint(aOp);
        const p = toBigint(pOp);
        if (a === null || p === null) return undefined;
        if (p <= 2n || p % 2n === 0n || !isPrimeBigint(p)) return undefined;
        return ce.number(jacobiSymbol(a, p));
      }),
    },

    MultiplicativeOrder: {
      description:
        'The multiplicative order of `a` modulo `n`: the smallest `k > 0` such that `a^k ≡ 1 (mod n)`. Undefined unless `a` and `n` are coprime. With a list of residues, `MultiplicativeOrder(a, n, [r1, r2, …])` is the smallest `k > 0` such that `a^k ≡ r_i (mod n)` for some `i` (a discrete logarithm), and is undefined when no `r_i` is a power of `a`. The sign of `n` is ignored. Undefined for `n = 0`.',
      signature:
        '(a: integer, modulus: integer, residues: list<integer>?) -> integer',
      parameters: {
        a: {
          description: 'The base whose powers are taken.',
          sample: '2',
        },
        modulus: {
          description:
            'The modulus; its sign is ignored, and 0 stays unevaluated.',
          sample: '7',
        },
        residues: {
          description:
            'The target residues: the result is the least `k > 0` with `a^k` congruent to one of them; by default, 1.',
          sample: '[3, 11]',
        },
      },
      examples: [
        'MultiplicativeOrder(2, 7)  // 3',
        'MultiplicativeOrder(5, 7, [3, 11])  // 2',
      ],
      evaluate: floatResultIfFloatOperand(([aOp, nOp, rOp], { engine: ce }) => {
        const a0 = toBigint(aOp);
        const n0 = toBigint(nOp);
        if (a0 === null || n0 === null || n0 === 0n) return undefined;
        // The unit group mod −n is the unit group mod n.
        const n = n0 < 0n ? -n0 : n0;
        if (rOp !== undefined) {
          const residueOps = finiteElements(rOp);
          if (residueOps === undefined || residueOps.length === 0)
            return undefined;
          const targets: bigint[] = [];
          for (const r of residueOps) {
            const t = r.isInteger === true ? toBigint(r) : null;
            if (t === null) return undefined;
            targets.push(t);
          }
          const log = generalizedMultiplicativeOrder(
            a0,
            n,
            targets,
            ce._deadlineFrame
          );
          return log === undefined ? undefined : ce.number(log);
        }
        if (n === 1n) return ce.number(1);
        const a = ((a0 % n) + n) % n;
        if (gcd(a, n) !== 1n) return undefined;
        // The order divides λ(n): strip each prime factor of λ(n) while `a`
        // still raises to 1 without it. λ(n) = 1 (n = 2) has no prime
        // factor — `bigPrimeFactors(1n)` reports `{1: 1}`, and stripping the
        // factor 1 never ends — so it is answered first.
        const lambda = carmichaelLambda(n, ce._deadlineFrame);
        if (lambda === 1n) return ce.number(1);
        let order = lambda;
        for (const [q] of bigPrimeFactors(lambda, ce._deadlineFrame)) {
          while (order % q === 0n && modPow(a, order / q, n) === 1n) {
            checkDeadline(ce._deadlineFrame);
            order /= q;
          }
        }
        return ce.number(order);
      }),
    },

    PrimitiveRoot: {
      description:
        'The smallest primitive root modulo `n` (a generator of the multiplicative group of integers mod `n`), or undefined if none exists (which happens unless `n` is 1, 2, 4, pᵏ, or 2pᵏ for an odd prime p). The sign of `n` is ignored, and `PrimitiveRoot(1)` is 0. Undefined for `n = 0`.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['PrimitiveRoot(7)  // 3'],
      parameters: [
        {
          description:
            'The modulus. Its sign is ignored; it stays unevaluated at 0.',
          sample: '7',
        },
      ],
      evaluate: floatResultIfFloatOperand(([nOp], { engine: ce }) => {
        const n0 = toBigint(nOp);
        if (n0 === null || n0 === 0n) return undefined;
        // The unit group mod −n is the unit group mod n.
        const n = n0 < 0n ? -n0 : n0;
        if (n === 1n) return ce.number(0);
        if (n === 2n) return ce.number(1);
        if (n === 4n) return ce.number(3);
        if (!hasPrimitiveRoot(n, ce._deadlineFrame)) return undefined;
        const phi = eulerPhi(n, ce._deadlineFrame);
        const phiFactors = [...bigPrimeFactors(phi, ce._deadlineFrame).keys()];
        let steps = 0;
        for (let a = 2n; a < n; a++) {
          if ((++steps & 0x3ff) === 0) {
            checkDeadline(ce._deadlineFrame);
            // Backstop: this loop scales with `n` (bounded by the smallest
            // primitive root, small in practice but unbounded worst-case),
            // so without a budget it is bounded only by the deadline (see
            // MAX_VALUE_SCALED_ITERATIONS).
            if (steps > MAX_VALUE_SCALED_ITERATIONS)
              throw new CancellationError({
                message: `PrimitiveRoot: exceeded ${MAX_VALUE_SCALED_ITERATIONS} iterations`,
                cause: 'iteration-limit-exceeded',
              });
          }
          if (gcd(a, n) !== 1n) continue;
          if (phiFactors.every((q) => modPow(a, phi / q, n) !== 1n))
            return ce.number(a);
        }
        return undefined;
      }),
    },

    PrimitiveRootList: {
      description:
        'The sorted list of all primitive roots modulo `n`: the generators of the multiplicative group of integers mod `n`. The list is empty when there is none (unless `n` is 1, 2, 4, pᵏ, or 2pᵏ for an odd prime p), and for `n = 0`. `PrimitiveRootList(1)` is `[0]`, as `PrimitiveRoot(1)` is 0. The sign of `n` is ignored. Undefined when `n` cannot be factored or there are too many roots to list.',
      signature: '(broadcastable<integer>) -> list<integer>',
      parameters: [
        {
          description:
            'The modulus. Its sign is ignored; 0 gives the empty list.',
          sample: '7',
        },
      ],
      examples: [
        'PrimitiveRootList(7)  // [3, 5]',
        'PrimitiveRootList(8)  // []',
      ],
      evaluate: floatResultIfFloatOperand(([nOp], { engine: ce }) => {
        const n = nOp.isInteger === true ? toBigint(nOp) : null;
        if (n === null) return undefined;
        const roots = primitiveRootList(n, ce._deadlineFrame);
        if (roots === undefined) return undefined;
        return ce.function(
          'List',
          roots.map((x) => ce.number(x))
        );
      }),
    },

    RationalReconstruction: {
      description:
        "The rational `p/q` with `p ≡ a·q (mod m)` and `|p|, q ≤ ⌊√((m − 1)/2)⌋`, the unique such fraction in lowest terms when it exists (Wang's algorithm). Undefined for `m < 1` or when there is none.",
      signature:
        '(a: broadcastable<integer>, modulus: broadcastable<integer>) -> rational',
      parameters: {
        a: {
          description: 'The residue to reconstruct.',
          sample: '6',
        },
        modulus: {
          description:
            'The modulus `m`, at least 1; it bounds the numerator and the denominator by the square root of `(m - 1)/2`.',
          sample: '11',
        },
      },
      examples: ['RationalReconstruction(6, 11)  // 1/2'],
      evaluate: floatResultIfFloatOperand(
        ([aOp, mOp], { engine: ce, numericApproximation }) => {
          const a = aOp.isInteger === true ? toBigint(aOp) : null;
          const m = mOp.isInteger === true ? toBigint(mOp) : null;
          if (a === null || m === null) return undefined;
          const fraction = rationalReconstruction(a, m);
          if (fraction === undefined) return undefined;
          // An exact rational under `evaluate`, a float under `.N()`.
          const r = ce.number([fraction[0], fraction[1]]);
          return numericApproximation ? r.N() : r;
        }
      ),
    },

    DirichletCharacter: {
      description:
        "The Dirichlet character χ_j(n) modulo `k`, the `j`-th of the φ(k) characters (Wolfram's indexing, `j = 1` the principal character). Zero where gcd(n, k) > 1; otherwise a root of unity.",
      signature:
        '(k: integer, j: integer, n: broadcastable<integer>) -> number',
      parameters: {
        k: {
          description: 'The modulus of the character, at least 1.',
          sample: '5',
        },
        j: {
          description:
            'The index of the character, from 1 (the principal character) to φ(k); another one stays unevaluated.',
          sample: '2',
        },
        n: {
          description: 'The integer at which the character is evaluated.',
          sample: '2',
        },
      },
      examples: [
        'DirichletCharacter(5, 2, 2)  // i',
        'DirichletCharacter(7, 3, 3)  // e^(2πi/3)',
      ],
      evaluate: floatResultIfFloatOperand(
        ([kOp, jOp, nOp], { engine: ce, numericApproximation }) => {
          const index = dirichletCharacterIndex(kOp, jOp);
          const n = toBigint(nOp);
          if (index === undefined || n === null || nOp.isInteger !== true)
            return undefined;
          const [k, j] = index;
          const value = dirichletCharacterValue(
            ce,
            dirichletCharacterExponent(
              k,
              j,
              Number(((n % BigInt(k)) + BigInt(k)) % BigInt(k))
            )
          );
          return numericApproximation ? value.N() : value;
        }
      ),
    },

    DirichletL: {
      description:
        'The Dirichlet L-function L(s, χ) = Σ χ(n)/nˢ (n ≥ 1) of the character χ_j modulo `k` (`DirichletCharacter(k, j, ·)`): `k^(−s) Σ_{r=1}^{k} χ(r) ζ(s, r/k)`. Entire for a non-principal character; the principal one is `ζ(s) Π_{p|k} (1 − p^(−s))`.',
      signature: '(k: integer, j: integer, s: broadcastable<number>) -> number',
      parameters: {
        k: {
          description: 'The modulus of the character, at least 1.',
          sample: '4',
        },
        j: {
          description:
            'The index of the character, from 1 (the principal character) to φ(k).',
          sample: '2',
        },
        s: {
          description: 'The point at which the L-function is evaluated.',
          sample: '2',
        },
      },
      examples: [
        'DirichletL(1, 1, 2)  // π²/6',
        'DirichletL(3, 2, -2)  // −2/9',
        'DirichletL(5, 2, 0)  // 3/5 + i/5',
      ],
      evaluate: ([kOp, jOp, sOp], { engine: ce, numericApproximation }) => {
        const index = dirichletCharacterIndex(kOp, jOp);
        if (index === undefined) return undefined;
        return evaluateDirichletL(
          ce,
          index[0],
          index[1],
          sOp,
          numericApproximation
        );
      },
    },

    PrimeNumber: {
      description:
        'The nth prime number. `PrimeNumber` is an alias for `NthPrime`, which is the preferred name.',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The rank of the prime, from 1; it stays unevaluated below 1.',
          sample: '10',
        },
      ],
      examples: ['PrimeNumber(10)  // 29'],
      // `ce.function()` validates the operands against the `NthPrime`
      // signature, so the alias fails where `NthPrime` fails. `_fn()` skipped
      // that check and accepted a string operand.
      canonical: (ops, { engine: ce }) => ce.function('NthPrime', ops),
    },

    Totient: {
      wikidata: 'Q190026',
      description:
        "Euler's totient function φ(n): count of positive integers ≤ n that are coprime to n, for n ≥ 1; φ(0) = 0 and φ(−n) = φ(n).",
      // The `integer` carrier, like the other number-theory heads: φ counts
      // integers coprime to an integer, so a provably non-integer argument is
      // rejected at the signature with `incompatible-type` (ruling L9(a)).
      // The Fungrim rules that apply φ to a compound (`Totient(2^n)`,
      // `Totient(m^n)`, `Totient(p^k)`) are unaffected: validation rejects
      // only what the types PROVE disjoint, and those compounds type `number`,
      // which overlaps `integer`. The evaluate handler still gates integrality
      // at runtime, because a symbolic operand reaches it undecided
      // (`toBigint` COERCES via rounding, so the gate must come first).
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The integer `n`; φ(0) is 0, and the sign of `n` is ignored.',
          sample: '12',
        },
      ],
      examples: ['Totient(12)  // 4', 'Totient(36)  // 12'],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        // Runtime integrality guard. The `integer` signature refuses a
        // provably non-integer argument, but a SYMBOLIC one is admitted and
        // arrives here undecided, and `toBigint` COERCES via rounding — so
        // gate before it.
        if (n.isInteger !== true) return undefined;
        const k = toBigint(n);
        if (k === null) return undefined;
        // φ(0) = 0 and φ(−n) = φ(n), as in Mathematica's `EulerPhi` and in
        // the Fungrim identities the engine loads (`Totient(−n) = Totient(n)`;
        // `Totient(2n) = 2·Totient(n)` for even n ≥ 0 requires φ(0) = 0).
        if (k === 0n) return ce.number(0);
        return ce.number(eulerPhi(k < 0n ? -k : k, ce._deadlineFrame));
      }),
    },

    // `EulerPhi` is the Wolfram Language name of `Totient`. It has the same
    // meaning and the same single integer operand, so the canonical form is
    // `Totient`: the output uses one spelling, and `isSame` and the rules see
    // one operator. `ce.function()` validates the operand against the
    // `Totient` signature, so the alias fails where `Totient` fails.
    EulerPhi: {
      description:
        "`EulerPhi` is an alias for `Totient`, which is the preferred name. Euler's totient function φ(n): count of positive integers ≤ n that are coprime to n, for n ≥ 1; φ(0) = 0 and φ(−n) = φ(n).",
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The integer whose totient is computed; its sign is ignored, and φ(0) is 0.',
          sample: '12',
        },
      ],
      examples: ['EulerPhi(12)  // 4'],
      canonical: (ops, { engine: ce }) => ce.function('Totient', ops),
    },

    Sigma0: {
      description:
        'Number of positive divisors of n. The sign of `n` is ignored, as for `DivisorSigma`; `Sigma0(0)` is undefined.',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The integer whose divisors are taken; its sign is ignored, and 0 stays unevaluated.',
          sample: '12',
        },
      ],
      examples: ['Sigma0(12)  // 6', 'Sigma0(-6)  // 4'],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null || k === 0n) return undefined;
        // The positive divisors of `-n` are those of `n`, as in `DivisorSigma`.
        return ce.number(sigma0(k < 0n ? -k : k, ce._deadlineFrame));
      }),
    },

    Sigma1: {
      description:
        'Sum of positive divisors of n. The sign of `n` is ignored, as for `DivisorSigma`; `Sigma1(0)` is undefined.',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description:
            'The integer whose divisors are taken; its sign is ignored, and 0 stays unevaluated.',
          sample: '12',
        },
      ],
      examples: ['Sigma1(12)  // 28', 'Sigma1(6)  // 12'],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null || k === 0n) return undefined;
        return ce.number(sigma1(k < 0n ? -k : k, ce._deadlineFrame));
      }),
    },

    SigmaMinus1: {
      description:
        'Sum of reciprocals of positive divisors of n. The sign of `n` is ignored, as for `DivisorSigma`; `SigmaMinus1(0)` is undefined.',
      signature: '(broadcastable<integer>) -> rational',
      parameters: [
        {
          description:
            'The integer whose divisors are taken; its sign is ignored, and 0 stays unevaluated.',
          sample: '12',
        },
      ],
      examples: ['SigmaMinus1(12)  // 7/3', 'SigmaMinus1(6)  // 2'],
      evaluate: floatResultIfFloatOperand(
        ([n], { engine: ce, numericApproximation }) => {
          const signed = toBigint(n);
          if (signed === null || signed === 0n) return undefined;
          const k = signed < 0n ? -signed : signed;
          // Σ 1/d over d | n is σ₁(n)/n: the divisors pair up as d ↔ n/d.
          // Exactness contract: an exact rational under `evaluate`, a float
          // only under `.N()`.
          const r = ce.number([sigma1(k, ce._deadlineFrame), k]);
          return numericApproximation ? r.N() : r;
        }
      ),
    },

    IsPerfect: {
      wikidata: 'Q170043',
      description:
        'Returns "True" if n is a perfect number, a positive integer which equals the sum of all its divisors.',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The integer to test; one below 1 is not perfect.',
          sample: '28',
        },
      ],
      examples: ['IsPerfect(28)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        const k = toBigint(n);
        if (k === null) return undefined;
        // A perfect number is positive.
        if (k < 1n) return ce.False;
        // The proper divisors sum to σ₁(n) − n, so n is perfect iff σ₁(n) = 2n.
        return ce.symbol(
          sigma1(k, ce._deadlineFrame) === 2n * k ? 'True' : 'False'
        );
      },
    },

    Eulerian: {
      description:
        'Eulerian number A(n, m): number of permutations of {1..n} with exactly m ascents.',
      signature:
        '(n: broadcastable<integer>, m: broadcastable<integer>) -> integer',
      parameters: {
        n: {
          description: 'The number of elements permuted, at least 0.',
          sample: '4',
        },
        m: {
          description:
            'The number of ascents, at least 0; the value is 0 from `m = n` on (for `n ≥ 1`).',
          sample: '1',
        },
      },
      examples: ['Eulerian(4, 1)  // 11', 'Eulerian(5, 2)  // 66'],
      evaluate: floatResultIfFloatOperand(([n, m], { engine: ce }) => {
        const nn = toBigint(n);
        const mm = toBigint(m);
        if (nn === null || mm === null || nn < 0n || mm < 0n) return undefined;
        // Outside the triangle the value is 0, as for `Binomial`: no
        // permutation of n ≥ 1 elements has n or more ascents. The one
        // permutation of 0 elements has 0 ascents, so A(0, 0) = 1.
        if (nn === 0n) return ce.number(mm === 0n ? 1 : 0);
        if (mm >= nn) return ce.number(0);
        // Bottom-up over the rows of the Euler triangle, keeping only the
        // last row: A(r, j) = (j+1)·A(r−1, j) + (r−j)·A(r−1, j−1), with
        // A(r, 0) = 1 and A(r, j) = 0 for j ≥ r. The bare recurrence
        // revisits each (r, j) exponentially many times and recurses `n`
        // deep; this walk is O(n·m) steps on integers of at most log₁₀(n!)
        // digits, and the work estimate keeps a call too large to
        // materialize symbolic.
        // A(n, 0) = 1 for every n ≥ 1: a constant, answered before the
        // work estimate so that a large `n` does not hide it.
        if (mm === 0n) return ce.number(1);
        const N = Number(nn);
        const M = Number(mm);
        if (
          exactRecurrenceTooLarge(
            triangleWalkStates(N - 1, M),
            log10Factorial(N)
          )
        )
          return undefined;
        let prev: bigint[] = [1n]; // row 1
        let steps = 0;
        for (let r = 2; r <= N; r++) {
          const width = Math.min(r - 1, M);
          const cur: bigint[] = new Array(width + 1);
          cur[0] = 1n;
          for (let j = 1; j <= width; j++) {
            valueScaledStep('Eulerian', ++steps, ce._deadlineFrame);
            const above = prev[j] ?? 0n;
            const left = prev[j - 1] ?? 0n;
            cur[j] = BigInt(j + 1) * above + BigInt(r - j) * left;
          }
          prev = cur;
        }
        return ce.number(prev[M] ?? 0n);
      }),
    },

    Stirling: {
      description:
        'Stirling number of the second kind S(n, m): ways to partition n elements into m non-empty subsets.',
      signature:
        '(n: broadcastable<integer>, m: broadcastable<integer>) -> integer',
      parameters: {
        n: {
          description: 'The number of elements, at least 0.',
          sample: '5',
        },
        m: {
          description:
            'The number of subsets, at least 0; past `n` the value is 0.',
          sample: '2',
        },
      },
      examples: ['Stirling(5, 2)  // 15'],
      evaluate: floatResultIfFloatOperand(([n, m], { engine: ce }) => {
        const nn = toBigint(n);
        const mm = toBigint(m);
        if (nn === null || mm === null || nn < 0n || mm < 0n) return undefined;
        // Outside the triangle the value is 0, as for `Binomial`: n elements
        // cannot be split into more than n non-empty subsets.
        if (mm > nn) return ce.number(0);
        // Bottom-up over the rows of the triangle, keeping only the last
        // row: S(r, j) = j·S(r−1, j) + S(r−1, j−1), with S(0, 0) = 1 and
        // S(r, 0) = S(0, j) = 0 otherwise. The bare recurrence revisits each
        // (r, j) exponentially many times and recurses `n` deep; this walk is
        // O(n·m) steps on integers of at most n·log₁₀(m) digits
        // (S(n, m) ≤ mⁿ), and the work estimate keeps a call too large to
        // materialize symbolic.
        // The constant columns, answered before the work estimate so that a
        // large `n` does not hide them: S(0, 0) = 1, S(n, 0) = 0 for n ≥ 1,
        // and S(n, 1) = S(n, n) = 1.
        if (nn === 0n) return ce.number(1);
        if (mm === 0n) return ce.number(0);
        if (mm === 1n || mm === nn) return ce.number(1);
        const N = Number(nn);
        const M = Number(mm);
        if (
          exactRecurrenceTooLarge(
            triangleWalkStates(N, M),
            N * Math.log10(Math.max(M, 2))
          )
        )
          return undefined;
        let prev: bigint[] = [1n]; // row 0
        let steps = 0;
        for (let r = 1; r <= N; r++) {
          const width = Math.min(r, M);
          const cur: bigint[] = new Array(width + 1);
          cur[0] = 0n;
          for (let j = 1; j <= width; j++) {
            valueScaledStep('Stirling', ++steps, ce._deadlineFrame);
            const above = prev[j] ?? 0n;
            const left = prev[j - 1] ?? 0n;
            cur[j] = BigInt(j) * above + left;
          }
          prev = cur;
        }
        return ce.number(prev[M] ?? 0n);
      }),
    },

    // Wolfram's name for `Stirling`. The canonical form rewrites it to
    // `Stirling`, so the two spellings are the same expression for `isSame`,
    // the simplification rules and serialization. The target is built with
    // `ce.function()`, which validates the operands against the `Stirling`
    // signature, so the alias fails where `Stirling` fails.
    StirlingS2: {
      description:
        '`StirlingS2` is an alias for `Stirling`, which is the preferred name. Returns the Stirling number of the second kind S(n, m).',
      signature:
        '(n: broadcastable<integer>, m: broadcastable<integer>) -> integer',
      parameters: {
        n: {
          description: 'The number of elements, at least 0.',
          sample: '5',
        },
        m: {
          description:
            'The number of subsets, at least 0; past `n` the value is 0.',
          sample: '2',
        },
      },
      examples: ['StirlingS2(6, 3)  // 90'],
      canonical: (ops, { engine: ce }) => ce.function('Stirling', ops),
    },

    StirlingS1: {
      description:
        'Signed Stirling number of the first kind s(n, m): the coefficient of x^m in the falling factorial x(x−1)…(x−n+1). Its absolute value counts the permutations of n elements with exactly m disjoint cycles.',
      signature:
        '(n: broadcastable<integer>, m: broadcastable<integer>) -> integer',
      parameters: {
        n: {
          description: 'The number of elements, at least 0.',
          sample: '5',
        },
        m: {
          description:
            'The number of cycles, at least 0; past `n` the value is 0.',
          sample: '2',
        },
      },
      examples: ['StirlingS1(5, 2)  // -50'],
      evaluate: floatResultIfFloatOperand(([n, m], { engine: ce }) => {
        const nn = toBigint(n);
        const mm = toBigint(m);
        if (nn === null || mm === null || nn < 0n || mm < 0n) return undefined;
        // Outside the triangle the value is 0, as for `Binomial`: the
        // falling factorial x(x−1)…(x−n+1) has degree n.
        if (mm > nn) return ce.number(0);
        // Bottom-up over the rows of the triangle, keeping only the last
        // row: s(r, j) = s(r−1, j−1) − (r−1)·s(r−1, j), with s(0, 0) = 1 and
        // s(r, 0) = s(0, j) = 0 otherwise. The memoized recursion recursed
        // `n` deep; this walk is O(n·m) steps on integers of at most
        // log₁₀(n!) digits (|s(n, m)| ≤ n!), and the work estimate keeps a
        // call too large to materialize symbolic.
        // The constant columns, answered before the work estimate so that a
        // large `n` does not hide them: s(0, 0) = 1, s(n, 0) = 0 for n ≥ 1,
        // and s(n, n) = 1.
        if (nn === 0n) return ce.number(1);
        if (mm === 0n) return ce.number(0);
        if (mm === nn) return ce.number(1);
        const N = Number(nn);
        const M = Number(mm);
        if (
          exactRecurrenceTooLarge(triangleWalkStates(N, M), log10Factorial(N))
        )
          return undefined;
        let prev: bigint[] = [1n]; // row 0
        let steps = 0;
        for (let r = 1; r <= N; r++) {
          const width = Math.min(r, M);
          const cur: bigint[] = new Array(width + 1);
          cur[0] = 0n;
          for (let j = 1; j <= width; j++) {
            valueScaledStep('StirlingS1', ++steps, ce._deadlineFrame);
            const above = prev[j] ?? 0n;
            const left = prev[j - 1] ?? 0n;
            cur[j] = left - BigInt(r - 1) * above;
          }
          prev = cur;
        }
        return ce.number(prev[M] ?? 0n);
      }),
    },

    NPartition: {
      description:
        'Number of integer partitions of n, for n ≥ 0; it is 0 for n < 0.',
      signature: '(broadcastable<integer>) -> integer',
      parameters: [
        {
          description: 'The integer to partition; a negative one gives 0.',
          sample: '5',
        },
      ],
      examples: ['NPartition(5)  // 7', 'NPartition(10)  // 42'],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        // `toBigint` rounds a non-integer, so the integrality test comes
        // first: without it a non-integer that reaches the handler would get
        // the value of the nearest integer (−0.5 would give p(0) = 1).
        if (n.isInteger !== true) return undefined;
        const nn = toBigint(n);
        if (nn === null) return undefined;
        // p(n) = 0 for n < 0: no partition sums to a negative integer. This
        // is the convention of the pentagonal recurrence below, of the Fungrim
        // identity `NPartition(−n) = 0` the engine loads, and of
        // Mathematica's `PartitionsP`.
        if (nn < 0n) return ce.number(0);
        // Euler's pentagonal recurrence, bottom-up:
        // p(m) = Σ_{k≥1} (−1)^{k+1} (p(m − k(3k−1)/2) + p(m − k(3k+1)/2)),
        // with p(0) = 1 and p(j) = 0 for j < 0. The memoized recursion
        // recursed `n` deep; this walk is O(n√n) steps on integers of about
        // π√(2n/3)/ln 10 digits (the Hardy–Ramanujan size of p(n)), and the
        // work estimate keeps a call too large to materialize symbolic.
        const N = Number(nn);
        const digits = (Math.PI * Math.sqrt((2 * N) / 3)) / Math.LN10 + 1;
        if (exactRecurrenceTooLarge(N * (2 * Math.sqrt(N) + 2), digits))
          return undefined;
        const P: bigint[] = new Array(N + 1);
        P[0] = 1n;
        let steps = 0;
        for (let m = 1; m <= N; m++) {
          let total = 0n;
          for (let k = 1; ; k++) {
            valueScaledStep('NPartition', ++steps, ce._deadlineFrame);
            const pent1 = (k * (3 * k - 1)) / 2;
            const pent2 = (k * (3 * k + 1)) / 2;
            if (pent1 > m) break;
            const sign = k % 2 === 0 ? -1n : 1n;
            total += sign * P[m - pent1];
            if (pent2 <= m) total += sign * P[m - pent2];
          }
          P[m] = total;
        }
        return ce.number(P[N]);
      }),
    },

    PartitionsQ: {
      description:
        'Number of partitions of n into distinct parts (equivalently, into odd parts), q(n); it is 0 for n < 0. The Wolfram Language `PartitionsQ`.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['PartitionsQ(10)  // 10'],
      parameters: [
        {
          description: 'The integer to partition; a negative one gives 0.',
          sample: '10',
        },
      ],
      evaluate: floatResultIfFloatOperand(([n], { engine: ce }) => {
        // The integrality test comes first, as for `NPartition`: `toBigint`
        // rounds a non-integer.
        if (n.isInteger !== true) return undefined;
        const nn = toBigint(n);
        if (nn === null) return undefined;
        if (nn < 0n) return ce.number(0);
        // Σ q(n) xⁿ = ∏(1 + xᵏ) = E(x²)/E(x), with Euler's pentagonal series
        // E(x) = ∏(1 − xᵏ) = Σ_{k∈ℤ} (−1)ᵏ x^{k(3k−1)/2} (OEIS A000009).
        // Multiplying by E(x) gives, with the pentagonal numbers g = k(3k∓1)/2,
        // q(m) = Σ_{k≥1} (−1)^{k+1} (q(m − g₋) + q(m − g₊))
        //        + Σ_{k≥1} (−1)ᵏ ([m = 2g₋] + [m = 2g₊]),
        // for m ≥ 1, with q(0) = 1. O(n√n) steps on integers of about
        // π√(n/3)/ln 10 digits; the work estimate keeps a call too large to
        // materialize symbolic.
        const N = Number(nn);
        const digits = (Math.PI * Math.sqrt(N / 3)) / Math.LN10 + 1;
        if (exactRecurrenceTooLarge(N * (2 * Math.sqrt(N) + 2), digits))
          return undefined;
        const Q: bigint[] = new Array(N + 1);
        Q[0] = 1n;
        let steps = 0;
        for (let m = 1; m <= N; m++) {
          let total = 0n;
          for (let k = 1; ; k++) {
            valueScaledStep('PartitionsQ', ++steps, ce._deadlineFrame);
            const pent1 = (k * (3 * k - 1)) / 2;
            const pent2 = (k * (3 * k + 1)) / 2;
            if (pent1 > m) break;
            const sign = k % 2 === 0 ? -1n : 1n;
            total += sign * Q[m - pent1];
            if (pent2 <= m) total += sign * Q[m - pent2];
            if (m === 2 * pent1) total -= sign;
            if (m === 2 * pent2) total -= sign;
          }
          Q[m] = total;
        }
        return ce.number(Q[N]);
      }),
    },

    // `PartitionsP` is the Wolfram Language name of `NPartition`. It has the
    // same meaning and the same single integer operand, so the canonical form
    // is `NPartition`. `ce.function()` validates the operand against the
    // `NPartition` signature, so the alias fails where `NPartition` fails.
    PartitionsP: {
      description:
        '`PartitionsP` is an alias for `NPartition`, which is the preferred name. Number of integer partitions of n, for n ≥ 0; it is 0 for n < 0.',
      signature: '(broadcastable<integer>) -> integer',
      examples: ['PartitionsP(5)  // 7'],
      parameters: [
        {
          description: 'The integer to partition; a negative one gives 0.',
          sample: '5',
        },
      ],
      canonical: (ops, { engine: ce }) => ce.function('NPartition', ops),
    },

    IsTriangular: {
      description: 'True if n is a triangular number.',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The integer to test; one below 1 is not triangular.',
          sample: '10',
        },
      ],
      examples: ['IsTriangular(10)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        const k = toBigint(n);
        if (k === null || k < 1n) return ce.False;
        const D = 8n * k + 1n;
        const sqrt = BigInt(ce.bignum(D).sqrt(ce.precision).toFixed(0));
        return ce.symbol(
          sqrt * sqrt === D && (sqrt - 1n) % 2n === 0n ? 'True' : 'False'
        );
      },
    },

    IsSquare: {
      description: 'True if n is a perfect square.',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description:
            'The integer to test; 0 is a square, a negative integer is not.',
          sample: '49',
        },
      ],
      examples: ['IsSquare(49)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        const k = toBigint(n);
        if (k === null || k < 0n) return ce.False;
        const sqrt = BigInt(ce.bignum(k).sqrt(ce.precision).toFixed(0));
        return ce.symbol(sqrt * sqrt === k ? 'True' : 'False');
      },
    },

    IsOctahedral: {
      description: 'True if n is an octahedral number.',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The integer to test; one below 1 is not octahedral.',
          sample: '19',
        },
      ],
      examples: ['IsOctahedral(19)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        const k = toBigint(n);
        if (k === null || k < 1n) return ce.False;
        // The m-th octahedral number is O(m) = m(2m² + 1)/3, i.e.
        // 2m³ + m = 3n. The previous code tested a perfect square of 3n+1,
        // which is unrelated. Estimate m via a cube root, then verify
        // exactly over a small neighborhood (guards against rounding).
        const target = 3n * k; // = 2m³ + m
        const est = BigInt(
          ce
            .bignum(target / 2n)
            .cbrt(ce.precision)
            .toFixed(0)
        );
        for (let m = est - 2n; m <= est + 2n; m++) {
          if (m < 1n) continue;
          if (2n * m * m * m + m === target) return ce.True;
        }
        return ce.False;
      },
    },

    IsCenteredSquare: {
      description:
        'True if n is a centered square number, n = t² + (t + 1)² for an integer t ≥ 0: 1, 5, 13, 25, 41, ...',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description:
            'The integer to test; one below 1 is not a centered square.',
          sample: '25',
        },
      ],
      examples: ['IsCenteredSquare(25)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        const k = toBigint(n);
        if (k === null || k < 1n) return ce.False;
        // k = t² + (t + 1)² = 2t(t + 1) + 1, so 2k − 1 = (2t + 1)²: k is a
        // centered square number exactly when 2k − 1 is a perfect square
        // (an odd square, since 2k − 1 is odd).
        const m = 2n * k - 1n;
        const r = bigintSqrt(m);
        return r * r === m ? ce.True : ce.False;
      },
    },

    IsHappy: {
      wikidata: 'Q44535',
      description:
        'True if n is a happy number, a number which eventually reaches 1 when the number is replaced by the sum of the square of each digit',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The integer to test; one below 1 is not happy.',
          sample: '19',
        },
      ],
      examples: ['IsHappy(19)  // "True"', 'IsHappy(4)  // "False"'],
      evaluate: ([n], { engine: ce }) => {
        const seen = new Set<bigint>();
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        let k = toBigint(n);
        // Happy numbers are positive integers; a negative `k` would also make
        // `sumSquareDigits` throw on the "-" sign.
        if (k === null || k < 1n) return ce.False;
        while (!seen.has(k)) {
          if (k === 1n) return ce.True;
          seen.add(k);
          k = sumSquareDigits(k);
        }
        return ce.False;
      },
    },

    IsAbundant: {
      description: 'True if n is an abundant number (sum of divisors > 2n).',
      signature: '(broadcastable<integer>) -> boolean',
      parameters: [
        {
          description: 'The integer to test; one below 1 is not abundant.',
          sample: '12',
        },
      ],
      examples: ['IsAbundant(12)  // "True"'],
      evaluate: ([n], { engine: ce }) => {
        // An operand that is not a number literal (a symbol, an unevaluated
        // application) stays unevaluated: its value is not known yet, and
        // `toBigint()` answers `null` for it, for which the test below
        // answers `False`.
        if (!isNumber(n)) return undefined;
        const k = toBigint(n);
        if (k === null || k < 1n) return ce.False;
        let sum = 1n;
        let steps = 0;
        // O(√n) in the operand VALUE: a 40-digit `n` is 10²⁰ steps.
        for (let i = 2n; i * i <= k; i++) {
          valueScaledStep('IsAbundant', ++steps, ce._deadlineFrame);
          if (k % i === 0n) {
            sum += i;
            const j = k / i;
            if (j !== i) sum += j;
          }
        }
        return ce.symbol(sum > k ? 'True' : 'False');
      },
    },
  },
];

/** Integer (floor) square root of `n ≥ 0` via Newton's method on bigints. */
function bigintSqrt(n: bigint): bigint {
  if (n < 2n) return n;
  // Start from a value guaranteed to be ≥ √n (half the bit length, rounded up).
  let x = 1n << ((BigInt(n.toString(2).length) + 1n) / 2n);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x -= 1n;
  return x;
}

/** Floor of the integer `b`-th root of `n ≥ 0`. */
function iroot(n: bigint, b: number): bigint {
  if (n < 2n) return n;
  const bb = BigInt(b);
  // Initial estimate; fall back to a bit-length bound when `n` overflows a float.
  const approx = Math.pow(Number(n), 1 / b);
  let x = Number.isFinite(approx)
    ? BigInt(Math.round(approx))
    : 1n << (BigInt(n.toString(2).length) / bb + 1n);
  if (x < 1n) x = 1n;
  while (x ** bb > n) x -= 1n;
  while ((x + 1n) ** bb <= n) x += 1n;
  return x;
}

/**
 * Is `m ≥ 4` a perfect power `a^b` with `b ≥ 2`? When `oddOnly` is set (the
 * argument was negative) only odd exponents are admissible. Testing every
 * exponent up to `log2(m)` is sufficient (and the redundant composite
 * exponents are cheap).
 */
function isPerfectPowerBigint(
  m: bigint,
  oddOnly: boolean,
  deadline: number | undefined
): boolean {
  const bits = m.toString(2).length;
  for (let b = oddOnly ? 3 : 2; b <= bits; b++) {
    if (oddOnly && b % 2 === 0) continue;
    checkDeadline(deadline);
    const r = iroot(m, b);
    if (r >= 2n && r ** BigInt(b) === m) return true;
  }
  return false;
}

/**
 * Uniform random bigint in `[0, n)` (for `n > 0`).
 *
 * `draw` is the caller's source of uniform `[0, 1)` reals — always
 * `ce._random()`, never a bare `Math.random()`, so the draws come from the
 * ambient `WithRandomSeed` frame when there is one (see
 * `docs/RANDOMNESS-MODEL.md`). The number of draws is data-dependent (the
 * rejection loop), which is fine: a frame replays the whole sequence.
 */
function randomBigintBelow(n: bigint, draw: () => number): bigint {
  if (n <= 1n) return 0n;
  if (n <= BigInt(Number.MAX_SAFE_INTEGER))
    return BigInt(Math.floor(draw() * Number(n)));
  // Rejection-sample enough random 30-bit chunks to cover `n`'s bit length.
  const bits = n.toString(2).length;
  let r: bigint;
  do {
    r = 0n;
    for (let i = 0; i < bits; i += 30)
      r = (r << 30n) | BigInt(Math.floor(draw() * (1 << 30)));
    r &= (1n << BigInt(bits)) - 1n;
  } while (r >= n);
  return r;
}

/**
 * The sorted ascending list of positive divisors of `m ≥ 1`. Divisor pairs
 * `(i, m/i)` are collected by trial division up to √m: the small divisors come
 * out ascending and the large ones descending, so reversing the latter yields
 * a single ascending list.
 */
function divisorsAscending(
  m: bigint,
  deadline: number | DeadlineFrame | undefined
): bigint[] {
  const small: bigint[] = [];
  const large: bigint[] = [];
  let steps = 0;
  // O(√m) in the operand VALUE: bounded by the step budget, not only by the
  // deadline, so a call with no deadline armed cannot run unbounded.
  for (let i = 1n; i * i <= m; i++) {
    valueScaledStep('Divisors', ++steps, deadline);
    if (m % i === 0n) {
      small.push(i);
      const j = m / i;
      if (j !== i) large.push(j);
    }
  }
  large.reverse();
  return [...small, ...large];
}

/**
 * Sorted divisors of `m ≥ 1` from its prime factorization: cost is the
 * divisor count, not `√m`. The count, ∏ (eᵢ+1), is known before anything is
 * built; past `MAX_VALUE_SCALED_ITERATIONS` the result is `undefined` (the
 * call stays unevaluated) rather than a list of millions of bigints that
 * the step backstop would reject only once it is built.
 */
function divisorsFromFactorization(
  factors: Map<bigint, number>,
  deadline: number | DeadlineFrame | undefined
): bigint[] | undefined {
  let count = 1;
  for (const e of factors.values()) {
    count *= e + 1;
    if (count > MAX_VALUE_SCALED_ITERATIONS) return undefined;
  }
  let divisors = [1n];
  let steps = 0;
  for (const [p, e] of factors) {
    const next: bigint[] = [];
    let power = 1n;
    for (let i = 0; i <= e; i++) {
      for (const d of divisors) {
        valueScaledStep('Divisors', ++steps, deadline);
        next.push(d * power);
      }
      power *= p;
    }
    divisors = next;
  }
  divisors.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return divisors;
}

/**
 * Number of positive divisors σ₀(n) = ∏ (aᵢ+1) over n = ∏ pᵢ^aᵢ (`n ≥ 1`).
 *
 * The `n <= 1n` guard is load-bearing: `bigPrimeFactors(1n)` reports `{1: 1}`
 * (its `n <= 3` fast path returns the operand as its own factor), which would
 * otherwise yield 2.
 */
function sigma0(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = 1n;
  for (const e of bigPrimeFactors(n, deadline).values())
    result *= BigInt(e + 1);
  return result;
}

/**
 * Sum of positive divisors σ₁(n) = ∏ (pᵢ^(aᵢ+1) − 1)/(pᵢ − 1) (`n ≥ 1`).
 * Each factor is the exact geometric sum 1 + p + … + p^a, so the division is
 * always exact. See `sigma0` for the `n <= 1n` guard.
 */
function sigma1(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = 1n;
  for (const [p, e] of bigPrimeFactors(n, deadline))
    result *= (p ** BigInt(e + 1) - 1n) / (p - 1n);
  return result;
}

/** Euler's totient φ(n) computed from the prime factorization (`n ≥ 1`). */
function eulerPhi(n: bigint, deadline?: number | DeadlineFrame): bigint {
  if (n <= 1n) return 1n;
  let result = n;
  for (const p of bigPrimeFactors(n, deadline).keys())
    result = (result / p) * (p - 1n);
  return result;
}

/** Carmichael's reduced totient λ(n) from the prime factorization (`n ≥ 1`). */
function carmichaelLambda(
  n: bigint,
  deadline?: number | DeadlineFrame
): bigint {
  if (n <= 1n) return 1n;
  let result = 1n;
  for (const [p, e] of bigPrimeFactors(n, deadline)) {
    const lambda =
      p === 2n
        ? e === 1
          ? 1n
          : e === 2
            ? 2n
            : 1n << BigInt(e - 2)
        : p ** BigInt(e - 1) * (p - 1n);
    result = lcm(result, lambda);
  }
  return result;
}

/**
 * Does a primitive root modulo `n` exist? True iff `n` is 1, 2, 4, pᵏ, or 2pᵏ
 * for an odd prime p (callers handle the small cases 1, 2, 4 directly).
 */
function hasPrimitiveRoot(
  n: bigint,
  deadline?: number | DeadlineFrame
): boolean {
  if (n === 1n || n === 2n || n === 4n) return true;
  let m = n;
  let twos = 0;
  while (m % 2n === 0n) {
    m /= 2n;
    twos++;
  }
  if (twos > 1) return false; // divisible by 4 (and > 4)
  if (m === 1n) return false; // a pure power of two > 4
  return bigPrimeFactors(m, deadline).size === 1; // odd part is a single prime power
}

/** Reduce a fraction to lowest terms with a positive denominator. */
function reduceRat(num: bigint, den: bigint): [bigint, bigint] {
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcd(num < 0n ? -num : num, den);
  return g > 1n ? [num / g, den / g] : [num, den];
}

/** The largest `m` for which `CatalanNumber(m + 1/2)` is computed exactly. */
const MAX_HALF_INTEGER_CATALAN = 1000n;

/**
 * `C(n) = Γ(2n+1) / (Γ(n+1) Γ(n+2))` at a positive half-integer `n = m + 1/2`, exactly:
 * Γ(k + 1/2) = (2k-1)!! √π / 2^k turns the quotient into a rational over π
 * (`C(1/2) = 8/(3π)`). Another rational has no closed form and stays unevaluated;
 * a large `m` does too, as its factorials grow without bound.
 */
function halfIntegerCatalan(
  [p, q]: [bigint, bigint],
  ce: ComputeEngine
): Expression | undefined {
  if (q !== 2n || p < 1n) return undefined;
  const m = (p - 1n) / 2n;
  if (m > MAX_HALF_INTEGER_CATALAN) return undefined;
  const factorial = (k: bigint): bigint =>
    k <= 1n ? 1n : k * factorial(k - 1n);
  // Γ(k + 1/2) / √π = (2k-1)!! / 2^k, with (2k-1)!! = (2k)! / (2^k k!).
  const gammaHalf = (k: bigint): [bigint, bigint] => [
    factorial(2n * k) / (2n ** k * factorial(k)),
    2n ** k,
  ];
  const [a, b] = gammaHalf(m + 1n);
  const [c, d] = gammaHalf(m + 2n);
  const [num, den] = reduceRat(factorial(2n * m + 1n) * b * d, a * c);
  return ce
    .function('Divide', [ce.number([num, den]), ce.symbol('Pi')])
    .evaluate();
}

/** An exact rational literal as a bigint pair `[p, q]` with `q > 0`, else `undefined`. */
function bigRationalOf(
  op: Expression | undefined
): [bigint, bigint] | undefined {
  if (op === undefined) return undefined;
  const r = asRational(op);
  return r === undefined ? undefined : [BigInt(r[0]), BigInt(r[1])];
}

/**
 * The integer `a` such that the primes greater than a non-integer real `x` are the
 * primes greater than `a` (`direction` 1), or the primes less than `x` are those less
 * than `a` (`direction` -1): `NextPrime(7/2)` starts from 3, `NextPrime(7/2, -1)` from 4.
 */
function nonIntegerPrimeAnchor(
  x: Expression,
  direction: 1 | -1
): bigint | undefined {
  if (!isNumber(x) || x.isComplex === true || !Number.isFinite(x.re))
    return undefined;
  let floor: bigint;
  const q = bigRationalOf(x);
  if (q !== undefined) {
    const [p, d] = q;
    floor = p / d - (p % d < 0n ? 1n : 0n);
  } else floor = BigInt(Math.floor(x.re));
  return direction === 1 ? floor : floor + 1n;
}

/**
 * `DirichletL` sums `k` Hurwitz values, so a larger modulus stays symbolic.
 * The character kernel itself (`DirichletCharacter`) goes to
 * `DIRICHLET_MAX_MODULUS`.
 */
const DIRICHLET_L_MAX_MODULUS = 1000;

/**
 * At a nonpositive integer s = −n the ζ(−n, r/k) are Bernoulli polynomial
 * values of size ~kⁿ, so past this order the exact sum is too long to be
 * useful and the value stays symbolic.
 */
const DIRICHLET_L_NEGATIVE_ORDER_LIMIT = 100;

/** Largest |Re s| at which a complex character is summed through `HurwitzZeta`. */
const DIRICHLET_L_HURWITZ_MAX_ORDER = 1e5;

/**
 * Within this distance of s = 1, a non-principal L is summed from its Laurent
 * series in the Stieltjes constants (`dirichletLNearOne`), whose terms shrink
 * like 0.25ⁿ/n!; the Hurwitz form cancels the poles of its terms there.
 */
const DIRICHLET_L_NEAR_POLE = 0.25;

/** The modulus and index of a character, both concrete integers with 1 ≤ j ≤ φ(k). */
function dirichletCharacterIndex(
  kOp: Expression,
  jOp: Expression
): [number, number] | undefined {
  if (kOp.isInteger !== true || jOp.isInteger !== true) return undefined;
  const k = toBigint(kOp);
  const j = toBigint(jOp);
  if (k === null || j === null) return undefined;
  if (k < 1n || k > BigInt(DIRICHLET_MAX_MODULUS) || j < 1n) return undefined;
  if (j > BigInt(dirichletCharacterCount(Number(k)))) return undefined;
  return [Number(k), Number(j)];
}

/** χ(n) from its exponent [num, den] (the value is e^{2πi·num/den}): 0, ±1 and ±i exactly. */
function dirichletCharacterValue(
  ce: ComputeEngine,
  q: [number, number] | undefined
): Expression {
  if (q === undefined) return ce.Zero;
  const [num, den] = q;
  if (num === 0) return ce.One;
  if (2 * num === den) return ce.NegativeOne;
  if (4 * num === den) return ce.I;
  if (4 * num === 3 * den) return ce.I.neg();
  return ce.function('Exp', [
    ce.function('Multiply', [
      ce.number(2),
      ce.Pi,
      ce.I,
      ce.function('Rational', [ce.number(num), ce.number(den)]),
    ]),
  ]);
}

/** A double-precision L value as a number: real when its imaginary part is 0. */
function dirichletLResult(
  ce: ComputeEngine,
  value: { re: number; im: number } | undefined
): Expression | undefined {
  if (value === undefined || !Number.isFinite(value.re + value.im))
    return undefined;
  // A complex value computed in doubles is a float, even when both its parts
  // are integers
  return ce.number(
    value.im === 0
      ? value.re
      : ce._inexactNumericValue({ re: value.re + 0, im: value.im + 0 })
  );
}

/**
 * L(s, χ_j mod k) for the character `DirichletCharacter(k, j, ·)`:
 * - the principal character is ζ(s) Π_{p|k} (1 − p^(−s)), which carries the pole
 *   of ζ at s = 1;
 * - at a nonpositive integer s = −n, L(−n, χ) = −kⁿ Σ_r χ(r) Bₙ₊₁(r/k)/(n+1)
 *   (DLMF 25.15.3), exact;
 * - the odd character mod 4 is `DirichletBeta`;
 * - elsewhere a numeric s sums k^(−s) Σ_r χ(r) ζ(s, r/k) (DLMF 25.15.1). A
 *   real character at a real s is a real value, summed in bignums with guard
 *   digits for the cancelling poles near s = 1 (`bigDirichletL`), at
 *   `ce.precision` or unevaluated; any other value is complex and a machine
 *   number, near s = 1 from `dirichletLNearOne`.
 */
function evaluateDirichletL(
  ce: ComputeEngine,
  k: number,
  j: number,
  s: Expression,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (k > DIRICHLET_L_MAX_MODULUS) return undefined;
  const numeric = shouldNumericize(numericApproximation, s);
  // A float s gives a float, also where the value is an integer
  // (`DirichletL(3, 2, -1.0)` is the float 0).
  const finish = (e: Expression) =>
    floatIfFloatOperand([s], numeric ? e.N() : e.evaluate());

  // The odd character mod 4 is the Dirichlet beta function: L(1, χ₄) = π/4.
  if (k === 4 && j === 2) return finish(ce.function('DirichletBeta', [s]));

  if (j === 1) {
    const factors = [...bigPrimeFactors(BigInt(k)).keys()]
      .filter((p) => p > 1n)
      // `Subtract`, not `.sub()`: `.sub()` folds an exact difference of
      // unlike radicals to a float (1 − 1/√2 at s = 1/2).
      .map((p) => ce.function('Subtract', [ce.One, ce.number(p).pow(s.neg())]));
    return finish(
      ce.function('Multiply', [ce.function('Zeta', [s]), ...factors])
    );
  }

  // L(1, χ) of a real character in closed form (the class number formula).
  if (isNumber(s) && s.isExact && s.isSame(1)) {
    const exact = dirichletLAtOneExact(ce, k, j);
    if (exact !== undefined) return finish(exact);
  }

  const sInt = s.isInteger === true ? toBigint(s) : null;
  if (sInt !== null && sInt <= 0n) {
    const n = Number(-sInt);
    if (n > DIRICHLET_L_NEGATIVE_ORDER_LIMIT) return undefined;
    const terms: Expression[] = [];
    for (let r = 1; r <= k; r++) {
      const q = dirichletCharacterExponent(k, j, r);
      if (q === undefined) continue;
      const [num, den] = bernoulliPolynomialRational(n + 1, [
        BigInt(r),
        BigInt(k),
      ]);
      terms.push(
        ce.function('Multiply', [
          dirichletCharacterValue(ce, q),
          ce.function('Rational', [ce.number(num), ce.number(den)]),
        ])
      );
    }
    return finish(
      ce.function('Divide', [
        ce.function('Multiply', [
          ce.number(-(BigInt(k) ** BigInt(n))),
          ce.function('Add', terms),
        ]),
        ce.number(n + 1),
      ])
    );
  }

  if (
    !numeric ||
    !isNumber(s) ||
    !Number.isFinite(s.re) ||
    !Number.isFinite(s.im)
  )
    return undefined;

  // A real character at a real s gives a real value, which carries
  // `ce.precision` digits or the head stays unevaluated.
  const chi = realCharacterValues(k, j);
  if (chi !== undefined && !s.isComplex && bignumPreferred(ce)) {
    if (s.isSame(1)) return dirichletLAtOne(ce, k, chi);
    const big = bigDirichletL(ce, bigRealOperand(ce, s), k, chi, ce.precision);
    return big === undefined ? undefined : boxBignumApprox(ce, big);
  }

  if (Math.hypot(s.re - 1, s.im) < DIRICHLET_L_NEAR_POLE) {
    const value = dirichletLNearOne(k, j, ce.complex(s.re, s.im));
    if (value !== undefined) return dirichletLResult(ce, value);
  }

  // The Hurwitz terms are of size (k/r)^s; past this |Re s| their exponents
  // make the sum take minutes (a complex character at s = 10⁶), so it declines.
  if (Math.abs(s.re) > DIRICHLET_L_HURWITZ_MAX_ORDER) return undefined;

  // The value is complex and boxed as a machine number, so the terms are
  // computed for a double, not at `ce.precision`: a real s sums bignum
  // Hurwitz values at a fixed working precision (the terms are of size up to
  // k^s and cancel to the result, so the digits of k are added), a complex s
  // the double Hurwitz kernel, as `HurwitzZeta` does at a complex point.
  const total = s.isComplex
    ? dirichletLComplexS(k, j, ce.complex(s.re, s.im))
    : dirichletLRealS(ce, k, j, bigRealOperand(ce, s));
  return total !== undefined &&
    Number.isFinite(total.re) &&
    Number.isFinite(total.im)
    ? boxComplexResult(ce, total, chi !== undefined && !s.isComplex)
    : undefined;
}

/**
 * Digits carried by `dirichletLRealS`: a double's 17 and a guard; the digits
 * the cancelling terms cost are added per call.
 */
const DIRICHLET_L_MACHINE_DIGITS = 17 + 10;

/**
 * Most working digits `dirichletLRealS` takes on. Past it (|s| above about
 * 2000/log₁₀ k) the value stays unevaluated rather than costing seconds.
 */
const DIRICHLET_L_MACHINE_MAX_DIGITS = 2000;

/**
 * k^(−s) Σ_r χ(r) ζ(s, r/k) for a real s and a complex character, to a
 * double's precision: the ζ(s, r/k) are bignum Hurwitz values and the
 * character values bignum cosines and sines, all at a working precision
 * fixed by k and s, not by `ce.precision`. `undefined` when a Hurwitz value
 * cannot be reached.
 */
function dirichletLRealS(
  ce: ComputeEngine,
  k: number,
  j: number,
  s: BigNum
): { re: number; im: number } | undefined {
  // The terms are of size up to k^s (s > 0) and the scale k^(−s) is as large
  // as k^|s| (s < 0): either way the sum cancels by about |s|·log₁₀ k digits.
  const working =
    DIRICHLET_L_MACHINE_DIGITS +
    Math.ceil((Math.abs(s.toNumber()) + 1) * Math.log10(k));
  if (!(working <= DIRICHLET_L_MACHINE_MAX_DIGITS)) return undefined;
  const twoPi = BigDecimal.pi(working).mul(2);
  let re = BigDecimal.ZERO;
  let im = BigDecimal.ZERO;
  for (let r = 1; r <= k; r++) {
    if ((r & 0xff) === 0) checkDeadline(ce._deadlineFrame);
    const q = dirichletCharacterExponent(k, j, r);
    if (q === undefined) continue;
    let zeta: BigNum | undefined;
    try {
      zeta = bigHurwitzZeta(ce, s, [BigInt(r), BigInt(k)], working);
    } catch {
      zeta = undefined;
    }
    if (zeta === undefined) return undefined;
    const angle = twoPi.mul(q[0]).div(q[1], working);
    re = re.add(zeta.mul(angle.cos(working)), working);
    im = im.add(zeta.mul(angle.sin(working)), working);
  }
  const scale = new BigDecimal(k).pow(s.neg(), working); // k^(−s)
  return { re: scale.mul(re).toNumber(), im: scale.mul(im).toNumber() };
}

/**
 * k^(−s) Σ_r χ(r) ζ(s, r/k) for a complex s, on the double Hurwitz kernel;
 * `undefined` when a Hurwitz value declines.
 */
function dirichletLComplexS(
  k: number,
  j: number,
  s: Complex
): { re: number; im: number } | undefined {
  let total = new Complex(0, 0);
  for (let r = 1; r <= k; r++) {
    const q = dirichletCharacterExponent(k, j, r);
    if (q === undefined) continue;
    const zeta = hurwitzZetaComplexWithError(s, new Complex(r / k, 0))?.value;
    if (zeta === undefined) return undefined;
    const angle = (2 * Math.PI * q[0]) / q[1];
    total = total.add(zeta.mul(new Complex(Math.cos(angle), Math.sin(angle))));
  }
  return total.mul(new Complex(k, 0).pow(s.neg()));
}

/**
 * L(1, χ) in closed form for a non-principal REAL character χ mod k, from the
 * class number formula. χ is induced by the primitive character of a
 * fundamental discriminant D, the Kronecker symbol (D/·), with |D| the
 * conductor of χ and the sign of D the parity χ(−1). Then (DLMF 27.9,
 * Davenport, "Multiplicative Number Theory", ch. 6)
 *   L(1, (D/·)) = 2πh / (w·√|D|)  for D < 0 (w = 6, 4, 2 roots of unity for
 *                                  D = −3, −4 and below),
 *   L(1, (D/·)) = 2h·ln ε / √D    for D > 0 (ε > 1 the fundamental unit),
 * with h the class number of Q(√D), and the primes p | k that do not divide
 * D add their Euler factors 1 − (D/p)/p. `DirichletL(3, 2, 1)` is
 * π/(3√3) and the quadratic character mod 5 gives 2·ln φ/√5.
 *
 * `undefined` (the value stays symbolic) for a complex or principal
 * character, or a modulus above `DIRICHLET_L_EXACT_MAX_MODULUS`.
 */
function dirichletLAtOneExact(
  ce: ComputeEngine,
  k: number,
  j: number
): Expression | undefined {
  if (j === 1 || k > DIRICHLET_L_EXACT_MAX_MODULUS) return undefined;
  const chi = realCharacterValues(k, j);
  if (chi === undefined) return undefined;
  const f = realCharacterConductor(k, chi);
  const D = chi[k - 2] * f; // χ(−1)·f; k ≥ 3 for a non-principal character
  // The Euler factors Π (1 − (D/p)/p) of the primes of k that are not in D.
  let num = 1n;
  let den = 1n;
  for (const p of bigPrimeFactors(BigInt(k)).keys()) {
    if (p < 2n || BigInt(f) % p === 0n) continue;
    const symbol = BigInt(kronecker(D, Number(p)));
    num *= p - symbol;
    den *= p;
  }
  if (D < 0) {
    const h = classNumberNegative(D);
    const w = D === -3 ? 6n : D === -4 ? 4n : 2n;
    return ce
      .function('Multiply', [
        ce.number([2n * BigInt(h) * num, w * den]),
        ce.Pi,
        ce.function('Power', [ce.number(-D), ce.number([-1, 2])]),
      ])
      .evaluate();
  }
  const unit = fundamentalUnit(D);
  if (unit === undefined) return undefined;
  const [t, u, norm] = unit;
  // h = L(1, (D/·))·√D / (2 ln ε), a positive integer; the value of L comes
  // from the digamma sum in doubles. Each |ψ(r/k)| is below k/r + 1, so the
  // sum is off by a few units in the last place of Σ (k/r + 1) ≤ k(ln k + 2),
  // and after the division by k (and by the Euler factors, at least 1/5 for
  // k ≤ 1000) L is off by less than 10⁻¹³. Then hReal is off by less than
  // 10⁻¹³·√D/(2 ln ε) ≤ 10⁻¹¹ (ln ε ≥ ln φ, D ≤ 1000): the tolerance of
  // 10⁻⁶ is far wider than the error and far narrower than the distance
  // 1 between two integers. The unit must be the fundamental one: with ε^j
  // in its place hReal would be h/j, an integer whenever j divides h.
  let lValue = 0;
  for (let r = 1; r <= k; r++)
    if (chi[r - 1] !== 0) lValue += chi[r - 1] * digamma(r / k);
  lValue = -lValue / k / (Number(num) / Number(den));
  // ln ε = ln t + ln(1 + u√D/t) − ln 2, with (u√D/t)² = 1 − 4·norm/t²: t and
  // u can pass the range of a double, ln t and 4/t² cannot.
  const tDigits = t.toString().length;
  const tShift = Math.max(0, tDigits - 15);
  const lnT = Math.log(Number(t / 10n ** BigInt(tShift))) + tShift * Math.LN10;
  const tSquared = Number(t) ** 2;
  const lnUnit =
    lnT + Math.log(1 + Math.sqrt(1 - (4 * norm) / tSquared)) - Math.LN2;
  const hReal = (lValue * Math.sqrt(D)) / (2 * lnUnit);
  const h = Math.round(hReal);
  if (!(h >= 1 && Math.abs(hReal - h) < 1e-6)) return undefined;
  const epsilon =
    D === 5 && t === 1n && u === 1n
      ? ce.symbol('GoldenRatio')
      : ce.function('Divide', [
          ce.function('Add', [
            ce.number(t),
            ce.function('Multiply', [
              ce.number(u),
              ce.function('Sqrt', [ce.number(D)]),
            ]),
          ]),
          ce.number(2),
        ]);
  return ce
    .function('Multiply', [
      ce.number([2n * BigInt(h) * num, den]),
      ce.function('Ln', [epsilon]),
      ce.function('Power', [ce.number(D), ce.number([-1, 2])]),
    ])
    .evaluate();
}

/** Largest modulus for which `DirichletL(k, j, 1)` is given in closed form. */
const DIRICHLET_L_EXACT_MAX_MODULUS = 1000;

/**
 * Most continued-fraction steps `fundamentalUnit` takes. The period of the
 * expansion is below 2√D·(ln D + 2) steps (about 500 at D = 1000), so the
 * cap only guards against a D that is not a fundamental discriminant.
 */
const FUNDAMENTAL_UNIT_MAX_STEPS = 100_000;

/** The conductor of a real character mod k given by its values χ(1), …, χ(k): the least f | k with χ periodic mod f on the residues prime to k. */
function realCharacterConductor(k: number, chi: readonly number[]): number {
  for (let f = 1; f <= k; f++) {
    if (k % f !== 0) continue;
    const seen = new Map<number, number>();
    let periodic = true;
    for (let r = 1; r <= k && periodic; r++) {
      const c = chi[r - 1];
      if (c === 0) continue;
      const previous = seen.get(r % f);
      if (previous === undefined) seen.set(r % f, c);
      else if (previous !== c) periodic = false;
    }
    if (periodic) return f;
  }
  return k;
}

/** The Kronecker symbol (D/p) for a prime p. */
function kronecker(D: number, p: number): number {
  if (p === 2) {
    if (D % 2 === 0) return 0;
    const r = ((D % 8) + 8) % 8;
    return r === 1 || r === 7 ? 1 : -1;
  }
  const a = ((D % p) + p) % p;
  if (a === 0) return 0;
  // Euler's criterion: a^((p−1)/2) mod p is 1 or p − 1.
  return modPow(BigInt(a), BigInt((p - 1) / 2), BigInt(p)) === 1n ? 1 : -1;
}

/**
 * The class number h(D) of a negative discriminant D: the number of reduced
 * forms ax² + bxy + cy² with b² − 4ac = D, |b| ≤ a ≤ c, and b ≥ 0 when
 * |b| = a or a = c.
 */
function classNumberNegative(D: number): number {
  let h = 0;
  for (let a = 1; 3 * a * a <= -D; a++) {
    for (let b = -a + 1; b <= a; b++) {
      const n = b * b - D;
      if (n % (4 * a) !== 0) continue;
      const c = n / (4 * a);
      if (c < a) continue;
      if (a === c && b < 0) continue;
      h += 1;
    }
  }
  return h;
}

/**
 * The fundamental unit ε = (t + u√D)/2 > 1 of Q(√D) for a positive
 * fundamental discriminant D > 4, as [t, u, norm] with t² − D·u² = 4·norm,
 * norm = ±1. For D = 376 = 4·94 it is t = 4286590, u = 221064.
 *
 * The integers of Q(√D) are x + y·ω, ω = (σ + √D)/2, σ = D mod 2. The
 * conjugate of ε is ε′ = p − q·ω with q = u and p = (t + σu)/2, and
 * |ε′| = 1/ε, so |ω − p/q| = 1/(εq). That is below 1/(2q²) when ε > 2q,
 * which holds for every D > 5 (t ≥ √(Du² − 4) and u√D add to more than 4u),
 * and then p/q is a convergent of the continued fraction of ω by Legendre's
 * theorem; at D = 5, ε = (1 + √5)/2 comes from the first convergent 1/1. The expansion is
 * walked in exact integers, θ = (P + √D)/Q from P = σ, Q = 2, and the first
 * convergent p/q with (2p − σq)² − D·q² = ±4 has the least q = u, so it gives
 * the fundamental unit (its powers have larger u). `undefined` past
 * `FUNDAMENTAL_UNIT_MAX_STEPS`.
 */
function fundamentalUnit(D: number): [bigint, bigint, number] | undefined {
  let root = Math.floor(Math.sqrt(D));
  while (root * root > D) root -= 1;
  while ((root + 1) * (root + 1) <= D) root += 1;
  const d = BigInt(D);
  const s = BigInt(root); // ⌊√D⌋
  const sigma = d % 2n;
  let P = sigma;
  let Q = 2n;
  // Convergents p/q, from p₋₁/q₋₁ = 1/0 and p₋₂/q₋₂ = 0/1.
  let [p, pPrevious] = [1n, 0n];
  let [q, qPrevious] = [0n, 1n];
  for (let step = 0; step < FUNDAMENTAL_UNIT_MAX_STEPS; step++) {
    if (Q <= 0n) return undefined; // not a reduced expansion: D is not valid
    const a = (P + s) / Q; // ⌊(P + √D)/Q⌋, as √D is irrational
    [p, pPrevious] = [a * p + pPrevious, p];
    [q, qPrevious] = [a * q + qPrevious, q];
    const t = 2n * p - sigma * q;
    const norm = t * t - d * q * q;
    if (t > 0n && (norm === 4n || norm === -4n))
      return [t, q, norm > 0n ? 1 : -1];
    P = a * Q - P;
    Q = (d - P * P) / Q;
  }
  return undefined;
}

/** The values χ(1), …, χ(k) when the character takes only 0 and ±1, else `undefined`. */
function realCharacterValues(k: number, j: number): number[] | undefined {
  const values: number[] = [];
  for (let r = 1; r <= k; r++) {
    const q = dirichletCharacterExponent(k, j, r);
    if (q === undefined) values.push(0);
    else if (q[0] === 0) values.push(1);
    else if (2 * q[0] === q[1]) values.push(-1);
    else return undefined;
  }
  return values;
}

/**
 * L(1, χ) = −(1/k) Σ_r χ(r) ψ(r/k) for a non-principal real χ: the poles of
 * the ζ(s, r/k) cancel (Σ χ(r) = 0) and the constant terms −ψ(r/k) remain.
 */
function dirichletLAtOne(
  ce: ComputeEngine,
  k: number,
  chi: readonly number[]
): Expression | undefined {
  const terms = chi.flatMap((c, i) =>
    c === 0
      ? []
      : [
          ce.function('Multiply', [
            ce.number(c),
            ce.function('Digamma', [ce.number([i + 1, k])]),
          ]),
        ]
  );
  const total = ce
    .function('Multiply', [ce.number([-1, k]), ce.function('Add', terms)])
    .N();
  return isNumber(total) ? total : undefined;
}

/**
 * The nth Bernoulli number as a reduced rational `[num, den]` (den > 0), with
 * the convention B₁ = -1/2, via the recurrence
 * `Bₘ = -1/(m+1) · Σ_{k<m} C(m+1, k)·Bₖ`. Exact rational arithmetic throughout.
 */
function bernoulliNumber(
  n: number,
  deadline: number | undefined
): [bigint, bigint] {
  const B: [bigint, bigint][] = [[1n, 1n]]; // B₀ = 1
  // O(n²) rational steps in the operand VALUE, each on growing bigints:
  // bounded by the step budget, not only by the deadline.
  let steps = 0;
  for (let m = 1; m <= n; m++) {
    let sNum = 0n;
    let sDen = 1n;
    let c = 1n; // binomial C(m+1, k), starting at k = 0
    for (let k = 0; k < m; k++) {
      valueScaledStep('BernoulliB', ++steps, deadline);
      const tNum = c * B[k][0];
      const tDen = B[k][1];
      const g = gcd(sDen, tDen);
      sNum = sNum * (tDen / g) + tNum * (sDen / g);
      sDen = (sDen / g) * tDen;
      [sNum, sDen] = reduceRat(sNum, sDen);
      // C(m+1, k+1) = C(m+1, k) · (m+1-k) / (k+1)
      c = (c * BigInt(m + 1 - k)) / BigInt(k + 1);
    }
    B.push(reduceRat(-sNum, sDen * BigInt(m + 1)));
  }
  return B[n];
}

/**
 * The Euler numbers `[E₀, …, E_n]`. The unsigned values are the Euler zigzag
 * numbers (OEIS A000111), the last entries of the rows of the Seidel–Entringer
 * triangle `T(i, 0) = 0`, `T(i, k) = T(i, k-1) + T(i-1, i-k)` (boustrophedon
 * transform of 1, 0, 0, …); `E_{2m} = (-1)^m · A_{2m}` and odd-index numbers
 * are 0 (DLMF 24.2.6, `sec x = Σ E_{2m} (-1)^m x^{2m}/(2m)!`; OEIS A000111, A122045).
 */
function eulerNumbers(n: number, deadline: number | undefined): bigint[] {
  const E: bigint[] = new Array(n + 1).fill(0n);
  E[0] = 1n;
  let row: bigint[] = [1n];
  let steps = 0;
  for (let i = 1; i <= n; i++) {
    const next: bigint[] = [0n];
    for (let k = 1; k <= i; k++) {
      valueScaledStep('EulerE', ++steps, deadline);
      next.push(next[k - 1] + row[i - k]);
    }
    row = next;
    if (i % 2 === 0) E[i] = (i / 2) % 2 === 0 ? row[i] : -row[i];
  }
  return E;
}

/** The Gaussian rational `(a + b·i)/d`, as `[a, b, d]` with `d > 0`. */
type GaussianRational = [bigint, bigint, bigint];

/**
 * Eₙ(z) at the Gaussian rational `z = (a + b·i)/d`, as its reduced real and
 * imaginary parts, from the Euler numbers and
 * `Eₙ(z) = Σ_k C(n,k)·(E_k/2^k)·(z - 1/2)^{n-k}` (DLMF 24.2.8). With
 * `2z - 1 = w/d` and `w = (2a - d) + 2b·i`, the sum over the common
 * denominator `(2d)ⁿ` has the Gaussian integer numerator
 * `Σ_k C(n,k)·E_k·w^{n-k}·d^k`.
 */
function eulerPolynomialAtGaussian(
  E: readonly bigint[],
  n: number,
  [a, b, d]: GaussianRational
): [[bigint, bigint], [bigint, bigint]] {
  // wPow[j] = wʲ as [re, im].
  const wRe = 2n * a - d;
  const wIm = 2n * b;
  const wPow: [bigint, bigint][] = [[1n, 0n]];
  for (let j = 1; j <= n; j++) {
    const [r, i] = wPow[j - 1];
    wPow.push([r * wRe - i * wIm, r * wIm + i * wRe]);
  }
  let re = 0n;
  let im = 0n;
  let c = 1n; // C(n, k)
  for (let k = 0; k <= n; k++) {
    if (E[k] !== 0n) {
      const f = c * E[k] * d ** BigInt(k);
      re += f * wPow[n - k][0];
      im += f * wPow[n - k][1];
    }
    c = (c * BigInt(n - k)) / BigInt(k + 1);
  }
  const den = (2n * d) ** BigInt(n);
  return [reduceRat(re, den), reduceRat(im, den)];
}

/**
 * The coefficients `[c₀, …, c_n]` of Eₙ(x) as reduced rationals. Euler
 * polynomials are an Appell sequence, `Eₙ(x) = Σ_j C(n,j)·E_{n-j}(0)·x^j`, and
 * `2^m·E_m(0) = Σ_k (-1)^{m-k} C(m,k)·E_k` (DLMF 24.2.8 at x = 0).
 */
function eulerPolynomialCoefficients(
  E: readonly bigint[],
  n: number,
  deadline: number | undefined
): [bigint, bigint][] {
  // t[m] = 2^m·E_m(0), from the rows of Pascal's triangle.
  const t: bigint[] = [];
  let row: bigint[] = [1n];
  let steps = 0;
  for (let m = 0; m <= n; m++) {
    if (m > 0) {
      const next: bigint[] = [1n];
      for (let k = 1; k < m; k++) next.push(row[k - 1] + row[k]);
      next.push(1n);
      row = next;
    }
    let s = 0n;
    for (let k = 0; k <= m; k++) {
      valueScaledStep('EulerE', ++steps, deadline);
      const term = row[k] * E[k];
      s += (m - k) % 2 === 0 ? term : -term;
    }
    t.push(s);
  }
  const out: [bigint, bigint][] = [];
  let c = 1n; // C(n, j)
  for (let j = 0; j <= n; j++) {
    out.push(reduceRat(c * t[n - j], 2n ** BigInt(n - j)));
    c = (c * BigInt(n - j)) / BigInt(j + 1);
  }
  return out;
}

/**
 * A number literal whose parts are rational or float as a Gaussian rational:
 * an exact part as it is, a float part as the decimal it prints as (`0.1` is
 * 1/10), at the full precision of a bignum part. `undefined` for an exact
 * literal with a radical (`√2`, `√2·i`), and for an infinite or NaN value.
 */
function literalAsGaussianRational(
  x: Expression
): GaussianRational | undefined {
  if (!isNumber(x) || x.isFinite !== true) return undefined;
  let re: [bigint, bigint] | undefined;
  let im: [bigint, bigint] | undefined = [0n, 1n];
  if (!x.isComplex) {
    const r = asRational(x);
    if (r !== undefined) re = [BigInt(r[0]), BigInt(r[1])];
    else if (!x.isExact) re = decimalAsRational(String(x.bignumRe ?? x.re));
  } else if (x.isExact) {
    const nv = x.numericValue;
    if (
      !(nv instanceof ExactNumericValue) ||
      nv.radical !== 1 ||
      nv.imRadical !== 1
    )
      return undefined;
    re = [BigInt(nv.rational[0]), BigInt(nv.rational[1])];
    im = [BigInt(nv.imRational[0]), BigInt(nv.imRational[1])];
  } else {
    re = decimalAsRational(String(x.bignumRe ?? x.re));
    im = decimalAsRational(String(x.bignumIm ?? x.im));
  }
  if (re === undefined || im === undefined) return undefined;
  // Over the common denominator, with a positive denominator.
  let [a, b, d] = [re[0] * im[1], im[0] * re[1], re[1] * im[1]];
  if (d < 0n) [a, b, d] = [-a, -b, -d];
  return [a, b, d];
}

/**
 * A decimal string (`-1.25`, `3e-7`) as a reduced rational; `undefined` for
 * another string and for an exponent of more than 1000 in magnitude.
 */
function decimalAsRational(s: string): [bigint, bigint] | undefined {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(s);
  if (m === null) return undefined;
  const exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  if (Math.abs(exp) > 1000) return undefined;
  let num = BigInt(m[2] + (m[3] ?? ''));
  if (m[1] === '-') num = -num;
  return exp >= 0
    ? [num * 10n ** BigInt(exp), 1n]
    : reduceRat(num, 10n ** BigInt(-exp));
}

function sumSquareDigits(k: bigint): bigint {
  return k
    .toString()
    .split('')
    .map((d) => BigInt(d))
    .reduce((sum, d) => sum + d * d, 0n);
}
