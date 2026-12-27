/**
 * Arithmetic helpers for Quantity expressions.
 *
 * Every function here operates on Quantity expressions (magnitude + unit
 * pairs). The hooks of the value kind `quantity` (`QUANTITY_ARITHMETIC`,
 * `quantity-kind.ts`) call them for `Add`, `Multiply`, `Divide`, `Power`,
 * `Negate`, `Sqrt` and `Root`, and for the arithmetic methods of an
 * expression.
 */

import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { asFloat, hasFloatOperand } from '../boxed-expression/float-result.js';
import {
  isLibraryOperator,
  libraryFn,
  libraryFunction,
} from '../library-shadowing.js';
import { bignumPreferred } from '../boxed-expression/utils.js';
import {
  affineMagnitude,
  boxedToUnitExpression,
  canonicalUnit,
  canonicalUnitFromFactorMap,
  complexFromParts,
  convertQuantity,
  convertWithExactMap,
  decodedUnit,
  partOf,
  isExactConversion,
  exactLinearFactor,
  rationalFactor,
  scaleExactly,
  incompatibleUnits,
  isApproximateMagnitude,
  unitExactlyCancels,
  isSymbolicValue,
  usesExpressionArithmetic,
} from './units.js';
import {
  convertUnit,
  areCompatibleUnits,
  unitConversionCoefficients,
  convertCompoundUnit,
  differenceUnit,
  dimensionsEqual,
  isDimensionless,
  logarithmicExponent,
  compatibleUnitKinds,
  isTemperatureInterval,
  getExpressionScale,
  getExpressionDimension,
  exactUnitConversion,
  flattenUnitFactors,
  cancelUnitFactors,
  unitExpressionFromFactors,
  type UnitExpression,
} from './unit-data.js';
import { gcd } from '../numerics/numeric-bigint.js';
import {
  isMeasurement,
  measurementAdd,
  measurementMultiply,
  measurementDivide,
  measurementNegate,
  measurementPower,
} from './measurement-arithmetic.js';

// ---------------------------------------------------------------------------
// Type guard
// ---------------------------------------------------------------------------

/** A Quantity function expression with guaranteed op1 and op2 access. */
export type QuantityExpr = Expression & {
  readonly op1: Expression;
  readonly op2: Expression;
  readonly ops: ReadonlyArray<Expression>;
};

/** Check if an expression is a Quantity and narrow the type. */
export function isQuantity(expr: Expression): expr is QuantityExpr {
  return isFunction(expr, 'Quantity');
}

// ---------------------------------------------------------------------------
// Internal accessors
// ---------------------------------------------------------------------------

function unitSymbol(q: QuantityExpr): string | null {
  const u = q.op2;
  return isSymbol(u) ? u.symbol : null;
}

/**
 * Convert a (possibly `Measurement`) magnitude expression from its own unit to
 * the target unit, preserving/scaling a `Measurement` error.  Unit conversion
 * is affine (`x → f·x + c`); the linear factor `f = convert(1) − convert(0)`
 * removes any additive offset (so the error scales by `|f|` while the offset
 * shifts the nominal only).  Returns `undefined` if the units are incompatible.
 *
 * A magnitude that has a numeric value (not a `Measurement`, not symbolic)
 * is converted with expression arithmetic only when the conversion keeps an
 * exact value exact (see `exactLinearFactor()`). Otherwise the result is a
 * float, and the conversion is numeric. For two unit symbols, the expression
 * arithmetic reads `f` and `c` from `unitConversionCoefficients()`, which
 * computes them from exact data: the difference `convert(1) − convert(0)` of
 * two floats loses digits for a temperature (`degC → degF` gives
 * `1.7999999999999972`).
 *
 * `approximateSum` is true when a term of the sum is approximate
 * (`isApproximateMagnitude()`). A term converted by a factor with a power of
 * π is then a decimal number, because the sum would keep the π:
 * `(30 ± 1) rad + 90 deg` is `(31.6 ± 1.0) rad`.
 */
function convertMagnitude(
  ce: ComputeEngine,
  mag: Expression,
  opSymbol: string | null,
  opUE: ReturnType<typeof boxedToUnitExpression>,
  targetSymbol: string | null,
  targetUE: ReturnType<typeof boxedToUnitExpression>,
  approximateSum: boolean
): Expression | undefined {
  if (opSymbol && opSymbol === targetSymbol) return mag;
  // The two parts of a complex float are converted as two real magnitudes. The
  // offset of a temperature unit applies to the real part only. When a part is
  // out of the range of a double, the value is converted as a whole below.
  if (
    isNumber(mag) &&
    mag.isComplex &&
    mag.isFinite === true &&
    hasFloatOperand([mag]) &&
    opUE &&
    targetUE
  ) {
    const convert = (
      part: Expression,
      from: UnitExpression,
      to: UnitExpression
    ): Expression | undefined => {
      // At machine precision, a sum of real floats converts them numerically
      if (!bignumPreferred(ce)) {
        const x = convertCompoundUnit(part.re, from, to);
        return x === null ? undefined : asFloat(ce.number(x));
      }
      return convertMagnitude(
        ce,
        part,
        typeof from === 'string' ? from : null,
        from,
        typeof to === 'string' ? to : null,
        to,
        approximateSum
      );
    };
    const re = convert(partOf(mag, 'Real'), opUE, targetUE);
    const im = convert(
      partOf(mag, 'Imaginary'),
      differenceUnit(opUE),
      differenceUnit(targetUE)
    );
    const magnitude = re && im && complexFromParts(mag, re, im);
    if (magnitude) return magnitude;
  }
  if (opUE && targetUE) {
    const factor = exactLinearFactor(mag, opUE, targetUE);
    if (factor) {
      const scaled = scaleExactly(ce, mag, factor);
      return approximateSum && factor.piPower !== 0 ? scaled?.N() : scaled;
    }
  }
  // The nominal value of a `Measurement` is converted as the same number with
  // no error, and its error without the offset of a temperature unit.
  if (isMeasurement(mag) && opUE && targetUE) {
    const convert = (x: Expression, from: UnitExpression, to: UnitExpression) =>
      convertMagnitude(
        ce,
        x,
        typeof from === 'string' ? from : null,
        from,
        typeof to === 'string' ? to : null,
        to,
        approximateSum
      );
    const nominal = convert(mag.op1, opUE, targetUE);
    const error = convert(
      mag.op2,
      differenceUnit(opUE),
      differenceUnit(targetUE)
    );
    if (nominal === undefined || error === undefined) return undefined;
    return libraryFunction<Expression>(ce, 'Measurement', [nominal, error]);
  }
  // A magnitude that is not real is converted with expression arithmetic:
  // the numeric conversion reads `.re`, which drops the imaginary part.
  const numeric = !isMeasurement(mag) && !isSymbolicValue(mag) && mag.im === 0;
  // Above machine precision, the magnitude is converted at the working
  // precision, as `UnitConvert` does: the machine factor `0.01` of `cm → m`
  // converts `1.3 cm` to `0.013000000000000001 m`.
  if (opUE && targetUE) {
    const converted = convertWithExactMap(ce, mag, opUE, targetUE);
    if (converted) return converted;
  }
  // The conversion is numeric only when it is not exact, so the result is a
  // float, also when its value is an integer: `100 cm` converted to `m` is
  // the float `1`.
  const numericResult = (x: number | null) =>
    x === null ? undefined : asFloat(ce.number(x));
  if (targetSymbol && opSymbol) {
    const c0 = convertUnit(0, opSymbol, targetSymbol);
    const c1 = convertUnit(1, opSymbol, targetSymbol);
    if (c0 === null || c1 === null) return undefined;
    if (numeric && !isExactConversion(c0, c1))
      return numericResult(convertUnit(mag.re, opSymbol, targetSymbol));
    const map = unitConversionCoefficients(opSymbol, targetSymbol);
    if (map === null) return undefined;
    return affineMagnitude(ce, mag, map.factor, map.offset);
  }
  if (!opUE || !targetUE) return undefined;
  const c0 = convertCompoundUnit(0, opUE, targetUE);
  const c1 = convertCompoundUnit(1, opUE, targetUE);
  if (c0 === null || c1 === null) return undefined;
  if (numeric && !isExactConversion(c0, c1))
    return numericResult(convertCompoundUnit(mag.re, opUE, targetUE));
  return affineMagnitude(ce, mag, c1 - c0, c0);
}

