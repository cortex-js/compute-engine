import { Complex } from 'complex.js';
import { getSupertype, makeTensorField } from './tensor-fields.js';
import { isNumber } from '../boxed-expression/type-guards.js';
import { MACHINE_PRECISION } from '../numerics/numeric.js';
import { numberMatrixInverse } from '../numerics/linear-algebra.js';
import { complexMatrixInverse } from '../numerics/linear-algebra-complex.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  DataTypeMap,
  TensorData,
  TensorDataType,
  NestedArray,
  Tensor,
  TensorField,
} from '../global-types.js';

/**
 * Apply an element-wise operation of a tensor field to `lhs` and `rhs`.
 * `select` reads the operation from a field.
 *
 * Two tensors of different dtypes are aligned to their common dtype FIRST
 * (`AbstractTensor.align`), and the operation is read from the field of that
 * dtype. An operation read from `lhs`'s own field before the alignment is
 * given cells of another dtype: `HadamardProduct` of a `float64` matrix and
 * an `expression` matrix produced `undefined` cells, and reading the type of
 * the result threw a `TypeError`.
 *
 * A function, not a method: a method with a `TensorField<DataTypeMap[DT]>`
 * parameter would change how `AbstractTensor<DT>` varies with `DT`, and the
 * casts between tensor classes would stop compiling.
 */
function elementwise<DT extends keyof DataTypeMap>(
  lhs: AbstractTensor<DT>,
  select: (
    field: TensorField<DataTypeMap[DT]>
  ) => (a: DataTypeMap[DT], b: DataTypeMap[DT]) => DataTypeMap[DT],
  rhs: AbstractTensor<DT> | DataTypeMap[DT]
): AbstractTensor<DT> {
  if (!(rhs instanceof AbstractTensor))
    return AbstractTensor.broadcast(select(lhs.field), lhs, rhs);
  const [l, r] = AbstractTensor.align(lhs, rhs);
  return AbstractTensor.broadcast(select(l.field), l, r);
}

// @todo: See also:
// - https://github.com/scalanlp/breeze/wiki/Linear-Algebra-Cheat-Sheet
// - https://mathjs.org/docs/datatypes/matrices.html
// - http://sylvester.jcoglan.com/api/matrix.html#random
// - https://www.statmethods.net/advstats/matrix.html
// https://ctan.math.illinois.edu/macros/latex/required/tools/array.pdf

// Abstract class for all tensors (vectors, matrices, tensors, etc.)
//
// The data is stored in a linear array, the shape indicates how to
// interpret the data as a tensor.
//
// - expression-dtype tensor: a general purpose tensor (lists of lists of lists ...) with arbitrary elements (Expression).
// Has limited support for operations.
// - Vector: a column vector (1D tensor) of scalars (numbers, boolean, Complex). Has full support for operations.
// - Matrix: a matrix (2D tensor) of scalars. Has full support for operations.
/** @category Tensors */
export abstract class AbstractTensor<
  DT extends keyof DataTypeMap,
