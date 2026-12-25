/** The variables that the call of a function with `bind` parameters binds. */

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from './global-types.js';
import {
  activationRecordOf,
  activationValuesOf,
  activationView,
  bindCallAround,
  callVariablesSource,
  isCallVariablesScope,
} from './boxed-expression/ambient-chain.js';
import {
  parameterActivation,
  readsActivation,
  withCallableBinding,
} from './boxed-expression/binders.js';
import { isTagConstructor } from './boxed-expression/definition-guards.js';
import { holdsArgumentAsWritten } from './boxed-expression/held-argument-reads.js';
import {
  lazyViewActivationOf,
  pointVariables,
} from './boxed-expression/lazy-view-context.js';
import {
  computesElementsLater,
  markBindCall,
  recordsPendingValues,
  updatePendingValues,
} from './boxed-expression/pending-values.js';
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
  /** The definition of the variable around the call that it stands for. */
  source?: BoxedValueDefinition;
};

/** A variable of a call with the value that it holds, or that it stands for. */
type AssignedVariable = {
  name: string;
  definition: BoxedValueDefinition;
  value: Expression;
};

/** An `AssignedVariable` with the activation of its call. */
type ActiveVariable = AssignedVariable & { activation: Scope };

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
      const parameter = parameterActivation(ce, variable);
      const held = parameter?.value;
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
        source: parameter ?? def,
      });
    }
    return result;
  });
}

/** The names that a running call with `bind` parameters binds, by the
 * activation of the call (`beginCallVariables()`). */
const callBindings = new WeakMap<Scope, Scope['bindings']>();

/** Record that the current scope is the activation of a call with `bind`
 * parameters that binds the names `bindings`: a store that its body makes can
 * outlive the call (`storedOutsideCalls()`). */
export function beginCallVariables(
  ce: ComputeEngine,
  bindings: Scope['bindings']
): void {
  callBindings.set(ce.context.lexicalScope, bindings);
  markBindCall(ce.context.lexicalScope);
}

/**
 * `value`, which an assignment stores in `target`, with the variables of each
 * running call that the target outlives replaced by what they stand for around
 * the call, as the end of the call does for its value (`leavingBindScope()`,
 * `multi-clause.ts`): with `hold p(e, bind v) = { G = D(e, v); 0 }`, the global
 * `G` holds the derivative at the argument of the function that calls
 * `p(x^2, x)`.
 *
 * `target` is a name, a cell, a field or a tuple pattern of these, and
 * `undefined` for a cell or a field. A declaration does not come here: its
 * variable is a local, and its name can be the one of an outer variable. A
 * variable of the body, or of a function that the body calls, does not outlive
 * the call: its value stays an expression in the variable, which the body can
 * differentiate again. A cell and a field are shared, so their value never holds
 * the variable. A function value keeps the variable, and reads the value assigned
 * later.
 *
 * `listElements` gives the list variable of each target of the pattern that is an
 * element of one: the element is a part of the value of the variable. Any other
 * `At` target is a cell. `stored` gives the value that an assignment stores for a
 * value.
 */
export function storedOutsideCalls(
  ce: ComputeEngine,
  value: Expression,
  target: Expression | undefined,
  listElements: ReadonlyMap<Expression, string> | undefined,
  stored: (value: Expression) => Expression
): Expression {
  if (isData(value)) return value;
  const frames = ce._evalContextStack;
  let innermost = frames.length - 1;
  while (innermost >= 0 && !callBindings.has(frames[innermost].lexicalScope))
    innermost -= 1;
  if (innermost < 0) return value;

  const leaving = (
    part: Expression,
    to: Expression | undefined
  ): Expression => {
    if (
      isFunction(to, 'Tuple') &&
      (isFunction(part, 'Tuple') || isFunction(part, 'List')) &&
      part.nops === to.nops
    ) {
      const ops = part.ops.map((op, i) => leaving(op, to.ops[i]));
      return ops.every((op, i) => op === part.ops[i])
        ? part
        : ce.function(part.operator, ops);
    }
    const home = Math.min(
      ...targetScopes(ce, to, listElements).map((s) =>
        homeFrame(s, frames, innermost)
      )
    );
    let result = part;
    let around: Scope | undefined;
    // The innermost call first: its variable can stand for one of a call
    // around it.
    for (let i = innermost; i > home; i--) {
      const activation = frames[i].lexicalScope;
      if (!callBindings.has(activation)) continue;
      const next = withoutCallVariables(ce, result, activation, stored);
      if (next === result) continue;
      result = next;
      around = activation.parent ?? undefined;
    }
    return result === part
      ? part
      : ce._inScope(around, () => result.evaluate());
  };
  return leaving(value, target);
}

