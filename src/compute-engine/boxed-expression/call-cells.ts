import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isSubtype } from '../../common/type/subtype.js';
import type { Type } from '../../common/type/types.js';
import { resolveTypeAlias } from '../../common/type/utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { withCallableBinding } from './binders.js';
import {
  isCollectionWithoutElements,
  isMatrixProductOfValues,
  mayHoldListElements,
  mayBeRowOfNumbers,
  mayHoldList,
  mayHoldNumber,
  readsPossibleList,
  structuralShape,
} from './tensor-view.js';
import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
  isTensor,
} from './type-guards.js';

/**
 * Tensors with a cell that applies a function of unknown result type, such as
 * `[[a(t)^2, 0], [0, 1]]` with `a` not declared.
 *
 * The type of such a `List` has no dimensions, because the call may have the
 * value of a list once `a` is defined, so the value is not a tensor value
 * (`isTensorValue()`) and the packed kernels decline it. But a call that
 * stays unevaluated is one cell, as `Shape` reads it: the value is a matrix
 * of symbolic numbers. Here each such call is replaced by a temporary symbol
 * of type `number`, the operation is applied to the list of these symbols,
 * and the calls are put back in the result.
 */

/** The calls found so far, each with its temporary symbol. */
type CallSymbols = {
  names: string[];
  calls: Expression[];
  symbolFor: (call: Expression) => Expression;
};

/**
 * Whether an unevaluated call of type `t` can be read as a number: `t` is
 * `unknown` or `any`, or a union with a number arm whose other arms are
 * lists, are points, or are not known (`a(t)^2` is typed
 * `list<list<any> | number> | number`). A type with another arm, such as
 * `number | string`, is refused, and so is a list type.
 */
function mayBeNumberCell(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'never' || r === 'error') return false;
  if (r === 'unknown' || r === 'any' || isSubtype(r, 'number')) return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'broadcastable') return mayBeNumberCell(r.elements);
  if (r.kind !== 'union') return false;
  return (
    r.types.some((arm) => isSubtype(arm, 'number')) &&
    r.types.every(
      (arm) =>
        mayBeNumberCell(arm) ||
        isSubtype(arm, 'list') ||
        isSubtype(arm, 'tuple')
    )
  );
}

/** Whether the cell `x` of a list is a number, an absent cell (`Missing`), a
 * free symbol, or an unevaluated call that can be read as a number. */
function isNumberCell(x: Expression): boolean {
  if (isSymbol(x, 'Missing')) return true;
  if (isFunction(x) && x.isCollection !== true)
    return mayBeNumberCell(x.type.type);
  const t = x.type.type;
  return t === 'unknown' || (t !== 'never' && isSubtype(t, 'number'));
}

/** Whether each cell of the `List` literal `x`, at any depth, is a number
 * cell (`isNumberCell()`). */
function hasNumberCells(x: Expression): boolean {
  return isFunction(x, 'List') ? x.ops.every(hasNumberCells) : isNumberCell(x);
}

/** Whether a cell of the `List` literal `x`, at any depth, is a call that
 * is not typed as a number. */
function hasCallCell(x: Expression): boolean {
  if (isFunction(x, 'List')) return x.ops.some(hasCallCell);
  return isFunction(x) && !isSubtype(x.type.type, 'number');
}

/**
 * Whether `x` is a regular `List` literal whose type has no dimensions
 * because one of its cells is a call that may have the value of a list. The
 * other cells are numbers.
 */
export function hasCallCells(x: Expression): boolean {
  return (
    isFunction(x, 'List') &&
    !isTensor(x) &&
    structuralShape(x) !== null &&
    hasNumberCells(x) &&
    hasCallCell(x)
  );
}

/**
 * Whether the `List` literal `x` has a cell, at any depth, whose type tells
 * neither that it is a number nor that it is not one: a parameter of a
 * function literal with no declared type, or a symbol declared `any` or
 * `number | list<number>`. A parameter that may receive a list counts also when
 * a use in the body types it as a number (`readsPossibleList()`).
 *
 * With a number in place of `x`, `[[x, 1], [2, 3]]` is a matrix, and with a
 * list it is a list of lists that is not a matrix. Its product with a matrix
 * is the matrix product in the first case and the product of each entry in the
 * second, so neither can be computed before the cell has a value.
 *
 * This is `false` for a list that is not a matrix, whatever the value of such
 * a cell: rows of different lengths, a cell that is not a number (a string),
 * a number beside a row. But a row of such a list can itself become a matrix,
 * when each of its cells can be a list (`[[x, x], [2, 3, 4]]`): its product
 * with the matching element of the other factor is then the matrix product.
 */
