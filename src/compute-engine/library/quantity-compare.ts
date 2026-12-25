import { BigDecimal } from '../../big-decimal/index.js';
import type { Expression } from '../global-types.js';
import { isExactRealLiteral } from '../boxed-expression/constraint-subject.js';
import {
  isAbsentSymbol,
  isCharacter,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  cmp,
  exactConstantOrder,
  isConstantExpression,
  isExactConstantExpression,
  orderOfNumbers,
} from '../boxed-expression/compare.js';
import { isMeasurement } from './measurement-arithmetic.js';
import {
  type DecodedUnit,
  convertWithExactMap,
  decodedUnit,
  describeUnit,
  hasMoreDigitsThanDouble,
} from './units.js';
import {
  type DimensionVector,
  type UnitExpression,
  convertCompoundUnit,
  decimalFraction,
  dimensionsEqual,
  isDimensionless,
  exactUnitConversion,
  logarithmicExponent,
  compatibleUnitKinds,
} from './unit-data.js';

/** How `compareQuantities()` compares two quantities. */
export type QuantityCompareOptions = {
  /** Two values that differ by this amount or less, expressed in the finer
   * of the two units, are a tie. `0` separates any two different values. */
  tolerance: number;
  /** When `true`, two quantities with EXACT magnitudes are compared exactly,
   * with no tolerance, as two exact numbers are compared by `isEqual()`,
   * `isLess()` and the relational operators. When `false` (`is()`), the
   * tolerance applies to them too. A float magnitude is always compared
   * within the tolerance. */
  exact: boolean;
  /** When `true`, a `Measurement` magnitude is compared through its nominal
   * value. When `false`, a `Measurement` magnitude makes the result
   * `undefined`. */
  nominal: boolean;
};

/**
 * The order of the two quantities `a` and `b` by their physical value:
 * `-1` when `a < b`, `0` when they are equal, `1` when `a > b`.
 *
 * One of `a` and `b` can be a number (a number literal, or a constant
 * expression such as `π/6` or `2.5/π`) when the other is a quantity whose
 * unit is dimensionless and not logarithmic: the number is a value with a
 * unit of scale 1 (`quantityOperands()`). So `6 percent` and `0.06` are equal,
 * `180 deg` and `π` are equal, and `6 percent` is less than `0.07`.
 *
 * Returns `undefined` when `a` or `b` is not a `Quantity` (except for the
 * number above), when the two units have different dimensions (`6 W` and
 * `6 m`: they are not equal, see
 * `quantityDimensionsDiffer()`, but they have no order), when a unit is not
 * known, when a magnitude has no real value (a symbol with no value, a
 * complex number, also `1 + 10⁻⁸⁰⁰i`), or when the order cannot be decided.
 *
 * The magnitude of the quantity with the coarser unit is converted to the
 * finer unit (the unit with the smaller scale), and the two numbers are
 * compared there within `tolerance`. So two quantities with the same unit
 * compare as their magnitudes do (`6 W` and `7 W` as `6` and `7`), and the
 * tolerance never hides a difference of one finer unit or more: `1 eV` and
 * `2 eV` are different, also if their difference in joules is `1.6e-19`. The
 * order does not depend on which operand comes first. The conversion applies
 * the offset of a temperature unit (`0 degC` is `273.15 K`).
 *
 * Two EXACT magnitudes (exact number literals, or exact constant
 * expressions such as `π` or `√(10⁶⁰ + 10⁴⁰) − 10³⁰`) are compared first
 * with exact arithmetic, when the unit conversion is exact
 * (`exactUnitConversion()`). Their machine numbers are not used for this:
 * the double of `10⁴⁰⁰` is `Infinity`, and the double of
 * `√(10⁶⁰ + 10⁴⁰) − 10³⁰` loses all its digits by cancellation. With
 * `exact`, the exact order is the answer: `1000 m` and `1 km` are equal,
 * `1 m` and `(1 + 10⁻¹⁶) m` are not.
 *
 * Otherwise the machine numbers decide, within `tolerance`, unless they
 * cannot: a value that is too large for a double, or two converted values
 * whose difference is not larger than the rounding of the conversion. Such
 * a pair is compared with the full representation of the magnitudes (a big
 * decimal number, an exact number), and the result is `undefined` when this
 * is not possible either. A constant expression with a float leaf
 * (`2.5/π`) has the double of its numeric approximation (`.N()`) as its
 * machine number and no fuller representation: when the doubles do not
 * decide, the result is `undefined` (`2.5/π m` and `250/π cm`), except for
 * a tie within a tolerance above 0.
 *
 * Two magnitudes that are not both exact, and that have no more digits than a
 * double, are equal when one of them is a rounded conversion of the other
 * (`isRoundedConversion()`): `1.1 m` and `3.608923884514436 ft` are equal, and
 * so are `180 deg` and `3.141592653589793 rad`. Such a tie is not transitive:
 * two neighboring doubles in one unit are different, and both can be equal to
 * one value in another unit.
 *
 * A big decimal with more digits than its double keeps them. Two magnitudes, of
 * which one is such a big decimal, are equal when one of them is the other one
 * converted and rounded to the working precision
 * (`isConversionAtWorkingPrecision()`): at 21 digits, `1.1 m` is equal to
 * `3.60892388451443569554 ft`, not to `3.6089238845144356956 ft`.
 *
 * The conversion of a float between `rad` and `deg` has a power of π. A
 * machine number in the coarser unit is compared by the doubles only. A big
 * decimal with more digits than its double keeps them: `180 deg` is less than
 * `3.14159265358979323849 rad` (`orderOfBigDecimal()`).
 *
 * With `exact`, two exact magnitudes of logarithmic units with no exact
 * conversion (`dB` and `Np`, whose factor `ln(10)/20` is irrational) are
 * compared by their machine numbers with no tolerance, and a difference within the rounding
 * of the conversion gives `undefined`: `20 dB` and
 * `2302585092994046/10^15 Np` have no known order. The same applies to two big
 * decimals in `dB` and `Np` that both have more digits than their doubles.
 *
 * This function is the one comparison of quantities for every route: the
 * `compare` hook and the `eq` handler of the quantity kind
 * (`QUANTITY_ARITHMETIC` and `quantityEq()`, `quantity-kind.ts`) call it,
 * and the comparison operators, `Max`, `Min`, `Sort`, `Clamp`, the methods
 * `isEqual()`, `isLess()`, … and `is()` reach those through the dispatch of
 * the kinds (`boxed-expression/kind-compare.ts`).
 */
