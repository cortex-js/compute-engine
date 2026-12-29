import {
  isForcedOperand,
  isUnboundPendingScope,
  pendingFormula,
} from './operand-evaluation.js';
import type { Type, TypeString } from '../../common/type/types.js';
import type {
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  Expression,
  FunctionInterface,
  OperandRole,
  Scope,
} from '../global-types.js';

import { isSubtype } from '../../common/type/subtype.js';
import { functionResult } from '../../common/type/utils.js';
import { isFunction, isNumber, isString, isSymbol } from './type-guards.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import {
  implicitVariableCandidates,
  implicitVariableCandidatesAsWritten,
  isImplicitVariableCandidate,
} from './implicit-variable-rule.js';
import {
  freeAnonymousSlots,
  functionLiteralParameterName,
  functionLiteralParameterNames,
} from './function-literal.js';
import { tuplePatternNames } from './tuple-pattern.js';
import { collectCaptures } from './pattern-utils.js';
import { isAssignedLocal } from './declared-local.js';
import { isLibraryOperator } from '../library-shadowing.js';

/**
 * The binding sites of a binder: the places, among the operands of an
 * application, of the variables that the operator binds in its own scope
 * (`docs/SCOPING-MODEL.md`). An operator definition declares them with the
 * `bound` and `clause` roles of its `operands` handler (`OperandRole`), and
 * {@link operandRoleSites} finds the site that each such operand holds.
 *
 * Before this existed, every binder answered that question its own way — by
 * name (`rubi`), by string (`RubiDriver.int`), by position inside a `Limits`
 * operand (`nDSolveFunction`), by a fixed operand index (`Series`), or by
 * relying on canonicalization order (pipe desugaring) — and each improvisation
 * bound the variable in a slightly different scope. Five wrong-scope defects
 * came out of that (see §The recurring defect in
 * `docs/SCOPING-MODEL.md`).
 *
 * This module is a LEAF, in the same tier as `binders.ts`: it may import
 * `type-guards.js`, `function-literal.js`, `binders.js`, `definition-guards.js`
 * and `implicit-variable-rule.js` (leaf modules), and nothing from
 * `utils.ts`, `box.ts` or `library/`. The declaration is consumed once, at
 * canonicalization, and materialized as a `localScope`, which is the channel
 * `boundVariableNames` (and therefore `same()`, `rebindEscaping`,
 * `bindingKeyedSubs`, …) already reads — so the equality hot path never
 * evaluates a selector.
 */

/**
 * A located binding site: where, inside an operator expression, one of that
 * operator's **bound variables** sits, and how to declare it.
 */
export type BindingSite = {
  /** The operand-index chain from the operator node to the symbol: `[1]` is
   * the second operand, `[2, 0]` the first operand of the third. */
  path: readonly number[];

  /** The type to declare the bound variable with. Defaults to `'unknown'`. */
  type?: TypeString;

  /**
   * The site belongs to an iterator **clause** (an indexing set), so its
   * binding is visible only from its own operand onward: in
   * `Comprehension(b, Element(i, [j, j+1]), Element(j, [10, 20]))` the first
   * clause's collection resolves `j` in the ENCLOSING scope — "later clauses
   * see earlier bindings", not the reverse. An operand *before* the first
   * clause (the body) sees every binding.
   *
   * Without the flag a site is visible to the whole node, which is what a
   * non-clause binder (`Series`' expansion variable, a function literal's
   * parameters) wants.
   */
  clauseLocal?: boolean;

  /**
   * For a `clauseLocal` site, the operand index the binding is visible from
   * when it is not the site's own operand (`path[0]`): the first clause of
   * the run of an `unordered` clause role (`Sum`, `Product`), whose earlier
   * clauses see the index of a later one. Read it with
   * {@link siteVisibleFrom}.
   */
  visibleFrom?: number;
};

/**
 * The operand index from which the binding of `site` is visible: 0 for a site
 * that is not clause-local, otherwise its `visibleFrom` or its own operand.
 */
export function siteVisibleFrom(site: BindingSite): number {
  if (!site.clauseLocal) return 0;
  return site.visibleFrom ?? site.path[0];
}

/**
 * The binders whose variable takes one scalar value at a time: the variable
 * of a `D`, an `Integrate`, a `Limit`, a `Series` and a numerical operator, and the index of a
 * `Sum` or a `Product` over a range. The iterator of an `Element(x, L)`
 * clause is not one: `x` takes the elements of `L`, which can be lists.
 */
const SCALAR_BINDERS: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'Limit',
  'ND',
  'NIntegrate',
  'NLimit',
  'Series',
  'Sum',
  'Product',
]);

/** The value definitions that a scalar binder (`SCALAR_BINDERS`) binds,
 * recorded by {@link recordScalarBinderNames}. A definition is recorded, not
 * a name in a scope, so that a type computed after the canonicalization, in
 * another context, still finds it. */
const scalarBinderDefinitions = new WeakSet<object>();

/**
 * Record the value definitions that the scope `scope` of the binder
 * `operator(…ops)` holds for the binding sites `sites` that take one scalar
 * value at a time: every site of a scalar binder (`SCALAR_BINDERS`) that is
 * not inside an `Element` clause. {@link isScalarBinderDefinition} reads
 * them. A site whose symbol the scope does not bind yet is skipped.
 */
export function recordScalarBinderNames(
  scope: Scope,
  operator: string,
  ops: ReadonlyArray<Expression>,
  sites: readonly BindingSite[]
): void {
  if (!SCALAR_BINDERS.has(operator)) return;
  for (const site of sites) {
    let inElement = false;
    for (let i = 1; i < site.path.length && !inElement; i++)
      inElement = isFunction(nodeAtPath(ops, site.path.slice(0, i)), 'Element');
    if (inElement) continue;
    const sym = symbolAtSite(ops, site.path);
    if (sym === undefined) continue;
    const binding = scope.bindings.get(sym.symbol);
    if (isValueDef(binding)) scalarBinderDefinitions.add(binding.value);
  }
}

/**
 * Record the parameters of the function literal `literal` as variables that
 * take one scalar value at a time. The integrand of an `Integrate` is such a
 * literal: its parameters are the integration variables, which the scope of
 * its body binds, not the scope of the `Integrate`, so
 * {@link recordScalarBinderNames} does not see them.
 *
 * `operand` is the operand that the binder received. When `literal` is that
 * operand, or is inside it under parentheses (`Delimiter`, `Sequence`), it
 * is a canonical `Function` that the caller boxed, and nothing is recorded:
 * the caller can also use the literal outside the binder, where a parameter
 * can get a list, and a type of its body may have been read already. Only a
 * literal that the binder built is marked, before the type of a node of its
 * body is read. A rest parameter takes a list and is not marked; a parameter
 * with a type annotation (`Typed(x, …)`) is.
 */
export function recordScalarBinderParameters(
  literal: Expression,
  operand: Expression | undefined
): void {
  if (!isFunction(literal, 'Function')) return;
  const holds = (op: Expression | undefined): boolean =>
    op === literal ||
    ((isFunction(op, 'Delimiter') || isFunction(op, 'Sequence')) &&
      op.ops.some(holds));
  if (holds(operand)) return;
  const scope = literal.op1.localScope;
  if (scope === undefined) return;
  for (const param of literal.ops.slice(1)) {
    if (isFunction(param, 'Spread')) continue;
    const name = functionLiteralParameterName(param);
    if (name === '') continue;
    const binding = scope.bindings.get(name);
    // A parameter that the body assigns (`x := [0, 0]`) can hold another
    // value than the one the binder gives, a list among them.
    if (isValueDef(binding) && !isAssignedLocal(binding.value))
      scalarBinderDefinitions.add(binding.value);
  }
}

/** True when `def` is the value definition of a variable that a scalar
 * binder binds (`recordScalarBinderNames`, `recordScalarBinderParameters`):
 * it takes one scalar value at a time. */
export function isScalarBinderDefinition(def: object | undefined): boolean {
  return def !== undefined && scalarBinderDefinitions.has(def);
}

/**
 * The binding sites of a binder among its operands `ops`. The boxed operator
 * definition of a binder holds one, `bindingSites`, which applies
 * {@link operandRoleSites} to the roles that its `operands` handler gives
 * for `ops`.
 *
 * `phase: 'pre'` is a call on the RAW operands, before the `canonical`
 * handler; `phase: 'post'` a call on the operands of the handler's RESULT.
 * The selector calls the `operands` handler on the operands of each phase,
 * so the roles of the library binders, which depend only on the positions of
 * the operands, are the same in both phases; a site that the handler reveals
 * (a higher-order specification of `D` expanded to symbols) is found in the
 * `'post'` phase only.
 */
export type BindingSiteSelector = (
  ops: ReadonlyArray<Expression>,
  phase: 'pre' | 'post'
) => readonly BindingSite[];

const NO_SITES: readonly BindingSite[] = [];

/** `Nothing` in an index position means "no index", not a bound variable. */
function siteFor(
  op: Expression | undefined,
  path: number[],
  type: TypeString | undefined
): BindingSite | undefined {
  // A binding site held by a lazy operator may arrive wrapped in `Hold`.
  if (isFunction(op, 'Hold') && op.nops === 1)
    return siteFor(op.op1, [...path, 0], type);
  if (!isSymbol(op) || op.symbol === 'Nothing') return undefined;
  return type === undefined ? { path } : { path, type };
}

/**
 * The binding sites that the operand roles `roles` declare among `ops`, the
 * operands of an application of a binder: `roles[i]` is the role that the
 * `operands` handler of the definition gives operand `i` (`OperandRole`),
 * and only the `bound` and `clause` roles declare sites.
 *
 * - A `bound` operand is a site when it is a symbol, also one that a `Hold`
 *   wraps: `D(f, x, y)` binds `x` and `y`, and `Series(f, x)` binds `x`.
 *   `D(f, [x, n])` binds `x` too: the canonical handler of `D` keeps an order
 *   that has no value. Any other operand (`Set(x, 2)`, which that handler
 *   expands) gives no site: the `'post'` phase reads the expanded form.
 * - A run of consecutive `clause` operands is read as the indexing sets of
 *   `Sum`: each operand is a clause (`Limits`, `Element`, `Tuple`, a
 *   parenthesized tuple, a symbol, or one of these held), and its index is a
 *   site (`indexingSetSite()`). In the flat spelling (`Sum(body, n, 1, 10)`,
 *   `Integrate(f, x, 0, b)`) the operands after a symbol index are its
 *   bounds, not indexes, so a symbol bound (`b`) stays free. A bound is read
 *   only inside the run: an operand after the last `clause` operand is not a
 *   bound of a flat clause. The `type` of the role is the type of the index
 *   of a range-shaped clause; the index of an `Element` clause is typed from
 *   its collection.
 */
export function operandRoleSites(
  roles: ReadonlyArray<OperandRole | undefined>,
  ops: ReadonlyArray<Expression>
): readonly BindingSite[] {
  let sites: BindingSite[] | undefined;
  for (let i = 0; i < ops.length; i++) {
    const role = roles[i];
    if (role?.kind === 'bound') {
      const op = ops[i];
      const site =
        isFunction(op, 'List') && op.nops === 2
          ? siteFor(op.op1, [i, 0], role.type)
          : siteFor(op, [i], role.type);
      if (site) (sites ??= []).push(site);
    } else if (role?.kind === 'clause') {
      let end = i + 1;
      while (end < ops.length && roles[end]?.kind === 'clause') end += 1;
      const found = clauseRunSites(roles, ops, i, end);
      if (found.length > 0) (sites ??= []).push(...found);
      i = end - 1;
    }
  }
  return sites ?? NO_SITES;
}

/**
 * The index of each indexing-set operand of `ops` from `start` to `end`
 * (excluded), a run of operands whose role is `clause` (see
 * {@link operandRoleSites}). The shapes are those that
 * `canonicalIndexingSet` and `canonicalLimits` recognize
 * (`Limits`/`Element`/`Tuple`/`Triple`/`Pair`/`Single`, a symbol,
 * or any of those held).
 */
function clauseRunSites(
  roles: ReadonlyArray<OperandRole | undefined>,
  ops: ReadonlyArray<Expression>,
  start: number,
  end: number
): BindingSite[] {
  // The number of operands of the flat clause that starts with the symbol
  // `ops[i]` (`flatLimitsSpan()`). It is read on the operands up to the end
  // of the run only: `flatLimitsSpan()` looks at the operands after `ops[i]`
  // to decide whether one is a bound or the next index, and an operand after
  // the run (an option of the operator) must not change that decision.
  const run = end === ops.length ? ops : ops.slice(0, end);
  const span = (i: number): number => flatLimitsSpan(run, i);
  // In the flat spelling the operands after an index are its bounds, not
  // indexes: they are skipped.
  const flatIndexes = new Set<number>();
  for (let i = start; i < end; i++) {
    if (!isSymbol(ops[i])) continue;
    flatIndexes.add(i);
    i += span(i) - 1;
  }
  const sites: BindingSite[] = [];
  for (let i = start; i < end; i++) {
    const role = roles[i];
    const type = role?.kind === 'clause' ? role.type : undefined;
    const flatSpan = isSymbol(ops[i]) ? span(i) : 1;
    const found = indexingSetSite(ops[i], i, type, ops, flatIndexes, flatSpan);
    // The index of an unordered clause is visible from the first clause of
    // the run (`BindingSite.visibleFrom`).
    if (role?.kind === 'clause' && role.unordered === true)
      for (const site of found) sites.push({ ...site, visibleFrom: start });
    else sites.push(...found);
    i += flatSpan - 1;
  }
  return sites;
}

/** The RANGE-shaped operand shapes `canonicalIndexingSet`/`canonicalLimits`
 * recognize as carrying an index in their first position. An `Element`
 * clause is handled before this set is consulted (see `indexingSetSite`). */
const INDEXING_SET_OPERATORS = new Set([
  'Limits',
  'Tuple',
  'Triple',
  'Pair',
  'Single',
]);

/**
 * The operands of the parenthesized tuple `(i, 1, 10)` as the LaTeX parser
 * gives it in an operand slot that is held (raw): the parser has not
 * converted it to a `Tuple` yet, and it is still
 * `Delimiter(Sequence(i, 1, 10), "(,)")` (or `Delimiter(Sequence(…))`, whose
 * delimiters are the parentheses by default). For any other expression,
 * the result is `undefined`.
 *
 * A big operator reads such an operand as the `Tuple` it denotes: the
 * binder hook below, `canonicalIndexingSet()` (`Sum`, `Product`) and
 * `canonicalLimitsSequence()` (`Integrate`), both in `library/utils.ts`.
 */
