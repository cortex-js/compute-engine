import type { Expression } from '../global-types.js';
import { isFunction, isSymbol } from './type-guards.js';
import { withCallableBinding } from './binders.js';
import { isLibraryOperator, libraryFn } from '../library-shadowing.js';

/**
 * The domain of an `Element` clause when a substitution puts a list there.
 *
 * In a clause of a `Sum`, a written list of two integers is a range, and the
 * value of a variable is not. After a substitution of the value, the list
 * cannot be told from a written list, so the substitution puts it in the
 * clause as `Evaluate(list)`. This module is below `library/` and
 * `function-utils.ts`, so that both can use it.
 */

/** The operators that read a written list of two integers in an `Element`
 * clause as a range (`extractFiniteDomainWithReason`,
 * `library/logic-analysis.ts`). A `Comprehension` or a `Loop` reads every list
 * by its elements. */
const RANGE_CLAUSE_OPERATORS = new Set([
  'Sum',
  'Product',
  'ForAll',
  'Exists',
  'ExistsUnique',
  'NotForAll',
  'NotExists',
  'Set',
]);

/** True for a list that a clause of `RANGE_CLAUSE_OPERATORS` can read as a
 * range when it is written in the clause (`[1, 5]`). */
export function isPairList(value: Expression): boolean {
  return isFunction(value, 'List') && value.nops === 2;
}

/** The test of `readDomainsByElements` for a substitution of the values of
 * variables: the domain was a symbol, and it is now a list that a clause
 * would read as a range. */
export function isSubstitutedPairList(
  before: Expression,
  after: Expression
): boolean {
  return isSymbol(before) && after !== before && isPairList(after);
}

/**
 * The application `app` of one of `RANGE_CLAUSE_OPERATORS`, with the operands
 * `ops`, and with `Evaluate(domain)` in place of the domain of each `Element`
 * clause that `isValue` accepts. `isValue` gets the domain in `app` and the
 * domain in `ops`. `Evaluate` is a call, so its value is read by its elements
 * and not as a range. The result is `undefined` when no domain is replaced.
 *
 * The clause of a set-builder can be inside a `Condition` and an `And`.
 */
export function readDomainsByElements(
  app: Expression,
  ops: ReadonlyArray<Expression>,
  isValue: (before: Expression, after: Expression) => boolean
): Expression | undefined {
  // A user function named `Sum` or `Set` does not read a list as a range,
  // and its operands are left as they are.
  if (
    !isFunction(app) ||
    !RANGE_CLAUSE_OPERATORS.has(app.operator) ||
    !isLibraryOperator(app)
  )
    return undefined;
  const ce = app.engine;

  // A rebuilt node keeps the callable that its operator was bound to: in a
  // scope that shadows `Set`, a rebuild by name would bind the shadow.
  const rebuild = (node: Expression, xs: ReadonlyArray<Expression>) =>
    withCallableBinding(node, () =>
      node.isCanonical
        ? ce._fn(node.operator, xs)
        : ce.function(node.operator, xs, {
            form: node.isStructural ? 'structural' : 'raw',
          })
    );

  const clause = (before: Expression, after: Expression): Expression => {
    if (
      !isFunction(before) ||
      !isFunction(after, before.operator) ||
      !isLibraryOperator(after)
    )
      return after;
    if (before.operator === 'Element') {
      if (after.nops < 2 || !isValue(before.op2, after.op2)) return after;
      const [index, domain, ...rest] = after.ops;
      // The library `Evaluate`, also where the scope shadows the name. A
      // canonical call keeps its binding when a held clause that holds it is
      // canonicalized later.
      const read = domain.isCanonical
        ? libraryFn(ce, 'Evaluate', [domain])
        : ce.function('Evaluate', [domain], { form: 'raw' });
      return rebuild(after, [index, read, ...rest]);
    }
    if (before.operator !== 'Condition' && before.operator !== 'And')
      return after;
    if (before.nops !== after.nops) return after;
    const next = after.ops.map((op, i) => clause(before.ops[i], op));
    return next.every((op, i) => op === after.ops[i])
      ? after
      : rebuild(after, next);
  };

  const next = ops.map((op, i) => clause(app.ops[i], op));
  if (next.every((op, i) => op === ops[i])) return undefined;
  return withCallableBinding(app, () =>
    ce.function(app.operator, next, {
      form: app.isCanonical
        ? 'canonical'
        : app.isStructural
          ? 'structural'
          : 'raw',
      scope: app.localScope,
    })
  );
}
