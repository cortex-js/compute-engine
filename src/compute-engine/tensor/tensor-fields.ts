import { Complex } from 'complex.js';
import { complexDivide } from '../numerics/numeric-complex.js';
import { MACHINE_PRECISION } from '../numerics/numeric.js';
import {
  Expression,
  IComputeEngine as ComputeEngine,
  DataTypeMap,
  TensorDataType,
  TensorField,
} from '../global-types.js';
import {
  isSymbol,
  isNumber,
  isFunction,
} from '../boxed-expression/type-guards.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { float64HoldsNumber } from '../boxed-expression/constraint-subject.js';
import { isLibraryConstant } from '../library-shadowing.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { stripNumericRanges } from '../../common/type/utils.js';
import { isComplexInfinityValue } from '../../common/type/types.js';

// Lazy reference to the n-ary `add()` from arithmetic-add.ts, registered by
// `init-lazy-refs.ts` — a static import here would close a dependency cycle
// (arithmetic-add → … → tensor-view → tensor-fields).
let _addN: ((...xs: Expression[]) => Expression) | undefined;
export function _setFieldAddN(fn: (...xs: Expression[]) => Expression): void {
  _addN = fn;
}

/**
 * The field of the cells of a tensor of type `dtype`.
 *
 * When `holdsFloat` is true (a float tensor, see `TensorData.holdsFloat`),
 * the numeric fields read every cell back as a float, also a cell whose
 * value is an integer. The `expression` field ignores it.
 *
 * @category Tensors */
export function makeTensorField<DT extends keyof DataTypeMap>(
  ce: ComputeEngine,
  dtype: DT,
  holdsFloat: boolean = false,
  cells?: ReadonlyArray<DataTypeMap[DT]>
): TensorField<DataTypeMap[DT]> {
  switch (dtype) {
    case 'float64':
    case 'float32':
    case 'int32':
    case 'uint8':
      return new TensorFieldNumber(ce, holdsFloat) as unknown as TensorField<
        DataTypeMap[DT]
      >;
    case 'complex128':
    case 'complex64':
      return new TensorFieldComplex(ce, holdsFloat) as unknown as TensorField<
        DataTypeMap[DT]
      >;
    case 'bool':
    // case 'string':
    case 'expression':
      return new TensorFieldExpression(
        ce,
        cells as ReadonlyArray<Expression> | undefined
      ) as unknown as TensorField<DataTypeMap[DT]>;
    case undefined:
      return new TensorFieldNumber(ce, holdsFloat) as unknown as TensorField<
        DataTypeMap[DT]
      >;
  }

  throw new Error(`Unknown dtype ${dtype}`);
}

/**
 * The largest number of distinct radicands in the cells of a matrix for which
 * the `expression` field multiplies two exact numbers exactly.
 */
const MAX_EXACT_RADICANDS = 2;

/**
 * True when the exact number literals of `cells`, at any depth, hold at most
 * `MAX_EXACT_RADICANDS` distinct square roots. With `k` radicands, a product
 * of cells is a sum of at most `2^k` products of roots, so a determinant or an
 * inverse stays small. With more, a product of two roots can have no exact
 * value (`√1009·√1013`) and the exact terms multiply: the determinant of an
 * 8×8 matrix of distinct roots took about a minute, and a power of a 4×4
 * matrix of distinct roots about 100 s.
 */
export function holdsFewRadicals(cells: ReadonlyArray<Expression>): boolean {
  const radicands = new Set<number>();
  const visit = (x: Expression): boolean => {
    if (isNumber(x)) {
      const value = x.numericValue;
      if (value instanceof ExactNumericValue) {
        if (value.radical > 1) radicands.add(value.radical);
        if (value.imRadical > 1) radicands.add(value.imRadical);
      }
      return radicands.size <= MAX_EXACT_RADICANDS;
    }
    if (isFunction(x)) return x.ops.every(visit);
    return true;
  };
  return cells.every(visit);
}

/**
 * The product of two cells of a matrix. When `exactProducts` is false (see
 * `holdsFewRadicals()`), the product of two exact numbers that has no exact
 * value (`√1009·√1013`) is a float, not a product of the two numbers.
 */
