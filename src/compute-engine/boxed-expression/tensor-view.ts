/**
 * Tensor view over the unified `List` representation (Phase C of
 * `docs/COLLECTIONS-MODEL.md`).
 *
 * Tensor-ness is a *view* on a canonical `List` value, not a distinct
 * representation:
 *
 * - `candidateShape` — O(rank) first-child-chain descent, for HOT dispatch
 *   sites only (§D4.2: never do O(cells) work per broadcast dispatch);
 * - `structuralShape` — the full O(cells) regularity walk, structural only;
 * - `isTensorValue` — the §D4.1 guard (an alias of `isTensor`): a `List`
 *   whose (generation-cached) honest type carries a shape claim. Because the
 *   type handler and this guard share one predicate, `isTensorValue`,
 *   `.shape`, `.rank` and `.type` can never disagree;
 * - `packTensor` — operation-local packing to an `AbstractTensor` for a
 *   kernel call. NEVER cached on the node: a pack made for one consumer
 *   (e.g. a lossy `float64` pack for `.N()`) must not leak into another.
 */

import type {
  IComputeEngine as ComputeEngine,
  Expression,
  Tensor,
  TensorDataType,
  TensorData,
  DataTypeMap,
} from '../global-types.js';

import { Complex } from 'complex.js';

import { isSubtype } from '../../common/type/subtype.js';
import { parseType } from '../../common/type/parse.js';
import { mapsElementsOf } from './maps-elements.js';
import {
  type AliasDescent,
  collectionElementType,
  resolveTypeAlias,
  unfoldAliasOnDescent,
} from '../../common/type/utils.js';
import type { Type } from '../../common/type/types.js';
import {
  complexCellExpression,
  getExpressionDatatype,
  getSupertype,
  makeTensorField,
} from '../tensor/tensor-fields.js';
import { makeTensor } from '../tensor/tensors.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isListReceivingParameter } from './function-literal.js';
import {
  inFormulaCaller,
  noteHiddenValueRead,
  valueIsHidden,
} from './hidden-values.js';

import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
  isTensor,
  hasInferredType as hasInferredNameType,
} from './type-guards.js';

/** `indexed_collection<number>`, parsed once when the module loads. */
const INDEXED_COLLECTION_OF_NUMBER = parseType('indexed_collection<number>');

/**
 * The value of a cell of a packed tensor (a value from `AbstractTensor.at()`
 * or `flatten()`) as an expression.
 *
 * A cell of a `complex128` tensor is a `Complex` computed in doubles: it is
 * a float, even when both its parts are integers
 * (`complexCellExpression()`). Any other cell (a double, a boolean, an
 * expression) is boxed by `ce.expr()`.
 *
 * `holdsFloat` is the flag of the tensor the cell comes from
 * (`TensorData.holdsFloat`). When it is true, a double or a real `Complex`
 * whose value is an integer is a float, not an exact integer: the tensor
 * was packed from a matrix with a float entry, or computed from such a
 * tensor.
 */
export function tensorCellExpression(
  ce: ComputeEngine,
  cell: unknown,
  holdsFloat: boolean = false
): Expression {
  if (cell instanceof Complex)
    return complexCellExpression(ce, cell, holdsFloat);
  if (holdsFloat && typeof cell === 'number' && Number.isInteger(cell))
    return ce.number(ce._inexactNumericValue(cell + 0));
  return ce.expr(cell as Parameters<ComputeEngine['expr']>[0]);
}

/**
 * For an element-wise operation (`Add`, `Multiply` over lists): which
 * elements of the list `x` are floats, in the row-major order of the cells
 * of `packed`, the tensor packed from `x`.
 *
 * Each element of the result of an element-wise operation follows its own
 * operands: a float element makes a float result, and an exact element
 * keeps an exact one (`[2.0, 1.5] + [1, 1]` is `[3.0, 2.5]`, and
 * `[1.5, 1] + [1, 1]` is `[2.5, 2]`). A cell of a packed tensor does not
 * record whether its element was exact, and the flag of the tensor
 * (`TensorData.holdsFloat`) applies to all its cells, so the elements are
 * read from `x`. Pass `mask[i]` as the `holdsFloat` argument of
 * `tensorCellExpression()` for the cell at index `i`.
 *
 * `undefined` when `packed` does not hold a float: then no element is a
 * float, and no walk is needed. A list of machine numbers (`ce.list()`)
 * gives `_numericStoreFloats` for every element: its integer values are
 * all floats or all exact.
 */
export function elementFloatMask(
  x: Expression,
  packed: Tensor<TensorDataType>
): readonly boolean[] | undefined {
  if (!packed.holdsFloat) return undefined;
  if (isFunction(x) && x._numericStore !== undefined)
    return new Array<boolean>(x._numericStore.length).fill(
      x._numericStoreFloats
    );
  const mask: boolean[] = [];
  const visit = (e: Expression): void => {
    if (isFunction(e, 'List')) {
      for (const op of e.ops) visit(op);
      return;
    }
    mask.push(isNumber(e) && !e.isExact);
  };
  visit(x);
  if (mask.length !== packed.data.length) return undefined;
  return mask;
}

/**
 * O(rank) candidate shape: descend the first-child chain of literal `List`
 * nodes — no row validation, no cell inspection, no type computation. The
 * ONLY level hot dispatch paths may consult (§D4.2). `null` when `x` is not
 * a `List`-operator expression.
 */
export function candidateShape(x: Expression): number[] | null {
  if (!isFunction(x, 'List')) return null;
  const dims: number[] = [];
  let cur: Expression = x;
  while (isFunction(cur, 'List')) {
    dims.push(cur.nops);
    if (cur.nops === 0) break;
    // A store-backed list (`ce.list()`) is a flat row of numbers: its
    // candidate shape ends here, and reading `ops[0]` would box it whole.
    if (cur._numericStore !== undefined) break;
    cur = cur.ops[0];
  }
  return dims;
}