export function parenthesizedTupleOperands(
  op: Expression | undefined
): ReadonlyArray<Expression> | undefined {
  if (!isFunction(op, 'Delimiter') || !isFunction(op.op1, 'Sequence'))
    return undefined;
  if (op.nops === 1) return op.op1.ops;
  if (op.nops === 2 && isString(op.op2) && op.op2.string === '(,)')
    return op.op1.ops;
  return undefined;
}

/**
 * The index symbol of the indexing-set clause `op`, as the binder hook reads
 * it: the first operand of a range-shaped clause or of an `Element` clause,
 * the first element of a parenthesized tuple, or `undefined` for any other
 * operand.
 */
function clauseIndex(op: Expression): Expression | undefined {
  const tuple = parenthesizedTupleOperands(op);
  if (tuple !== undefined) return tuple[0];
  if (
    isFunction(op) &&
    (op.operator === 'Element' || INDEXING_SET_OPERATORS.has(op.operator))
  )
    return op.ops[0];
  return undefined;
}

/**
 * The type of the index of a `Limits` clause whose bounds are integer
 * literals: the ranged type `integer<lo..hi>` (or `integer<lo..>` when the
 * upper bound is `+∞`). A ranged index lets the body type more precisely:
 * `√(1 − ((k − 0.5)/40)²)` over `Limits(k, 1, 40)` is `real`, not `complex`.
 * Any other clause, or a `type` other than `integer`, keeps `type` unchanged.
 * A stepped clause (`Limits(k, 1, 10, 2)`, `Tuple(k, 1, 10, 2)`) is a
 * `Range`, and its index is left untyped (`undefined`), as the index of an
 * `Element` clause is: `canonicalIndexingSet()` (`library/utils.ts`) types it
 * from the elements of the range, which are real for `Range(1, 4, 0.5)`.
 *
 * `ops` are all the operands of the binder. When one of them ASSIGNS the
 * index (`Sum(Block(Assign(k, k + 1), k), Limits(k, 1, 2))`), the index can
 * hold a value outside the range, and the ranged type would reject that
 * write. The index then keeps `type`.
 */
function rangeIndexType(
  op: Expression,
  type: TypeString | undefined,
  ops: ReadonlyArray<Expression>,
  flatIndexes: ReadonlySet<number>
): TypeString | undefined {
  if (type !== 'integer' || !isFunction(op)) return type;
  if (op.operator === 'Limits' && op.nops === 4) return undefined;
  if (op.operator === 'Limits')
    return rangeIndexTypeOf(
      op.ops[0],
      op.ops[1],
      op.ops[2],
      type,
      ops,
      flatIndexes
    );
  if (
    op.operator === 'Tuple' ||
    op.operator === 'Triple' ||
    op.operator === 'Pair'
  )
    return iteratorSpecIndexType(op.ops, type, ops, flatIndexes);
  return type;
}

/**
 * The ranged type of the index of the iterator specification `spec`, the
 * operands of a `Tuple`, `Triple` or `Pair` clause, or of a parenthesized
 * tuple. The parser spells `\sum_{k=1}^{16}` as `Tuple(k, 1, 16)`, which
 * `canonicalIndexingSet` reads as `Limits(k, 1, 16)`; `Triple(k, 1, 16)` and
 * the parenthesized tuple `(k, 1, 16)` are read the same way. The
 * two-operand specification `(k, 16)` is `k` from 1 to 16. With a fourth
 * operand (a step), the clause is a `Range`, and
 * its index is left untyped, as {@link rangeIndexType} describes.
 */
function iteratorSpecIndexType(
  spec: ReadonlyArray<Expression>,
  type: TypeString | undefined,
  ops: ReadonlyArray<Expression>,
  flatIndexes: ReadonlySet<number>
): TypeString | undefined {
  if (spec.length === 2)
    return rangeIndexTypeOf(
      spec[0],
      spec[0].engine.One,
      spec[1],
      type,
      ops,
      flatIndexes
    );
  if (spec.length === 3)
    return rangeIndexTypeOf(spec[0], spec[1], spec[2], type, ops, flatIndexes);
  if (spec.length === 4) return undefined;
  return type;
}

/**
 * The ranged type of the index `index` with bounds `loOp` and `hiOp`, as
 * {@link rangeIndexType} describes. It applies to a `Limits` clause and to
 * the flat spelling of the same clause (`Sum(body, k, 1, 10)`).
 */
function rangeIndexTypeOf(
  index: Expression | undefined,
  loOp: Expression | undefined,
  hiOp: Expression | undefined,
  type: TypeString | undefined,
  ops: ReadonlyArray<Expression>,
  flatIndexes: ReadonlySet<number>
): TypeString | undefined {
  if (type !== 'integer') return type;
  if (!isSymbol(index)) return type;
  if (ops.some((x) => assignsSymbol(x, index.symbol))) return type;
  // Two clauses that bind the same name (`Sum(k, Limits(k, 1, 3),
  // Limits(k, 5, 7))`, or the flat `Sum(k, k, 1, 3, k, 5, 7)`) assign the
  // values of both ranges to one symbol, so neither range is its type.
  const bindsIndex = (x: Expression, i: number): boolean => {
    if (isFunction(x, 'Hold') && x.nops === 1) return bindsIndex(x.op1, i);
    if (isFunction(x)) {
      const clauseIdx = clauseIndex(x);
      return isSymbol(clauseIdx) && clauseIdx.symbol === index.symbol;
    }
    return flatIndexes.has(i) && isSymbol(x) && x.symbol === index.symbol;
  };
  if (ops.filter(bindsIndex).length > 1) return type;
  // Only number LITERALS: a symbol bound (`Limits(k, 1, n)` with `n := 10`)
  // can be reassigned after this binding, which would leave the index type
  // wrong.
  if (!isNumber(loOp) || !isNumber(hiOp)) return type;
  // Safe integers only: the machine value of a larger literal is rounded,
  // and the range would then miss index values.
  const lo = loOp.re;
  const hi = hiOp.re;
  if (!Number.isSafeInteger(lo) || lo > hi) return type;
  if (hi === Infinity) return `integer<${lo}..>` as TypeString;
  if (!Number.isSafeInteger(hi)) return type;
  return `integer<${lo}..${hi}>` as TypeString;
}

/**
 * The ranged type `integer<lo..hi>` of the index of a loop clause
 * `Element(index, Range(a, b))` whose bounds `a` and `b` are integer
 * literals, or `undefined` when the clause has another shape.
 *
 * Every element of such a range is between its two bounds, whichever bound
 * is the larger (`Range(5, 1)` counts down), and also with a step
 * (`Range(1, 100, 2)` stops at 99, inside `1..100`). So the ranged type
 * holds every value the index takes. A step must be a non-zero integer
 * literal that goes from `a` toward `b`: any other step can give an empty
 * range, or non-integer elements.
 *
 * The same limits as for a `Limits` clause apply (see
 * {@link rangeIndexTypeOf}): the bounds must be safe integer literals (a
 * symbol bound can be reassigned later), an infinite upper bound gives
 * `integer<lo..>`, and when an operand of the loop assigns the index, or
 * when two clauses bind the same name, the result is `undefined`.
 *
 * `ops` are all the operands of the loop.
 */
export function rangeElementIndexType(
  index: Expression | undefined,
  collection: Expression | undefined,
  ops: ReadonlyArray<Expression>
): TypeString | undefined {
  if (!isSymbol(index) || !isFunction(collection, 'Range')) return undefined;
  if (collection.nops !== 2 && collection.nops !== 3) return undefined;
  const [a, b, step] = collection.ops;
  // The bounds and the step must BE integers (`isInteger`), not only have an
  // integer machine value: the exact rational `(10^20 − 1)/10^20` reads as
  // the double `1`, and `Range((10^20 − 1)/10^20, 2)` has non-integer
  // elements, the first of them below 1. An infinite upper bound is not an
  // integer and is handled by `rangeIndexTypeOf` (`integer<lo..>`).
  if (!isNumber(a) || !isNumber(b)) return undefined;
  if (a.isInteger !== true) return undefined;
  if (b.isInteger !== true && b.re !== Infinity) return undefined;
  const descending = a.re > b.re;
  if (step !== undefined) {
    if (
      !isNumber(step) ||
      step.isInteger !== true ||
      !Number.isSafeInteger(step.re) ||
      step.re === 0
    )
      return undefined;
    if (step.re < 0 !== descending) return undefined;
  }
  // `rangeIndexTypeOf` reads its bounds in ascending order.
  const [lo, hi] = descending ? [b, a] : [a, b];
  const flatIndexes = new Set<number>();
  for (let i = 1; i < ops.length; i++) {
    if (!isSymbol(ops[i])) continue;
    flatIndexes.add(i);
    i += flatLimitsSpan(ops, i) - 1;
  }
  const type = rangeIndexTypeOf(index, lo, hi, 'integer', ops, flatIndexes);
  return type === 'integer' ? undefined : type;
}

/** Does `expr` contain an `Assign` whose target is the symbol `name`, or a
 * tuple pattern with `name` as a leaf (`Assign(Tuple(k, _), …)`)? */
function assignsSymbol(
  expr: Expression,
  name: string,
  visited: Set<Expression> = new Set()
): boolean {
  if (!isFunction(expr)) return false;
  // Boxed expressions share nodes: `List(t, t)` repeated 24 times is a tree
  // of 2^24 paths over 25 distinct nodes. Each node is walked once, so the
  // cost is linear in the number of distinct nodes.
  if (visited.has(expr)) return false;
  visited.add(expr);
  if (expr.operator === 'Assign' && patternNames(expr.ops[0], name))
    return true;
  return expr.ops.some((x) => assignsSymbol(x, name, visited));
}

/** Is `name` the symbol `target`, or a leaf of the tuple pattern `target`? */
function patternNames(target: Expression | undefined, name: string): boolean {
  if (isSymbol(target)) return target.symbol === name;
  if (isFunction(target, 'Tuple'))
    return target.ops.some((x) => patternNames(x, name));
  return false;
}

/**
 * The index of a single indexing-set operand at `[i]`, if it has one.
 * `flatIndexes` are the positions of the symbol indexes of the flat
 * spelling among `ops`, and `flatSpan` the number of operands of the flat
 * clause that starts at `[i]` when `op` is a symbol (`clauseRunSites()`).
 *
 * Marked `clauseLocal`: an indexing set is a *clause*, and the contract
 * (`Comprehension`'s own description: "Later clauses see earlier bindings") is
 * that an EARLIER clause's collection resolves the name in the enclosing
 * scope, not in this node. See {@link BindingSite.clauseLocal}.
 */
function indexingSetSite(
  op: Expression | undefined,
  i: number,
  type: TypeString | undefined,
  ops: ReadonlyArray<Expression>,
  flatIndexes: ReadonlySet<number>,
  flatSpan: number
): BindingSite[] {
  // A DESTRUCTURING loop variable — `for (p, q) in pairs { … }`, lowered to
  // `Element(Tuple(p, q), pairs)` — binds one name per pattern leaf, so the
  // clause yields one site per leaf instead of one for the whole operand.
  // Restricted to `Element`: a `Tuple` indexing set is `Sum(f, Tuple(n, 1,
  // 10))`, whose first operand is the index itself, not a pattern.
  if (isFunction(op, 'Element') && isFunction(op.ops[0], 'Tuple')) {
    const sites: BindingSite[] = [];
    const walk = (node: Expression, path: number[]): void => {
      if (isFunction(node, 'Tuple')) {
        node.ops.forEach((el, k) => walk(el, [...path, k]));
        return;
      }
      // `_` is the pipe placeholder (`xs |> Map(f, _)`), not a name: a
      // pattern slot spelled `_` discards its component. Binding it here
      // would shadow the placeholder inside the loop body. `tuplePatternNames`
      // (`boxed-expression/tuple-pattern.ts`) drops it for the same reason.
      if (isSymbol(node) && node.symbol === '_') return;
      const site = siteFor(node, path, type);
      if (site) sites.push({ ...site, clauseLocal: true });
    };
    walk(op.ops[0], [i, 0]);
    return sites;
  }
  // The `type` pin is for RANGE-shaped clauses only (`Limits`, a bounds
  // `Tuple`, a bare symbol): their index walks integers between two bounds.
  // An `Element` clause iterates a collection, and its index takes that
  // collection's ELEMENT type instead — `Sum(chi(n), Element(chi, G))` over
  // `G: set<function>` binds `chi` as a function, and `Sum(2x, Element(x,
  // [0.5, 1.5]))` binds `x` as a real. The site is left untyped here (an
  // inferred `unknown` binding), and the binder's canonical handler narrows
  // it from the collection once that is canonical (`canonicalIndexingSet`,
  // `library/utils.ts`). Pinning `integer` on that shape made the body
  // `chi(n)` an `expected-function` error and the float element an
  // `incompatible-type` throw at the per-iteration assignment.
  //
  // One `Element` clause is typed here: a range with integer literal bounds
  // (`Element(k, Range(1, 16))`). Its index takes the ranged type
  // `integer<1..16>` ({@link rangeElementIndexType}), as the index of the
  // `Limits(k, 1, 16)` clause does. The type is DECLARED at the site, so the
  // assignment of each index value when the loop runs is checked against it
  // and does not change it. A type narrowed from the collection when the
  // clause is canonicalized is an INFERRED type instead: the assignment of
  // the first index value widens it to `integer`, and a compile after an
  // evaluation does not see the range.
  if (isFunction(op, 'Element')) {
    const site = siteFor(
      op.ops[0],
      [i, 0],
      rangeElementIndexType(op.ops[0], op.ops[1], ops)
    );
    return site === undefined ? [] : [{ ...site, clauseLocal: true }];
  }
  // A parenthesized tuple parsed from LaTeX (`\mathrm{Sum}(i, (i, 1, 10))`)
  // is still `Delimiter(Sequence(i, 1, 10), "(,)")` in the held operand. Its
  // index is the first element of the `Sequence`, and it is typed as the
  // index of the `Tuple` it denotes. Without this site, the `i` of the body
  // and of the clause was the imaginary unit.
  const tuple = parenthesizedTupleOperands(op);
  if (tuple !== undefined) {
    const site = siteFor(
      tuple[0],
      [i, 0, 0],
      tuple.length === 0
        ? type
        : iteratorSpecIndexType(tuple, type, ops, flatIndexes)
    );
    return site === undefined ? [] : [{ ...site, clauseLocal: true }];
  }
  // A bare symbol that is followed by its bounds (`Sum(body, n, 1, 10)`)
  // takes the ranged type its `Limits` spelling would take.
  const flatType =
    isSymbol(op) && flatSpan === 3
      ? rangeIndexTypeOf(op, ops[i + 1], ops[i + 2], type, ops, flatIndexes)
      : type;
  const site =
    isFunction(op) && INDEXING_SET_OPERATORS.has(op.operator)
      ? siteFor(op.ops[0], [i, 0], rangeIndexType(op, type, ops, flatIndexes))
      : // A bare symbol (`Sum(body, n, 1, 10)`) or `Hold(n)`.
        siteFor(op, [i], flatType);
  return site === undefined ? [] : [{ ...site, clauseLocal: true }];
}

