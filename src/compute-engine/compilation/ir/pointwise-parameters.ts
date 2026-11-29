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
 *   hold a list. `Equal` and `NotEqual` compare two lists whole, so at most
 *   one of their operands may hold such a parameter;
 * - `If` and `Which` whose every condition holds such a parameter
 *   pointwise (a list condition maps the branches), each other operand as
 *   above, and whose every condition holds each parameter that the
 *   conditional holds (a scalar condition picks a branch whole);
 * - a call of a user function whose parameter at that position has no
 *   stated type and is pointwise in its body.
 *
 * Anything else (a reducer such as `Max` or `Length`, a local, a nested
 * function literal) is not pointwise, and the list binds whole.
 */

import type { Expression } from '../../global-types.js';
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
import { handlerBroadcastPlan } from '../../boxed-expression/boxed-function.js';

type Use = 'absent' | 'pointwise' | 'whole';

const MEMO = new WeakMap<Expression, readonly boolean[]>();

/** For each parameter of the function literal `literal`: true when it has
 * no stated type and every use of it in the body is pointwise (see the
 * header). `sig` is the signature that decides the parameter types (the
 * declared one, else the literal's), read for a parameter that the literal
 * does not annotate. */
export function pointwiseUntypedParameters(
  literal: Expression,
  sig?: Type
): readonly boolean[] {
  return pointwiseOf(literal, sig, new Set());
}

function pointwiseOf(
  literal: Expression,
  sig: Type | undefined,
  running: Set<Expression>
): readonly boolean[] {
  if (!isFunction(literal, 'Function')) return [];
  const memo = sig === undefined ? MEMO.get(literal) : undefined;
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
  if (names.size === 0 || running.has(literal)) {
    const none = params.map(() => false);
    return none;
  }
  running.add(literal);
  let result: boolean[];
  try {
    // The walk reads the uses of every untyped parameter together: a
    // sibling that holds another one is not a scalar. A parameter that the
    // body does not use binds its argument whole: with `(x, y) ↦ x`, the
    // value of a call is `x`, also when `y` is a list.
    const use = walk(literal.ops[0], names, running);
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
    running.delete(literal);
  }
  if (sig === undefined) MEMO.set(literal, result);
  return result;
}

/** Whether the symbol `name` occurs in `e`. */
function occurs(e: Expression, name: string): boolean {
  if (isSymbol(e)) return e.symbol === name;
  return isFunction(e) && e.ops.some((x) => occurs(x, name));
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

function walk(
  e: Expression,
  names: ReadonlySet<string>,
  running: Set<Expression>
): Use {
  if (isSymbol(e)) return names.has(e.symbol) ? 'pointwise' : 'absent';
  if (!isFunction(e)) return 'absent';
  const uses = e.ops.map((x) => walk(x, names, running));
  const all = join(uses);
  if (all === 'absent') return 'absent';
  if (all === 'whole') return 'whole';
  const op = e.operator;

  if (op === 'Block') return e.nops === 1 ? uses[0] : 'whole';
  if (op === 'Typed') return uses[0];

  const siblingsOk = (mapped: (i: number) => boolean): Use =>
    e.ops.every((x, i) =>
      uses[i] === 'absent' ? scalarSibling(x) : mapped(i)
    )
      ? 'pointwise'
      : 'whole';

  if (op === 'If' || op === 'Which') {
    const conditions =
      op === 'If'
        ? [0]
        : e.ops.map((_, i) => i).filter((i) => i % 2 === 0);
    if (!conditions.every((i) => uses[i] === 'pointwise')) return 'whole';
    // A list condition maps the branches; a scalar one picks a branch,
    // whole. A parameter that the conditional holds must then occur in
    // every condition: with `If(a > 0, b, 0)`, a scalar `a` and a list `b`,
    // the value is `0`, not a list.
    const held = [...names].filter((n) => occurs(e, n));
    if (!held.every((n) => conditions.every((i) => occurs(e.ops[i], n))))
      return 'whole';
    return siblingsOk(() => true);
  }

  // A call of a user function: the callee's own parameter decides. A
  // parameter that its declared signature types is strict (P2): it refuses
  // a list, so the list is not mapped there.
  const callee = calleeLiteral(e);
  if (callee !== undefined) {
    const declared =
      e.operatorDefinition?.signature?.type ?? e.valueDefinition?.type?.type;
    const at = pointwiseOf(callee, declared, running);
    return siblingsOk((i) => at[i] === true);
  }

  const def = e.operatorDefinition;
  // Another user function (a clause set) binds its own arguments.
  if (def === undefined || def.isUserFunctionDefinition) return 'whole';
  if ((op === 'Equal' || op === 'NotEqual') && uses.filter((u) => u !== 'absent').length > 1)
    return 'whole';
  if (def.broadcastable === true) return siblingsOk(() => true);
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
