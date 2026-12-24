/**
 * The parameters of no stated type at which compiled code may lower a call
 * over a flat list as a map, one call per element.
 *
 * The interpreter binds a list argument whole at a parameter of no stated
 * type (P1 of `docs/plans/2026-11-28-parameter-binding-model.md`), and the
 * operators of the body decide what happens to it. When every use of the
 * parameter in the body is an operand of an operator that maps over a list
 * at that position, the value of the body over the list is the list of its
 * values over the elements: `t ↦ Mod(t, 1)` over `[1.5, 2.25]` is
 * `[Mod(1.5, 1), Mod(2.25, 1)]`. The compiled map then gives the
 * interpreter's value. At any other parameter the list binds whole, and the
 * body is lowered with a list parameter, or declines.
 *
 * A use is pointwise when each operator on the path from the body to the
 * parameter is one of:
 * - `Block` of one statement, and the return marker `Typed(body, R)`;
 * - an operator that maps over a list at the position of the operand
 *   (`broadcastable`, or a position of its per-position plan,
 *   `handlerBroadcastPlan()`), and whose other operands either hold a
 *   parameter of no stated type pointwise or have a static type that cannot
 *   hold a list. An equality (`==`, `~=`) compares two lists whole, so at most
 *   one of their operands may hold such a parameter;
 * - `If` and `Which` whose every condition holds such a parameter
 *   pointwise (a list condition maps the branches), each other operand as
 *   above, and whose every condition is a list where the conditional holds
 *   a list (a scalar condition picks a branch whole): with no call, every
 *   condition holds each parameter that the conditional holds; at a call
 *   whose arguments are lists at some positions and scalars at the others,
 *   every condition holds a parameter that receives a list, when the
 *   conditional holds one;
 * - a call of a user function whose parameter at that position has no
 *   stated type and is pointwise in its body, or is declared
 *   `broadcastable<T>` of a `T` that is not a point (the call maps over a
 *   flat list there).
 *
 * Anything else (a reducer such as `Max` or `Length`, a local, a nested
 * function literal) is not pointwise, and the list binds whole. In a body
 * with an effect, no parameter is pointwise.
 */

import type { Expression, FunctionInterface } from '../../global-types.js';
import type { Type } from '../../../common/type/types.js';
import { cannotHoldAList } from '../../../common/type/subtype.js';
import { isFunction, isSymbol } from '../../boxed-expression/type-guards.js';
import {
  functionLiteralParameterName,
  functionLiteralParameterType,
  isDestructuringParameter,
  isRestParameter,
  isUnknownParameterType,
} from '../../boxed-expression/function-literal.js';
import {
  broadcastableParamSlots,
  handlerBroadcastPlan,
} from '../../boxed-expression/boxed-function.js';
import { isPointParameterType } from '../../collection-utils.js';

type Use = 'absent' | 'pointwise' | 'whole';

const MEMO = new WeakMap<Expression, readonly boolean[]>();

/** The state of one analysis (`pointwiseUntypedParameters()`). */
type Analysis = {
  /** The literals whose analysis has started and not ended: a call of one
   * of them is a cycle of calls. */
  running: Set<Expression>;
  /** The results of the analyses that ended, for each literal: one for
   * each signature and each set of positions that receive a list (`lists`,
   * as a string). A callee is then analysed once, not once for each of its
   * calls: a chain of n functions that each call the previous one five
   * times has 5^n calls. A result is read again while other literals run
   * than when it was computed. That is correct because the walk is
   * monotone: a cycle of calls gives `false` for each parameter, and a
   * `false` from a callee can only make a use `whole`. A kept result is
   * thus `true` only where an analysis of the literal alone gives `true`,
   * and `false` binds the list whole, which is always correct. A new rule
   * of the walk must keep this property. */
  ended: Map<
    Expression,
    { sig: Type | undefined; lists: string; at: readonly boolean[] }[]
  >;
};

/** For each parameter of the function literal `literal`: true when it has
 * no stated type and every use of it in the body is pointwise (see the
 * header). `sig` is the signature that decides the parameter types (the
 * declared one, else the literal's), read for a parameter that the literal
 * does not annotate. `lists`: at a known call, the positions that receive
 * a list; a parameter at another position receives a scalar there.
 * Without it, every parameter can receive a list or a scalar. */
export function pointwiseUntypedParameters(
  literal: Expression,
  sig?: Type,
  lists?: ReadonlySet<number>
): readonly boolean[] {
  return pointwiseOf(
    literal,
    sig,
    { running: new Set(), ended: new Map() },
    lists
  );
}

