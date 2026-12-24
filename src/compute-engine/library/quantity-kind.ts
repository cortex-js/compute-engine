import { isForcedOperand } from '../boxed-expression/operand-evaluation.js';
/**
 * The VALUE KIND of the head `Quantity` (`QUANTITY_ARITHMETIC`, the
 * `arithmetic` field of its definition, `QUANTITY_LIBRARY` below), and the
 * definition of the head itself.
 *
 * A `Quantity(magnitude, unit)` is a value of the kind type `quantity`: an
 * opaque type, disjoint from every numeric type, so that the number rules
 * (`x - x` is 0, `x/x` is 1) do not apply to it. It is admitted at the
 * arithmetic operators (through the hooks below) and at the operators that
 * name `quantity` in a parameter (the 24 trigonometric functions, `Abs`, and
 * the operators with a `value` parameter, such as `UnitConvert`), and it is
 * refused at every other operator (`admittedAs: 'none'`): `Floor(2 m)` is an
 * `incompatible-type` error. See `docs/plans/2026-10-26-value-kinds.md`,
 * sections 4.7 and 13.
 *
 * The arithmetic operators reach the hooks through the kind dispatch
 * (`boxed-expression/kind-dispatch.ts`), and the comparisons reach `compare`
 * and the `eq` handler of the definition (`quantityEq()`) through
 * `boxed-expression/kind-compare.ts`. The hooks call the helpers of
 * `quantity-arithmetic.ts` (sums, products, quotients and powers of
 * quantities, with the unit conversions) and `compareQuantities()` of
 * `quantity-compare.ts` (the order after conversion).
 *
 * This module is separate from `units.ts` because the helpers it calls
 * import `units.ts`: the definition of `Quantity` lives here so that
 * `units.ts` does not import them back.
 */

