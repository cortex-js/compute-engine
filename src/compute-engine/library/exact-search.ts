/**
 * Under `.N()`, a search for a value in a collection (`Element`,
 * `NotElement`, `Contains`, `IndexOf`, `Count(xs, v)`) that reads its operands
 * exactly where the approximated ones do not decide it.
 *
 * A search jumps where the value is equal to an element, as `Equal` does:
 * `(25! − 1)/24!` is not in `{25, 3}`, but its float at 21 digits is `25`. The
 * membership in a range, an interval or a set of integers jumps in the same
 * way.
 */

import type { Expression } from '../global-types.js';
import {
  countBeforeListing,
  isTextAtom,
  MAX_SIZE_EAGER_COLLECTION,
} from '../collection-utils.js';
import {
  mayBeRounded,
  readsRecordedArgument,
} from '../boxed-expression/constraint-subject.js';
import {
  exactArgumentSourceOf,
  hasExactSourceEntries,
} from '../boxed-expression/exact-argument-source.js';
import { exactOperandUnderN } from '../boxed-expression/exact-operand.js';
import {
  isNearRoundingJumpValue,
  nearJumpTolerance,
} from '../boxed-expression/numerics.js';
import { isSameValue } from '../boxed-expression/same-value.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isNearNumber, isNearTiePair } from './relational-operator.js';

/** What `searchExactly()` keeps about a list or a literal set, since a program
 * can search one large collection many times. */
type ElementData = {
  /** Each element, at any depth, is an exact number or a string: the
   * approximation of the collection is the collection itself. */
  isExact: boolean;
  /** The machine values of the elements that are numbers, in order. */
  sorted?: Float64Array;
};

const elementData = new WeakMap<Expression, ElementData>();

function elementDataOf(collection: Expression): ElementData {
  let data = elementData.get(collection);
  if (data === undefined) {
    data = { isExact: holdsOnlyExactData(collection) };
    elementData.set(collection, data);
  }
  return data;
}

/** True for a `List`, or a `Set` that is not a set-builder: its operands are
 * its elements. */
export function isLiteralCollection(collection: Expression): boolean {
  if (isFunction(collection, 'List')) return true;
  return (
    isFunction(collection, 'Set') &&
    !(
      collection.nops === 2 &&
      (isFunction(collection.op2, 'Element') ||
        isFunction(collection.op2, 'Condition'))
    )
  );
}

function isRange(collection: Expression): boolean {
  return isFunction(collection, 'Range') || isFunction(collection, 'Linspace');
}

/** True for an exact number, a string, and a tuple, a list, a set or a range
 * of these. */
function holdsOnlyExactData(x: Expression): boolean {
  if (isNumber(x)) return x.isExact;
  if (isTextAtom(x)) return true;
  if (!isFunction(x)) return false;
  // The numbers of a list of machine numbers are not boxed: `ops` boxes them.
  if (x._numericStore !== undefined) return x._numericStoreFloats !== true;
  if (!isFunction(x, 'Tuple') && !isLiteralCollection(x) && !isRange(x))
    return false;
  return x.ops.every(holdsOnlyExactData);
}

/**
 * True when an exact number in `value`, the approximated value of the operand
 * `written`, can come from a rounding (`mayBeRounded()`): the value of
 * `[tanh(100), 2]` is `[1, 2]`. The walk of a long list can cost as much as its
 * evaluation, so a caller tests first that a jump is near.
 */
function mayHoldRounded(written: Expression, value: Expression): boolean {
  if (written === value) return false;
  if (isNumber(value)) return mayBeRounded(written, value);
  if (!isFunction(value)) return false;
  if (isSymbol(written)) {
    // A parameter holds the approximated value of the argument it records.
    const source = exactArgumentSourceOf(
      written.valueDefinition,
      written.engine.context.lexicalScope
    );
    if (source !== undefined) return mayHoldRounded(source, value);
    if (written.value === value) return false;
  }
  // The numbers of a list of machine numbers are literals.
  if (isFunction(written) && written._numericStore !== undefined) return false;
  if (
    isFunction(written) &&
    written.operator === value.operator &&
    written.nops === value.nops
  )
    return written.ops.some((x, i) => mayHoldRounded(x, value.ops[i]));
  return !written.type.matches('collection<integer>');
}