function pointwiseOf(
  literal: Expression,
  sig: Type | undefined,
  state: Analysis,
  lists?: ReadonlySet<number>
): readonly boolean[] {
  if (!isFunction(literal, 'Function')) return [];
  const memo =
    sig === undefined && lists === undefined ? MEMO.get(literal) : undefined;
  if (memo !== undefined) return memo;
  const params = literal.ops.slice(1);
  const sigArgs =
    typeof sig === 'object' && sig.kind === 'signature'
      ? [...(sig.args ?? []), ...(sig.optArgs ?? [])]
      : undefined;
  const names = new Set<string>();
  const nameAt: (string | undefined)[] = [];
  const untyped = params.map((p, i) => {
    nameAt.push(undefined);
    if (isRestParameter(p) || isDestructuringParameter(p)) return false;
    if (functionLiteralParameterType(p) !== undefined) return false;
    const declared = sigArgs?.[i]?.type;
    if (declared !== undefined && !isUnknownParameterType(declared))
      return false;
    const name = functionLiteralParameterName(p);
    if (!name) return false;
    names.add(name);
    nameAt[i] = name;
    return true;
  });
  // A body with an effect (a draw, a write, a call of a function that has
  // one) binds its lists whole: the map evaluates the body once per
  // element, and an arm of a conditional only for the elements that select
  // it, where the interpreter evaluates each operator once over the whole
  // list. With `g := (x: broadcastable<real>) ↦ x + Random()`, the map of
  // `t ↦ g(g(t))` over three elements draws its six numbers in another
  // order, and the map of `t ↦ If(t > 0, g(t), 0)` draws for the positive
  // elements only, where the interpreter draws for each element.
  if (
    names.size === 0 ||
    state.running.has(literal) ||
    !literal.ops[0].isPure
  ) {
    const none = params.map(() => false);
    return none;
  }
  const listsKey =
    lists === undefined ? 'any' : [...lists].sort((a, b) => a - b).join(',');
  const ended = state.ended
    .get(literal)
    ?.find((r) => r.sig === sig && r.lists === listsKey);
  if (ended !== undefined) return ended.at;
  state.running.add(literal);
  let result: boolean[];
  try {
    // The walk reads the uses of every untyped parameter together: a
    // sibling that holds another one is not a scalar. A parameter that the
    // body does not use binds its argument whole: with `(x, y) ↦ x`, the
    // value of a call is `x`, also when `y` is a list.
    const listNames: ReadonlySet<string> =
      lists === undefined
        ? names
        : new Set(
            nameAt.filter(
              (n, i): n is string => n !== undefined && lists.has(i)
            )
          );
    const use = walk(literal.ops[0], names, listNames, state, new Map());
    result = untyped.map((u, i) => {
      const name = nameAt[i];
      return (
        u &&
        use === 'pointwise' &&
        name !== undefined &&
        occurs(literal.ops[0], name)
      );
    });
  } finally {
    state.running.delete(literal);
  }
  const results = state.ended.get(literal);
  if (results === undefined)
    state.ended.set(literal, [{ sig, lists: listsKey, at: result }]);
  else results.push({ sig, lists: listsKey, at: result });
  if (sig === undefined && lists === undefined) MEMO.set(literal, result);
  return result;
}

/** For each parameter of the function literal `literal` (of the signature
 * `sig`, as for `pointwiseUntypedParameters()`): true when the interpreter
 * may not compare the length of a list there with the lengths of the other
 * lists of the call: a parameter of no stated type that the body does not
 * read, or reads only in a branch of a conditional (an arm of `If`, a value
 * or a later condition of `Which`), directly or at a parameter of a user
 * function that is such a parameter of its body. The interpreter evaluates
 * a branch only where an element of the condition selects it: with
 * `(a, b) ↦ If(a > 0, b, 0)`, `a = [-1, -2, -3]` and `b = [7, 8]`, the
 * value is `[0, 0, 0]`, while `a = [1, -2, 3]` is `incompatible-dimensions`.
 * A parameter read outside a branch is read by operators that zip it with
 * the others, so the interpreter compares its length. A parameter
 * declared `broadcastable<T>` is compared by the map of the call; another
 * declared parameter is true. */
export function branchOnlyParameters(
  literal: Expression,
  sig?: Type
): readonly boolean[] {
  return branchOnlyOf(literal, sig, { running: new Set(), ended: new Map() });
}

/** The state of one analysis (`branchOnlyParameters()`). */
type BranchAnalysis = {
  /** The literals whose analysis has started and not ended: a call of one
   * of them is a cycle of calls. */
  running: Set<Expression>;
  /** The results of the analyses that ended, for each literal: one for
   * each signature. A callee is then analysed once, not once for each of
   * its calls and parameters: a chain of n functions that each call the
   * previous one five times has 5^n calls. A kept result can be read while
   * other literals run than those that ran when it was computed (`running`
   * differs). That is correct because the search is monotone: a cycle of
   * calls gives `true` for each parameter, and a `true` from a callee can
   * only make a parameter of the caller `true`. A kept result is thus `false` only where an analysis of
   * the literal alone gives `false`, and `true` only adds a decline, which
   * is always correct. A new rule of the search must keep this property. */
  ended: Map<Expression, { sig: Type | undefined; at: readonly boolean[] }[]>;
};

