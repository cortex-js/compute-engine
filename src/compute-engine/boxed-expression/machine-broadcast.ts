import type { Expression } from '../types-expression.js';
import type { RoundingTies } from '../types-definitions.js';
import type { NumericValue } from '../numeric-value/types.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';
import {
  integerExactnessClass,
  isExactNonInteger,
  machineNumberOf,
} from './machine-number.js';
import {
  isMachineTrigPole,
  MACHINE_PRECISION,
  roundToInteger,
} from '../numerics/numeric.js';
import { checkDeadline } from '../../common/interruptible.js';
import { isSubtype } from '../../common/type/subtype.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { isLibraryConstant } from '../library-shadowing.js';

/**
 * A loop over doubles checks the evaluation deadline once every
 * `DEADLINE_STRIDE + 1` elements. The element loop of the interpreter checks
 * it every 256 elements; an iteration here is about a thousand times cheaper,
 * so the stride is longer, and a list of ten million doubles is still
 * interrupted within a fraction of a millisecond of the deadline.
 */
export const DEADLINE_STRIDE = 0xffff;

/**
 * The numerator and the denominator, as doubles, of an exact rational literal
 * that is not an integer (`1/3`, `-5/7`). `undefined` for any other operand,
 * and for a numerator or a denominator past the safe integers, whose
 * conversion to a double would already round.
 */
function rationalScalarOf(op: Expression): [number, number] | undefined {
  if (!isNumber(op)) return undefined;
  const nv = op.numericValue;
  if (typeof nv === 'number') return undefined;
  const exact = nv as {
    isExact?: boolean;
    radical?: number;
    im?: number;
    rational?: [number | bigint, number | bigint];
  };
  if (exact.isExact !== true || exact.radical !== 1 || exact.im !== 0)
    return undefined;
  const [n, d] = exact.rational ?? [0, 1];
  const nn = Number(n);
  const dd = Number(d);
  if (!Number.isSafeInteger(nn) || !Number.isSafeInteger(dd) || dd === 0)
    return undefined;
  if (Number.isInteger(nn / dd)) return undefined;
  return [nn, dd];
}

/**
 * Element-wise arithmetic over lists of machine numbers, computed on doubles.
 *
 * Above a hundred elements a broadcast answers a lazy `Map`, and every
 * element of that `Map` is a function application in the interpreter, a few
 * microseconds each, paid again by each evaluation. That form is for a source
 * that is itself lazy or very large (a `Map` over a long `Range`). A `List` of
 * machine numbers is already in memory, its doubles are one array read away
 * (`array`), and the arithmetic over ten thousand doubles costs microseconds.
 * For such operands the broadcast is computed at once and answered as a list
 * that holds its numbers unboxed (`ce.list()`).
 *
 * The rule that decides every case below: the doubles are used only when they
 * are the SAME values the interpreter computes element by element. When that
 * is not certain the function answers `undefined` and the caller takes the
 * route it took before.
 *
 * - **Operands.** Each operand is a `List` of machine numbers
 *   (`_machineFloats` is defined: no exact rational such as `1/2`, no radical, no
 *   complex number, no symbol, no nested list), a symbol whose value is such a
 *   list, or a machine number; in a sum or a product of two operands, also an
 *   exact rational scalar (see `rationalScalarOf`). All the lists have the
 *   same length (the caller
 *   reported a length disagreement before). Every value is finite, so that no
 *   `0 · ∞`, `∞ − ∞` or `NaN` is decided here.
 * - **Machine precision only.** A cell with a float operand is computed by
 *   the interpreter in the arithmetic of the engine's precision, and only at
 *   machine precision is that the arithmetic of doubles. Above machine
 *   precision, `Add` and `Multiply` of two operands and `Negate` are computed
 *   on big decimals instead ({@link bigFloatBroadcast}), and every other head
 *   declines. A broadcast of integers declines there too: it keeps the lazy
 *   `Map` that the exact compiled tier reads (`library/map-auto-compile.ts`).
 *   Each float must also be STORED as
 *   a double: a float made at a higher precision keeps its decimal digits
 *   when the engine is later set to machine precision, and the interpreter
 *   multiplies those digits (`0.1 · 3` is `0.3` for such a `0.1`, where the
 *   doubles give `0.30000000000000004`).
 * - **Integers stay exact.** When every operand of a cell is an exact
 *   integer, the interpreter answers an exact integer. The double is that
 *   integer when the operands and the result are safe integers; otherwise the
 *   function declines. A quotient of two integers is computed here only when
 *   the divisor divides the dividend; otherwise the interpreter answers an
 *   exact rational (`7/2`), and the function declines.
 * - **A float operand gives a float.** When an operand of a cell is a float
 *   (a value with a fraction part, a float scalar, or an integer-valued
 *   element of a list of floats), the result is a float, even when its value
 *   is an integer (`2 · 0.5` is the float `1`; user decision 2026-09-27).
 *   The answer records this (`_numericStoreFloats`). One flag covers all the
 *   integer-valued elements, so when some are exact and some are floats the
 *   function declines. One exception: a product with an exact `0` factor is
 *   the exact `0`, also beside a float (`0 · 2.5` is `0`), and it counts as
 *   an exact integer for that flag.
 * - **Heads.** `Add` and `Multiply` of two or more operands, `Negate`,
 *   `Divide` of two operands (see {@link KERNELS}), and the functions of one
 *   machine number that {@link FUNCTION_KERNELS} and
 *   {@link powerKernel} list, each with the inputs it must decline. A sum or
 *   a product of two doubles is one correctly rounded operation, in any
 *   order. With three or more operands the interpreter combines the exact
 *   operands (the integers) first and then adds the floats, and the fold
 *   here does the same, so that a cancellation among the integers is exact
 *   (`1e15 + 1e-5 − 1e15` is `1e-5`, not `0`); the floats are then added
 *   left to right, and the last digit of a cell can differ from the
 *   element-by-element value. A change in the last digit of a float is
 *   accepted for the performance (user decision, 2026-09-21); an exact value
 *   is never changed.
 * - **Complex numbers.** A list that holds a complex number has no store of
 *   doubles. When an operand holds a complex number, `Add`, `Multiply` and
 *   `Divide` of two operands, `Negate` and `Conjugate` are computed by
 *   {@link complexBroadcast}, one numeric value per cell, except under a
 *   numeric approximation (`N()`).
 */
export function machineBroadcast(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  numericApproximation = false
): Expression | undefined {
  const real = realMachineBroadcast(ce, operator, ops, numericApproximation);
  if (real !== undefined || numericApproximation) return real;
  return complexBroadcast(ce, operator, ops, true);
}

/** The computation on doubles of {@link machineBroadcast}, for operands
 * that hold no complex number. */
