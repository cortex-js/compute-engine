import { isForcedOperand } from '../boxed-expression/operand-evaluation.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { INTERVAL_ALIASES } from '../numerics/unit-aliases.js';
import type {
  SymbolDefinitions,
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import {
  awaitedOperandOptions,
  bignumPreferred,
} from '../boxed-expression/utils.js';
import { isConstantExpression } from '../boxed-expression/compare.js';
import { asFloat, hasFloatOperand } from '../boxed-expression/float-result.js';
import { valueAtWorkingPrecision } from '../boxed-expression/number-values.js';
import {
  LITERAL_CONSTANT_WORDS,
  toAsciiMath,
  unitToString,
  type AsciiMathOptions,
} from '../boxed-expression/ascii-math.js';
import { decodedPayload } from '../boxed-expression/decoded-payload.js';
import {
  isSymbol,
  isFunction,
  isNumber,
  isString,
} from '../boxed-expression/type-guards.js';
import {
  parseUnitDSL,
  unitSymbols,
  convertUnit,
  exactUnitConversion,
  isTemperatureInterval,
  differenceUnit,
  unitConversionCoefficients,
  convertCompoundUnit,
  dimensionsEqual,
  getExpressionDimension,
  getExpressionScale,
  findNamedUnit,
  logarithmicExponent,
  compatibleUnitKinds,
  unitCancellationKey,
  type DimensionVector,
  type UnitExpression,
} from './unit-data.js';
import {
  isMeasurement,
  measurementAffine,
  measurementMultiply,
} from './measurement-arithmetic.js';
import { asRational } from '../boxed-expression/numerics.js';
import { order } from '../boxed-expression/order.js';
import { libraryFn, libraryFunction } from '../library-shadowing.js';
import { gcd as bigGcd } from '../numerics/numeric-bigint.js';

/**
 * Convert a boxed expression representing a unit into a plain
 * `UnitExpression` (string or JSON array) that `unit-data.ts` functions
 * can work with.
 *
 * The result is decoded once for each boxed expression and then read from a
 * cache (`decodedPayload()`), since the quantity hooks read the unit of an
 * operand at each operation. The caller must not modify the result.
 */
export function boxedToUnitExpression(expr: Expression): UnitExpression | null {
  if (!expr) return null;
  return decodedPayload(expr, decodeUnitExpression);
}

/**
 * A unit decoded for the quantity hooks: the unit expression, a string key
 * of it (two equal unit expressions have the same key), its dimension
 * vector, a string key of that vector (two units of the same dimension have
 * the same key), and its scale relative to coherent SI. A field is `null`
 * when it is not known: every field when the boxed unit is not a unit
 * expression (`boxedToUnitExpression()` gives `null`), the dimension and the
 * scale when a unit is not in the unit table.
 */
export type DecodedUnit = {
  readonly unit: UnitExpression | null;
  readonly key: string | null;
  readonly dimension: DimensionVector | null;
  readonly dimensionKey: string | null;
  readonly scale: number | null;
};

/** The `DecodedUnit` of the unit expression `unit`, with no cache. */
export function describeUnit(unit: UnitExpression | null): DecodedUnit {
  const dimension = unit ? getExpressionDimension(unit) : null;
  return {
    unit,
    key: unit ? JSON.stringify(unit) : null,
    dimension,
    dimensionKey: dimension ? JSON.stringify(dimension) : null,
    scale: unit ? getExpressionScale(unit) : null,
  };
}

function decodeUnit(expr: Expression): DecodedUnit {
  return describeUnit(boxedToUnitExpression(expr));
}

/**
 * The decoded unit of the boxed unit `expr` (the second operand of a
 * `Quantity`), computed once for each boxed expression and then read from a
 * cache (`decodedPayload()`). The caller must not modify the result.
 */
export function decodedUnit(expr: Expression): DecodedUnit {
  return decodedPayload(expr, decodeUnit);
}

/**
 * The decode of `boxedToUnitExpression()`, without the cache. The recursion
 * on the operands is direct: only the unit expression as a whole is cached.
 */
function decodeUnitExpression(expr: Expression): UnitExpression | null {
  if (!expr) return null;

  // Simple symbol unit
  if (isSymbol(expr)) return expr.symbol;

  if (!isFunction(expr)) return null;

  const op = expr.operator;
  if (op === 'Multiply') {
    const parts: UnitExpression[] = [];
    for (const child of expr.ops) {
      const c = decodeUnitExpression(child);
      if (!c) return null;
      parts.push(c);
    }
    return ['Multiply', ...parts];
  }

  if (op === 'Divide') {
    // A reciprocal unit such as `s^-1` is boxed as `Divide(1, s)`. The `1`
    // is not a unit, so read it as the unit with exponent -1.
    if (expr.op1.isSame(1)) {
      const b = decodeUnitExpression(expr.op2);
      return b ? ['Power', b, -1] : null;
    }
    const a = decodeUnitExpression(expr.op1);
    const b = decodeUnitExpression(expr.op2);
    if (!a || !b) return null;
    return ['Divide', a, b];
  }

  if (op === 'Power') {
    const base = decodeUnitExpression(expr.op1);
    const exp = decodeUnitExponent(expr.op2);
    if (!base || Number.isNaN(exp)) return null;
    return ['Power', base, exp];
  }

  // A canonical unit with a fraction exponent can be a root: the canonical
  // form of `m^(1/2)` is `Sqrt(m)`, and of `m^(1/3)` is `Root(m, 3)`.
  if (op === 'Sqrt') {
    const base = decodeUnitExpression(expr.op1);
    return base ? ['Power', base, 0.5] : null;
  }

  if (op === 'Root') {
    const base = decodeUnitExpression(expr.op1);
    const n = decodeUnitExponent(expr.op2);
    if (!base || !Number.isInteger(n) || n === 0) return null;
    return ['Power', base, 1 / n];
  }

  return null;
}

/**
 * The value of the exponent of a `Power` unit or of the index of a `Root`
 * unit, or `NaN` when it is not a number.
 *
 * An exponent with a symbol (`m^n`) is not a number, also when the symbol has
 * a value: a unit does not read the variables around it
 * (`isLiteralUnitOperand()`), and the `.re` of a symbol is its current value,
 * which can change after the unit is decoded.
 */
function decodeUnitExponent(x: Expression | undefined): number {
  if (!x || x.symbols.length > 0) return NaN;
  // A raw exponent (a string unit, `unitOperand()`) holds a fraction as
  // `Rational(1, 2)`, which has a numeric value once it is canonical.
  return Number.isNaN(x.re) && !x.isCanonical ? x.canonical.re : x.re;
}

/**
 * The exponent of a unit factor: an exact fraction `[n, d]` with `d > 0`, or
 * a machine number for a float exponent (`m^{0.5}`).
 */
type UnitExponent = [number, number] | number;

function gcdInt(a: number, b: number): number {
  a = Math.abs(a);
  while (b !== 0) [a, b] = [b, a % b];
  return a === 0 ? 1 : a;
}

/**
 * The fraction `n/d` in lowest terms. Returns `null` when `n` or `d` is not
 * a safe integer: such an exponent (`m^(10^200)`) cannot be exact as a
 * machine number, and the unit keeps its usual canonical form.
 */
function unitFraction(n: number, d: number): UnitExponent | null {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d === 0)
    return null;
  if (d < 0) [n, d] = [-n, -d];
  const g = gcdInt(n, d);
  return [n / g, d / g];
}

function unitExponentValue(e: UnitExponent): number {
  return typeof e === 'number' ? e : e[0] / e[1];
}

/** A float exponent, or `null` when it is not finite. */
function finiteUnitExponent(x: number): UnitExponent | null {
  return Number.isFinite(x) ? x : null;
}

function negateUnitExponent(e: UnitExponent): UnitExponent {
  return typeof e === 'number' ? -e : [-e[0], e[1]];
}

/**
 * The fraction `n/d` of two bigints, in lowest terms, as an exponent. Returns
 * `null` when the reduced `n` or `d` is not a safe integer (see
 * `unitFraction()`).
 *
 * The sum and the product of two exponents are computed with bigints: a
 * cross-product of two safe integers can be above 2^53, and a machine-number
 * product rounds it. The rounded cross-products can then give a small
 * numerator that passes the safe-integer test, but is wrong:
 * `6004799503160661/2 - 9007199254740991/3` is `1/6`, and machine numbers
 * give `2/6`.
 */
