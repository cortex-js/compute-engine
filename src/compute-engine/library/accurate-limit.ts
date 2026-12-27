import { BigDecimal } from '../../big-decimal/index.js';
import { bigintDigits } from '../../big-decimal/utils.js';
import { checkDeadline } from '../../common/interruptible.js';
import { withCallableBinding } from '../boxed-expression/binders.js';
import { functionLiteralParameterName } from '../boxed-expression/function-literal.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  inlineLambdaApplications,
  liftIntegrand,
} from '../boxed-expression/utils.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isLibraryOperator, isQualifiedName } from '../library-shadowing.js';
import { limit } from '../numerics/numeric.js';

/** The digits of a sample at an argument near 1. */
const MIN_DIGITS = 40;

/** A sample that needs more digits than this has no value. */
const MAX_DIGITS = 2000;

/**
 * The largest exponent of an intermediate value. A big decimal past about
 * 10^(±9·10¹⁵) becomes 0 or ±∞ with no error, and this bound also keeps a
 * product of a few values in the range.
 */
const MAX_EXPONENT = 1e14;
const MAX_EXPONENT_DIGITS = 14;

/** The position of the first digit of `y`: 1 for 5, 3 for 512, −1 for 0.05. */
const magnitude = (y: BigDecimal): number =>
  y.exponent + bigintDigits(y.significand);

const largestMagnitude = (ys: BigDecimal[]): number =>
  Math.max(...ys.map((y) => Math.abs(magnitude(y))));

/** The digits that an operation needs, from the values of its operands. */
type DigitsNeeded = (ys: BigDecimal[]) => number;

/** `x·y` or `ln x`: a relative error of the operand stays a relative error. */
const none: DigitsNeeded = () => 0;

/** `x + y`: with fewer digits than this, the smallest term is lost. */
const sum: DigitsNeeded = (ys) => {
  const magnitudes = ys.filter((y) => !y.isZero()).map(magnitude);
  return Math.max(...magnitudes) - Math.min(...magnitudes);
};

/**
 * A function that changes slowly at a large argument (`arctan x`) or at a
 * small one (`cos x`): with fewer digits, its value is the constant that it
 * approaches.
 */
const bounded: DigitsNeeded = (ys) => 2 * largestMagnitude(ys);

/** A function that grows as an exponential of its argument, or faster. */
const factorial: DigitsNeeded = (ys) => {
  const size = largestMagnitude(ys);
  return size > MAX_EXPONENT_DIGITS ? Infinity : size;
};

/** `tanh x` differs from 1, and `cosh x` from `sinh x`, by `e^(−2x)`. */
const hyperbolic: DigitsNeeded = (ys) =>
  Math.max(bounded(ys), 0.87 * Math.abs(ys[0].toNumber()));

/** `erf x` differs from 1 by about `e^(−x²)`. */
const errorFunction: DigitsNeeded = (ys) =>
  Math.max(bounded(ys), 0.44 * ys[0].toNumber() ** 2);

/**
 * `x^y`. Its logarithm `y·ln x` is the logarithm of a value that is too large
 * when it has more than `MAX_EXPONENT_DIGITS` digits. This is known before the
 * power is computed, which can take seconds when `y` is very large.
 */
const power: DigitsNeeded = ([base, exponent]) => {
  if (exponent.isZero()) return 0;
  const size = magnitude(exponent);
  const fromOne = base.abs().sub(1);
  if (fromOne.isZero()) return Math.abs(size);
  const sizeOfLogarithm =
    magnitude(fromOne) < 0
      ? magnitude(fromOne)
      : Math.ceil(Math.log10(3 * (Math.abs(magnitude(base)) + 1)));
  const total = size + sizeOfLogarithm;
  if (total > MAX_EXPONENT_DIGITS) return Infinity;
  return Math.max(Math.abs(size), Math.abs(total));
};

/**
 * The operators that a sample can use. Each gives all the digits of the
 * precision of the engine in a few milliseconds, for the arguments that its
 * `DigitsNeeded` accepts. A sum or a loop with a variable bound does not, and
 * a call of a user function that is not inlined can hold one.
 */