import type {
  ArithmeticDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  KindFold,
  KindOperand,
  KindOperands,
  SymbolDefinitions,
} from '../global-types.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import { awaitedOperandOptions } from '../boxed-expression/utils.js';
import {
  isFunction,
  isInexactOperand,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { holdsKindValue } from '../boxed-expression/residue-class.js';
import {
  isConstantExpression,
  isExactConstantExpression,
  isExactOperand,
} from '../boxed-expression/compare.js';
import {
  type UnitExpression,
  differenceUnit,
  dimensionsEqual,
  getExpressionDimension,
  compatibleUnitKinds,
} from './unit-data.js';
import {
  boxedToUnitExpression,
  cancelledUnitValue,
  canonicalUnit,
  decodedUnit,
  describeUnit,
  incompatibleUnits,
  computedUnit,
  partOf,
  unitArgument,
  unitCallError,
} from './units.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import { isMeasurement } from './measurement-arithmetic.js';
import { refusedEnclosureOperands } from './arithmetic.js';
import {
  isOffsetReading,
  isQuantity,
  type QuantityExpr,
  quantityAdd,
  quantityDivide,
  quantityMultiply,
  quantityNegate,
  quantityPower,
  quantityNegateDegrees,
} from './quantity-arithmetic.js';
import {
  compareMagnitudes,
  compareQuantities,
  quantityDimensionsDiffer,
} from './quantity-compare.js';

/**
 * The 24 trigonometric, hyperbolic and inverse functions. Each one names
 * `quantity` in its parameter: an angle (`Sin(30 deg)`) is folded to
 * radians at canonicalization, and any other quantity (`Sin(2 m)`) is
 * admitted and stays unevaluated. The result of each one is a number
 * (`quantityResultType()`).
 */
const QUANTITY_TRIGONOMETRIC_OPERATORS: ReadonlySet<string> = new Set([
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Sinh',
  'Cosh',
  'Tanh',
  'Coth',
  'Sech',
  'Csch',
  'Arcsin',
  'Arccos',
  'Arctan',
  'Arccot',
  'Arcsec',
  'Arccsc',
  'Arsinh',
  'Arcosh',
  'Artanh',
  'Arcoth',
  'Arsech',
  'Arcsch',
]);

/** `x.N()` under the numeric approximation, else `x`. The hooks make their
 * own result numeric (`ArithmeticContext.numericApproximation`). */
function numericIf(
  x: Expression | undefined,
  numericApproximation: boolean
): Expression | undefined {
  return numericApproximation && x !== undefined ? x.N() : x;
}

/**
 * The quantity that the operand `x` of a sum, a product, a quotient or a
 * power stands for: `x` itself, or the negation of `q` for `x = Negate(q)`,
 * which an operation on operands that are not evaluated receives
 * (`a.mul(b.neg())`). `undefined` when `x` is neither.
 */
function quantityOf(x: Expression): QuantityExpr | undefined {
  if (isQuantity(x)) return x;
  if (!isFunction(x, 'Negate') || !isLibraryOperator(x) || !isQuantity(x.op1))
    return undefined;
  const negated = quantityNegate(x.engine, x.op1);
  return negated !== undefined && isQuantity(negated) ? negated : undefined;
}

/**
 * The quantity that the term `x` of a sum stands for, when `x` is a quantity,
 * a negated term (`Negate(t)`), or a quotient or a product of one such term by
 * values that hold no kind value; `undefined` otherwise. An operation on
 * operands that are not evaluated receives the last three.
 */
function sumTerm(
  ce: ComputeEngine,
  x: Expression,
  depth = 0
): QuantityExpr | undefined {
  if (isQuantity(x)) return x;
  if (depth > 8 || !isFunction(x)) return undefined;
  let value: Expression | undefined;
  if (x.operator === 'Negate') {
    const t = sumTerm(ce, x.op1, depth + 1);
    if (t !== undefined) value = quantityNegate(ce, t);
  } else if (x.operator === 'Divide' && !holdsKindValue(x.op2)) {
    const t = sumTerm(ce, x.op1, depth + 1);
    if (t !== undefined) value = quantityDivide(ce, t, x.op2);
  } else if (x.operator === 'Multiply') {
    const i = x.ops.findIndex((op) => holdsKindValue(op));
    if (i < 0 || x.ops.some((op, j) => j !== i && holdsKindValue(op)))
      return undefined;
    const t = sumTerm(ce, x.ops[i], depth + 1);
    if (t !== undefined)
      value = quantityMultiply(ce, [...x.ops.filter((_, j) => j !== i), t]);
  }
  return value !== undefined && isQuantity(value) ? value : undefined;
}

/**
 * The term `-t` of a sum with the number of degrees of `t` negated, when
 * `written` is `Negate(t)` and `t` is a reading in `degC` or `degF`, a
 * variable or an element of a list (`L[1]`) that holds one. The difference
 * `20.1 degC - t` adds the magnitudes as they are and cancels the two offsets
 * exactly; `term`, the value of `-t` in kelvin, is rounded for a float.
 *
 * `t` is evaluated again, after the other terms of the sum: `undefined` when
 * that can have an effect, or when the value is not the one that `term` holds
 * (another term assigned the variable).
 */
function subtractedReading(
  term: QuantityExpr,
  written: Expression | undefined
): QuantityExpr | undefined {
  if (
    written === undefined ||
    !isFunction(written, 'Negate') ||
    !isLibraryOperator(written)
  )
    return undefined;
  const t = written.op1;
  const isElement =
    isFunction(t, 'At') &&
    isLibraryOperator(t) &&
    t.ops.every(isSymbolOrNumber);
  if (!isQuantity(t) && !isSymbol(t) && !isElement) return undefined;
  if (!isTransitivelyPure(t)) return undefined;
  const reading = t.evaluate();
  if (!isOffsetReading(reading)) return undefined;
  const ce = term.engine;
  const kelvin = quantityNegate(ce, reading);
  if (kelvin === undefined || !isQuantity(kelvin)) return undefined;
  // Two numbers can differ in precision only (`.N()`). Two measurements with
  // the same nominal value can have different errors.
  const [a, b] = [kelvin.op1, term.op1];
  const isSameNumber = isNumber(a) && isNumber(b) && a.re === b.re;
  if (!isSameNumber && !kelvin.isSame(term)) return undefined;
  const negated = quantityNegateDegrees(ce, reading);
  return negated !== undefined && isQuantity(negated) ? negated : undefined;
}

function isSymbolOrNumber(x: Expression): boolean {
  return isSymbol(x) || isNumber(x);
}

/**
 * A key for the physical dimension of the unit of the quantity `q`, or
 * `undefined` when the unit or its dimension is not known. Two quantities
 * with the same key have units of the same dimension (`m` and `cm`, `K` and
 * `degC`).
 */
function dimensionKey(q: Expression): string | undefined {
  if (!isQuantity(q)) return undefined;
  return decodedUnit(q.op2).dimensionKey ?? undefined;
}

/**
 * The folds of the `add` hook: one fold for each group of two or more
 * quantities whose units have the same dimension, in the order of the
 * first quantity of each group (`sumTerm()`). The other
 * operands are not folded: the
 * dispatch sums them as one sub-sum beside the quantities, so
 * `x + 2 m + 3 m` is `x + 5 m`, and `x + 2 m + 3 m + 4 s` is
 * `x + 5 m + 4 s`. When every operand is a quantity with a known dimension
 * and there are two dimensions, the one fold of every operand is an
 * `incompatible-type` error: `2 m + 3 m + 4 s` has no value.
 *
 * The sum of a group is the sum of `quantityAdd()`: in the unit with the
 * largest scale (`2 m + 30 cm` is `2.3 m`), and in interval units for a
 * temperature difference (`20 degC − 5 degC` is `15 deltaK`). The operands
 * as written (`ops.written`) tell a difference from a sum for a temperature
 * with a symbolic magnitude: `a − b` is canonically `Add(Negate(b), a)`. The
 * sign of the value tells it for the others (`quantityAdd()`).
 */
function quantityAddFolds(
  ce: ComputeEngine,
  ops: KindOperands,
  numericApproximation: boolean
): ReadonlyArray<KindFold> | undefined {
  const groups = new Map<string, number[]>();
  const terms = ops.evaluated.map((x) => sumTerm(ce, x));
  terms.forEach((term, i) => {
    const key = term === undefined ? undefined : dimensionKey(term);
    if (key === undefined) return;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [i]);
    else group.push(i);
  });
  // Quantities of two dimensions have no sum (`5 m + 3 s`): the sum is the
  // `incompatible-type` error of a conversion from the unit of the first
  // quantity of the second group to the unit of the first quantity of the
  // first group. Only when every operand is a quantity whose unit has a
  // known dimension: another operand (`x`, a number) can hold a value that
  // makes the sum valid, so `x + 2 m + 3 s` stays a sum. An exact 0 (the
  // value of `x` at 0) is not such an operand: the dispatch drops it.
  let grouped = 0;
  for (const indices of groups.values()) grouped += indices.length;
  const zeros = ops.evaluated.filter(
    (x) => isNumber(x) && x.isExact && x.isSame(0)
  ).length;
  if (groups.size > 1 && grouped + zeros === terms.length) {
    const [a, b] = [...groups.values()].map((g) => terms[g[0]]!);
    return [
      {
        value: incompatibleUnits(ce, b.op2, a.op2),
        operands: terms.map((_, i) => i),
      },
    ];
  }
  const folds: KindFold[] = [];
  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    const values: Expression[] = [];
    const written: (Expression | undefined)[] = [];
    for (const i of indices) {
      const term = terms[i]!;
      values.push(subtractedReading(term, ops.written[i]) ?? term);
      written.push(ops.written[i]);
    }
    const value = quantityAdd(ce, values, written);
    if (value === undefined) continue;
    folds.push({
      value: numericIf(value, numericApproximation)!,
      operands: indices,
    });
  }
  return folds;
}

