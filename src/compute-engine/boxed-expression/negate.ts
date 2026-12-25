import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { isNumber, isFunction, isContinuationOperand } from './type-guards.js';
import { sortAddTerms, sortProductOperands } from './order.js';
import {
  callsLibraryReplacement,
  isLibraryOperator,
  libraryFn,
} from '../library-shadowing.js';
import {
  couldBeNumericTuple,
  hasAccessibleComponents,
  isTupleWithListCoordinate,
} from '../collection-utils.js';
import { isSpread, isSpreadArithmetic } from './spread-argument.js';

/**
 * Negate a literal tuple (a point/vector in ℝⁿ, or a Desmos-style point-list
 * such as `([1,2], [3,4])` whose components are lists) component-wise.
 * Returns `undefined` when `expr` is not a tuple, or is a tuple whose
 * components are not directly accessible (a tuple-typed symbol), so the
 * caller keeps it symbolic.
 *
 * The gate is `couldBeNumericTuple` — every component type could be numeric,
 * numeric collections and nested tuples included, with transparent type
 * aliases unfolded — the same admission the `Divide` scaling arm and its
 * type handler use. The stricter `isNumericTuple` (every component a scalar
 * number) excluded a tuple of lists, so `(-1)·P` scaled such a point-list
 * component-wise while `-P` stayed an inert `Negate`, and the `Add` fold
 * could then not cancel `P - P`. The bare structural `isTuple` is too WIDE
 * here: this function calls the raw `.neg()` method on each component, and
 * on a provably non-numeric component (a string) that method answers `NaN`
 * with no diagnostic — a tuple that fails the could-be-numeric test must
 * stay symbolic instead.
 *
 * The recursion terminates: a component's own `.neg()` returns an inert
 * `Negate` when it cannot distribute (for example a `Range` with symbolic
 * bounds), instead of calling back into this function.
 *
 * A nested tuple component is negated through `negated`, a memo by node
 * identity for one top-level call, before falling back to its `.neg()`. A
 * boxed expression is a DAG — a tuple built from one sub-tuple referenced
 * twice holds the same object twice — and rebuilding each occurrence
 * separately produced one new node per PATH: `t = Tuple(t, t)` nested 26
 * times is 27 nodes, and negating it exhausted the heap building 2^26
 * tuples. With the memo the result shares its components as the input did.
 */
function negateTupleComponents(
  expr: Expression,
  negated: Map<Expression, Expression> = new Map()
): Expression | undefined {
  // The memo is read before the gates: an entry exists only for a node that
  // passed them, and the could-be-numeric gate walks the node's type, which
  // is not free for a component reached through many paths.
  const cached = negated.get(expr);
  if (cached !== undefined) return cached;
  // A tuple with a LIST coordinate (`Tuple(A, B)` with `A`, `B` lists) is
  // data, not a point, and arithmetic over it is an error at evaluation (see
  // `isTupleWithListCoordinate`). It is not distributed here, so the
  // `Negate` stays and its evaluate handler reports that error.
  if (
    !couldBeNumericTuple(expr) ||
    !hasAccessibleComponents(expr) ||
    !isFunction(expr) ||
    isTupleWithListCoordinate(expr)
  )
    return undefined;
  const result = expr.engine.tuple(
    ...expr.ops.map((op) => negateTupleComponents(op, negated) ?? op.neg())
  );
  negated.set(expr, result);
  return result;
}

export function canonicalNegate(expr: Expression): Expression {
  // Negate(Negate(x)) -> x. A call of a user function named `Negate` or
  // `Multiply` is a value, not a negation or a product
  // (`isLibraryOperator()`): it can be the operand of the qualified call
  // `std::Negate(…)`, made in the scope of the user function.
  let sign = -1;
  while (isFunction(expr, 'Negate') && isLibraryOperator(expr, 'Negate')) {
    expr = expr.op1;
    sign = -sign;
  }
  if (sign === 1) return expr;

  if (isNumber(expr)) return expr.neg();

  // A tuple (point/vector) negates component-wise.
  const negatedTuple = negateTupleComponents(expr);
  if (negatedTuple !== undefined) return negatedTuple;

  // Fold the sign into a product's numeric factor, as `-2x` already is, so
  // `-\frac{x}{2}` and `-\frac{1}{2}x` have one canonical form. A product
  // with a direct `ContinuationPlaceholder` operand (`2 · 4 · … · 2n`) is a
  // notational object, not an arithmetic one: folding the sign into its
  // first factor would misread the elided pattern, so it stays wrapped in
  // `Negate` (the ellipsis fold barrier, see `negateProduct`'s caller in
  // `arithmetic-mul-div.ts`).
  if (
    isFunction(expr, 'Multiply') &&
    isLibraryOperator(expr, 'Multiply') &&
    !expr.ops.some((op) => isContinuationOperand(op))
  )
    return negateProduct(expr.engine, expr.ops);

  return libraryFn(expr.engine, 'Negate', [expr]);
}

/**
 * Distribute `Negate` (multiply by -1) if expr is a number literal, an
 * addition or multiplication or another `Negate`.
 *
 * It is important to do all these to handle cases like
 * `-3x` -> ["Negate, ["Multiply", 3, "x"]] -> ["Multiply, -3, x]
 */