export function hasCellsOfUnknownRank(x: Expression): boolean {
  if (!isFunction(x, 'List')) return false;
  // The numbers of a list with a store are not read: each would be boxed.
  if (x._numericStore !== undefined) return false;
  // The type of a tensor reads an undeclared symbol as a number, so only a
  // cell that reads a possible list is a cell of unknown rank in it.
  const isTensorType: boolean = isTensor(x);
  if (isTensorType && !hasCell(x, readsPossibleList)) return false;
  return (
    x.ops.some(hasCellOfUnknownRank) &&
    (mayBeRegular(x.ops) ||
      x.ops.some(
        (row) =>
          isFunction(row, 'List') &&
          row.ops.every(mayBeRow) &&
          row.ops.some(hasCellOfUnknownRank)
      ))
  );
}

/**
 * Whether the `List` literal `x` is a matrix or not according to the value of
 * a symbol that a cell reads (`readsPossibleList()`): `[[2x, 1], [2, 3]]` with
 * `x` a parameter with no declared type, or declared `any`.
 *
 * `2x` with `x: any` is also a call that is not typed as a number
 * (`hasCallCells()`), but it is not one cell: a product and a power test this
 * first, and wait for the value of `x`.
 */
export function rankWaitsForSymbol(x: Expression): boolean {
  return hasCell(x, readsPossibleList) && hasCellsOfUnknownRank(x);
}

/**
 * Whether the `List` literal `x` has a row, at any depth, that is a list by
 * its type and has no value yet: `[v, v]` with `v` declared `list<number>`, or
 * with the value of `v` hidden by `simplify()`. `Take(v, 2)` is such a row too:
 * its length is known, and its elements are not
 * (`isCollectionWithoutElements()`).
 *
 * Such a list is a matrix when its rows have one length. Its product with a
 * vector or a matrix is then the matrix product, and not the product of each
 * row, so it cannot be computed before the rows have values. This is `false`
 * for a list that is not a matrix, whatever the value of the rows: an element
 * that cannot be a row of numbers (`[v, 1]`), an endless row (`[1..oo, v]`), or
 * rows written with different lengths (`[[1, 2], [3], v]`). But a row of such a
 * list can itself become a matrix (`[[v, v], [1, 2, 3]]`).
 *
 * `x` is a value: a symbol that is still a row of it has no value.
 */
export function hasRowsWithoutValue(x: Expression): boolean {
  if (!isFunction(x, 'List')) return false;
  // The numbers of a list with a store are not read: each would be boxed.
  if (x._numericStore !== undefined) return false;
  if (!x.ops.every(mayBeRowOfNumbers)) return false;
  // `isFiniteCollection` is `false` for a row that is known to be endless, and
  // `undefined` for a row that has no value yet.
  if (x.ops.some((row) => !isSymbol(row) && row.isFiniteCollection === false))
    return false;
  const waits = x.ops.some(
    (row) =>
      !isFunction(row, 'List') &&
      !mayHoldNumber(row.type.type) &&
      (isSymbol(row) ||
        row.isFiniteCollection === undefined ||
        isCollectionWithoutElements(row))
  );
  return (waits && mayBeRegular(x.ops)) || x.ops.some(hasRowsWithoutValue);
}

/**
 * Whether the product of the factors `xs` is a product of tensors
 * (`isMatrixProductOfValues()`) that cannot be computed yet, because the
 * elements of a factor, or of a row of a factor, cannot be read: `M * Take(v, 2)`
 * or `M * Range(1, n)`, with `v` and `n` that have no value here. The broadcast
 * would pair the rows of `M` with the elements of `v`, also once `v` has a
 * value, so such a product stays as written.
 *
 * So does the product of a vector and `Take(u, 2)` with `u: list`: it is a matrix
 * product when the elements of `u` are rows. The elements of two collections
 * that are not lists are paired.
 */