function branchOnlyOf(
  literal: Expression,
  sig: Type | undefined,
  state: BranchAnalysis
): readonly boolean[] {
  if (!isFunction(literal, 'Function')) return [];
  const params = literal.ops.slice(1);
  // A cycle of calls: not known to be compared.
  if (state.running.has(literal)) return params.map(() => true);
  const ended = state.ended.get(literal)?.find((r) => r.sig === sig);
  if (ended !== undefined) return ended.at;
  const sigArgs =
    typeof sig === 'object' && sig.kind === 'signature'
      ? [...(sig.args ?? []), ...(sig.optArgs ?? [])]
      : undefined;
  const plan = broadcastableParamSlots(sig ?? literal.type.type);
  state.running.add(literal);
  let result: boolean[];
  try {
    result = params.map((p, i) => {
      if (plan?.at(i)?.declared === true) return false;
      if (isRestParameter(p) || isDestructuringParameter(p)) return true;
      if (functionLiteralParameterType(p) !== undefined) return true;
      const declared = sigArgs?.[i]?.type;
      if (declared !== undefined && !isUnknownParameterType(declared))
        return true;
      const name = functionLiteralParameterName(p);
      return !name || !readOutsideBranch(literal.ops[0], name, state);
    });
  } finally {
    state.running.delete(literal);
  }
  const results = state.ended.get(literal);
  if (results === undefined) state.ended.set(literal, [{ sig, at: result }]);
  else results.push({ sig, at: result });
  return result;
}

/** Whether `e` reads the symbol `name` outside every branch of a
 * conditional (`branchOnlyParameters()`). */
function readOutsideBranch(
  e: Expression,
  name: string,
  state: BranchAnalysis,
  seen: Set<Expression> = new Set()
): boolean {
  if (isSymbol(e)) return e.symbol === name;
  if (!isFunction(e)) return false;
  // `seen` holds the nodes already searched, each of which gave false.
  if (seen.has(e)) return false;
  seen.add(e);
  if (e.operator === 'If' || e.operator === 'Which')
    return e.nops > 0 && readOutsideBranch(e.ops[0], name, state, seen);
  const callee = calleeLiteral(e);
  if (callee !== undefined) {
    const declared =
      e.operatorDefinition?.signature?.type ?? e.valueDefinition?.type?.type;
    const inner = branchOnlyOf(callee, declared, state);
    return e.ops.some(
      (x, i) => inner[i] === false && readOutsideBranch(x, name, state, seen)
    );
  }
  return e.ops.some((x) => readOutsideBranch(x, name, state, seen));
}

/** Whether the symbol `name` occurs in `e`. */
function occurs(
  e: Expression,
  name: string,
  seen: Set<Expression> = new Set()
): boolean {
  if (isSymbol(e)) return e.symbol === name;
  if (!isFunction(e)) return false;
  // `seen` holds the nodes already searched, each of which gave false.
  if (seen.has(e)) return false;
  seen.add(e);
  return e.ops.some((x) => occurs(x, name, seen));
}

function join(uses: Use[]): Use {
  if (uses.includes('whole')) return 'whole';
  return uses.includes('pointwise') ? 'pointwise' : 'absent';
}

/** An operand that holds none of the parameters: it must not be a list,
 * or the interpreter would zip it with the parameter, and it must be pure:
 * the map evaluates it once per element, the interpreter once per call
 * (`k ↦ k + Random()` over a list draws once). */
function scalarSibling(x: Expression): boolean {
  return x.isPure && cannotHoldAList(x.type.type);
}

/** `listNames`: the names of `names` that receive a list at the call, and
 * the others a scalar; `names` itself when the call is not known. */
function walk(
  e: Expression,
  names: ReadonlySet<string>,
  listNames: ReadonlySet<string>,
  state: Analysis,
  memo: Map<Expression, Use>
): Use {
  if (isSymbol(e)) return names.has(e.symbol) ? 'pointwise' : 'absent';
  if (!isFunction(e)) return 'absent';
  // A node that several operands share is visited once: the use of a node
  // depends only on the node, for one analysis of one literal.
  const known = memo.get(e);
  if (known !== undefined) return known;
  const use = walkNode(e, names, listNames, state, memo);
  memo.set(e, use);
  return use;
}