/** The most elements of a finite collection that `numericCollectionAsList()`
 * reads. */
const MAX_COLLECTION_AS_LIST = 100_000;

/**
 * Whether `x` is a collection that is not a list literal and whose elements
 * cannot be read before a symbol has a value: `Take(v, 2)`, `Filter(v, f)` or
 * `Range(1, n)`, with `v` and `n` that have no value here.
 *
 * `Take(v, 2)` is a finite collection all the same, because the count bounds
 * its length, and a walk of it gives no element. A reader that takes the walk
 * for the elements then reads an empty list. A collection that is known to be
 * endless or empty is not concerned.
 *
 * The elements of `Filter([1, 2, 3], x |-> x <= a)`, with `a` that has no value,
 * cannot be read either: a walk stops at the first condition that is not
 * decided, and the count is not known. The count is read only when `x` has a
 * symbol with no value, because it applies the condition to each element, at
 * each call of this function. A view of an endless list, whose length is not
 * known, is not concerned: its elements are read one at a time.
 *
 * When the form of `x` does not tell (`Take(g(1), 2)` with `g` a function
 * declared without a body), this reads the first element. `x` is a value. An
 * element with an effect is not read here, because the caller reads it again.
 */
export function isCollectionWithoutElements(x: Expression): boolean {
  if (isFunction(x, 'List') || x.isIndexedCollection !== true) return false;
  if (x.isFiniteCollection === false) return false;
  const enumerable = x.isEnumerableCollection;
  if (enumerable === true)
    return (
      x.isFiniteCollection === true &&
      x.unknowns.length > 0 &&
      x.isPure &&
      x.count === undefined
    );
  if (enumerable === undefined) {
    if (!x.isPure) return false;
    for (const _ of x.each()) return false;
  }
  // The emptiness of a `Filter` applies its condition. When that has an effect,
  // it is left to the reader of the elements.
  return !x.isPure || x.isEmptyCollection !== true;
}

/**
 * Whether `x` is, or holds at any depth, a collection whose elements cannot be
 * read yet (`isCollectionWithoutElements()`): `[Take(v, 2), [1, 2]]`,
 * `Reverse([Take(v, 2), [1, 2]])`. This iterates over a lazy collection of at
 * most 100 000 elements. `x` is a value.
 */
export function holdsCollectionWithoutElements(x: Expression): boolean {
  if (isFunction(x, 'List'))
    // The numbers of a list with a store are not read: each would be boxed.
    return (
      x._numericStore === undefined &&
      x.ops.some(holdsCollectionWithoutElements)
    );
  if (isFunction(x, 'Tuple') || isString(x)) return false;
  if (x.isIndexedCollection !== true) return false;
  if (isCollectionWithoutElements(x)) return true;
  if (x.isFiniteCollection !== true) return false;
  if (isSubtype(x.type.type, INDEXED_COLLECTION_OF_NUMBER)) return false;
  if (x.count === undefined || x.count > MAX_COLLECTION_AS_LIST) return false;
  for (const e of x.each()) if (holdsCollectionWithoutElements(e)) return true;
  return false;
}

/** Whether the elements of the collection `x`, which is not a list literal, can
 * be lists: its type says so, or does not give the type of its elements
 * (`Take(u, 2)` with `u: list`, or with `u` not declared). */
export function mayHoldListElements(x: Expression): boolean {
  const elt = collectionElementType(x.type.type);
  return elt === undefined || mayHoldList(elt);
}

/** Whether `x` is a finite collection, or one whose length is not known
 * because its elements cannot be read yet (`isCollectionWithoutElements()`):
 * it can be finite once they can. */
function mayBeFiniteCollection(x: Expression): boolean {
  const finite = x.isFiniteCollection;
  return (
    finite === true ||
    (finite === undefined && x.isEnumerableCollection !== true)
  );
}

/**
 * Is `x` a finite indexed collection of numbers that is not a list literal:
 * a `Range`, or a `Filter`, `Take` or `Reverse` view? In a product with a
 * matrix, such a collection is a vector, as the `List` of the same elements
 * is (`M·Range(1, 2)` is `M·[1, 2]`, the matrix-vector product). This reads
 * the type only and does not iterate. A collection whose elements cannot be
 * read yet counts too (`mayBeFiniteCollection()`).
 */
export function isNumericVectorSource(x: Expression): boolean {
  if (isTensorValue(x) || isFunction(x, 'List')) return false;
  if (x.isIndexedCollection !== true || !mayBeFiniteCollection(x)) return false;
  const t = x.type.type;
  if (!isSubtype(t, INDEXED_COLLECTION_OF_NUMBER)) return false;
  return !isSubtype(t, 'string') && !isSubtype(t, 'tuple');
}

/** The vector (a `List` literal) with the elements of `x` when
 * `isNumericVectorSource(x)`, its elements can be read
 * (`isCollectionWithoutElements()`) and it has at most 100 000 elements;
 * `undefined` otherwise. This iterates over `x`: call it only once a matrix
 * kernel is chosen. */
export function numericCollectionAsList(x: Expression): Expression | undefined {
  if (!isNumericVectorSource(x) || isCollectionWithoutElements(x))
    return undefined;
  const elements: Expression[] = [];
  for (const e of x.each()) {
    if (elements.length >= MAX_COLLECTION_AS_LIST) return undefined;
    elements.push(e);
  }
  return x.engine.function('List', elements);
}

/**
 * The rank of a finite indexed collection `x` that is not a list literal (a
 * lazy `Scan`, `Map`, `Take` or `Reverse` view) and whose elements are lists
 * of numbers, read from the type of its elements without iterating: 2 for a
 * collection of vectors, of lists of numbers or of ranges, 3 for a collection
 * of matrices, and so on. `undefined` when the rank is not 2 or more, or when
 * the type does not give it (elements of unknown type, a `tensor<U>` element
 * of unknown rank). A rank-1 collection of numbers is a vector source
 * (`isNumericVectorSource()`).
 */