export function isMatrixProductWithoutElements(
  xs: ReadonlyArray<Expression>
): boolean {
  // A product of numbers is the usual case, and has no such factor.
  let collections = 0;
  for (const x of xs) if (x.isIndexedCollection === true) collections += 1;
  if (collections < 2) return false;
  const values = xs.map((x) => (isSymbol(x) ? (x.value ?? x) : x));
  // The types are read first: `isCollectionWithoutElements()` can evaluate an
  // element.
  if (isMatrixProductOfValues(values))
    return values.some(
      (x) => isCollectionWithoutElements(x) || hasRowsWithoutValue(x)
    );
  return values.some(
    (x) =>
      !isFunction(x, 'List') &&
      x.isIndexedCollection === true &&
      mayHoldListElements(x) &&
      isCollectionWithoutElements(x)
  );
}

/** Whether the `List` literal `x` is a matrix or not according to the value of
 * a symbol, which is a cell (`rankWaitsForSymbol()`) or a row
 * (`hasRowsWithoutValue()`) of it. */
export function isListWaitingForRank(x: Expression): boolean {
  return rankWaitsForSymbol(x) || hasRowsWithoutValue(x);
}

/** Whether the cell or the row `x` is, or holds, a cell that satisfies
 * `test`. */
function hasCell(x: Expression, test: (cell: Expression) => boolean): boolean {
  if (!isFunction(x, 'List')) return test(x);
  // The numbers of a list with a store are not read: each would be boxed.
  return x._numericStore === undefined && x.ops.some((op) => hasCell(op, test));
}

/** Whether the cell or the row `x` is, or holds, a cell that can be a number
 * or a list. */
function hasCellOfUnknownRank(x: Expression): boolean {
  return hasCell(x, (cell) => {
    if (isNumber(cell)) return false;
    const t = cell.type.type;
    return (
      mayHoldNumber(t) && (!isSubtype(t, 'number') || readsPossibleList(cell))
    );
  });
}

/** Whether the elements `ops` of a list can be the numbers of a vector, or
 * rows of one shape: an element that is not a `List` literal must then be
 * able to be a list. */
function mayBeRegular(ops: ReadonlyArray<Expression>): boolean {
  const rows = ops.filter((op) => isFunction(op, 'List'));
  if (rows.length === 0)
    return (
      ops.every(
        (op) => isSymbol(op, 'Missing') || mayHoldNumber(op.type.type)
      ) || ops.every(mayBeRow)
    );
  // The rows have one shape when they have one length and their elements,
  // taken together, have one shape.
  return (
    rows.every((row) => row.nops === rows[0].nops) &&
    ops.every((op) => isFunction(op, 'List') || mayBeRow(op)) &&
    mayBeRegular(rows.flatMap((row) => row.ops))
  );
}

/** Whether the element `x` of a list, not a `List` literal, can be a list:
 * its type is a list, is not known, or is a union with a list arm, or it reads
 * a symbol whose value can be a list. */
export function mayBeRow(x: Expression): boolean {
  return mayHoldList(x.type.type) || readsPossibleList(x);
}

/**
 * The number cell `x` with each call that may have the value of a list
 * replaced by its symbol.
 *
 * An application of an element-wise library operator (`a(t)^2`,
 * `sin(a(t))`) is kept, and the calls in its operands are replaced, so that
 * `a(t)^2` and `a(t)` are read as `s^2` and `s`. Any other call (`a(t)`,
 * `floor(a(t))`, a sum) is replaced whole.
 */
function cellWithSymbols(x: Expression, symbols: CallSymbols): Expression {
  const t = x.type.type;
  if (!isFunction(x) || isSubtype(t, 'number')) return x;
  if (
    t !== 'unknown' &&
    t !== 'any' &&
    x.operatorDefinition?._mapsEveryOperand === true &&
    isLibraryOperator(x) &&
    x.ops.every(isNumberCell)
  ) {
    const ops = x.ops.map((op) => cellWithSymbols(op, symbols));
    const cell = withCallableBinding(x, () =>
      x.engine.function(x.operator, ops)
    );
    if (isSubtype(cell.type.type, 'number')) return cell;
  }
  return symbols.symbolFor(x);
}