/** True when `x` is within `nearJumpTolerance()` of an element that is a
 * number. The elements are sorted once, so a search in a large collection
 * stays short. Only the real parts are compared. */
function isNearNumberIn(x: Expression, collection: Expression): boolean {
  if (!isFunction(collection)) return false;
  const v = x.re;
  // A finite value too large for a double
  if (!Number.isFinite(v)) return true;
  const data = elementDataOf(collection);
  if (data.sorted === undefined) {
    const values =
      collection._numericStore ??
      collection.ops.filter((e) => isNumber(e)).map((e) => e.re);
    data.sorted = Float64Array.from(
      values.filter((e) => Number.isFinite(e))
    ).sort();
  }
  const sorted = data.sorted;
  const distance = 2 * nearJumpTolerance(x.engine) * Math.max(1, Math.abs(v));
  // The first element that is not below `v − distance`
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v - distance) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo] <= v + distance;
}

/** True when `a` and `b` are two numbers near each other, or two tuples or
 * lists whose elements are near each other. */
function isNearValue(a: Expression, b: Expression): boolean {
  if (isNumber(a) && isNumber(b)) return isNearTiePair(a, b) || a.isSame(b);
  if (isFunction(a) && isFunction(b))
    return (
      a.operator === b.operator &&
      a.nops === b.nops &&
      a.ops.every((x, i) => isNearValue(x, b.ops[i]))
    );
  return a.isSame(b);
}

/** The elements of a list or a literal set, or of another collection that has
 * at most `MAX_SIZE_EAGER_COLLECTION` of them; `undefined` for a longer one, and
 * when only a walk gives the count (`Filter`). */
function elementsOf(
  collection: Expression
): ReadonlyArray<Expression> | undefined {
  if (isFunction(collection) && isLiteralCollection(collection))
    return collection.ops;
  if (
    (countBeforeListing(collection) ?? Infinity) > MAX_SIZE_EAGER_COLLECTION ||
    collection.isFiniteCollection !== true
  )
    return undefined;
  return [...collection.each()];
}

/** The element of the range `range` that is the nearest to the number `x`. */
function nearestInRange(x: Expression, range: Expression): Expression[] {
  if (!isFunction(range, 'Range') || range.nops < 2) return [];
  const [lo, hi, step] = range.ops.map((end) => end.re);
  const by = step ?? (hi < lo ? -1 : 1);
  const index = Math.round((x.re - lo) / by) + 1;
  const element = Number.isSafeInteger(index) ? range.at(index) : undefined;
  return element === undefined ? [] : [element];
}

/** The named sets that a finite number enters or leaves only at 0. */
const SIGN_SETS = new Set([
  'PositiveNumbers',
  'NegativeNumbers',
  'NonNegativeNumbers',
  'NonPositiveNumbers',
]);

/** True when a number written in `expr` is near `x`. */
function isNearWrittenNumber(x: Expression, expr: Expression): boolean {
  if (isNumber(expr)) return isNearTiePair(x, expr);
  return isFunction(expr) && expr.ops.some((e) => isNearWrittenNumber(x, e));
}