export function compareQuantities(
  a: Expression,
  b: Expression,
  options: QuantityCompareOptions
): -1 | 0 | 1 | undefined {
  const operands = quantityOperands(a, b);
  if (operands === undefined) return undefined;
  return compareMagnitudes(operands, options);
}

/**
 * The order of two values given by their magnitudes and their decoded units,
 * `[aMagnitude, aUnit, bMagnitude, bUnit]`, by the rules of
 * `compareQuantities()`. The `unit` field of each unit is not `null`.
 */
export function compareMagnitudes(
  [aMagnitude, aUnit, bMagnitude, bUnit]: [
    Expression,
    DecodedUnit,
    Expression,
    DecodedUnit,
  ],
  options: QuantityCompareOptions
): -1 | 0 | 1 | undefined {
  const aUE = aUnit.unit!;
  const bUE = bUnit.unit!;

  const aDim = aUnit.dimension;
  const bDim = bUnit.dimension;
  if (!aDim || !bDim || !dimensionsEqual(aDim, bDim)) return undefined;

  // A level (`dB`, `Np`) and a ratio (`percent`) have the same dimension but
  // do not convert into each other (`logarithmicExponent()`): they have no
  // order. Two levels compare by value: `20 dB` is about `2.303 Np`.
  if (!compatibleUnitKinds(aUE, bUE)) return undefined;

  // A measured magnitude is compared by its nominal value, the first
  // operand of the `Measurement`, as the order of the measurement kind
  // compares a measurement (`MEASUREMENT_ARITHMETIC`,
  // `measurement-arithmetic.ts`).
  let aMag = aMagnitude;
  let bMag = bMagnitude;
  if (isMeasurement(aMag) || isMeasurement(bMag)) {
    if (!options.nominal) return undefined;
    if (isMeasurement(aMag)) aMag = aMag.op1;
    if (isMeasurement(bMag)) bMag = bMag.op1;
  }

  if (!isRealMagnitude(aMag) || !isRealMagnitude(bMag)) return undefined;

  // The scales of all the units are positive, so an infinite magnitude is
  // an infinite value of the same sign, whatever the unit. The test is on
  // the expression: the double of a finite value can also be `Infinity`
  // (`10⁴⁰⁰`).
  const aInfinity = aMag.isInfinity === true;
  const bInfinity = bMag.isInfinity === true;
  if (aInfinity || bInfinity) {
    const sa = aInfinity ? Math.sign(aMag.re) : 0;
    const sb = bInfinity ? Math.sign(bMag.re) : 0;
    if (Number.isNaN(sa) || Number.isNaN(sb)) return undefined;
    return sa === sb ? 0 : sa < sb ? -1 : 1;
  }

  const aScale = aUnit.scale;
  const bScale = bUnit.scale;
  if (aScale === null || bScale === null) return undefined;
  // Convert to the finer unit: the unit of `a` when it is the finer one. Two
  // units with one scale (`degC` and `K`) can differ by an offset, whose sum
  // with a float is rounded: the unit is then chosen by its name (`K`), so
  // that the order does not depend on which operand comes first.
  const toUnitOfA =
    aScale < bScale || (aScale === bScale && aUnit.key! < bUnit.key!);

  // With `exact`, two exact levels whose units have no exact conversion
  // (`dB` and `Np`: the factor `ln(10)/20` is irrational) are compared by
  // their doubles, but with no tolerance, and a difference within the
  // rounding of the conversion does not decide: `20 dB` is not equal to
  // `2302585092994046/10^15 Np`, which is larger than `ln(10) Np`. An
  // explicit tolerance applies to them as to any other pair.
  const exactPair = isExactMagnitude(aMag) && isExactMagnitude(bMag);
  const inexactConversion =
    options.exact &&
    exactPair &&
    logarithmicExponent(aUE) !== 0 &&
    exactUnitConversion(aUE, bUE) === null;
  // The conversion of a level has no offset: `0 dB` is `0 Np`. Only an
  // exact zero: `10⁻¹² dB` is not `0 Np`.
  if (
    inexactConversion &&
    [aMag, bMag].every((mag) => mag.is(0, 0) && !isLostValue(mag, 0))
  )
    return 0;

  if (exactPair) {
    const order = orderByConversion(
      aMag,
      aUE,
      bMag,
      bUE,
      toUnitOfA,
      options.exact ? 0 : options.tolerance
    );
    if (order !== undefined) return order;
  }

  // `d` is `a − b`, in the finer of the two units. The conversion of `0` is
  // the offset of the conversion: when the offset cancels the value
  // (`-273.137 degC` is `0.013 K`), the rounding is relative to the offset.
  const x = numericValue(aMag);
  const y = numericValue(bMag);
  if (Number.isNaN(x) || Number.isNaN(y)) return undefined;
  let d = NaN;
  let largest = NaN;
  if (toUnitOfA) {
    const y1 = convertCompoundUnit(y, bUE, aUE);
    const offset = convertCompoundUnit(0, bUE, aUE);
    if (y1 !== null && offset !== null) {
      d = x - y1;
      largest = Math.max(Math.abs(x), Math.abs(y1), Math.abs(offset));
    }
  } else {
    const x1 = convertCompoundUnit(x, aUE, bUE);
    const offset = convertCompoundUnit(0, aUE, bUE);
    if (x1 !== null && offset !== null) {
      d = x1 - y;
      largest = Math.max(Math.abs(x1), Math.abs(y), Math.abs(offset));
    }
  }

  // The doubles do not decide the order when a value is too large for a
  // double, or when the difference is not larger than the rounding of the
  // conversion (`0.3 m` in `dm` is `2.9999999999999996`, not `3`). The
  // full representation of the magnitudes decides then: a big decimal
  // number keeps its digits beyond those of its double. A constant
  // expression with a float leaf (`2.5/π`) has no such representation: two
  // approximations of one value can differ in their last digit, so the
  // order is not known, except as a tie within a tolerance above 0
  // (`.is()`). `2.5/π m < 250/π cm` stays unevaluated.
  // A subnormal double has fewer digits, so its conversion can be far from the
  // other value: it does not decide either. The double of a smaller value is 0
  // (`1e-330 Qm`, which is `1e-300 m`): it decides only when `d` is larger than
  // the smallest normal double converted to the finer unit.
  const scaleRatio = Math.max(aScale, bScale) / Math.min(aScale, bScale);
  const hasLostValue =
    Math.abs(d) <= 2 ** -1022 * scaleRatio &&
    (isLostValue(aMag, x) || isLostValue(bMag, y));
  if (
    !Number.isFinite(d) ||
    Math.abs(d) <= 2 ** -44 * largest ||
    isSubnormal(x) ||
    isSubnormal(y) ||
    hasLostValue
  ) {
    // The rounding of a conversion does not make two equal values different. A
    // big decimal with more digits than its double is first compared with all
    // its digits, when that gives an order.
    // When no exact factor orders two such numbers (`dB` and `Np`), their
    // order is not known.
    const aLong = hasMoreDigitsThanDouble(aMag);
    const bLong = hasMoreDigitsThanDouble(bMag);
    const undecidedByDoubles =
      isInexactConstant(aMag) || isInexactConstant(bMag) || (aLong && bLong);
    const roundedTie =
      Number.isFinite(d) &&
      !exactPair &&
      !undecidedByDoubles &&
      !hasLostValue &&
      (isRoundedConversion(aMag, aUE, bMag, bUE) ||
        isRoundedConversion(bMag, bUE, aMag, aUE));
    if (roundedTie && !aLong && !bLong) return 0;
    if (
      (aLong || bLong) &&
      (isConversionAtWorkingPrecision(aMag, aUE, bMag, bUE) ||
        isConversionAtWorkingPrecision(bMag, bUE, aMag, aUE))
    )
      return 0;
    const order = orderByConversion(
      aMag,
      aUE,
      bMag,
      bUE,
      toUnitOfA,
      options.tolerance
    );
    if (order !== undefined) return order;
    if (!Number.isFinite(d) || inexactConversion) return undefined;
    if (
      (undecidedByDoubles || hasLostValue) &&
      !(options.tolerance > 0 && Math.abs(d) <= options.tolerance)
    )
      return undefined;
    if (roundedTie) return 0;
  }
  if (!inexactConversion && Math.abs(d) <= options.tolerance) return 0;
  return d < 0 ? -1 : 1;
}

