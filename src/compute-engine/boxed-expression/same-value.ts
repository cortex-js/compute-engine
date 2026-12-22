import type { Expression } from '../global-types.js';
import { pairsUnequalNumbers } from './number-values.js';
import {
  isDictionary,
  isFunction,
  isString,
  isUnorderedSet,
} from './type-guards.js';
import {
  sameTypeTextBindings,
  someTypeTextBindings,
} from './type-value-bindings.js';

/**
 * Whether `a` and `b` are one value for a collection that keeps distinct
 * elements (a `Set`, its membership, its equality): the trees are `isSame()`,
 * no double is at the place of a number with another value, and each type
 * value of `a` names the same type as the type value at its place in `b`.
 *
 * Above machine precision, `isSame()` matches `14/15` and the double nearest
 * to it, but the two numbers are not equal, so they are two elements
 * (`pairsUnequalNumbers()`). A comparison within the engine tolerance
 * (`.is()`) reads them as one value: it sets `withinTolerance`.
 *
 * Two type values of one text from two modules
 * (`TypeFrom("Point")`) are `isSame()`, and have one hash, but are two
 * values. Two type values whose bindings differ are compared as `==`
 * compares them (the `eq` handler of `TypeFrom`, `typeValuesEqual()`): a
 * name with no binding is read in the current scope, so the canonical form
 * of a set that holds such a value depends on the scope where it is made,
 * as the value of `==` does. An undecided `isEqual()` reads as two values
 * here; a membership test asks `isEqual()` itself. `isEqual()` reaches
 * that handler because `compare.ts` reads two such values with
 * {@link sameBoundTypeTexts}, never with this function. Two `isSameValue()`
 * expressions have one hash, so a lookup by hash stays correct.
 */
export function isSameValue(
  a: Expression,
  b: Expression,
  withinTolerance = false
): boolean {
  return (
    a.isSame(b) &&
    (withinTolerance || !pairsUnequalNumbers(a, b)) &&
    boundTypeTextsAgree(a, b, (x, y) => x.isEqual(y) === true, new Map())
  );
}

/**
 * Whether each type value (`TypeFrom`) of `a` carries the same bindings as
 * the type value at its place in `b` (`type-value-bindings.ts`), for two
 * trees that `isSame()` matched. A string that is not the text of a type
 * value is compared by its text only. True at once while no string has
 * bindings. A false answer does not mean that the two trees are two values:
 * a name bound in one value can be read as the same type in the scope of the
 * other ({@link isSameValue}).
 */
export function sameBoundTypeTexts(a: Expression, b: Expression): boolean {
  return boundTypeTextsAgree(a, b, () => false, new Map());
}

/**
 * The walk of {@link sameBoundTypeTexts} and {@link isSameValue}. `differ`
 * decides two type values of one text whose bindings are not the same.
 * `seen` keeps the answer for each pair of nodes, so a tree that shares
 * nodes is walked in a time linear in its distinct nodes.
 *
 * The elements of a `Set` are not ordered, and `isSame()` matches them in
 * any order (`isUnorderedSet()`): each element of `a` that holds a type
 * value is matched with one element of `b` that is `isSame()` and agrees,
 * looked for among the elements of its hash.
 */
function boundTypeTextsAgree(
  a: Expression,
  b: Expression,
  differ: (a: Expression, b: Expression) => boolean,
  seen: Map<Expression, Map<Expression, boolean>>
): boolean {
  if (!someTypeTextBindings() || a === b) return true;
  const known = seen.get(a)?.get(b);
  if (known !== undefined) return known;
  const result = pairAgrees(a, b, differ, seen);
  let answers = seen.get(a);
  if (answers === undefined) seen.set(a, (answers = new Map()));
  answers.set(b, result);
  return result;
}

function pairAgrees(
  a: Expression,
  b: Expression,
  differ: (a: Expression, b: Expression) => boolean,
  seen: Map<Expression, Map<Expression, boolean>>
): boolean {
  if (isDictionary(a) && isDictionary(b)) {
    for (const key of a.keys) {
      const va = a.get(key);
      const vb = b.get(key);
      if (
        va !== undefined &&
        vb !== undefined &&
        !boundTypeTextsAgree(va, vb, differ, seen)
      )
        return false;
    }
    return true;
  }
  if (!isFunction(a) || !isFunction(b) || a.nops !== b.nops) return true;
  if (a.operator === 'TypeFrom' && b.operator === 'TypeFrom' && a.nops === 1)
    return (
      !isString(a.op1) || sameTypeTextBindings(a.op1, b.op1) || differ(a, b)
    );
  if (!isUnorderedSet(a.operator, a.ops) || !isUnorderedSet(b.operator, b.ops))
    return a.ops.every((op, i) =>
      boundTypeTextsAgree(op, b.ops[i], differ, seen)
    );
  // An element with no type value agrees with any partner that `isSame()`
  // gave it, so only the elements that hold one are matched here. Such an
  // element is compared with `isSame()` alone, without the binders of the
  // enclosing trees: one that also reads a variable of an enclosing binder
  // (`Function(Set(x, t), x)`) may find no partner, and the two trees then
  // count as two values.
  const byHash = new Map<number, Expression[]>();
  for (const y of b.ops) {
    if (!holdsTypeValue(y)) continue;
    const bucket = byHash.get(y.hash);
    if (bucket === undefined) byHash.set(y.hash, [y]);
    else bucket.push(y);
  }
  for (const x of a.ops) {
    if (!holdsTypeValue(x)) continue;
    const bucket = byHash.get(x.hash);
    const i =
      bucket?.findIndex(
        (y) => x.isSame(y) && boundTypeTextsAgree(x, y, differ, seen)
      ) ?? -1;
    if (i < 0) return false;
    bucket!.splice(i, 1);
  }
  return true;
}

/** Whether `x` holds a type value (`TypeFrom`) at some depth. */
function holdsTypeValue(x: Expression): boolean {
  if (isDictionary(x)) {
    for (const key of x.keys) {
      const v = x.get(key);
      if (v !== undefined && holdsTypeValue(v)) return true;
    }
    return false;
  }
  if (!isFunction(x)) return false;
  return x.operator === 'TypeFrom' || x.ops.some(holdsTypeValue);
}