export function lazyCollectionRank(x: Expression): number | undefined {
  if (isTensorValue(x) || isFunction(x, 'List')) return undefined;
  if (x.isIndexedCollection !== true || !mayBeFiniteCollection(x))
    return undefined;
  const t = x.type.type;
  if (isSubtype(t, 'string') || isSubtype(t, 'tuple')) return undefined;
  const elt = collectionElementType(t);
  const rank = elt === undefined ? undefined : numericListRank(elt);
  if (rank !== undefined && rank >= 1) return rank + 1;
  // Rows that are not typed as lists: `Reverse([3..4, 1..2])`.
  return isCollectionOfNumericRows(t) ? 2 : undefined;
}

/**
 * The rank of a `List` literal that is not a tensor value because a row is
 * a finite collection that is not a list literal: the `Reverse` rows of
 * `[reverse(r) for r in M]`, the `Range` rows of `[1..2, 3..4]`, the last
 * row of `[[1, 2], 3..4]`. The row read is the first one that is not a list
 * literal: 2 when it is a collection of numbers (`isNumericVectorSource()`),
 * one more than its `lazyCollectionRank()` when it is a collection of
 * vectors or matrices. `undefined` otherwise. Its value, read with
 * `lazyCollectionAsList()`, is the tensor of the same rows written as lists
 * when its rows have one shape.
 *
 * When the first element is not a list literal, this reads the type of that
 * element only, so a dispatch site may call it. When it is a list literal,
 * and `x` is not a tensor value, the rows are walked to find one that is
 * not.
 */
export function listOfLazyRowsRank(x: Expression): number | undefined {
  if (!isFunction(x, 'List') || x.nops === 0) return undefined;
  if (x._numericStore !== undefined) return undefined;
  if (isFunction(x.ops[0], 'List') && isTensorValue(x)) return undefined;
  const row = x.ops.find((op) => !isFunction(op, 'List'));
  if (row === undefined) return undefined;
  // A list with such a row is not a tensor value: its type has no
  // dimensions, because the row can be a list (`cellListType()`). So the
  // type of `x`, which reads every row, is not read here.
  if (row.isIndexedCollection !== true || !mayBeFiniteCollection(row))
    return undefined;
  if (isNumericVectorSource(row)) return 2;
  // A row of numbers that may be absent (`Reverse([1, Missing])`), whose
  // absent cells `mulTensors()` reads as `NaN`.
  const rowRank = numericListRank(row.type.type);
  if (rowRank !== undefined && rowRank >= 1) return rowRank + 1;
  const rank = lazyCollectionRank(row);
  return rank === undefined ? undefined : rank + 1;
}

/**
 * Whether `x` is a finite indexed collection that is not a list literal,
 * and whose elements have no known type (`unknown` or `any`): the value of
 * `Map(Reverse, L)` is typed `list<unknown>`. Its rank is known only from
 * its values, so `mulTensors()` converts it into a list
 * (`lazyCollectionAsList()`) when a matrix is beside it. This reads the type
 * only.
 */
export function isLazyCollectionOfUnknownElements(x: Expression): boolean {
  if (isTensorValue(x) || isFunction(x, 'List')) return false;
  if (x.isIndexedCollection !== true || !mayBeFiniteCollection(x)) return false;
  const t = x.type.type;
  if (isSubtype(t, 'string') || isSubtype(t, 'tuple')) return false;
  const elt = collectionElementType(t);
  return elt === 'unknown' || elt === 'any';
}

/**
 * Whether `t` is the type of an indexed collection whose elements are indexed
 * collections of numbers that are not all typed as lists: `list<range>`, the
 * type of `[1..2, 3..4]`. Such a type does not match `matrix`, but the value
 * has the rows of a matrix. A tuple is a point, not a row.
 */
export function isCollectionOfNumericRows(t: Type): boolean {
  if (isSubtype(t, 'string') || isSubtype(t, 'tuple')) return false;
  const row = collectionElementType(t);
  return (
    row !== undefined &&
    row !== 'never' &&
    isSubtype(row, INDEXED_COLLECTION_OF_NUMBER) &&
    !isSubtype(row, 'string') &&
    !isSubtype(row, 'tuple')
  );
}

/**
 * The matrix of the rows of `x`, as a `List` of `List` rows, when `x` is a
 * collection of rows of numbers that is not written as lists: a lazy
 * collection of rank 2 (`lazyCollectionRank()`) or a list with a lazy row
 * (`listOfLazyRowsRank()`). The rows can have different lengths: the type of
 * the result tells. `undefined` for any other value, and for one over the
 * limit of `lazyCollectionAsList()`. This iterates over the rows.
 */
export function lazyMatrixAsList(x: Expression): Expression | undefined {
  if ((lazyCollectionRank(x) ?? listOfLazyRowsRank(x)) !== 2) return undefined;
  return lazyCollectionAsList(x);
}

/** Whether a value of type `t` can be a number: `t` is not known, holds the
 * numbers (`any`, `value`), or is a union with a number arm, whatever its
 * other arms are. An alias that names itself adds nothing to its other arms
 * (`unfoldAliasOnDescent()`). */
export function mayHoldNumber(
  t: Type,
  seen: AliasDescent = undefined
): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (r === 'never' || r === 'error') return false;
  if (r === 'unknown' || isSubtype(r, 'number') || isSubtype('number', r))
    return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'broadcastable')
    return mayHoldNumber(r.elements, unfolded.seen);
  return (
    r.kind === 'union' &&
    r.types.some((arm) => mayHoldNumber(arm, unfolded.seen))
  );
}