/**
 * True when `a` and `b` are two different values because they have
 * different physical dimensions:
 * - two quantities whose units have known dimensions that are not the same:
 *   `6 W` and `6 m`, also `0 m` and `0 s` and `x m` and `6 s`. The dimension
 *   is part of the value, so the magnitudes do not change the answer;
 * - a quantity whose unit has a known dimension that is not
 *   dimensionless, and a number (a number literal, or a constant
 *   expression such as `π` or `2.5/π`): `6 m` and `6`. A number is
 *   dimensionless;
 * - a quantity whose unit has a known dimension, also dimensionless, and
 *   a string, a character or a boolean: `6 m` and `"a"`, `6 percent` and
 *   `True`. Two values of different kinds are different, as a number and a
 *   string are, and a number and a boolean are.
 *
 * So `Equal` is `False` and `NotEqual` is `True` for such a pair. Their
 * order has no meaning, and `compareQuantities()` gives `undefined` for it.
 *
 * False when the dimension of a unit is not known (a symbol that is not in
 * the unit table), when a dimensionless quantity is compared with a number
 * (`6 percent` and `0.06`, `30 deg` and `1`: `compareQuantities()` compares
 * them by their values), and when the magnitude is an absent value,
 * `Missing` (an absent value is not known to be different).
 */
