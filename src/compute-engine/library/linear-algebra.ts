import {
  registerNumericServices,
  registerSymbolicServices,
} from './machine-alternatives.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import {
  EXTENDED_REAL_TYPE,
  SIGNED_INFINITY_TYPE,
} from '../../common/type/primitive.js';
import { parseType } from '../../common/type/parse.js';
import {
  isSubtype,
  isSubtypeOfBroadcastOrIndexed,
} from '../../common/type/subtype.js';
import {
  closeImaginaryUnderArithmetic,
  reduceType,
} from '../../common/type/reduce.js';
import {
  broadcastCellType,
  collectionElementType,
  isPointElementType,
  nonNegativeRangeType,
  resolveTypeAlias,
  resolveTypeForCompilation as resolveType,
  staticCollectionDims,
  stripMissingFromType,
  typeCouldHoldMissing,
  widen,
} from '../../common/type/utils.js';
import { ListType, Type } from '../../common/type/types.js';
import {
  absentCellsAsNaN,
  isTensorValue,
  packTensor,
  packStructural,
  tensorCellExpression,
  tensorShape,
} from '../boxed-expression/tensor-view.js';
import { computeWithCallCells } from '../boxed-expression/call-cells.js';
import { reducedTotalDegree } from '../boxed-expression/polynomials.js';
import {
  absentScalarMarker,
  checkArity,
  hasMatrixArm,
} from '../boxed-expression/validate.js';
import {
  broadcastLengthMismatch,
  broadcastingComponentKind,
  canEnumerateFiniteSource,
  hasAccessibleComponents,
  innerCollectionCannotBeWalked,
  isBroadcastablePointType,
  isFiniteIndexedCollection,
  isNestedPointCollectionType,
  isNumericTuple,
  isPointListValue,
  isTuple,
  isTextAtom,
  isTupleShapedType,
  isValuelessCollectionTyped,
  isWalkableFiniteCollection,
  mayHoldAPointLater,
  operandOfOneWalk,
  pointCollectionElementType,
  tupleComponents,
} from '../collection-utils.js';
import {
  Expression,
  ExpressionInput,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  OperatorDefinition,
  OperatorTypeHandlerOnTypes,
  PureEngineView,
  SymbolDefinitions,
  Sign,
  TypeHandlerContext,
} from '../global-types.js';
import {
  describe,
  describeType,
} from '../boxed-expression/operand-descriptor.js';
import {
  hasErrorTypedOperand,
  operandLiteralValue,
  storedComponentTypeD,
} from './type-handlers.js';
import { cellListType, literalElementType } from './collections.js';
import { kindTypeNames } from '../boxed-expression/value-kinds.js';
import {
  isAbsentSymbol,
  isCharacter,
  isDictionary,
  isExpression,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  isRestriction,
  restrictionParts,
} from '../boxed-expression/conditional-value.js';
import {
  asBigint,
  asRational,
  toInteger,
} from '../boxed-expression/numerics.js';
import {
  awaitedOperandOptions,
  boxBignumResult,
} from '../boxed-expression/utils.js';
import { machineScaledNorm, pointLiteralComponents } from './utils.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import { infinitePoint } from '../boxed-expression/infinite-point.js';
import { admissionOf } from '../boxed-expression/value-membership.js';
import { MAX_MATRIX_POWER_EXPONENT } from '../numerics/value-scaled-caps.js';
import {
  completeOrthonormalColumns,
  singularValueDecomposition,
  singularValues,
  spectralNorm,
} from '../numerics/linear-algebra.js';
import {
  choleskyDecomposition,
  luDecomposition,
  MAX_SINGULAR_VALUE_RANGE_EXPONENT,
  nullSpaceBasis,
  qrDecomposition,
  rref,
  squareSingularValueDecomposition,
} from '../numerics/matrix-decompositions.js';
import { matrixExponential } from '../numerics/matrix-exponential.js';
import { isPrimeBigint } from '../numerics/primes.js';
import {
  exactOperandSource,
  exactOperandUnderN,
} from '../boxed-expression/exact-operand.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { float64HoldsNumber } from '../boxed-expression/constraint-subject.js';
import {
  exactConstantValue,
  exactOrder,
  isExactConstantExpression,
  refineExactConstants,
} from '../boxed-expression/compare.js';
import { smallCount } from '../boxed-expression/collection-count.js';
import { hasInexactLiteral } from '../boxed-expression/rational-body.js';
import { isLibraryOperator, libraryFunction } from '../library-shadowing.js';
import { angularChainFactor } from '../symbolic/angular-unit.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import { cellProduct, holdsFewRadicals } from '../tensor/tensor-fields.js';
import {
  type RealRadical,
  hasInexactRootProduct,
  hasZeroDeterminant,
  radicalDeterminant,
  rationalDeterminant,
} from '../numerics/radical-determinant.js';
import { between, exact as exactBall } from '../numerics/ball.js';
import { MACHINE_PRECISION } from '../numerics/numeric.js';
import {
  ballValue,
  enclosedDeterminant,
  middle,
} from '../numerics/enclosed-determinant.js';
import { exactComplexParts } from '../symbolic/contour.js';

/**
 * A determinant computed with a float entry holds exact and float constants
 * side by side (`x^2 - 5.5x - 6 + 6`: the field `add` keeps the exact and the
 * float constants of a sum apart). Evaluating the sum folds them. An exact
 * result is left as it is (CE-145.1).
 */
function foldInexactTerms(det: Expression): Expression {
  return hasInexactLiteral(det) ? det.evaluate() : det;
}

// Total number of elements (m·n) at or below which a constant matrix
// constructor (`IdentityMatrix`, `ZeroMatrix`, `OnesMatrix`, and the vector
// form of `Diagonal`) materializes its full nested `List`. Above this bound the
// result is a fully-lazy nested `Tabulate` instead, so e.g.
// `IdentityMatrix(1_000_000)` no longer attempts to allocate 10^12 boxed
// entries. The threshold is deliberately larger than `MAX_SIZE_EAGER_COLLECTION`
// (100): matrix-algebra operations (`Determinant`, `Inverse`, …) require a
// materialized `List` tensor — a lazy collection is not recognized as a matrix —
// so dense matrices up to 100×100 stay eager and remain usable by those
// operations, while only genuinely huge matrices (where dense linear algebra is
// impractical and full materialization would exhaust memory) fall back to the
// lazy form. No existing test uses a matrix larger than this bound, so the eager
// snapshots are unaffected.
const MAX_SIZE_EAGER_TENSOR = 10000;

/** The most points `Norm` broadcasts over (one norm per point). Beyond it the
 *  operator stays symbolic rather than materialize an unbounded list — the
 *  same bound `Distance`'s broadcast uses. */
const MAX_POINT_LIST_NORM = 10000;

/** The most elements `Norm` reads from a collection that is not a tensor (a
 *  lazy `Map`, a `Range`). Beyond it the operator stays symbolic rather than
 *  box an unbounded number of elements. */
const MAX_LAZY_NORM_ELEMENTS = 100_000;

/** The most elements `Shape` and `Rank` copy into a `List` to read the shape
 *  of a lazy collection whose elements are not scalar numbers. Beyond it the
 *  operators stay symbolic rather than box an unbounded number of elements. */
const MAX_LAZY_SHAPE_ELEMENTS = 100_000;
const NUMERIC_OR_OMITTED_TYPE = parseType('number | nothing');

/**
 * The shape of the evaluated operand `xs` of `Shape` and `Rank`, or
 * `undefined` when the operator must stay unevaluated.
 *
 * The `shape` property of an expression is read from its type. The type of
 * an eager `List` has the dimensions, but the type of a lazy collection
 * (`Range(1, 3)` is `range`, `Linspace(0, 1, 3)` is `list<real>`) does not,
 * so `shape` gives `[]`, which is the shape of a scalar. This function gives
 * a finite indexed lazy collection the shape of the eager `List` with the
 * same elements:
 *
 * - When the elements are scalar numbers, the shape is `[count]` (`[0]` for
 *   an empty collection, as for `[]`). The elements are not computed, so
 *   this also applies when the count is known but the elements cannot be
 *   computed (`Linspace(a, 1, 3)` with a symbolic `a`).
 * - Otherwise the elements are copied into a `List` and the shape of that
 *   list is the result. When the elements cannot be computed, or there are
 *   more than `MAX_LAZY_SHAPE_ELEMENTS` of them, the result is `undefined`.
 *
 * A collection that is infinite or has an unknown count gives `undefined`.
 * A collection that is not indexed (a set, an interval, a dictionary) has no
 * positions, so it has no shape and also gives `undefined`.
 *
 * An operand whose type is a collection but that has no value yet (a symbol
 * `L: list<number>` with no value, or an application `f(1)` that stays
 * unevaluated) also gives `undefined`, unless its type has the dimensions
 * (`vector<3>`). Its shape is not known, and `()` is the shape of a scalar.
 * A tuple-typed operand is an exception: a tuple always has the shape `()`.
 *
 * An eager `List`, a tuple, a string and a value that is not a collection
 * keep the shape that their `shape` property gives, with one exception: an
 * eager `List` that has an empty axis. Its type has no dimensions (`[]` is
 * `list<never>`, `[[], []]` is `list<list<never>>`), so its `shape` property
 * gives `[]`, the shape of a scalar. Its shape is read from the value
 * instead (`emptyAxisListShape`): `[]` has the shape `[0]` and `[[], []]`
 * the shape `[2, 0]`. An eager `List` whose type has no dimensions for
 * another reason (a ragged list, a cell that may be a list) also has its
 * shape read from the value (`eagerListShape`): a ragged list has the axes
 * that its items have in common, `[[1, 2], [3]]` has the shape `[2]`.
 * A lazy collection whose elements are ragged has the shape `[count]` too.
 */
function shapeOfOperand(
  ce: ComputeEngine,
  xs: Expression,
  seen: ReadonlySet<Expression> = new Set()
): number[] | undefined {
  if (seen.has(xs)) return undefined;
  const next = new Set(seen).add(xs);
  const source = operandOfOneWalk(xs);
  if (source === undefined) return undefined;
  xs = source;
  const shape = xs.shape;
  if (shape.length === 0 && isValuelessCollectionTyped(xs)) return undefined;
  // A symbol with no value whose type is not decided (a free `q`, typed
  // `unknown` or `value`) may hold a collection, so its shape is not known
  // either: `()` would claim it is a scalar. (CE-117.3)
  if (
    shape.length === 0 &&
    isSymbol(xs) &&
    xs.value === undefined &&
    (xs.type.isUnknown ||
      xs.type.type === 'value' ||
      xs.type.type === 'any' ||
      xs.type.type === 'expression')
  )
    return undefined;
  if (shape.length === 0 && isFunction(xs, 'List')) {
    const empty = emptyAxisListShape(xs);
    if (empty !== undefined) return empty;
    // An eager `List` with a `Range` row (`[1..3, 4..6]`, typed
    // `list<range>`) has no dimensions in its type. Its shape is the shape
    // of the `List` with each such row listed. When a row cannot be listed,
    // the shape is not known. When all the rows have the same shape, the
    // shape is found from the counts of the lazy rows, and no row is listed
    // (`lazyRowsShape`).
    // A lazy row that cannot be listed (`Range(1, +oo)`) is a cell that may
    // be a list, so `eagerListShape` gives a shape only when the list is
    // ragged above it: `[[1, 2], [3], Range(1, +oo)]` has the shape `[3]`.
    const derived = lazyRowsShape(xs);
    if (derived === undefined) return eagerListShape(xs);
    if (derived !== null) return derived;
    const listed = listedLazyRows(ce, xs);
    if (listed === undefined) return eagerListShape(xs);
    if (listed !== xs) return shapeOfOperand(ce, listed, next);
    // A cell that may itself be a list (an application of an unknown
    // function: `[[a(1), a(2)]]`) keeps the type from carrying dimensions,
    // but an unevaluated application is one cell, as in Wolfram. A ragged
    // list has the axes that its items have in common. A `List` is not a
    // scalar: when its structure does not give the shape, the shape is not
    // known (CE-1390).
    return eagerListShape(xs);
  }
  if (
    shape.length > 0 ||
    isFunction(xs, 'List') ||
    xs.isCollection !== true ||
    isTupleShapedType(xs.type.type)
  )
    return shape;
  if (xs.isIndexedCollection !== true) return undefined;
  if (xs.isFiniteCollection !== true) return undefined;
  const count = smallCount(xs);
  if (count === undefined || !Number.isFinite(count)) return undefined;
  if (count === 0) return [0];
  const elementType = collectionElementType(xs.type.type);
  if (
    elementType !== undefined &&
    isSubtype(elementType, NUMERIC_OR_OMITTED_TYPE)
  )
    return [count];
  if (count > MAX_LAZY_SHAPE_ELEMENTS) return undefined;
  if (!isFiniteIndexedCollection(xs)) return undefined;
  const rows = [...xs.each()];
  // A `Nothing` element occupies its position as a scalar, so whatever the
  // other elements are, the elements have no axis in common (CE-1390).
  if (rows.some((row) => isSymbol(row, 'Nothing'))) return [count];
  // The elements have the axes that their shapes have in common: rows of
  // the shapes `[2, 3]` and `[2]` give the shape `[count, 2]` (CE-1390).
  if (rows.some((row) => row.isLazyCollection)) {
    const shapes = rows.map((row) => shapeOfOperand(ce, row, next));
    // An extent that is not known (`-1`) may or may not equal another.
    if (shapes.some((s) => s === undefined || s.some((n) => n < 0)))
      return undefined;
    return [count, ...commonPrefix(shapes as number[][])];
  }
  return shapeOfOperand(ce, ce.function('List', rows), next);
}

/** The longest list of extents that starts each of the `shapes`. */
function commonPrefix(shapes: ReadonlyArray<ReadonlyArray<number>>): number[] {
  const [first, ...rest] = shapes;
  if (first === undefined) return [];
  let n = first.length;
  for (const s of rest) {
    let i = 0;
    while (i < n && i < s.length && s[i] === first[i]) i += 1;
    n = i;
  }
  return first.slice(0, n);
}

/**
 * The shape of an eager `List` value that has an empty axis, or `undefined`
 * when the list has no empty axis or is not rectangular.
 *
 * The value is read level by level. At each level every item must be an
 * eager `List`, and all the items must have the same length, which is the
 * extent of that axis. The walk ends at the first axis of length 0: `[]` has
 * the shape `[0]`, `[[], []]` the shape `[2, 0]` and `[[[]], [[]]]` the
 * shape `[2, 1, 0]`. A ragged list (`[[1], []]`) or a level that mixes lists
 * and other values gives `undefined`, and so does a list with no empty axis,
 * whose shape comes from its type.
 */
function emptyAxisListShape(xs: Expression): number[] | undefined {
  const dims: number[] = [];
  let level: ReadonlyArray<Expression> = [xs];
  while (true) {
    if (!level.every((x) => isFunction(x, 'List'))) return undefined;
    const lists = level as ReadonlyArray<
      Expression & { ops: ReadonlyArray<Expression> }
    >;
    const n = lists[0].ops.length;
    if (lists.some((x) => x.ops.length !== n)) return undefined;
    dims.push(n);
    if (n === 0) return dims;
    level = lists.flatMap((x) => x.ops);
  }
}

/**
 * The shape of an eager `List` value `xs` read from its structure: the
 * extents of the axes that all its items have in common, or `undefined` when
 * that is not known.
 *
 * The value is read level by level. When a level is all `List`s of one
 * length, that length is the extent of the next axis. The cells are the
 * first level with no `List`, so `[[a(1), a(2)]]` has the shape `[1, 2]`.
 *
 * A ragged list has the axes before the first level where its items differ:
 * a level of `List`s of different lengths (`[[1, 2], [3]]` has the shape
 * `[2]`), or a level that mixes `List`s and cells (`[1, [2, 3]]` has the
 * shape `[2]`), as `Dimensions` in Wolfram.
 *
 * A cell that may have the value of a list (`mayBeListCell()`) makes the
 * shape `undefined`, unless the `List`s at its level have different lengths:
 * the axes of the cell are not known.
 */
function eagerListShape(xs: Expression): number[] | undefined {
  const dims: number[] = [];
  let level: ReadonlyArray<Expression> = [xs];
  while (true) {
    const lists = level.filter((x) => isFunction(x, 'List')) as ReadonlyArray<
      Expression & { ops: ReadonlyArray<Expression> }
    >;
    const cells = level.filter((x) => !isFunction(x, 'List'));
    if (lists.length > 0) {
      const n = lists[0].ops.length;
      if (lists.some((x) => x.ops.length !== n)) return dims;
      if (cells.length === 0) {
        dims.push(n);
        if (n === 0) return dims;
        level = lists.flatMap((x) => x.ops);
        continue;
      }
    }
    return cells.some(mayBeListCell) ? undefined : dims;
  }
}

/** True when the cell `x` of an eager `List` may have the value of a list:
 *  an indexed collection other than a `List` (a lazy collection), or a
 *  symbol with no value whose type is a collection (`L: list<number>`). A
 *  tuple and a string have the shape `()`, a set or an interval has no
 *  positions, and a free symbol or an unevaluated application is one cell,
 *  as in the type of the list. */
function mayBeListCell(x: Expression): boolean {
  const t = x.type.type;
  if (isTupleShapedType(t) || isSubtype(t, 'string')) return false;
  if (x.isCollection === true) return x.isIndexedCollection !== false;
  return isValuelessCollectionTyped(x);
}

/**
 * The shape of an eager `List` value `xs` that has lazy rows (`[1..3, 4..6]`,
 * at any depth), found from the counts of the lazy rows. No row is listed,
 * so `Shape` of 10,000 rows of `Range(1, 10000)` is `(10000, 10000)`, found
 * at once.
 *
 * A lazy row whose elements are numbers has the shape `[count]`. A number
 * has the shape `[]`. An eager `List` row has the shape of its type, or the
 * shape that this function finds for it. When all the rows have the same
 * shape `s`, the result is `[n, ...s]`, where `n` is the number of rows.
 *
 * The result is `undefined` when a lazy row is infinite, has a count that is
 * not known, or has elements that cannot be computed: the shape is then not
 * known. The result is `null` when `xs` has no lazy row, when a row is a
 * different kind of value, or when the rows do not all have the same shape.
 * The caller then lists the lazy rows and reads the shape of the result.
 */
function lazyRowsShape(xs: Expression): number[] | undefined | null {
  if (!isFunction(xs, 'List') || xs.ops.length === 0) return null;
  let hasLazyRow = false;
  const shapes: number[][] = [];
  for (const op of xs.ops) {
    if (isFunction(op, 'List')) {
      if (op.shape.length > 0) {
        shapes.push([...op.shape]);
        continue;
      }
      const empty = emptyAxisListShape(op);
      if (empty !== undefined) {
        shapes.push(empty);
        continue;
      }
      const inner = lazyRowsShape(op);
      if (inner === undefined || inner === null) return inner;
      hasLazyRow = true;
      shapes.push(inner);
    } else if (op.isLazyCollection && op.isIndexedCollection === true) {
      const count = smallCount(op);
      if (
        count === undefined ||
        !Number.isFinite(count) ||
        !isFiniteIndexedCollection(op)
      )
        return undefined;
      const elementType = collectionElementType(op.type.type);
      if (elementType === undefined || !isSubtype(elementType, 'number'))
        return null;
      hasLazyRow = true;
      shapes.push([count]);
    } else if (op.isCollection !== true && isSubtype(op.type.type, 'number'))
      shapes.push([]);
    else return null;
  }
  if (!hasLazyRow) return null;
  const first = shapes[0];
  if (
    shapes.some(
      (s) => s.length !== first.length || s.some((n, i) => n !== first[i])
    )
  )
    return null;
  return [shapes.length, ...first];
}

/**
 * The eager `List` `xs` with each element that is a lazy indexed collection
 * (a `Range` row) replaced by the eager `List` of its elements, at every
 * depth: `[1..3, 4..6]` gives `[[1, 2, 3], [4, 5, 6]]`.
 *
 * A `Range` element of a `List` stays a `Range` when the list is evaluated,
 * and the tensor kernels read only eager `List` rows. Without this step,
 * they read `[1..3, 4..6]` as a vector of two cells. The linear-algebra
 * handlers call this function first, so that they read the value as the
 * matrix that it is.
 *
 * The result is `xs` itself when `xs` is not a `List`, when its type has
 * dimensions (no element is then a lazy collection), or when no element is
 * a lazy indexed collection. The result is `undefined` when such an element
 * cannot be listed: it is infinite, or its count is not known. The result is
 * also `undefined` when the lazy elements, at all depths together, have more
 * than `MAX_LAZY_SHAPE_ELEMENTS` elements: `budget` holds the number of
 * elements that can still be listed, and each listed element decreases it.
 * One budget is used for all the sibling and nested calls, so 10,000 rows of
 * 10,000 elements are not listed. A collection that is not indexed (a set)
 * has no positions, and stays as it is.
 */
function listedLazyRows(
  ce: ComputeEngine,
  xs: Expression,
  budget: { remaining: number } = { remaining: MAX_LAZY_SHAPE_ELEMENTS }
): Expression | undefined {
  if (!isFunction(xs, 'List') || xs.shape.length > 0) return xs;
  let changed = false;
  const ops: Expression[] = [];
  for (const op of xs.ops) {
    let row: Expression | undefined = op;
    if (
      !isFunction(op, 'List') &&
      op.isLazyCollection &&
      op.isIndexedCollection === true
    ) {
      const count = smallCount(op);
      if (
        count === undefined ||
        !Number.isFinite(count) ||
        count > budget.remaining ||
        !isFiniteIndexedCollection(op)
      )
        return undefined;
      budget.remaining -= count;
      row = ce.function('List', [...op.each()]);
    }
    if (isFunction(row, 'List')) row = listedLazyRows(ce, row, budget);
    if (row === undefined) return undefined;
    if (row !== op) changed = true;
    ops.push(row);
  }
  return changed ? ce.function('List', ops) : xs;
}

/**
 * The operand `xs` at a matrix parameter `param`, with its `Range` rows
 * listed (`listedLazyRows()`): `[1..2, 3..4]` gives `[[1, 2], [3, 4]]`.
 *
 * A list of `Range` rows is typed `list<range>`, and the argument check
 * admits it at a matrix parameter (`admitsRangeRowsAsMatrix()`,
 * `boxed-expression/validate.ts`) because a list of finite ranges of the
 * same length is a matrix of integers (user decision 2026-10-26). The value
 * is checked here:
 *
 * - When a row is an infinite range, or when the rows have different
 *   lengths, the value is not a matrix, and the result is an
 *   `incompatible-type` error.
 * - When the rows have more than `MAX_LAZY_SHAPE_ELEMENTS` elements in
 *   total, or a row has a count that is not known, the result is
 *   `undefined`: the operator then stays unevaluated.
 *
 * An operand that is itself a lazy indexed collection (`Reverse`, `Rest`,
 * `Take`, `Range`, `Map`, ...) is first listed as the eager `List` of its
 * elements (`listedLazyOperand()`), and its rows are then listed as above:
 * the tensor kernels read only an eager `List`.
 *
 * The result is `xs` itself when neither `xs` nor a row of it is lazy.
 */
function rangeRowsAsMatrix(
  ce: ComputeEngine,
  xs: Expression,
  param: Type
): Expression | undefined {
  const operand = xs;
  const source = listedLazyOperand(ce, xs);
  if (source === undefined) return undefined;
  xs = source;
  const budget = {
    remaining:
      MAX_LAZY_SHAPE_ELEMENTS - (xs === operand ? 0 : (smallCount(xs) ?? 0)),
  };
  if (!isFunction(xs, 'List') || xs.shape.length > 0) return xs;
  if (
    xs.ops.some(
      (row) =>
        !isFunction(row, 'List') &&
        row.isLazyCollection &&
        row.isFiniteCollection === false
    )
  )
    return ce.typeError(param, xs.type, xs);
  const listed = listedLazyRows(ce, xs, budget);
  if (listed === undefined || listed === xs) return listed;
  if (listed.shape.length !== 2) return ce.typeError(param, xs.type, xs);
  return listed;
}

/**
 * The operand `xs` as the eager `List` of its elements when it is a finite
 * lazy indexed collection of at most `MAX_LAZY_SHAPE_ELEMENTS` elements:
 * `Reverse([1, 3, 4])` gives `[4, 3, 1]`. Otherwise `xs` itself: an eager
 * value, an infinite collection, a collection whose count is not known, a
 * collection with no positions (a set), or a larger collection. Each of
 * these leaves the operator as it was before: the handler reads the operand
 * as it is.
 *
 * A collection with an effect that each read of its count makes again (a
 * `Filter` whose predicate changes a variable) is listed by one walk
 * (`operandOfOneWalk()`), whatever its length. The answer is `undefined` when
 * that walk cannot list it: the operator then stays unevaluated.
 */
function listedLazyOperand(
  ce: ComputeEngine,
  xs: Expression
): Expression | undefined {
  if (
    isFunction(xs, 'List') ||
    !xs.isLazyCollection ||
    xs.isIndexedCollection !== true
  )
    return xs;
  const source = operandOfOneWalk(xs);
  if (source !== xs) return source;
  const count = smallCount(xs);
  if (
    count === undefined ||
    !Number.isFinite(count) ||
    count > MAX_LAZY_SHAPE_ELEMENTS ||
    !isFiniteIndexedCollection(xs)
  )
    return xs;
  return ce.function('List', [...xs.each()]);
}

/**
 * The operand `xs` with every lazy indexed collection in it listed, the
 * operand itself (`listedLazyOperand()`) and then its rows
 * (`listedLazyRows()`): the comprehension `[[i * j for j in 1..2] for i in
 * 1..2]` gives `[[1, 2], [2, 4]]`. The elements that are listed, those of a
 * lazy operand (its rows) and those of the lazy rows, are at most
 * `MAX_LAZY_SHAPE_ELEMENTS` in all; the elements of an eager list are not
 * counted.
 *
 * It is for a handler whose parameter is typed `value`, so that
 * `withRangeRowsListed()` does not list its operand. No shape is required: a
 * ragged list is returned as a ragged list. The result is `undefined` when a
 * row cannot be listed, as for `listedLazyRows()`, and when `xs` has too many
 * elements to list and they may be rows: a handler that read `xs` as it is
 * would take its rows for the cells of a vector.
 */
function listedLazyMatrix(
  ce: ComputeEngine,
  xs: Expression
): Expression | undefined {
  const listed = listedLazyOperand(ce, xs);
  if (listed === undefined) return undefined;
  if (listed === xs) {
    if (
      !isFunction(xs, 'List') &&
      xs.isLazyCollection &&
      xs.isIndexedCollection === true
    ) {
      const count = smallCount(xs);
      const cell = collectionElementType(xs.type.type);
      if (
        count !== undefined &&
        Number.isFinite(count) &&
        count > MAX_LAZY_SHAPE_ELEMENTS &&
        (cell === undefined || !isSubtype(cell, NUMERIC_OR_OMITTED_TYPE))
      )
        return undefined;
    }
    return listedLazyRows(ce, xs);
  }
  return listedLazyRows(ce, listed, {
    remaining: MAX_LAZY_SHAPE_ELEMENTS - (smallCount(listed) ?? 0),
  });
}

/**
 * The operator definition `def` with an evaluate handler that reads a list
 * with calls of unknown type as cells (`[[a(t)^2, 0], [0, 1]]`, with `a` not
 * declared) as a tensor of symbolic numbers (`computeWithCallCells()`).
 */
function withCallCells(def: OperatorDefinition): OperatorDefinition {
  const evaluate = def.evaluate;
  if (typeof evaluate !== 'function') return def;
  return {
    ...def,
    evaluate: (ops, options) => {
      const result = computeWithCallCells(options.engine, ops, (tensors) =>
        evaluate(tensors, options)
      );
      return result === null ? evaluate(ops, options) : result;
    },
  };
}

/**
 * The operator definition `def` with an evaluate handler that reads a list
 * of `Range` rows at a matrix parameter as the matrix of its integers, and
 * a list with calls of unknown type as cells as a tensor
 * (`withCallCells()`).
 *
 * Before the handler of `def` runs, each operand at a parameter that has a
 * matrix arm (`hasMatrixArm()`, `boxed-expression/validate.ts`) is replaced
 * by the result of `rangeRowsAsMatrix()`. A parameter typed `any`, `value`
 * or `expression` accepts a matrix too, but it has no matrix arm, so its
 * operand is not changed. When that result is an error, the error is the
 * value of the call. When that result is `undefined`, the call stays
 * unevaluated. The operands at other parameters are not changed.
 */
function withRangeRowsListed(def: OperatorDefinition): OperatorDefinition {
  def = withCallCells(def);
  const evaluate = def.evaluate;
  const signature =
    typeof def.signature === 'string' ? parseType(def.signature) : undefined;
  if (
    typeof evaluate !== 'function' ||
    typeof signature !== 'object' ||
    signature.kind !== 'signature'
  )
    return def;
  const params = [...(signature.args ?? []), ...(signature.optArgs ?? [])].map(
    (arg) => arg.type
  );
  const matrixParams = params.map((param) =>
    hasMatrixArm(param) ? param : undefined
  );
  return {
    ...def,
    evaluate: (ops, options) => {
      let listedOps: Expression[] | undefined;
      for (let i = 0; i < ops.length; i++) {
        const param = matrixParams[i];
        if (param === undefined) continue;
        const listed = rangeRowsAsMatrix(options.engine, ops[i], param);
        if (listed === undefined) return undefined;
        if (!listed.isValid) return listed;
        if (listed !== ops[i]) {
          listedOps ??= [...ops];
          listedOps[i] = listed;
        }
      }
      if (listedOps === undefined) return evaluate(ops, options);
      const result = evaluate(listedOps, options);
      // An application that stays unevaluated holds the operands as they
      // were written, not their listed copy: with `v: vector<3>`,
      // `Dot(Reverse([1, 3, 4]), v)` is `MatrixMultiply(Reverse([1, 3, 4]),
      // v)`, not `MatrixMultiply([4, 3, 1], v)`.
      if (
        result === undefined ||
        !isFunction(result) ||
        !result.ops.some((x) => listedOps!.includes(x))
      )
        return result;
      return options.engine._fn(
        result.operator,
        result.ops.map((x) => {
          const i = listedOps!.indexOf(x);
          return i < 0 || listedOps![i] === ops[i] ? x : ops[i];
        })
      );
    },
  };
}

/** The sum of `terms`, in groups: one `add(...terms)` of more than about a
 *  hundred thousand terms overflows the call stack, because the terms are
 *  passed as arguments. */
function addAll(terms: Expression[]): Expression {
  const GROUP = 4096;
  if (terms.length <= GROUP) return add(...terms);
  const partial: Expression[] = [];
  for (let i = 0; i < terms.length; i += GROUP)
    partial.push(add(...terms.slice(i, i + GROUP)));
  return addAll(partial);
}

/** The most points `Dot` broadcasts over (one inner product per point). Beyond
 *  it the operator stays symbolic rather than materialize an unbounded list —
 *  the same bound `Norm`'s point-list broadcast uses. */
const MAX_POINT_LIST_DOT = 10000;

/**
 * Whether some component of a norm has an infinite magnitude, which makes the
 * norm `+∞` whatever the other components are — a NaN component included.
 *
 * A norm sums the squared moduli of its components. `|·|` of any infinity is
 * `+∞` (`|~∞| = +∞` by definition of the point at infinity), and an infinite
 * magnitude dominates in the sum: IEEE 754 makes
 * `Math.hypot(Infinity, NaN)` return `Infinity` for the same reason, and the
 * compiled code follows that rule, so any other answer here would make the
 * interpreter and the compiled code disagree. This test therefore runs BEFORE
 * the sum of squares is formed: folding `∞² + NaN` would answer NaN and lose
 * the domination.
 *
 * `infinitePoint` reads the numeric VALUE, so it accepts every infinity —
 * `±∞` and `~∞` — and it answers `undefined` for NaN, for a finite literal, and for a component that
 * is not a number literal at all (a symbol, a collection). A component whose
 * infiniteness is merely unknown proves nothing and leaves the ordinary
 * computation to decide.
 *
 * `Distance` obeys the same rule: `Distance(p, q)` is `Norm(p − q)`, and
 * `pointDistance` (`library/arithmetic.ts`) evaluates that norm of the
 * coordinate DIFFERENCES.
 */
function hasInfiniteMagnitudeComponent(
  components: readonly Expression[]
): boolean {
  return components.some((c) => infinitePoint(c) !== undefined);
}

/**
 * The `Norm` type handler's verdict for a scalar norm claim computed by
 * `euclideanNormType`: the claim itself when it says something, and a
 * DECLINE (`undefined`) when it falls back to the wide `number`.
 *
 * `euclideanNormType` answers `number` both when it read components it
 * cannot bound and when there was nothing to read at all (a symbol, a
 * matrix, whose elements are rows rather than numbers). `Norm` declares
 * `real | +oo | nan`, which is strictly sharper than `number` — it excludes
 * every complex value and every negative infinity — and a type-handler
 * answer is authoritative, never widened and never intersected with the
 * declaration. Returning `number` here would therefore REPLACE the declared
 * union with a wider one; declining lets it apply.
 *
 * `euclideanNormType` itself keeps the `number` fallback because `Hypot` and
 * `Distance` share it and declare differently.
 */
function declineWideNormType(claim: string): string | undefined {
  return claim === 'number' ? undefined : claim;
}

/** The largest matrix side for which `spectralMatrixNorm` builds the exact
 * closed form of a matrix with two rows or two columns. The closed form sums
 * one 2×2 minor per pair of the other side, so its size grows with the
 * square of that side. */
const MAX_EXACT_SPECTRAL_SIDE = 16;

/**
 * Whether a float64 holds the big decimal `x` without overflow to infinity
 * or underflow to zero. The value is `significand × 10^exponent`, so its
 * magnitude is at least `10^exponent` and less than
 * `10^(exponent + digits)`. The limits below are well inside the float64
 * range (about 5e-324 to 1.8e308).
 */
function float64HoldsBigDecimal(x: BigDecimal): boolean {
  if (x.isZero() || !x.isFinite()) return true;
  return x.exponent > -300 && x.exponent + x._digitCount() < 300;
}

/** The decimal exponent of the leading digit of a nonzero big decimal:
 * `e` such that `10^e ≤ |x| < 10^(e+1)`. */
function decimalExponent(x: BigDecimal): number {
  return x.exponent + x._digitCount() - 1;
}

/**
 * The real and imaginary parts of the numeric values `values` (the `.N()`
 * of the matrix entries, all finite numbers) as a machine matrix that a
 * double kernel can use, with the power of ten `10^exponent` that the
 * entries were divided by.
 *
 * When a float64 holds every part, `exponent` is 0 and the parts are the
 * machine values. Otherwise, the machine value of some entry is infinite
 * (`10^400`) or zero (`10^-400`), and the kernel would answer NaN, infinity
 * or 0. The entries are then divided EXACTLY, as big decimals, by the power
 * of ten of the largest part before they become machine numbers. The
 * caller multiplies the result of the kernel by `10^exponent` as a big
 * decimal: `‖[[10^400, 1], [0, 1]]‖₂` is `10^400`, not NaN.
 *
 * A part much smaller than the largest one can become 0 after the division.
 * This is harmless for the spectral norm, which is `σ_max`, the largest
 * singular value. It is not harmless for the smaller singular values: they
 * can depend on the lost part, and come back as 0. `wideRange` is true when
 * the ratio of the largest to the smallest nonzero entry magnitude is more
 * than `10^MAX_SINGULAR_VALUE_RANGE_EXPONENT`. A caller that needs the small
 * singular values (`SingularValues`) declines such a matrix.
 */
function scaledMachineMatrix(
  values: readonly Expression[],
  m: number,
  n: number
): { re: number[][]; im: number[][]; exponent: number; wideRange: boolean } {
  const parts = values.map((v) => [
    v.bignumRe ?? new BigDecimal(v.re),
    v.bignumIm ?? new BigDecimal(v.im),
  ]);
  // The decimal exponent of the magnitude of each nonzero entry: the larger
  // exponent of its two parts. A part much smaller than the other part of
  // the same entry is below the precision of that entry, so only whole
  // entries are compared.
  let largestEntry: number | undefined = undefined;
  let smallestEntry: number | undefined = undefined;
  for (const [re, im] of parts) {
    let e: number | undefined = undefined;
    for (const x of [re, im])
      if (!x.isZero()) {
        const d = decimalExponent(x);
        if (e === undefined || d > e) e = d;
      }
    if (e === undefined) continue;
    if (largestEntry === undefined || e > largestEntry) largestEntry = e;
    if (smallestEntry === undefined || e < smallestEntry) smallestEntry = e;
  }
  const wideRange =
    largestEntry !== undefined &&
    smallestEntry !== undefined &&
    largestEntry - smallestEntry > MAX_SINGULAR_VALUE_RANGE_EXPONENT;
  let exponent = 0;
  if (
    !parts.every(
      ([re, im]) => float64HoldsBigDecimal(re) && float64HoldsBigDecimal(im)
    )
  ) {
    let largest: number | undefined = undefined;
    for (const part of parts)
      for (const x of part)
        if (!x.isZero()) {
          const e = decimalExponent(x);
          if (largest === undefined || e > largest) largest = e;
        }
    exponent = largest ?? 0;
  }
  const factor = new BigDecimal(`1e${-exponent}`);
  const re: number[][] = [];
  const im: number[][] = [];
  for (let i = 0; i < m; i++) {
    const row = Array.from({ length: n }, (_, j) => i * n + j);
    if (exponent === 0) {
      re.push(row.map((k) => values[k].re));
      im.push(row.map((k) => values[k].im));
    } else {
      re.push(row.map((k) => parts[k][0].mul(factor).toNumber()));
      im.push(row.map((k) => parts[k][1].mul(factor).toNumber()));
    }
  }
  return { re, im, exponent, wideRange };
}

/**
 * The machine number `x` times `10^exponent`, as a number literal: a big
 * decimal when `exponent` is not 0, so that a value outside the float64
 * range keeps its magnitude.
 *
 * The big decimal is built from the shortest decimal spelling of `x`
 * (`String(x)`), not from its exact binary value, and the same is done for
 * an integer-valued `x` above `2^53`, so the result is a float with the
 * digits the kernel computed (`1e200`, not the 200 digits of the binary
 * value of the double, `99999999999999996973…`).
 *
 * When `inexact` is true (the input matrix has a float entry, see
 * `hasFloatEntry()`), the result is a float, even when its value is an
 * integer. Otherwise an integer value is exact, as before: a matrix of exact
 * entries keeps the results it had.
 */
function scaledNumber(
  ce: ComputeEngine,
  x: number,
  exponent: number = 0,
  inexact: boolean = false
): Expression {
  if (!Number.isFinite(x)) return ce.number(x);
  // Every double above `2^53` is an integer.
  if (exponent === 0 && Math.abs(x) <= Number.MAX_SAFE_INTEGER)
    return matrixRoutineNumber(ce, x, inexact);
  const big = new BigDecimal(String(x));
  const value = exponent === 0 ? big : big.mul(new BigDecimal(`1e${exponent}`));
  // A big decimal is a float in `_numericValue()`, even when it is an integer
  if (inexact) return ce.number(ce._numericValue(value));
  return boxBignumResult(ce, value);
}

/**
 * True when a number entry of the matrix (or vector) `M` is a float.
 *
 * The numeric matrix routines (the QR algorithm, the SVD kernel, the QR
 * decomposition) compute in doubles. Their result is a float when the input
 * has a float entry, even when its value is an integer
 * (`matrixRoutineNumber()`). For an input of exact entries they keep the
 * boxing they had: an integer value is exact.
 */
function hasFloatEntry(M: Expression): boolean {
  if (isNumber(M)) return !M.isExact;
  if (isFunction(M, 'List')) return M.ops.some(hasFloatEntry);
  return false;
}

/** The double `x` computed by a numeric matrix routine, as a number literal:
 * a float when `inexact` is true (the input has a float entry, see
 * `hasFloatEntry()`), otherwise exact when its value is an integer. `+ 0`
 * turns a -0 into 0. */
function matrixRoutineNumber(
  ce: ComputeEngine,
  x: number,
  inexact: boolean
): Expression {
  if (inexact && Number.isFinite(x))
    return ce.number(ce._inexactNumericValue(x + 0));
  return ce.number(x + 0);
}

/**
 * The spectral norm `‖A‖₂` of an `m × n` matrix: its largest singular value,
 * `√(λ_max(Aᴴ A))`. `entries` is the matrix row-major, and no entry has an
 * infinite magnitude (the caller answers `+∞` for that first).
 *
 * The answer follows the exactness contract of `evaluate()` and `.N()`:
 *
 * - A NaN entry makes the norm NaN.
 * - A matrix with one row or one column is a vector, and its spectral norm
 *   is the vector 2-norm, exact for exact entries.
 * - A matrix with at most one nonzero entry in each row and in each column
 *   (a diagonal matrix, for example) has `Aᴴ A` diagonal, with the squared
 *   moduli of those entries on the diagonal. The norm is the largest modulus,
 *   exact for exact entries.
 * - A matrix of exact entries with two rows or two columns (up to
 *   `MAX_EXACT_SPECTRAL_SIDE` on the other side) has a 2 × 2 Gram matrix, so
 *   the norm has the closed form `√((t + √(t² − 4d)) / 2)`, where
 *   `t = Σ|aᵢⱼ|²` is the trace of the Gram matrix and `d` is its determinant.
 *   By the Cauchy–Binet formula, `d` is the sum of `|M|²` over the 2 × 2
 *   minors `M` of the matrix. This is the answer the 2 × 2 `Eigenvalues`
 *   handler gives for the Gram matrix. The closed form also applies to a
 *   matrix with a symbolic entry (one with no numeric value, such as an
 *   unassigned `x`): `‖[[x, 1], [0, 1]]‖₂` is
 *   `√((|x|² + 2 + √((|x|² + 2)² − 4|x|²)) / 2)`.
 * - A matrix with rank 1 (every 2 × 2 minor is exactly 0) has one nonzero
 *   singular value, so the norm is the Frobenius norm `√(Σ|aᵢⱼ|²)`, exact
 *   for exact entries. At most `MAX_EXACT_SPECTRAL_SIDE²` entries are
 *   tested.
 * - Any other matrix with a symbolic entry has no answer: the application
 *   stays unevaluated.
 * - Any other matrix of exact entries has no simple closed form, so under
 *   `evaluate()` the application stays unevaluated, like `ln(2)`. Under
 *   `.N()`, or when an entry is inexact, the norm is computed by
 *   `spectralNorm()` (`numerics/linear-algebra.ts`) in machine precision.
 *   When a float64 cannot hold an entry (`10^400`, `10^-400`), the entries
 *   are first divided by a power of ten (`scaledMachineMatrix`), and the
 *   norm is a big decimal: `‖[[10^400, 1, 0], [0, 1, 0], [0, 0, 1]]‖₂` is
 *   `10^400` under `.N()`.
 *
 * An exact complex entry (`i`, `1 + 2i`) is exact here too: the packed
 * tensor keeps it as an exact expression, not as a machine complex
 * (`getExpressionDatatype`, `tensor/tensor-fields.ts`). So the spectral
 * norm of `[[1, i], [0, 1]]` is the closed form `√((3 + √5) / 2)`.
 */
function spectralMatrixNorm(
  ce: ComputeEngine,
  entries: readonly Expression[],
  m: number,
  n: number,
  vectorNorm: (elements: readonly Expression[]) => Expression | undefined,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (m === 1 || n === 1) return vectorNorm(entries);

  // The numeric value of each entry, and a NaN entry makes the norm NaN. A
  // symbolic entry (with no numeric value) is recorded with a NaN machine
  // value, which is never zero: only the closed form below can answer for
  // such a matrix.
  const numericValues: Expression[] = [];
  const values: { re: number; im: number }[] = [];
  let allExact = true;
  let symbolic = false;
  for (const el of entries) {
    const v = el.N();
    if (!isNumber(v)) {
      symbolic = true;
      numericValues.push(v);
      values.push({ re: NaN, im: NaN });
      continue;
    }
    if (Number.isNaN(v.re) || Number.isNaN(v.im)) return ce.NaN;
    numericValues.push(v);
    values.push({ re: v.re, im: v.im });
    if (isNumber(el) && !el.isExact) allExact = false;
  }
  // The 2 × 2 closed form below applies: two rows or two columns, and
  // exact or symbolic entries.
  const closedForm =
    allExact &&
    Math.min(m, n) === 2 &&
    Math.max(m, n) <= MAX_EXACT_SPECTRAL_SIDE;
  // An entry is zero only when its value is exactly zero. A machine value of
  // 0 is not enough: an exact entry such as `10^{-400}` is below the smallest
  // machine number, and its machine value is 0. Such an entry counts as
  // nonzero here, which can only make the test below reject a matrix.
  const isZero = (k: number) =>
    values[k].re === 0 &&
    values[k].im === 0 &&
    (entries[k].isSame(0) || entries[k].evaluate().isSame(0));

  // At most one nonzero entry in each row and each column: the norm is the
  // largest modulus.
  let monomial = true;
  for (let i = 0; i < m && monomial; i++) {
    let count = 0;
    for (let j = 0; j < n; j++) if (!isZero(i * n + j)) count += 1;
    if (count > 1) monomial = false;
  }
  for (let j = 0; j < n && monomial; j++) {
    let count = 0;
    for (let i = 0; i < m; i++) if (!isZero(i * n + j)) count += 1;
    if (count > 1) monomial = false;
  }
  if (monomial) {
    // The moduli are ordered by `exactOrder`, the order that `Max` and
    // `Sort` also use: exactly for exact values, also where a float64 cannot
    // hold or separate them (`10^{-400}` and `√2 · 10^{-400}`, `10^{400}` and
    // `10^{400} + 1`). Two moduli that cannot be ordered (`|x|` and `1`)
    // leave the application unevaluated, unless the closed form below
    // applies.
    let best: number | undefined = undefined;
    let bestModulus: Expression | undefined = undefined;
    let ordered = true;
    for (let k = 0; k < entries.length; k++) {
      if (isZero(k)) continue;
      const modulus = ce.function('Abs', [entries[k]]).evaluate();
      if (bestModulus !== undefined) {
        const order = exactOrder(modulus, bestModulus);
        if (order === undefined) {
          ordered = false;
          break;
        }
        if (order <= 0) continue;
      }
      best = k;
      bestModulus = modulus;
    }
    if (ordered) {
      // Every entry is zero: the norm is zero.
      if (best === undefined) return ce.Zero;
      return ce
        .function('Abs', [entries[best]])
        .evaluate({ numericApproximation });
    }
    if (!closedForm) return undefined;
  }

  // Two rows or two columns, exact or symbolic entries: the closed form.
  if (closedForm) {
    // Built with `ce.function` rather than the `.add()`/`.mul()` methods,
    // which fold a sum of exact values such as `18 + 2√65` to a float.
    const at = (i: number, j: number) => entries[i * n + j];
    const squaredModulus = (x: Expression) =>
      ce.function('Power', [ce.function('Abs', [x]), ce.number(2)]);
    const product = (a: Expression, b: Expression) =>
      ce.function('Multiply', [a, b]);
    const t = ce.function('Add', entries.map(squaredModulus));
    // The 2 × 2 minors: over each pair of columns when there are two rows,
    // else over each pair of rows.
    const minors: Expression[] = [];
    const side = m === 2 ? n : m;
    for (let p = 0; p < side; p++)
      for (let q = p + 1; q < side; q++) {
        const minor =
          m === 2
            ? ce.function('Subtract', [
                product(at(0, p), at(1, q)),
                product(at(0, q), at(1, p)),
              ])
            : ce.function('Subtract', [
                product(at(p, 0), at(q, 1)),
                product(at(p, 1), at(q, 0)),
              ]);
        minors.push(squaredModulus(minor));
      }
    const d = ce.function('Add', minors);
    const discriminant = ce.function('Subtract', [
      ce.function('Power', [t, ce.number(2)]),
      product(ce.number(4), d),
    ]);
    // The closed form is evaluated exactly first, and only then made
    // numeric. The discriminant `t² − 4d` is the difference of two nearly
    // equal numbers when the two singular values are near each other, so a
    // numeric evaluation of it loses every digit: with `.N()`,
    // `‖[[10^12, 1], [1, 10^12]]‖₂` was 10^12 instead of 10^12 + 1, and
    // `‖[[10^200, 1], [1, 10^200]]‖₂` was `~oo`.
    const exact = ce
      .function('Sqrt', [
        ce.function('Divide', [
          ce.function('Add', [t, ce.function('Sqrt', [discriminant])]),
          ce.number(2),
        ]),
      ])
      .evaluate();
    return numericApproximation ? exact.N() : exact;
  }

  if (symbolic) return undefined;

  // Rank 1: the Frobenius norm. The test also runs for inexact entries: a
  // matrix whose minors are exactly 0 in the values it holds has rank 1, and
  // its Frobenius norm is then more accurate than the Jacobi iteration
  // below, which answers `3.0000000000000004` for the 3 × 3 matrix of ones.
  // A minor that rounds to 0 in a matrix that does not have rank 1 exactly
  // is at most a rounding error of its products, so the matrix is then
  // within a rounding error of rank 1, and the Frobenius norm differs from
  // its spectral norm by much less than one rounding error.
  //
  // The test is not made when an entry is a machine number whose square a
  // float64 cannot hold: its magnitude is below `2^-511` or above `2^511`.
  // Its products then underflow to 0 or overflow to infinity, so a minor
  // can read 0 when the matrix does not have rank 1, and the Frobenius sum
  // can read 0 or `+∞`. With machine numbers, the 3 × 3 matrix
  // `[[s, s, 0], [0, s, s], [s, 0, s]]` with `s = 1e-200` has the norm
  // `2e-200`, not 0. The scaled Jacobi iteration below answers for it. A
  // big decimal entry does not have this problem.
  const machineSquareOutOfRange = numericValues.some((v, k) => {
    if (v.bignumRe !== undefined) return false;
    const magnitude = Math.max(Math.abs(values[k].re), Math.abs(values[k].im));
    return magnitude !== 0 && (magnitude < 2 ** -511 || magnitude > 2 ** 511);
  });
  if (
    entries.length <= MAX_EXACT_SPECTRAL_SIDE ** 2 &&
    (allExact || !machineSquareOutOfRange)
  ) {
    const frobenius = rankOneSpectralNorm(ce, entries, m, n, isZero);
    if (frobenius !== undefined)
      return numericApproximation ? frobenius.N() : frobenius;
  }

  if (allExact && !numericApproximation) return undefined;

  const { re, im, exponent } = scaledMachineMatrix(numericValues, m, n);
  return scaledNumber(ce, spectralNorm(re, im), exponent, !allExact);
}

/**
 * The spectral norm of an `m × n` matrix of numeric entries when its rank is
 * 1, else `undefined`. `isZero(k)` tells whether entry `k` is exactly zero,
 * and the matrix has a nonzero entry.
 *
 * The rank is 1 when every row is a multiple of the row of a nonzero pivot
 * entry `a_pq`: `a_ij · a_pq − a_iq · a_pj = 0` for each entry. Each test is
 * evaluated (exactly for exact entries), and only a result that is 0 counts: a matrix
 * whose test cannot be decided is not taken to have rank 1. A matrix of rank
 * 1 has one nonzero singular value, and the sum of the squared singular
 * values is `Σ|aᵢⱼ|²`, so the norm is the Frobenius norm. For example, the
 * 3 × 3 matrix with every entry `10^-400` has the norm `3 · 10^-400`.
 */
function rankOneSpectralNorm(
  ce: ComputeEngine,
  entries: readonly Expression[],
  m: number,
  n: number,
  isZero: (k: number) => boolean
): Expression | undefined {
  let pivot = -1;
  for (let k = 0; k < entries.length; k++)
    if (!isZero(k)) {
      pivot = k;
      break;
    }
  if (pivot < 0) return undefined;
  const p = Math.floor(pivot / n);
  const q = pivot % n;
  const at = (i: number, j: number) => entries[i * n + j];
  for (let i = 0; i < m; i++) {
    if (i === p) continue;
    for (let j = 0; j < n; j++) {
      if (j === q) continue;
      const minor = ce
        .function('Subtract', [
          ce.function('Multiply', [at(i, j), at(p, q)]),
          ce.function('Multiply', [at(i, q), at(p, j)]),
        ])
        .evaluate();
      if (!minor.isSame(0)) return undefined;
    }
  }
  return ce
    .function('Sqrt', [
      ce.function(
        'Add',
        entries.map((x) =>
          ce.function('Power', [ce.function('Abs', [x]), ce.number(2)])
        )
      ),
    ])
    .evaluate();
}

/**
 * The largest sum of entry magnitudes over `lines`: the order-1 matrix norm
 * when each line is a column, the order-∞ norm when each line is a row.
 * `lines[k]` holds the indices, in `entries`, of the entries of line `k`.
 *
 * When an entry is an inexact number, or under `.N()`, the result is the
 * largest machine sum, or the largest sum of big decimals when a float64
 * cannot hold a magnitude (`10^400`, `10^-400`). Otherwise the result is EXACT: the machine sums
 * discard the lines that are clearly smaller than the largest one, the
 * magnitudes of each other line are added exactly, and the largest exact
 * sum is chosen by `exactOrder`, the
 * order that `Max` and `Sort` also use. So `‖[[1, 1+2i], [0, 1]]‖₁` is
 * `1 + √5`, `‖[[π, 1], [0, 1]]‖₁` is `π`, and `‖[[10^20, 0], [0, 10^20 +
 * 1]]‖₁` is `10^20 + 1`, which a machine sum cannot separate from `10^20`.
 * When two exact line sums cannot be ordered, the norm is undecided
 * (`undefined`).
 *
 * A NaN entry makes the norm NaN, wherever it is: its line sum is NaN, so
 * the maximum over the lines is NaN. It is tested before the comparison
 * because a `>` test is false for NaN and would skip that line
 * (`‖[[NaN, 1], [2, 3]]‖₁` would read 4). The compiled code propagates the
 * NaN too (`_SYS.norm`, `compilation/javascript-runtime.ts`). Otherwise, a magnitude with no
 * numeric value (`|x|` for an unassigned `x`) leaves the norm undecided
 * (`undefined`). An infinite entry is handled by the caller, before this
 * function.
 */
function maxAbsoluteLineSum(
  ce: ComputeEngine,
  entries: readonly Expression[],
  lines: readonly (readonly number[])[],
  numericApproximation: boolean | undefined
): Expression | undefined {
  let allExact = true;
  for (const el of entries) if (isNumber(el) && !el.isExact) allExact = false;
  const exact = allExact && !numericApproximation;

  const magnitudes: Expression[] = [];
  const values: number[] = [];
  // The big decimal value of each magnitude on the machine route, or
  // `undefined` when a float64 holds every one of them.
  const bigValues: BigDecimal[] = [];
  let machineHoldsAll = true;
  let undecided = false;
  for (const el of entries) {
    const magnitude = ce.function('Abs', [el]).evaluate();
    // The machine value. On the exact route it is only used to discard
    // lines, so the cheap `.re` projection of a number literal is enough,
    // and `.N()` is computed only for a constant expression such as
    // `1 + π`, whose `.re` is NaN. On the machine route it is the value.
    const v = exact && isNumber(magnitude) ? magnitude : magnitude.N();
    if (isNumber(v) && v.isNaN === true) return ce.NaN;
    // A magnitude with no numeric value (`|x|` for an unassigned `x`). A
    // NaN in a later entry still makes the norm NaN.
    if (!isNumber(v)) undecided = true;
    magnitudes.push(magnitude);
    // On the exact route, the `.re` projection of an exact rational divides
    // the machine values of its numerator and its denominator, and each of
    // them can overflow on its own: `10^300 / (10^309 + 1)` projects to 0,
    // not to about `1e-9`. A projection that is 0 or below the smallest
    // normal float64 for a nonzero magnitude is not within the rounding
    // bound below, so it is recorded as NaN: the line is then always kept
    // and added exactly.
    if (
      exact &&
      Math.abs(v.re) < 2 ** -1022 &&
      !(isNumber(magnitude) && magnitude.isSame(0))
    )
      values.push(NaN);
    else values.push(v.re);
    if (!exact) {
      const big = v.bignumRe ?? new BigDecimal(v.re);
      if (!float64HoldsBigDecimal(big)) machineHoldsAll = false;
      bigValues.push(big);
    }
  }
  if (undecided) return undefined;
  if (lines.length === 0) return ce.Zero;

  const machineSums = lines.map((line) => {
    let sum = 0;
    for (const index of line) sum += values[index];
    return sum;
  });

  if (!exact) {
    // A magnitude that a float64 cannot hold (`10^400`, `10^-400`) would
    // make its machine sum infinite or zero. The sums are then added as big
    // decimals, at working precision: `‖[[10^400, 0], [0, 10^400]]‖₁` is
    // `10^400` under `.N()`, not `+∞`.
    if (!machineHoldsAll) {
      let bestBig: BigDecimal | undefined = undefined;
      for (const line of lines) {
        let sum = BigDecimal.ZERO;
        for (const index of line) sum = sum.add(bigValues[index]);
        if (bestBig === undefined || sum.gt(bestBig)) bestBig = sum;
      }
      return boxBignumResult(ce, bestBig!);
    }
    let bestSum = -Infinity;
    for (const sum of machineSums) if (sum > bestSum) bestSum = sum;
    // A sum of floats is a float, even when its value is an integer
    return ce.number(ce._inexactNumericValue(bestSum + 0));
  }

  // The machine sums discard the lines that are clearly smaller than the
  // largest one, so that only the few lines that may be the largest are
  // added exactly. Each machine value is within one rounding of the exact
  // magnitude, and a sum of `k` non-negative terms adds at most `k`
  // roundings, so the machine sum of a line is within
  // `(k + 1)·ε·sum` of its exact sum (`ε` is `Number.EPSILON`). The bound
  // below is ten times that. A line whose machine sum is not a finite
  // number (a magnitude that a float64 cannot hold, such as `10^400`) is
  // always kept, and does not discard other lines.
  let bestMachine = -Infinity;
  let bestBound = 0;
  lines.forEach((line, k) => {
    const sum = machineSums[k];
    if (Number.isFinite(sum) && sum > bestMachine) {
      bestMachine = sum;
      bestBound = 10 * (line.length + 1) * Number.EPSILON * sum;
    }
  });

  // The exact sum of each remaining line. Built with `ce.function` rather
  // than the `.add()` method, which folds a sum of exact values such as
  // `1 + √5` to a float.
  let best: Expression | undefined = undefined;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    const sum = machineSums[k];
    if (Number.isFinite(sum)) {
      const bound = 10 * (line.length + 1) * Number.EPSILON * sum;
      if (sum + bound < bestMachine - bestBound) continue;
    }
    const exactSum = ce
      .function(
        'Add',
        line.map((index) => magnitudes[index])
      )
      .evaluate();
    if (best === undefined) {
      best = exactSum;
      continue;
    }
    const order = exactOrder(exactSum, best);
    if (order === undefined) return undefined;
    if (order > 0) best = exactSum;
  }
  return best;
}

/** The shape gate `list<any>`: "is this operand list-shaped?", asked with
 * the absence-admitting top so that a list whose element type carries an
 * absence marker still matches. Built once at module load. */
const LIST_SHAPE_TYPE: Type = Object.freeze({
  kind: 'list',
  elements: 'any',
}) as Type;

/**
 * The descriptors of an operand's own operands, for the structure kinds
 * that carry them — a literal `Tuple`, a literal `List`, and any other
 * application. `undefined` when the operand has no operands to read: a
 * symbol, a number or a string literal, and any operand a synthetic
 * descriptor stands for.
 *
 * This is the descriptor-shape reading of `isFunction(x) ? x.ops :
 * undefined`, which several helpers below share.
 */
function operandOperands(
  d: OperandDescriptor
): ReadonlyArray<OperandDescriptor> | undefined {
  const structure = d.structureOf?.();
  if (structure === undefined) return undefined;
  if (structure.kind === 'tuple' || structure.kind === 'list-literal')
    return structure.elements;
  if (structure.kind === 'application') return structure.children;
  return undefined;
}

/**
 * The type a SYMBOL operand's held value has, or `undefined` when the
 * operand is not a symbol, holds nothing, or holds another symbol.
 *
 * A held value is a pure source (the descriptor's own sign and finiteness
 * facts read it), and it is what lets a symbol declared more widely than
 * its value still read as a point: `p := (3, 4)` under a bare `value`
 * declaration. The definition is looked up by name, which is the same
 * binding the operand itself resolves through.
 */
function heldValueType(
  d: OperandDescriptor,
  engine: PureEngineView
): Type | undefined {
  const structure = d.structureOf?.();
  if (structure?.kind !== 'symbol') return undefined;
  const held = engine.lookupDefinition(structure.name)?.value?.value;
  if (held === undefined || isSymbol(held)) return undefined;
  return held.type.type;
}

/**
 * Is this operand a POINT — a tuple by type, or a symbol holding one? The
 * descriptor-shape reading of `isTuple` (`collection-utils.ts`); a
 * transparent alias of a tuple counts, a nominal reference stays opaque.
 */
function isTupleOperand(d: OperandDescriptor, engine: PureEngineView): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t !== 'string' && t.kind === 'tuple') return true;
  const vt = heldValueType(d, engine);
  if (vt === undefined) return false;
  const resolved = resolveTypeAlias(vt);
  return typeof resolved !== 'string' && resolved.kind === 'tuple';
}

/**
 * Is this operand POINT-SHAPED — the bare `tuple`, a parameterized tuple, a
 * union of tuples (`isPointElementType`), or a symbol holding such a value?
 * Wider than `isTupleOperand`, which reads a parameterized tuple only: a
 * symbol declared plain `tuple` and assigned later is a point too.
 */
function isPointOperand(d: OperandDescriptor, engine: PureEngineView): boolean {
  if (isPointElementType(d.type)) return true;
  const vt = heldValueType(d, engine);
  return vt !== undefined && isPointElementType(vt);
}

/**
 * Does the point BROADCAST — does one of its components carry a collection,
 * so that the norm is one norm per element rather than a scalar? The
 * descriptor-shape reading of `pointNormBroadcasts` (`library/utils.ts`).
 * The answer is `'gated-list'` when a broadcasting component may be absent,
 * `'list'` when none may be, and `undefined` when the point does not
 * broadcast.
 */
function pointNormBroadcastsOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): 'list' | 'gated-list' | undefined {
  // A component typed `list<…> | missing` (a restricted list) broadcasts
  // too (`broadcastingComponentKind`).
  const components = pointLiteralComponents(d, engine);
  const kinds =
    components !== undefined
      ? components.map((c) =>
          isTupleOperand(c, engine)
            ? undefined
            : broadcastingComponentKind(c.type)
        )
      : typeof d.type !== 'string' && d.type.kind === 'tuple'
        ? d.type.elements.map((el) => broadcastingComponentKind(el.type))
        : [];
  if (kinds.includes('gated-list')) return 'gated-list';
  if (kinds.includes('list')) return 'list';
  return undefined;
}

/**
 * The result type of the Euclidean norm over `components` — the
 * descriptor-shape reading of `euclideanNormType` (`library/utils.ts`).
 * Every branch there is a question about a component's type, except the
 * finiteness proof, which the descriptor answers from `facts.finite`.
 */
function euclideanNormTypeOf(
  components: ReadonlyArray<OperandDescriptor>
): string {
  if (components.length === 0) return 'number';
  if (!components.every((c) => isSubtype(c.type, 'number'))) return 'number';
  if (
    components.every(
      (c) => c.facts.finite === true || isSubtype(c.type, 'complex')
    )
  )
    return 'real';
  if (components.every((c) => isSubtype(c.type, EXTENDED_REAL_TYPE)))
    return 'real | +oo';
  return 'number';
}

/** The descriptor-shape reading of `pointNormType` (`library/utils.ts`):
 * the scalar norm type of a fixed-arity point, unless the point
 * broadcasts. Only a literal point exposes the components the scalar claim
 * is derived from; a tuple-TYPED symbol keeps the wide `number`. */
function pointNormTypeOf(d: OperandDescriptor, engine: PureEngineView): string {
  // A list component that may be absent gives one norm per element when it
  // is present, and `Missing` (the norm of a point with an absent
  // coordinate) when it is absent.
  const broadcast = pointNormBroadcastsOperand(d, engine);
  if (broadcast === 'gated-list') return 'list<number> | nan';
  if (broadcast === 'list') return 'list<number>';
  const components = pointLiteralComponents(d, engine);
  if (components === undefined) return 'number';
  return euclideanNormTypeOf(components);
}

/**
 * Is this operand a LIST OF POINTS (`[(0,0),(3,4)]`)? The descriptor-shape
 * reading of `isPointListValue` (`collection-utils.ts`).
 *
 * The type arm is unchanged. The runtime-evidence arm — which enumerated
 * the collection to look at its first element, because a list of 2-tuples
 * is often typed as a matrix — reads the first element of a LITERAL
 * collection instead. A lazily-built list of points therefore no longer
 * qualifies; the handler then declines and the declared result stands,
 * which is the widening direction.
 */
function isPointListOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  // The `missing` arm of an element is not read: an element that is a
  // restricted point, or an absent point, is typed `missing | tuple<…>`, and
  // the norm of such a cell is its norm, or `Missing` when it is absent.
  // A `broadcastable<T>` is read by its `T` (`pointCollectionElementType`).
  const cell =
    d.facts.elementType ?? pointCollectionElementType(resolveType(d.type));
  const elt =
    cell === undefined ? undefined : resolveType(stripMissingFromType(cell));
  if (
    elt !== undefined &&
    (elt === 'tuple' || (typeof elt !== 'string' && elt.kind === 'tuple'))
  )
    return true;
  if (d.facts.finiteCollection === true && d.facts.indexed === true) {
    const first = operandOperands(d)?.[0];
    if (first !== undefined) {
      if (isTupleOperand(first, engine)) return true;
      const t = resolveType(stripMissingFromType(first.type));
      return typeof t !== 'string' && t.kind === 'tuple';
    }
  }
  return false;
}

/**
 * The type of the cells of a `Reshape` operand of list type `t`: the
 * element type read down through the list levels, until it is not a list
 * (`list<integer>` and `matrix<integer>` give `integer`,
 * `list<vector<integer>>` gives `integer` two levels down). A tensor of
 * unknown rank reads its cells directly. The walk is bounded, so a type
 * that nests without end (an alias of itself) stops as a list, which is not
 * a number.
 */
function reshapeCellType(t: Type): Type {
  let cell: Type = t;
  for (let depth = 0; depth < 8; depth++) {
    const r = resolveTypeAlias(cell);
    if (typeof r === 'string' || r.kind !== 'list') return r;
    if (r.dimensions === null) return r.elements;
    const next = collectionElementType(r);
    if (next === undefined) return r;
    cell = next;
  }
  return cell;
}

/**
 * The extents of a `Reshape` target shape, for example `[2, 3]` for the
 * shape `(2, 3)`, or `undefined` when no static extent list can be read.
 * The empty shape `()` gives `[]`: the evaluate handler then returns a
 * scalar, not a list, so the caller must not read `[]` as "no shape known".
 *
 * Only integer literals become extents. The expressions-shape handler
 * serialized every shape operand instead, so a symbolic extent produced an
 * unparseable type string (`list<number^"n"x2>`) and reading the type
 * THREW; an unreadable extent now drops the whole shape claim.
 */
function targetShapeDimensions(
  shape: OperandDescriptor | undefined
): number[] | undefined {
  if (shape === undefined) return undefined;
  const elements = operandOperands(shape);
  if (elements === undefined) return undefined;
  const extents: number[] = [];
  for (const el of elements) {
    const v = operandLiteralValue(el);
    if (v === undefined || !Number.isInteger(v) || v < 0) return undefined;
    extents.push(v);
  }
  return extents;
}

/**
 * The result type of a `Reshape` whose cells have the numeric type `cell`,
 * from the extents `targetShapeDimensions()` reads. Each cell of the result
 * is a cell of the operand (the evaluate handler repeats the cells of the
 * operand to fill the shape), so the result has the cell type of the
 * operand: `Reshape(xs, (2, 2))` with `xs` a `list<integer>` is a
 * `matrix<integer^2x2>`. An empty shape gives a scalar cell, `cell`. An
 * unreadable shape gives a tensor of `cell` of unknown rank, because the
 * value can be a matrix or a tensor of any rank. A known shape gives a list
 * type with these dimensions (`tensor<cell^AxB…>`).
 */
function reshapeResultType(dims: number[] | undefined, cell: Type): Type {
  if (dims === undefined)
    return { kind: 'list', elements: cell, dimensions: null };
  if (dims.length === 0) return cell;
  return { kind: 'list', elements: cell, dimensions: dims };
}

/**
 * Build an m×n matrix as a fully-lazy nested `Tabulate`: an outer 1-D
 * tabulation of `m` rows, each row itself a lazy 1-D tabulation of `n` cells.
 * Both dimensions stay lazy, so construction, `.count`/`Length`, and element
 * access are O(1) regardless of `m`/`n`.
 *
 * `cell` is the MathJSON body evaluated for each entry; it may reference the
 * 1-based row-index symbol `i` and column-index symbol `j`. The whole nested
 * expression is boxed in a single `ce.expr` call so the enclosing `Function`
 * scopes bind `i`/`j` as parameters — building the pieces separately would let a
 * bare `i` canonicalize to the imaginary unit before it is bound.
 *
 * Both index parameters are annotated `integer`: a `Tabulate` index is always a
 * 1-based integer, and without the annotation the parameter slot reads
 * `unknown`, so the lambda-body widening replaces a cell's finite `integer`
 * claim with the top numeric type and the matrix reports
 * `indexed_collection<indexed_collection<number>>`.
 */
function lazyConstantMatrix(
  ce: ComputeEngine,
  m: number,
  n: number,
  cell: ExpressionInput
): Expression {
  const index = (name: string): ExpressionInput => ['Typed', name, "'integer'"];
  return ce.expr([
    'Tabulate',
    ['Function', ['Tabulate', ['Function', cell, index('j')], n], index('i')],
    m,
  ]);
}

/**
 * Result type of `Transpose`/`ConjugateTranspose`: the element type is
 * preserved and two axes of the shape (default: the last two) are swapped, so
 * it can be reported from the operand's type. A scalar or rank-1 vector
 * transposes to itself. Without this handler, the generic `value` from the
 * signature made `Transpose(JacobianMatrix(…))` — typed `matrix` by its own
 * type handler — unusable inside `Multiply` (`incompatible-type`), while the
 * directly-nested `Determinant(JacobianMatrix(…))` worked.
 */
/**
 * Is `x` a collection whose elements are numbers — a vector, in any form: a
 * `List` literal, or the lazy `Map` a broadcast over more than
 * `MAX_SIZE_EAGER_COLLECTION` elements produces? Decided from the TYPE, which
 * a lazy collection carries without being materialized. A collection whose
 * elements are collections (a matrix) is not one.
 */
function isVectorOfNumbers(x: Expression): boolean {
  if (!x.isIndexedCollection) return false;
  const t = x.type.type;
  // An ascending integer range types `range`, a spelling with no parameter
  // whose elements are known to be integers.
  if (t === 'range') return true;
  if (typeof t === 'string') return false;
  // A lazy collection types `indexed_collection<T>`; a literal or a sized
  // value types `list<T>` with dimensions, and a matrix is `matrix<number^(mxn)>`
  // — its elements are numbers too, so the rank must be one.
  if (t.kind === 'indexed_collection') return isSubtype(t.elements, 'number');
  if (t.kind !== 'list') return false;
  // A plain `list<E>` (no dimensions) is a vector when its elements are
  // numbers: its elements are what one index returns, so there is no
  // deeper level. A tensor with a dimension list is a vector only at rank
  // 1. A tensor of unknown rank (`tensor<U>`, whose `dimensions` is
  // `null`) may be a matrix, so it is not known to be a vector, and it
  // takes the structural route below like a matrix does.
  if (t.dimensions === null) return false;
  if (t.dimensions && t.dimensions.length !== 1) return false;
  return isSubtype(t.elements, 'number');
}

/**
 * The type of `Transpose(m, axis1?, axis2?)` for an operand of type `t`.
 *
 * A number is returned as is. An operand with no known shape (`unknown`, or
 * `value`, which is what the `value` parameter types a free symbol) gives
 * `unknown`, not `value`: `Transpose` keeps the shape of its operand, so
 * nothing more is known of the result. `MatrixMultiply(q, Transpose(q))`
 * with a free `q` then stays unevaluated as `MatrixMultiply(q, q)` does,
 * where a `value` result was an `incompatible-type` error against the
 * `matrix | vector` parameter. A union (`matrix | vector`, the type
 * `MatrixMultiply` infers for `q`) is mapped member by member.
 */
function transposedShape(t: Type, ops: ReadonlyArray<OperandDescriptor>): Type {
  if (isSubtype(t, 'number')) return t;
  if (t === 'unknown' || t === 'value') return 'unknown';
  if (typeof t === 'string') return 'value';
  if (t.kind === 'union')
    return {
      kind: 'union',
      types: t.types.map((u) => transposedShape(u, ops)),
    };
  if (t.kind !== 'list') return 'value';
  let dims = t.dimensions;
  let cells = t.elements;
  // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`)
  // transposes to a tensor of the same unknown rank with the same cells:
  // the type is returned as it is. A plain list (no dimensions) is a list
  // of its elements; the transpose keeps the element type and makes no
  // shape claim.
  if (dims === null) return t;
  // A list of fixed-width rows has an unknown row count but a known width.
  // The old row width becomes the row count when the axes are swapped.
  if (
    dims === undefined &&
    typeof cells !== 'string' &&
    cells.kind === 'list' &&
    cells.dimensions?.length === 1 &&
    cells.dimensions[0] >= 0
  ) {
    dims = [-1, cells.dimensions[0]];
    cells = cells.elements;
  }
  // A `Range` element at any depth is listed before the transpose
  // (`listedLazyRows`), so the transpose of a list with a `Range` element
  // holds lists of numbers, not ranges (`listedRangeCells`). The transpose
  // has the same rank as the listed value, so its type is the type of the
  // listed value, with no shape claim.
  if (!dims) {
    if (!hasRangeElement(t.elements))
      return { kind: 'list', elements: t.elements };
    const listed = listedRangeCells(t.elements);
    if (listed === null) return 'value';
    let result: Type = listed.cells;
    for (let i = 0; i <= listed.depth; i++)
      result = { kind: 'list', elements: result };
    return result;
  }
  // Scalar-ish or vector (rank ≤ 1): identity.
  if (dims.length <= 1) return t;
  let axis1 = dims.length - 1;
  let axis2 = dims.length;
  if (ops.length === 3) {
    const a1 = operandLiteralValue(ops[1]);
    const a2 = operandLiteralValue(ops[2]);
    // An axis that is not a number literal: keep the element type, drop the
    // shape claim.
    if (
      a1 === undefined ||
      a2 === undefined ||
      !Number.isInteger(a1) ||
      !Number.isInteger(a2)
    )
      return t.dimensions === undefined
        ? { kind: 'list', elements: cells, dimensions: [-1, -1] }
        : { kind: 'list', elements: cells };
    if (a1 <= 0 || a1 > dims.length || a2 <= 0 || a2 > dims.length)
      return 'value';
    axis1 = a1;
    axis2 = a2;
  }
  const swapped = [...dims];
  [swapped[axis1 - 1], swapped[axis2 - 1]] = [
    swapped[axis2 - 1],
    swapped[axis1 - 1],
  ];
  return { kind: 'list', elements: cells, dimensions: swapped };
}

/**
 * True when the element type `e` of a plain list has a `range` arm, either
 * directly or in the element type of a plain list arm, at any depth
 * (`list<list<range>>`). These are the ranges that `listedLazyRows()` lists.
 */
function hasRangeElement(e: Type): boolean {
  if (e === 'range') return true;
  if (typeof e === 'string') return false;
  if (e.kind === 'union') return e.types.some((u) => hasRangeElement(u));
  return (
    e.kind === 'list' &&
    e.dimensions === undefined &&
    hasRangeElement(e.elements)
  );
}

/**
 * The type of the value of an element of type `e` of a plain list after its
 * `range` elements are listed at every depth (`listedLazyRows()`), as a cell
 * type and a depth: the listed value is `depth` nested lists of `cells`.
 *
 * - A `range` is a list of integers: depth 1, cells `integer`.
 * - A number has depth 0, and its type is the cell type.
 * - A `vector`, `matrix` or `tensor` of numbers with known dimensions has
 *   the depth of its rank, and its cells.
 * - A plain list has the depth of its element type plus 1.
 * - The arms of a union must have the same depth. The cells are the union
 *   of the cells of the arms.
 *
 * `[[1, 2, 3], 1..3]` is typed `list<range | vector<integer^3>>`: each
 * element has depth 1 and cells `integer`. `[[1..2, 3..4], [5..6, 7..8]]` is
 * typed `list<list<range>>`: each element has depth 2 and cells `integer`.
 *
 * The result is `null` when an arm is a different kind of value (a string, a
 * tensor of unknown rank, cells that are not numbers), or when the arms do
 * not have the same depth (`range | integer`). The type of the listed value
 * is then not known to be nested lists of numbers.
 */
function listedRangeCells(e: Type): { cells: Type; depth: number } | null {
  const arms = typeof e !== 'string' && e.kind === 'union' ? e.types : [e];
  const cells: Type[] = [];
  let depth: number | undefined = undefined;
  for (const arm of arms) {
    let armCells: Type;
    let armDepth: number;
    if (arm === 'range') {
      armCells = 'integer';
      armDepth = 1;
    } else if (isSubtype(arm, 'number')) {
      armCells = arm;
      armDepth = 0;
    } else if (typeof arm !== 'string' && arm.kind === 'list') {
      if (arm.dimensions === null) return null;
      if (arm.dimensions !== undefined) {
        if (!isSubtype(arm.elements, 'number')) return null;
        armCells = arm.elements;
        armDepth = arm.dimensions.length;
      } else {
        const inner = listedRangeCells(arm.elements);
        if (inner === null) return null;
        armCells = inner.cells;
        armDepth = inner.depth + 1;
      }
    } else return null;
    if (depth !== undefined && depth !== armDepth) return null;
    depth = armDepth;
    const armArms =
      typeof armCells !== 'string' && armCells.kind === 'union'
        ? armCells.types
        : [armCells];
    for (const cell of armArms)
      if (!cells.some((c) => isSubtype(cell, c) && isSubtype(c, cell)))
        cells.push(cell);
  }
  if (depth === undefined) return null;
  return {
    cells: cells.length === 1 ? cells[0] : { kind: 'union', types: cells },
    depth,
  };
}

const transposedType: OperatorTypeHandlerOnTypes = (ops, context) => {
  const m = ops[0];
  if (m === undefined)
    return BoxedType.forResult('value', context.engine._typeResolver);
  return BoxedType.forResult(
    transposedShape(m.type, ops),
    context.engine._typeResolver
  );
};

function transposeAxes(
  ops: ReadonlyArray<Expression>,
  rank: number
): [number, number] | undefined {
  if (ops.length !== 3) return [rank - 1, rank];
  const axis1 = ops[1].re ?? NaN;
  const axis2 = ops[2].re ?? NaN;
  if (
    !Number.isInteger(axis1) ||
    axis1 < 1 ||
    axis1 > rank ||
    !Number.isInteger(axis2) ||
    axis2 < 1 ||
    axis2 > rank
  )
    return undefined;
  return [axis1, axis2];
}

/**
 * The heads, other than `Tuple`, whose OPERANDS are the coordinates of the
 * point they build. Any other application that types as a tuple — a sum of
 * points, a scaled point, a user-function call — holds its coordinates
 * inside its value, not in its operand list.
 */
// `Tuple` is absent because a `Tuple` operand arrives as the `tuple`
// STRUCTURE kind, which the caller reads before it consults this set. This is
// deliberately NOT the same set as `POINT_CONSTRUCTOR_HEADS`
// (`compilation/provable-kind.ts`), which answers a different question about
// emitted code and therefore lists `Tuple` as well.
const POINT_SPELLING_HEADS = new Set(['Pair', 'Triple', 'Single', 'PointList']);

/**
 * The components of a rank-1 `Dot` operand — a point (`Tuple`/`PointList`/…)
 * or a literal `List` vector — or `undefined` when there are none to read.
 *
 * A symbol declared `tuple<number, number>` or `vector<3>`, and a lazy
 * collection such as a `Range`, have a TYPE but no operands to read. So does an
 * application whose head is not a point constructor: the operands of
 * `P + (0, 0)` are two points and the operands of `2 · P` are a scalar and a
 * point, neither of which is a coordinate. Reading them as coordinates typed
 * `Dot(P + (0, 0), Q)` as `tuple<real, real>` and `Dot(2P, Q)` as a union
 * with a tuple, where both values are scalars; a consumer that trusted that
 * type then emitted two-component array code over a scalar. For those the
 * caller falls back to the tuple TYPE's elements (`tupleTypeComponents`).
 */
function rank1Components(
  d: OperandDescriptor
): ReadonlyArray<OperandDescriptor> | undefined {
  const structure = d.structureOf?.();
  if (structure === undefined) return undefined;
  let ops: ReadonlyArray<OperandDescriptor>;
  if (structure.kind === 'tuple' || structure.kind === 'list-literal')
    ops = structure.elements;
  else if (
    structure.kind === 'application' &&
    POINT_SPELLING_HEADS.has(structure.head)
  ) {
    const t = resolveTypeAlias(d.type);
    if (typeof t === 'string' || t.kind !== 'tuple') return undefined;
    ops = structure.children;
  } else return undefined;
  return ops.length > 0 ? ops : undefined;
}

/**
 * One descriptor per element of a tuple-TYPED operand, built from the type
 * alone — the components of an operand that has none to read
 * (`rank1Components`): a declared point symbol, a sum of points, a call.
 */
function tupleTypeComponents(
  d: OperandDescriptor
): ReadonlyArray<OperandDescriptor> | undefined {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'tuple' || t.elements.length === 0)
    return undefined;
  return t.elements.map((el) => describeType(el.type));
}

/**
 * The type of the inner product `Dot(a, b)`, or `undefined` when it cannot be
 * sharpened past the caller's `number`.
 *
 * The components are read from the operand's own structure when it has one
 * and from its tuple TYPE otherwise (`tupleTypeComponents`), so a DECLARED
 * point sharpens exactly as a written one does: `Dot(c, d)` for two
 * `tuple<real, real>` symbols is `real`, where it used to stay at the
 * operator's declared `number`.
 *
 * An inner product IS the sum of the component-wise products, so it is typed
 * by asking the arithmetic handlers for the type of that sum rather than by
 * restating their reasoning here. `Multiply`'s numeric ladder alone — the
 * integer/real/rational chain, the imaginary-parity closure (`i·i` is real),
 * the non-finite and NaN cases — is a hundred lines that a copy would drift
 * from the moment either side moved.
 *
 * Without this the operator claimed a flat `number` for every provably numeric
 * pair, which is strictly LOOSER than writing the same arithmetic out:
 * `1·3 + 2·4` is `integer` where `Dot((1, 2), (3, 4))` was `number`. The
 * cost is not cosmetic — `number` includes complex, so no `real`-declared slot
 * accepts it, and `Hypot(Dot(p, p), Dot(q, q))` reported `incompatible-type`
 * on an expression that is real by construction.
 *
 * Nothing is BUILT to get there. `derive` runs `Multiply`'s own type handler
 * over the two component DESCRIPTORS and the products are joined by
 * {@link innerProductSumType}, so a type read allocates no expression,
 * canonicalizes nothing and writes no engine state. Constructing
 * `Multiply(aᵢ, bᵢ)` and one `Add` over them — the earlier shape — canonicalized
 * n+1 applications on every read that a generation change had un-cached, ~44 µs
 * for a three-component `Dot` against ~0.05 µs for a cached one.
 *
 * Dropping the construction drops the FOLDS canonicalization performed, and
 * that changes two answers (user-ruled 2026-08-22, accepted): `Multiply(a, 1)`
 * used to reduce to `a`, so a sum over components declared `real` or `integer`
 * inherited those declared types verbatim. The ladder instead reports the tier
 * directly — the same reading `Multiply(a, b)` already gives for two `real`
 * symbols — so `Dot((a, b), (1, 2))` now types `real`, and its integer twin
 * types `integer`. The fold also carried a `rational` product tier the ladder
 * does not claim, so that row widens to `real`.
 */
function innerProductType(
  a: OperandDescriptor,
  b: OperandDescriptor,
  derive: TypeHandlerContext['derive']
): Type | undefined {
  const as = rank1Components(a) ?? tupleTypeComponents(a);
  const bs = rank1Components(b) ?? tupleTypeComponents(b);
  // Unequal lengths are `incompatible-dimensions`, reported by the evaluate
  // handler; there is no inner product here to type.
  if (as === undefined || bs === undefined || as.length !== bs.length)
    return undefined;
  // Every component is statically a number here: the only caller is `Dot`'s
  // type handler, which admits an operand only when it is a numeric tuple or
  // its type is a non-matrix `vector`, and `rank1Components` returns exactly
  // that operand's components. A non-numeric component (an undeclared symbol,
  // a boolean, a string, a nested tuple) therefore never reaches this
  // function — the handler answers `value` before it is called.
  const products: Type[] = [];
  for (let i = 0; i < as.length; i++) {
    const t = derive('Multiply', [as[i], bs[i]]);
    // A ladder that declines to sharpen leaves the whole sum at the operator's
    // declared `number`; there is no sound narrower join without it.
    if (t === undefined) return undefined;
    products.push(t);
  }
  return innerProductSumType(products);
}

/**
 * The operand `d` read without the number arms of its type, when its type
 * is a union of number arms and other arms (`number | vector<2>`); `d`
 * otherwise. `Dot` of a number is an `incompatible-type` error, a value no
 * type holds, so the number arms add nothing to the type of the product.
 * The structural view is dropped: it describes the whole operand.
 */
function withoutNumberArms(d: OperandDescriptor): OperandDescriptor {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'union') return d;
  const others = t.types.filter((arm) => !isSubtype(arm, 'number'));
  if (others.length === 0 || others.length === t.types.length) return d;
  // Only beside lists with dimensions (`number | vector<2>`): beside a
  // list with no dimensions (`list<number> | number`, declared) the product
  // of an empty list stays unevaluated, a value `number` does not hold.
  if (
    !others.every((arm) => {
      const r = resolveTypeAlias(arm);
      return (
        r === 'missing' ||
        (typeof r !== 'string' && r.kind === 'list' && !!r.dimensions)
      );
    })
  )
    return d;
  return {
    type:
      others.length === 1
        ? others[0]
        : reduceType({ kind: 'union', types: others }),
    facts: d.facts,
    structureOf: undefined,
  };
}

/**
 * Is this operand a PROVABLY numeric tuple — a point in ℝⁿ? The
 * descriptor-shape reading of `isNumericTuple` (`collection-utils.ts`),
 * which is a question about the operand's type alone. Strict on purpose: a
 * point-list-shaped tuple (a collection component, or `broadcastable`
 * elements that could refine to one) does not qualify, because claiming
 * `number` on retractable evidence is how `Multiply` once mistyped a point
 * list.
 */
function isNumericTupleOperand(d: OperandDescriptor): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'tuple') return false;
  return t.elements.every((el) => isSubtype(el.type, 'number'));
}

/**
 * `broadcastable<number>`: a number, or a list of numbers applied
 * element-wise. It is the type this file gives to a result that can be
 * either. Frozen and shared, so it is not built again on every read.
 */
const BROADCASTABLE_NUMBER_TYPE: Type = Object.freeze({
  kind: 'broadcastable',
  elements: 'number',
}) as Type;

/**
 * Whether a type is a number, or a list or an abstract indexed collection of
 * numbers (a tuple is refused). The gates of this file accept an operand
 * whose type does not say whether it is a list, so they use this test and not
 * `isSubtype(t, BROADCASTABLE_NUMBER_TYPE)`, which accepts only a list.
 */
function isNumberOrNumericCollection(t: Type): boolean {
  return isSubtypeOfBroadcastOrIndexed(t, 'number');
}

/**
 * Is this operand a tuple whose every component is a number or a list-nesting
 * of numbers — a point, or a point list written as a tuple of coordinate
 * lists?
 *
 * This is the looser companion of {@link isNumericTupleOperand}: it admits
 * `broadcastable<number>`, `list<number>` and `vector<n>` components besides
 * plain numbers. It still refuses a component the engine cannot prove numeric
 * — an undeclared symbol (`unknown`), a string, a nested tuple, a
 * `list<tuple<…>>` — because the inner product of such a tuple has no value
 * this operator computes, and its type must stay the wide `value`.
 */
function isBroadcastableTupleOperand(d: OperandDescriptor): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'tuple') return false;
  return t.elements.every((el) => isNumberOrNumericCollection(el.type));
}

/**
 * The components of a tuple operand admitted by
 * {@link isBroadcastableTupleOperand}: the structural components when the
 * operand carries them, and otherwise one synthetic descriptor per element of
 * the tuple TYPE.
 *
 * The type fallback is what lets a symbol declared
 * `tuple<broadcastable<number>, broadcastable<number>>` — a user function's
 * result, which has a type and no operands — be typed at all.
 */
function broadcastableTupleComponents(
  d: OperandDescriptor
): ReadonlyArray<OperandDescriptor> | undefined {
  return rank1Components(d) ?? tupleTypeComponents(d);
}

/**
 * The type of the inner product of two tuples whose components may each be a
 * number OR a collection of numbers, or `undefined` when the two operands do
 * not line up (different component counts, or components that cannot be read).
 *
 * The derivation is the same one {@link innerProductType} performs — ask
 * `Multiply` for each component product, then `Add` for their sum — but the
 * answer is CLAMPED to `broadcastable<number>`. The clamp states what the
 * inner product of such a tuple always is: a number when every component is a
 * number, and a list of numbers when some component is a list, which is
 * exactly the meaning of `broadcastable<number>`. Anything the arithmetic
 * handlers report that is wider than that — or their refusal to answer at all
 * — is therefore replaced by the clamp rather than passed through, so this
 * function never widens the operator's claim beyond what the broadcast
 * semantics guarantee.
 */
function broadcastableInnerProductType(
  a: OperandDescriptor,
  b: OperandDescriptor,
  derive: TypeHandlerContext['derive']
): Type | undefined {
  const as = broadcastableTupleComponents(a);
  const bs = broadcastableTupleComponents(b);
  // Unequal lengths are `incompatible-dimensions`, reported by the evaluate
  // handler; there is no inner product here to type.
  if (as === undefined || bs === undefined || as.length !== bs.length)
    return undefined;
  const products: Type[] = [];
  for (let i = 0; i < as.length; i++) {
    const t = derive('Multiply', [as[i], bs[i]]);
    if (t === undefined) return BROADCASTABLE_NUMBER_TYPE;
    products.push(t);
  }
  const sum = derive(
    'Add',
    products.map((t) => describeType(t))
  );
  if (sum === undefined || !isNumberOrNumericCollection(sum))
    return BROADCASTABLE_NUMBER_TYPE;
  return sum;
}

/**
 * The components of a POINT operand of `Dot` at EVALUATION time — the
 * components of a `Tuple`, `Pair`, `Triple` or `Single`. `undefined` for
 * everything else.
 *
 * A POINT and nothing else, so that the point-list route below reads exactly
 * the operand shapes the `type` handler answers `broadcastable<number>` for:
 * two TUPLES whose every component is a number or a collection of numbers
 * (`isBroadcastableTupleOperand`). A `List` operand admitted here would make
 * the evaluate route the wider of the two — `Dot((1, L), [2, 3])` would
 * answer a LIST under the wide static type `value` — and the type handler
 * cannot follow it, because a list of numbers has the same type whether it is
 * a vector or a row of a matrix: `Dot([[1, 2], [3, 4]], [[5, 6], [7, 8]])`
 * must keep answering the matrix product `[[19, 22], [43, 50]]`, not the sum
 * of the row-wise products.
 */
function pointComponents(
  op: Expression
): ReadonlyArray<Expression> | undefined {
  if (!isFunction(op) || !hasAccessibleComponents(op)) return undefined;
  return op.ops;
}

/**
 * The component pairs of a POINT-LIST inner product `Dot(a, b)` — the pairs
 * whose products the operator sums — or `undefined` when this is not that
 * product.
 *
 * It is that product when both operands are points, the counts agree, every
 * component is either a number literal or a collection of numbers, and at
 * least ONE component is such a collection. The last condition is what leaves
 * an all-number point on the unchanged `MatrixMultiply` route, where a vector
 * operand and a matrix operand stay as well.
 *
 * A component the engine cannot read as a number or as a collection of
 * numbers (a free symbol, a string, a nested list) makes the whole operator
 * stay symbolic, as it already did, rather than build a sum that cannot
 * reduce.
 */
function pointListInnerProductPairs(
  ops: ReadonlyArray<Expression>
): Array<[Expression, Expression]> | undefined {
  if (ops.length !== 2) return undefined;
  const as = pointComponents(ops[0]);
  const bs = pointComponents(ops[1]);
  if (as === undefined || bs === undefined || as.length !== bs.length)
    return undefined;
  let collectionCount = 0;
  for (const c of [...as, ...bs]) {
    if (isNumber(c)) continue;
    if (c.isCollection && isNumberOrNumericCollection(c.type.type)) {
      collectionCount += 1;
      continue;
    }
    return undefined;
  }
  if (collectionCount === 0) return undefined;
  return as.map((a, i): [Expression, Expression] => [a, bs[i]]);
}

/**
 * Is this operand a LIST of points, as opposed to a point whose own
 * coordinates are points?
 *
 * A TUPLE is excluded even when its element type is a tuple, because the rest
 * of the engine reads `((1, 2), (3, 4))` as ONE point with nested
 * coordinates: `Norm` flattens it into a single four-component vector and
 * `PointX` of it is the coordinate `(1, 2)`. Reading the same operand as two
 * points here would make `Dot` disagree with both.
 */
/**
 * A rank-free list of numbers, `list<integer>`: the type of a restricted
 * vector (`[1,2,3]{c}`, typed `missing | list<integer | missing>`) or of a
 * list holding a restricted cell (`[1{c}, 2]`) once the validation has
 * stripped the absence from it. Neither carries a length — a list type with
 * a length is the tensor guard (`isTensor`), whose kernels admit union-free
 * cells only — so neither matches `vector`, while both are vectors: their
 * cells are numbers, so the rank is one, and the inner product with another
 * vector is a number (`NaN` for an absent cell, or an `incompatible-dimensions`
 * error). Without this, `Dot([1,2,3]{0<t}, [1,1,1])` was typed
 * `missing | value` once the restricted list became rank-free.
 */
function isRankFreeNumericListOperand(d: OperandDescriptor): boolean {
  const t = resolveTypeAlias(d.type);
  if (typeof t === 'string' || t.kind !== 'list' || t.dimensions !== undefined)
    return false;
  return isSubtype(stripMissingFromType(t.elements), 'number');
}

function isPointListNotPointOperand(
  d: OperandDescriptor,
  engine: PureEngineView
): boolean {
  return !isTupleOperand(d, engine) && isPointListOperand(d, engine);
}

/**
 * One descriptor for the POINT held in each element of a list-of-points
 * operand — the element type of `list<tuple<…>>` — or `undefined` when that
 * element type cannot be read.
 *
 * The descriptor is synthetic (it stands for a type, not for an expression),
 * so the component readers fall back to the tuple TYPE's elements, which is
 * the only evidence a list element offers: the elements of a list are not
 * operands of the list expression.
 */
function pointListElementDescriptor(
  d: OperandDescriptor
): OperandDescriptor | undefined {
  // A `broadcastable<T>` is read by its `T` (`pointCollectionElementType`).
  const elt =
    d.facts.elementType ?? pointCollectionElementType(resolveType(d.type));
  if (elt === undefined) return undefined;
  // A cell that may be absent (`missing | tuple<…>`, the cell of a restricted
  // list of points or of a list holding a restricted point) contributes its
  // PRESENT point to the element product: an absent cell answers the
  // absence marker of the cell's product, which the lift's numeric
  // absorption types (`absorbOperandAbsence`, `broadcast-lift-type.ts`).
  return describeType(stripMissingFromType(elt));
}

/**
 * The points of a list-of-points operand, ready to be read component by
 * component, or `undefined` when the list is not a value this operator can
 * walk now.
 *
 * A valueless operand (a symbol declared `list<tuple<number, number>>` and
 * never assigned), an unbounded one, and one longer than
 * {@link MAX_POINT_LIST_DOT} all answer `undefined`, so the operator stays
 * symbolic instead of materializing a list it cannot bound. An element that
 * is not a point with accessible components answers `undefined` for the same
 * reason.
 *
 * Being finite with a known count is NOT proof that the walk can supply the
 * elements. A symbol declared `list<tuple<number, number>^2>` and never
 * assigned has count 2 and an iterator that yields nothing, and `Take(P, 2)`
 * of it inherits both — so a walk that yields no element is not evidence of
 * an EMPTY list, and `Dot(Take(P, 2), (1, 2))` answered `[]` where it must
 * stay symbolic. The enumerability facet is asked first, for the operands
 * that decide it, and the walk is counted against `count` afterwards, so a
 * SHORT walk stays symbolic too. (The same rule as `collectData`'s
 * `enumerationDeclinedAfterWalk`, `library/collections.ts`.)
 */
/**
 * A finite, enumerable indexed collection that holds no element. A text atom
 * is excluded: a string is an indexed collection of characters, but it stays
 * atomic under every lift (`isBroadcastableCollection`, `collection-utils.ts`),
 * so an empty string is not an empty list of points.
 */
function isEmptyIndexedList(x: Expression): boolean {
  return (
    !isTextAtom(x) &&
    x.isIndexedCollection === true &&
    x.isFiniteCollection === true &&
    x.isEnumerableCollection !== false &&
    x.count === 0
  );
}

function pointListPoints(x: Expression): ReadonlyArray<Expression> | undefined {
  if (x.isFiniteCollection !== true) return undefined;
  const count = x.count;
  if (count === undefined || count > MAX_POINT_LIST_DOT) return undefined;
  if (x.isEnumerableCollection === false) return undefined;
  const points: Expression[] = [];
  for (const pt of x.each()) {
    if (pointComponents(pt) === undefined) return undefined;
    points.push(pt);
  }
  if (points.length !== count) return undefined;
  return points;
}

/**
 * The inner product of a LIST OF POINTS against a point, or against another
 * list of points — one number per point — or `undefined` when this is not
 * that product.
 *
 * `Dot` broadcasts over a list of points (user ruling of 2026-09-22). This is
 * the `PointList` spelling of the product the tuple spelling already answers:
 * `PointList(1, L)` with `L` a list of numbers is a LIST of points, where
 * `(1, L)` is one point whose coordinates broadcast, and the two spellings
 * must agree. A point operand is lifted over the list, as a scalar is lifted
 * over a collection; two lists of points pair element by element, and a
 * length mismatch is `incompatible-dimensions` (the lifted-operator rule of
 * `docs/BROADCAST-MODEL.md`), as is a pair of points of different widths.
 *
 * Every component must be a number literal, the strictness
 * {@link pointListInnerProductPairs} uses: a point with a symbolic component
 * leaves the whole operator symbolic, exactly as `Dot((x, 2), (3, 4))`
 * already does, rather than build a list of sums that cannot reduce.
 */
function pointListDotProduct(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (ops.length !== 2) return undefined;
  // A TUPLE is a point, even when its coordinates are themselves points
  // ({@link isPointListNotPointOperand} says why), so only a non-tuple
  // collection of points is a list here.
  // An EMPTY list against a tuple point answers the empty list. The held
  // value of a symbol declared as a list of points and holding no points
  // types `list<never>`: the declaration stays on the symbol and is not
  // carried by the value this handler receives, so the point-list predicate
  // below has no point to read. A `Dot` of an empty list against a point has
  // no products to sum, so `[]` is its only answer, and it is the answer the
  // type handler promises for the declared symbol and the compiled route
  // delivers (decided 2026-09-22). Two empty lists are NOT decided here: they
  // may be two empty point lists (`[]`) or two empty vectors (the number 0),
  // and nothing in the values tells which, so that product stays symbolic.
  const isEmptyList = ops.map((op) => isEmptyIndexedList(op));
  if (isEmptyList[0] !== isEmptyList[1]) {
    const other = isEmptyList[0] ? ops[1] : ops[0];
    if (isTuple(other) && pointComponents(other) !== undefined)
      return ce.function('List', []);
    return undefined;
  }
  if (isEmptyList[0] && isEmptyList[1]) return undefined;

  const isList = ops.map((op) => !isTuple(op) && isPointListValue(op));
  if (!isList[0] && !isList[1]) return undefined;

  // Each side is read as either a list of points or a single point. A side
  // that is neither — a vector, a matrix, a symbolic point — leaves the
  // product to the routes below.
  const sides: Array<ReadonlyArray<Expression> | undefined> = [];
  for (let i = 0; i < 2; i++) {
    if (isList[i]) {
      const points = pointListPoints(ops[i]);
      if (points === undefined) return undefined;
      sides.push(points);
    } else {
      if (pointComponents(ops[i]) === undefined) return undefined;
      sides.push(undefined);
    }
  }

  const counts = sides.map((s) => s?.length);
  if (
    counts[0] !== undefined &&
    counts[1] !== undefined &&
    counts[0] !== counts[1]
  )
    return ce.error('incompatible-dimensions', `${counts[0]} vs ${counts[1]}`);
  const n = counts[0] ?? counts[1]!;

  const results: Expression[] = [];
  for (let i = 0; i < n; i++) {
    const as = pointComponents(sides[0]?.[i] ?? ops[0]);
    const bs = pointComponents(sides[1]?.[i] ?? ops[1]);
    if (as === undefined || bs === undefined) return undefined;
    if (as.length !== bs.length)
      return ce.error(
        'incompatible-dimensions',
        `${as.length} vs ${bs.length}`
      );
    // An absent coordinate (`Missing`) makes this point's product
    // `Missing`, as it makes the product of two points `Missing` (see the
    // `Dot` evaluate handler).
    if ([...as, ...bs].some((c) => isAbsentSymbol(c))) {
      results.push(ce.Missing);
      continue;
    }
    if (![...as, ...bs].every((c) => isNumber(c))) return undefined;
    results.push(
      ce
        .function(
          'Add',
          as.map((a, k) => ce.function('Multiply', [a, bs[k]]))
        )
        .evaluate({ numericApproximation })
    );
  }
  return ce.function('List', results);
}

/**
 * The inner product when an operand is a list of points that holds
 * restricted or absent points, or `undefined` when no operand is.
 *
 * A restricted point or a restricted list of points whose condition is not
 * decided moves its condition out of the application before this handler
 * runs (the `threadsConditionals` flag of `Dot`): `Dot((1, 2) {0 < t},
 * (1, 1))` is `3 {0 < t}`, and a restricted list of points, which evaluates to
 * the list of its restricted points `[(1, 2) {0 < t}, (3, 4) {0 < t}]`, is
 * read back as one restricted list. What reaches this function is a list
 * whose cells do NOT all have the same condition: the value of an
 * element-wise restriction (`If([0 < t, t < 0], L)`), or a list where only
 * some points are restricted or absent. `MatrixMultiply` answers an
 * `incompatible-type` error for it, because its cells are not all points.
 *
 * Such a list is taken point by point, one product per point, as a list of
 * points is (see `pointListDotProduct`). A restricted point is applied `Dot`
 * again, and the lift moves its condition to its product. An ABSENT point
 * (`Missing`, such as the point of an element-wise restriction whose
 * condition is false) answers `Missing` at its position: an operator over
 * `Missing` gives `Missing` (`docs/ERROR-MODEL.md`, "`Missing` is a result
 * only — user decision of 2026-11-02"), and the result cell is typed with a
 * `missing` arm (`withAbsentPointCellResults()`, `boxed-function.ts`).
 *
 * Only a list whose every element is a point, a restricted point or an absent
 * value is taken point by point. A restricted VECTOR whose cells have
 * different conditions, such as `If([0 < t, t < 0], [1, 2])`, is a list of
 * restricted cells too, but those cells are numbers, not points, and their inner
 * product is not a list.
 */
function pointCellsDotProduct(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined
): Expression | undefined {
  if (ops.length !== 2) return undefined;
  const cells = ops.map((op): ReadonlyArray<Expression> | undefined => {
    if (!isFunction(op, 'List') || op.nops > MAX_POINT_LIST_DOT)
      return undefined;
    if (!op.ops.some((x) => !isTuple(x))) return undefined;
    return op.ops.every(isPointCell) ? op.ops : undefined;
  });
  if (cells[0] === undefined && cells[1] === undefined) return undefined;

  // The side that is not such a list must be one point, or a list of points
  // (paired element by element). Anything else is left to the other routes.
  const sides: Array<ReadonlyArray<Expression> | undefined> = [];
  for (let i = 0; i < 2; i++) {
    if (cells[i] !== undefined) sides.push(cells[i]);
    else if (isTuple(ops[i])) sides.push(undefined);
    else if (isPointListValue(ops[i])) {
      const points = pointListPoints(ops[i]);
      if (points === undefined) return undefined;
      sides.push(points);
    } else return undefined;
  }
  const counts = sides.map((s) => s?.length);
  if (
    counts[0] !== undefined &&
    counts[1] !== undefined &&
    counts[0] !== counts[1]
  )
    return ce.error('incompatible-dimensions', `${counts[0]} vs ${counts[1]}`);
  const n = counts[0] ?? counts[1]!;

  const results: Expression[] = [];
  for (let i = 0; i < n; i++) {
    const a = sides[0]?.[i] ?? ops[0];
    const b = sides[1]?.[i] ?? ops[1];
    if (isAbsentSymbol(a) || isAbsentSymbol(b)) {
      results.push(ce.Missing);
      continue;
    }
    const product = ce
      .function('Dot', [a, b])
      .evaluate({ numericApproximation });
    // An error of one product (two points of different widths) is the error
    // of the whole application, as it is for a list of points whose
    // condition is decided (`pointListDotProduct`), not one error per point.
    if (isFunction(product, 'Error')) return product;
    results.push(product);
  }
  return ce.function('List', results);
}

/**
 * True when `x` can be a cell of a list of points once its condition is
 * decided: a point (a tuple), an absent point (`Missing`), a
 * restricted point `If(c, P)`, or a piecewise value `Which(c₁, P₁, …)`
 * whose every branch is a point.
 */
function isPointCell(x: Expression): boolean {
  if (isAbsentSymbol(x) || isTuple(x)) return true;
  const restriction = restrictionParts(x);
  if (restriction !== undefined) return isTuple(restriction.value);
  if (isFunction(x, 'Which'))
    return x.nops >= 2 && x.ops.every((v, i) => i % 2 === 0 || isTuple(v));
  return false;
}

/**
 * True when an operand of `ops` is a `List` that holds a restricted cell
 * (`If(c, x)`). The `threadsConditionals` flag has already moved out a
 * condition shared by EVERY cell of such a list, so what is left is a list
 * whose cells have different conditions (an element-wise restriction), or
 * where only some cells are restricted. A product that reads the list whole
 * (the inner product of two vectors, the cross product) has no value for it
 * until the conditions are decided, and stays unevaluated.
 */
/** Whether `op` is a literal list one of whose cells is the absent datum
 * (`Missing`), such as `[1, Missing]`. */
function hasAbsentCell(op: Expression): boolean {
  return isFunction(op, 'List') && op.ops.some((x) => isAbsentSymbol(x));
}

/**
 * The first `Nothing` cell of a written list or tuple `op`, at any depth of
 * nested lists and tuples, or `undefined`. Each cell of an operand of a
 * product is a factor, and `Nothing` is not a number, so the product is the
 * `incompatible-type` error that `Add(1, Nothing)` gives
 * (`docs/ERROR-MODEL.md`, "One static error, one dynamic non-value per
 * domain", item 3). The type of `[1, Nothing]` is `list<integer>` without
 * dimensions, so the signature admits it and the tensor kernels decline it.
 * A `Nothing` in the place of a row of a matrix or of a point of a list of
 * points is found too, and gives the same error with the expected type
 * `number`, the type of the cells it stands for: `Dot([[1, 2], Nothing],
 * [1, 2])`.
 */
function nothingCell(op: Expression): Expression | undefined {
  if (!isFunction(op, 'List') && !isFunction(op, 'Tuple')) return undefined;
  // A list backed by a store of numbers holds no `Nothing`; reading its
  // `ops` would box every element.
  if (op._numericStore !== undefined) return undefined;
  for (const x of op.ops) {
    if (isSymbol(x, 'Nothing')) return x;
    const cell = nothingCell(x);
    if (cell !== undefined) return cell;
  }
  return undefined;
}

function hasRestrictedCell(ops: ReadonlyArray<Expression>): boolean {
  return ops.some(
    (op) => isFunction(op, 'List') && op.ops.some((x) => isRestriction(x))
  );
}

/**
 * The type of the sum of the component-wise products, from the product types
 * alone.
 *
 * This is the numeric tail of `addTypeOnTypes` (`library/arithmetic.ts`)
 * applied to types:the products are scalars by construction — every component was
 * checked to be a number, and `Multiply`'s ladder maps numbers to numbers — so
 * none of that function's tuple, tensor, collection or broadcast branches can
 * apply, and what remains is the widening join plus two refinements it makes:
 *
 * - a single provably non-finite term among otherwise real terms is provably
 *   ±∞ (`∞·3 + 2·4`), while two of them can cancel to NaN and a non-real
 *   companion can produce `~oo`, both of which only the top type admits;
 * - `imaginary` is not closed under addition — the imaginary parts can cancel
 *   to 0, which is real — so each imaginary member of the join reports
 *   `complex` (`imaginary | nan` is `complex | nan`).
 *
 * A one-term sum is the term itself, as in `addTypeOnTypes`'s single-argument
 * shortcut: there is nothing to cancel, so an `imaginary` product stays
 * `imaginary` and a non-finite one keeps its own tier.
 */
function innerProductSumType(types: ReadonlyArray<Type>): Type {
  if (types.length === 1) return types[0];
  const nonFinite = types.filter((t) => isSubtype(t, SIGNED_INFINITY_TYPE));
  if (nonFinite.length > 0) {
    // Exactly one signed infinity among terms that are otherwise FINITE
    // reals sums to that infinity. Only the OTHER terms are tested against
    // the bare (finite) name `real`: the infinite term is not a finite
    // real, so requiring every term to be one would make this refinement
    // unreachable.
    const finiteTerms = types.filter(
      (t) => !isSubtype(t, SIGNED_INFINITY_TYPE)
    );
    if (
      nonFinite.length === 1 &&
      finiteTerms.every((t) => isSubtype(t, 'real'))
    )
      return SIGNED_INFINITY_TYPE;
    return 'number';
  }
  return closeImaginaryUnderArithmetic(widen(...types) as Type);
}

/**
 * `canEnumerate` for an eager matrix operator that consumes TWO tensor
 * operands (`MatrixMultiply`, `HadamardProduct`, `Cross`): provable declines
 * only, the two-operand form of {@link canEnumerateFiniteSource}. Their
 * evaluate handlers require both operands to be materialized tensor values
 * (`isTensorValue` + `packTensor`), so an operand that definitively cannot be
 * walked — or is infinite — decides `false`. Success additionally depends on
 * kernel admissibility and shape agreement (and, for a vector·vector product,
 * on the result being a number rather than a collection at all), none of it
 * cheaply decidable, so this never answers `true`; the `undefined` tier
 * resolves by evaluating, exactly as before adoption.
 */
function canEnumerateTensorOperands(expr: Expression): boolean | undefined {
  if (!isFunction(expr)) return undefined;
  for (const op of expr.ops) {
    if (op.isEnumerableCollection === false) return false;
    if (op.isFiniteCollection === false) return false;
  }
  return undefined;
}

/**
 * The type of a power `A^k` of a square matrix `A`, for the `MatrixPower`
 * type handler. `exponent` tells what is known about `k`:
 *
 * - `'non-negative-integer'`: the result cells are sums of products of the
 *   entries (the identity matrix when `k = 0`), so the cell type is the
 *   `'ring'` type of `matrixResultCellType()`: an integer matrix has an
 *   integer power, and a rational or real matrix has real entries.
 * - `'integer'`: `k` can be negative, and a negative power is an inverse,
 *   whose cells are also quotients of entries. The cell type is the
 *   `'field'` type of `matrixResultCellType()`: an integer or rational
 *   matrix gives `real` entries, and a real or complex matrix gives
 *   `number`. The type `rational` is not claimed, because a cell typed
 *   `integer` can be a float with an integer value (`2.0`): the inverse of
 *   `[[2.0, 1], [1, 3]]` has float entries.
 * - `'any'`: `k` is not known to be an integer (a half-integer power is a
 *   matrix square root). No element tier is claimed, only `number`.
 *
 * The result has the shape of the operand, and the shape is square: when
 * only one extent is known, the other extent of a power that has a value
 * is the same. The cell tier of the operand is the narrowest of
 * `MATRIX_CELL_TIERS` that holds the entries. An element type that is in no
 * tier (it admits an infinity or NaN, which can give `∞ − ∞`) gives
 * `number`.
 *
 * This DECLINES (returns `undefined`, so the declared result applies) when
 * the operand is not a matrix of known rank 2, or when its two extents are
 * known and not equal. A non-square matrix has no power: the evaluate
 * handlers answer `expected-square-matrix`. The empty bottom type `never`
 * also declines: it is a subtype of every type, so a tier test would let it
 * claim `integer`.
 */
function squareMatrixPowerType(
  m: OperandDescriptor | undefined,
  exponent: 'non-negative-integer' | 'integer' | 'any',
  context: TypeHandlerContext
): BoxedType | undefined {
  if (m === undefined || isSubtype(m.type, 'never')) return undefined;
  if (!isSubtype(m.type, 'matrix')) return undefined;
  const dims = staticCollectionDims(m.type);
  if (dims === null || dims.length !== 2) return undefined;
  const [rows, columns] = dims;
  if (rows >= 0 && columns >= 0 && rows !== columns) return undefined;
  const size = rows >= 0 ? rows : columns;
  // The cell type reads through a nested spelling (`list<list<integer^2>^2>`)
  // to the entries, as it reads through the flat one (`matrix<integer^(2x2)>`).
  const cell = broadcastCellType(m.type);
  if (isSubtype(cell, 'never')) return undefined;
  const tier = MATRIX_CELL_TIERS.find((t) => isSubtype(cell, t));
  const elements: Type =
    tier === undefined || exponent === 'any'
      ? 'number'
      : matrixResultCellType(
          tier,
          exponent === 'non-negative-integer' ? 'ring' : 'field'
        );
  return BoxedType.forResult(
    { kind: 'list', elements, dimensions: [size, size] },
    context.engine._typeResolver
  );
}

/**
 * The number types that the result-type handlers of the matrix operators
 * read from the cells of an operand, from the narrowest outwards. A cell
 * type in none of them (`number`, which admits NaN and the infinities, a
 * symbolic or a non-numeric cell) makes these handlers decline.
 */
const MATRIX_CELL_TIERS = ['integer', 'rational', 'real', 'complex'] as const;
type MatrixCellTier = (typeof MATRIX_CELL_TIERS)[number];

/**
 * The dimensions and the cell tier of an operand of a matrix operator, read
 * from its type, or `undefined` when the type does not give both.
 *
 * The dimensions come from `staticCollectionDims()`: an array with one
 * extent for each axis, `-1` for an extent that is not known. A plain
 * `list<E>` whose elements cannot be lists is a vector of unknown length,
 * `[-1]`. A tensor of unknown rank, a ragged list, a union of shapes and a
 * type that is not a list give `undefined`.
 *
 * The empty type `never` gives `undefined`, for the operand and for its
 * cells: it is a subtype of every type, so a tier test would let it claim
 * `integer`.
 */
function matrixOperandShape(
  d: OperandDescriptor | undefined
): { dims: number[]; tier: MatrixCellTier } | undefined {
  if (d === undefined || isSubtype(d.type, 'never')) return undefined;
  const dims = staticCollectionDims(d.type);
  if (dims === null || dims.length === 0) return undefined;
  const cell = broadcastCellType(d.type);
  if (isSubtype(cell, 'never')) return undefined;
  const tier = MATRIX_CELL_TIERS.find((t) => isSubtype(cell, t));
  if (tier === undefined) return undefined;
  return { dims, tier };
}

/** The type of a list of lists of numbers: a matrix, or a ragged list. */
const LIST_OF_NUMBER_LISTS: Type = {
  kind: 'list',
  elements: { kind: 'list', elements: 'number' },
};

/**
 * The dimensions of an operand of a matrix product, and its cell tier when
 * the cells are in one, or `undefined` when the operand is not provably a
 * vector or a matrix of numbers.
 *
 * This reads the operand as `matrixOperandShape()` does, and also admits two
 * operands that `matrixOperandShape()` refuses: cells of type `number`,
 * which are in no tier (`tier` is then `undefined`), and a
 * `list<list<number>>`, whose rows can have different lengths, so that
 * `staticCollectionDims()` gives it no rank. Such an operand is read as a
 * matrix of unknown extents: the product of a ragged list is an
 * `incompatible-type` error, and the type of the product is the type of
 * every value that the product has.
 *
 * The operand must be a list of numbers or a list of lists of numbers. A
 * list of points (`list<tuple<integer, integer>>`) also has a rank and
 * number cells, but `Dot` broadcasts over it, and its product with a vector
 * or a matrix is not computed.
 */
function matrixProductOperand(
  t: Type
): { dims: number[]; tier?: MatrixCellTier } | undefined {
  if (isSubtype(t, 'never')) return undefined;
  if (!isSubtype(t, 'vector') && !isSubtype(t, LIST_OF_NUMBER_LISTS))
    return undefined;
  const dims =
    staticCollectionDims(t) ??
    (isSubtype(t, LIST_OF_NUMBER_LISTS) ? [-1, -1] : null);
  if (dims === null || dims.length === 0) return undefined;
  const cell = broadcastCellType(t);
  if (isSubtype(cell, 'never') || !isSubtype(cell, 'number')) return undefined;
  return { dims, tier: MATRIX_CELL_TIERS.find((t) => isSubtype(cell, t)) };
}

/**
 * The type of the matrix product of two operands, from their static shapes,
 * or `undefined` when an operand is not provably a vector or a matrix of
 * numbers (`matrixProductOperand()`), or the inner extents are known and not
 * equal.
 *
 * An m×n matrix times an n×p matrix is m×p, times a vector of n cells is a
 * vector of m cells, and a vector of m cells times an m×n matrix is a vector
 * of n cells (`matrixProductDims()`). The cells are sums of products of
 * cells (`matrixResultCellType()`, `'ring'`), or `number` when the cells of
 * an operand are in no tier. Two vectors of the same extent give a scalar of
 * that cell type.
 */
function matrixProductType(
  a: OperandDescriptor | undefined,
  b: OperandDescriptor | undefined
): Type | undefined {
  if (a === undefined || b === undefined) return undefined;
  const A = matrixProductOperand(a.type);
  const B = matrixProductOperand(b.type);
  if (A === undefined || B === undefined) return undefined;
  const cell =
    A.tier === undefined || B.tier === undefined
      ? 'number'
      : matrixResultCellType(widerCellTier(A.tier, B.tier), 'ring');
  if (A.dims.length === 1 && B.dims.length === 1)
    return commonExtent(A.dims[0], B.dims[0]) === undefined ? undefined : cell;
  const dims = matrixProductDims(A.dims, B.dims);
  return dims === undefined ? undefined : tensorType(cell, dims);
}

/**
 * The type of a product of operands of unknown rank: the values that
 * `Dot`, `MatrixMultiply` and `LinearSolve` give for numeric operands. It is
 * the declared result of `MatrixMultiply`.
 */
const DOT_OF_UNKNOWN_RANK_TYPE: Type = parseType('matrix | vector | number');

/** The type of a parameter of `Dot`. */
const DOT_OPERAND_TYPE: Type = parseType(
  'matrix | vector | tuple | list<tuple>'
);

/**
 * Is `t` the type of an operand of `Dot` whose rank is not known: a type
 * that can hold a vector or a matrix of numbers, and that is not a number
 * and not a vector or a matrix that `matrixProductOperand()` reads?
 *
 * - The validation narrows an untyped symbol to the type of the parameter
 *   that it fills, so the handler sees an untyped `S` of `Dot(S, n)` with
 *   the parameter type of `Dot`, or with a wider type.
 * - Otherwise each arm must be a number, `unknown`, `any`, or a list of such
 *   values at any depth (`mayHoldNumericCells()`): an untyped parameter,
 *   one declared `list`, the product of operands of unknown rank
 *   (`list<list<number>> | list<number> | number` once a `let` widens it),
 *   `broadcastable<number>`, or `list<list<any> | number>` (the difference
 *   of a matrix and a matrix of products of untyped values).
 *
 * The product of such an operand is checked when the program runs. `value`
 * is not of unknown rank: the parameters of `Dot` refuse it.
 */
function isUnknownRankType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (isSubtype(DOT_OPERAND_TYPE, r)) return true;
  if (r !== 'unknown' && r !== 'any' && isSubtype(r, 'number')) return false;
  return mayHoldNumericCells(r) && matrixProductOperand(r) === undefined;
}

/**
 * Can a value of type `t` be a number, or a list of any depth whose cells
 * are numbers? `unknown` and `any` can. Each arm of a union must. A tensor
 * of unknown rank (`dimensions` `null`) is not read.
 *
 * The walk stops with `false` below `MAX_NUMERIC_CELLS_DEPTH` levels: a
 * recursive alias (`type alias tree = integer | list<tree>`) is unfolded
 * again at each level, and would not end otherwise.
 */
function mayHoldNumericCells(t: Type, depth = 0): boolean {
  if (depth > MAX_NUMERIC_CELLS_DEPTH) return false;
  const r = resolveTypeAlias(t);
  if (r === 'unknown' || r === 'any' || r === 'list') return true;
  if (isSubtype(r, 'never')) return false;
  if (isSubtype(r, 'number')) return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'union')
    return r.types.every((u) => mayHoldNumericCells(u, depth + 1));
  if (r.kind === 'broadcastable')
    return mayHoldNumericCells(r.elements, depth + 1);
  return (
    r.kind === 'list' &&
    r.dimensions !== null &&
    mayHoldNumericCells(r.elements, depth + 1)
  );
}

/** The depth at which `mayHoldNumericCells()` stops. */
const MAX_NUMERIC_CELLS_DEPTH = 16;

/**
 * Is `d` an operand that a tier of the type handler of `Dot` reads as
 * numeric: a vector or a matrix of numbers, a numeric tuple, or a rank-free
 * list of numbers? A tuple of numbers and lists of numbers (`(1, [3, 4])`)
 * and a list of points are not: their product with a vector or a matrix
 * stays an unevaluated `Dot`, so they keep the wide `value` (tier 6).
 */
function isNumericDotOperand(d: OperandDescriptor): boolean {
  return (
    matrixProductOperand(d.type) !== undefined ||
    isNumericTupleOperand(d) ||
    isRankFreeNumericListOperand(d)
  );
}

/**
 * Is the operand a matrix literal whose cells are all exact rational number
 * literals (`[[1, 2], [3, 1/2]]`)? A float cell (`2.0`), a radical, a
 * symbol, or an operand that is not a literal (a symbol that holds a
 * matrix) gives `false`.
 *
 * The decompositions compute such a matrix in exact arithmetic, so their
 * type handlers can state exact cell types for it.
 */
function isExactRationalMatrixLiteral(
  d: OperandDescriptor | undefined
): boolean {
  let s = d?.structureOf?.();
  // The LaTeX parser wraps a `pmatrix` literal in `Matrix`, whose first
  // operand is the list of rows
  if (s?.kind === 'application' && s.head === 'Matrix')
    s = s.children[0]?.structureOf?.();
  if (s?.kind !== 'list-literal' || s.elements.length === 0) return false;
  return s.elements.every((row) => {
    const r = row.structureOf?.();
    if (r?.kind !== 'list-literal' || r.elements.length === 0) return false;
    return r.elements.every((cell) => {
      const c = cell.structureOf?.();
      return c?.kind === 'number' && c.rational !== undefined;
    });
  });
}

/** The wider of two cell tiers. */
function widerCellTier(a: MatrixCellTier, b: MatrixCellTier): MatrixCellTier {
  return MATRIX_CELL_TIERS.indexOf(a) >= MATRIX_CELL_TIERS.indexOf(b) ? a : b;
}

/**
 * The cell type of the result of a matrix operator, for operand cells of the
 * tier `tier`, by the way the operator computes its result cells:
 *
 * - `'copy'`: the result cells are operand cells, or the integer `0`. The
 *   tier is kept.
 * - `'ring'`: the result cells are sums, differences and products of
 *   operand cells. A cell typed `integer` is an exact integer or a float
 *   with an integer value (`2.0` and `1.5e308` are typed `integer`), and
 *   the sums and products of such values have integer values, so `integer`
 *   is kept. A `rational` result is not claimed: the product of the float
 *   `2.0` and the exact `1/3` is the float `0.666…`, typed `real`. The
 *   operators compute with exact numbers and big decimals, so a real result
 *   does not overflow to an infinity. A complex float is a pair of machine
 *   numbers: a product can overflow and give `ComplexInfinity` or `NaN`, so
 *   a complex operand gives `number`.
 * - `'field'`: the result cells are also quotients of operand cells. An
 *   integer or rational operand gives `real`. A real operand gives
 *   `number`: a real cell can be a subnormal float, and its reciprocal
 *   overflows to `+∞` (`PseudoInverse([[1.5e-320]])` is `[[+∞]]`), which
 *   `real` does not admit. An integer or rational cell is never subnormal:
 *   it is `0`, or at least `1` in magnitude, or an exact rational. A complex
 *   operand gives `number`.
 * - `'numeric'`: the result cells are computed by a kernel in machine
 *   precision (`rref`, the LU, QR and Cholesky kernels, the eigenvalue and
 *   singular value kernels) or by a closed form that can be irrational or
 *   complex (the eigenvalues of an integer matrix). An overflow, a rounding
 *   error at the edge of the domain of `acos`, or a zero pivot can give an
 *   infinity or `NaN`, so the cells are `number`.
 */
function matrixResultCellType(
  tier: MatrixCellTier,
  kind: 'copy' | 'ring' | 'field' | 'numeric'
): Type {
  if (kind === 'copy') return tier;
  if (kind === 'numeric' || tier === 'complex') return 'number';
  if (kind === 'ring' && tier === 'integer') return 'integer';
  if (kind === 'field' && tier === 'real') return 'number';
  return 'real';
}

/**
 * The extent of a square matrix with the dimensions `dims`: the known extent
 * of the two, or `-1` when neither is known. `undefined` when `dims` is not
 * of rank 2 or its two extents are known and not equal: the operators that
 * require a square matrix answer `expected-square-matrix` for it.
 */
function squareMatrixExtent(dims: ReadonlyArray<number>): number | undefined {
  if (dims.length !== 2) return undefined;
  const [rows, columns] = dims;
  if (rows >= 0 && columns >= 0 && rows !== columns) return undefined;
  return rows >= 0 ? rows : columns;
}

/**
 * The common value of two extents, `-1` when neither is known, or
 * `undefined` when both are known and not equal.
 */
function commonExtent(a: number, b: number): number | undefined {
  if (a >= 0 && b >= 0 && a !== b) return undefined;
  return a >= 0 ? a : b;
}

/** A tensor type with cells `cell` and the dimensions `dims`. */
function tensorType(cell: Type, dims: number[]): Type {
  return { kind: 'list', elements: cell, dimensions: dims };
}

/**
 * The type of a matrix operator with one matrix operand whose result has a
 * shape derived from the operand's: `shape` maps the operand dimensions to
 * the result dimensions, or to `undefined` to decline. `kind` is the way the
 * result cells are computed (`matrixResultCellType()`). The handler declines
 * when the operand is not a matrix of known rank 2 with cells of a number
 * tier.
 */
function matrixMapType(
  m: OperandDescriptor | undefined,
  kind: 'copy' | 'ring' | 'field' | 'numeric',
  shape: (dims: number[]) => number[] | undefined,
  context: TypeHandlerContext
): BoxedType | undefined {
  const operand = matrixOperandShape(m);
  if (operand === undefined || operand.dims.length !== 2) return undefined;
  const dims = shape(operand.dims);
  if (dims === undefined) return undefined;
  return BoxedType.forResult(
    tensorType(matrixResultCellType(operand.tier, kind), dims),
    context.engine._typeResolver
  );
}

/**
 * The dimensions of the matrix product of operands with the dimensions `a`
 * and `b` (each of rank 1 or 2), as the `MatrixMultiply` evaluate handler
 * computes it, or `undefined`: for two vectors (the result is a scalar,
 * which the caller types separately), and for inner
 * extents that are known and not equal (the handler answers
 * `incompatible-dimensions`).
 */
function matrixProductDims(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>
): number[] | undefined {
  if (a.length === 2 && b.length === 2) {
    if (commonExtent(a[1], b[0]) === undefined) return undefined;
    return [a[0], b[1]];
  }
  if (a.length === 2 && b.length === 1) {
    if (commonExtent(a[1], b[0]) === undefined) return undefined;
    return [a[0]];
  }
  if (a.length === 1 && b.length === 2) {
    if (commonExtent(a[0], b[0]) === undefined) return undefined;
    return [b[1]];
  }
  return undefined;
}

/**
 * The positive integer value of a number literal operand of a constant
 * matrix constructor (`IdentityMatrix`, `ZeroMatrix`, `OnesMatrix`), or
 * `undefined` when the operand is not such a literal. A symbolic operand, or
 * a literal that is not a positive integer, gives `undefined`: the evaluate
 * handlers answer `expected-positive-integer` for such a literal, and leave
 * the constructor unevaluated for a symbolic operand.
 */
function positiveIntegerLiteral(
  d: OperandDescriptor | undefined
): number | undefined {
  if (d === undefined) return undefined;
  const v = operandLiteralValue(d);
  return v !== undefined && Number.isSafeInteger(v) && v >= 1 ? v : undefined;
}

/**
 * The type of a constant matrix constructor with `rows` and `columns`
 * (literal operands, see `positiveIntegerLiteral()`): an integer matrix of
 * that shape. It declines for an extent that is not a literal, and for a
 * matrix with more than `MAX_SIZE_EAGER_TENSOR` entries: that matrix is a
 * lazy `Tabulate`, typed `list<list<integer>>`, which is not a `matrix`.
 */
function constantMatrixType(
  rows: number | undefined,
  columns: number | undefined,
  context: TypeHandlerContext
): BoxedType | undefined {
  if (rows === undefined || columns === undefined) return undefined;
  if (rows * columns > MAX_SIZE_EAGER_TENSOR) return undefined;
  return BoxedType.forResult(
    tensorType('integer', [rows, columns]),
    context.engine._typeResolver
  );
}

/**
 * The shape of `Fill(value, d1, d2, …)` (and of `Zeros` and `Ones`) for the
 * extents `values`, read in order:
 *
 * - `'symbolic'` when an extent before the first empty axis is not a number
 *   literal (`undefined`): the expression stays unevaluated.
 * - `'lazy'` when an extent before the first empty axis is not a safe
 *   integer, or when the eager tensor would hold more than
 *   `MAX_SIZE_EAGER_TENSOR` elements or empty lists.
 * - Otherwise the extents of the eager tensor. An extent of 0 or less is an
 *   empty axis, and the axes after it are not reached: `Fill(7, 2, 0, 3)` is
 *   `[[], []]`, with the shape `[2, 0]`. So a large extent after an empty
 *   axis makes nothing (`Zeros(0, 10^9)` is `[]`), and a large extent before
 *   it makes a lazy tensor (`Zeros(10^9, 0)` holds 10^9 empty lists).
 */
function constantTensorShape(
  values: ReadonlyArray<number | undefined>
): number[] | 'symbolic' | 'lazy' {
  // Every extent up to the first empty axis is read before the result is
  // chosen, so that a symbolic extent after a large one still gives
  // 'symbolic': `Zeros(10001, n)` stays unevaluated, as `Zeros(2, n)` does.
  const dims: number[] = [];
  let size = 1;
  let lazy = false;
  for (const v of values) {
    if (v === undefined) return 'symbolic';
    if (!Number.isSafeInteger(v)) {
      // A large extent of either sign: a negative one is an empty axis.
      if (v < 0) {
        dims.push(0);
        break;
      }
      lazy = true;
      continue;
    }
    const d = Math.max(0, v);
    dims.push(d);
    if (d === 0) break;
    size *= d;
    if (size > MAX_SIZE_EAGER_TENSOR) lazy = true;
  }
  return lazy ? 'lazy' : dims;
}

/**
 * The type of `Fill(value, d1, d2, …)`, and of `Zeros` and `Ones`, with
 * `cell` the type of the value and `extents` the operands `d1, d2, …`.
 *
 * When the tensor is eager (`constantTensorShape()`), the type is the type
 * of a `List` literal of that shape with cells of type `cell`
 * (`cellListType()`), with the extents up to the first empty axis:
 * `Fill(7, 2, 0, 3)` is `matrix<integer^(2x0)>`, the type of its value
 * `[[], []]`. Cells that cannot carry dimensions (a list, as in
 * `Fill([1, 2], 3)`, or a union such as `integer | boolean`) give plain
 * lists nested once per axis, as for a literal. Otherwise the type is a
 * `list` nested once per extent, with no dimensions: the shape of a tensor
 * with a symbolic extent (`Fill(0, n)`) or of a lazy tensor is not stated.
 */
function constantTensorType(
  cell: Type,
  extents: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext
): BoxedType | undefined {
  const shape = constantTensorShape(extents.map(operandLiteralValue));
  if (Array.isArray(shape)) {
    return BoxedType.forResult(
      cellListType(cell, shape, kindTypeNames(context.engine)),
      context.engine._typeResolver
    );
  }
  let type: Type = cell;
  for (let k = 0; k < extents.length; k++)
    type = { kind: 'list', elements: type };
  return BoxedType.forResult(type, context.engine._typeResolver);
}

/**
 * The value of `Fill(value, d1, d2, …)`, and of `Zeros` and `Ones`: a tensor
 * with one axis per extent, each cell `value`. The shape, and the choice
 * between an eager and a lazy tensor, are those of `constantTensorShape()`.
 *
 * An extent of 0 or less gives an empty axis, as `Repeat(x, 0)` does:
 * `Fill(7, 0)` is `[]` and `Fill(7, 2, 0)` is `[[], []]`. A symbolic extent
 * (`Fill(7, 2, n)` with `n` valueless) gives `undefined`, so the expression
 * stays unevaluated.
 *
 * A lazy tensor is a nested `Repeat`, `Repeat(Repeat(value, d2), d1)`, so
 * that no cell is made before it is read. A `Repeat` holds its value as an
 * operand, so a free symbol of the value is not captured by a parameter (as
 * it would be by the parameter of a `Tabulate` function). An extent that is
 * not a safe integer is passed to `Repeat` as it is, and `Repeat` reads it
 * exactly.
 */
function constantTensor(
  ce: ComputeEngine,
  extents: ReadonlyArray<Expression>,
  value: Expression
): Expression | undefined {
  const shape = constantTensorShape(
    extents.map((op) => (isNumber(op) ? op.re : undefined))
  );
  if (shape === 'symbolic') return undefined;
  if (shape === 'lazy') {
    let lazy = value;
    for (let k = extents.length - 1; k >= 0; k--)
      lazy = ce.function('Repeat', [lazy, extents[k]]);
    return lazy;
  }

  // Build the innermost lists first, then group them axis by axis. One list
  // of each level is shared by every position of the level above, so the
  // eager tensor holds one array per axis.
  let level: Expression[] = Array.from(
    { length: shape[shape.length - 1] },
    () => value
  );
  for (let k = shape.length - 2; k >= 0; k--) {
    const row = ce.function('List', level);
    level = Array.from({ length: shape[k] }, () => row);
  }
  return ce.function('List', level);
}

/** The documentation of the options operand of `MatrixRank`, `Kernel` and
 * `RowReduce`. */
const MODULUS_OPTIONS_DOC = {
  description:
    'Optional: a dictionary `{modulus: p}` with a prime `p`, to compute over the integers modulo `p` (the field GF(p)) instead of the rationals; an unknown key is an error. Under `N()`, a call with an operand that has an effect, such as an assignment, stays unevaluated when an entry or the prime is not exact after the approximation.',
  sample: '{modulus: 2}',
  keys: {
    modulus: {
      type: 'integer',
      description:
        'A prime `p`. The entries must be exact integers or rationals whose denominator is not a multiple of `p`.',
      sample: '2',
    },
  },
};

export const LINEAR_ALGEBRA_LIBRARY: SymbolDefinitions[] = [
  {
    Matrix: {
      examples: ['Matrix([[1, 2], [3, 4]])'],
      description: [
        'Return the matrix whose rows are the elements of a list of lists.',
        'The delimiters and the column format change only how the matrix is displayed in LaTeX.',
      ],
      complexity: 9000,
      lazy: true,
      signature: '(matrix, delimiters: string?, format: string?) -> matrix',
      parameters: [
        { description: 'The rows of the matrix.', sample: '[[1, 2], [3, 4]]' },
        {
          description:
            'The opening and closing delimiters, `"()"` by default; `"[]"` and `"{}"` are the other common choices.',
          sample: '"[]"',
        },
        {
          description:
            'The alignment of each column: `<` left, `=` center, `>` right, with `|` or `:` for a vertical rule between columns.',
          sample: '"=="',
        },
      ],
      // The constructor is transparent: the matrix it wraps keeps its own
      // type. The arity guard is what the declared signature cannot supply
      // on the raw box route, where a `Matrix` with no operand at all
      // reaches the handler.
      type: ([matrix], context) =>
        BoxedType.forResult(matrix?.type, context.engine._typeResolver),
      canonical: canonicalMatrix,
      evaluate: (ops, options) => ops[0].evaluate(options),
      // Only the matrix is evaluated, not the delimiters.
      evaluateAsync: (ops, options) =>
        ops[0].evaluateAsync(awaitedOperandOptions(options)),
    },
    // Vector is a specialized collection to represent a column vector.
    // ["Vector", a, b, c] is a shorthand for ["List", ["List", a], ["List", b], ["List", c]]
    Vector: {
      examples: ['Vector(1, 2, 3)'],
      description:
        'Return the column vector of the arguments: an n×1 matrix with one argument in each row.',
      complexity: 9000,
      lazy: true,
      // Element parameters are `any`, not `number`: the constructor rewrites
      // to `Matrix`, whose payload is handler-owned and content-lenient (the
      // whole tensor family accepts symbolic or non-numeric entries), so a
      // `number` contract here was enforced on no route (ruled 2026-08-24:
      // align the declaration with the family rather than validate).
      signature: '(any+) -> vector',
      parameters: [{ description: 'An element of the vector.', sample: '1' }],
      // The declared `(any+)` admits non-numeric entries, and claiming a
      // numeric `vector<N>` for those would be an unsound type on the
      // structural tier, where the `Matrix` rewrite has not happened yet —
      // so non-numeric content falls back to the honest `list`.
      type: (elements, { engine }) =>
        BoxedType.forResult(
          elements.every((op) => isSubtype(op.type, 'number'))
            ? parseType(`vector<${elements.length}>`, engine._typeResolver)
            : 'list',
          engine._typeResolver
        ),
      canonical: (ops, { engine: ce }) => {
        return ce._fn('Matrix', [
          ce.function(
            'List',
            ops.map((op) => ce.function('List', [op]))
          ),
        ]);
      },
    },
  },

  {
    // Corresponds to monadic Shape `⍴` in APL
    Shape: {
      examples: ['Shape([[1, 2, 3], [4, 5, 6]])'],
      description:
        'Return the shape tuple of an expression. A ragged list has the axes that its items have in common: `Shape([[1, 2], [3]])` is `(2)`.',
      complexity: 8200,
      signature: '(value) -> tuple',
      parameters: [
        {
          description:
            'The tensor, list or string to measure; a scalar has the empty shape `()`.',
          sample: '[[1, 2, 3], [4, 5, 6]]',
        },
      ],
      // An operand whose type has a known rank `r` (a vector, a matrix, a
      // `list<U^dims>`, or a plain list whose elements cannot be lists) has
      // a shape of `r` integers. The extents are typed `integer`, not their
      // values: the shape of a matrix with an unknown extent has `-1` at
      // that axis. Another operand (a scalar, a tensor of unknown rank, a
      // ragged list) declines, and the declared `tuple` applies.
      type: ([xs], context) => {
        if (xs === undefined || isSubtype(xs.type, 'never')) return undefined;
        const dims = staticCollectionDims(xs.type);
        if (dims === null || dims.length === 0) return undefined;
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: dims.map(() => ({ type: 'integer' as const })),
          },
          context.engine._typeResolver
        );
      },
      // The evaluate handler declines (stays unevaluated) only for a
      // collection that `shapeOfOperand()` cannot give a shape: a collection
      // that is not indexed, an infinite collection, one with an unknown
      // count, a collection-typed operand with no value, or an operand whose
      // type has an axis of unknown extent (a valueless `m: matrix<integer>`).
      // A scalar number, a tuple, an operand whose type has the dimensions,
      // and an eager `List` whose structure gives a shape (`eagerListShape`)
      // always give a shape tuple. Other operands
      // are decided when they are evaluated. See `canEnumerate`
      // (types-definitions.ts).
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const xs = expr.op1;
        if (xs === undefined) return undefined;
        if (xs.shape.some((n) => n < 0)) return false;
        if (
          xs.shape.length > 0 ||
          isSubtype(xs.type.type, 'number') ||
          isTupleShapedType(xs.type.type)
        )
          return true;
        // An eager `List` whose type has no dimensions has the shape that
        // its structure gives, unless a cell may be a list (CE-1390). The
        // walk is linear in the size of the literal, not O(1): it stops at
        // the first ragged level, and the literal is already in memory.
        if (isFunction(xs, 'List'))
          return eagerListShape(xs) !== undefined ? true : undefined;
        if (xs.isCollection === true && xs.isIndexedCollection === false)
          return false;
        if (xs.isFiniteCollection === false) return false;
        return undefined;
      },
      evaluate: ([xs], { engine: ce }) => {
        const shape = shapeOfOperand(ce, xs);
        // An axis of unknown extent is `-1` in `shape` (a valueless
        // `m: matrix<integer>`). The shape tuple `(-1, -1)` is not a shape,
        // so `Shape(m)` stays unevaluated. `Rank(m)` is still known.
        // (CE-117.3)
        if (shape === undefined || shape.some((n) => n < 0)) return undefined;
        return ce.tuple(...shape);
      },
    },

    Rank: {
      examples: ['Rank([[1, 2, 3], [4, 5, 6]])'],
      description:
        'The length of the shape of the expression. Note this is not the matrix rank (the number of linearly independent rows or columns in the matrix)',
      complexity: 8200,
      // The result is always a small non-negative machine integer — the
      // number of dimensions of the operand's shape — no matter what the
      // operand is, so the declared result claims it. It must be spelled out
      // here: with a bare `number` result, signature inference passed the
      // OPERAND's type through instead (`Rank(i)` claimed `imaginary` while
      // evaluating to 0).
      signature: '(value) -> integer',
      parameters: [
        {
          description:
            'The tensor, list or string whose number of axes is counted; a scalar has rank 0.',
          sample: '[[1, 2, 3], [4, 5, 6]]',
        },
      ],
      // The rank (number of dimensions) of a scalar is 0.
      sgn: (): Sign => 'non-negative',
      // The rank is the length of the shape. When `shapeOfOperand()` gives
      // no shape (a set, an infinite collection, a collection-typed symbol
      // with no value), `Rank` stays unevaluated.
      evaluate: ([xs], { engine: ce }) => {
        const shape = shapeOfOperand(ce, xs);
        return shape === undefined ? undefined : ce.number(shape.length);
      },
    },

    // Corresponds to ArrayReshape in Mathematica
    // and dyadic Shape `⍴` in APL
    Reshape: {
      examples: ['Reshape([1, 2, 3, 4, 5, 6], (2, 3))'],
      description: [
        'Return the elements of a tensor or collection, in row-major order, arranged in a target shape.',
        'Too few elements are repeated from the start, extra elements are dropped, and a scalar fills the whole shape.',
      ],
      complexity: 8200,
      signature: '(value, tuple) -> value',
      parameters: [
        {
          description:
            'The tensor, collection or scalar whose elements are arranged; a string stays unevaluated.',
          sample: '[1, 2, 3, 4, 5, 6]',
        },
        {
          description: 'The extent of each axis of the result.',
          sample: '(2, 3)',
        },
      ],
      type: ([value, shape], context) => {
        const dims = targetShapeDimensions(shape);
        if (isSubtype(value.type, 'number')) {
          // Scalar input. A number literal gives its tier (`integer` for
          // `3`), not its value-carrying type: the result holds copies of
          // the value, and a composite type states the tier of its cells.
          const s = value.structureOf?.();
          return BoxedType.forResult(
            reshapeResultType(dims, s?.kind === 'number' ? s.tier : value.type),
            context.engine._typeResolver
          );
        }
        // When the operand is not a numeric list the evaluate handler
        // DECLINES (the call stays unevaluated), so the honest static type
        // is the declared result `value`, not `nothing` — `nothing` claimed
        // an absent value for an expression the runtime keeps intact.
        if (!isSubtype(value.type, LIST_SHAPE_TYPE))
          return BoxedType.forResult('value', context.engine._typeResolver);
        // The cells of the operand are read through its element type, one
        // list level at a time, down to the first non-list type: the
        // elements of a plain `list<E>` are `E`, the elements of a matrix
        // are its rows (`collectionElementType`), and a `list<vector<integer>>`
        // reaches `integer` two levels down. Reading `elements` directly
        // would take a row type for a cell type.
        const cell = reshapeCellType(value.type);
        if (!isSubtype(cell, 'number'))
          return BoxedType.forResult('value', context.engine._typeResolver);
        return BoxedType.forResult(
          reshapeResultType(dims, cell),
          context.engine._typeResolver
        );
      },
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        let op1 = ops[0];
        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const listed = listedLazyMatrix(ce, op1);
        if (listed === undefined) return undefined;
        op1 = listed;
        // Each extent must be a non-negative integer literal after
        // evaluation. Otherwise the call stays unevaluated: a symbol with no
        // value (`m` declared `integer`) has a `re` of NaN, which built an
        // empty list, and a literal such as `2.5` or `-1` built a ragged or
        // empty list.
        const targetShape: number[] = [];
        if (isFunction(ops[1])) {
          for (const op of ops[1].ops) {
            if (!isNumber(op) || op.im !== 0) return undefined;
            const extent = op.re;
            if (!Number.isInteger(extent) || extent < 0) return undefined;
            targetShape.push(extent);
          }
        }

        // Handle empty shape tuple - return scalar
        if (targetShape.length === 0) {
          if (op1.isNumber) return op1;
          if (isTensorValue(op1)) {
            // Structural consumer: any shape-regular list reshapes.
            const op1Tensor = packStructural(ce, op1);
            if (!op1Tensor) return undefined;
            // Return first element as scalar
            const flatData = op1Tensor.flatten();
            return flatData.length > 0
              ? tensorCellExpression(ce, flatData[0], op1Tensor.holdsFloat)
              : ce.Zero;
          }
          return undefined;
        }

        // Handle scalar - replicate to fill target shape
        if (op1.isNumber) {
          return reshapeWithCycling(ce, [op1], targetShape);
        }

        // A STRING stays inert. It is an indexed collection of its characters,
        // so the conversion below would accept it and `Reshape("abcdef",
        // (2,3))` would answer `[["a","b","c"],["d","e","f"]]` — a nested list
        // of characters for a value the user handed in as text, and one the
        // `type` handler above does not predict either. Reshaping text is not
        // a defined operation (`docs/STRING_ROADMAP.md`, "String preservation
        // rule"): rebuild explicitly from `Characters(s)` if that is what is
        // wanted.
        if (isString(op1)) return undefined;

        // If a finite indexable collection, convert to a list
        // -> shaped `List` tensor value
        if (!isTensorValue(op1) && isFiniteIndexedCollection(op1))
          op1 = ce.function('List', [...op1.each()]);

        if (isTensorValue(op1)) {
          // Structural consumer: any shape-regular list reshapes.
          const op1Tensor = packStructural(ce, op1);
          if (!op1Tensor) return undefined;
          // If shapes match, return as-is
          if (targetShape.join('x') === op1.shape.join('x')) return op1;

          // Flatten tensor data and reshape with cycling
          // Use tensor.flatten() to get all scalar elements
          const flatData = op1Tensor.flatten();
          const flatElements = flatData.map((x) =>
            tensorCellExpression(ce, x, op1Tensor.holdsFloat)
          );
          return reshapeWithCycling(ce, flatElements, targetShape);
        }

        return undefined;
      },
    },

    // Corresponds to Ravel `,` in APL
    // Also Enlist `∊``⍋` in APL
    Flatten: {
      examples: ['Flatten([[1, 2], [3, 4]])'],
      description: 'Flatten a tensor or collection into a list.',
      complexity: 8200,
      // The depth is a non-negative integer or `+oo` (Wolfram's
      // `Flatten[list, Infinity]`), which flattens completely.
      signature: '(value, depth: integer | +oo?) -> list',
      parameters: [
        {
          description:
            'The tensor or collection to flatten; a scalar gives a list of one element.',
          sample: '[[1, 2], [3, 4]]',
        },
        {
          description:
            'The number of levels to flatten, a non-negative integer or `oo`; by default, all levels.',
          sample: '1',
        },
      ],
      // When the type of the operand settles which elements are lists, the
      // result is a list of the leaf type: `Flatten(xs)` with `xs` a
      // `list<list<integer>>` is a `list<integer>`, and `Flatten(xs, 1)` with
      // `xs` a `list<list<list<integer>>>` is a `list<list<integer>>`
      // (`flattenResultElementType()`). The depth must then be absent or an
      // integer literal. An absent element of the operand, at any depth, is
      // an element of the result (`Flatten([[1, Missing], [2]])` is
      // `[1, Missing, 2]`), and the leaf type keeps its `missing` arm.
      //
      // Otherwise the declared result, the bare `list`, applies. It also
      // admits absent elements, but its element type is open and can be
      // refined from a later assignment. So when the operand can hold an
      // absent element (a `missing` arm, or `any`, which admits the absence
      // markers: `typeCouldHoldMissing`), the result is `list<any>`, a fixed
      // type that states the absent element.
      type: ([xs, depthOperand], context) => {
        if (xs === undefined) return undefined;
        const depth =
          depthOperand === undefined
            ? Infinity
            : operandLiteralValue(depthOperand);
        const elements =
          depth === Infinity ||
          (depth !== undefined && Number.isInteger(depth) && depth >= 0)
            ? flattenResultElementType(xs.type, depth)
            : undefined;
        if (elements !== undefined && elements !== 'never')
          return BoxedType.forResult(
            { kind: 'list', elements },
            context.engine._typeResolver
          );
        return typeCouldHoldMissing(xs.type)
          ? BoxedType.forResult('list<any>', context.engine._typeResolver)
          : undefined;
      },
      // Provable declines only. The evaluate handler succeeds on three shapes:
      // a scalar (wrapped in a one-element list), a tensor value, and a finite
      // indexed collection — the last two imply a walkable operand, so an
      // operand that definitively cannot be walked (or is infinite) decides
      // `false`. The SCALAR path must be carved out first: `Flatten(5)`
      // succeeds although `5` is not an enumerable collection. Success also
      // depends on shape regularity and the depth operand, neither cheaply
      // decidable, so this never answers `true`.
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const xs = expr.op1;
        if (xs === undefined) return undefined;
        if (xs.isNumber === true) return undefined; // scalar: evaluates fine
        if (xs.isEnumerableCollection === false) return false;
        if (xs.isFiniteCollection === false) return false;
        return undefined;
      },
      evaluate: (ops, { engine: ce }) => {
        const op1 = ops[0];

        // With an explicit depth, flatten only that many nesting levels
        // (Wolfram `Flatten[list, n]`). This path is guarded behind the
        // presence of the second argument, so the no-depth behavior below is
        // unchanged.
        if (ops.length >= 2) {
          const depth = ops[1].isSame(ce.PositiveInfinity)
            ? Infinity
            : toInteger(ops[1]);
          if (depth === null || depth < 0) return undefined;
          if (op1.isNumber) return ce.expr(['List', op1]);
          // A string operand is a LEAF, like a scalar: it is an indexed
          // collection of characters, but flattening never shreds a string
          // (`docs/STRING_ROADMAP.md`, design constraint 6).
          if (isString(op1)) return ce.expr(['List', op1]);
          if (!isFiniteIndexedCollection(op1) && !isTensorValue(op1))
            return undefined;
          const items = flattenToDepth(op1, depth);
          if (items === undefined) return undefined;
          return ce.function('List', items);
        }

        // Handle scalar - return single-element list
        if (op1.isNumber) return ce.expr(['List', op1]);

        // A string is a leaf here too — see the depth form above.
        if (isString(op1)) return ce.expr(['List', op1]);

        if (isTensorValue(op1)) {
          // Structural consumer: any shape-regular list flattens.
          const op1Tensor = packStructural(ce, op1);
          if (!op1Tensor) return undefined;
          return ce.expr([
            'List',
            ...op1Tensor
              .flatten()
              .map((x) => tensorCellExpression(ce, x, op1Tensor.holdsFloat)),
          ]);
        }

        // No depth means "flatten completely" (Wolfram semantics). Route the
        // non-tensor case through the same machinery as the depth form with
        // depth ∞: `[...op1.each()]` would remove only the outermost level and
        // is a no-op on a ragged/non-uniform nested list (e.g.
        // `Flatten([[1, x], [2]])`). Uniform tensors keep the `tensor.flatten()`
        // fast path above.
        if (isFiniteIndexedCollection(op1)) {
          const items = flattenToDepth(op1, Infinity);
          if (items === undefined) return undefined;
          return ce.function('List', items);
        }

        return undefined;
      },
    },

    // Similar to Zip, but has a single argument, a matrix
    // Ex: Transpose([[a, b, c], [1, 2, 3]]) = [[a, 1], [b, 2], [c, 3]]
    // For rank > 2: Default swaps last two axes, or specify explicit axes
    Transpose: {
      examples: ['Transpose([[1, 2, 3], [4, 5, 6]])'],
      description: 'Transpose a matrix or swap two tensor axes.',
      complexity: 8200,
      signature: '(value, axis1: integer?, axis2: integer?) -> value',
      parameters: [
        {
          description:
            'The matrix or tensor to transpose; a scalar, a vector or a string is returned as it is.',
          sample: '[[1, 2, 3], [4, 5, 6]]',
        },
        {
          description:
            'The first of the two axes to swap, counted from 1; the axes apply only when both are given, and by default they are the last two.',
          sample: '1',
        },
        {
          description: 'The second of the two axes to swap, counted from 1.',
          sample: '2',
        },
      ],
      type: transposedType,
      evaluate: (ops, { engine: ce }) => {
        let op1 = ops[0];

        // Transpose of scalar is the scalar itself
        if (op1.isNumber) return op1;

        // A string is a RANK-1 sequence of characters, and transposing a
        // rank-1 value is the identity — the same answer the vector branch
        // below gives. Answering here rather than there keeps the string a
        // STRING: the conversion just below would turn it into a `List` of its
        // characters, and `Transpose("abc")` would return `["a","b","c"]`,
        // silently changing the kind of a value it did not change at all
        // (`docs/STRING_ROADMAP.md`, "String preservation rule").
        if (isString(op1)) return op1;

        if (!isTensorValue(op1) && isFiniteIndexedCollection(op1))
          op1 = ce.function('List', [...op1.each()]);

        // A `Range` row is a row of its integers (`listedLazyRows`).
        const listed = listedLazyRows(ce, op1);
        if (listed === undefined) return undefined;
        op1 = listed;

        {
          // Structure-only operation: accepts any STRUCTURALLY regular list
          // (packStructural), including cells that block the type-level shape
          // claim (e.g. a function-application cell) — §D2 shape-regularity
          // applies to any cell type; only kernels require packTensor.
          const op1Tensor = packStructural(ce, op1);
          if (!op1Tensor) return undefined;
          const rank = op1Tensor.shape.length;

          // For rank 1 (vectors), transpose is identity
          if (rank === 1) return op1;

          const axes = transposeAxes(ops, rank);
          if (!axes) return undefined;
          const [axis1, axis2] = axes;
          if (axis1 === axis2) return op1;

          return op1Tensor.transpose(axis1, axis2)?.expression;
        }
        return undefined;
      },
    },

    // Conjugate transpose (Hermitian adjoint): transpose + complex conjugate
    // For rank > 2: Default swaps last two axes, or specify explicit axes
    ConjugateTranspose: {
      examples: ['ConjugateTranspose([[1, 2 + i], [3 - i, 4]])'],
      description:
        'Conjugate transpose (Hermitian adjoint) of a matrix or tensor.',
      complexity: 8200,
      signature: '(value, axis1: integer?, axis2: integer?) -> value',
      parameters: [
        {
          description:
            'The matrix or tensor; a vector gives the conjugate of each element, and a number its conjugate.',
          sample: '[[1, 2 + i], [3 - i, 4]]',
        },
        {
          description:
            'The first of the two axes to swap, counted from 1; the axes apply only when both are given, and by default they are the last two.',
          sample: '1',
        },
        {
          description: 'The second of the two axes to swap, counted from 1.',
          sample: '2',
        },
      ],
      type: transposedType,
      evaluate: (ops, { engine: ce }) => {
        let op1 = ops[0];

        // Conjugate transpose of scalar is its conjugate
        if (op1.isNumber) return ce.expr(['Conjugate', op1]).evaluate();

        // A matrix that is a finite lazy collection (a comprehension of
        // rows) is listed, as for `Transpose`. A vector stays lazy.
        if (
          !isVectorOfNumbers(op1) &&
          !isString(op1) &&
          !isTensorValue(op1) &&
          isFiniteIndexedCollection(op1)
        )
          op1 = ce.function('List', [...op1.each()]);

        // A `Range` row is a row of its integers (`listedLazyRows`).
        const listed = listedLazyRows(ce, op1);
        if (listed === undefined) return undefined;
        op1 = listed;

        // The conjugate transpose of a vector is its element-wise conjugate,
        // whatever form the vector arrives in. A collection of more than
        // `MAX_SIZE_EAGER_COLLECTION` elements arrives as a lazy `Map`, not a
        // `List` literal, which `packStructural` below refuses; `Conjugate`
        // broadcasts over any collection. Only a collection whose ELEMENTS
        // are numbers takes this route: a matrix arriving lazily must still
        // be transposed.
        if (isVectorOfNumbers(op1))
          return ce.expr(['Conjugate', op1]).evaluate();

        {
          // Structure-only operation — see `Transpose` (packStructural).
          const op1Tensor = packStructural(ce, op1);
          if (!op1Tensor) return undefined;
          const rank = op1Tensor.shape.length;

          // For rank 1 (vectors), conjugate transpose is just element-wise conjugate
          if (rank === 1) {
            const elements = [...op1.each()].map((el) =>
              ce.expr(['Conjugate', el]).evaluate()
            );
            return ce.expr(['List', ...elements]);
          }

          const axes = transposeAxes(ops, rank);
          if (!axes) return undefined;
          const [axis1, axis2] = axes;

          return op1Tensor.conjugateTranspose(axis1, axis2)?.expression;
        }

        return undefined;
      },
    },

    Determinant: withRangeRowsListed({
      examples: ['Determinant([[1, 2], [3, 4]])'],
      description: 'Determinant of a square matrix.',
      complexity: 8200,
      signature: '(matrix) -> number',
      parameters: [
        {
          description:
            'The square matrix; a matrix that is not square gives an error.',
          sample: '[[1, 2], [3, 4]]',
        },
      ],
      // The carrier already excludes `nan` (a scalar is not a matrix), so
      // this only spells out the derived default. Infinite and NaN CELLS are
      // ordinary matrix entries and are computed by IEEE inside the handler:
      // `det [[1, ∞], [3, 4]]` is `1·4 − ∞·3 = −∞`, `det [[∞, 1], [1, ∞]]`
      // is `+∞`, and a NaN entry makes the determinant NaN. Ruling recorded
      // in the linear-algebra scalars record of
      // `docs/plans/2026-08-30-error-model-implementation.md`.
      nanBehavior: 'reject',
      // A determinant is a polynomial in the entries — sums of products — so
      // its type is the `'ring'` cell type of `matrixResultCellType()` for
      // the narrowest tier of `MATRIX_CELL_TIERS` that holds the entries: an
      // integer matrix has an integer determinant, and a rational or real
      // matrix a real one. The type `rational` is not claimed, because a cell
      // typed `integer` can be a float with an integer value: the determinant
      // of `[[2.0, 1/3], [1, 3]]` is a float. A complex matrix gives `number`
      // (a product of complex floats can overflow). Anything else
      // DECLINES so the declared `number` applies: an entry type admitting an
      // infinity or NaN can give `∞ − ∞`, and a symbolic entry gives an
      // expression whose type this cannot read. The empty bottom type is
      // excluded first — `never` matches every type, so a claim keyed on a
      // subtype test alone would let a `never`-typed operand claim `integer`.
      type: ([m], context) => {
        if (m === undefined || isSubtype(m.type, 'never')) return undefined;
        const t = m.type;
        if (typeof t === 'string' || t.kind !== 'list') return undefined;
        // The bottom type has to be excluded on the ELEMENTS too, and not
        // only on the operand as a whole: `matrix<never>` is an ordinary
        // (inhabited) list type whose cells are the empty type. `never` is a
        // subtype of every type, so the tier loop below would let such a
        // matrix claim the narrowest tier, `integer`. Only `never` is a
        // subtype of `never`, which is what makes this test exact.
        if (isSubtype(t.elements, 'never')) return undefined;
        // A matrix whose two extents are known and unequal has no
        // determinant at all — the handler answers `expected-square-matrix`
        // — so claim no numeric tier for it. A negative extent is the
        // "unknown" marker the `matrix` type uses (`[-1, -1]`).
        const dims = t.dimensions;
        if (
          dims?.length === 2 &&
          dims[0] >= 0 &&
          dims[1] >= 0 &&
          dims[0] !== dims[1]
        )
          return undefined;
        const tier = MATRIX_CELL_TIERS.find((c) => isSubtype(t.elements, c));
        if (tier === undefined) return undefined;
        return BoxedType.forResult(
          matrixResultCellType(tier, 'ring'),
          context.engine._typeResolver
        );
      },
      evaluate: (
        ops,
        { engine: ce, numericApproximation, precision, expression }
      ) => {
        // An absent cell of a matrix of numbers is `NaN` (`absentCellsAsNaN`):
        // the determinant of `[[2, Missing], [3, 4]]` is `NaN`, and its trace,
        // which reads the diagonal only, is 6.
        const op1 = absentCellsAsNaN(ce, ops[0]);

        // Determinant of scalar (1x1 matrix) is the scalar itself
        if (op1.isNumber) return op1;

        if (isTensorValue(op1)) {
          const op1Tensor = packTensor(ce, op1);
          if (!op1Tensor) return undefined;
          const shape = op1.shape;
          // Vector: not a square matrix
          if (shape.length === 1)
            return ce.error('expected-square-matrix', op1.toString());
          // Tensor (rank > 2): not a square matrix
          if (shape.length > 2)
            return ce.error('expected-square-matrix', op1.toString());
          // Non-square matrix
          if (shape.length === 2 && shape[0] !== shape[1])
            return ce.error('expected-square-matrix', op1.toString());

          // Under `N()`, the determinant of `MatrixPower(A, k)` with rounded
          // cells is `det(A)ᵏ` (`matrixPowerDeterminant()`). It runs only
          // when the power has a value, so that it never gives a value where
          // the power has none (a singular `A` and a negative `k`).
          if (numericApproximation && hasInexactLiteral(op1)) {
            const power = matrixPowerDeterminant(
              ce,
              exactOperandSource(expression, 1, 0),
              precision ?? ce.precision
            );
            if (power !== undefined) return power;
          }

          // Symbolic Vandermonde matrices: return the closed-form difference
          // product ∏_{i<j}(nodeⱼ − nodeᵢ) directly. The general symbolic
          // determinant is an expanded sum (cofactor expansion, up to 6×6) or,
          // for a larger matrix, an unfactored quotient from fraction-free
          // elimination. Factor and simplify cannot recover the product from
          // either form. Gated to symbolic matrices so numeric determinants
          // keep their existing fast path.
          if (op1Tensor.dtype === 'expression') {
            const vdm = vandermondeDifferenceProduct(op1, shape[0], ce);
            if (vdm !== undefined) return vdm;
          }

          // A matrix of exact real numbers with a square root. Under `N()`
          // the operand has been rounded, so its exact cells are those of the
          // exact value of the operand when that is cheap to get (a literal
          // matrix, `Matrix(…)`, `Transpose(…)`, a symbol) and has no side
          // effect.
          let exactMatrix: Expression | undefined = op1;
          const source = numericApproximation
            ? exactOperandSource(expression, 1, 0)
            : undefined;
          if (numericApproximation) {
            exactMatrix =
              source !== undefined &&
              (isSymbol(source) ||
                (isFunction(source) &&
                  ['List', 'Matrix', 'Transpose'].includes(source.operator)))
                ? exactOperandUnderN(expression, 1, 0)
                : undefined;
          }
          const n = shape[0];
          const radicals = radicalCells(ce, exactMatrix, n);
          const digits =
            (numericApproximation ? precision : undefined) ?? ce.precision;
          // Under `N()`, the elimination of the rounded cells of a matrix of
          // fractions gives a small number for a determinant of 0
          // (`[[1/3, 2/7], [2/3, 4/7]]` gave −6.19·10⁻²²) and wrong last
          // digits for an ill-conditioned matrix (the 4×4 Hilbert matrix).
          // The exact determinant of the cells is rounded instead.
          if (numericApproximation && radicals === undefined) {
            const rationals = rationalCells(ce, exactMatrix, n);
            if (rationals !== undefined) {
              const [num, den] = rationalDeterminant(rationals, n);
              return num === 0n ? ce.Zero : ce.number([num, den]).N();
            }
          }
          // A determinant of 0 by the structure of the matrix. The exact
          // elimination does not always collect its terms to 0: for an 8×8
          // matrix of roots with a row that is √2 times another one, it gave a
          // sum of 1710 terms after about 3 s.
          if (radicals !== undefined && hasZeroDeterminant(radicals.cells, n))
            return ce.Zero;
          // When a term of the determinant is a product of two roots with no
          // exact value, the elimination of `determinant()` rounds it at the
          // working precision, the terms can cancel every digit, and the
          // exact sums of the cofactor expansion grow: the 8×8 matrix of
          // `√1009 … √1072` took about 25 s, for a determinant of about
          // −5.37·10⁻¹¹⁹ that it gave as −4.3·10⁻¹².  With few radicands the
          // exact elimination stays small, and can still give an exact value
          // (`[[√1009, √2, 0], [0, √1009, 0], [0, 0, √1013]]` is `1009√1013`):
          // it runs first, and the float term test below catches a rounding.
          if (
            radicals !== undefined &&
            radicals.radicands > MAX_EXACT_FIRST_RADICANDS &&
            hasInexactRootProduct(radicals.cells, n)
          )
            return radicalDeterminantValue(ce, radicals.cells, n, digits);

          // Under `N()`, the elimination of the rounded cells loses the digits
          // that the terms cancel, also when each product of roots is exact.
          // A value that the error bound cannot show (a determinant of 0, or
          // one on a tie of the last digit) is that of the exact elimination
          // when it is exact and fast: with at most two radicands.
          if (numericApproximation && radicals !== undefined) {
            const value = radicalDeterminantValue(
              ce,
              radicals.cells,
              n,
              digits
            );
            if (value !== undefined || radicals.many) return value;
            const exactTensor = packTensor(ce, exactMatrix!);
            const exactDet = exactTensor?.determinant();
            if (exactDet === undefined) return undefined;
            if (exactTensor!.field.isZero(exactDet)) return ce.Zero;
            const exact = exactTensor!.field.expression(exactDet);
            return hasInexactLiteral(exact) ? undefined : exact.N();
          }

          const det = op1Tensor.determinant();
          // `determinant()` returns a raw field value (e.g. a JS number for a
          // numeric matrix); box it so the operator yields a usable expression.
          if (det === undefined) return undefined;
          const result = foldInexactTerms(op1Tensor.field.expression(det));
          // A product of three or more roots can have no exact value too
          // (`√101·√103·√107`): the exact elimination then has a float term.
          if (radicals?.many && hasInexactLiteral(result))
            return radicalDeterminantValue(ce, radicals.cells, n, digits);
          // Under `N()`, a determinant that is small for the size of the
          // rounded cells lost digits in the elimination, and can be 0. The
          // exact determinant is then rounded, when it can be computed.
          if (
            numericApproximation &&
            hasInexactLiteral(op1) &&
            lostDigits(
              [...op1Tensor.data].map((x) => op1Tensor.field.expression(x)),
              n,
              result
            )
          )
            return (
              (exactMatrix === undefined
                ? computedMatrixDeterminant(ce, source, n, () =>
                    exactOperandUnderN(expression, 1, 0)
                  )
                : symbolicCellsDeterminant(ce, exactMatrix, n)) ?? result
            );
          return result;
        }

        return undefined;
      },
    }),

    // `Det` is the Wolfram Language name of `Determinant`. The one-operand
    // form `Det[m]` has the same meaning, so the canonical form is
    // `Determinant`: the output uses one spelling, and `isSame` and the rules
    // see one operator. `ce.function()` validates the operands against the
    // `Determinant` signature, so the alias fails where `Determinant` fails.
    // In particular the option form `Det[m, Modulus -> n]` has no CE
    // equivalent: its second operand is an `unexpected-argument` error, not a
    // determinant computed without the modulus.
    Det: {
      examples: ['Det([[1, 2], [3, 4]])  // -2'],
      description:
        '`Det` is an alias for `Determinant`, which is the preferred name. Determinant of a square matrix.',
      signature: '(matrix) -> number',
      parameters: [
        {
          description:
            'The square matrix; a matrix that is not square gives an error.',
          sample: '[[1, 2], [3, 4]]',
        },
      ],
      canonical: (ops, { engine: ce }) => ce.function('Determinant', ops),
    },

    Inverse: withRangeRowsListed({
      examples: ['Inverse([[1, 2], [3, 4]])'],
      description: 'Multiplicative inverse of a square matrix.',
      complexity: 8200,
      // The declared result is a bare `matrix`, not an echo of the operand
      // type: the inverse of an integer matrix has rational entries
      // (`[[1, 2], [3, 4]]^-1` is `[[-2, 1], [3/2, -1/2]]`), so the operand
      // type is not a valid result type. The type handler narrows this
      // result.
      signature: '(matrix) -> matrix',
      parameters: [
        {
          description:
            'The square matrix; a matrix that is not square gives an error, and so does a singular matrix of real numbers. A singular matrix with a cell that is not a real number, or is an exact number that is not rational (a radical), leaves the call unevaluated.',
          sample: '[[1, 2], [3, 4]]',
        },
      ],
      // The inverse is the power with exponent -1, so it is typed as
      // `MatrixPower` with a negative integer exponent
      // (`squareMatrixPowerType`): a square integer or rational matrix gives
      // real entries, and a real or complex matrix gives `number` entries,
      // with the shape of the operand. A non-square operand
      // has no inverse (the evaluate handler answers
      // `expected-square-matrix`), and the handler declines for it and for
      // an operand of unknown rank, so the declared `matrix` applies. With
      // this handler, `m^-1` (canonical form `Inverse(m)`) and `m^-2`
      // (canonical form `MatrixPower(m, -2)`) have the same element type.
      type: ([m], context) => squareMatrixPowerType(m, 'integer', context),
      evaluate: (
        [matrix],
        { engine: ce, numericApproximation, expression }
      ) => {
        // An absent cell of a matrix of numbers is `NaN` (`absentCellsAsNaN`).
        const op1 = absentCellsAsNaN(ce, matrix);

        if (isTensorValue(op1)) {
          // §D2.3: exact evaluate → expression dtype; `.N()` → float64.
          const op1Tensor = packTensor(ce, op1, {
            numeric: numericApproximation,
          });
          if (!op1Tensor) return undefined;
          const shape = op1.shape;
          // Vector: not a square matrix
          if (shape.length === 1)
            return ce.error('expected-square-matrix', op1.toString());
          // Tensor (rank > 2): not a square matrix
          if (shape.length > 2)
            return ce.error('expected-square-matrix', op1.toString());
          // Non-square matrix
          if (shape.length === 2 && shape[0] !== shape[1])
            return ce.error('expected-square-matrix', op1.toString());

          const n = shape[0];

          // Exact path: when every entry is an exact integer/rational, invert
          // with exact rational arithmetic so an exact matrix yields an exact
          // result (the exactness contract). Floats-in / non-rational entries,
          // and any `.N()` request (`numericApproximation`), fall through to
          // the numeric path below.
          const rationalMatrix = numericApproximation
            ? undefined
            : tensorToRationalMatrix(op1, n, n);
          if (rationalMatrix) {
            const inverse = exactRationalInverse(rationalMatrix);
            if (inverse === undefined)
              return ce.error('singular-matrix', op1.toString());
            // Build via `ce.expr(['List', …])` (not the raw tensor
            // `.expression`) so the result collapses to a `matrix<…>` type that
            // `Dot`/`MatrixMultiply` accept.
            return ce.expr([
              'List',
              ...inverse.map((row) =>
                ce.expr([
                  'List',
                  ...row.map(([num, den]) => ce.number([num, den])),
                ])
              ),
            ]);
          }

          // Numeric path. Rebuild the result through `ce.function('List', …)`
          // so the nested list collapses to a `matrix<…>` type (the raw tensor
          // `.expression` is typed `list<list<…>>`, which `Dot`/`MatrixMultiply`
          // reject).
          const inv = op1Tensor.inverse();
          if (inv === undefined)
            return singularMatrixError(
              ce,
              op1,
              expression,
              numericApproximation
            );
          const invExpr = inv.expression;
          return isFunction(invExpr)
            ? ce.function('List', invExpr.ops)
            : invExpr;
        }

        return undefined;
      },
    }),

    PseudoInverse: withRangeRowsListed({
      examples: ['PseudoInverse([[1, 2], [3, 4], [5, 6]])'],
      description:
        'Return the Moore-Penrose pseudoinverse of a matrix: an n×m matrix for an m×n matrix.',
      complexity: 8200,
      signature: '(matrix) -> matrix',
      parameters: [
        {
          description:
            'The matrix to invert, of any shape and rank. A matrix that is not of full rank stays unevaluated when a cell is not a real number, or is an exact number that is not rational (a radical).',
          sample: '[[1, 2], [3, 4], [5, 6]]',
        },
      ],
      // The pseudoinverse of an m×n matrix is n×m. Its cells are quotients
      // of the cells of the operand (`matrixResultCellType()`, `'field'`).
      // A matrix that is not of full rank stays unevaluated in the cases
      // of `decimalRationalMatrix()`.
      type: ([m], context) =>
        matrixMapType(
          m,
          'field',
          ([rows, columns]) => [columns, rows],
          context
        ),
      evaluate: (
        [matrix],
        { engine: ce, numericApproximation, expression }
      ) => {
        const op1 = matrix;
        if (!isTensorValue(op1)) return undefined;

        // A matrix of full rank: the closed forms of
        // `AbstractTensor.pseudoInverse()`.
        const op1Tensor = packTensor(ce, op1, {
          numeric: numericApproximation,
        });
        const fullRank = op1Tensor?.pseudoInverse()?.expression;
        if (fullRank !== undefined) return fullRank;

        // A matrix of lower rank: the rank factorization of the exact
        // rationals of the cells, which gives the exact rank. A float is
        // read by its decimal value (`0.1` is `1/10`), and the result is
        // then numeric. Under `N()` the operand has been rounded, and a
        // matrix of full rank can round to one of lower rank
        // (`[[1, 1], [1, 1 + 10^-30]]`): the rank is that of the exact value
        // of the operand as written. There is no value when it cannot be
        // evaluated again (`Random()`, an assignment; `exactOperandUnderN()`).
        let exact: Expression = op1;
        if (numericApproximation) {
          const value = exactOperandUnderN(expression, 1, 0);
          if (value === undefined) return undefined;
          exact = value;
        }
        if (!isTensorValue(exact) || exact.shape.length !== 2) return undefined;
        const [m, n] = exact.shape;
        const rational = decimalRationalMatrix(exact, m, n);
        if (rational === undefined) return undefined;
        const pinv = rankDeficientPseudoInverse(rational);
        if (pinv === undefined) return undefined;
        // A matrix of machine floats outside `N()` gives machine floats, as
        // the closed forms do. Otherwise a numeric cell has the working
        // precision.
        const numeric = numericApproximation || hasFloatEntry(op1);
        const machine = !numericApproximation && op1Tensor?.dtype === 'float64';
        return ce.expr([
          'List',
          ...pinv.map((row) =>
            ce.expr([
              'List',
              ...row.map(([num, den]) => {
                const cell = ce.number([num, den]);
                if (!numeric) return cell;
                return machine
                  ? matrixRoutineNumber(ce, cell.N().re, true)
                  : cell.N();
              }),
            ])
          ),
        ]);
      },
    }),

    // Solve the linear system A·x = b for the unknown vector (or matrix) x.
    LinearSolve: withRangeRowsListed({
      examples: ['LinearSolve([[2, 1], [1, 3]], [3, 5])'],
      description:
        'Return the solution x of the linear system A·x = b, of the shape of b.',
      keywords: ['linear system', 'solve'],
      complexity: 8300,
      // The solution has the shape of b. With operands of unknown rank (an
      // untyped parameter), the `type` handler declines and the result is
      // this declared type, which a parameter that expects a list accepts.
      signature: '(matrix, matrix|vector) -> matrix|vector',
      parameters: [
        {
          description:
            'The square matrix A of the coefficients; a singular matrix of real numbers gives an error. A singular matrix with a cell that is not a real number, or is an exact number that is not rational (a radical), leaves the call unevaluated.',
          sample: '[[2, 1], [1, 3]]',
        },
        {
          description:
            'The right-hand side b: a vector with one element for each row of A, or a matrix with one row for each row of A.',
          sample: '[3, 5]',
        },
      ],
      // The solution of `A·x = b` for a square n×n matrix `A` has the shape
      // of `b`: a vector of n cells, or an n×p matrix. Its cells are
      // computed from the inverse of `A`, so they are quotients of the cells
      // (`matrixResultCellType()`, `'field'`). The handler declines when `A`
      // is not square or the extents of `A` and `b` are known and not
      // equal: the evaluate handler answers an error for them. A singular
      // `A` gives the `singular-matrix` error, or stays unevaluated
      // (`singularMatrixError()`); the type describes the successes.
      type: ([a, b], context) => {
        const A = matrixOperandShape(a);
        const B = matrixOperandShape(b);
        if (A === undefined || B === undefined) return undefined;
        const n = squareMatrixExtent(A.dims);
        if (n === undefined || B.dims.length > 2) return undefined;
        const rows = commonExtent(n, B.dims[0]);
        if (rows === undefined) return undefined;
        const tier = widerCellTier(A.tier, B.tier);
        return BoxedType.forResult(
          tensorType(
            matrixResultCellType(tier, 'field'),
            B.dims.length === 1 ? [rows] : [rows, B.dims[1]]
          ),
          context.engine._typeResolver
        );
      },
      evaluate: ([a, b], { engine: ce, numericApproximation, expression }) => {
        const A = a;
        const B = b;

        if (!isTensorValue(A) || !isTensorValue(B)) return undefined;

        // A must be a square matrix.
        if (A.shape.length !== 2 || A.shape[0] !== A.shape[1])
          return ce.error('expected-square-matrix', A.toString());

        // x = A⁻¹·b. `Inverse` honors the exactness contract (exact rational
        // for an exact matrix, numeric otherwise) and returns a `matrix<…>`
        // typed result that feeds straight into `MatrixMultiply`. With no
        // inverse, the `singular-matrix` error is decided here, from the
        // operand of `LinearSolve`: under `N()` the operand of `Inverse` is
        // already rounded (`singularMatrixError()`).
        const inv = ce
          .function('Inverse', [A])
          .evaluate({ numericApproximation });
        if (!isTensorValue(inv))
          return singularMatrixError(ce, A, expression, numericApproximation);
        return ce
          .function('MatrixMultiply', [inv, B])
          .evaluate({ numericApproximation });
      },
    }),

    // Adjoint: {
    //   complexity: 8200,
    //   signature: {
    //     domain: ['FunctionOf', 'Values', 'Values'],
    //     evaluate: (ops) => {
    //       const op1 = ops[0];
    //       if (isTensor(op1)) return op1.adjoint()?.adjugateMatrix();

    //       return undefined;
    //     },
    //   },
    // },

    AdjugateMatrix: withRangeRowsListed({
      examples: ['AdjugateMatrix([[1, 2], [3, 4]])'],
      description: 'Adjugate (classical adjoint) of a square matrix.',
      complexity: 8200,
      signature: '(matrix) -> matrix',
      parameters: [
        {
          description:
            'The square matrix; a matrix that is not square leaves the call unevaluated.',
          sample: '[[1, 2], [3, 4]]',
        },
      ],
      // The adjugate of an n×n matrix is n×n, and each cell is a minor: a
      // sum of products of cells (`matrixResultCellType()`, `'ring'`). A
      // matrix that is not square stays unevaluated, and the handler
      // declines when its extents are known and not equal.
      type: ([m], context) =>
        matrixMapType(
          m,
          'ring',
          (dims) => {
            const n = squareMatrixExtent(dims);
            return n === undefined ? undefined : [n, n];
          },
          context
        ),
      evaluate: (ops, { numericApproximation }) => {
        const op1 = ops[0];
        if (isTensorValue(op1)) {
          const op1Tensor = packTensor(op1.engine, op1, {
            numeric: numericApproximation,
          });
          return op1Tensor ? op1Tensor.adjugateMatrix()?.expression : undefined;
        }

        return undefined;
      },
    }),

    // Minor: {
    //   complexity: 8200,
    //   signature: {
    //     domain: ['FunctionOf', 'Values', 'Values', 'Values'],
    //     evaluate: (ops) => {
    //       const op1 = ops[0];
    //       // if (isTensor(op1)) return op1.minor();

    //       return undefined;
    //     },
    //   },
    // },

    // Trace: sum of diagonal elements
    // For matrices: returns scalar
    // For rank > 2 tensors: returns tensor of traces over last two axes (batch trace)
    // Optional axis1, axis2 to specify which axes to trace over (default: last two)
    Trace: withRangeRowsListed({
      examples: ['Trace([[1, 2], [3, 4]])'],
      description:
        'Return the sum of the diagonal elements of a square matrix, or the tensor of the traces over two axes of a tensor.',
      complexity: 8200,
      // The operand is a scalar (the 1×1 matrix) or a numeric tensor; a
      // string or a boolean has no trace, so it is an `incompatible-type`
      // error at boxing rather than an inert application. The result is the
      // scalar for a matrix and a reduced tensor for a higher-rank operand
      // (the batch trace over the last two axes). The axis slots are
      // administrative indices and keep their derived `reject` policy.
      // Ruling recorded in the linear-algebra scalars record of
      // `docs/plans/2026-08-30-error-model-implementation.md`.
      signature:
        '(number | tensor, axis1: integer?, axis2: integer?) -> number | tensor',
      parameters: [
        {
          description:
            'The square matrix, or the tensor whose traces over two axes of equal extent are taken; a scalar is its own trace.',
          sample: '[[1, 2], [3, 4]]',
        },
        {
          description:
            'The first of the two axes of the trace, counted from 1; the axes apply only when both are given, and by default they are the last two.',
          sample: '1',
        },
        {
          description:
            'The second of the two axes of the trace, counted from 1 and different from the first.',
          sample: '2',
        },
      ],
      // Explicit on the operand, because the derived policy for a carrier
      // that ADMITS `nan` is `inert`: `NaN` is the trace of the 1×1 matrix
      // `[NaN]`, and NaN cells inside a matrix sum by IEEE in the handler —
      // `Trace([[1, NaN], [3, 4]])` is 5 (the NaN is off the diagonal) while
      // `Trace([[NaN, 1], [3, 4]])` is NaN.
      nanBehavior: ['handle', 'reject', 'reject'],
      // An ABSENT operand — the `Missing` symbol — has no
      // trace, and the answer is `Missing`, as it is for `Norm`: an operator
      // over `Missing` gives `Missing`. Declared explicitly because the
      // signature is not all-numeric (a tensor), so the derived policy would
      // be `pass-through`, which refused `Trace(Missing)` at boxing with an
      // `incompatible-type` error. Only the operand slot strips `missing`:
      // an absent axis is still refused.
      missingBehavior: 'propagate',
      missingStrip: [0],
      // The trace of a rank-2 matrix (or a scalar 1×1) is a scalar `number`.
      // Tracing a pair of axes of a higher-rank tensor reduces two axes and
      // stays a collection, and there is nothing cheap to claim about its
      // shape, so this DECLINES there and the declared `number | tensor`
      // applies. It declines for anything it cannot read too: a type-handler
      // answer is authoritative, never widened, so answering the old wide
      // `value` would replace the declared union with a wider type.
      type: ([m], context) => {
        if (m === undefined) return undefined;
        const t = m.type;
        // An operand that is only absent (`Missing`, which the propagating
        // policy types `missing`) is read as a number operand here: the
        // result is `number`, and the absorption of absent operands
        // (`absorbOperandAbsence`) then types the application `missing`,
        // its value (`Trace(Missing)` is `Missing`). Without this arm the
        // result type kept the declared `number | tensor`.
        if (t === 'missing')
          return BoxedType.forResult('number', context.engine._typeResolver);
        if (typeof t !== 'string' && t.kind === 'list') {
          // A matrix carries 2 dimensions (e.g. `matrix` = `[-1, -1]`); a
          // vector (rank-1 list) has no `dimensions` and has no trace.
          if (t.dimensions?.length === 2)
            return BoxedType.forResult('number', context.engine._typeResolver);
          return undefined;
        }
        if (isSubtype(t, 'number'))
          return BoxedType.forResult('number', context.engine._typeResolver);
        return undefined;
      },
      evaluate: (ops, { engine: ce }) => {
        // An absent cell of a matrix of numbers is `NaN` (`absentCellsAsNaN`):
        // the determinant of `[[2, Missing], [3, 4]]` is `NaN`, and its trace,
        // which reads the diagonal only, is 6.
        // A `Range` row is a row of its integers (`listedLazyRows`).
        const listed = listedLazyRows(ce, ops[0]);
        if (listed === undefined) return undefined;
        const op1 = absentCellsAsNaN(ce, listed);

        // Trace of scalar is the scalar itself
        if (op1.isNumber) return op1;

        // A matrix with a zero extent (`[[], []]`, typed
        // `matrix<never^(2x0)>`) has no cell, and the tensor kernels decline
        // it (`isTensorValue`). Such a matrix that is not square has no
        // trace, as a 2×3 matrix has none; a square one has the empty sum 0.
        const zeroShape = tensorShape(op1);
        if (zeroShape?.length === 2 && zeroShape.includes(0) && ops.length < 3)
          return zeroShape[0] === zeroShape[1]
            ? ce.Zero
            : ce.error('expected-square-matrix', op1.toString());

        if (isTensorValue(op1)) {
          const op1Tensor = packTensor(ce, op1);
          if (!op1Tensor) return undefined;
          const shape = op1.shape;

          // Vector: trace not defined
          if (shape.length === 1)
            return ce.error('expected-matrix-or-tensor', op1.toString());

          // Get optional axis parameters (1-based)
          let axis1 = shape.length - 1; // Default: second-to-last axis
          let axis2 = shape.length; // Default: last axis
          if (ops.length >= 3) {
            axis1 = ops[1].re ?? axis1;
            axis2 = ops[2].re ?? axis2;
          }

          // Validate axes are within bounds
          if (axis1 <= 0 || axis1 > shape.length)
            return ce.error('invalid-axis', axis1.toString());
          if (axis2 <= 0 || axis2 > shape.length)
            return ce.error('invalid-axis', axis2.toString());
          if (axis1 === axis2)
            return ce.error('invalid-axis', 'axes must be different');

          // Check that the two axes have the same size
          if (shape[axis1 - 1] !== shape[axis2 - 1])
            return ce.error('expected-square-matrix', op1.toString());

          const result = op1Tensor.trace(axis1, axis2);
          if (result === undefined) return undefined;

          // For scalar result (rank 2), box the value. The trace of a float
          // tensor is a float (`TensorData.holdsFloat`).
          if (typeof result === 'number')
            return tensorCellExpression(ce, result, op1Tensor.holdsFloat);
          if (typeof result === 'boolean') return result ? ce.True : ce.False;

          // Check if it's a primitive value that needs boxing
          if (!('expression' in result))
            return tensorCellExpression(ce, result, op1Tensor.holdsFloat);

          // For tensor result (rank > 2), return the expression
          return result.expression;
        }

        return undefined;
      },
    }),

    Kernel: {
      examples: [
        'Kernel([[1, 2], [2, 4]])',
        'Kernel([[1, 1, 0], [0, 1, 1], [1, 0, 1]], {modulus: 2})',
      ],
      description:
        'Return a basis of the kernel (null space) of a matrix, as a list of vectors; the list is empty when the columns are independent. The basis is read from the reduced row echelon form: one vector for each column without a pivot, in the order of these columns, with 1 at that column and 0 at the other columns without a pivot. With the option `{modulus: p}` the kernel is over the integers modulo the prime `p`, and the entries of the vectors are from 0 to `p - 1`.',
      complexity: 8200,
      signature: '(value, options: dictionary?) -> list',
      parameters: [
        {
          description:
            'The matrix of the linear map; a vector is read as a matrix of one row.',
          sample: '[[1, 2], [2, 4]]',
        },
        MODULUS_OPTIONS_DOC,
      ],
      // The kernel is a list of basis vectors, possibly empty (the kernel of
      // a matrix of full column rank is `[]`). Each basis vector has one cell
      // for each column of the operand: n cells for an m×n matrix or a
      // vector of n cells (a 1×n linear form). A matrix of floats takes a
      // kernel in machine precision (`matrixResultCellType()`,
      // `'numeric'`), so the cells are `number`. The kernel of a scalar is
      // `[[1]]` or `[]`. Another operand declines.
      type: ([map], context) => {
        if (map === undefined || isSubtype(map.type, 'never')) return undefined;
        let basisVector: Type;
        if (isSubtype(map.type, 'number')) {
          basisVector = tensorType('integer', [1]);
        } else {
          const operand = matrixOperandShape(map);
          if (operand === undefined || operand.dims.length > 2)
            return undefined;
          basisVector = tensorType(
            matrixResultCellType(operand.tier, 'numeric'),
            [operand.dims[operand.dims.length - 1]]
          );
        }
        return BoxedType.forResult(
          { kind: 'list', elements: basisVector },
          context.engine._typeResolver
        );
      },
      evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
        const modular = modularOperands(
          ce,
          'Kernel',
          ops,
          numericApproximation,
          expression
        );
        if (modular !== undefined && 'value' in modular) return modular.value;

        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, modular?.matrix ?? ops[0]);
        if (op === undefined) return undefined;

        if (modular !== undefined) {
          const reduced = modularRref(ce, op, modular.modulus);
          if (reduced === undefined || !('pivotCols' in reduced))
            return reduced;
          const basis = modularNullSpaceBasis(
            reduced.matrix,
            reduced.pivotCols,
            modular.modulus
          );
          return ce.expr([
            'List',
            ...basis.map((vector) =>
              ce.expr(['List', ...vector.map((x) => ce.number(x))])
            ),
          ]);
        }

        // Kernel of scalar map x -> a*x over R
        if (op.isNumber) {
          // The kernel of a symbolic scalar depends on whether it is zero.
          // When its sign does not say, the kernel stays unevaluated: for a
          // valueless `n: integer`, the answer `[]` assumed `n ≠ 0`.
          // (CE-117.2)
          const zero = isNumber(op)
            ? op.isSame(0)
            : op.sgn === 'zero'
              ? true
              : op.sgn === 'positive' ||
                  op.sgn === 'negative' ||
                  op.sgn === 'not-zero'
                ? false
                : undefined;
          if (zero === undefined) return undefined;
          if (zero) return ce.expr(['List', ['List', 1]]);
          return ce.expr(['List']);
        }

        if (!isTensorValue(op)) return undefined;

        // Interpret vectors as 1×n matrices (linear forms)
        const shape = op.shape;
        if (shape.length > 2) return ce.error('expected-matrix', op.toString());

        const rowCount = shape.length === 1 ? 1 : shape[0];
        const columnCount = shape.length === 1 ? shape[0] : shape[1];

        // Exact path: when every entry is an exact integer/rational, compute
        // the null-space basis with exact rational arithmetic so the result is
        // free of float artifacts. Floats-in → numeric path unchanged.
        const rationalMatrix = tensorToRationalMatrix(
          op,
          rowCount,
          columnCount
        );
        if (rationalMatrix) {
          const basis = exactRationalNullSpaceBasis(rationalMatrix);
          return ce.expr([
            'List',
            ...basis.map((vector) =>
              ce.expr(['List', ...vector.map(([n, d]) => ce.number([n, d]))])
            ),
          ]);
        }

        const matrix = tensorToNumericMatrix(op, rowCount, columnCount);
        if (!matrix) return undefined;

        const basis = nullSpaceBasis(matrix);
        return ce.expr([
          'List',
          ...basis.map((vector) =>
            ce.expr(['List', ...vector.map((x) => ce.number(ce.chop(x)))])
          ),
        ]);
      },
    },

    Dimension: {
      examples: ['Dimension([[1, 2, 3], [4, 5, 6]])'],
      description:
        'Return the dimension of a vector space: the number of elements of a vector, matrix or tensor, the product of the dimensions of the two objects of a `Hom`, or the number of basis vectors of a `Kernel` written as the argument.',
      complexity: 8200,
      signature: '(value) -> integer',
      parameters: [
        {
          description:
            'The vector, matrix or tensor whose number of elements is returned, a `Hom(V, W)`, whose dimension is the product of the dimensions of V and W, or a `Kernel(M)`, whose dimension is the number of vectors of its basis; a scalar gives 1. A variable that holds the basis of a kernel is a matrix, and gives its number of elements.',
          sample: '[[1, 2, 3], [4, 5, 6]]',
        },
      ],
      sgn: (): Sign => 'non-negative',
      // A `Kernel` operand is held: evaluated, it is the list of its basis
      // vectors, which cannot be told from a matrix of the same rows, and the
      // number of its elements is not the dimension of the kernel
      // (`Dimension(Kernel([[1, 2], [2, 4]]))` was 2, the kernel has
      // dimension 1). The role depends on the operand as written, so a
      // variable that holds a kernel basis is a `value`, and counts as a
      // matrix does.
      operands: (ops) => [
        ops[0] !== undefined && isFunction(ops[0], 'Kernel')
          ? { kind: 'held' }
          : { kind: 'value' },
      ],
      evaluate: ([object], { engine: ce, numericApproximation }) => {
        if (isFunction(object, 'Kernel')) {
          // The basis of `Kernel` is a `List` with one element for each
          // basis vector (`[]` for a kernel of dimension 0).
          const basis = object.evaluate({ numericApproximation });
          if (isFunction(basis, 'List')) return ce.number(basis.ops.length);
          // An error of `Kernel` (a tensor of rank 3) is the result. A
          // `Kernel` that stays unevaluated keeps its evaluated operand.
          if (basis.operator === 'Error') return basis;
          return basis.isSame(object)
            ? undefined
            : ce._fn('Dimension', [basis]);
        }

        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, object);
        if (op === undefined) return undefined;

        // dim(Hom(V, W)) = dim(V) * dim(W) for finite-dimensional objects.
        // `Hom` evaluates to a `Hom`, so the evaluated operand shows it.
        if (isFunction(object, 'Hom') && object.ops.length >= 2) {
          const domain = listedLazyMatrix(ce, object.ops[0]);
          const codomain = listedLazyMatrix(ce, object.ops[1]);
          if (domain === undefined || codomain === undefined) return undefined;
          const domainDim = finiteDimension(domain);
          const codomainDim = finiteDimension(codomain);
          if (domainDim !== undefined && codomainDim !== undefined)
            return ce.number(domainDim * codomainDim);
        }

        const dim = finiteDimension(op);
        if (dim !== undefined) return ce.number(dim);

        return undefined;
      },
    },

    Degree: {
      examples: ['Degree(x^3 + 2 * x + 1)'],
      description: 'Degree of an object',
      complexity: 8200,
      signature: '(value) -> integer',
      parameters: [
        {
          description:
            'The polynomial, whose total degree is returned; a constant gives 0, and a lone symbol leaves the call unevaluated.',
          sample: 'x^2 + 1',
        },
      ],
      sgn: (): Sign => 'non-negative',
      evaluate: ([object], { engine: ce }) => {
        const op = object;

        // Constants have degree 0. Gate on `isConstant` (lexical), not the
        // dynamic-scope `unknowns` — inside a function application a bound
        // parameter counts as known to `unknowns`, so `Degree(w²)` in a body
        // wrongly returned 0 (see the D2 comment on `Add` in arithmetic.ts).
        if (op.isConstant) return ce.Zero;

        // A bare symbol is ambiguous (variable vs named polynomial object),
        // keep it symbolic.
        if (isSymbol(op) && !op.isConstant) return undefined;

        if (!isPolynomialExpression(op)) return undefined;

        const degree = reducedTotalDegree(op);
        return degree === undefined ? undefined : ce.number(degree);
      },
    },

    Hom: {
      examples: ['Dimension(Hom([1, 2], [3, 4, 5]))'],
      description: 'Hom-set of morphisms between objects',
      complexity: 8200,
      signature: '(value*) -> value',
      parameters: [
        {
          description:
            'An object: the first argument is the domain and the second the codomain.',
          sample: '[1, 2]',
        },
      ],
      evaluate: (ops, { engine: ce }) => {
        return ce._fn('Hom', ops);
      },
    },

    // Matrix multiplication: A (m×n) × B (n×p) → result (m×p)
    // Handles matrix × matrix, matrix × vector, vector × matrix
    MatrixMultiply: withRangeRowsListed({
      examples: ['MatrixMultiply([[1, 2], [3, 4]], [[5, 6], [7, 8]])'],
      description:
        'Return the matrix product of two matrices, of a matrix and a vector, or of two vectors (their inner product).',
      complexity: 8300,
      // The product of two vectors is their inner product, a number, so the
      // declared result includes `number`.
      signature: '(matrix|vector, matrix|vector) -> matrix|vector|number',
      parameters: [
        {
          description:
            'The left factor; its number of columns is the number of rows of the right factor.',
          sample: '[[1, 2], [3, 4]]',
        },
        {
          description:
            'The right factor; the product of two vectors is their inner product.',
          sample: '[[5, 6], [7, 8]]',
        },
      ],
      type: ([a, b], context) => {
        const t = matrixProductType(a, b);
        return t === undefined
          ? undefined
          : BoxedType.forResult(t, context.engine._typeResolver);
      },
      // Provable declines only (both operands must be tensor values); success
      // is not cheaply decidable — see `canEnumerateTensorOperands`.
      canEnumerate: canEnumerateTensorOperands,
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const A = ops[0];
        const B = ops[1];

        // A `Nothing` cell is not a number (`nothingCell()`).
        for (const op of ops) {
          const cell = nothingCell(op);
          if (cell !== undefined)
            return ce.typeError('number', cell.type, cell);
        }

        // Both operands must be tensors
        if (!isTensorValue(A) || !isTensorValue(B)) return undefined;

        const aTensor = packTensor(ce, A);
        const bTensor = packTensor(ce, B);
        if (!aTensor || !bTensor) return undefined;

        const shapeA = A.shape;
        const shapeB = B.shape;

        // The product of two cells. With many distinct square roots in the
        // cells, two exact roots whose product has no exact value are
        // multiplied as floats, as in the determinant: an exact product of
        // the cells of a `MatrixPower` grew at each step
        // (`holdsFewRadicals()`).
        const exactProducts = holdsFewRadicals(
          [aTensor, bTensor].flatMap((t) =>
            t.dtype === 'expression' ? (t.data as Expression[]) : []
          )
        );
        const times = (a: unknown, b: unknown): Expression =>
          cellProduct(
            ce,
            tensorCellExpression(ce, a, aTensor.holdsFloat),
            tensorCellExpression(ce, b, bTensor.holdsFloat),
            exactProducts
          );

        // Handle vector × vector (inner product / dot product)
        if (shapeA.length === 1 && shapeB.length === 1) {
          if (shapeA[0] !== shapeB[0])
            return ce.error(
              'incompatible-dimensions',
              `${shapeA[0]} vs ${shapeB[0]}`
            );

          // Dot product: sum of element-wise products. One n-ary `add()`
          // over the collected terms — an incremental accumulator
          // re-canonicalizes the growing sum every step (quadratic in n).
          const n = shapeA[0];
          if (n === 0) return ce.Zero;
          const terms: Expression[] = [];
          for (let i = 0; i < n; i++) {
            const aVal = aTensor.at(i + 1) ?? ce.Zero;
            const bVal = bTensor.at(i + 1) ?? ce.Zero;
            terms.push(times(aVal, bVal));
          }
          return add(...terms).evaluate();
        }

        // Handle matrix × vector: A (m×n) × v (n) → result (m)
        if (shapeA.length === 2 && shapeB.length === 1) {
          const [m, n] = shapeA;
          if (n !== shapeB[0])
            return ce.error('incompatible-dimensions', `${n} vs ${shapeB[0]}`);

          // Degenerate inner dimension: every entry is an empty sum, i.e. 0.
          if (n === 0)
            return ce.expr([
              'List',
              ...Array.from({ length: m }, () => ce.Zero),
            ]);

          const result: Expression[] = [];
          for (let i = 0; i < m; i++) {
            const terms: Expression[] = [];
            for (let k = 0; k < n; k++) {
              const aVal = aTensor.at(i + 1, k + 1) ?? ce.Zero;
              const bVal = bTensor.at(k + 1) ?? ce.Zero;
              terms.push(times(aVal, bVal));
            }
            result.push(add(...terms).evaluate());
          }
          return ce.expr(['List', ...result]);
        }

        // Handle vector × matrix: v (m) × B (m×n) → result (n)
        // Treat vector as 1×m row vector
        if (shapeA.length === 1 && shapeB.length === 2) {
          const [m, n] = shapeB;
          if (shapeA[0] !== m)
            return ce.error('incompatible-dimensions', `${shapeA[0]} vs ${m}`);

          // Degenerate inner dimension: every entry is an empty sum, i.e. 0.
          if (m === 0)
            return ce.expr([
              'List',
              ...Array.from({ length: n }, () => ce.Zero),
            ]);

          const result: Expression[] = [];
          for (let j = 0; j < n; j++) {
            const terms: Expression[] = [];
            for (let k = 0; k < m; k++) {
              const aVal = aTensor.at(k + 1) ?? ce.Zero;
              const bVal = bTensor.at(k + 1, j + 1) ?? ce.Zero;
              terms.push(times(aVal, bVal));
            }
            result.push(add(...terms).evaluate());
          }
          return ce.expr(['List', ...result]);
        }

        // Handle matrix × matrix: A (m×n) × B (n×p) → result (m×p)
        if (shapeA.length === 2 && shapeB.length === 2) {
          const [m, n1] = shapeA;
          const [n2, p] = shapeB;
          if (n1 !== n2)
            return ce.error('incompatible-dimensions', `${n1} vs ${n2}`);

          const n = n1;
          // Degenerate inner dimension: every entry is an empty sum, i.e. 0.
          if (n === 0) {
            const zeroRow = ce.expr([
              'List',
              ...Array.from({ length: p }, () => ce.Zero),
            ]);
            return ce.expr([
              'List',
              ...Array.from({ length: m }, () => zeroRow),
            ]);
          }

          const rows: Expression[] = [];
          for (let i = 0; i < m; i++) {
            const row: Expression[] = [];
            for (let j = 0; j < p; j++) {
              const terms: Expression[] = [];
              for (let k = 0; k < n; k++) {
                const aVal = aTensor.at(i + 1, k + 1) ?? ce.Zero;
                const bVal = bTensor.at(k + 1, j + 1) ?? ce.Zero;
                terms.push(times(aVal, bVal));
              }
              row.push(add(...terms).evaluate());
            }
            rows.push(ce.expr(['List', ...row]));
          }
          return ce.expr(['List', ...rows]);
        }

        // Unsupported tensor ranks
        return undefined;
      },
    }),

    Dot: withRangeRowsListed({
      examples: ['Dot([1, 2, 3], [4, 5, 6])'],
      description: 'Dot product (vector inner product) or matrix product.',
      keywords: ['dot product', 'inner product', 'scalar product'],
      complexity: 8300,
      // Numeric tuples (points/vectors in ℝⁿ, incl. `PointList` with scalar
      // components) are accepted alongside vectors: `Dot` is the explicit
      // spelling of the point inner product — `tuple · tuple` has no implicit
      // product and is rejected at canonicalization (Tycho item 158). The
      // type language has no variadic tuple, so the bare `tuple` param does
      // the admission (the `Norm` pattern) and the handlers narrow.
      //
      // `list<tuple>` — a LIST OF POINTS — is admitted for the same reason:
      // `Dot` broadcasts over it, one inner product per point (user ruling of
      // 2026-09-22). A list of points whose coordinates are not numbers is
      // admitted at boxing by that param and then kept at the wide `value` by
      // the handlers, which is what `tuple` already does for a point with a
      // non-numeric component.
      signature:
        '(matrix|vector|tuple|list<tuple>, matrix|vector|tuple|list<tuple>) -> value',
      parameters: [
        {
          description: 'The first vector, point or matrix.',
          sample: '[1, 2, 3]',
        },
        {
          description:
            'The second vector, point or matrix, whose length matches the inner extent of the first.',
          sample: '[4, 5, 6]',
        },
      ],
      // An ABSENT operand is admitted, as it is for `Norm`: the value of a
      // restricted point `P {c}`, or of a restricted list of points, is
      // absent when the condition is false, and the product then answers the
      // absence marker of its codomain (see the evaluate handler). The
      // signature is not all-numeric, so the derived policy would be
      // `pass-through`, which refused `Dot(Missing, (1, 1))` at boxing with
      // an `incompatible-type` error. With `propagate`, the `missing` arm of
      // an operand is stripped before the type handler reads it. The absent
      // value of the product is `Missing`, and the marker is implicit in the
      // type of a restricted operand: `Dot([(1, 2), (3, 4)] {0 < t}, (1, 1))`
      // is typed `list<integer>`, and `Dot((1, 2) {0 < t}, (1, 1))` is typed
      // `integer`. Both are `Missing` when the condition is false.
      missingBehavior: 'propagate',
      // A restricted operand `P {c}` whose condition is not decided moves
      // out of the application: `Dot((1, 2) {0 < t}, (1, 1))` is `3 {0 < t}`
      // (`threadsConditionals`, see `types-definitions.ts`).
      threadsConditionals: true,
      // The result is a collection only for matrix-ish and point-list
      // operands, and the static type can be the wide `value` (tier 6 of
      // the `type` handler) — which the facet's type fallthrough misread as
      // a definite `false` while `Dot(m1, m2)` evaluates to a matrix.
      // Four-case answer:
      //
      // - a SHARPENED scalar result (two provable rank-1 numeric operands —
      //   see the `type` handler) has nothing to walk, definite `false`;
      // - a matrix product (tier 4 of the `type` handler, two operands that
      //   `matrixProductOperand` reads) is computed by the tensor kernel, so
      //   it answers from the operands, as `MatrixMultiply` does (never
      //   `true`);
      // - a `broadcastable<number>` result — the point-list case, where the
      //   value is a number for a point and a list for a point list — cannot
      //   be decided from the type, so it declines to answer. Reading the
      //   operands instead would be wrong here: the operands are tuples,
      //   which are not enumerable collections, while the result is one.
      // - otherwise answer from the operands like the other tensor products
      //   (never `true`).
      canEnumerate: (expr) => {
        if (!isFunction(expr)) return undefined;
        const t = expr.type.type;
        if (isSubtype(t, 'number')) return false;
        if (expr.ops.every((op) => matrixProductOperand(op.type.type)))
          return canEnumerateTensorOperands(expr);
        if (isNumberOrNumericCollection(t)) return undefined;
        return canEnumerateTensorOperands(expr);
      },
      // The claim is made in one of six tiers, from the operand types
      // alone.
      //
      // 1. Two provable rank-1 NUMERIC operands reduce to the inner product,
      //    a number. A `tuple` operand counts here only when every element is
      //    provably a number (`isNumericTupleOperand`, strict). A vector
      //    operand needs the explicit matrix exclusion: `matrix<T^(mxn)>`
      //    carries its shape in the DIMENSIONS, not the element type, so it
      //    subtypes `vector` (= `list<number>`) too. With the components in
      //    hand the claim sharpens from `number` to the type of the inner
      //    product written out (`innerProductType`).
      //
      // 2. Two tuples of the same length whose every component is a number OR
      //    a collection of numbers — a point list written as a tuple of
      //    coordinate lists, such as `(1, L)` with `L` a list. The inner
      //    product of those broadcasts component-wise, so the result is a
      //    number when every component is a number and a list of numbers when
      //    some component is a list. That is exactly `broadcastable<number>`,
      //    and `broadcastableInnerProductType` derives the claim under that
      //    clamp.
      //
      // 3. A LIST OF POINTS against a point, or against another list of
      //    points. The inner product broadcasts over the list — one number
      //    per point — so the result is `list<T>`, where `T` is the inner
      //    product of one element point against the other operand. This is
      //    the `PointList` spelling of tier 2: `PointList(1, L)` is a list of
      //    points where `(1, L)` is one point with broadcasting coordinates,
      //    and the two spellings answer the same list (user ruling of
      //    2026-09-22). Both element points must be provably numeric, so a
      //    list of string pairs keeps the wide `value`.
      //
      // 4. A matrix against a matrix or a vector whose cells are numbers
      //    (`matrixProductOperand`), also of unknown extents, such as a
      //    `list<list<number>>`. The evaluate handler computes it as
      //    `MatrixMultiply` does, so the claim is the one of
      //    `MatrixMultiply` (`matrixProductType`): an m×n matrix by an n×p
      //    matrix is an m×p matrix, by a vector of n cells a vector of m
      //    cells. Typed `value`, `inverse(dot(a, b))` was refused before the
      //    program ran.
      //
      // 5. An operand of unknown rank (`isUnknownRankType`: an untyped
      //    parameter, a `list`), beside an operand of unknown rank or a
      //    numeric operand of the other tiers (`isNumericDotOperand`), gives
      //    `number | vector | matrix`: the values that a product of numeric
      //    operands has. An arm of the union fits each parameter of `Dot`,
      //    so `dot(dot(S, n), n)` with untyped `S` and `n` is accepted, and
      //    the value is checked when the program runs. Typed `value`, it was
      //    an `incompatible-type` error before the program ran. As for
      //    `MatrixMultiply`, whose declared result is the same union, the
      //    claim holds for operands that are vectors and matrices of
      //    numbers. An operand of unknown rank can hold a value with no
      //    product (a tuple of strings, a tuple with a list coordinate
      //    beside a vector, a list of points beside a matrix), and the `Dot`
      //    then stays unevaluated; a list of points with an absent
      //    coordinate gives a list with `Missing`.
      //    Such a value is refused when a later operation checks it.
      //
      // 6. Everything else keeps the wide `value`: a matrix product whose
      //    inner extents are known and not equal, a vector
      //    paired with a broadcastable tuple, two tuples of different
      //    lengths, and above all a tuple with a component the engine cannot
      //    prove numeric. An undeclared symbol could be a string or a nested
      //    tuple, and claiming a number on such retractable evidence is how
      //    `Multiply` once mistyped a point list (Tycho item 158).
      type: ([a0, b0], { derive, engine }) => {
        if (!a0 || !b0)
          return BoxedType.forResult('value', engine._typeResolver);
        // An operand that may be a number or a vector (`number | vector<2>`,
        // an index into `g(x)` for `g(t) = [t, 2t]` and `x: any`) is read by
        // its other arms: the product of a number is an `incompatible-type`
        // error, a value no type holds.
        const a = withoutNumberArms(a0);
        const b = withoutNumberArms(b0);
        if (
          [a, b].every(
            (x) =>
              isNumericTupleOperand(x) ||
              (isSubtype(x.type, 'vector') && !isSubtype(x.type, 'matrix')) ||
              isRankFreeNumericListOperand(x)
          )
        )
          return BoxedType.forResult(
            innerProductType(a, b, derive) ?? 'number',
            engine._typeResolver
          );
        if (isBroadcastableTupleOperand(a) && isBroadcastableTupleOperand(b)) {
          const t = broadcastableInnerProductType(a, b, derive);
          if (t !== undefined)
            return BoxedType.forResult(t, engine._typeResolver);
        }
        // A list of points against a point, or against another list of
        // points. Each side contributes ONE point to the element product:
        // the element type of a point list, and the operand itself
        // otherwise. A mismatch in the number of points or in the width of
        // the points is `incompatible-dimensions`, which the evaluate
        // handler reports; the claim here stays `list<…>` either way.
        const listOfPoints = [a, b].map((d) =>
          isPointListNotPointOperand(d, engine)
        );
        if (listOfPoints[0] || listOfPoints[1]) {
          const points = [a, b].map((d, i) =>
            listOfPoints[i] ? pointListElementDescriptor(d) : d
          );
          if (
            points.every((d) => d !== undefined && isNumericTupleOperand(d))
          ) {
            const product =
              innerProductType(points[0]!, points[1]!, derive) ?? 'number';
            const list: Type = { kind: 'list', elements: product };
            // When every operand read as a list of points is a
            // `broadcastable<P>` of points, each may be one point, and the
            // product of two points is one number: the result is the
            // product or the list of products. Typed as the list alone, the
            // product of two points did not match its type.
            const mayBeOnePoint = [a, b].every(
              (d, i) => !listOfPoints[i] || isBroadcastablePointType(d.type)
            );
            return BoxedType.forResult(
              mayBeOnePoint
                ? reduceType({ kind: 'union', types: [product, list] })
                : list,
              engine._typeResolver
            );
          }
        }
        const product = matrixProductType(a, b);
        if (product !== undefined)
          return BoxedType.forResult(product, engine._typeResolver);
        // An operand of unknown rank, beside an operand of unknown rank or a
        // numeric operand (tier 5).
        if (
          [a, b].some((x) => isUnknownRankType(x.type)) &&
          [a, b].every(
            (x) => isUnknownRankType(x.type) || isNumericDotOperand(x)
          )
        )
          return BoxedType.forResult(
            DOT_OF_UNKNOWN_RANK_TYPE,
            engine._typeResolver
          );
        return BoxedType.forResult('value', engine._typeResolver);
      },
      // `Dot` is Mathematica's `.`: it reduces to the inner product for two
      // vectors and to the matrix product otherwise — exactly what
      // `MatrixMultiply` already computes.
      evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
        // An ABSENT operand — the `Missing` symbol, such as
        // the value of a restricted point or a restricted list of points
        // whose condition is false — answers the absence marker of the
        // codomain, read off the application's type (`absentScalarMarker`):
        // `NaN` for the product of two points, a number, and `Missing` for a
        // list of points, whose product is a list. The evaluation driver's
        // absence gate answers that same marker BEFORE this handler runs
        // (since 2026-09-25 it stands aside beside a collection operand for
        // a broadcastable operator only, and `Dot` is not one); this arm is
        // kept for a route that reaches the handler directly.
        if (ops.some((op) => isAbsentSymbol(op)))
          return absentScalarMarker(ce, expression);
        // A `Nothing` cell or coordinate is not a number (`nothingCell()`):
        // `Dot([1, Nothing], [1, 2])` and `Dot((1, Nothing), (1, 2))` are an
        // `incompatible-type` error. The error wins over an absent cell, as
        // it does for `Norm`.
        for (const op of ops) {
          const cell = nothingCell(op);
          if (cell !== undefined)
            return ce.typeError('number', cell.type, cell);
        }
        // A list of points that holds restricted or absent points
        // (`pointCellsDotProduct`).
        const cellwise = pointCellsDotProduct(ce, ops, numericApproximation);
        if (cellwise !== undefined) return cellwise;
        // Any other list that holds a restricted cell — a restricted VECTOR
        // whose cells have different conditions — is undecided until its
        // conditions are (`hasRestrictedCell`). `MatrixMultiply` below would
        // answer an `incompatible-type` error for it, because its cells are
        // not numbers.
        if (hasRestrictedCell(ops)) return undefined;
        // A vector with an ABSENT cell (`[1, Missing]`, the value of a
        // restricted cell whose condition is false): the product is
        // `Missing`, as `Norm((1, Missing))` and `Sum([1, Missing])` answer:
        // an operator over `Missing` gives `Missing`. Such a list used to be refused at
        // boxing, because its rank-free type `list<integer | missing>` did not
        // match `vector`; the validation now reads its length from the value
        // (`strippedMatchesParam`, `boxed-expression/validate.ts`) and admits
        // it, and `MatrixMultiply` below would answer an `incompatible-type`
        // error for a cell that is not a number. Unequal lengths are still
        // `incompatible-dimensions`, as they are for present vectors.
        //
        // Against a matrix, the product is a vector, not a number: the
        // absent cell is replaced by `NaN` and the matrix product is
        // computed, so `[1, Missing] · [[1, 2], [3, 4]]` is `[NaN, NaN]`, as
        // for the point `(1, Missing)` below. The matrix product also
        // checks the contraction dimension, which is not the number of
        // rows of a rectangular matrix.
        const isFlat = (op: Expression) =>
          isTuple(op) ||
          (isFunction(op, 'List') &&
            op.ops.every((x) => x.staticShape === undefined));
        if (
          ops.some(hasAbsentCell) &&
          ops.every((op) => !hasAbsentCell(op) || isFlat(op)) &&
          ops.some((op) => !isFlat(op))
        )
          return ce
            .function(
              'Dot',
              ops.map((op) =>
                isFunction(op, 'List') && hasAbsentCell(op)
                  ? ce.function(
                      'List',
                      op.ops.map((x) => (isAbsentSymbol(x) ? ce.NaN : x))
                    )
                  : op
              )
            )
            .evaluate({ numericApproximation });
        if (ops.some(hasAbsentCell)) {
          const counts = ops.map((op) => op.count);
          if (counts[0] !== counts[1])
            return ce.error(
              'incompatible-dimensions',
              `${counts[0]} vs ${counts[1]}`
            );
          return ce.Missing;
        }

        // Two empty lists. The values do not tell vectors from point lists,
        // so only the declared types of the operands can decide. A result
        // type that is not a number means two lists of points, whose product
        // is the empty list. Two operands declared as lists of numbers (not
        // the type `list<never>` of a written `[]`) are two vectors, whose
        // inner product is the empty sum, `0`. Otherwise nothing decides, and
        // the product stays symbolic. The tensor product below needs a shape
        // with a positive extent, so it cannot answer this case (CE-220).
        if (
          expression !== undefined &&
          ops.length === 2 &&
          ops.every((op) => isFunction(op, 'List') && op.nops === 0)
        ) {
          if (!expression.type.matches('number'))
            return ce.function('List', []);
          if (
            isFunction(expression) &&
            expression.ops.every(
              (op) =>
                op.type.matches('list<number>') &&
                !op.type.matches('list<never>')
            )
          )
            return ce.Zero;
          return undefined;
        }

        // A point list written as a tuple of coordinate lists — `(1, L)` with
        // `L` a list — has no tensor form `MatrixMultiply` accepts, so the
        // inner product is written out instead and left to the broadcast in
        // `Multiply` and `Add`. One inner product is produced per point.
        const pairs = pointListInnerProductPairs(ops);
        if (pairs !== undefined)
          return ce
            .function(
              'Add',
              pairs.map(([x, y]) => ce.function('Multiply', [x, y]))
            )
            .evaluate({ numericApproximation });

        // A LIST OF POINTS — `PointList(1, L)` with `L` a list, or a literal
        // `[(1, 2), (3, 4)]` — broadcasts: one inner product per point. A
        // list of points is not a tensor, so `MatrixMultiply` below would
        // either refuse it or read it as a matrix, whose product against a
        // point is a different answer in the `Dot(q, P)` and `Dot(P, Q)`
        // orders.
        const broadcast = pointListDotProduct(ce, ops, numericApproximation);
        if (broadcast !== undefined) return broadcast;
        // A point list the broadcast could not walk — a valueless operand, a
        // lazy one, or one whose coordinates are not numbers — stays
        // symbolic. `MatrixMultiply` below reads a nested collection as a
        // matrix, and a list of points is not one, so it would answer
        // `incompatible-type` on an application that is merely undecided.
        if (ops.some((op) => !isTuple(op) && isPointListValue(op)))
          return undefined;

        // A POINT with an ABSENT coordinate (`(1, Missing)`, the value of a
        // restricted coordinate whose condition is false) against a point or
        // a vector of the same width: the product is `Missing`, as
        // `Norm((1, Missing))` and the vector
        // `[1, Missing]` above answer. The lowering below requires a numeric
        // tuple, so without this the product stayed unevaluated. The other
        // operand must be a point or a flat list: against a matrix the
        // product is a vector, not a number, and the lowering below
        // substitutes `NaN` for the absent component.
        if (
          ops.some((op) =>
            isTuple(op)
              ? pointComponents(op)?.some((c) => isAbsentSymbol(c)) === true
              : false
          )
        ) {
          const widths = ops.map((op) =>
            isTuple(op)
              ? pointComponents(op)?.length
              : isFunction(op, 'List') &&
                  op.ops.every((x) => x.staticShape === undefined)
                ? op.nops
                : undefined
          );
          if (widths[0] !== undefined && widths[1] !== undefined) {
            if (widths[0] !== widths[1])
              return ce.error(
                'incompatible-dimensions',
                `${widths[0]} vs ${widths[1]}`
              );
            return ce.Missing;
          }
        }

        // A symbol with no value whose type admits a point (`X: any`, a
        // free `y`, `X: list<number> | tuple<real, real>`) is not yet a
        // vector or a matrix: `MatrixMultiply([1, 2], X)` gave an
        // `incompatible-type` error once `X := (3, 4)`, where a fresh
        // `Dot([1, 2], X)` is `11`. The product stays a `Dot`
        // (`mayHoldAPointLater()`).
        if (ops.some((op) => mayHoldAPointLater(op, false))) return undefined;

        // Lower each fixed numeric tuple operand to its component vector;
        // `MatrixMultiply` does not accept tuples (and supplies the
        // `incompatible-dimensions` check on unequal lengths). A tuple
        // operand that is not (yet) a provable numeric tuple with accessible
        // components — a symbolic point, or a point list like `(-6, n)` with
        // `n` a list — stays a symbolic `Dot`.
        const lowered: Expression[] = [];
        for (const op of ops) {
          if (isTuple(op)) {
            if (!isFunction(op) || !hasAccessibleComponents(op))
              return undefined;
            // An absent component is `NaN` in the product (a point against
            // a matrix gives a vector with `NaN` where that component
            // reaches); the present components must be numbers.
            if (op.ops.some((c) => isAbsentSymbol(c))) {
              if (!op.ops.every((c) => isAbsentSymbol(c) || isNumber(c)))
                return undefined;
              lowered.push(
                ce.function(
                  'List',
                  op.ops.map((c) => (isAbsentSymbol(c) ? ce.NaN : c))
                )
              );
              continue;
            }
            if (!isNumericTuple(op)) return undefined;
            lowered.push(ce.function('List', op.ops));
          } else lowered.push(op);
        }
        return ce.function('MatrixMultiply', lowered).evaluate();
      },
    }),

    HadamardProduct: withRangeRowsListed({
      examples: ['HadamardProduct([[1, 2], [3, 4]], [[5, 6], [7, 8]])'],
      description:
        'Hadamard (element-wise) product of two vectors or matrices of the same shape.',
      complexity: 8300,
      signature: '(matrix|vector, matrix|vector) -> matrix|vector',
      parameters: [
        {
          description: 'The first vector or matrix.',
          sample: '[1, 2]',
        },
        {
          description:
            'The second vector or matrix, of the same shape as the first.',
          sample: '[3, 4]',
        },
      ],
      // The product has the shape of its operands, and each cell is the
      // product of two cells (`matrixResultCellType()`, `'ring'`). The
      // handler declines when the ranks differ or two extents are known and
      // not equal: the evaluate handler answers `incompatible-dimensions`.
      type: ([a, b], context) => {
        const A = matrixOperandShape(a);
        const B = matrixOperandShape(b);
        if (A === undefined || B === undefined) return undefined;
        if (A.dims.length !== B.dims.length || A.dims.length > 2)
          return undefined;
        const dims: number[] = [];
        for (let i = 0; i < A.dims.length; i++) {
          const extent = commonExtent(A.dims[i], B.dims[i]);
          if (extent === undefined) return undefined;
          dims.push(extent);
        }
        return BoxedType.forResult(
          tensorType(
            matrixResultCellType(widerCellTier(A.tier, B.tier), 'ring'),
            dims
          ),
          context.engine._typeResolver
        );
      },
      // Provable declines only (both operands must be tensor values); success
      // is not cheaply decidable — see `canEnumerateTensorOperands`.
      canEnumerate: canEnumerateTensorOperands,
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const A = ops[0];
        const B = ops[1];

        // Both operands must be tensors of the same shape.
        if (!isTensorValue(A) || !isTensorValue(B)) return undefined;

        const aTensor = packTensor(ce, A);
        const bTensor = packTensor(ce, B);
        if (!aTensor || !bTensor) return undefined;

        const shapeA = A.shape;
        const shapeB = B.shape;
        if (
          shapeA.length !== shapeB.length ||
          shapeA.some((d, i) => d !== shapeB[i])
        )
          return ce.error(
            'incompatible-dimensions',
            `${shapeA.join('x')} vs ${shapeB.join('x')}`
          );

        // Element-wise product (reuses the tensor field's broadcast multiply).
        return aTensor.multiply(bTensor).expression;
      },
    }),

    MatrixRank: withCallCells({
      examples: [
        'MatrixRank([[1, 2], [2, 4]])',
        'MatrixRank([[1, 2], [3, 4]], {modulus: 2})',
      ],
      description:
        'Rank of a matrix (number of linearly independent rows/columns). With the option `{modulus: p}` the rank is over the integers modulo the prime `p`.',
      complexity: 8200,
      signature: '(value, options: dictionary?) -> integer',
      parameters: [
        {
          description:
            'The matrix whose independent rows are counted; a vector is read as a matrix of one row.',
          sample: '[[1, 2], [2, 4]]',
        },
        MODULUS_OPTIONS_DOC,
      ],
      sgn: (): Sign => 'non-negative',
      evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
        const modular = modularOperands(
          ce,
          'MatrixRank',
          ops,
          numericApproximation,
          expression
        );
        if (modular !== undefined && 'value' in modular) return modular.value;

        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, modular?.matrix ?? ops[0]);
        if (op === undefined) return undefined;

        if (modular !== undefined) {
          const reduced = modularRref(ce, op, modular.modulus);
          if (reduced === undefined || !('pivotCols' in reduced))
            return reduced;
          return ce.number(reduced.pivotCols.length);
        }

        // Rank of a scalar map x ↦ a·x: 1 if non-zero, 0 if zero.
        if (op.isNumber) return ce.number(op.isSame(0) ? 0 : 1);

        if (!isTensorValue(op)) return undefined;

        const shape = op.shape;
        if (shape.length > 2) return ce.error('expected-matrix', op.toString());

        // Interpret a vector as a 1×n matrix (linear form), as `Kernel` does.
        const rowCount = shape.length === 1 ? 1 : shape[0];
        const columnCount = shape.length === 1 ? shape[0] : shape[1];

        // Exact path: for an exact integer/rational matrix, the rank is the
        // number of pivots in the exact RREF (no tolerance ambiguity).
        const rationalMatrix = tensorToRationalMatrix(
          op,
          rowCount,
          columnCount
        );
        if (rationalMatrix) {
          const { pivotCols } = exactRationalRref(rationalMatrix);
          return ce.number(pivotCols.length);
        }

        const matrix = tensorToNumericMatrix(op, rowCount, columnCount);
        if (matrix) {
          // Rank–nullity theorem: rank = (number of columns) − dim(kernel).
          const nullity = nullSpaceBasis(matrix).length;
          return ce.number(columnCount - nullity);
        }

        // Full rank of a matrix of free symbols (`[[a, b], [c, d]]`).
        const full = genericFullRank(op, rowCount, columnCount);
        if (full !== undefined) return full;

        // Symbolic path: entries could not be reduced to numbers (e.g. a
        // matrix of trig functions). Use the symbolic determinant to decide
        // full rank vs. rank-deficiency for a small square matrix. Stay
        // conservative: only conclude when the simplified determinant is
        // literally 0 or a literal nonzero constant; otherwise return
        // undefined (stay symbolic), as before.
        if (rowCount !== columnCount || rowCount < 2 || rowCount > 3)
          return undefined;

        let det = ce.function('Determinant', [op]).evaluate().simplify();
        // A trig determinant may be identically zero yet only collapse under
        // TrigReduce (which normalizes products/powers of trig to a linear
        // combination of multiple-angle terms), which simplify() does not
        // apply. Fall back to it before giving up on a zero determinant.
        if (!det.isSame(0)) {
          const reduced = ce.function('TrigReduce', [det]).evaluate();
          if (reduced.isSame(0)) det = reduced;
        }

        if (det.isSame(0)) {
          // Rank-deficient. Reaching the symbolic path guarantees at least
          // one non-numeric entry (a numeric — incl. all-zero — matrix takes
          // the rational/numeric paths above), so the matrix is not the zero
          // matrix and its rank is ≥ 1. For a 2×2 that pins the rank at 1;
          // for a 3×3 the rank could be 1 or 2, which the determinant alone
          // cannot distinguish, so stay symbolic.
          if (rowCount === 2) return ce.number(1);
          return undefined;
        }

        // A literal nonzero determinant ⇒ full rank. A symbolic (non-literal)
        // nonzero determinant is left undetermined.
        if (isNumber(det)) return ce.number(rowCount);
        return undefined;
      },
    }),

    IsSquareMatrix: {
      examples: ['IsSquareMatrix([[1, 2], [3, 4]])'],
      description: 'Whether the value is a square matrix.',
      complexity: 8200,
      signature: '(value) -> boolean',
      parameters: [
        {
          description:
            'The value to test; a value that is not a matrix gives `False`.',
          sample: '[[1, 2], [3, 4]]',
        },
      ],
      evaluate: ([m], { engine: ce }) => {
        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, m);
        if (op === undefined) return undefined;
        // Structural predicate (no numeric kernel): packStructural admits
        // any shape-regular list — a square color matrix IS square.
        const opTensor = packStructural(ce, op);
        if (!opTensor) return ce.False;
        return opTensor.isSquare ? ce.True : ce.False;
      },
    },

    IsSymmetric: {
      examples: ['IsSymmetric([[1, 2], [2, 3]])'],
      description: 'Whether the matrix is symmetric (A equals its transpose).',
      complexity: 8200,
      signature: '(value) -> boolean',
      parameters: [
        {
          description:
            'The value to test; a value that is not a square matrix gives `False`.',
          sample: '[[1, 2], [2, 3]]',
        },
      ],
      evaluate: ([m], { engine: ce }) => {
        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, m);
        if (op === undefined) return undefined;
        // Structural predicate (no numeric kernel): packStructural admits
        // any shape-regular list — a square color matrix IS square.
        const opTensor = packStructural(ce, op);
        if (!opTensor) return ce.False;
        return opTensor.isSymmetric ? ce.True : ce.False;
      },
    },

    IsDiagonal: {
      examples: ['IsDiagonal([[1, 0], [0, 5]])'],
      description:
        'Whether the matrix is diagonal (all off-diagonal entries are zero).',
      complexity: 8200,
      signature: '(value) -> boolean',
      parameters: [
        {
          description:
            'The value to test; a value that is not a square matrix gives `False`.',
          sample: '[[1, 0], [0, 5]]',
        },
      ],
      evaluate: ([m], { engine: ce }) => {
        // A lazy matrix or a `Range` row is listed (`listedLazyMatrix`).
        const op = listedLazyMatrix(ce, m);
        if (op === undefined) return undefined;
        // Structural predicate (no numeric kernel): packStructural admits
        // any shape-regular list — a square color matrix IS square.
        const opTensor = packStructural(ce, op);
        if (!opTensor) return ce.False;
        return opTensor.isDiagonal ? ce.True : ce.False;
      },
    },

    Cross: withCallCells({
      examples: ['Cross([1, 0, 0], [0, 1, 0])'],
      description: 'Cross product of two 3-vectors.',
      complexity: 8300,
      // Numeric tuples (points in ℝ³, incl. a `PointList` row) are accepted
      // alongside vectors, exactly as `Dot` accepts them: the two classic
      // vector products must agree on what a vector is. The bare `tuple`
      // param does the admission (the `Norm` pattern — the type language has
      // no variadic tuple) and the handler narrows to provable numeric
      // 3-tuples.
      //
      // The result has the KIND of the operands: two POINTS give a point
      // (`tuple<number, number, number>`), so the cross product of two
      // points adds to a point — the Frenet frame of a space curve,
      // `F_2(t) = F_1(t) × F_0(t)` drawn as `sin(θ)·F_2 + cos(θ)·F_1 − f`,
      // is a point at every step (user-ruled 2026-09-13, from the audit
      // document `frthw0ihk5`, whose rows answered three type errors while
      // the result was a list). Two lists, or a list beside a point, give a
      // list, as before.
      signature: '(vector|tuple, vector|tuple) -> vector | tuple',
      parameters: [
        {
          description: 'The first vector, of three elements.',
          sample: '[1, 0, 0]',
        },
        {
          description: 'The second vector, of three elements.',
          sample: '[0, 1, 0]',
        },
      ],
      // An ABSENT operand is admitted, as it is for `Dot`: the value of a
      // restricted point `P {c}` is absent when the condition is false, and
      // the product is then absent too (see the evaluate handler). The
      // derived policy of this signature is `pass-through`, which refused
      // `Cross(Missing, (1, 1, 1))` with an `incompatible-type` error. With
      // `propagate`, the `missing` arm of an operand is stripped before the
      // type handler reads it, and the type of the application gains a
      // `missing` arm: `Cross((1, 2, 3) {0 < t}, (1, 1, 1))` is typed
      // `missing | tuple<number, number, number>`.
      missingBehavior: 'propagate',
      // A restricted operand `P {c}` whose condition is not decided moves
      // out of the application: `Cross((1, 2, 3) {0 < t}, (1, 1, 1))` is
      // `(-1, 2, -1) {0 < t}` (`threadsConditionals`, see
      // `types-definitions.ts`).
      threadsConditionals: true,
      // The type describes the SUCCESS (`docs/ERROR-MODEL.md`): a cross
      // product of two points succeeds only as a numeric 3-point, so two
      // point-shaped operands — the bare `tuple`, a parameterized tuple, a
      // union of tuples, or a symbol holding a point — type the point
      // whatever their components are. A `Cross` that stays symbolic (a
      // component that is a collection, an unbound symbol) is not a success
      // and contradicts nothing.
      type: ([a, b], { engine }) =>
        BoxedType.forResult(
          engine.type(
            a !== undefined &&
              b !== undefined &&
              isPointOperand(a, engine) &&
              isPointOperand(b, engine)
              ? 'tuple<number, number, number>'
              : 'vector'
          ),
          engine._typeResolver
        ),
      // Provable declines only (both operands must be tensor values); success
      // also requires two 3-vectors — see `canEnumerateTensorOperands`.
      canEnumerate: canEnumerateTensorOperands,
      evaluate: (ops, { engine: ce, expression }) => {
        // An ABSENT operand — the `Missing` symbol, such as
        // the value of a restricted point whose condition is false — makes
        // the product absent, `Missing`, beside a point or a list: the
        // evaluation driver's absence gate answers the marker of the codomain
        // before this handler runs (user decision 2026-09-25, every
        // collection operator); this arm is the same answer for a route that
        // reaches the handler directly. (Before, the driver stood aside beside
        // a list operand and this handler answered `[NaN, NaN, NaN]`.)
        if (ops.some((op) => isAbsentSymbol(op)))
          return absentScalarMarker(ce, expression);
        // A restricted point or vector whose condition is not decided moved
        // its condition out before this handler ran (`threadsConditionals`).
        // A list whose cells have different conditions is undecided until
        // they are (`hasRestrictedCell`).
        if (hasRestrictedCell(ops)) return undefined;
        // A vector with an absent CELL (`[1, Missing, 3]`) answers as an absent
        // operand does above: one absent cell per component, `NaN`. Such a
        // list used to be refused at boxing (rank-free `list<integer | missing>`
        // did not match `vector`); the validation now reads its length from
        // the value (`strippedMatchesParam`, `boxed-expression/validate.ts`).
        // A length other than 3 is still `incompatible-dimensions`, as it is
        // for present vectors.
        if (ops.some(hasAbsentCell)) {
          const counts = ops.map((op) => op.count);
          if (counts.some((n) => n !== 3))
            return ce.error(
              'incompatible-dimensions',
              `${counts[0]} vs ${counts[1]}`
            );
          return ce.function('List', [ce.NaN, ce.NaN, ce.NaN]);
        }
        const [a, b] = ops;
        // Two points answer a point; any list operand answers a list.
        const head = isTuple(a) && isTuple(b) ? 'Tuple' : 'List';
        // Lower each fixed numeric tuple operand to its component vector,
        // exactly as `Dot` does. A tuple operand that is not (yet) a
        // provable numeric tuple with accessible components — a symbolic
        // point, or a point list like `(-6, n)` with `n` a list — stays a
        // symbolic `Cross`.
        const lower = (op: Expression): Expression | undefined => {
          if (!isTuple(op)) return op;
          if (
            !isFunction(op) ||
            !hasAccessibleComponents(op) ||
            !isNumericTuple(op)
          )
            return undefined;
          return ce.function('List', op.ops);
        };
        const A = lower(a);
        const B = lower(b);
        if (A === undefined || B === undefined) return undefined;
        if (!isTensorValue(A) || !isTensorValue(B)) return undefined;
        const aTensor = packTensor(ce, A);
        const bTensor = packTensor(ce, B);
        if (!aTensor || !bTensor) return undefined;
        if (
          A.shape.length !== 1 ||
          A.shape[0] !== 3 ||
          B.shape.length !== 1 ||
          B.shape[0] !== 3
        )
          return ce.error(
            'incompatible-dimensions',
            'cross product requires two 3-vectors'
          );

        const a1 = tensorCellExpression(
          ce,
          aTensor.at(1) ?? ce.Zero,
          aTensor.holdsFloat
        );
        const a2 = tensorCellExpression(
          ce,
          aTensor.at(2) ?? ce.Zero,
          aTensor.holdsFloat
        );
        const a3 = tensorCellExpression(
          ce,
          aTensor.at(3) ?? ce.Zero,
          aTensor.holdsFloat
        );
        const b1 = tensorCellExpression(
          ce,
          bTensor.at(1) ?? ce.Zero,
          bTensor.holdsFloat
        );
        const b2 = tensorCellExpression(
          ce,
          bTensor.at(2) ?? ce.Zero,
          bTensor.holdsFloat
        );
        const b3 = tensorCellExpression(
          ce,
          bTensor.at(3) ?? ce.Zero,
          bTensor.holdsFloat
        );

        return ce
          .function(head, [
            a2.mul(b3).sub(a3.mul(b2)),
            a3.mul(b1).sub(a1.mul(b3)),
            a1.mul(b2).sub(a2.mul(b1)),
          ])
          .evaluate();
      },
    }),

    MatrixPower: withRangeRowsListed({
      examples: ['MatrixPower([[1, 1], [1, 0]], 10)'],
      description:
        'Square matrix raised to a power. Integer powers are the repeated ' +
        'matrix product; a half-integer power (e.g. 1/2) of an exact 2×2 ' +
        'positive-semidefinite matrix is the principal matrix square root.',
      complexity: 8300,
      // The exponent is a REAL: `A^z` for a complex `z` has no closed form
      // here, and the handler used to read `exponent.re`, so `MatrixPower(A,
      // i)` silently returned the identity (`i.re` is 0). `real` also puts
      // the infinities out of the domain — `A^{+oo}` has no value — so each
      // of those is now an `incompatible-type` error at boxing. The NaN
      // policy is `reject` in both slots (the derived default for this
      // carrier, spelled out): the result is a matrix, so a NaN cannot speak
      // the codomain's vocabulary. Ruling recorded in the linear-algebra
      // scalars record of
      // `docs/plans/2026-08-30-error-model-implementation.md`.
      signature: '(matrix, real) -> matrix',
      parameters: [
        {
          description: 'The square matrix to raise to a power.',
          sample: '[[1, 1], [1, 0]]',
        },
        {
          description:
            'The exponent: 0 gives the identity matrix, and a negative integer a power of the inverse, with the error of `Inverse` for a singular matrix.',
          sample: '10',
        },
      ],
      nanBehavior: 'reject',
      // A power of a square matrix keeps its shape, and its element type
      // follows from the element type of the operand and from what is known
      // about the exponent (`squareMatrixPowerType`): with `m` declared
      // `matrix<integer^(2x2)>`, `MatrixPower(m, 2)` is
      // `matrix<integer^(2x2)>`, and `MatrixPower(m, -2)` is
      // `matrix<real^(2x2)>`. A non-square operand or an operand of
      // unknown rank keeps the declared `matrix`.
      type: ([m, exponent], context) =>
        squareMatrixPowerType(
          m,
          exponent === undefined
            ? 'any'
            : isSubtype(exponent.type, nonNegativeRangeType('integer'))
              ? 'non-negative-integer'
              : isSubtype(exponent.type, 'integer')
                ? 'integer'
                : 'any',
          context
        ),
      evaluate: (
        [mat, exponent],
        { engine: ce, numericApproximation, expression }
      ) => {
        const A = mat;
        // A matrix with a zero extent (`[[], []]`) has no cell, and the tensor
        // kernels decline it (`isTensorValue`). One that is not square is
        // refused as a 2×3 matrix is, so that `[[], []]^2` gives the error
        // that `B^2` built before `B` holds `[[], []]` gives
        // (`isNonSquareMatrixPower()`).
        const zeroShape = tensorShape(A);
        if (
          zeroShape?.length === 2 &&
          zeroShape.includes(0) &&
          zeroShape[0] !== zeroShape[1]
        )
          return ce.error('expected-square-matrix', A.toString());
        // `MatrixPower(MatrixPower(B, m), n)` with positive integers `m` and
        // `n` is the product of `m·n` factors `B`, so it is
        // `MatrixPower(B, m·n)`. This applies when `B` has no value, so that
        // the inner power stays symbolic. A zero or negative exponent is
        // left as it is.
        if (
          isFunction(A, 'MatrixPower') &&
          isNumber(A.op2) &&
          A.op2.isExact &&
          A.op2.isInteger === true &&
          A.op2.re > 0 &&
          isNumber(exponent) &&
          exponent.isExact &&
          exponent.isInteger === true &&
          exponent.re > 0
        )
          return ce.function('MatrixPower', [A.op1, A.op2.mul(exponent)]);
        if (!isTensorValue(A)) return undefined;
        const aTensor = packTensor(ce, A, { numeric: numericApproximation });
        if (!aTensor) return undefined;
        if (!aTensor.isSquare)
          return ce.error('expected-square-matrix', A.toString());

        const size = A.shape[0];
        const n = exponent.re;
        if (n === undefined) return undefined;

        // Half-integer exponent p/2 (p odd): principal matrix square root
        // A^{1/2}, then raise to the odd integer p. Only for exact 2×2
        // positive-semidefinite matrices, where the closed form stays exact.
        if (!Number.isInteger(n)) {
          // `p`, the numerator of a half-integer exponent `p/2`, or
          // `undefined` when the exponent is not a half-integer at all.
          //
          // An EXACT exponent is read through its exact numerator and
          // denominator, because `n` is a ROUNDED double and rounding
          // invents half-integers that are not there: `(2^54 + 1)/2^55` is
          // not 1/2, yet it reads back as exactly 0.5.
          //
          // An INEXACT exponent has no exact pair to read — the denominator
          // of the float `0.5` is 1, not 2 — so the test there is that
          // doubling it gives an integer. That is the route a float literal
          // takes, and the route every exponent takes under `.N()`, where
          // the driver numericizes the operands before the handler sees
          // them; without it `MatrixPower([[4, 0], [0, 9]], 1/2).N()` stayed
          // inert where its `evaluate()` answered `[[2, 0], [0, 3]]`.
          //
          // Neither test has a tolerance: inventing a nearby in-domain
          // exponent for `2.4999999` would be a silent coercion. Any other
          // non-integer exponent has no closed form here and stays inert.
          let p: number | undefined;
          if (isNumber(exponent) && exponent.isExact) {
            const den = exponent.denominator?.re;
            const num = exponent.numerator?.re;
            if (den === 2 && num !== undefined && Number.isInteger(num))
              p = num;
          } else if (Number.isInteger(2 * n)) p = 2 * n;
          if (p === undefined) return undefined;
          if (size !== 2) return undefined;
          // `matrixSqrt2x2Exact` needs exact rational entries, and under
          // `.N()` the matrix operand reaching this handler has already been
          // turned into floats, so it would decline there. The
          // un-numericized node is available on the handler options
          // (`EvaluateHandlerOptions.expression`): re-evaluate its matrix
          // operand EXACTLY, compute the root from that, and float the
          // result at the end. The exact re-evaluation is what unwraps a
          // `Matrix(…)` node into the plain `List` of lists this needs. It
          // is not evaluated again when that could give another matrix
          // (`Random()`, a host function; `exactOperandUnderN()`). For a written
          // operand that is not pure, `expression` already holds its exact
          // value. That value is pure, except when a call in it stayed
          // unevaluated: there is then no root.
          let root = matrixSqrt2x2Exact(A, ce);
          if (root === undefined && numericApproximation) {
            const exact = exactOperandUnderN(expression, 2, 0);
            if (exact !== undefined) root = matrixSqrt2x2Exact(exact, ce);
          }
          if (root === undefined) return undefined;
          if (p === 1) return numericApproximation ? root.N() : root;
          // (√A)^p reuses the integer branch (including the negative case).
          const power = ce
            .function('MatrixPower', [root, ce.number(p)])
            .evaluate({ numericApproximation });
          // A negative power of a singular root: the error names the
          // operand as written, not its root.
          if (isFunction(power, 'Error'))
            return (
              singularMatrixError(ce, A, expression, numericApproximation) ??
              power
            );
          return power;
        }

        if (n === 0)
          return libraryFunction(ce, 'IdentityMatrix', [
            ce.number(size),
          ]).evaluate();

        // The positive power A^|n| by exponentiation by squaring: O(log |n|)
        // matrix products, each through `MatrixMultiply`, so the result
        // stays exact for symbolic and rational entries and the loop does
        // not scale with the operand VALUE. The exponent cap bounds the
        // growth of the exact entries (`[[2]]^n` has n·log₁₀2 digits); past
        // it the power stays symbolic. The products and the inverse are those
        // of the library, also where a program defines its own
        // `MatrixMultiply` or `Inverse`.
        if (Math.abs(n) > MAX_MATRIX_POWER_EXPONENT) return undefined;
        const times = (x: Expression, y: Expression): Expression =>
          libraryFunction(ce, 'MatrixMultiply', [x, y]).evaluate();
        // `n` is a nonzero integer here, so its lowest set bit assigns
        // `result` on the first pass through the loop.
        let result: Expression | undefined;
        let base: Expression = A;
        for (let e = Math.abs(n); e > 0; e = Math.floor(e / 2)) {
          if (e % 2 === 1)
            result = result === undefined ? base : times(result, base);
          if (e > 1) base = times(base, base);
        }
        result = result!;

        // Negative exponent: A^{-n} = (A^n)^{-1}. Inverting the final result
        // (rather than threading the inverse back through MatrixMultiply, whose
        // signature rejects the inverse's `list<list<…>>` type) keeps this
        // exact and well-typed. Under `.N()` the inverse is computed as a
        // numeric approximation too: the product of integer entries is still
        // exact, and an exact inverse of it has rational entries. A^n is
        // singular when A is, so with no inverse the `singular-matrix` error
        // is decided from the operand of `MatrixPower`: under `N()` the
        // operand of `Inverse` is already rounded (`singularMatrixError()`).
        if (n < 0) {
          const inverse = libraryFunction(ce, 'Inverse', [result]).evaluate({
            numericApproximation,
          });
          if (isTensorValue(inverse)) return inverse;
          return (
            singularMatrixError(ce, A, expression, numericApproximation) ??
            (isFunction(inverse, 'Inverse') ? inverse : undefined)
          );
        }
        return result;
      },
    }),

    MatrixExp: withRangeRowsListed({
      examples: [
        'MatrixExp([[0, 1], [-1, 0]])',
        'MatrixExp(t * [[0, 1], [-1, 0]])',
        'N(MatrixExp([[1, 2, 0], [0, 1, 1], [1, 0, 1]]))',
      ],
      description:
        'Matrix exponential e^A of a square matrix: the sum of the series ' +
        'Σ A^k/k!. `Exp` of a matrix is the exponential of each element, ' +
        'not this. The value is exact for a diagonal matrix and for a ' +
        'triangular matrix with equal diagonal entries; and, for a matrix ' +
        'of rational numbers (complex ones included, as 1 + i/2) or an ' +
        'expression times one (e^(tA)), for a 2×2 ' +
        'matrix, a triangular matrix with distinct diagonal entries, and a ' +
        'nilpotent matrix plus a multiple of the identity. Any other matrix ' +
        'of numbers has a value under `N`, computed in machine precision.',
      complexity: 8300,
      signature: '(matrix) -> matrix',
      parameters: [
        {
          description:
            'The square matrix; a matrix that is not square gives an error.',
          sample: '[[0, 1], [-1, 0]]',
        },
      ],
      // The result has the shape of the operand. Its cells are `number`
      // (`squareMatrixPowerType` with the exponent `'any'`): the
      // exponential of a real matrix is real, but an entry can overflow to
      // `+∞`, and a complex matrix gives complex entries.
      type: ([m], context) => squareMatrixPowerType(m, 'any', context),
      evaluate: ([mat], { engine: ce, numericApproximation, expression }) => {
        // A matrix with a zero extent is refused as `MatrixPower` refuses it.
        const zeroShape = tensorShape(mat);
        if (
          zeroShape?.length === 2 &&
          zeroShape.includes(0) &&
          zeroShape[0] !== zeroShape[1]
        )
          return ce.error('expected-square-matrix', mat.toString());
        if (!isTensorValue(mat)) return undefined;
        const packed = packTensor(ce, mat);
        if (!packed) return undefined;
        if (!packed.isSquare)
          return ce.error('expected-square-matrix', mat.toString());
        const n = mat.shape[0];

        if (!numericApproximation)
          return (
            exactMatrixExp(ce, mat, n) ??
            numericMatrixExp(ce, mat, n, numericApproximation)
          );

        // Under `.N()` the driver has turned the exact entries of the
        // operand into floats, and the exact routes need exact entries. As
        // for the square root of `MatrixPower`, the operand is evaluated
        // again exactly from the un-numericized node, and the exact value
        // is approximated at the end: it has the working precision, where
        // the numeric route has machine precision. It is not evaluated
        // again when that could give another matrix (`Random()`, a host
        // function; `exactOperandUnderN()`).
        const exact = exactOperandUnderN(expression, 1, 0);
        if (
          exact !== undefined &&
          isTensorValue(exact) &&
          exact.shape.length === 2 &&
          exact.shape[0] === n &&
          exact.shape[1] === n
        ) {
          const result = exactMatrixExp(ce, exact, n);
          if (result !== undefined) return result.N();
        }
        return numericMatrixExp(ce, mat, n, numericApproximation);
      },
    }),

    CharacteristicPolynomial: withRangeRowsListed({
      examples: ['CharacteristicPolynomial([[2, 1], [1, 2]], x)'],
      description:
        'Characteristic polynomial det(x·I − A) of a square matrix (monic).',
      complexity: 8700,
      // The variable is accepted as `any` (not `symbol`): an undeclared symbol
      // is inferred to have a numeric type, which would fail a `symbol`
      // signature check. The evaluate handler validates it with `isSymbol`.
      signature: '(matrix, variable: any?) -> expression',
      parameters: [
        {
          description: 'The square matrix.',
          sample: '[[2, 1], [1, 2]]',
        },
        {
          description: 'The variable of the polynomial; by default, `x`.',
          sample: 't',
        },
      ],
      // The characteristic polynomial of a square matrix of numbers is a
      // polynomial in a numeric variable, so it is a `number`. This also
      // holds for an `unknown` variable (the default `x` when it is not
      // declared), whose arithmetic is typed `number`. The handler declines
      // for a variable whose type is not a number, which goes through
      // `Determinant`, for a matrix that is not square, and for cells
      // outside the number tiers (a symbolic or NaN cell).
      type: ([mat, variable], context) => {
        if (
          variable !== undefined &&
          variable.type !== 'unknown' &&
          !(
            isSubtype(variable.type, 'number') &&
            !isSubtype(variable.type, 'never')
          )
        )
          return undefined;
        const operand = matrixOperandShape(mat);
        if (operand === undefined) return undefined;
        if (squareMatrixExtent(operand.dims) === undefined) return undefined;
        return BoxedType.forResult('number', context.engine._typeResolver);
      },
      evaluate: ([mat, variable], { engine: ce }) => {
        const A = mat;
        if (!isTensorValue(A)) return undefined;
        const aTensor = packTensor(ce, A);
        if (!aTensor) return undefined;
        if (!aTensor.isSquare)
          return ce.error('expected-square-matrix', A.toString());

        const x = variable && isSymbol(variable) ? variable : ce.symbol('x');
        const n = A.shape[0];

        // Build x·I − A symbolically, then take its determinant (which already
        // returns an expanded polynomial for symbolic entries).
        const rows: Expression[] = [];
        for (let i = 0; i < n; i++) {
          const row: Expression[] = [];
          for (let j = 0; j < n; j++) {
            const entry = tensorCellExpression(
              ce,
              aTensor.at(i + 1, j + 1) ?? ce.Zero,
              aTensor.holdsFloat
            );
            row.push(i === j ? x.sub(entry) : entry.neg());
          }
          rows.push(ce.function('List', row));
        }
        // The determinant is taken from a tensor packed by shape, not
        // through `Determinant(...)`. The variable is accepted as `any`, so
        // an entry such as `x − a` has the type `unknown`, the list is not
        // typed `matrix`, and `Determinant` declined: the characteristic
        // polynomial of `[[a, b], [c, d]]` stayed `Determinant([[x − a, −b],
        // [−c, x − d]])`. Packing by shape is safe here: each cell is the
        // variable minus a cell of `A`, which `packTensor` accepted above.
        // A variable with a known type that is not a number (a list, a
        // string) keeps the route through `Determinant`, which gives a type
        // error: `L − 1` for a list `L` is a list, not a cell.
        if (!x.type.isUnknown && !x.type.matches('number'))
          return ce
            .function('Determinant', [ce.function('List', rows)])
            .evaluate();
        const xIminusA = packStructural(ce, ce.function('List', rows));
        const det = xIminusA?.determinant();
        return det === undefined
          ? undefined
          : foldInexactTerms(xIminusA!.field.expression(det));
      },
    }),

    RowReduce: withRangeRowsListed({
      examples: [
        'RowReduce([[1, 2, 3], [4, 5, 6]])',
        'RowReduce([[2, 3, 1], [4, 1, 3]], {modulus: 5})',
      ],
      description:
        'Return the reduced row echelon form (RREF) of a matrix. With the option `{modulus: p}` the elimination is over the integers modulo the prime `p`, and the entries of the result are from 0 to `p - 1`.',
      complexity: 8200,
      signature: '(matrix, options: dictionary?) -> matrix',
      parameters: [
        {
          description:
            'The matrix to reduce, of any shape; exact entries give an exact result.',
          sample: '[[1, 2, 3], [4, 5, 6]]',
        },
        MODULUS_OPTIONS_DOC,
      ],
      // The reduced row echelon form has the shape of the operand. A matrix
      // with a float entry (also an entry typed `integer`, such as
      // `1.5e308`) is reduced in machine precision, where an overflow gives
      // NaN (`matrixResultCellType()`, `'numeric'`), so the cells are
      // `number`.
      type: ([m], context) =>
        matrixMapType(m, 'numeric', (dims) => dims, context),
      evaluate: (ops, { engine: ce, numericApproximation, expression }) => {
        const modular = modularOperands(
          ce,
          'RowReduce',
          ops,
          numericApproximation,
          expression
        );
        if (modular !== undefined && 'value' in modular) return modular.value;

        // Under `N()` the matrix can be the operand as written, evaluated
        // again (`modularOperands()`): its `Range` rows and a lazy view are
        // listed as the wrapper `withRangeRowsListed()` lists the operand.
        const op =
          modular === undefined
            ? ops[0]
            : rangeRowsAsMatrix(ce, modular.matrix, parseType('matrix'));
        if (op === undefined) return undefined;
        if (!op.isValid) return op;
        if (!isTensorValue(op)) return undefined;

        const shape = op.shape;
        if (shape.length !== 2)
          return ce.error('expected-matrix', op.toString());

        if (modular !== undefined) {
          const reduced = modularRref(ce, op, modular.modulus);
          if (reduced === undefined || !('pivotCols' in reduced))
            return reduced;
          return ce.expr([
            'List',
            ...reduced.matrix.map((row) =>
              ce.expr(['List', ...row.map((x) => ce.number(x))])
            ),
          ]);
        }

        // Exact path: when every entry is an exact integer/rational, compute
        // the RREF with exact rational arithmetic (fraction pivoting) so the
        // result is free of the float artifacts (…2.999…) that a numeric
        // Gaussian elimination introduces. Floats-in → numeric path unchanged.
        const rationalMatrix = tensorToRationalMatrix(op, shape[0], shape[1]);
        if (rationalMatrix) {
          const { matrix: reduced } = exactRationalRref(rationalMatrix);
          return ce.expr([
            'List',
            ...reduced.map((row) =>
              ce.expr(['List', ...row.map(([n, d]) => ce.number([n, d]))])
            ),
          ]);
        }

        const matrix = tensorToNumericMatrix(op, shape[0], shape[1]);
        if (!matrix) return undefined;

        const { matrix: reduced } = rref(matrix);
        return ce.expr([
          'List',
          ...reduced.map((row) =>
            ce.expr(['List', ...row.map((value) => ce.number(ce.chop(value)))])
          ),
        ]);
      },
    }),

    // Diagonal can be used to:
    // 1. Create a diagonal matrix from a vector
    // 2. Extract the diagonal from a matrix as a vector
    // 3. For a scalar, return the scalar (or could create 1x1 matrix)
    Diagonal: withCallCells({
      examples: ['Diagonal([[1, 2], [3, 4]])', 'Diagonal([1, 2, 3])'],
      description: 'Extract a matrix diagonal or build a diagonal matrix.',
      complexity: 8200,
      signature: '(value) -> value',
      parameters: [
        {
          description:
            'A matrix, whose diagonal is returned, or a vector, which gives the diagonal matrix of its elements; a number is returned as is.',
          sample: '[1, 2, 3]',
        },
      ],
      // - A number is returned as is, so the result has its type.
      // - A vector of n cells gives the n×n matrix with these cells on the
      //   diagonal and the integer 0 elsewhere. The cell tier is kept
      //   (`matrixResultCellType()`, `'copy'`). The handler declines for a
      //   vector of unknown length and for n² > `MAX_SIZE_EAGER_TENSOR`:
      //   that matrix is a lazy `Tabulate`, typed `list<list<…>>`.
      // - An m×n matrix gives the vector of its min(m, n) diagonal cells.
      // Another operand declines, and the declared `value` applies.
      type: ([x], context) => {
        if (x === undefined || isSubtype(x.type, 'never')) return undefined;
        if (isSubtype(x.type, 'number'))
          return BoxedType.forResult(x.type, context.engine._typeResolver);
        const operand = matrixOperandShape(x);
        if (operand === undefined) return undefined;
        const cell = matrixResultCellType(operand.tier, 'copy');
        const { dims } = operand;
        if (dims.length === 1) {
          const n = dims[0];
          if (n < 0 || n * n > MAX_SIZE_EAGER_TENSOR) return undefined;
          return BoxedType.forResult(
            tensorType(cell, [n, n]),
            context.engine._typeResolver
          );
        }
        if (dims.length !== 2) return undefined;
        const [rows, columns] = dims;
        return BoxedType.forResult(
          tensorType(cell, [
            rows >= 0 && columns >= 0 ? Math.min(rows, columns) : -1,
          ]),
          context.engine._typeResolver
        );
      },
      evaluate: (ops, { engine: ce }) => {
        // A finite lazy collection (a comprehension of rows) is listed, as
        // for `Transpose`.
        let op0 = ops[0];
        if (
          !isString(op0) &&
          !isTensorValue(op0) &&
          isFiniteIndexedCollection(op0)
        )
          op0 = ce.function('List', [...op0.each()]);
        // A `Range` row is a row of its integers (`listedLazyRows`).
        const op1 = listedLazyRows(ce, op0);
        if (op1 === undefined) return undefined;

        // Scalar → return as-is
        if (op1.isNumber) return op1;

        if (isTensorValue(op1)) {
          const op1Tensor = packTensor(ce, op1);
          if (!op1Tensor) return undefined;
          const shape = op1.shape;

          // Vector → create diagonal matrix
          if (shape.length === 1) {
            const n = shape[0];
            // Huge diagonal matrix: return a fully-lazy nested `Tabulate` whose
            // entry i,j is δ_{i,j}·vᵢ (the i-th vector element on the diagonal,
            // 0 elsewhere) instead of allocating n² boxed entries.
            if (n * n > MAX_SIZE_EAGER_TENSOR)
              return lazyConstantMatrix(ce, n, n, [
                'Multiply',
                ['KroneckerDelta', 'i', 'j'],
                ['At', op1, 'i'],
              ]);
            const rows: Expression[] = [];
            const elements = [...op1.each()];
            for (let i = 0; i < n; i++) {
              const row: Expression[] = [];
              for (let j = 0; j < n; j++) {
                row.push(i === j ? elements[i] : ce.Zero);
              }
              rows.push(ce.expr(['List', ...row]));
            }
            return ce.expr(['List', ...rows]);
          }

          // Matrix → extract diagonal as vector
          if (shape.length === 2) {
            const [m, n] = shape;
            const minDim = Math.min(m, n);
            const diagonal: Expression[] = [];
            for (let i = 0; i < minDim; i++) {
              diagonal.push(
                tensorCellExpression(
                  ce,
                  op1Tensor.at(i + 1, i + 1) ?? ce.Zero,
                  op1Tensor.holdsFloat
                )
              );
            }
            return ce.expr(['List', ...diagonal]);
          }

          // Tensor (rank > 2): not supported
          return ce.error('expected-square-matrix', op1.toString());
        }

        return undefined;
      },
    }),

    // Creates an n×n identity matrix
    IdentityMatrix: {
      examples: ['IdentityMatrix(3)'],
      description: 'n-by-n identity matrix.',
      complexity: 8100,
      signature: '(integer) -> matrix',
      parameters: [
        {
          description: 'The number of rows and columns, at least 1.',
          sample: '3',
        },
      ],
      // `matrix<integer^(n×n)>` for a literal n (`constantMatrixType()`).
      type: ([n], context) => {
        const size = positiveIntegerLiteral(n);
        return constantMatrixType(size, size, context);
      },
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const nExpr = ops[0];
        // A symbolic size (`IdentityMatrix(n)` with `n` valueless) stays
        // unevaluated: it is not known to be wrong. (CE-117.1)
        if (!isNumber(nExpr)) return undefined;
        const n = nExpr.re;

        if (n === undefined || !Number.isSafeInteger(n) || n < 1)
          return ce.error('expected-positive-integer', nExpr.toString());

        // Huge matrix: return a fully-lazy nested `Tabulate` (entry i,j is
        // δ_{i,j} = 1 on the diagonal, 0 elsewhere) instead of allocating n²
        // boxed entries.
        if (n * n > MAX_SIZE_EAGER_TENSOR)
          return lazyConstantMatrix(ce, n, n, ['KroneckerDelta', 'i', 'j']);

        const rows: Expression[] = [];
        for (let i = 0; i < n; i++) {
          const row: Expression[] = [];
          for (let j = 0; j < n; j++) {
            row.push(i === j ? ce.One : ce.Zero);
          }
          rows.push(ce.expr(['List', ...row]));
        }
        return ce.expr(['List', ...rows]);
      },
    },

    // Creates an m×n matrix of zeros
    ZeroMatrix: {
      examples: ['ZeroMatrix(2, 3)'],
      description:
        'Return a matrix of the given size whose every element is 0.',
      complexity: 8100,
      signature: '(rows: integer, columns: integer?) -> matrix',
      parameters: {
        rows: {
          description:
            'The number of rows, at least 1; a symbol with no value leaves the call unevaluated.',
          sample: '2',
        },
        columns: {
          description: 'The number of columns, at least 1; `rows` by default.',
          sample: '3',
        },
      },
      // `matrix<integer^(m×n)>` for literal extents, m×m with one operand
      // (`constantMatrixType()`).
      type: ([m, n], context) => {
        const rows = positiveIntegerLiteral(m);
        const columns = n === undefined ? rows : positiveIntegerLiteral(n);
        return constantMatrixType(rows, columns, context);
      },
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const mExpr = ops[0];
        // A symbolic extent (`ZeroMatrix(2, n)` with `n` valueless) stays
        // unevaluated: it is not known to be wrong. (CE-117.1)
        if (ops.some((x) => !isNumber(x))) return undefined;
        const m = mExpr.re;

        if (m === undefined || !Number.isSafeInteger(m) || m < 1)
          return ce.error('expected-positive-integer', mExpr.toString());

        // If only one argument, create m×m matrix
        let n = m;
        if (ops.length > 1) {
          const nExpr = ops[1];
          n = nExpr.re ?? m;
          if (!Number.isSafeInteger(n) || n < 1)
            return ce.error('expected-positive-integer', nExpr.toString());
        }

        // Huge matrix: return a fully-lazy nested `Tabulate` of zeros instead of
        // allocating m·n boxed entries.
        if (m * n > MAX_SIZE_EAGER_TENSOR)
          return lazyConstantMatrix(ce, m, n, 0);

        const rows: Expression[] = [];
        for (let i = 0; i < m; i++) {
          const row: Expression[] = [];
          for (let j = 0; j < n; j++) {
            row.push(ce.Zero);
          }
          rows.push(ce.expr(['List', ...row]));
        }
        return ce.expr(['List', ...rows]);
      },
    },

    // Creates a list, or a tensor of any rank, with each cell `value`. The
    // operands after the value are the extents of the axes: `Fill(7, 3)` is
    // `[7, 7, 7]` and `Fill(7, 2, 3)` is a 2×3 matrix. The value is an
    // ordinary operand, evaluated once: `Fill(Random(), 2, 2)` holds four
    // copies of one number. A function value is a cell; it is not called
    // (`Tabulate(f, m, n)` calls `f` for each cell). See `constantTensor()`
    // for the extents.
    Fill: {
      examples: ['Fill(7, 3)', 'Fill(7, 2, 3)'],
      description:
        'List or tensor with each element equal to a value. Each operand after the value is the length of one axis.',
      complexity: 8100,
      // A function value is a cell, held and never called, so the effects
      // of its body are not effects of `Fill`.
      invokes: false,
      signature: '(value: any, integer+) -> list',
      parameters: [
        {
          description: 'The value of each element.',
          sample: '7',
        },
        {
          description:
            'The length of one axis: one length gives a list, two give a matrix, and a length of 0 gives an empty list.',
          sample: '3',
        },
      ],
      type: ([value, ...extents], context) =>
        constantTensorType(
          literalElementType([storedComponentTypeD(value)]),
          extents,
          context
        ),
      evaluate: ([value, ...extents], { engine: ce }) =>
        constantTensor(ce, extents, value),
    },

    // Creates a list, or a tensor of any rank, filled with zeros:
    // `Zeros(d1, d2, …)` is `Fill(0, d1, d2, …)`. One operand gives a list,
    // not a square matrix as `ZeroMatrix(n)` does.
    Zeros: {
      examples: ['Zeros(3)', 'Zeros(2, 3)'],
      description:
        'Return a list, or a tensor of any rank, whose every element is 0. Each argument is the length of one axis.',
      complexity: 8100,
      signature: '(integer+) -> list',
      parameters: [
        {
          description:
            'The length of one axis; 0 or a negative length gives an empty axis.',
          sample: '3',
        },
      ],
      type: (extents, context) =>
        constantTensorType('integer', extents, context),
      evaluate: (extents, { engine: ce }) =>
        constantTensor(ce, extents, ce.Zero),
    },

    // Creates a list, or a tensor of any rank, filled with ones:
    // `Ones(d1, d2, …)` is `Fill(1, d1, d2, …)`.
    Ones: {
      examples: ['Ones(3)', 'Ones(2, 3)'],
      description:
        'Return a list, or a tensor of any rank, whose every element is 1. Each argument is the length of one axis.',
      complexity: 8100,
      signature: '(integer+) -> list',
      parameters: [
        {
          description:
            'The length of one axis; 0 or a negative length gives an empty axis.',
          sample: '3',
        },
      ],
      type: (extents, context) =>
        constantTensorType('integer', extents, context),
      evaluate: (extents, { engine: ce }) =>
        constantTensor(ce, extents, ce.One),
    },

    // Creates an m×n matrix of ones
    OnesMatrix: {
      examples: ['OnesMatrix(2, 3)'],
      description:
        'Return a matrix of the given size whose every element is 1.',
      complexity: 8100,
      signature: '(rows: integer, columns: integer?) -> matrix',
      parameters: {
        rows: {
          description:
            'The number of rows, at least 1; a symbol with no value leaves the call unevaluated.',
          sample: '2',
        },
        columns: {
          description: 'The number of columns, at least 1; `rows` by default.',
          sample: '3',
        },
      },
      // `matrix<integer^(m×n)>` for literal extents, m×m with one operand
      // (`constantMatrixType()`).
      type: ([m, n], context) => {
        const rows = positiveIntegerLiteral(m);
        const columns = n === undefined ? rows : positiveIntegerLiteral(n);
        return constantMatrixType(rows, columns, context);
      },
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const mExpr = ops[0];
        // A symbolic extent stays unevaluated, as for `ZeroMatrix`.
        if (ops.some((x) => !isNumber(x))) return undefined;
        const m = mExpr.re;

        if (m === undefined || !Number.isSafeInteger(m) || m < 1)
          return ce.error('expected-positive-integer', mExpr.toString());

        // If only one argument, create m×m matrix
        let n = m;
        if (ops.length > 1) {
          const nExpr = ops[1];
          n = nExpr.re ?? m;
          if (!Number.isSafeInteger(n) || n < 1)
            return ce.error('expected-positive-integer', nExpr.toString());
        }

        // Huge matrix: return a fully-lazy nested `Tabulate` of ones instead of
        // allocating m·n boxed entries.
        if (m * n > MAX_SIZE_EAGER_TENSOR)
          return lazyConstantMatrix(ce, m, n, 1);

        const rows: Expression[] = [];
        for (let i = 0; i < m; i++) {
          const row: Expression[] = [];
          for (let j = 0; j < n; j++) {
            row.push(ce.One);
          }
          rows.push(ce.expr(['List', ...row]));
        }
        return ce.expr(['List', ...rows]);
      },
    },

    // Computes vector and matrix norms
    // For vectors:
    //   - L2 (Euclidean, default): √(Σ|xi|²)
    //   - L1: Σ|xi|
    //   - L∞ (max): max(|xi|)
    //   - Lp: (Σ|xi|^p)^(1/p)
    // For matrices:
    //   - Frobenius (default, and `"Frobenius"`): √(ΣΣ|aij|²)
    //   - order 2: the spectral norm, the largest singular value
    //   - order 1: max column sum; order ∞: max row sum
    Norm: withRangeRowsListed({
      examples: ['Norm([3, 4])', 'Norm([3, 4], 1)'],
      description:
        'Return the norm of a vector, a matrix or a point, or the absolute value of a number.',
      complexity: 8200,
      // The operand is a scalar, a numeric tensor (a vector or a matrix), a
      // POINT (a tuple), or a LIST of points. A string, a boolean or a list
      // with a non-numeric element has no norm, so it is an
      // `incompatible-type` error at boxing rather than an inert
      // application. The scalar arm is the whole of `number` — not
      // `complex | infinity` — because the NaN policy below is `handle`:
      // `NaN` rides in on the carrier and the handler answers `|NaN| = NaN`,
      // the same arrangement `IsPrime` and `Hypot` use.
      //
      // The result is `real | +oo | nan`, the `Hypot` spelling: `+oo` is the
      // only infinite value a norm takes (a norm is non-negative), and the
      // `nan` arm is the codomain vocabulary the `handle` policy needs. The
      // order is a positive real, `+oo`, or one of the strings
      // `"Frobenius"` / `"Infinity"`; `requires` below decides that for a
      // literal. Ruling recorded in the linear-algebra scalars record of
      // `docs/plans/2026-08-30-error-model-implementation.md`.
      signature:
        '(number | tensor | tuple | list<tuple>, real | +oo | string?) -> real | +oo | nan',
      parameters: [
        {
          description:
            'The vector, matrix, point or number to measure; a list of points gives the norm of each point.',
          sample: '[3, 4]',
        },
        {
          description:
            'The order p, by default 2 for a vector and `"Frobenius"` for a matrix: a positive real or `+oo` for a vector; 1, 2, `+oo` (or `"Infinity"`) or `"Frobenius"` for a matrix, and another order leaves a matrix norm unevaluated.',
          sample: '1',
        },
      ],
      // Explicit, because the derived policy for a carrier that ADMITS
      // `nan` is `inert`, and the order slot must reject: a NaN order is an
      // administrative slot with no meaning, so it is an `Error` at boxing,
      // while a NaN operand is an ordinary numeric argument the handler
      // answers for.
      nanBehavior: ['handle', 'reject'],
      // An ABSENT operand — the `Missing` symbol, such as the
      // value of a restricted point `P{c}` whose condition is false — has no
      // norm, and the answer is `Missing`, as it is for `Abs`: an operator
      // over `Missing` gives `Missing`. Declared explicitly because the signature
      // is not all-numeric (a tensor, a tuple), so the derived policy would
      // be `pass-through`, which refused `Norm(Missing)` at boxing with an
      // `incompatible-type` error. Only the operand slot strips `missing`:
      // an absent ORDER is still refused.
      missingBehavior: 'propagate',
      missingStrip: [0],
      // A restricted operand `P {c}` whose condition is not decided moves
      // out of the application: `Norm((3, 4) {0 < t})` is `5 {0 < t}`
      // (`threadsConditionals`, see `types-definitions.ts`). The order does
      // not thread, as it does not strip `missing`.
      threadsConditionals: [0],
      requires: ([, p]) => {
        // Decided for an IN-CARRIER literal only. An off-carrier order (a
        // complex number, `-oo`, `~oo`) is refused by the carrier itself,
        // and the dispatch conformance re-test answers that AFTER this
        // gate — a `false` here would replace the `incompatible-type`
        // error with the generic precondition message. A symbol or an
        // absent order is undecidable and falls through to the handler.
        if (p === undefined) return undefined;
        if (isString(p))
          return p.string === 'Frobenius' || p.string === 'Infinity';
        if (isNumber(p) && p.type.matches('real | +oo')) return (p.re ?? 0) > 0;
        return undefined;
      },
      // A point with a broadcasting collection component zips into one norm
      // per element — the honest type is then `list<number>` (Tycho item 74).
      // `isTuple` is type-based so tuple-typed symbols route too. A LIST of
      // points broadcasts to one norm per point (Tycho item 138).
      //
      // Otherwise the norm is the real scalar `euclideanNormType` describes,
      // read off the elements a literal vector exposes. Where there is
      // nothing to read — a symbol, or a matrix, whose elements are rows —
      // `euclideanNormType` answers the wide `number`; this handler DECLINES
      // there instead, so the declared `real | +oo | nan` applies. A handler
      // answer is never widened, so answering `number` would hide the sharp
      // declared union.
      type: ([x], { engine }) => {
        if (x === undefined) return undefined;
        // An operand typed `error` evaluates to an error, and so does its
        // norm (`hasErrorTypedOperand`).
        if (hasErrorTypedOperand([x]))
          return BoxedType.forResult('error', engine._typeResolver);
        if (isTupleOperand(x, engine))
          return BoxedType.forResult(
            declineWideNormType(pointNormTypeOf(x, engine)),
            engine._typeResolver
          );
        // A `broadcastable<P>` of points is one point or a list of points:
        // its norm is one number or one number per point. Typed
        // `list<number>` alone, the norm of one point did not match its
        // type. (A tensor of points of rank 2 or more is refused at
        // evaluation, with an error.)
        if (isPointListOperand(x, engine))
          return BoxedType.forResult(
            isBroadcastablePointType(x.type)
              ? parseType('number | list<number>')
              : { kind: 'list', elements: 'number' },
            engine._typeResolver
          );
        // A collection of points whose rank the type does not fix at 1
        // (`tensor<tuple<number, number>>`): a value of rank 1 has one norm
        // per point, and a deeper value is refused at evaluation. Without
        // this arm the declared `real | +oo | nan` stood, which the list of
        // norms does not match.
        if (isNestedPointCollectionType(x.type))
          return BoxedType.forResult(
            { kind: 'list', elements: 'number' },
            engine._typeResolver
          );
        if (x.structureOf?.()?.kind === 'list-literal')
          return BoxedType.forResult(
            declineWideNormType(euclideanNormTypeOf(operandOperands(x) ?? [])),
            engine._typeResolver
          );
        return undefined;
      },
      evaluate: (
        ops,
        { engine: ce, numericApproximation, expression }
      ): Expression | undefined => {
        // A `Range` row is a row of its integers (`listedLazyRows`).
        const source = operandOfOneWalk(ops[0]);
        const x = source && listedLazyRows(ce, source);
        if (x === undefined) return undefined;
        const normTypeExpr = ops.length > 1 ? ops[1] : undefined;

        // Determine norm type. This runs BEFORE the scalar and empty-vector
        // shortcuts below, because those answer without consulting the order
        // at all: `‖5‖_p` used to be 5 and `‖[]‖_p` used to be 0 whatever
        // `p` turned out to be, so an order that the operator has no value
        // for — an unassigned symbol — was silently discarded, and a later
        // `p = -1` never reached `Norm`'s precondition.
        let normType: number | string = 2; // Default to L2/Frobenius
        // Whether the order is an explicit NUMERIC 2. On a matrix that is the
        // spectral norm, while the default and `"Frobenius"` are the
        // Frobenius norm. On a vector the two readings are the same norm.
        let explicitOrderTwo = false;
        if (normTypeExpr) {
          const normStr = isString(normTypeExpr)
            ? normTypeExpr.string
            : undefined;
          const normSym = isSymbol(normTypeExpr)
            ? normTypeExpr.symbol
            : undefined;
          let order: number | string | undefined = undefined;
          if (
            normStr === 'Infinity' ||
            normSym === 'Infinity' ||
            normTypeExpr.re === Infinity
          ) {
            order = 'infinity';
          } else if (normStr === 'Frobenius') {
            // The Frobenius norm IS the entry-wise L2 norm — `√(Σ|xᵢ|²)` at
            // any rank — so it is the order `2` at every branch below, and
            // naming it separately only made the vector branch treat it as
            // an order it does not compute: `‖(3, 4)‖_Frobenius` stayed
            // inert where `‖(3, 4)‖₂` is 5.
            order = 2;
          } else if (normTypeExpr.re !== undefined) {
            order = normTypeExpr.re;
          }
          // An explicit order this handler cannot read — an unassigned
          // symbol, an expression with no numeric value, a string other than
          // the two named above — leaves the whole application inert, and so
          // does an order outside the p-norms (`p > 0`) and the L∞ maximum.
          // A non-positive LITERAL order is refused earlier still, by the
          // `requires` precondition above.
          if (
            order === undefined ||
            (typeof order === 'number' && !(order > 0))
          )
            return undefined;
          normType = order;
          explicitOrderTwo = order === 2 && normStr !== 'Frobenius';
        }

        // Scalar: |x| (absolute value)
        if (x.isNumber) {
          return ce.expr(['Abs', x]).evaluate({ numericApproximation });
        }

        // Compute a rank-1 (vector) norm from a list of element expressions.
        // Shared by the tensor rank-1 branch and the Tuple branch.
        const vectorNorm = (
          elements: readonly Expression[]
        ): Expression | undefined => {
          // The norm of an empty vector is 0 for every norm type.
          if (elements.length === 0) return ce.Zero;

          // A norm order this handler does not compute has no value, whatever
          // the elements are, so the order is decided BEFORE the infinity
          // dominance below: otherwise `Norm([+oo], 0)` would answer `+oo`
          // where `Norm([1], 0)` stays inert, and the data would be what makes
          // an unsupported order supported. The orders below are the p-norms
          // for `p > 0` and the L∞ maximum; every other one reaches the
          // `undefined` at the end of this function, which is what returns
          // early here.
          const supportedOrder =
            normType === 'infinity' ||
            (typeof normType === 'number' && normType > 0);
          if (!supportedOrder) return undefined;

          // Every branch below reads each component as a number: it takes
          // the component's `Abs` and then either folds it or compares it.
          // A component that is provably NOT a number — a string, a boolean
          // — therefore has no norm at all, and the answer is the
          // `incompatible-type` error rather than an inert application. The
          // test covers every order, because the L∞ branch below could not
          // see such a component at all: `Abs` of a string has `re = NaN`,
          // every comparison with NaN is false, and the component was
          // silently DROPPED — `‖("a", 3)‖_∞` answered 3.
          //
          // A COLLECTION component is exempt: it is the broadcast case,
          // where `‖([1, 2], 3)‖` is one norm per element (Tycho item 74),
          // and the folds below zip it. Text has to be tested before that
          // exemption, because a string IS a collection — of characters —
          // and would otherwise slip through it.
          // A collection component other than text (a string is a
          // collection of characters, and has no norm).
          // A tuple component is a nested point: it is not a collection
          // (`docs/plans/2026-11-29-tuple-as-value.md`), but it has a norm.
          const isCollectionComponent = (el: Expression): boolean =>
            !isString(el) &&
            !isCharacter(el) &&
            (el.isCollection || tupleComponents(el) !== undefined);
          // An ABSENT component — the `Missing` symbol — is not a wrong
          // kind, and the norm is `Missing`, as `Sum`, `Max` and `Mean`
          // answer for a list that holds one. The wrong-kind error still wins when the vector holds
          // both.
          let hasAbsent = false;
          for (const el of elements) {
            if (isCollectionComponent(el)) continue;
            if (isAbsentSymbol(el)) {
              hasAbsent = true;
              continue;
            }
            if (admissionOf(el, 'number') === 'refute')
              return ce.typeError('number', el.type, el);
          }
          if (hasAbsent) return ce.Missing;

          // The broadcasting components zip element by element, so they must
          // have one length, as the operands of `Add` and `Hypot` must: a
          // different length is the `incompatible-dimensions` error. This
          // test comes before the empty-component test below, because an
          // EMPTY component against a non-empty one (`‖([1, 2, 3], [])‖`) is
          // a mismatch too (3 vs 0), not a broadcast over zero points. It
          // also comes before the folds, so that every order gives the same
          // error: the L∞ branch below does not zip its components, and it
          // left a mismatch inert.
          const mismatch = broadcastLengthMismatch(ce, elements);
          if (mismatch !== undefined) return mismatch;

          // A broadcasting component that is EMPTY zips zero points, so the
          // norm is the empty list — one norm per point, of no points — the
          // answer an empty LIST of points gets below. Decided before the
          // folds: `Abs([])` evaluates to `Nothing`, which is not a
          // component norm, and `‖([], 3)‖` answered `√(1 + 9)`, the norm of
          // a different point. A TUPLE
          // component is a nested point, atomic, never a broadcast source:
          // an empty one has norm 0 and takes the folds below.
          for (const el of elements)
            if (
              el.isCollection &&
              el.isFiniteCollection === true &&
              el.count === 0
            )
              return ce.function('List', []);

          // An infinite component makes the norm `+∞` for each of those orders
          // (each of `Σ|xᵢ|`, `√(Σ|xᵢ|²)`, `(Σ|xᵢ|^p)^(1/p)` and `max |xᵢ|` is
          // infinite as soon as one term is), so the test comes before any
          // folding.
          if (hasInfiniteMagnitudeComponent(elements))
            return ce.PositiveInfinity;

          if (normType === 1) {
            // L1 norm: sum of absolute values (one n-ary `add()` — an
            // incremental accumulator is quadratic in the element count)
            const sum = addAll(
              elements.map((el) => ce.expr(['Abs', el]).evaluate())
            );
            // Honor `.N()`: the exact form only under plain evaluate().
            return sum.evaluate({ numericApproximation });
          }

          if (normType === 2) {
            // L2 norm: sqrt of sum of squares
            // Each square is a `Power`, not the product `absEl.mul(absEl)`:
            // the product method distributes (`(π − 1)²` became
            // `1 − 2π + π²`), and the square root of a sum of terms cannot
            // take the square out, so `‖[1 − π]‖` was `√(1 − 2π + π²)`
            // rather than `π − 1`.
            //
            // At machine precision, a square of a very small or very large
            // component is below the normal doubles or overflows, so such a
            // vector is scaled by a power of 2 first (`machineScaledNorm`).
            // Every other vector keeps the computation below.
            const scaled = machineScaledNorm(
              ce,
              elements,
              2,
              numericApproximation
            );
            if (scaled !== undefined) return scaled;
            const sumSq = addAll(
              elements.map((el) => {
                const absEl = ce.expr(['Abs', el]).evaluate();
                return ce.function('Power', [absEl, ce.number(2)]).evaluate();
              })
            );
            // Honor `.N()`: `Norm((1,1)).N()` must numericize to 1.414…,
            // not stay the exact √2 (the exactness contract).
            return ce.expr(['Sqrt', sumSq]).evaluate({ numericApproximation });
          }

          if (normType === 'infinity') {
            // L∞ norm: the largest magnitude.
            //
            // A point with a broadcasting component is one point per element
            // of its list components: `([1, -5], 3)` is the points `(1, 3)`
            // and `(-5, 3)`. Its norm is one maximum per point, so the
            // components are zipped and each point takes this norm. The
            // other orders get the same result from their folds, which zip
            // the lists. The maximum does not zip, so this branch zips
            // first. The lengths agree here, and an empty component has
            // returned `[]`, both tested above. A nested TUPLE component is
            // one coordinate of each point, not a source. A source whose
            // elements cannot be read one by one (a length that is not
            // known, or more than `MAX_POINT_LIST_NORM` elements) leaves the
            // norm undecided.
            const isSource = (el: Expression): boolean =>
              isCollectionComponent(el) && !isTuple(el);
            if (elements.some(isSource)) {
              const columns: (Expression[] | undefined)[] = [];
              let count = 0;
              for (const el of elements) {
                if (!isSource(el)) {
                  columns.push(undefined);
                  continue;
                }
                const n =
                  el.isFiniteCollection === true &&
                  el.isIndexedCollection === true
                    ? el.count
                    : undefined;
                if (n === undefined || n > MAX_POINT_LIST_NORM)
                  return undefined;
                const column = [...el.each()];
                if (column.length !== n) return undefined;
                count = n;
                columns.push(column);
              }
              const norms: Expression[] = [];
              for (let i = 0; i < count; i++) {
                const n = vectorNorm(
                  elements.map((el, j) => {
                    const column = columns[j];
                    return column === undefined ? el : column[i];
                  })
                );
                if (n === undefined) return undefined;
                if (isFunction(n, 'Error')) return n;
                norms.push(n);
              }
              return ce.function('List', norms);
            }

            // A NaN magnitude makes the norm NaN, the answer the matrix
            // branches below give. A magnitude with no numeric value (`|x|`
            // for an unassigned `x`) leaves the norm undecided, and so does
            // a magnitude that is still a collection.
            const magnitudes = elements.map((el) =>
              ce.expr(['Abs', el]).evaluate()
            );
            if (magnitudes.some((m) => m.isCollection)) return undefined;
            if (magnitudes.some((m) => isNumber(m) && m.isNaN === true))
              return ce.NaN;
            // The magnitudes are ordered by `exactOrder`, the order of `Max`:
            // a constant such as `π` or `π − 1` takes part, and `10^20 + 1`
            // is larger than `10^20`, which a machine comparison cannot
            // see. When two magnitudes cannot be ordered, the norm is
            // undecided.
            let maxVal: Expression = ce.Zero;
            for (const m of magnitudes) {
              if (!isNumber(m) && !m.isConstant) return undefined;
              const order = exactOrder(m, maxVal);
              if (order === undefined) return undefined;
              if (order > 0) maxVal = m;
            }
            return numericApproximation ? maxVal.N() : maxVal;
          }

          // General Lp norm: (Σ|xi|^p)^(1/p)
          if (typeof normType === 'number' && normType > 0) {
            const p = normType;
            // The p-th powers overflow or are below the normal doubles for
            // the same reason as the squares above, at other magnitudes
            // (`pNormIsSafe()`, `numerics/linear-algebra.ts`). This branch
            // always returns a float (`.N()` below), also for exact
            // components, so the scaled float applies to them too.
            const scaled = machineScaledNorm(ce, elements, p, true);
            if (scaled !== undefined) return scaled;
            const sumPow = addAll(
              elements.map((el) => {
                const absEl = ce.expr(['Abs', el]).evaluate();
                return ce.expr(['Power', absEl, p]).evaluate();
              })
            );
            // Use Root for integer p values, Power for non-integer
            // Use .N() to get numeric result for non-perfect roots
            if (Number.isInteger(p)) {
              return ce.expr(['Root', sumPow, p]).N();
            }
            return ce.expr(['Power', sumPow, ce.expr(['Divide', 1, p])]).N();
          }

          return undefined;
        };

        // A point-like Tuple is treated as a rank-1 vector — but only inside
        // Norm (no general Tuple→vector coercion is introduced elsewhere).
        if (isFunction(x, 'Tuple')) return vectorNorm(x.ops);

        // A LIST of points that holds absent or restricted points
        // (`isPointCell`): one norm per cell. An absent point has no norm,
        // and its cell is `Missing`. A restricted point is
        // applied `Norm` again, and the conditional-value lift moves its
        // condition to its norm (`threadsConditionals`). A list whose every
        // cell has the same condition does not reach this: that condition
        // was moved out of the application before this handler ran.
        if (
          isFunction(x, 'List') &&
          x.nops <= MAX_POINT_LIST_NORM &&
          x.ops.some((pt) => !isTuple(pt)) &&
          x.ops.some((pt) => !isAbsentSymbol(pt)) &&
          x.ops.every(isPointCell)
        ) {
          const norms: Expression[] = [];
          for (const pt of x.ops) {
            if (isAbsentSymbol(pt)) {
              norms.push(ce.Missing);
              continue;
            }
            const n = isFunction(pt, 'Tuple')
              ? vectorNorm(pt.ops)
              : ce
                  .function('Norm', [pt, ...ops.slice(1)])
                  .evaluate({ numericApproximation });
            if (n === undefined) return undefined;
            if (isFunction(n, 'Error')) return n;
            norms.push(n);
          }
          return ce.function('List', norms);
        }

        // A LIST of points: one norm per point, matching the `Abs` broadcast
        // (`Abs` of a point is its norm) and the compiled route — a list of
        // points is not a tensor, so this used to stay inert (Tycho item 138).
        // A list of numeric LISTS is a matrix: it falls through to the
        // Frobenius/operator norms below.
        if (isPointListValue(x)) {
          // A symbolic (valueless) or unbounded operand stays symbolic: the
          // point-list type alone is not a value to broadcast over.
          const count = isWalkableFiniteCollection(x) ? x.count : undefined;
          if (count === undefined || count > MAX_POINT_LIST_NORM)
            return undefined;
          const norms: Expression[] = [];
          for (const pt of x.each()) {
            if (!isFunction(pt, 'Tuple')) return undefined;
            const n = vectorNorm(pt.ops);
            if (n === undefined) return undefined;
            norms.push(n);
          }
          return ce.function('List', norms);
        }

        // The norm of an EMPTY vector is 0, whatever the order: every one of
        // `Σ|xᵢ|`, `√(Σ|xᵢ|²)`, `(Σ|xᵢ|^p)^(1/p)` and `max |xᵢ|` is the sum
        // or maximum of no terms. `vectorNorm` says so, but the rank-1
        // branch below never reaches it for `[]`: an empty list carries no
        // shape, so `isTensorValue` refuses it and the application stayed
        // inert on a question it can decide.
        //
        // An empty LIST OF POINTS is different: its norm is one norm per
        // point, of no points, so the empty list `[]`. `PointList(L, M)` with
        // an empty `M` zips to the shortest component and evaluates to `[]`,
        // which is the same value as an empty vector. Thus the test reads the
        // operand BEFORE evaluation (`expression.ops`), with the same
        // predicates the `type` handler above uses, so that the value and the
        // type (`list<number>`) agree. These predicates include the test for
        // a collection of points whose rank the type does not fix
        // (`tensor<tuple<number, number>>`), which the type handler also
        // types `list<number>`. When the operands of `expression` do
        // not match the evaluated operands one for one, there is no such
        // information and the empty vector reading applies.
        if (x.isFiniteCollection === true && x.count === 0) {
          const raw =
            isFunction(expression) && expression.nops === ops.length
              ? expression.ops[0]
              : undefined;
          if (raw !== undefined) {
            const d = describe(raw);
            if (
              !isTupleOperand(d, ce) &&
              (isPointListOperand(d, ce) || isNestedPointCollectionType(d.type))
            )
              return ce.function('List', []);
          }
          return ce.Zero;
        }

        // A matrix with a zero extent (`[[], []]`, typed
        // `matrix<never^(2x0)>`) has no cell, and the tensor kernels decline
        // it (`isTensorValue`). Every norm order that this handler computes
        // is then the sum or the maximum of no terms, 0, as for `[]`.
        const zeroShape = tensorShape(x);
        if (
          zeroShape !== null &&
          zeroShape.length >= 2 &&
          zeroShape.includes(0) &&
          (normType === 'infinity' ||
            (typeof normType === 'number' && normType > 0))
        )
          return ce.Zero;

        // A finite collection that is not a tensor — a lazy `Map`, which is
        // what a broadcast over more than a hundred elements answers, or a
        // `Range` — is read element by element, as `Sum`, `Max` and `Mean`
        // read it. Without this the answer depended on the size of the list:
        // `Norm(Sin(L))` was a number for fifty elements and stayed
        // unevaluated for a thousand. A flat collection of scalars is read as
        // a vector. A collection whose elements are all collections is read
        // as a matrix when they are rows that make one (a lazy `Map` over the
        // rows of a matrix), as the eager broadcast of a short list gives a
        // matrix.
        if (!isTensorValue(x) && x.isFiniteCollection === true) {
          if (x.count === undefined || x.count > MAX_LAZY_NORM_ELEMENTS)
            return undefined;
          const elements: Expression[] = [];
          for (const el of x.each()) elements.push(el);
          // A collection that declines to enumerate its elements
          // (`Linspace(a, 1, 3)` for an unassigned `a`) yields fewer
          // elements than its count. The norm is then undecided, not the
          // norm of the elements read so far: an empty vector has the
          // norm 0.
          if (elements.length !== x.count) return undefined;
          // Text is a collection of characters but a scalar CELL here, so a
          // list that holds it is still a vector, and `vectorNorm` reports
          // the wrong kind: `‖[3, "a", Missing]‖` is an `incompatible-type`
          // error, not an inert application.
          const isScalarCell = (el: Expression) =>
            isString(el) || isCharacter(el) || !el.isCollection;
          if (elements.every(isScalarCell)) return vectorNorm(elements);
          if (!elements.every((el) => el.isCollection)) return undefined;
          const matrix = ce.function(
            'List',
            elements.map((el) => el.evaluate())
          );
          if (!isTensorValue(matrix)) {
            // A matrix with an ABSENT cell — the `Missing` symbol — has the
            // norm `Missing`, as a vector with one has (see
            // `vectorNorm` above). A `Missing` cell types its row
            // `list<integer | missing>`, which is not a tensor type, so the
            // matrix branch below never sees such a matrix. The same checks
            // as that branch and as `vectorNorm` still apply first: the rows
            // must make a matrix (lists of one length, with no collection
            // cell other than text), the order must be one of the matrix
            // norms, and a cell that is provably not a number — text
            // included — is an `incompatible-type` error.
            if (!isFunction(matrix)) return undefined;
            const first = matrix.ops[0];
            if (!isFunction(first, 'List')) return undefined;
            const width = first.nops;
            const cells: Expression[] = [];
            for (const row of matrix.ops) {
              if (
                !isFunction(row, 'List') ||
                row.nops !== width ||
                !row.ops.every(isScalarCell)
              )
                return undefined;
              cells.push(...row.ops);
            }
            if (!cells.some((cell) => isAbsentSymbol(cell))) return undefined;
            if (normType !== 1 && normType !== 2 && normType !== 'infinity')
              return undefined;
            for (const cell of cells)
              if (
                !isAbsentSymbol(cell) &&
                admissionOf(cell, 'number') === 'refute'
              )
                return ce.typeError('number', cell.type, cell);
            return ce.Missing;
          }
          return ce
            .function('Norm', [matrix, ...ops.slice(1)])
            .evaluate({ numericApproximation });
        }

        if (!isTensorValue(x)) return undefined;
        const xTensor = packTensor(ce, x);
        if (!xTensor) return undefined;

        const shape = x.shape;

        // Vector norm (rank 1)
        if (shape.length === 1) {
          const elements: Expression[] = [];
          const n = shape[0];
          for (let i = 0; i < n; i++) {
            const val = xTensor.at(i + 1);
            elements.push(
              val !== undefined
                ? tensorCellExpression(ce, val, xTensor.holdsFloat)
                : ce.Zero
            );
          }
          return vectorNorm(elements);
        }

        // Matrix norm (rank 2)
        if (shape.length === 2) {
          const [m, n] = shape;

          // A matrix norm order this handler does not compute — anything but
          // the Frobenius norm (the default, and `"Frobenius"`), the spectral
          // norm (`p = 2`), the max column sum
          // (`p = 1`) and the max row sum (`p = ∞`) — has no value, whatever
          // the entries are, so the order is decided first: otherwise
          // `Norm([[+oo]], 3)` would answer `+oo` where `Norm([[1]], 3)` stays
          // inert, and the data would be what makes an unsupported order
          // supported.
          if (normType !== 1 && normType !== 2 && normType !== 'infinity')
            return undefined;

          // The entries, row-major: `entries[i * n + j]` is the entry at row
          // `i`, column `j`. They are read once here because all three norms
          // below walk the whole matrix, and reading a cell through the tensor
          // re-wraps it.
          const entries: Expression[] = [];
          for (let i = 0; i < m; i++)
            for (let j = 0; j < n; j++) {
              const val = xTensor.at(i + 1, j + 1);
              entries.push(
                val !== undefined
                  ? tensorCellExpression(ce, val, xTensor.holdsFloat)
                  : ce.Zero
              );
            }

          // Every matrix norm below is dominated by an infinite entry: the
          // Frobenius sum of squares, a column sum and a row sum are all
          // infinite as soon as one term is. The scan runs over the WHOLE
          // matrix, so that the answer does not depend on which column or row
          // carries the infinity and which carries a NaN — an infinite entry
          // dominates a NaN entry, the same rule the vector norms follow
          // above.
          if (hasInfiniteMagnitudeComponent(entries))
            return ce.PositiveInfinity;

          // The spectral norm (`p = 2`): the largest singular value.
          if (normType === 2 && explicitOrderTwo)
            return spectralMatrixNorm(
              ce,
              entries,
              m,
              n,
              vectorNorm,
              numericApproximation
            );

          // Frobenius norm (default for matrices): √(ΣΣ|aij|²)
          if (normType === 2) {
            // Scaled at machine precision when a square would overflow or
            // be below the normal doubles, as for a vector above.
            const scaled = machineScaledNorm(
              ce,
              entries,
              2,
              numericApproximation
            );
            if (scaled !== undefined) return scaled;
            let sumSq: Expression = ce.Zero;
            for (const el of entries) {
              const absEl = ce.expr(['Abs', el]).evaluate();
              sumSq = sumSq.add(absEl.mul(absEl));
            }
            return ce.expr(['Sqrt', sumSq]).evaluate({ numericApproximation });
          }

          // L1 (max column sum of absolute values) and L∞ (max row sum of
          // absolute values). Each line is a column (order 1) or a row
          // (order ∞), given as the indices of its entries in `entries`.
          const lines: number[][] = [];
          if (normType === 1)
            for (let j = 0; j < n; j++)
              lines.push(Array.from({ length: m }, (_, i) => i * n + j));
          else
            for (let i = 0; i < m; i++)
              lines.push(Array.from({ length: n }, (_, j) => i * n + j));
          return maxAbsoluteLineSum(ce, entries, lines, numericApproximation);
        }

        // Higher-rank tensors (rank ≥ 3). The Frobenius norm — the default and
        // the `"Frobenius"` spelling, and also the order 2 at this rank (the
        // spectral reading of the order 2 is a matrix norm only) — is the
        // ENTRY-WISE L2 norm `√(Σ|xᵢ|²)`, and that definition does not
        // mention the rank: it is the same sum over every cell of the
        // tensor, read in whatever order. So it is computed here from the
        // flattened cells. The other orders are operator norms defined
        // through a matrix acting on vectors; they have no rank-≥3 reading
        // in this handler and stay inert.
        if (normType === 2) {
          const entries = xTensor
            .flatten()
            .map((v) =>
              v !== undefined
                ? tensorCellExpression(ce, v, xTensor.holdsFloat)
                : ce.Zero
            );
          // An infinite entry dominates the sum of squares, exactly as it
          // does at rank 1 and rank 2, so the scan runs before any folding.
          if (hasInfiniteMagnitudeComponent(entries))
            return ce.PositiveInfinity;
          // Scaled at machine precision when a square would overflow or be
          // below the normal doubles, as for a vector and a matrix above.
          const scaled = machineScaledNorm(
            ce,
            entries,
            2,
            numericApproximation
          );
          if (scaled !== undefined) return scaled;
          let sumSq: Expression = ce.Zero;
          for (const el of entries) {
            const absEl = ce.expr(['Abs', el]).evaluate();
            sumSq = sumSq.add(absEl.mul(absEl));
          }
          return ce.expr(['Sqrt', sumSq]).evaluate({ numericApproximation });
        }

        return undefined;
      },
    }),

    // Compute the eigenvalues of a square matrix
    // For 2×2 matrices: uses characteristic polynomial (symbolic)
    // For larger matrices: uses QR algorithm (numeric)
    Eigenvalues: withRangeRowsListed({
      examples: ['Eigenvalues([[2, 1], [1, 2]])'],
      description: 'Eigenvalues of a square matrix.',
      complexity: 8500,
      signature: '(matrix) -> list',
      parameters: [
        {
          description: 'The square matrix.',
          sample: '[[2, 1], [1, 2]]',
        },
      ],
      // An n×n matrix has n eigenvalues, repeated ones included. They can be
      // irrational or complex for an integer matrix, and the kernels for a
      // 3×3 or larger matrix compute in machine precision
      // (`matrixResultCellType()`, `'numeric'`), so they are `number`.
      type: ([m], context) =>
        matrixMapType(
          m,
          'numeric',
          (dims) => {
            const n = squareMatrixExtent(dims);
            return n === undefined ? undefined : [n];
          },
          context
        ),
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — a full ground test would
      // walk every entry. See `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;
        const mTensor = packTensor(ce, M);
        if (!mTensor) return undefined;

        const shape = M.shape;
        // Must be a square matrix
        if (shape.length !== 2 || shape[0] !== shape[1]) {
          return ce.error('expected-square-matrix', M.toString());
        }

        const n = shape[0];

        // Special case: 1×1 matrix
        if (n === 1) {
          const val = mTensor.at(1, 1);
          return ce.expr([
            'List',
            val !== undefined
              ? tensorCellExpression(ce, val, mTensor.holdsFloat)
              : ce.Zero,
          ]);
        }

        // Check if matrix is diagonal or triangular (eigenvalues are diagonal elements)
        const isDiagonalOrTriangular = checkDiagonalOrTriangular(M, n);
        if (isDiagonalOrTriangular) {
          const eigenvalues: Expression[] = [];
          for (let i = 0; i < n; i++) {
            const val = mTensor.at(i + 1, i + 1);
            eigenvalues.push(
              val !== undefined
                ? tensorCellExpression(ce, val, mTensor.holdsFloat)
                : ce.Zero
            );
          }
          return ce.expr(['List', ...eigenvalues]);
        }

        // 2×2 case: solve characteristic polynomial analytically
        if (n === 2) {
          const a = getElement(M, 1, 1, ce);
          const b = getElement(M, 1, 2, ce);
          const c = getElement(M, 2, 1, ce);
          const d = getElement(M, 2, 2, ce);

          // trace = a + d
          const trace = a.add(d);
          // det = ad - bc
          const det = a.mul(d).sub(b.mul(c));
          // discriminant = trace² - 4*det
          const disc = trace.mul(trace).sub(det.mul(ce.number(4)));

          // λ = (trace ± √disc) / 2
          // Built with `ce.function`, not the `.add()`/`.sub()` methods: those
          // fold two exact number literals to a machine float, so an exact
          // matrix with an irrational spectrum (`[[1, 2], [3, 4]]`) answered
          // `5.372…` instead of `(5 + √33)/2`.
          const sqrtDisc = ce.expr(['Sqrt', disc]).evaluate();
          const lambda1 = ce
            .function('Divide', [
              ce.function('Add', [trace, sqrtDisc]),
              ce.number(2),
            ])
            .evaluate();
          const lambda2 = ce
            .function('Divide', [
              ce.function('Subtract', [trace, sqrtDisc]),
              ce.number(2),
            ])
            .evaluate();

          // The exact route answers radicals; `.N()` wants their values.
          const pair = ce.expr(['List', lambda1, lambda2]);
          return numericApproximation ? pair.N() : pair;
        }

        // 3×3 case: solve cubic characteristic polynomial
        if (n === 3) {
          const values = computeEigenvalues3x3(M, ce);
          return numericApproximation ? values?.N() : values;
        }

        // For larger matrices: use numeric QR algorithm. Its exact
        // eigenvalues (`verifiedRationalEigenvalue()`) are approximated
        // under `N()`, as for the 3×3 case.
        const values = computeEigenvaluesQR(M, n, ce);
        return numericApproximation ? values?.N() : values;
      },
    }),

    // Compute the eigenvectors of a square matrix
    // Returns a list of eigenvectors (as column vectors)
    Eigenvectors: withRangeRowsListed({
      examples: ['Eigenvectors([[2, 1], [1, 2]])'],
      description: 'Eigenvectors of a square matrix.',
      complexity: 8600,
      signature: '(matrix) -> list',
      parameters: [
        {
          description: 'The square matrix.',
          sample: '[[2, 1], [1, 2]]',
        },
      ],
      // One eigenvector of n cells for each of the n eigenvalues of an n×n
      // matrix, so the result is n×n. The cells are `number`, as for
      // `Eigenvalues`.
      type: ([m], context) =>
        matrixMapType(
          m,
          'numeric',
          (dims) => {
            const n = squareMatrixExtent(dims);
            return n === undefined ? undefined : [n, n];
          },
          context
        ),
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — see
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be a square matrix
        if (shape.length !== 2 || shape[0] !== shape[1]) {
          return ce.error('expected-square-matrix', M.toString());
        }

        const n = shape[0];

        // First compute eigenvalues
        const eigenvaluesExpr = ce.expr(['Eigenvalues', M]).evaluate();
        if (
          eigenvaluesExpr.operator !== 'List' ||
          !isFunction(eigenvaluesExpr) ||
          eigenvaluesExpr.ops.length === 0
        ) {
          return undefined;
        }

        const eigenvalues = eigenvaluesExpr.ops;

        // For each eigenvalue, compute the corresponding eigenvector. A
        // repeated eigenvalue can have more than one independent
        // eigenvector: the eigenspace of 2 in `[[2, 0], [0, 2]]` is the
        // whole plane. The k-th occurrence of an eigenvalue takes the k-th
        // vector of a basis of the null space of M − λI, so the result is
        // `[[1, 0], [0, 1]]`, not `[[1, 0], [1, 0]]`. When the null space
        // has fewer vectors than the multiplicity (a defective matrix such
        // as `[[2, 1], [0, 2]]`), the extra occurrences repeat the first
        // vector.
        const eigenvectors: Expression[] = [];
        for (let k = 0; k < eigenvalues.length; k++) {
          const lambda = eigenvalues[k];
          let index = 0;
          for (let j = 0; j < k; j++)
            if (sameEigenvalue(eigenvalues[j], lambda)) index += 1;
          const eigenvector = computeEigenvector(M, lambda, n, ce, index);
          if (eigenvector) {
            eigenvectors.push(eigenvector);
          } else {
            // If we can't compute the eigenvector, return undefined
            return undefined;
          }
        }

        return ce.expr(['List', ...eigenvectors]);
      },
    }),

    // Compute both eigenvalues and eigenvectors
    // Returns a tuple: [eigenvalues, eigenvectors]
    Eigen: withRangeRowsListed({
      examples: ['Eigen([[2, 1], [1, 2]])'],
      description: 'Eigenvalue-eigenvector decomposition of a square matrix.',
      complexity: 8700,
      signature: '(matrix) -> tuple',
      parameters: [
        {
          description: 'The square matrix.',
          sample: '[[2, 1], [1, 2]]',
        },
      ],
      // The pair of the `Eigenvalues` and the `Eigenvectors` results.
      type: ([m], context) => {
        const operand = matrixOperandShape(m);
        if (operand === undefined) return undefined;
        const n = squareMatrixExtent(operand.dims);
        if (n === undefined) return undefined;
        const cell = matrixResultCellType(operand.tier, 'numeric');
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: [
              { type: tensorType(cell, [n]) },
              { type: tensorType(cell, [n, n]) },
            ],
          },
          context.engine._typeResolver
        );
      },
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — see
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (ops, { engine: ce }): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be a square matrix
        if (shape.length !== 2 || shape[0] !== shape[1]) {
          return ce.error('expected-square-matrix', M.toString());
        }

        const eigenvalues = ce.expr(['Eigenvalues', M]).evaluate();
        const eigenvectors = ce.expr(['Eigenvectors', M]).evaluate();

        if (eigenvalues.operator === 'Error') return eigenvalues;
        if (eigenvectors.operator === 'Error') return eigenvectors;
        // When either part cannot be computed (for example, the eigenvalues
        // of a complex 3×3 matrix), the application stays unevaluated instead
        // of returning a tuple with an unevaluated part.
        if (
          eigenvalues.operator === 'Eigenvalues' ||
          eigenvectors.operator === 'Eigenvectors'
        )
          return undefined;

        return ce.expr(['Tuple', eigenvalues, eigenvectors]);
      },
    }),

    // LU Decomposition: A = LU (or PA = LU with pivoting)
    // Returns [L, U] for no pivoting or [P, L, U] with pivoting
    LUDecomposition: withRangeRowsListed({
      examples: ['LUDecomposition([[4, 3], [2, 1]])'],
      description:
        'Return the LU decomposition of a square matrix A: the tuple (P, L, U) with P·A = L·U, where P is a permutation matrix, L is lower triangular with ones on its diagonal and U is upper triangular.',
      complexity: 8600,
      signature: '(matrix) -> tuple',
      parameters: [
        {
          description: 'The square matrix to decompose.',
          sample: '[[4, 3], [2, 1]]',
        },
      ],
      // The triple `(P, L, U)` of n×n matrices for an n×n matrix. P is a
      // permutation matrix of the integers 0 and 1. For a matrix literal of
      // exact rational cells, L and U are computed in exact rational
      // arithmetic, so their cells are `rational`. Otherwise they are
      // computed in machine precision (`matrixResultCellType()`,
      // `'numeric'`), so their cells are `number`.
      type: ([m], context) => {
        const operand = matrixOperandShape(m);
        if (operand === undefined) return undefined;
        const n = squareMatrixExtent(operand.dims);
        if (n === undefined) return undefined;
        const cell = isExactRationalMatrixLiteral(m)
          ? 'rational'
          : matrixResultCellType(operand.tier, 'numeric');
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: [
              { type: tensorType('integer', [n, n]) },
              { type: tensorType(cell, [n, n]) },
              { type: tensorType(cell, [n, n]) },
            ],
          },
          context.engine._typeResolver
        );
      },
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — see
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be a square matrix
        if (shape.length !== 2 || shape[0] !== shape[1]) {
          return ce.error('expected-square-matrix', M.toString());
        }

        const n = shape[0];
        // `evaluate()` of a matrix of exact entries gives exact cells, or
        // stays unevaluated when an entry is not rational (`√2`, `π`).
        // `.N()` and a matrix with a float entry use machine precision.
        const result =
          numericApproximation || hasFloatEntry(M)
            ? computeLU(M, n, ce)
            : exactLU(M, n, ce);
        if (!result) return undefined;

        const { P, L, U } = result;
        return ce.expr(['Tuple', P, L, U]);
      },
    }),

    // QR Decomposition: A = QR
    // Returns [Q, R] where Q is orthogonal and R is upper triangular
    QRDecomposition: withRangeRowsListed({
      examples: ['QRDecomposition([[0, 1], [1, 1]])'],
      description:
        'Return the QR decomposition of an m×n matrix A: the tuple (Q, R) with A = Q·R, where Q is an m×m orthogonal matrix and R is an m×n upper triangular matrix.',
      complexity: 8600,
      signature: '(matrix) -> tuple',
      parameters: [
        {
          description: 'The matrix to decompose, of any shape.',
          sample: '[[1, 2], [3, 4], [5, 6]]',
        },
      ],
      // The pair `(Q, R)` for an m×n matrix: Q is m×m and R is m×n. For a
      // matrix literal of exact rational cells, both are computed exactly,
      // and each cell is a rational times the square root of a positive
      // integer, so the cells are `real`. Otherwise both are computed in
      // machine precision (`matrixResultCellType()`, `'numeric'`), so their
      // cells are `number`.
      type: ([m], context) => {
        const operand = matrixOperandShape(m);
        if (operand === undefined || operand.dims.length !== 2)
          return undefined;
        const [rows, columns] = operand.dims;
        const cell = isExactRationalMatrixLiteral(m)
          ? 'real'
          : matrixResultCellType(operand.tier, 'numeric');
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: [
              { type: tensorType(cell, [rows, rows]) },
              { type: tensorType(cell, [rows, columns]) },
            ],
          },
          context.engine._typeResolver
        );
      },
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — see
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be at least a 2D matrix
        if (shape.length !== 2) {
          return ce.error('expected-matrix', M.toString());
        }

        const [m, n] = shape;
        // `evaluate()` of a matrix of exact entries gives exact cells, or
        // stays unevaluated when an entry is not rational (`√2`, `π`).
        // `.N()` and a matrix with a float entry use machine precision.
        const result =
          numericApproximation || hasFloatEntry(M)
            ? computeQR(M, m, n, ce)
            : exactQR(M, m, n, ce);
        if (!result) return undefined;

        const { Q, R } = result;
        return ce.expr(['Tuple', Q, R]);
      },
    }),

    // Cholesky Decomposition: A = LL^T (for positive definite matrices)
    // Returns L (lower triangular matrix)
    CholeskyDecomposition: withRangeRowsListed({
      examples: ['CholeskyDecomposition([[4, 2], [2, 5]])'],
      description: 'Cholesky decomposition of a positive-definite matrix.',
      complexity: 8600,
      signature: '(matrix) -> matrix',
      parameters: [
        {
          description:
            'The symmetric positive-definite matrix; another matrix gives an error.',
          sample: '[[4, 2], [2, 5]]',
        },
      ],
      // The n×n factor L of an n×n matrix. For a matrix literal of exact
      // rational cells, L is computed exactly, and each cell is a rational
      // times the square root of a non-negative rational, so the cells are
      // `real`. Otherwise L is computed in machine precision
      // (`matrixResultCellType()`, `'numeric'`), so its cells are `number`.
      // A matrix that is not positive definite gives the error
      // `expected-positive-definite-matrix`, which no matrix type admits:
      // the declared `matrix` does not admit it either.
      type: ([m], context) => {
        const shape = (dims: number[]) => {
          const n = squareMatrixExtent(dims);
          return n === undefined ? undefined : [n, n];
        };
        if (!isExactRationalMatrixLiteral(m))
          return matrixMapType(m, 'numeric', shape, context);
        const operand = matrixOperandShape(m);
        if (operand === undefined || operand.dims.length !== 2)
          return undefined;
        const dims = shape(operand.dims);
        if (dims === undefined) return undefined;
        return BoxedType.forResult(
          tensorType('real', dims),
          context.engine._typeResolver
        );
      },
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be a square matrix
        if (shape.length !== 2 || shape[0] !== shape[1]) {
          return ce.error('expected-square-matrix', M.toString());
        }

        const n = shape[0];
        // `evaluate()` of a matrix of exact entries gives exact cells, or
        // stays unevaluated when an entry is not rational (`√2`, `π`).
        // `.N()` and a matrix with a float entry use machine precision.
        return numericApproximation || hasFloatEntry(M)
          ? computeCholesky(M, n, ce)
          : exactCholesky(M, n, ce);
      },
    }),

    // Singular Value Decomposition: A = UΣV^T
    // Returns [U, Σ, V] where U and V are orthogonal, Σ is diagonal
    SVD: withRangeRowsListed({
      examples: ['N(SVD([[3, 0], [0, 4]]))'],
      description:
        'Return the singular value decomposition of an m×n matrix A, computed in machine precision: the tuple (U, S, V) with A = U·S·Vᵀ, where U and V are orthogonal and S is diagonal.',
      complexity: 8700,
      signature: '(matrix) -> tuple',
      parameters: [
        {
          description:
            'The matrix to decompose, of any shape; a matrix of exact entries stays unevaluated outside `N`.',
          sample: '[[3, 0], [0, 4]]',
        },
      ],
      // The triple `(U, S, V)` for an m×n matrix: U is m×m, S is m×n and V
      // is n×n. All three are computed in machine precision
      // (`matrixResultCellType()`, `'numeric'`), so their cells are
      // `number`. A name bound to one of them by destructuring gets its
      // type, so `U * S` is a matrix product and keeps its order.
      type: ([m], context) => {
        const operand = matrixOperandShape(m);
        if (operand === undefined || operand.dims.length !== 2)
          return undefined;
        const [rows, columns] = operand.dims;
        const cell = matrixResultCellType(operand.tier, 'numeric');
        return BoxedType.forResult(
          {
            kind: 'tuple',
            elements: [
              { type: tensorType(cell, [rows, rows]) },
              { type: tensorType(cell, [rows, columns]) },
              { type: tensorType(cell, [columns, columns]) },
            ],
          },
          context.engine._typeResolver
        );
      },
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — see
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];

        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        // Must be a 2D matrix
        if (shape.length !== 2) {
          return ce.error('expected-matrix', M.toString());
        }

        const [m, n] = shape;
        // `computeSVD` declines a matrix with a complex entry. Such a matrix
        // is decomposed by `computeComplexSVD`, which reads the entries as
        // `SingularValues` does for a complex matrix.
        //
        // Both kernels compute in machine precision, and there is no exact
        // decomposition. So a matrix of exact entries is decomposed only
        // under `.N()`: `evaluate()` keeps an exact input exact, and
        // `SVD([[1, 2], [3, 4]])` stays unevaluated. A matrix with a float
        // entry is decomposed by `evaluate()` too. `computeComplexSVD`
        // applies the same rule itself.
        const numeric = numericApproximation || hasFloatEntry(M);
        const result =
          (numeric ? computeSVD(M, m, n, ce) : undefined) ??
          computeComplexSVD(M, m, n, ce, numericApproximation);
        if (!result) return undefined;

        const { U, S, V } = result;
        return ce.expr(['Tuple', U, S, V]);
      },
    }),

    SingularValues: withRangeRowsListed({
      examples: ['SingularValues([[3, 0], [0, 4]])'],
      description:
        'The singular values of a matrix, sorted in descending order ' +
        '(including any zero values). Exact for a matrix whose Gram matrix ' +
        'A^T·A (or A·A^T) is at most 2×2 with exact rational entries; ' +
        'numeric otherwise.',
      complexity: 8700,
      signature: '(matrix) -> list',
      parameters: [
        {
          description:
            'The matrix of any shape; an m×n matrix has min(m, n) singular values.',
          sample: '[[3, 0], [0, 4]]',
        },
      ],
      // An m×n matrix has min(m, n) singular values, zeros included. They
      // are irrational for most exact matrices and are computed in machine
      // precision for a larger one (`matrixResultCellType()`, `'numeric'`),
      // so they are `number`. The length is not known when one extent is
      // not known.
      type: ([m], context) =>
        matrixMapType(
          m,
          'numeric',
          ([rows, columns]) => [
            rows >= 0 && columns >= 0 ? Math.min(rows, columns) : -1,
          ],
          context
        ),
      // Provable declines only (the operand must be a walkable, finite tensor
      // value); success is not cheaply decidable — the exact path may bail to
      // the numeric SVD, which itself declines. See
      // `canEnumerateFiniteSource`.
      canEnumerate: canEnumerateFiniteSource,
      evaluate: (
        ops,
        { engine: ce, numericApproximation }
      ): Expression | undefined => {
        const M = ops[0];
        if (!isTensorValue(M)) return undefined;

        const shape = M.shape;
        if (shape.length !== 2)
          return ce.error('expected-matrix', M.toString());

        const [m, n] = shape;

        // Exact path: the singular values are √λ for λ an eigenvalue of the
        // Gram matrix. Use the smaller of A^T·A (n×n) and A·A^T (m×m) so it
        // has exactly min(m, n) eigenvalues. For a 1×1 or 2×2 Gram with exact
        // rational entries, the eigenvalues (hence singular values) are exact.
        const exact = exactSingularValues(M, m, n, ce);
        // Under `N()` the exact values are approximated, as for the other
        // exact results of the library.
        if (exact !== undefined)
          return numericApproximation ? exact.N() : exact;

        // Under `N()` the entries arrive as floats (`N()` of `10^20` is a
        // big decimal), and the exact closed form above does not apply. A
        // float is a decimal, so a 1×1 or 2×2 Gram matrix of those decimal
        // values still has the closed form, computed exactly and then
        // approximated at the working precision. The kernel below computes
        // in machine precision only.
        if (numericApproximation) {
          const decimal = decimalRationalMatrix(M, m, n);
          if (decimal !== undefined) {
            const closed = rationalSingularValues(decimal, m, n, ce);
            // At machine precision, the approximation of the closed form
            // can overflow in its intermediate values, which are about the
            // fourth power of the entries: the singular values of
            // `[[1e200, 1], [0, 1e200]]` read `[+∞, 0]`. A value that is not
            // finite for a matrix of finite entries is not used, and the
            // scaled kernel below answers instead.
            if (closed !== undefined) {
              const approximation = closed.N();
              if (
                !isFunction(approximation, 'List') ||
                approximation.ops.every((x) => x.isFinite === true)
              )
                return approximation;
            }
          }
        }

        // Numeric fallback: extract the singular values from the float SVD,
        // sorted descending, keeping min(m, n) of them (zeros included).
        // The kernel computes in machine precision, so a real matrix of exact
        // entries with no exact closed form above stays unevaluated under
        // `evaluate()`, and `.N()` computes its singular values. A matrix
        // with a float entry is computed by `evaluate()` too. A complex
        // matrix is `numericSingularValues`'s job, which applies the same
        // rule.
        const numeric = numericApproximation || hasFloatEntry(M);
        const result = numeric ? computeSVD(M, m, n, ce) : undefined;
        if (!result)
          return numericSingularValues(M, m, n, ce, numericApproximation);
        const vals = result.singularValues
          .slice()
          .sort((a, b) => b - a)
          .slice(0, Math.min(m, n));
        const inexact = hasFloatEntry(M);
        return ce.expr([
          'List',
          ...vals.map((v) => scaledNumber(ce, v, 0, inexact)),
        ]);
      },
    }),
  },
];

/**
 * Compute LU decomposition with partial pivoting
 * Returns P, L, U such that PA = LU
 */
function computeLU(
  M: Expression,
  n: number,
  ce: ComputeEngine
): { P: Expression; L: Expression; U: Expression } | undefined {
  if (!isTensorValue(M)) return undefined;
  // Convert the matrix to a numeric array. The algorithm below does real
  // arithmetic only, so the conversion fails for an entry that is complex or
  // not numeric, and the application then stays unevaluated. Reading only the
  // real part of a complex entry would give a wrong result.
  const A = tensorToNumericMatrix(M, n, n);
  if (!A) return undefined;

  const { perm, L, U } = luDecomposition(A);

  // Build result matrices. This route is used under `.N()` or for a matrix
  // with a float entry, so the cells of L and U are floats
  // (`matrixRoutineNumber()`).
  const box = (x: number) => matrixRoutineNumber(ce, x, true);
  const LExpr = ce.expr([
    'List',
    ...L.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);
  const UExpr = ce.expr([
    'List',
    ...U.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);

  return { P: permutationMatrix(ce, perm), L: LExpr, U: UExpr };
}

/** The n×n permutation matrix P with `P[i][perm[i]] = 1`, with exact 0 and
 * 1 cells. */
function permutationMatrix(ce: ComputeEngine, perm: number[]): Expression {
  return ce.expr([
    'List',
    ...perm.map((p) =>
      ce.expr(['List', ...perm.map((_, j) => (p === j ? ce.One : ce.Zero))])
    ),
  ]);
}

/**
 * Compute QR decomposition using Gram-Schmidt process
 * For m×n matrix, returns Q (m×m orthogonal) and R (m×n upper triangular)
 */
function computeQR(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine
): { Q: Expression; R: Expression } | undefined {
  if (!isTensorValue(M)) return undefined;
  // Convert the matrix to a numeric array. The algorithm below does real
  // arithmetic only, so the conversion fails for an entry that is complex or
  // not numeric, and the application then stays unevaluated. Reading only the
  // real part of a complex entry would give a wrong result.
  const A = tensorToNumericMatrix(M, m, n);
  if (!A) return undefined;

  const { Q, R } = qrDecomposition(A);

  // Build result matrices. This route is used under `.N()` or for a matrix
  // with a float entry, so the cells are floats (`matrixRoutineNumber()`).
  const box = (x: number) => matrixRoutineNumber(ce, x, true);
  const QExpr = ce.expr([
    'List',
    ...Q.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);
  const RExpr = ce.expr([
    'List',
    ...R.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);

  return { Q: QExpr, R: RExpr };
}

/**
 * Compute Cholesky decomposition: A = LL^T
 * Only works for positive definite matrices
 */
function computeCholesky(
  M: Expression,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;
  // Convert the matrix to a numeric array. The algorithm below does real
  // arithmetic only, so the conversion fails for an entry that is complex or
  // not numeric, and the application then stays unevaluated. Reading only the
  // real part of a complex entry would give a wrong result.
  const A = tensorToNumericMatrix(M, n, n);
  if (!A) return undefined;

  const L = choleskyDecomposition(A);
  if (typeof L === 'string') return ce.error(L, M.toString());

  // Build result matrix. This route is used under `.N()` or for a matrix
  // with a float entry, so the cells are floats (`matrixRoutineNumber()`).
  return ce.expr([
    'List',
    ...L.map((row) =>
      ce.expr(['List', ...row.map((x) => matrixRoutineNumber(ce, x, true))])
    ),
  ]);
}

/** `|a| > |b|` for two exact rationals (the denominators are positive). */
function ratAbsGreater([an, ad]: BigRat, [bn, bd]: BigRat): boolean {
  const a = an < 0n ? -an : an;
  const b = bn < 0n ? -bn : bn;
  return a * bd > b * ad;
}

/** The dot product of two vectors of exact rationals. */
function ratDot(u: ReadonlyArray<BigRat>, v: ReadonlyArray<BigRat>): BigRat {
  let sum: BigRat = [0n, 1n];
  for (let i = 0; i < u.length; i++) sum = ratAdd(sum, ratMul(u[i], v[i]));
  return sum;
}

/**
 * The exact cell `r·√s`, for an exact rational `r` and a non-negative exact
 * rational `s`. The cell is built with `ce.function()`, so the canonical
 * form keeps the radical exact (`2/3·√8` is `4/3·√2`, `√25` is `5`).
 */
function radicalCell(ce: ComputeEngine, r: BigRat, s: BigRat): Expression {
  if (r[0] === 0n || s[0] === 0n) return ce.Zero;
  return ce.function('Multiply', [
    ce.number(r),
    ce.function('Sqrt', [ce.number(s)]),
  ]);
}

/**
 * The LU decomposition `PA = LU` of an n×n matrix of exact rational entries,
 * in exact rational arithmetic. The pivot rule is the rule of the machine
 * precision route (`computeLU()`): in column k, the row with the entry of
 * largest magnitude, the first such row for a tie, and no pivot for a
 * column of zeros. So both routes give the same P, except when a rounding
 * error in machine precision changes the result of a comparison.
 *
 * `undefined` when an entry is not an exact rational (a radical, a symbol):
 * the application then stays unevaluated.
 */
function exactLU(
  M: Expression,
  n: number,
  ce: ComputeEngine
): { P: Expression; L: Expression; U: Expression } | undefined {
  const A = tensorToRationalMatrix(M, n, n);
  if (!A) return undefined;

  const L: BigRat[][] = A.map((_, i) =>
    A.map((_, j): BigRat => (i === j ? [1n, 1n] : [0n, 1n]))
  );
  const U: BigRat[][] = A.map((row) => [...row]);
  const perm: number[] = A.map((_, i) => i);

  for (let k = 0; k < n - 1; k++) {
    let maxRow = k;
    for (let i = k + 1; i < n; i++)
      if (ratAbsGreater(U[i][k], U[maxRow][k])) maxRow = i;

    if (U[maxRow][k][0] === 0n) continue; // The column is zero

    if (maxRow !== k) {
      [U[k], U[maxRow]] = [U[maxRow], U[k]];
      [perm[k], perm[maxRow]] = [perm[maxRow], perm[k]];
      for (let j = 0; j < k; j++)
        [L[k][j], L[maxRow][j]] = [L[maxRow][j], L[k][j]];
    }

    for (let i = k + 1; i < n; i++) {
      const factor = ratDiv(U[i][k], U[k][k]);
      L[i][k] = factor;
      for (let j = k; j < n; j++)
        U[i][j] = ratSub(U[i][j], ratMul(factor, U[k][j]));
    }
  }

  const box = (rows: BigRat[][]) =>
    ce.expr([
      'List',
      ...rows.map((row) => ce.expr(['List', ...row.map((x) => ce.number(x))])),
    ]);
  return { P: permutationMatrix(ce, perm), L: box(L), U: box(U) };
}

/**
 * The QR decomposition `A = QR` of an m×n matrix of exact rational entries,
 * by the Gram–Schmidt process in exact arithmetic. Q is m×m and orthogonal,
 * R is m×n and upper triangular, and the diagonal of R is non-negative, the
 * same convention as the machine precision route (`computeQR()`).
 *
 * Column k of Q is `w / √s`, where `w` is a vector of integers with no
 * common factor and `s = w·w`. `w` is the part of column k of A that is
 * orthogonal to the columns of Q before it. When that part is zero (column
 * k of A depends on the columns before it), or when k ≥ n, `w` comes from
 * the first standard basis vector that is not in the span of the columns
 * before it, and `R[k][k]` is 0. Each cell of Q and R is a rational times
 * `√s`.
 *
 * `undefined` when an entry is not an exact rational (a radical, a symbol):
 * the application then stays unevaluated.
 */
function exactQR(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine
): { Q: Expression; R: Expression } | undefined {
  const A = tensorToRationalMatrix(M, m, n);
  if (!A) return undefined;

  const zero: BigRat = [0n, 1n];
  const column = (j: number): BigRat[] => A.map((row) => row[j]);
  // The orthogonal vectors (integer entries) and their squared norms
  const W: BigRat[][] = [];
  const S: BigRat[] = [];

  // The part of `v` that is orthogonal to the vectors in `W`
  const residual = (v: BigRat[]): BigRat[] => {
    let r = v;
    for (let i = 0; i < W.length; i++) {
      const c = ratDiv(ratDot(r, W[i]), S[i]);
      if (c[0] !== 0n) r = r.map((x, k) => ratSub(x, ratMul(c, W[i][k])));
    }
    return r;
  };

  // A positive multiple of `v` with integer entries that have no common
  // factor
  const primitive = (v: BigRat[]): BigRat[] => {
    let lcm = 1n;
    for (const [, d] of v) lcm = (lcm / ratGcd(lcm, d)) * d;
    const ints = v.map(([num, d]) => num * (lcm / d));
    let g = 0n;
    for (const x of ints) g = ratGcd(g, x);
    return ints.map((x): BigRat => [x / g, 1n]);
  };

  let nextBasis = 0;
  for (let k = 0; k < m; k++) {
    let v = k < n ? residual(column(k)) : undefined;
    if (v === undefined || v.every((x) => x[0] === 0n)) {
      v = undefined;
      while (v === undefined && nextBasis < m) {
        const e = A.map((_, i): BigRat => (i === nextBasis ? [1n, 1n] : zero));
        nextBasis += 1;
        const r = residual(e);
        if (r.some((x) => x[0] !== 0n)) v = r;
      }
      // Unreachable: fewer than m orthogonal vectors do not span the space
      if (v === undefined) return undefined;
    }
    const w = primitive(v);
    W.push(w);
    S.push(ratDot(w, w));
  }

  // Q[i][k] = (w_k[i] / s_k)·√s_k and R[k][j] = (a_j·w_k / s_k)·√s_k. For
  // a column w_k of the Gram–Schmidt process, a_k·w_k = |v_k|·|w_k| > 0.
  const Q = A.map((_, i) =>
    W.map((w, k) => radicalCell(ce, ratDiv(w[i], S[k]), S[k]))
  );
  const R = A.map((_, k) =>
    A[0].map((_, j) =>
      j < k
        ? ce.Zero
        : radicalCell(ce, ratDiv(ratDot(column(j), W[k]), S[k]), S[k])
    )
  );

  const box = (rows: Expression[][]) =>
    ce.expr(['List', ...rows.map((row) => ce.expr(['List', ...row]))]);
  return { Q: box(Q), R: box(R) };
}

/**
 * The Cholesky decomposition `A = L Lᵀ` of an n×n matrix of exact rational
 * entries, in exact arithmetic, as `L = L̃ √D` from the decomposition
 * `A = L̃ D L̃ᵀ`: `L̃` is lower triangular with a unit diagonal and `D` is
 * diagonal, both rational. So `L[i][j] = L̃[i][j]·√D[j]`.
 *
 * As in the machine precision route (`computeCholesky()`), the result is
 * the error `expected-symmetric-matrix` when A is not symmetric, and the
 * error `expected-positive-definite-matrix` when an entry of D is negative,
 * or when an entry of D other than the last one is zero.
 *
 * `undefined` when an entry is not an exact rational (a radical, a symbol):
 * the application then stays unevaluated.
 */
function exactCholesky(
  M: Expression,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  const A = tensorToRationalMatrix(M, n, n);
  if (!A) return undefined;

  // The algorithm reads only the lower triangle, so a matrix that is not
  // symmetric would give an L with L·Lᵀ ≠ A.
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++)
      if (ratSub(A[i][j], A[j][i])[0] !== 0n)
        return ce.error('expected-symmetric-matrix', M.toString());

  const Lt: BigRat[][] = A.map((_, i) =>
    A.map((_, j): BigRat => (i === j ? [1n, 1n] : [0n, 1n]))
  );
  const D: BigRat[] = [];

  for (let j = 0; j < n; j++) {
    let d = A[j][j];
    for (let k = 0; k < j; k++)
      d = ratSub(d, ratMul(ratMul(Lt[j][k], Lt[j][k]), D[k]));
    if (d[0] < 0n || (d[0] === 0n && j < n - 1))
      return ce.error('expected-positive-definite-matrix', M.toString());
    D.push(d);
    for (let i = j + 1; i < n; i++) {
      let x = A[i][j];
      for (let k = 0; k < j; k++)
        x = ratSub(x, ratMul(ratMul(Lt[i][k], Lt[j][k]), D[k]));
      Lt[i][j] = ratDiv(x, d);
    }
  }

  return ce.expr([
    'List',
    ...Lt.map((row, i) =>
      ce.expr([
        'List',
        ...row.map((x, j) => (j > i ? ce.Zero : radicalCell(ce, x, D[j]))),
      ])
    ),
  ]);
}

/**
 * Compute the singular value decomposition `A = U Σ Vᵀ` of a real matrix in
 * machine precision, with `singularValueDecomposition()`
 * (`numerics/linear-algebra.ts`): U is `m × m`, Σ is `m × n`, V is `n × n`,
 * and the singular values (the `min(m, n)` diagonal entries of Σ) are in
 * descending order.
 */
function computeSVD(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine
):
  | { U: Expression; S: Expression; V: Expression; singularValues: number[] }
  | undefined {
  if (!isTensorValue(M)) return undefined;
  // Convert the matrix to a numeric array. The algorithm below does real
  // arithmetic only, so the conversion fails for an entry that is complex or
  // not numeric, and the application then stays unevaluated. Reading only the
  // real part of a complex entry would give a wrong result.
  const A = tensorToNumericMatrix(M, m, n);
  if (!A) return undefined;

  const svd = squareSingularValueDecomposition(A);
  if (!svd) return undefined;
  const { U, S, V, sigma: singularValues } = svd;

  // Build result matrices: floats when the input has a float entry
  // (`matrixRoutineNumber()`)
  const inexact = hasFloatEntry(M);
  const box = (x: number) => matrixRoutineNumber(ce, x, inexact);
  const UExpr = ce.expr([
    'List',
    ...U.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);
  const SExpr = ce.expr([
    'List',
    ...S.map((row) =>
      ce.expr(['List', ...row.map((x) => scaledNumber(ce, x, 0, inexact))])
    ),
  ]);
  const VExpr = ce.expr([
    'List',
    ...V.map((row) => ce.expr(['List', ...row.map(box)])),
  ]);

  return { U: UExpr, S: SExpr, V: VExpr, singularValues };
}

/**
 * The singular values of a matrix that `computeSVD` declines — a matrix with
 * a complex entry, or with an entry that a float64 cannot hold (`10^400`) —
 * in machine precision, sorted in descending order, or `undefined`.
 *
 * They are computed by `singularValues()` (`numerics/linear-algebra.ts`),
 * with the one-sided Jacobi method, for a complex matrix of any size. The
 * entries are first divided by a power of ten when a float64 cannot hold
 * one of them (`scaledMachineMatrix`), and the singular values are then big
 * decimals.
 *
 * A matrix of exact entries has no numeric answer under `evaluate()`: the
 * application stays unevaluated, and `.N()` answers. A symbolic entry, or a
 * NaN or infinite entry, leaves the application unevaluated. So does a
 * matrix whose nonzero entry magnitudes span more than
 * `10^MAX_SINGULAR_VALUE_RANGE_EXPONENT`: its small singular values would
 * come back as 0 (the singular values of
 * `[[10^400, 1, 0], [0, 1, 0], [0, 0, 1]]` are `10^400, 1, 1`, not
 * `10^400, 0, 0`).
 */
function numericSingularValues(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const scaled = numericMachineMatrix(M, m, n, ce, numericApproximation);
  if (scaled === undefined) return undefined;
  const { re, im, exponent } = scaled;
  return ce.expr([
    'List',
    ...singularValues(re, im).map((v) =>
      scaledNumber(ce, v, exponent, hasFloatEntry(M))
    ),
  ]);
}

/**
 * The numeric values of the entries of an `m × n` matrix as a machine
 * matrix (`scaledMachineMatrix`), for the singular value kernel, or
 * `undefined`.
 *
 * The result is `undefined` for a symbolic, NaN or infinite entry, for a
 * matrix of exact entries under `evaluate()` (only `.N()` gives a numeric
 * answer for it), and for a matrix whose nonzero entry magnitudes span more
 * than `10^MAX_SINGULAR_VALUE_RANGE_EXPONENT` (its small singular values
 * would come back as 0). `SingularValues` and `SVD` read a complex matrix
 * with this function, and `MatrixExp` reads every numeric matrix with it.
 */
function numericMachineMatrix(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): { re: number[][]; im: number[][]; exponent: number } | undefined {
  const packed = packTensor(ce, M);
  if (!packed) return undefined;
  const isFiniteValue = (big: BigDecimal | undefined, x: number) =>
    big !== undefined ? big.isFinite() : Number.isFinite(x);
  const values: Expression[] = [];
  let allExact = true;
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) {
      const entry = tensorCellExpression(
        ce,
        packed.at(i + 1, j + 1),
        packed.holdsFloat
      );
      if (isNumber(entry) && !entry.isExact) allExact = false;
      const v = entry.N();
      if (!isNumber(v)) return undefined;
      if (!isFiniteValue(v.bignumRe, v.re) || !isFiniteValue(v.bignumIm, v.im))
        return undefined;
      values.push(v);
    }
  if (allExact && !numericApproximation) return undefined;
  const { re, im, exponent, wideRange } = scaledMachineMatrix(values, m, n);
  // The small singular values of a matrix with a wide range of entry
  // magnitudes would come back as 0 (see `scaledMachineMatrix`).
  if (wideRange) return undefined;
  return { re, im, exponent };
}

/**
 * The singular value decomposition `A = U Σ Vᴴ` of a matrix with a complex
 * entry, in machine precision, with `singularValueDecomposition()`
 * (`numerics/linear-algebra.ts`): U is a unitary `m × m` matrix, Σ is `m × n`
 * with the singular values in descending order on its diagonal, and V is a
 * unitary `n × n` matrix. `Vᴴ` is the conjugate transpose of V.
 *
 * The entries are read as `SingularValues` reads a complex matrix
 * (`numericMachineMatrix`): a matrix of exact entries is decomposed only
 * under `.N()`, and the singular values are multiplied back by the power of
 * ten that the entries were divided by. The result is `undefined` when no
 * entry has a nonzero imaginary part: a real matrix is `computeSVD`'s job,
 * and a real matrix that `computeSVD` declines stays unevaluated.
 */
function computeComplexSVD(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): { U: Expression; S: Expression; V: Expression } | undefined {
  const scaled = numericMachineMatrix(M, m, n, ce, numericApproximation);
  if (scaled === undefined) return undefined;
  const { re, im, exponent } = scaled;
  if (im.every((row) => row.every((x) => x === 0))) return undefined;

  const svd = singularValueDecomposition(re, im);
  if (!svd) return undefined;

  // The kernel gives `min(m, n)` orthonormal columns for U and for V.
  // Complete the one with fewer columns than rows to a square unitary
  // matrix.
  const square = (qRe: number[][], qIm: number[][], size: number) => {
    const pad = (row: number[]) => [
      ...row,
      ...new Array(size - row.length).fill(0),
    ];
    const sRe = qRe.map(pad);
    const sIm = qIm.map(pad);
    completeOrthonormalColumns(sRe, sIm);
    return { re: sRe, im: sIm };
  };
  // An entry is computed in doubles. A complex entry is a float, even when
  // both its parts are integers (`ce.complex()` would box such a value
  // exact). A real entry is boxed by `matrixRoutineNumber()`: a float when
  // the input has a float entry. `+ 0` turns a -0 into 0.
  const inexact = hasFloatEntry(M);
  const entry = (x: number, y: number) =>
    y === 0
      ? matrixRoutineNumber(ce, x, inexact)
      : ce.number(ce._inexactNumericValue({ re: x + 0, im: y + 0 }));
  const matrix = (q: { re: number[][]; im: number[][] }) =>
    ce.expr([
      'List',
      ...q.re.map((row, i) =>
        ce.expr(['List', ...row.map((x, j) => entry(x, q.im[i][j]))])
      ),
    ]);

  const S: Expression[][] = [];
  for (let i = 0; i < m; i++) {
    S.push([]);
    for (let j = 0; j < n; j++)
      S[i].push(
        i === j
          ? scaledNumber(ce, svd.sigma[i], exponent, inexact)
          : matrixRoutineNumber(ce, 0, inexact)
      );
  }

  return {
    U: matrix(square(svd.uRe, svd.uIm, m)),
    S: ce.expr(['List', ...S.map((row) => ce.expr(['List', ...row]))]),
    V: matrix(square(svd.vRe, svd.vIm, n)),
  };
}

/**
 * Principal matrix square root of an exact 2×2 positive-semidefinite matrix,
 * via the closed form √M = (M + √(det M)·I) / √(tr M + 2·√(det M)). Returns
 * `undefined` when the entries are not exact rationals, or when the matrix is
 * not positive semidefinite (det < 0 or tr ≤ 0), so the caller can preserve
 * its current (symbolic/inert) behavior.
 */
function matrixSqrt2x2Exact(
  A: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(A)) return undefined;
  // Require exact rational entries.
  if (tensorToRationalMatrix(A, 2, 2) === undefined) return undefined;

  const aTensor = packTensor(ce, A);
  if (!aTensor) return undefined;

  const a = tensorCellExpression(ce, aTensor.at(1, 1), aTensor.holdsFloat);
  const b = tensorCellExpression(ce, aTensor.at(1, 2), aTensor.holdsFloat);
  const c = tensorCellExpression(ce, aTensor.at(2, 1), aTensor.holdsFloat);
  const d = tensorCellExpression(ce, aTensor.at(2, 2), aTensor.holdsFloat);

  const tr = ce.function('Add', [a, d]).evaluate();
  const det = ce
    .function('Subtract', [
      ce.function('Multiply', [a, d]),
      ce.function('Multiply', [b, c]),
    ])
    .evaluate();

  // Principal (real) root branch: det ≥ 0 and tr > 0 guarantee a
  // positive-semidefinite matrix (both eigenvalues ≥ 0), hence a real result
  // with a nonzero denominator.
  const detVal = det.re;
  const trVal = tr.re;
  if (detVal === undefined || trVal === undefined) return undefined;
  if (detVal < 0 || trVal <= 0) return undefined;

  const s = ce.function('Sqrt', [det]);
  const denom = ce.function('Sqrt', [
    ce.function('Add', [tr, ce.function('Multiply', [2, s])]),
  ]);
  const inner = ce.expr([
    'List',
    ['List', ce.function('Add', [a, s]), b],
    ['List', c, ce.function('Add', [d, s])],
  ]);
  return ce
    .function('Multiply', [ce.function('Divide', [ce.One, denom]), inner])
    .evaluate();
}

/**
 * The largest order of a matrix that `MatrixExp` computes exactly by a
 * finite series or by the recurrence of Parlett: each takes up to `n`
 * products of `n × n` matrices of expressions, and the exact entries grow
 * with `n`. A diagonal matrix has no limit. A larger matrix of numbers has
 * a value under `.N()`.
 */
const MAX_EXACT_MATRIX_EXP_ORDER = 8;

/** The product of two `n × n` matrices of expressions, each entry
 * evaluated. The cells are multiplied with `cellProduct()`. */
function expressionMatrixProduct(
  ce: ComputeEngine,
  x: Expression[][],
  y: Expression[][],
  exactProducts: boolean
): Expression[][] {
  const n = x.length;
  return x.map((row) =>
    Array.from({ length: n }, (_, j) =>
      addAll(
        row.map((v, k) => cellProduct(ce, v, y[k][j], exactProducts))
      ).evaluate()
    )
  );
}

/** True when `x` is the exact number 0. `is(0)` compares within the
 *  tolerance of the engine, so it takes `10^-30` for 0: a structural
 *  decision of `MatrixExp` that used it would drop that entry. */
function isExactZero(x: Expression): boolean {
  return isNumber(x) && x.isExact && x.isSame(0);
}

/**
 * `e^c · Σ_{k=0}^{n−1} (s·N)^k / k!`, with `s = 1` when `s` is `undefined`,
 * the exponential of `c·I + s·N` when the `n × n` matrix `N` is nilpotent,
 * or `undefined` when `N^n` is not the zero matrix (the entries of each
 * power are tested with `isExactZero`, so a power that is zero but not
 * proved so also gives `undefined`). `c·I` commutes with `N`, so
 * `e^(cI + sN) = e^c · e^(sN)`, and the series of `e^(sN)` ends at
 * `N^(n−1)`.
 */
function nilpotentExp(
  ce: ComputeEngine,
  c: Expression,
  N: Expression[][],
  s: Expression | undefined
): Expression[][] | undefined {
  const n = N.length;
  const factor = ce.function('Exp', [c]);
  // `terms[i][j]` holds the terms of the entry `(i, j)` of the sum.
  const terms: Expression[][][] = N.map((row, i) =>
    row.map((_, j) => (i === j ? [ce.One] : []))
  );
  let power = N;
  let coefficient: Expression = ce.One;
  // The cells of each power hold only the square roots of the cells of `N`
  const exactProducts = holdsFewRadicals(N.flat());
  for (let k = 1; k <= n; k++) {
    if (power.every((row) => row.every(isExactZero)))
      return terms.map((row) =>
        row.map((t) =>
          t.length === 0 ? ce.Zero : factor.mul(addAll(t)).evaluate()
        )
      );
    if (k === n) return undefined;
    // Every power of a nilpotent matrix has the trace 0: a matrix that
    // fails this test is rejected before the remaining products. Only a
    // number is tested: a symbolic trace can have the value 0. A float
    // trace is rejected too: the numeric route computes such a matrix.
    const trace = addAll(power.map((row, i) => row[i])).evaluate();
    if (isNumber(trace) && !isExactZero(trace)) return undefined;
    coefficient = coefficient.mul(s ?? ce.One).div(k);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (!isExactZero(power[i][j]))
          terms[i][j].push(coefficient.mul(power[i][j]));
    power = expressionMatrixProduct(ce, power, N, exactProducts);
  }
  return undefined;
}

/**
 * The exponential `e^A` of a square matrix `A` of order `n` in exact
 * arithmetic, as a `List` of rows, or `undefined` when no exact route
 * applies. The entries of `A` can be symbolic in the first two routes:
 *
 * - A diagonal matrix: `e^A` is diagonal with the entries `e^(aᵢᵢ)`.
 * - A triangular matrix whose diagonal entries are the same expression
 *   `c`: `A = cI + N` with `N` strictly triangular, so nilpotent
 *   (`nilpotentExp`).
 *
 * The other routes need `A = s·M`, where `s` is an expression (1 for a
 * matrix of numbers) and every entry of `M` is an exact number
 * (`scalarTimesExactMatrix`). The formulas below are valid for every value
 * of `s`, `s = 0` included, so a symbolic `s` gives the closed form of
 * `e^(tM)`. They are tried in this order:
 *
 * - `M` triangular with distinct diagonal entries: the recurrence of
 *   Parlett for `f(x) = e^(sx)`, which needs `mⱼⱼ − mᵢᵢ ≠ 0`. A chain of
 *   decays, `N' = ΛN` with a lower triangular `Λ`, is such a matrix. The
 *   diagonal entries of the result are `e^(s·mᵢᵢ)`, simpler than those of
 *   the closed form of order 2.
 * - Order 2: with `h = tr(M)/2` and `q² = h² − det(M)`,
 *   `e^(sM) = e^(sh) (cosh(sq) I + sinh(sq)/q (M − hI))`. The two
 *   functions of `q` are even, so any square root `q` of `q²` gives the
 *   same matrix. When `q² = 0`, the second term is `s (M − hI)`; when `q²`
 *   is negative, `q = iw` and the functions are `cos(sw)` and
 *   `sin(sw)/w`.
 * - `M − μI` nilpotent, with `μ = tr(M)/n` (the only possible eigenvalue
 *   of such a matrix): `e^(sM) = e^(sμ) e^(s(M − μI))`, a finite series.
 *   A nilpotent matrix and a Jordan block are such matrices.
 *
 * Any other matrix gives `undefined`: an exact `n × n` matrix needs its
 * eigenvalues for an exact value, and the numeric route applies under
 * `.N()`.
 */
function exactMatrixExp(
  ce: ComputeEngine,
  A: Expression,
  n: number
): Expression | undefined {
  const packed = packTensor(ce, A);
  if (!packed) return undefined;
  const a: Expression[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) =>
      tensorCellExpression(ce, packed.at(i + 1, j + 1), packed.holdsFloat)
    )
  );
  const list = (cells: Expression[][]) =>
    ce.function(
      'List',
      cells.map((row) => ce.function('List', row))
    );

  let upper = true; // every entry below the diagonal is 0
  let lower = true; // every entry above the diagonal is 0
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i > j && !isExactZero(a[i][j])) upper = false;
      if (i < j && !isExactZero(a[i][j])) lower = false;
    }

  if (upper && lower)
    return list(
      a.map((row, i) =>
        row.map((x, j) =>
          i === j ? ce.function('Exp', [x]).evaluate() : ce.Zero
        )
      )
    );

  if (n > MAX_EXACT_MATRIX_EXP_ORDER) return undefined;

  // The strictly triangular part of `A`, when `A` is triangular.
  const offDiagonal = (x: Expression[][]) =>
    x.map((row, i) => row.map((v, j) => (i === j ? ce.Zero : v)));

  if ((upper || lower) && a.every((row, i) => row[i].isSame(a[0][0]))) {
    const result = nilpotentExp(ce, a[0][0], offDiagonal(a), undefined);
    if (result !== undefined) return list(result);
  }

  const factored = scalarTimesExactMatrix(ce, a);
  if (factored === undefined) return undefined;
  const { s, m } = factored;

  const mUpper = m.every((row, i) =>
    row.every((x, j) => j >= i || isExactZero(x))
  );
  const mLower = m.every((row, i) =>
    row.every((x, j) => j <= i || isExactZero(x))
  );
  const distinct =
    (mUpper || mLower) &&
    m.every((row, i) =>
      m.every((other, j) => {
        if (j <= i) return true;
        const d = row[i].sub(other[j]);
        return isNumber(d) && d.isExact && !isExactZero(d);
      })
    );
  if (distinct) {
    // Parlett's recurrence is written for an upper triangular matrix; the
    // exponential of the transpose is the transpose of the exponential.
    const t = mUpper ? m : m.map((row, i) => row.map((_, j) => m[j][i]));
    const F: Expression[][] = t.map((row, i) =>
      row.map((x, j) =>
        i === j ? ce.function('Exp', [s.mul(x)]).evaluate() : ce.Zero
      )
    );
    for (let d = 1; d < n; d++)
      for (let i = 0; i + d < n; i++) {
        const j = i + d;
        // From F·T = T·F at (i, j), with the sum over i < k < j:
        // F_ij (t_jj − t_ii) = t_ij (F_jj − F_ii) + Σ (t_ik F_kj − F_ik t_kj)
        const terms = [t[i][j].mul(F[j][j].sub(F[i][i]))];
        for (let k = i + 1; k < j; k++)
          terms.push(t[i][k].mul(F[k][j]).sub(F[i][k].mul(t[k][j])));
        F[i][j] = addAll(terms).div(t[j][j].sub(t[i][i])).evaluate();
      }
    return list(mUpper ? F : F.map((row, i) => row.map((_, j) => F[j][i])));
  }

  if (n === 2) {
    const [[m11, m12], [m21, m22]] = m;
    const h = m11.add(m22).div(2).evaluate();
    const q2 = m11.sub(m22).div(2).pow(2).add(m12.mul(m21)).evaluate();
    if (!isNumber(q2) || !q2.isExact) return undefined;
    let C: Expression;
    let S: Expression;
    if (isExactZero(q2)) {
      C = ce.One;
      S = s;
    } else if (q2.isNegative === true) {
      const w = q2.neg().sqrt().evaluate();
      if (hasInexactLiteral(w)) return undefined;
      // `Cos` and `Sin` read their operand in `ce.angularUnit`, and `s·w`
      // is in radians: divide by the radians per unit (`π/180` in degrees).
      const angle = ce.function('Divide', [s.mul(w), angularChainFactor(ce)]);
      C = ce.function('Cos', [angle]);
      S = ce.function('Sin', [angle]).div(w);
    } else {
      const q = q2.sqrt().evaluate();
      if (hasInexactLiteral(q)) return undefined;
      C = ce.function('Cosh', [s.mul(q)]);
      S = ce.function('Sinh', [s.mul(q)]).div(q);
    }
    const E = ce.function('Exp', [s.mul(h)]);
    return list(
      m.map((row, i) =>
        row.map((x, j) =>
          E.mul(i === j ? C.add(S.mul(x.sub(h))) : S.mul(x)).evaluate()
        )
      )
    );
  }

  const mu = addAll(m.map((row, i) => row[i]))
    .div(n)
    .evaluate();
  const shifted = m.map((row, i) =>
    row.map((x, j) => (i === j ? x.sub(mu).evaluate() : x))
  );
  const result = nilpotentExp(ce, s.mul(mu), shifted, s);
  return result === undefined ? undefined : list(result);
}

/**
 * `{ s, m }` with `A = s·M`, where `a` holds the entries of `A` and `m`
 * those of `M`, and every entry of `M` is an exact number literal; or
 * `undefined`. `s` is 1 when the entries of `A` are exact numbers. For a
 * matrix with a symbolic entry, `s` is the expression of the first nonzero
 * entry without its numeric coefficient (`t` for `-2t`), and each entry
 * divided by `s` must evaluate to an exact number: `[[0, t], [-t, 0]]` is
 * `t·[[0, 1], [-1, 0]]`.
 *
 * The quotient `x/s` cancels `s`, which is not valid when `s = 0`. This
 * does not make the exponential wrong at `s = 0`: there `A` is the zero
 * matrix, and every formula of `exactMatrixExp` gives the identity for any
 * `M` when `s = 0`.
 */
function scalarTimesExactMatrix(
  ce: ComputeEngine,
  a: Expression[][]
): { s: Expression; m: Expression[][] } | undefined {
  // A rational or a Gaussian rational: the sum of two radicals
  // (`√2 + √3`) is not an exact number literal, and the arithmetic of the
  // routes would approximate it.
  if (a.every((row) => row.every(isExactFraction))) return { s: ce.One, m: a };
  const first = a.flat().find((x) => !isExactZero(x));
  if (first === undefined) return undefined;
  const s = first.toNumericValue()[1];
  if (isNumber(s)) return undefined;
  const m = a.map((row) =>
    row.map((x) => (isExactZero(x) ? ce.Zero : x.div(s).evaluate()))
  );
  if (!m.every((row) => row.every(isExactFraction))) return undefined;
  return { s, m };
}

/**
 * The exponential of the square matrix `A` of order `n` in machine
 * precision (`matrixExponential`, `numerics/matrix-exponential.ts`), as a
 * `List` of rows of floats, or `undefined`.
 *
 * The entries are read by `numericMachineMatrix`: a matrix of exact
 * entries has a value only under `.N()`, and a symbolic, NaN or infinite
 * entry gives `undefined`. A matrix with an entry outside the range of a
 * double also gives `undefined`: the kernel cannot take the power of ten
 * that `numericMachineMatrix` divides the entries by, because the
 * exponential is not homogeneous. So does a result with an entry that
 * overflows a double, which would otherwise be `+∞` where the value is
 * finite.
 */
function numericMatrixExp(
  ce: ComputeEngine,
  A: Expression,
  n: number,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const scaled = numericMachineMatrix(A, n, n, ce, numericApproximation);
  if (scaled === undefined || scaled.exponent !== 0) return undefined;
  const result = matrixExponential(scaled.re, scaled.im);
  if (result === undefined) return undefined;
  return ce.function(
    'List',
    result.re.map((row, i) =>
      ce.function(
        'List',
        row.map((x, j) => {
          const y = result.im[i][j];
          return y === 0
            ? matrixRoutineNumber(ce, x, true)
            : ce.number(ce._inexactNumericValue({ re: x + 0, im: y + 0 }));
        })
      )
    )
  );
}

/**
 * Exact singular values of a matrix, or `undefined` when they cannot be
 * computed exactly (non-rational entries, or a Gram matrix larger than 2×2).
 * The singular values are √λ for λ an eigenvalue of the Gram matrix; the
 * smaller of A^T·A (n×n) and A·A^T (m×m) is used so it has exactly min(m, n)
 * eigenvalues. Returns a `List` sorted in descending order (zeros included).
 */
function exactSingularValues(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;
  const g = Math.min(m, n);
  if (g > 2) return undefined;

  const rational = tensorToRationalMatrix(M, m, n);
  if (rational === undefined) return exactComplexSingularValues(M, m, n, ce);
  return rationalSingularValues(rational, m, n, ce);
}

/**
 * The singular values of an `m × n` matrix of rationals whose Gram matrix
 * is 1×1 or 2×2 (`min(m, n) ≤ 2`), by the closed form: `√λ` for `λ` an
 * eigenvalue of the Gram matrix. `undefined` for a larger Gram matrix.
 */
function rationalSingularValues(
  rational: BigRat[][],
  m: number,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  const g = Math.min(m, n);
  if (g > 2) return undefined;

  // Gram entry: A^T·A when n ≤ m (g = n), else A·A^T (g = m).
  const useAtA = n <= m;
  const gram = (i: number, j: number): BigRat => {
    let sum: BigRat = [0n, 1n];
    const len = useAtA ? m : n;
    for (let k = 0; k < len; k++) {
      const x = useAtA ? rational[k][i] : rational[i][k];
      const y = useAtA ? rational[k][j] : rational[j][k];
      sum = ratAdd(sum, ratMul(x, y));
    }
    return sum;
  };

  if (g === 1) {
    const g00 = gram(0, 0);
    return ce.expr(['List', ce.function('Sqrt', [ce.number(g00)]).evaluate()]);
  }

  // 2×2 Gram: eigenvalues λ = (tr ± √(tr² − 4·det)) / 2, with λ₁ ≥ λ₂ ≥ 0
  // (the Gram matrix is positive semidefinite). Singular values √λ are then
  // already in descending order.
  const g00 = gram(0, 0);
  const g11 = gram(1, 1);
  const g01 = gram(0, 1);
  const trRat = ratAdd(g00, g11);
  const detRat = ratSub(ratMul(g00, g11), ratMul(g01, g01));
  return gram2x2SingularValues(ce.number(trRat), ce.number(detRat), ce);
}

/**
 * The two singular values √λ₁ ≥ √λ₂ of a matrix whose 2×2 Gram matrix has
 * the trace `tr` and the determinant `det`, two exact rationals. The Gram
 * matrix is Hermitian positive semidefinite, so
 * λ = (tr ± √(tr² − 4·det)) / 2 are real and non-negative, and the list is
 * already in descending order.
 *
 * When the numerator or the denominator of the trace or of the radicand
 * `tr² − 4·det` is not a safe integer (entries such as `10^200`), the
 * evaluation of the closed form can give a sum such as
 * `(7·10^400 + √(45·10^800)) / 2` a value that was computed as a float and
 * read back as an exact integer, and the result was then
 * `√6.85410196624968454462e+400`, an exact expression of a rounded value.
 * So the Gram matrix is first divided by `10^(2k)`, for `10^k` near the
 * square root of the trace, and the singular values are `10^k` times those
 * of the smaller Gram matrix: `SingularValues([[10^200, 10^200], [10^200, 2 ·
 * 10^200]])` is `10^200 · √((7 ± 3√5) / 2)`. When the scaled trace or
 * radicand still does not fit a safe integer (entries such as `10^200 + 1`),
 * the closed form is returned in its canonical form, not evaluated: it is
 * exact, and `.N()` of it is the big decimal value.
 */
function gram2x2SingularValues(
  tr: Expression,
  det: Expression,
  ce: ComputeEngine
): Expression {
  const toBigRat = (x: Expression): BigRat | undefined => {
    const r = asRational(x);
    return r === undefined ? undefined : [BigInt(r[0]), BigInt(r[1])];
  };
  const trRat = toBigRat(tr);
  const detRat = toBigRat(det);
  if (trRat !== undefined && detRat !== undefined) {
    const safe = ([p, q]: BigRat) =>
      (p < 0n ? -p : p) <= BigInt(Number.MAX_SAFE_INTEGER) &&
      q <= BigInt(Number.MAX_SAFE_INTEGER);
    const radicand = (t: BigRat, d: BigRat) =>
      ratSub(ratMul(t, t), ratMul([4n, 1n], d));
    if (!safe(trRat) || !safe(radicand(trRat, detRat))) {
      // The decimal exponent of the trace, and half of it.
      const digits = (x: bigint) => (x < 0n ? -x : x).toString().length;
      const k = Math.floor((digits(trRat[0]) - digits(trRat[1])) / 2);
      const tenTo = (e: number): BigRat =>
        e >= 0 ? [10n ** BigInt(e), 1n] : [1n, 10n ** BigInt(-e)];
      const t = ratMul(trRat, tenTo(-2 * k));
      const d = ratMul(detRat, tenTo(-4 * k));
      if (safe(t) && safe(radicand(t, d)))
        return ce.expr([
          'List',
          ...gram2x2Roots(ce.number(t), ce.number(d), ce).map((root) =>
            ce
              .function('Multiply', [ce.function('Power', [10, k]), root])
              .evaluate()
          ),
        ]);
      // The canonical closed form, not evaluated. The halving is a product
      // with `1/2`, not a `Divide`: canonicalizing the quotient of such a
      // sum by 2 folds it to a rounded number. The smaller eigenvalue is
      // `λ₂ = det / λ₁ = 2·det / (tr + √(tr² − 4·det))`, not
      // `(tr − √(tr² − 4·det)) / 2`: the difference loses every digit
      // under `.N()` when `λ₂` is much smaller than `λ₁`, as in
      // `[[10^200, 10^200], [10^200, 10^200 + 1]]`, whose singular values
      // are about `2·10^200` and `1/2`.
      const sum = ce.function('Add', [
        tr,
        ce.function('Sqrt', [ce.number(radicand(trRat, detRat))]),
      ]);
      return ce.expr([
        'List',
        ce.function('Sqrt', [
          ce.function('Multiply', [ce.number([1, 2]), sum]),
        ]),
        ce.function('Sqrt', [
          ce.function('Multiply', [
            ce.number(ratMul([2n, 1n], detRat)),
            ce.function('Power', [sum, -1]),
          ]),
        ]),
      ]);
    }
  }
  return ce.expr([
    'List',
    ...gram2x2Roots(tr, det, ce).map((root) => root.evaluate()),
  ]);
}

/** The two roots `√λ₁`, `√λ₂` of the closed form of
 * `gram2x2SingularValues`, not evaluated. */
function gram2x2Roots(
  tr: Expression,
  det: Expression,
  ce: ComputeEngine
): [Expression, Expression] {
  const disc = ce.function('Sqrt', [
    ce.function('Subtract', [
      ce.function('Power', [tr, 2]),
      ce.function('Multiply', [4, det]),
    ]),
  ]);
  const lambda1 = ce.function('Divide', [ce.function('Add', [tr, disc]), 2]);
  const lambda2 = ce.function('Divide', [
    ce.function('Subtract', [tr, disc]),
    2,
  ]);
  return [ce.function('Sqrt', [lambda1]), ce.function('Sqrt', [lambda2])];
}

/**
 * Exact singular values of a matrix with exact complex entries (Gaussian
 * rationals such as `1 + i` or `1/2 - 3i`), or `undefined` when they cannot
 * be computed exactly. The Gram matrix is the conjugate product Aᴴ·A (or
 * A·Aᴴ, whichever is at most 2×2): its trace Σ|aᵢⱼ|² and its determinant are
 * real, so the closed form of `gram2x2SingularValues` applies. The result is
 * accepted only when the trace and the determinant evaluate to exact
 * rationals.
 */
function exactComplexSingularValues(
  M: Expression,
  m: number,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;
  const packed = packTensor(ce, M);
  if (!packed) return undefined;
  // An exact entry always packs in the `expression` dtype, so a machine
  // tensor has no exact entry: decline before boxing its cells.
  if (packed.dtype === 'float64' || packed.dtype === 'complex128')
    return undefined;
  const entries: Expression[][] = [];
  for (let i = 0; i < m; i++) {
    const row: Expression[] = [];
    for (let j = 0; j < n; j++) {
      const entry = tensorCellExpression(
        ce,
        packed.at(i + 1, j + 1),
        packed.holdsFloat
      );
      if (!isNumber(entry) || !entry.isExact) return undefined;
      row.push(entry);
    }
    entries.push(row);
  }

  // Gram entry: (Aᴴ·A)ᵢⱼ when n ≤ m, else (A·Aᴴ)ᵢⱼ.
  const useAhA = n <= m;
  const gram = (i: number, j: number): Expression => {
    const terms: Expression[] = [];
    for (let k = 0; k < (useAhA ? m : n); k++) {
      const x = useAhA ? entries[k][i] : entries[i][k];
      const y = useAhA ? entries[k][j] : entries[j][k];
      terms.push(ce.function('Multiply', [ce.function('Conjugate', [x]), y]));
    }
    return ce.function('Add', terms).evaluate();
  };
  const isRational = (x: Expression): boolean =>
    isNumber(x) && x.isExact && asRational(x) !== undefined;

  if (m === 1 || n === 1) {
    const g00 = gram(0, 0);
    if (!isRational(g00)) return undefined;
    return ce.expr(['List', ce.function('Sqrt', [g00]).evaluate()]);
  }

  const g00 = gram(0, 0);
  const g11 = gram(1, 1);
  const tr = ce.function('Add', [g00, g11]).evaluate();
  const det = ce
    .function('Subtract', [
      ce.function('Multiply', [g00, g11]),
      ce.function('Multiply', [gram(0, 1), gram(1, 0)]),
    ])
    .evaluate();
  if (!isRational(tr) || !isRational(det)) return undefined;
  return gram2x2SingularValues(tr, det, ce);
}

/**
 * Get element from matrix at 1-based indices
 */
function getElement(
  M: Expression,
  i: number,
  j: number,
  ce: ComputeEngine
): Expression {
  if (!isTensorValue(M)) return ce.Zero;
  const mTensor = packTensor(ce, M);
  if (!mTensor) return ce.Zero;
  const val = mTensor.at(i, j);
  return val !== undefined
    ? tensorCellExpression(ce, val, mTensor.holdsFloat)
    : ce.Zero;
}

/**
 * Check if matrix is diagonal or triangular
 */
function checkDiagonalOrTriangular(M: Expression, n: number): boolean {
  if (!isTensorValue(M)) return false;
  const mTensor = packTensor(M.engine, M);
  if (!mTensor) return false;

  let isUpperTriangular = true;
  let isLowerTriangular = true;

  for (let i = 0; i < n && (isUpperTriangular || isLowerTriangular); i++) {
    for (let j = 0; j < n; j++) {
      const val = mTensor.at(i + 1, j + 1);
      // Both parts must be zero: an entry `i` has a zero real part. An
      // expression cell must be exactly zero: its machine parts are 0 for
      // an exact `10^-400`, which is not zero.
      const isZero =
        val === undefined ||
        val === 0 ||
        (isExpression(val)
          ? val.isSame(0)
          : typeof val === 'object' &&
            're' in val &&
            val.re === 0 &&
            (!('im' in val) || val.im === 0));

      if (i > j && !isZero) isUpperTriangular = false;
      if (i < j && !isZero) isLowerTriangular = false;
    }
  }

  return isUpperTriangular || isLowerTriangular;
}

/**
 * Compute eigenvalues for a 3×3 matrix using Cardano's formula
 */
/**
 * The exact eigenvalues of a 3×3 matrix of exact RATIONAL entries whose
 * characteristic polynomial has a rational root, or `undefined`.
 *
 * The characteristic polynomial P(λ) = λ³ − tr·λ² + m·λ − det has rational
 * coefficients (tr the trace, m the sum of the principal 2×2 minors). Scaled
 * to integers k₃λ³ + k₂λ² + k₁λ + k₀, a rational root p/q in lowest terms
 * has p dividing k₀ and q dividing k₃ (the rational root theorem), so the
 * candidates are finite and each is tested exactly. A root r deflates P to
 * λ² + bλ + c with b = r − tr and c = m + r·b, whose roots come from the
 * exact quadratic formula. `Eigenvalues([[2, 0, 0], [0, 3, 4], [0, 4, 9]])`
 * is then `[11, 2, 1]`, where the numeric cubic solver answered
 * `1.000000000000003`. A matrix with no rational eigenvalue (an irreducible
 * cubic) keeps the numeric route.
 */
function exactEigenvalues3x3(
  M: Expression,
  ce: ComputeEngine
): Expression | undefined {
  const entries: Expression[][] = [1, 2, 3].map((i) =>
    [1, 2, 3].map((j) => getElement(M, i, j, ce))
  );
  if (
    !entries.every((row) =>
      row.every((x) => isNumber(x) && x.isExact && asRational(x) !== undefined)
    )
  )
    return undefined;
  const f = (head: string, ops: Expression[]): Expression =>
    ce.function(head, ops).evaluate();
  const minor = (i: number, j: number): Expression =>
    f('Subtract', [
      f('Multiply', [entries[i][i], entries[j][j]]),
      f('Multiply', [entries[i][j], entries[j][i]]),
    ]);
  const tr = f('Add', [entries[0][0], entries[1][1], entries[2][2]]);
  const m = f('Add', [minor(0, 1), minor(0, 2), minor(1, 2)]);
  const det = f('Determinant', [M]);

  const rational = (x: Expression): [bigint, bigint] | undefined => {
    const r = asRational(x);
    return r === undefined ? undefined : [BigInt(r[0]), BigInt(r[1])];
  };
  const trR = rational(tr);
  const mR = rational(m);
  const detR = rational(det);
  if (!trR || !mR || !detR) return undefined;

  const gcd = (a: bigint, b: bigint): bigint => {
    a = a < 0n ? -a : a;
    b = b < 0n ? -b : b;
    while (b !== 0n) [a, b] = [b, a % b];
    return a;
  };
  const lcm = (a: bigint, b: bigint): bigint => (a / gcd(a, b)) * b;
  const L = lcm(lcm(trR[1], mR[1]), detR[1]);
  const k3 = L;
  const k2 = (-trR[0] * L) / trR[1];
  const k1 = (mR[0] * L) / mR[1];
  const k0 = (-detR[0] * L) / detR[1];

  // The divisors of |n|, or `undefined` past a cap that keeps the search
  // short (a larger constant term keeps the numeric route).
  const divisors = (n: bigint): bigint[] | undefined => {
    n = n < 0n ? -n : n;
    if (n > 10n ** 12n) return undefined;
    const result: bigint[] = [];
    for (let d = 1n; d * d <= n; d += 1n)
      if (n % d === 0n) {
        result.push(d);
        if (d * d !== n) result.push(n / d);
      }
    return result;
  };

  let root: [bigint, bigint] | undefined = k0 === 0n ? [0n, 1n] : undefined;
  if (root === undefined) {
    const ps = divisors(k0);
    const qs = divisors(k3);
    if (!ps || !qs) return undefined;
    search: for (const p of ps)
      for (const q of qs)
        for (const sp of [p, -p])
          if (
            k3 * sp ** 3n +
              k2 * sp ** 2n * q +
              k1 * sp * q ** 2n +
              k0 * q ** 3n ===
            0n
          ) {
            root = [sp, q];
            break search;
          }
  }
  if (root === undefined) return undefined;

  const g = gcd(root[0], root[1]);
  const r = ce.number([Number(root[0] / g), Number(root[1] / g)]);
  const b = f('Subtract', [r, tr]);
  const c = f('Add', [m, f('Multiply', [r, b])]);
  const sqrtDisc = f('Sqrt', [
    f('Subtract', [f('Multiply', [b, b]), f('Multiply', [ce.number(4), c])]),
  ]);
  const minusB = f('Negate', [b]);
  const lambda2 = f('Divide', [f('Add', [minusB, sqrtDisc]), ce.number(2)]);
  const lambda3 = f('Divide', [
    f('Subtract', [minusB, sqrtDisc]),
    ce.number(2),
  ]);
  // Ordered by decreasing real part, then decreasing imaginary part: the
  // rational root the search finds first is not the largest, and the
  // eigenvector listing follows this order.
  const key = (x: Expression): [number, number] => {
    const v = x.N();
    return [v.re, v.im];
  };
  const values = [r, lambda2, lambda3].sort((u, w) => {
    const [ur, ui] = key(u);
    const [wr, wi] = key(w);
    return wr - ur || wi - ui;
  });
  return ce.function('List', values);
}

function computeEigenvalues3x3(
  M: Expression,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;

  const exact = exactEigenvalues3x3(M, ce);
  if (exact !== undefined) return exact;

  // The cubic solver below is real-only, and computes with machine numbers.
  // `tensorToNumericMatrix` is the conversion every float kernel uses: it
  // declines a matrix with a complex entry (its characteristic polynomial has
  // complex coefficients, which the solver cannot solve), a symbolic entry,
  // and an entry whose magnitude a float64 cannot hold (the exact `10^400`
  // reads as +Infinity and makes every root NaN; a nonzero `10^-400` reads
  // as 0). The application then stays unevaluated.
  const A = tensorToNumericMatrix(M, 3, 3);
  if (A === undefined) return undefined;
  const [[a11, a12, a13], [a21, a22, a23], [a31, a32, a33]] = A;

  // Characteristic polynomial: -λ³ + c₂λ² + c₁λ + c₀ = 0
  // where c₂ = trace(A), c₁ = -(minor sums), c₀ = det(A)
  const trace = a11 + a22 + a33;

  // Sum of principal 2×2 minors
  const m1 = a11 * a22 - a12 * a21;
  const m2 = a11 * a33 - a13 * a31;
  const m3 = a22 * a33 - a23 * a32;
  const minorSum = m1 + m2 + m3;

  // Determinant
  const det =
    a11 * (a22 * a33 - a23 * a32) -
    a12 * (a21 * a33 - a23 * a31) +
    a13 * (a21 * a32 - a22 * a31);

  // Characteristic polynomial λ³ − tr·λ² + m·λ − det = 0 as a depressed
  // cubic t³ + pt + q = 0 via λ = t + tr/3:
  //   p = m − tr²/3,  q = −2tr³/27 + tr·m/3 − det
  // (A sign-flipped q mirrors every root about tr/3 — invisible for spectra
  // symmetric about their mean, e.g. {1,2,3}, but wrong in general.)
  const p = minorSum - (trace * trace) / 3;
  const q = -(2 * trace * trace * trace) / 27 + (trace * minorSum) / 3 - det;

  // Solve using Cardano's formula or trigonometric method
  const eigenvalues = solveCubic(p, q, trace / 3);

  // An eigenvalue computed in doubles: a complex one is a float, even when
  // both its parts are integers; a real one is boxed by
  // `matrixRoutineNumber()`, a float when the input has a float entry.
  // `+ 0` turns a -0 into 0.
  const inexact = hasFloatEntry(M);
  return ce.expr([
    'List',
    ...eigenvalues.map((r) =>
      typeof r === 'number'
        ? matrixRoutineNumber(ce, r, inexact)
        : ce.number(ce._inexactNumericValue({ re: r[0] + 0, im: r[1] + 0 }))
    ),
  ]);
}

/**
 * Solve depressed cubic t³ + pt + q = 0, return roots shifted by shift.
 * A complex root is returned as a `[re, im]` pair (a real 3×3 matrix can
 * have one real eigenvalue and a complex-conjugate pair).
 */
function solveCubic(
  p: number,
  q: number,
  shift: number
): (number | [number, number])[] {
  const eps = 1e-10;

  // Check for special cases
  if (Math.abs(p) < eps && Math.abs(q) < eps) {
    return [shift, shift, shift];
  }

  const discriminant = (q * q) / 4 + (p * p * p) / 27;

  if (discriminant > eps) {
    // One real root and a complex-conjugate pair
    const sqrtD = Math.sqrt(discriminant);
    const u = Math.cbrt(-q / 2 + sqrtD);
    const v = Math.cbrt(-q / 2 - sqrtD);
    const realRoot = u + v + shift;
    const re = -(u + v) / 2 + shift;
    const im = (Math.sqrt(3) / 2) * (u - v);
    return [realRoot, [re, im], [re, -im]];
  } else if (discriminant < -eps) {
    // Three distinct real roots - use trigonometric method
    const r = Math.sqrt((-p * p * p) / 27);
    const theta = Math.acos(-q / 2 / r);
    const cbrtR = Math.cbrt(r);

    const t1 = 2 * cbrtR * Math.cos(theta / 3);
    const t2 = 2 * cbrtR * Math.cos((theta + 2 * Math.PI) / 3);
    const t3 = 2 * cbrtR * Math.cos((theta + 4 * Math.PI) / 3);

    return [t1 + shift, t2 + shift, t3 + shift];
  } else {
    // Discriminant ≈ 0: repeated root
    const u = Math.cbrt(-q / 2);
    return [2 * u + shift, -u + shift, -u + shift];
  }
}

// The input is a private square buffer. Reduction overwrites its entries.
export function realSpectrum(matrix: number[][]) {
  reduceToHessenberg(matrix, matrix.length);
  return hessenbergEigenvalues(matrix, matrix.length);
}

/**
 * Compute eigenvalues using QR algorithm (numeric)
 */
function computeEigenvaluesQR(
  M: Expression,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;
  // Convert the matrix to a numeric array. The algorithm below does real
  // arithmetic only, so the conversion fails for an entry that is complex or
  // not numeric, and the application then stays unevaluated. Reading only the
  // real part of a complex entry would give a wrong result.
  const A = tensorToNumericMatrix(M, n, n);
  if (!A) return undefined;

  // Reduce to upper Hessenberg form, then run the shifted (Francis
  // double-shift) QR algorithm with deflation. The double shift is an implicit
  // Wilkinson-style shift built from the trailing 2×2 block, so the iteration
  // converges on matrices where the naive unshifted QR stalls (e.g. the 8×8
  // Rosser matrix) and correctly resolves clustered/repeated eigenvalues. It
  // also handles real matrices with complex-conjugate eigenvalue pairs.
  const spectrum = realSpectrum(A);
  if (spectrum === undefined) return undefined;

  // An eigenvalue computed in doubles: a complex one is a float, even when
  // both its parts are integers. For a matrix of exact rationals, a real
  // eigenvalue near a rational is checked with exact arithmetic
  // (`verifiedRationalEigenvalue()`): when the check succeeds, the rational
  // is exactly an eigenvalue and it is returned exact, so `Eigenvectors`
  // then takes its exact path; a real eigenvalue that the check does not
  // confirm is a float. Without the check (a float entry, a matrix larger
  // than `MAX_EXACT_EIGENVALUE_CHECK_SIZE`), a real eigenvalue is boxed by
  // `matrixRoutineNumber()`: a float when the input has a float entry.
  // `+ 0` turns a -0 into 0.
  const inexact = hasFloatEntry(M);
  const exactA =
    !inexact && n <= MAX_EXACT_EIGENVALUE_CHECK_SIZE
      ? tensorToRationalMatrix(M, n, n)
      : undefined;
  const certified = spectrum.map((r) =>
    typeof r === 'number' && exactA !== undefined
      ? verifiedRationalEigenvalue(exactA, r)
      : undefined
  );
  if (exactA !== undefined) dropUnprovedMultiplicities(exactA, certified);
  const eigenvalues: Expression[] = spectrum.map((r, index) => {
    if (typeof r !== 'number')
      return ce.number(ce._inexactNumericValue({ re: r[0] + 0, im: r[1] + 0 }));
    const exact = certified[index];
    if (exact !== undefined) return ce.number(exact);
    // A value that the exact check did not confirm is a float
    return matrixRoutineNumber(ce, r, inexact || exactA !== undefined);
  });

  return ce.expr(['List', ...eigenvalues]);
}

/** The largest matrix for which `computeEigenvaluesQR()` checks each real
 * eigenvalue with exact arithmetic: the check is an exact row reduction of
 * an n×n matrix of rationals for each eigenvalue, so its cost grows as n⁴. */
const MAX_EXACT_EIGENVALUE_CHECK_SIZE = 16;

/**
 * The rational `p/q` that is exactly an eigenvalue of the exact rational
 * matrix `A` and is close to the double `x` (an eigenvalue computed by the
 * QR algorithm), or `undefined` when there is none.
 *
 * The candidates are the integer nearest `x`, then the convergents of the
 * continued fraction of `x` with a denominator up to 1000. A candidate must
 * be within `10^-6·max(1, |x|)` of `x`: the QR algorithm gives a repeated
 * eigenvalue of a defective matrix with an error of about the square root
 * of the machine epsilon (`4 ± 2.6·10^-8`). A candidate is accepted only
 * when `A − λI` is singular, which the exact row reduction decides, so a
 * candidate that is only close to an eigenvalue is never accepted.
 */
function verifiedRationalEigenvalue(
  A: BigRat[][],
  x: number
): [bigint, bigint] | undefined {
  if (!Number.isFinite(x)) return undefined;
  const tol = 1e-6 * Math.max(1, Math.abs(x));
  const candidates: [number, number][] = [[Math.round(x), 1]];
  // Convergents of the continued fraction of x
  let [h0, h1, k0, k1] = [1, Math.floor(x), 0, 1];
  let rest = x - Math.floor(x);
  while (rest > 1e-12) {
    const y = 1 / rest;
    const a = Math.floor(y);
    rest = y - a;
    [h0, h1] = [h1, a * h1 + h0];
    [k0, k1] = [k1, a * k1 + k0];
    if (k1 > 1000) break;
    candidates.push([h1, k1]);
  }
  const n = A.length;
  for (const [p, q] of candidates) {
    if (!Number.isSafeInteger(p) || Math.abs(x - p / q) > tol) continue;
    const lambda: BigRat = [BigInt(p), BigInt(q)];
    const shifted = A.map((row, i) =>
      row.map((v, j) => (i === j ? ratSub(v, lambda) : v))
    );
    if (exactRationalRref(shifted).pivotCols.length < n) return lambda;
  }
  return undefined;
}

/**
 * Where `k ≥ 2` eigenvalues computed by the QR algorithm were each confirmed
 * as the same rational `λ` by `verifiedRationalEigenvalue()`, which proves
 * only that `λ` is an eigenvalue, keep them exact only when the algebraic
 * multiplicity of `λ` is at least `k`; otherwise set them all to `undefined`
 * (they stay floats). Two distinct eigenvalues closer than the tolerance of
 * that check (1 and 1 + 10⁻⁷) were both made 1.
 *
 * The algebraic multiplicity of `λ` is at least `k` exactly when the null
 * space of `(A − λI)^k` has dimension at least `k`: for each Jordan block of
 * `λ` of size `s`, that power has a null space of dimension `min(k, s)`.
 */
function dropUnprovedMultiplicities(
  A: BigRat[][],
  certified: ([bigint, bigint] | undefined)[]
): void {
  const groups = new Map<string, number[]>();
  certified.forEach((lambda, index) => {
    if (lambda === undefined) return;
    const key = `${lambda[0]}/${lambda[1]}`;
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });
  const n = A.length;
  for (const indices of groups.values()) {
    const k = indices.length;
    if (k < 2) continue;
    const lambda = certified[indices[0]]!;
    const shifted = A.map((row, i) =>
      row.map((v, j) => (i === j ? ratSub(v, lambda) : v))
    );
    let power = shifted;
    for (let step = 1; step < k; step++)
      power = power.map((row) =>
        shifted[0].map((_, j) =>
          row.reduce<BigRat>(
            (sum, v, l) => ratAdd(sum, ratMul(v, shifted[l][j])),
            [0n, 1n]
          )
        )
      );
    if (n - exactRationalRref(power).pivotCols.length < k)
      for (const index of indices) certified[index] = undefined;
  }
}

/**
 * Reduce a real square matrix to upper Hessenberg form in place using
 * orthogonal Householder similarity transformations `A ← PAP` (which preserve
 * the spectrum). For a symmetric input the result is tridiagonal.
 */
function reduceToHessenberg(A: number[][], n: number): void {
  const sign = (x: number) => (x >= 0 ? 1 : -1);
  for (let k = 0; k < n - 2; k++) {
    // Norm of the sub-column A[k+1..n-1][k] to be reduced.
    let xnorm = 0;
    for (let i = k + 1; i < n; i++) xnorm += A[i][k] * A[i][k];
    xnorm = Math.sqrt(xnorm);
    if (xnorm === 0) continue;

    // Householder vector v (nonzero on rows k+1..n-1), reflecting the
    // sub-column onto the first coordinate. The sign avoids cancellation.
    const alpha = -sign(A[k + 1][k]) * xnorm;
    const v: number[] = new Array(n).fill(0);
    for (let i = k + 1; i < n; i++) v[i] = A[i][k];
    v[k + 1] -= alpha;

    let vnorm2 = 0;
    for (let i = k + 1; i < n; i++) vnorm2 += v[i] * v[i];
    if (vnorm2 === 0) continue;
    const beta = 2 / vnorm2;

    // Apply from the left: A ← A − β v (vᵀA).
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let i = k + 1; i < n; i++) s += v[i] * A[i][j];
      s *= beta;
      for (let i = k + 1; i < n; i++) A[i][j] -= v[i] * s;
    }
    // Apply from the right: A ← A − β (Av) vᵀ.
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = k + 1; j < n; j++) s += A[i][j] * v[j];
      s *= beta;
      for (let j = k + 1; j < n; j++) A[i][j] -= s * v[j];
    }
  }
}

/**
 * Eigenvalues of a real upper-Hessenberg matrix via the Francis double-shift
 * QR algorithm with deflation (the classic `hqr` scheme). Returns each
 * eigenvalue as a real `number`, or a `[re, im]` pair for members of a
 * complex-conjugate pair. Returns `undefined` if the iteration fails to
 * converge within the iteration budget.
 *
 * `a` is modified in place.
 */
function hessenbergEigenvalues(
  a: number[][],
  n: number
): (number | [number, number])[] | undefined {
  const wr = new Array<number>(n).fill(0);
  const wi = new Array<number>(n).fill(0);
  const sign = (x: number, y: number) => (y >= 0 ? Math.abs(x) : -Math.abs(x));

  // Matrix norm used for the deflation test.
  let anorm = 0;
  for (let i = 0; i < n; i++)
    for (let j = Math.max(i - 1, 0); j < n; j++) anorm += Math.abs(a[i][j]);

  let nn = n - 1; // index of the current bottom-right of the active submatrix
  let t = 0; // accumulated exceptional-shift offset
  let l = 0;
  let p = 0;
  let q = 0;
  let r = 0;

  while (nn >= 0) {
    let its = 0;
    do {
      // Search for a negligible subdiagonal element to deflate at.
      for (l = nn; l >= 1; l--) {
        let s = Math.abs(a[l - 1][l - 1]) + Math.abs(a[l][l]);
        if (s === 0) s = anorm;
        if (Math.abs(a[l][l - 1]) + s === s) {
          a[l][l - 1] = 0;
          break;
        }
      }

      let x = a[nn][nn];
      if (l === nn) {
        // One real eigenvalue has converged.
        wr[nn] = x + t;
        wi[nn] = 0;
        nn--;
      } else {
        let y = a[nn - 1][nn - 1];
        let w = a[nn][nn - 1] * a[nn - 1][nn];
        if (l === nn - 1) {
          // A 2×2 block has converged: extract its two eigenvalues.
          p = 0.5 * (y - x);
          q = p * p + w;
          let z = Math.sqrt(Math.abs(q));
          x += t;
          if (q >= 0) {
            // Real pair.
            z = p + sign(z, p);
            wr[nn - 1] = wr[nn] = x + z;
            if (z !== 0) wr[nn] = x - w / z;
            wi[nn - 1] = wi[nn] = 0;
          } else {
            // Complex-conjugate pair.
            wr[nn - 1] = wr[nn] = x + p;
            wi[nn] = z;
            wi[nn - 1] = -z;
          }
          nn -= 2;
        } else {
          // No convergence yet: perform a Francis double-shift QR step.
          if (its >= 60) return undefined;
          if (its === 10 || its === 20 || its === 30 || its === 40) {
            // Exceptional shift to break out of a cycle.
            t += x;
            for (let i = 0; i <= nn; i++) a[i][i] -= x;
            const s = Math.abs(a[nn][nn - 1]) + Math.abs(a[nn - 1][nn - 2]);
            y = x = 0.75 * s;
            w = -0.4375 * s * s;
          }
          ++its;

          // Determine the start `m` of the bulge chase.
          let m: number;
          for (m = nn - 2; m >= l; m--) {
            const z = a[m][m];
            r = x - z;
            let s = y - z;
            p = (r * s - w) / a[m + 1][m] + a[m][m + 1];
            q = a[m + 1][m + 1] - z - r - s;
            r = a[m + 2][m + 1];
            s = Math.abs(p) + Math.abs(q) + Math.abs(r);
            p /= s;
            q /= s;
            r /= s;
            if (m === l) break;
            const u = Math.abs(a[m][m - 1]) * (Math.abs(q) + Math.abs(r));
            const vv =
              Math.abs(p) *
              (Math.abs(a[m - 1][m - 1]) +
                Math.abs(z) +
                Math.abs(a[m + 1][m + 1]));
            if (u + vv === vv) break;
          }

          for (let i = m + 2; i <= nn; i++) {
            a[i][i - 2] = 0;
            if (i !== m + 2) a[i][i - 3] = 0;
          }

          // Chase the bulge from row m down to nn.
          for (let k = m; k <= nn - 1; k++) {
            if (k !== m) {
              p = a[k][k - 1];
              q = a[k + 1][k - 1];
              r = 0;
              if (k + 1 !== nn) r = a[k + 2][k - 1];
              x = Math.abs(p) + Math.abs(q) + Math.abs(r);
              if (x !== 0) {
                p /= x;
                q /= x;
                r /= x;
              }
            }
            const s = sign(Math.sqrt(p * p + q * q + r * r), p);
            if (s === 0) continue;
            if (k === m) {
              if (l !== m) a[k][k - 1] = -a[k][k - 1];
            } else {
              a[k][k - 1] = -s * x;
            }
            p += s;
            x = p / s;
            y = q / s;
            const z = r / s;
            q /= p;
            r /= p;
            // Row modification.
            for (let j = k; j <= nn; j++) {
              p = a[k][j] + q * a[k + 1][j];
              if (k + 1 !== nn) {
                p += r * a[k + 2][j];
                a[k + 2][j] -= p * z;
              }
              a[k + 1][j] -= p * y;
              a[k][j] -= p * x;
            }
            const mmin = nn < k + 3 ? nn : k + 3;
            // Column modification.
            for (let i = l; i <= mmin; i++) {
              p = x * a[i][k] + y * a[i][k + 1];
              if (k + 1 !== nn) {
                p += z * a[i][k + 2];
                a[i][k + 2] -= p * r;
              }
              a[i][k + 1] -= p * q;
              a[i][k] -= p;
            }
          }
        }
      }
    } while (l < nn - 1);
  }

  const result: (number | [number, number])[] = [];
  for (let i = 0; i < n; i++) result.push(wi[i] === 0 ? wr[i] : [wr[i], wi[i]]);
  return result;
}

/**
 * Compute an eigenvector for `lambda` using exact rational arithmetic, or
 * `undefined` when the matrix or eigenvalue is not an exact rational (in which
 * case the caller falls back to the numeric path).
 *
 * A − λI is exact when both M and λ are exact rationals; its null space is
 * found from the exact RREF, and the first basis vector (free variable = 1,
 * pivots back-substituted — the same convention as `Kernel`) is returned.
 */
function exactEigenvector(
  M: Expression,
  lambda: Expression,
  n: number,
  ce: ComputeEngine,
  index: number = 0
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;

  // λ must be an exact rational (integers included).
  if (!isNumber(lambda) || !lambda.isExact) return undefined;
  const lam = asRational(lambda);
  if (lam === undefined) return undefined;
  const lambdaRat: BigRat = [
    typeof lam[0] === 'bigint' ? lam[0] : BigInt(lam[0]),
    typeof lam[1] === 'bigint' ? lam[1] : BigInt(lam[1]),
  ];

  // M must be an exact rational matrix.
  const A = tensorToRationalMatrix(M, n, n);
  if (!A) return undefined;

  // Build A − λI exactly.
  const AminusLambdaI: BigRat[][] = A.map((row, i) =>
    row.map((v, j) => (i === j ? ratSub(v, lambdaRat) : v))
  );

  const basis = exactRationalNullSpaceBasis(AminusLambdaI);
  if (basis.length === 0) return undefined;

  const v = basis[index] ?? basis[0];
  return ce.expr(['List', ...v.map(([num, den]) => ce.number([num, den]))]);
}

/**
 * True when two eigenvalues from the same `Eigenvalues` result are the same
 * value, so that they are occurrences of one repeated eigenvalue. Exact and
 * symbolic values must be the same expression. Inexact values can differ by
 * rounding, so they are the same when their difference is at most `1e-10`
 * relative to their magnitude.
 */
function sameEigenvalue(x: Expression, y: Expression): boolean {
  if (x.isSame(y)) return true;
  if (!isNumber(x) || !isNumber(y) || (x.isExact && y.isExact)) return false;
  const scale = Math.max(1, Math.hypot(x.re, x.im), Math.hypot(y.re, y.im));
  return Math.hypot(x.re - y.re, x.im - y.im) <= 1e-10 * scale;
}

/**
 * Compute an eigenvector for a given eigenvalue: the vector `index` of a
 * basis of the null space of M − λI, or its first vector when the basis has
 * fewer vectors.
 */
function computeEigenvector(
  M: Expression,
  lambda: Expression,
  n: number,
  ce: ComputeEngine,
  index: number = 0
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;

  // Exact path: when M and λ are both exact rationals, A − λI is exact, so the
  // eigenvector (a null-space vector of A − λI) can be computed with exact
  // fraction arithmetic. Irrational/complex λ falls through to the float path.
  const exact = exactEigenvector(M, lambda, n, ce, index);
  if (exact) return exact;

  // The float path below does real arithmetic only. It requires a real λ and
  // real numeric entries: reading only the real part of a complex λ (for
  // example `i`, an eigenvalue of the real rotation matrix [[0, -1], [1, 0]])
  // or of a complex entry gives a vector that is not an eigenvector. In the
  // other cases, a 2×2 matrix takes the symbolic path, which is valid for
  // complex values, and a larger matrix stays unevaluated.
  const lambdaNum = lambda.re;
  const A = tensorToNumericMatrix(M, n, n);
  if (A === undefined || isNaN(lambdaNum) || lambda.im !== 0) {
    if (n === 2) return computeEigenvector2x2Symbolic(M, lambda, ce, index);
    return undefined;
  }

  // Build (A - λI) matrix
  const AminusLambdaI: number[][] = A.map((row, i) =>
    row.map((num, j) => num - (i === j ? lambdaNum : 0))
  );

  // Solve (A - λI)v = 0 using Gaussian elimination to find null space
  const eigenvector = solveNullSpace(AminusLambdaI, n, index);
  if (!eigenvector) return undefined;

  // A float when M or λ is a float (`matrixRoutineNumber()`)
  const inexact = hasFloatEntry(M) || (isNumber(lambda) && !lambda.isExact);
  return ce.expr([
    'List',
    ...eigenvector.map((x) => matrixRoutineNumber(ce, x, inexact)),
  ]);
}

/**
 * Compute eigenvector for 2×2 matrix symbolically
 */
function computeEigenvector2x2Symbolic(
  M: Expression,
  lambda: Expression,
  ce: ComputeEngine,
  index: number = 0
): Expression | undefined {
  if (!isTensorValue(M)) return undefined;

  const a = getElement(M, 1, 1, ce);
  const b = getElement(M, 1, 2, ce);
  const c = getElement(M, 2, 1, ce);

  // (A - λI)v = 0
  // First row: (a - λ)v₁ + b*v₂ = 0
  // If b ≠ 0: v = [b, λ - a] (or [-b, a - λ])
  // If b = 0 and c ≠ 0: v = [λ - d, c]
  // If b = 0 and c = 0: v = [1, 0] or [0, 1]

  // The magnitude of a value, from both parts, so that an entry such as `i`
  // (real part 0) does not read as zero. NaN when the value is not numeric
  // (for example, a symbol).
  const magnitude = (x: Expression): number => {
    const v = x.N();
    return Math.hypot(v.re, v.im);
  };
  const bMag = magnitude(b);
  const c2 = magnitude(c);
  // An entry is zero only when it is exactly zero. A small entry is not
  // zero: the eigenvectors of `[[0, i/10^12], [-i/10^12, 0]]` are those of
  // `[[0, i], [-i, 0]]`, and `[1, 0]` is not one of them.
  const bNonzero = !isNaN(bMag) && !b.evaluate().isSame(0);
  const cNonzero = !isNaN(c2) && !c.evaluate().isSame(0);

  // A symbolic `b` or `c` is taken as nonzero: the vector is then correct
  // except for the values of the symbol that make it zero.
  if (bNonzero || (isNaN(bMag) && !cNonzero)) {
    // v = [b, λ - a]. When λ = a, this vector is zero for a symbolic b that
    // is zero, and [1, 0] is an eigenvector for every value of b.
    const v2 = lambda.sub(a).evaluate();
    if (isNaN(bMag) && isNumber(v2) && v2.isSame(0))
      return ce.expr(['List', ce.One, ce.Zero]);
    return ce.expr(['List', b, v2]);
  }

  if (cNonzero || isNaN(c2)) {
    // v = [λ - d, c]
    const d = getElement(M, 2, 2, ce);
    const v1 = lambda.sub(d).evaluate();
    return ce.expr(['List', v1, c]);
  }

  // Diagonal matrix case: λ is a or d. An exact difference of 0 decides.
  // Otherwise, compare the complex difference, which is not exactly 0 for
  // an inexact λ. When λ is both a and d, every vector is an eigenvector:
  // the first occurrence of λ (`index` 0) takes [1, 0], and the next one
  // takes [0, 1].
  // The comparison of the magnitude is made only when neither difference
  // is exactly 0: for `[[10^-12, 0], [0, 0]]` and λ = 0, the difference
  // `10^-12` is small but not 0, and λ is d only.
  const d = getElement(M, 2, 2, ce);
  let isA = ce.function('Subtract', [a, lambda]).evaluate().isSame(0);
  let isD = ce.function('Subtract', [d, lambda]).evaluate().isSame(0);
  if (!isA && !isD) {
    isA = magnitude(ce.function('Subtract', [a, lambda])) < 1e-10;
    isD = magnitude(ce.function('Subtract', [d, lambda])) < 1e-10;
  }
  if (isA && (index === 0 || !isD)) return ce.expr(['List', ce.One, ce.Zero]);
  if (isD) return ce.expr(['List', ce.Zero, ce.One]);

  return undefined;
}

/**
 * Find a non-trivial solution to Ax = 0 (null space vector).
 * Delegates to nullSpaceBasis and returns the basis vector `index`
 * (the first one when the basis has fewer vectors),
 * normalized to unit length.
 */
function solveNullSpace(
  A: number[][],
  n: number,
  index: number = 0
): number[] | undefined {
  const basis = nullSpaceBasis(A);
  if (basis.length === 0) {
    // Matrix has full rank, no null space (shouldn't happen for eigenvalue).
    // Return unit vector as fallback.
    const result = Array(n).fill(0);
    result[0] = 1;
    return result;
  }

  const result = basis[index] ?? basis[0];

  // Normalize to unit length
  let norm = 0;
  for (let i = 0; i < result.length; i++) norm += result[i] * result[i];
  norm = Math.sqrt(norm);
  if (norm > 1e-10) {
    for (let i = 0; i < result.length; i++) result[i] /= norm;
  }

  return result;
}

/**
 * Convert a raw tensor storage value to a JS number.
 *
 * `tensor.tensor.at()` (AbstractTensor.at) returns raw storage values
 * whose type depends on the tensor's dtype: number for float64,
 * {re, im} for complex128, boolean for bool, or Expression for
 * expression tensors. This function handles all those cases via
 * duck-typing, which is the appropriate strategy for raw storage values.
 */
function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toNumber' in value &&
    typeof value.toNumber === 'function'
  ) {
    const n = value.toNumber();
    return typeof n === 'number' ? n : undefined;
  }
  return undefined;
}

/**
 * Convert a tensor element to a real number.
 * Complex values with non-zero imaginary part are rejected.
 */
function asRealNumber(value: unknown): number | undefined {
  if (typeof value === 'object' && value !== null && 're' in value) {
    const re = asNumber(value.re);
    const im = 'im' in value ? (asNumber(value.im) ?? 0) : 0;
    if (im !== 0) return undefined;
    return re;
  }
  return asNumber(value);
}

/**
 * The most distinct radicands of a matrix for which the determinant tries the
 * exact elimination first, also when a product of two of its roots has no
 * exact value (`Determinant` handler).
 */
const MAX_EXACT_FIRST_RADICANDS = 4;

/**
 * The cells of the n×n `matrix` when each one is an exact real number, a
 * rational multiple of a square root (`radicalDeterminant()`), and one of
 * them is irrational. `many` is true when the matrix holds more than two
 * distinct radicands (`holdsFewRadicals()`): with at most two,
 * `AbstractTensor.determinant()` keeps every product exact. `radicands` is the
 * number of distinct radicands. `undefined` for any other matrix.
 */
function radicalCells(
  ce: ComputeEngine,
  matrix: Expression | undefined,
  n: number
): { cells: RealRadical[]; many: boolean; radicands: number } | undefined {
  const exact = exactRealCells(ce, matrix, n);
  if (exact === undefined) return undefined;
  const { cells, data } = exact;
  if (cells.every((x) => x.radical === 1n || x.num === 0n)) return undefined;
  const radicands = new Set(
    cells.filter((x) => x.num !== 0n && x.radical !== 1n).map((x) => x.radical)
  ).size;
  return { cells, many: !holdsFewRadicals(data), radicands };
}

/**
 * The cells of the n×n `matrix` when each one is an exact rational number and
 * one of them is not an integer (`rationalDeterminant()`). `undefined` for
 * any other matrix: the determinant of a matrix of integers under `N()` is
 * already exact.
 */
function rationalCells(
  ce: ComputeEngine,
  matrix: Expression | undefined,
  n: number
): RealRadical[] | undefined {
  const cells = exactRealCells(ce, matrix, n)?.cells;
  if (cells === undefined) return undefined;
  if (cells.some((x) => x.radical !== 1n && x.num !== 0n)) return undefined;
  if (cells.every((x) => x.den === 1n)) return undefined;
  return cells;
}

/**
 * The cells of the n×n `matrix` when each one is an exact real number, a
 * rational multiple of a square root, with the cells as expressions
 * (`data`). `undefined` for any other matrix.
 */
function exactRealCells(
  ce: ComputeEngine,
  matrix: Expression | undefined,
  n: number
): { cells: RealRadical[]; data: Expression[] } | undefined {
  if (matrix === undefined || !isTensorValue(matrix)) return undefined;
  const shape = matrix.shape;
  if (shape.length !== 2 || shape[0] !== n || shape[1] !== n) return undefined;
  const tensor = packTensor(ce, matrix);
  if (tensor?.dtype !== 'expression') return undefined;
  const data = tensor.data as Expression[];
  const cells: RealRadical[] = [];
  for (const x of data) {
    if (!isNumber(x) || x.isExact !== true) return undefined;
    const v = x.numericValue;
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v)) return undefined;
      cells.push({ num: BigInt(v), den: 1n, radical: 1n });
    } else if (v instanceof ExactNumericValue && !v.isComplex) {
      const [num, den] = v.rational;
      cells.push({
        num: BigInt(num),
        den: BigInt(den),
        radical: BigInt(v.radical),
      });
    } else return undefined;
  }
  return { cells, data };
}

/**
 * Under `N()`, the determinant of `source` when it is `MatrixPower(A, k)`
 * with an exact integer `k`: `det(A)ᵏ`, with `det(A)`
 * computed with `log₁₀|k| + 2` guard digits, because the power multiplies
 * its relative error by `|k|`. `undefined` when `source` is not such a
 * power, or when `det(A)` is not a finite number (or is 0 for a negative
 * `k`): the caller then eliminates the cells of the power.
 *
 * The cells of the power of a matrix of roots of different radicands are
 * sums of products of roots with no exact form, so they are rounded before
 * the handler sees them, and their elimination lost every digit: the
 * determinant of the 4th power of the 8×8 matrix of `√1009 … √1072` gave
 * 1.36·10⁻²⁸² for about 8.29·10⁻⁴⁷⁴ (CE-3635).
 */
function matrixPowerDeterminant(
  ce: ComputeEngine,
  source: Expression | undefined,
  digits: number
): Expression | undefined {
  if (
    !isFunction(source, 'MatrixPower') ||
    !isLibraryOperator(source) ||
    source.nops !== 2
  )
    return undefined;
  const [base, exponent] = [source.op1, source.op2];
  if (
    !isNumber(exponent) ||
    exponent.isExact !== true ||
    exponent.isInteger !== true
  )
    return undefined;
  const k = exponent.re;
  if (!Number.isSafeInteger(k)) return undefined;
  const guard = String(Math.abs(k)).length + 2;
  const det = libraryFunction(ce, 'N', [
    libraryFunction(ce, 'Determinant', [base]),
    ce.number(digits + guard),
  ]).evaluate();
  if (!isNumber(det) || det.isFinite !== true) return undefined;
  if (k < 0 && det.is(0)) return undefined;
  return det.pow(k).N();
}

/**
 * The largest order of a matrix whose exact cells are computed again under
 * `N()` when the elimination of the rounded cells lost digits. The exact
 * product or inverse of matrices of fractions of order 16 takes less than
 * 0.1 s.
 */
const MAX_EXACT_DETERMINANT_ORDER = 16;

/** The largest order of a matrix of constants whose enclosures are eliminated
 * under `N()` (`constantCellsDeterminant()`). */
const MAX_ENCLOSED_DETERMINANT_ORDER = 32;

/**
 * The most products of terms, before like terms are collected, in the exact
 * determinant of a matrix of symbolic cells that is expanded under `N()`. A
 * 4×4 matrix of cells such as `ln 2 + 1/3` has 8⁴ = 4096, and takes about
 * 0.15 s; the 5×5 one has 10⁵, and takes more than 1 s.
 */
const MAX_SYMBOLIC_DETERMINANT_PRODUCTS = 5000;

/**
 * The largest degree (`exactOperandSize()`) of a matrix of fractions that is
 * computed again exactly under `N()`. Its entries have about `degree` times
 * the digits of the written cells: the determinant of the 8th power of a
 * 16×16 matrix takes about 0.6 s, and that of the 64th about 30 s.
 */
const MAX_EXACT_OPERAND_DEGREE = 8;

/** The most products of cells in the expanded product of matrices of
 * symbolic cells that is computed again exactly under `N()`: `n^(degree + 1)`
 * (`exactOperandSize()`). The product of two 8×8 matrices has 512, and takes
 * about 0.5 s for cells such as `ln 2 + 1/3`. */
const MAX_SYMBOLIC_OPERAND_PRODUCTS = 600;

/** The largest degree of a matrix of symbolic cells that is computed again
 * exactly under `N()`: the terms of the cells multiply at each factor. The
 * product of six 2×2 matrices of cells such as `ln 2 + 1/3` takes 2 s. */
const MAX_SYMBOLIC_OPERAND_DEGREE = 3;

/** The operators of a matrix operand whose exact value costs about as much
 * as their rounded value: they only arrange or add cells. */
const CELLWISE_MATRIX_OPERATORS: ReadonlySet<string> = new Set([
  'List',
  'Matrix',
  'Transpose',
  'ConjugateTranspose',
  'Diagonal',
  'IdentityMatrix',
  'Add',
  'Subtract',
  'Negate',
]);

/** The functions of a number that `exactOperandSize()` accepts in a cell. An
 * exact integral, a sum or a call of a user function can take much longer
 * than its rounded value. */
const ELEMENTARY_CELL_FUNCTIONS: ReadonlySet<string> = new Set([
  'Sqrt',
  'Root',
  'Power',
  'Exp',
  'Ln',
  'Log',
  'Sin',
  'Cos',
  'Tan',
]);

/**
 * True when `det`, the determinant of the n×n matrix of rounded `cells`, is
 * less than 1/1000 of the product of the lengths of the rows, the largest
 * value that it can have for these lengths (Hadamard): the elimination then
 * cancelled three digits or more, and all of them for a singular matrix.
 * Also true when a cell or `det` is not a number, because nothing then shows
 * the loss. False when `det` is infinite or NaN.
 */
function lostDigits(
  cells: readonly Expression[],
  n: number,
  det: Expression
): boolean {
  if (n < 2) return false;
  if (!isNumber(det)) return true;
  if (det.isFinite !== true) return false;
  if (!cells.every((x) => isNumber(x))) return true;
  const bound = logHadamardBound(cells, n);
  // A row outside the range of a machine number gives no usable bound.
  if (!Number.isFinite(bound)) return true;
  return Math.log10(Math.hypot(det.re, det.im)) < bound - 3;
}

/**
 * The base-10 logarithm of the product of the lengths of the rows of the n×n
 * matrix of numbers `cells`, the largest value of its determinant (Hadamard).
 * Not finite when a row is outside the range of a machine number.
 */
function logHadamardBound(cells: readonly Expression[], n: number): number {
  // The sum of the logarithms: the product can overflow a machine number.
  let bound = 0;
  for (let i = 0; i < n; i++) {
    const row = cells.slice(i * n, (i + 1) * n);
    bound += Math.log10(Math.hypot(...row.flatMap((x) => [x.re, x.im])));
  }
  return bound;
}

/**
 * An estimate of the size of the exact value of `x`, a matrix operand or a
 * part of it, made before it is evaluated. `degree` is the number of written
 * matrices that are multiplied to make a cell (0 for a number), and
 * `fractions` is true when every cell is made of rational and Gaussian
 * rational numbers. `undefined` when the exact value can take much longer
 * than the rounded one, or cannot be estimated: an operator that is not
 * listed here, and an inverse or a power of a matrix with a cell that is not
 * a fraction, whose entries are nested quotients or long sums (the inverse
 * of the 4×4 matrix of `√2 … √17` takes more than 50 s).
 */
function exactOperandSize(
  x: Expression,
  symbols: readonly string[] = []
): { degree: number; fractions: boolean } | undefined {
  if (isNumber(x)) {
    if (!x.isExact) return undefined;
    return { degree: 0, fractions: isExactFraction(x) };
  }
  if (isSymbol(x)) {
    const value = x.value;
    // A constant such as `Pi` stays a symbol in an exact value.
    if (value === undefined || (x.isConstant && isNumber(value)))
      return { degree: 0, fractions: false };
    if (symbols.includes(x.symbol)) return undefined;
    return exactOperandSize(value, [...symbols, x.symbol]);
  }
  if (!isFunction(x) || !isLibraryOperator(x)) return undefined;

  if (x.operator === 'MatrixPower') {
    const base = exactOperandSize(x.op1, symbols);
    const k = x.nops === 2 && isNumber(x.op2) ? x.op2.re : NaN;
    if (!base?.fractions || !Number.isInteger(k)) return undefined;
    // A negative power is a power of the inverse.
    const factors = k < 0 ? -2 * k : Math.max(1, k);
    return { degree: base.degree * factors, fractions: true };
  }

  const sizes = x.ops.map((op) => exactOperandSize(op, symbols));
  let degree = 0;
  let sum = 0;
  let fractions = true;
  for (const size of sizes) {
    if (size === undefined) return undefined;
    degree = Math.max(degree, size.degree);
    sum += size.degree;
    fractions &&= size.fractions;
  }
  if (x.operator === 'List') return { degree: Math.max(1, degree), fractions };
  if (CELLWISE_MATRIX_OPERATORS.has(x.operator)) return { degree, fractions };
  if (['MatrixMultiply', 'Dot', 'Multiply'].includes(x.operator))
    return { degree: sum, fractions };
  if (x.operator === 'Divide' && sizes[1]?.degree === 0)
    return { degree, fractions };
  // The entries of the inverse are quotients of determinants.
  if (x.operator === 'Inverse' && fractions)
    return { degree: 2 * degree, fractions };
  if (ELEMENTARY_CELL_FUNCTIONS.has(x.operator) && degree === 0)
    return { degree, fractions: false };
  return undefined;
}

/** True when `x` is an exact rational or Gaussian rational number. */
function isExactFraction(x: Expression): boolean {
  if (!isNumber(x) || !x.isExact) return false;
  const v = x.numericValue;
  return (
    typeof v === 'number' ||
    (v instanceof ExactNumericValue && v.radical === 1 && v.imRadical === 1)
  );
}

/**
 * Under `N()`, the determinant of the exact value of `source`, an operand
 * that is computed (`MatrixMultiply(A, B)`, `Inverse(A)`, a sum), rounded.
 * `source` can be evaluated again (`exactOperandSource()`), and `exactValue`
 * gives its value. `undefined` when there is no `source`, when its exact value
 * is not a matrix of order `n` or can be too large (`exactOperandSize()`), or
 * when that determinant has no value.
 */
function computedMatrixDeterminant(
  ce: ComputeEngine,
  source: Expression | undefined,
  n: number,
  exactValue: () => Expression | undefined
): Expression | undefined {
  if (source === undefined || n > MAX_EXACT_DETERMINANT_ORDER) return undefined;
  const size = exactOperandSize(source);
  if (size === undefined) return undefined;
  if (size.fractions) {
    if (size.degree > MAX_EXACT_OPERAND_DEGREE) return undefined;
  } else if (
    size.degree > MAX_SYMBOLIC_OPERAND_DEGREE ||
    n ** (size.degree + 1) > MAX_SYMBOLIC_OPERAND_PRODUCTS
  )
    return undefined;
  const value = exactValue();
  // Only a `List` of rows: `Determinant` reads its cells directly, so this
  // function does not call itself.
  if (!isFunction(value, 'List') || !isTensorValue(value)) return undefined;
  if (value.shape.length !== 2 || value.shape.some((x) => x !== n))
    return undefined;
  if (hasInexactLiteral(value)) return undefined;
  const det = libraryFunction<Expression>(ce, 'Determinant', [value]).N();
  return isFunction(det, 'Determinant') ? undefined : det;
}

/** The number of terms of the expansion of `x`, 0 for the number 0. */
function expandedTermCount(x: Expression): number {
  if (isExactZero(x)) return 0;
  if (!isFunction(x)) return 1;
  if (x.operator === 'Add')
    return x.ops.reduce((sum, op) => sum + expandedTermCount(op), 0);
  if (x.operator === 'Multiply')
    return x.ops.reduce((product, op) => product * expandedTermCount(op), 1);
  if (x.operator === 'Power' && isNumber(x.op2) && x.op2.re > 1)
    return expandedTermCount(x.op1) ** x.op2.re;
  return 1;
}

/**
 * Under `N()`, the exact determinant of the n×n `matrix`, rounded, when a
 * cell is exact and is not a rational number or a square root (`π/3`, `x/7`,
 * `1 + √2`, `i/3`). `undefined` when it is not computed.
 */
function symbolicCellsDeterminant(
  ce: ComputeEngine,
  matrix: Expression,
  n: number
): Expression | undefined {
  if (n > MAX_ENCLOSED_DETERMINANT_ORDER || !isTensorValue(matrix))
    return undefined;
  if (matrix.shape.length !== 2 || matrix.shape.some((x) => x !== n))
    return undefined;
  if (hasInexactLiteral(matrix)) return undefined;
  const tensor = packTensor(ce, matrix);
  if (tensor?.dtype !== 'expression') return undefined;
  const cells = tensor.data as Expression[];
  if (n > MAX_EXACT_DETERMINANT_ORDER)
    return constantCellsDeterminant(ce, cells, n);

  // `det(s·M) = sⁿ·det(M)`, with no expansion of `s`: every cell of
  // `[[π/3, 2π/7], [2π/3, 4π/7]]` is a rational multiple of `π`.
  const factored = scalarTimesExactMatrix(
    ce,
    Array.from({ length: n }, (_, i) => cells.slice(i * n, (i + 1) * n))
  );
  if (factored !== undefined) {
    const rows = factored.m.map((row) => ce.function('List', row));
    const det = libraryFunction(ce, 'Determinant', [
      ce.function('List', rows),
    ]).evaluate();
    if (!isNumber(det)) return undefined;
    if (isExactZero(det)) return ce.Zero;
    return ce
      .function('Multiply', [det, ce.function('Power', [factored.s, n])])
      .N();
  }

  let products = 1;
  for (let i = 0; i < n; i++)
    products *= cells
      .slice(i * n, (i + 1) * n)
      .reduce((sum, x) => sum + expandedTermCount(x), 0);
  if (products > MAX_SYMBOLIC_DETERMINANT_PRODUCTS)
    return constantCellsDeterminant(ce, cells, n);
  const value = tensor.determinant();
  if (value === undefined) return undefined;
  if (tensor.field.isZero(value)) return ce.Zero;
  const det = tensor.field.expression(value);
  if (isExactConstantExpression(det)) {
    // The terms of a sum of constants cancel when they are rounded, and can
    // be 0 by an identity that no exact fold applies (`sin 1 … sin 9`): the
    // value is computed at a raised precision, and a value that stays at 0
    // there, for the size of its terms, is taken to be 0.
    const size = logHadamardBound(
      cells.map((x) => x.N()),
      n
    );
    const constant = exactConstantValue(
      det,
      Number.isFinite(size) && size > 0
        ? new BigDecimal(`1e${Math.ceil(size)}`)
        : undefined
    );
    if (constant !== undefined)
      return constant.isZero()
        ? ce.Zero
        : ce.number(ce._numericValue(constant));
  }
  if (!isNumber(det) && det.unknowns.length === 0) {
    // The constant is complex, or `exactConstantValue()` does not decide it.
    const constant = constantCellsDeterminant(ce, cells, n);
    if (constant !== undefined) return constant;
    // When a constant sum has no value here (an operator has no error
    // bound), the value of the elimination is kept: it has fewer terms than
    // the sum.
    if (isFunction(det, 'Add')) return undefined;
  }
  return det.N();
}

/**
 * The most digits that `constantCellsDeterminant()` adds to the working
 * precision. The determinant of the 8×8 matrix of `ln 1009` to `ln 1072`
 * is about 10⁻¹³⁰ times the product of the lengths of its rows, and needs
 * more than the 100 digits that a comparison of constants adds.
 */
const MAX_DETERMINANT_EXTRA_DIGITS = 400;

/**
 * The determinant of the n×n matrix of `cells` (row-major), rounded, when
 * each cell is an exact real or complex constant. The real and the imaginary
 * part of each cell are enclosed at a raised precision
 * (`refineExactConstants()`), and the enclosures are eliminated
 * (`enclosedDeterminant()`), which takes about n³ operations: the expanded
 * determinant has up to n! products. A determinant, or one of its two parts,
 * that can still be 0 at the last precision, and is narrow there, is taken to
 * be 0 (`narrowAtLimit` of `refineExactConstants()`). `undefined` when a cell
 * has no enclosure, or when the enclosures are still too wide at the last
 * precision.
 */
function constantCellsDeterminant(
  ce: ComputeEngine,
  cells: readonly Expression[],
  n: number
): Expression | undefined {
  // The parts that are not the exact number 0, and the index of the two
  // parts of each cell in that list (`-1` for 0).
  const parts: Expression[] = [];
  const indexes: [number, number][] = [];
  const indexOf = (x: Expression): number =>
    isExactZero(x) ? -1 : parts.push(x) - 1;
  for (const cell of cells) {
    const p = exactComplexParts(cell);
    if (p === undefined) return undefined;
    indexes.push([indexOf(p.x), indexOf(p.y)]);
  }
  const digits = Math.max(ce.precision, MACHINE_PRECISION);
  const value = refineExactConstants(
    parts,
    (enclosures, narrowAtLimit) => {
      const prec = ce.precision;
      const isNegligible = (bound: BigDecimal, scale: BigDecimal) =>
        narrowAtLimit(bound.neg(), bound, scale);
      const ball = (i: number) =>
        i < 0 ? exactBall(0) : between(...enclosures[i], prec);
      const det = enclosedDeterminant(
        indexes.map(([re, im]) => ({ re: ball(re), im: ball(im) })),
        n,
        prec,
        isNegligible
      );
      if (det === undefined) return undefined;
      if (det === 'zero') return { re: BigDecimal.ZERO, im: BigDecimal.ZERO };
      // Two more digits than the result, so that its last digit is right.
      const part = (x: typeof det.re) =>
        ballValue(x, prec, digits + 2, isNegligible, middle(det));
      const re = part(det.re);
      const im = part(det.im);
      return re === undefined || im === undefined ? undefined : { re, im };
    },
    MAX_DETERMINANT_EXTRA_DIGITS
  );
  if (value === undefined) return undefined;
  if (value.re.isZero() && value.im.isZero()) return ce.Zero;
  return ce.number(
    ce._numericValue(value.im.isZero() ? value.re : { ...value })
  );
}

/**
 * The determinant of the n×n matrix of `cells` (`radicalCells()`) as a
 * float of `digits` digits, or `undefined` when the error bound of
 * `radicalDeterminant()` stays above the last digit.
 */
function radicalDeterminantValue(
  ce: ComputeEngine,
  cells: readonly RealRadical[],
  n: number,
  digits: number
): Expression | undefined {
  const det = radicalDeterminant(cells, n, digits);
  if (det === undefined) return undefined;
  if (det.isZero()) return ce.Zero;
  return ce.number(ce._numericValue(det));
}

/**
 * If `tensor` is an n×n Vandermonde matrix, return its determinant in closed
 * form as the difference product ∏_{i<j}(nodeⱼ − nodeᵢ); otherwise return
 * undefined.
 *
 * Both orientations are recognized:
 *   - row-power:    M[i][j] = nodeⱼ^(i−1), nodes taken from the 2nd row
 *   - column-power: M[i][j] = nodeᵢ^(j−1), nodes taken from the 2nd column
 * (the determinant is transpose-invariant, so both share the same product).
 *
 * Entries are compared structurally (`isSame`) against the expected monomial,
 * so the pattern must be presented already in `Power`/literal form (as it is
 * after evaluate()). No `.simplify()` is called.
 */
function vandermondeDifferenceProduct(
  tensor: Expression,
  n: number,
  ce: ComputeEngine
): Expression | undefined {
  if (!isTensorValue(tensor) || n < 2) return undefined;
  const tensorPacked = packTensor(ce, tensor);
  if (!tensorPacked) return undefined;

  const at = (i: number, j: number): Expression | undefined =>
    tensorPacked.at(i, j) as Expression | undefined;

  for (const rowPower of [true, false]) {
    const nodes: Expression[] = [];
    for (let k = 1; k <= n; k++) {
      const node = rowPower ? at(2, k) : at(k, 2);
      if (node === undefined) return undefined;
      nodes.push(node);
    }

    let matches = true;
    for (let i = 1; i <= n && matches; i++) {
      for (let j = 1; j <= n; j++) {
        const power = rowPower ? i - 1 : j - 1;
        const node = rowPower ? nodes[j - 1] : nodes[i - 1];
        const expected =
          power === 0
            ? ce.number(1)
            : power === 1
              ? node
              : ce.function('Power', [node, ce.number(power)]);
        const entry = at(i, j);
        if (entry === undefined || !entry.isSame(expected)) {
          matches = false;
          break;
        }
      }
    }

    if (matches) {
      const diffs: Expression[] = [];
      for (let a = 0; a < n; a++)
        for (let b = a + 1; b < n; b++)
          diffs.push(ce.function('Subtract', [nodes[b], nodes[a]]));
      return ce.function('Multiply', diffs);
    }
  }

  return undefined;
}

function tensorToNumericMatrix(
  tensor: Expression,
  rowCount: number,
  columnCount: number
): number[][] | undefined {
  if (!isTensorValue(tensor)) return undefined;
  const tensorPacked = packTensor(tensor.engine, tensor);
  if (!tensorPacked) return undefined;

  const matrix: number[][] = [];
  for (let i = 0; i < rowCount; i++) {
    matrix[i] = [];
    for (let j = 0; j < columnCount; j++) {
      const value =
        tensor.rank === 1
          ? tensorPacked.at(j + 1)
          : tensorPacked.at(i + 1, j + 1);
      const num = asRealNumber(value);
      // A float kernel cannot use an entry whose machine value is not
      // finite, or an exact entry whose magnitude a float64 cannot hold: the
      // exact `10^400` reads as +Infinity and makes the LU, QR and
      // eigenvalue kernels return NaN, and a nonzero `10^-400` reads as 0.
      if (num === undefined || !Number.isFinite(num)) return undefined;
      if (isExpression(value) && !float64HoldsNumber(value)) return undefined;
      matrix[i][j] = num;
    }
  }

  return matrix;
}

/**
 * An exact rational `[numerator, denominator]`, with `denominator > 0` and the
 * fraction in lowest terms.
 */
type BigRat = [bigint, bigint];

function ratGcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

function ratNorm(n: bigint, d: bigint): BigRat {
  if (d === 0n) return [0n, 1n]; // unreachable in RREF; defensive
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) return [0n, 1n];
  const g = ratGcd(n, d);
  return [n / g, d / g];
}

function ratAdd([an, ad]: BigRat, [bn, bd]: BigRat): BigRat {
  return ratNorm(an * bd + bn * ad, ad * bd);
}
function ratSub([an, ad]: BigRat, [bn, bd]: BigRat): BigRat {
  return ratNorm(an * bd - bn * ad, ad * bd);
}
function ratMul([an, ad]: BigRat, [bn, bd]: BigRat): BigRat {
  return ratNorm(an * bn, ad * bd);
}
function ratDiv([an, ad]: BigRat, [bn, bd]: BigRat): BigRat {
  return ratNorm(an * bd, ad * bn);
}

/** Largest matrix, in entries, that `genericFullRank()` samples. */
const GENERIC_RANK_MAX_ENTRIES = 400;

/** The integer points `genericFullRank()` tries: one assignment per entry of the list. */
const GENERIC_RANK_POINTS = 4;

const SAMPLE_PRIMES = [
  2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71,
];

/**
 * The rank of a matrix over the field of functions of its free symbols, when
 * it is full (`min(rows, columns)`), else `undefined`.
 *
 * Full rank at one point is full rank everywhere it is not lost to a
 * coincidence: if the exact rank of the matrix with its symbols replaced by
 * integers is `min(rows, columns)`, some maximal minor is nonzero at that point,
 * so it is not the zero function, and the generic rank cannot be smaller.
 * `[[a, b], [c, d]]` is 2 because `[[2, 3], [5, 7]]` has rank 2. A point at
 * which an entry is not an exact rational (a pole, a radical) is skipped. A
 * rank below the full one at every point tried proves nothing (the rank may be
 * lost on a thin set, `[[x, 1], [1, x]]` at `x = 1`), so it stays unevaluated,
 * as does a matrix too large to sample.
 */
function genericFullRank(
  op: Expression,
  rows: number,
  cols: number
): Expression | undefined {
  if (!isFunction(op, 'List') || rows * cols > GENERIC_RANK_MAX_ENTRIES)
    return undefined;
  const ce = op.engine;
  const unknowns = op.unknowns;
  if (unknowns.length === 0 || unknowns.length > SAMPLE_PRIMES.length)
    return undefined;
  const full = Math.min(rows, cols);
  const entryRows = op.shape.length === 1 ? [op] : op.ops;

  for (let attempt = 0; attempt < GENERIC_RANK_POINTS; attempt++) {
    // A distinct prime for each symbol, shifted by the attempt.
    const point: Record<string, Expression> = {};
    unknowns.forEach((name, i) => {
      point[name] = ce.number(
        SAMPLE_PRIMES[(i * 3 + attempt) % SAMPLE_PRIMES.length]
      );
    });
    const sampled = ce.function(
      'List',
      entryRows.map((row) =>
        ce.function(
          'List',
          (isFunction(row, 'List') ? row.ops : [row]).map((entry) =>
            entry.subs(point).evaluate()
          )
        )
      )
    );
    const matrix = tensorToRationalMatrix(sampled, rows, cols);
    if (matrix === undefined) continue;
    if (exactRationalRref(matrix).pivotCols.length === full)
      return ce.number(full);
  }
  return undefined;
}

/**
 * Extract an exact rational matrix from a rank-2 tensor, or `undefined` if any
 * entry is not an exact integer/rational (e.g. an inexact float, a radical, a
 * symbol). Used to gate the exact RREF path.
 */
function tensorToRationalMatrix(
  tensor: Expression,
  rows: number,
  cols: number
): BigRat[][] | undefined {
  if (!isTensorValue(tensor)) return undefined;
  const ce = tensor.engine;
  const tensorPacked = packTensor(ce, tensor);
  if (!tensorPacked) return undefined;
  const matrix: BigRat[][] = [];
  for (let i = 0; i < rows; i++) {
    const row: BigRat[] = [];
    for (let j = 0; j < cols; j++) {
      const value =
        tensor.rank === 1
          ? tensorPacked.at(j + 1)
          : tensorPacked.at(i + 1, j + 1);
      const boxed = tensorCellExpression(ce, value, tensorPacked.holdsFloat);
      if (!isNumber(boxed) || !boxed.isExact) return undefined;
      const r = asRational(boxed);
      if (r === undefined) return undefined;
      const [n, d] = r;
      row.push([
        typeof n === 'bigint' ? n : BigInt(n),
        typeof d === 'bigint' ? d : BigInt(d),
      ]);
    }
    matrix.push(row);
  }
  return matrix;
}

/**
 * The entries of an `m × n` matrix as exact rationals, reading a float by
 * its decimal value (the big decimal `1.5e20` is `15·10^19`, the machine
 * float `0.1` is `1/10`, its shortest decimal spelling). `undefined` when an
 * entry is not a finite real number literal, or is exact but not rational
 * (a radical).
 */
function decimalRationalMatrix(
  tensor: Expression,
  rows: number,
  cols: number
): BigRat[][] | undefined {
  if (!isTensorValue(tensor) || tensor.rank !== 2) return undefined;
  const ce = tensor.engine;
  const packed = packTensor(ce, tensor);
  if (!packed) return undefined;
  const matrix: BigRat[][] = [];
  for (let i = 0; i < rows; i++) {
    const row: BigRat[] = [];
    for (let j = 0; j < cols; j++) {
      const boxed = tensorCellExpression(
        ce,
        packed.at(i + 1, j + 1),
        packed.holdsFloat
      );
      if (!isNumber(boxed) || boxed.isComplex) return undefined;
      if (boxed.isExact) {
        const r = asRational(boxed);
        if (r === undefined) return undefined;
        row.push([BigInt(r[0]), BigInt(r[1])]);
        continue;
      }
      const d = boxed.bignumRe ?? new BigDecimal(boxed.re);
      if (!d.isFinite()) return undefined;
      const e = d.exponent;
      row.push(
        e >= 0
          ? [d.significand * 10n ** BigInt(e), 1n]
          : [d.significand, 10n ** BigInt(-e)]
      );
    }
    matrix.push(row);
  }
  return matrix;
}

/**
 * Reduced row echelon form using exact rational arithmetic. Because the
 * arithmetic is exact, pivot selection can simply take the first nonzero entry
 * in the column (no numeric magnitude/tolerance considerations).
 */
function exactRationalRref(matrix: BigRat[][]): {
  matrix: BigRat[][];
  pivotCols: number[];
} {
  const rowCount = matrix.length;
  const colCount = matrix[0]?.length ?? 0;
  const out = matrix.map((row) => row.map((v) => [v[0], v[1]] as BigRat));
  const pivotCols: number[] = [];

  let pivotRow = 0;
  for (let col = 0; col < colCount && pivotRow < rowCount; col++) {
    // Find the first row at or below pivotRow with a nonzero entry in `col`.
    let sel = -1;
    for (let row = pivotRow; row < rowCount; row++) {
      if (out[row][col][0] !== 0n) {
        sel = row;
        break;
      }
    }
    if (sel === -1) continue;

    if (sel !== pivotRow) [out[pivotRow], out[sel]] = [out[sel], out[pivotRow]];

    // Normalize the pivot row so the pivot entry is 1.
    const pivot = out[pivotRow][col];
    for (let j = col; j < colCount; j++)
      out[pivotRow][j] = ratDiv(out[pivotRow][j], pivot);

    // Eliminate the pivot column from every other row.
    for (let row = 0; row < rowCount; row++) {
      if (row === pivotRow) continue;
      const factor = out[row][col];
      if (factor[0] === 0n) continue;
      for (let j = col; j < colCount; j++)
        out[row][j] = ratSub(out[row][j], ratMul(factor, out[pivotRow][j]));
    }

    pivotCols.push(col);
    pivotRow++;
  }

  return { matrix: out, pivotCols };
}

/**
 * Exact inverse of a square rational matrix via Gauss-Jordan elimination on the
 * augmented matrix [A | I]. All arithmetic is exact rational, so an exact
 * integer/rational matrix yields an exact rational inverse (no float
 * artifacts). Returns `undefined` if A is singular.
 */
function exactRationalInverse(matrix: BigRat[][]): BigRat[][] | undefined {
  const n = matrix.length;
  if (n === 0 || matrix.some((row) => row.length !== n)) return undefined;

  // Build the augmented matrix [A | I] (n × 2n).
  const aug: BigRat[][] = matrix.map((row, i) => {
    const identity: BigRat[] = Array.from(
      { length: n },
      (_, j) => (i === j ? [1n, 1n] : [0n, 1n]) as BigRat
    );
    return [...row.map((v) => [v[0], v[1]] as BigRat), ...identity];
  });

  const { matrix: reduced, pivotCols } = exactRationalRref(aug);

  // A is invertible iff its columns are all pivots, i.e. the left half reduces
  // to the identity (pivotCols === [0, 1, …, n−1]).
  if (pivotCols.length !== n) return undefined;
  for (let i = 0; i < n; i++) if (pivotCols[i] !== i) return undefined;

  // The right half of the reduced augmented matrix is A⁻¹.
  return reduced.map((row) => row.slice(n).map((v) => [v[0], v[1]] as BigRat));
}

/**
 * The `singular-matrix` error for `matrix`, the square operand of `Inverse`,
 * `LinearSolve` or `MatrixPower` that has no inverse, or `undefined` when it
 * is not known to be singular: the call then stays unevaluated.
 *
 * A matrix is singular here when the exact rationals of its cells (a float
 * read by its decimal value, `decimalRationalMatrix()`) have no inverse. A
 * cell that is not a real number, or is an exact number that is not
 * rational (a radical), gives `undefined`: so does a matrix of floats that
 * the numeric kernel finds singular, but that is regular as written.
 *
 * Under `N()` the operand has been rounded, and a regular matrix can round
 * to a singular one (`[[1, 1], [1, 1 + 10^-30]]`): the test is then on the
 * exact value of the first operand of `expression`
 * (`exactOperandUnderN()`), as in `PseudoInverse`.
 */
function singularMatrixError(
  ce: ComputeEngine,
  matrix: Expression,
  expression: Expression | undefined,
  numericApproximation: boolean | undefined
): Expression | undefined {
  let exact = matrix;
  if (numericApproximation) {
    // `Inverse` has one operand, `LinearSolve` and `MatrixPower` have two.
    const value =
      exactOperandUnderN(expression, 1, 0) ??
      exactOperandUnderN(expression, 2, 0);
    if (value === undefined) return undefined;
    exact = value;
  }
  if (!isTensorValue(exact) || exact.shape.length !== 2) return undefined;
  const [m, n] = exact.shape;
  if (m !== n) return undefined;
  const rational = decimalRationalMatrix(exact, n, n);
  if (rational === undefined || exactRationalInverse(rational) !== undefined)
    return undefined;
  // The matrix that was tested: under `N()`, the rounded operand can be
  // regular as written.
  return ce.error('singular-matrix', exact.toString());
}

/** The product of two rational matrices whose inner extents are equal. */
function rationalMatrixProduct(a: BigRat[][], b: BigRat[][]): BigRat[][] {
  return a.map((row) =>
    b[0].map((_, j) =>
      row.reduce<BigRat>(
        (sum, x, k) => ratAdd(sum, ratMul(x, b[k][j])),
        [0n, 1n]
      )
    )
  );
}

/** The transpose of a rational matrix of at least one row. */
function rationalTranspose(a: BigRat[][]): BigRat[][] {
  return a[0].map((_, j) => a.map((row) => row[j]));
}

/**
 * The Moore-Penrose pseudoinverse of an m×n rational matrix that is not of
 * full rank, from the rank factorization `A = C·F`: `F` is the r×n matrix
 * of the nonzero rows of the reduced row echelon form of `A`, and `C` is
 * the m×r matrix of the columns of `A` at the pivots. `C` has full column
 * rank and `F` full row rank, so
 * `A⁺ = F⁺·C⁺ = Fᵀ(F·Fᵀ)⁻¹ · (Cᵀ·C)⁻¹Cᵀ`. The pseudoinverse of a zero
 * matrix is the zero n×m matrix.
 *
 * `undefined` for a matrix of full rank: the caller computes it by the
 * closed forms, and a matrix of full rank that they refuse (it is close to
 * a matrix of lower rank) has no value here either.
 */
function rankDeficientPseudoInverse(a: BigRat[][]): BigRat[][] | undefined {
  const m = a.length;
  const n = a[0]?.length ?? 0;
  if (m === 0 || n === 0) return undefined;
  const { matrix: reduced, pivotCols } = exactRationalRref(a);
  const rank = pivotCols.length;
  if (rank === Math.min(m, n)) return undefined;
  if (rank === 0)
    return Array.from({ length: n }, () =>
      Array.from({ length: m }, (): BigRat => [0n, 1n])
    );
  const f = reduced.slice(0, rank);
  const c = a.map((row) => pivotCols.map((j) => row[j]));
  const ft = rationalTranspose(f);
  const ct = rationalTranspose(c);
  const ffInverse = exactRationalInverse(rationalMatrixProduct(f, ft));
  const ccInverse = exactRationalInverse(rationalMatrixProduct(ct, c));
  if (ffInverse === undefined || ccInverse === undefined) return undefined;
  return rationalMatrixProduct(
    rationalMatrixProduct(ft, ffInverse),
    rationalMatrixProduct(ccInverse, ct)
  );
}

/**
 * Return a basis of the null space of an exact rational matrix A as row
 * vectors, computed with exact rational (fraction) arithmetic.
 *
 * Each basis vector corresponds to a free column of the exact RREF: that free
 * variable is set to 1 and the pivot variables are back-substituted. This is
 * the same "free variable = 1" convention as the numeric
 * `nullSpaceBasis`, so the exact and float paths agree on the basis
 * (the exact path just returns exact rationals instead of floats).
 */
function exactRationalNullSpaceBasis(matrix: BigRat[][]): BigRat[][] {
  const colCount = matrix[0]?.length ?? 0;
  if (colCount === 0) return [];

  const { matrix: reduced, pivotCols } = exactRationalRref(matrix);
  const pivotSet = new Set(pivotCols);
  const freeCols: number[] = [];
  for (let col = 0; col < colCount; col++)
    if (!pivotSet.has(col)) freeCols.push(col);
  if (freeCols.length === 0) return [];

  const basis: BigRat[][] = [];
  for (const freeCol of freeCols) {
    const vector: BigRat[] = Array.from(
      { length: colCount },
      () => [0n, 1n] as BigRat
    );
    vector[freeCol] = [1n, 1n];
    for (let row = 0; row < pivotCols.length; row++) {
      const [n, d] = reduced[row][freeCol];
      vector[pivotCols[row]] = [-n, d]; // v[pivotCol] = -reduced[row][freeCol]
    }
    basis.push(vector);
  }
  return basis;
}

/**
 * The prime `p` of the options operand (`{modulus: p}`) of `MatrixRank`,
 * `Kernel` or `RowReduce`, which computes over the integers modulo `p`.
 * `undefined` without the operand or without the key: the computation is
 * over the rationals. As for `Fourier`, the options are strict: an unknown
 * key, or a modulus that is not a prime integer, is an
 * `unexpected-argument` error (over the integers modulo a composite, a
 * pivot can have no inverse).
 *
 * When `approximated` is true, the options are the operand approximated by
 * `N()`, where an exact prime above `Number.MAX_SAFE_INTEGER` can be a
 * float: a modulus that is a number but not exact is then `null`, and the
 * call stays unevaluated instead of reporting a valid prime as an error.
 */
function matrixModulus(
  ce: ComputeEngine,
  operator: string,
  options: Expression | undefined,
  approximated = false
): bigint | Expression | null | undefined {
  if (options === undefined) return undefined;
  const fail = (msg: string) =>
    ce.error('unexpected-argument', `${operator}: ${msg}`);
  if (!isDictionary(options))
    return fail('the options argument must be a dictionary');
  let modulus: bigint | undefined = undefined;
  for (const [key, value] of options.entries) {
    if (key !== 'modulus') return fail(`unknown option \`${key}\``);
    if (approximated && isNumber(value) && !value.isExact) return null;
    const p =
      isNumber(value) && value.isExact && value.isInteger
        ? asBigint(value)
        : null;
    if (p === null || !isPrimeBigint(p))
      return fail('the `modulus` option must be a prime integer');
    modulus = p;
  }
  return modulus;
}

/**
 * The matrix and the prime of a call of `MatrixRank`, `Kernel` or
 * `RowReduce` whose options operand has a `modulus`; `undefined` when it
 * has none (the computation is over the rationals); otherwise `{value}`,
 * the value of the call: the error of options that are not valid
 * (`matrixModulus()`), or `undefined` when the call stays unevaluated.
 *
 * Under `N()` the operands have been approximated before the handler runs,
 * and the computation modulo `p` needs the exact entries and the exact
 * prime (`1/2` is `0.5`, `2^61 - 1` is a float). The operands as written are
 * then evaluated again, exactly, when that is possible for both
 * (`exactOperandUnderN()`), as `singularMatrixError()` does. The
 * result is the same exact integers as under `evaluate()`, and a matrix
 * written with a float entry still has a float entry. Otherwise (an
 * operand has an effect) the call is not computed under `N()`: the approximated
 * operands are used, so a rational entry, or a prime that became a float,
 * leaves the call unevaluated.
 */
function modularOperands(
  ce: ComputeEngine,
  operator: string,
  [matrix, options]: ReadonlyArray<Expression>,
  numericApproximation: boolean | undefined,
  expression: Expression | undefined
):
  | { matrix: Expression; modulus: bigint }
  | { value: Expression | undefined }
  | undefined {
  if (options === undefined) return undefined;
  const source = (i: number) =>
    numericApproximation ? exactOperandSource(expression, 2, i) : undefined;
  const [matrixSource, optionsSource] = [source(0), source(1)];
  // Both operands are read again, or neither.
  const again = matrixSource !== undefined && optionsSource !== undefined;
  const modulus = matrixModulus(
    ce,
    operator,
    again ? optionsSource.evaluate() : options,
    numericApproximation === true && !again
  );
  if (modulus === undefined) return undefined;
  if (modulus === null) return { value: undefined };
  if (typeof modulus !== 'bigint') return { value: modulus };
  const exact = again ? exactOperandUnderN(expression, 2, 0) : undefined;
  return { matrix: exact ?? matrix, modulus };
}

/** The inverse of `a` modulo `p`, or `undefined` when they share a factor. */
function modularInverse(a: bigint, p: bigint): bigint | undefined {
  let [r0, r1] = [p, ((a % p) + p) % p];
  let [t0, t1] = [0n, 1n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return r0 === 1n ? ((t0 % p) + p) % p : undefined;
}

/**
 * The reduced row echelon form, over the integers modulo the prime `p`, of
 * the matrix of exact integers and rationals `op` (`MatrixRank`, `Kernel`
 * and `RowReduce` with the `modulus` option). The entries are in
 * `0 … p−1`; a rational entry is the product of its numerator by the
 * inverse of its denominator. A number is read as a 1×1 matrix, and a
 * vector as a matrix of one row.
 *
 * `undefined` (the call stays unevaluated, as it does over the rationals
 * for an entry that is not a number) when an entry is not an exact
 * rational (a float, a radical, a symbol), or when its denominator is a
 * multiple of `p`; an `expected-matrix` error for a tensor of rank 3 or
 * more.
 */
function modularRref(
  ce: ComputeEngine,
  op: Expression,
  p: bigint
): { matrix: bigint[][]; pivotCols: number[] } | Expression | undefined {
  let rational: BigRat[][] | undefined;
  if (isNumber(op)) {
    const r = op.isExact ? asRational(op) : undefined;
    if (r === undefined) return undefined;
    rational = [[[BigInt(r[0]), BigInt(r[1])]]];
  } else {
    if (!isTensorValue(op)) return undefined;
    const shape = op.shape;
    if (shape.length > 2) return ce.error('expected-matrix', op.toString());
    const rowCount = shape.length === 1 ? 1 : shape[0];
    const columnCount = shape.length === 1 ? shape[0] : shape[1];
    rational = tensorToRationalMatrix(op, rowCount, columnCount);
  }
  if (rational === undefined) return undefined;

  const out: bigint[][] = [];
  for (const row of rational) {
    const modRow: bigint[] = [];
    for (const [n, d] of row) {
      const inverse = modularInverse(d, p);
      if (inverse === undefined) return undefined;
      modRow.push(((((n % p) + p) % p) * inverse) % p);
    }
    out.push(modRow);
  }

  return reduceResidues(out, p);
}

/** Reduce a private rectangular buffer of residues modulo a prime in place. */
export function reduceResidues(out: bigint[][], p: bigint) {
  const rowCount = out.length;
  const colCount = out[0]?.length ?? 0;
  const pivotCols: number[] = [];
  let pivotRow = 0;
  for (let col = 0; col < colCount && pivotRow < rowCount; col++) {
    let sel = -1;
    for (let row = pivotRow; row < rowCount; row++) {
      if (out[row][col] !== 0n) {
        sel = row;
        break;
      }
    }
    if (sel === -1) continue;
    if (sel !== pivotRow) [out[pivotRow], out[sel]] = [out[sel], out[pivotRow]];

    // A pivot has an inverse when `p` is prime; a composite that passed
    // the probable-prime test leaves the call unevaluated.
    const inverse = modularInverse(out[pivotRow][col], p);
    if (inverse === undefined) return undefined;
    for (let j = col; j < colCount; j++)
      out[pivotRow][j] = (out[pivotRow][j] * inverse) % p;

    for (let row = 0; row < rowCount; row++) {
      if (row === pivotRow) continue;
      const factor = out[row][col];
      if (factor === 0n) continue;
      for (let j = col; j < colCount; j++)
        out[row][j] = (((out[row][j] - factor * out[pivotRow][j]) % p) + p) % p;
    }

    pivotCols.push(col);
    pivotRow++;
  }
  return { matrix: out, pivotCols };
}

/**
 * A basis of the null space over the integers modulo `p`, read from the
 * reduced form of `modularRref()` as `exactRationalNullSpaceBasis()` reads
 * it: one vector for each free column, in the order of the free columns,
 * with 1 at the free column, 0 at the other free columns, and at each pivot
 * column the negated entry of the reduced form, in `0 … p−1`.
 */
export function modularNullSpaceBasis(
  reduced: bigint[][],
  pivotCols: number[],
  p: bigint
): bigint[][] {
  const colCount = reduced[0]?.length ?? 0;
  const pivotSet = new Set(pivotCols);
  const basis: bigint[][] = [];
  for (let freeCol = 0; freeCol < colCount; freeCol++) {
    if (pivotSet.has(freeCol)) continue;
    const vector = Array.from({ length: colCount }, () => 0n);
    vector[freeCol] = 1n;
    for (let row = 0; row < pivotCols.length; row++)
      vector[pivotCols[row]] = (p - reduced[row][freeCol]) % p;
    basis.push(vector);
  }
  return basis;
}

/**
 * Infer the finite dimension of a value when possible.
 */
function finiteDimension(value: Expression): number | undefined {
  if (value.isNumber) return 1;

  // Access the internal type representation. BoxedType.type returns the
  // underlying TypeNode union; for list types it is a ListType object with
  // { kind: 'list', dimensions, ... }.  This couples to the internal
  // TypeNode representation in common/type/types.ts.
  const type = value.type.type;
  if (
    typeof type === 'object' &&
    type !== null &&
    'kind' in type &&
    type.kind === 'list'
  ) {
    const dimensions = (type as ListType).dimensions;
    // Only a dimension list of known, finite lengths gives the count. A
    // plain list (no dimensions) and a tensor of unknown rank
    // (`dimensions` is `null`) say nothing of the size, and the value is
    // read below (a packed tensor, or a walk over a finite collection).
    if (
      dimensions &&
      dimensions.length > 0 &&
      dimensions.every((d) => Number.isInteger(d) && d >= 0)
    ) {
      return dimensions.reduce((a, b) => a * b, 1);
    }
  }

  if (isTensorValue(value)) {
    if (value.shape.length === 0) return 1;
    return value.shape.reduce((a, b) => a * b, 1);
  }

  if (isFiniteIndexedCollection(value)) {
    let count = 0;
    for (const _ of value.each()) count += 1;
    return count;
  }

  return undefined;
}

/**
 * Return true if `value` is a polynomial expression in its unknowns.
 */
function isPolynomialExpression(value: Expression): boolean {
  // A number literal. (`value.isNumber` is true for every expression whose
  // value is a number, such as `sin(x) + 1`, so it cannot be the test.)
  if (isNumber(value)) return true;
  // A variable is a polynomial of degree 1. A constant with a numeric value
  // (`Pi`, `ExponentialE`) is a coefficient, of degree 0.
  if (isSymbol(value)) return !value.isConstant || value.isNumber === true;
  if (!isFunction(value)) return false;
  if (value.unknowns.length === 0) return true;

  if (
    value.operator === 'Add' ||
    value.operator === 'Subtract' ||
    value.operator === 'Multiply'
  )
    return value.ops.every((op) => isPolynomialExpression(op));

  if (value.operator === 'Negate') return isPolynomialExpression(value.op1);

  if (value.operator === 'Divide')
    return isPolynomialExpression(value.op1) && value.op2.unknowns.length === 0;

  if (value.operator === 'Power') {
    const exp = value.op2.re;
    // A float exponent such as `2.0` is not a polynomial degree.
    return (
      isPolynomialExpression(value.op1) &&
      value.op2.unknowns.length === 0 &&
      !(isNumber(value.op2) && !value.op2.isExact) &&
      exp !== undefined &&
      Number.isInteger(exp) &&
      exp >= 0
    );
  }

  return false;
}

/**
 * Reshape a flat array of elements into the target shape,
 * cycling through elements if the target needs more elements than available.
 * (APL-style ravel cycling)
 */
function reshapeWithCycling(
  ce: ComputeEngine,
  flatElements: Expression[],
  targetShape: number[]
): Expression {
  const totalNeeded = targetShape.reduce((a, b) => a * b, 1);

  // Cycle the elements to fill target shape
  const cycledElements: Expression[] = [];
  for (let i = 0; i < totalNeeded; i++) {
    cycledElements.push(flatElements[i % flatElements.length]);
  }

  // Build nested structure according to target shape
  return buildNestedList(ce, cycledElements, targetShape, 0);
}

/**
 * Recursively build a nested List structure from flat data.
 */
function buildNestedList(
  ce: ComputeEngine,
  data: Expression[],
  shape: number[],
  offset: number
): Expression {
  if (shape.length === 1) {
    // Base case: return a single list
    return ce.expr(['List', ...data.slice(offset, offset + shape[0])]);
  }

  // Recursive case: build lists of lists
  const outerSize = shape[0];
  const innerShape = shape.slice(1);
  const innerSize = innerShape.reduce((a, b) => a * b, 1);
  const rows: Expression[] = [];

  for (let i = 0; i < outerSize; i++) {
    rows.push(buildNestedList(ce, data, innerShape, offset + i * innerSize));
  }

  return ce.expr(['List', ...rows]);
}

/**
 * The types of the values that `Flatten` keeps as one element at every depth:
 * a number, a boolean, a string, a tuple, a set, a dictionary, a record, a
 * function, and the absence markers `Missing` and `Nothing`.
 */
const FLATTEN_LEAF_TYPE = parseType(
  'number | boolean | string | tuple | set | dictionary | record | function | missing | nothing'
);

/**
 * The type of the leaves that `Flatten` gives for elements of type `type`,
 * when it descends at most `depth` more levels into them (`Infinity`: the
 * full flatten). `undefined` when the type does not settle which elements
 * are opened, and so which elements are leaves.
 *
 * The type gives the leaves only when each of its union members is either a
 * list type (`isSubtype(t, 'list')`: the leaves of its elements, one level
 * deeper) or a member of `FLATTEN_LEAF_TYPE` (that member itself). Any other
 * member gives `undefined`: a member that can be a list or something else,
 * such as `any`, `unknown`, `value`, `expression` or
 * `indexed_collection<integer>`.
 *
 * Examples: `list<integer>` with depth `Infinity` gives `integer`;
 * `list<list<integer>>` with depth 1 gives `list<integer>`;
 * `tuple<integer, integer>` gives itself;
 * `integer | list<real>` gives `integer | real`.
 *
 * `levels` limits the recursion: an element type of `tensor<T>` is
 * `T | tensor<T>`, which would recurse without end at an infinite depth.
 * Past the limit the answer is `undefined`.
 */
function flattenLeafType(
  type: Readonly<Type>,
  depth: number,
  levels = 32
): Type | undefined {
  if (depth <= 0) return type as Type;
  if (levels <= 0) return undefined;
  type = resolveTypeAlias(type);
  if (typeof type !== 'string' && type.kind === 'union') {
    const arms: Type[] = [];
    for (const arm of type.types) {
      const leaf = flattenLeafType(arm, depth, levels - 1);
      if (leaf === undefined) return undefined;
      arms.push(leaf);
    }
    return reduceType({ kind: 'union', types: arms });
  }
  if (type !== 'never' && isSubtype(type, 'list')) {
    const elements = collectionElementType(type);
    if (elements === undefined) return undefined;
    return flattenLeafType(elements, depth - 1, levels - 1);
  }
  if (isSubtype(type, FLATTEN_LEAF_TYPE)) return type as Type;
  return undefined;
}

/**
 * The element type of `Flatten(xs, depth)` for an operand `xs` of type
 * `type`, or `undefined` when the type does not settle it. The evaluate
 * handler of `Flatten` makes a one-element list of a number or a string
 * operand, and walks the elements of a list or a tuple operand (a tuple
 * OPERAND is opened, and a tuple ELEMENT is kept). Any other operand (a set, a
 * dictionary) stays unevaluated, so no element type is given for it.
 */
function flattenResultElementType(
  type: Readonly<Type>,
  depth: number
): Type | undefined {
  type = resolveTypeAlias(type);
  if (typeof type !== 'string' && type.kind === 'union') {
    const arms: Type[] = [];
    for (const arm of type.types) {
      const leaf = flattenResultElementType(arm, depth);
      if (leaf === undefined) return undefined;
      arms.push(leaf);
    }
    return reduceType({ kind: 'union', types: arms });
  }
  if (type === 'never') return undefined;
  if (isSubtype(type, 'number') || isSubtype(type, 'string'))
    return type as Type;
  if (isSubtype(type, 'list') || isSubtype(type, 'tuple')) {
    const elements = collectionElementType(type);
    if (elements === undefined) return undefined;
    return flattenLeafType(elements, depth);
  }
  return undefined;
}

/** True when `type` is a list type, or a union with a list type as a member. */
function typeHasListMember(type: Readonly<Type>): boolean {
  const t = resolveTypeAlias(type);
  if (typeof t !== 'string' && t.kind === 'union')
    return t.types.some(typeHasListMember);
  return t !== 'never' && isSubtype(t, 'list');
}

/**
 * Return the elements of the collection `xs` flattened up to `depth` nesting
 * levels (Wolfram `Flatten[list, n]`). At `depth` 0 the elements are returned
 * as-is; each level splices the contents of collection-valued elements. A
 * tuple element and a string element are kept whole at every depth. Every other
 * finite indexed collection is spliced, whatever its head.
 *
 * Return `undefined` when an element to splice is a finite indexed
 * collection whose elements cannot be computed (`Linspace(a, 1, 3)` with a
 * symbolic `a`), an indexed collection that is infinite or not known to be
 * finite (`Cycle([2])`), or an unevaluated expression that can be a list.
 * Such an element cannot be spliced, and keeping it as a leaf gives a list
 * with the wrong elements and the wrong count, and a value that the result
 * type does not hold, so the caller must leave the `Flatten` unevaluated.
 */
function flattenToDepth(
  xs: Expression,
  depth: number
): Expression[] | undefined {
  const result: Expression[] = [];
  for (const e of xs.each()) {
    // A STRING is a LEAF, never descended into, at any depth: a string is an
    // indexed collection of its characters, but `Flatten(["ab", "cd"])` is
    // `["ab", "cd"]`, not `["a", "b", "c", "d"]` — the choice users expect
    // (`docs/STRING_ROADMAP.md`, design constraint 6).
    //
    // A value of a tuple type is a leaf too: a point stays a point.
    if (depth >= 1 && isSubtype(e.type.type, 'tuple')) result.push(e);
    else if (depth >= 1 && isFiniteIndexedCollection(e) && !isString(e)) {
      const items = flattenToDepth(e, depth - 1);
      if (items === undefined) return undefined;
      result.push(...items);
    } else if (depth >= 1 && e.isIndexedCollection && !isString(e)) {
      // An indexed collection that `isFiniteIndexedCollection()` rejects:
      // its elements cannot be computed, or it is infinite, or its finiteness
      // is not known (`Filter(Cycle([2]), p)`).
      return undefined;
    } else if (depth >= 1 && !isString(e) && typeHasListMember(e.type.type)) {
      // An expression that stays unevaluated and can be a list, such as
      // `At(ll, 1)` with `ll` a `list<list<integer>>` with no value:
      // `Flatten([[1], At(ll, 1)])` kept it as one element, so its count was
      // 2, and the result type `list<integer>` did not hold it.
      return undefined;
    } else if (depth >= 1 && innerCollectionCannotBeWalked(e)) {
      // A collection that cannot be walked now, such as a symbol `v` of a
      // list type with no value: `Flatten([[1], v, [2]])` kept `v` as one
      // element, so its count was 3 and its sum `v + 3`, which are wrong
      // when `v` gets a value. `FlatMap` and `Join` stay unevaluated in the
      // same case.
      return undefined;
    } else result.push(e);
  }
  return result;
}

function canonicalMatrix(
  ops: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | null {
  const operator = 'Matrix';
  if (ops.length === 0) return ce._fn(operator, []);

  const canonOp0 = ops[0].canonical;
  const body =
    ops[0].operator === 'Vector' && isFunction(canonOp0)
      ? canonOp0.ops[0]
      : canonOp0;
  const delims = ops[1]?.canonical;
  const columns = ops[2]?.canonical;

  if (ops.length > 3) return ce._fn(operator, checkArity(ce, ops, 3));

  if (columns) return ce._fn(operator, [body, delims, columns]);
  if (delims) return ce._fn(operator, [body, delims]);
  return ce._fn(operator, [body]);
}

registerSymbolicServices(LINEAR_ALGEBRA_LIBRARY, { LinearSolve: 'linear' });

registerNumericServices(LINEAR_ALGEBRA_LIBRARY, {
  Eigenvalues: [1, 1, 'complex'],
  MatrixExp: [1, 1],
  Zeros: [2, 2],
  Kernel: [1, 1],
  RowReduce: [1, 1],
});