// The error terms of the `Measurement` combinators multiply a value by the
// square of a zero error, and for an infinite value that product is
// `NaN`: `2 · Quantity(+∞, m)` gave `(+∞ ± NaN) m`. The
// helpers below use the combinators only when an operand is a `Measurement`,
// and plain expression arithmetic otherwise. The sum and the product are
// calls of the library operators (`libraryFn()`): in a program that defines
// a function named `Add` or `Multiply`, a call built by name would be a call
// of that function.

function addMagnitudes(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (ops.some((x) => isMeasurement(x))) return measurementAdd(ce, ops);
  return libraryFn<Expression>(ce, 'Add', ops).evaluate();
}

function multiplyMagnitudes(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  if (ops.some((x) => isMeasurement(x))) return measurementMultiply(ce, ops);
  return libraryFn<Expression>(ce, 'Multiply', ops).evaluate();
}

/** The magnitude `mag` multiplied by the exact factor `k`, a fraction. At
 * machine precision, the two parts of a complex float are multiplied as two
 * real magnitudes: the product of a complex machine number and a fraction
 * rounds the fraction first, so its real part can differ in the last digit
 * from the product of the real magnitude. */
function scaleMagnitude(
  ce: ComputeEngine,
  mag: Expression,
  k: [bigint, bigint]
): Expression | undefined {
  if (k[0] === k[1]) return mag;
  const factor = ce.number(k);
  if (
    !bignumPreferred(ce) &&
    isNumber(mag) &&
    mag.isComplex &&
    mag.isFinite === true &&
    hasFloatOperand([mag])
  ) {
    const re = multiplyMagnitudes(ce, [partOf(mag, 'Real'), factor]);
    const im = multiplyMagnitudes(ce, [partOf(mag, 'Imaginary'), factor]);
    const scaled = re && im && complexFromParts(mag, re, im);
    if (scaled) return scaled;
  }
  return multiplyMagnitudes(ce, [mag, factor]);
}

function divideMagnitudes(
  ce: ComputeEngine,
  num: Expression,
  den: Expression
): Expression | undefined {
  if (isMeasurement(num) || isMeasurement(den))
    return measurementDivide(ce, num, den);
  return num.div(den);
}

// ---------------------------------------------------------------------------
// Quantity arithmetic
// ---------------------------------------------------------------------------

/**
 * Add Quantity expressions.  All operands must be Quantities with
 * compatible dimensions.  The result uses the unit with the largest
 * scale factor (e.g. `m` wins over `cm`, `km` wins over `m`).
 *
 * Temperature readings and differences use `temperatureSum()`.
 *
 * `rawOps`, when given, are the operands as written, one for each operand of
 * `ops`, in order (`undefined` for an operand with no written form). They
 * tell which operands are negated (`Negate(…)`), which matters for a
 * temperature with an offset.
 */
export function quantityAdd(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  rawOps?: ReadonlyArray<Expression | undefined>
): Expression | undefined {
  if (ops.length === 0) return undefined;

  // Collect all Quantity operands with their UnitExpressions and scales
  const quantities: QuantityExpr[] = [];
  const unitExprs: UnitExpression[] = [];
  const scales: (number | null)[] = [];
  for (const op of ops) {
    if (!isQuantity(op)) return undefined; // non-Quantity mixed in
    const unit = decodedUnit(op.op2);
    if (!unit.unit) return undefined;
    quantities.push(op);
    unitExprs.push(unit.unit);
    scales.push(unit.scale);
  }
  if (quantities.length === 0) return undefined;

  if (holdsTemperature(unitExprs)) {
    const negated = negatedTemperatures(
      quantities,
      unitExprs,
      rawOps?.length === ops.length ? rawOps : undefined
    );
    if (isTemperatureSum(unitExprs, negated))
      return temperatureSum(ce, quantities, unitExprs, negated);
  }

  // Find the unit with the largest scale factor
  let bestIdx = 0;
  let bestScale = 0;
  for (let i = 0; i < quantities.length; i++) {
    const s = scales[i];
    if (s === null) return undefined;
    if (s > bestScale) {
      bestScale = s;
      bestIdx = i;
    }
  }

  const bestQ = quantities[bestIdx];
  const targetSymbol = unitSymbol(bestQ);
  const targetUE = unitExprs[bestIdx];

  // Measurement-carrying magnitudes: convert each to the target unit (scaling
  // its error by the conversion factor) then combine with error-propagating
  // addition instead of raw numeric summation. A symbolic or exact magnitude
  // uses the same expression arithmetic, with no error (see
  // `usesExpressionArithmetic()`).
  if (usesExpressionArithmetic(quantities.map((q) => q.op1))) {
    const mags: Expression[] = [];
    const approximateSum = quantities.some((q) =>
      isApproximateMagnitude(q.op1)
    );
    for (let i = 0; i < quantities.length; i++) {
      const q = quantities[i];
      const converted = convertMagnitude(
        ce,
        q.op1,
        unitSymbol(q),
        unitExprs[i],
        targetSymbol,
        targetUE,
        approximateSum
      );
      if (converted === undefined) return undefined;
      mags.push(converted);
    }
    const combined = addMagnitudes(ce, mags);
    if (combined === undefined) return undefined;
    return ce._fn('Quantity', [combined, bestQ.op2]);
  }

  let total = 0;
  for (let i = 0; i < quantities.length; i++) {
    const q = quantities[i];
    const mag = q.op1.re;
    if (mag === undefined) return undefined;

    const opSymbol = unitSymbol(q);

    // Fast path: both are simple symbol units
    if (targetSymbol && opSymbol) {
      if (opSymbol === targetSymbol) {
        total += mag;
      } else {
        const converted = convertUnit(mag, opSymbol, targetSymbol);
        if (converted === null) return undefined;
        total += converted;
      }
      continue;
    }

    // Compound unit path
    const opUE = unitExprs[i];
    if (!opUE || !targetUE) return undefined;
    const converted = convertCompoundUnit(mag, opUE, targetUE);
    if (converted === null) return undefined;
    total += converted;
  }

  // A float magnitude makes the sum a float, also when its value is an
  // integer.
  return ce._fn('Quantity', [asFloat(ce.number(total)), bestQ.op2]);
}