/**
 * Whether `op` is a symbol that can name an index or an integration variable
 * in the flat spelling of an indexing set (`["Integrate", f, "x", "y"]`,
 * `["Sum", body, "k", 1, "n"]`): a symbol that is not a constant (`Pi`,
 * `ExponentialE`) and not the placeholder `Nothing`.
 */
function isVariableName(op: Expression | undefined): boolean {
  if (!isSymbol(op) || op.symbol === 'Nothing') return false;
  const def = op.engine.lookupDefinition(op.symbol);
  return !(isValueDef(def) && def.value.isConstant === true);
}

/**
 * The number of operands, from 1 to 3, of the flat indexing-set clause that
 * starts with the symbol `ops[i]`: the index alone (1), the index and its
 * upper bound (2), or the index and its lower and upper bounds (3).
 *
 * An operand after the index that is not a variable name (a number, a
 * constant such as `Pi`, or an expression) starts the bounds: with one more
 * operand, they are the lower and upper bounds, whatever expression the upper
 * bound is (`"x", 0, "Pi"`, `"x", 0, "b"`); alone, it is the upper bound
 * (`"x", 10`). A variable name after the index is the next index: `"x", "y",
 * "z"` are three indexes with no bounds, and `"x", "y", 0, 1` is `x` with no
 * bounds, then `y` from 0 to 1. A variable name in the upper-bound position
 * that is followed by more operands is the next index too: `"x", 1, "y", 0,
 * 2` is `x` up to 1, then `y` from 0 to 2.
 *
 * A variable name is NOT read as the next index when that reading would make
 * it an index twice: in `"x", 0, "y", "y", 0, 1` the first `y` is the upper
 * bound of `x` (`x` from 0 to `y`, then `y` from 0 to 1), not an index with
 * no bounds followed by a second index `y`. The same applies to the operand
 * just after the index: in `"x", "y", "y", 0, 1`, `y` is the upper bound of
 * `x`.
 *
 * `Integrate` (`canonicalLimitsSequence`), `Sum` and `Product`
 * (`canonicalFlatIndexingSets`), both in `library/utils.ts`, and the binder
 * hook above all read the flat spelling with this function, so that the
 * symbols they bind are the same.
 */
export function flatLimitsSpan(
  ops: ReadonlyArray<Expression>,
  i: number
): 1 | 2 | 3 {
  const next = ops[i + 1];
  const after = ops[i + 2];
  if (next === undefined || isClause(next) || isNextIndex(ops, i + 1)) return 1;
  if (
    after !== undefined &&
    !isClause(after) &&
    !(isNextIndex(ops, i + 2) && i + 3 < ops.length)
  )
    return 3;
  return 2;
}

/**
 * Whether `op` is an indexing-set clause of its own (`Limits(y, 0, 1)`,
 * `Element(k, S)`, a `Tuple`, `Range(0, 1)`, or a held index such as
 * `Hold(y)`), not a bound. Such an operand always ends the flat clause before
 * it: in `"x", Limits("y", 0, 1)` the index `x` has no bounds and the
 * `Limits` clause binds `y`. Without this check, the `Limits` clause was read
 * as the upper bound of `x`, and `y` was not bound.
 */
function isClause(op: Expression): boolean {
  if (isFunction(op, 'Hold') && op.nops === 1)
    return isSymbol(op.op1) || isClause(op.op1);
  if (parenthesizedTupleOperands(op) !== undefined) return true;
  return (
    isFunction(op) &&
    (INDEXING_SET_OPERATORS.has(op.operator) ||
      op.operator === 'Element' ||
      op.operator === 'Range')
  );
}

/**
 * Whether the operand `ops[k]` of a flat indexing-set spelling starts the
 * next clause: it is a variable name, and reading it as an index does not
 * make the same name an index twice in the clauses from `k` on (see
 * {@link flatLimitsSpan}).
 */
function isNextIndex(ops: ReadonlyArray<Expression>, k: number): boolean {
  // `isNextIndex` and `flatLimitsSpan` call each other on later operands, so
  // without a cache the cost grows exponentially with the number of
  // operands. The result for `k` depends only on the operands from `k` on,
  // and on whether each of these symbols is a constant (`isVariableName`
  // reads its definition). The cache assumes that this does not change while
  // the array `ops` is alive: a symbol declared a constant (or no longer a
  // constant) after a first call still gets the cached result for the same
  // array.
  let cache = NEXT_INDEX_CACHE.get(ops);
  if (cache === undefined) {
    cache = new Map();
    NEXT_INDEX_CACHE.set(ops, cache);
  }
  let result = cache.get(k);
  if (result === undefined) {
    result = computeIsNextIndex(ops, k);
    cache.set(k, result);
  }
  return result;
}

const NEXT_INDEX_CACHE = new WeakMap<
  ReadonlyArray<Expression>,
  Map<number, boolean>
>();

function computeIsNextIndex(
  ops: ReadonlyArray<Expression>,
  k: number
): boolean {
  const op = ops[k];
  if (!isVariableName(op) || !isSymbol(op)) return false;
  let count = 0;
  let j = k;
  while (j < ops.length) {
    const x = ops[j];
    if (!isVariableName(x)) {
      j += 1;
      continue;
    }
    if (isSymbol(x) && x.symbol === op.symbol) count += 1;
    j += flatLimitsSpan(ops, j);
  }
  return count < 2;
}

/**
 * What a node binds, as each name plus the operand range it is visible in.
 *
 * `visibleFrom` maps a name to the operand index it becomes visible at (`0`
 * meaning the whole node), and `firstClause` is the index of the earliest
 * CLAUSE-LOCAL site. Together they encode the clause ordering `bindBindingSites`
 * enforces after canonicalization (`box.ts`, step 6): a clause-local name is
 * bound in its own clause and the ones after it, plus every operand BEFORE the
 * first clause — the body, which sits inside all of them. An earlier clause may
 * therefore mention a later clause's name as an ordinary ambient symbol, and
 * `Comprehension(…, Element(i, [j, j+1]), Element(j, …))` relies on it: that
 * `j` is the enclosing one, not the comprehension's. The clauses of `Sum` and
 * `Product` are unordered (`BindingSite.visibleFrom`): each of their indexes
 * is visible from the first clause.
 *
 * `boundAt` maps a clause-local name to the operand of the first clause that
 * binds it, which `visibleFrom` does not give for an unordered clause: the
 * bounds of that clause are outside the scope of its own index
 * (`ownIndexClause()`). A name that is not clause-local maps to 0.
 */
export interface DeclaredBinders {
  readonly visibleFrom: ReadonlyMap<string, number>;
  readonly boundAt: ReadonlyMap<string, number>;
  readonly firstClause: number;
  /** The names bound by CLAUSE-LOCAL sites — the indexing-set clauses of
   * `Sum`, `Product`, `Comprehension`, … — as opposed to a plain operand
   * site (`D`'s variable, `Series`' expansion variable) or a function
   * literal's parameters. The free-variable walk eliminates only these
   * (`bindingSiteNames`, `abstract-boxed-expression.ts`). */
  readonly clauseLocal: ReadonlySet<string>;
  /** The operand index from which no name is in scope again, for a binder
   * whose operands after its clause read the enclosing scope: the point and
   * the direction of a `Limit` that is not canonical
   * (`heldLimitVariable()`). `undefined` for every other binder, whose names
   * stay in scope to the last operand. Read it with `binderBoundAt()` or
   * `binderShadowAt()`. */
  readonly scopeEnd?: number;
  /** The operands that are a bound of a flat clause (`flatBounds()`), each with
   * the index of the clause, which is not in scope there. Read it with
   * `binderBoundAt()` or `binderShadowAt()`. */
  readonly flatBounds?: ReadonlyMap<number, string>;
}

/**
 * What `expr` binds, read from its operator DEFINITION rather than from a
 * `localScope`.
 *
 * `boundVariableNames` (`binders.ts`) answers the same question off the
 * `localScope` a canonicalized binder carries, and is the right source
 * everywhere a bound tree is walked. A RAW tree has no such scope yet, so a
 * pass running before (or instead of) canonicalization — the partial
 * `CanonicalForm[]` pipeline in `canonical.ts` — has only the definition to go
 * on. Without it, such a pass rewrites a binder's own index: `Sum`'s `i` came
 * back as the imaginary unit, at the binding site and in the body alike.
 *
 * A `Function` literal is definition-less and is handled by its parameter list,
 * matching `boundVariableNames`; its parameters have no clause ordering, so
 * they are visible throughout. Returns `undefined` for a node that binds
 * nothing, which is the overwhelming majority.
 *
 * `phase` selects the sites read: `'pre'` (the default) is the only phase a
 * RAW tree can answer for — the sites knowable before the canonical handler
 * reshapes the operands; `'post'` is authoritative on a canonical (or
 * structural) tree, and is what the free-variable walk and the rewrite walks
 * ask for a bound tree (`boundVariableNamesInOperand`, `binders.ts`).
 */
export function declaredBinders(
  expr: Expression,
  phase: 'pre' | 'post' = 'pre'
): DeclaredBinders | undefined {
  if (!isFunction(expr)) return undefined;

  const visibleFrom = new Map<string, number>();
  const clauseLocal = new Set<string>();

  if (expr.operator === 'Function') {
    // The PLURAL helper: a destructuring parameter (`((p, q)) => …`) binds one
    // name per pattern leaf, and a walk that missed them would treat a body
    // occurrence of `p` as free.
    for (let i = 1; i < expr.nops; i++)
      for (const n of functionLiteralParameterNames(expr.ops[i]))
        visibleFrom.set(n, 0);
    return visibleFrom.size === 0
      ? undefined
      : {
          visibleFrom,
          boundAt: visibleFrom,
          firstClause: Number.POSITIVE_INFINITY,
          clauseLocal,
        };
  }

  // A `MatchCase` binds the captures of its pattern in its guard and its
  // body (`matchCaseCaptureNames()`). The pattern is outside their scope:
  // a `Pin` in it reads the enclosing scope.
  const captures = matchCaseCaptureNames(expr);
  if (captures.length > 0) {
    const at = new Map<string, number>(captures.map((name) => [name, 1]));
    return { visibleFrom: at, boundAt: at, firstClause: 0, clauseLocal };
  }

  // A `Limit` that is not canonical writes its variable in its second
  // operand (`heldLimitVariable()`). The definition of `Limit` declares no
  // site: the canonical form binds the variable in a function literal.
  const variable = heldLimitVariable(expr);
  if (variable !== undefined) {
    const at = new Map([[variable, 1]]);
    return {
      visibleFrom: at,
      boundAt: at,
      firstClause: 1,
      clauseLocal: new Set([variable]),
      scopeEnd: 2,
    };
  }

  // The variables of a set-builder are in scope in both operands, except in the
  // domains (`outsidePartsAt()`).
  const names = setBuilderVariables(expr)?.names;
  if (names?.length) {
    const at = new Map(names.map((name) => [name, 0]));
    return {
      visibleFrom: at,
      boundAt: at,
      firstClause: Number.POSITIVE_INFINITY,
      clauseLocal: new Set(names),
    };
  }

  const sites = bindingSiteSelectorOf(expr);
  if (sites === undefined) return undefined;

  const boundAt = new Map<string, number>();
  let firstClause = Number.POSITIVE_INFINITY;
  for (const site of sites(expr.ops, phase)) {
    const sym = symbolAtSite(expr.ops, site.path);
    if (sym === undefined) continue;
    const from = siteVisibleFrom(site);
    const at = site.clauseLocal ? site.path[0] : 0;
    if (site.clauseLocal) {
      firstClause = Math.min(firstClause, site.path[0]);
      clauseLocal.add(sym.symbol);
    }
    visibleFrom.set(
      sym.symbol,
      Math.min(visibleFrom.get(sym.symbol) ?? from, from)
    );
    boundAt.set(sym.symbol, Math.min(boundAt.get(sym.symbol) ?? at, at));
  }
  return visibleFrom.size === 0
    ? undefined
    : {
        visibleFrom,
        boundAt,
        firstClause,
        clauseLocal,
        scopeEnd: expr.operator === 'Series' ? 2 : undefined,
        flatBounds: flatBounds(expr, firstClause, boundAt),
      };
}

/**
 * The names that the `MatchCase` node `expr` binds: the bare names of the
 * named wildcards of its pattern (`collectCaptures()`, `pattern-utils.ts`),
 * `k` for `_k`. An empty list for every other node, and for a call of a
 * user function named `MatchCase` (`isLibraryOperator()`).
 *
 * A `MatchCase` keeps its operands as written and has no scope, so
 * `boundVariableNames` (`binders.ts`) reads its names here. `Match` runs the
 * guard and the body as function literals whose parameters are the
 * captures (`buildCaseClosure()`, `match-dispatch.ts`), so an occurrence of
 * `k` in them denotes the capture. A walk that did not see the binding
 * replaced it: with `f = k ↦ Hold(Match(3, MatchCase(_k, k·x)))`, `f(5)`
 * gave `Hold(Match(3, MatchCase(_k, 5x)))`.
 */
export function matchCaseCaptureNames(expr: Expression): readonly string[] {
  if (expr.operator !== 'MatchCase' || !isFunction(expr)) return NO_CAPTURES;
  if (expr.nops !== 2 && expr.nops !== 3) return NO_CAPTURES;
  // A call of a user function named `MatchCase` binds nothing. The test
  // reads the current scope, so its answer is not cached.
  if (!isLibraryOperator(expr, 'MatchCase')) return NO_CAPTURES;
  let names = matchCaseCaptures.get(expr);
  if (names === undefined) {
    const found = collectCaptures(expr.ops[0]).map((c) => c.name);
    names = found.length === 0 ? NO_CAPTURES : found;
    matchCaseCaptures.set(expr, names);
  }
  return names;
}

