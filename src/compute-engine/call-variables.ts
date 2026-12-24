/** The variables that the call of a function with `bind` parameters binds. */

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from './global-types.js';
import {
  activationValuesOf,
  callVariablesSource,
  isCallVariablesScope,
} from './boxed-expression/ambient-chain.js';
import {
  parameterActivationValue,
  readsActivation,
} from './boxed-expression/binders.js';
import { isTagConstructor } from './boxed-expression/definition-guards.js';
import { holdsArgumentAsWritten } from './boxed-expression/held-argument-reads.js';
import { lazyViewActivationOf } from './boxed-expression/lazy-view-context.js';
import {
  isDictionary,
  isFunction,
  isSymbol,
} from './boxed-expression/type-guards.js';
import { isValueDef, symbolAround } from './boxed-expression/utils.js';
import { capturedActivationOf, withVariableValues } from './function-utils.js';

/** A variable that a call with `bind` parameters binds. */
export type CallVariable = {
  name: string;
  definition: BoxedValueDefinition;
  /** The value that the body of the function assigned to it. */
  assigned?: Expression;
  /** The value of the parameter of a running function that it stands for. */
  held?: Expression;
  /** What it stands for around the call: the value of a parameter, of a local
   * or of an index, or the symbol of the caller. */
  outer: Expression;
};

/** A variable of a call with the value that it holds, or that it stands for. */
type AssignedVariable = {
  name: string;
  definition: BoxedValueDefinition;
  value: Expression;
};

/** The variables `bindings` of the call whose activation is `activation`. Must
 * be called while that activation is on the links from the current scope. */
export function callVariables(
  ce: ComputeEngine,
  activation: Scope,
  bindings: Iterable<[string, BoxedDefinition]>
): CallVariable[] {
  const own: { name: string; definition: BoxedValueDefinition }[] = [];
  const assigned = new Map<object, Expression>();
  for (const [name, binding] of bindings) {
    if (!isValueDef(binding)) continue;
    own.push({ name, definition: binding.value });
    const value = binding.value.value;
    if (value !== undefined) assigned.set(binding.value, value);
  }
  return ce._inScope(activation.parent ?? undefined, () => {
    const result: CallVariable[] = [];
    for (const { name, definition } of own) {
      const variable = symbolAround(ce, activation, name);
      if (!isSymbol(variable)) continue;
      const def = variable.valueDefinition;
      const held = parameterActivationValue(ce, variable);
      const outer =
        held ??
        (def !== undefined && readsActivation({ value: def })
          ? def.value
          : undefined) ??
        variable;
      result.push({
        name,
        definition,
        assigned: assigned.get(definition),
        held,
        outer,
      });
    }
    return result;
  });
}

/**
 * `value`, which the body of a function with `bind` parameters assigns to the
 * variables `targets`, when one of them is a variable of the call: with each
 * variable of the call replaced by the value assigned to it before, or by what
 * it stands for around the call.
 *
 * With `v = v + 1; [v, D(e, v)]`, the `x` that the value `2x` of the `D` keeps
 * until the end of the call stands for the assigned value
 * (`leavingBindScope()`, `multi-clause.ts`), and the `x` of the assigned value
 * `x + 1` stands for the caller's variable. The replacement keeps them apart.
 *
 * A value that a local holds keeps the value that the variable had when it was
 * stored: with `let r = D(e, v); v = 5; r`, `r` is the derivative at the
 * argument of the call (`keepStoredValues()`). `stored` gives the value that an
 * assignment stores for a value.
 */
export function assignedToCallVariable(
  ce: ComputeEngine,
  value: Expression,
  targets: ReadonlyArray<string | undefined>,
  stored: (value: Expression) => Expression
): Expression {
  let written: Map<BoxedValueDefinition, Scope> | undefined;
  for (const name of targets) {
    if (name === undefined) continue;
    let s: Scope | null = ce.context.lexicalScope;
    while (s && !s.bindings.has(name)) s = s.parent;
    const activation = s ? callVariablesSource(s) : undefined;
    const binding = s?.bindings.get(name);
    if (activation !== undefined && isValueDef(binding))
      (written ??= new Map()).set(binding.value, activation);
  }
  if (written === undefined) return value;
  const variables: AssignedVariable[] = [];
  for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent) {
    const activation = callVariablesSource(s);
    if (activation === undefined) continue;
    for (const v of callVariables(ce, activation, s.bindings)) {
      if (variables.some((x) => x.definition === v.definition)) continue;
      variables.push({
        name: v.name,
        definition: v.definition,
        value: v.assigned ?? v.outer,
      });
    }
  }
  const result = withVariableValues(value, variables);
  const assigned = written;
  keepStoredValues(
    ce,
    variables.filter((v) => assigned.has(v.definition)),
    new Set(assigned.values()),
    stored
  );
  return evaluatedWithoutNames(value, result);
}

/** `after`, which is `before` with values in place of variables, evaluated when
 * it names no symbol: `x + 1` with the value 3 of a parameter is 4. A value that
 * names a symbol is not evaluated: that would read the value of the caller's
 * variable. */