/** Whether a value of type `t` can be a list: `t` is a list, is not known, or
 * is a union with a list arm. An alias that names itself is read as in
 * `mayHoldNumber()`. */
export function mayHoldList(t: Type, seen: AliasDescent = undefined): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (r === 'never' || r === 'error') return false;
  if (r === 'unknown' || isSubtype(r, 'list') || isSubtype('list<number>', r))
    return true;
  if (typeof r === 'string') return false;
  return (
    r.kind === 'broadcastable' ||
    (r.kind === 'union' &&
      r.types.some((arm) => mayHoldList(arm, unfolded.seen)))
  );
}

/**
 * Whether `x` is a symbol whose value can be a list, or a call that has the
 * value of a list when such a symbol has one: an application of an element-wise
 * library operator (`2x`, `x + 1`), a branch of `If` or `Which`, or a row of a
 * matrix (`x[1]`, `first(x)`). The symbol is a parameter of a function literal
 * that may receive a list (`isListReceivingParameter()`), or it is declared with
 * a type that admits a number and a list (`any`).
 *
 * The type of a parameter does not tell this: a use in the body types a
 * parameter with no declared type as a number (`[x, y] * [5, 6]`), but a call
 * can still give it a list. A symbol that is not declared, and is not a
 * parameter, is a number.
 */
export function readsPossibleList(x: Expression): boolean {
  return visitsPossibleList(x, false);
}

/**
 * As `readsPossibleList()`, for a symbol that has no value yet: `x + [5, 6]`
 * with `x: any` waits for the value of `x`. A symbol that has a value counts
 * only when that value reads such a symbol: a parameter that holds 3 is a
 * number. A coefficient of a derivative or a limit has a value, which is hidden
 * (`coefficientValue()`): it counts when that value can be a list, because the
 * list is paired later. A type that the uses of a name gave it does not count: `q`
 * is a number after `Mean(q)`, as is any name that is not declared.
 */
export function awaitsPossibleList(x: Expression): boolean {
  return visitsPossibleList(x, true);
}

/** The value of the symbol `x` that is hidden while a formula that reads `x` is
 * computed (`inFormulaCaller()`), or `undefined` when no value is hidden. */
function coefficientValue(x: Expression): Expression | undefined {
  const def = x.valueDefinition;
  if (def === undefined || !valueIsHidden(def)) return undefined;
  noteHiddenValueRead();
  return inFormulaCaller(() => (isSymbol(x) ? x.value : undefined));
}

function visitsPossibleList(x: Expression, valuelessOnly: boolean): boolean {
  // A shared operand is visited once.
  let seen: Set<object> | undefined;
  const visit = (e: Expression): boolean => {
    if (isSymbol(e)) {
      const coefficient = valuelessOnly ? coefficientValue(e) : undefined;
      if (coefficient !== undefined && mayHoldList(coefficient.type.type))
        return true;
      const value = coefficient ?? (valuelessOnly ? e.value : undefined);
      if (value !== undefined && !isSymbol(value, e.symbol)) {
        // The values of two symbols can read each other.
        const def = e.valueDefinition ?? e;
        if (seen?.has(def)) return false;
        seen ??= new Set();
        seen.add(def);
        return visit(value);
      }
      if (isListReceivingParameter(e.valueDefinition)) return true;
      if (valuelessOnly && hasInferredNameType(e)) return false;
      const t = e.type.type;
      return t !== 'unknown' && mayHoldNumber(t) && mayHoldList(t);
    }
    if (!isFunction(e) || seen?.has(e)) return false;
    if (!isLibraryOperator(e)) return false;
    seen ??= new Set();
    seen.add(e);
    if (e.ops.some((op, i) => mapsElementsOf(e, i) && visit(op))) return true;
    switch (e.operator) {
      case 'If':
        return e.ops.slice(1).some(visit);
      case 'Which':
        return e.ops.some((op, i) => i % 2 === 1 && visit(op));
      case 'At':
        return e.nops === 2 && mayHoldRows(e.op1, valuelessOnly);
      case 'First':
      case 'Last':
        return mayHoldRows(e.op1, valuelessOnly);
    }
    return false;
  };
  return visit(x);
}

/** Whether `x` is a symbol whose value can be a matrix, so that an element of it
 * can be a row: a parameter with no declared type, or a symbol whose declared
 * type does not say that its elements are numbers. With `valuelessOnly`, a symbol
 * that has a value counts only when that value is another such symbol. */
function mayHoldRows(x: Expression, valuelessOnly: boolean): boolean {
  if (valuelessOnly) {
    const names = new Set<string>();
    while (isSymbol(x) && !names.has(x.symbol)) {
      const coefficient = coefficientValue(x);
      if (coefficient !== undefined && mayHaveRows(coefficient)) return true;
      const value = coefficient ?? x.value;
      if (value === undefined) break;
      names.add(x.symbol);
      x = value;
    }
  }
  if (!isSymbol(x) || !readsPossibleList(x)) return false;
  return x.valueDefinition?.inferredType === true || mayHaveRows(x);
}

/** Whether the type of `x` admits a list whose elements are lists. */
function mayHaveRows(x: Expression): boolean {
  const element = collectionElementType(x.type.type);
  return element === undefined || mayHoldList(element);
}

/** Whether the elements of the `List` literal `x` are rows or not according to
 * the value of a symbol: `[x, y]` with `x` and `y` parameters that may receive a
 * list, or symbols declared `any` (`readsPossibleList()`). The other elements
 * can be rows by their type (`[x, [2, 3]]`), but not numbers. */
function elementsMayBeRows(x: Expression): boolean {
  if (!isFunction(x, 'List') || x._numericStore !== undefined) return false;
  let waits = false;
  for (const op of x.ops) {
    if (readsPossibleList(op)) waits = true;
    else if (!mayBeRowOfNumbers(op) || mayHoldNumber(op.type.type))
      return false;
  }
  return waits;
}

