/**
 * The values of number literals that `eq()` and `cmp()` compare, with no
 * tolerance. `compare.ts` and `kind-compare.ts` use this module, and
 * `compare.ts` imports `kind-compare.ts`, so it imports neither.
 */

import { BigDecimal } from '../../big-decimal/index.js';
import { fromRaw } from '../../big-decimal/big-decimal.js';
import {
  ExactNumericValue,
  orderExactAgainstInexact,
} from '../numeric-value/exact-numeric-value.js';
import { MachineNumericValue } from '../numeric-value/machine-numeric-value.js';
import type { NumericValue } from '../numeric-value/types.js';
import { MACHINE_PRECISION } from '../numerics/numeric.js';
import { bigRatioToFloat, isBigRational } from '../numerics/rationals.js';
import type { Expression } from '../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isUnorderedSet,
} from './type-guards.js';

/** The number of significant digits that tell any two doubles apart. */
const DIGITS_OF_A_DOUBLE = 17;

/**
 * The real or imaginary part of the number `v`, as a big decimal: a double
 * by its value (`decimalOfDouble()`), any other value rounded to the working
 * precision. So at each precision a number has one value here, whatever it is
 * compared with. Two exact numbers do not come here: `eq()` and `cmp()` compare
 * their exact values, so two different exact numbers can each be equal to one
 * float.
 *
 * A double is the value of a machine computation, and it is compared as it is:
 * at 21 digits, `0.1 + 0.2` in doubles is `0.3000000000000000444…`, which is
 * not `0.3`. A JavaScript number given to the engine is not a double here: it
 * is boxed as the decimal of its shortest digits, so a double `0.1` is greater
 * than `ce.number(0.1)` at 17 digits or more. A big decimal (`.N()` of `π`
 * holds a few guard digits) and an exact number are rounded to the working
 * precision, which is the precision of their values. `undefined` for a part
 * that is not finite.
 *
 * At machine precision, every value is read as a double (`asDouble()`), since
 * its 15 digits are fewer than the 17 of a double: rounded to 15 digits,
 * `14/15` is `0.933333333333333`, which is below the largest double that is
 * less than `14/15`. The rounding to the nearest double keeps the order, so a
 * double that is at most a number is also at most the value read for it.
 *
 * Above machine precision, the binary value of a double is rounded to the
 * working precision too, and this rounding also keeps the order. At 16 digits,
 * two adjacent doubles can then be equal, as two decimals that agree to 16
 * digits are. A number is not read as a double there: `.N()` of `1/7` is
 * `0.1428571428571429`, whose nearest double is not the one of `1/7`, and
 * `1/7` is equal to its `.N()`.
 *
 * `precision` is the working precision of `v`, or the one of its pair
 * (`precisionOfPair()`).
 */
export function valueAtWorkingPrecision(
  v: Expression,
  part: 're' | 'im',
  precision: number = v.engine.precision
): BigDecimal | undefined {
  if (!isNumber(v)) return undefined;
  const nv = v.numericValue;
  const prec = Math.max(precision, MACHINE_PRECISION);
  if (typeof nv === 'number') {
    if (part === 'im') return BigDecimal.ZERO;
    return decimalOfDouble(nv, prec);
  }
  const big = part === 're' ? nv.bignumReAt(prec) : nv.bignumImAt(prec);
  if (big === undefined)
    return decimalOfDouble(part === 're' ? nv.re : nv.im, prec);
  if (!big.isFinite()) return undefined;
  if (prec <= MACHINE_PRECISION)
    return asDouble(big, bigRationalPart(nv, part));
  return big.toPrecision(Math.floor(prec));
}

/** The real or imaginary part of `nv` when it is an exact rational made of
 *  bigints. */
function bigRationalPart(
  nv: NumericValue,
  part: 're' | 'im'
): [bigint, bigint] | undefined {
  if (!(nv instanceof ExactNumericValue)) return undefined;
  if ((part === 're' ? nv.radical : nv.imRadical) !== 1) return undefined;
  const r = part === 're' ? nv.rational : nv.imRational;
  return isBigRational(r) ? r : undefined;
}

/** The double nearest to the finite number `x`, as the decimal of its shortest
 *  digits (`decimalOfDouble()`). A number outside the range of the doubles
 *  (`10^400`, `10^-400`) keeps its value, so that it is not infinite or 0.
 *  `x` is itself rounded, so a rational `r` halfway between two doubles, whose
 *  value is `x`, is converted from its bigints. */