function bigUnitFraction(n: bigint, d: bigint): UnitExponent | null {
  if (d === 0n) return null;
  if (d < 0n) [n, d] = [-n, -d];
  const g = bigGcd(n, d);
  if (g > 1n) [n, d] = [n / g, d / g];
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (n > max || -n > max || d > max) return null;
  return [Number(n), Number(d)];
}

function addUnitExponents(
  a: UnitExponent,
  b: UnitExponent
): UnitExponent | null {
  if (typeof a === 'number' || typeof b === 'number')
    return finiteUnitExponent(unitExponentValue(a) + unitExponentValue(b));
  return bigUnitFraction(
    BigInt(a[0]) * BigInt(b[1]) + BigInt(b[0]) * BigInt(a[1]),
    BigInt(a[1]) * BigInt(b[1])
  );
}

function multiplyUnitExponents(
  a: UnitExponent,
  b: UnitExponent
): UnitExponent | null {
  if (typeof a === 'number' || typeof b === 'number')
    return finiteUnitExponent(unitExponentValue(a) * unitExponentValue(b));
  return bigUnitFraction(
    BigInt(a[0]) * BigInt(b[0]),
    BigInt(a[1]) * BigInt(b[1])
  );
}

/**
 * The exponent of a `Power` unit: an exact integer or rational literal gives
 * a fraction, a finite real float gives a float. Any other exponent (a
 * symbol, a radical) gives `null`. The exponent of a unit that is not
 * canonical yet (`Rational(1, 2)`, `Negate(2)`) is read from its canonical
 * form.
 */
function readUnitExponent(x: Expression): UnitExponent | null {
  x = x.canonical;
  if (!isNumber(x)) return null;
  const r = asRational(x);
  if (r !== undefined) return unitFraction(Number(r[0]), Number(r[1]));
  if (x.isExact || x.im !== 0) return null;
  return finiteUnitExponent(x.re);
}

/**
 * A unit symbol and its total exponent in a unit expression. The symbol is
 * kept as the canonical boxed symbol of the unit, so that a rebuilt unit has
 * the same binding as the original one.
 */
type UnitFactor = { symbol: Expression; exp: UnitExponent };

/**
 * The factors of a unit expression: each unit symbol with the sum of its
 * exponents, in the order of their first occurrence. `kg·m/s^2` gives
 * `kg^1, m^1, s^-2`, and `m·m` gives `m^2`. A `Sqrt` or `Root` is a power
 * with a fraction exponent: `Sqrt(m)` is `m^(1/2)`. The `1` of a reciprocal
 * unit, `Divide(1, s)`, is not a factor.
 *
 * The unit can be canonical or not: the parser gives a unit that is not
 * canonical yet. Only the symbols and the exponents are made canonical, not
 * the products and quotients. The canonical form of a product checks that
 * its operands are numbers, and it declares a single-letter unit that is
 * also an operator (`N`, the newton, and the operator `N`) as a new symbol
 * of the current scope. Then `N(π)` was not evaluated after the parse of
 * `\mathrm{N/A^{2}}`.
 *
 * Returns `null` when the expression is not a product of powers of symbols
 * with numeric exponents (for example `m^n`, or `m + s`).
 */
function unitFactors(
  ce: ComputeEngine,
  unit: Expression
): Map<string, UnitFactor> | null {
  const factors = new Map<string, UnitFactor>();
  const walk = (e: Expression, exp: UnitExponent): boolean => {
    if (isSymbol(e)) {
      const prev = factors.get(e.symbol);
      const total = prev ? addUnitExponents(prev.exp, exp) : exp;
      if (total === null) return false;
      factors.set(e.symbol, {
        symbol: prev?.symbol ?? ce._resolveOnly(() => e.canonical),
        exp: total,
      });
      return true;
    }
    if (!isFunction(e)) return false;
    const op = e.operator;
    if (op === 'Multiply') return e.ops.every((x) => walk(x, exp));
    if (op === 'Divide') {
      if (e.nops !== 2) return false;
      const minus = negateUnitExponent(exp);
      if (isNumber(e.op1) && e.op1.isSame(1)) return walk(e.op2, minus);
      return walk(e.op1, exp) && walk(e.op2, minus);
    }
    let inner: UnitExponent | null = null;
    if (op === 'Power' && e.nops === 2) inner = readUnitExponent(e.op2);
    else if (op === 'Sqrt' && e.nops === 1) inner = [1, 2];
    else if (op === 'Root' && e.nops === 2) {
      const n = readUnitExponent(e.op2);
      if (n !== null && typeof n !== 'number' && n[1] === 1 && n[0] > 0)
        inner = [1, n[0]];
    }
    if (inner === null) return false;
    const next = multiplyUnitExponents(exp, inner);
    return next !== null && walk(e.op1, next);
  };
  return walk(unit, [1, 1]) ? factors : null;
}

/**
 * The canonical unit expression of a list of unit factors, or `null` when
 * every exponent is zero (the unit is dimensionless).
 *
 * The factors with a positive exponent are the numerator, the factors with a
 * negative exponent the denominator, and the unit is `Divide(numerator,
 * denominator)`. With no positive factor, the numerator is `1`: `s^-1` is
 * `Divide(1, s)`. The factors of a product are sorted in the canonical order
 * of a product. A fraction exponent has the canonical form of a power:
 * `m^(1/2)` is `Sqrt(m)`, `m^(1/3)` is `Root(m, 3)`, `m^(2/3)` is
 * `Power(m, 2/3)`. This is also the canonical tree of `kg\cdot m/s^{2}` and
 * of `1/m^{1/2}`.
 *
 * The tree is built from its parts, with no canonicalization of the products
 * and quotients, for the reason given in `unitFactors()`.
 */
function unitFromFactors(
  ce: ComputeEngine,
  factors: Iterable<UnitFactor>
): Expression | null {
  const power = (symbol: Expression, e: UnitExponent): Expression => {
    if (typeof e === 'number') return ce._fn('Power', [symbol, ce.number(e)]);
    const [n, d] = e;
    if (d === 1)
      return n === 1 ? symbol : ce._fn('Power', [symbol, ce.number(n)]);
    if (n === 1 && d === 2) return ce._fn('Sqrt', [symbol]);
    if (n === 1) return ce._fn('Root', [symbol, ce.number(d)]);
    return ce._fn('Power', [symbol, ce.number([n, d])]);
  };
  const product = (xs: Expression[]): Expression =>
    xs.length === 1 ? xs[0] : ce._fn('Multiply', xs.sort(order));
  const num: Expression[] = [];
  const den: Expression[] = [];
  for (const { symbol, exp } of factors) {
    const v = unitExponentValue(exp);
    if (v === 0) continue;
    if (v > 0) num.push(power(symbol, exp));
    else den.push(power(symbol, negateUnitExponent(exp)));
  }
  if (num.length === 0 && den.length === 0) return null;
  if (den.length === 0) return product(num);
  return ce._fn('Divide', [
    num.length === 0 ? ce.One : product(num),
    product(den),
  ]);
}

/**
 * The canonical form of a unit expression. A unit has many trees with the
 * same value: `Power(Sqrt(m), -1)`, `Power(m, -1/2)` and `Divide(1, Sqrt(m))`
 * are the same unit, and so are `Multiply(m, Power(s, -1))` and
 * `Divide(m, s)`, or `Multiply(m, m)` and `Power(m, 2)`. The canonical form
 * collects the exponents of each unit symbol, with exact fraction exponents,
 * and writes the result as in `unitFromFactors()`. The `Quantity` canonical
 * handler (which the parser output goes through) and the quantity arithmetic
 * both use this form, so that `isSame()` is `true` for two trees of the same
 * unit, and the LaTeX of a quantity parses back to the same tree.
 *
 * The unit can be canonical or not. A unit that is not a product of powers
 * of symbols with numeric exponents (`m^n`), and a unit whose exponents all
 * cancel (`m/m`), are returned in their usual canonical form. A unit name
 * is not a variable: the unit is boxed resolve-only, so a name with no
 * definition is not declared in the current scope.
 */
export function canonicalUnit(ce: ComputeEngine, unit: Expression): Expression {
  if (isFunction(unit)) {
    const factors = unitFactors(ce, unit);
    const result = factors ? unitFromFactors(ce, factors.values()) : null;
    if (result) return result;
  }
  return ce._resolveOnly(() => unit.canonical);
}

