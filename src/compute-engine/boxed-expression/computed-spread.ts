import type { Expression, FunctionInterface } from '../global-types.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { libraryFunction } from '../library-shadowing.js';
import { rewriteWithBinders, withCallableBinding } from './binders.js';
import { scopeForRebuild } from './binding-sites.js';
import { incompleteWalkCount } from './incomplete-walks.js';
import {
  holdsSpreadArgument,
  isSpread,
  isSpreadArithmetic,
} from './spread-argument.js';
import { repeatsWithoutEffect } from './transitive-purity.js';
import { isFunction } from './type-guards.js';
import { withValueShield } from './utils.js';

type Call = Expression & FunctionInterface;

/** The free names in `expr` that have a value, which is not a function: those
 * whose value holds one of the `variables`, directly or through the value of
 * another name, and the others. */
function namesWithValues(
  expr: Expression,
  variables: readonly string[]
): { reaching: string[]; others: string[] } {
  const reached = new Map<string, boolean>();
  const others = new Set<string>();
  const reaches = (x: Expression, atRoot: boolean): boolean => {
    let found = false;
    rewriteWithBinders(x, (s, shadowed) => {
      if (!shadowed?.has(s.symbol) && symbolReaches(s, atRoot)) found = true;
      return s;
    });
    return found;
  };
  const symbolReaches = (
    s: Expression & { symbol: string },
    atRoot: boolean
  ): boolean => {
    if (variables.includes(s.symbol)) return true;
    const def = s.valueDefinition;
    if (def === undefined || def._hasValueProvider || def.isConstant)
      return false;
    const known = reached.get(s.symbol);
    if (known === undefined) {
      reached.set(s.symbol, false);
      const value = s.value;
      if (value === undefined || isFunction(value, 'Function')) return false;
      if (reaches(value, false)) reached.set(s.symbol, true);
    }
    const result = reached.get(s.symbol) === true;
    if (atRoot && !result) others.add(s.symbol);
    return result;
  };
  reaches(expr, true);
  return {
    reaching: [...reached].filter(([, found]) => found).map(([name]) => name),
    others: [...others],
  };
}

/** The elements of the finite list or of the tuple that is the value of `arg`;
 * `undefined` for another value, and when an element is not known: `x` is an
 * element of `filter([x, 7], t => t > 4)` for some values of `x` only. Also
 * `undefined` when there are more than `limit` elements: the walk stops there,
 * because the count of a view can be unknown. The caller checks first that `arg`
 * has no effect, because a count can call a predicate. */
function elementsOf(
  arg: Expression,
  limit: number
): readonly Expression[] | undefined {
  // A count that is known without a walk avoids the evaluation of a long list.
  if (limit !== Infinity) {
    const count = arg.count;
    if (count !== undefined && count > limit) return undefined;
  }
  const walks = incompleteWalkCount();
  const value = arg.evaluate();
  if (!value.isValid) return undefined;
  let elements: readonly Expression[] | undefined;
  if (isFunction(value, 'List') || isFunction(value, 'Tuple'))
    elements = value.ops;
  else if (isWalkableFiniteCollection(value) && value.type.matches('list')) {
    const walked: Expression[] = [];
    for (const x of value.each()) {
      if (walked.length >= limit) return undefined;
      walked.push(x);
    }
    elements = walked;
  }
  if (elements !== undefined && elements.length > limit) return undefined;
  return incompleteWalkCount() === walks ? elements : undefined;
}

/**
 * The arguments that the spread of `written` gives to a call, or the elements
 * that it gives to a list, in a formula in the `variables`. `undefined` when
 * they are not known. `variables` also holds the names that a binder between the
 * operator and the call binds (the index of a sum), whose value outside the
 * binder is not theirs.
 *
 * The formula is read as written. The spread is computed with the variables,
 * and the names whose value holds one, as plain symbols: with `x = 5`,
 * `take([x, y], 2)` gives `x` and `y`. Another name is a coefficient, which
 * stays a symbol too, unless the list has other elements without its value: with
 * `n = 2` and `a = 3`, `take([x, a, y], n)` gives `x` and `a`.
 *
 * A spread that names a list that holds a variable, and that holds none itself,
 * is constant in the variables: with `xs = [x, 2]`, the arguments of
 * `f(x, ...xs)` are `x`, `xs[1]` and `xs[2]`.
 *
 * The result is `undefined` when there are more than `limit` elements.
 */