export function negate(expr: Expression): Expression {
  // Negate(Negate(x)) -> x. A call of a user function `Negate` or `Add` is
  // not a negation or a sum (`callsLibraryReplacement()`): it is negated
  // whole, and the negation and the sum built here are calls of the library
  // operators (`libraryFn()`).
  let sign = -1;
  while (
    isFunction(expr, 'Negate') &&
    !callsLibraryReplacement(expr, 'Negate')
  ) {
    expr = expr.op1;
    sign = -sign;
  }
  if (sign === 1) return expr;

  if (isNumber(expr)) return expr.neg();

  const ce = expr.engine;

  // A tuple (point/vector) negates component-wise.
  const negatedTuple = negateTupleComponents(expr);
  if (negatedTuple !== undefined) return negatedTuple;

  if (isFunction(expr)) {
    // Negate(Subtract(a, b)) -> Subtract(b, a)
    // A difference or a quotient with a spread argument is negated whole.
    if (expr.operator === 'Subtract' && !isSpreadArithmetic(expr))
      return expr.op2.sub(expr.op1);

    // Distribute over addition
    // Negate(Add(a, b)) -> Add(Negate(a), Negate(b))
    // A sum with a spread argument is negated whole: `-Add(...xs)` is not
    // `Add(-(...xs))`, because the spread stands for any number of terms.
    if (
      expr.operator === 'Add' &&
      !callsLibraryReplacement(expr, 'Add') &&
      !isSpreadArithmetic(expr)
    ) {
      const negated = expr.ops.map((x) => withSourceOffsetsOf(negate(x), x));
      // A sum with a continuation operand (`1 + 2 + … + n`) is notational:
      // the order of its terms is the order of the pattern, so the negated
      // terms are not sorted (CE-163: the sorted form was `−n − 2 − 1 − …`).
      if (expr.ops.some((x) => isContinuationOperand(x)))
        return libraryFn(ce, 'Add', negated);
      return libraryFn(ce, 'Add', sortAddTerms(negated));
    }

    // Distribute over multiplication
    // Negate(Multiply(a, b)) -> Multiply(Negate(a), b). A call of a user
    // function `Multiply` is not a product: it is negated whole.
    if (
      expr.operator === 'Multiply' &&
      !callsLibraryReplacement(expr, 'Multiply')
    )
      return negateProduct(ce, expr.ops);

    // Distribute over division
    // Negate(Divide(a, b)) -> Divide(Negate(a), b)
    if (expr.operator === 'Divide' && !isSpreadArithmetic(expr))
      return negate(expr.op1).div(expr.op2);
  }

  return libraryFn(ce, 'Negate', [expr]);
}

/**
 * `negated`, the negation of `x`, with the source range of `x` when
 * `negated` is a function expression that has none.
 *
 * Canonicalization negates the second operand of a subtraction, and the
 * terms of a sum that it negates, and the negation can make a new
 * expression: `3 - 2*ln(w)` is `Add(Multiply(-2, Ln(w)), 3)`. With the range,
 * the location of an error in an Epsil program maps the operand of the
 * canonical sum back to the written `2*ln(w)` (`src/epsil/error-location.ts`).
 * A number is not given a range, because it can be an interned value that
 * other expressions share.
 */
export function withSourceOffsetsOf(
  negated: Expression,
  x: Expression
): Expression {
  if (
    x.sourceOffsets !== undefined &&
    negated !== x &&
    isFunction(negated) &&
    negated.sourceOffsets === undefined
  )
    (negated as { sourceOffsets?: [number, number] }).sourceOffsets =
      x.sourceOffsets;
  return negated;
}

// Given a list of terms in a product, find the "best" one to negate in
// order to negate the entire product:
// 1/ constants over symbols and expressions
// 2/ negative constants over positive ones
// 3/ `Negate` expressions
export function negateProduct(
  ce: ComputeEngine,
  args: ReadonlyArray<Expression>
): Expression {
  if (args.length === 0) return ce.NegativeOne;
  if (args.length === 1) {
    // `Multiply(...xs)` is a product of any number of factors, not its operand.
    const factor: Expression = args[0];
    if (isSpread(factor))
      return libraryFn(ce, 'Negate', [libraryFn(ce, 'Multiply', args)]);
    return negate(factor);
  }

  let result: Expression[] = [];

  // Look for an argument that can be negated. We do multiple passes to
  // give priority as follow:
  // 1/ Negate
  // 2/ Literal integers
  // 3/ Literal numbers

  let done = false;
  // If there is `Negate` as one of the args, remove it. A call of a user
  // function `Negate` is a value, not a negation.
  for (const arg of args) {
    if (
      !done &&
      isFunction(arg, 'Negate') &&
      !callsLibraryReplacement(arg, 'Negate')
    ) {
      done = true;
      if (!arg.op1.isSame(1)) result.push(arg.op1);
    } else result.push(arg);
  }

  // else If there is a literal integer, negate it
  if (!done) {
    result = [];
    for (const arg of args) {
      // Skip anything that isn't an integer literal, so a non-integer number
      // is left for the next pass. (The condition was `!isNumber && !isInteger`,
      // which matched non-integer numbers here and left pass 3 dead.)
      if (done || !(isNumber(arg) && arg.isInteger)) result.push(arg);
      else {
        done = true;
        if (!arg.isSame(-1)) result.push(arg.neg());
      }
    }
  }
  if (done) return libraryFn(ce, 'Multiply', sortProductOperands(result));

  // else If there is a literal number, negate it
  if (!done) {
    result = [];
    for (const arg of args) {
      if (done || !isNumber(arg) || !arg.isNumber) result.push(arg);
      else {
        done = true;
        if (!arg.isSame(-1)) result.push(arg.neg());
      }
    }
  }

  if (done) return libraryFn(ce, 'Multiply', sortProductOperands(result));

  return libraryFn(ce, 'Negate', [
    libraryFn(ce, 'Multiply', sortProductOperands([...args])),
  ]);
}