/**
 * Which of the temperatures and differences `quantities` a sum subtracts.
 *
 * No temperature is below 0 K, so a negative number of kelvins is a
 * subtracted temperature: with `u = -(5 degC)`, `20 degC + u` is the
 * difference `20 degC - 5 degC`. The value tells it, not the text. `rawOps`,
 * the operands as written, tell the sign of a magnitude with no known sign
 * (`magnitudeSign()`) and of a reading in `degC` or `degF`, whose magnitude
 * can be negative.
 */
function negatedTemperatures(
  quantities: ReadonlyArray<QuantityExpr>,
  unitExprs: ReadonlyArray<UnitExpression>,
  rawOps: ReadonlyArray<Expression | undefined> | undefined
): boolean[] {
  return quantities.map((q, i) => {
    const sign =
      isTemperatureReading(unitExprs[i]) && !isOffsetReading(q as Expression)
        ? magnitudeSign(isMeasurement(q.op1) ? q.op1.op1 : q.op1)
        : 0;
    return sign === 0 ? isNegatedOperand(rawOps?.[i]) : sign < 0;
  });
}

/**
 * The sign of the magnitude `m` of a temperature in kelvin, or 0 when it is
 * not known. For a symbolic magnitude it is the sign as written: `-x` and
 * `-x - 273.15`, the values of `-quantity(x, K)` and `-quantity(x, degC)`,
 * are negative, and `x + 273.15` is positive. A sum with terms of the two
 * signs has no known sign.
 */
function magnitudeSign(m: Expression, depth = 0): number {
  if (m.isNegative) return -1;
  if (m.isPositive) return 1;
  if (isNumber(m) || depth > 8) return 0;
  if (!isFunction(m) || !isLibraryOperator(m)) return 1;
  const signs = (): number[] => m.ops.map((x) => magnitudeSign(x, depth + 1));
  switch (m.operator) {
    case 'Negate':
    case 'Multiply':
    case 'Divide':
      return signs().reduce((a, b) => a * b, m.operator === 'Negate' ? -1 : 1);
    case 'Add': {
      const [first, ...others] = signs();
      return others.every((x) => x === first) ? first : 0;
    }
    default:
      return 1;
  }
}

// A negated reading in a sum denotes subtraction even when its scale
// has no offset (K or a prefixed kelvin).
export function isTemperatureReading(ue: UnitExpression | null): boolean {
  return (
    typeof ue === 'string' &&
    !isTemperatureInterval(ue) &&
    areCompatibleUnits(ue, 'K')
  );
}

/**
 * True when the operand `op`, as written in a sum, is a negated term: a
 * `Negate(…)`, or a product whose coefficient is a negative real number. The
 * canonical form puts the number coefficient of a product first: `a − b` is
 * `Add(Negate(b), a)`, `a − 2b` is `Add(Multiply(-2, b), a)` and `a − b/2` is
 * `Add(Multiply(-1/2, b), a)`.
 *
 * The negation can also be inside the term: a quotient whose numerator is
 * negated (`a − b/2` with a quantity `b` is `Add(Divide(Negate(b), 2), a)`),
 * or a product with a negated factor (`a + 2·(−b)` is
 * `Add(Multiply(2, Negate(b)), a)`). The term is negated when the number of
 * negations (a `Negate`, a negative real number factor or divisor) is odd.
 */
export function isNegatedOperand(
  op: Expression | undefined,
  depth = 0
): boolean {
  if (op === undefined || depth > 8) return false;
  const isNegativeNumber = (c: Expression | undefined): boolean =>
    c !== undefined && isNumber(c) && c.im === 0 && c.re < 0;
  // A user function named `Negate`, `Divide` or `Multiply` is not a
  // negation: the node is tested by its definition.
  if (!isFunction(op) || !isLibraryOperator(op)) return false;
  if (op.operator === 'Negate') return true;
  if (op.operator === 'Divide')
    return isNegatedOperand(op.op1, depth + 1) !== isNegativeNumber(op.op2);
  if (op.operator !== 'Multiply') return false;
  let negated = false;
  for (const factor of op.ops) {
    if (isNegativeNumber(factor) || isNegatedOperand(factor, depth + 1))
      negated = !negated;
  }
  return negated;
}

/**
 * True when a unit of a sum is a temperature reading or a difference, so
 * that the sum can need `temperatureSumMap()`.
 *
 * A sum of differences with a compound one (`deltaK⋅kW⋅s/J`) has no reading
 * and no offset: it is an ordinary sum, which keeps the compound unit and
 * accepts a scale with no exact value.
 */
export function holdsTemperature(
  unitExprs: ReadonlyArray<UnitExpression>
): boolean {
  return (
    unitExprs.some(
      (ue) => isTemperatureInterval(ue) || isTemperatureReading(ue)
    ) &&
    !(
      unitExprs.every(isTemperatureInterval) &&
      unitExprs.some((ue) => typeof ue !== 'string')
    )
  );
}

/**
 * True when a sum whose units satisfy `holdsTemperature()` follows
 * `temperatureSumMap()`. A sum of readings on scales with no offset, none of
 * them negated (`300 K + 1 mK`), is an ordinary sum.
 */
export function isTemperatureSum(
  unitExprs: ReadonlyArray<UnitExpression>,
  negated: ReadonlyArray<boolean>
): boolean {
  return (
    negated.some(Boolean) ||
    unitExprs.some(
      (u) => isTemperatureInterval(u) || u === 'degC' || u === 'degF'
    )
  );
}

/**
 * The unit of a sum of temperatures, the factor that converts each term to
 * that unit, and the offset to add to the sum of the converted terms.
 *
 * Add readings in kelvin, except when shifting a single reading by
 * intervals. Then keep its scale. A difference of readings uses the
 * positive term's interval scale. Count signs before applying offsets
 * because Add flattens and reorders its operands.
 *
 * The magnitudes already carry their signs. Apply those signs to the
 * offsets too, and sum the offsets exactly before rounding once.
 *
 * `inKelvin` is true when the terms are added in kelvin and no offset of a
 * reading in `degC` or `degF` cancels another one. A sum of floats then
 * converts each of these readings to kelvin before the addition, as
 * `UnitConvert` does, and adds no offset, so that `1.5 K + q` is equal to the
 * sum with the converted `q`. When the offsets cancel (`20.1 degC - 10 degC`),
 * the rounding of the converted readings would show in the difference.
 *
 * The result is `null` when a reading is subtracted from differences only,
 * and `undefined` when a unit has no exact conversion. The runtime of a
 * structured Epsil program uses the same map.
 */