/**
 * True when the `multiply` hook folds the operand `x` into the product of
 * the quantities: a quantity, a measurement (it becomes the magnitude, or a
 * factor of it: `Quantity(2, m) · Measurement(3, 0.1)` is
 * `Quantity(Measurement(6, 0.2), m)`), or an operand that holds no value
 * of a kind (a number, a constant, a symbol: `x · 3 m` is `3x m`).
 */
function isMultiplyOperand(x: Expression): boolean {
  return quantityOf(x) !== undefined || isMeasurement(x) || !holdsKindValue(x);
}

/**
 * The fold of the `multiply` hook: every quantity and every operand that
 * `isMultiplyOperand()` accepts, in one fold, when there is at least one
 * quantity and at least two such operands. The product is the product of
 * `quantityMultiply()`: the magnitudes are multiplied and the units are
 * combined. A product whose unit is dimensionless is a plain number, which
 * the dispatch puts with the other numeric factors:
 * `Quantity(6, m) · Quantity(1, 1/m) · 2` is `12`.
 */
function quantityMultiplyFolds(
  ce: ComputeEngine,
  ops: KindOperands,
  numericApproximation: boolean
): ReadonlyArray<KindFold> | undefined {
  const indices: number[] = [];
  let quantities = 0;
  ops.evaluated.forEach((x, i) => {
    if (!isMultiplyOperand(x)) return;
    if (quantityOf(x) !== undefined) quantities += 1;
    indices.push(i);
  });
  if (quantities === 0 || indices.length < 2) return undefined;
  const value = quantityMultiply(
    ce,
    indices.map((i) => quantityOf(ops.evaluated[i]) ?? ops.evaluated[i])
  );
  if (value === undefined) return undefined;
  return [
    { value: numericIf(value, numericApproximation)!, operands: indices },
  ];
}