/**
 * True when the rounding of `value` or of `collection`, the approximated
 * operands of a search, can have changed its answer. `found` tells whether the
 * search found the value.
 *
 * An exact evaluation can cost much more than a numeric one: the exact value
 * of an iteration can double in digits at each step. So it is made only near a
 * jump:
 *
 * - in an interval, the value is near an endpoint;
 * - in a named set (`Integers`), the value is near an integer, or near 0 when
 *   the set is defined by a sign. All the real numbers are in `RealNumbers`;
 * - in a list or a literal set, the value was found, or it is near an element:
 *   with `t = 1/3`, the float of `3t` is `0.999…`, not `1`. In a range, the
 *   membership has a tolerance, but `IndexOf` and `Count` do not;
 * - in a set operation, one of the operands has a jump there;
 * - the jumps of another collection are not known (a `Filter` has a
 *   predicate): the value is near an integer, near a number written in it, or
 *   near one of its elements when it is short.
 *
 * The collection has no effect, since its membership can be tested again.
 *
 * `isRounded()` tells whether an exact number of the operands can come from a
 * rounding (`mayHoldRounded()`). It is called only near a jump.
 */
function mayChangeWhenExact(
  value: Expression,
  collection: Expression,
  found: boolean,
  isRounded: () => boolean
): boolean {
  if (isSymbol(value) || isTextAtom(value)) return false;
  if (isLiteralCollection(collection)) {
    const isExact =
      holdsOnlyExactData(value) && elementDataOf(collection).isExact;
    if (found) return !isExact || isRounded();
    // Two exact numbers that are near each other and differ: none was found,
    // and neither is a whole number that comes from a rounding.
    if (isExact) return false;
    if (isNumber(value))
      return value.isFinite === true && isNearNumberIn(value, collection);
    return (
      isFunction(value) &&
      isFunction(collection) &&
      collection.ops.some((e) => isNearValue(value, e))
    );
  }
  if (isRange(collection))
    return (
      (found || collection.contains(value) === true) &&
      (!(holdsOnlyExactData(value) && holdsOnlyExactData(collection)) ||
        isRounded())
    );
  if (!isNumber(value) || value.isFinite !== true) return found;

  const isNear = (x: Expression) =>
    isNearTiePair(value, x) || (isNearNumber(value, x) && isRounded());
  const isNearInteger =
    isNearRoundingJumpValue(value.engine, value.re, false) &&
    (!value.isExact || isRounded());
  if (isSymbol(collection)) {
    if (collection.symbol === 'RealNumbers') return false;
    if (collection.symbol === 'ComplexNumbers') return false;
    if (SIGN_SETS.has(collection.symbol)) return isNear(value.engine.Zero);
    return isNearInteger;
  }
  if (isFunction(collection, 'Interval'))
    return collection.ops.some((marked) => {
      const end =
        isFunction(marked, 'Open') || isFunction(marked, 'Closed')
          ? marked.op1
          : marked;
      // An endpoint can be a constant (`π`), which is not approximated.
      return isNear(isNumber(end) ? end : end.N());
    });
  if (
    isFunction(collection, 'SetMinus') ||
    isFunction(collection, 'Union') ||
    isFunction(collection, 'Intersection') ||
    isFunction(collection, 'SymmetricDifference') ||
    isFunction(collection, 'Complement')
  )
    return collection.ops.some((x) =>
      x.isCollection
        ? mayChangeWhenExact(value, x, x.contains(value) === true, isRounded)
        : isNear(x)
    );
  return (
    isNearInteger ||
    (found && collection.isFiniteCollection === true) ||
    isNearWrittenNumber(value, collection) ||
    elementsOf(collection)?.some((e) => isNearValue(value, e)) === true
  );
}

/**
 * True when an element of `collection` can be equal to `value` without being
 * the same expression: `sin²(1) + cos²(1)` and `1`, or an exact number and a
 * float. A search that compares structures does not find such an element.
 */
function mayEqualAnotherForm(
  value: Expression,
  collection: Expression
): boolean {
  if (isSymbol(collection) || value.unknowns.length > 0) return false;
  if (holdsOnlyExactData(value) && holdsOnlyExactData(collection)) return false;
  const approximation = value.N();
  const elements =
    elementsOf(collection) ?? nearestInRange(approximation, collection);
  return elements.some(
    (e) =>
      e.unknowns.length === 0 &&
      isNearValue(approximation, isNumber(e) ? e : e.N()) &&
      !isSameValue(value, e) &&
      value.isEqual(e) !== false
  );
}