/** The scope that holds each variable that an assignment to `target` writes,
 * and `undefined` for a cell, a field or a name with no definition. */
function targetScopes(
  ce: ComputeEngine,
  target: Expression | undefined,
  listElements: ReadonlyMap<Expression, string> | undefined
): (Scope | undefined)[] {
  if (isFunction(target, 'Tuple'))
    return target.ops.flatMap((op) => targetScopes(ce, op, listElements));
  const name = isSymbol(target)
    ? target.symbol
    : target && listElements?.get(target);
  if (name === undefined) return [undefined];
  if (name === '_') return [];
  let s: Scope | null | undefined = ce.context.lexicalScope;
  while (s && !s.bindings.has(name)) s = s.parent;
  return [s ?? undefined];
}

/**
 * The position in `frames` of the frame that made the scope `scope` of a
 * variable: the variable outlives each call of a later frame. When the scope is
 * not the one of a running frame, it is the position of the last call with `bind`
 * parameters around it (a function that has ended made it, and a closure keeps
 * it), and -1 when there is none (a global). -1 also for `undefined`, the scope
 * of a cell or a field, which outlives every call. `innermost` is the position of
 * the innermost call with `bind` parameters.
 */
function homeFrame(
  scope: Scope | undefined,
  frames: ComputeEngine['_evalContextStack'],
  innermost: number
): number {
  if (scope === undefined) return -1;
  // A view of an activation shares its values (`activationView()`).
  const identity = (s: Scope): object => activationValuesOf(s) ?? s;
  // The usual target, a local of the body: its scope was made in the call.
  const around = new Set<object>();
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    around.add(identity(s));
  if (around.has(identity(frames[innermost].lexicalScope))) return innermost;

  const sought = identity(scope);
  const running = frames.findIndex((f) => identity(f.lexicalScope) === sought);
  if (running >= 0) return running;
  for (let i = innermost; i >= 0; i--) {
    const activation = frames[i].lexicalScope;
    if (callBindings.has(activation) && around.has(identity(activation)))
      return i;
  }
  return -1;
}

/** `value` with the variables of the running call whose activation is
 * `activation` replaced by the value that the body assigned to them, or by what
 * they stand for around the call. */
function withoutCallVariables(
  ce: ComputeEngine,
  value: Expression,
  activation: Scope,
  stored: (value: Expression) => Expression
): Expression {
  const bindings = callBindings.get(activation)!;
  if (![...bindings.keys()].some((name) => value.has(name))) return value;
  return ce._inScope(activation, () => {
    const variables: AssignedVariable[] = [];
    const lent: AssignedVariable[] = [];
    for (const v of callVariables(ce, activation, bindings)) {
      const variable = { ...v, value: v.assigned ?? v.outer };
      variables.push(variable);
      if (v.assigned === undefined) lent.push(variable);
    }
    // The variables hold their values while the value is stored, so that a
    // function in it keeps the variable. The rest of the body reads them with
    // no value again.
    let kept: Expression;
    for (const { definition, value } of lent) definition.value = value;
    try {
      kept = stored(value);
    } finally {
      for (const { definition, value } of lent)
        if (definition.value === value) definition.value = undefined;
    }
    return withValuesOutsideFunctions(ce, kept, variables);
  });
}

/** `value` with the values of `variables` in place of them, except in a function
 * that is `value` or one of its elements (`holdsFunctionElement()`): it keeps the
 * variable. `memo` holds the results of this walk: a value can hold one node in
 * several places. */
function withValuesOutsideFunctions(
  ce: ComputeEngine,
  value: Expression,
  variables: ReadonlyArray<AssignedVariable>,
  memo: Map<Expression, Expression> = new Map()
): Expression {
  const known = memo.get(value);
  if (known !== undefined) return known;
  const over = (x: Expression): Expression =>
    withValuesOutsideFunctions(ce, x, variables, memo);
  let result = value;
  if (!holdsFunctionElement(value))
    result = withVariableValues(value, variables);
  else if (!isFunction(value, 'Function'))
    result = withOperands(ce, value, over);
  memo.set(value, result);
  return result;
}

/** `value` with the image under `f` in place of each value of a dictionary, or of
 * each operand of a function expression. */