function walkNode(
  e: Expression & FunctionInterface,
  names: ReadonlySet<string>,
  listNames: ReadonlySet<string>,
  state: Analysis,
  memo: Map<Expression, Use>
): Use {
  const uses = e.ops.map((x) => walk(x, names, listNames, state, memo));
  const all = join(uses);
  if (all === 'absent') return 'absent';
  if (all === 'whole') return 'whole';
  const op = e.operator;

  if (op === 'Block') return e.nops === 1 ? uses[0] : 'whole';
  if (op === 'Typed') return uses[0];

  const siblingsOk = (mapped: (i: number) => boolean): Use =>
    e.ops.every((x, i) => (uses[i] === 'absent' ? scalarSibling(x) : mapped(i)))
      ? 'pointwise'
      : 'whole';

  if (op === 'If' || op === 'Which') {
    // The last condition of a `Which`, when it is `True` and an earlier
    // condition is checked (a piecewise `otherwise`), picks its branch in
    // every cell that the earlier ones leave, as it does whole. Any other
    // `True` is checked as a condition, and holds no parameter: with
    // `Which(True, 0.5, t > 0, t)`, the value is `0.5` whole, not a list.
    const last = e.nops - 2 + (e.nops % 2);
    const conditions =
      op === 'If'
        ? [0]
        : e.ops
            .map((_, i) => i)
            .filter(
              (i) =>
                i % 2 === 0 &&
                !(i > 0 && i === last && isSymbol(e.ops[i], 'True'))
            );
    if (!conditions.every((i) => uses[i] === 'pointwise')) return 'whole';
    // A list condition maps the branches; a scalar one picks a branch,
    // whole. When the conditional holds a parameter that can receive a
    // list, every condition must hold one, so that it is a list: with
    // `If(a > 0, b, 0)`, a scalar `a` and a list `b`, the value is `0`, not
    // a list. With a list `a`, the condition maps the branches, and `b`,
    // a list or a scalar, gives the value of each cell.
    if (listNames === names) {
      const held = [...names].filter((n) => occurs(e, n));
      if (!held.every((n) => conditions.every((i) => occurs(e.ops[i], n))))
        return 'whole';
    } else {
      const held = [...listNames].filter((n) => occurs(e, n));
      if (
        held.length > 0 &&
        !conditions.every((i) => held.some((n) => occurs(e.ops[i], n)))
      )
        return 'whole';
    }
    return siblingsOk(() => true);
  }

  // A call of a user function: the callee's own parameter decides. A
  // parameter that its declared signature types is strict (P2): it refuses
  // a list, so the list is not mapped there. A parameter declared
  // `broadcastable<T>` maps a flat list, one element per call (P3), unless
  // `T` is a point, which a flat list does not hold.
  const callee = calleeLiteral(e);
  if (callee !== undefined) {
    const declared =
      e.operatorDefinition?.signature?.type ?? e.valueDefinition?.type?.type;
    // At a known call, the positions of the callee that receive a list:
    // those whose operand holds a parameter that receives one. An operand
    // that holds no such parameter is a scalar (`siblingsOk()`, or a
    // parameter that receives a scalar).
    const lists =
      listNames === names
        ? undefined
        : new Set(
            e.ops.flatMap((x, i) =>
              [...listNames].some((n) => occurs(x, n)) ? [i] : []
            )
          );
    const at = pointwiseOf(callee, declared, state, lists);
    const plan = broadcastableParamSlots(declared ?? callee.type.type);
    return siblingsOk((i) => {
      if (at[i] === true) return true;
      const slot = plan?.at(i);
      return (
        slot?.declared === true &&
        slot.elements !== undefined &&
        !isPointParameterType(slot.elements)
      );
    });
  }

  const def = e.operatorDefinition;
  // Another user function (a clause set) binds its own arguments.
  if (def === undefined || def.isUserFunctionDefinition) return 'whole';
  if (
    def.broadcastExemptions.includes('whole-collection-compare') &&
    uses.filter((u) => u !== 'absent').length > 1
  )
    return 'whole';
  // An operator that joins a lone collection operand (`String`) reads the
  // list whole: `String([1, -1])` is `"1-1"`, not a list of two strings.
  if (def.broadcastExemptions.includes('single-collection-join'))
    return 'whole';
  if (def._mapsEveryOperand === true) return siblingsOk(() => true);
  const plan = handlerBroadcastPlan(def);
  if (plan === undefined) return 'whole';
  return siblingsOk((i) => plan.at(i).mappable === true);
}

/** The function literal that the call `e` applies, when its head is a user
 * function (an operator definition made from a literal, or a value that is
 * a literal). */
function calleeLiteral(e: Expression): Expression | undefined {
  const lambda = (
    e.operatorDefinition as { _lambdaLiteral?: Expression } | undefined
  )?._lambdaLiteral;
  if (lambda !== undefined) return lambda;
  const value = e.valueDefinition?.value;
  return value !== undefined && isFunction(value, 'Function')
    ? value
    : undefined;
}