/**
 * The unit written by the unit operand `unit` of `Quantity`, `UnitConvert`,
 * `IsCompatibleUnit` or `UnitDimension`, not yet canonical.
 *
 * A string (`"km/h"`, `"min"`) is parsed with the unit DSL, as the unit of
 * LaTeX: a simple unit becomes a symbol, a compound unit a
 * `Multiply`/`Divide`/`Power` expression boxed raw, so that the string form
 * gives the same unit as the symbolic form. A string is the way to write a
 * unit whose name is also the name of a function (`"min"`, `"lb"`). A
 * string that the DSL cannot parse (`"kg/("`) gives an
 * `unexpected-argument` error, and a name that is not a valid symbol an
 * `invalid-symbol` error; an unknown unit name (`"foo"`) is a symbol, as a
 * bare unknown name is: `Quantity` keeps it, `UnitConvert` gives an
 * `incompatible-type` error and the two others an `unknown-unit` error. An
 * operand that is not a string is the unit as it is.
 */
export function unitOperand(ce: ComputeEngine, unit: Expression): Expression {
  // Accept the interval spellings in MathJSON too, including rates.
  if (isSymbol(unit) && INTERVAL_ALIASES[unit.symbol])
    return ce.symbol(INTERVAL_ALIASES[unit.symbol], { autoDeclare: false });
  if (
    isFunction(unit) &&
    ['Divide', 'Multiply', 'Power'].includes(unit.operator)
  ) {
    const args = unit.ops.map((x, i) =>
      (unit.operator === 'Power' && i > 0) || isString(x)
        ? x
        : unitOperand(ce, x)
    );
    return args.every((x, i) => x === unit.ops[i])
      ? unit
      : ce._fn(unit.operator, args);
  }
  if (!isString(unit)) return unit;
  const parsed = parseUnitDSL(
    unit.string.replace(
      /Δ°[CF]|[\p{L}\p{N}_]+/gu,
      (word) => INTERVAL_ALIASES[word] ?? word
    )
  );
  if (parsed === null) return ce.error(['unexpected-argument', unit.string]);
  // A unit name is not a variable: it is boxed resolve-only, and is not
  // declared in the current scope.
  return ce._resolveOnly(() =>
    typeof parsed === 'string'
      ? ce.symbol(parsed)
      : ce.box(unitSymbols(parsed), { form: 'raw' })
  );
}

/** Keep an explicit request until evaluation. All other names are units. */
export function unitArgument(ce: ComputeEngine, unit: Expression): Expression {
  if (!isForcedOperand(unit)) return unitOperand(ce, unit);
  // Canonicalization can reduce Evaluate(N(x)) to N(x). Preserve the
  // request at the unit boundary until its result has been validated.
  const request = unit.canonical;
  return isForcedOperand(request) ? request : ce._fn('Evaluate', [request]);
}

/** Reject a computed number instead of constructing a quantity with a
 * numeric unit or falling back to the name of the variable. */
export function computedUnit(ce: ComputeEngine, value: Expression): Expression {
  const unit = unitOperand(ce, value);
  if (isFunction(unit, 'Error')) return unit;
  if (!boxedToUnitExpression(unit))
    return ce.error('incompatible-type', value.toString());
  return unit;
}

/**
 * The unit operand `unit` of `UnitConvert`, `IsCompatibleUnit` or
 * `UnitDimension` as a unit: the value of a request (`Evaluate(u)`), an
 * `unknown-unit` error for a call that is not a request, or `unit` itself.
 */
function unitValue(ce: ComputeEngine, unit: Expression): Expression {
  if (isForcedOperand(unit)) return computedUnit(ce, unit.evaluate());
  return unitCallError(ce, unit) ?? unit;
}

/**
 * The unit operand of `IsCompatibleUnit` or `UnitDimension`. An operand that
 * is not a unit as written gets the canonical form that `Quantity` and
 * `UnitConvert` give it, which reads the `__unit__` marker of
 * `\mathrm{km}`, parentheses and the product `kg m`. A unit as written is
 * kept: the canonical form of `m/m` is a number.
 */
function comparedUnitArgument(ce: ComputeEngine, unit: Expression): Expression {
  while (isFunction(unit, '__unit__') || isFunction(unit, 'Delimiter'))
    unit = unit.op1;
  const arg = unitArgument(ce, unit);
  return isForcedOperand(arg) || boxedToUnitExpression(arg)
    ? arg
    : canonicalUnit(ce, arg);
}

/**
 * The first part of the unit operand `unit` that is a function expression
 * other than a product, a quotient or a power: `QuantityUnit(q)` in
 * `QuantityUnit(q)/s`. An exponent is not a part, and an `Error` is not
 * reported a second time.
 */
function callInUnit(unit: Expression): Expression | undefined {
  if (!isFunction(unit)) return undefined;
  switch (unit.operator) {
    case 'Error':
      return undefined;
    case 'Multiply':
    case 'Divide':
      for (const op of unit.ops) {
        const call = callInUnit(op);
        if (call) return call;
      }
      return undefined;
    case 'Power':
    case 'Sqrt':
    case 'Root':
      return callInUnit(unit.op1);
    default:
      return unit;
  }
}

/** The `unknown-unit` error of a unit operand that is or contains a call
 * (`QuantityUnit(q)`, `us[1]`), which is not evaluated without a request;
 * `undefined` for another operand. */
export function unitCallError(
  ce: ComputeEngine,
  unit: Expression
): Expression | undefined {
  return callInUnit(unit) && unit.isValid ? unknownUnit(ce, unit) : undefined;
}

/** The first name in the unit operand `unit` that is not in the unit table. */
function unknownUnitName(unit: Expression): Expression | undefined {
  if (isSymbol(unit))
    return getExpressionDimension(unit.symbol) ? undefined : unit;
  if (!isFunction(unit)) return undefined;
  const parts =
    unit.operator === 'Multiply' || unit.operator === 'Divide'
      ? unit.ops
      : [unit.op1];
  for (const part of parts) {
    const name = unknownUnitName(part);
    if (name) return name;
  }
  return undefined;
}

/** Data, and arithmetic that gives no unit: a request on one of these
 * function expressions fails. */
const NOT_A_UNIT_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'Dictionary',
  'Function',
  'Hold',
  'List',
  'Negate',
  'Set',
  'Subtract',
  'Tuple',
]);

/**
 * The dimension of the quantity that is the value of `x`, a unit operand or a
 * part of one: a quantity, a variable that holds one, a call with that type,
 * or arithmetic on these and on numbers. `null` when the dimension is not
 * known, and `undefined` when the value is not known to be a quantity: the
 * ratio of two lengths is a number.
 */
function quantityDimension(
  ce: ComputeEngine,
  x: Expression
): DimensionVector | null | undefined {
  if (isSymbol(x)) {
    const value = ce._resolveOnly(() => ce.symbol(x.symbol)).value;
    return value && isFunction(value, 'Quantity')
      ? decodedUnit(value.op2).dimension
      : undefined;
  }
  if (!isFunction(x)) return undefined;
  switch (x.operator) {
    case 'Quantity':
      return decodedUnit(x.op2).dimension;
    case 'UnitConvert':
      return quantityDimension(ce, x.op1) ?? null;
    case 'Negate':
    case 'UnitSimplify':
      return quantityDimension(ce, x.op1);
    case 'Power':
    case 'Root':
    case 'Sqrt': {
      const base = quantityDimension(ce, x.op1);
      if (!base) return base;
      const n = x.operator === 'Sqrt' ? 2 : x.op2.canonical.re;
      const exponent = x.operator === 'Power' ? n : 1 / n;
      return Number.isFinite(exponent)
        ? (base.map((v) => v * exponent) as DimensionVector)
        : null;
    }
    case 'Add':
    case 'Subtract': {
      const terms = x.ops.map((op) => quantityDimension(ce, op));
      return terms.includes(undefined) ? undefined : terms[0];
    }
    case 'Divide':
    case 'Multiply': {
      const factors: (DimensionVector | null)[] = [];
      for (const [i, op] of x.ops.entries()) {
        if (isNumber(op)) continue;
        const d = quantityDimension(ce, op);
        if (d === undefined) return undefined;
        const inverse = x.operator === 'Divide' && i > 0;
        factors.push(d && inverse ? (d.map((v) => -v) as DimensionVector) : d);
      }
      if (factors.length <= 1) return factors[0];
      // The units of several factors can cancel.
      const product = factors.reduce((p, d) =>
        p && d ? (p.map((v, i) => v + d[i]) as DimensionVector) : null
      );
      return product?.some((v) => v !== 0) ? product : undefined;
    }
    default:
      return !x.type.isUnknown && x.type.matches('quantity') ? null : undefined;
  }
}