function withOperands(
  ce: ComputeEngine,
  value: Expression,
  f: (x: Expression) => Expression
): Expression {
  if (isDictionary(value)) {
    const values = value.values.map(f);
    if (values.every((x, i) => x === value.values[i])) return value;
    return ce.function(
      'Dictionary',
      value.keys.map((key, i) =>
        ce._fn('KeyValuePair', [ce.string(key), values[i]])
      )
    );
  }
  if (!isFunction(value)) return value;
  const ops = value.ops.map(f);
  if (ops.every((x, i) => x === value.ops[i])) return value;
  return withCallableBinding(value, () => ce.function(value.operator, ops));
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
 * argument of the call (`keepStoredValues()`). So does a value that names a
 * variable of another running call which stands for one of `targets`: with
 * `let k = () => { x = 5; 0 }; inner(x^2, x, k)`, a local of `inner` keeps the
 * derivative at the earlier `x`, also when `x` is an ordinary variable. `stored`
 * gives the value that an assignment stores for a value.
 */
export function assignedToCallVariable(
  ce: ComputeEngine,
  value: Expression,
  targets: ReadonlyArray<string | undefined>,
  stored: (value: Expression) => Expression
): Expression {
  let written: Map<BoxedValueDefinition, Scope> | undefined;
  const ordinary: AssignedVariable[] = [];
  for (const name of targets) {
    if (name === undefined) continue;
    let s: Scope | null = ce.context.lexicalScope;
    while (s && !s.bindings.has(name)) s = s.parent;
    const activation = s ? callVariablesSource(s) : undefined;
    const binding = s?.bindings.get(name);
    if (!isValueDef(binding)) continue;
    const definition = binding.value;
    if (activation !== undefined)
      (written ??= new Map()).set(definition, activation);
    else if (recordsPendingValues()) {
      const value = definition.value;
      if (value !== undefined) ordinary.push({ name, definition, value });
    }
  }
  if (written === undefined) {
    const standing = variablesStandingFor(ce, ordinary);
    if (standing.length > 0)
      keepStoredValues(ce, [], standing, new Set(), stored);
    return value;
  }
  const variables: ActiveVariable[] = [];
  for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent) {
    const activation = callVariablesSource(s);
    if (activation === undefined) continue;
    for (const v of callVariables(ce, activation, s.bindings)) {
      if (variables.some((x) => x.definition === v.definition)) continue;
      variables.push({
        name: v.name,
        definition: v.definition,
        value: v.assigned ?? v.outer,
        activation,
      });
    }
  }
  const result = withVariableValues(value, variables);
  const calls = written;
  const assigned = variables.filter((v) => calls.has(v.definition));
  keepStoredValues(
    ce,
    assigned,
    variablesStandingFor(ce, [...assigned, ...ordinary]),
    new Set(calls.values()),
    stored
  );
  return evaluatedWithoutNames(value, result);
}

/**
 * The variables of the running calls that stand for one of `assigned`, directly
 * or through the variable of another call, and that have no assigned value: with
 * `hold outer(e, bind v) = inner(e, v)`, the variable of the call of `inner`
 * stands for the one of `outer`. `assigned` are variables of the current scope.
 */