const NO_CAPTURES: readonly string[] = [];

/** The names of `matchCaseCaptureNames()`, per node: the walks ask for them
 * at each visit of the node, and the operands of a node do not change. */
const matchCaseCaptures = new WeakMap<Expression, readonly string[]>();

/**
 * The name of the variable of the `Limit` node `expr`, when the node is not
 * canonical (a raw or structural node, held content) and writes its
 * variable after the formula: `Limit(f, x, a)`, `Limit(f, x, a, direction)`
 * and `Limit(f, To(x, a))`. `undefined` for every other node.
 *
 * The canonical form of such a node is `Limit(Function(f, x), a)`, whose
 * literal binds `x`. The node as written binds `x` in the same places: in
 * the formula and where it is written, and not in the point or the
 * direction, which read the enclosing `x` (`ownIndexClause()` for the point
 * of the `To` spelling, `DeclaredBinders.scopeEnd` for the operands after
 * the variable). `declaredBinders()` gives the variable as a clause-local
 * name, as the index of a `Sum` is, because the value of the limit is not a
 * function of `x`: the free-variable walk leaves `x` out and `subs()` keeps
 * it.
 *
 * The conditions are those of the canonical handler of `Limit`
 * (`library/calculus.ts`), read from the syntax. The formula is not a
 * `Function` literal: the parameter of a literal is the variable, and the
 * symbol after it is the point. The symbol is not a constant:
 * `Limit(1/x, Pi, 1)` is the limit at π from above. A user definition of
 * the name `Limit` binds nothing.
 *
 * When the formula does not contain the symbol (`Limit(t^2, x, 0)`, or
 * `Limit(G, x, 0)` with `G := sin(x)`), the canonical handler tells a
 * variable `x` from a point `x` (`Limit(Sin, x, 1)` is the limit of the sine
 * at the point `x`) with the type of the canonical formula. The node as
 * written reads that type from definitions (`limitFormulaIsNumeric()`).
 */
function heldLimitVariable(expr: Expression): string | undefined {
  if (!isFunction(expr, 'Limit') || (expr.isCanonical && !pendingFormula(expr)))
    return undefined;
  const [f, second] = expr.ops;
  if (f === undefined || isFunction(f, 'Function')) return undefined;
  const count = expr.ops.length;
  let variable: Expression & { symbol: string };
  if (
    count === 2 &&
    isFunction(second, 'To') &&
    second.ops.length === 2 &&
    isSymbol(second.op1)
  )
    variable = second.op1;
  else if ((count === 3 || count === 4) && isSymbol(second)) variable = second;
  else return undefined;
  const name = variable.symbol;
  if (!f.has(name) && limitFormulaIsNumeric(f) !== true) return undefined;
  // The symbol of a structural node keeps the definition it was boxed with,
  // which the canonical handler reads; a raw symbol has none, and its name
  // is read in the current scope.
  if (isConstantSymbol(variable)) return undefined;
  return isLibraryOperator(expr, 'Limit') ? name : undefined;
}

/**
 * Whether the canonical handler of `Limit` reads the formula `f` of
 * `Limit(f, x, a)`, which does not contain `x`, as an expression in the
 * variable `x` (`true`) or as a function whose point is `x` (`false`), or
 * `undefined` when the definitions do not tell.
 *
 * The handler takes `x` as the variable when the canonical formula does not
 * name a function (`limitOperandNamesFunction()`) and its type is unknown or
 * shares the type `number` in one direction. Here the type is read without
 * a canonical form, which a walk cannot make (it declares the symbols of
 * the formula in the current scope), by `definedType()`. When that type is
 * not known, the symbol stays free, as before the canonical form reads it.
 */
function limitFormulaIsNumeric(f: Expression): boolean | undefined {
  const type = definedType(f);
  if (type === undefined) return undefined;
  if (type === 'unknown') return true;
  if (isSubtype(type, 'function')) return false;
  return isSubtype(type, 'number') || isSubtype('number', type);
}

/**
 * The type of the formula `e` that is not canonical, read from definitions,
 * or `undefined` when they do not tell. A symbol or an operator of a
 * structural node keeps the definition it was boxed with; one of a raw node
 * is read in the current scope.
 *
 * - A parenthesized expression is the expression it holds.
 * - A symbol that names an operator (`Sin`) is a function. A macro is not
 *   read. Another symbol has the type of its definition (`unknown` with no
 *   definition).
 * - An application has the result of the signature of its operator when
 *   that result is numeric or has no value in common with `number`
 *   (`unknown` for an operator with no definition, or for a symbol of the
 *   type `function`), and an operator that gives a function value
 *   (`InverseFunction(Sin)`) gives a function. The type is not known when the
 *   result is broader (`any` for `If`), when an operand can be a collection
 *   (`Sin([0, 1])` broadcasts to a list), or when the operator is a symbol
 *   whose value is not a function (`c(t)` with `c := 5`, which the canonical
 *   form reads as a product).
 * - Another expression, a literal or a canonical expression, has its own
 *   type.
 *
 * Limitation: the `type` handler of an operator can give a narrower type
 * than the result of its signature, which is read instead. Both are
 * numeric for the arithmetic and the elementary functions.
 */
function definedType(e: Expression): Type | undefined {
  while (isFunction(e, 'Delimiter')) {
    let inner: Expression | undefined = e.op1;
    if (isFunction(inner, 'Sequence')) {
      if (inner.nops !== 1) return undefined;
      inner = inner.op1;
    }
    if (inner === undefined) return undefined;
    e = inner;
  }
  if (isSymbol(e)) {
    const { operator, value } = definitionsOf(e, e.symbol);
    if (operator !== undefined) return 'function';
    // A macro stands for its body, which the canonical form reads.
    if (value?.macro !== undefined) return undefined;
    return value?.type.type ?? 'unknown';
  }
  if (!isFunction(e) || e.isCanonical) return e.type.type;
  if (FUNCTION_VALUED_OPERATORS.has(e.operator)) return 'function';
  for (const op of e.ops) {
    const t = definedType(op);
    if (
      t === undefined ||
      (t !== 'unknown' && !isSubtype(t, 'number') && !isSubtype(t, 'boolean'))
    )
      return undefined;
  }
  const { operator, value } = definitionsOf(e, e.operator);
  if (operator !== undefined) {
    // A broad result (`any` for `If`) does not tell what the `type` handler
    // gives.
    const result = functionResult(operator.signature.type) ?? 'unknown';
    return result !== 'unknown' &&
      (isSubtype(result, 'number') ||
        e.engine.type(result).isDisjointFrom('number'))
      ? result
      : undefined;
  }
  if (value === undefined) return 'unknown';
  const head = value.type.type;
  if (head === 'unknown' || !isSubtype(head, 'function')) return undefined;
  return functionResult(head) ?? 'unknown';
}

/**
 * The definitions of the name `name` of the symbol or operator of `e`: the
 * definition that `e` keeps when it is bound (a structural node), or the
 * definition of `name` in the current scope (a raw node).
 */
function definitionsOf(
  e: Expression,
  name: string
): {
  operator: BoxedOperatorDefinition | undefined;
  value: BoxedValueDefinition | undefined;
} {
  const operator = e.operatorDefinition;
  const value = e.valueDefinition;
  if (operator !== undefined || value !== undefined) return { operator, value };
  const def = e.engine.lookupDefinition(name);
  return {
    operator: isOperatorDef(def) ? def.operator : undefined,
    value: isValueDef(def) ? def.value : undefined,
  };
}

/**
 * Is `name`, bound by `binders`, in scope in operand `operandIndex`? A name
 * `binders` does not list is not bound by this node at all (`false`); a
 * clause-local name is in scope from the operand it is visible from (its own
 * clause, or the first clause of an unordered run: `Sum`, `Product`) onward
 * and in every operand before the first clause (the body); any other bound
 * name is in
 * scope throughout. No name is in scope from the operand
 * `DeclaredBinders.scopeEnd` on.
 */
export function binderBoundAt(
  binders: DeclaredBinders | undefined,
  name: string,
  operandIndex: number
): boolean {
  const from = binders?.visibleFrom.get(name);
  if (from === undefined) return false;
  if (binders!.scopeEnd !== undefined && operandIndex >= binders!.scopeEnd)
    return false;
  if (binders!.flatBounds?.get(operandIndex) === name) return false;
  return operandIndex < binders!.firstClause || from <= operandIndex;
}

/**
 * The names that the set-builder `expr` binds (`names`), and the paths of
 * the domains of their memberships (`domains`), or `undefined` when `expr`
 * is not a set-builder. A set-builder is a `Set` of the library, of two
 * operands, a body and a specification. The names are bound in both operands, except in the
 * domains: the evaluator reads the domain `S` of `Element(v, S)` in the
 * enclosing scope, before it gives `v` the values of `S`, so in
 * `{x² | x ∈ 1..x}` the `x` of the upper bound `x` is free. A path is
 * relative to the operands of `expr` (`[1, 1]` is the domain of the
 * specification `Element(v, S)`), as a `BindingSite` path is.
 *
 * - `Set(body, Element(v, S, …))` binds `v` when the body reads `v`:
 *   `{x² | x ∈ ℤ}` in the spelling of the big operators. When the body does
 *   not read `v`, the node is the literal set of two elements (`{y, x ∈ S}`)
 *   and binds nothing. This is the rule of the evaluator
 *   (`parseSetComprehension()`, `library/collections.ts`).
 * - `Set(body, Condition(c))` uses the rule of the LaTeX parser
 *   (`setBuilder()`, `latex-syntax/dictionary/definitions-sets.ts`). The
 *   variable is the body when the body is a symbol (`{x | x > 0}`), or the
 *   symbol `v` of a body `Element(v, S)` (`{x ∈ ℤ | x > 0}`). Otherwise the
 *   variables are the symbols `v` of the memberships `Element(v, S)` of `c`,
 *   at its top level or in a conjunction, that the body reads:
 *   `{x + y | x ∈ ℤ, y ∈ ℤ}` binds `x` and `y`, and in `{2k | k ∈ ℤ,
 *   a ∈ S}` the `a` stays free.
 *
 * The free-variable walk (`getReferences()`, `abstract-boxed-expression.ts`)
 * and `subs()` (`subsBinderView()`, `boxed-function.ts`) both read the bound
 * names with this function, so that `subs()` replaces exactly the
 * occurrences that the walk reports as free.
 */
export function setBuilderVariables(
  expr: Expression
): { names: string[]; domains: number[][] } | undefined {
  if (!isFunction(expr, 'Set') || expr.nops !== 2) return undefined;
  return isLibraryOperator(expr)
    ? setBuilderParts(expr.op1, expr.op2)
    : undefined;
}

/** Whether `x` is written parentheses around an expression. The canonical form
 * keeps other delimiters, such as those of `[x]`. */
export function isWrittenParentheses(
  x: Expression | undefined
): x is Expression & FunctionInterface {
  if (!isFunction(x, 'Delimiter') || x.nops === 0) return false;
  const delimiters = x.ops[1];
  return !isString(delimiters) || /^(\(.*\))?$/.test(delimiters.string);
}

/** `setBuilderVariables()` for the operands `body` and `spec` of a `Set` of the
 * library. */
export function setBuilderParts(
  body: Expression,
  spec: Expression
): { names: string[]; domains: number[][] } | undefined {
  const name = (x: Expression | undefined): string | undefined => {
    if (isWrittenParentheses(x)) return name(x.op1);
    return isSymbol(x) && x.symbol !== 'Nothing' ? x.symbol : undefined;
  };
  if (isFunction(spec, 'Element')) {
    const v = name(spec.op1);
    return v !== undefined && body.has(v)
      ? { names: [v], domains: [[1, 1]] }
      : undefined;
  }
  if (!isFunction(spec, 'Condition')) return undefined;
  // With a body `Element(v, S)`, the condition is a filter that reads each
  // element: a membership in it is not a domain.
  if (isFunction(body, 'Element') && name(body.op1) !== undefined)
    return { names: [name(body.op1)!], domains: [[0, 1]] };
  // A symbol body is the variable, and the domain of its memberships in the
  // condition reads the enclosing scope (`{x | x ∈ 1..x}`), as for another
  // body. A symbol body reads no other name, so no other membership adds a
  // variable.
  const names: string[] = name(body) === undefined ? [] : [name(body)!];
  const domains: number[][] = [];
  const memberships = (c: Expression | undefined, path: number[]): void => {
    if (isFunction(c, 'Element')) {
      const v = name(c.op1);
      if (v === undefined || !body.has(v)) return;
      if (!names.includes(v)) names.push(v);
      domains.push([...path, 1]);
    } else if (isFunction(c, 'And'))
      c.ops.forEach((op, k) => memberships(op, [...path, k]));
    else if (isWrittenParentheses(c)) memberships(c.op1, [...path, 0]);
  };
  memberships(spec.op1, [1, 0]);
  return { names, domains };
}

/**
 * Whether the target of an `Assign`, `Declare` or `DefineFunction` operand of
 * `expr` is a local of `expr`. Only a `Block` has locals: in
 * `If(z > 0, Assign(z, 5), Assign(z, 6))` the `z` of the condition is the
 * `z` of the enclosing scope, and the assignments write to it.
 */
export function bindsStatementTargets(expr: Expression): boolean {
  return isFunction(expr) && expr.operator === 'Block';
}

/**
 * The operators whose implicit form (`Limit(f, a)`, `NLimit(f, a)`,
 * `ND(f, a)`, `NIntegrate(f, a, b)`) chooses its variable from the symbols
 * of its formula (`canonicalImplicitLimitFunction()`, `library/calculus.ts`).
 */
const IMPLICIT_LIMIT_OPERATORS: ReadonlySet<string> = new Set([
  'Limit',
  'NLimit',
  'ND',
  'NIntegrate',
]);

/**
 * The operators whose application gives a function value, as a raw operand
 * shows them (`isRawFunctionValuedApplication()` and
 * `isQualifiedProtocolMember()`, `function-utils.ts`).
 */
const FUNCTION_VALUED_OPERATORS: ReadonlySet<string> = new Set([
  'InverseFunction',
  'Derivative',
  'Composition',
  'Field',
]);