export function cellProduct(
  ce: ComputeEngine,
  lhs: Expression,
  rhs: Expression,
  exactProducts: boolean
): Expression {
  if (
    !exactProducts &&
    isNumber(lhs) &&
    isNumber(rhs) &&
    lhs.isExact &&
    rhs.isExact
  )
    return ce.number(
      ce._numericValue(lhs.numericValue).mul(rhs.numericValue, ce.precision)
    );
  return lhs.mul(rhs);
}

/** @category Tensors */
export class TensorFieldNumber implements TensorField<number> {
  one = 1;
  zero = 0;
  nan = NaN;

  /**
   * @param holdsFloat When true, every cell is read back as a float
   * (`expression()`), also a cell whose value is an integer.
   */
  constructor(
    private ce: ComputeEngine,
    private holdsFloat: boolean = false
  ) {}

  cast(x: number, dtype: 'float64'): undefined | number;
  cast(x: number, dtype: 'float32'): undefined | number;
  cast(x: number, dtype: 'int32'): undefined | number;
  cast(x: number, dtype: 'uint8'): undefined | number;
  cast(x: number, dtype: 'complex128'): undefined | Complex;
  cast(x: number, dtype: 'complex64'): undefined | Complex;
  cast(x: number, dtype: 'bool'): undefined | boolean;
  // cast(x: number, dtype: 'string'): undefined | string;
  cast(x: number, dtype: 'expression'): undefined | Expression;
  cast(x: number[], dtype: 'float64'): undefined | number[];
  cast(x: number[], dtype: 'float32'): undefined | number[];
  cast(x: number[], dtype: 'int32'): undefined | number[];
  cast(x: number[], dtype: 'uint8'): undefined | number[];
  cast(x: number[], dtype: 'complex128'): undefined | Complex[];
  cast(x: number[], dtype: 'complex64'): undefined | Complex[];
  cast(x: number[], dtype: 'bool'): undefined | boolean[];
  // cast(x: number[], dtype: 'string'): undefined | string[];
  cast(x: number[], dtype: 'expression'): undefined | Expression[];
  cast(
    x: number | number[],
    dtype: TensorDataType
  ):
    | undefined
    | Complex
    | number
    | boolean
    // | string
    | Expression
    | Complex[]
    | number[]
    | boolean[]
    // | string[]
    | Expression[] {
    const ce = this.ce;
    switch (dtype) {
      case 'float64':
      case 'float32':
      case 'int32':
      case 'uint8':
        return x;
      case 'complex128':
      case 'complex64':
        return Array.isArray(x)
          ? x.map((x) => ce.complex(x))
          : this.ce.complex(x);
      case 'bool':
        return Array.isArray(x)
          ? x.map((x) => (x === 0 ? false : true))
          : x === 0
            ? false
            : true;
      // case 'string':
      //   return Array.isArray(x)
      //     ? x.map((x) => Number(x).toString())
      //     : Number(x).toString();
      case 'expression':
        return Array.isArray(x)
          ? x.map((x) => this.expression(x))
          : this.expression(x);
    }
    throw new Error(`Cannot cast ${x} to ${dtype}`);
  }

  /**
   * The value of a cell as a number literal. `ce.number()` boxes a value
   * that is an integer as an exact integer, and any other value as a float.
   * In a float tensor, an integer value is boxed as a float too.
   */
  expression(x: number): Expression {
    if (this.holdsFloat && Number.isInteger(x))
      return this.ce.number(this.ce._inexactNumericValue(x + 0));
    return this.ce.number(x);
  }

  isZero(x: number): boolean {
    return x === 0;
  }

  isOne(x: number): boolean {
    return x === 1;
  }

  equals(lhs: number, rhs: number): boolean {
    return lhs === rhs;
  }

  add(lhs: number, rhs: number): number {
    return lhs + rhs;
  }

  addn(...xs: number[]): number {
    return xs.reduce((a, b) => a + b, 0);
  }

  neg(x: number): number {
    return -x;
  }

  sub(lhs: number, rhs: number): number {
    return lhs - rhs;
  }

