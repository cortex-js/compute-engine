import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isFunction,
  isString,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  binderBindingOf,
  boundVariableNames,
  parameterActivation,
  readsActivationHalf,
  valueDefinitionInContext,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import { isEnclosingCoefficient } from '../boxed-expression/hidden-values.js';
import { isSubtype } from '../../common/type/subtype.js';
import { broadcastableParamSlots } from '../boxed-expression/boxed-function.js';
import { isTransitivelyPure } from '../boxed-expression/transitive-purity.js';
import {
  isBoundOutsideActivations,
  valueDefinitionOfOccurrence,
  withValueShield,
} from '../boxed-expression/utils.js';
import { isWalkableFiniteCollection } from '../collection-utils.js';
import { isLibraryOperator } from '../library-shadowing.js';

/**
 * A symbolic operator (`Integrate`, `Limit`, `Series`) computes its formula
 * with the values of the coefficients hidden. A list at a bound or at the
 * point gives a list of closed forms, one for each element, in which a
 * coefficient is still a symbol. When a coefficient is a parameter of the
 * running call that holds a list, element `i` of the result reads element
 * `i` of that list. With `F := (x, p) ↦ ∫₀ˣ p·t² dt`, `F([1, 2], [10, 100])`
 * is `[F(1, 10), F(2, 100)]`. Putting the whole list in each closed form
 * would give a matrix.
 */

/** A lazy collection with more elements is not written out as a list. */
const MAX_PAIRED_ELEMENTS = 10_000;

/** The elements of `value` when it is a list, or a finite indexed collection
 * such as `Range(1, 3)` or the lazy value of a broadcast over a long list. A
 * tuple is a point, not a list. A collection with a count but no computable
 * elements, such as `Linspace(a, 1, 3)`, is not read as an empty list. */
export function listElements(
  value: Expression | undefined
): ReadonlyArray<Expression> | undefined {
  if (value === undefined) return undefined;
  if (isFunction(value, 'List')) return value.ops;
  const count = lazyListCount(value);
  if (count === undefined || count > MAX_PAIRED_ELEMENTS) return undefined;
  return [...value.each()];
}

/** The number of elements of `value` when it is a finite indexed collection
 * other than a written list or a tuple, and its elements can be computed. */
function lazyListCount(value: Expression): number | bigint | undefined {
  return isFunction(value) &&
    value.operator !== 'List' &&
    value.operator !== 'Tuple' &&
    value.isIndexedCollection &&
    isWalkableFiniteCollection(value)
    ? value.count
    : undefined;
}

/** True when `value` is a finite list that `listElements()` does not read
 * because it has too many elements. */
export function isLongList(value: Expression): boolean {
  const count = lazyListCount(value);
  return count !== undefined && count > MAX_PAIRED_ELEMENTS;
}

/** `value`, written as a `List` when it is another collection that
 * `listElements()` reads, such as `Range(1, 3)`. */
export function asWrittenList(ce: ComputeEngine, value: Expression) {
  if (isFunction(value, 'List')) return value;
  const elements = listElements(value);
  return elements === undefined ? value : ce.function('List', elements);
}

/** The node `e` over the operands `ops`, bound to the definition of the
 * operator of `e` (`withCallableBinding()`), with the scope of `e`, in the
 * form of `e`. A rebuild through `ce.function()` alone would look the
 * operator up in the current scope, which can declare another function with
 * that name.
 */
export function rebuildWithBinding(
  ce: ComputeEngine,
  e: Expression,
  ops: ReadonlyArray<Expression>
): Expression {
  const form = e.isCanonical
    ? 'canonical'
    : e.isStructural
      ? 'structural'
      : 'raw';
  return withCallableBinding(e, () =>
    ce.function(e.operator, ops, { form, scope: e.localScope })
  );
}

/** The operators that hold their operands and whose value maps over a list
 * in every operand, or in the operands that the predicate accepts. */
const HELD_MAPPING_OPERATORS = new Map<
  string,
  (e: Expression & FunctionInterface, i: number) => boolean
>([
  ['If', () => true],
  ['Which', () => true],
  ['EvaluateAt', () => true],
  ['Block', (e) => e.ops.length === 1],
  ['Function', (_e, i) => i === 0],
  ['Limits', (_e, i) => i > 0],
  ['Integrate', () => true],
  ['Limit', () => true],
  ['Series', (_e, i) => i === 0 || i === 2],
  ['D', (_e, i) => i === 0],
  // With no index, `Sum(p)` reads the whole list `p`.
  ['Sum', (e) => e.ops.length > 1],
  ['Product', (e) => e.ops.length > 1],
]);

/** True when a list at operand `i` of `e` is mapped: the value of `e` is then
 * the list of its values at the elements. An operator such as `At` or `Max`
 * reads the whole list, and so does a function parameter that is not declared
 * `broadcastable<T>`. */