/**
 * The names that the calculus node `expr` binds in its first operand
 * without naming them, or `undefined` when there is none: the variables of
 * the definite limits of an `Integrate` that name none
 * (`implicitIntegralVariables()`), and the variable of the implicit form of
 * `Limit`, `NLimit`, `ND` and `NIntegrate` when the node is not canonical
 * (`implicitLimitVariable()`). `candidatesOf` gives the candidates of a
 * formula (`implicitVariableCandidates()`), unsorted.
 */
export function implicitFormulaVariables(
  expr: Expression,
  candidatesOf?: (formula: Expression) => string[]
): ReadonlySet<string> | undefined {
  if (isFunction(expr, 'Integrate'))
    return implicitIntegralVariables(expr, candidatesOf);
  const name = implicitLimitVariable(
    expr,
    candidatesOf ??
      (expr.operator === 'Limit'
        ? implicitVariableCandidatesAsWritten
        : implicitVariableCandidates)
  );
  return name === undefined ? undefined : new Set([name]);
}

/**
 * The variables, in order, that the non-canonical calculus node `expr`
 * chooses from its formula when it writes no variable, or `undefined` when
 * there is none: the variable of the implicit form of `Limit`, `NLimit`,
 * `ND` and `NIntegrate` (`implicitLimitVariable()`), and the first
 * candidates of the integrand of an `Integrate` whose limits name no
 * variable, one for each limit, as the canonical form chooses them
 * (`implicitLiteralParameters()`, `library/integrate.ts`). The variable of an
 * indefinite limit is in the list, although the node does not bind it
 * (`implicitIntegralVariables()`). An `Integrate` with fewer candidates than
 * limits, and a user definition of `Integrate`, give `undefined`.
 *
 * `subs()` reads it to keep the variables of such a node when a
 * replacement changes the candidates of its formula
 * (`writeImplicitVariables()`).
 */
export function implicitFormulaParameters(
  expr: Expression
): string[] | undefined {
  return implicitFormulaChoice(expr)?.names;
}

function implicitFormulaChoice(expr: Expression):
  | {
      names: string[];
      limits?: {
        index?: Expression;
        lower?: Expression;
        upper?: Expression;
      }[];
    }
  | undefined {
  if (isFunction(expr, 'Integrate')) {
    const implicit = implicitIntegralNames(
      expr,
      implicitVariableCandidatesAsWritten
    );
    if (
      implicit?.fromFormula !== true ||
      implicit.names.length < implicit.limits.length
    )
      return undefined;
    // `fromFormula` holds only when every limit is read (`integralLimitParts()`):
    // the filter only narrows the type.
    const limits = implicit.limits.filter((l) => l !== undefined);
    return { names: implicit.names.slice(0, limits.length), limits };
  }
  const name = implicitLimitVariable(
    expr,
    expr.operator === 'Limit'
      ? implicitVariableCandidatesAsWritten
      : implicitVariableCandidates
  );
  return name === undefined ? undefined : { names: [name] };
}

/**
 * The node `expr` with the variables that it chooses from its formula
 * (`implicitFormulaParameters()`) written, in the form `form`, or
 * `undefined` when it chooses none. The formula of a `Limit`, `NLimit`, `ND`
 * or `NIntegrate` becomes the function literal of its variable, as the
 * canonical form holds it: `Limit(y·z, 1)` gives
 * `Limit(Function(y·z, y), 1)`. So does the integrand of an `Integrate`
 * whose limits are all definite: `Integrate(y·z, Limits(Nothing, 0, 1))`
 * gives `Integrate(Function(y·z, y), Limits(Nothing, 0, 1))`, and the
 * literal binds its variables in the integrand only, as the node does.
 *
 * The variable of an indefinite limit is free (the value of the node is a
 * function of it), and a literal would bind it: each limit of an
 * `Integrate` with an indefinite limit names its variable instead,
 * `Integrate(y·z, Limits(y, Nothing, Nothing))`. A named variable is bound
 * in the bounds of the later limits too, so the node is not written
 * (`undefined`) when a bound reads the variable of an earlier limit:
 * `Integrate(x·y, Limits(Nothing, 0, 1), Limits(Nothing, x, Nothing))`. A
 * bound that reads the variable of its own limit reads the enclosing value
 * in the two forms.
 */
export function writeImplicitVariables(
  expr: Expression,
  form: 'raw' | 'structural'
): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const choice = implicitFormulaChoice(expr);
  if (choice === undefined) return undefined;
  const ce = expr.engine;
  const symbol = (name: string) => ce.symbol(name, { canonical: false });
  const literal = () =>
    ce.function(
      'Function',
      [expr.ops[0], ...choice.names.map((name) => symbol(name))],
      { form }
    );
  if (choice.limits === undefined)
    return ce.function(expr.operator, [literal(), ...expr.ops.slice(1)], {
      form,
    });
  const absent = (x: Expression | undefined) =>
    x === undefined || isSymbol(x, 'Nothing');
  if (choice.limits.every((l) => !absent(l.lower) || !absent(l.upper)))
    return ce.function('Integrate', [literal(), ...expr.ops.slice(1)], {
      form,
    });
  // The bounds of a limit read the enclosing value of its own variable, and
  // are in the scope of the variables of the earlier limits only.
  if (
    choice.limits.some((l, i) =>
      [l.lower, l.upper].some(
        (b) => b !== undefined && choice.names.slice(0, i).some((n) => b.has(n))
      )
    )
  )
    return undefined;
  const limits = choice.limits.map((l, i) =>
    ce.function(
      'Limits',
      [
        symbol(choice.names[i]),
        l.lower ?? symbol('Nothing'),
        l.upper ?? symbol('Nothing'),
      ],
      { form }
    )
  );
  return ce.function('Integrate', [expr.ops[0], ...limits], { form });
}

/**
 * The variable of the implicit form of `Limit`, `NLimit`, `ND` or
 * `NIntegrate` when the node `expr` is not canonical (a raw or structural
 * node, held content), or `undefined`.
 *
 * The canonical form of `Limit(sin(y)/y, 0)` is
 * `Limit(Function(sin(y)/y, y), 0)`: its variable is the first candidate of
 * the formula in sorted order (`implicitVariableCandidates()`), and the
 * literal binds it in the formula only. The node as written binds the same
 * name in its first operand, so that the free-variable walk and `subs()`
 * read the two forms the same way: `subs({y: 3})` keeps the `y` of the
 * formula, and replaces a `y` written in the point.
 *
 * A parenthesized formula is read as the expression it holds. There is no
 * variable for a formula that is a `Function` literal (it names
 * its own parameters), a lone symbol (it names a function, or holds a
 * formula that the evaluate handler reads), an operand that denotes a
 * function (`Derivative(Sin, n)`, `FUNCTION_VALUED_OPERATORS`), or a formula
 * with a free anonymous slot (`_`), and for a formula with no candidate.
 * Limitation: a `Field` that is not a protocol member (`r.x` with `r` of
 * unknown type) binds no name here, where the canonical form binds the
 * first candidate (`r`); its symbols stay free. A `Limit` that
 * writes its variable (`Limit(f, To(x, a))`, `Limit(f, x, a)`) is read by
 * `heldLimitVariable()`. When the symbol after the formula of
 * `Limit(f, x, a)` is not in `f` and is not a constant, the canonical
 * handler tells a variable from a point with the type of the canonical
 * formula, which the syntax does not give: the node then has no variable
 * here, and the symbols of `f` stay free. A user definition of one of these
 * names binds nothing.
 *
 * Limitation, as for `implicitIntegralVariables()`: the candidates are read
 * from the formula as written, and the canonical form reads them from the
 * canonical formula. The two differ when canonicalization removes a
 * candidate (`0·x + y`).
 */
function implicitLimitVariable(
  expr: Expression,
  candidatesOf: (formula: Expression) => string[]
): string | undefined {
  if (
    !isFunction(expr) ||
    (expr.isCanonical && !pendingFormula(expr)) ||
    !IMPLICIT_LIMIT_OPERATORS.has(expr.operator)
  )
    return undefined;
  const second = expr.ops[1];
  let f: Expression | undefined = expr.ops[0];
  if (f === undefined || second === undefined) return undefined;
  // A parenthesized formula is the expression it holds, and a sequence of
  // one expression is that expression, as in the canonical handler. A
  // sequence of several expressions keeps the literal of
  // `canonicalFunctionLiteral()`, which binds every unknown: it is not read
  // here.
  while (isFunction(f, 'Delimiter')) {
    let inner: Expression | undefined = f.op1;
    if (isFunction(inner, 'Sequence')) {
      if (inner.nops !== 1) return undefined;
      inner = inner.op1;
    }
    if (inner === undefined) return undefined;
    f = inner;
  }
  if (isFunction(f, 'Function') || (isSymbol(f) && expr.operator !== 'Limit'))
    return undefined;
  // An operand that denotes a function (`Derivative(Sin, n)`) is kept by the
  // canonical form as a function value, which binds no symbol of it
  // (`canonicalFunctionLiteral()`). It is recognized from its operator, as
  // for a raw operand there; a `Field` can be a protocol member, and binds
  // nothing here either.
  if (FUNCTION_VALUED_OPERATORS.has(f.operator)) return undefined;
  if (expr.operator === 'Limit') {
    if (
      expr.nops === 2 &&
      isFunction(second, 'To') &&
      (isSymbol(second.op1) || isForcedOperand(second.op1))
    )
      return undefined;
    if (
      (expr.nops === 3 || expr.nops === 4) &&
      (isForcedOperand(second) ||
        (isSymbol(second) && !isConstantSymbol(second)))
    )
      return undefined;
  }
  if (freeAnonymousSlots(f).size > 0) return undefined;
  if (!isLibraryOperator(expr, expr.operator)) return undefined;
  return candidatesOf(f).sort()[0];
}

/**
 * Is the symbol `x` a constant (`Pi`)? The symbol of a structural node keeps
 * the definition it was boxed with; a raw symbol has none, and its name is
 * read in the current scope.
 */
function isConstantSymbol(x: Expression & { symbol: string }): boolean {
  const bound = x.valueDefinition;
  if (bound !== undefined) return bound.isConstant === true;
  const def = x.engine.lookupDefinition(x.symbol);
  return isValueDef(def) && def.value.isConstant === true;
}

/**
 * The variables that the DEFINITE limits of the `Integrate` node `expr`
 * bind without naming them (`Limits(Nothing, a, b)`, from `\int_a^b f` with
 * no `dx`). `undefined` when there is none.
 *
 * The canonical form writes these variables in the limits
 * (`nameIntegralLimits()`), except the one of an integrand that is a single
 * name. This reads the rule for the forms that are not canonical: the limits
 * that name no variable take, in order, the parameters of the function literal
 * of the integrand that no named limit uses. A bare-symbol integrand is the
 * variable of the first such limit, unless it is not a candidate
 * (`isImplicitVariableCandidate()`): a function name, a constant such as `Pi`,
 * a library symbol, or a symbol that cannot hold a number. These variables are
 * bound in the integrand only: in `Integrate(Function(x·y, x), Limits(Nothing,
 * 0, 1))`, `x` is bound and `y` is free, as in the form with `Limits(x, 0, 1)`.
 * The variable of an indefinite limit (`Limits(Nothing, Nothing, Nothing)`) is
 * not bound (`indefiniteIntegralVariables`).
 *
 * A non-canonical `Integrate` whose integrand is neither a function literal
 * nor a symbol, and whose limits name no variable, binds the variables that
 * its canonical form would choose: the candidates of the integrand in sorted
 * order (`implicitVariableCandidatesAsWritten()`). So `subs()` replaces the same
 * symbols in the two forms.
 */
function implicitIntegralVariables(
  expr: Expression,
  candidatesOf: (
    integrand: Expression
  ) => string[] = implicitVariableCandidatesAsWritten
): ReadonlySet<string> | undefined {
  const implicit = implicitIntegralNames(expr, candidatesOf);
  if (implicit === undefined) return undefined;
  const { names, limits } = implicit;
  let result: Set<string> | undefined;
  let position = 0;
  for (const l of limits) {
    if (l === undefined || !isAbsent(l.index)) continue;
    const name = names[position];
    position += 1;
    if (name === undefined) break;
    if (isAbsent(l.lower) && isAbsent(l.upper)) continue;
    (result ??= new Set()).add(name);
  }
  return result;
}

/** Is `x` an absent part of a limit: `undefined` or `Nothing`? */
function isAbsent(x: Expression | undefined): boolean {
  return x === undefined || isSymbol(x, 'Nothing');
}

/** The index and the bounds of a limit of an integral. */
type IntegralLimitParts = {
  index?: Expression;
  lower?: Expression;
  upper?: Expression;
};

/**
 * The index and the bounds of the limit `l` of an integral, as
 * `canonicalLimits()` (`library/utils.ts`) reads them. A canonical limit is
 * `Limits(index, lower, upper)`. A non-canonical `Integrate` holds its limits
 * as written: `Limits(0, 1)` (no index), `Limits(x)` (no bound), the
 * `Tuple(index, lower, upper)` of the LaTeX parser (`\int_0^1 xy` parsed with
 * `form: 'raw'`), a parenthesized tuple, or `Range(0, 1)`. `undefined` for
 * another spelling of a limit (a flat `x, 0, 1`), which is not read here.
 */
function integralLimitParts(l: Expression): IntegralLimitParts | undefined {
  if (isFunction(l, 'Range')) return { lower: l.op1, upper: l.op2 };
  const ops =
    parenthesizedTupleOperands(l) ??
    (isFunction(l) &&
    ['Limits', 'Tuple', 'Triple', 'Pair', 'Single', 'Hold'].includes(l.operator)
      ? l.ops
      : undefined);
  if (ops === undefined || ops.length === 0 || ops.length > 3) return undefined;
  const indexOf = (x: Expression): Expression =>
    isFunction(x, 'Hold') && x.op1 !== undefined ? x.op1 : x;
  const [a, b, c] = ops;
  if (ops.length === 1) return { index: indexOf(a) };
  if (ops.length === 3) return { index: indexOf(a), lower: b, upper: c };
  if (isSymbol(a) || isFunction(a, 'Hold'))
    return { index: indexOf(a), upper: b };
  return { lower: a, upper: b };
}