> implements Tensor<DT> {
  /**
   * Return a tuple of tensors that have the same dtype.
   * If necessary, one of the two input tensors is upcast.
   *
   * This harmonizes only the *dtype*; it does not reshape. Element-wise
   * callers (see `broadcast`) must ensure the shapes are compatible.
   *
   * @param lhs
   * @param rhs
   */
  static align<T1 extends TensorDataType, T2 extends TensorDataType>(
    lhs: AbstractTensor<T1>,
    rhs: AbstractTensor<T2>
  ): [AbstractTensor<T1>, AbstractTensor<T1>];
  static align<T1 extends TensorDataType, T2 extends TensorDataType>(
    lhs: AbstractTensor<T1>,
    rhs: AbstractTensor<T2>
  ): [AbstractTensor<T2>, AbstractTensor<T2>];
  static align<T1 extends TensorDataType, T2 extends TensorDataType>(
    lhs: AbstractTensor<T1>,
    rhs: AbstractTensor<T2>
  ):
    | [AbstractTensor<T1>, AbstractTensor<T1>]
    | [AbstractTensor<T2>, AbstractTensor<T2>]
    | undefined {
    // Same dtype? Return the tensors as is
    if ((lhs.dtype as T1) === (rhs.dtype as unknown as T1))
      return [lhs, rhs as unknown as AbstractTensor<T1>];

    const dtype = getSupertype(lhs.dtype, rhs.dtype);
    if (lhs.dtype === dtype)
      return [lhs, rhs.upcast(dtype) as AbstractTensor<T1>];
    return [lhs.upcast(dtype) as AbstractTensor<T2>, rhs];
  }

  /**
   * Apply a function to the elements of two tensors, or to a tensor
   * and a scalar.
   *
   * The tensors are aligned and broadcasted if necessary.
   *
   * @param fn
   * @param lhs
   * @param rhs
   * @returns
   */
  static broadcast<T extends TensorDataType>(
    fn: (lhs: DataTypeMap[T], rhs: DataTypeMap[T]) => DataTypeMap[T],
    lhs: AbstractTensor<T>,
    rhs: AbstractTensor<T> | DataTypeMap[T]
  ): AbstractTensor<T> {
    // If the rhs is a scalar, broadcast it to a tensor
    if (!(rhs instanceof AbstractTensor)) return lhs.map1(fn, rhs);

    // Harmonize the data types of the two tensors
    const [lhs_, rhs_] = AbstractTensor.align(lhs, rhs);

    // This helper performs an element-wise operation; it requires identical
    // shapes (it does not implement NumPy-style shape broadcasting). Mismatched
    // shapes previously produced silent garbage (e.g. `[2,2]` op `[3]` →
    // `[…, null]` with shape `[2,2]`); fail loudly instead. (Callers such as
    // the `Add`/`Multiply` handlers already reject incompatible dimensions
    // upstream, so this is a defensive guard.)
    if (
      lhs_.shape.length !== rhs_.shape.length ||
      lhs_.shape.some((d, i) => d !== rhs_.shape[i])
    ) {
      throw new Error(
        `Cannot broadcast tensors of incompatible shapes [${lhs_.shape}] and [${rhs_.shape}]`
      );
    }

    // Broadcast the data
    const data = lhs_.data.map((v, i) => fn(v, rhs_.data[i]));

    // A result computed from a float tensor is a float tensor.
    return makeTensor(lhs_.ce, {
      dtype: lhs_.dtype,
      holdsFloat: lhs_.holdsFloat || rhs_.holdsFloat,
      shape: lhs_.shape,
      data,
    });
  }

  // The arithmetic operations that can be performed on the
  // elements of the tensor, based on the datatype
  readonly field: TensorField<DataTypeMap[DT]>;

  readonly shape: number[];
  readonly rank: number;

  /**
   * Is this a float tensor (see `TensorData.holdsFloat`)? Then the field
   * reads every cell back as a float, also a cell whose value is an
   * integer. Every operation that computes a tensor from this one gives the
   * new tensor the same flag: a result computed from a float tensor is a
   * float tensor.
   */
  readonly holdsFloat: boolean;

  private readonly _strides: number[];

  constructor(
    private ce: ComputeEngine,
    tensorData: TensorData<DT>
  ) {
    this.shape = tensorData.shape;
    this.rank = this.shape.length;
    this._strides = getStrides(this.shape);
    this.holdsFloat = tensorData.holdsFloat === true;
    this.field = makeTensorField<DT>(
      ce,
      tensorData.dtype,
      this.holdsFloat,
      tensorData.data
    );
  }

  abstract get dtype(): DT;
  abstract get data(): DataTypeMap[DT][];

  // A Boxed Expression that represents the tensor
  get expression(): Expression {
    // Recursively fill the tensor with expressions
    // according to the shape

    // Base case: scalar
    // if (this.rank === 0) return ce.number(this.data[0]);

    // Recursive case: tensor
    const shape = this.shape;
    const rank = this.rank;
    const data = this.data;
    const index = this._index.bind(this);
    const expression = this.field.expression.bind(this.field);
    const fill = (indices: number[]): Expression => {
      if (indices.length === rank - 1) {
        // Base case: vector
        const idx = index(indices);
        return this.ce._fn(
          'List',
          data.slice(idx, idx + shape[rank - 1]).map((x) => expression(x))
        );
      } else {
        // Recursive case: tensor
        const list: Expression[] = [];
        for (let i = 1; i <= shape[indices.length]; i++)
          list.push(fill([...indices, i]));

        return this.ce._fn('List', list);
      }
    };
    return fill([]);
  }

  /**
   * Like expression(), but return a nested JS array instead
   * of a Expression
   */
  get array(): NestedArray<DataTypeMap[DT]> {
    const shape = this.shape;
    const rank = this.rank;
    const data = this.data;

    if (rank === 1) return data;
    if (rank === 2) {
      const [m, n] = shape;
      const array: DataTypeMap[DT][][] = new Array(m);
      for (let i = 0; i < m; i++) array[i] = data.slice(i * n, (i + 1) * n);
      return array;
    }

    const index = this._index.bind(this);
    const fill = (indices: number[]): NestedArray<DataTypeMap[DT]> => {
      if (indices.length === rank - 1) {
        // Base case: vector
        const idx = index(indices);
        return data.slice(idx, idx + shape[rank - 1]);
      } else {
        // Recursive case: tensor
        const list: NestedArray<DataTypeMap[DT]>[] = [];
        for (let i = 0; i < shape[indices.length]; i++)
          list.push(fill([...indices, i + 1]));

        return list;
      }
    };
    return fill([]);
  }

  /** Indices are 1-based, return a 0-based index in the data */
  private _index(indices: number[]): number {
    const strides = this._strides;
    return indices.reduce((acc, val, dim) => acc + (val - 1) * strides[dim], 0);
    // let index = 0;
    // for (let i = 0; i < indices.length; i++) {
    //   index += indices[i] * this._strides[i];
    // }
    // return index;
  }

  get isSquare(): boolean {
    const shape = this.shape;
    return shape.length === 2 && shape[0] === shape[1];
  }

  // A square matrix that is equal to its transpose. A^T = A
  get isSymmetric(): boolean {
    if (!this.isSquare) return false;
    const n = this.shape[0];
    const data = this.data;
    const eq = this.field.equals.bind(this.field);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        if (!eq(data[i * n + j], data[j * n + i])) return false;
    return true;
  }

  // Aka antisymmetric matrix, skew-symmetric matrix, or antimetric matrix
  // A square matrix whose transpose is also its negative. A^T = -A
  get isSkewSymmetric(): boolean {
    if (!this.isSquare) return false;
    const n = this.shape[0];
    const data = this.data;
    const eq = this.field.equals.bind(this.field);
    const neg = this.field.neg.bind(this.field);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        if (!eq(data[i * n + j], neg(data[j * n + i]))) return false;
    return true;
  }

  // All entries below the diagonal are zero.
  get isUpperTriangular(): boolean {
    if (!this.isSquare) return false;
    const n = this.shape[0];
    const data = this.data;
    const isZero = this.field.isZero.bind(this.field);
    for (let i = 1; i < n; i++)
      for (let j = 0; j < i; j++) if (!isZero(data[i * n + j])) return false;
    return true;
  }

  // All entries above the diagonal are zero.
  get isLowerTriangular(): boolean {
    // Check if the matrix is lower triangular
    if (!this.isSquare) return false;
    const n = this.shape[0];
    const data = this.data;
    const isZero = this.field.isZero.bind(this.field);
    for (let i = 0; i < n - 1; i++)
      for (let j = i + 1; j < n; j++)
        if (!isZero(data[i * n + j])) return false;
    return true;
  }

  get isTriangular(): boolean {
    // Triangular = upper-triangular or lower-triangular.
    return this.isUpperTriangular || this.isLowerTriangular;
  }

  get isDiagonal(): boolean {
    // Diagonal = every off-diagonal entry is zero (diagonal entries are free).
    if (!this.isSquare) return false;
    const n = this.shape[0];
    const data = this.data;
    const isZero = this.field.isZero.bind(this.field);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (i !== j && !isZero(data[i * n + j])) return false;
    return true;
  }

  get isIdentity(): boolean {
    if (!this.isSquare) return false;
    const [_m, n] = this.shape;
    const data = this.data;
    const isOne = this.field.isOne.bind(this.field);
    const isZero = this.field.isZero.bind(this.field);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (
          (i === j && !isOne(data[i * n + j])) ||
          (i !== j && !isZero(data[i * n + j]))
        )
          return false;
    return true;
  }

  get isZero(): boolean {
    const isZero = this.field.isZero.bind(this.field);
    return this.data.every((e) => isZero(e));
  }

  /**
   *  The number of indices should match the rank of the tensor.
   *
   * Note: the indices are 1-based
   * Note: the data is broadcast (wraps around) if the indices are out of bounds
   *
   * LaTeX notation `A\lbracki, j\rbrack` or `A_{i, j}`
   */
  at(...indices: number[]): DataTypeMap[DT] {
    const l = this.data.length;
    return this.data[this._index(indices) % l];
  }

  diagonal(axis1?: number, axis2?: number): undefined | DataTypeMap[DT][] {
    axis1 ??= 1;
    axis2 ??= 2;
    const rank = this.shape.length;
    if (axis1 === axis2) return undefined;
    if (axis1 <= 0 || axis1 > rank) return undefined;
    if (axis2 <= 0 || axis2 > rank) return undefined;

    const ax1 = axis1 - 1;
    const ax2 = axis2 - 1;
    if (this.shape[ax1] !== this.shape[ax2]) return undefined;

    // Step along the diagonal using the strides of the two requested axes
    // (the previous `data[i*n+i]` hard-coded a 2D, axes-(1,2) layout and gave
    // wrong values for rank > 2 or non-default axes). For rank > 2 this
    // returns the diagonal of the (axis1, axis2) plane at the origin of the
    // other axes.
    const n = this.shape[ax1];
    const strides = getStrides(this.shape);
    const step = strides[ax1] + strides[ax2];
    const diag: DataTypeMap[DT][] = new Array(n);
    const data = this.data;
    for (let i = 0; i < n; i++) diag[i] = data[i * step];
    return diag;
  }

  // Trace is the sum of the diagonal entries of a square matrix.
  // `\operatorname{tr}(A) = \sum_{i=1}^n a_{ii}`
  // For rank > 2, returns a tensor of traces over the last two axes (batch trace)
  trace(
    axis1?: number,
    axis2?: number
  ): undefined | DataTypeMap[DT] | AbstractTensor<DT> {
    const rank = this.rank;

    // For rank < 2, trace is not defined
    if (rank < 2) return undefined;

    // Default: trace over last two axes
    axis1 ??= rank - 1;
    axis2 ??= rank;

    // Convert to 0-based indices
    const ax1 = axis1 - 1;
    const ax2 = axis2 - 1;

    // Check that the two axes have the same size (required for trace)
    if (this.shape[ax1] !== this.shape[ax2]) return undefined;
    const traceSize = this.shape[ax1];

    // For rank 2, compute scalar trace
    if (rank === 2) {
      const data = this.data;
      const n = traceSize;
      const traceElements: DataTypeMap[DT][] = new Array(n);
      for (let i = 0; i < n; i++) traceElements[i] = data[i * n + i];
      return this.field.addn(...traceElements);
    }

    // For rank > 2, compute a tensor of traces
    // The result shape is the original shape with the two trace axes removed
    const resultShape = this.shape.filter((_, i) => i !== ax1 && i !== ax2);

    // Compute strides for the source tensor
    const srcStrides = getStrides(this.shape);

    // Number of elements in the result tensor
    const resultSize = resultShape.reduce((a, b) => a * b, 1);
    const resultData: DataTypeMap[DT][] = new Array(resultSize);

    // Compute strides for result shape (for iteration)
    const resultStrides = getStrides(resultShape);

    // For each element in the result tensor, compute the trace
    for (let resultIdx = 0; resultIdx < resultSize; resultIdx++) {
      // Convert flat result index to result multi-dimensional indices
      const resultIndices: number[] = new Array(resultShape.length);
      let remaining = resultIdx;
      for (let d = 0; d < resultShape.length; d++) {
        resultIndices[d] = Math.floor(remaining / resultStrides[d]);
        remaining = remaining % resultStrides[d];
      }

      // Map result indices to source indices (inserting 0s at ax1 and ax2)
      const srcIndices: number[] = new Array(rank);
      let rIdx = 0;
      for (let d = 0; d < rank; d++) {
        if (d === ax1 || d === ax2) {
          srcIndices[d] = 0; // Will be set in the trace loop
        } else {
          srcIndices[d] = resultIndices[rIdx++];
        }
      }

      // Compute trace: sum of diagonal elements
      const traceElements: DataTypeMap[DT][] = new Array(traceSize);
      for (let i = 0; i < traceSize; i++) {
        srcIndices[ax1] = i;
        srcIndices[ax2] = i;

        // Convert source indices to flat index
        let srcIdx = 0;
        for (let d = 0; d < rank; d++) {
          srcIdx += srcIndices[d] * srcStrides[d];
        }
        traceElements[i] = this.data[srcIdx];
      }
      resultData[resultIdx] = this.field.addn(...traceElements);
    }

    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: resultShape,
      data: resultData,
    });
  }

  /**
   * Change the shape of the tensor
   *
   * The data is reused (and shared) between the two tensors.
   */
  reshape(...shape: number[]): AbstractTensor<DT> {
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape,
      data: this.data,
    });
  }

  slice(index: number): AbstractTensor<DT> {
    if (index < 0) index = this.shape[0] + index + 1;

    if (this.rank === 0) return this;

    if (this.rank === 1) {
      const value = this.data[index - 1];
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: [],
        data: [value],
      });
    }

    const _size = this.shape[1];
    const stride = this._strides[0];
    // `index` is 1-based (consistent with the rank-1 path above).
    const start = (index - 1) * stride;
    const end = start + stride;

    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: this.shape.slice(1),
      data: this.data.slice(start, end),
    });
  }

  flatten(): DataTypeMap[DT][] {
    return this.data;
  }

  upcast<DT extends keyof DataTypeMap>(dtype: DT): AbstractTensor<DT> {
    const data = this.field.cast(this.data, dtype);
    if (data === undefined) throw Error(`Cannot cast tensor to ${dtype}`);
    return makeTensor(this.ce, {
      dtype,
      holdsFloat: this.holdsFloat,
      shape: this.shape,
      data: data as DataTypeMap[DT][],
    });
  }

  /** Transpose the last two axes (default) */
  transpose(): undefined | AbstractTensor<DT>;
  /** Transpose two axes. */
  transpose(
    axis1: number,
    axis2: number,
    fn?: (v: DataTypeMap[DT]) => DataTypeMap[DT]
  ): undefined | AbstractTensor<DT>;
  transpose(
    axis1?: number,
    axis2?: number,
    fn?: (v: DataTypeMap[DT]) => DataTypeMap[DT]
  ): undefined | AbstractTensor<DT> {
    const rank = this.rank;

    // For rank 1 (vector), transpose is identity
    if (rank === 1) return this;

    // Default: swap last two axes
    axis1 ??= rank - 1;
    axis2 ??= rank;

    if (axis1 <= 0 || axis1 > rank) return undefined;
    if (axis2 <= 0 || axis2 > rank) return undefined;

    const data = fn ? this.data.map((x) => fn(x)) : this.data;
    if (axis1 === axis2) {
      if (!fn) return this;
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: this.shape,
        data,
      });
    }

    // Convert to 0-based indices
    const ax1 = axis1 - 1;
    const ax2 = axis2 - 1;

    // Calculate new shape (swap the two axes)
    const newShape = [...this.shape];
    [newShape[ax1], newShape[ax2]] = [newShape[ax2], newShape[ax1]];

    // For rank 2, use optimized path
    if (rank === 2) {
      const [m, n] = this.shape;
      let index = 0;
      const result: DataTypeMap[DT][] = new Array(m * n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < m; j++) result[index++] = data[j * n + i];
      }
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: newShape,
        data: result,
      });
    }

    // General case for rank > 2: compute transposed indices
    const totalSize = data.length;
    const result: DataTypeMap[DT][] = new Array(totalSize);

    // Compute strides for source and destination
    const srcStrides = getStrides(this.shape);
    const dstStrides = getStrides(newShape);

    // For each element in the result, find the corresponding source element
    for (let dstIdx = 0; dstIdx < totalSize; dstIdx++) {
      // Convert flat index to multi-dimensional indices in destination
      const dstIndices = new Array(rank);
      let remaining = dstIdx;
      for (let d = 0; d < rank; d++) {
        dstIndices[d] = Math.floor(remaining / dstStrides[d]);
        remaining = remaining % dstStrides[d];
      }

      // Swap the axes to get source indices
      const srcIndices = [...dstIndices];
      [srcIndices[ax1], srcIndices[ax2]] = [srcIndices[ax2], srcIndices[ax1]];

      // Convert source indices to flat index
      let srcIdx = 0;
      for (let d = 0; d < rank; d++) {
        srcIdx += srcIndices[d] * srcStrides[d];
      }

      result[dstIdx] = data[srcIdx];
    }

    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: newShape,
      data: result,
    });
  }

  // a^H or A^*, or A^\dagger : conjugate transpose, aka Hermitian transpose, aka adjoint
  // https://en.wikipedia.org/wiki/Conjugate_transpose
  // transpose, then apply the complex conjugate to each entry
  // (same as transpose if all entries are real)
  conjugateTranspose(
    axis1: number,
    axis2: number
  ): undefined | AbstractTensor<DT> {
    const conjugate = this.field.conjugate.bind(this.field);
    return this.transpose(axis1, axis2, conjugate);
  }

  determinant(): undefined | DataTypeMap[DT] {
    // Boolean tensors have no arithmetic field (`mul`/`add`/`div` are not
    // meaningful): bail out rather than crash. Reachable since overlap-
    // deferred validation (§D6.2) — a `list`-typed operand may evaluate to a
    // boolean tensor; the handler then declines (inert) instead of throwing.
    if (this.dtype === 'bool') return undefined;

    if (this.rank !== 2) return undefined;
    const [m, n] = this.shape;
    if (m !== n) return undefined;
    if (m === 1) return this.data[0];

    const add = this.field.add.bind(this.field);
    const mul = this.field.mul.bind(this.field);
    const neg = this.field.neg.bind(this.field);

    if (m === 2) {
      const [a, b, c, d] = this.data;
      return add(mul(a, d), neg(mul(b, c)));
    }

    const addn = this.field.addn.bind(this.field);
    const muln = this.field.muln.bind(this.field);

    if (m === 3) {
      const [a, b, c, d, e, f, g, h, i] = this.data;
      // Note: `addn`/`muln` are variadic — pass the terms as arguments, not as
      // a single array (an array argument would be string-concatenated).
      return addn(
        muln(a, e, i),
        muln(b, f, g),
        muln(c, d, h),
        neg(muln(c, e, g)),
        neg(muln(b, d, i)),
        neg(muln(a, f, h))
      );
    }

    const isZero = this.field.isZero.bind(this.field);

    // An expression matrix with a symbolic entry (a symbol such as `a` or
    // `π`, or a sum such as `1 + √2`) or an exact irrational number literal
    // (`√2`): cofactor expansion, with no division. Bareiss divides by the
    // previous pivot, and a quotient by a sum of radicals or of symbols is
    // not reduced, so each step nests the previous one: the 4×4 determinant
    // of a matrix of 16 symbols was a quotient of 1,900 characters. With
    // `muln`, which distributes, the products expand and like terms collect,
    // as in the 3×3 case above. The expansion of a matrix of symbols has n!
    // terms, so it is used up to 6×6 (720 terms). For a matrix of numbers
    // the terms are radicals, and products of different radicands make new
    // radicals, so the sums grow too: the limit is 8×8 (about 0.8 s; a 10×10
    // matrix took 14 s).
    const hasSymbolicEntry =
      this.dtype === 'expression' &&
      this.data.some((x) => !isNumber(x as Expression));
    const hasIrrationalEntry =
      this.dtype === 'expression' &&
      this.data.some((x) => {
        const e = x as Expression;
        return isNumber(e) && e.isExact && e.isRational !== true;
      });
    if (
      (hasSymbolicEntry && m <= 6) ||
      (!hasSymbolicEntry && hasIrrationalEntry && m <= 8)
    ) {
      // `minors[S]` is the determinant of the last |S| rows and of the
      // columns in the set S (a bit mask). It is the expansion along the
      // first of those rows, from the minors with one column less.
      const minors: DataTypeMap[DT][] = new Array(1 << m);
      minors[0] = this.field.one;
      for (let mask = 1; mask < 1 << m; mask++) {
        let size = 0;
        for (let j = 0; j < m; j++) if (mask & (1 << j)) size += 1;
        const row = m - size;
        const terms: DataTypeMap[DT][] = [];
        let position = 0;
        for (let j = 0; j < m; j++) {
          if (!(mask & (1 << j))) continue;
          const entry = this.data[row * m + j];
          if (!isZero(entry)) {
            const term = muln(entry, minors[mask ^ (1 << j)]);
            terms.push(position % 2 === 0 ? term : neg(term));
          }
          position += 1;
        }
        minors[mask] = terms.length === 0 ? this.field.zero : addn(...terms);
      }
      return minors[(1 << m) - 1];
    }

    // General case (n >= 4): fraction-free Bareiss elimination. Each division
    // is exact (the Bareiss identity), so integer matrices stay exact instead
    // of accumulating floating-point error. Operates on a mutable 2D copy of
    // the flat, row-major data (all indices 0-based).
    const div = this.field.div.bind(this.field);
    const sub = this.field.sub.bind(this.field);

    // The magnitude of an inexact entry, or `undefined` for an exact or
    // symbolic entry. When every candidate pivot of a column has a
    // magnitude, the pivot is the largest one (partial pivoting). A float
    // that is zero in exact arithmetic is often about 1e-16 after rounding:
    // used as a pivot, it gave `Determinant(…).N()` = 2048 for a matrix whose
    // determinant is −155.19. A big decimal outside the range of a machine
    // number (`1e-400`) has no machine magnitude, so its column keeps the
    // exact zero test.
    const magnitude = (x: DataTypeMap[DT]): number | undefined => {
      let size: number | undefined = undefined;
      if (typeof x === 'number') size = Math.abs(x);
      else if (x instanceof Complex) size = x.abs();
      else {
        const e = x as Expression;
        if (isNumber(e) && e.isExact === false) size = Math.hypot(e.re, e.im);
      }
      if (size === undefined) return undefined;
      if (size === 0 && !isZero(x)) return undefined;
      if (
        size === Infinity &&
        typeof x === 'object' &&
        !(x instanceof Complex) &&
        (x as Expression).isFinite === true
      )
        return undefined;
      return size;
    };

    const M: DataTypeMap[DT][][] = [];
    for (let i = 0; i < m; i++) M.push(this.data.slice(i * m, (i + 1) * m));

    let sign = 1;
    let prev: DataTypeMap[DT] = this.field.one;
    for (let k = 0; k < m - 1; k++) {
      const sizes: (number | undefined)[] = [];
      for (let r = k; r < m; r++) sizes.push(magnitude(M[r][k]));
      let pivotRow = k;
      if (sizes.every((x) => x !== undefined)) {
        // A NaN candidate is chosen, so that the NaN reaches the result.
        // Every comparison with NaN is false, so without this test the rows
        // of zeros around it gave a determinant of 0.
        for (let r = k; r < m; r++) {
          const size = sizes[r - k]!;
          if (Number.isNaN(size)) {
            pivotRow = r;
            break;
          }
          if (size > sizes[pivotRow - k]!) pivotRow = r;
        }
        if (sizes[pivotRow - k] === 0) return this.field.zero;
      } else if (isZero(M[k][k])) {
        pivotRow = -1;
        for (let r = k + 1; r < m; r++)
          if (!isZero(M[r][k])) {
            pivotRow = r;
            break;
          }
        // A zero column on/below the diagonal means the matrix is singular.
        if (pivotRow === -1) return this.field.zero;
      }
      if (pivotRow !== k) {
        const tmp = M[k];
        M[k] = M[pivotRow];
        M[pivotRow] = tmp;
        sign = -sign;
      }
      const pivot = M[k][k];
      for (let i = k + 1; i < m; i++)
        for (let j = k + 1; j < m; j++)
          M[i][j] = div(sub(mul(M[i][j], pivot), mul(M[i][k], M[k][j])), prev);
      prev = pivot;
    }
    const det = M[m - 1][m - 1];
    return sign === -1 ? neg(det) : det;
  }

  inverse(): undefined | AbstractTensor<DT> {
    // Boolean tensors have no arithmetic field (`mul`/`add`/`div` are not
    // meaningful): bail out rather than crash. Reachable since overlap-
    // deferred validation (§D6.2) — a `list`-typed operand may evaluate to a
    // boolean tensor; the handler then declines (inert) instead of throwing.
    if (this.dtype === 'bool') return undefined;

    if (this.rank !== 2) return undefined;

    // Check it's a square matrix
    const [m, n] = this.shape;
    if (m !== n) return undefined;

    // A matrix with an infinite entry has no inverse. The elimination below
    // has no test for it, and gives a matrix of NaN and 0 for
    // `[[1, ~oo, 1], [1, 1, 1], [4, 3, 2]]`. The kernels of `float64` and
    // of the complex dtypes have their own test.
    if (
      this.dtype === 'expression' &&
      (this.data as Expression[]).some((x) => x.isInfinity === true)
    )
      return undefined;

    // A matrix of machine numbers: the kernel of compiled JavaScript. Its
    // test of a singular matrix is relative to the magnitude of the
    // entries; the exact test of a pivot for 0 below misses the rounding
    // residue of a singular matrix (`[[3, 2, 1], [1, 1, 1], [4, 3, 2]]`)
    // and gives entries of about 1e15.
    if (this.dtype === 'float64') {
      const data = this.data as number[];
      const rows: number[][] = [];
      for (let i = 0; i < n; i++) rows.push(data.slice(i * n, (i + 1) * n));
      const inverse = numberMatrixInverse(rows);
      if (inverse === undefined) return undefined;
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: [n, n],
        data: inverse.flat() as DataTypeMap[DT][],
      });
    }

    // A matrix of complex machine numbers: the kernel for complex entries,
    // whose test of a singular matrix is relative to the modulus of the
    // entries. (`[[3 + i, 2, 1], [1, 1, 1], [4 + i, 3, 2]]` gave entries of
    // about 5e15.)
    if (this.dtype === 'complex128' || this.dtype === 'complex64') {
      const data = this.data as Complex[];
      const rows: Complex[][] = [];
      for (let i = 0; i < n; i++) rows.push(data.slice(i * n, (i + 1) * n));
      const inverse = complexMatrixInverse(rows);
      if (inverse === undefined) return undefined;
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: [n, n],
        data: inverse.flat() as DataTypeMap[DT][],
      });
    }

    // A matrix of number literals with an inexact entry that is not a
    // matrix of machine numbers (`[[1/3, 2.5], [1, 1]]`: an exact entry next
    // to a decimal one, or decimals of more digits than a machine number).
    if (this.dtype === 'expression') {
      const cells = this.data as Expression[];
      if (
        cells.every((x) => isNumber(x)) &&
        cells.some((x) => x.isExact === false) &&
        cells.every((x) => machineModulus(x) !== undefined)
      ) {
        const inverseData = this.inexactInverse();
        if (inverseData === undefined) return undefined;
        return makeTensor(this.ce, {
          dtype: this.dtype,
          holdsFloat: this.holdsFloat,
          shape: [n, n],
          data: inverseData,
        });
      }
    }

    if (m === 2) {
      const [a, b, c, d] = this.data;
      const det = this.determinant();

      if (det === undefined || this.field.isZero(det)) return undefined;

      const div = this.field.div.bind(this.field);
      const neg = this.field.neg.bind(this.field);

      const inverseData = [
        div(d, det),
        neg(div(b, det)),
        neg(div(c, det)),
        div(a, det),
      ];

      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: [n, n],
        data: inverseData,
      });
    }

    // General case (n >= 3): Gauss-Jordan elimination on the augmented matrix
    // [A | I]. Operates on a mutable 2D copy (all indices 0-based). Returns
    // `undefined` if the matrix is singular.
    const div = this.field.div.bind(this.field);
    const sub = this.field.sub.bind(this.field);
    const mul = this.field.mul.bind(this.field);
    const isZero = this.field.isZero.bind(this.field);
    const one = this.field.one;
    const zero = this.field.zero;

    // Build [A | I]: each row has length 2n.
    const aug: DataTypeMap[DT][][] = [];
    for (let i = 0; i < m; i++) {
      const row = this.data.slice(i * m, (i + 1) * m);
      for (let j = 0; j < m; j++) row.push(i === j ? one : zero);
      aug.push(row);
    }

    for (let k = 0; k < m; k++) {
      // Ensure a non-zero pivot at (k, k), swapping a lower row up if needed.
      if (isZero(aug[k][k])) {
        let pivotRow = -1;
        for (let r = k + 1; r < m; r++)
          if (!isZero(aug[r][k])) {
            pivotRow = r;
            break;
          }
        if (pivotRow === -1) return undefined; // singular
        const tmp = aug[k];
        aug[k] = aug[pivotRow];
        aug[pivotRow] = tmp;
      }
      // Scale the pivot row so aug[k][k] === 1.
      const pivot = aug[k][k];
      for (let j = 0; j < 2 * m; j++) aug[k][j] = div(aug[k][j], pivot);
      // Clear the k-th column in every other row.
      for (let i = 0; i < m; i++) {
        if (i === k) continue;
        const factor = aug[i][k];
        if (isZero(factor)) continue;
        for (let j = 0; j < 2 * m; j++)
          aug[i][j] = sub(aug[i][j], mul(factor, aug[k][j]));
      }
    }

    // The right half of the reduced augmented matrix is the inverse.
    const inverseData: DataTypeMap[DT][] = [];
    for (let i = 0; i < m; i++)
      for (let j = m; j < 2 * m; j++) inverseData.push(aug[i][j]);

    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: [n, n],
      data: inverseData,
    });
  }

  /**
   * The cells of the inverse of a square matrix of number literals of which
   * one is inexact, or `undefined` when the matrix is singular. The caller
   * checks that every cell has a machine modulus (`machineModulus()`).
   *
   * This is the elimination of `complexMatrixInverse()` of
   * `numerics/linear-algebra-complex.ts`, with the arithmetic of the field,
   * which keeps the working precision of the engine: partial pivoting, and
   * a pivot that is a residue of the rounding is not a pivot. A test of a
   * pivot for an exact 0 does not see the residue that the rounding leaves
   * in a singular matrix: `[[1/3, 2.5, 1], [1, 1, 1], [4/3, 3.5, 2]]` gave
   * entries of about 3.5e20.
   *
   * A cell of the elimination is a residue when its modulus is at most
   * `1024ε` times its running bound (the sum of the bounds of the terms that
   * made it, which is at least the sum of their moduli). `ε` is the rounding
   * unit of the arithmetic: `10^(1 − p)` at a precision of `p` digits, and
   * the `ε` of a double at machine precision.
   * The moduli and the bounds are machine numbers. A cell of the
   * elimination whose modulus is outside the range of a double is refused
   * as a pivot, and the matrix can then have no result though it is regular.
   */
  private inexactInverse(): undefined | DataTypeMap[DT][] {
    const n = this.shape[0];
    const field = this.field;
    const precision = this.ce.precision;
    const epsilon =
      precision > MACHINE_PRECISION ? 10 ** (1 - precision) : Number.EPSILON;
    const tiny = 1024 * epsilon;
    const modulus = (x: DataTypeMap[DT]): number =>
      machineModulus(x as Expression) ?? NaN;

    const aug: DataTypeMap[DT][][] = [];
    for (let i = 0; i < n; i++) {
      const row = this.data.slice(i * n, (i + 1) * n);
      for (let j = 0; j < n; j++) row.push(i === j ? field.one : field.zero);
      aug.push(row);
    }
    const bound = aug.map((row) => row.slice(0, n).map(modulus));

    for (let k = 0; k < n; k++) {
      // The pivot: the largest candidate that is not a residue. A modulus
      // or a bound that is NaN fails both comparisons.
      let pivotRow = -1;
      let pivotSize = 0;
      for (let r = k; r < n; r++) {
        const size = modulus(aug[r][k]);
        if (size > pivotSize && size > tiny * bound[r][k]) {
          pivotRow = r;
          pivotSize = size;
        }
      }
      if (pivotRow === -1) return undefined;
      if (pivotRow !== k) {
        [aug[k], aug[pivotRow]] = [aug[pivotRow], aug[k]];
        [bound[k], bound[pivotRow]] = [bound[pivotRow], bound[k]];
      }
      const pivot = aug[k][k];
      for (let j = 0; j < 2 * n; j++) aug[k][j] = field.div(aug[k][j], pivot);
      for (let j = 0; j < n; j++) bound[k][j] = bound[k][j] / pivotSize;
      for (let i = 0; i < n; i++) {
        if (i === k) continue;
        const factor = aug[i][k];
        if (field.isZero(factor)) continue;
        // The bound of the factor, not its modulus: a factor that is a
        // residue writes a residue in each cell of the row, also in a cell
        // that was 0, and that cell must not be a pivot later.
        const factorBound = bound[i][k];
        for (let j = 0; j < 2 * n; j++)
          aug[i][j] = field.sub(aug[i][j], field.mul(factor, aug[k][j]));
        for (let j = 0; j < n; j++)
          bound[i][j] = bound[i][j] + factorBound * bound[k][j];
      }
    }

    const result: DataTypeMap[DT][] = [];
    for (let i = 0; i < n; i++)
      for (let j = n; j < 2 * n; j++) result.push(aug[i][j]);
    return result;
  }

  // A^+ is the Moore-Penrose pseudoinverse of A. https://en.wikipedia.org/wiki/Moore%E2%80%93Penrose_inverse
  // Pseudoinverse can also be defined for scalars: the pseudoinverse of a scalar is its reciprocal if it is non-zero, and zero otherwise.
  /**
   * The Moore-Penrose pseudoinverse of a FULL-RANK matrix, by the closed
   * forms, with `A*` the conjugate transpose:
   *
   * - a square invertible matrix: its inverse;
   * - full column rank (m ≥ n): `(A*A)⁻¹A*`, a left inverse;
   * - full row rank (m ≤ n): `A*(AA*)⁻¹`, a right inverse.
   *
   * The Gram matrix `A*A` (or `AA*`) is invertible exactly when the matrix
   * has full column (or row) rank, so a failed inverse is the rank test.
   * A matrix that is not of full rank gives `undefined` here: the
   * `PseudoInverse` handler then computes it in exact rational arithmetic
   * (`rankDeficientPseudoInverse()` of `library/linear-algebra.ts`).
   */
  pseudoInverse(): undefined | AbstractTensor<DT> {
    // Boolean tensors have no arithmetic field (`mul`/`add`/`div` are not
    // meaningful): bail out rather than crash. Reachable since overlap-
    // deferred validation (§D6.2) — a `list`-typed operand may evaluate to a
    // boolean tensor; the handler then declines (inert) instead of throwing.
    if (this.dtype === 'bool') return undefined;
    if (this.rank !== 2) return undefined;
    const [m, n] = this.shape;
    if (m === n) {
      const inverse = this.inverse();
      if (inverse !== undefined) return inverse;
    }
    const adjoint = this.conjugateTranspose(1, 2);
    if (adjoint === undefined) return undefined;
    if (m >= n) {
      const gramInverse = this.matrixProduct(adjoint, this)?.inverse();
      if (gramInverse !== undefined)
        return this.matrixProduct(gramInverse, adjoint);
    }
    if (m <= n) {
      const gramInverse = this.matrixProduct(this, adjoint)?.inverse();
      if (gramInverse !== undefined)
        return this.matrixProduct(adjoint, gramInverse);
    }
    return undefined;
  }

  /** The matrix product `lhs · rhs` of two rank-2 tensors of this field, or
   * `undefined` when the inner dimensions differ. */
  private matrixProduct(
    lhs: AbstractTensor<DT>,
    rhs: AbstractTensor<DT>
  ): undefined | AbstractTensor<DT> {
    if (lhs.rank !== 2 || rhs.rank !== 2) return undefined;
    const [m, k] = lhs.shape;
    const [k2, n] = rhs.shape;
    if (k !== k2) return undefined;
    const add = this.field.add.bind(this.field);
    const mul = this.field.mul.bind(this.field);
    const data: DataTypeMap[DT][] = [];
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) {
        let sum = this.field.zero;
        for (let t = 0; t < k; t++)
          sum = add(sum, mul(lhs.data[i * k + t], rhs.data[t * n + j]));
        data.push(sum);
      }
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: lhs.holdsFloat || rhs.holdsFloat,
      shape: [m, n],
      data,
    });
  }

  // The adjugate, classical adjoint, or adjunct of a square matrix is the transpose of its cofactor matrix. https://en.wikipedia.org/wiki/Adjugate_matrix
  /**
   * The adjugate: the transpose of the cofactor matrix, so entry (i, j) is
   * `(−1)^(i+j)` times the minor of (j, i). Defined for every square matrix,
   * singular or not; `A · adj(A) = det(A) · I`. The adjugate of a 1×1
   * matrix is `[[1]]`.
   */
  adjugateMatrix(): undefined | AbstractTensor<DT> {
    // Boolean tensors have no arithmetic field (`mul`/`add`/`div` are not
    // meaningful): bail out rather than crash. Reachable since overlap-
    // deferred validation (§D6.2) — a `list`-typed operand may evaluate to a
    // boolean tensor; the handler then declines (inert) instead of throwing.
    if (this.dtype === 'bool') return undefined;
    if (this.rank !== 2) return undefined;
    const [m, n] = this.shape;
    if (m !== n) return undefined;
    if (n === 1)
      return makeTensor(this.ce, {
        dtype: this.dtype,
        holdsFloat: this.holdsFloat,
        shape: [1, 1],
        data: [this.field.one],
      });
    const neg = this.field.neg.bind(this.field);
    const data: DataTypeMap[DT][] = [];
    for (let i = 1; i <= n; i++)
      for (let j = 1; j <= n; j++) {
        const minor = this.minor(j, i);
        if (minor === undefined) return undefined;
        data.push((i + j) % 2 === 0 ? minor : neg(minor));
      }
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: [n, n],
      data,
    });
  }

  // The determinant of the matrix obtained by deleting row i and column j from this matrix. https://en.wikipedia.org/wiki/Minor_(linear_algebra)
  /** The minor of (i, j), 1-based: the determinant of the matrix with row
   * `i` and column `j` removed. `undefined` for a matrix that is not square
   * or is smaller than 2×2. */
  minor(i: number, j: number): undefined | DataTypeMap[DT] {
    if (this.dtype === 'bool' || this.rank !== 2) return undefined;
    const [m, n] = this.shape;
    if (m !== n || n < 2 || i < 1 || i > n || j < 1 || j > n) return undefined;
    const data: DataTypeMap[DT][] = [];
    for (let r = 0; r < n; r++) {
      if (r === i - 1) continue;
      for (let c = 0; c < n; c++)
        if (c !== j - 1) data.push(this.data[r * n + c]);
    }
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: [n - 1, n - 1],
      data,
    }).determinant();
  }

  map1(
    fn: (lhs: DataTypeMap[DT], rhs: DataTypeMap[DT]) => DataTypeMap[DT],
    scalar: DataTypeMap[DT]
  ): AbstractTensor<DT> {
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat,
      shape: this.shape,
      data: this.data.map((v) => fn(v, scalar)),
    });
  }

  map2(
    fn: (lhs: DataTypeMap[DT], rhs: DataTypeMap[DT]) => DataTypeMap[DT],
    rhs: AbstractTensor<DT>
  ): AbstractTensor<DT> {
    const rhsData = rhs.data;
    return makeTensor(this.ce, {
      dtype: this.dtype,
      holdsFloat: this.holdsFloat || rhs.holdsFloat,
      shape: this.shape,
      data: this.data.map((v, i) => fn(v, rhsData[i])),
    });
  }

  add(rhs: AbstractTensor<DT> | DataTypeMap[DT]): AbstractTensor<DT> {
    return elementwise(this, (f) => f.add.bind(f), rhs);
  }

  subtract(rhs: AbstractTensor<DT> | DataTypeMap[DT]): AbstractTensor<DT> {
    return elementwise(this, (f) => f.sub.bind(f), rhs);
  }

  // Hadamard product: \odot or \circ
  multiply(rhs: AbstractTensor<DT> | DataTypeMap[DT]): AbstractTensor<DT> {
    return elementwise(this, (f) => f.mul.bind(f), rhs);
  }

  divide(rhs: AbstractTensor<DT> | DataTypeMap[DT]): AbstractTensor<DT> {
    return elementwise(this, (f) => f.div.bind(f), rhs);
  }

  power(rhs: AbstractTensor<DT> | DataTypeMap[DT]): AbstractTensor<DT> {
    // `field.pow` takes the exponent as a `number`, while `broadcast` supplies
    // it as a tensor element (`DataTypeMap[DT]`). The exponent is numeric for
    // the tensor dtypes that support `power`, so adapt the signature here.
    return elementwise(
      this,
      (f) =>
        (lhs: DataTypeMap[DT], exp: DataTypeMap[DT]): DataTypeMap[DT] =>
          f.pow(lhs, exp as number),
      rhs
    );
  }

  // // aka inner product
  // dot(rhs: AbstractTensor<DT>): undefined | AbstractTensor<DT> {
  //   return undefined;
  // }

  // // aka matmul, \otimes or invisibleoperator
  // // generalization of the outer product
  // tensorProduct(rhs: AbstractTensor<DT>): AbstractTensor<DT>;

  // // generalization of kroneckerProduct
  // outerProduct(rhs: AbstractTensor<DT>): AbstractTensor<DT>;

  // // for 2d
  // kroneckerProduct(rhs: AbstractTensor<DT>): AbstractTensor<DT>;

  // // https://en.wikipedia.org/wiki/Frobenius_inner_product
  // // \langle A, B \rangle_F, Frobenius norm: \lVert A \rVert_F =
  // // \sqrt{\sum_{i,j} |a_{ij}|^2}
  // frobeniusProduct(rhs: AbstractTensor<DT>): DataTypeMap[DT];
  // crossProduct(rhs: AbstractTensor<DT>): AbstractTensor<DT>;
  // innerProduct(rhs: AbstractTensor<DT>): AbstractTensor<DT>;

  equals(rhs: AbstractTensor<DT>): boolean {
    if (this.rank !== rhs.rank) return false;
    if (!this.shape.every((x, i) => x === rhs.shape[i])) return false;
    const eq = this.field.equals.bind(this.field);
    const cast = this.field.cast.bind(this.field);
    const dtype = this.dtype;
    if (this.dtype !== rhs.dtype) {
      // Use cast if the types do not match
      if (
        !this.data.every((x, i) =>
          eq(x, cast(rhs.data[i], dtype) as DataTypeMap[DT])
        )
      )
        return false;

      return true;
    }
    return this.data.every((x, i) => eq(x, rhs.data[i]));
  }
}