export function mapsOperand(
  e: Expression & FunctionInterface,
  i: number
): boolean {
  // The value of `(p·t, t)` for one element is one point.
  if (e.operator === 'Tuple') return true;
  const def = e.operatorDefinition;
  if (def === undefined) return false;
  const held = HELD_MAPPING_OPERATORS.get(e.operator);
  if (held !== undefined && isLibraryOperator(e)) return held(e, i);
  return (
    def._mapsEveryOperand ||
    broadcastableParamSlots(def)?.at(i).declared === true
  );
}

/** Whether `value` is the error for lists of different lengths. */
export function isDimensionError(value: Expression): boolean {
  return (
    isFunction(value, 'Error') &&
    isString(value.op1) &&
    value.op1.string === 'incompatible-dimensions'
  );
}

/** The number of entries of the value of `e`, and a function that gives one of
 * them, when a mapped operand of `e` is a written list: `1·Max(p)` and `2·Max(p)`
 * for `[1, 2]·Max(p)`. `undefined` when `e` has no such list, or has two of
 * different lengths. */
export function mappedEntryReader(
  ce: ComputeEngine,
  e: Expression
): { count: number; entryAt: (k: number) => Expression } | undefined {
  let count: number | undefined;
  let sameLength = true;
  const find = (x: Expression): void => {
    if (!isFunction(x)) return;
    if (x.operator === 'List') {
      count ??= x.nops;
      if (x.nops !== count) sameLength = false;
      return;
    }
    x.ops.forEach((op, i) => {
      if (mapsOperand(x, i)) find(op);
    });
  };
  find(e);
  if (count === undefined || !sameLength) return undefined;
  const entry = (x: Expression, k: number): Expression => {
    if (!isFunction(x)) return x;
    if (x.operator === 'List') return x.ops[k];
    const ops = x.ops.map((op, i) => (mapsOperand(x, i) ? entry(op, k) : op));
    return ops.every((op, i) => op === x.ops[i])
      ? x
      : rebuildWithBinding(ce, x, ops);
  };
  return { count, entryAt: (k) => entry(e, k) };
}

/** All the entries that `mappedEntryReader()` gives. */
function mappedEntries(
  ce: ComputeEngine,
  e: Expression
): Expression[] | undefined {
  const reader = mappedEntryReader(ce, e);
  return (
    reader && Array.from({ length: reader.count }, (_, k) => reader.entryAt(k))
  );
}

/** The names shadowed in the operands of `e`.
 *
 * The scope of the block that is the body of a function literal holds each
 * name that the body reads, also a name of an enclosing scope. A block of one
 * expression declares no name of its own: the names that the literal binds
 * are its parameters. */
