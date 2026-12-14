import type { Expression } from '../global-types.js';

/**
 * The record of the errors that the numeric check of arithmetic
 * (`checkNumericArgs()`, `validate.ts`) makes for an operand that reads the
 * value of a symbol.
 *
 * The type of such an operand is inferred from the value of the symbol, and
 * the error holds only until the symbol is assigned again: with
 * `n := "abc"`, `Sqrt(n)` is `Sqrt(Error(…, n))`, and after `n := 4` its
 * value is `2`. The evaluation boxes the expression again with the operand
 * in place of the error (`_recheckedTree()` in `boxed-function.ts`).
 *
 * Only the node that owns an error puts the operand back. A node owns an
 * error when it is constructed with the error as an operand, during the
 * canonicalization that made the error, and the error has no owner yet or
 * a rewrite of that canonicalization released it
 * (`releaseValueRefusals()`). A canonicalization is the outermost call of
 * `makeCanonicalFunction()` (`box.ts`) and the calls that it makes
 * (`enterValueRefusalScope()`).
 *
 * So an error that the program wrote, that an evaluation gave, or that was
 * taken out of a boxed expression or returned by one and given as an
 * operand of another expression, stays an error: with `err` the operand of
 * `Sqrt(n)`, or the value of `Subtract(n, 0)`, `Add(err, 1)` and
 * `Sqrt(err)` are errors after `n := 4`. A rewrite that this record does not
 * know gives an expression that stays an error, never a wrong value.
 *
 * The maps are weak and point from an error to its operand and from a node
 * to its errors, so that a node that is no longer used is not kept.
 */

/** Each recorded error, and the operand that the check refused. */
const REFUSED_OPERAND = new WeakMap<Expression, Expression>();

/** The recorded errors that have no owner, or that a rewrite released, and
 * the canonicalization (`serial`) in which the next node constructed with
 * the error as an operand owns it. */
const CLAIMABLE = new WeakMap<Expression, number>();

/** The recorded errors that each node owns. */
const OWNED = new WeakMap<Expression, Expression[]>();

/** The number of nested calls of `makeCanonicalFunction()`, and the number
 * of the outermost one. */
let depth = 0;
let serial = 0;

/** True once an error was recorded: until then, the construction of a node
 * and a flattening do not read the operands. The flag is never reset, as an
 * error can be recorded in any engine. */
let recorded = false;

/** Start a call of `makeCanonicalFunction()`. */
export function enterValueRefusalScope(): void {
  if (depth === 0) serial += 1;
  depth += 1;
}

/** End a call of `makeCanonicalFunction()`. */
export function exitValueRefusalScope(): void {
  depth -= 1;
}

/** Record that `error` was made by the numeric check in place of
 * `operand`, which reads the value of a symbol. Outside a canonicalization,
 * no node can own the error. */
export function recordValueRefusal(
  error: Expression,
  operand: Expression
): void {
  if (depth === 0) return;
  REFUSED_OPERAND.set(error, operand);
  CLAIMABLE.set(error, serial);
  recorded = true;
}

/** Record that `node`, which is being constructed with the operands `ops`,
 * owns each operand that is a recorded error claimable in the current
 * canonicalization. */
export function claimValueRefusals(
  node: Expression,
  ops: ReadonlyArray<Expression>
): void {
  if (!recorded || depth === 0) return;
  let owned: Expression[] | undefined;
  for (const op of ops) {
    if (op.operator !== 'Error' || CLAIMABLE.get(op) !== serial) continue;
    CLAIMABLE.delete(op);
    (owned ??= []).push(op);
  }
  if (owned !== undefined) OWNED.set(node, owned);
}

/** Make the errors that `node` owns claimable again in the current
 * canonicalization: a rewrite builds a new node from the operands of
 * `node`, which takes its place. The flattening of `n + (n + 1)` gives
 * `Add(Error(…, n), Error(…, n), 1)`, and the outer `Add` owns the error of
 * the inner one; the negation of `n + 1` in `1 - (n + 1)` gives
 * `Add(Negate(Error(…, n)), -1)`, and the `Negate` owns it. */
export function releaseValueRefusals(node: Expression): void {
  if (!recorded || depth === 0) return;
  const owned = OWNED.get(node);
  if (owned !== undefined) for (const x of owned) CLAIMABLE.set(x, serial);
}

/** The operand that the numeric check refused, when `x` is the error that
 * it made in its place and `parent` owns `x`. `undefined` otherwise. */
export function valueRefusalOperand(
  parent: Expression,
  x: Expression
): Expression | undefined {
  if (!recorded) return undefined;
  return OWNED.get(parent)?.includes(x) ? REFUSED_OPERAND.get(x) : undefined;
}