const OPERATORS: ReadonlyMap<string, DigitsNeeded> = new Map([
  ...['Negate', 'Multiply', 'Divide', 'Rational', 'Abs', 'Square', 'Sqrt'].map(
    (x) => [x, none] as const
  ),
  ...['Ln', 'Log', 'Lb'].map((x) => [x, none] as const),
  ...['Add', 'Subtract'].map((x) => [x, sum] as const),
  ['Power', power] as const,
  ['Exp', ([x]) => power([BigDecimal.TWO, x])] as const,
  ['Root', (ys) => largestMagnitude([ys[1]])] as const,
  ...['Factorial', 'Gamma', 'Beta', 'Binomial', 'Choose'].map(
    (x) => [x, factorial] as const
  ),
  ...['Sinh', 'Cosh', 'Tanh', 'Coth', 'Sech', 'Csch'].map(
    (x) => [x, hyperbolic] as const
  ),
  ['Erf', errorFunction] as const,
  // `erfc x` approaches 2 at −∞. At +∞ it keeps its relative error.
  [
    'Erfc',
    (ys) => (ys[0].isNegative() ? errorFunction(ys) : bounded(ys)),
  ] as const,
  ...['Sin', 'Cos', 'Tan', 'Cot', 'Sec', 'Csc'].map(
    (x) => [x, bounded] as const
  ),
  ...['Arcsin', 'Arccos', 'Arctan', 'Arccot'].map((x) => [x, bounded] as const),
  ...['Arsinh', 'Arcosh', 'Artanh'].map((x) => [x, bounded] as const),
  ...['GammaLn', 'HarmonicNumber', 'Digamma'].map((x) => [x, bounded] as const),
]);

const isSupported = (e: Expression): boolean =>
  isFunction(e)
    ? OPERATORS.has(e.operator) &&
      isLibraryOperator(e, e.operator) &&
      e.ops.every(isSupported)
    : isNumber(e) || isSymbol(e);

/** The real value of a number, or NaN. */
function realValue(e: Expression): BigDecimal {
  if (!isNumber(e) || e.im !== 0) return BigDecimal.NAN;
  return e.bignumRe ?? new BigDecimal(e.re);
}

/**
 * The value of `body` where `variable` is `x`, with `digits` digits, and the
 * number of digits that the operations computed so far need. The value is NaN
 * when an intermediate value is not real, or is 0 or too large or too small: a
 * 0 is then the result of a cancellation or of an underflow.
 */
function evaluateAt(
  engine: ComputeEngine,
  body: Expression,
  variable: string,
  x: BigDecimal,
  digits: number
): { value: BigDecimal; needed: number } {
  let needed = 0;
  const valueOf = (e: Expression): BigDecimal => {
    if (isSymbol(e, variable) && !isQualifiedName(e)) return x;
    if (!isFunction(e) || !e.has(variable)) return realValue(e.N());
    const values: BigDecimal[] = [];
    for (const op of e.ops) {
      const y = valueOf(op);
      if (!y.isFinite()) return BigDecimal.NAN;
      values.push(y);
    }
    needed = Math.max(needed, OPERATORS.get(e.operator)!(values));
    if (!(needed <= MAX_DIGITS)) return BigDecimal.NAN;
    // A constant operand keeps its exact form, as the exponent 1/3.
    const ops = e.ops.map((op, i) =>
      op.has(variable)
        ? engine.number(engine._inexactNumericValue(values[i]))
        : op
    );
    const y = realValue(
      withCallableBinding(e, () => engine.function(e.operator, ops)).N()
    );
    if (y.isZero() || !(Math.abs(y.exponent) < MAX_EXPONENT))
      return BigDecimal.NAN;
    return y;
  };
  const value = engine._withTransientPrecision(digits, () => valueOf(body));
  return { value, needed };
}

/**
 * The limit of the function literal `f` at 0 or at an infinite point, from
 * samples computed with big decimals, or `NaN`. It is for a function with a
 * limit that the machine samples `machine` do not show, because a term of it
 * overflows (`(2^n/n³)^(1/n)`) or because its terms cancel
 * (`n·(e − (1 + 1/n)^n)`). `at` maps an argument of the extrapolation to the
 * argument of `f`.
 *
 * Each sample is computed at two precisions, and is `NaN` when the two values
 * are not the same double: a cancellation that removes the digits of the value
 * shows there. Both precisions increase with the distance of the argument from
 * 1, because so does the number of digits that a cancellation of powers of the
 * argument removes. A term that is exponentially small next to another
 * (`1 + e^(−n)`) is lost at both, so both are at least twice the number of
 * digits that keeps each term (`DigitsNeeded`).
 *
 * When the machine samples are as accurate as these, their extrapolation
 * already gave the answer, so there is no second extrapolation (`sin(n)`).
 *
 * An estimate that the samples farther out leave is not the limit
 * (`(n!)^(1/n)/n·(1 + n/(10¹⁴ + n))`). A function that changes only at a
 * distance where its samples have no value has the limit of the values before
 * it: the same function with 10²⁰ in place of 10¹⁴.
 */