export function quantityDimensionsDiffer(
  a: Expression,
  b: Expression
): boolean {
  const aQuantity = isQuantity(a);
  const bQuantity = isQuantity(b);
  if (!aQuantity && !bQuantity) return false;
  const aDim = aQuantity ? quantityDimension(a) : undefined;
  const bDim = bQuantity ? quantityDimension(b) : undefined;
  if (aDim === null || bDim === null) return false;
  if (aDim !== undefined && bDim !== undefined)
    return !dimensionsEqual(aDim, bDim);
  // One quantity and one other value
  const [dim, other] = aDim !== undefined ? [aDim, b] : [bDim!, a];
  // A string, a character or a boolean is never equal to a quantity,
  // whatever its dimension. A boolean is tested by name.
  if (
    isString(other) ||
    isCharacter(other) ||
    isSymbol(other, 'True') ||
    isSymbol(other, 'False')
  )
    return true;
  if (isDimensionless(dim)) return false;
  // `isConstantExpression()` also accepts a constant symbol that is not a
  // number (`True`), so its type is tested too.
  return (
    isNumber(other) ||
    (isConstantExpression(other) && other.type.matches('number'))
  );
}

/**
 * The unit of a dimensionless value that is not a quantity (a number): the
 * radian. Its scale is exactly 1, with no power of π, and it is the
 * coherent SI unit of a dimensionless value. So `6 percent` compared with
 * the number `0.06` is `6 percent` compared with `0.06 rad`, and
 * `180 deg` compared with `π` is `180 deg` compared with `π rad`.
 */