/**
 * The operand `x` of a comparison, with an evaluated magnitude when it is a
 * quantity whose magnitude is an expression with no unknowns that is not a
 * number literal or an exact constant: `Quantity(1.5 + 0.5, m)` is
 * `Quantity(2, m)`, and `Quantity(k, m)` is `Quantity(2, m)` when the value
 * of `k` is `2`. The nominal value of a measured magnitude decides for the
 * measurement. A constant expression that is not a quantity (the number beside
 * `6 percent`) is evaluated in the same way. Otherwise `x`.
 */
function withEvaluatedMagnitude(x: Expression): Expression {
  if (!isQuantity(x))
    return isConstantExpression(x) && !isExactConstant(x) ? x.evaluate() : x;
  const m = x.op1;
  const nominal = isMeasurement(m) ? m.op1 : m;
  if (
    isNumber(nominal) ||
    nominal.unknowns.length > 0 ||
    isExactConstant(nominal)
  )
    return x;
  const value = m.evaluate();
  return value === m ? x : x.engine._fn('Quantity', [value, x.op2]);
}

/**
 * True when `x` is an exact constant expression whose value is exact too.
 * `isExactConstantExpression()` reads only the leaves: `3·N(1/3)` has exact
 * leaves, but its value is the float `0.999…`, which is less than 1.
 */
function isExactConstant(x: Expression): boolean {
  return isExactConstantExpression(x) && isExactOperand(x);
}

/**
 * The value of the operand `x` of a comparison: its exact value
 * (`x.exact()`, which evaluates the operand as written again without the
 * numeric approximation under `.N()`) when that is a quantity, a number
 * literal or an exact constant expression (`π`), else its value. So under
 * `.N()`, `Quantity(1 + 10⁻³⁰, m)` is compared with its exact magnitude,
 * and `1 m < (1 + 10⁻³⁰) m` is `True`, as it is with `evaluate()`.
 */
function comparisonOperand(x: KindOperand): Expression {
  const exact = x.exact();
  const value =
    quantityOf(exact) !== undefined ||
    isNumber(exact) ||
    isExactConstantExpression(exact)
      ? exact
      : x.evaluated;
  return withEvaluatedMagnitude(quantityOf(value) ?? value);
}