function evaluatedWithoutNames(
  before: Expression,
  after: Expression
): Expression {
  return after !== before && after.symbols.length === 0
    ? after.evaluate()
    : after;
}

/**
 * Put the value of each of `variables`, the variables of the call that the body
 * is about to assign, in the values that name it: those of the locals and the
 * parameters of the blocks, the loops and the functions that are running in the
 * calls `calls`, which bind the variables, and those that a function or a lazy
 * collection held by one of them keeps. The assignment can be in a function that
 * the body calls: the scopes of a block that calls it are not around it.
 *
 * Each value is stored again (`stored`) while the variable of the call holds
 * its value, as an assignment made now would store it. So a function value
 * keeps the variable, and reads the value assigned later, and a lazy collection
 * keeps the value of now. A held argument is the expression of the caller, which
 * the body evaluates with the assigned value, so it does not change.
 */
function keepStoredValues(
  ce: ComputeEngine,
  variables: ReadonlyArray<AssignedVariable>,
  calls: Set<Scope>,
  stored: (value: Expression) => Expression
): void {
  for (const { definition, value } of variables) definition.value = value;
  const names = variables.map((v) => v.name);
  const pending: Scope[] = [];
  const frames = ce.contextStack;
  for (let i = frames.length - 1; i >= 0 && calls.size > 0; i--) {
    pending.push(frames[i].lexicalScope);
    calls.delete(frames[i].lexicalScope);
  }
  visitStoredActivations(
    ce,
    pending,
    [],
    (def, held) => {
      if (!names.some((name) => held.has(name))) return;
      let kept = stored(held);
      // A calculus operator that is not evaluated yet still names its
      // variable: the `D(e, v)` of `let r = if c > 0 { D(e, v) } else { 0 }`.
      if (!holdsFunctionElement(kept))
        kept = withVariableValues(kept, variables);
      kept = evaluatedWithoutNames(held, kept);
      if (kept !== held) replaceStoredValue(def, kept);
    },
    variables
  );
}

/** Visit the values kept alive by closures and lazy views, in the activation
 * that holds each value. Several closures can share an activation, and a
 * variable can hold a closure over itself. */
export function visitStoredActivations(
  ce: ComputeEngine,
  pending: Scope[],
  roots: Iterable<Expression>,
  visit: (def: BoxedValueDefinition, held: Expression) => void,
  skip: ReadonlyArray<AssignedVariable> = []
): void {
  const seen = new Set<unknown>();
  // The activations that the functions and the collections of `held` keep.
  const addKept = (held: Expression): void => {
    if (seen.has(held) || isData(held)) return;
    seen.add(held);
    if (isDictionary(held)) return held.values.forEach(addKept);
    if (!isFunction(held)) return;
    const kept = capturedActivationOf(held) ?? lazyViewActivationOf(held);
    if (kept !== undefined) pending.push(kept);
    if (held.operator !== 'Function') held.ops.forEach(addKept);
  };
  for (const root of roots) addKept(root);
  for (let from = pending.pop(); from !== undefined; from = pending.pop()) {
    for (let s: Scope | null = from; s; s = s.parent) {
      const scope = s;
      if (activationValuesOf(scope) === undefined || seen.has(scope)) continue;
      seen.add(scope);
      if (isCallVariablesScope(scope)) continue;
      ce._inScope(scope, () => {
        for (const binding of scope.bindings.values()) {
          if (!isValueDef(binding)) continue;
          const def = binding.value;
          if (skip.some((v) => v.definition === def)) continue;
          const held = def.storedValue;
          if (held === undefined || isData(held)) continue;
          addKept(held);
          if (!holdsArgumentAsWritten(def, held)) visit(def, held);
        }
      });
    }
  }
}

/** True when `value` names no variable: a number, a string, or a list or a tuple
 * of such data. */
function isData(value: Expression): boolean {
  if (isFunction(value))
    return value._numericStore !== undefined || value._isValueData();
  return !isSymbol(value) && !isDictionary(value);
}

/** True when `value` is a function, or a literal collection or a tagged value
 * of a nominal type with a function among its elements. `seen` holds the nodes
 * of this walk: a value can hold one node in several places. */
function holdsFunctionElement(
  value: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (isData(value) || seen.has(value)) return false;
  seen.add(value);
  const holds = (x: Expression): boolean => holdsFunctionElement(x, seen);
  if (isDictionary(value)) return value.values.some(holds);
  if (!isFunction(value)) return false;
  if (value.operator === 'Function') return true;
  return (
    (['List', 'Tuple', 'Set', 'KeyValuePair'].includes(value.operator) ||
      isTagConstructor(value.operatorDefinition)) &&
    value.ops.some(holds)
  );
}

/** Write `value` in `def`, also when `def` is a constant (`const r = …`): the
 * value is the one that `def` holds, with its earlier bindings preserved. */
export function replaceStoredValue(
  def: BoxedValueDefinition,
  value: Expression
): void {
  const flags = def as unknown as { _isConstant: boolean };
  const isConstant = flags._isConstant;
  flags._isConstant = false;
  try {
    def.value = value;
  } finally {
    flags._isConstant = isConstant;
  }
}