const SCALE_ONE_UNIT: DecodedUnit = describeUnit('rad');

/**
 * The magnitudes and the decoded units of the two operands of
 * `compareQuantities()`: `[aMagnitude, aUnit, bMagnitude, bUnit]`, or
 * `undefined` when the two operands are not comparable as quantities. The
 * `unit` field of each decoded unit is not `null`.
 *
 * - Two quantities give their magnitudes and their units.
 * - A quantity whose unit is dimensionless and not logarithmic (`percent`,
 *   `deg`, `rad`), and a number (a number literal, or a constant
 *   expression with a number type such as `π`, `π/6` or `2.5/π`): the
 *   number is a value with the unit `SCALE_ONE_UNIT`, whose scale is 1. So
 *   `6 percent` and `0.06` are equal, and `180 deg` and `π` are equal.
 *
 * A unit that the unit table does not know gives `undefined`.
 */
function quantityOperands(
  a: Expression,
  b: Expression
): [Expression, DecodedUnit, Expression, DecodedUnit] | undefined {
  const aQuantity = isQuantity(a);
  const bQuantity = isQuantity(b);
  if (aQuantity && bQuantity) {
    const aUnit = decodedUnit(a.op2);
    const bUnit = decodedUnit(b.op2);
    if (!aUnit.unit || !bUnit.unit) return undefined;
    return [a.op1, aUnit, b.op1, bUnit];
  }
  if (aQuantity === bQuantity) return undefined;
  const [q, other] = aQuantity ? [a, b] : [b, a];
  if (!isFunction(q, 'Quantity')) return undefined;
  if (
    !isNumber(other) &&
    !(isConstantExpression(other) && other.type.matches('number'))
  )
    return undefined;
  const unit = decodedUnit(q.op2);
  // A level (`6 dB`) is not a number (`logarithmicExponent()`)
  if (!unit.unit || logarithmicExponent(unit.unit) !== 0) return undefined;
  const dim = unit.dimension;
  if (!dim || !isDimensionless(dim)) return undefined;
  return aQuantity
    ? [q.op1, unit, other, SCALE_ONE_UNIT]
    : [other, SCALE_ONE_UNIT, q.op1, unit];
}

/** True when `x` is a call of the head `Quantity`, with its two operands. */
function isQuantity(
  x: Expression
): x is Expression & { readonly op1: Expression; readonly op2: Expression } {
  return isFunction(x, 'Quantity');
}

/** The dimension of the unit of the quantity `q`, or `null` when it is not
 * known or when the magnitude of `q` is absent (`Missing`,
 * `isAbsentSymbol()`). */
function quantityDimension(q: Expression): DimensionVector | null {
  if (!isQuantity(q) || isAbsentSymbol(q.op1)) return null;
  return decodedUnit(q.op2).dimension;
}

/** True when `x` is an exact number literal or an exact constant
 * expression (`π`, `√2 + 1`): a value with no rounding. */
function isExactMagnitude(x: Expression): boolean {
  return isExactRealLiteral(x) || isExactConstantExpression(x);
}

/**
 * True when the magnitude `x` can be a real value. A number literal is
 * tested on its full representation (`isComplex`), not on the double of its
 * imaginary part: the double of `10⁻⁸⁰⁰` is `0`. A constant expression,
 * exact or not (`π`, `2.5/π`), is tested on its numeric value in the same
 * way. Another expression must have a real double value.
 */
function isRealMagnitude(x: Expression): boolean {
  if (isNumber(x)) return !x.isComplex && !x.isNaN;
  if (isConstantExpression(x)) {
    const n = x.N();
    return isNumber(n) && !n.isComplex && !n.isNaN;
  }
  return !Number.isNaN(x.re) && x.im === 0;
}

/**
 * The value of the magnitude `x` as a machine number: `NaN` when `x` has
 * no numeric value (a symbol with no value).
 *
 * `.re` is `NaN` for a constant expression (`π`, `1000π`, `2.5/π`), which
 * has a numeric value: its numeric approximation gives it.
 */
function numericValue(x: Expression): number {
  if (Number.isNaN(x.re) && isConstantExpression(x)) return x.N().re;
  return x.re;
}