  mul(lhs: number, rhs: number): number {
    return lhs * rhs;
  }

  muln(...xs: number[]): number {
    return xs.reduce((a, b) => a * b, 1);
  }

  div(lhs: number, rhs: number): number {
    return lhs / rhs;
  }

  pow(lhs: number, rhs: number): number {
    return lhs ** rhs;
  }

  conjugate(x: number): number {
    return x;
  }
}

/** @category Tensors */
export class TensorFieldExpression implements TensorField<Expression> {
  one: Expression;
  zero: Expression;
  nan: Expression;

  private ce: ComputeEngine;

  /** The cells of the tensor, read on the first product (`cellProduct()`) */
  private cells: ReadonlyArray<Expression> | undefined;
  private _exactProducts: boolean | undefined;

  constructor(ce: ComputeEngine, cells?: ReadonlyArray<Expression>) {
    this.one = ce.One;
    this.zero = ce.Zero;
    this.nan = ce.NaN;
    this.ce = ce;
    this.cells = cells;
  }

  /**
   * When false, the product of two exact numbers that has no exact value
   * (`√1009·√1013`) is a float. See `holdsFewRadicals()`.
   */
  private get exactProducts(): boolean {
    if (this._exactProducts === undefined) {
      this._exactProducts =
        this.cells === undefined || holdsFewRadicals(this.cells);
      this.cells = undefined;
    }
    return this._exactProducts;
  }

  cast(x: Expression, dtype: 'float64'): undefined | number;
  cast(x: Expression, dtype: 'float32'): undefined | number;
  cast(x: Expression, dtype: 'int32'): undefined | number;
  cast(x: Expression, dtype: 'uint8'): undefined | number;
  cast(x: Expression, dtype: 'complex128'): undefined | Complex;
  cast(x: Expression, dtype: 'complex64'): undefined | Complex;
  cast(x: Expression, dtype: 'bool'): undefined | boolean;
  // cast(x: Expression, dtype: 'string'): undefined | string;
  cast(x: Expression, dtype: 'expression'): undefined | Expression;
  cast(x: Expression[], dtype: 'float64'): undefined | number[];
  cast(x: Expression[], dtype: 'float32'): undefined | number[];
  cast(x: Expression[], dtype: 'int32'): undefined | number[];
  cast(x: Expression[], dtype: 'uint8'): undefined | number[];
  cast(x: Expression[], dtype: 'complex128'): undefined | Complex[];
  cast(x: Expression[], dtype: 'complex64'): undefined | Complex[];
  cast(x: Expression[], dtype: 'bool'): undefined | boolean[];
  // cast(x: Expression[], dtype: 'string'): undefined | string[];
  cast(x: Expression[], dtype: 'expression'): undefined | Expression[];
  cast(
    x: Expression | Expression[],
    dtype: TensorDataType
  ):
    | undefined
    | Complex
    | number
    | boolean
    // | string
    | Expression
    | Complex[]
    | number[]
    | boolean[]
    // | string[]
    | Expression[] {
    if (Array.isArray(x)) {
      switch (dtype) {
        case 'float64':
          return x.map((item) => this.cast(item, 'float64')!);
        case 'float32':
          return x.map((item) => this.cast(item, 'float32')!);
        case 'int32':
          return x.map((item) => this.cast(item, 'int32')!);
        case 'uint8':
          return x.map((item) => this.cast(item, 'uint8')!);
        case 'complex128':
          return x.map((item) => this.cast(item, 'complex128')!);
        case 'complex64':
          return x.map((item) => this.cast(item, 'complex64')!);
        case 'bool':
          return x.map((item) => this.cast(item, 'bool')!);
        case 'expression':
          return x.map((item) => this.cast(item, 'expression')!);
      }
    }

    switch (dtype) {
      case 'float64':
      case 'float32':
        return x.im === 0 ? x.re : undefined;

      case 'int32':
        return typeof x.re === 'number' ? Math.round(x.re) : undefined;

      case 'uint8':
        if (typeof x.re !== 'number') return undefined;
        const i = Math.round(x.re);
        return i >= 0 && i <= 255 ? i : undefined;

      case 'complex128':
      case 'complex64':
        const [re, im] = [x.re, x.im];
        if (typeof re === 'number' && typeof im === 'number')
          return this.ce.complex(re, im);

        if (typeof re === 'number') return this.ce.complex(re);
        return undefined;

      case 'bool':
        const bool = x.valueOf();
        return typeof bool === 'boolean' ? bool : undefined;

      // case 'string':
      //   const str = x.valueOf();
      //   if (typeof str === 'string') return str;
      //   if (typeof str === 'number') return str.toString();
      //   if (typeof str === 'boolean') return str.toString();
      //   return undefined;

      case 'expression':
        return x;
    }
    throw new Error(`Cannot cast ${x} to ${dtype}`);
  }