/**
 * The magnitudes and the unit expressions `[xMagnitude, xUnit, yMagnitude,
 * yUnit]` of `x` and `y` when one of the two magnitudes is a number literal
 * with a non-zero imaginary part (for a measured magnitude, its nominal
 * value), and `x` and `y` are values that `compareQuantities()` compares
 * when their magnitudes are real:
 * - two quantities whose units have one known dimension: `(1 + i) m` and
 *   `1 m`;
 * - a quantity whose unit is dimensionless and has no nominal scale
 *   (`percent`, `deg`), and a number (a number literal or a constant
 *   expression): `(1 + i) percent` and `0.07`. The number has the unit
 *   `rad`, whose scale is exactly 1, as in `compareQuantities()`.
 *
 * Such values have no order: `(1 + i) m < 1 m` is `False`, as `1 + i < 1`
 * is. Otherwise `undefined`; in particular for two quantities of different
 * dimensions, which have no order and no answer.
 */
function nonRealQuantityOperands(
  x: Expression,
  y: Expression
): [Expression, UnitExpression, Expression, UnitExpression] | undefined {
  const magnitudeAndUnit = (
    v: Expression,
    other: Expression
  ): [Expression, UnitExpression] | undefined => {
    if (isQuantity(v)) {
      const unit = boxedToUnitExpression(v.op2);
      if (!unit) return undefined;
      return [isMeasurement(v.op1) ? v.op1.op1 : v.op1, unit];
    }
    // A number is compared only with a quantity
    if (!isQuantity(other)) return undefined;
    if (!isNumber(v) && !(isConstantExpression(v) && v.type.matches('number')))
      return undefined;
    return [v, 'rad'];
  };
  const xm = magnitudeAndUnit(x, y);
  const ym = magnitudeAndUnit(y, x);
  if (!xm || !ym) return undefined;
  const [xMag, xUnit] = xm;
  const [yMag, yUnit] = ym;
  const xDim = getExpressionDimension(xUnit);
  const yDim = getExpressionDimension(yUnit);
  if (!xDim || !yDim || !dimensionsEqual(xDim, yDim)) return undefined;
  // A level and a ratio (`dB` and `percent`, `dB` and a number) do not
  // convert into each other (`compareQuantities()`)
  if (!compatibleUnitKinds(xUnit, yUnit)) return undefined;
  const nonReal = (m: Expression): boolean =>
    isNumber(m) && m.im !== 0 && !Number.isNaN(m.im);
  if (!nonReal(xMag) && !nonReal(yMag)) return undefined;
  return [xMag, xUnit, yMag, yUnit];
}

/**
 * Whether two values with a non-real magnitude (`nonRealQuantityOperands()`)
 * are equal. Their real parts and their imaginary parts are compared
 * separately, each pair as two real magnitudes (`compareMagnitudes()`): so a
 * value is equal to its rounded conversion to another unit. `(1 + i) m` and
 * `(100 + 100i) cm` are equal, and `(1 + i) m` and `1 m` are not. The offset
 * of a temperature unit applies to the real part only: `(1 + i) degC` is
 * `(274.15 + i) K`.
 *
 * An infinite value is equal to the same infinite value in any unit.
 * `undefined` when a pair of parts has no known order and the other pair is
 * not different.
 */
function nonRealQuantitiesEqual(
  ce: ComputeEngine,
  [xMag, xUnit, yMag, yUnit]: [
    Expression,
    UnitExpression,
    Expression,
    UnitExpression,
  ]
): boolean | undefined {
  // An infinite value can have no parts (`~oo`), and `NaN` has none
  if ([xMag, yMag].some((m) => m.isInfinity === true || m.isNaN === true))
    return xMag.isEqual(yMag);

  const samePart = (
    part: 'Real' | 'Imaginary',
    xPartUnit: UnitExpression,
    yPartUnit: UnitExpression
  ): boolean | undefined => {
    const order = compareMagnitudes(
      [
        partOf(xMag, part),
        describeUnit(xPartUnit),
        partOf(yMag, part),
        describeUnit(yPartUnit),
      ],
      { tolerance: 0, exact: true, nominal: true }
    );
    return order === undefined ? undefined : order === 0;
  };
  const re = samePart('Real', xUnit, yUnit);
  if (re === false) return false;
  const im = samePart(
    'Imaginary',
    differenceUnit(xUnit),
    differenceUnit(yUnit)
  );
  if (im === false) return false;
  return re === undefined || im === undefined ? undefined : true;
}