/**
 * True when the magnitude `yMag`, in the unit `yUnit`, is the magnitude `mag`,
 * in the unit `xUnit`, converted and rounded to a double.
 *
 * A conversion has several usual roundings, which can differ by one or two
 * units in the last place. For `deg` to `rad`:
 * - `x·(π/180)`, with the machine scale of the unit: the one of `UnitConvert`
 *   at machine precision;
 * - `(x·π)/180`, as a program writes it (`x·9/5 + 32` for `degC` to `degF`);
 * - the exact result rounded once;
 * - `N(x·π/180)` at the working precision. At machine precision, it is not
 *   always one of the others: `55π/180` is computed as `11π/36`.
 *
 * `yMag` is a rounded conversion when it is one of them or lies between two of
 * them, so that the values equal to `mag` have no gap. For 180 degrees they
 * are the same double, so the doubles next to it are not equal to `180 deg`.
 *
 * When the exact factor of the conversion is not known (`dB` to `Np`), only the
 * first one applies.
 *
 * False in two cases with a rational factor, because nothing was rounded:
 * - the conversion does not change the magnitude (`m` to `m`, `L` to `dm^3`):
 *   the two magnitudes compare as two numbers without units;
 * - `yMag` is exact: a rounded conversion is a float. So the float
 *   `1000.0000000000001 m`, which rounds to 1 in `km`, is not equal to the
 *   exact `1 km`.
 */
function isRoundedConversion(
  mag: Expression,
  xUnit: UnitExpression,
  yMag: Expression,
  yUnit: UnitExpression
): boolean {
  const map = exactUnitConversion(xUnit, yUnit);
  if (
    map !== null &&
    map.piPower === 0 &&
    (isIdentityConversion(map) || isExactMagnitude(yMag))
  )
    return false;
  const x = numericValue(mag);
  const y = numericValue(yMag);
  const first = convertCompoundUnit(x, xUnit, yUnit);
  if (first === null) return false;
  let conversions = [first];

  if (map !== null) {
    const [n, d] = map.factor;
    const [offsetN, offsetD] = map.offset;
    const offset = Number(offsetN) / Number(offsetD);
    const p = Math.abs(map.piPower);
    const multiply = map.piPower > 0;

    const product = x * Number(n);
    const power = Math.PI ** p;
    conversions.push(
      (multiply ? product * power : product / power) / Number(d) + offset
    );

    // 40 digits: more than twice the digits of a double, whatever the working
    // precision, so that the conversion to a double is the only rounding.
    const digits = 40;
    let numerator = new BigDecimal(x).mul(new BigDecimal(n));
    let denominator = new BigDecimal(d);
    const pi = BigDecimal.pi(digits);
    for (let i = 0; i < p; i++) {
      if (multiply) numerator = numerator.mul(pi);
      else denominator = denominator.mul(pi);
    }
    // The offset is not 0 only when the factor is rational
    if (offsetN !== 0n) {
      const o = new BigDecimal(offsetD);
      numerator = numerator
        .mul(o)
        .add(denominator.mul(new BigDecimal(offsetN)));
      denominator = denominator.mul(o);
    }
    const nearest = numerator.div(denominator, digits).toNumber();
    conversions.push(nearest);

    conversions.push(convertMagnitude(mag, map).N().re);

    // An intermediate value that overflows or underflows gives a conversion
    // that is far from the exact one (`180^140` in `deg^140` to `rad^140`).
    // The rounding of a conversion with an offset is relative to the offset
    // when the sum cancels (`273.17 K` is `0.01999999999998181 degC`).
    const magnitude = Math.max(Math.abs(nearest), Math.abs(offset));
    conversions = conversions.filter(
      (v) => Math.abs(v - nearest) <= 2 ** -44 * magnitude
    );
  }

  return (
    conversions.length > 0 &&
    y >= Math.min(...conversions) &&
    y <= Math.max(...conversions)
  );
}

/**
 * True when the float `yMag`, in the unit `yUnit`, is the magnitude `mag`, in
 * the unit `xUnit`, converted with the exact map and rounded to the working
 * precision, as `UnitConvert` and a sum of quantities convert it. Converting
 * `yMag` back can give another last digit than the one of `mag`.
 *
 * False at machine precision, when the exact map is not known (`dB` to `Np`),
 * and when nothing was rounded: `yMag` is exact, or the conversion does not
 * change the magnitude. False also when `mag` is a constant expression with a
 * float leaf (`2.5/π`).
 */
