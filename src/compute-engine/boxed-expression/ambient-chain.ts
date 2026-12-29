import type { BoxedDefinition, Expression, Scope } from '../global-types.js';

// Runtime activations have private bindings but denote their template's
// lexical level. Both synchronous and asynchronous children need this link
// when their canonical parent is the template rather than the active scope.
const scopeTemplates = new WeakMap<Scope, Scope>();

// The scopes that have had at least one activation. A scope that is not in
// this set cannot have an activation on a chain, so `activationOnLinks`
// answers it without a walk of the links.
const activatedTemplates = new WeakSet<Scope>();

// The scopes that hold no values (`markValueFreeScope()`).
const valueFreeScopes = new WeakSet<Scope>();

// The values of an activation: for each static definition of its template,
// its value in this evaluation of the node.
const activationValues = new WeakMap<Scope, Map<object, unknown>>();

// The contained runs (`contained-writes.ts`) that were in progress when
// each activation was made, by its values: the run that made it is one of
// them (the runs of several engines can be in progress at once, across the
// waits of their asynchronous routes). An activation made outside every
// contained run has no entry. The values that a later activation shares
// (`scopeWithoutBindings()`) keep their entry, and a copy of them
// (`renewIterationActivation()`) gets the entry of the values it copies.
const activationRuns = new WeakMap<Map<object, unknown>, readonly object[]>();

// The contained runs in progress, of every engine, in the order they started.
const runsInProgress: object[] = [];

/** Record that the contained run `run` starts: the activations made until
 * `endActivationRun(run)` are made in it. */
export function beginActivationRun(run: object): void {
  runsInProgress.push(run);
}

/** Record that the contained run `run` ends. */
export function endActivationRun(run: object): void {
  const i = runsInProgress.lastIndexOf(run);
  if (i >= 0) runsInProgress.splice(i, 1);
}

/** True when the contained run `run` was in progress when the activation
 * whose values are `values` was made. */
export function activationMadeIn(
  values: Map<object, unknown>,
  run: object
): boolean {
  return activationRuns.get(values)?.includes(run) === true;
}

// A static definition of a scope that has had an activation: its value is
// read and written in an activation (`activationRecordOf()`). A field of the
// definition, not a side table: it is read at each read of a value.
type ActivatedDefinition = { _activated?: true };

/**
 * Record that `scope` is an activation of `template`, or holds the values
 * of an evaluation with no template (a call frame). `values` holds the
 * value of each static definition in this evaluation. With `known`, the
 * definitions of `values` are those of an activation registered before,
 * and are already marked (`ActivatedDefinition`).
 */
function registerScopeActivation(
  scope: Scope,
  template: Scope | undefined,
  values?: Map<object, unknown>,
  known = false
): void {
  if (template !== undefined) {
    scopeTemplates.set(scope, template);
    activatedTemplates.add(template);
  }
  if (values === undefined) return;
  activationValues.set(scope, values);
  if (known) return;
  if (runsInProgress.length > 0)
    activationRuns.set(values, runsInProgress.slice());
  for (const def of values.keys())
    (def as ActivatedDefinition)._activated = true;
}

// The body scope of the function literal that each call frame applies
// (`registerCallFrame()`).
const frameBodies = new WeakMap<Scope, Scope>();

// The node that each activation evaluates, by the values of the activation
// (`activationCodeOf()`).
const activationCode = new WeakMap<Map<object, unknown>, Expression>();

/**
 * Record that `frame` is the call frame of an application of the function
 * literal whose body scope is `bodyScope`: an activation of that scope,
 * whose `values` hold the parameters and the locals of the body in this
 * call. Its parent is the activation that the function value keeps. `code` is
 * the body that the call evaluates (`activationCodeOf()`). `bindCall` is the
 * activation of the nearest running call with `bind` parameters
 * (`bindCallAround()`).
 */