/** Whether the element `x` of a list can be a row of a matrix: a `List`
 * literal, or a value whose type can hold a list of numbers or of lists. A list
 * of points or of strings is not such a row. */
export function mayBeRowOfNumbers(x: Expression): boolean {
  if (isFunction(x, 'List')) return true;
  const t = resolveTypeAlias(x.type.type);
  if (!mayHoldList(t)) return false;
  if (typeof t === 'string' || t.kind !== 'list') return true;
  return mayHoldNumber(t.elements) || mayHoldList(t.elements);
}

/**
 * The rank of the `List` literal `x`, when its elements can all be rows and one
 * of them is a list by its type or is a `List` literal: 2 for `[v, v]` with
 * `v: list<number>`, 3 with `v: matrix`. A row whose type does not give its
 * rank (`list`) counts as a vector. `undefined` for any other list, such as a
 * list of numbers.
 *
 * This reads the type of the first element only, unless that element can be a
 * row.
 */
export function rankFromRowTypes(x: Expression): number | undefined {
  if (!isFunction(x, 'List') || x.nops === 0) return undefined;
  if (x._numericStore !== undefined) return undefined;
  if (!x.ops.every(mayBeRowOfNumbers)) return undefined;
  const row = x.ops.find(
    (op) => isFunction(op, 'List') || !mayHoldNumber(op.type.type)
  );
  if (row === undefined) return undefined;
  const rowRank =
    candidateShape(row)?.length ?? numericListRank(row.type.type) ?? 1;
  return 1 + Math.max(rowRank, 1);
}

/** The `List` literal at the end of the chain of first elements of `x` that
 * `candidateShape()` follows. */
function innermostFirstList(x: Expression): Expression {
  let cur = x;
  while (
    isFunction(cur, 'List') &&
    cur._numericStore === undefined &&
    isFunction(cur.ops[0], 'List')
  )
    cur = cur.ops[0];
  return cur;
}

/** The rank of a list type whose cells are numbers: 0 for a number, the
 * number of axes of a tensor type, and one more than the rank of the
 * elements for a plain list. `undefined` for any other type. */
function numericListRank(t: Type, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  if (isSubtype(t, 'number')) return 0;
  if (typeof t === 'string' || t.kind !== 'list') return undefined;
  if (!isSubtype(t, 'list<any>')) return undefined;
  if (t.dimensions === null) return undefined;
  if (t.dimensions !== undefined)
    // Cells that are numbers, or numbers that may be absent (read as `NaN`
    // by `mulTensors()`).
    return isSubtype(t.elements, 'number') ||
      (typeof t.elements !== 'string' &&
        t.elements.kind === 'union' &&
        isNumberThatMayBeAbsent(t.elements.types))
      ? t.dimensions.length
      : undefined;
  const inner = numericListRank(t.elements, depth + 1);
  return inner === undefined ? undefined : inner + 1;
}

/** The `List` literal with the elements of `x`, a collection with a
 * `lazyCollectionRank()` or of unknown elements
 * (`isLazyCollectionOfUnknownElements()`), or a `List` literal with such
 * rows (`listOfLazyRowsRank()`), when it has at most 100 000 elements at all
 * its levels, which can all be read (`isCollectionWithoutElements()`);
 * `undefined` otherwise. An element that is itself a lazy
 * collection (the `Reverse` rows of `Map(L, Reverse)`) is converted too, at
 * any depth, so the result is a nested `List` that is a tensor value as the
 * same list literal is. This iterates over `x`: call it only once a tensor
 * kernel is chosen. */
export function lazyCollectionAsList(x: Expression): Expression | undefined {
  if (
    lazyCollectionRank(x) === undefined &&
    !isLazyCollectionOfUnknownElements(x) &&
    listOfLazyRowsRank(x) === undefined
  )
    return undefined;
  // A collection whose length is known to be over the limit is not read:
  // the caller would read it again for its own broadcast.
  if (x.count !== undefined && x.count > MAX_COLLECTION_AS_LIST)
    return undefined;
  let budget = MAX_COLLECTION_AS_LIST;
  const asList = (c: Expression): Expression | undefined => {
    if (isFunction(c, 'List')) {
      budget -= c.nops;
      if (budget < 0) return undefined;
      const ops: Expression[] = [];
      let changed = false;
      for (const op of c.ops) {
        const m = asList(op);
        if (m === undefined) return undefined;
        if (m !== op) changed = true;
        ops.push(m);
      }
      return changed ? c.engine.function('List', ops) : c;
    }
    // A point (a tuple) and text are cells: a point is atomic in arithmetic,
    // and two points have no product.
    if (isFunction(c, 'Tuple') || isString(c)) return c;
    // A cell: a number, or anything that is not a finite indexed
    // collection, is kept as it is.
    if (c.isIndexedCollection !== true) return c;
    if (isCollectionWithoutElements(c)) return undefined;
    if (c.isFiniteCollection !== true) return c;
    const elements: Expression[] = [];
    for (const e of c.each()) {
      budget -= 1;
      if (budget < 0) return undefined;
      const m = asList(e);
      if (m === undefined) return undefined;
      elements.push(m);
    }
    return c.engine.function('List', elements);
  };
  return asList(x);
}

