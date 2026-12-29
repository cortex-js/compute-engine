/**
 * The values of the names in a formula that an operator receives
 * (`named-variable-evaluation.ts`, `function-form.ts`).
 */
import type { Expression, FunctionInterface } from '../global-types.js';
import { inOrdinaryCall } from './hidden-values.js';
import { lazyViewActivationOf } from './lazy-view-activation.js';
import { namesItsVariable, variableNamesOf } from './named-variable.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';

/** `e` with the operands that `change` gives, or `e` itself when they are the same. */
export function withOperands(
  e: Expression & FunctionInterface,
  change: (x: Expression) => Expression
): Expression {
  const ops = e.ops.map((x) => change(x));
  return ops.every((x, i) => x === e.ops[i])
    ? e
    : e.engine.function(e.operator, ops, { scope: e.localScope });
}

/** A lazy list with more elements is not written out. */
export const MAX_WRITTEN_ELEMENTS = 10_000;

export const isLongList = (x: Expression): boolean =>
  isFunction(x) &&
  x.operator !== 'List' &&
  x.operator !== 'Tuple' &&
  x.isIndexedCollection === true &&
  x.isFiniteCollection === true &&
  x.count! > MAX_WRITTEN_ELEMENTS;

/** `e`, a value, with the value of each name in it that has one, except `variables`. A
 * part that is not decided, such as a branch or a sum, keeps the names that it reads:
 * `if x < c { x } else { c }`. The name of a local can also be a name of the caller,
 * so each symbol is read by its own binding. A name that a branch assigns, and one that
 * holds a function, stay, and so does one that holds a long list, which is read one
 * element at a time. */
export function withHeldValues(
  e: Expression,
  variables: ReadonlyMap<string, Expression> = new Map()
): Expression {
  const ce = e.engine;
  const names = [...variables.values()].map((x) =>
    isSymbol(x) ? x.symbol : ''
  );
  const assigned = assignedNames(e);
  const values = new Map<string, Expression>();
  const heldBy = (x: Expression & { symbol: string }) => {
    if (x.isConstant) {
      // A constant that keeps its name until an approximation (`holdUntil`).
      const def = x.valueDefinition;
      const held = def?._hasValueProvider ? undefined : def?.storedValue;
      return held && names.some((n) => held.has(n))
        ? held.evaluate()
        : inOrdinaryCall(() => x.evaluate());
    }
    const variable = variables.get(x.symbol);
    // In the branch of a function that the formula calls, `x` is the one of the
    // program.
    if (variable)
      return x.valueDefinition === variable.valueDefinition
        ? undefined
        : inOrdinaryCall(() => x.value && x.evaluate());
    if (!x.value || assigned.has(x.symbol)) return undefined;
    if (x.type.matches('function')) return undefined;
    const value = x.evaluate();
    // A name whose value is another name that has one: `P = Q + x` and `Q = P`.
    const isCycle = isSymbol(value) && value.value !== undefined;
    return isCycle || isLongList(value) ? undefined : value;
  };
  // An operator in `e` reads its variable with no value.
  const mark = (x: Expression, own: ReadonlyArray<string>): Expression => {
    if (isSymbol(x)) {
      const value = own.includes(x.symbol) ? undefined : heldBy(x);
      if (value === undefined || isSymbol(value, x.symbol)) return x;
      const name = ce.temporaryName(x.symbol, e, ...values.keys());
      values.set(name, value);
      return ce.symbol(name);
    }
    if (isDictionary(x)) {
      // The value of a declaration: `let w = x*c`.
      const parts = x.keys.map((key) => x.get(key)!);
      const marked = parts.map((part) => mark(part, own));
      return marked.every((part, i) => part === parts[i])
        ? x
        : ce.function(
            'Dictionary',
            x.keys.map((key, i) =>
              ce._fn('KeyValuePair', [ce.string(key), marked[i]])
            )
          );
    }
    if (!isFunction(x) || lazyViewActivationOf(x) !== undefined) return x;
    const names = namesItsVariable(x)
      ? (variableNamesOf(x.operator, x.ops) ?? [])
      : [];
    return withOperands(x, (op) => mark(op, [...own, ...names]));
  };
  const marked = mark(e, []);
  return values.size === 0 ? e : marked.subs(Object.fromEntries(values));
}

/** The names that a statement in `e` assigns. */
function assignedNames(e: Expression, into = new Set<string>()): Set<string> {
  if (!isFunction(e)) return into;
  if (['Assign', 'AddTo', 'SubtractFrom'].includes(e.operator))
    for (const name of e.op1.symbols) into.add(name);
  for (const x of e.ops) assignedNames(x, into);
  return into;
}