function shadowedIn(
  e: Expression & FunctionInterface,
  shadowed: ReadonlySet<string>
): ReadonlySet<string> {
  if (e.operator === 'Block' && e.nops === 1) return shadowed;
  const names = boundVariableNames(e);
  return names.length === 0 ? shadowed : new Set([...shadowed, ...names]);
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The value of the parameter of the running call, or of the local variable
 * of its body, that `s` denotes. It is `undefined` for a coefficient of an
 * enclosing formula: in `∫₀ˣ ∫₀ᵗ p·t·u du dt`, the inner integral leaves `p`
 * as a symbol, and the outer one puts its value in the closed form. */
function parameterValue(
  ce: ComputeEngine,
  s: Expression & { symbol: string }
): Expression | undefined {
  // A name of the caller can have the spelling of a parameter or a local.
  if (isBoundOutsideActivations(s)) return undefined;
  let def = parameterActivation(ce, s);
  if (def === undefined && s.valueDefinition !== undefined) {
    const local = valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
    if (local !== undefined && readsActivationHalf(local)) def = local;
  }
  return def === undefined || isEnclosingCoefficient(def)
    ? undefined
    : def.value;
}

/** The elements of the list that the symbol `s` holds, when `s` is neither a
 * parameter nor a local variable. Such a symbol stays in a closed form, and
 * the evaluation of an element reads its value: the whole list. */
function globalListElements(
  ce: ComputeEngine,
  s: Expression & { symbol: string }
): ReadonlyArray<Expression> | undefined {
  const def = isBoundOutsideActivations(s)
    ? valueDefinitionOfOccurrence(s)
    : valueDefinitionInContext(ce, s.symbol, s.valueDefinition);
  return def === undefined || isEnclosingCoefficient(def)
    ? undefined
    : listElements(def.value);
}

/** True when `formula` reads a symbol that holds a list and that is neither
 * a parameter nor a local variable. */
export function readsGlobalList(
  ce: ComputeEngine,
  formula: Expression
): boolean {
  const visit = (e: Expression, shadowed: ReadonlySet<string>): boolean => {
    if (isSymbol(e))
      return !shadowed.has(e.symbol) && globalListElements(ce, e) !== undefined;
    if (!isFunction(e)) return false;
    const inner = shadowedIn(e, shadowed);
    return e.ops.some((op) => visit(op, inner));
  };
  return visit(formula, NO_NAMES);
}

/**
 * True when `formula` reads a parameter of the running call that holds a
 * list, and its result can be paired with the list of a bound or a point.
 *
 * It cannot when the list is an element of a list or a tuple that the formula
 * writes: the value of `[p, t]` is a list whose first element is the whole
 * list `p`.
 */
export function readsParameterList(
  ce: ComputeEngine,
  formula: Expression
): boolean {
  let reads = false;
  const seen = new Map<string, Set<Expression>>();
  /** False when a list that the formula writes holds a parameter list. */
  const visit = (
    e: Expression,
    shadowed: ReadonlySet<string>,
    written: boolean
  ): boolean => {
    if (isSymbol(e)) {
      if (
        shadowed.has(e.symbol) ||
        listElements(parameterValue(ce, e)) === undefined
      )
        return true;
      reads = true;
      return !written;
    }
    if (!isFunction(e)) return true;
    const key = `${written} ${[...shadowed].join(' ')}`;
    let visited = seen.get(key);
    if (visited === undefined) seen.set(key, (visited = new Set()));
    if (visited.has(e)) return true;
    visited.add(e);
    const inner = shadowedIn(e, shadowed);
    const writes = e.operator === 'List' || e.operator === 'Tuple';
    // An operator that reads a whole list gives a value of its own:
    // `Length([p, t])` writes no list in the result.
    return e.ops.every((op, i) =>
      visit(op, inner, writes || (written && mapsOperand(e, i)))
    );
  };
  return visit(formula, NO_NAMES, false) && reads;
}

/** The operators that do not read a list as a whole: those that hold a formula and
 * name its variable in another operand, and those that write their operands as
 * elements. */
const FORMULA_OPERATORS = new Set([
  'List',
  'Tuple',
  'Function',
  'Limits',
  'D',
  'Series',
  'Integrate',
  'Limit',
  'Block',
  'JacobianMatrix',
]);

/** True when a library operator of `formula` reads a whole list at a variable of
 * `names`: `Mean(t)`, `Norm(t)`, `t[1]`, `Max(t^2)`. The value of the formula at
 * the list is then not the list of its values at the elements. A function with no
 * definition, or of the program, is not known to read a whole list. */
export function readsListWhole(
  formula: Expression,
  names: ReadonlySet<string>
): boolean {
  if (!isFunction(formula)) return false;
  // `t |> mean` reads as `mean(t)`.
  if (isFunction(formula, 'Pipe') && isLibraryOperator(formula)) {
    let input = formula.op1;
    for (const stage of formula.ops.slice(1)) {
      if (!isSymbol(stage)) break;
      input = formula.engine.function(stage.symbol, [input]);
      if (readsListWhole(input, names)) return true;
    }
  }
  const isKnown =
    isLibraryOperator(formula) &&
    !FORMULA_OPERATORS.has(formula.operator) &&
    formula.operator !== 'Apply' &&
    formula.operator !== 'Pipe' &&
    formula.operator !== 'Derivative';
  return formula.ops.some(
    (op, i) =>
      (isKnown &&
        !mapsOperand(formula, i) &&
        // An index selects an element: `[4, 5, 6][t]`.
        !(formula.operator === 'At' && i > 0) &&
        op.symbols.some((name) => names.has(name))) ||
      readsListWhole(op, names)
  );
}

/** True when the value of `e` is a list or a tuple that `e` writes. The list in
 * `[1, 2][i]` is not such a list: `At` reads it whole. With `tuples` false, only
 * a list counts. */
export function writesList(e: Expression, tuples = true): boolean {
  if (!isFunction(e)) return false;
  if (e.operator === 'List') return true;
  if (e.operator === 'Tuple') return tuples;
  return e.ops.some((op, i) => mapsOperand(e, i) && writesList(op, tuples));
}

/** True when one of the `elements` of a list is a list itself: a row of a matrix. */
export function holdsRows(elements: ReadonlyArray<Expression>): boolean {
  return elements.some((x) => isFunction(x, 'List'));
}

/** The elements of `e`, a written list of values or another written collection
 * that has no free name, such as `Range(1, 3)`. */
function writtenElements(e: Expression): ReadonlyArray<Expression> | undefined {
  if (isFunction(e, 'List')) return e.ops;
  return isFunction(e) && e.isLazyCollection && e.freeVariables.length === 0
    ? listElements(e)
    : undefined;
}

/** A formula for one element of the lists that it maps over
 * (`splitLongLists()`). */
export type SplitFormula = {
  /** The formula with a name in the place of each list. */
  element: Expression;
  /** The lists, which have the same number of elements, with their names. */
  lists: ReadonlyArray<{ name: string; list: Expression }>;
};

/**
 * Split `formula` when it maps over a list that is too long to be written out
 * (`isLongList()`): `1/(x - (1..20000))^2` is `1/(x - k)^2` for each `k` of
 * `1..20000`. `points` are the values of the points or the bounds of the
 * operator: a list in them is paired with the lists of the formula. With
 * `splitAtPoints`, a formula that maps over no long list is split too when a
 * point is a list.
 *
 * The lists are those that the formula writes, those of the parameters of the
 * running call, and those that `constantList` gives for a symbol. The names
 * `variables` are bound by the operator of the formula.
 *
 * Return `undefined` when the formula maps over no long list, or when the
 * lists have different lengths. Return `null` when it maps over one but cannot
 * be split: a list depends on a bound variable, is an element of a list that
 * the formula writes, or is the value of a call of a user function.
 */
export function splitLongLists(
  ce: ComputeEngine,
  formula: Expression,
  points: ReadonlyArray<Expression>,
  variables: ReadonlySet<string>,
  constantList: (s: Expression & { symbol: string }) => Expression | undefined,
  splitAtPoints = false
): (SplitFormula & { points: ReadonlyArray<Expression> }) | null | undefined {
  const isList = (e: Expression | undefined): e is Expression =>
    e !== undefined &&
    (isFunction(e, 'List') || lazyListCount(e) !== undefined);
  const used = new Set([
    ...variables,
    ...[formula, ...points].flatMap((e) => e.symbols),
  ]);
  const lists: { name: string; list: Expression }[] = [];
  let holdsLongList = false;
  let cannotSplit = false;

  const nameOf = (list: Expression): Expression => {
    let entry = lists.find((x) => x.list === list || x.list.isSame(list));
    if (entry === undefined) {
      let name = 'k';
      for (let i = 1; used.has(name); i++) name = `k_${i}`;
      used.add(name);
      entry = { name, list };
      lists.push(entry);
      if (isLongList(list)) holdsLongList = true;
      // An element would give its free name to the variable of the operator.
      if (list.freeVariables.some((v) => variables.has(v))) cannotSplit = true;
    }
    return ce.symbol(entry.name, { canonical: false });
  };

  const listOf = (
    s: Expression & { symbol: string },
    shadowed: ReadonlySet<string>
  ): Expression | undefined => {
    if (shadowed.has(s.symbol)) return undefined;
    const value = parameterValue(ce, s) ?? constantList(s);
    return isList(value) ? value : undefined;
  };
  const isListType = (e: Expression): boolean =>
    e.isIndexedCollection || isSubtype(e.type.type, 'indexed_collection');
  const readsLongList = (
    e: Expression,
    shadowed: ReadonlySet<string>
  ): boolean => {
    if (isSymbol(e)) {
      const list = listOf(e, shadowed);
      return list !== undefined && isLongList(list);
    }
    return (
      isFunction(e) &&
      (isLongList(e) || e.ops.some((op) => readsLongList(op, shadowed)))
    );
  };

  // An `If` or a `Which` without the arms that a known condition excludes: a
  // list in such an arm is not a list of the formula. `isUndecided` tells that
  // a condition is one boolean that is not known and that reads no variable:
  // the value is then one arm for the whole operator.
  const reachableArms = (
    e: Expression & FunctionInterface,
    shadowed: ReadonlySet<string>
  ): { e: Expression; isUndecided: boolean } => {
    const isIf = e.operator === 'If';
    if ((!isIf && e.operator !== 'Which') || !isLibraryOperator(e))
      return { e, isUndecided: false };
    let isUndecided = false;
    const ops: Expression[] = [];
    for (let i = 0; i + 1 < e.nops; i += 2) {
      const condition = e.ops[i];
      const arm = e.ops[i + 1];
      const value =
        !condition.freeVariables.some((v) => shadowed.has(v)) &&
        isTransitivelyPure(condition)
          ? condition.evaluate()
          : undefined;
      if (isSymbol(value, 'False')) {
        if (isIf && e.nops > 2) return { e: e.ops[2], isUndecided };
        continue;
      }
      if (isSymbol(value, 'True') && ops.length === 0)
        return { e: arm, isUndecided };
      ops.push(condition, arm);
      if (isSymbol(value, 'True')) break;
      if (value !== undefined && !isList(value)) isUndecided = true;
    }
    if (ops.length === 0 && e.nops > 1)
      return { e: ce.symbol('Missing'), isUndecided };
    return isIf || ops.length === e.nops
      ? { e, isUndecided }
      : { e: rebuildWithBinding(ce, e, ops), isUndecided };
  };

  const memo = new Map<string, Map<Expression, Expression>>();
  const visit = (e: Expression, shadowed: ReadonlySet<string>): Expression => {
    if (isSymbol(e)) {
      const list = listOf(e, shadowed);
      return list === undefined ? e : nameOf(list);
    }
    if (!isFunction(e)) return e;
    const key = [...shadowed].join(' ');
    let known = memo.get(key);
    if (known === undefined) memo.set(key, (known = new Map()));
    let result = known.get(e);
    if (result === undefined) {
      result = visitFunction(e, shadowed);
      known.set(e, result);
    }
    return result;
  };
  const visitFunction = (
    e: Expression & FunctionInterface,
    shadowed: ReadonlySet<string>
  ): Expression => {
    const reachable = reachableArms(e, shadowed);
    if (reachable.e !== e) return visit(reachable.e, shadowed);
    const inner = shadowedIn(e, shadowed);
    // An integral that reads no variable of the operator is a list of its own.
    if (
      e.operator === 'Integrate' &&
      isLibraryOperator(e) &&
      !e.freeVariables.some((v) => shadowed.has(v)) &&
      isTransitivelyPure(e) &&
      e.ops.some((op) => readsLongList(op, inner))
    ) {
      const value = e.evaluate();
      if (isList(value)) return nameOf(value);
    }
    const written = e.operator === 'List' || e.operator === 'Tuple';
    const ops = e.ops.map((op, i) =>
      written || mapsOperand(e, i) ? visit(op, inner) : op
    );
    if (ops.some((op, i) => op !== e.ops[i])) {
      if (written || reachable.isUndecided) cannotSplit = true;
      // A scope of `e` would bind the names of the lists: the node gets a new
      // scope when the caller makes the formula canonical.
      return e.localScope === undefined && ops.every((op) => op.isCanonical)
        ? rebuildWithBinding(ce, e, ops)
        : ce._fn(e.operator, ops, { canonical: false });
    }
    if (!isLibraryOperator(e) && e.nops > 0) {
      // The body of a called function can map over a list that it receives
      // whole, and use it in another way too (`k/Length(k)`).
      if (
        (isListType(e) || e.ops.some((op) => readsLongList(op, inner))) &&
        isTransitivelyPure(e) &&
        isLongList(pointValue(ce, e, shadowed))
      )
        holdsLongList = cannotSplit = true;
      return e;
    }
    if (e.operator === 'Tuple' || !isListType(e)) return e;
    // `e` is a list of its own, such as `Range(1, n)` or `Reverse(c)`.
    if (
      !e.freeVariables.some((v) => shadowed.has(v)) &&
      isTransitivelyPure(e)
    ) {
      const value = e.evaluate();
      if (isList(value)) return nameOf(value);
    }
    cannotSplit = true;
    return e;
  };

  const element = visit(formula, variables);
  if (!holdsLongList && !(splitAtPoints && points.some(isList)))
    return undefined;
  if (cannotSplit) return null;
  const pointElements = points.map((p) => (isList(p) ? nameOf(p) : p));
  // The list of a point can hold a variable: `y·(1..20000)`.
  if (cannotSplit) return null;
  const count = lists[0].list.count;
  if (lists.some(({ list }) => list.count !== count)) return undefined;
  return { element, lists, points: pointElements };
}

/** The value of `point`, a point or a bound of an operator, with the values of
 * the names `shadowed` hidden. */
function pointValue(
  ce: ComputeEngine,
  point: Expression,
  shadowed: ReadonlySet<string>
): Expression {
  return withValueShield(ce, shadowed, () => point.evaluate());
}

/** The operands of the library operator `e` that hold a point or a bound: the
 * value of `e` is a list when one of them is a list. */
function pointsOf(e: Expression & FunctionInterface): readonly Expression[] {
  if (!['Limit', 'Series', 'Integrate'].includes(e.operator)) return [];
  if (!isLibraryOperator(e)) return [];
  if (e.operator === 'Limit') return e.ops.slice(1, 2);
  if (e.operator === 'Series') return e.ops.slice(2, 3);
  return e.ops
    .slice(1)
    .flatMap((l) => (isFunction(l, 'Limits') ? l.ops.slice(1) : []));
}

/**
 * The length of the list at the point or the bound of an operator nested in the
 * formula of `call`, when `call` reads a list elsewhere too. The value of `call`
 * is then computed for each element of the lists (`withParameterLists()` with
 * `each`), as `D(lim_{t→x} p·t·j, j)` with `p` and `x` at `[1, 2]` and `[3, 4]`.
 * The formula of `call` keeps the names of its coefficients. The nested limit is
 * a list, `[3p·j, 4p·j]`, and the whole list `p` would replace each `p` in it.
 *
 * An operator whose list is read whole, as in `Length(lim_{t→x} t)`, is not such
 * an operator.
 *
 * `undefined` when there is no such operator, and when a list or such an
 * operator is an element of a list or a tuple that the formula writes: the value
 * of `[p, lim_{t→x} t]` is a list of two lists. It is also `undefined` when a
 * written list holds a variable of a nested operator: `[t, 2t]` is the value of
 * the formula at one point, not a list of coefficients, and the limit of it at a
 * list of points is a matrix.
 *
 * `listVariables` are the variables of `call` that hold a list in the running
 * call: the formula reads that list too. With `t` and `b` at `[1, 2]` and `[3, 4]`,
 * `D(∫₀ᵇ t²·s ds, t)` is `[9, 32]`.
 * `nestedPoints` records the points supplied by variables of nested
 * operators and gives the length of the first new list, if any.
 */
export function nestedListLength(
  ce: ComputeEngine,
  call: Expression & FunctionInterface,
  listVariables: ReadonlySet<string>,
  nestedPoints: (node: Expression) => number | undefined
): number | undefined {
  let count: number | undefined;
  let reads = false;
  const own = shadowedIn(call, NO_NAMES);
  const seen = new Map<string, Set<Expression>>();
  const visit = (
    e: Expression,
    shadowed: ReadonlySet<string>,
    written: boolean,
    atPoint: boolean,
    maps: boolean
  ): boolean => {
    if (isSymbol(e)) {
      if (shadowed.has(e.symbol)) {
        if (!atPoint && listVariables.has(e.symbol)) reads = true;
        return true;
      }
      const value = parameterValue(ce, e);
      const elements =
        value === undefined ? globalListElements(ce, e) : listElements(value);
      if (elements === undefined) return true;
      if (!atPoint) reads = true;
      return !written;
    }
    if (!isFunction(e)) return true;
    const key = `${written} ${atPoint} ${maps} ${[...shadowed].join(' ')}`;
    let visited = seen.get(key);
    if (visited === undefined) seen.set(key, (visited = new Set()));
    if (visited.has(e)) return true;
    visited.add(e);
    const inner = shadowedIn(e, shadowed);
    if (
      e !== call &&
      maps &&
      !written &&
      !atPoint &&
      (e.operator === 'D' || e.operator === 'Integrate') &&
      isLibraryOperator(e)
    ) {
      const length = nestedPoints(e);
      count ??= length;
    }
    const points = e === call ? [] : pointsOf(e);
    for (const point of points) {
      if (!maps || count !== undefined || !isTransitivelyPure(point)) continue;
      count = listElements(pointValue(ce, point, inner))?.length;
      if (count !== undefined && written) return false;
    }
    // Each element takes one element of a written list. The call for one row
    // of a matrix has such a list at its point.
    if (maps && !written && writtenElements(e) !== undefined) {
      if (e.freeVariables.some((name) => shadowed.has(name) && !own.has(name)))
        return false;
      reads = true;
    }
    const writes = e.operator === 'List' || e.operator === 'Tuple';
    return e.ops.every((op, i) =>
      visit(
        op,
        inner,
        // A list that a point writes is the list of the points.
        !atPoint && (writes || (written && mapsOperand(e, i))),
        atPoint || (points.length > 0 && i > 0),
        maps && mapsOperand(e, i)
      )
    );
  };
  return visit(call, NO_NAMES, false, false, true) && reads ? count : undefined;
}

/** The length of the first list that `formula` maps over and whose length is
 * not `other`, or `undefined`. The lists are those that symbols hold. */
export function mappedListLength(
  ce: ComputeEngine,
  formula: Expression,
  other?: number
): number | undefined {
  const visit = (
    e: Expression,
    shadowed: ReadonlySet<string>
  ): number | undefined => {
    if (isSymbol(e)) {
      if (shadowed.has(e.symbol)) return undefined;
      const value = parameterValue(ce, e);
      const elements =
        value === undefined ? globalListElements(ce, e) : listElements(value);
      return elements?.length === other ? undefined : elements?.length;
    }
    if (!isFunction(e)) return undefined;
    const inner = shadowedIn(e, shadowed);
    for (const [i, op] of e.ops.entries()) {
      const length = mapsOperand(e, i) ? visit(op, inner) : undefined;
      if (length !== undefined) return length;
    }
    return undefined;
  };
  return visit(formula, NO_NAMES);
}

/**
 * The `incompatible-dimensions` error for a list that `formula` maps over
 * and whose length is not `count`, or `undefined`. The lengths are compared
 * in the formula, because a result can hold no coefficient: the limit of
 * `p·t` at 0 is 0.
 */
export function listLengthError(
  ce: ComputeEngine,
  formula: Expression,
  count: number
): Expression | undefined {
  const length = mappedListLength(ce, formula, count);
  return length === undefined
    ? undefined
    : ce.error('incompatible-dimensions', `${length} vs ${count}`);
}

/**
 * The value of `result`, a closed form that the enclosing operator computed
 * with its coefficients hidden, with the values of the parameters of the
 * running call in it. `count` is the length of the list at the bound or the
 * point: the value is then a list in which element `i` reads element `i` of
 * each parameter list. Without a `count`, each list is put in whole.
 *
 * `compute` gives the value of one element; by default, it evaluates the
 * element, except when it holds an operator that stays unevaluated.
 *
 * With `each`, `result` is the operator itself, not its closed form. Only the
 * lists are put in it, and `compute` runs for each element. A name of a list
 * that the call frame would give its own value to is hidden from it.
 *
 * With `rowsOfPoints`, an element is computed from a row of
 * a matrix of points. The entries of the row can have another number than the
 * list that an operator gives: with `p` at `[10, 100]`, the limit of `Sort(p)·t`
 * at the rows `[1, 2, 3]` and `[4, 5, 6]` is `[[10, 20, 30], [400, 500, 600]]`.
 * At a list of numbers, a list in the closed form is one that the formula writes:
 * the limit of `[1, 2, 3] + Sort(p)·t` is then an error.
 *
 * Return `undefined` when a free name of a list would be captured by a
 * variable that `result` binds, or when an operator reads a whole list and
 * an element is the row of a matrix: the value then does not show which of
 * its lists is to be paired. The call then puts the whole lists in, and it
 * renames a variable that captures a name.
 */
export function withParameterLists(
  ce: ComputeEngine,
  result: Expression,
  count: number | undefined,
  options: {
    numericApproximation?: boolean;
    scope?: Expression['localScope'];
    compute?: (element: Expression) => Expression;
    each?: boolean;
    rowsOfPoints?: boolean;
  }
): Expression | undefined {
  const length = count ?? 0;
  let mismatch: number | undefined;
  let captured = false;
  let foldable = true;
  const hidden = new Set<string>();
  let readsWhole = false;
  // True when one element is a list itself: a row of a matrix.
  let rows = false;

  const insert = (
    value: Expression,
    shadowed: ReadonlySet<string>
  ): Expression => {
    for (const name of value.freeVariables) {
      if (shadowed.has(name)) captured = true;
      // The call frame would give its own value to this name.
      if (binderBindingOf(ce, name, options.scope?.parent) !== undefined) {
        if (options.each) hidden.add(name);
        else foldable = false;
      }
    }
    return value;
  };

  const lists = new Map<Expression, ReadonlyArray<Expression> | undefined>();
  const elementsOf = (value: Expression) => {
    if (!lists.has(value)) lists.set(value, listElements(value));
    return lists.get(value);
  };
  // A collection such as `Range(1, 3)` is put in as a list: `Sort` of a range
  // is a lazy collection, which the integral does not read as a list.
  const written = new Map<Expression, Expression>();
  const asList = (value: Expression): Expression => {
    let list = written.get(value);
    if (list === undefined) {
      list = asWrittenList(ce, value);
      written.set(value, list);
    }
    return list;
  };
  const writtenLists = new Map<
    Expression,
    ReadonlyArray<Expression> | undefined
  >();
  const elementsWrittenIn = (e: Expression) => {
    if (!writtenLists.has(e)) writtenLists.set(e, writtenElements(e));
    return writtenLists.get(e);
  };
  const rowTests = new Map<ReadonlyArray<Expression>, boolean>();
  const holdsRow = (elements: ReadonlyArray<Expression>): boolean => {
    let known = rowTests.get(elements);
    if (known === undefined) {
      known = holdsRows(elements);
      rowTests.set(elements, known);
    }
    return known;
  };

  // The points and the bounds of the nested operators, with their elements when
  // they are computed lists. A symbol and a written list are read by `visit`.
  const pointLists = new Map<
    Expression,
    ReadonlyArray<Expression> | undefined
  >();
  const notePoints = (
    e: Expression & FunctionInterface,
    shadowed: ReadonlySet<string>
  ) => {
    for (const point of pointsOf(e))
      if (!pointLists.has(point))
        pointLists.set(
          point,
          isFunction(point) && writtenElements(point) === undefined
            ? listElements(pointValue(ce, point, shadowed))
            : undefined
        );
  };

  const elementAt = (index: number | undefined): Expression => {
    const memo = new Map<string, Map<Expression, Expression>>();
    // `taken` is true in an element of a list of `result`. A list in it is a
    // row of a matrix: the element `index` of a parameter applies to the
    // whole row.
    const visit = (
      e: Expression,
      shadowed: ReadonlySet<string>,
      maps: boolean,
      taken: boolean
    ): Expression => {
      if (isSymbol(e)) {
        if (shadowed.has(e.symbol)) return e;
        const value = parameterValue(ce, e);
        const elements =
          index === undefined
            ? undefined
            : value === undefined
              ? globalListElements(ce, e)
              : elementsOf(value);
        if (elements === undefined)
          return value === undefined || options.each
            ? e
            : insert(value, shadowed);
        if (holdsRow(elements)) rows = true;
        if (!maps) {
          readsWhole = true;
          return value === undefined ? e : insert(asList(value), shadowed);
        }
        if (elements.length !== count) {
          mismatch ??= elements.length;
          return e;
        }
        return count === 0 ? e : insert(elements[index!], shadowed);
      }
      if (!isFunction(e)) return e;
      const isList = maps && index !== undefined && e.operator === 'List';
      const point = maps && !taken ? pointLists.get(e) : undefined;
      if (point !== undefined) {
        if (point.length !== count) mismatch ??= point.length;
        else if (count > 0) return insert(point[index!], shadowed);
        return e;
      }
      if (options.each && maps && !isList && !taken) {
        const elements = elementsWrittenIn(e);
        if (elements !== undefined) {
          if (elements.length !== count) mismatch ??= elements.length;
          return elements[index!] ?? e;
        }
      }
      if (isList && !taken) {
        if (e.nops !== length) mismatch ??= e.nops;
        else if (length > 0) {
          // The entries of a row of `result` itself are computed one by one.
          if (e !== result && isFunction(e.ops[index], 'List')) rows = true;
          return visit(e.ops[index], shadowed, true, true);
        }
        return e;
      }
      const key = `${maps} ${taken} ${[...shadowed].join(' ')}`;
      let known = memo.get(key);
      if (known === undefined) memo.set(key, (known = new Map()));
      const done = known.get(e);
      if (done !== undefined) return done;
      const inner = shadowedIn(e, shadowed);
      if (options.each && maps) notePoints(e, inner);
      const ops = e.ops.map((op, i) =>
        visit(op, inner, isList || (maps && mapsOperand(e, i)), taken)
      );
      const rebuilt = ops.every((op, i) => op === e.ops[i])
        ? e
        : rebuildWithBinding(ce, e, ops);
      known.set(e, rebuilt);
      return rebuilt;
    };
    return visit(result, NO_NAMES, true, false);
  };

  const compute =
    options.compute ??
    ((element: Expression) =>
      element.has(['Integrate', 'Limit'])
        ? element
        : element.evaluate({
            numericApproximation: options.numericApproximation,
          }));

  if (count === undefined) {
    const value = elementAt(undefined);
    if (captured) return undefined;
    return foldable ? compute(value) : value;
  }

  /** The value of `element`, built from the element `source` of `result`. The
   * entries of a row are computed one by one. */
  const valueOf = (
    element: Expression,
    source: Expression | undefined,
    i: number
  ): Expression | undefined => {
    if (isFunction(source, 'List') && isFunction(element, 'List')) {
      const entries: Expression[] = [];
      for (const [k, entry] of element.ops.entries()) {
        const value = valueOf(entry, source.ops[k], i);
        if (value === undefined) return undefined;
        // The error of an entry is the error of the row.
        if (options.rowsOfPoints && isDimensionError(value)) return value;
        entries.push(value);
      }
      return ce.function('List', entries);
    }
    const value = !foldable
      ? element
      : hidden.size === 0
        ? compute(element)
        : withValueShield(ce, hidden, () => compute(element));
    // An operator that reads a whole list can give a list of its own, as
    // `Sort(p)` does, or a function that maps over it in its body. That list
    // is paired too. When an element is a row, the list can be that row.
    const own = readsWhole ? listElements(value) : undefined;
    // The row of the points and the list of the operator can have different
    // lengths.
    const isUneven =
      readsWhole &&
      !rows &&
      options.rowsOfPoints === true &&
      isDimensionError(value);
    if (own === undefined && !isUneven) return value;
    // No entry of an empty row shows the length of the list of the operator.
    if (isUneven && mappedEntries(ce, element)?.length === 0) return value;
    // With `each`, the list can also be the value of a formula that is a list.
    if (rows || options.each) return undefined;
    // The element `[1, 2]·p[1]` of a closed form is a row. Its entries are
    // computed one by one, as those of `[1·p[1], 2·p[1]]` are.
    const entries = mappedEntries(ce, element);
    if (entries !== undefined) {
      const values: Expression[] = [];
      for (const entry of entries) {
        const v = valueOf(entry, undefined, i);
        if (v === undefined) return undefined;
        // The entries have different lengths too: `Sort(p)·t + Sort(q)`.
        if (isUneven && isDimensionError(v)) return value;
        values.push(v);
      }
      return ce.function('List', values);
    }
    if (own === undefined) return value;
    if (own.length === count) return own[i];
    mismatch = own.length;
    return value;
  };

  const values: Expression[] = [];
  // With no element, only the lengths of the lists are compared.
  if (length === 0) {
    elementAt(0);
    if (mismatch !== undefined)
      return ce.error('incompatible-dimensions', `${mismatch} vs ${count}`);
  }
  for (let i = 0; i < length; i++) {
    readsWhole = false;
    foldable = true;
    hidden.clear();
    const element = elementAt(i);
    if (mismatch !== undefined)
      return ce.error('incompatible-dimensions', `${mismatch} vs ${count}`);
    if (captured) return undefined;
    const value = valueOf(
      element,
      isFunction(result, 'List') ? result.ops[i] : undefined,
      i
    );
    if (value === undefined) return undefined;
    if (mismatch !== undefined)
      return ce.error('incompatible-dimensions', `${mismatch} vs ${count}`);
    values.push(value);
  }
  return ce.function('List', values);
}