/**
 * The modulus of the number literal `x` as a machine number, or `undefined`
 * when `x` is not a number literal, when a part of `x` is infinite or NaN,
 * or when the modulus is outside the range of a double (`1e-400` gives 0,
 * `1e400` gives `Infinity`).
 */
function machineModulus(x: Expression): number | undefined {
  if (!isNumber(x)) return undefined;
  const size = Math.hypot(x.re, x.im);
  if (!Number.isFinite(size)) return undefined;
  if (size === 0 && !x.isSame(0)) return undefined;
  return size;
}

function getStrides(shape: number[]): number[] {
  const strides = new Array(shape.length);
  for (let i = shape.length - 1, stride = 1; i >= 0; i--) {
    strides[i] = stride;
    stride *= shape[i];
  }
  return strides;
}

class NumberTensor extends AbstractTensor<'float64'> {
  readonly dtype = 'float64' as const;
  readonly data: number[];

  constructor(ce: ComputeEngine, data: TensorData<'float64'>) {
    super(ce, data);
    this.data = data.data as number[];
  }

  get isZero(): boolean {
    return this.data.every((x) => x === 0);
  }
}

class ComplexTensor extends AbstractTensor<'complex128'> {
  readonly dtype = 'complex128' as const;
  readonly data: Complex[];