  expression(x: Expression): Expression {
    return x;
  }
  isZero(x: Expression): boolean {
    return x.isSame(0);
  }

  isOne(x: Expression): boolean {
    return x.isSame(1);
  }

  equals(lhs: Expression, rhs: Expression): boolean {
    return lhs.isSame(rhs) === true;
  }

  // `add` and `sub` use the n-ary `add()` function, not the `.add()` and
  // `.sub()` methods: the methods fold two exact number literals to a float,
  // so the determinant of `[[√2, 1], [1, 1]]` was `0.414…`, not `√2 − 1`.
  add(lhs: Expression, rhs: Expression): Expression {
    return _addN ? _addN(lhs, rhs) : lhs.add(rhs);
  }

  addn(...xs: Expression[]): Expression {
    // n-ary `add()` in one pass, not an incremental `reduce(.add)`: the
    // accumulator re-canonicalizes the growing sum at every step (quadratic
    // in the number of terms — e.g. the trace of an n×n symbolic matrix).
    // Same semantics as chained `.add()` (like-term collection included,
    // which the symbolic determinant's expanded form relies on).
    if (xs.length === 0) return this.zero;
    if (xs.length === 1) return xs[0];
    if (_addN) return _addN(...xs);
    return xs.reduce((a, b) => a.add(b), this.zero);
  }

  neg(x: Expression): Expression {
    return x.neg();
  }

  sub(lhs: Expression, rhs: Expression): Expression {
    return _addN ? _addN(lhs, rhs.neg()) : lhs.sub(rhs);
  }

  mul(lhs: Expression, rhs: Expression): Expression {
    return cellProduct(this.ce, lhs, rhs, this.exactProducts);
  }

  muln(...xs: Expression[]): Expression {
    // Deliberately incremental: `mul()` distributes over sums, and the
    // 3×3 symbolic determinant (and through it `CharacteristicPolynomial`)
    // relies on that expansion. Call sites pass at most a handful of
    // factors, so the per-step re-canonicalization stays cheap — do not
    // convert to a one-shot `Multiply` (it would keep products factored).
    return xs.reduce((a, b) => this.mul(a, b), this.one);
  }

  div(lhs: Expression, rhs: Expression): Expression {
    return lhs.div(rhs);
  }

  pow(lhs: Expression, rhs: number): Expression {
    return lhs.pow(rhs);
  }

  conjugate(x: Expression): Expression {
    return this.ce.function('Conjugate', [x]).evaluate();
  }
}

/** @category Tensors */
/**
 * The value of a `complex128` cell as an expression.
 *
 * A complex value in such a cell was computed in doubles or came from a
 * complex float entry (an exact complex entry uses the `expression` dtype),
 * so it is a float, even when both its parts are integers (`1.0 + 2.0i`).
 *
 * A cell with a zero imaginary part is real. In a float tensor
 * (`holdsFloat` is true, see `TensorData.holdsFloat`) it is a float, also
 * when its value is an integer: the `0` and `2` of `[[1.5+i, 0], [0, 2]]`
 * read back as floats, as the matrix has a float entry. Otherwise it is
 * boxed by `ce.number()` of its real part, as a `float64` cell is
 * (`TensorFieldNumber.expression()`), and an integer value is exact. A NaN
 * or infinite part is boxed by `ce.number()`, which maps it to `NaN`,
 * `ComplexInfinity` or a signed infinity.
 */