/**
 * The operands `ops` of an `Integrate` call, before they are made canonical,
 * where each limit that names no variable names the parameter of the function
 * literal `ops[0]` that it takes (`implicitIntegralNames()`):
 * `Integrate(Function(x·y, x, y), Limits(Nothing, 0, 1), Limits(y, 0, x))`
 * gives `Limits(x, 0, 1)`. The scope of the integral then binds each variable
 * as it binds a written one, also in the bounds.
 *
 * The operands are returned as they are when the integrand is not a function
 * literal (its variables are chosen from its canonical body, in the `canonical`
 * handler of `Integrate`), when a parameter is not a name, and when an operand
 * is not a limit. A limit with no parameter left stays as written.
 */
export function nameIntegralLimits(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  let f: Expression | undefined = ops[0];
  while (isFunction(f, 'Delimiter')) f = f.op1;
  if (!isFunction(f, 'Function')) return ops;
  if (f.ops.slice(1).some((p) => functionLiteralParameterName(p) === ''))
    return ops;
  // The flat spelling `x, 0, 1` is one limit of several operands.
  const limits: IntegralLimitParts[] = [];
  const written: ReadonlyArray<Expression>[] = [];
  for (let i = 1; i < ops.length; i += written.at(-1)!.length) {
    const op = ops[i];
    if (isSymbol(op)) {
      const span = flatLimitsSpan(ops, i);
      const [lower, upper] =
        span === 3 ? [ops[i + 1], ops[i + 2]] : [undefined, ops[i + 1]];
      limits.push(span === 1 ? { index: op } : { index: op, lower, upper });
      written.push(ops.slice(i, i + span));
      continue;
    }
    const parts = integralLimitParts(op);
    if (parts === undefined) return ops;
    limits.push(parts);
    written.push([op]);
  }
  if (!limits.some((l) => isAbsent(l.index))) return ops;
  // The function of one variable and its bounds: `integrate(x => e, 0, 1)`.
  const [{ lower, upper }] = limits;
  if (
    limits.length === 1 &&
    f.nops === 2 &&
    !isAbsent(lower) &&
    !isAbsent(upper)
  )
    return [ops[0], lower!, upper!];
  const ce = f.engine;
  const symbol = (name: string) => ce.symbol(name, { canonical: false });
  const parameters = parametersNoLimitNames(f, limits);
  // A bound is an argument, so the `x` in it is not the parameter `x` of the function:
  // the parameter has another name in `Integrate((x, y) => x*y, (0, 1), (0, x))`.
  // Where the call names a variable, a bound is a formula in the variables before it.
  const unnamed = limits.flatMap((l, i) => (isAbsent(l.index) ? [i] : []));
  const taken = parameters.filter(
    (name, k) =>
      unnamed.length === limits.length &&
      limits
        .slice((unnamed[k] ?? limits.length) + 1)
        .some((l) => l.lower?.has(name) || l.upper?.has(name))
  );
  const fresh = new Map(
    taken.map((name) => [name, ce.temporaryName(name, ...ops)])
  );
  const names = parameters.map((name) => fresh.get(name) ?? name);
  return [
    fresh.size === 0 ? ops[0] : withParametersRenamed(f, fresh),
    ...limits.flatMap((l, i) => {
      const name = isAbsent(l.index) ? names.shift() : undefined;
      if (name === undefined) return written[i];
      return ce._fn(
        'Limits',
        [
          symbol(name),
          l.lower ?? symbol('Nothing'),
          l.upper ?? symbol('Nothing'),
        ],
        { canonical: written[i].every((op) => op.isCanonical) }
      );
    }),
  ];
}

/** The function literal `f` with its parameters `names` renamed. */
function withParametersRenamed(
  f: Expression & FunctionInterface,
  names: ReadonlyMap<string, string>
): Expression {
  const symbols = Object.fromEntries(
    [...names].map(([from, to]) => [
      from,
      f.engine.symbol(to, { canonical: false }),
    ])
  );
  const ops = f.ops.map((x) => x.subs(symbols, { canonical: false }));
  const renamed = f.engine._fn('Function', ops, { canonical: false });
  return f.isCanonical ? renamed.canonical : renamed;
}

/** The names of the parameters of the function literal `f` that none of the
 * limits `limits` names, in order: the limits that name no variable take them. */
function parametersNoLimitNames(
  f: Expression & { ops: ReadonlyArray<Expression> },
  limits: ReadonlyArray<IntegralLimitParts | undefined>
): string[] {
  const named = new Set<string>();
  for (const l of limits) if (isSymbol(l?.index)) named.add(l.index.symbol);
  return f.ops
    .slice(1)
    .map((p) => functionLiteralParameterName(p))
    .filter((name) => name !== '' && !named.has(name));
}

/**
 * The names that the limits of the `Integrate` node `expr` that name no
 * variable take, in order, with the parts of each limit, as
 * `implicitIntegralVariables()` reads them, or `undefined` when there is
 * none. `fromFormula` is `true` when the names are the sorted candidates of
 * an integrand that is neither a function literal nor a symbol (a
 * non-canonical node).
 */
function implicitIntegralNames(
  expr: Expression,
  candidatesOf: (integrand: Expression) => string[]
):
  | {
      names: string[];
      limits: (
        | { index?: Expression; lower?: Expression; upper?: Expression }
        | undefined
      )[];
      fromFormula: boolean;
    }
  | undefined {
  if (!isFunction(expr, 'Integrate')) return undefined;
  const f = expr.ops[0];
  if (f === undefined || expr.nops < 2) return undefined;
  const absent = isAbsent;
  const limits = expr.ops.slice(1).map(integralLimitParts);
  const named = new Set<string>();
  for (const l of limits) {
    const index = l?.index;
    if (isSymbol(index) && !absent(index)) named.add(index.symbol);
  }
  let names: string[];
  if (isFunction(f, 'Function')) names = parametersNoLimitNames(f, limits);
  else if (isSymbol(f) && !named.has(f.symbol)) {
    // A single name supplies the formula. The variable is chosen only
    // after that read, so subs() can replace the name up to that point.
    if (pendingFormula(expr) || !expr.isCanonical) return undefined;
    // The same rule as `implicitVariableCandidates()`: an operator name, a
    // constant (`Pi`), a library symbol and a symbol that cannot hold a
    // number are not variables.
    if (!isImplicitVariableCandidate(f.engine, f.symbol, false))
      return undefined;
    names = [f.symbol];
  } else if (
    !expr.isCanonical &&
    limits.every((l) => l !== undefined && absent(l.index)) &&
    freeAnonymousSlots(f).size === 0 &&
    isLibraryOperator(expr, 'Integrate')
  ) {
    // A non-canonical `Integrate` holds its integrand as written
    // (`Integrate(x·y, Limits(Nothing, 0, 1))`), not as a function literal.
    // When no limit names a variable, the canonical form makes the literal
    // from the candidates of the integrand in sorted order, one for each
    // limit (`implicitLiteralParameters()` in `library/integrate.ts`). The
    // same candidates are bound here, so that `subs()` and the free
    // variables of the non-canonical form agree with those of the canonical
    // form: `subs({x: 3})` keeps the `x` of `x·y`. A body with a free
    // anonymous slot (`_`, read by `freeAnonymousSlots()`, the walk that the
    // canonical form uses) keeps the slots as the parameters of its literal,
    // and binds no symbol here. A slot that a nested literal or a `Pipe`
    // stage binds is not free and does not change the choice. A user
    // definition of `Integrate` binds nothing, as for `Limit`
    // (`implicitLimitVariable()`).
    //
    // Limitation: the candidates are read from the body as written, and the
    // canonical form reads them from the canonical body. The two differ when
    // canonicalization removes a candidate: in `0·2·x + y`, the raw form
    // binds `x` and the canonical form binds `y`, so `subs({y: 3})` gives
    // the integral 3 for the raw form and 1/2 for the canonical form. No
    // other choice from the written body is correct for both `x·y` and
    // `0·2·x + y`: binding every candidate keeps the free `y` of `x·y` from
    // `subs()`, and binding none is the defect that this branch removes.
    // Reading the canonical body would need a canonicalization, which
    // declares symbols in the current scope.
    return { names: candidatesOf(f).sort(), limits, fromFormula: true };
  } else return undefined;
  return { names, limits, fromFormula: false };
}

/**
 * The variables of an INDEFINITE integral among the clauses of `expr`: the
 * symbol of a `Limits` operand of an `Integrate` whose two bounds are absent
 * or `Nothing` (`Limits(x, Nothing, Nothing)`), and a symbol operand after
 * the integrand (`Integrate(f, x)`). `undefined` when there is none.
 *
 * Such a variable is NOT bound by the integral, although the integral
 * declares it in its own scope: the value of an indefinite integral is a
 * function of it (`∫ a·x dx = a·x²/2`), as the value of `D(f, x)` is. So the
 * free-variable walk reports it free and `subs()` replaces it.
 *
 * An indefinite limit that names no variable
 * (`Limits(Nothing, Nothing, Nothing)`) has the variable that the
 * evaluation integrates in (`implicitIndefiniteVariables()`).
 */
export function indefiniteIntegralVariables(
  expr: Expression
): ReadonlySet<string> | undefined {
  if (!isFunction(expr) || expr.operator !== 'Integrate') return undefined;
  const absent = (x: Expression | undefined): boolean =>
    x === undefined || isSymbol(x, 'Nothing');
  let result: Set<string> | undefined;
  expr.ops.forEach((op, i) => {
    if (i === 0) return;
    let name: string | undefined;
    if (isSymbol(op)) name = op.symbol;
    else if (
      isFunction(op, 'Limits') &&
      isSymbol(op.op1) &&
      !absent(op.op1) &&
      absent(op.ops[1]) &&
      absent(op.ops[2])
    )
      name = op.op1.symbol;
    if (name !== undefined) (result ??= new Set()).add(name);
  });
  for (const name of implicitIndefiniteVariables(expr))
    (result ??= new Set()).add(name);
  return result;
}

/**
 * The variables of the indefinite limits of the `Integrate` node `expr`
 * that name no variable (`Limits(Nothing, Nothing, Nothing)`), in any form.
 * Such a limit has the variable that the evaluation integrates in: the
 * limits that name no variable take, in order, the parameters of the
 * function literal of the integrand that no named limit uses
 * (`implicitIntegralNames()`). The canonical form names it
 * (`nameIntegralLimits()`), so this reads the other forms. In
 * `Integrate(Function(y·z, y), Limits(Nothing, Nothing, Nothing))`, the
 * variable is `y`, so `subs({y: b})` gives the antiderivative at `b`, as
 * for `Integrate(y·z, y)`.
 *
 * A non-canonical integrand that is neither a literal nor a symbol
 * (`Integrate(y·z, Limits(Nothing, Nothing, Nothing))` in the raw form)
 * gives no variable here: `subs()` writes the variable of its canonical
 * form in each limit first (`writeImplicitVariables()`).
 *
 * There is no variable either, so that no name is read wrongly, when a
 * clause has a spelling that `implicitIntegralNames()` does not read (a flat
 * `x, 0, 1`, whose `x` is a named variable), when a parameter of the literal
 * is not a name (a destructuring pattern, for which the evaluation chooses
 * no variable), and for a user definition of `Integrate`, which binds
 * nothing.
 */
function implicitIndefiniteVariables(expr: Expression): string[] {
  if (!isFunction(expr, 'Integrate') || !isLibraryOperator(expr, 'Integrate'))
    return [];
  const f = expr.ops[0];
  if (
    isFunction(f, 'Function') &&
    f.ops.slice(1).some((p) => functionLiteralParameterName(p) === '')
  )
    return [];
  const implicit = implicitIntegralNames(expr, () => []);
  if (
    implicit === undefined ||
    implicit.fromFormula ||
    implicit.limits.some((l) => l === undefined)
  )
    return [];
  const result: string[] = [];
  let position = 0;
  for (const l of implicit.limits) {
    if (l === undefined || !isAbsent(l.index)) continue;
    const name = implicit.names[position];
    position += 1;
    if (name === undefined) break;
    if (isAbsent(l.lower) && isAbsent(l.upper)) result.push(name);
  }
  return result;
}

/**
 * The variables of the indefinite integrals of the `Integrate` node `expr`,
 * which is not canonical (held content), read from its syntax with the
 * rules of `canonicalLimitsSequence()` and `canonicalLimits()`
 * (`library/utils.ts`), without canonicalizing any operand. A clause is a
 * `Limits`, `Tuple`, `Triple`, `Pair`, `Single` or `Hold` of at most three
 * operands, a parenthesized tuple of one to three operands, or a flat span of operands
 * that starts with a symbol (`flatLimitsSpan()`). The variable of a clause
 * is its first operand, with one `Hold` around it removed. The integral is
 * indefinite in the variable when the clause has no bounds, or when both of
 * its bounds are `Nothing`. A `Range` clause has no variable, and an
 * operand that is not a clause is ignored: the canonical form makes it an
 * `incompatible-type` error, which binds no variable.
 * `undefined` when there is no such variable.
 *
 * For example, `Integrate(k, Single(k))`, `Integrate(k, Tuple(Hold(k)))`
 * and `Integrate(k, k)` are indefinite in `k`, and `Integrate(k, k, 0, 1)`
 * is a definite integral, which binds `k`.
 */
function heldIndefiniteIntegralVariables(
  expr: Expression
): ReadonlySet<string> | undefined {
  if (!isFunction(expr, 'Integrate')) return undefined;
  const absent = (x: Expression | undefined): boolean =>
    x === undefined || isSymbol(x, 'Nothing');
  const unhold = (x: Expression | undefined): Expression | undefined =>
    isFunction(x, 'Hold') ? x.op1 : x;
  // The variable of the clause whose operands are `ops`, as
  // `canonicalLimits()` reads it, when the clause has no bounds.
  const variable = (ops: ReadonlyArray<Expression>): string | undefined => {
    let index: Expression | undefined;
    if (ops.length === 1) {
      // `canonicalLimits()` removes each `Hold` around a single operand.
      index = ops[0];
      while (isFunction(index, 'Hold')) index = index.op1;
    } else if (ops.length === 2) {
      if (!absent(ops[1])) return undefined;
      index = unhold(
        isFunction(ops[0], 'Hold') || isSymbol(ops[0]) ? ops[0] : undefined
      );
      index = unhold(index);
    } else if (ops.length === 3) {
      if (!absent(ops[1]) || !absent(ops[2])) return undefined;
      index = unhold(ops[0]);
    }
    return isSymbol(index) && index.symbol !== 'Nothing'
      ? index.symbol
      : undefined;
  };
  const clauses = expr.ops.slice(1);
  let result: Set<string> | undefined;
  const add = (name: string | undefined) => {
    if (name !== undefined) (result ??= new Set()).add(name);
  };
  for (let i = 0; i < clauses.length; i++) {
    const op = clauses[i];
    const tuple = parenthesizedTupleOperands(op);
    if (tuple !== undefined) {
      if (tuple.length >= 1 && tuple.length <= 3) add(variable(tuple));
    } else if (
      isFunction(op) &&
      ['Limits', 'Tuple', 'Triple', 'Pair', 'Single', 'Hold'].includes(
        op.operator
      )
    ) {
      if (op.nops <= 3) add(variable(op.ops));
    } else if (isSymbol(op)) {
      const span = flatLimitsSpan(clauses, i);
      add(variable(clauses.slice(i, i + span)));
      i += span - 1;
    }
  }
  for (const name of implicitIndefiniteVariables(expr)) add(name);
  return result;
}