/** True when the value of `x` is known to be a quantity. */
function isQuantityValued(ce: ComputeEngine, x: Expression): boolean {
  return quantityDimension(ce, x) !== undefined;
}

/** True when a part of the product, quotient or power `unit` is a quantity
 * or a string: its value is then not a unit. */
function hasValuePart(ce: ComputeEngine, unit: Expression): boolean {
  if (isString(unit) || isQuantityValued(ce, unit)) return true;
  if (!isFunction(unit)) return false;
  switch (unit.operator) {
    case 'Multiply':
    case 'Divide':
      return unit.ops.some((op) => hasValuePart(ce, op));
    case 'Power':
    case 'Root':
    case 'Sqrt':
      return hasValuePart(ce, unit.op1);
    default:
      return !unit.type.isUnknown && unit.type.matches('string');
  }
}

/**
 * The expression to put in `Evaluate(…)` so that the unit operand `unit`,
 * which is not a unit, can give one, or `undefined` when none is known. For a
 * quantity it is the unit of the quantity. The value of a variable is read
 * only to choose this text: it never becomes the unit.
 */
function unitRequest(
  ce: ComputeEngine,
  unit: Expression
): Expression | undefined {
  if (isQuantityValued(ce, unit)) return ce._fn('QuantityUnit', [unit]);
  if (isString(unit)) return unit;
  if (isSymbol(unit)) {
    if (Object.hasOwn(LITERAL_CONSTANT_WORDS, unit.symbol)) return undefined;
    const variable = ce._resolveOnly(() => ce.symbol(unit.symbol));
    if (!variable.valueDefinition) return undefined;
    // A variable with no value yet can hold a unit later.
    if (!variable.value) return unit;
    const value = boxedToUnitExpression(unitOperand(ce, variable.value));
    return value && getExpressionDimension(value) ? unit : undefined;
  }
  const call = callInUnit(unit);
  if (!call || NOT_A_UNIT_OPERATORS.has(call.operator)) return undefined;
  if (call !== unit && hasValuePart(ce, unit)) return undefined;
  return unit;
}

/** The text of a request is code to write: a name has no quotes, which would
 * make it a string, an element is `us[1]` and a field `d.u`. */
const REQUEST_TEXT_OPTIONS: Partial<AsciiMathOptions> = {
  bareSymbols: true,
  epsilLiterals: true,
  symbols: LITERAL_CONSTANT_WORDS,
  functions: {
    Field: (x, serialize) =>
      isFunction(x) && isString(x.op2)
        ? `${serialize(x.op1)}.${x.op2.string}`
        : '',
    At: (x, serialize) =>
      isFunction(x)
        ? `${serialize(x.op1)}[${x.ops
            .slice(1)
            .map((i) => serialize(i))
            .join(', ')}]`
        : '',
  },
};

/**
 * The `unknown-unit` error of the unit operand `unit`, which is not a unit.
 * Its payload is the text of the operand (or of the unknown name in it) and,
 * when a request can give a unit, the text of the request to write:
 * `Evaluate(QuantityUnit(q))`. The payload is text, not an expression,
 * because a stored request would run when the error is boxed again. With
 * `computed`, `unit` is already the value of a request.
 */
export function unknownUnit(
  ce: ComputeEngine,
  unit: Expression,
  computed = false
): Expression {
  const code = (x: Expression) => toAsciiMath(x, REQUEST_TEXT_OPTIONS);
  const request = computed ? undefined : unitRequest(ce, unit);
  const culprit = callInUnit(unit) ? unit : (unknownUnitName(unit) ?? unit);
  const payload = [
    'unknown-unit',
    isFunction(culprit) ? unitToString(culprit, code) : code(culprit),
  ];
  if (request) payload.push(`Evaluate(${code(request)})`);
  return ce.error(payload);
}

/** The unit and the dimension of the operand `operand` of `IsCompatibleUnit`
 * or `UnitDimension`, or the error of an operand that is not a unit. */
function comparedUnit(
  ce: ComputeEngine,
  operand: Expression
):
  { unit: UnitExpression; dimension: DimensionVector } | { error: Expression } {
  const value = unitValue(ce, operand);
  if (isFunction(value, 'Error')) return { error: value };
  const unit = boxedToUnitExpression(value);
  const dimension = unit && getExpressionDimension(unit);
  if (!unit || !dimension)
    return { error: unknownUnit(ce, value, isForcedOperand(operand)) };
  return { unit, dimension };
}

/**
 * The magnitude `mag` when `unit` is a compound unit whose factors all
 * cancel (`m/m`, `m·s/(s·m)`): the quantity `mag unit` is then the plain
 * number `mag`, as in the quantity arithmetic, where `(6 m)/(2 m)` is `3`.
 * Otherwise `undefined`, and the quantity stays a quantity. A unit symbol
 * (`percent`, `rad`) is a named unit, and a compound unit whose factors do
 * not cancel stays a unit also when its dimension is zero: `in/ft` (inches
 * per foot) is the unit of a slope.
 */
export function cancelledUnitValue(
  ce: ComputeEngine,
  mag: Expression,
  unit: Expression
): Expression | undefined {
  if (!isFunction(unit)) return undefined;
  const factors = unitFactors(ce, unit);
  if (factors === null || unitFromFactors(ce, factors.values()) !== null)
    return undefined;
  return mag;
}

/**
 * The canonical unit for the factor map of a unit after a cancellation by
 * `cancelUnitFactors()`, whose exponents are machine numbers: `m^(2/3)·m^(2/3)`
 * gives the exponent `1.3333333333333333`. The exact exponents are recovered
 * from the exponents of `original`, the unit before the cancellation: when
 * they are all exact, each exponent of the cancellation is a sum of them, so
 * it is a multiple of `1/L`, with `L` the least common multiple of their
 * denominators. Then `m^(4/3)` has the exact exponent `4/3`. When an
 * exponent of `original` is a float, or when `L` is above 10^6 (the rounding
 * error of `L` times an exponent can then reach one unit), the exponents stay
 * floats.
 *
 * Returns `null` when every exponent is zero, or when a symbol of `factors`
 * is not a symbol of `original`.
 */
/**
 * Whether the unit factors of `unit` cancel exactly, as the unit
 * cancellation of `cancelUnitFactors()` found with machine numbers. That
 * cancellation groups the unit symbols by dimension (`unitCancellationKey()`:
 * a logarithmic unit is in a group of its own), and a group cancels when
 * the sum of its exponents is zero. The sum of two large exponents can round
 * to zero: `m^(6004799503160661/2) · m^(-9007199254740991/3)` is `m^(1/6)`,
 * but both exponents round to the machine number `3002399751580330.5`.
 * This function adds the exact exponents of each group.
 *
 * Returns `false` when the exact sum of a group is not zero: then the unit
 * did not cancel. Returns `true` when every exact sum is zero, and also when
 * the exact sums cannot be computed (an exponent is not a number, a symbol is
 * not a known unit, or a sum is too large to be exact): then the result of
 * the cancellation with machine numbers is kept.
 */
export function unitExactlyCancels(
  ce: ComputeEngine,
  unit: Expression
): boolean {
  const factors = unitFactors(ce, unit);
  if (factors === null) return true;
  const sums = new Map<string, UnitExponent>();
  for (const [name, { exp }] of factors) {
    const key = unitCancellationKey(name);
    if (key === null) return true;
    const prev = sums.get(key);
    const total = prev === undefined ? exp : addUnitExponents(prev, exp);
    if (total === null) return true;
    sums.set(key, total);
  }
  for (const e of sums.values()) if (unitExponentValue(e) !== 0) return false;
  return true;
}

export function canonicalUnitFromFactorMap(
  ce: ComputeEngine,
  factors: Map<string, number>,
  original: Expression
): Expression | null {
  const originalFactors = unitFactors(ce, original);
  if (originalFactors === null) return null;
  let lcm: number | null = 1;
  for (const { exp } of originalFactors.values()) {
    if (typeof exp === 'number') {
      lcm = null;
      break;
    }
    lcm = (lcm / gcdInt(lcm, exp[1])) * exp[1];
    if (lcm > 1e6) {
      lcm = null;
      break;
    }
  }
  const result: UnitFactor[] = [];
  for (const [name, e] of factors) {
    const symbol = originalFactors.get(name)?.symbol;
    if (symbol === undefined) return null;
    let exp: UnitExponent = e;
    if (lcm !== null) {
      const k = Math.round(e * lcm);
      if (Math.abs(k / lcm - e) <= 1e-9 * Math.max(1, Math.abs(e)))
        exp = unitFraction(k, lcm) ?? e;
    }
    result.push({ symbol, exp });
  }
  return unitFromFactors(ce, result);
}