export function complexCellExpression(
  ce: ComputeEngine,
  z: Complex,
  holdsFloat: boolean = false
): Expression {
  if (!Number.isFinite(z.re) || !Number.isFinite(z.im)) return ce.number(z);
  if (z.im === 0)
    return holdsFloat && Number.isInteger(z.re)
      ? ce.number(ce._inexactNumericValue(z.re + 0))
      : ce.number(z.re);
  return ce.number(ce._inexactNumericValue({ re: z.re + 0, im: z.im }));
}

export class TensorFieldComplex implements TensorField<Complex> {
  one: Complex;
  zero: Complex;
  nan: Complex;

  private ce: ComputeEngine;
  private holdsFloat: boolean;

  /**
   * @param holdsFloat When true, every cell is read back as a float
   * (`expression()`), also a real cell whose value is an integer.
   */
  constructor(ce: ComputeEngine, holdsFloat: boolean = false) {
    this.ce = ce;
    this.holdsFloat = holdsFloat;
    this.one = ce.complex(1);
    this.zero = ce.complex(0);
    this.nan = ce.complex(NaN);
  }

  cast(x: Complex, dtype: 'float64'): undefined | number;
  cast(x: Complex, dtype: 'float32'): undefined | number;
  cast(x: Complex, dtype: 'int32'): undefined | number;
  cast(x: Complex, dtype: 'uint8'): undefined | number;
  cast(x: Complex, dtype: 'complex128'): undefined | Complex;
  cast(x: Complex, dtype: 'complex64'): undefined | Complex;
  cast(x: Complex, dtype: 'bool'): undefined | boolean;
  // cast(x: Complex, dtype: 'string'): undefined | string;
  cast(x: Complex, dtype: 'expression'): undefined | Expression;
  cast(x: Complex[], dtype: 'float64'): undefined | number[];
  cast(x: Complex[], dtype: 'float32'): undefined | number[];
  cast(x: Complex[], dtype: 'int32'): undefined | number[];
  cast(x: Complex[], dtype: 'uint8'): undefined | number[];
  cast(x: Complex[], dtype: 'complex128'): undefined | Complex[];
  cast(x: Complex[], dtype: 'complex64'): undefined | Complex[];
  cast(x: Complex[], dtype: 'bool'): undefined | boolean[];
  // cast(x: Complex[], dtype: 'string'): undefined | string[];
  cast(x: Complex[], dtype: 'expression'): undefined | Expression[];
  cast(
    x: Complex | Complex[],
    dtype: TensorDataType
  ):
    | undefined
    | Complex
    | number
    | boolean
    // | string
    | Expression
    | Complex[]
    | number[]
    | boolean[]
    // | string[]
    | Expression[] {
    if (Array.isArray(x)) {
      switch (dtype) {
        case 'float64':
          return x.map((item) => this.cast(item, 'float64')!);
        case 'float32':
          return x.map((item) => this.cast(item, 'float32')!);
        case 'int32':
          return x.map((item) => this.cast(item, 'int32')!);
        case 'uint8':
          return x.map((item) => this.cast(item, 'uint8')!);
        case 'complex128':
          return x.map((item) => this.cast(item, 'complex128')!);
        case 'complex64':
          return x.map((item) => this.cast(item, 'complex64')!);
        case 'bool':
          return x.map((item) => this.cast(item, 'bool')!);
        case 'expression':
          return x.map((item) => this.cast(item, 'expression')!);
      }
    }
    switch (dtype) {
      case 'float64':
        return x.im === 0 ? x.re : undefined;
      case 'float32':
        return x.im === 0 ? x.re : undefined;
      case 'int32':
        return x.im === 0 ? Math.round(x.re) : undefined;
      case 'uint8':
        if (x.im !== 0) return undefined;
        const i = Math.round(x.re);
        return i >= 0 && i <= 255 ? i : undefined;
      case 'complex128':
        return x;
      case 'complex64':
        return x;
      case 'bool':
        return x.im === 0 && x.re === 0 ? false : true;
      // case 'string':
      //   return x.toString();
      case 'expression':
        return this.expression(x);
    }
    throw new Error(`Cannot cast ${x} to ${dtype}`);
  }

