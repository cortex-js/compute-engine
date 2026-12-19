import type { Expression } from '../global-types.js';
import { isFunction, isString } from './type-guards.js';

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
