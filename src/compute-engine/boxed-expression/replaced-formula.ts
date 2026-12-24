import type { Expression } from '../global-types.js';
import { withHiddenValues } from './hidden-values.js';
import { isConstructedQuotation, isFormulaHead } from './quotation.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';
import { formulaSymbols, withValueShield } from './utils.js';

/**
 * The value `after`, made from the evaluated value `before` by the replacement
 * of a variable that leaves its scope (a loop index, a local) with its value,
 * evaluated again in each part that the replacement changed.
 *
 * The value of `D` or `Limit` keeps the coefficients of its formula as symbols:
 * the element of `[D(k*sin(r), r) for k in 0..1]` is `k * cos(r)`, and the
 * replacement alone gives `0cos(r)`. The names of the part have no value while
 * it is evaluated, because they are symbols of the formula: with `r = 3`, the
 * derivative `2r` stays `2r`.
 *
 * A list, a tuple or a dictionary is evaluated part by part. These parts are
 * not evaluated again:
 * - A function literal, a quotation and a lazy collection, which run later.
 * - A part with an effect, which would happen twice.
 * - A part that holds a calculus operator or a solver that gave no closed
 *   form: a second attempt can be as long as the first one.
 */
export function foldReplacedValue(
  before: Expression,
  after: Expression
): Expression {
  // A part can occur many times in a value: each pair is folded once.
  const memo = new Map<Expression, Map<Expression, Expression>>();
  const fold = (before: Expression, after: Expression): Expression => {
    if (after === before) return after;
    let results = memo.get(after);
    if (results === undefined) memo.set(after, (results = new Map()));
    let result = results.get(before);
    if (result === undefined) {
      result = foldPart(before, after, fold);
      results.set(before, result);
    }
    return result;
  };
  return fold(before, after);
}

function foldPart(
  before: Expression,
  after: Expression,
  fold: (before: Expression, after: Expression) => Expression
): Expression {
  const ce = after.engine;

  if (isDictionary(after)) {
    if (!isDictionary(before)) return after;
    const keys = after.keys;
    const values = keys.map((key) => after.get(key)!);
    const folded = values.map((value, i) => {
      const old = before.get(keys[i]);
      return old === undefined ? value : fold(old, value);
    });
    if (folded.every((value, i) => value === values[i])) return after;
    return ce.function(
      'Dictionary',
      keys.map((key, i) =>
        ce.function('KeyValuePair', [ce.string(key), folded[i]])
      )
    );
  }

  if (
    !isFunction(after) ||
    after.operator === 'Function' ||
    after.isLazyCollection ||
    isConstructedQuotation(after) ||
    after._isValueData()
  )
    return after;

  if (after.operator === 'List' || after.operator === 'Tuple') {
    if (!isFunction(before, after.operator) || before.nops !== after.nops)
      return after;
    const olds = before.ops;
    const folded = after.ops.map((op, i) => fold(olds[i], op));
    if (folded.every((op, i) => op === after.ops[i])) return after;
    return ce.function(after.operator, folded);
  }

  if (!after.isValid || !after.isPure) return after;
  const definitions = assignedDefinitions(after);
  if (definitions === undefined) return after;
  return withValueShield(
    ce,
    formulaSymbols(after),
    () => {
      if (definitions.length === 0) return after.evaluate();
      return withHiddenValues(
        definitions,
        () => ce._withValueShieldKey(() => after.evaluate()),
        'formula'
      );
    },
    'formula'
  );
}

/**
 * The definitions with an assigned value that the symbols of `expr` are bound
 * to, or `undefined` when `expr` holds a calculus operator or a solver.
 *
 * `withValueShield()` finds a definition by name, from the current scope. A
 * symbol of a formula that another function made can be bound to a global that
 * a parameter or a local of the current scope shadows.
 */
function assignedDefinitions(expr: Expression): object[] | undefined {
  const definitions = new Set<object>();
  const visited = new Set<Expression>();
  const pending = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isSymbol(e)) {
      const def = e.valueDefinition;
      // A library constant (`Pi`) keeps its value, and so does a function,
      // as in `withValueShield()`.
      if (
        def !== undefined &&
        !def._hasValueProvider &&
        !isLibraryDefinition(e, def) &&
        def.value !== undefined &&
        !def.value.type.matches('function')
      )
        definitions.add(def);
    } else if (isDictionary(e)) pending.push(...e.values);
    else if (isFunction(e) && e._numericStore === undefined) {
      if (isFormulaHead(e.operator)) return undefined;
      pending.push(...e.ops);
    }
  }
  return [...definitions];
}

function isLibraryDefinition(e: Expression, def: object): boolean {
  if (!isSymbol(e)) return false;
  const library = e.engine.contextStack[0]?.lexicalScope.bindings.get(e.symbol);
  return library !== undefined && 'value' in library && library.value === def;
}
