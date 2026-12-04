import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { topLevelEvaluationEpoch } from './evaluation-epoch.js';

interface CopyableTuple {
  readonly nops: number;
  readonly ops: ReadonlyArray<Expression>;
  _withSameBinding(ops: ReadonlyArray<Expression>, copy?: boolean): Expression;
}

interface NumericTupleSource {
  readonly epoch: number;
  readonly exact: Expression;
}

const NUMERIC_TUPLE_SOURCES = new WeakMap<Expression, NumericTupleSource>();
const CACHED_TUPLE_SOURCES = new WeakMap<Expression, Expression>();

export interface NumericTupleCoordinate {
  exact: Expression;
  value: Expression;
}

/** Keep the source of each exact coordinate of the evaluated tuple. A
 * Sequence splice can move a source to another slot even when the arity and
 * the coordinate values are the same. The tuple itself stays numeric. */
export function recordNumericTupleSources(
  result: Expression,
  coordinates: ReadonlyArray<NumericTupleCoordinate | undefined>,
  evaluated: ReadonlyArray<Expression>,
  splicesSequences: boolean
): void {
  if (!isLibraryOperator(result, 'Tuple')) return;
  const tuple = result as Expression & CopyableTuple;
  let position = 0;
  let ops: Expression[] | undefined;
  for (let i = 0; i < evaluated.length; i++) {
    const slots = splicesSequences ? flattenedTupleSlots(evaluated[i]) : 1;
    if (slots === undefined) return;
    const coordinate = coordinates[i];
    if (coordinate !== undefined && tuple.ops[position] === coordinate.value) {
      ops ??= [...tuple.ops];
      ops[position] = coordinate.exact;
    }
    position += slots;
  }
  if (ops !== undefined && position === tuple.nops)
    recordNumericTupleSource(result, tuple._withSameBinding(ops));
}

/** Tuple's canonical handler recursively splices Sequence operands. Each
 * other operand occupies one slot. A noncanonical operand can change its
 * contribution when canonicalized, so leave it to the handler. */
function flattenedTupleSlots(value: Expression): number | undefined {
  if (!value.isCanonical) return undefined;
  if (value.operator !== 'Sequence') return 1;
  let slots = 0;
  for (const operand of (value as Expression & CopyableTuple).ops) {
    const count = flattenedTupleSlots(operand);
    if (count === undefined) return undefined;
    slots += count;
  }
  return slots;
}

function recordNumericTupleSource(result: Expression, exact: Expression): void {
  NUMERIC_TUPLE_SOURCES.set(result, {
    epoch: topLevelEvaluationEpoch(result.engine),
    exact,
  });
}

/** A numeric result retains its exact companion only in the same evaluation. */
export function exactNumericTuple(result: Expression): Expression | undefined {
  const source = NUMERIC_TUPLE_SOURCES.get(result);
  return source !== undefined &&
    source.epoch === topLevelEvaluationEpoch(result.engine)
    ? source.exact
    : undefined;
}

/** Keep a private copy when an evaluation memo needs to hold a point's exact
 * companion past the current evaluation. An exposed rounded value must not
 * gain an active companion when the entry is read. */
export function cacheNumericTuple(result: Expression): Expression {
  const exact = exactNumericTuple(result);
  if (exact === undefined) return result;
  const copy = copyTuple(result);
  CACHED_TUPLE_SOURCES.set(copy, exact);
  return copy;
}

export function readCachedNumericTuple(result: Expression): Expression {
  const exact = CACHED_TUPLE_SOURCES.get(result);
  if (exact === undefined) return result;
  const copy = copyTuple(result);
  recordNumericTupleSource(copy, exact);
  return copy;
}

/** Explicit rounding starts a new value even if its cells were already
 * approximated. Keep the original tuple's operator binding. */
export function withoutExactNumericTuple(result: Expression): Expression {
  return exactNumericTuple(result) === undefined ? result : copyTuple(result);
}

function copyTuple(result: Expression): Expression {
  const tuple = result as Expression & CopyableTuple;
  return tuple._withSameBinding(tuple.ops, true);
}