  expression(z: Complex): Expression {
    return complexCellExpression(this.ce, z, this.holdsFloat);
  }

  isZero(z: Complex): boolean {
    return z.isZero();
  }

  isOne(z: Complex): boolean {
    return z.re === 1 && z.im === 0;
  }

  equals(lhs: Complex, rhs: Complex): boolean {
    return lhs.equals(rhs);
  }

  add(lhs: Complex, rhs: Complex): Complex {
    return lhs.add(rhs);
  }

  addn(...xs: Complex[]): Complex {
    return xs.reduce((a, b) => a.add(b), this.zero);
  }

  neg(z: Complex): Complex {
    return z.neg();
  }

  sub(lhs: Complex, rhs: Complex): Complex {
    return lhs.sub(rhs);
  }

  mul(lhs: Complex, rhs: Complex): Complex {
    return lhs.mul(rhs);
  }

  muln(...xs: Complex[]): Complex {
    return xs.reduce((a, b) => a.mul(b), this.one);
  }

  div(lhs: Complex, rhs: Complex): Complex {
    // Scaled, so that `(1e308 + 1e308i) / (1 + i)` is `1e308`, not `∞`.
    return complexDivide(lhs, rhs);
  }

  pow(lhs: Complex, rhs: number): Complex {
    return lhs.pow(rhs);
  }

  conjugate(z: Complex): Complex {
    return z.conjugate();
  }
}

/**
 * @category Tensors
 * @internal
 */
export function getSupertype(
  t1: TensorDataType | undefined,
  t2: TensorDataType
): TensorDataType {
  if (t1 === undefined) return t2;
  // Of the two types, return the one which is the most generic, i.e.
  // the least upper bound (LUB) or supertype.
  // If the two types are incompatible, return undefined.
  if (t1 === t2) return t1;

  if (t1 === 'expression' || t2 === 'expression') return 'expression';
  // if (t1 === 'string' || t2 === 'string') return 'expression';
  if (t1 === 'complex128' || t2 === 'complex128') return 'complex128';
  if (t1 === 'complex64' || t2 === 'complex64') {
    // complex64 has 32-bit components; joining with a 64-bit real (float64)
    // needs 64-bit components to avoid precision loss → complex128.
    if (t1 === 'float64' || t2 === 'float64') return 'complex128';
    return 'complex64';
  }
  if (t1 === 'float64' || t2 === 'float64') return 'float64';
  if (t1 === 'float32' || t2 === 'float32') return 'float32';
  if (t1 === 'int32' || t2 === 'int32') return 'int32';
  if (t1 === 'uint8' || t2 === 'uint8') return 'uint8';
  if (t1 === 'bool' || t2 === 'bool') return 'bool';
  return 'expression';
}

/**
 * If the expression is a literal number, return the datatype of the
 * number (or boolean). Otherwise, return the `expression`.
 *
 * @category Tensors
 * @internal
 */

