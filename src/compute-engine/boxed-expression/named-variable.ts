/**
 * How an operator that expects a function names its variable: `D(e, x)`,
 * `Integrate(e, (x, a, b))`, `Limit(e, x, a)`, `Series(e, x, a)`, `Solve(e, x)`,
 * `NSolve(e, x)`, `JacobianMatrix(e, [x, y])` (`docs/SCOPING-MODEL.md`, "Operators
 * that expect a function"). `named-variable-evaluation.ts` evaluates these calls.
 */
import type { Expression, FunctionInterface } from '../global-types.js';
import { isFunctionForm } from './function-form.js';
import { ANONYMOUS_SLOT_NAMES } from './function-literal.js';
import { isComputedNameCall, isForcedOperand } from './operand-evaluation.js';
import { isFunction, isNumber, isString, isSymbol } from './type-guards.js';

type Operands = ReadonlyArray<Expression>;
const HEADS: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'JacobianMatrix',
  'Limit',
  'ND',
  'NIntegrate',
  'NLimit',
  'NSolve',
  'Series',
  'Solve',
]);

/** Their canonical form names the variable in one operand, `Limits(x, …)`. */
export type NumericalOperator = 'ND' | 'NIntegrate' | 'NLimit';
export const NUMERICAL: ReadonlySet<string> = new Set<NumericalOperator>([
  'ND',
  'NIntegrate',
  'NLimit',
]);

export const CLAUSES: ReadonlySet<string> = new Set([
  'Limits',
  'Tuple',
  'Pair',
  'Triple',
]);

/** The operands that hold the name of a variable. */
const HOLDS_VARIABLE: ReadonlySet<string> = new Set([
  ...CLAUSES,
  'Element',
  'List',
  'Set',
  'To',
]);

/**
 * The fourth operand of a canonical `Limit` whose variable is named. The canonical
 * form of `Limit(p, x, 3)` is `Limit(Function(p, x), 3, Nothing, "variable")` and
 * the one of `Limit(x ↦ p, 3)` is `Limit(Function(p, x), 3)`: the parameter `x` of
 * the second is not the `x` of a formula that `p` holds.
 */
const NAMED_LIMIT = 'variable';

export function namedLimit(
  literal: Expression,
  point: Expression,
  direction: Expression | undefined
): Expression {
  const ce = literal.engine;
  return ce._fn('Limit', [
    literal,
    point,
    direction ?? ce.Nothing,
    ce.string(NAMED_LIMIT),
  ]);
}

/** Whether `ops` are the operands of `namedLimit()`. */
export function isNamedLimit(ops: Operands): boolean {
  return ops.length === 4 && isString(ops[3]) && ops[3].string === NAMED_LIMIT;
}

/** A written formula names its variable before the point. A rebuilt
 * named limit already has the variable in its function. */
export function hasWrittenLimitVariable(ops: Operands): boolean {
  return !isNamedLimit(ops) && !isFunctionForm('Limit', ops);
}

/** The operands `[e, x, a]` or `[e, x, a, direction]` of the canonical limit
 * with the operands `ops`, when it names its variable. */
export function namedLimitAsWritten(ops: Operands): Operands | undefined {
  if (!isNamedLimit(ops)) return undefined;
  const [f, point, direction] = ops;
  if (!isFunction(f, 'Function') || f.nops !== 2) return undefined;
  const written = [bodyOf(f), f.op2, point];
  return isSymbol(direction, 'Nothing') ? written : [...written, direction];
}

/** The expression whose value a function literal, or a block of one statement,
 * gives. */
export function bodyOf(f: Expression): Expression {
  if (isFunction(f, 'Function')) f = f.op1;
  return isFunction(f, 'Block') && f.nops === 1 ? f.op1 : f;
}

/** Whether `x`, in the place of a variable, is a call that gives its name:
 * `evaluate(v)`, `symbol(nm)`. */
export const isRequest = (x: Expression): boolean =>
  isForcedOperand(x) || isComputedNameCall(x);

/** `x`, in the place of a variable: `symbol("x")` is the name `x`. */
export function writtenVariable(x: Expression): Expression {
  if (!isFunction(x, 'Symbol')) return x;
  const name = x.canonical;
  return isSymbol(name)
    ? x.engine.symbol(name.symbol, { canonical: false })
    : x;
}

/** The operands `ops` as written, with the name that `nameOf` gives for each call in the
 * place of a variable: `symbol("x")` is the name `x`. */
export function withWrittenVariables(
  ops: Operands,
  nameOf: (x: Expression) => Expression = writtenVariable
): Operands {
  const named = (x: Expression, inClause = false): Expression => {
    if (!isFunction(x) || x.operator === 'Symbol' || isRequest(x))
      return nameOf(x);
    if (inClause || !HOLDS_VARIABLE.has(x.operator)) return x;
    const parts = x.ops.map((op) => named(op, x.operator !== 'List'));
    return parts.every((op, i) => op === x.ops[i])
      ? x
      : x.engine._fn(x.operator, parts, { canonical: false });
  };
  const result = ops.map((op, i) => (i === 0 ? op : named(op)));
  return result.every((op, i) => op === ops[i]) ? ops : result;
}

/** The variable and the points that the operands `ops` of `operator`, as written or
 * canonical, name: `x, a, b` in `NIntegrate(e, (x, a, b))` and `x, a` in `ND(e, x, a)`. */