/**
 * The variables of the indefinite integrals of the `Integrate` node `expr`,
 * in any form: `indefiniteIntegralVariables()` for a canonical node, whose
 * clauses are `Limits` clauses, and `heldIndefiniteIntegralVariables()` for
 * a structural or raw node and for a pending formula (`pendingFormula()`),
 * whose clauses can have any spelling that the canonical form accepts
 * (`Integrate(x, Tuple(x))`, `Integrate(x, Hold(x))`, `Integrate(y, x, 0, k)`).
 * `undefined` when `expr` is not an `Integrate` or has no such variable.
 *
 * The free-variable walk and `subs()` read the indefinite variables with
 * this function, so that the variable of an indefinite clause is free in
 * every form, as it is in the canonical form.
 */
export function integralPointVariables(
  expr: Expression
): ReadonlySet<string> | undefined {
  if (!isFunction(expr, 'Integrate')) return undefined;
  return expr.isCanonical && !pendingFormula(expr)
    ? indefiniteIntegralVariables(expr)
    : heldIndefiniteIntegralVariables(expr);
}

/**
 * The variables of `expr` that its value is a function of, although `expr`
 * declares them as binding sites: each symbol operand after the function of
 * a `D` and the expansion variable (second operand) of a `Series`, both also
 * when a one-operand `Hold` wraps the symbol, the symbol `x` of each
 * higher-order specification `Set(x, n)` of a `D` (also for an order of
 * `0`, which the canonical form drops), also when a one-operand `Hold`
 * wraps the `Set`, and the variables of an
 * indefinite `Integrate` (`indefiniteIntegralVariables()`, or
 * `heldIndefiniteIntegralVariables()` for a node that is not canonical).
 * `undefined` when there is none.
 *
 * Such a variable is free: the value of `D(x^2, x)` is `2x`. It cannot be
 * renamed (the value would then be a function of another name), and
 * replacing it inside the node gives an invalid node (`D(9, 3)`). The
 * `subs()` method applies its replacement to the value of the node at a
 * point instead (`pointEntries()`, `boxed-function.ts`).
 */
export function pointVariableNames(
  expr: Expression
): ReadonlySet<string> | undefined {
  if (!isFunction(expr)) return undefined;
  if (expr.operator === 'Integrate') return integralPointVariables(expr);
  let variables: readonly Expression[];
  if (expr.operator === 'D') variables = expr.ops.slice(1);
  else if (expr.operator === 'Series')
    variables = expr.ops[1] === undefined ? [] : [expr.ops[1]];
  else return undefined;
  let result: Set<string> | undefined;
  for (let v of variables) {
    // A variable may arrive wrapped in `Hold`, as for `siteFor()`.
    while (isFunction(v, 'Hold') && v.nops === 1) v = v.op1;
    // A higher-order specification of a `D`, `Set(x, n)`, is read from its
    // syntax, as the canonical handler of `D` reads it: the order `n` is not
    // a variable, and a replacement in it is a correct substitution.
    // A pending derivative keeps the spelling `[x, n]`.
    if (
      expr.operator === 'D' &&
      (isFunction(v, 'Set') || isFunction(v, 'List')) &&
      v.nops === 2
    )
      v = v.op1;
    if (isSymbol(v)) (result ??= new Set()).add(v.symbol);
  }
  return result;
}

/** The names of the parameters of `system`, a function, the name of a function or
 * a list of functions with the same parameters. `undefined` for a formula. */
function systemParameterNames(
  system: Expression | undefined
): ReadonlySet<string> | undefined {
  const functions = isFunction(system, 'List') ? system.ops : [system];
  let result: string[] | undefined;
  for (let f of functions) {
    const seen = new Set<string>();
    while (isSymbol(f) && !seen.has(f.symbol)) {
      seen.add(f.symbol);
      // A name in a held list has no binding yet.
      const def = f.isCanonical
        ? undefined
        : f.engine.lookupDefinition(f.symbol);
      const operator = isOperatorDef(def) ? def.operator : f.operatorDefinition;
      const held = isValueDef(def) ? def.value : f.valueDefinition;
      // A value that a function of the host computes is not read.
      if (held?._hasValueProvider) return undefined;
      f = operator?._lambdaLiteral ?? (isValueDef(def) ? held?.value : f.value);
    }
    if (!isFunction(f, 'Function') || f.nops < 2) return undefined;
    const names = f.ops.slice(1).map(functionLiteralParameterName);
    if (names.includes('')) return undefined;
    result ??= names;
    if (names.join() !== result.join()) return undefined;
  }
  return result && new Set(result);
}

/**
 * The variables of the program that the value of `expr` is a function of: those
 * of `pointVariableNames()`, and the variables of a `JacobianMatrix`, which its
 * node does not bind. With no written variable, these are the parameters of the
 * functions that the `JacobianMatrix` is given (`systemParameterNames()`).
 * `undefined` when there is none, and when a variable of a `JacobianMatrix` is
 * computed or is not written.
 */
export function resultVariableNames(
  expr: Expression
): ReadonlySet<string> | undefined {
  if (!isFunction(expr, 'JacobianMatrix')) return pointVariableNames(expr);
  const [system, spec] = expr.ops;
  if (spec === undefined) return systemParameterNames(system);
  const variables = isFunction(spec, 'List') ? spec.ops : [spec];
  const names = variables.flatMap((v) => (isSymbol(v) ? [v.symbol] : []));
  return names.length === 0 || names.length !== variables.length
    ? undefined
    : new Set(names);
}

/**
 * The binders whose indexing clause is read outside the scope of its own
 * index: the bounds of a `Limits` clause and the collection of an `Element`
 * clause. In `∫₀ᵏ k dk`, `∏_{k=1}^{k} k` and `∑_{k ∈ 1..k} k`, the `k` of
 * the bound or of the collection is the `k` of the enclosing scope (a
 * global, or the index of an enclosing `Sum`), not the index. The
 * independent variable of `NDSolveFunction` has a `Limits` clause too.
 *
 * The `Limits` clause of `CircularIntegrate` holds a contour,
 * `Limits(z, |z| = 2, Nothing)`, and the contour reads the variable, so
 * `CircularIntegrate` is not in the set. `D`, `Limit` and
 * `NDSolve` need no entry: `D` binds plain symbol operands, a canonical
 * `Limit` the parameter of a function literal, and `NDSolve` is not a binder (its `Limits` clause binds
 * nothing). A `Limit` that is not canonical has no `Limits` or `Element`
 * clause: `ownIndexClause()` reads the point of its `To(x, a)` operand
 * itself, and `DeclaredBinders.scopeEnd` covers the operands after its
 * variable. The clauses of the quantifiers keep the rule that their index
 * is in scope in its whole clause.
 *
 * The loops read the collection of an `Element` clause before the clause
 * binds its index: the collection sees the indexes of the earlier clauses,
 * not its own. In `Loop(body, Element(n, Range(1, n)))` the `n` of the
 * range is the `n` of the enclosing scope. The leaves of a destructuring
 * pattern (`Element(Tuple(p, q), pairs)`) follow the same rule.
 */
export const OWN_INDEX_OUTSIDE_BINDERS: ReadonlySet<string> = new Set([
  'Sum',
  'Product',
  'Integrate',
  'ND',
  'NIntegrate',
  'NLimit',
  'NDSolveFunction',
  'Loop',
  'Comprehension',
  'ParallelLoop',
  'ParallelComprehension',
]);

/** An indexing clause and the operands of it that its index does not see. */
export type OwnIndexClause = {
  /** The names that the clause binds first: its index, or the leaves of the
   * destructuring pattern of an `Element` clause. */
  readonly names: readonly string[];
  /** Whether operand `j` of the clause is outside the scope of the index:
   * the bounds of a `Limits` clause (`j ≥ 1`), the collection of an
   * `Element` clause (`j = 1`; its condition, `j = 2`, reads the index). */
  readonly outside: (j: number) => boolean;
};

const LIMITS_BOUNDS = (j: number): boolean => j >= 1;
const ELEMENT_COLLECTION = (j: number): boolean => j === 1;

/**
 * When `clause`, operand `operandIndex` of a binder whose operator is
 * `binder`, is a `Limits` or `Element` clause of a binder of
 * `OWN_INDEX_OUTSIDE_BINDERS`, and this clause is the first one that binds
 * its index (`boundAt`, `DeclaredBinders`), the index and the operands of
 * the clause that are outside its scope. For a destructuring pattern, the
 * names are the leaves that this clause is the first to bind.
 * Otherwise `undefined`: the index is in scope in its whole clause.
 *
 * The `To(x, a)` operand of a `Limit` that is not canonical is such a
 * clause too: it binds the variable `x`, and its point `a` is outside the
 * scope of `x`.
 *
 * A clause of a node that is not canonical can have another range-shaped
 * spelling (`Tuple`, `Triple`, `Pair`, `Single`, `Set`), and its index can
 * be held (`Tuple(Hold(k), 1, k)`). The canonical form reads such a clause
 * as a `Limits` clause, so its operands after the index are bounds, outside
 * the scope of the index too: in `Sum(k, Tuple(k, 1, k))`, the upper bound
 * `k` is the enclosing `k`, as in `Sum(k, Limits(k, 1, k))`. The flat
 * spelling, whose bounds are operands of the binder, is handled by
 * `DeclaredBinders.flatBounds`.
 *
 * The canonical form binds such an operand to the enclosing symbol
 * (`withOwnBoundsUnbound()`, `box.ts`), and every walk that tracks the names
 * a binder shadows must read the same scope (`outsidePartsAt()`).
 */
export function ownIndexClause(
  binder: string,
  clause: Expression,
  operandIndex: number,
  boundAt: ReadonlyMap<string, number>
): OwnIndexClause | undefined {
  // The `To(x, a)` operand of a `Limit` that is not canonical
  // (`heldLimitVariable()`): the point `a` reads the enclosing `x`.
  if (binder === 'Limit')
    return isFunction(clause, 'To') &&
      isSymbol(clause.op1) &&
      boundAt.get(clause.op1.symbol) === operandIndex
      ? { names: [clause.op1.symbol], outside: LIMITS_BOUNDS }
      : undefined;
  if (!OWN_INDEX_OUTSIDE_BINDERS.has(binder)) return undefined;
  if (!isFunction(clause)) return undefined;
  const index = isFunction(clause.op1, 'Hold') ? clause.op1.op1 : clause.op1;
  const outside =
    clause.operator === 'Element'
      ? ELEMENT_COLLECTION
      : INDEXING_SET_OPERATORS.has(clause.operator)
        ? LIMITS_BOUNDS
        : undefined;
  if (outside === undefined) return undefined;
  // Only an `Element` clause has a destructuring pattern: the first operand
  // of a `Tuple` clause is its index (`indexingSetSite()`).
  const candidates = isSymbol(index)
    ? [index.symbol]
    : clause.operator === 'Element' && isFunction(index, 'Tuple')
      ? tuplePatternNames(index)
      : [];
  const names = candidates.filter((x) => boundAt.get(x) === operandIndex);
  if (names.length === 0) return undefined;
  return { names, outside };
}

/**
 * The binding sites of a node that has no operator definition (a raw `Sum`,
 * `Product`, `Integrate`, `NDSolveFunction`, `Loop`, quantifier, …), read by
 * the selector of the definition that the NAME of the operator has, in the
 * `'pre'` phase (`declaredBinders()`). `undefined` for a node that has an
 * operator definition (a canonical or structural node: its own sites
 * apply), for a node of an operator whose definition declares no binding
 * sites, and when the sites name no clause-local index.
 *
 * The `'pre'` selector reads every spelling of a clause of the raw tree
 * (`Limits`, `Element`, `Tuple`, a bare symbol, `Hold`) at the operand
 * positions of the canonical form: only the operands after the body are
 * clauses, so an `Element` body (`Sum(x ∈ [y], Limits(y, 1, 3))`) is not
 * read as a clause, and the bare variable of `NDSolveFunction` is not a
 * clause. The free-variable walk and `subs()` then read the raw node with
 * the scopes of the canonical form: an index is bound from its own clause
 * onward and in the body, and for an operator of
 * `OWN_INDEX_OUTSIDE_BINDERS`, the bounds of a `Limits` clause (the
 * collection of an `Element` clause) read the enclosing binding of the index
 * (`ownIndexClause()`). In the raw `Sum(x + 1, Limits(x, 1, x + 1))`, the
 * `x` of the upper bound is free, as in the canonical form. The quantified
 * variable of a quantifier is its first operand, a bare symbol or the
 * symbol of an `Element` clause: the raw `ForAll(x, x > y)` binds `x`, and
 * the raw `Exists(y < x, Element(x, S))` binds nothing, because its first
 * operand is not a clause.
 */
export function rawClauseOrdering(
  expr: Expression
): DeclaredBinders | undefined {
  if (!isFunction(expr) || expr.operatorDefinition !== undefined)
    return undefined;
  const binders = declaredBinders(expr, 'pre');
  return binders === undefined || binders.clauseLocal.size === 0
    ? undefined
    : binders;
}

/**
 * `ownIndexClause()` for operand `operandIndex` of the bound binder `expr`,
 * read from its clause ordering `binders`.
 */
export function ownIndexClauseAt(
  expr: Expression,
  operandIndex: number,
  binders: DeclaredBinders | undefined
): OwnIndexClause | undefined {
  if (binders === undefined || operandIndex < binders.firstClause)
    return undefined;
  if (!isFunction(expr)) return undefined;
  return ownIndexClause(
    expr.operator,
    expr.ops[operandIndex],
    operandIndex,
    binders.boundAt
  );
}