export function temperatureSumMap(
  unitExprs: ReadonlyArray<UnitExpression>,
  negated: ReadonlyArray<boolean>
):
  | {
      unit: string;
      factors: [bigint, bigint][];
      offset: [bigint, bigint];
      inKelvin: boolean;
    }
  | null
  | undefined {
  const readings = unitExprs.filter((ue) => !isTemperatureInterval(ue));
  const positive = unitExprs.filter(
    (ue, i) => !isTemperatureInterval(ue) && !negated[i]
  );
  if (readings.length === 1 && positive.length === 0 && unitExprs.length > 1)
    return null;
  let result = 'K';
  if (readings.length === 0) {
    result = unitExprs.includes('deltaK') ? 'deltaK' : 'deltaF';
  } else if (readings.length === 2 * positive.length) {
    result =
      positive.length === 1 && positive[0] === 'degF' ? 'deltaF' : 'deltaK';
  } else if (readings.length === 1 && typeof positive[0] === 'string') {
    result = positive[0];
  }
  const target =
    result === 'deltaF' ? 'degF' : result === 'deltaK' ? 'K' : result;
  const intervalTarget =
    target === 'degF' ? 'deltaF' : target === 'degC' ? 'deltaK' : target;

  // For intervals use only the slope of the target scale.
  const factors: [bigint, bigint][] = [];
  let offset: [bigint, bigint] = [0n, 1n];
  for (let i = 0; i < unitExprs.length; i++) {
    const ue = unitExprs[i];
    const map = exactUnitConversion(
      ue,
      isTemperatureInterval(ue) ? intervalTarget : target
    );
    if (map === null || map.piPower !== 0) return undefined;
    factors.push(map.factor);
    const [on, od] = map.offset;
    const n = offset[0] * od + (negated[i] ? -on : on) * offset[1];
    const d = offset[1] * od;
    // Reduce the fraction at each term: in a long sum, the numerator and the
    // denominator would each be infinite as a double.
    const g = gcd(n < 0n ? -n : n, d);
    offset = [n / g, d / g];
  }
  const signs = negated.filter(
    (_, i) => unitExprs[i] === 'degC' || unitExprs[i] === 'degF'
  );
  const inKelvin = target === 'K' && signs.every((x) => x === signs[0]);
  return { unit: result, factors, offset, inKelvin };
}

/** The sum of `quantities`, some of them temperatures or differences, by
 * `temperatureSumMap()`. */
function temperatureSum(
  ce: ComputeEngine,
  quantities: ReadonlyArray<QuantityExpr>,
  unitExprs: ReadonlyArray<UnitExpression>,
  negated: ReadonlyArray<boolean>
): Expression | undefined {
  const map = temperatureSumMap(unitExprs, negated);
  if (map === undefined) return undefined;
  if (map === null) {
    const reading = unitExprs.findIndex((ue) => !isTemperatureInterval(ue));
    const interval = unitExprs.findIndex(isTemperatureInterval);
    return incompatibleUnits(
      ce,
      quantities[reading].op2,
      quantities[interval].op2
    );
  }
  const unit = ce.symbol(map.unit, { autoDeclare: false });
  if (map.inKelvin && hasFloat(quantities)) {
    // The magnitude of a subtracted reading is the negated number of degrees
    const flip = (q: QuantityExpr, i: number) =>
      negated[i] && isOffsetReading(q)
        ? (quantityNegateDegrees(ce, q) as QuantityExpr)
        : q;
    const terms = quantities.map(flip);
    if (!terms.some((q) => isSymbolicValue(nominalMagnitude(q)))) {
      for (let i = 0; i < terms.length; i++) {
        if (!isOffsetReading(terms[i])) continue;
        const kelvin = floatInKelvin(ce, terms[i]);
        if (kelvin === undefined) return undefined;
        terms[i] = negated[i]
          ? (quantityNegateDegrees(ce, kelvin) as QuantityExpr)
          : kelvin;
        map.factors[i] = [1n, 1n];
      }
      quantities = terms;
      map.offset = [0n, 1n];
    }
  }
  const { factors, offset } = map;
  const hasOffset = offset[0] !== 0n;

  if (usesExpressionArithmetic(quantities.map((q) => q.op1))) {
    const mags: Expression[] = [];
    for (let i = 0; i < quantities.length; i++) {
      const scaled = scaleMagnitude(ce, quantities[i].op1, factors[i]);
      if (scaled === undefined) return undefined;
      mags.push(scaled);
    }
    if (hasOffset) mags.push(ce.number(offset));
    const combined = addMagnitudes(ce, mags);
    if (combined === undefined) return undefined;
    return ce._fn('Quantity', [combined, unit]);
  }

  let total = 0;
  for (let i = 0; i < quantities.length; i++) {
    const mag = quantities[i].op1.re;
    if (mag === undefined) return undefined;
    const [kn, kd] = factors[i];
    total += kn === kd ? mag : (mag * Number(kn)) / Number(kd);
  }
  if (hasOffset) total += Number(offset[0]) / Number(offset[1]);
  return ce._fn('Quantity', [asFloat(ce.number(total)), unit]);
}

/** The magnitude of `q`, without its error when it is a `Measurement`. */
function nominalMagnitude(q: QuantityExpr): Expression {
  return isMeasurement(q.op1) ? q.op1.op1 : q.op1;
}

/** True when one of `ops` is a float, or a quantity whose magnitude, without
 * its error, is a float. */
function hasFloat(ops: ReadonlyArray<Expression>): boolean {
  return ops.some((x) =>
    hasFloatOperand([isQuantity(x) ? nominalMagnitude(x) : x])
  );
}

/** The reading `q` converted to a float in kelvin by the conversion of
 * `UnitConvert`: both must round in the same way to be equal. */
function floatInKelvin(
  ce: ComputeEngine,
  q: Expression | undefined
): QuantityExpr | undefined {
  const kelvin = ce.symbol('K', { autoDeclare: false });
  const converted = convertQuantity(ce, q, kelvin, false);
  return converted && isQuantity(converted) ? converted : undefined;
}

/**
 * The quantity `q` in kelvin when it is a temperature reading on a scale
 * with an offset (`degC`, `degF`), and `q` itself otherwise; `undefined`
 * when the reading cannot be converted.
 *
 * A product, a quotient, a negation and a power of a reading read the temperature from absolute
 * zero, as the sum of two readings does (`temperatureSum()`):
 * `2 J/K * 100 degC` is `746.3 J`, and `(100 degC)^4` is `(373.15 K)^4`.
 * The number of degrees would give another value on each scale.
 *
 * Only a unit that is the scale itself is a reading. A compound unit
 * (`J/(kg*degC)`, `degC/m`) holds the size of a degree, and a difference
 * (`deltaK`) and a scale with no offset (`K`, `mK`) are unchanged.
 *
 * A product, a quotient, a negation and a power (except the power 1) convert
 * a reading, also when the other operand is a plain number: `2 * 100 degC` is
 * `746.3 K`, so that a weighted mean has one value on every scale.
 *
 * An exact reading stays exact, unless `isFloat` is true: an operand of the
 * operation is a float (`hasFloat()`), and so is the result. The reading is then
 * converted as `UnitConvert` converts it.
 */
export function readingInKelvin(
  ce: ComputeEngine,
  q: QuantityExpr,
  isFloat = hasFloat([q])
): QuantityExpr | undefined {
  const symbol = unitSymbol(q);
  if (symbol === null || symbol === 'K') return q;
  const ue = boxedToUnitExpression(q.op2);
  if (ue === null || !isTemperatureReading(ue)) return q;
  const map = exactUnitConversion(ue, 'K');
  if (map === null || map.piPower !== 0) return undefined;
  if (map.offset[0] === 0n) return q;
  if (isFloat && !isSymbolicValue(nominalMagnitude(q)))
    return floatInKelvin(ce, q);
  const scaled = scaleMagnitude(ce, q.op1, map.factor);
  if (scaled === undefined) return undefined;
  const mag = addMagnitudes(ce, [scaled, ce.number(map.offset)]);
  if (mag === undefined) return undefined;
  const kelvin = ce.symbol('K', { autoDeclare: false });
  return ce._fn('Quantity', [mag, kelvin]) as QuantityExpr;
}