function isConversionAtWorkingPrecision(
  mag: Expression,
  xUnit: UnitExpression,
  yMag: Expression,
  yUnit: UnitExpression
): boolean {
  if (!isNumber(yMag) || yMag.isExact || isInexactConstant(mag)) return false;
  const converted = convertWithExactMap(mag.engine, mag, xUnit, yUnit);
  if (converted === undefined || converted === mag) return false;
  return orderOf(converted, yMag) === 0;
}

/** True when the double `x` is not zero and is below the smallest normal
 * double. */
function isSubnormal(x: number): boolean {
  return x !== 0 && Math.abs(x) < 2 ** -1022;
}

/** True when the double `x` of the magnitude `mag` is 0 and the magnitude is
 * not (`1e-330`, `π·10⁻³³⁰`). */
function isLostValue(mag: Expression, x: number): boolean {
  if (x !== 0) return false;
  if (isNumber(mag)) return !mag.isSame(0);
  // At machine precision, `.N()` of `π·10⁻³³⁰` is 0 too.
  return isExactConstantExpression(mag)
    ? exactConstantOrder(mag, mag.engine.Zero) !== 0
    : !mag.N().isSame(0);
}

/** True when `x` is a constant expression with a float leaf (`2.5/π`). */
function isInexactConstant(x: Expression): boolean {
  return isConstantExpression(x) && !isExactConstantExpression(x);
}

/**
 * The order of the quantities `aMag aUnit` and `bMag bUnit` with the full
 * representation of the magnitudes, when the conversion between the two
 * units is known exactly (`exactUnitConversion()`). Otherwise `undefined`.
 *
 * The magnitude in the coarser unit is converted to the finer unit (the
 * unit of `a` when `toUnitOfA`), with exact arithmetic. The factor of the
 * conversion is positive, so the order of the converted values is the order
 * of the quantities. Two values within `tolerance` of each other are a tie
 * (see `orderWithin()`). A big decimal in the coarser unit, when the factor has
 * a power of π, is ordered by `orderOfBigDecimal()`, which converts the other
 * magnitude.
 */
function orderByConversion(
  aMag: Expression,
  aUnit: UnitExpression,
  bMag: Expression,
  bUnit: UnitExpression,
  toUnitOfA: boolean,
  tolerance: number
): -1 | 0 | 1 | undefined {
  const [from, fromUnit, to, toUnit] = toUnitOfA
    ? [bMag, bUnit, aMag, aUnit]
    : [aMag, aUnit, bMag, bUnit];
  const map = exactUnitConversion(fromUnit, toUnit);
  if (map === null) return undefined;
  const converted = convertMagnitude(from, map);
  let order: -1 | 0 | 1 | undefined;
  if (map.piPower !== 0 && hasMoreDigitsThanDouble(from)) {
    const inverse = exactUnitConversion(toUnit, fromUnit);
    if (inverse === null) return undefined;
    order = orderWithin(from, to, tolerance, (u, v) =>
      orderOfBigDecimal(u, converted, v, inverse)
    );
  } else order = orderWithin(converted, to, tolerance);
  if (order === undefined || order === 0) return order;
  return toUnitOfA ? (-order as -1 | 1) : order;
}

/** True when the conversion `map` does not change a magnitude (`L` to
 * `dm^3`). */
function isIdentityConversion(
  map: NonNullable<ReturnType<typeof exactUnitConversion>>
): boolean {
  return (
    map.factor[0] === map.factor[1] && map.piPower === 0 && map.offset[0] === 0n
  );
}

/**
 * The magnitude `x` converted to another unit by `map`, the result of
 * `exactUnitConversion()`.
 *
 * The canonical forms of `Multiply` and `Add` fold exact number literals, and
 * keep an exact constant expression exact. A float is not folded at
 * canonicalization: the evaluation computes it. The factor of a conversion
 * between two angle units can have a power of π (`rad` to `deg` is
 * `180·π⁻¹`): the converted value of an exact magnitude is then an exact
 * constant expression (`180·π⁻¹·π` is `180`), which `orderWithin()` compares
 * with enclosures at a raised precision, and the converted value of a float is
 * a constant expression with a float leaf.
 */
function convertMagnitude(
  x: Expression,
  map: NonNullable<ReturnType<typeof exactUnitConversion>>
): Expression {
  if (isIdentityConversion(map)) return x;
  const ce = x.engine;
  const factor =
    map.piPower === 0
      ? [ce.number(map.factor)]
      : [
          ce.number(map.factor),
          ce.function('Power', [ce.Pi, ce.number(map.piPower)]),
        ];
  const converted = ce.function('Add', [
    ce.function('Multiply', [...factor, x]),
    ce.number(map.offset),
  ]);
  return isExactMagnitude(converted) ? converted : converted.evaluate();
}