/**
 * The operands of the binder `expr` that are a bound of a clause in the flat
 * spelling (`Sum(k, k, 1, n)`, whose clause is the index `k` followed by its
 * bounds `1` and `n`), each with the index of that clause. `undefined` when
 * there is none. `firstClause` and `boundAt` are the clause ordering of `expr`.
 *
 * The canonical form reads the flat clause as `Limits(k, 1, n)`, whose
 * bounds are outside the scope of the index (`ownIndexClause()`): in
 * `Sum(k, k, 1, k)`, the upper bound `k` is the enclosing `k`.
 * Only the operators whose canonical form reads a flat clause are in
 * `FLAT_CLAUSE_BINDERS`. `NDSolveFunction` is not: it reads operand 2 alone
 * as its limits and operand 3 as its initial value, so in
 * `NDSolveFunction(x, y, x, x + 1)` the `x` of the initial value is not a
 * bound of a flat clause.
 */
function flatBounds(
  expr: Expression & { ops: ReadonlyArray<Expression> },
  firstClause: number,
  boundAt: ReadonlyMap<string, number>
): ReadonlyMap<number, string> | undefined {
  if (!FLAT_CLAUSE_BINDERS.has(expr.operator)) return undefined;
  const ops = expr.ops;
  let result: Map<number, string> | undefined;
  for (let i = firstClause; i < ops.length; i++) {
    const op = ops[i];
    if (!isSymbol(op) || boundAt.get(op.symbol) !== i) continue;
    const end = i + flatLimitsSpan(ops, i);
    while (i + 1 < end) (result ??= new Map()).set(++i, op.symbol);
  }
  return result;
}

const FLAT_CLAUSE_BINDERS: ReadonlySet<string> = new Set([
  'Sum',
  'Product',
  'Integrate',
  'ND',
  'NIntegrate',
  'NLimit',
]);

/** The parts of an operand of a binder that are outside the scope of some of its
 * variables. */
export type OutsideParts = {
  /** The variables that the parts do not see. */
  readonly names: readonly string[];
  /** The path of each part, relative to the operand. */
  readonly paths: readonly (readonly number[])[];
};

/**
 * The parts of operand `i` of `expr` that read the scope around `expr`: the
 * bounds of a clause (`ownIndexClauseAt()`, with the clause ordering `binders`)
 * and the domains of a set-builder (`setBuilderVariables()`). `undefined` when
 * there is none.
 */
export function outsidePartsAt(
  expr: Expression,
  i: number,
  binders: DeclaredBinders | undefined
): OutsideParts | undefined {
  if (!isFunction(expr)) return undefined;
  const own = ownIndexClauseAt(expr, i, binders);
  const clause = expr.ops[i];
  if (own !== undefined && isFunction(clause))
    return {
      names: own.names,
      paths: clause.ops.flatMap((_, j) => (own.outside(j) ? [[j]] : [])),
    };
  const builder = setBuilderVariables(expr);
  const paths = builder?.domains
    .filter((path) => path[0] === i)
    .map((path) => path.slice(1));
  return paths?.length ? { names: builder!.names, paths } : undefined;
}

/** The names shadowed in an outside part, when `inner` is shadowed in the rest of
 * the operand and `outer` around the binder: `inner` without `names`, except a
 * name that an enclosing binder shadows. */
export function outsideShadow(
  outer: ReadonlySet<string> | undefined,
  inner: ReadonlySet<string> | undefined,
  names: readonly string[]
): ReadonlySet<string> | undefined {
  if (!names.some((name) => inner?.has(name) && !outer?.has(name)))
    return inner;
  return new Set(
    [...inner!].filter((name) => outer?.has(name) || !names.includes(name))
  );
}

/** The parts of an operand below the operand `j` of a node on their paths. */
export const partsBelow = (paths: OutsideParts['paths'], j: number) =>
  paths.filter((path) => path[0] === j).map((path) => path.slice(1));

/**
 * `op`, an operand of a binder, with each part replaced by `f(part, shadowed)`,
 * where `shadowed` are the names shadowed in the part (`outsideShadow()`). `op`
 * itself when nothing changed, else a node of the same form, or a raw one when
 * `raw` is `true`. A canonical node is not canonicalized again, because that
 * would be outside the scope of the binder.
 */
export function mapOperandParts(
  op: Expression,
  parts: OutsideParts,
  outer: ReadonlySet<string> | undefined,
  inner: ReadonlySet<string> | undefined,
  f: (op: Expression, shadowed: ReadonlySet<string> | undefined) => Expression,
  raw = false
): Expression {
  const outside = outsideShadow(outer, inner, parts.names);
  const map = (x: Expression, paths: OutsideParts['paths']): Expression => {
    if (paths.some((path) => path.length === 0)) return f(x, outside);
    if (paths.length === 0 || !isFunction(x)) return f(x, inner);
    const next = x.ops.map((o, j) => map(o, partsBelow(paths, j)));
    if (next.every((o, j) => o === x.ops[j])) return x;
    if (!raw && x.isCanonical) return x.engine._fn(x.operator, next);
    return x.engine.function(x.operator, next, {
      form: !raw && x.isStructural ? 'structural' : 'raw',
    });
  };
  return map(op, parts.paths);
}

/** Whether `f(part, shadowed)` holds for some part of `op`, as
 * `mapOperandParts()` visits them. */
export function someOperandPart(
  op: Expression,
  parts: OutsideParts,
  outer: ReadonlySet<string> | undefined,
  inner: ReadonlySet<string> | undefined,
  f: (op: Expression, shadowed: ReadonlySet<string> | undefined) => boolean
): boolean {
  const outside = outsideShadow(outer, inner, parts.names);
  const some = (x: Expression, paths: OutsideParts['paths']): boolean => {
    if (paths.some((path) => path.length === 0)) return f(x, outside);
    if (paths.length === 0 || !isFunction(x)) return f(x, inner);
    return x.ops.some((o, j) => some(o, partsBelow(paths, j)));
  };
  return some(op, parts.paths);
}

/**
 * `outer` extended with the names `binders` makes visible at operand
 * `operandIndex` — the shadow set a walk descending into that operand must
 * carry.
 *
 * Returns `outer` itself when the operand sees no new name, so an untouched
 * subtree keeps walking with the caller's set rather than a fresh copy.
 */
export function binderShadowAt(
  binders: DeclaredBinders | undefined,
  operandIndex: number,
  outer: ReadonlySet<string> | undefined
): ReadonlySet<string> | undefined {
  if (binders === undefined) return outer;
  if (binders.scopeEnd !== undefined && operandIndex >= binders.scopeEnd)
    return outer;
  // An operand before the first clause is the body: it is inside every clause,
  // so it sees every binding.
  const limit =
    operandIndex < binders.firstClause
      ? Number.POSITIVE_INFINITY
      : operandIndex;
  let visible: Set<string> | undefined;
  for (const [name, from] of binders.visibleFrom) {
    if (from > limit || outer?.has(name)) continue;
    if (binders.flatBounds?.get(operandIndex) === name) continue;
    visible ??= new Set(outer);
    visible.add(name);
  }
  return visible ?? outer;
}

/**
 * The names an operand list would bind under `operator`, ignoring clause
 * visibility — the flat question "which symbols does rebuilding this node
 * declare?", asked by a rewrite that must decide whether reusing the receiver's
 * scope is safe (`scopeForRebuild`, `boxed-function.ts`).
 */
export function declaredBinderNamesOf(
  engine: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>
): readonly string[] {
  if (operator === 'Function') {
    const names: string[] = [];
    for (let i = 1; i < ops.length; i++)
      names.push(...functionLiteralParameterNames(ops[i]));
    return names.length === 0 ? NO_NAMES : names;
  }

  // Inline operator-def check: importing `isOperatorDef` from `utils.ts` would
  // break this module's leaf tier (see the header note).
  const def = engine.lookupDefinition(operator);
  const sites =
    def !== undefined && 'operator' in def
      ? def.operator.bindingSites
      : undefined;
  if (sites === undefined) return NO_NAMES;

  const names: string[] = [];
  for (const site of sites(ops, 'pre')) {
    const sym = symbolAtSite(ops, site.path);
    if (sym !== undefined) names.push(sym.symbol);
  }
  return names.length === 0 ? NO_NAMES : names;
}

/**
 * The scope a rewrite should rebuild `operator(ops)` onto, given the scope the
 * node being rewritten owned.
 *
 * Normally that is the SAME scope object, and it has to be: minting a fresh
 * one parents it at the rewriting site, so a binder nested inside keeps a
 * `parent` pointing at the original outer scope while the rebuilt node
 * advertises a different one — the chain from the inner body then no longer
 * reaches the outer binder's index (`docs/SCOPING-MODEL.md`, "Rebuilding a
 * scoped node").
 *
 * The exception is a rewrite that RENAMES the binding site itself. Reuse is
 * safe only because the scope already binds every name the rebuilt node
 * declares, so canonicalization adds nothing to it; a rename breaks that.
 * `.map()` and `.replace()` are general-purpose and rewrite the binding site
 * like any other operand (a rule `i -> k` applied recursively to a `Sum` over
 * `i` is a rename). `.subs()` replaces only the free occurrences of a name, so
 * on a scoped node it renames a binding site only when the index is a
 * wildcard (`_k`, in a rule pattern). And
 * `canonicalizeBinder` declares an unknown site name INTO the scope it is
 * handed — which would be the original expression's own scope, still live and
 * still reachable by its holder. So a rename gets a fresh scope: the rebuilt
 * node is self-consistent and the original is left untouched.
 *
 * The scope of a pending formula (`pendingFormula()`) is kept although it does
 * not bind the variable: the variable is not declared yet, so its absence is not
 * a rename. The canonicalization reads the scope where the formula was written
 * from it, and declares the variable in a new scope (`isUnboundPendingScope()`,
 * `operand-evaluation.ts`).
 *
 * This is the one guarantee the `rewriteWithBinders` precedent gets for free —
 * its visitor contract returns a shadowed occurrence unchanged, so its rebuilt
 * operands can never rename a site.
 */
export function scopeForRebuild(
  scope: Scope | undefined,
  engine: Expression['engine'],
  operator: string,
  ops: ReadonlyArray<Expression>
): Scope | undefined {
  if (scope === undefined) return undefined;
  if (isUnboundPendingScope(scope)) return scope;
  for (const name of declaredBinderNamesOf(engine, operator, ops))
    if (!scope.bindings.has(name)) return undefined;
  return scope;
}

/** The binding-site selector `expr`'s operator declares, if any. */
function bindingSiteSelectorOf(
  expr: Expression & { operator: string }
): BindingSiteSelector | undefined {
  // Inline operator-def check: importing `isOperatorDef` from `utils.ts` would
  // break this module's leaf tier (see the header note).
  const def = expr.engine.lookupDefinition(expr.operator);
  return def !== undefined && 'operator' in def
    ? def.operator.bindingSites
    : undefined;
}

const NO_NAMES: readonly string[] = [];

/**
 * The symbol a {@link BindingSite}'s `path` points at, or `undefined` if the
 * path does not lead to one. `path` is relative to an operand ARRAY: `[1]` is
 * `ops[1]`, `[2, 0]` the first operand of `ops[2]`.
 */
export function symbolAtSite(
  ops: ReadonlyArray<Expression>,
  path: readonly number[]
): (Expression & { symbol: string }) | undefined {
  const node = nodeAtPath(ops, path);
  return isSymbol(node) ? node : undefined;
}

/**
 * The node that `path` points at, or `undefined` if the path does not lead
 * to one. `path` is relative to an operand ARRAY, as in `symbolAtSite()`.
 */
export function nodeAtPath(
  ops: ReadonlyArray<Expression>,
  path: readonly number[]
): Expression | undefined {
  let node: Expression | undefined = ops[path[0]];
  for (let i = 1; i < path.length; i++) {
    if (!isFunction(node)) return undefined;
    node = node.ops[path[i]];
  }
  return node;
}

/**
 * A copy of `ops` with the node at `path` replaced by `replacement`, rebuilding
 * only the nodes on the path and preserving every other subtree by identity.
 */
export function replaceAtSite(
  ops: ReadonlyArray<Expression>,
  path: readonly number[],
  replacement: Expression
): ReadonlyArray<Expression> {
  if (ops[path[0]] === undefined) return ops;
  const next = [...ops];
  next[path[0]] = replaceAtPath(next[path[0]], path.slice(1), replacement);
  return next;
}

/**
 * Replace the node at `path` (relative to the operands of `expr`; the empty
 * path is `expr` itself) with `replacement`.
 *
 * Intermediate nodes are rebuilt with `_fn` rather than `ce.function()`: this
 * is a surgical replacement of one symbol by an equal-but-differently-bound
 * one, and re-running a canonical handler could reshape the node.
 *
 * An intermediate on a live binding-site path is either RAW (the parse route
 * — a lazy operator's held operands) or a CANONICAL wrapper the operator's
 * own canonical handler just built (raw `Tuple` → `Limits`). It is never
 * STRUCTURAL: structural means bound, and binding an indexing set outside
 * its binder captures the site symbol in the ambient scope (`i` resolves to
 * the imaginary unit), so `symbolAtSite` finds no live symbol and the
 * operator errors out before this function runs. The `_fn` rebuild below
 * therefore only ever re-marks nodes that were already canonical; the assert
 * is the tripwire if that invariant is ever violated (a structural node
 * rebuilt with `_fn` would falsely claim `isCanonical` while keeping its
 * non-canonical shape).
 */
function replaceAtPath(
  expr: Expression,
  path: readonly number[],
  replacement: Expression
): Expression {
  if (path.length === 0) return replacement;
  if (!isFunction(expr)) return expr;
  const ops = expr.ops;
  const i = path[0];
  const op = ops[i];
  if (op === undefined) return expr;
  const next = replaceAtPath(op, path.slice(1), replacement);
  if (next === op) return expr;
  const newOps = [...ops];
  newOps[i] = next;
  const ce = expr.engine;
  if (!expr.isCanonical && !expr.isStructural)
    return ce.function(expr.operator, newOps, { form: 'raw' });
  console.assert(
    expr.isCanonical,
    'replaceAtPath: a STRUCTURAL intermediate on a binding-site path — rebuilding it with `_fn` would falsely mark it canonical. See the invariant in the JSDoc.'
  );
  return ce._fn(expr.operator, newOps, { scope: expr.localScope });
}
