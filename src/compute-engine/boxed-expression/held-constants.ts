/**
 * The bindings of a program that a held operand reads.
 *
 * A function keeps a reference to the binding it read when it was made, also
 * after a later program declares the name again. An occurrence that is
 * canonical keeps the definition it is bound to. An operand that a lazy
 * operator holds (`Simplify(x + c)`) is raw: it is canonicalized when the
 * operator is evaluated, and its names resolve to the definitions that the
 * scopes hold then. So the bindings that it reads are recorded when the call
 * is boxed (`noteHeldConstants()`), and are bound again while it is
 * canonicalized (`withHeldConstants()`).
 */

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  ExpressionInput,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import {
  isBorrowedBindingScope,
  markCallableHome,
  programBindings,
  withBorrowedBinding,
} from './binders.js';
import { isClosedSymbol } from './ambient-chain.js';
import { isValueDef } from './definition-guards.js';
import { evaluationInProgress } from './macro.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';

/** The names of the constants that a program declares or initializes now. */
const constantsInDeclaration: string[] = [];

/** The names that a program declared, by engine. An operand that
 * has none of them is not examined further. */
const programNames = new WeakMap<ComputeEngine, Set<string>>();

export function noteProgramName(ce: ComputeEngine, name: string): void {
  const names = programNames.get(ce);
  if (names === undefined) programNames.set(ce, new Set([name]));
  else names.add(name);
}

/** Run `f`, which declares the constant `name` of a program, or gives it its
 * value. The functions that wait on `name` are canonicalized again in `f`,
 * when the definition is not yet marked as a constant of a program, or can be
 * written: `isConstantInDeclaration()` tells that it is one. */
export function withConstantDeclaration<T>(
  ce: ComputeEngine,
  name: string,
  f: () => T
): T {
  noteProgramName(ce, name);
  constantsInDeclaration.push(name);
  try {
    return f();
  } finally {
    constantsInDeclaration.pop();
  }
}

/** Whether `name` is a constant that a program declares or initializes now. */
export function isConstantInDeclaration(name: string): boolean {
  return constantsInDeclaration.includes(name);
}

/** The bindings that a raw operand reads, by name: the definition, and the
 * scope that declares it. */
type HeldConstants = ReadonlyMap<
  string,
  { readonly def: BoxedDefinition; readonly home: Scope }
>;

/** The bindings recorded for a raw node. Each raw node of an operand has the
 * record of the operand, because an operator can canonicalize a part of its
 * operand (one side of an equation). */
const heldConstants = new WeakMap<Expression, HeldConstants>();

/** The raw nodes that have no name of `programNames`, with the size of that
 * set when this was found: a later name makes the entry out of date. */
const constantFree = new WeakMap<Expression, number>();

/** The depth of the calls of `withFreshHeldConstants()`. */
let rebuilding = 0;

/** Run `f`, which canonicalizes the raw operands of a function literal again
 * with its names bound as the literal must read them. The records that `f`
 * makes replace those of the first canonicalization. */
export function withFreshHeldConstants<T>(f: () => T): T {
  rebuilding += 1;
  try {
    return f();
  } finally {
    rebuilding -= 1;
  }
}

/** The first scope of the current chain that declares `name`. */
function declaringScope(ce: ComputeEngine, name: string): Scope | undefined {
  let scope: Scope | null = ce.context.lexicalScope;
  while (scope) {
    if (scope.bindings.has(name) && !isBorrowedBindingScope(scope))
      return scope;
    scope = scope.parent;
  }
  return undefined;
}

/** The program binding that `name` resolves to in the current scope.
 *
 * A parameter of the function literal that is being canonicalized can have no
 * definition yet, and `name` then resolves to the constant that it hides. The
 * locals of a block are declared before its statements are canonicalized. */
function programBinding(
  ce: ComputeEngine,
  name: string
): { def: BoxedDefinition; home: Scope } | undefined {
  if (ce._isFunctionLiteralParameter(name)) return undefined;
  const def = ce.lookupDefinition(name);
  if (!def || !programBindings.has(def)) return undefined;
  const home = declaringScope(ce, name);
  return home === undefined ? undefined : { def, home };
}