  constructor(ce: ComputeEngine, data: TensorData<'complex128'>) {
    super(ce, data);
    this.data = data.data as Complex[];
  }
}

class BooleanTensor extends AbstractTensor<'bool'> {
  readonly dtype = 'bool' as const;
  readonly data: boolean[];

  constructor(ce: ComputeEngine, data: TensorData<'bool'>) {
    super(ce, data);
    this.data = data.data as boolean[];
  }
}

class GenericTensor extends AbstractTensor<'expression'> {
  readonly dtype = 'expression' as const;
  readonly data: Expression[];

  constructor(ce: ComputeEngine, data: TensorData<'expression'>) {
    super(ce, data);
    this.data = data.data as Expression[];
  }
}

/** @category Tensors */
export function makeTensor<T extends TensorDataType>(
  ce: ComputeEngine,
  data: TensorData<T>
): AbstractTensor<T> {
  const dtype: T = data.dtype;
  if (
    dtype === 'float64' ||
    dtype === 'float32' ||
    dtype === 'uint8' ||
    dtype === 'int32'
  )
    return new NumberTensor(
      ce,
      data as TensorData<'float64'>
    ) as AbstractTensor<T>;

  if (dtype === 'bool')
    return new BooleanTensor(
      ce,
      data as TensorData<'bool'>
    ) as AbstractTensor<T>;

  if (dtype === 'complex64' || dtype === 'complex128')
    return new ComplexTensor(
      ce,
      data as TensorData<'complex128'>
    ) as AbstractTensor<T>;

  return new GenericTensor(
    ce,
    data as TensorData<'expression'>
  ) as AbstractTensor<T>;
}

// 0 -> scalar
// 1 -> vector
// 2 -> 2D matrix
// export function rank(tensor: TensorData): number {
//   return tensor.shape.length;
// }