/**
 * True when an operand or a magnitude of quantity arithmetic has no numeric
 * value, for example a free symbol `x` or a product `3x` that contains one.
 * Its `.re` is `NaN`, so numeric arithmetic cannot use it. Such a value goes
 * through the expression arithmetic of the `Measurement` branches instead,
 * which keeps it symbolic: `Quantity(3, m) · x` is `Quantity(3x, m)`. A
 * number literal `NaN` is a numeric value and stays on the numeric branch.
 */
export function isSymbolicValue(x: Expression): boolean {
  if (isMeasurement(x) || isFunction(x, 'Quantity') || isNumber(x))
    return false;
  return Number.isNaN(x.re);
}

/**
 * True when quantity arithmetic over `values` (the scalar operands and the
 * magnitudes of the quantity operands) combines them as expressions, with the
 * helpers of `measurement-arithmetic.ts`, and not as machine numbers read
 * with `.re`. This is the case when:
 * - a value is a `Measurement`: its error must propagate;
 * - a value has no numeric value (see `isSymbolicValue()`):
 *   `Quantity(3, m) · x` is `Quantity(3x, m)`;
 * - no value is a float: all the values are exact (an integer, a rational,
 *   a radical, an exact constant such as `π`), and `evaluate()` keeps an
 *   exact result exact. `Quantity(3, m) · π` is `Quantity(3π, m)`, not
 *   `Quantity(9.42…, m)`, and `Quantity(3, m)^-1` is `Quantity(1/3, m^-1)`.
 *   Under `.N()` the caller makes the result numeric;
 * - a value is not real: its `.re` drops the imaginary part;
 * - the precision of the engine is above the precision of a machine number
 *   (`bignumPreferred()`): `.re` would round a big decimal value to about
 *   16 digits. Under `.N()`, `π·(1 rad)` is `3.14159265358979323846 rad`
 *   at 21 digits, not `3.141592653589793 rad`.
 *
 * Otherwise at least one value is a float, all the values are real, and the
 * engine computes with machine numbers: the machine-number arithmetic gives
 * the float result.
 */
export function usesExpressionArithmetic(
  values: ReadonlyArray<Expression>
): boolean {
  if (values.some((x) => isMeasurement(x) || isSymbolicValue(x))) return true;
  if (!hasFloatOperand(values)) return true;
  if (bignumPreferred(values[0].engine)) return true;
  return values.some((x) => x.im !== 0);
}

/**
 * True when the unit conversion `x → c1·x + c0` (with `c0 = convert(0)` and
 * `c1 = convert(1)`) keeps an exact magnitude exact: the conversion has no
 * offset and its factor is an integer (`m → cm` is `x → 100x`). A caller
 * first tries `exactLinearFactor()`, which reads the factor from the exact
 * data of the units and also accepts `1/60` (`min → h`). Any other factor
 * (`cm → m` is `x → 0.01x`) and an offset (a temperature) give a float
 * result whatever the magnitude: the conversion is numeric, as for a float
 * magnitude. A factor that is not a safe integer can be a rounded value
 * (`J → eV` is `x → 6241509074460762607.8…x`), so it does the same.
 */
export function isExactConversion(
  c0: number | null,
  c1: number | null
): boolean {
  return c0 === 0 && c1 !== null && Number.isSafeInteger(c1);
}

/**
 * The magnitude `mag` under the affine map `x → f·x + c` of a unit
 * conversion. A `Measurement` magnitude is mapped with `measurementAffine()`,
 * which scales its error by `|f|`. Another magnitude has no error, and it is
 * mapped with plain expression arithmetic: the error term of
 * `measurementAffine()` multiplies the square of the magnitude by the square
 * of a zero error, and for an infinite magnitude that product is
 * `NaN` (`Quantity(+∞, m)` converted to `cm` gave
 * `(+∞ ± NaN) cm`).
 */
export function affineMagnitude(
  ce: ComputeEngine,
  mag: Expression,
  f: number,
  c: number
): Expression {
  if (isMeasurement(mag)) return measurementAffine(ce, mag, f, c);
  let r = mag;
  if (f !== 1) r = ce.function('Multiply', [r, ce.number(f)]).evaluate();
  if (c !== 0) r = ce.function('Add', [r, ce.number(c)]).evaluate();
  return r;
}

// Choose by source spelling, never by magnitude or dimension alone. For
// example, an inch goes to centimetres and a mile to kilometres even when
// the magnitude is symbolic. An hour in mi/h stays an hour.
const METRIC_TARGETS = new Map<string, string>([
  ['in', 'cm'],
  ['ft', 'm'],
  ['yd', 'm'],
  ['mi', 'km'],
  ['nmi', 'km'],
  ['oz', 'g'],
  ['lb', 'kg'],
  ['gal', 'L'],
  ['galImp', 'L'],
  ['qt', 'L'],
  ['pt', 'mL'],
  ['cup', 'mL'],
  ['flOzUS', 'mL'],
  ['tbsp', 'mL'],
  ['tsp', 'mL'],
  ['acre', 'ha'],
  ['lbf', 'N'],
  ['kgf', 'N'],
  ['psi', 'kPa'],
  ['atm', 'kPa'],
  ['mmHg', 'kPa'],
  ['hp', 'kW'],
  ['cal', 'J'],
  ['kcal', 'kJ'],
  ['degF', 'degC'],
  ['deltaF', 'deltaK'],
]);

/** Return the original unit when no factor needs conversion, or null
 * when the caller must choose a target. */
function preferredMetricUnit(
  ce: ComputeEngine,
  unit: Expression
): Expression | null {
  const factors = unitFactors(ce, unit);
  if (!factors || !decodedUnit(unit).dimension) return null;
  let changed = false;
  for (const [name, factor] of factors) {
    if (name === 'USD' || name === 'cent') return null;
    // An offset belongs to a temperature, not to a temperature interval.
    if (name === 'degF' && !isSymbol(unit)) return null;
    if (name === 'kn') {
      if (!isSymbol(unit)) return null;
      return canonicalUnit(ce, unitOperand(ce, ce.string('km/h')));
    }
    const target = METRIC_TARGETS.get(name);
    if (!target) continue;
    factor.symbol = ce.symbol(target, { autoDeclare: false });
    changed = true;
  }
  if (!changed) return unit;
  // Several factors may now share a name. Combine them as in canonicalUnit,
  // but request a target if they cancel completely (ft/yd → m/m).
  const mapped = unitFromFactors(ce, factors.values());
  if (!mapped || isSymbol(mapped)) return mapped;
  const combined = unitFactors(ce, mapped);
  return combined ? unitFromFactors(ce, combined.values()) : null;
}

function someUnitSymbol(
  unit: UnitExpression,
  matches: (symbol: string) => boolean
): boolean {
  if (typeof unit === 'string') return matches(unit);
  if (unit[0] === 'Power') return someUnitSymbol(unit[1], matches);
  return unit.slice(1).some((u) => someUnitSymbol(u, matches));
}

/**
 * True when one of the two units of a conversion by `factor` (a reduced
 * fraction) is a whole multiple of the other, and the factor has no finite
 * decimal form unless it is an integer: `60` (`h → min`), `1/60`
 * (`min → h`), `1/12` (`in → ft`).
 *
 * `1/100` (`cm → m`) is false: `0.01` is its usual form, and `2 m + 30 cm` is
 * `2.3 m`. A factor such as `381/1250` (`ft → m`) or its inverse is false
 * too: the fraction is harder to read than the decimal number.
 */
function isWholeMultiple([n, d]: [bigint, bigint]): boolean {
  if (d === 1n) return true;
  if (n !== 1n) return false;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  return d !== 1n;
}

/** True when the magnitude `mag` is a `Measurement` or holds a float number
 * literal at any depth (`0.5`, `2.5/π`, `0.5x`). `seen` holds the nodes
 * already read: an expression can use one node at many places. */
export function isApproximateMagnitude(
  mag: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(mag)) return !mag.isExact;
  if (isMeasurement(mag)) return true;
  if (!isFunction(mag) || seen.has(mag)) return false;
  seen.add(mag);
  return mag.ops.some((op) => isApproximateMagnitude(op, seen));
}