export function getExpressionDatatype(expr: Expression): TensorDataType {
  // Depending on whether the expr is a literal number, a string, etc,
  // return the appropriate datatype.

  // A variable with the name of one of these constants is read as any other
  // symbol, below.
  if (isSymbol(expr)) {
    if (isLibraryConstant(expr, 'True') || isLibraryConstant(expr, 'False'))
      return 'bool';
    if (isLibraryConstant(expr, 'NaN')) return 'float64';
    if (isLibraryConstant(expr, 'PositiveInfinity')) return 'float64';
    if (isLibraryConstant(expr, 'NegativeInfinity')) return 'float64';
    if (isLibraryConstant(expr, 'ComplexInfinity')) return 'complex128';
    // The imaginary unit is an exact value. A `complex128` cell would read
    // back as a float (`TensorFieldComplex.expression()`), so it
    // uses the `expression` dtype (see the `complex` tier below).
    if (isLibraryConstant(expr, 'ImaginaryUnit')) return 'expression';
  }

  if (isNumber(expr)) {
    // A literal's public type carries its value or an enclosing range since
    // ruling O9 (`5`, `rational<0.5..0.5>`, `real<1.4..1.5>`) — an OBJECT
    // node, which a string switch would send to the `expression` dtype,
    // silently demoting every numeric tensor to the exact field (`.N()` then
    // kept rationals, `MatrixRank` stayed inert). Project the decoration back
    // to its bare tier first; a type that is not a decorated numeric tier
    // passes through unchanged.
    const tier = stripNumericRanges(expr.type.type);

    // The unsigned complex infinity `~oo` is the one numeric literal whose
    // type is a value node that `stripNumericRanges` does NOT project to a
    // tier: it has no JavaScript number to stand for it, so it keeps the
    // `COMPLEX_INFINITY_VALUE` sentinel. Handled here, ahead of the switch,
    // because the `infinity` tier below is now the SIGNED pair alone: without
    // this test `~oo` would reach the `expression` default silently, and a
    // later reader would have no way to tell that storage class was chosen on
    // purpose. `expression` is the right field for it — no numeric buffer
    // holds an unsigned infinity.
    if (
      typeof tier === 'object' &&
      tier.kind === 'value' &&
      isComplexInfinityValue(tier.value)
    )
      return 'expression';

    switch (typeof tier === 'string' ? tier : 'expression') {
      case 'real':
      case 'rational':
        // Preserve exactness: an exact rational (½) or radical (√2) stored as
        // float64 would lose precision, so it uses the `expression` dtype. An
        // inexact (machine/decimal) value uses float64.
        // An inexact value whose magnitude is outside the float64 range
        // (a decimal such as `1e-400` from `.N()`), or a decimal with more
        // digits than a double holds, would also be lost in a float64 cell,
        // so it uses the `expression` dtype too (`float64HoldsDigits()`). So
        // does, at machine precision, any big decimal (a float made at a
        // higher precision): the scalar operations compute its decimal, and
        // a float64 cell would compute its double.
        return expr.isExact || !float64HoldsDigits(expr)
          ? 'expression'
          : 'float64';

      case 'integer': {
        // The narrowest integer storage class that holds this value. A cell
        // read inside a broadcast window carries the bare `integer` tier with
        // no value behind it, so `expr.re` is not a finite number there:
        // float64 is the storage class that holds any integer, and it is the
        // fallback for that valueless case. An integer outside the safely
        // representable range (|n| > 2^53) would be truncated in a
        // float64-backed buffer, so it is preserved exactly via the
        // `expression` dtype (mirrors the exact rational/real case above).
        // An integer whose magnitude overflows the float64 range (`10^400`)
        // has a non-finite `expr.re` too, but it has a value: it is also
        // preserved via the `expression` dtype, not read as the valueless
        // case, where it became `+oo`.
        const val = expr.re;
        if (!Number.isFinite(val))
          return float64HoldsNumber(expr) ? 'float64' : 'expression';
        if (!Number.isSafeInteger(val)) return 'expression';
        return val >= 0 && val <= 255 ? 'uint8' : 'int32';
      }

      // The non-finite tiers, all of them a signed `±oo` or a NaN by the time
      // they arrive here — `~oo` was returned above. Two spellings reach this
      // point for the same values: `stripNumericRanges` projects the `+oo` and
      // `-oo` VALUE nodes to `infinity`, while a read inside a broadcast cell,
      // where the literal type is withheld, sees the bare tiers `nan` and
      // `+oo | -oo` instead. All three are held exactly by a float64,
      // which is how the `NaN` / `PositiveInfinity` / `NegativeInfinity`
      // named constants at the top of this function are classified too.
      // Sending `infinity` to `complex128` promoted a real tensor such as
      // `[1, +oo]` to the complex field for no gain.
      case 'nan':
      case 'infinity':
        return 'float64';

      case 'complex':
      case 'imaginary':
        // Preserve exactness, as for the real tiers above: a `complex128`
        // cell reads back as a float (`TensorFieldComplex.expression()`),
        // even when both its parts are integers, so an exact entry such as `i` or `1 + 2i` would lose its
        // exactness through the tensor (`Norm([[1, 1+2i], [0, 1]], 1)` would
        // answer `3.236…` instead of `1 + √5`). An exact complex value
        // uses the `expression` dtype; an inexact one uses `complex128`.
        // An inexact value whose real part is outside the float64 range
        // (`1e400 + i` or `1e-400 + i` as a big decimal) would be lost in a
        // `complex128` cell, so it uses the `expression` dtype too, as for
        // the real tiers. So does a value with a part (real or imaginary)
        // that a double does not hold for another reason: a big decimal with
        // more digits than a double holds, or an imaginary part outside the
        // float64 range (`float64HoldsDigits()` tests both parts). At
        // machine precision, so does any value with a big-decimal part.
        return expr.isExact || !float64HoldsDigits(expr)
          ? 'expression'
          : 'complex128';

      default:
        return 'expression';
    }
  }

  return 'expression';
}

