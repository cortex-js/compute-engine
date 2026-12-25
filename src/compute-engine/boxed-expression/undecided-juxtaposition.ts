import type {
  Expression,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import {
  GROUP_POSTFIX_LATEX,
  isGroupPostfixOperator,
} from '../group-postfixes.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { holdsFunction, isOperatorDef } from './definition-guards.js';
import { isFunction, isSymbol } from './type-guards.js';

// The juxtaposition `f(x)` whose reading is not known before the evaluation:
// a call when `f` is a function, a product when it is not. It is kept as
// `CallOrMultiply(f, x, …postfixes)`. `undecidedJuxtaposition()`
// (`invisible-operator.ts`) makes it. The list of several arguments of
// `h_2(3, 4)` is one operand, `Sequence(3, 4)`: the operands after it are the
// postfixes.

const FUNCTION_TYPE = new BoxedType('function');

/** The operator that the symbol `postfix` names, or `undefined` when `postfix`
 * is an exponent. */
function postfixOperator(postfix: Expression): string | undefined {
  return isSymbol(postfix) && GROUP_POSTFIX_LATEX.has(postfix.symbol)
    ? postfix.symbol
    : undefined;
}

/** Is `x` a power, or the application of a postfix operator: `(3)^2`, `(3)!`,
 * `(A)^T`? */
export function isGroupPostfix(
  x: Expression
): x is Expression & FunctionInterface {
  return (
    isFunction(x) &&
    isGroupPostfixOperator(x.operator) &&
    (x.operator === 'Power' || x.nops === 1)
  );
}

/** Whether an undecided juxtaposition was made since the module was loaded.
 * Until then, no expression has to be searched for one. */
let wasMade = false;

export function mayHoldUndecidedJuxtaposition(): boolean {
  return wasMade;
}

/** The undecided juxtaposition of the canonical operands `ops`: the head, the
 * argument and the postfixes. */
export function heldJuxtaposition(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  wasMade = true;
  return ce._fn('CallOrMultiply', ops);
}

/** Whether `x` is an undecided juxtaposition. */
export function isUndecidedJuxtaposition(x: Expression): boolean {
  return (
    isFunction(x, 'CallOrMultiply') &&
    x.isCanonical &&
    x.nops >= 2 &&
    isLibraryOperator(x, 'CallOrMultiply')
  );
}

/** The arguments that the second operand of an undecided juxtaposition
 * holds. */
export function heldArguments(arg: Expression): ReadonlyArray<Expression> {
  return isFunction(arg, 'Sequence') ? arg.ops : [arg];
}

/** Whether `head` is a function now. A name is read in the current scope, as
 * the call of the name is. */
function isFunctionNow(head: Expression): boolean {
  if (isSymbol(head)) {
    const def = head.engine.lookupDefinition(head.symbol);
    if (isOperatorDef(def) || holdsFunction(def)) return true;
  }
  const { type } = head;
  return (
    !type.isUnknown && type.type !== 'never' && type.matches(FUNCTION_TYPE)
  );
}

/**
 * The call or the product that the operands `ops` of an undecided
 * juxtaposition stand for now: a call when the head is a function (`isCall`),
 * and a product otherwise. A list of several arguments is a group in
 * parentheses in the product.
 */
export function decidedJuxtaposition(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  isCall: boolean = isFunctionNow(ops[0])
): Expression {
  const [head, arg, ...postfixes] = ops;
  const withPostfixes = (x: Expression): Expression =>
    postfixes.reduce((y, postfix) => {
      const name = postfixOperator(postfix);
      return name === undefined
        ? ce.function('Power', [y, postfix])
        : ce.function(name, [y]);
    }, x);
  const args = heldArguments(arg);
  if (!isCall) {
    // The group in parentheses, as in `h(2)(3, 4)`: a tuple, or a list of
    // points when a coordinate is a list.
    const factor =
      args.length > 1
        ? ce.function('Delimiter', [
            ce.function('Sequence', args, { form: 'raw' }),
            ce.string('(,)'),
          ])
        : arg;
    return ce.function('Multiply', [head, withPostfixes(factor)]);
  }
  return withPostfixes(
    isSymbol(head)
      ? ce.function(head.symbol, args)
      : ce.function('Apply', [head, ...args])
  );
}

/** The operands `ops` with the value of the head in place of a computed head.
 * A name stays a name: `decidedJuxtaposition()` reads its definition. */
export function withHeadValue(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  return isSymbol(ops[0]) ? ops : [ops[0].evaluate(), ...ops.slice(1)];
}

/** Whether the type of the computed head `head` admits a function and another
 * value. */
function isUndecidedValue(head: Expression): boolean {
  const { type } = head;
  if (type.isUnknown) return true;
  return (
    type.type !== 'never' &&
    !type.matches(FUNCTION_TYPE) &&
    type.couldMatch(FUNCTION_TYPE)
  );
}

/** What an argument list after the computed head `head` makes: a call when the
 * type of the head is a function type, a product when it admits no function,
 * and `undecided` when only the evaluation can tell. */
export function computedHeadReading(
  head: Expression
): 'call' | 'product' | 'undecided' {
  if (isUndecidedValue(head)) return 'undecided';
  return isFunctionNow(head) ? 'call' : 'product';
}

/** The decision for a formula, which is not evaluated: a computed head whose
 * value is not a function stays as written in the product. `undefined` when
 * only the evaluation can decide: the head has an effect, or it reads the
 * index of a binder, which has no value yet (`readsIndex`). */
export function decidedInFormula(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  readsIndex: boolean
): Expression | undefined {
  if (!isSymbol(ops[0]) && isUndecidedValue(ops[0])) {
    if (readsIndex || !ops[0].isPure) return undefined;
    const valued = withHeadValue(ops);
    if (isFunctionNow(valued[0])) return decidedJuxtaposition(ce, valued);
  }
  return decidedJuxtaposition(ce, ops);
}

/** The canonical form of `CallOrMultiply(…ops)`. It is decided when the head
 * is the name of a function definition, or an expression (a value that
 * replaced a parameter) whose type tells whether it is a function. */
export function canonicalCallOrMultiply(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  const xs = ops.map((x) => x.canonical);
  const [head] = xs;
  const isUndecided = isSymbol(head)
    ? head.operatorDefinition === undefined
    : isUndecidedValue(head);
  return isUndecided ? heldJuxtaposition(ce, xs) : decidedJuxtaposition(ce, xs);
}