/** The exact factor `(n/d)·π^piPower` of a unit conversion with no offset.
 * `factor` is the reduced fraction `[n, d]`. */
type ConversionFactor = { factor: [bigint, bigint]; piPower: number };

/**
 * The factor of the conversion `from → to` of the magnitude `mag`, when the
 * conversion of an exact magnitude is exact: `185 min` is `37/12 h`. That is
 * the case when one unit is a whole multiple of the other
 * (`isWholeMultiple()`), for every temperature interval (`deltaF → deltaK`
 * is `5/9`), and when the factor holds a power of π, which has no finite
 * decimal form (`deg → rad` is `π/180`). `undefined` for another conversion,
 * whose result is a float, and for one with an offset.
 *
 * A factor with a power of π is not used for an approximate magnitude
 * (`isApproximateMagnitude()`): its conversion is a decimal number, and
 * `evaluate()` would keep the π of `0.5·180/π`.
 */
export function exactLinearFactor(
  mag: Expression,
  from: UnitExpression,
  to: UnitExpression
): ConversionFactor | undefined {
  const map = exactUnitConversion(from, to);
  if (!map || map.offset[0] !== 0n) return undefined;
  const exact =
    map.piPower !== 0
      ? !isApproximateMagnitude(mag)
      : isWholeMultiple(map.factor) ||
        someUnitSymbol(from, isTemperatureInterval) ||
        someUnitSymbol(to, isTemperatureInterval);
  return exact ? map : undefined;
}

/** The factor of the conversion `from → to` when it is a fraction of
 * integers, or `undefined` when it is not rational or not known exactly, or
 * when the conversion has an offset. */
export function rationalFactor(
  from: UnitExpression,
  to: UnitExpression
): ConversionFactor | undefined {
  const map = exactUnitConversion(from, to);
  if (!map || map.piPower !== 0 || map.offset[0] !== 0n) return undefined;
  return map;
}

/** The magnitude `mag`, which can be a `Measurement`, multiplied by the exact
 * factor of a unit conversion. */
export function scaleExactly(
  ce: ComputeEngine,
  mag: Expression,
  { factor, piPower }: ConversionFactor
): Expression | undefined {
  if (factor[0] === factor[1] && piPower === 0) return mag;
  const operands = [mag, ce.number(factor)];
  if (piPower !== 0)
    operands.push(
      libraryFn<Expression>(ce, 'Power', [ce.Pi, ce.number(piPower)])
    );
  return isMeasurement(mag)
    ? measurementMultiply(ce, operands)
    : libraryFn<Expression>(ce, 'Multiply', operands).evaluate();
}

/**
 * The magnitude `mag` converted from the unit `from` to the unit `to` with the
 * exact factor and offset of the conversion (`exactUnitConversion()`), at the
 * working precision. The result is a float: `1.1 m` is
 * `3.60892388451443569554 ft` at 21 digits. It has no guard digits, so that
 * `5 m` converted to `ft` and back is 5, not `4.99999999999999999999992`. A
 * symbolic magnitude (`x`, `2.5/π`) is multiplied by the float of the factor.
 *
 * `undefined` at machine precision, where `convertUnit()` and
 * `convertCompoundUnit()` convert the doubles, when the exact factor is not
 * known (`dB` to `Np`), and for a `Measurement`, whose nominal value and error
 * are converted separately.
 */
export function convertWithExactMap(
  ce: ComputeEngine,
  mag: Expression,
  from: UnitExpression,
  to: UnitExpression
): Expression | undefined {
  if (!bignumPreferred(ce) || isMeasurement(mag)) return undefined;
  const map = exactUnitConversion(from, to);
  if (map === null) return undefined;
  const { factor, piPower, offset } = map;
  const hasOffset = offset[0] !== 0n;
  if (factor[0] === factor[1] && piPower === 0 && !hasOffset) return mag;

  const product = (xs: Expression[]) =>
    libraryFunction<Expression>(ce, 'Multiply', xs);
  const factors = [ce.number(factor)];
  if (piPower !== 0)
    factors.push(
      libraryFunction<Expression>(ce, 'Power', [ce.Pi, ce.number(piPower)])
    );
  const isSymbolic = isSymbolicValue(mag);
  const scaled = product(
    isSymbolic ? [asFloat(product(factors).N()), mag] : [...factors, mag]
  );
  const converted = hasOffset
    ? libraryFunction<Expression>(ce, 'Add', [scaled, ce.number(offset)])
    : scaled;
  if (isSymbolic) return converted.evaluate();
  const result = converted.N();
  // Not `im === 0`: the double of the imaginary part `1e-330` is 0
  const isReal = isNumber(result) && !result.isComplex;
  const rounded = isReal ? valueAtWorkingPrecision(result, 're') : undefined;
  return rounded === undefined
    ? asFloat(result)
    : ce.number(ce._inexactNumericValue({ re: rounded, im: 0 }));
}

/**
 * The value of the magnitude `mag` as a number literal when it is a finite
 * number that is not real: a literal (`15.1 + i`) or a constant expression
 * (`π + i`). Otherwise `undefined`.
 */
function complexValue(mag: Expression): Expression | undefined {
  const z = isNumber(mag) || !isConstantExpression(mag) ? mag : mag.N();
  return isNumber(z) && z.isComplex && z.isFinite === true ? z : undefined;
}

/**
 * True when `x` is a big decimal with digits that its double does not have
 * (`3.14159265358979323849`, `3.2·10⁴⁰⁰`). False for a machine number, also
 * when a big decimal holds it: the engine reads the JavaScript number
 * `3.141592653589793` as the decimal of these digits. A large integer double
 * has two such decimals: its shortest one (`6865659981906840000`, `1.1 J` in
 * `eV` at machine precision), and its binary value (`6865659981906839552`), which
 * `BigDecimal` reads from the JavaScript number.
 */
export function hasMoreDigitsThanDouble(x: Expression): boolean {
  if (!isNumber(x) || x.isExact) return false;
  const v = x.numericValue;
  if (typeof v === 'number' || v.bignumRe === undefined) return false;
  if (!Number.isFinite(v.re)) return true;
  return (
    !v.bignumRe.eq(v.re) && !v.bignumRe.eq(new BigDecimal(v.re.toString()))
  );
}

/**
 * The conversion from the unit `from` to the unit `to` of the real or the
 * imaginary part `part` of a complex magnitude. It is the conversion of a real
 * magnitude, except that at machine precision a big decimal with more digits
 * than its double keeps them, and a value whose conversion is out of the range
 * of a normal double (`1e300 Qm` in `m`) is not lost: such a part is converted
 * with the exact map.
 */
function convertPart(
  ce: ComputeEngine,
  part: Expression,
  from: Expression,
  to: Expression
): Expression | undefined {
  const converted = convertQuantity(
    ce,
    ce._fn('Quantity', [part, from]),
    to,
    false
  );
  if (!converted || !isFunction(converted, 'Quantity')) return converted;
  if (bignumPreferred(ce)) return converted;
  const x = Math.abs(converted.op1.re);
  const isOutOfRange = x === Infinity || (x < 2 ** -1022 && !part.isSame(0));
  if (!hasMoreDigitsThanDouble(part) && !isOutOfRange) return converted;

  const map = exactUnitConversion(
    boxedToUnitExpression(from)!,
    boxedToUnitExpression(to)!
  );
  if (map === null) return converted;
  const magnitude = libraryFn<Expression>(ce, 'Add', [
    scaleExactly(ce, part, map)!,
    ce.number(map.offset),
  ]).N();
  return ce._fn('Quantity', [magnitude, to]);
}

/** The float `re + im·i`, where `re` and `im` are the converted parts of the
 * number literal `source`. `undefined` when a part was lost because it is out
 * of the range of a double: the result is not finite, or a part that is not 0
 * and is below that range became 0 (`32 degF` is `0 degC`: not lost). */
export function complexFromParts(
  source: Expression,
  re: Expression,
  im: Expression
): Expression | undefined {
  const ce = source.engine;
  const isLost = (converted: Expression, name: 'Real' | 'Imaginary') => {
    if (!converted.isSame(0)) return false;
    const part = partOf(source, name);
    return Math.abs(part.re) < 2 ** -1022 && !part.isSame(0);
  };
  if (isLost(re, 'Real') || isLost(im, 'Imaginary')) return undefined;
  const z = libraryFn<Expression>(ce, 'Add', [
    re,
    libraryFn<Expression>(ce, 'Multiply', [im, ce.I]),
  ]).N();
  return z.isFinite === true ? z : undefined;
}