/**
 * True when the unit of `q` has a dimension, or a dimension that is not
 * known. A quantity with a dimensionless unit (`50 percent`, `2 rad`) scales
 * a temperature reading as a plain number does.
 */
function hasDimension(q: QuantityExpr): boolean {
  const dimension = decodedUnit(q.op2).dimension;
  return !dimension || !isDimensionless(dimension);
}

/** True when `q` is a temperature on any scale (`K`, `degC`), and not a
 * difference or a quantity with a compound unit. */
function isTemperature(q: QuantityExpr): boolean {
  return isTemperatureReading(boxedToUnitExpression(q.op2));
}

/** True when the unit of `q` is `degC` or `degF`: a reading on a scale with
 * an offset. */
export function isOffsetReading(q: Expression): q is QuantityExpr {
  if (!isQuantity(q)) return false;
  const symbol = unitSymbol(q);
  return symbol === 'degC' || symbol === 'degF';
}

/**
 * The factors of the plain number of the quantity `q`, whose unit is
 * dimensionless and is not a level: its magnitude, the exact scale of its
 * unit and a power of π (`50 percent` is `50 · 1/100`, `90 deg` is
 * `90 · 1/180 · π`). `undefined` when the unit has a dimension, is a level
 * (`dB`), or has no exact scale.
 *
 * A product or a quotient of a temperature reading in `degC` or `degF` by
 * such quantities scales the temperature in kelvin by these factors, as by a
 * plain number (`quantityMultiply()`, `quantityDivide()`).
 */
function dimensionlessFactors(
  ce: ComputeEngine,
  q: QuantityExpr
): Expression[] | undefined {
  if (hasDimension(q)) return undefined;
  const ue = boxedToUnitExpression(q.op2);
  if (ue === null || logarithmicExponent(ue) !== 0) return undefined;
  const map = exactUnitConversion(ue, 'rad');
  if (map === null || map.offset[0] !== 0n) return undefined;
  const factors = [q.op1];
  const [kn, kd] = map.factor;
  if (kn !== kd) factors.push(ce.number([kn, kd]));
  if (map.piPower !== 0)
    factors.push(
      libraryFn<Expression>(ce, 'Power', [ce.Pi, ce.number(map.piPower)])
    );
  return factors;
}

/**
 * The value `v` of a product, a quotient or a power with no operand that is
 * a reading in `degC` or `degF` (`isOffsetReading()`; the operations that
 * read their readings in kelvin have none), with the unit `degC` or `degF`
 * replaced by the difference `deltaK` or `deltaF`. The degree comes from a
 * compound unit, which holds the size of a degree: `3 degC/m * 2 m` is the
 * difference `6 deltaK`. As a reading, a later product would read it as
 * 279.15 K.
 */
function degreeAsInterval(
  ce: ComputeEngine,
  v: Expression | undefined
): Expression | undefined {
  if (v === undefined || !isQuantity(v)) return v;
  const symbol = unitSymbol(v);
  if (symbol !== 'degC' && symbol !== 'degF') return v;
  const interval = symbol === 'degF' ? 'deltaF' : 'deltaK';
  return ce._fn('Quantity', [
    v.op1,
    ce.symbol(interval, { autoDeclare: false }),
  ]);
}

/**
 * Multiply expressions where at least one is a Quantity.
 * - scalar * Quantity => Quantity with scaled magnitude.
 * - Quantity * Quantity => Quantity with compound unit. A degree left by the
 *   units is a difference (`degreeAsInterval()`).
 * A temperature reading on a scale with an offset is a factor in kelvin
 * (`readingInKelvin()`).
 */