/**
 * Whether the product of the factors `xs` is a product of tensors that the
 * `Multiply` handler computes (`mulTensors()` in `arithmetic-mul-div.ts`)
 * rather than the product of each entry: two or more factors are `List`
 * values (a `List` literal, or a symbol that holds one), one of them has
 * two axes or more, and they do not all have three axes or more.
 *
 * - With a matrix, the product is the matrix product.
 * - A tensor of rank 3 or more beside a vector or a matrix has no product:
 *   `mulTensors()` leaves it unevaluated, as for the same `List` literals.
 * - Tensors that all have rank 3 or more answer `false`: the broadcast
 *   pairs their elements, so two such tensors give the matrix product of
 *   each pair of matrices inside them, as `Power` gives the matrix power of
 *   each matrix inside such a tensor.
 *
 * The value that a symbol holds is read here, because the generic
 * element-wise broadcast and the broadcast of `mul()` see a symbol that holds
 * a list as a list, and multiplied two matrices entry by entry when they were
 * held by symbols typed `tensor<number>`, `list<list<number>>`, `list` or
 * `any`. A product of two vectors, or of a number and a matrix, answers
 * `false`: it stays the product of each entry.
 *
 * A list whose elements can be numbers or rows (`elementsMayBeRows()`) counts
 * as a matrix: `[x, y] * [5, 6]` is a matrix product when `x` and `y` are rows.
 *
 * O(rank) for each factor (`candidateShape()`), so a hot dispatch site may
 * call it. A factor whose rows are not written as lists (`[v, v]`) also costs
 * one type read for each row.
 */
export function isMatrixProductOfValues(
  xs: ReadonlyArray<Expression>
): boolean {
  let tensors = 0;
  let matrix = false;
  let belowRank3 = false;
  let vectorSources = 0;
  let unknownSources = 0;
  for (const x of xs) {
    const v = isSymbol(x) ? x.value : x;
    if (v === undefined) continue;
    const shape = candidateShape(v);
    if (shape === null) {
      // A `Range` or another finite collection of numbers is a vector. It is
      // classified by its type, without iterating over it: the iteration is
      // left to the matrix kernel (`numericCollectionAsList()`).
      if (isNumericVectorSource(v)) vectorSources += 1;
      // A lazy collection of vectors or matrices (`Scan(L, Add, 0)` with
      // `L: list<matrix<number>>`) is a tensor of the rank its type gives.
      // Read as a plain collection, the broadcast paired its elements with
      // the rows of a matrix beside it, where the same value as a list
      // literal is a tensor of rank 3 that `mulTensors()` leaves
      // unevaluated.
      const rank = lazyCollectionRank(v);
      if (rank !== undefined) {
        tensors += 1;
        matrix = true;
        if (rank < 3) belowRank3 = true;
      }
      // A lazy collection whose elements have no known type
      // (`Map(Reverse, L)`, typed `list<unknown>`) may be a tensor: beside
      // a matrix whose shape is known, `mulTensors()` reads its values.
      else if (isLazyCollectionOfUnknownElements(v)) unknownSources += 1;
      continue;
    }
    tensors += 1;
    // A list whose rows are lazy collections (`[reverse(r) for r in M]`) has
    // the rank of the same rows written as lists. So does a list whose rows
    // are lists by their type (`[v, v]` with `v: list<number>`).
    const rank =
      (shape.length === 1 ? listOfLazyRowsRank(v) : undefined) ??
      shape.length - 1 + (rankFromRowTypes(innermostFirstList(v)) ?? 1);
    if (rank >= 2 || elementsMayBeRows(v)) matrix = true;
    if (rank < 3) belowRank3 = true;
  }
  if (matrix && vectorSources > 0) {
    tensors += vectorSources;
    belowRank3 = true;
  }
  if (matrix) tensors += unknownSources;
  return matrix && belowRank3 && tensors >= 2;
}

/**
 * Full structural regularity walk: every row length at every axis; mixed
 * leaf/nested levels, ragged rows, and empty levels → `null`. Purely
 * structural (no cell types).
 */
export function structuralShape(x: Expression): number[] | null {
  if (!isFunction(x, 'List')) return null;
  return structuralShapeOfOps(x.ops);
}

function structuralShapeOfOps(ops: ReadonlyArray<Expression>): number[] | null {
  if (ops.length === 0) return null; // empty level — never claimed
  let nested = 0;
  for (const op of ops) if (isFunction(op, 'List')) nested++;
  if (nested === 0) return [ops.length];
  if (nested !== ops.length) return null; // mixed leaf/nested
  const first = structuralShapeOfOps((ops[0] as any).ops);
  if (first === null) return null;
  for (let i = 1; i < ops.length; i++) {
    const s = structuralShapeOfOps((ops[i] as any).ops);
    if (s === null || s.length !== first.length) return null;
    for (let j = 0; j < s.length; j++) if (s[j] !== first[j]) return null;
  }
  return [ops.length, ...first];
}

/**
 * The §D4.1 tensor guard, retained under its historical name for the
 * (already-migrated) consumers. A thin alias of `isTensor` (`type-guards.ts`):
 * a canonical `List` whose honest type carries a shape claim (dimensions).
 * NOT for hot dispatch paths (reads `.type` on first access) — those use
 * `candidateShape`.
 *
 * Deliberately a plain-boolean wrapper (not a re-exported type predicate):
 * its consumers rely on `x` staying `Expression` in the negative branch —
 * because `Expression` already declares `shape`/`rank`, the predicate form's
 * `Expression & TensorInterface` collapses the else branch to `never`.
 */
export function isTensorValue(x: Expression): boolean {
  if (!isTensor(x)) return false;
  if (hasCellsThatMayBeAbsent(x)) return false;
  // A value with a zero extent (`[[], []]`, typed `matrix<never^(2x0)>`) has
  // no cell, so the tensor kernels have nothing to pack and decline it. The
  // consumers then take the route of a general collection: `Flatten([[],
  // []])` is `[]`, and `Trace` and `Norm` refuse the operand with an
  // `incompatible-type` error, as for any list that is not a tensor.
  const shape = tensorShape(x);
  return shape === null || !shape.includes(0);
}