/**
 * The order of the big decimal `u` and the magnitude `v`, whose units differ by
 * a power of π (`rad` and `deg`). `converted` is `u` in the unit of `v`, and
 * `inverse` converts `v` to the unit of `u`.
 *
 * An exact `v` is converted, not `u`: the converted value stays exact, so the
 * only rounding is the one of `u`. So `180 deg` has the order of `π rad` beside
 * a big decimal in `rad`.
 *
 * Both conversions round when `v` is a float too. The two values are then equal
 * when either one, converted, is equal to the other at the working precision,
 * and the order of the two conversions is the same otherwise.
 *
 * `undefined` when `v` is a constant expression with a float leaf (`2.5/π`).
 */
function orderOfBigDecimal(
  u: Expression,
  converted: Expression,
  v: Expression,
  inverse: NonNullable<ReturnType<typeof exactUnitConversion>>
): -1 | 0 | 1 | undefined {
  const w = convertMagnitude(v, inverse);
  if (isExactMagnitude(v)) return orderOf(u, w);
  if (!isNumber(v)) return undefined;
  const order = orderOf(u, w.N());
  const reverse = orderOf(converted.N(), v);
  if (order === undefined || reverse === undefined) return undefined;
  return order === reverse ? order : 0;
}

/**
 * The order of the two real values `u` and `v`, with no tolerance: two
 * number literals by their values (`orderOfNumbers()`: two exact numbers
 * exactly, a float at the working precision), two exact values of which one is an
 * exact constant expression by enclosures at a raised precision
 * (`exactConstantOrder()`), a float and an exact constant expression as the
 * same two values without units (`cmp()`). Two values within `tolerance` of
 * each other are a tie: `v − tolerance ≤ u ≤ v + tolerance`, with
 * `tolerance` read as the exact decimal number it stands for.
 *
 * `compare` gives the order of `u` and `v`, and of `u` and `v ± tolerance`. A
 * caller replaces it when `u` and `v` are in two units: `tolerance` is then in
 * the unit of `v`.
 */
function orderWithin(
  u: Expression,
  v: Expression,
  tolerance: number,
  compare: (u: Expression, v: Expression) => -1 | 0 | 1 | undefined = orderOf
): -1 | 0 | 1 | undefined {
  const order = compare(u, v);
  if (order === undefined || order === 0 || tolerance === 0) return order;
  const t = decimalFraction(tolerance);
  if (t === null) return undefined;
  const ce = u.engine;
  let bound = ce.function('Add', [v, ce.number(order > 0 ? t : [-t[0], t[1]])]);
  if (!isExactMagnitude(bound)) bound = bound.evaluate();
  const toBound = compare(u, bound);
  if (toBound === undefined) return undefined;
  const within = order > 0 ? toBound <= 0 : toBound >= 0;
  return within ? 0 : order;
}

/** See `orderWithin()`. Two exact numbers are ordered by their exact
 *  values; a float beside a number is ordered at the working precision, as
 *  two numbers without units are (`orderOfNumbers()`). A float beside an
 *  exact constant expression (`3.14159265358979323849` and `π`) has the
 *  order of the same two values without units (`cmp()`).
 *
 *  A constant expression with a float leaf has no order here: it can be the
 *  result of a conversion between angle units of a machine number
 *  (`3.141592653589793 rad` is `180·3.141592653589793/π deg`), which must stay
 *  equal to `180 deg`. So a tie is not transitive across angle units:
 *  `180 deg` is equal to that float and to `π rad`, and the float is less than
 *  `π rad`. A big decimal with more digits than a double is ordered by
 *  `orderOfBigDecimal()`. */
function orderOf(u: Expression, v: Expression): -1 | 0 | 1 | undefined {
  if (isNumber(u) && isNumber(v)) return orderOfNumbers(u, v);
  if (isExactMagnitude(u) && isExactMagnitude(v))
    return exactConstantOrder(u, v);
  if (
    (isNumber(u) && isExactConstantExpression(v)) ||
    (isExactConstantExpression(u) && isNumber(v))
  ) {
    const order = cmp(u, v);
    if (order === '<') return -1;
    if (order === '>') return 1;
    if (order === '=') return 0;
  }
  return undefined;
}