function asDouble(x: BigDecimal, r?: [bigint, bigint]): BigDecimal {
  const d = r !== undefined ? bigRatioToFloat(r[0], r[1]) : x.toNumber();
  if (!Number.isFinite(d) || (d === 0 && !x.isZero()))
    return x.toPrecision(DIGITS_OF_A_DOUBLE);
  return new BigDecimal(d);
}

/**
 * The precision at which both `x` and `y` are read when one of them is a
 * double: the higher of the precisions of their engines, since one double
 * read at two precisions gives two decimals. `undefined` for any other pair:
 * each number is read at the precision of its own engine.
 */
function precisionOfPair(x: Expression, y: Expression): number | undefined {
  if (!isNumber(x) || !isNumber(y)) return undefined;
  if (!isDouble(x.numericValue) && !isDouble(y.numericValue)) return undefined;
  return Math.max(x.engine.precision, y.engine.precision);
}

/**
 * The order of the real or imaginary parts of the numbers `x` and `y` at the
 * working precision (`valueAtWorkingPrecision()`). `undefined` when an operand
 * is not a number, or when its part is not finite.
 *
 * Two doubles are compared as JavaScript numbers, which is faster, at the
 * precisions where their values are in the same order: at machine precision,
 * where they are read by their shortest digits, and from `DIGITS_OF_A_DOUBLE`
 * digits up, which tell them apart.
 */
export function orderOfParts(
  x: Expression,
  y: Expression,
  part: 're' | 'im'
): -1 | 0 | 1 | undefined {
  if (!isNumber(x) || !isNumber(y)) return undefined;
  const precision = precisionOfPair(x, y);
  if (
    precision !== undefined &&
    (precision <= MACHINE_PRECISION || precision >= DIGITS_OF_A_DOUBLE)
  ) {
    const u = doublePart(x.numericValue, part);
    const v = doublePart(y.numericValue, part);
    if (u !== undefined && v !== undefined) {
      if (!Number.isFinite(u) || !Number.isFinite(v)) return undefined;
      return u < v ? -1 : u > v ? 1 : 0;
    }
  }
  const u = valueAtWorkingPrecision(x, part, precision);
  const v = valueAtWorkingPrecision(y, part, precision);
  if (u === undefined || v === undefined) return undefined;
  const c = u.cmp(v);
  return c < 0 ? -1 : c > 0 ? 1 : 0;
}

/** The real or imaginary part of `v` when `v` holds doubles: a machine value,
 *  or a JavaScript number. `undefined` for any other numeric value. */
function doublePart(
  v: number | NumericValue,
  part: 're' | 'im'
): number | undefined {
  if (typeof v === 'number') return part === 're' ? v : 0;
  return v instanceof MachineNumericValue ? v[part] : undefined;
}

/** True when the numbers `x` and `y` have equal values at the working
 *  precision (`orderOfParts()`), part by part. `undefined` when
 *  an operand is not a number, or has a part that is not finite. */
export function equalAtWorkingPrecision(
  x: Expression,
  y: Expression
): boolean | undefined {
  for (const part of ['re', 'im'] as const) {
    const order = orderOfParts(x, y, part);
    if (order === undefined) return undefined;
    if (order !== 0) return false;
  }
  return true;
}

/**
 * True when one of `a` and `b` is an exact real number and the other a float,
 * with different values that are equal at the working precision, as `eq()` and
 * `cmp()` compare them: `1/10` and the double `0.1` at machine precision.
 *
 * False when one of the two is a safe integer, which is ordered exactly beside
 * any number (`provableOrderOfDoubleAndDecimal()`): `w ≥ 1` proves
 * `w > 1 − 10⁻³⁰`.
 */
export function differByRounding(a: Expression, b: Expression): boolean {
  if (!isNumber(a) || !isNumber(b) || a.isExact === b.isExact) return false;
  if (a.isComplex || b.isComplex) return false;
  if (isSafeInteger(a) || isSafeInteger(b)) return false;
  if (equalAtWorkingPrecision(a, b) !== true) return false;
  const [exact, float] = a.isExact ? [a, b] : [b, a];
  const x = exact.numericValue;
  if (!(x instanceof ExactNumericValue)) return false;
  return orderExactAgainstInexact(x, decimalOf(float) ?? float.re) !== 0;
}