/**
 * The `eq` handler of the head `Quantity`. `Equal` asks it when the order
 * of the two values (`compare`) is not known:
 * - two values of different physical dimensions are not equal: `2 m` and
 *   `2 s`, `2 m` and the number `2`, `2 m` and a string
 *   (`quantityDimensionsDiffer()`);
 * - two values of one dimension are equal when their values after the
 *   conversion are (`compareQuantities()`);
 * - two such values of which one has a non-real magnitude are equal when
 *   their complex values after the conversion are
 *   (`nonRealQuantitiesEqual()`): `(1 + i) m` and `(100 + 100i) cm`;
 * - otherwise `undefined` (a symbolic magnitude): the comparison stays
 *   unevaluated.
 */
export function quantityEq(a: Expression, b: Expression): boolean | undefined {
  [a, b] = [quantityOf(a) ?? a, quantityOf(b) ?? b];
  if (quantityDimensionsDiffer(a, b)) return false;
  const x = withEvaluatedMagnitude(a);
  const y = withEvaluatedMagnitude(b);
  const order = compareQuantities(x, y, {
    tolerance: 0,
    exact: true,
    nominal: true,
  });
  if (order !== undefined) return order === 0;
  const operands = nonRealQuantityOperands(x, y);
  return operands === undefined
    ? undefined
    : nonRealQuantitiesEqual(a.engine, operands);
}

/**
 * The static result type of a cell of an operator with a quantity operand,
 * when it is not the type `quantity` (the default):
 * - `number | quantity` for `Multiply`, `Divide` and `Power` (also `Sqrt`,
 *   `Root` and `Square`), whose result is a plain number when the unit is
 *   dimensionless (`6 m / 3 m` is `2`);
 * - `quantity` for `Abs` (`Abs(-2 m)` is `2 m`);
 * - `number` for the trigonometric functions: an angle is folded to
 *   radians, and another quantity leaves the call unevaluated.
 */
function quantityResultType(operator: string): string | undefined {
  if (operator === 'Multiply' || operator === 'Divide' || operator === 'Power')
    return 'number | quantity';
  if (operator === 'Abs') return 'quantity';
  if (QUANTITY_TRIGONOMETRIC_OPERATORS.has(operator)) return 'number';
  return undefined;
}

/**
 * The arithmetic of the value kind `quantity`, the `arithmetic` field of the
 * head `Quantity`.
 */