function realMachineBroadcast(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  const kernel = KERNELS[operator];
  if (!atMachinePrecision(ce)) {
    if (kernel === undefined || !isLibraryOperator(ce, operator))
      return undefined;
    return bigFloatBroadcast(ce, operator, ops, 'elements');
  }

  if (kernel === undefined) {
    if (!isLibraryOperator(ce, operator)) return undefined;
    return machineFunctionBroadcast(ce, operator, ops, numericApproximation);
  }
  if (kernel.arity === 'n' ? ops.length < 2 : ops.length !== kernel.arity)
    return undefined;

  // The operator must be the library's own: a redefined `Add` has its own
  // element function.
  if (!isLibraryOperator(ce, operator)) return undefined;

  let length: number | undefined = undefined;
  const columns: (readonly number[] | number)[] = [];
  // Is each column a float: a float scalar, or a list whose integer-valued
  // elements are floats (`listFloats`)? A value with a fraction part is a
  // float in every column.
  const columnFloats: boolean[] = [];
  // An exact rational scalar (`L / 3` is `Multiply(1/3, L)`) is admitted in a
  // sum or a product of TWO operands. With a float, the interpreter makes one
  // operation: `x + (p/q)` with the rational turned into its double, and
  // `(x·p)/q` for a product, the numerator first, the double JavaScript's
  // `x * p / q` gives (measured on 16,000 cells each at machine precision;
  // a cell whose `x·p` overflows is not finite and declines). With
  // an integer it answers an exact rational (`(1/3)·2` is `2/3`), which a
  // double does not hold, so a cell with an integer declines (see the loop
  // below).
  let rationalScalar = false;
  let rationalProduct: [number, number] | undefined = undefined;
  let listColumn = 0;
  for (const op of ops) {
    if (
      ops.length === 2 &&
      (operator === 'Add' || operator === 'Multiply') &&
      machineListOf(op) === undefined
    ) {
      const q = rationalScalarOf(op);
      if (q !== undefined) {
        rationalScalar = true;
        if (operator === 'Multiply') rationalProduct = q;
        listColumn = 1 - columns.length;
        columns.push(q[0] / q[1]);
        columnFloats.push(false);
        continue;
      }
    }
    const list = machineListOf(op);
    if (list !== undefined) {
      const values = list.array;
      if (values === undefined) return undefined;
      if (length !== undefined && values.length !== length) return undefined;
      length = values.length;
      if (!holdsDoubles(list)) return undefined;
      columns.push(values);
      columnFloats.push(listFloats(list));
      continue;
    }
    const k = machineNumberOf(op);
    if (k === undefined || !Number.isFinite(k) || isExactNonInteger(op, k))
      return undefined;
    if (!isStoredAsDouble(op)) return undefined;
    columns.push(k);
    columnFloats.push(isNumber(op) && !op.isExact);
  }
  if (length === undefined || length === 0) return undefined;

  const out = new Array<number>(length);
  const cell = new Array<number>(columns.length);
  const floats = new IntegerResultExactness();
  for (let i = 0; i < length; i++) {
    if ((i & DEADLINE_STRIDE) === DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    let cellFloat = false;
    let exactZero = false;
    for (let c = 0; c < columns.length; c++) {
      const column = columns[c];
      const x = typeof column === 'number' ? column : column[i];
      if (!Number.isFinite(x)) return undefined;
      // An integer past the safe range may be an exact big integer in the
      // interpreter, which the double does not hold (the double boxes as a
      // float).
      if (Number.isInteger(x) && !Number.isSafeInteger(x)) return undefined;
      const float = columnFloats[c] || !Number.isInteger(x);
      // An exact integer with an exact rational: an exact rational result.
      if (rationalScalar && typeof column !== 'number' && !float)
        return undefined;
      if (!float && x === 0) exactZero = true;
      if (float) cellFloat = true;
      cell[c] = x;
    }
    // A product with an exact `0` factor is the exact `0` in the
    // interpreter, also beside a float (`0 · 2.5` is `0`, not the float
    // `0`). The cell is recorded as that exact integer.
    if (exactZero && operator === 'Multiply') cellFloat = false;
    // A quotient of two exact integers is exact: an integer when the
    // divisor divides the dividend, else an exact rational, which a double
    // does not hold.
    if (kernel.arity === 2 && !cellFloat && cell[0] % cell[1] !== 0)
      return undefined;
    const r =
      kernel.arity === 1
        ? kernel.apply(cell[0], 0)
        : kernel.arity === 2
          ? kernel.apply(cell[0], cell[1])
          : rationalProduct !== undefined
            ? (cell[listColumn] * rationalProduct[0]) / rationalProduct[1]
            : foldExactFirst(kernel, cell);
    // A `NaN` or an infinite result, and an integer result past the safe
    // range (an exact big integer in the interpreter when every operand is
    // an integer, where the double boxes as a float), are decided by the
    // interpreter.
    if (r === undefined || !Number.isFinite(r)) return undefined;
    if (Number.isInteger(r) && !Number.isSafeInteger(r)) return undefined;
    if (!floats.note(r, cellFloat)) return undefined;
    // `-0` is stored as `0`, as the `array` of a list stores it.
    out[i] = r === 0 ? 0 : r;
  }
  return ce._list(out, floats.floats);
}

/**
 * The exactness of the integer-valued results of a computation on doubles,
 * recorded cell by cell. A cell with a float operand gives a float, even when
 * its value is an integer (`2 · 0.5` is the float `1`); a cell of exact
 * integers gives an exact integer. A result with a fraction part is a float
 * either way. The list that holds the results records one flag for all its
 * integer-valued elements (`_numericStoreFloats`), so the two kinds cannot be
 * mixed: `note()` answers `false` when a result would mix them, and the
 * caller then declines, for the interpreter to compute the cells one by one.
 */
class IntegerResultExactness {
  private exact = false;
  /** Is some integer-valued result a float? */
  floats = false;

  note(r: number, cellFloat: boolean): boolean {
    if (!Number.isInteger(r)) return true;
    if (cellFloat) this.floats = true;
    else this.exact = true;
    return !(this.floats && this.exact);
  }
}

/**
 * The interpreter checks the evaluation deadline every 256 elements. A cell
 * of {@link bigFloatBroadcast} is an operation on big decimals and the boxing
 * of its result, which costs about as much as a cell of the interpreter, so it
 * checks the deadline as often.
 */
const BIG_DEADLINE_STRIDE = 0xff;

/**
 * Element-wise `Add` and `Multiply` of two operands, and `Negate`, computed
 * on big decimals when the precision of the engine is above machine
 * precision. The answer is an ordinary `List` of big-number floats, computed
 * at once.
 *
 * Without this function, a broadcast over more than a hundred elements
 * answers a lazy `Map`, and a consumer such as `Min` evaluates a function
 * application for each element, about 1 to 3 µs each on a minified
 * production bundle (measured 2026-11-07 on 900 elements). A cell here is one
 * operation on big decimals and the boxing of its result.
 *
 * Each cell is the value that the interpreter computes for that cell, digit
 * for digit:
 *
 * - The interpreter computes a cell with a float operand with
 *   `BigDecimal.addBounded()`, `BigDecimal.mulBounded()` or
 *   `BigDecimal.neg()` on the decimals of the two operands, and these
 *   operations do not depend on the order of the operands. A cell is that one
 *   operation on the same decimals ({@link bigCellValueOf} gives the decimal
 *   of an operand), and a product with a factor `±1` keeps the digits of the
 *   other factor, as in the interpreter ({@link bigProduct}). The test file
 *   `test/compute-engine/collections/big-float-broadcast.test.ts` compares the cells with
 *   the element-by-element values.
 * - Every cell must have a float operand. A cell of exact integers is exact
 *   in the interpreter, and a broadcast of integers keeps the lazy `Map`
 *   that the exact compiled tier reads (`library/map-auto-compile.ts`).
 * - A product with an exact `0` operand declines: the interpreter answers the
 *   exact `0`, not a float.
 * - Every value is finite, and no operand is an exact rational, a radical or
 *   a complex value.
 *
 * `lists` says how the caller's route reads the elements of a list, and so
 * which decimals the cells must use:
 *
 * - `'elements'`: the boxed elements, as a lazy `Map` evaluates them (the
 *   broadcasts of `collection-utils.ts`). A list that holds its numbers
 *   unboxed boxes each double with `ce.number()`.
 * - `'doubles'`: the doubles of `array`, as the product of a scalar and a
 *   vector reads them from a packed tensor (`scaleTensor()` in
 *   `arithmetic-mul-div.ts`). The list must be a list of machine numbers
 *   (`_machineFloats` is defined).
 *
 * The answer is `undefined` when a condition above fails: the caller then
 * takes the route it took before.
 */
export function bigFloatBroadcast(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  lists: 'elements' | 'doubles'
): Expression | undefined {
  if (operator === 'Negate' ? ops.length !== 1 : ops.length !== 2)
    return undefined;
  if (operator !== 'Add' && operator !== 'Multiply' && operator !== 'Negate')
    return undefined;

  let length: number | undefined = undefined;
  const columns: (BigCellColumn | BigCellValue)[] = [];
  for (const op of ops) {
    const list = listValueOf(op);
    if (list !== undefined) {
      const column = bigCellColumnOf(ce, list, lists);
      if (column === undefined) return undefined;
      if (length !== undefined && column.decimals.length !== length)
        return undefined;
      length = column.decimals.length;
      columns.push(column);
      continue;
    }
    const value = bigCellValueOf(op);
    if (value === undefined) return undefined;
    columns.push(value);
  }
  if (length === undefined || length === 0) return undefined;

  const cellOf = (column: BigCellColumn | BigCellValue, i: number) =>
    'decimals' in column
      ? { decimal: column.decimals[i], float: column.floats[i] }
      : column;

  const out = new Array<Expression>(length);
  for (let i = 0; i < length; i++) {
    if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const a = cellOf(columns[0], i);
    let r: BigDecimal;
    if (operator === 'Negate') {
      if (!a.float) return undefined;
      r = a.decimal.neg();
    } else {
      const b = cellOf(columns[1], i);
      if (!a.float && !b.float) return undefined;
      const denominator =
        'denominator' in a ? a.denominator : (b as BigCellValue).denominator;
      if (operator === 'Add') {
        if (denominator !== undefined) return undefined;
        r = a.decimal.addBounded(b.decimal, ce.precision);
      } else {
        if (
          (!a.float && a.decimal.isZero()) ||
          (!b.float && b.decimal.isZero())
        )
          return undefined;
        r = bigProduct(a.decimal, b.decimal, ce.precision);
        if (denominator !== undefined) r = r.div(denominator, ce.precision);
      }
    }
    out[i] = ce.number(ce._inexactNumericValue(r));
  }
  return ce.function('List', out);
}

/**
 * The product of two decimals as the interpreter computes it. A factor equal
 * to `1` or `-1`, exact or a float, gives the other factor, or its negation,
 * with all its digits (`BigNumericValue.mul()` and `ExactNumericValue.mul()`
 * do not multiply then). Every other product is `mulBounded()`, which rounds
 * past twice `prec`, the precision of the engine: an operand can hold more
 * digits than that, because `addBounded()` keeps them.
 */
function bigProduct(a: BigDecimal, b: BigDecimal, prec: number): BigDecimal {
  if (a.eq(1)) return b;
  if (a.eq(-1)) return b.neg();
  if (b.eq(1)) return a;
  if (b.eq(-1)) return a.neg();
  return a.mulBounded(b, prec);
}

/** An operand of a cell of {@link bigFloatBroadcast}: the decimal that the
 * interpreter computes with, and whether the operand is a float. */
interface BigCellValue {
  decimal: BigDecimal;
  float: boolean;
  /** The denominator of an exact fraction, whose numerator is `decimal`. */
  denominator?: BigDecimal;
}

/** The operands of the cells of {@link bigFloatBroadcast} that one list
 * gives, one entry per element. */
interface BigCellColumn {
  decimals: BigDecimal[];
  floats: boolean[];
}

/**
 * The decimal that the interpreter computes with above machine precision for
 * the boxed number `x`, or `undefined` when this module does not know it:
 *
 * - a number whose value is a JavaScript number: the interpreter makes its
 *   big-number value with `new BigDecimal(x)`. It is a float, or an exact
 *   integer when the boxed number is exact;
 * - a big-number float: its own decimal;
 * - an exact integer: its decimal, when it is a safe integer.
 *
 * `undefined` for every other value: an exact rational, a radical, a complex
 * value, `NaN`, an infinity, and a machine float (a float made at machine
 * precision, whose stored value is a double). The interpreter does not
 * compute a machine float as a big decimal.
 */
function bigCellValueOf(x: Expression): BigCellValue | undefined {
  if (!isNumber(x)) return undefined;
  const nv = x.numericValue;
  if (typeof nv === 'number') {
    if (!Number.isFinite(nv)) return undefined;
    if (x.isExact && !Number.isSafeInteger(nv)) return undefined;
    return { decimal: new BigDecimal(nv), float: !x.isExact };
  }
  if (nv.isComplex || nv.isNaN) return undefined;
  if (nv.isExact) {
    const exact = nv as {
      radical?: number;
      rational?: [number | bigint, number | bigint];
    };
    if (exact.radical !== 1 || exact.rational === undefined) return undefined;
    const [n, d] = exact.rational;
    if (!Number.isSafeInteger(Number(n)) || !Number.isSafeInteger(Number(d)))
      return undefined;
    // A fraction `n/d` is its numerator and its denominator: a product
    // with it is `(x·n)/d`, the numerator first, as the scalar product
    // computes it (`mulNEvaluated()`) (CE-1653).
    if (Number(d) !== 1)
      return {
        decimal: new BigDecimal(Number(n)),
        float: false,
        denominator: new BigDecimal(Number(d)),
      };
    return { decimal: new BigDecimal(Number(n)), float: false };
  }
  const decimal = (nv as { decimal?: unknown }).decimal;
  if (!(decimal instanceof BigDecimal) || !decimal.isFinite()) return undefined;
  return { decimal, float: true };
}

/**
 * The operands that the elements of `list` give to the cells of
 * {@link bigFloatBroadcast}, read as `lists` says, or `undefined` when an
 * element is not a number that the function computes with.
 *
 * A double is converted with `new BigDecimal()`, as `ce.number()` of the
 * double does above machine precision. An integer-valued double is a float
 * when the list records that its integer-valued elements are floats
 * (`_machineFloats`); otherwise it is an exact integer. An integer-valued
 * double past the safe integers declines: `ce.number()` makes it a float,
 * whatever the flag says.
 *
 * The loops check the evaluation deadline as the loop of the cells does.
 */
function bigCellColumnOf(
  ce: Expression['engine'],
  list: Expression,
  lists: 'elements' | 'doubles'
): BigCellColumn | undefined {
  if (!isFunction(list)) return undefined;
  if (lists === 'doubles' || list._numericStore !== undefined) {
    const floatIntegers = list._machineFloats;
    if (floatIntegers === undefined) return undefined;
    const values = list.array;
    if (values === undefined) return undefined;
    const decimals = new Array<BigDecimal>(values.length);
    const floats = new Array<boolean>(values.length);
    for (let i = 0; i < values.length; i++) {
      if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
        checkDeadline(ce._deadlineFrame);
      const v = values[i];
      if (!Number.isFinite(v)) return undefined;
      const integer = Number.isInteger(v);
      if (integer && !Number.isSafeInteger(v)) return undefined;
      decimals[i] = new BigDecimal(v);
      floats[i] = floatIntegers || !integer;
    }
    return { decimals, floats };
  }
  const elements = list.ops;
  const decimals = new Array<BigDecimal>(elements.length);
  const floats = new Array<boolean>(elements.length);
  for (let i = 0; i < elements.length; i++) {
    if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const value = bigCellValueOf(elements[i]);
    // A column holds no denominator: an element that is a fraction declines
    // the kernel (only a scalar operand can be a fraction).
    if (value === undefined || value.denominator !== undefined)
      return undefined;
    decimals[i] = value.decimal;
    floats[i] = value.float;
  }
  return { decimals, floats };
}

/** Are the integer-valued elements of this list of machine numbers floats
 * (`FunctionInterface._machineFloats`)? */
function listFloats(list: Expression): boolean {
  return isFunction(list) && list._machineFloats === true;
}

/**
 * A function of one machine number, computed on doubles for a whole list.
 *
 * `apply` is the primitive the interpreter's scalar route calls for a
 * machine number, measured bit for bit on 3,000 random floats per head under
 * `evaluate()` and under `N()`; a kernel whose head takes another route on
 * some input declines that input:
 *
 * - `routes`: `'N'` for a kernel used under `N()` only (the power of the
 *   numeric `e`, whose base exists only on that route); `'both'` otherwise.
 * - `avoid`: the arguments that `evaluate()` answers exactly, for a head
 *   that computes the primitive on every other argument: a power of `e`
 *   answers `√e` for the exponent `0.5`. The trigonometric functions and
 *   their inverses need none: `evaluate()` answers an exact value only for
 *   an exact argument (an exact rational multiple of `π` for `Sin`, an
 *   exact `1/2` for `Arcsin`), and a float is never special:
 *   `Sin(3.141592653589793)` is the float `Math.sin` gives,
 *   `1.2246467991473532e-16`, and `Arcsin(0.5)` is `0.5235987755982989`,
 *   not `π/6`.
 * - `integers`: whether an integer element is admitted under `evaluate()`.
 *   `Sinh(1)` and `Sqrt(2)` are exact there, `|−3|`, `⌊2.5⌋` and `3^2`
 *   are the integers the primitive gives. Under `N()` an integer element is
 *   admitted by every kernel: the interpreter numericizes it, and where it
 *   answers an exact value (`Sqrt(4)`, `Sinh(0)`) that value is the double.
 * - `domain`: the arguments with a finite real value. A negative argument of
 *   `Sqrt` or `Ln` has a complex value; `Arcsin` outside `[−1, 1]` too.
 * - `pole`: `Tan` and its three relatives answer the pole `~oo` when the
 *   argument is within its rounding error of a pole (`isMachineTrigPole`:
 *   `|value|·min(|x|, 2⁴⁰)·100·2⁻⁵³ ≥ 1`). The kernel declines such an
 *   element, and the scalar route answers it.
 * - `exactResult`: the result under `evaluate()` is an exact integer, also
 *   for a float argument. The rounding functions (`Floor`, `Ceil`, `Round`)
 *   do this on the scalar route, as in Mathematica: `Floor(2.7)` is the
 *   integer `2`, not the float `2.0` (cortex-js/compute-engine#351). Under
 *   `N()` the result is a float, as for the other kernels.
 * - The trigonometric heads read `ce.angularUnit`: in another unit than
 *   radians the argument is converted first, which the kernel does not do.
 */
interface MachineFunctionKernel {
  /** The second argument is the tie rule of the engine (`ce.roundingTies`),
   * which only the kernel of `Round` reads. */
  apply: (x: number, ties: RoundingTies) => number;
  routes: 'both' | 'N';
  integers: boolean;
  domain?: (x: number) => boolean;
  avoid?: (x: number) => boolean;
  pole?: boolean;
  angle?: boolean;
  exactResult?: boolean;
}

const FUNCTION_KERNELS: Record<string, MachineFunctionKernel> = {
  Sin: {
    apply: Math.sin,
    routes: 'both',
    integers: false,
    angle: true,
  },
  Cos: {
    apply: Math.cos,
    routes: 'both',
    integers: false,
    angle: true,
  },
  Tan: {
    apply: Math.tan,
    routes: 'both',
    integers: false,
    angle: true,
    pole: true,
  },
  Cot: {
    apply: (x) => 1 / Math.tan(x),
    routes: 'both',
    integers: false,
    angle: true,
    pole: true,
  },
  Sec: {
    apply: (x) => 1 / Math.cos(x),
    routes: 'both',
    integers: false,
    angle: true,
    pole: true,
  },
  Csc: {
    apply: (x) => 1 / Math.sin(x),
    routes: 'both',
    integers: false,
    angle: true,
    pole: true,
  },
  Arctan: {
    apply: Math.atan,
    routes: 'both',
    integers: false,
    angle: true,
  },
  Arcsin: {
    apply: Math.asin,
    routes: 'both',
    integers: false,
    angle: true,
    domain: (x) => x >= -1 && x <= 1,
  },
  Arccos: {
    apply: Math.acos,
    routes: 'both',
    integers: false,
    angle: true,
    domain: (x) => x >= -1 && x <= 1,
  },
  Sinh: { apply: Math.sinh, routes: 'both', integers: false },
  Cosh: { apply: Math.cosh, routes: 'both', integers: false },
  Tanh: { apply: Math.tanh, routes: 'both', integers: false },
  Ln: {
    apply: Math.log,
    routes: 'both',
    integers: false,
    domain: (x) => x > 0,
  },
  // `Math.log10` and `Math.log2` are the primitives of the `N()` route and
  // of the compiled code; `evaluate()` of a scalar computes the logarithm
  // another way and differs from them in the last digit on about half of
  // the arguments, which is accepted (see the note on the heads above).
  Log: {
    apply: Math.log10,
    routes: 'both',
    integers: false,
    domain: (x) => x > 0,
  },
  Lb: {
    apply: Math.log2,
    routes: 'both',
    integers: false,
    domain: (x) => x > 0,
  },
  Sqrt: {
    apply: Math.sqrt,
    routes: 'both',
    integers: false,
    domain: (x) => x >= 0,
  },
  Abs: { apply: Math.abs, routes: 'both', integers: true },
  Floor: {
    apply: Math.floor,
    routes: 'both',
    integers: true,
    exactResult: true,
  },
  Ceil: { apply: Math.ceil, routes: 'both', integers: true, exactResult: true },
  // A value halfway between two integers is rounded with the rule of
  // `ce.roundingTies` (the second argument of `apply`), which is what the
  // scalar route answers. JavaScript `Math.round` always rounds a half toward
  // `+∞`, so the kernel is `roundToInteger`, not the bare primitive.
  Round: {
    apply: roundToInteger,
    routes: 'both',
    integers: true,
    exactResult: true,
  },
};

/**
 * The kernel of `Power` with a machine-number exponent `k`, or of a power
 * of `e` with a list exponent, as {@link machineFunctionBroadcast} applies it.
 *
 * A power of a machine float is `x ** k` (`Math.pow`), measured bit for bit
 * against the scalar route for `k` from −5 to 7 (an exponent of −1 never
 * arrives: `Power(x, −1)` is canonically `Divide(1, x)`). An integer element
 * is admitted only for a positive integer `k`, where the interpreter answers
 * the exact integer the primitive gives; a negative `k` gives an exact
 * rational, and a non-integer `k` a value the interpreter may keep exact. A
 * non-integer `k` needs a non-negative base (a negative base has a complex
 * value), and a negative `k` a non-zero base (the pole is `~oo`). A power of
 * `e` is `Math.exp` (the same primitive as `Exp(x).evaluate()`); under
 * `evaluate()` an integer exponent (`e^2` stays exact) and `0.5` (`√e`)
 * decline.
 */
function powerKernel(
  ce: Expression['engine'],
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): [MachineFunctionKernel, Expression] | undefined {
  if (ops.length !== 2) return undefined;
  const [base, exponent] = ops;
  if (numericApproximation && base === ce.E.N())
    return [{ apply: Math.exp, routes: 'N', integers: true }, exponent];
  // `Exp(x)` is canonically `Power(e, x)`. Under `evaluate()` the interpreter
  // keeps `e^k` exact for an integer `k` (excluded by `integers: false`) and
  // answers `√e` for `0.5`; every other float gives the float `Math.exp`
  // gives (measured on a grid of 1,000 values).
  if (!numericApproximation && isLibraryConstant(base, 'ExponentialE'))
    return [
      {
        apply: Math.exp,
        routes: 'both',
        integers: false,
        avoid: (x) => x === 0.5,
      },
      exponent,
    ];
  const k = machineNumberOf(exponent);
  if (
    k === undefined ||
    !Number.isFinite(k) ||
    k === 0 ||
    isExactNonInteger(exponent, k) ||
    !isStoredAsDouble(exponent)
  )
    return undefined;
  if (Number.isInteger(k)) {
    if (k > 0)
      return [{ apply: (x) => x ** k, routes: 'both', integers: true }, base];
    return [
      {
        apply: (x) => x ** k,
        routes: 'both',
        integers: false,
        domain: (x) => x !== 0,
      },
      base,
    ];
  }
  return [
    {
      apply: (x) => x ** k,
      routes: 'both',
      integers: false,
      domain: (x) => x >= 0,
    },
    base,
  ];
}

/**
 * `operator` applied to every element of a `List` of machine numbers, on
 * doubles, when a kernel exists for it ({@link FUNCTION_KERNELS},
 * {@link powerKernel}) and every element is one the kernel gives the
 * interpreter's value for; `undefined` otherwise. The result of every
 * element must be finite (a `NaN` or an infinite result means a value the
 * interpreter decides another way), and an integer result past the safe
 * range declines as in {@link machineBroadcast}.
 */
function machineFunctionBroadcast(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean
): Expression | undefined {
  let kernel: MachineFunctionKernel | undefined;
  let operand: Expression | undefined;
  // Is the other operand of the kernel a float (the exponent of a power, the
  // base of a logarithm, or the numeric `e` of `N()`)? Every result is then
  // a float.
  let scalarFloat = false;
  if (operator === 'Power') {
    const found = powerKernel(ce, ops, numericApproximation);
    if (found === undefined) return undefined;
    [kernel, operand] = found;
    const other = operand === ops[0] ? ops[1] : ops[0];
    scalarFloat = isNumber(other) && !other.isExact;
  } else if (operator === 'Log' && ops.length === 2) {
    // `Lb(x)` is canonically `Log(x, 2)`. A base of 2 or 10 has its own
    // primitive on the scalar route (`Math.log2`, `Math.log10`); another base
    // is a quotient of two logarithms and has no kernel.
    const base = machineNumberOf(ops[1]);
    if (base !== 2 && base !== 10) return undefined;
    kernel = FUNCTION_KERNELS[base === 2 ? 'Lb' : 'Log'];
    operand = ops[0];
    scalarFloat = isNumber(ops[1]) && !ops[1].isExact;
  } else {
    if (ops.length !== 1) return undefined;
    kernel = FUNCTION_KERNELS[operator];
    operand = ops[0];
  }
  if (kernel === undefined) return undefined;
  if (kernel.routes === 'N' && !numericApproximation) return undefined;
  if (kernel.angle && ce.angularUnit !== 'rad') return undefined;

  const list = machineListOf(operand);
  if (list === undefined || !holdsDoubles(list)) return undefined;
  const values = list.array;
  if (values === undefined || values.length === 0) return undefined;

  // An integer-valued element of a list of floats is a float, which every
  // kernel admits: `Sin(1.0)` is the float `Math.sin(1)`.
  const floatElements = listFloats(list);
  const admitsIntegers = numericApproximation || kernel.integers;
  const floats = new IntegerResultExactness();
  const ties = ce.roundingTies;
  const out = new Array<number>(values.length);
  for (let i = 0; i < values.length; i++) {
    if ((i & DEADLINE_STRIDE) === DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const x = values[i];
    if (!Number.isFinite(x)) return undefined;
    // A float scalar operand (`L^{0.5}`, `Log(L, 10.0)`) makes the element a
    // float cell too, so an integer element is admitted.
    const float = floatElements || scalarFloat || !Number.isInteger(x);
    if (!admitsIntegers && !float) return undefined;
    if (kernel.domain !== undefined && !kernel.domain(x)) return undefined;
    if (!numericApproximation && kernel.avoid !== undefined && kernel.avoid(x))
      return undefined;
    const r = kernel.apply(x, ties);
    if (!Number.isFinite(r)) return undefined;
    if (kernel.pole === true && isMachineTrigPole(r, x)) return undefined;
    if (Number.isInteger(r) && !Number.isSafeInteger(r)) return undefined;
    const floatResult =
      float && (numericApproximation || kernel.exactResult !== true);
    if (!floats.note(r, floatResult)) return undefined;
    out[i] = r === 0 ? 0 : r;
  }
  return ce._list(out, floats.floats);
}

/**
 * Can {@link machineBroadcast} compute `operator` at once, for some list of
 * numbers? When the answer is `false`, the result for a list of more than a
 * hundred elements is always a lazy `Map`. When it is `true`, the elements
 * decide, and so do the operands that are not known before the evaluation.
 *
 * `ops` holds the canonical operands. A `Power` and a `Log` have a kernel for
 * some operands only: `2^L` and `Log(L, 3)` have none. With no `ops`, the
 * answer is `true` for these two operators. A variable that holds one number
 * is taken for a base other than `e`. With `isListBase`, the base of a `Power`
 * can be a list although its type says one number.
 */
export function mayBroadcastAtOnce(
  operator: string,
  ops?: ReadonlyArray<Expression>,
  isListBase = false
): boolean {
  if (Object.hasOwn(KERNELS, operator)) return true;
  if (operator !== 'Power' && operator !== 'Log')
    return Object.hasOwn(FUNCTION_KERNELS, operator);
  if (ops === undefined || ops.length === 0) return true;
  const ce = ops[0].engine;
  if (operator === 'Log') {
    if (ops.length === 1) return true;
    const base = ops[1];
    if (isNumber(base)) return [2, 10].includes(machineNumberOf(base) ?? 0);
    return [2, 10].some((x) => canHold(base, ce.number(x)));
  }
  if (ops.length !== 2) return false;
  if (powerKernel(ce, ops, false) !== undefined) return true;
  const [base, exponent] = ops;
  // When the base is one number, only the exponent can be the list.
  if (!isListBase && isSubtype(base.type.type, 'number')) return false;
  return (
    !isFixed(exponent) && !isSubtype(exponent.type.type, 'indexed_collection')
  );
}

/** Is `x` a number, or a constant of the library, which evaluation keeps? */
function isFixed(x: Expression): boolean {
  return isNumber(x) || (isSymbol(x) && isLibraryOperator(x.engine, x.symbol));
}

/** Can the value of `x`, which is known only when it is evaluated, be the
 * number `value`? */
function canHold(x: Expression, value: Expression): boolean {
  if (isFixed(x)) return false;
  return x.type.isUnknown || isSubtype(value.type.type, x.type.type);
}

/** Does the engine compute a float as a double? The test is the one
 * `bignumPreferred()` makes (`boxed-expression/utils.ts`); that module cannot
 * be imported here, because it imports, through the operator definitions,
 * the module that imports this one. */
function atMachinePrecision(ce: Expression['engine']): boolean {
  return ce.precision <= MACHINE_PRECISION;
}

/**
 * The fold of one cell of an `Add` or a `Multiply` over `values`, in the
 * interpreter's order: the integers first (an exact partial result, which
 * declines past the safe range), then the floats from left to right.
 * `undefined` when an exact partial result leaves the safe range.
 */
function foldExactFirst(
  kernel: MachineKernel,
  values: readonly number[]
): number | undefined {
  let exact: number | undefined = undefined;
  for (const x of values) {
    if (!Number.isInteger(x)) continue;
    exact = exact === undefined ? x : kernel.apply(exact, x);
    if (!Number.isSafeInteger(exact)) return undefined;
  }
  let r = exact;
  for (const x of values) {
    if (Number.isInteger(x)) continue;
    r = r === undefined ? x : kernel.apply(r, x);
  }
  return r;
}

interface MachineKernel {
  /** One operand; exactly two; or two or more, folded with the integers
   * first, then the floats. */
  arity: 1 | 2 | 'n';
  /** The second argument is `0` for a kernel of arity 1. */
  apply: (x: number, y: number) => number;
}

/**
 * The kernels of arithmetic. `Divide` is the quotient of two doubles, one
 * correctly rounded operation, which is the float that the interpreter
 * gives for a cell with a float operand (compared on 19,895 random pairs of
 * doubles at machine precision, 2026-11-07). A cell of two exact integers
 * is exact in the interpreter: the kernel gives it only when the divisor
 * divides the dividend, and otherwise the broadcast declines, because the
 * interpreter answers an exact rational (`7/2`).
 */
const KERNELS: Record<string, MachineKernel> = {
  Add: { arity: 'n', apply: (x, y) => x + y },
  Multiply: { arity: 'n', apply: (x, y) => x * y },
  Negate: { arity: 1, apply: (x) => -x },
  Divide: { arity: 2, apply: (x, y) => x / y },
};

/** Is the definition of `operator` that evaluation uses the one the standard
 * library declared? A host can declare its own `Add` in a scope; its element
 * function is then unknown to this module. `operator` can also be the name of
 * a constant. */
function isLibraryOperator(
  ce: Expression['engine'],
  operator: string
): boolean {
  const def = ce.lookupDefinition(operator);
  if (def === undefined) return false;
  let scope = ce.context.lexicalScope;
  while (scope.parent) scope = scope.parent;
  return scope.bindings.get(operator) === def;
}

/**
 * The `List` of machine numbers that `x` is, or that the symbol `x` holds, or
 * `undefined`. The list may hold floats with an integer value (`[0.5, 2.0]`,
 * or a list that a float computation produced): its `_machineFloats` says
 * whether its integer-valued elements are floats, and a list that mixes
 * exact integers with such floats is not answered.
 *
 * The value of a symbol is READ (`value`), never evaluated. A list of machine
 * numbers is written-out data, which evaluates to itself, so reading it is
 * the same as evaluating it. Any other value is not this function's to
 * evaluate: the caller then takes the route it took before, which evaluates
 * the symbol, and an evaluation made here would be a second one (work done
 * twice, and an effect run twice if the value has one). A symbol that holds
 * another symbol is followed, a few steps at most, so that a cycle ends.
 */
export function machineListOf(x: Expression): Expression | undefined {
  const list = listValueOf(x);
  if (!isFunction(list) || list._machineFloats === undefined) return undefined;
  return list;
}

/**
 * The element-wise sum or product of the two evaluated operands `values`,
 * computed on doubles by {@link machineBroadcast}, when each operand is a
 * list of machine numbers with more than `eagerLimit` elements, the engine
 * is at machine precision, and the evaluation is not a numeric
 * approximation (`N()`). When an operand holds a complex number, the sum or
 * the product is computed by {@link complexBroadcast}, and one operand can
 * then be a number (`i · L`). `undefined` otherwise, and when both functions
 * decline (for example for lists of two lengths): the caller then computes
 * the cells one by one, as before.
 *
 * The callers are the tensor kernels of `Add` and `Multiply`
 * (`addTensors()` in `arithmetic-add.ts`, `mulTensors()` in
 * `arithmetic-mul-div.ts`), which take a sum or a product of two lists
 * before the broadcast that calls `machineBroadcast()` sees it. Those
 * kernels compute each cell as a sum or a product of two boxed numbers,
 * several microseconds per cell; this function computes all the cells on
 * doubles. A cell of two operands is one correctly rounded operation, so the
 * double is the value that the tensor kernel computes for the cell, and a
 * cell of exact integers, or a product with an exact `0` factor, stays
 * exact. With three or more operands, the tensor kernel and
 * `machineBroadcast()` combine the operands in different orders, so such a
 * sum or product declines. Lists of at most `eagerLimit` elements keep the
 * cells as boxed numbers, as their broadcast does.
 */
export function machinePairBroadcast(
  ce: Expression['engine'],
  operator: 'Add' | 'Multiply',
  values: ReadonlyArray<Expression>,
  eagerLimit: number,
  numericApproximation: boolean
): Expression | undefined {
  if (numericApproximation || values.length !== 2) return undefined;
  if (!atMachinePrecision(ce)) return undefined;
  let machineLists = 0;
  let lists = 0;
  for (const x of values) {
    const list = listValueOf(x);
    if (!isFunction(list)) continue;
    if (list.nops <= eagerLimit) return undefined;
    lists += 1;
    if (machineListOf(list)?.array !== undefined) machineLists += 1;
  }
  if (lists === 0) return undefined;
  // A list of real machine numbers beside a number is scaled by the tensor
  // kernel of `Multiply` (`scaleMachineVector()` in `arithmetic-mul-div.ts`),
  // so the real computation is tried only for two lists.
  if (machineLists === 2) {
    const real = realMachineBroadcast(ce, operator, values, false);
    if (real !== undefined) return real;
  }
  return complexBroadcast(ce, operator, values, false);
}

/**
 * The operators of {@link complexBroadcast}, with their number of operands,
 * and the operation on the numeric values of one cell. Each operation is the
 * one that the library calls for the cells that {@link kernelComputes}
 * admits: `NumericValue.add()`, `mul()`, `div()` and `neg()`, and for
 * `Conjugate` the
 * float with the opposite imaginary part (the `evaluate` handler of
 * `Conjugate` in `library/complex.ts`; a real float is its own conjugate).
 */
const COMPLEX_KERNELS: Record<
  string,
  {
    arity: 1 | 2;
    apply: (
      ce: Expression['engine'],
      a: NumericValue,
      b: NumericValue
    ) => NumericValue;
  }
> = {
  Add: { arity: 2, apply: (ce, a, b) => a.add(b, ce.precision) },
  Multiply: { arity: 2, apply: (ce, a, b) => a.mul(b, ce.precision) },
  Divide: { arity: 2, apply: (ce, a, b) => a.div(b, ce.precision) },
  Negate: { arity: 1, apply: (_ce, a) => a.neg() },
  Conjugate: {
    arity: 1,
    apply: (ce, a) =>
      a.im === 0 ? a : ce._inexactNumericValue({ re: a.re, im: -a.im }),
  },
};

/**
 * Element-wise `Add`, `Multiply` and `Divide` of two operands, `Negate` and
 * `Conjugate`, at machine precision, over operands of which at least one
 * holds a complex number (`Z / (X + i·Y)` with `X`, `Y` and `Z` lists of
 * real numbers). The answer is an ordinary `List` of boxed numbers, computed
 * at once.
 *
 * Without this function, a broadcast over more than a hundred elements
 * answers a lazy `Map`, whose elements cost about 4 µs each, paid again by
 * each consumer; the tensor kernels of `Add` and `Multiply` compute a cell
 * at about the same cost. A cell here is one operation on numeric values
 * and the boxing of its result.
 *
 * Each cell is the value that the route of the caller computes for that
 * cell:
 *
 * - For the cells that {@link kernelComputes} admits, the interpreter
 *   computes the operation of {@link COMPLEX_KERNELS} on the numeric values
 *   of the operands, in the order of the operands. A cell here is that
 *   operation on the same numeric values ({@link complexCellValueOf} gives
 *   the numeric value of an operand), when its result is a finite float, or,
 *   for a cell of exact operands, an exact Gaussian integer whose parts are
 *   safe integers. A float result equal to zero is not kept: its sign can
 *   differ. The test file `test/compute-engine/collections/complex-broadcast.test.ts`
 *   compares the cells with the values of the route of the caller.
 * - Any other cell (`Conjugate(2 - i)`, `0.5 / (2 - i)`, a quotient by `0`)
 *   is computed as `ce._fn(operator, args).evaluate()`, when `applications`
 *   is `true`: the caller is the broadcast of `collection-utils.ts`, which
 *   computes each cell that way, as each element of its lazy `Map` is. When
 *   such cells are more than an eighth of the cells, the function declines,
 *   and the caller keeps its lazy `Map`. When `applications` is `false` (the
 *   tensor kernels of `Add` and `Multiply`, which compute a cell in another
 *   way), such a cell declines.
 * - An operand is a finite number stored as a double
 *   ({@link isStoredAsDouble}): a machine float, real or complex, or an
 *   exact integer or Gaussian integer (`3`, `i`, `2 - i`). An exact
 *   rational, a radical, a big-number float, `NaN` and an infinity decline.
 * - The evaluation is not a numeric approximation (`N()`): the callers do
 *   not call this function then.
 * - At least one operand holds a complex number. Lists of real numbers are
 *   computed on doubles ({@link machineBroadcast}), or declined by it.
 *
 * The answer is `undefined` when a condition above fails: the caller then
 * takes the route it took before.
 */
function complexBroadcast(
  ce: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>,
  applications: boolean
): Expression | undefined {
  const kernel = COMPLEX_KERNELS[operator];
  if (kernel === undefined || ops.length !== kernel.arity) return undefined;
  if (!atMachinePrecision(ce) || !isLibraryOperator(ce, operator))
    return undefined;

  // A list of real machine numbers (its `array` is defined), and an operand
  // that is not a number with an imaginary part, hold no complex number.
  // When every operand is one of them, no cell can be complex, and the
  // function declines before it reads the elements. The `array` of a list is
  // cached, and the real computation has usually read it already.
  const mayHoldComplex = (op: Expression) => {
    const list = listValueOf(op);
    if (isFunction(list)) return list.array === undefined;
    if (!isNumber(op)) return false;
    const nv = op.numericValue;
    return typeof nv !== 'number' && nv.im !== 0;
  };
  if (!ops.some(mayHoldComplex)) return undefined;

  let length: number | undefined = undefined;
  let complex = false;
  const columns: (ComplexCellValue[] | ComplexCellValue)[] = [];
  for (const op of ops) {
    const list = listValueOf(op);
    if (!isFunction(list)) {
      const value = complexCellValueOf(ce, op);
      if (value === undefined) return undefined;
      if (value.value.im !== 0) complex = true;
      columns.push(value);
      continue;
    }
    if (length !== undefined && list.nops !== length) return undefined;
    length = list.nops;
    // A list that holds its numbers unboxed holds real numbers only.
    if (list._numericStore !== undefined) {
      const column = storeColumnOf(ce, list);
      if (column === undefined) return undefined;
      columns.push(column);
      continue;
    }
    const elements = list.ops;
    const column = new Array<ComplexCellValue>(elements.length);
    for (let i = 0; i < elements.length; i++) {
      if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
        checkDeadline(ce._deadlineFrame);
      const value = complexCellValueOf(ce, elements[i]);
      if (value === undefined) return undefined;
      if (value.value.im !== 0) complex = true;
      column[i] = value;
    }
    columns.push(column);
  }
  if (!complex || length === undefined || length === 0) return undefined;

  const cellOf = (column: ComplexCellValue[] | ComplexCellValue, i: number) =>
    Array.isArray(column) ? column[i] : column;

  const out = new Array<Expression>(length);
  // The cells that the operation of `COMPLEX_KERNELS` does not give.
  const others: number[] = [];
  for (let i = 0; i < length; i++) {
    if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const a = cellOf(columns[0], i);
    const b = kernel.arity === 2 ? cellOf(columns[1], i) : a;
    const r = kernelComputes(operator, a, b)
      ? kernel.apply(ce, a.value, b.value)
      : undefined;
    // A cell of exact operands gives an exact Gaussian integer; any other
    // cell gives a finite float that is not zero. The sign of a zero result
    // can differ from the interpreter's: `mul()` answers `+0` for a factor
    // `-0.0`, and `0.0 / (-1.25 - 0.75i)` is `+0` in the interpreter, where
    // `div()` gives `-0`.
    const exactCell = !a.float && !b.float;
    if (
      r !== undefined &&
      !r.isNaN &&
      Number.isFinite(r.re) &&
      Number.isFinite(r.im) &&
      (exactCell
        ? r.isExact && Number.isSafeInteger(r.re) && Number.isSafeInteger(r.im)
        : !r.isExact && (r.re !== 0 || r.im !== 0))
    ) {
      out[i] = ce.number(r);
      continue;
    }
    if (!applications) return undefined;
    others.push(i);
    // A cell computed by the interpreter costs about as much as reading one
    // element of the lazy `Map` of the caller. Above one cell in eight, the
    // answer computed at once would cost a large part of what reading every
    // element costs, and a consumer that reads only some elements of the
    // `Map` would pay for all of them: the function declines.
    if (others.length * 8 > length) return undefined;
  }
  // The other cells are computed as the route of the caller computes them.
  for (const i of others) {
    const args = ops.map((op) => {
      const list = listValueOf(op);
      return isFunction(list) ? list.ops[i] : op;
    });
    out[i] = ce._fn(operator, args).evaluate();
  }
  return ce.function('List', out);
}

/**
 * Is the cell `a`, `b` of `operator` computed by the operation of
 * {@link COMPLEX_KERNELS}, as the interpreter computes it? For a unary
 * operator, `b` is `a`. Each case below was compared with the
 * interpreter's value of the cell; the other cells are not:
 *
 * - `Add`, `Multiply` and `Negate`: every cell. The operands are floats or
 *   exact Gaussian integers ({@link complexCellValueOf}); a cell of two
 *   exact operands is kept only when its result is an exact Gaussian
 *   integer (`i · 3` is `3i`). One exception: a product of a float and an
 *   exact `0` is not admitted. The interpreter gives the exact `0` beside a
 *   real float (`2.5 · 0`), where `mul()` gives the float `0`.
 * - `Divide`: the divisor is a float. The interpreter divides by an exact
 *   divisor in another way: `0.0123 / (2 - i)` is `0.004920000000000001 +
 *   0.0024600000000000004i`, where `div()` gives `0.00492 + 0.00246i`.
 * - `Conjugate`: the operand is a float. The conjugate of an exact value is
 *   exact (`Conjugate(2 - i)` is `2 + i`), which the operation of
 *   {@link COMPLEX_KERNELS} does not give.
 */
function kernelComputes(
  operator: string,
  a: ComplexCellValue,
  b: ComplexCellValue
): boolean {
  if (operator === 'Divide') return b.float;
  if (operator === 'Conjugate') return a.float;
  if (operator === 'Multiply' && a.float !== b.float)
    return !(!a.float && a.value.isZero) && !(!b.float && b.value.isZero);
  return true;
}

/** An operand of a cell of {@link complexBroadcast}: the numeric value that
 * the interpreter computes with, and whether the operand is a float. */
interface ComplexCellValue {
  value: NumericValue;
  float: boolean;
}

/**
 * The numeric value with which the interpreter computes the boxed number
 * `x` at machine precision, as {@link complexBroadcast} admits it, or
 * `undefined`:
 *
 * - a number whose value is a JavaScript number: its numeric value is
 *   `ce._numericValue()` of that number, an exact integer for a safe
 *   integer, else a float;
 * - a float whose value is a double, real or complex (a machine numeric
 *   value): itself;
 * - an exact integer or Gaussian integer whose parts are safe integers:
 *   itself.
 *
 * `undefined` for a value that is not finite, an exact rational, a radical
 * and a big-number float.
 */
function complexCellValueOf(
  ce: Expression['engine'],
  x: Expression
): ComplexCellValue | undefined {
  if (!isNumber(x)) return undefined;
  const nv = x.numericValue;
  if (typeof nv === 'number') {
    if (!Number.isFinite(nv)) return undefined;
    const value = ce._numericValue(nv);
    return { value, float: !value.isExact };
  }
  if (nv.isNaN || !Number.isFinite(nv.re) || !Number.isFinite(nv.im))
    return undefined;
  if (nv.isExact) {
    if (!Number.isSafeInteger(nv.re) || !Number.isSafeInteger(nv.im))
      return undefined;
    return { value: nv, float: false };
  }
  if (!isStoredAsDouble(x)) return undefined;
  return { value: nv, float: true };
}

/**
 * The operands that the elements of a list that holds its numbers unboxed
 * (`_numericStore`) give to the cells of {@link complexBroadcast}. An element
 * is boxed as `boxStoreElement()` in `machine-number.ts` boxes it: a safe
 * integer is a float when the list records that its integer-valued elements
 * are floats, else an exact integer; any other double is a float. Its
 * numeric value is then the one {@link complexCellValueOf} gives.
 * `undefined` when an element is not finite.
 */
function storeColumnOf(
  ce: Expression['engine'],
  list: Expression
): ComplexCellValue[] | undefined {
  if (!isFunction(list)) return undefined;
  const values = list.array;
  if (values === undefined) return undefined;
  const floats = list._machineFloats === true;
  const column = new Array<ComplexCellValue>(values.length);
  for (let i = 0; i < values.length; i++) {
    if ((i & BIG_DEADLINE_STRIDE) === BIG_DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const v = values[i];
    if (!Number.isFinite(v)) return undefined;
    const value =
      floats && Number.isSafeInteger(v)
        ? ce._inexactNumericValue(v)
        : ce._numericValue(v);
    column[i] = { value, float: !value.isExact };
  }
  return column;
}

/**
 * The `List` that `x` is, or that the symbol `x` holds, or `undefined`. The
 * value of a symbol is read, never evaluated, for the reason that
 * {@link machineListOf} gives; a symbol that holds another symbol is
 * followed, a few steps at most, so that a cycle ends.
 */
function listValueOf(x: Expression): Expression | undefined {
  let list: Expression | undefined = x;
  for (let hops = 0; list !== undefined && isSymbol(list); hops++) {
    if (hops === 4) return undefined;
    list = list.value;
  }
  if (list === undefined || !isFunction(list, 'List')) return undefined;
  return list;
}

/**
 * Is this number stored in a form whose arithmetic is that of doubles: a
 * machine number, or an exact value? `false` for a float that holds decimal
 * digits (a big-number float), whose arithmetic is decimal whatever the
 * precision of the engine is now.
 */
export function isStoredAsDouble(x: Expression): boolean {
  if (!isNumber(x)) return false;
  const value = x.numericValue;
  if (typeof value === 'number' || value.isExact) return true;
  return typeof (value as { decimal?: unknown }).decimal === 'number';
}

/**
 * The list that holds `elements` unboxed (`ce.list()`), when that list is the
 * same list: the engine is at machine precision, and every element is a
 * machine number that `ce.number()` of its double reproduces, exactness
 * included (no exact rational such as `1/2`), and that computes as a double
 * ({@link isStoredAsDouble}). `undefined` otherwise, and for no element.
 *
 * A list built this way answers `array`, `isMachineNumeric` and its type
 * without a walk of its elements, which an ordinary `List` of ten thousand
 * boxed numbers pays (about 10 ms) each time a new one is made.
 */
export function machineListFrom(
  ce: Expression['engine'],
  elements: ReadonlyArray<Expression>
): Expression | undefined {
  const n = elements.length;
  if (n === 0 || !atMachinePrecision(ce)) return undefined;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    if ((i & DEADLINE_STRIDE) === DEADLINE_STRIDE)
      checkDeadline(ce._deadlineFrame);
    const el = elements[i];
    const x = machineNumberOf(el);
    if (x === undefined || isExactNonInteger(el, x) || !isStoredAsDouble(el))
      return undefined;
    out[i] = x === 0 ? 0 : x;
  }
  // The integer-valued elements must be all exact or all floats, which the
  // one flag of the store records.
  const kind = integerExactnessClass(elements, out);
  if (kind === undefined) return undefined;
  return ce._list(out, kind === 'float');
}

/**
 * The list of `n` copies of `value` that holds its numbers unboxed, when it
 * is the same list as the `List` of `n` boxed copies: `value` is an exact
 * integer that a double holds, at any precision, or a number that
 * {@link machineListFrom} admits. `undefined` otherwise, and for no element.
 */
export function machineListOfCopies(
  ce: Expression['engine'],
  value: Expression,
  n: number
): Expression | undefined {
  if (n < 1 || !isNumber(value)) return undefined;
  const x = machineNumberOf(value);
  if (x === undefined) return undefined;
  if (value.isExact && Number.isSafeInteger(x))
    return ce._list(new Array<number>(n).fill(x), false);
  const one = machineListFrom(ce, [value]);
  if (one === undefined || !isFunction(one)) return undefined;
  return ce._list(new Array<number>(n).fill(x), one._machineFloats === true);
}

/** The answer of {@link holdsDoubles} for a list, which does not change: the
 * operands of a boxed list are immutable. */
const holdsDoublesMemo = new WeakMap<Expression, boolean>();

/** Is every element of this machine-numeric list stored as a double
 * ({@link isStoredAsDouble})? A list that holds its numbers unboxed is, by
 * construction. */
export function holdsDoubles(list: Expression): boolean {
  if (!isFunction(list)) return false;
  if (list._numericStore !== undefined) return true;
  let answer = holdsDoublesMemo.get(list);
  if (answer === undefined) {
    answer = list.ops.every(isStoredAsDouble);
    holdsDoublesMemo.set(list, answer);
  }
  return answer;
}