/** Whether each name of `held` still has its original binding. */
function isCurrent(held: HeldConstants): boolean {
  for (const [name, { def, home }] of held)
    if (home.bindings.get(name) !== def) return false;
  return true;
}

/** Whether the raw node `x` reads a constant that a later program declared
 * again: it must be canonicalized by its `canonical` getter, which binds the
 * constant, not rebuilt from its operator and its operands. */
export function readsReplacedConstant(x: Expression): boolean {
  const held = heldConstants.get(x);
  return held !== undefined && !isCurrent(held);
}

/** The value of the constant recorded for the raw symbol `x`, or for the head
 * of the raw call `x`, when a later program declared the constant again.
 * `undefined` otherwise. A reader that takes the value of a raw name from the
 * current scope must use this value first. */
export function heldConstantValue(x: Expression): Expression | undefined {
  return heldConstantDefinition(x)?.storedValue;
}

/** The definition whose value `heldConstantValue()` gives. */
export function heldConstantDefinition(
  x: Expression
): BoxedValueDefinition | undefined {
  if (x.isCanonical) return undefined;
  const held = heldConstants.get(x);
  if (held === undefined) return undefined;
  const name = isSymbol(x) ? x.symbol : isFunction(x) ? x.operator : undefined;
  const constant = name === undefined ? undefined : held.get(name);
  if (name === undefined || constant === undefined) return undefined;
  const { def, home } = constant;
  if (home.bindings.get(name) === def || !isValueDef(def)) return undefined;
  const ce = x.engine;
  if (!evaluationInProgress(ce) || declaringScope(ce, name) !== home)
    return undefined;
  // The declaration of a constant that was refused has no value to keep.
  return def.value.storedValue === undefined ? undefined : def.value;
}

/** The raw nodes and their enclosing dictionaries, children before parents.
 * This order lets us copy even a deep expression without recursion. */
function rawNodes(
  expr: Expression,
  skip: (x: Expression) => boolean
): Set<Expression> {
  const nodes = new Set<Expression>();
  const pending: (Expression | undefined)[] = [expr];
  while (pending.length > 0) {
    const x = pending.pop();
    // A marker leaves its parent on the stack until all children are done.
    if (x === undefined) {
      nodes.add(pending.pop()!);
      continue;
    }
    if (nodes.has(x)) continue;
    // A dictionary can contain raw values even though it is canonical.
    if (isDictionary(x)) {
      pending.push(x, undefined);
      for (const value of x.values) pending.push(value);
      continue;
    }
    // A canonical call owns its raw operands. A wrapper shares the call
    // and must leave their bindings alone.
    if (
      x.isCanonical ||
      (x as { _isFunctionValue?: boolean })._isFunctionValue ||
      skip(x)
    )
      continue;
    if (isFunction(x) && x._numericStore === undefined) {
      pending.push(x, undefined);
      for (const op of x.ops) pending.push(op);
    } else if (isSymbol(x)) nodes.add(x);
  }
  return nodes;
}

function record(nodes: Iterable<Expression>, held: HeldConstants): void {
  for (const x of nodes)
    if (isFunction(x) || (isSymbol(x) && held.has(x.symbol)))
      heldConstants.set(x, held);
}

/** Copy one node using the copies of its children. A skipped child keeps
 * its original binding, and two parents share one copy of a child. */
function copyRaw(
  x: Expression,
  copies: ReadonlyMap<Expression, Expression>
): Expression {
  const ce = x.engine;
  const metadata = { latex: x.verbatimLatex, sourceOffsets: x.sourceOffsets };
  if (isSymbol(x))
    return isClosedSymbol(x)
      ? x
      : ce.symbol(x.symbol, { canonical: false, metadata });
  if (isFunction(x)) {
    const result = ce._fn(
      x.operator,
      x.ops.map((op) => copies.get(op) ?? op),
      { canonical: false, metadata }
    );
    // A substituted function argument is a saved value. Preserve it when
    // copying a raw call inside a held operand.
    (
      result as { _keepFunctionValueOf?: (call: Expression) => void }
    )._keepFunctionValueOf?.(x);
    return result;
  }
  if (isDictionary(x)) {
    const entries = x.entries;
    const values = entries.map(([, v]) => copies.get(v) ?? v);
    if (values.every((v, i) => v === entries[i][1])) return x;
    // The record form accepts boxed values verbatim, though its public type
    // describes JSON only (dictionaryValueToBoxedExpression). The operator
    // form would canonicalize them before their constants are recorded.
    const dict = Object.fromEntries(
      entries.map(([key], i) => [key, values[i]])
    );
    return ce.box({ dict } as unknown as ExpressionInput, { form: 'raw' });
  }
  return x;
}