/** The real or the imaginary part of the number literal `z`, with all its
 * digits. An exact part stays exact. */
export function partOf(z: Expression, part: 'Real' | 'Imaginary'): Expression {
  return libraryFn<Expression>(z.engine, part, [z]).evaluate();
}

/** `differenceUnit()` of the boxed unit `unit`. */
function differenceUnitOf(unit: Expression): Expression {
  if (!isSymbol(unit)) return unit;
  const difference = differenceUnit(unit.symbol) as string;
  return difference === unit.symbol
    ? unit
    : unit.engine.symbol(difference, { autoDeclare: false });
}

/**
 * The conversion of the evaluated `quantity` to the unit `targetUnitExpr`,
 * shared by the synchronous and the asynchronous `UnitConvert` handlers, and
 * by quantity arithmetic for a temperature reading (`readingInKelvin()`).
 */
export function convertQuantity(
  ce: ComputeEngine,
  quantity: Expression | undefined,
  targetUnitExpr: Expression | undefined,
  numericApproximation: boolean | undefined
): Expression | undefined {
  // A target that is not a unit is an error for any quantity, also for one
  // that has no value yet. An error in place of the quantity comes first.
  if (quantity && isFunction(quantity, 'Error')) return undefined;
  if (targetUnitExpr && isFunction(targetUnitExpr, 'Error'))
    return targetUnitExpr;
  if (!quantity || !isFunction(quantity) || quantity.operator !== 'Quantity')
    return undefined;

  if (targetUnitExpr === undefined) {
    const target = preferredMetricUnit(ce, quantity.op2);
    if (target === null) return ce.error('missing', 'unit');
    if (target === quantity.op2)
      return numericApproximation ? quantity.N() : quantity;
    targetUnitExpr = target;
  }

  // An exact magnitude stays exact when the conversion is exact (see
  // `exactLinearFactor()`), so that `evaluate()` keeps `π m` as `100π cm` and
  // `185 min` as `37/12 h`. Otherwise the result is a float, and an exact
  // magnitude is converted as a float one is: with the exact factor at the
  // working precision (`convertWithExactMap()`), or with the doubles at
  // machine precision and when the exact factor is not known. The conversion of
  // the doubles reads `.re`, so the two parts of a complex magnitude are
  // converted separately. The nominal value of a `Measurement` is converted as
  // the same number with no error, and its error without the offset of a
  // temperature unit. A symbolic magnitude is converted with expression
  // arithmetic.
  const magExpr = quantity.op1;
  const magIsExpression =
    isMeasurement(magExpr) || isSymbolicValue(magExpr) || magExpr.im !== 0;
  const magIsExact = !magIsExpression && usesExpressionArithmetic([magExpr]);
  const mag = magExpr.re;
  if (!magIsExpression && mag === undefined) return undefined;
  // The numeric conversion is used for a float magnitude, or for a
  // conversion by a float factor or with an offset. Its result is a float,
  // also when its value is an integer: `100 cm` converted to `m` is the
  // float `1`, as `150 cm` is the float `1.5`.
  const numericMagnitude = (x: number) => asFloat(ce.number(x));

  // Try simple symbol-based conversion first
  const fromUnit = quantity.op2;
  const fromSymbol = isSymbol(fromUnit) ? fromUnit.symbol : null;
  const toSymbol = isSymbol(targetUnitExpr) ? targetUnitExpr.symbol : null;

  const fromUE = boxedToUnitExpression(fromUnit);
  const toUE = boxedToUnitExpression(targetUnitExpr);
  if (!fromUE || !toUE) return undefined;
  const complex = complexValue(magExpr);
  const isFloatComplex = complex !== undefined && hasFloatOperand([magExpr]);
  if ((magIsExpression && !isFloatComplex) || magIsExact) {
    const factor = exactLinearFactor(magExpr, fromUE, toUE);
    if (factor) {
      const magnitude = scaleExactly(ce, magExpr, factor);
      if (!magnitude) return undefined;
      const result = ce._fn('Quantity', [magnitude, targetUnitExpr]);
      return numericApproximation ? result.N() : result;
    }
  }

  // The conversion is not exact here, so the result is a float
  if (isMeasurement(magExpr)) {
    const nominal = convertQuantity(
      ce,
      ce._fn('Quantity', [magExpr.op1, fromUnit]),
      targetUnitExpr,
      numericApproximation
    );
    if (!nominal || !isFunction(nominal, 'Quantity')) return nominal;
    const error = convertQuantity(
      ce,
      ce._fn('Quantity', [magExpr.op2, differenceUnitOf(fromUnit)]),
      differenceUnitOf(targetUnitExpr),
      numericApproximation
    );
    if (!error || !isFunction(error, 'Quantity')) return error;
    // A measured value is approximate: `(30 ± 1) deg` is
    // `(0.524 ± 0.017) rad`, with no π
    const decimal = (x: Expression) => asFloat(x.N());
    return ce._fn('Quantity', [
      libraryFunction<Expression>(ce, 'Measurement', [
        decimal(nominal.op1),
        decimal(error.op1),
      ]),
      nominal.op2,
    ]);
  }

  if (complex !== undefined) {
    const re = convertPart(
      ce,
      partOf(complex, 'Real'),
      fromUnit,
      targetUnitExpr
    );
    if (!re || !isFunction(re, 'Quantity')) return re;
    // The offset of a temperature unit applies to the real part only
    const im = convertPart(
      ce,
      partOf(complex, 'Imaginary'),
      differenceUnitOf(fromUnit),
      differenceUnitOf(targetUnitExpr)
    );
    if (!im || !isFunction(im, 'Quantity')) return im;
    const magnitude = complexFromParts(complex, re.op1, im.op1);
    if (magnitude) return ce._fn('Quantity', [magnitude, re.op2]);
  }

  const magnitude = convertWithExactMap(ce, magExpr, fromUE, toUE);
  if (magnitude) {
    const result = ce._fn('Quantity', [magnitude, targetUnitExpr]);
    return numericApproximation ? result.N() : result;
  }

  if (fromSymbol && toSymbol) {
    const c0 = convertUnit(0, fromSymbol, toSymbol);
    const c1 = convertUnit(1, fromSymbol, toSymbol);
    if (magIsExpression || (magIsExact && isExactConversion(c0, c1))) {
      // The coefficients of the conversion are computed from exact data:
      // `c1 − c0` loses digits for a temperature (`degC → degF` gives
      // `1.7999999999999972`).
      const map = unitConversionCoefficients(fromSymbol, toSymbol);
      if (map === null) return incompatibleUnits(ce, fromUnit, targetUnitExpr);
      const convertedMag = affineMagnitude(ce, magExpr, map.factor, map.offset);
      // A unit name is not a variable: it must not be declared in the
      // current scope.
      const r = ce._fn('Quantity', [
        convertedMag,
        ce.symbol(toSymbol, { autoDeclare: false }),
      ]);
      return numericApproximation ? r.N() : r;
    }
    const converted = convertUnit(mag!, fromSymbol, toSymbol);
    if (converted !== null)
      return ce._fn('Quantity', [
        numericMagnitude(converted),
        ce.symbol(toSymbol, { autoDeclare: false }),
      ]);
    // If conversion returned null, units are incompatible
    return incompatibleUnits(ce, fromUnit, targetUnitExpr);
  }

  const c0 = convertCompoundUnit(0, fromUE, toUE);
  const c1 = convertCompoundUnit(1, fromUE, toUE);
  if (magIsExpression || (magIsExact && isExactConversion(c0, c1))) {
    if (c0 === null || c1 === null)
      return incompatibleUnits(ce, fromUnit, targetUnitExpr);
    const convertedMag = affineMagnitude(ce, magExpr, c1 - c0, c0);
    const r = ce._fn('Quantity', [convertedMag, targetUnitExpr]);
    return numericApproximation ? r.N() : r;
  }

  const converted = convertCompoundUnit(mag!, fromUE, toUE);
  if (converted === null)
    return incompatibleUnits(ce, fromUnit, targetUnitExpr);

  return ce._fn('Quantity', [numericMagnitude(converted), targetUnitExpr]);
}

/**
 * The `incompatible-type` error of a conversion of a quantity in the unit
 * `from` to the unit `to`, which has another dimension or is not a unit:
 * its payload is the target unit and the unit of the quantity, so the
 * message reads "expected `m`, got `h`".
 */