export const QUANTITY_ARITHMETIC: ArithmeticDefinition = {
  admittedAs: 'none',
  add: (ops, { engine, numericApproximation }) =>
    quantityAddFolds(engine, ops, numericApproximation),
  multiply: (ops, { engine, numericApproximation }) =>
    quantityMultiplyFolds(engine, ops, numericApproximation),
  // The negation of a quantity negates its magnitude (`-(2 m)` is `-2 m`).
  // A temperature reading on a scale with an offset is negated in kelvin:
  // `-(5 degC)` is `-278.15 K`, and the literal `-5 degC` is a reading.
  negate: (x, { engine, numericApproximation }) => {
    const v = quantityOf(x.evaluated);
    if (v === undefined) return undefined;
    return numericIf(quantityNegate(engine, v), numericApproximation);
  },
  // A quotient with a quantity, and a quantity or a value that holds no
  // kind value (a number, a symbol) or a measurement: `6 m / 3 m` is `2`,
  // `6 m / 2` is `3 m`, `6 / 2 m` is `3 m⁻¹`.
  divide: (a, b, { engine, numericApproximation }) => {
    const [x, y] = [a.evaluated, b.evaluated];
    if (quantityOf(x) === undefined && quantityOf(y) === undefined)
      return undefined;
    if (!isMultiplyOperand(x) || !isMultiplyOperand(y)) return undefined;
    return numericIf(
      quantityDivide(engine, quantityOf(x) ?? x, quantityOf(y) ?? y),
      numericApproximation
    );
  },
  // A power of a quantity: the unit takes the exponent (`(2 m)^2` is
  // `4 m^2`, `√(4 m^2)` is `2 m`). Under `.N()` the exact exponent is read
  // (`exact()`), so that the unit keeps an exact exponent: `Root(8 m^3, 3)`
  // is `2 m`, not `2 m^(1.0000…)`.
  power: (base, exponent, { engine, numericApproximation }) => {
    const b = quantityOf(base.evaluated);
    if (b === undefined) return undefined;
    let e = exponent.evaluated;
    if (numericApproximation) {
      const exact = exponent.exact();
      if (isNumber(exact)) e = exact;
    }
    if (holdsKindValue(e)) return undefined;
    return numericIf(quantityPower(engine, b, e), numericApproximation);
  },
  // The order of two quantities of one dimension after the conversion to the
  // finer of the two units, within the engine tolerance there (a float
  // magnitude) or exactly (two exact magnitudes); a quantity with a
  // dimensionless unit is ordered against a number (`6 percent < 0.07`). Two
  // values of different dimensions have no order (`undefined`), and `Equal`
  // asks `quantityEq()`, which says that they are not equal.
  // A caller that compares within a tolerance (`.is()`, through
  // `context.tolerance`) has every pair compared within it, two exact
  // magnitudes too: `1 m` is `(1 + 10⁻¹⁶) m`, and `1 m` is `1.1 m` within
  // `0.2`.
  // Two quantities of one dimension of which one has a magnitude with a
  // known non-real value are `'unordered'`: the order operators answer
  // `False` for them, as for two complex numbers (`(1 + i) m < 1 m` is
  // `False`, as `1 + i < 1` is), and `Equal` asks `quantityEq()`.
  compare: (a, b, { tolerance }) => {
    const x = comparisonOperand(a);
    const y = comparisonOperand(b);
    const order = compareQuantities(x, y, {
      tolerance: tolerance ?? 0,
      exact: tolerance === undefined,
      nominal: true,
    });
    if (order !== undefined) return order;
    return nonRealQuantityOperands(x, y) !== undefined
      ? 'unordered'
      : undefined;
  },
  // A quantity is as exact as its magnitude: `Quantity(1.5, m)` is not
  // exact, `Quantity(3/2, m)` is.
  isExact: (value) => !isQuantity(value) || !isInexactOperand(value.op1),
  // A quantity with a `NaN` magnitude (also a measured magnitude with a
  // `NaN` nominal) stands for no value: `Max(Quantity(NaN, m), 2 m)` is
  // `NaN`, as `Max(NaN, 2)` is.
  isNaN: (value) => {
    if (!isQuantity(value)) return false;
    const m = value.op1;
    return isMeasurement(m) ? m.op1.isNaN === true : m.isNaN === true;
  },
  resultType: (operator) => quantityResultType(operator),
};

