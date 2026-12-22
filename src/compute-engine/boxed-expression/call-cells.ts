import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isSubtype } from '../../common/type/subtype.js';
import type { Type } from '../../common/type/types.js';
import { resolveTypeAlias } from '../../common/type/utils.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { withCallableBinding } from './binders.js';
import { structuralShape } from './tensor-view.js';
import { isFunction, isString, isSymbol, isTensor } from './type-guards.js';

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