export function spreadArguments(
  written: Expression,
  variables: readonly string[],
  limit = Infinity
): readonly Expression[] | undefined {
  // `Add` and `Multiply` hold their operands as written, with no binding.
  const arg = written.canonical;
  const ce = arg.engine;
  if (!repeatsWithoutEffect([arg], new Set())) return undefined;
  const { reaching, others } = namesWithValues(arg, variables);
  if (reaching.length > 0 && !arg.has([...variables]))
    return elementsOf(arg, limit)?.map((_, i) =>
      libraryFunction(ce, 'At', [arg, ce.number(i + 1)])
    );
  const withHidden = <T>(names: readonly string[], f: () => T): T =>
    withValueShield(ce, variables, () =>
      withValueShield(ce, names, f, 'formula')
    );
  let hidden = reaching;
  let elements = withHidden(hidden, () => elementsOf(arg, limit));
  for (const name of others) {
    if (elements === undefined) break;
    const names = [...hidden, name];
    const symbolic = withHidden(names, () => elementsOf(arg, limit));
    if (symbolic?.length !== elements.length) continue;
    // Without the value, a condition can select other elements
    // (`filter([a, b], t => t > 2)`), also as many of them in another order.
    const known = elements;
    const sameValues = withHidden(hidden, () =>
      symbolic.every((x, i) => x.evaluate().isSame(known[i].evaluate()))
    );
    if (!sameValues) continue;
    hidden = names;
    elements = symbolic;
  }
  return elements;
}

/**
 * The call `call` on the operands `ops`, which have a spread argument, with the
 * elements of each spread written out: `f(...take([x, y], 2))` is `f(x, y)`.
 * `undefined` when the elements of one of them are not known.
 */
function withSpreadWrittenOut(
  call: Call,
  variables: readonly string[],
  ops: readonly Expression[]
): Expression | undefined {
  const args: Expression[] = [];
  for (const op of ops) {
    if (!isSpread(op)) {
      args.push(op);
      continue;
    }
    const elements = spreadArguments(op.op1, variables);
    if (elements === undefined) return undefined;
    for (const x of elements) args.push(x);
  }
  const ce = call.engine;
  return withCallableBinding(call, () =>
    ce.function(call.operator, args, {
      scope: scopeForRebuild(call.localScope, ce, call.operator, args),
    })
  );
}

/**
 * `formula`, the formula of a calculus operator or of a solver in the
 * `variables`, with each spread argument written out. The rules of these
 * operators read the arguments of a call by position, before the call is
 * evaluated. A call whose spread cannot be written out stays as it is.
 */
export function withSpreadsWrittenOut(
  formula: Expression,
  variables: Iterable<string>
): Expression {
  if (!formula.has('Spread')) return formula;
  const names = [...variables];
  return rewriteWithBinders(
    formula,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, ops, shadowed) =>
      isFunction(app) && holdsSpreadArgument(app)
        ? withSpreadWrittenOut(app, [...names, ...(shadowed ?? [])], ops)
        : undefined
  );
}

/** Whether `expr` binds a name, as a sum does, and has a spread below it. The
 * rules read the body of `expr` alone, where the name that `expr` binds would
 * have the value that it has outside. The formula of an operator is itself in a
 * `Function` or a `Block`, which the rules open. */
export function holdsSpreadInBinder(expr: Expression): boolean {
  return (
    isFunction(expr) &&
    expr.localScope !== undefined &&
    expr.operator !== 'Function' &&
    expr.operator !== 'Block' &&
    expr.has('Spread')
  );
}

/** Whether `formula`, whose spreads were written out where they could be
 * (`withSpreadsWrittenOut()`), still has a spread that the rules of integration
 * or of series cannot read: in a call that holds a variable, in a sum or a
 * product, or below a binder. */
export function holdsUnreadableSpread(
  formula: Expression,
  variables: Iterable<string>
): boolean {
  if (!formula.has('Spread')) return false;
  const names = [...variables];
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let x = pending.pop(); x; x = pending.pop()) {
    if (!isFunction(x) || seen.has(x) || x._numericStore !== undefined)
      continue;
    seen.add(x);
    if (
      holdsSpreadInBinder(x) ||
      isSpreadArithmetic(x) ||
      (holdsSpreadArgument(x) && x.has(names))
    )
      return true;
    pending.push(...x.ops);
  }
  return false;
}