/**
 * The raw operands `ops` of a call of a lazy operator that is boxed in the
 * current scope, with the program bindings that they read recorded.
 *
 * The record is made on a copy of the operand, because the operand can be a part
 * of another call, which must keep reading what it reads: a host can box one
 * raw expression in several calls, and an evaluation boxes a call again from
 * the operands of the call that is evaluated, which can read the name as a
 * variable (`let c = 1`, then `const c = 100`).
 *
 * A node that has a record keeps it. Outside an evaluation, a record that a
 * later declaration made out of date is replaced, on a copy too.
 */
export function noteHeldConstants(
  ce: ComputeEngine,
  ops: Expression[]
): Expression[] {
  const names = programNames.get(ce);
  if (names === undefined) return ops;
  const evaluating = rebuilding === 0 && evaluationInProgress(ce);
  const keepsRecord = (x: Expression): boolean => {
    const held = heldConstants.get(x);
    return held !== undefined && (evaluating || isCurrent(held));
  };

  let result = ops;
  for (const [i, op] of ops.entries()) {
    let outOfDate = false;
    const nodes = rawNodes(op, (x) => {
      if (keepsRecord(x) || constantFree.get(x) === names.size) return true;
      if (heldConstants.has(x)) outOfDate = true;
      return false;
    });

    let hasName = false;
    const held = new Map<string, { def: BoxedDefinition; home: Scope }>();
    for (const x of nodes) {
      if (isDictionary(x)) continue;
      const name = isSymbol(x) ? x.symbol : x.operator;
      if (!names.has(name)) continue;
      hasName = true;
      if (held.has(name)) continue;
      const binding = programBinding(ce, name);
      if (binding !== undefined) held.set(name, binding);
    }
    if (!hasName) for (const x of nodes) constantFree.set(x, names.size);
    if (held.size === 0 && !outOfDate) continue;

    const copies = new Map<Expression, Expression>();
    for (const x of nodes) copies.set(x, copyRaw(x, copies));
    const copy = copies.get(op)!;
    if (held.size > 0) record(copies.values(), held);
    if (copy === op) continue;
    if (result === ops) result = [...ops];
    result[i] = copy;
  }
  return result;
}

/**
 * Run `f`, which builds an expression from the raw node `x`, with each binding
 * recorded for `x` that a later program declared again bound to its name.
 *
 * A name that a scope between the declaration and the current scope declares
 * (the index of a `Sum`, a parameter) is not the constant, and is not bound.
 *
 * Outside an evaluation, a host canonicalizes `x`, which it can also have used
 * as an operand: the names are those of the current scope.
 */
export function withHeldConstants(
  x: Expression,
  f: () => Expression
): Expression {
  const held = heldConstants.get(x);
  const ce = x.engine;
  if (held === undefined || !evaluationInProgress(ce)) return f();

  let build = f;
  for (const [name, { def, home }] of held) {
    if (home.bindings.get(name) === def) continue;
    // The declaration of the constant was refused: it has no value to keep.
    if (isValueDef(def) && def.value.storedValue === undefined) continue;
    if (ce.lookupDefinition(name) === def) continue;
    if (declaringScope(ce, name) !== home) continue;
    // Otherwise the temporary scope would be recorded as the home of `def`.
    markCallableHome(def, home);
    const inner = build;
    build = () => withBorrowedBinding(ce, name, def, inner);
  }
  const result = build();
  // The raw form of a rebuilt operand (a substitution) reads the same
  // constants.
  if (result !== x && !result.isCanonical)
    record(
      rawNodes(result, (y) => heldConstants.has(y)),
      held
    );
  return result;
}