export function quantityMultiply(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression | undefined {
  const scalars: Expression[] = [];
  const quantities: QuantityExpr[] = [];

  for (const op of ops) {
    if (isQuantity(op)) quantities.push(op);
    else scalars.push(op);
  }

  if (quantities.length === 0) return undefined;

  // The dimensionless quantities of the product of one temperature are plain
  // factors (`dimensionlessFactors()`): `100 degC * 50 percent` is a
  // temperature. With the unit `K⋅percent`, a sum would not read it.
  const dimensioned = quantities.filter(hasDimension);
  if (dimensioned.length === 1 && isTemperature(dimensioned[0])) {
    for (const q of quantities.splice(0)) {
      const plain = dimensionlessFactors(ce, q);
      if (plain === undefined) quantities.push(q);
      else scalars.push(...plain);
    }
  }
  const isFloat = hasFloat(ops);
  for (let i = 0; i < quantities.length; i++) {
    const q = readingInKelvin(ce, quantities[i], isFloat);
    if (q === undefined) return undefined;
    quantities[i] = q;
  }
  return degreeAsInterval(ce, multiplyQuantities(ce, scalars, quantities));
}

/** The product of the plain values `scalars` and of `quantities` (at least
 * one), with no rule for a temperature (`quantityMultiply()`). */
function multiplyQuantities(
  ce: ComputeEngine,
  scalars: ReadonlyArray<Expression>,
  quantities: ReadonlyArray<QuantityExpr>
): Expression | undefined {
  // Measurement-carrying magnitudes (or scalars): multiply magnitudes with
  // error-propagating multiplication instead of raw numeric products. A
  // symbolic or exact scalar or magnitude uses the same expression
  // arithmetic, with no error, so that the product stays symbolic or exact
  // (see `usesExpressionArithmetic()`).
  const factors: Expression[] = [...scalars, ...quantities.map((q) => q.op1)];
  if (usesExpressionArithmetic(factors)) {
    const combinedMag = multiplyMagnitudes(ce, factors);
    if (combinedMag === undefined) return undefined;

    if (quantities.length === 1)
      return ce._fn('Quantity', [combinedMag, quantities[0].op2]);

    const unitParts = quantities.map((q) => q.op2);
    const combinedUnit = ce._fn('Multiply', unitParts);
    return simplifyQuantityUnitMeasurement(ce, combinedMag, combinedUnit);
  }

  // Compute scalar product
  let scalarValue = 1;
  for (const s of scalars) {
    const v = s.re;
    if (v === undefined) return undefined;
    scalarValue *= v;
  }

  if (quantities.length === 1) {
    // scalar * Quantity
    const q = quantities[0];
    const mag = q.op1.re;
    if (mag === undefined) return undefined;
    return ce._fn('Quantity', [asFloat(ce.number(scalarValue * mag)), q.op2]);
  }

  // Multiple quantities: multiply magnitudes, combine units
  let totalMag = scalarValue;
  const unitParts: Expression[] = [];
  for (const q of quantities) {
    const mag = q.op1.re;
    if (mag === undefined) return undefined;
    totalMag *= mag;
    unitParts.push(q.op2);
  }

  const combinedUnit =
    unitParts.length === 1 ? unitParts[0] : ce._fn('Multiply', unitParts);

  return simplifyQuantityUnit(ce, totalMag, combinedUnit);
}

/**
 * The negation of the quantity `q`: the magnitude is negated, the unit is
 * kept. A temperature reading on a scale with an offset is negated in kelvin
 * (`readingInKelvin()`): `-(5 degC)` is `-278.15 K`.
 */
export function quantityNegate(
  ce: ComputeEngine,
  q: QuantityExpr
): Expression | undefined {
  const kelvin = readingInKelvin(ce, q);
  return kelvin === undefined ? undefined : quantityNegateDegrees(ce, kelvin);
}

/**
 * The quantity `q` with its magnitude negated and its unit kept, also for a
 * reading in `degC` or `degF`: the term of a sum that `quantityAdd()` reads as
 * negated. A symbolic magnitude has no numeric value (its `.re` is `NaN`), and
 * an exact magnitude (`π`) must stay exact: it is negated with the
 * expression arithmetic of the `Measurement` helpers, with no error.
 */
export function quantityNegateDegrees(
  ce: ComputeEngine,
  q: QuantityExpr
): Expression | undefined {
  if (usesExpressionArithmetic([q.op1])) {
    const negM = measurementNegate(ce, q.op1);
    if (negM !== undefined) return ce._fn('Quantity', [negM, q.op2]);
  }
  return ce._fn('Quantity', [asFloat(ce.number(-q.op1.re)), q.op2]);
}

/**
 * Divide two expressions where at least one is a Quantity. A temperature
 * reading on a scale with an offset is read in kelvin (`readingInKelvin()`):
 * `(20 degC)/(300 degC)` is the ratio of two absolute temperatures,
 * `1/(100 degC)` is `1/(373.15 K)`, and `100 degC / 2` is `186.575 K`. A degree
 * left by the units is a difference (`degreeAsInterval()`).
 */
export function quantityDivide(
  ce: ComputeEngine,
  num: Expression,
  den: Expression
): Expression | undefined {
  // A dimensionless divisor of a temperature is a plain number
  // (`dimensionlessFactors()`), as in a product (`quantityMultiply()`).
  if (isQuantity(num) && isTemperature(num) && isQuantity(den)) {
    const plain = dimensionlessFactors(ce, den);
    if (plain !== undefined) {
      const divisor =
        plain.length === 1 ? plain[0] : multiplyMagnitudes(ce, plain);
      if (divisor === undefined) return undefined;
      den = divisor;
    }
  }
  const isFloat = hasFloat([num, den]);
  const n = isQuantity(num) ? readingInKelvin(ce, num, isFloat) : num;
  const d = isQuantity(den) ? readingInKelvin(ce, den, isFloat) : den;
  if (n === undefined || d === undefined) return undefined;
  return degreeAsInterval(ce, divideQuantities(ce, n, d));
}

/** The quotient of two expressions where at least one is a Quantity, with
 * no rule for a temperature (`quantityDivide()`). */
function divideQuantities(
  ce: ComputeEngine,
  num: Expression,
  den: Expression
): Expression | undefined {
  const numQ = isQuantity(num) ? num : null;
  const denQ = isQuantity(den) ? den : null;

  // Measurement-carrying magnitudes: propagate the error through the division.
  // A symbolic or exact operand or magnitude uses the same expression
  // arithmetic, with no error (see `usesExpressionArithmetic()`). A division
  // by an exact zero is left to the generic `Divide` handler, as on the
  // numeric route below.
  const numValue = numQ ? numQ.op1 : num;
  const denValue = denQ ? denQ.op1 : den;
  if (usesExpressionArithmetic([numValue, denValue])) {
    if (isNumber(denValue) && denValue.isSame(0)) return undefined;
    const result = quantityDivideMeasurement(ce, num, den, numQ, denQ);
    if (result !== undefined) return result;
  }

  if (numQ && denQ) {
    // Quantity / Quantity
    const numMag = numQ.op1.re;
    const denMag = denQ.op1.re;
    if (numMag === undefined || denMag === undefined || denMag === 0)
      return undefined;
    const resultMag = numMag / denMag;

    // Check if units cancel (same dimension → dimensionless scalar)
    const numUnit = decodedUnit(numQ.op2);
    const denUnit = decodedUnit(denQ.op2);
    if (numUnit.unit && denUnit.unit) {
      const numDim = numUnit.dimension;
      const denDim = denUnit.dimension;
      // A level and a ratio (`dB/percent`) do not cancel
      if (
        numDim &&
        denDim &&
        dimensionsEqual(numDim, denDim) &&
        compatibleUnitKinds(numUnit.unit, denUnit.unit)
      ) {
        // Same dimension — convert to common scale and return scalar
        const numScale = numUnit.scale;
        const denScale = denUnit.scale;
        if (numScale !== null && denScale !== null)
          return asFloat(ce.number((numMag * numScale) / (denMag * denScale)));
      }
    }

    // Different dimensions — produce compound unit, then try to simplify
    const resultUnit = ce._fn('Divide', [numQ.op2, denQ.op2]);
    return simplifyQuantityUnit(ce, resultMag, resultUnit);
  }

  if (numQ && !denQ) {
    // Quantity / scalar
    const mag = numQ.op1.re;
    const scalar = den.re;
    if (mag === undefined || scalar === undefined || scalar === 0)
      return undefined;
    return ce._fn('Quantity', [asFloat(ce.number(mag / scalar)), numQ.op2]);
  }

  if (!numQ && denQ) {
    // scalar / Quantity => Quantity with inverted unit
    const scalar = num.re;
    const mag = denQ.op1.re;
    if (scalar === undefined || mag === undefined || mag === 0)
      return undefined;
    const invertedUnit = canonicalUnit(
      ce,
      ce._fn('Power', [denQ.op2, ce.number(-1)])
    );
    return ce._fn('Quantity', [asFloat(ce.number(scalar / mag)), invertedUnit]);
  }

  return undefined;
}

/**
 * Measurement-magnitude counterpart of `quantityDivide`.  Mirrors the four
 * cases (Quantity/Quantity, Quantity/scalar, scalar/Quantity) but combines the
 * magnitudes with error-propagating division.  `num`/`den` may themselves be
 * bare `Measurement` scalars (dimensionless measured quantities).
 */
function quantityDivideMeasurement(
  ce: ComputeEngine,
  num: Expression,
  den: Expression,
  numQ: QuantityExpr | null,
  denQ: QuantityExpr | null
): Expression | undefined {
  if (numQ && denQ) {
    const numMag = numQ.op1;
    const denMag = denQ.op1;

    // Check if units cancel (same dimension → dimensionless measurement)
    const numUnit = decodedUnit(numQ.op2);
    const denUnit = decodedUnit(denQ.op2);
    if (numUnit.unit && denUnit.unit) {
      const numDim = numUnit.dimension;
      const denDim = denUnit.dimension;
      if (
        numDim &&
        denDim &&
        dimensionsEqual(numDim, denDim) &&
        compatibleUnitKinds(numUnit.unit, denUnit.unit)
      ) {
        const numScale = numUnit.scale;
        const denScale = denUnit.scale;
        if (numScale !== null && denScale !== null && denScale !== 0) {
          const ratio = divideMagnitudes(ce, numMag, denMag);
          if (ratio === undefined) return undefined;
          return scaleToUnit(
            ce,
            ratio,
            numUnit.unit,
            denUnit.unit,
            numScale / denScale
          );
        }
      }
    }

    const resultMag = divideMagnitudes(ce, numMag, denMag);
    if (resultMag === undefined) return undefined;
    const resultUnit = ce._fn('Divide', [numQ.op2, denQ.op2]);
    return simplifyQuantityUnitMeasurement(ce, resultMag, resultUnit);
  }

  if (numQ && !denQ) {
    // Quantity / scalar
    const resultMag = divideMagnitudes(ce, numQ.op1, den);
    if (resultMag === undefined) return undefined;
    return ce._fn('Quantity', [resultMag, numQ.op2]);
  }

  if (!numQ && denQ) {
    // scalar / Quantity => Quantity with inverted unit
    const resultMag = divideMagnitudes(ce, num, denQ.op1);
    if (resultMag === undefined) return undefined;
    const invertedUnit = canonicalUnit(
      ce,
      ce._fn('Power', [denQ.op2, ce.number(-1)])
    );
    return ce._fn('Quantity', [resultMag, invertedUnit]);
  }

  return undefined;
}

/** Shallow equality of two `symbol → exponent` factor maps. */
function factorMapsEqual(
  a: Map<string, number>,
  b: Map<string, number>
): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/**
 * Whether a unit symbol occurs more than once in a unit expression
 * (`m·m`, `m^2·m`, `m/m`).  The operator name at index 0 and the numeric
 * exponents of `Power` are skipped.
 */
function hasRepeatedUnitSymbol(ue: UnitExpression): boolean {
  const seen = new Set<string>();
  const walk = (e: UnitExpression): boolean => {
    if (typeof e === 'string') {
      if (seen.has(e)) return true;
      seen.add(e);
      return false;
    }
    return e.slice(1).some((x) => typeof x !== 'number' && walk(x));
  };
  return walk(ue);
}

/**
 * Structurally cancel repeated unit factors in a compound unit expression
 * (e.g. `in/in` → dimensionless, `m·s/in` → `s` after converting `in` to `m`),
 * and collect equal factors into a power (`m·m` → `m^2`, `m^2·m` → `m^3`).
 *
 * Returns `null` when the unit cannot be flattened/cancelled, or when nothing
 * changed — in which case the caller should keep the original boxed unit, as
 * the user wrote it, to avoid churn.  Nothing changed when the unit magnitude
 * scale is 1, the factor map is the same as before, and no unit symbol occurs
 * more than once in the original unit.  The last test is necessary because
 * `m·m` and `m^2` have the same factor map, but only `m^2` has each unit once.
 * The factor maps are compared, not the rebuilt unit: the rebuilt unit is
 * always a quotient of positive powers, so `(m/s)^2` or `kg·m·s^-2` would
 * otherwise be rewritten although nothing cancelled or collected.
 *
 * Otherwise returns the magnitude scale to apply, the rebuilt
 * `UnitExpression` (`null` rebuilt = fully cancelled → dimensionless), and
 * the factor map of the rebuilt unit (unit symbol → exponent).
 */
function cancelCompoundUnit(ue: UnitExpression): {
  magnitudeScale: number;
  rebuilt: UnitExpression | null;
  factors: Map<string, number>;
} | null {
  const flat = flattenUnitFactors(ue);
  if (!flat) return null;
  const cancelled = cancelUnitFactors(flat);
  if (!cancelled) return null;
  const rebuilt = unitExpressionFromFactors(cancelled.factors);
  if (
    cancelled.magnitudeScale === 1 &&
    factorMapsEqual(cancelled.factors, flat) &&
    !hasRepeatedUnitSymbol(ue)
  )
    return null;
  return {
    magnitudeScale: cancelled.magnitudeScale,
    rebuilt,
    factors: cancelled.factors,
  };
}

/**
 * Combine the compound unit of a product or a quotient of quantities. Unit
 * factors with the same dimension cancel (`km/m` → `1000`, `m·s/in`), and a
 * dimensionless unit gives a plain number. The other units are kept in the
 * canonical unit form (see `canonicalUnit()`): a unit is not renamed, so
 * `Multiply(N, m)` stays `N·m` and does not become `J`. Only `UnitSimplify`
 * replaces a compound unit with a named derived unit.
 *
 * `mag` is the result of machine-number arithmetic with a float operand, so
 * the magnitude is boxed as a float, also when its value is an integer.
 */
function simplifyQuantityUnit(
  ce: ComputeEngine,
  mag: number,
  unit: Expression
): Expression {
  const float = (x: number) => asFloat(ce.number(x));
  let ue = boxedToUnitExpression(unit);

  // First, structurally cancel any repeated unit factors that share a
  // dimension (e.g. in/in, m·s/in), so that a fully-cancelled unit collapses
  // to a scalar.
  if (ue) {
    const cancelled = cancelCompoundUnit(ue);
    // The cancellation adds the exponents as machine numbers, and a sum can
    // round to zero although the exact sum is not zero (see
    // `unitExactlyCancels()`). Then the unit did not cancel: it is kept, and
    // the dimension test below, which also uses machine numbers, is skipped.
    if (
      cancelled &&
      cancelled.rebuilt === null &&
      !unitExactlyCancels(ce, unit)
    )
      return ce._fn('Quantity', [float(mag), canonicalUnit(ce, unit)]);
    if (cancelled) {
      mag = mag * cancelled.magnitudeScale;
      if (cancelled.rebuilt === null) return float(mag);
      // A unit name is not a variable: box the rebuilt unit resolve-only, so
      // that a unit name with no definition is not declared in the current
      // scope. The rebuilt unit has exact exponents when the exponents of
      // `unit` are exact: `m^(2/3)·m^(2/3)` is `m^(4/3)`, not
      // `m^1.3333333333333333` (see `canonicalUnitFromFactorMap()`).
      unit =
        canonicalUnitFromFactorMap(ce, cancelled.factors, unit) ??
        ce._resolveOnly(() => ce.expr(cancelled.rebuilt as any));
      ue = boxedToUnitExpression(unit);
    }
  }

  if (ue) {
    const dim = getExpressionDimension(ue);
    if (dim) {
      // Dimensionless result (all exponents zero) → plain scalar. A level
      // (`dB`, `dB·m/m`) is not a number: it stays a quantity.
      if (isDimensionless(dim) && logarithmicExponent(ue) === 0) {
        const scale = getExpressionScale(ue);
        if (scale !== null) return float(mag * scale);
      }
    }
  }
  return ce._fn('Quantity', [float(mag), canonicalUnit(ce, unit)]);
}

/**
 * Measurement-magnitude counterpart of `simplifyQuantityUnit`: the magnitude is
 * a boxed expression (typically a `Measurement`) rather than a raw number, so a
 * unit scale factor is applied with error-propagating multiplication.
 */
function simplifyQuantityUnitMeasurement(
  ce: ComputeEngine,
  mag: Expression,
  unit: Expression
): Expression {
  let ue = boxedToUnitExpression(unit);

  // Structurally cancel repeated unit factors (see `simplifyQuantityUnit`).
  // The magnitude is a boxed (possibly Measurement) value, so the scale is
  // applied with error-propagating multiplication.
  if (ue) {
    const cancelled = cancelCompoundUnit(ue);
    // A unit whose exponents cancel only as machine numbers is kept (see
    // `simplifyQuantityUnit`).
    if (
      cancelled &&
      cancelled.rebuilt === null &&
      !unitExactlyCancels(ce, unit)
    )
      return ce._fn('Quantity', [mag, canonicalUnit(ce, unit)]);
    if (cancelled) {
      mag = scaleToUnit(
        ce,
        mag,
        ue,
        cancelled.rebuilt ?? 'rad',
        cancelled.magnitudeScale
      );
      if (cancelled.rebuilt === null) return mag;
      // Resolve-only, as in `simplifyQuantityUnit`: a unit name is not a
      // variable.
      unit =
        canonicalUnitFromFactorMap(ce, cancelled.factors, unit) ??
        ce._resolveOnly(() => ce.expr(cancelled.rebuilt as any));
      ue = boxedToUnitExpression(unit);
    }
  }

  if (ue) {
    const dim = getExpressionDimension(ue);
    if (dim) {
      // Dimensionless result (all exponents zero) → plain (unitless)
      // magnitude. A level (`dB`, `dB·m/m`) stays a quantity.
      if (isDimensionless(dim) && logarithmicExponent(ue) === 0) {
        const scale = getExpressionScale(ue);
        if (scale !== null) return scaleToUnit(ce, mag, ue, 'rad', scale);
      }
    }
  }
  return ce._fn('Quantity', [mag, canonicalUnit(ce, unit)]);
}

/**
 * The (possibly `Measurement`) magnitude `mag` converted from the unit `from`
 * to the unit `to`. `scale` is the machine number of the conversion factor.
 *
 * The result is exact when the conversion is (`exactLinearFactor()`):
 * `(165 min)/(1 h)` is `11/4`. Another conversion by a rational factor gives
 * the float of the exact value, not the product by the rounded `scale`:
 * `(127 cm)/(5 in)` is the float `10`. A factor with a power of π is applied at
 * the working precision (`(1.1 rad)/(1 deg)`).
 */
function scaleToUnit(
  ce: ComputeEngine,
  mag: Expression,
  from: UnitExpression,
  to: UnitExpression,
  scale: number
): Expression {
  const exact = exactLinearFactor(mag, from, to);
  const linear = exact ?? rationalFactor(from, to);
  if (linear) {
    // A magnitude that is not a number (`π`, `x`, a `Measurement`) is
    // multiplied by the float of the factor, at the working precision.
    const scaled =
      exact || isNumber(mag)
        ? scaleExactly(ce, mag, linear)
        : multiplyMagnitudes(ce, [mag, asFloat(ce.number(linear.factor))]);
    if (scaled) return exact ? scaled : asFloat(scaled);
  }
  if (scale === 1) return mag;
  // The factor of a temperature is the one of the interval, with no offset
  const convert = (x: Expression) =>
    convertWithExactMap(ce, x, differenceUnit(from), differenceUnit(to));
  if (isMeasurement(mag)) {
    const nominal = convert(mag.op1);
    const error = convert(mag.op2);
    if (nominal && error)
      return libraryFunction<Expression>(ce, 'Measurement', [nominal, error]);
  }
  return convert(mag) ?? affineMagnitude(ce, mag, scale, 0);
}

/**
 * Raise a Quantity to a power. A power of a temperature reading on a scale
 * with an offset is a power of the temperature in kelvin
 * (`readingInKelvin()`), and a degree left by the unit is a difference
 * (`degreeAsInterval()`): `(4 degC^2)^(1/2)` is `2 deltaK`. The power 1 is
 * the quantity itself.
 */
export function quantityPower(
  ce: ComputeEngine,
  base: Expression,
  exp: Expression
): Expression | undefined {
  if (!isQuantity(base)) return undefined;
  if (exp.re === 1 && exp.im === 0) return powerOfQuantity(ce, base, exp);
  const kelvin = readingInKelvin(ce, base, hasFloat([base, exp]));
  if (kelvin === undefined) return undefined;
  return degreeAsInterval(ce, powerOfQuantity(ce, kelvin, exp));
}

/** The power of the quantity `base`, with no rule for a temperature
 * (`quantityPower()`). */
function powerOfQuantity(
  ce: ComputeEngine,
  base: QuantityExpr,
  exp: Expression
): Expression | undefined {
  // A symbolic or exact magnitude is raised with the expression arithmetic of
  // the `Measurement` branch, with no error: `Quantity(3, m)^-1` is
  // `Quantity(1/3, m^-1)` and `Quantity(2, m)^(1/2)` is `Quantity(√2, m^(1/2))`
  // (see `usesExpressionArithmetic()`). The exponent is read with it: a
  // float exponent makes the power a float.
  const magIsMeasurement = usesExpressionArithmetic([base.op1, exp]);
  const mag = base.op1.re;
  const n = exp.re;
  // A unit exponent must be a number: `Quantity(3, m)^n` stays unevaluated.
  if (n === undefined || isSymbolicValue(exp)) return undefined;
  if (!magIsMeasurement && mag === undefined) return undefined;

  // Simplify unit exponents: Power(Power(u, a), b) → Power(u, a*b). A root
  // is a power too: the canonical form of `m^(1/2)` is `Sqrt(m)`, and of
  // `m^(1/3)` is `Root(m, 3)`. The product of the exponents is exact for
  // exact exponents: `(m^(1/3))^2` is `m^(2/3)`, not `m^0.6666666666666666`.
  const unit = base.op2;
  let innerBase: Expression | undefined;
  let innerExp: Expression | undefined;
  if (isFunction(unit, 'Power') && isNumber(unit.op2)) {
    innerBase = unit.op1;
    innerExp = unit.op2;
  } else if (isFunction(unit, 'Sqrt')) {
    innerBase = unit.op1;
    innerExp = ce.number([1, 2]);
  } else if (isFunction(unit, 'Root') && isNumber(unit.op2)) {
    innerBase = unit.op1;
    innerExp = ce.function('Divide', [ce.One, unit.op2]).evaluate();
  }
  let resultUnit: Expression;
  if (innerBase && innerExp) {
    const combined = ce.function('Multiply', [innerExp, exp]).evaluate();
    resultUnit = combined.isSame(1)
      ? innerBase
      : ce._fn('Power', [innerBase, combined]);
  } else if (isFunction(unit, 'Power')) {
    resultUnit = ce._fn('Power', [unit, exp]);
  } else {
    resultUnit = n === 1 ? unit : ce._fn('Power', [unit, exp]);
  }
  // The unit takes its canonical form: `(m^(1/2))^-1` is `1/Sqrt(m)`, the
  // tree that the parser gives for `1/m^{1/2}` (see `canonicalUnit()`).
  resultUnit = canonicalUnit(ce, resultUnit);

  if (magIsMeasurement) {
    const poweredMag = measurementPower(ce, base.op1, exp);
    if (poweredMag === undefined) return undefined;
    return ce._fn('Quantity', [poweredMag, resultUnit]);
  }

  return ce._fn('Quantity', [
    asFloat(ce.number(Math.pow(mag!, n))),
    resultUnit,
  ]);
}
