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
const EXACT_TUPLE_COMPANIONS = new WeakSet<Expression>();

export interface NumericTupleCoordinate {
  exact: Expression;
  value: Expression;
}

/** Keep the exact coordinates and nested tuples of the evaluated tuple.
 * Track slots through Sequence splices, which can move a source even when
 * the arity and coordinate values stay the same. */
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
  const record = (
    value: Expression,
    coordinate?: NumericTupleCoordinate
  ): boolean => {
    if (splicesSequences) {
      // Canonicalizing a noncanonical operand can change its slot count.
      if (!value.isCanonical) return false;
      if (value.operator === 'Sequence')
        return (value as Expression & CopyableTuple).ops.every((operand) =>
          record(operand)
        );
    }
    if (tuple.ops[position] === value) {
      const exact =
        coordinate?.value === value
          ? coordinate.exact
          : exactNumericTuple(value);
      if (exact !== undefined) {
        ops ??= [...tuple.ops];
        ops[position] = exact;
      }
    }
    position++;
    return true;
  };
  for (let i = 0; i < evaluated.length; i++)
    if (!record(evaluated[i], coordinates[i])) return;
  if (ops !== undefined && position === tuple.nops) {
    const exact = tuple._withSameBinding(ops);
    EXACT_TUPLE_COMPANIONS.add(exact);
    recordNumericTupleSource(result, exact);
  }
}

export function isExactTupleCompanion(tuple: Expression): boolean {
  return EXACT_TUPLE_COMPANIONS.has(tuple);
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