export function incompatibleUnits(
  ce: ComputeEngine,
  from: Expression,
  to: Expression
): Expression {
  const text = (unit: Expression) => unitToString(unit, (x) => x.toString());
  return ce.error(['incompatible-type', text(to), text(from)]);
}

export const UNITS_LIBRARY: SymbolDefinitions = {
  // Internal marker produced by the \mathrm/\text expression handler in
  // definitions-units.ts.  When juxtaposed with a number the
  // InvisibleOperator canonical detects this wrapper and produces
  // ['Quantity', number, unit].  If the marker reaches canonicalization
  // without InvisibleOperator (e.g. standalone `\mathrm{cm}`), unwrap it
  // to just the unit expression. The second operand of a marker made by
  // `\text{...}` is its text; the parser replaces such a marker with the
  // text, or drops the text (`settleTextUnits()` in `parse.ts`), so a marker
  // that keeps it is read as the unit.
  __unit__: {
    signature: '(value, value?) -> value',
    canonical: (args, { engine: ce }) => {
      if (args.length === 1 || args.length === 2) return args[0].canonical;
      return ce.error('incompatible-type');
    },
  },

  // `Quantity` is defined with its value kind in `quantity-kind.ts`
  // (`QUANTITY_LIBRARY`).

  QuantityMagnitude: {
    description: 'Extract the numeric value from a quantity',
    examples: ['QuantityMagnitude(Quantity(3, m))'],
    parameters: [
      {
        description:
          'The quantity; a value that is not a quantity leaves the call unevaluated.',
        sample: 'quantity(3, m)',
      },
    ],
    complexity: 1200,
    signature: '(value) -> value',
    evaluate: (ops) => {
      const arg = ops[0];
      if (isFunction(arg, 'Quantity')) return arg.op1;
      return undefined;
    },
  },

  QuantityUnit: {
    description: 'Extract the unit from a quantity',
    examples: ['QuantityUnit(Quantity(3, m))'],
    parameters: [
      {
        description:
          'The quantity; a value that is not a quantity leaves the call unevaluated.',
        sample: 'quantity(3, m)',
      },
    ],
    complexity: 1200,
    signature: '(value) -> value',
    evaluate: (ops) => {
      const arg = ops[0];
      if (isFunction(arg, 'Quantity')) return arg.op2;
      return undefined;
    },
  },

  UnitConvert: {
    description:
      'Convert a quantity to a specified unit or its preferred metric unit',
    examples: [
      'UnitConvert(Quantity(5, mi))',
      'UnitConvert(Quantity(5, km), m)',
      'UnitConvert(Quantity(1, h), "min")',
    ],
    complexity: 1200,
    lazy: true,
    signature: '(quantity: value, unit: value?) -> value',
    parameters: {
      quantity: {
        description: 'The quantity to convert.',
        sample: 'quantity(5, km)',
      },
      unit: {
        description:
          'A compatible target unit such as `m` or `"km/h"`. Omit it to use the preferred metric unit for the source, for example `km` for `mi`.',
        sample: '"m"',
      },
    },
    canonical: (args, { engine: ce }) => {
      if (args.length === 1) return ce._fn('UnitConvert', [args[0].canonical]);
      if (args.length !== 2) return ce.error('incompatible-type');
      const unit = unitArgument(ce, args[1]);
      return ce._fn('UnitConvert', [
        args[0].canonical,
        isForcedOperand(unit) ? unit : canonicalUnit(ce, unit),
      ]);
    },
    evaluate: (ops, { numericApproximation, engine: ce }) => {
      if (!ce) return undefined;
      return convertQuantity(
        ce,
        ops[0]?.evaluate(),
        ops[1] && canonicalUnit(ce, unitValue(ce, ops[1])),
        numericApproximation
      );
    },
    evaluateAsync: async (ops, options) => {
      const { numericApproximation, engine: ce } = options;
      if (!ce) return undefined;
      const quantity = await ops[0]?.evaluateAsync(
        awaitedOperandOptions(options, { numericApproximation: false })
      );
      const unit =
        ops[1] && isForcedOperand(ops[1])
          ? await ops[1].evaluateAsync(
              awaitedOperandOptions(options, { numericApproximation: false })
            )
          : undefined;
      return runWithEvaluationEffects(
        ce,
        options.effects,
        () =>
          convertQuantity(
            ce,
            quantity,
            unit
              ? canonicalUnit(ce, computedUnit(ce, unit))
              : ops[1] && unitValue(ce, ops[1]),
            numericApproximation
          ),
        options._contextStack,
        options._precisionWindow
      );
    },
  },

  UnitSimplify: {
    description: 'Simplify a quantity unit to a named derived unit if possible',
    examples: ['UnitSimplify(Quantity(1, kg * m / s^2))'],
    parameters: [
      {
        description:
          'The quantity; it is returned unchanged when no named unit has its dimension, or when it is not a quantity.',
        sample: 'quantity(1, kg * m / s^2)',
      },
    ],
    complexity: 1200,
    signature: '(value) -> value',
    evaluate: (ops, { engine: ce, numericApproximation }) => {
      const arg = ops[0]?.evaluate();
      if (!isFunction(arg, 'Quantity')) return arg;

      // Get the unit expression as a UnitExpression for dimension calculation
      const ue = boxedToUnitExpression(arg.op2);
      if (!ue) return arg;

      // Compute dimension vector of the compound unit
      const dim = getExpressionDimension(ue);
      if (!dim) return arg;
      // A named unit is not logarithmic: `dB/s` is not `Hz`
      if (logarithmicExponent(ue) !== 0) return arg;

      // The target is the named derived unit of the dimension. A compound
      // temperature difference (`deltaK⋅kW⋅s/J`) has the target `deltaK`.
      const match =
        typeof ue !== 'string' && isTemperatureInterval(ue)
          ? 'deltaK'
          : findNamedUnit(dim);
      if (!match || getExpressionScale(ue) === null) return arg;

      return (
        convertQuantity(
          ce,
          arg,
          ce.symbol(match, { autoDeclare: false }),
          numericApproximation
        ) ?? arg
      );
    },
  },

  IsCompatibleUnit: {
    description:
      'Check if two units have the same dimension and convert into each other (`dB` and `Np` do, `dB` and `percent` do not)',
    examples: ['IsCompatibleUnit(km, mi)', 'IsCompatibleUnit("km", "s")'],
    parameters: [
      {
        description: 'A unit, a unit name or a string such as `"km/h"`.',
        sample: '"km"',
      },
      {
        description: 'A unit, a unit name or a string such as `"km/h"`.',
        sample: '"mi"',
      },
    ],
    complexity: 1200,
    lazy: true,
    signature: '(value, value) -> value',
    canonical: (args, { engine: ce }) => {
      if (args.length !== 2) return ce.error('incompatible-type');
      return ce._fn(
        'IsCompatibleUnit',
        args.map((x) => comparedUnitArgument(ce, x))
      );
    },
    evaluate: (ops, { engine: ce }) => {
      const a = comparedUnit(ce, ops[0]);
      if ('error' in a) return a.error;
      const b = comparedUnit(ce, ops[1]);
      if ('error' in b) return b.error;

      return ce.symbol(
        dimensionsEqual(a.dimension, b.dimension) &&
          compatibleUnitKinds(a.unit, b.unit)
          ? 'True'
          : 'False'
      );
    },
  },

  UnitDimension: {
    description: 'Return the dimension vector of a unit',
    examples: ['UnitDimension(N)', 'UnitDimension("km/h")'],
    parameters: [
      {
        description:
          'The unit, a unit name or a string such as `"km/h"`; the result lists its exponents of length, mass, time, current, temperature, amount, luminous intensity, currency and information.',
        sample: '"N"',
      },
    ],
    complexity: 1200,
    lazy: true,
    signature: '(value) -> value',
    canonical: (args, { engine: ce }) => {
      if (args.length !== 1) return ce.error('incompatible-type');
      // The unit operand has the form of the operands of IsCompatibleUnit
      return ce._fn('UnitDimension', [comparedUnitArgument(ce, args[0])]);
    },
    evaluate: (ops, { engine: ce }) => {
      const unit = comparedUnit(ce, ops[0]);
      if ('error' in unit) return unit.error;

      return ce._fn(
        'List',
        unit.dimension.map((d) => ce.number(d))
      );
    },
  },
};
