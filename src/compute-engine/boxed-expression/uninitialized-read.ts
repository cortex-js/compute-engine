import type { BoxedValueDefinition, Expression } from '../global-types.js';
import { isDictionary, isFunction, isString } from './type-guards.js';

/** A variable that an assignment initializes with a lazy collection. */
type Target = { readonly def: BoxedValueDefinition; readonly name: string };

/** The mark of `noteInitializingCollection()`: each variable that the stored
 * collection initializes, in the order of the assignments. One object is
 * shared by the collection and its instances. */
type Initialization = { readonly targets: Target[] };

/** The mark of each collection of `noteInitializingCollection()`, and of
 * each instance that a read of it made (`shareInitialization()`). */
const INITIALIZES = new WeakMap<Expression, Initialization>();

/** The marks of the collections whose elements are being computed, the
 * innermost last. */
const reading: Initialization[] = [];

/**
 * Record that an assignment stores the lazy collection `view` as the first
 * value of the variable `def`, named `name`.
 *
 * The assignment replaces the reads of `def` that it sees in the functions
 * of `view` with a symbol that never has a value (`viewOverSavedValues()`).
 * It does not see a read in a function declared with `function`, which reads
 * the variable when an element is computed, as documented, nor one in a `let`
 * function that calls itself, in a collection held by a tuple, or in the head
 * of a call `v(x)`. Such a read gives `view` itself. A read of an element of
 * it or of its length is a value (`v[x - 1]` defines a recursive sequence),
 * but an element that holds `view` itself holds itself with no end, and its
 * display or its type error never finished (CE-3507). Such an element is the
 * error `read-before-initialization` (`ownElementError()`), as it is in a
 * collection that the assignment lists, and so is a call whose head reads
 * `view` while an element of it is computed (`readsOwnInitialization()`).
 */
export function noteInitializingCollection(
  view: Expression,
  def: BoxedValueDefinition,
  name: string
): void {
  // After `v = u`, the functions of the collection can read `u` or `v`: the
  // mark keeps both.
  const own = INITIALIZES.get(view);
  if (own === undefined) INITIALIZES.set(view, { targets: [{ def, name }] });
  else if (!own.targets.some((t) => t.def === def))
    own.targets.push({ def, name });
}

/** Whether the variable `target` of `mark` holds the collection of `mark`
 * now: the stored collection or an instance of it. A nested tuple pattern
 * binds an instance (`collectTuplePattern()` evaluates the nested tuple). */
function holdsCollection(mark: Initialization, target: Target): boolean {
  const value = target.def.storedValue;
  return value !== undefined && INITIALIZES.get(value) === mark;
}

/** The first variable of `mark` that holds its collection now, or
 * `undefined`. */
function holderOf(mark: Initialization): Target | undefined {
  return mark.targets.find((target) => holdsCollection(mark, target));
}

/** Give `to`, an instance of the collection `from` that a read of `from`
 * made, the mark of `from`. */
export function shareInitialization(from: Expression, to: Expression): void {
  const mark = INITIALIZES.get(from);
  if (mark !== undefined && from !== to && !INITIALIZES.has(to))
    INITIALIZES.set(to, mark);
}

/** Whether `expr` is a collection of `noteInitializingCollection()`. */
export function isInitializingCollection(expr: Expression): boolean {
  return INITIALIZES.has(expr);
}

/** Run `fn`, a read of the collection `expr`. When `expr` is a collection of
 * `noteInitializingCollection()`, `readsOwnInitialization()` sees it while
 * `fn` runs. `fn` must be synchronous. */
export function whileReadingCollection<T>(expr: Expression, fn: () => T): T {
  const mark = INITIALIZES.get(expr);
  if (mark === undefined) return fn();
  reading.push(mark);
  try {
    return fn();
  } finally {
    reading.pop();
  }
}

/** Whether a read of the variable `def` now is a read of the collection that
 * initializes it, while an element of that collection is computed. */
export function readsOwnInitialization(def: BoxedValueDefinition): boolean {
  return reading.some((mark) =>
    mark.targets.some((t) => t.def === def && holdsCollection(mark, t))
  );
}

/**
 * The error `read-before-initialization` when `element`, an element of the
 * collection `collection`, holds `collection` itself (an instance with the
 * same mark) while a variable that `collection` initializes still holds it;
 * otherwise `undefined`. The error names the first such variable, which is
 * not always the one that the element read. See
 * `noteInitializingCollection()`.
 */
export function ownElementError(
  collection: Expression,
  element: Expression | undefined
): Expression | undefined {
  if (element === undefined) return undefined;
  const mark = INITIALIZES.get(collection);
  const holder = mark === undefined ? undefined : holderOf(mark);
  if (holder === undefined) return undefined;
  const visited = new Set<Expression>();
  const holds = (e: Expression): boolean => {
    if (INITIALIZES.get(e) === mark) return true;
    if (visited.has(e)) return false;
    visited.add(e);
    if (isDictionary(e)) return e.values.some(holds);
    if (!isFunction(e) || e._numericStore !== undefined || e._isValueData())
      return false;
    return e.ops.some(holds);
  };
  return holds(element)
    ? element.engine.error(['read-before-initialization', holder.name])
    : undefined;
}

/** The first `read-before-initialization` error that the value `value` is or
 * holds: the value of a read of a variable that a `let` declares without a
 * value. */
export function uninitializedReadIn(value: Expression): Expression | undefined {
  if (value.isValid) return undefined;
  return value.getSubexpressions('Error').find((e) => {
    const code = isFunction(e) ? e.op1 : undefined;
    return (
      isFunction(code, 'ErrorCode') &&
      isString(code.op1) &&
      code.op1.string === 'read-before-initialization'
    );
  });
}

/** The values of the unknowns that a solver tests, by name. */
export type Candidate = Readonly<Record<string, Expression>>;

type ReadRecord = {
  admits: (candidate: Candidate) => boolean;
  error?: Expression;
};

/** One record for each running call of `recordUninitializedReads()`, the
 * innermost last. It is `undefined` while `admits` runs. */
const records: (ReadRecord | undefined)[] = [];

/**
 * Run the solver `fn`. `error` is the first `read-before-initialization` error
 * that the equation or a condition gave at a candidate that `admits` accepts
 * (`noteUninitializedRead()`). The solver rejects such a candidate, or keeps it
 * as not decided, so without this record the answer could state that there is
 * no root. `admits` is necessary because the solver tests a candidate before
 * it applies the domain, the conditions and the type of the unknown. `fn` must
 * be synchronous.
 */
export function recordUninitializedReads<T>(
  admits: (candidate: Candidate) => boolean,
  fn: () => T
): { result: T; error: Expression | undefined } {
  const record: ReadRecord = { admits };
  records.push(record);
  try {
    const result = fn();
    return { result, error: record.error };
  } finally {
    records.pop();
  }
}

/** Record the error of `value`, the value of an equation or a condition at
 * `candidate`, for the innermost `recordUninitializedReads()`. */
export function noteUninitializedRead(
  value: Expression,
  candidate: Candidate
): void {
  const record = records[records.length - 1];
  if (record === undefined || record.error !== undefined) return;
  const error = uninitializedReadIn(value);
  if (error === undefined) return;
  records.push(undefined);
  try {
    if (record.admits(candidate)) record.error = error;
  } finally {
    records.pop();
  }
}