/** `test`, called at most once. */
function memoized(test: () => boolean): () => boolean {
  let result: boolean | undefined;
  return () => (result ??= test());
}

/**
 * The operands to search, `value` and `collection` or their exact values
 * (`isExact`), and the `answer` of `search()` for them; `undefined` is an
 * undecided search.
 *
 * `value` and `collection` are the evaluated operands of the call `expression`,
 * at the positions `positions` of its `count` operands. They are read again
 * (`exactOperandUnderN()`) under `.N()`, and in a statement of a user function
 * that reads an approximated argument (`readsRecordedArgument()`).
 *
 * The answer for the approximated operands is kept in three cases:
 *
 * - an approximated operand cannot be evaluated again: an exact number and the
 *   float of the same number are two values;
 * - the exact search is undecided between constants (`sin²(1) + cos²(1) ∈ ℤ`):
 *   the approximation is then the only evidence. With an unknown
 *   (`1 + 10⁻³⁰ ∈ {1, q}`), the unknown leaves the search undecided;
 * - the value was found, and an element can be equal to it in another form
 *   (`mayEqualAnotherForm()`).
 */
export function searchExactly<T>(
  value: Expression,
  collection: Expression,
  call: {
    numericApproximation: boolean | undefined;
    expression: Expression | undefined;
    count: number;
    positions: readonly [value: number, collection: number];
  },
  search: (value: Expression, collection: Expression) => T | undefined,
  isFound: (answer: T) => boolean
): {
  value: Expression;
  collection: Expression;
  isExact: boolean;
  answer: T | undefined;
} {
  const answer = search(value, collection);
  const approximated = { value, collection, isExact: false, answer };
  const { expression, count, positions } = call;
  if (!isFunction(expression)) return approximated;
  if (
    call.numericApproximation !== true &&
    !(
      hasExactSourceEntries(value.engine.context.lexicalScope) &&
      positions.some((i) => readsRecordedArgument(expression.ops[i]))
    )
  )
    return approximated;

  // A second membership test would run an effect of the elements again.
  if (!isLiteralCollection(collection) && !isTransitivelyPure(collection))
    return approximated;
  const found = answer !== undefined && isFound(answer);
  const [writtenValue, writtenCollection] = positions.map(
    (i) => expression.ops[i]
  );
  const isRoundedValue = memoized(() => mayHoldRounded(writtenValue, value));
  const isRoundedCollection = memoized(() =>
    mayHoldRounded(writtenCollection, collection)
  );
  const isRounded = () => isRoundedValue() || isRoundedCollection();
  if (!mayChangeWhenExact(value, collection, found, isRounded))
    return approximated;

  // A rounded number that cannot be read again is used as it is.
  const holdsExactValue = holdsOnlyExactData(value);
  const exactValue =
    holdsExactValue && !isRoundedValue()
      ? value
      : (exactOperandUnderN(expression, count, positions[0]) ??
        (holdsExactValue ? value : undefined));
  if (exactValue === undefined) return approximated;
  const holdsExactElements =
    isLiteralCollection(collection) && elementDataOf(collection).isExact;
  const exactCollection =
    holdsExactElements && !isRoundedCollection()
      ? collection
      : (exactOperandUnderN(expression, count, positions[1]) ??
        (holdsExactElements ? collection : undefined));
  if (exactCollection === undefined) return approximated;

  const exactAnswer = search(exactValue, exactCollection);
  if (exactAnswer === undefined) {
    if (
      answer === undefined ||
      (exactValue.unknowns.length === 0 &&
        exactCollection.unknowns.length === 0)
    )
      return approximated;
  } else if (
    found &&
    exactAnswer !== answer &&
    mayEqualAnotherForm(exactValue, exactCollection)
  )
    return approximated;
  return {
    value: exactValue,
    collection: exactCollection,
    isExact: true,
    answer: exactAnswer,
  };
}