/**
 * True when `a` and `b` are two real floats that are equal at the working
 * precision, as `eq()` and `cmp()` compare them: the decimals `0.3` and
 * `0.3000000000000000001` at 17 digits, or two adjacent doubles at 16 digits.
 * Their values, not rounded, can be different.
 *
 * False when one of the two is a safe integer, as for `differByRounding()`.
 */
export function areFloatsEqualOnceRounded(
  a: Expression,
  b: Expression
): boolean {
  if (!isNumber(a) || !isNumber(b) || a.isExact || b.isExact) return false;
  if (a.isComplex || b.isComplex) return false;
  if (isSafeInteger(a) || isSafeInteger(b)) return false;
  return orderOfParts(a, b, 're') === 0;
}

/** True when the value of `x`, not rounded, is an integer that a double holds
 *  with no other integer near it. */
function isSafeInteger(x: Expression): boolean {
  return x.isInteger === true && Number.isSafeInteger(x.re);
}

/**
 * True when `a` and `b` are two inequalities `… + k < 0` (or `≤`) that
 * `isSame()` matches, with constant terms that `differByRounding()`. They are
 * different facts: `y ≥ 0.1` does not prove `y ≥ 1/10`.
 */
export function areInequalitiesApartByRounding(
  a: Expression,
  b: Expression
): boolean {
  if (!isFunction(a) || !isFunction(b)) return false;
  if (a.operator !== 'Less' && a.operator !== 'LessEqual') return false;
  const [p, q] = [a.ops[0], b.ops[0]];
  if (!isFunction(p, 'Add') || !isFunction(q, 'Add')) return false;
  return p.ops.some((x, i) => q.ops[i] && differByRounding(x, q.ops[i]));
}

/**
 * A text that is the same for two numbers of one working precision exactly
 * when they are equal at that precision (`equalAtWorkingPrecision()`), to look
 * up a number by its value. It does not tell whether two numbers of engines
 * with different precisions are equal: the precision at which they are read
 * then depends on the pair (`precisionOfPair()`). `undefined` when `x` is not
 * a number, or has a part that is not finite.
 */
export function keyAtWorkingPrecision(x: Expression): string | undefined {
  if (!isNumber(x)) return undefined;
  const re = valueAtWorkingPrecision(x, 're');
  const im = valueAtWorkingPrecision(x, 'im');
  if (re === undefined || im === undefined) return undefined;
  return `${re} ${im}`;
}

/**
 * True when `a` and `b`, two trees that `same()` matches, have a double at
 * the position of another number with a different value, at a precision where
 * a double is read by its binary value. `same()` compares a double with an
 * exact number as two doubles, whatever the precision, so that it is an
 * equivalence relation: it matches `1/10` and the double `0.1`. `eq()`
 * compares their values, and these two are not equal. The elements of a set
 * literal can be in another order in `b`: they are paired by their hash.
 */
export function pairsUnequalNumbers(a: Expression, b: Expression): boolean {
  if (a === b) return false;
  if (Math.max(a.engine.precision, b.engine.precision) <= MACHINE_PRECISION)
    return false;
  if (isNumber(a) && isNumber(b)) return isUnequalDoublePair(a, b);
  return holdsUnequalPair(a, b, new Map());
}

/** True when one of the number literals `a` and `b` is a double, the other is
 *  not, and their values at the working precision differ. */
function isUnequalDoublePair(
  a: Expression & { numericValue: number | NumericValue },
  b: Expression & { numericValue: number | NumericValue }
): boolean {
  return (
    isDouble(a.numericValue) !== isDouble(b.numericValue) &&
    equalAtWorkingPrecision(a, b) === false
  );
}

/** The walk of `pairsUnequalNumbers()`. `seen` keeps the answer for each pair
 *  of nodes that are not leaves: an expression can hold one node at many
 *  places, and the number of paths to it can grow as 2^depth. */