export function registerCallFrame(
  frame: Scope,
  bodyScope: Scope,
  values: Map<object, unknown>,
  code?: Expression,
  bindCall?: Scope
): void {
  frameBodies.set(frame, bodyScope);
  activatedTemplates.add(bodyScope);
  registerScopeActivation(frame, undefined, values);
  if (code !== undefined) activationCode.set(values, code);
  if (bindCall !== undefined) bindCallsAround.set(values, bindCall);
}

// For the values of a call frame, the activation of the nearest call with
// `bind` parameters that was running when the frame was made.
const bindCallsAround = new WeakMap<Map<object, unknown>, Scope>();

/**
 * The activation of the call with `bind` parameters that was the nearest one
 * when the function whose frame is on the links from `from` was called, or
 * `undefined` when none was running. An argument of the function can name a
 * variable of that call, which the frame does not reach. The answer is the same
 * after the function has returned, for a closure that it made.
 */
export function bindCallAround(from: Scope): Scope | undefined {
  for (let s: Scope | null | undefined = from; s; s = s.parent) {
    const values = activationValues.get(s);
    const call = values && bindCallsAround.get(values);
    if (call !== undefined) return call;
  }
  return undefined;
}

/**
 * The node that the activation `scope` evaluates (the body of a function, a
 * block, a loop): every write of a variable of the activation is written in it.
 * `undefined` when the node is not known, or when the body of another function
 * can write a variable of the activation (`activationView()`).
 */
export function activationCodeOf(scope: Scope): Expression | undefined {
  const values = activationValues.get(scope);
  return values && activationCode.get(values);
}

/** The body scope that the call frame `scope` applies, or `undefined` when
 * `scope` is not a call frame. */
export function callFrameBodyOf(scope: Scope): Scope | undefined {
  return frameBodies.get(scope);
}

// The body scope of the function literal that the scope of the body of each
// function value stands for (`registerFunctionValueScope()`).
const valueBodyTemplates = new WeakMap<Scope, Scope>();

/**
 * Record that `scope`, the scope of the body `Block` of a function value,
 * stands for `template`, the body scope of the literal the value was made
 * from. Its parent is the activation that the value keeps; its operands,
 * and the scopes nested in them, are those of the literal.
 */
export function registerFunctionValueScope(
  scope: Scope,
  template: Scope
): void {
  valueBodyTemplates.set(scope, template);
}

/** The body scope of the literal that the function value whose body scope is
 * `scope` was made from, or `undefined` when `scope` is not the body scope
 * of a function value. */
export function functionValueTemplateOf(scope: Scope): Scope | undefined {
  return valueBodyTemplates.get(scope);
}

/** The scope of the text that `scope` is a run-time copy of: the body scope
 * that a call frame applies (`callFrameBodyOf()`), the scope that an
 * activation activates (`scopeActivationTemplate()`), or the body scope of
 * the literal that a function value was made from
 * (`functionValueTemplateOf()`). `undefined` when `scope` is no such copy. */
export function writtenScopeOf(scope: Scope): Scope | undefined {
  return (
    callFrameBodyOf(scope) ??
    scopeActivationTemplate(scope) ??
    functionValueTemplateOf(scope)
  );
}

/** True when the chain of parents of `scope` holds an activation. */
export function holdsActivation(scope: Scope | null | undefined): boolean {
  for (let s = scope; s != null; s = s.parent)
    if (activationValues.has(s)) return true;
  return false;
}

/** True when the value of the static definition `def` is held by the
 * activations of its scope. */
export function isActivatedDefinition(def: object): boolean {
  return (def as ActivatedDefinition)._activated === true;
}

/**
 * The values of the first activation on the links from `from` (the parents
 * of the scopes) that holds the static definition `def`, or `undefined`
 * when there is none: the definition is read outside any evaluation of its
 * node, and it has no value. With `skipCallFrames`, the activation of a
 * call (registered with no template) does not answer.
 */
export function activationRecordOf(
  def: object,
  from: Scope | null | undefined,
  skipCallFrames = false
): Map<object, unknown> | undefined {
  for (let s = from; s != null; s = s.parent) {
    if (skipCallFrames && !scopeTemplates.has(s)) continue;
    const values = activationValues.get(s);
    if (values?.has(def)) return values;
  }
  return undefined;
}