export const QUANTITY_LIBRARY: SymbolDefinitions = {
  Quantity: {
    description: 'A value paired with a physical unit',
    wikidata: 'Q309314',
    examples: ['Quantity(3, m) + Quantity(50, cm)', 'Quantity(30, "km/h")'],
    parameters: {
      magnitude: {
        description: 'The numeric value, in the unit that follows.',
        sample: '3',
      },
      unit: {
        description:
          'The unit, a unit name or a string such as `"km/h"`; a compound unit whose factors cancel gives a plain number.',
        sample: '"m"',
      },
    },
    complexity: 1200,
    lazy: true,
    // A quantity is a value of the VALUE KIND `quantity`
    // (`QUANTITY_ARITHMETIC` above): an opaque type, with its own
    // arithmetic and order.
    signature: '(magnitude: value, unit: value) -> quantity',
    arithmetic: QUANTITY_ARITHMETIC,
    // Two values of different dimensions are not equal; `Equal` asks it when
    // the order (`compare`) has no answer (`quantityEq()`).
    eq: (a, b) => quantityEq(a, b),
    canonical: (args, { engine: ce }) => {
      if (args.length !== 2) return ce.error('incompatible-type');

      // Canonicalize the magnitude (first arg) but leave the unit as-is
      const mag = args[0].canonical;

      // An enclosure is not a magnitude: it is refused
      // (`refusedEnclosureOperands()`, `arithmetic.ts`).
      const refused = refusedEnclosureOperands(ce, 'Quantity', [mag, args[1]]);
      if (refused !== undefined) return refused;

      // A unit name (`m`, `km`, `K`) is not a variable. The unit is boxed
      // resolve-only: a name binds to an existing definition, but a name
      // with no definition stays unbound and is not declared in the current
      // scope.
      //
      // A string second argument (e.g. "km/h", "km") is parsed into a
      // structured unit expression, so the string form canonicalizes
      // identically to the symbolic-unit form `Quantity(30, km/h)` (see
      // `unitArgument()`).
      const unitArg = unitArgument(ce, args[1]);
      if (isForcedOperand(unitArg) || isFunction(unitArg, 'Error'))
        return ce._fn('Quantity', [mag, unitArg]);

      // A compound unit whose factors cancel (`m/m`) gives a plain number,
      // as the quantity arithmetic does.
      const value = cancelledUnitValue(ce, mag, unitArg);
      if (value !== undefined) return value;

      // The unit takes its canonical form (see `canonicalUnit()`): a unit
      // has one tree, whatever the tree of the input.
      return ce._fn('Quantity', [mag, canonicalUnit(ce, unitArg)]);
    },
    evaluate: (ops, { numericApproximation, engine: ce }) => {
      const mag = numericApproximation ? ops[0].N() : ops[0].evaluate();
      if (isForcedOperand(ops[1]))
        return quantityWithComputedUnit(ce, mag, ops[1].evaluate());
      // A magnitude whose value is an enclosure is refused, as at boxing.
      return (
        refusedEnclosureOperands(ce, 'Quantity', [mag, ops[1]]) ??
        unitCallError(ce, ops[1]) ??
        ce._fn('Quantity', [mag, ops[1]])
      );
    },
    evaluateAsync: async (ops, options) => {
      const { numericApproximation, engine: ce } = options;
      // A leaf keeps its own `N()`, which reads its value through the
      // ambient scope chain.
      const mag =
        numericApproximation && !isFunction(ops[0])
          ? runWithEvaluationEffects(
              ce,
              options.effects,
              () => ops[0].N(),
              options._contextStack,
              options._precisionWindow
            )
          : await ops[0].evaluateAsync(awaitedOperandOptions(options));
      if (isForcedOperand(ops[1])) {
        const unit = await ops[1].evaluateAsync(
          awaitedOperandOptions(options, { numericApproximation: false })
        );
        return runWithEvaluationEffects(
          ce,
          options.effects,
          () => quantityWithComputedUnit(ce, mag, unit),
          options._contextStack,
          options._precisionWindow
        );
      }
      return (
        refusedEnclosureOperands(ce, 'Quantity', [mag, ops[1]]) ??
        unitCallError(ce, ops[1]) ??
        ce._fn('Quantity', [mag, ops[1]])
      );
    },
  },
};

function quantityWithComputedUnit(
  ce: ComputeEngine,
  magnitude: Expression,
  value: Expression
): Expression {
  const unit = computedUnit(ce, value);
  if (isFunction(unit, 'Error')) return unit;
  return ce.function('Quantity', [magnitude, unit]);
}