/** The qualified shape of a tensor value, or `null` (see `isTensorValue`). */
export function tensorShape(x: Expression): number[] | null {
  if (!isFunction(x, 'List')) return null;
  const t = x.type.type;
  // The shape is the dimension list of the value's type. A `List` value is
  // typed from its cells, so it never carries the `null` dimensions of a
  // tensor of unknown rank; a type with no dimension list has no shape to
  // pack.
  if (typeof t !== 'string' && t.kind === 'list' && t.dimensions) {
    if (hasCellsThatMayBeAbsent(x)) return null;
    return [...t.dimensions];
  }
  return null;
}

/**
 * Whether the cells of the list `x` may be absent: its type has dimensions
 * and its cell type has a `missing` arm (`[[2, Missing], [3, 4]]`, typed
 * `matrix<(integer | missing)^(2x2)>`). Such a value has a shape in its
 * type, but the packed kernels take number cells only, so it is not a
 * tensor value (`isTensorValue()`), and the operators read it as a list, as
 * they did before the literal was typed with its dimensions. `mulTensors()`
 * reads each absent cell as `NaN` first, and so computes the matrix product.
 */
function hasCellsThatMayBeAbsent(x: Expression): boolean {
  const t = x.type.type;
  if (typeof t === 'string' || t.kind !== 'list' || !t.dimensions) return false;
  const cells = t.elements;
  return (
    typeof cells !== 'string' &&
    cells.kind === 'union' &&
    isNumberThatMayBeAbsent(cells.types)
  );
}

/** True when the arms `types` of a union are `missing` (an absent cell) and
 * number types, with at least one of each: the cell type of a list literal
 * that keeps its dimensions although a cell may be absent
 * (`shapedListTypeD()` in `library/collections.ts`). */
export function isNumberThatMayBeAbsent(types: ReadonlyArray<Type>): boolean {
  return (
    types.includes('missing') &&
    types.some((t) => t !== 'missing') &&
    types.every((t) => t === 'missing' || isSubtype(t, 'number'))
  );
}

/**
 * The value `x` with each absent cell (`Missing`) read as `NaN`,
 * when its cells are numbers that may be absent (`[[2, Missing], [3, 4]]`, a
 * `matrix<(integer | missing)^(2x2)>`), and `x` itself otherwise. The
 * absence marker of a numeric cell is `NaN` (`docs/ERROR-MODEL.md`, the
 * codomain rule), and the packed kernels take number cells only. The result
 * is a tensor value: the product of two such matrices is the matrix product
 * with `NaN` where an absent cell takes part, and the determinant of such a
 * matrix is `NaN`. A positional operator (`Transpose`, `Flatten`) keeps the
 * absent cell instead, and does not call this.
 */
export function absentCellsAsNaN(ce: ComputeEngine, x: Expression): Expression {
  if (!hasCellsThatMayBeAbsent(x)) return x;
  const read = (v: Expression): Expression =>
    isFunction(v, 'List')
      ? ce.function('List', v.ops.map(read))
      : isSymbol(v, 'Missing')
        ? ce.NaN
        : v;
  return read(x);
}

/**
 * Operation-local packing: an `AbstractTensor` over the value's cells, for
 * one kernel call. `undefined` when the value is not a qualified tensor, or
 * its cells are not kernel-admissible. The result is NEVER cached on the node
 * (§D2.3b) — the List's ops remain the authoritative representation, so
 * packing is a per-operation decision, not a storage commitment.
 */
export function packTensor(
  ce: ComputeEngine,
  x: Expression,
  {
    numeric = false,
    boxedBooleans = false,
  }: {
    numeric?: boolean;
    boxedBooleans?: boolean;
  } = {}
): Tensor<TensorDataType> | undefined {
  if (!isFunction(x, 'List') || !isTensorValue(x)) return undefined;

  // Kernel admissibility gate (§D5 retirement, type-based): only number- or
  // boolean-celled lists may enter a packed kernel. `isTensor` guarantees a
  // homogeneous, union-free dimensioned cell type, so a single element-type
  // check pre-vets admission — no per-cell walk, and the old
  // `CONTAINER_OPERATORS` blocklist is gone. Anything else (tuple/color/
  // string/… cells) declines here without walking, and arithmetic falls back
  // to the generic elementwise broadcast path.
  const t = x.type.type;
  const elements =
    typeof t !== 'string' && t.kind === 'list' ? t.elements : undefined;
  if (elements === undefined) return undefined;
  if (!isSubtype(elements, 'number') && !isSubtype(elements, 'boolean'))
    return undefined;

  // A store-backed list (`ce.list()`) packs from its numbers without boxing
  // an element: a `float64` tensor over a copy of the store. Under EXACT
  // evaluation the policy below still applies, so the fast path is taken
  // only when a float pack is what the operand walk would give too: not for
  // an all-integer store (an `expression` pack, boxed arithmetic), and not
  // for a store holding an integer outside the safe range, which the cell
  // classifier (`getExpressionDatatype`, `tensor-fields.ts`) packs as
  // `expression` so its products stay exact. Those cases fall through and
  // box the elements as the operand walk does.
  //
  // The tensor is a float tensor when an element of the store is a float:
  // the integer values of the store are floats (`_numericStoreFloats`), or
  // a finite value is not an integer. An infinity is boxed as an exact value,
  // and a NaN does not make the tensor a float tensor (see
  // `expressionTensorInfo()`).
  const store = x._numericStore;
  if (
    store !== undefined &&
    (numeric ||
      (!isSubtype(elements, 'integer') &&
        !store.some((v) => Number.isInteger(v) && !Number.isSafeInteger(v))))
  )
    return makeTensor(ce, {
      shape: [store.length],
      rank: 1,
      data: store.slice(),
      dtype: 'float64',
      holdsFloat:
        x._numericStoreFloats ||
        store.some((v) => Number.isFinite(v) && !Number.isInteger(v)),
    });

  const info = expressionTensorInfo(x.ops);
  if (!info?.dtype) return undefined;
  // Exactness (design §D2.3 policy): integer-classified cells are EXACT
  // values, and the int-backed kernels do JS-number arithmetic whose
  // intermediates (determinant products, large sums) can exceed 2^53 even
  // when every cell is safe — `det [[2^53−1,0],[0,3]]` rounded off-by-one.
  // Under exact `evaluate()`, pack them as `expression` (exact boxed
  // arithmetic). Under `.N()` (`numeric: true`), a float result is the
  // contract — pack `float64` (fast, lossy-by-nature, and it floats the
  // result: `Inverse([[2,1],[1,3]]).N()` → `[[0.6,…]]`, not rationals).
  let dtype = info.dtype;
  if (dtype === 'uint8' || dtype === 'int32')
    dtype = numeric ? 'float64' : 'expression';
  // Structural consumers read cells back as expressions. The boolean
  // storage type has no field that boxes raw booleans.
  if (boxedBooleans && dtype === 'bool') dtype = 'expression';
  const td = expressionAsTensor(ce, x.ops, info.shape, dtype);
  if (!td) return undefined;
  // A matrix with a float entry is a float tensor: every cell, and every
  // result computed from it, is read back as a float (`TensorData.holdsFloat`).
  // So `\det([[1.5, 0], [0, 2]])` is the float `3`, not the exact `3`.
  return makeTensor(ce, { ...td, holdsFloat: info.holdsFloat } as any);
}