/** The values that the activation `scope` holds, or `undefined` when
 * `scope` is not an activation. */
export function activationValuesOf(
  scope: Scope
): Map<object, unknown> | undefined {
  return activationValues.get(scope);
}

/**
 * Record that `scope` holds no values: the boxing puts it between a node and
 * an expression that it boxes, and each of its bindings is a definition whose
 * value an activation of another scope holds (the frame of the outer names
 * of the initial value of a `Declare`, `withOuterNames()` of
 * `library/core.ts`; the scope of a borrowed binding,
 * `withBorrowedBinding()` and `withLibraryBindings()` of `binders.ts`). It is
 * never evaluated as a node, so it gets no activation of its own: an
 * evaluation that runs in it reads each value in the activation of the scope
 * that holds the definition, and the activation that a function literal
 * boxed in it keeps is a copy of it, with no values, linked to the
 * activation of its parent (`scopeActivation()`).
 */
export function markValueFreeScope(scope: Scope): void {
  valueFreeScopes.add(scope);
}

/** True when `scope` holds no values (`markValueFreeScope()`). */
export function isValueFreeScope(scope: Scope): boolean {
  return valueFreeScopes.has(scope);
}

export function scopeActivationTemplate(scope: Scope): Scope | undefined {
  return scopeTemplates.get(scope);
}

/**
 * The activation of `scope` on the links from `from` (the parents of the
 * scopes, `from` included): an activation of `scope`, the frame of a call
 * that applies it, or `scope` itself, whichever the links reach first;
 * `scope` when they reach none of them. No evaluation runs in a scope of saved
 * variables (`savedVariablesScope()`): the result is a copy of it on the
 * activation of its parent.
 */
export function activationOnLinks(
  from: Scope | null | undefined,
  scope: Scope
): Scope {
  const saved = savedVariables.get(scope);
  if (saved !== undefined && scope.parent) {
    const parent = activationOnLinks(from, scope.parent);
    return parent === scope.parent
      ? scope
      : savedVariablesScope(parent, scope.bindings, saved);
  }
  if (!activatedTemplates.has(scope)) return scope;
  for (let s = from; s != null; s = s.parent)
    if (
      s === scope ||
      scopeTemplates.get(s) === scope ||
      frameBodies.get(s) === scope
    )
      return s;
  return scope;
}

// The definitions that only a symbol holds, and no scope.
const closedDefinitions = new WeakSet<object>();

/** Record that no scope holds the definition `def` (`closedSymbol()`,
 * `function-utils.ts`). */
export function markClosedDefinition(def: object): void {
  closedDefinitions.add(def);
}

/** Whether no scope holds the definition of the symbol `x`. Its name does not denote
 * it, so a copy or a call by that name is another expression. */
export function isClosedSymbol(x: Expression): boolean {
  return closedValue(x) !== undefined;
}

/** The value of the symbol `x` when no scope holds its definition: what the symbol is
 * written as, because its name means nothing elsewhere. */
export function closedValue(x: Expression): Expression | undefined {
  const def = x.valueDefinition;
  return def !== undefined && closedDefinitions.has(def)
    ? def.value
    : undefined;
}

/** Whether the values of the names of `scope` are in an activation of it: the scope is
 * in a function or a block that was evaluated, and is not an activation. The scope of a
 * program or of a document holds its own values. */
function isTemplate(scope: Scope): boolean {
  if (activationValues.has(scope)) return false;
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    if (activationValues.has(s) || activatedTemplates.has(s)) return true;
  return false;
}

/** The scope around a node that was written in the scope `written` and is evaluated
 * on the links from `from`: the activation of `written`, or `from` when it has none on
 * these links. A value that a call receives or that a variable holds was written
 * outside the frame that reads it. */