/** The `List` literal `x` with `cellWithSymbols()` applied to each cell. */
function listWithSymbols(x: Expression, symbols: CallSymbols): Expression {
  if (!isFunction(x, 'List')) return cellWithSymbols(x, symbols);
  return x.engine.function(
    'List',
    x.ops.map((op) => listWithSymbols(op, symbols))
  );
}

/** The temporary symbols of an operation on `ops`, declared in the current
 * scope. */
function callSymbols(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): CallSymbols {
  // No name of the operands starts with the prefix, so the names need no
  // other test. A name that has a definition and that no operand holds is
  // hidden by the declaration in the temporary scope.
  const used = [...new Set(ops.flatMap((op) => op.symbols))];
  let prefix = 'CALLCELL';
  while (used.some((name) => name.startsWith(prefix))) prefix += 'X';

  const names: string[] = [];
  const calls: Expression[] = [];
  const byHash = new Map<number, number[]>();
  const symbolFor = (call: Expression): Expression => {
    const bucket = byHash.get(call.hash) ?? [];
    let i = bucket.find((k) => calls[k].isSame(call));
    if (i === undefined) {
      i = calls.push(call) - 1;
      names.push(`${prefix}${i}`);
      ce.declare(names[i], 'number');
      byHash.set(call.hash, [...bucket, i]);
    }
    return ce.symbol(names[i]);
  };
  return { names, calls, symbolFor };
}

/** `x`, the result of an operation on temporary symbols, with the calls put
 * back. An error quotes its operand as text, so the names are also replaced
 * in the strings of an error. */
function withCallsRestored(x: Expression, symbols: CallSymbols): Expression {
  const { names, calls } = symbols;
  const restored = x.subs(
    Object.fromEntries(names.map((name, i) => [name, calls[i]]))
  );
  if (restored.isValid) return restored;
  const ce = x.engine;
  const restoreText = (e: Expression): Expression => {
    if (isString(e)) {
      let text = e.string;
      // From the last name, because a name can be the start of a later one.
      // `toString()` writes a symbol of several letters between quotes.
      for (let i = names.length - 1; i >= 0; i--)
        for (const written of [`"${names[i]}"`, names[i]])
          text = text.replaceAll(written, () => calls[i].toString());
      return text === e.string ? e : ce.string(text);
    }
    if (!isFunction(e)) return e;
    const ops = e.ops.map(restoreText);
    return ops.every((op, i) => op === e.ops[i]) ? e : ce._fn(e.operator, ops);
  };
  return restoreText(restored);
}

/**
 * The result of `compute` applied to `ops`, where each operand that is a
 * list with calls as cells (`hasCallCells()`) is replaced by a list with a
 * symbol in place of each call, whose type has dimensions. Equal calls have
 * the same symbol. The calls are put back in the result.
 *
 * `null` when no operand is such a list, or when a list has no dimensions
 * even with symbols as cells: `compute` is then not called, and
 * the caller continues with `ops`. The result is `undefined` when `compute`
 * gives `undefined`.
 */
export function computeWithCallCells(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  compute: (ops: ReadonlyArray<Expression>) => Expression | undefined
): Expression | undefined | null {
  const replaced = ops.map(hasCallCells);
  if (!replaced.includes(true)) return null;

  ce.pushScope();
  try {
    const symbols = callSymbols(ce, ops);
    const tensors = ops.map((op, i) =>
      replaced[i] ? listWithSymbols(op, symbols) : op
    );
    // `compute` may call this function again: a list that is still not a
    // tensor would then be replaced without end.
    if (tensors.some((x, i) => replaced[i] && !isTensor(x))) return null;
    const result = compute(tensors);
    return result && withCallsRestored(result, symbols);
  } finally {
    ce.popScope();
  }
}

/** The shape of the list `x` when it has calls as cells (`hasCallCells()`),
 * and `undefined` for any other value. */
export function callCellsShape(x: Expression): number[] | undefined {
  return hasCallCells(x) ? (structuralShape(x) ?? undefined) : undefined;
}