export function numericalClause(
  operator: NumericalOperator,
  ops: ReadonlyArray<Expression>
): Expression[] | undefined {
  const [e, spec] = ops;
  if (e === undefined || spec === undefined) return undefined;
  let clause: ReadonlyArray<Expression>;
  if (isFunction(spec) && CLAUSES.has(spec.operator)) {
    if (ops.length !== 2) return undefined;
    clause = spec.ops.filter((x) => !isSymbol(x, 'Nothing'));
  } else if (operator === 'NIntegrate' || ops.length < 3) return undefined;
  else clause = ops.slice(1);
  if (clause.length < (operator === 'NIntegrate' ? 3 : 2)) return undefined;
  const x = writtenVariable(clause[0]);
  if (!isRequest(x) && !isSymbol(x)) return undefined;
  // As in Limit, a function can be followed by a point and a direction.
  if (operator === 'NLimit' && ops.length === 3 && isFunctionForm('Limit', ops))
    return undefined;
  return [x, ...clause.slice(1)];
}

/** Whether `x`, the first part of a clause, cannot give the name of a variable. */
const isBound = (x: Expression): boolean =>
  isNumber(x) || (isFunction(x) && !isRequest(x) && x.operator !== 'Hold');

/** The parts of the operands `ops` of `head` that give the names of the
 * variables, or `undefined` when `ops` name no variable. */
export function variableParts(
  head: string,
  ops: Operands
): Expression[] | undefined {
  const parts: Expression[] = [];
  const specs = ops.slice(1);
  if (head === 'Limit') {
    if (isNamedLimit(ops) && isFunction(ops[0], 'Function'))
      parts.push(ops[0].op2);
    else if (ops.length >= 3 && isRequest(ops[1])) parts.push(ops[1]);
    else if (isFunction(ops[1], 'To')) parts.push(ops[1].op1);
  } else if (NUMERICAL.has(head)) {
    const clause = numericalClause(head as NumericalOperator, ops);
    if (clause) parts.push(clause[0]);
  } else if (head === 'Series') parts.push(...specs.slice(0, 1));
  else
    for (const spec of specs) {
      if (!isFunction(spec) || isRequest(spec)) parts.push(spec);
      else if (CLAUSES.has(spec.operator) || spec.operator === 'Element')
        // `(0, 1)` holds two bounds and no name.
        parts.push(
          head === 'Integrate' && spec.nops === 2 && isBound(spec.op1)
            ? spec.engine.Nothing
            : spec.op1
        );
      else if (head === 'D' && ['List', 'Set'].includes(spec.operator))
        parts.push(spec.op1);
      else if (spec.operator !== 'List') parts.push(spec);
      else
        parts.push(
          ...spec.ops.map((x) => (isFunction(x, 'Element') ? x.op1 : x))
        );
    }
  return parts.length > 0 ? parts : undefined;
}

/** The names of the variables of the operator `head`, whose operands `ops` hold
 * no request for one. */
export function variableNamesOf(
  head: string,
  ops: Operands
): string[] | undefined {
  const names = new Set<string>();
  for (const x of variableParts(head, ops) ?? []) {
    if (!isSymbol(x) || x.symbol === 'Nothing') return undefined;
    names.add(x.symbol);
  }
  return names.size > 0 ? [...names] : undefined;
}

/** Whether `x` is a slot, `_` or `_1`. */
export const isSlot = (x: Expression | undefined): boolean =>
  isSymbol(x) && ANONYMOUS_SLOT_NAMES.has(x.symbol);

/** Whether the operands `ops` of `head`, as written, name no variable: the
 * first one must supply a function (`implicit-function.ts`). A slot
 * alone, `limit(_, 2)`, waits for the function that takes its place. */
export function namesNoVariable(head: string, ops: Operands): boolean {
  return (
    HEADS.has(head) &&
    !isSlot(ops[0]) &&
    (isFunctionForm(head, ops) ||
      variableParts(head, ops)?.every((x) => isSymbol(x, 'Nothing')) !== false)
  );
}

/** Whether `node` is an operator that names its variable. A value that is put in
 * its formula and holds that name reads the variable: the variable is not renamed
 * to keep the two apart. */
export function namesItsVariable(node: Expression): boolean {
  return (
    isFunction(node) &&
    HEADS.has(node.operator) &&
    !isFunctionForm(node.operator, node.ops) &&
    variableParts(node.operator, node.ops) !== undefined
  );
}

/** Whether the operands `ops` of `head`, as written, compute the name of a variable:
 * `D(e, evaluate(v))`, `Solve(e, [...vars])`. */
export function waitsForVariable(head: string, ops: Operands): boolean {
  if (!HEADS.has(head) || isFunctionForm(head, ops)) return false;
  const parts = variableParts(head, ops) ?? [];
  return parts.some((x) => isRequest(x) || isFunction(x, 'Spread'));
}

/** Whether `e` is a call that waits for the name of its variable. Its operands are
 * as written. */
export const isWaitingCall = (
  e: Expression
): e is Expression & FunctionInterface =>
  isFunction(e) && waitsForVariable(e.operator, e.ops);

/** Whether the operands `ops` of `head`, as written, are the ones of an operator on a
 * slot, `limit(_, 2)`: it waits for the function that takes the place of the slot. */
export function waitsForFunction(head: string, ops: Operands): boolean {
  return HEADS.has(head) && isSlot(ops[0]) && !namesKnownVariable(head, ops);
}

/** Whether the operands `ops` of `head`, as written, name a variable, and none
 * of the names is computed: the operator does not wait for its formula. */
export function namesKnownVariable(head: string, ops: Operands): boolean {
  if (!HEADS.has(head) || isFunctionForm(head, ops)) return false;
  if (head === 'Limit') {
    if (isNamedLimit(ops)) return true;
    if (isFunction(ops[0], 'Function')) return false;
    if (isFunction(ops[1], 'To')) return isSymbol(ops[1].op1);
    return ops.length >= 3 && isSymbol(ops[1]);
  }
  return variableNamesOf(head, ops) !== undefined;
}