/**
 * Structural packing (§D2.2 consumers — the model's shape-regularity, which
 * "applies to any cell type"): an `expression`-dtype tensor over any
 * STRUCTURALLY regular list, with NO cell-type qualification. For
 * structure-only operations (`Transpose`, `ConjugateTranspose`, `Reshape`,
 * …) that permute or relabel cells without numeric kernels — e.g. the
 * conjugate transpose of `[[1, 2+3i], [f(4-5i), 6]]`, whose application
 * cell blocks the *type* shape claim but not the *structural* one. Kernel
 * consumers (`Determinant`, `Inverse`, …) must use `packTensor`, never this.
 */
export function packStructural(
  ce: ComputeEngine,
  x: Expression
): Tensor<TensorDataType> | undefined {
  // A qualified tensor packs normally (may yield a faster numeric dtype).
  const packed = packTensor(ce, x, { boxedBooleans: true });
  if (packed !== undefined) return packed;

  if (!isFunction(x, 'List')) return undefined;
  const shape = structuralShape(x);
  if (shape === null) return undefined;
  const td = expressionAsTensor(ce, x.ops, [...shape], 'expression');
  if (!td) return undefined;
  return makeTensor(ce, td as any);
}

// ---------------------------------------------------------------------------
// Packing implementation (moved from the deleted `boxed-tensor.ts` in Phase
// C). Shape/dtype classification and cell packing over a `List`'s ops. Cell
// admission is pre-vetted by the type gate in `packTensor`, so these do not
// re-check for container/string cells.
// ---------------------------------------------------------------------------

function expressionTensorInfo(rows: ReadonlyArray<Expression>):
  | {
      shape: number[];
      dtype: TensorDataType;
      /**
       * Is an entry a float: a number literal that is not exact, and is not
       * `NaN`? A `NaN` entry is not a float value. It reads back as `NaN`
       * from any cell, and the other cells keep their exactness:
       * `[1, NaN] / 2` is `[1/2, NaN]`.
       */
      holdsFloat: boolean;
    }
  | undefined {
  let dtype: TensorDataType | undefined = undefined;
  const shape: number[] = [];
  let valid = true;
  let holdsFloat = false;

  const visit = (t: ReadonlyArray<Expression>, axis = 0) => {
    if (!valid) return;
    const len = t.length;
    if (len === 0) return;

    // 1. shape check
    if (shape[axis] === undefined) {
      shape[axis] = len;
    } else if (shape[axis] !== len) {
      valid = false;
      return;
    }

    // 2. classify items
    let nestedCount = 0;
    for (const item of t) if (isFunction(item, 'List')) nestedCount++;
    const leafCount = len - nestedCount;

    // 3. mixed leaf + nested → invalid
    if (nestedCount > 0 && leafCount > 0) {
      valid = false;
      return;
    }

    // 4a. all nested → recurse
    if (nestedCount === len) {
      for (const item of t) {
        if (isFunction(item, 'List')) {
          visit(item.ops, axis + 1);
          if (!valid) return;
        }
      }
    }
    // 4b. all leaves → accumulate dtype.
    else {
      for (const item of t) {
        dtype = getSupertype(dtype, getExpressionDatatype(item));
        if (
          !holdsFloat &&
          isNumber(item) &&
          !item.isExact &&
          item.isNaN !== true
        )
          holdsFloat = true;
      }
    }
  };

  visit(rows);
  return valid ? { shape, dtype: dtype!, holdsFloat } : undefined;
}

function expressionAsTensor<T extends TensorDataType = 'expression'>(
  ce: ComputeEngine,
  rows: ReadonlyArray<Expression>,
  shape: number[],
  dtype: T
): TensorData<T> | undefined {
  let isValid = true;
  const data: DataTypeMap[T][] = [];
  const f = makeTensorField(ce, 'expression');
  const cast = f.cast.bind(f);
  const visit = (t: ReadonlyArray<Expression>, axis = 0) => {
    if (t.length === 0) return;

    if (shape[axis] === undefined) {
      shape[axis] = t.length;
    } else if (shape[axis] !== t.length) {
      isValid = false;
      return;
    }

    for (const item of t) {
      if (!isValid) return;
      if (isFunction(item, 'List')) visit(item.ops, axis + 1);
      else {
        const v = cast(item, dtype) as DataTypeMap[T] | undefined;
        if (v === undefined) {
          isValid = false;
          return;
        }
        data.push(v);
      }
    }
  };
  visit(rows);
  if (!isValid) return undefined;
  return { shape, rank: shape.length, data, dtype: dtype as T };
}