function holdsUnequalPair(
  a: Expression,
  b: Expression,
  seen: Map<Expression, Map<Expression, boolean>>
): boolean {
  if (a === b) return false;
  // Two elements of a set are paired by their hash, and two different numbers
  // with the same nearest double have one hash, so `isSame()` is asked too.
  if (isNumber(a) && isNumber(b))
    return !a.isSame(b) || isUnequalDoublePair(a, b);
  const functions = isFunction(a) && isFunction(b);
  if (!functions && !(isDictionary(a) && isDictionary(b))) return false;
  let answers = seen.get(a);
  const known = answers?.get(b);
  if (known !== undefined) return known;
  const result = functions
    ? operandsHoldUnequalPair(a, b, seen)
    : valuesHoldUnequalPair(a, b, seen);
  if (answers === undefined) seen.set(a, (answers = new Map()));
  answers.set(b, result);
  return result;
}

function valuesHoldUnequalPair(
  a: Expression,
  b: Expression,
  seen: Map<Expression, Map<Expression, boolean>>
): boolean {
  if (!isDictionary(a) || !isDictionary(b)) return false;
  return a.keys.some((key) => {
    const [x, y] = [a.get(key), b.get(key)];
    return x !== undefined && y !== undefined && holdsUnequalPair(x, y, seen);
  });
}

function operandsHoldUnequalPair(
  a: Expression,
  b: Expression,
  seen: Map<Expression, Map<Expression, boolean>>
): boolean {
  if (!isFunction(a) || !isFunction(b)) return false;
  // A `Range` and the list of its integers can be the same, and hold no
  // double.
  if (a.operator !== b.operator || a.nops !== b.nops) return false;
  // Two lists of doubles: `same()` has compared the doubles.
  if (a._numericStore !== undefined && b._numericStore !== undefined)
    return false;
  if (!isUnorderedSet(a.operator, a.ops) || !isUnorderedSet(b.operator, b.ops))
    return a.ops.some((x, i) => holdsUnequalPair(x, b.ops[i], seen));

  // Each element of `a` is paired with an element of `b` that has its hash
  // and no unequal number. The elements are not compared with `isSame()`: an
  // element can hold a variable of an enclosing binder, which only the walk
  // of `same()` over the whole tree can match.
  const agree = (x: Expression, y: Expression): boolean =>
    x.hash === y.hash && !holdsUnequalPair(x, y, seen);
  let start = 0;
  while (start < a.nops && agree(a.ops[start], b.ops[start])) start += 1;
  if (start === a.nops) return false;
  const byHash = new Map<number, Expression[]>();
  for (const y of b.ops.slice(start)) {
    const bucket = byHash.get(y.hash);
    if (bucket === undefined) byHash.set(y.hash, [y]);
    else bucket.push(y);
  }
  for (const x of a.ops.slice(start)) {
    const bucket = byHash.get(x.hash);
    const i = bucket?.findIndex((y) => agree(x, y)) ?? -1;
    if (i < 0) return true;
    bucket!.splice(i, 1);
  }
  return false;
}

/**
 * True when `a` and `b` are the same tree (`isSame()`) and, with no
 * `tolerance`, no double in one of them is at the position of a number with
 * another value in the other (`pairsUnequalNumbers()`).
 */
export function isSameValueTree(
  a: Expression,
  b: Expression,
  tolerance?: number
): boolean {
  if (!a.isSame(b)) return false;
  if (tolerance !== undefined && tolerance > 0) return true;
  return !pairsUnequalNumbers(a, b);
}

/**
 * The value of the double `d` at the precision `prec`, as a big decimal, or
 * `undefined` when `d` is not finite. Above machine precision, it is the binary
 * value of `d` rounded to `prec` digits: the upper endpoint
 * `0.9333333333333333` of `N(enclosure(14/15))` is the double
 * `0.93333333333333334813…`, which is above `14/15`, although its shortest
 * digits are below. At machine precision, it is the shortest digits of `d`
 * that give `d` again (`0.1`).
 */
function decimalOfDouble(d: number, prec: number): BigDecimal | undefined {
  if (!Number.isFinite(d)) return undefined;
  if (prec <= MACHINE_PRECISION || Number.isSafeInteger(d))
    return new BigDecimal(d);
  return binaryValueOfDouble(d).toPrecision(Math.floor(prec));
}

/**
 * The exact order of `x` and `y` when one is a finite real double and the other
 * a finite real big decimal, at any precision: the double is read by its
 * binary value, and neither number is rounded. `undefined` for any other pair.
 *
 * An exact order compares a double with an exact number by the binary value
 * of the double. It must read the double in the same way beside a decimal:
 * the double nearest to `14/15` is above `14/15`, which is above the decimal
 * of the shortest digits of that double, so the double is above the decimal.
 */