export function scopeAroundWritten(
  from: Scope | undefined,
  written: Scope | null | undefined
): Scope | undefined {
  if (!written) return from;
  const scope = definingActivation(from, {
    parent: written,
    bindings: new Map(),
  });
  return scope === written &&
    isTemplate(written) &&
    !chainContains(from, written)
    ? from
    : (scope ?? from);
}

/**
 * The parent of a call frame of the function literal whose body scope is
 * `bodyScope`, for a call made while `from` is the lexical scope: the
 * activation of the scope that the literal is written in on the links from
 * `from` (`activationOnLinks()`), or that scope itself.
 *
 * A defining scope with no activation on the links is a copy whose parent
 * is the activation of the nearest enclosing scope that has one: a scope
 * that holds no values (`markValueFreeScope()`, the frame of the outer
 * names of a `let`) is never on the links, and the body of a callback that a
 * lazy `Map` lowered is not when the callback was never applied. Without
 * the copy, the chain goes on to a template that holds no values, and a
 * local or a parameter of the enclosing call read in the body has none.
 */
export function definingActivation(
  from: Scope | null | undefined,
  bodyScope: Scope
): Scope | null {
  const scope = bodyScope.parent;
  if (!scope) return scope;
  const active = activationOnLinks(from, scope);
  if (active !== scope) return active;
  const outer = definingActivation(from, scope);
  return outer === scope.parent || !outer
    ? scope
    : scopeActivation(outer, scope);
}

/**
 * Whether `scope` is reached by walking the parent links up from `from`
 * (`from` itself included). A root scope's parent link may be `undefined`
 * rather than `null` (the first frame is pushed with no context to read a
 * parent from).
 */
export function chainContains(
  from: Scope | null | undefined,
  scope: Scope
): boolean {
  for (let s = from; s != null; s = s.parent)
    if (s === scope || scopeTemplates.get(s) === scope) return true;
  return false;
}

/**
 * An activation of `scope` for one evaluation of the node that holds it:
 * the bindings of `scope` (the static definitions) and the value of each of
 * its locals in this evaluation: a local of a block and a variable of a
 * binder (`markBinderVariable()`), each of which starts with no value. A
 * binding of another kind that the
 * scope holds (a parameter of an enclosing function literal, a name that
 * the boxing declared there) is not a local of the node, and its value is
 * held elsewhere. Its parent is `parent`, the activation in which the node
 * is evaluated (the current lexical scope).
 *
 * The activation of a scope that holds no values (`markValueFreeScope()`)
 * holds none: the value of each of its bindings is read in the activation
 * of the scope that holds it, on the links from `parent`.
 *
 * `code` is the node that holds the scope (`activationCodeOf()`).
 */
export function scopeActivation(
  parent: Scope | null | undefined,
  scope: Scope,
  code?: Expression
): Scope {
  const result: Scope = {
    ...scope,
    parent: parent ?? scope.parent,
    bindings: new Map(scope.bindings),
  };
  if (valueFreeScopes.has(scope)) {
    registerScopeActivation(result, scope);
    return result;
  }
  const values = new Map<object, unknown>();
  for (const [name, binding] of scope.bindings) {
    if (!('value' in binding)) continue;
    const def = binding.value as unknown as {
      isConstant: boolean;
      _blockLocal?: boolean;
      _programVariable?: boolean;
      _isBinderVariable?: boolean;
    };
    if (
      (def._blockLocal === true && !def._programVariable) ||
      (!def.isConstant &&
        (def._isBinderVariable === true ||
          scope.binderNames?.has(name) === true))
    )
      values.set(def, undefined);
  }
  registerScopeActivation(result, scope, values);
  if (code !== undefined) activationCode.set(values, code);
  return result;
}

/**
 * Give the iteration that is about to write the binder variable `name` an
 * activation of its own. When the top frame of `stack` is an activation
 * that holds the value of `name`, the frame gets a new activation of the
 * same template, with the same parent, whose values start as a copy of the
 * previous ones. A function value made in the previous iteration keeps the
 * previous activation, and so the value of `name` in that iteration.
 */