function variablesStandingFor(
  ce: ComputeEngine,
  assigned: ReadonlyArray<AssignedVariable>
): ActiveVariable[] {
  if (assigned.length === 0) return [];
  // A recursive function has several activations of one definition.
  const sources = assigned.map(({ definition, value }) => ({
    definition,
    value,
    record: activationRecordOf(definition, ce.context.lexicalScope),
  }));
  const result: ActiveVariable[] = [];
  // The outermost call first: a variable can stand for one of a call around it.
  for (const { lexicalScope: activation } of ce.contextStack) {
    const bindings = callBindings.get(activation);
    // A call binds the name of the variable that its caller passes.
    if (!bindings || !assigned.some(({ name }) => bindings.has(name))) continue;
    const variables = ce._inScope(activation, () =>
      callVariables(ce, activation, bindings)
    );
    for (const { name, definition, assigned: own, source } of variables) {
      if (own !== undefined || source === undefined) continue;
      const around = activationRecordOf(source, activation.parent);
      const from = sources.find(
        (x) => x.definition === source && x.record === around
      );
      const record = activationRecordOf(definition, activation);
      if (
        from === undefined ||
        sources.some((x) => x.definition === definition && x.record === record)
      )
        continue;
      sources.push({ definition, value: from.value, record });
      result.push({ name, definition, value: from.value, activation });
    }
  }
  return result;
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
 * the body calls: the scopes of a block that calls it are not around it. The
 * values that no variable holds are those of the operands evaluated before the
 * one that assigns, and of the elements that a loop has not visited
 * (`boxed-expression/pending-values.ts`).
 *
 * Each value is stored again (`stored`) while the variable of the call holds
 * its value, as an assignment made now would store it. So a function value
 * keeps the variable, and reads the value assigned later, and a lazy collection
 * keeps the value of now. A held argument is the expression of the caller, which
 * the body evaluates with the assigned value, so it does not change.
 *
 * `standing` are the variables of running calls that stand for an assigned
 * variable (`variablesStandingFor()`). They get its value in the same way, but
 * hold it only during this function: they have no assigned value, so the rest of
 * the body of their call reads the value assigned now.
 */
function keepStoredValues(
  ce: ComputeEngine,
  assigned: ReadonlyArray<ActiveVariable>,
  standing: ReadonlyArray<ActiveVariable>,
  calls: Set<Scope>,
  stored: (value: Expression) => Expression
): void {
  for (const { definition, value } of assigned) definition.value = value;
  if (standing.length === 0)
    return replaceInStoredValues(ce, assigned, calls, stored);
  const hold = (held: boolean): void => {
    for (const { definition, value, activation } of standing)
      ce._inScope(activation, () => {
        definition.value = held ? value : undefined;
      });
  };
  for (const { activation } of standing) calls.add(activation);
  hold(true);
  try {
    replaceInStoredValues(ce, [...assigned, ...standing], calls, stored);
  } finally {
    hold(false);
  }
}

/** Put the values of `variables`, which hold them, in the values that the calls
 * `calls` and the functions that run in them have stored
 * (`keepStoredValues()`). */
function replaceInStoredValues(
  ce: ComputeEngine,
  variables: ReadonlyArray<ActiveVariable>,
  calls: Set<Scope>,
  stored: (value: Expression) => Expression
): void {
  const names = [...new Set(variables.map((v) => v.name))];
  const records = variables.map((v) =>
    activationRecordOf(v.definition, v.activation)
  );
  const frames = ce.contextStack;
  const pending: Scope[] = [];
  for (let i = frames.length - 1; i >= 0 && calls.size > 0; i--) {
    pending.push(frames[i].lexicalScope);
    calls.delete(frames[i].lexicalScope);
  }

  // The first defined result of `read` for `scope`, then for the calls with
  // `bind` parameters around it. A function that got a value as an argument does
  // not reach the call whose variable the value names. Two calls of a recursive
  // function can have one definition of the variable: the nearest one is named.
  const fromCallsAround = <T>(
    scope: Scope,
    read: (from: Scope) => T | undefined
  ): T | undefined => {
    for (let s: Scope | undefined = scope; s; s = bindCallAround(s)) {
      const result = read(s);
      if (result !== undefined) return result;
    }
    return undefined;
  };
  // Scopes that name the same variables share a reader, so a value that several
  // of them hold is read once.
  const readers = new Map<Scope, ValueReader>();
  const readersByVariables = new Map<string, ValueReader>();
  const readerFrom = (scope: Scope): ValueReader => {
    let reader = readers.get(scope);
    if (reader !== undefined) return reader;
    const isNamed = variables.map(
      (v, i) =>
        fromCallsAround(scope, (s) => activationRecordOf(v.definition, s)) ===
        records[i]
    );
    const unset = names.filter(
      (name) => fromCallsAround(scope, (s) => holdsCallValue(s, name)) === false
    );
    const key = JSON.stringify([isNamed, unset]);
    reader = readersByVariables.get(key);
    if (reader === undefined) {
      const named = variables.filter((_, i) => isNamed[i]);
      reader = { named, unset, pending: new Map() };
      readersByVariables.set(key, reader);
    }
    readers.set(scope, reader);
    return reader;
  };

  // True when `value` can name one of the variables. A function reads them when
  // it is called.
  const canChange = (value: Expression): boolean =>
    !isFunction(value, 'Function') && names.some((name) => value.has(name));
  // `held`, a value of the current scope, after the assignment.
  const keptValue = (
    held: Expression,
    { named, unset }: ValueReader
  ): Expression => {
    if (!named.some(({ name }) => held.has(name))) return held;
    // A calculus operator that is not evaluated yet still names its variable: the
    // `D(e, v)` of `let r = if c > 0 { D(e, v) } else { 0 }`.
    const kept = (x: Expression): Expression =>
      withValuesOutsideFunctions(
        ce,
        ce._inScope(scopeReaching(ce.context.lexicalScope, named), () =>
          stored(x)
        ),
        named
      );
    if (unset.length === 0) return evaluatedWithoutNames(held, kept(held));
    const memo = new Map<Expression, Expression>();
    const seen = new Map<Expression, boolean>();
    const over = (x: Expression): Expression => {
      let result = memo.get(x);
      if (result !== undefined) return result;
      if (!readsAtOneOf(x, unset, seen)) result = kept(x);
      else if (x.isScoped || pointVariables(x).length > 0) result = x;
      else result = withOperands(ce, x, over);
      memo.set(x, result);
      return result;
    };
    return evaluatedWithoutNames(held, over(held));
  };

  for (let i = frames.length - 1; i >= frames.length - pending.length; i--) {
    const scope = frames[i].lexicalScope;
    const update = (value: Expression): Expression => {
      if (!canChange(value)) return value;
      const reader = readerFrom(scope);
      let kept = reader.pending.get(value);
      if (kept !== undefined) return kept;
      kept = computesElementsLater(value) ? value : keptValue(value, reader);
      // No read evaluates an operand again, as one of a local does: an `if`
      // that the variable did not decide is evaluated here.
      if (
        kept !== value &&
        reader.named.every((v) => v.value.symbols.length === 0)
      )
        kept = kept.evaluate();
      reader.pending.set(value, kept);
      return kept;
    };
    ce._inScope(scope, () => updatePendingValues(frames[i], names, update));
  }
  visitStoredActivations(
    ce,
    pending,
    [],
    (def, held) => {
      if (!canChange(held)) return;
      const kept = keptValue(held, readerFrom(ce.context.lexicalScope));
      if (kept !== held) replaceStoredValue(def, kept);
    },
    variables
  );
}

/** How `replaceInStoredValues()` reads the values that a scope holds. */
type ValueReader = {
  /** The variables that a value can name there. */
  named: ReadonlyArray<ActiveVariable>;
  /** The names that denote the variable of a call that has no value: it stands
   * for a variable that is not assigned now. A store finds the variable of a
   * calculus operator by name, and would read it at the one of a call around. */
  unset: ReadonlyArray<string>;
  /** The values that no variable holds, as they are after the assignment. */
  pending: Map<Expression, Expression>;
};

/** True when `value` has a calculus operator that is not evaluated yet and whose
 * value is read at a variable with one of `names`. `seen` holds the results of
 * this walk: a value can hold one node in several places. */
function readsAtOneOf(
  value: Expression,
  names: ReadonlyArray<string>,
  seen: Map<Expression, boolean>
): boolean {
  const known = seen.get(value);
  if (known !== undefined) return known;
  let result = false;
  if (isDictionary(value))
    result = value.values.some((x) => readsAtOneOf(x, names, seen));
  else if (isFunction(value))
    result =
      pointVariables(value).some(({ name }) => names.includes(name)) ||
      value.ops.some((x) => readsAtOneOf(x, names, seen));
  seen.set(value, result);
  return result;
}

/** Whether the variable `name` of the nearest call on the links from `from`
 * holds a value, or `undefined` when no call there binds `name`. */
function holdsCallValue(from: Scope, name: string): boolean | undefined {
  for (let s: Scope | null | undefined = from; s; s = s.parent) {
    if (!isCallVariablesScope(s) && !callBindings.has(s)) continue;
    const binding = s.bindings.get(name);
    if (isValueDef(binding))
      return (
        activationRecordOf(binding.value, s)?.get(binding.value) !== undefined
      );
  }
  return undefined;
}

/** `scope`, or a scope inside it, from which each of `variables` is in reach. The
 * frame of a function that the body of a call passes a value to does not chain
 * to the call: with `hold h(e, bind v) = f(D(e, v))`, the frame of `f` holds a
 * value that names the variable of the call of `h`. */
function scopeReaching(
  scope: Scope,
  variables: ReadonlyArray<ActiveVariable>
): Scope {
  let result = scope;
  for (const { name, definition, activation } of variables)
    if (
      activationRecordOf(definition, scope) !==
      activationRecordOf(definition, activation)
    )
      result = activationView(activation, [name], result);
  return result;
}

/** Visit the values kept alive by closures and lazy views, in the activation
 * that holds each value. Several closures can share an activation, and a
 * variable can hold a closure over itself. */
export function visitStoredActivations(
  ce: ComputeEngine,
  pending: Scope[],
  roots: Iterable<Expression>,
  visit: (def: BoxedValueDefinition, held: Expression) => void,
  skip: ReadonlyArray<ActiveVariable> = []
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
          if (
            skip.some(
              (v) =>
                v.definition === def &&
                activationRecordOf(def, v.activation) ===
                  activationValuesOf(scope)
            )
          )
            continue;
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