export function orderOfDoubleAndDecimal(
  x: Expression,
  y: Expression
): -1 | 0 | 1 | undefined {
  // The conversion of the double is the costly step, so it is made only when
  // the other number is a decimal.
  const u = finiteDoubleOf(x);
  const decimal = decimalOf(u !== undefined ? y : x);
  if (decimal === undefined) return undefined;
  const d = u ?? finiteDoubleOf(y);
  if (d === undefined) return undefined;
  const c = binaryValueOfDouble(d).cmp(decimal);
  if (c === 0) return 0;
  return c < 0 === (u !== undefined) ? -1 : 1;
}

/**
 * The order of `x` and `y` that a proof can use, when one is a finite real
 * double and the other a finite real big decimal. `undefined` for any other
 * pair.
 *
 * It is the exact order (`orderOfDoubleAndDecimal()`), except for two numbers
 * that are different but equal at the working precision, as `eq()` and `cmp()`
 * compare them:
 * - When the decimal is the value of the double at that precision, `order` is
 *   `0`: every number between the two has this value too.
 * - Otherwise the decimal has more digits than the precision, and `order` is
 *   `undefined`. For a decimal `D` just below the double `h`, `y ≥ h` does not
 *   prove `y > D`, because `h > D` is false at that precision, and `y > D` does
 *   not prove `y > h`, because `y` can be between the two. A proof of `y ≥ D`
 *   from `y ≥ h` is missed.
 *
 * A double that is a safe integer is ordered exactly, as an exact integer is:
 * `w ≥ 1` proves `w > 1 − 10⁻³⁰`.
 */
export function provableOrderOfDoubleAndDecimal(
  x: Expression,
  y: Expression
): { order: -1 | 0 | 1 | undefined } | undefined {
  if (!isNumber(x) || !isNumber(y)) return undefined;
  const order = orderOfDoubleAndDecimal(x, y);
  if (order === undefined) return undefined;
  const isInteger = !isDouble(x.numericValue) && !isDouble(y.numericValue);
  if (isInteger || order === 0 || orderOfParts(x, y, 're') !== 0)
    return { order };
  const [double, decimal] = isDouble(x.numericValue) ? [x, y] : [y, x];
  const value = valueAtWorkingPrecision(double, 're', precisionOfPair(x, y));
  return { order: value?.cmp(decimalOf(decimal)!) === 0 ? 0 : undefined };
}

/** The value of the number literal `x` when it holds a finite real double,
 *  else `undefined`. */
function finiteDoubleOf(x: Expression): number | undefined {
  if (!isNumber(x) || x.isComplex) return undefined;
  const d = doublePart(x.numericValue, 're');
  return d !== undefined && Number.isFinite(d) ? d : undefined;
}

/** The value of the number literal `x` when it holds a finite real big
 *  decimal, else `undefined`. */
function decimalOf(x: Expression): BigDecimal | undefined {
  if (!isNumber(x) || x.isComplex) return undefined;
  const v = x.numericValue;
  if (typeof v === 'number' || v instanceof ExactNumericValue) return undefined;
  return v.bignumRe?.isFinite() ? v.bignumRe : undefined;
}

/** True when the numeric value `v` is a double, or a pair of doubles, that
 *  is not made of safe integers: a machine value, or a JavaScript number. */
function isDouble(v: number | NumericValue): boolean {
  if (typeof v === 'number') return !Number.isSafeInteger(v);
  return (
    v instanceof MachineNumericValue &&
    !(Number.isSafeInteger(v.re) && Number.isSafeInteger(v.im))
  );
}

/** The exact value of the finite double `d`, `m·2^e`, as a big decimal: for
 *  `e < 0` it is `m·5^(−e)·10^e`. */
function binaryValueOfDouble(d: number): BigDecimal {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, d);
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  let mantissa = bits & 0xfffffffffffffn;
  let exponent = -1074;
  if (biased !== 0) {
    mantissa |= 1n << 52n;
    exponent = biased - 1075;
  }
  if (bits >> 63n === 1n) mantissa = -mantissa;
  if (exponent >= 0) return fromRaw(mantissa << BigInt(exponent), 0);
  return fromRaw(mantissa * 5n ** BigInt(-exponent), exponent);
}