export function renewIterationActivation(
  scope: Scope,
  name: string
): Scope | undefined {
  const template = scopeTemplates.get(scope);
  const values = activationValues.get(scope);
  if (template === undefined || values === undefined) return;
  const binding = template.bindings.get(name) as { value?: object } | undefined;
  if (binding?.value === undefined || !values.has(binding.value)) return;
  const fresh: Scope = { ...scope, bindings: new Map(scope.bindings) };
  const copy = new Map(values);
  registerScopeActivation(fresh, template, copy, true);
  const runs = activationRuns.get(values);
  if (runs !== undefined) activationRuns.set(copy, runs);
  const code = activationCode.get(values);
  if (code !== undefined) activationCode.set(copy, code);
  return fresh;
}

/**
 * The scope `scope` without its bindings of `names`, with the same parent.
 * When `scope` is an activation, the result is an activation of the same
 * template that shares its values: a write of another local of `scope` in
 * the result is a write in `scope`. A name of `names` then resolves in the
 * parents of `scope`, for a read and for a write by name (`Assign`).
 */
export function scopeWithoutBindings(
  scope: Scope,
  names: Iterable<string>
): Scope {
  const bindings = new Map(scope.bindings);
  for (const name of names) bindings.delete(name);
  const result: Scope = { ...scope, bindings };
  const values = activationValues.get(scope);
  if (values !== undefined)
    registerScopeActivation(result, scopeTemplates.get(scope), values, true);
  return result;
}

// For each scope around a calculus node of a stored collection, the symbols
// that its variables held at the assignment (`savedVariablesScope()`).
const savedVariables = new WeakMap<Scope, ReadonlyMap<string, Expression>>();

/**
 * A scope with the parent `parent`, for a calculus node of a lazy collection that
 * an assignment stores. It binds each name of `values`, a variable of the node, to
 * the definition of the same name in `bindings`. The value of the node is an
 * expression in the symbols `values`, which the variables held at the
 * assignment, and not in the variables of the program (`symbolAround()`).
 */
export function savedVariablesScope(
  parent: Scope,
  bindings: Map<string, BoxedDefinition>,
  values: ReadonlyMap<string, Expression>
): Scope {
  const scope: Scope = { parent, bindings };
  savedVariables.set(scope, values);
  return scope;
}

/** The symbol that the variable `name` held at the assignment, when the first
 * scope on the links from `from` that binds `name` is made by
 * `savedVariablesScope()`, and `undefined` otherwise. */
export function savedVariable(
  from: Scope | null | undefined,
  name: string
): Expression | undefined {
  let s = from;
  while (s && !s.bindings.has(name)) s = s.parent;
  return s ? savedVariables.get(s)?.get(name) : undefined;
}

// The scopes that hold variables of a call for the body of the function that
// it calls (`activationView()`), with the activation of the call.
const callVariableScopes = new WeakMap<Scope, Scope>();

/** The activation of the call whose variables `scope` holds
 * (`isCallVariablesScope()`), or `undefined` for another scope. */
export function callVariablesSource(scope: Scope): Scope | undefined {
  return callVariableScopes.get(scope);
}

/** True when each binding of `scope` is a variable of the call of a function
 * with `bind` parameters, or of a binder around that call, which `scope` makes
 * visible to the body of the function. */
export function isCallVariablesScope(scope: Scope): boolean {
  return callVariableScopes.has(scope);
}

/**
 * A scope with the parent `parent` that holds only the bindings `names` of
 * the activation `scope` and shares its values: a value written in one is
 * read in the other.
 */
export function activationView(
  scope: Scope,
  names: Iterable<string>,
  parent: Scope | null
): Scope {
  const bindings = new Map<string, BoxedDefinition>();
  for (const name of names) {
    const binding = scope.bindings.get(name);
    if (binding !== undefined) bindings.set(name, binding);
  }
  // A name that the boxing leaves free has its home outside the view.
  const view: Scope = { parent, bindings, noAutoDeclare: true };
  // The source can be a view: the function of a call can call another one.
  callVariableScopes.set(view, callVariableScopes.get(scope) ?? scope);
  const values = activationValues.get(scope);
  if (values !== undefined) {
    registerScopeActivation(view, undefined, values, true);
    // The body of the called function can write the variables.
    activationCode.delete(values);
  }
  return view;
}