/**
 * False when the number literal `x` is a float with a part (the real part,
 * or the imaginary part of a complex value) that is a big decimal a double
 * does not hold: one with more digits than a double holds, such as
 * `0.123456789012345678901234567` made at precision 30, or one outside the
 * range of a double. At machine precision, also false for a big decimal that
 * a double holds, such as `0.3` made at precision 30 (see below). True for
 * every other value: a machine number, and above machine precision a big
 * decimal such as `0.5` that a double holds.
 *
 * A float64 cell would keep only about 16 of the digits of such a value, and
 * every cell of the result would lose the others: at precision 30,
 * `2·[0.123456789012345678901234567, 1.5]` was `[0.24691357802469136, 3]`,
 * where the scalar product `2·0.123456789012345678901234567` is
 * `0.246913578024691357802469134`. A tensor with such a cell uses the
 * `expression` dtype, so the element-wise sums and products and the matrix
 * product compute on the boxed values, as the scalar operations do.
 *
 * A big decimal made at a higher precision keeps its digits when the engine
 * is later set to machine precision, and the scalar operations compute with
 * those digits.
 *
 * At machine precision the answer is also false for a big decimal that a
 * double holds, such as `0.3` made at precision 30. The scalar operations
 * compute its decimal (`3·0.3` is `0.9`), and a float64 cell computes its
 * double (`0.8999999999999999`), so `3·[0.3, 1.5]` would differ from the
 * scalar product in the last digit. Above machine precision, a double in a
 * cell is read back as its shortest decimal, which is the same decimal, so
 * a float64 cell gives the same result there.
 *
 * The range test of `float64HoldsNumber()` is included: a decimal outside
 * the range of a double is not the decimal of a double.
 *
 * Tensor packing runs this test on every cell that is a float, so a machine
 * number returns at once, and a big decimal is converted to a double only
 * when its number of digits does not decide the answer (`doubleHolds()`).
 */
function float64HoldsDigits(x: Expression): boolean {
  if (!isNumber(x) || x.isExact) return true;
  const nv = x.numericValue;
  if (typeof nv === 'number') return true;
  // A machine numeric value stores its real part as a double.
  if (typeof (nv as { decimal?: unknown }).decimal === 'number') return true;
  if (x.engine.precision <= MACHINE_PRECISION) return false;
  return doubleHolds(nv.bignumRe) && doubleHolds(nv.bignumIm);
}

/**
 * Is the decimal `d` the decimal of a double? True when `d` is `undefined`,
 * not finite (a `NaN` or an infinity, which a double holds) or zero.
 *
 * A double converts to the shortest decimal that gives the same double back
 * (`new BigDecimal(double)`), which has at most 17 significant digits. So a
 * decimal with 18 digits or more is not the decimal of a double, and one
 * with 15 digits or fewer is, when its magnitude is well inside the range of
 * a double (about `5e-324` to `1.8e308`). Every other decimal is compared
 * with its double.
 */
function doubleHolds(d: BigDecimal | undefined): boolean {
  if (d === undefined || !d.isFinite() || d.isZero()) return true;
  const digits = d._digitCount();
  if (digits >= 18) return false;
  // The magnitude of `d` is at least `10^exponent` and less than
  // `10^(exponent + digits)`.
  if (digits <= 15 && d.exponent > -300 && d.exponent + digits < 300)
    return true;
  const double = d.toNumber();
  return (
    Number.isFinite(double) && double !== 0 && d.eq(new BigDecimal(double))
  );
}