export function accurateLimit(
  engine: ComputeEngine,
  f: Expression,
  machine: (x: number) => number,
  at: (x: number) => number,
  target: number,
  direction: number
): number {
  if (!isFunction(f, 'Function') || f.nops !== 2) return NaN;
  const variable = functionLiteralParameterName(f.op2);
  const lifted = liftIntegrand(f);
  // A body of several statements stays in its literal.
  if (variable === '' || lifted === f) return NaN;
  // The variable encloses the calls: a free symbol with its name in the body
  // of a called function is another symbol, and that call is not inlined.
  const names = new Set([variable]);
  const body = inlineLambdaApplications(
    lifted,
    { n: 100, variables: names },
    names
  );
  if (!isSupported(body)) return NaN;

  // The limit of `t ↦ f(ct)` at 0 or at an infinite point is that of `f`. At
  // the arguments 1, 8, 64, … of the extrapolation, `ct` is not an integer, so
  // a `Binomial` or a `Factorial` is not computed as an exact integer with
  // millions of digits.
  const scaled = (t: number): number => at((Math.E / 2) * t);
  const accurate = (t: number): number => {
    const x = scaled(t);
    const argument = new BigDecimal(x);
    const size = Math.abs(Math.log10(Math.abs(x)));
    const sample = (digits: number) =>
      evaluateAt(engine, body, variable, argument, digits);
    let digits = MIN_DIGITS + Math.ceil(2 * size);
    let first = sample(digits);
    // The digits that a sample needs are read from its values, which can
    // change with more digits.
    while (true) {
      const needed = 2 * Math.ceil(first.needed) + 20;
      if (needed <= digits) break;
      if (needed > MAX_DIGITS) return NaN;
      digits = needed;
      first = sample(digits);
    }
    const y1 = first.value.toNumber();
    if (!Number.isFinite(y1)) return NaN;
    const second = sample(digits + MIN_DIGITS + Math.ceil(4 * size));
    const y2 = second.value.toNumber();
    // The last digits can differ by the rounding to a double.
    return Math.abs(y1 - y2) <= 1e-15 * Math.abs(y2) ? y2 : NaN;
  };

  const sampleAt = (side: number, k: number): [t: number, y: number] => {
    checkDeadline(engine._deadline);
    const distance = Math.pow(1.9, k);
    const t = side * (target === 0 ? 1 / distance : distance);
    return [t, accurate(t)];
  };

  // The distances from 1 to about 10¹⁵ cover the first starts of the
  // extrapolation and the samples that confirm it.
  let differ = false;
  for (let k = 0; k <= 56 && !differ; k += 4) {
    const [t, y] = sampleAt(direction < 0 ? -1 : 1, k);
    if (!Number.isFinite(y)) continue;
    // A machine sample with no value differs too.
    differ = !(Math.abs(machine(t * (Math.E / 2)) - y) <= 1e-9 * Math.abs(y));
  }
  if (!differ) return NaN;
  const value = limit(accurate, target, direction, engine._deadline, true);
  if (!Number.isFinite(value)) return value;

  // The last sample before the samples have no value, or at about 10³¹, is as
  // near the estimate as the nearest sample before it.
  const staysNear = (side: number): boolean => {
    let nearest = Infinity;
    let last = Infinity;
    for (let k = 0; k <= 112; k += 4) {
      const y = sampleAt(side, k)[1];
      if (Number.isFinite(y)) {
        nearest = Math.min(nearest, last);
        last = Math.abs(y - value);
      } else if (last !== Infinity) break;
    }
    return last <= Math.max(1e-6 * Math.max(1, Math.abs(value)), 2 * nearest);
  };
  const sides = direction === 0 ? [-1, 1] : [Math.sign(direction)];
  return sides.every(staysNear) ? value : NaN;
}