// The values of the activations of the calls whose value has left them
// (`endCallVariables()`).
const endedCalls = new WeakSet<Map<object, unknown>>();

/**
 * Record that the value of the call whose activation is `scope` leaves the
 * call, and what each variable that the call binds stands for from then on: a
 * function that the call made can still read it, through a view of the
 * activation (`activationView()`).
 */
export function endCallVariables(
  scope: Scope,
  meanings: ReadonlyMap<object, unknown>
): void {
  const values = activationValues.get(scope);
  if (values === undefined) return;
  for (const [def, value] of meanings) {
    values.set(def, value);
    (def as ActivatedDefinition)._activated = true;
  }
  endedCalls.add(values);
}

/**
 * The scope that the boxing made for the activation `from` (the template of
 * an activation, the body scope of a call frame, or `from` itself), or
 * `undefined` when a name can resolve otherwise from it than from `from`:
 * the parents of both must correspond level by level, with the same
 * bindings, until they reach the same scope. They do not when an evaluation
 * declared a name in an activation, or when the node is evaluated in another
 * place than the one it was written in (a held argument).
 *
 * An expression boxed in the result reads the value of each local in the
 * activation of the evaluation in progress, so it can serve every activation
 * that has this static scope.
 */
export function staticScopeOf(from: Scope): Scope | undefined {
  const result = staticHalfOf(from) ?? from;
  let s: Scope | null | undefined = from;
  let t: Scope | null | undefined = result;
  while (s !== t) {
    if (s == null || t == null || staticHalfOf(s) !== t) return undefined;
    if (s.bindings !== t.bindings) {
      if (s.bindings.size !== t.bindings.size) return undefined;
      for (const [name, binding] of s.bindings)
        if (!isSameBinding(t.bindings.get(name), binding)) return undefined;
    }
    s = s.parent;
    t = t.parent;
  }
  return result;
}

/** True when the bindings `a` and `b` hold the same definition. The call
 * frame of a function literal wraps the definition of a parameter in a
 * binding of its own. */
function isSameBinding(
  a: BoxedDefinition | undefined,
  b: BoxedDefinition
): boolean {
  return (
    a === b ||
    (a !== undefined &&
      'value' in a &&
      'value' in b &&
      a.value !== undefined &&
      a.value === b.value)
  );
}

/** The scope that `scope` is an activation of, or whose function literal
 * the call frame `scope` applies; `undefined` for another scope. */
function staticHalfOf(scope: Scope): Scope | undefined {
  return scopeTemplates.get(scope) ?? frameBodies.get(scope);
}

/**
 * True when every name resolves from the scope `a` as it resolves from the
 * scope `b`: the two chains of parents reach the same scope, and before it
 * they have, level by level, the same template (an activation of the same
 * scope, the frame of a call of the same function literal) and the same
 * bindings. Two activations of one scope are equivalent unless an
 * evaluation declared a name in one of them. The values that the
 * activations hold may differ: a cache keyed on the chain records the
 * values it reads (`effects-of.ts`).
 */
export function equivalentChains(
  a: Scope | null | undefined,
  b: Scope | null | undefined
): boolean {
  while (a !== b) {
    if (a == null || b == null) return false;
    const ka = scopeTemplates.get(a) ?? frameBodies.get(a);
    if (
      ka === undefined ||
      ka !== (scopeTemplates.get(b) ?? frameBodies.get(b))
    )
      return false;
    if (a.bindings !== b.bindings) {
      if (a.bindings.size !== b.bindings.size) return false;
      for (const [name, binding] of a.bindings)
        if (b.bindings.get(name) !== binding) return false;
    }
    a = a.parent;
    b = b.parent;
  }
  return true;
}
