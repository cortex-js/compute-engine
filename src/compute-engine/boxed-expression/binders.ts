import { carryImplicitLiteral } from './implicit-variable-rule.js';
import { ruleWildcardNames } from './pattern-utils.js';
import {
  canonicalRequest,
  captureFormulaRequest,
  isFormulaHead,
  pendingFormula,
  preserveConstruction,
  rewriteQuotedOperand,
} from './quotation.js';
import { isLiteralUnitOperand } from './operand-evaluation.js';
import {
  activationOnLinks,
  markValueFreeScope,
  scopeActivationTemplate,
  writtenScopeOf,
} from './ambient-chain.js';
import {
  externalFactScope,
  retiredBindingScope,
} from './forward-call-reference.js';
import type {
  BoxedBaseDefinition,
  BoxedDefinition,
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  Expression,
  EvaluateOptions,
  FunctionInterface,
  IComputeEngine as ComputeEngine,
  Scope,
  TaggedValueDefinition,
} from '../global-types.js';
import {
  isFunction,
  isSymbol,
  isDictionary,
  isNumber,
  isString,
  isFreeName,
  isFreeCallHead,
  freeBinding,
} from './type-guards.js';
import { holdsFunction } from './definition-guards.js';
import {
  ANONYMOUS_SLOT_NAMES,
  functionLiteralParameterNames,
  isFunctionLiteralParameter,
} from './function-literal.js';
import { assertLiveBinding, isTombstoned } from './binding-tombstone.js';
import {
  binderBoundAt,
  declaredBinders,
  mapOwnIndexClause,
  matchCaseCaptureNames,
  ownIndexClauseAt,
  setBuilderVariables,
  type DeclaredBinders,
} from './binding-sites.js';
import { isInvalidNonCollection } from './error-value.js';
import {
  readHeldArgument,
  readHeldArgumentAsync,
} from './held-argument-reads.js';
import { copyContextStack } from './evaluation-epoch.js';
import {
  isLibraryOperator,
  isQualifiedName,
  shadowedLibraryNames,
} from '../library-shadowing.js';
import {
  inStaticTypingView,
  staticBindingIn,
  staticParentOf,
} from '../static-typing-view.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from './definition-restore-point.js';

/**
 * The names bound BY THIS NODE (not by its descendants).
 *
 * Three sources: a scoped expression (`Block`, `Sum`, `Comprehension`, …) owns
 * a `localScope` whose bindings are its bound variables, a `Function` literal
 * binds its parameter list, and a `MatchCase` binds the captures of its
 * pattern (`matchCaseCaptureNames()`, `binding-sites.ts`) in its guard and
 * its body.
 *
 * Lives in its own module because both the traversal in `utils.ts`
 * (`collectBinderNames`, for capture-avoiding substitution) and the equality
 * walk in `compare.ts` (which compares a bound occurrence by name and a free
 * one by binding) need it — and importing `utils.ts` from `compare.ts` closes
 * the cycle `compare → utils → abstract-boxed-expression → compare`.
 */
export function boundVariableNames(expr: Expression): readonly string[] {
  // Fast path: most nodes bind nothing. `same()` asks this of EVERY function
  // node it descends through, so returning a shared empty array rather than a
  // fresh one keeps the equality walk allocation-free on the hot path.
  const bindings = expr.localScope?.bindings;
  const isLambda = isFunction(expr, 'Function');
  // A `MatchCase` has no scope: it binds the captures of its pattern.
  if (!isLambda && !bindings?.size) return matchCaseCaptureNames(expr);

  const names: string[] = [];
  if (bindings) names.push(...bindings.keys());
  if (isLambda) {
    // Every name the parameter list binds — a destructuring parameter
    // (`((p, q)) => …`) binds each of its pattern's leaves, and a walk that
    // missed them would treat a body occurrence of `p` as free.
    const ops = expr.ops;
    for (let i = 1; i < ops.length; i++)
      names.push(...functionLiteralParameterNames(ops[i]));
  }
  return names.length === 0 ? NO_BINDERS : names;
}

const NO_BINDERS: readonly string[] = [];

/**
 * The names bound by `expr` that are IN SCOPE in its operand `index`.
 *
 * The same list as {@link boundVariableNames} for most binders. A binder whose
 * sites are iterator CLAUSES (`BindingSite.clauseLocal`: `Sum`, `Product`,
 * `Comprehension`, `Loop`, …) binds each index from its own clause onward:
 * in `Comprehension(b, Element(i, [j, j+1]), Element(j, [10, 20]))` the first
 * clause's collection reads the ENCLOSING `j`, not the second clause's index
 * — "later clauses see earlier bindings", not the reverse (the clauses of
 * `Sum` and `Product` are unordered: each index is visible from the first
 * clause, `BindingSite.visibleFrom`) — while the body
 * (every operand before the first clause) sees every binding. That is the
 * scope `bindBindingSites` (`box.ts`) canonicalizes against, so a
 * free-variable walk or a rewrite that treated every bound name as shadowing
 * the whole node would report such a `j` bound and never substitute it, and a
 * route that folds a node with no free variables would then evaluate it with
 * the enclosing `j` unbound (a guarded comprehension compiled to `[]`, found
 * 2026-09-27).
 *
 * `binders` is the node's clause ordering, `declaredBinders(expr, 'post')`
 * (`binding-sites.ts`) for a canonical node. A node that is not canonical
 * and has no scope (held content) has its ordering read in the `'pre'`
 * phase, which a raw tree can answer for (`rewriteWithBinders`). A walk
 * over the operands computes it ONCE per node and passes it in, so the
 * selector is not re-run for every operand; the default serves a one-off
 * question. A name the scope binds that the selectors do not order (a
 * `Block` local) is in scope throughout.
 */
export function boundVariableNamesInOperand(
  expr: Expression,
  index: number,
  binders: DeclaredBinders | undefined = declaredBinders(expr, 'post')
): readonly string[] {
  const names = boundVariableNames(expr);
  if (names.length === 0) return names;
  if (binders?.scopeEnd !== undefined && index >= binders.scopeEnd) return [];
  if (binders === undefined || index < binders.firstClause) return names;
  const visible = names.filter(
    (n) => (binders.visibleFrom.get(n) ?? 0) <= index
  );
  return visible.length === names.length ? names : visible;
}

/**
 * Whether `def` is a parameter of a `Function` literal, whose value a call
 * frame holds. A `let` local of the body, a binder index and a top-level
 * symbol are not.
 */
export function isParameterActivation(def: BoxedValueDefinition): boolean {
  return isActivation(def);
}

/**
 * Do two definitions denote the same binding? A parameter, a binder variable
 * and a block local have one definition, whatever activation holds their
 * value, so this is identity.
 */
export function sameBindingDef(
  a: BoxedBaseDefinition | undefined,
  b: BoxedBaseDefinition | undefined
): boolean {
  return a === b;
}

// Static block locals can change representation from a value placeholder to
// an operator at runtime. Their lexical home still identifies the same slot.
const callableHomes = new WeakMap<BoxedBaseDefinition, Scope>();
registerDefinitionSideTable(callableHomes as WeakMap<object, unknown>);
export function hasCallableHome(def: BoxedDefinition): boolean {
  return callableHomes.has('value' in def ? def.value : def.operator);
}
export function markCallableHome(def: BoxedDefinition, scope: Scope): void {
  const half = 'value' in def ? def.value : def.operator;
  if (callableHomes.has(half)) return;
  beforeDefinitionWrite(half);
  callableHomes.set(half, scope);
}

/** The binding record of a function that a program declared again: the name,
 * the scope that held the record, and the record that took its place there. */
type ReplacedFunctionRecord = BoxedDefinition & {
  _replacedIn?: { scope: Scope; name: string; by: BoxedDefinition };
};

/**
 * Record that a program replaced `def`, the binding record that `scope` held
 * for `name`, by the record `by`. Does nothing unless `def` is an operator
 * definition (a function made with `function`). A call or a callback that was
 * boxed with `def` then has the definition that `scope` holds
 * (`currentDefinition()`).
 *
 * The definition loses its callable home: `detachedDefinition()` shares it,
 * and must not lead to the new definition.
 */
export function noteReplacedFunction(
  ce: ComputeEngine,
  def: BoxedDefinition,
  scope: Scope,
  name: string,
  by: BoxedDefinition
): void {
  if (!('operator' in def)) return;
  beforeDefinitionWrite(def.operator);
  callableHomes.delete(def.operator);
  (def as ReplacedFunctionRecord)._replacedIn = { scope, name, by };
  ce._hasReplacedFunction = true;
}

/**
 * The definition of an occurrence that was boxed with the record `def`. It is
 * `def`, unless a program declared the name of a function again
 * (`noteReplacedFunction()`): then it is the definition that the scope holds
 * now. After `function f(x) { x + 1 }` and `function g() { f(1) }`, a later
 * `let f = (x) => x + 100` changes the function that `g` calls.
 *
 * Until the declaration gives the new variable its value, an evaluation reads
 * the definition before it (`definitionBeforeValue()`): `let f = g(1)` calls
 * the earlier function.
 */
export function currentDefinition(
  ce: ComputeEngine,
  def: BoxedDefinition
): BoxedDefinition {
  const replaced = (def as ReplacedFunctionRecord)._replacedIn;
  // A refused declaration put `def` back in the scope, and `ce.undeclare()`
  // can then remove it: it leaves a value definition in the record.
  if (replaced === undefined || !('operator' in def)) return def;
  const found = replaced.scope.bindings.get(replaced.name) ?? replaced.by;
  if (found === def) return def;
  return definitionBeforeValue(ce, found) ?? currentDefinition(ce, found);
}

/** For the record of a variable that a program declared again, the record
 * that it replaced (`notePrecedingDefinition()`). */
const precedingDefinitions = new WeakMap<BoxedDefinition, BoxedDefinition>();

/** Whether `def` is a variable whose declaration has not given its value. */
function awaitsDeclaredValue(def: BoxedDefinition): boolean {
  return (
    'value' in def &&
    def.value._initializedByDeclaration === true &&
    def.value.storedValue === undefined
  );
}

/** Record that a program replaced `earlier` by `def`, the record of a new
 * variable that has no value yet. Only the last record that has a value is
 * kept, so the records of a session do not form a chain. */
export function notePrecedingDefinition(
  def: BoxedDefinition,
  earlier: BoxedDefinition
): void {
  const preceding = awaitsDeclaredValue(earlier)
    ? precedingDefinitions.get(earlier)
    : earlier;
  precedingDefinitions.delete(earlier);
  if (preceding !== undefined) precedingDefinitions.set(def, preceding);
}

/**
 * Run `fn` before the variable `def` gets its first value, when its
 * declaration replaced a function. In `fn`, a call of the name reads that
 * function, also when the declaration gives no value (`let f`).
 */
export function beforeFunctionIsReplaced(
  def: BoxedDefinition,
  fn: () => void
): void {
  const earlier = precedingDefinitions.get(def);
  if (
    earlier === undefined ||
    !('value' in def) ||
    def.value.storedValue !== undefined ||
    !('operator' in earlier || holdsFunction(earlier))
  )
    return;
  const initialized = def.value._initializedByDeclaration;
  def.value._initializedByDeclaration = true;
  try {
    fn();
  } finally {
    def.value._initializedByDeclaration = initialized;
  }
}

/**
 * The definition that `def` replaced, while `def` is a variable that a program
 * declared again and that has no value yet. `undefined` otherwise. In
 * `let r = g(1)`, before a `let f = …` of the same program, the call of `f` in
 * the body of `g` reads the earlier `f`.
 *
 * A type computation reads the new definition, because the statements of the
 * program are typed before any of them runs.
 */
export function definitionBeforeValue(
  ce: ComputeEngine,
  def: BoxedDefinition
): BoxedDefinition | undefined {
  const preceding = precedingDefinitions.get(def);
  if (
    preceding === undefined ||
    !awaitsDeclaredValue(def) ||
    inStaticTypingView(ce)
  )
    return undefined;
  return preceding;
}

/**
 * A record with the definition of `def`, for the initializer that declares
 * its name again. `noteReplacedFunction()` does not mark this record, so a
 * name in the initializer keeps the earlier function after the declaration:
 * after `let f = f`, `f(1)` calls the earlier `f`, and not itself. A value
 * definition is returned as it is: the value of the variable is read when the
 * initializer runs.
 */
export function detachedDefinition(def: BoxedDefinition): BoxedDefinition {
  return 'operator' in def ? { operator: def.operator } : def;
}

/** The operator definitions that a function value keeps
 * (`keptDefinition()`). */
const keptDefinitions = new WeakSet<BoxedBaseDefinition>();
registerDefinitionSideTable(keptDefinitions as WeakSet<object>);

/**
 * `detachedDefinition()` for a function value that must keep the definition
 * `def` when the scope gets a new one. The definition can have a callable home
 * (`markCallableHome()`), which leads to the record of the scope:
 * `callableBindingInContext()` does not follow it for a kept definition. The
 * mark is on the operator definition and not on the record, because a caller
 * makes a new record from the operator definition of an occurrence.
 */
export function keptDefinition(def: BoxedDefinition): BoxedDefinition {
  if ('operator' in def && !keptDefinitions.has(def.operator)) {
    beforeDefinitionWrite(def.operator);
    keptDefinitions.add(def.operator);
  }
  return detachedDefinition(def);
}

// The binding records of the declarations of a program that were refused,
// and that the scope of the program no longer holds. A read of the program
// bound to such a record reads it (`homeChainBinding()`).
const refusedDeclarations = new WeakSet<BoxedDefinition>();
registerDefinitionSideTable(refusedDeclarations as WeakSet<object>);
/** Mark `def`, the binding record that a refused declaration hoisted in the
 * scope that `markCallableHome()` recorded, before its removal from that
 * scope. */
export function markRefusedDeclaration(def: BoxedDefinition): void {
  beforeDefinitionWrite(def);
  refusedDeclarations.add(def);
}
/**
 * Whether `scope` is `home`, or is a run-time copy of it: a call frame of a
 * function body, an activation of a scoped node, or the body scope of a
 * function value made from the literal whose body scope is `home`
 * (`writtenScopeOf()`).
 */
function scopeStandsFor(scope: Scope, home: Scope): boolean {
  return scope === home || writtenScopeOf(scope) === home;
}

/**
 * The temporary scopes that lend an operator definition to the head of a
 * call (`withBorrowedBinding()`, and the scope in which `simplify()` masks
 * the calls of a shadowed library operator), with the names lent. A symbol
 * does not read such a binding
 * (`bindingInContext()`): it is lent to a call head. The type of an occurrence is read by name in the current
 * context (rule 3 of `docs/plans/2026-11-09-binding-units-slice-1-spec.md`),
 * so with `N` declared a real variable, the operand `N` of `Range(1, N)`,
 * read while a call of the library operator `N` is rebuilt, would have the
 * type of that operator.
 */
const BORROWED_OPERATOR_SCOPES = new WeakMap<Scope, Set<string>>();

/**
 * The temporary scopes that lend definitions (`withBorrowedBinding()`,
 * `withLibraryBindings()`). Such a scope can be on top of the evaluation
 * frame of a binder while its handler runs (`BoxedFunction._inOwnBinding()`).
 */
const BORROWED_BINDING_SCOPES = new WeakSet<Scope>();

/**
 * True when `scope` is a temporary scope that lends definitions
 * (`BORROWED_BINDING_SCOPES`).
 */
export function isBorrowedBindingScope(scope: Scope): boolean {
  return BORROWED_BINDING_SCOPES.has(scope);
}

/**
 * Record that `scope`, a temporary scope, lends an operator definition under
 * `name` to the head of a call (`BORROWED_OPERATOR_SCOPES`).
 */
export function markBorrowedOperator(scope: Scope, name: string): void {
  let names = BORROWED_OPERATOR_SCOPES.get(scope);
  if (names === undefined)
    BORROWED_OPERATOR_SCOPES.set(scope, (names = new Set()));
  names.add(name);
}

/** Preserve a callable's binding while canonicalizing rewritten operands. A
 * rebuild of a call of a function value is a call of that value too. */
export function withCallableBinding<T>(expr: Expression, build: () => T): T {
  if (!isFunction(expr)) return build();
  const result = buildWithCallableBinding(expr, build);
  if ((expr as { _callsFunctionValue?: boolean })._callsFunctionValue)
    (
      result as
        { _keepFunctionValueOf?: (call: Expression) => void } | undefined
    )?._keepFunctionValueOf?.(expr);
  return result;
}

function buildWithCallableBinding<T>(
  expr: Expression & FunctionInterface,
  build: () => T
): T {
  const own =
    expr.valueDefinition !== undefined
      ? { value: expr.valueDefinition }
      : expr.operatorDefinition !== undefined
        ? { operator: expr.operatorDefinition }
        : undefined;
  const ce = expr.engine;
  const binding = callableBindingInContext(ce, expr.operator, own, expr);
  if (binding === undefined) {
    const home = unresolvedFreeHome(expr);
    return home === undefined ? build() : ce._inScope(home, build);
  }
  if (ce.lookupDefinition(expr.operator) === binding) return build();
  return withBorrowedBinding(ce, expr.operator, binding, build);
}

/**
 * Run `build` in a scope where `name` resolves to `binding`, a definition
 * that a scope of the chain or the system scope already holds: a call that
 * `build` boxes by name is bound to `binding`, not to the definition the
 * current scope resolves the name to. `withCallableBinding()` uses it to keep
 * the binding of a call that is rebuilt, and
 * `BoxedFunction._withLibraryBinding()` to keep the library binding of a call
 * whose structural form is rebuilt in a scope that shadows its name.
 */
export function withBorrowedBinding<T>(
  ce: ComputeEngine,
  name: string,
  binding: BoxedDefinition,
  build: () => T
): T {
  // The scope of the chain (or the system scope) that holds `binding` is its
  // home: mark it before `build` runs. `BoxedFunction._bind()` marks the
  // first scope of the chain that holds the binding of a call, and that
  // would be the temporary scope below, which would then stay alive with
  // its parent chain for as long as the definition.
  if (!hasCallableHome(binding))
    for (
      let scope: Scope | null = ce.context.lexicalScope;
      scope;
      scope = scope.parent
    )
      if (scope.bindings.get(name) === binding) {
        markCallableHome(binding, scope);
        break;
      }
  const bindings = new Map([[name, binding]]);
  const borrowsOperator = 'operator' in binding;
  // The scope holds only the borrowed binding. A name that the build
  // declares automatically (a new symbol of a raw operand) goes to the
  // enclosing scope: a declaration in this scope would be lost when the
  // scope is popped. It holds no values (`markValueFreeScope()`): a function
  // literal that `build` boxes reads the activations of the enclosing scopes.
  const borrowed: Scope = {
    parent: ce.context.lexicalScope,
    bindings,
    noAutoDeclare: true,
  };
  markValueFreeScope(borrowed);
  BORROWED_BINDING_SCOPES.add(borrowed);
  ce.pushScope(borrowed);
  if (borrowsOperator) markBorrowedOperator(ce.context.lexicalScope, name);
  try {
    return build();
  } finally {
    // The scope borrows definitions; popping it must not dispose their facts.
    bindings.clear();
    ce.popScope();
  }
}

/**
 * Run `build` in a scope where each library name that a user binding of the
 * current scope chain shadows (`shadowedLibraryNames()`) resolves to its
 * library definition again, as `withBorrowedBinding()` does for one name,
 * except the names that `exprs` or `keep` holds. Code that builds library
 * calls by name (`ce.function('Divide', …)`, as the solver builds its roots)
 * then builds calls of the library operators, also in a scope with a user
 * function `Divide`.
 *
 * A name that `exprs` holds (an operator or a symbol, also in an operand
 * that a lazy operator holds raw) keeps the binding of the current scope:
 * an operand that `build` canonicalizes, or a name that it looks up (the
 * type of an unknown named `Pi`), then reads the user definition. So
 * `build` reads the user definitions of every name of its input, and the
 * library definitions of the other names. When no name is shadowed, which
 * is the usual case, `build` runs in the current scope.
 */
export function withLibraryBindings<T>(
  ce: ComputeEngine,
  exprs: ReadonlyArray<Expression>,
  keep: Iterable<string>,
  build: () => T
): T {
  const system = ce._evalContextStack[0]?.lexicalScope;
  if (system === undefined) return build();
  const shadowed = shadowedLibraryNames(ce);
  if (shadowed.size === 0) return build();
  const names = new Set(keep);
  for (const x of exprs) collectNames(x, names);
  let bindings: Map<string, BoxedDefinition> | undefined;
  for (const name of shadowed) {
    if (names.has(name)) continue;
    const library = system.bindings.get(name);
    // A name that a caller-supplied library defined reads its library
    // definition already.
    if (library === undefined || ce.lookupDefinition(name) === library)
      continue;
    // The system scope is the home of the library definition: mark it
    // before the definition is in the temporary scope (see
    // `withBorrowedBinding()`).
    if (!hasCallableHome(library)) markCallableHome(library, system);
    (bindings ??= new Map()).set(name, library);
  }
  if (bindings === undefined) return build();
  // The scope holds no values (`markValueFreeScope()`), as in
  // `withBorrowedBinding()`.
  const borrowed: Scope = {
    parent: ce.context.lexicalScope,
    bindings,
    noAutoDeclare: true,
  };
  markValueFreeScope(borrowed);
  BORROWED_BINDING_SCOPES.add(borrowed);
  ce.pushScope(borrowed);
  for (const [name, library] of bindings)
    if ('operator' in library)
      markBorrowedOperator(ce.context.lexicalScope, name);
  try {
    return build();
  } finally {
    // The scope borrows definitions; popping it must not dispose them.
    bindings.clear();
    ce.popScope();
  }
}

/** Add to `names` each operator and symbol name of `expr`, also in the
 * operands that a lazy operator holds raw. */
function collectNames(expr: Expression, names: Set<string>): void {
  if (isSymbol(expr)) {
    names.add(expr.symbol);
    return;
  }
  if (!isFunction(expr)) return;
  names.add(expr.operator);
  for (const op of expr.ops) collectNames(op, names);
}

/**
 * The home scope of `occurrence`, a free name or a call with a free head,
 * when its name resolves to no definition from that scope; `undefined`
 * otherwise. A call that such an occurrence names is boxed in that scope
 * (`ce._inScope()`), so that its head stays free, as the call written there
 * does, whatever the current scope holds: with `Map(h, [1, 2])` and `h(1)`
 * boxed where no `h` exists, a scope that declares `h` changes neither.
 */
export function unresolvedFreeHome(
  occurrence: Expression | undefined
): Scope | undefined {
  if (!isFreeName(occurrence) && !isFreeCallHead(occurrence)) return undefined;
  if (freeBinding(occurrence) !== undefined) return undefined;
  const o = occurrence as { _homeScope?: Scope; _freeHeadScope?: Scope };
  return isFreeName(occurrence) ? o._homeScope : o._freeHeadScope;
}

/** The engines on which a program declared again a variable of an earlier
 * program (`noteReplacedVariable()`). */
const enginesWithReplacedVariables = new WeakSet<ComputeEngine>();

/** Record that a program of `ce` replaces the definition of a variable of an
 * earlier program: a call boxed before can keep the replaced definition. */
export function noteReplacedVariable(ce: ComputeEngine): void {
  enginesWithReplacedVariables.add(ce);
}

/** Whether a call can be bound to a replaced definition of a variable of a
 * program. The compiler searches for such calls only then. */
export function hasReplacedVariables(ce: ComputeEngine): boolean {
  return enginesWithReplacedVariables.has(ce);
}

/** Whether a call bound to `def` keeps it when its name is declared again:
 * `def` is a constant of a program that has a value. */
function keepsProgramConstant(def: BoxedValueDefinition): boolean {
  return (
    def.isConstant === true &&
    def._programVariable &&
    def.storedValue !== undefined
  );
}

/**
 * The constant of a program that `occurrence`, a symbol or a call, is bound
 * to, when the name has another definition in the current scope: a later
 * program declared it again. `undefined` otherwise. A reader that boxes the
 * occurrence again by its name (from MathJSON) must bind the name to this
 * definition (`withBorrowedBinding()`), or not do so.
 */
export function replacedProgramConstant(
  occurrence: Expression
): BoxedDefinition | undefined {
  const own = occurrence.valueDefinition;
  if (own === undefined || !keepsProgramConstant(own)) return undefined;
  const name = isSymbol(occurrence)
    ? occurrence.symbol
    : isFunction(occurrence)
      ? occurrence.operator
      : undefined;
  if (name === undefined) return undefined;
  const current = occurrence.engine.lookupDefinition(name);
  if (current !== undefined && 'value' in current && current.value === own)
    return undefined;
  return { value: own };
}

/** Callable positions use lexical identity. Runtime activations of that
 * identity supply parameters and block locals; an unrelated shadow cannot.
 *
 * `occurrence` is the symbol or the call that names the callable, when the
 * caller has it. With no definition of its own, a free name or a free call
 * head (`occurrence`) reads the definition of the chain of the scope it was
 * boxed in (`freeBinding()`), not the one of the current scope: the
 * callback `g` of `Map(g, [1, 2])`, boxed before `g` was defined, calls the
 * `g` of that chain under a scope that declares another `g`, as the call
 * `g(1)` boxed there does.
 *
 * An occurrence bound to a constant of a program calls the function of that
 * constant, also after a later program declares the name again in the same
 * scope: a function keeps the value of a constant that it read when it was
 * made. A constant with no value (its declaration was refused) is read
 * through its scope, as a variable is. */
export function callableBindingInContext(
  ce: ComputeEngine,
  name: string,
  own: BoxedDefinition | undefined,
  occurrence?: Expression
): BoxedDefinition | undefined {
  if (own === undefined)
    return isFreeName(occurrence) || isFreeCallHead(occurrence)
      ? freeBinding(occurrence)
      : ce.lookupDefinition(name);
  const half = 'value' in own ? own.value : own.operator;
  const home =
    ('value' in own && keepsProgramConstant(own.value)) ||
    keptDefinitions.has(half)
      ? undefined
      : callableHomes.get(half);
  const start = ce.context.lexicalScope;
  // Inside a type computation, the static view of the bindings
  // (`static-typing-view.ts`): a call frame does not answer.
  for (let scope: Scope | null = start; scope; scope = staticParentOf(scope)) {
    const found = staticBindingIn(scope, name, scope === start);
    if (found === undefined) continue;
    const candidate = 'value' in found ? found.value : found.operator;
    if (
      candidate === half ||
      (home !== undefined && scopeStandsFor(scope, home))
    )
      return candidate === half
        ? found
        : (definitionBeforeValue(ce, found) ?? found);
  }
  if ('value' in own) {
    // A fact that a `resolveSymbol` callback of `ce.parse()` gave (`f` of
    // type `(real) -> real`) states a type, and does not define the name.
    // Its scope belongs to the parsed expression, and is not on the chain
    // when the expression is evaluated (when it is, the search above found
    // the fact). The call reads the definition that the scope of the
    // `parse()` call, or a scope that encloses it, holds when it is
    // evaluated: after `ce.assign('f', …)` in that scope, `f(5)` is
    // evaluated with the assigned function. A binding there that does not
    // define the name (an inferred placeholder with no value) does not
    // replace the fact. The search starts above the fact scope, so a
    // declaration of the same name in an unrelated scope does not change
    // the call.
    const factScope = externalFactScope(own.value);
    if (factScope !== undefined) {
      for (let scope = factScope.parent; scope; scope = scope.parent) {
        const found = scope.bindings.get(name);
        if (found === undefined) continue;
        if ('value' in found && found.value.value === undefined) continue;
        return found;
      }
      return own;
    }
    // The record of a binding that `ce.undeclare()` removed holds an empty
    // definition of type `unknown`. A call boxed before the removal reads
    // the definition that the scope it was removed from, or a scope that
    // encloses it, holds when the call is evaluated: `f(2)` reads a later
    // declaration of `f` in that scope, or the declaration of `f` in an
    // enclosing scope, and stays unevaluated when there is none. A
    // declaration of `f` in an unrelated scope does not change the call.
    const retiredScope = retiredBindingScope(own.value);
    if (retiredScope !== undefined) {
      for (
        let scope: Scope | null = retiredScope;
        scope;
        scope = scope.parent
      ) {
        const found = scope.bindings.get(name);
        if (found !== undefined) return found;
      }
    }
  }
  return own;
}

/**
 * The value definition a symbol OCCURRENCE reads its value from in the
 * current runtime context (`bindingInContext()`).
 *
 * An occurrence of a parameter, of the variable of a binder or of a local of
 * a block (`readsActivation()`) reads its own definition `own`: the first
 * binding of the chain that holds it, whose value is in the activation of its
 * scope found on the links. When the chain does not hold it, the occurrence
 * is read outside its activation and has no value; a binding of the same
 * name is another variable. With `n := [1, 2]`, the operand `n` of
 * `n ↦ n + 1` read outside a call has no value, so the literal is typed
 * `(n) -> number`, not `(n) -> list<number>`.
 *
 * Any other occurrence reads the innermost binding of its name, except the
 * variable of a binder and the parameter activation of a call frame that are
 * not `own`: they belong to another expression's variable that shares the
 * name (ruled 2026-09-21: with `w` declared and valueless and
 * `W := x ↦ [w x, x]`, `[W(w)[1] for w in [1, 2, 3]]` is `[w, 2w, 3w]`). When
 * no other binding is found, such a skipped binding answers, except for a
 * free name of the body of a function literal (rule 3 of
 * `docs/plans/2026-11-09-binding-units-slice-1-spec.md`).
 */
export function valueDefinitionInContext(
  ce: ComputeEngine,
  name: string,
  own: BoxedBaseDefinition | undefined
): BoxedValueDefinition | undefined {
  const found = bindingInContext(ce, name, own);
  return found !== undefined && 'value' in found ? found.value : undefined;
}

/**
 * The binding `valueDefinitionInContext` reads from, as the scope's own
 * (tagged) entry, and starting from `scope` rather than the current context
 * when given — so a consumer that validates a dependency against the chain
 * an instance resolves through (`collection-element-memo.ts`) walks the same
 * way the evaluator does.
 */
export function bindingInContext(
  ce: ComputeEngine,
  name: string,
  own: BoxedBaseDefinition | undefined,
  scope: Scope | null = ce.context.lexicalScope
): BoxedDefinition | undefined {
  // A parameter, a binder variable and a local of a block read their own
  // definition, in the activation of their scope found on the chain. None
  // found: the occurrence is read outside its activation, and has no value.
  const local = own !== undefined && readsActivationHalf(own);
  const start = scope;
  let skippedBinder: BoxedDefinition | undefined;
  while (scope) {
    // Inside a type computation, the static view of the bindings
    // (`static-typing-view.ts`): a call frame does not answer.
    const found = staticBindingIn(scope, name, scope === start);
    if (
      found !== undefined &&
      !(BORROWED_OPERATOR_SCOPES.get(scope)?.has(name) === true)
    ) {
      if (local) {
        if (
          sameBindingDef('value' in found ? found.value : found.operator, own)
        )
          return found;
      } else if ('value' in found && isForeignBinderBinding(found.value, own)) {
        skippedBinder ??= found;
      } else return found;
    }
    // The parent of a scope reads in the activation of that parent on the
    // links from the current lexical scope (`activationOnLinks()`), as the
    // variable of a binder reads its value there.
    const parent = staticParentOf(scope);
    scope = parent && activationOnLinks(ce.context.lexicalScope, parent);
  }
  if (local) return undefined;
  return skippedBinder;
}

/**
 * True when an occurrence bound to `def` reads its value in an activation:
 * `def` is a parameter of a function literal or a call frame's activation of
 * one, the variable of a binder, or a local of a block or of the body of a
 * function literal. Such an occurrence reads the activation that the
 * evaluation in progress is in (`bindingInContext()`). Every other occurrence
 * reads the definition that its home chain gives (`homeChainBinding()`).
 */
export function readsActivation(def: BoxedDefinition): boolean {
  if ('value' in def && def.value._programVariable) return false;
  if (isBlockLocalBinding(def)) return true;
  return 'value' in def && readsActivationHalf(def.value);
}

/** `readsActivation()` for the value definition `def`, without the local
 * that a run of a `Declare` statement outside an activation made: the value
 * of such a local is held by the definition, not by an activation. */
export function readsActivationHalf(def: BoxedBaseDefinition): boolean {
  if (isActivation(def)) return true;
  const own = def as BoxedValueDefinition;
  return (
    isBinderVariable(own) || (own._blockLocal === true && !own._programVariable)
  );
}

/**
 * The definition that `name` reads in the scope `home`, the scope around a
 * node whose value is a function of `name` although the node binds it
 * (`pointVariableNames()`): the `w` around `D(w^2, w)`. The scope of a
 * function literal can hold a definition of a name that its body only reads,
 * which has no value and is not a parameter or a local: the definition is
 * then the one of an enclosing scope.
 */
export function pointDefinition(
  home: Scope,
  name: string
): BoxedValueDefinition | BoxedOperatorDefinition | undefined {
  let last: BoxedValueDefinition | undefined;
  for (let s: Scope | null = home; s; s = s.parent) {
    const binding = s.bindings.get(name);
    if (binding === undefined) continue;
    if (!('value' in binding)) return binding.operator;
    last = binding.value;
    if (
      readsActivationHalf(last) ||
      last.isConstant ||
      last.value !== undefined
    )
      return last;
  }
  return last;
}

// A block initializer reads the outer name in a temporary frame. A
// mutable program variable there follows later declarations in its home
// scope. A program initializer itself keeps its prior binding.
const blockInitializerFrames = new WeakSet<Scope>();

export function markBlockInitializerFrame(frame: Scope): void {
  blockInitializerFrames.add(frame);
}

/**
 * The definition that an occurrence of `name`, bound to `own` when it was
 * boxed in the scope `home`, reads: the first binding of `name` up the chain
 * of `home`. That binding is `own`, or a declaration made later in `home` or
 * in an ancestor of `home` below the scope of `own`, which hides `own`, or,
 * when no scope of the chain holds `own` any more (a removed declaration), a
 * binding of the name by which `own` was replaced. With no binding of the
 * name on the chain, `own`. A constant of a program that was replaced is
 * `own` too: an occurrence keeps the constant that it was boxed with
 * (`keepsProgramConstant()`). The current scope plays no part. The walk skips the
 * variable of a binder, a parameter and a call frame's activation, as a free
 * name does (`freeNameBindingAndScope()`), and an operator definition that a
 * temporary scope lends (`markBorrowedOperator()`).
 *
 * The result holds the scope of the definition found, `undefined` for
 * `own` when no scope holds it.
 *
 * The walk for a refused declaration (`markRefusedDeclaration()`) ends at
 * the scope that held `own`: a binding of an ancestor of that scope is one
 * that `own` hid, not one that replaced it, so the answer is then `own`.
 *
 * Only a declaration changes the answer, and a declaration moves the type
 * version of the engine, so a caller can keep the answer under that version.
 */
export function homeChainBinding(
  name: string,
  own: BoxedDefinition,
  home: Scope
): { def: BoxedDefinition; scope: Scope | undefined } {
  let first: { def: BoxedDefinition; scope: Scope } | undefined;
  // The scope of a refused declaration: the walk stops after it.
  const refusedIn = refusedDeclarations.has(own)
    ? callableHomes.get('value' in own ? own.value : own.operator)
    : undefined;
  for (let s: Scope | null | undefined = home; s; s = s.parent) {
    if (s === refusedIn?.parent) return first ?? { def: own, scope: undefined };
    const found = s.bindings.get(name);
    if (found === undefined) continue;
    if (found === own) {
      // Skip both the borrowed binding and the local it hides (let x = x).
      if (
        'value' in own &&
        own.value._programVariable &&
        !own.value.isConstant &&
        blockInitializerFrames.has(s) &&
        s.parent
      ) {
        s = s.parent;
        continue;
      }
      return first ?? { def: own, scope: s };
    }
    if (
      first === undefined &&
      !(BORROWED_OPERATOR_SCOPES.get(s)?.has(name) === true) &&
      !(
        'value' in found &&
        (isBinderVariable(found.value) ||
          isFunctionLiteralParameter(found.value) ||
          isActivation(found.value))
      )
    )
      first = { def: found, scope: s };
  }
  if ('value' in own && keepsProgramConstant(own.value))
    return { def: own, scope: undefined };
  return first ?? { def: own, scope: undefined };
}

/**
 * The definition that an occurrence of the free name `name` reads in the
 * current context, or `undefined` when there is none (`binding-unit.ts`).
 *
 * A free name is a canonical symbol with no definition: it was boxed when its
 * name had no definition, and it was not inside a binder then. The walk
 * skips the variable of a binder (a `Sum` index), a parameter of a function
 * literal and the parameter activation of a call frame: such a binding is
 * not the one that the free name denotes. The skip applies to an occurrence
 * that stays free and is read while the scope of a binder is current, for
 * example an occurrence reached through the value of a name: with
 * `a := n + 1`, the `n` of the value of `a` is read inside `Σ_n a`, and it
 * does not read the index `n`. Every other binding
 * is read by name, as `bindingInContext()` reads it for an occurrence with
 * no definition of its own.
 *
 * With `skipLibraryOperator`, the walk also skips an operator definition of
 * the root scope (the standard library): the unit of the occurrence reads
 * the name as a variable (`N` in `N + 1`, `UnitEnvironment.readsAsVariable()`).
 *
 * A caller that reads a free name passes its home scope as `scope`
 * (`BoxedSymbol._freeNameBinding()`, `ownBindingEnvironment()`), so with
 * `a := x + 1`, the `x` of the value of `a` read inside
 * `Block(Declare(x, real, 7), a + 5)` does not read the local `x`. A free
 * name that is an operand of the block (a host builds the block with
 * `ce.function()`) has the block as home, and reads the local.
 */
export function freeNameBindingInContext(
  ce: ComputeEngine,
  name: string,
  scope: Scope | null = ce.context.lexicalScope,
  skipLibraryOperator = false
): BoxedDefinition | undefined {
  return freeNameBindingAndScope(ce, name, scope, skipLibraryOperator)?.def;
}

/**
 * The definition that `freeNameBindingInContext()` finds, and the scope of
 * the walk that holds it. `undefined` when there is no definition.
 */
export function freeNameBindingAndScope(
  ce: ComputeEngine,
  name: string,
  scope: Scope | null = ce.context.lexicalScope,
  skipLibraryOperator = false
): { def: BoxedDefinition; scope: Scope } | undefined {
  const start = scope;
  while (scope) {
    const found = staticBindingIn(scope, name, scope === start);
    if (
      found !== undefined &&
      !(skipLibraryOperator && 'operator' in found && !scope.parent) &&
      !(
        'value' in found &&
        (isBinderVariable(found.value) ||
          isFunctionLiteralParameter(found.value) ||
          isActivation(found.value))
      )
    )
      return { def: found, scope };
    scope = staticParentOf(scope);
  }
  return undefined;
}

/**
 * True when `found` is a local of a `Block`: a binding that the
 * canonicalization of the block made for a `Declare` statement
 * (`_blockLocal`), or that a run of a `Declare` statement outside an
 * activation made (`_declaredByStatement`, `declareSteps()`,
 * `library/core.ts`).
 */
export function isBlockLocalBinding(found: BoxedDefinition): boolean {
  if ('value' in found && found.value._programVariable) return false;
  if ((found as { _declaredByStatement?: boolean })._declaredByStatement)
    return true;
  return 'value' in found && found.value._blockLocal === true;
}

/**
 * Is the binding `scope` holds for `name` a BINDER's variable that the
 * occurrence bound to `own` does not denote?
 *
 * A call frame's parameter activation qualifies even when the occurrence
 * carries no binding at all (`own` is `undefined`). A binder operator's index
 * (`markBinderVariable`) qualifies when the occurrence has a binding: one
 * with no binding names nothing in particular, so the innermost binding by
 * name is still the best answer for it, and a raw index symbol handed to a
 * binder from outside keeps reading that binder's variable. An occurrence of
 * a binder's own variable reads its definition (`bindingInContext()`) and
 * does not come here.
 */
function isForeignBinderBinding(
  def: BoxedValueDefinition,
  own: BoxedBaseDefinition | undefined
): boolean {
  if (sameBindingDef(def, own)) return false;
  if (isActivation(def)) return true;
  if (own === undefined) return false;
  return isBinderVariable(def);
}

/** Is `def` a parameter of a function literal, whose value a call frame
 * holds? */
function isActivation(def: BoxedBaseDefinition): boolean {
  return isFunctionLiteralParameter(def);
}

/**
 * The value a running function call gave to the parameter that `sym` denotes,
 * or `undefined` when `sym` is not such a parameter (a global, a local
 * variable, a loop index) or holds no value.
 *
 * A held operator that differentiates or integrates its operand needs this:
 * the operand `f` of `g(f) = D(f, x)` is a parameter whose value, `x^2`, only
 * exists once the call is running, so the operator must read it from the call
 * frame instead of taking the symbol for a constant.
 */
export function parameterActivationValue(
  ce: ComputeEngine,
  sym: Expression & { symbol: string }
): Expression | undefined {
  return parameterActivation(ce, sym)?.value;
}

/** The definition, in the frame of the running call, of the parameter that
 * `sym` denotes, or `undefined` when `sym` is not a parameter. */
export function parameterActivation(
  ce: ComputeEngine,
  sym: Expression & { symbol: string }
): BoxedValueDefinition | undefined {
  // An operand that a held operator received unbound has no binding of its
  // own, and `valueDefinitionInContext` then skips an activation to return the
  // next binding of the name, so a global of the same name (created by any
  // later parse of that name) would hide the parameter. Read the innermost
  // binding of the name instead. A free name (`isFreeName()`,
  // `binding-unit.ts`) was boxed outside the call: it never denotes a
  // parameter.
  if (isFreeName(sym)) return undefined;
  const def =
    sym.valueDefinition === undefined
      ? binderBindingOf(ce, sym.symbol)
      : valueDefinitionInContext(ce, sym.symbol, sym.valueDefinition);
  return def !== undefined && isActivation(def) ? def : undefined;
}

/**
 * The value a running function call gave to the parameter that the operator
 * of the application `app` denotes (the `f` of `f(x)`, with `f` a parameter
 * that holds a function), or `undefined` when the operator is not such a
 * parameter. The binding is read as `parameterActivationValue` reads the
 * binding of a symbol. An operator bound to an operator definition (a user
 * function `w(x) := …`, a library function) is not a parameter.
 */
export function calledParameterValue(
  ce: ComputeEngine,
  app: Expression
): Expression | undefined {
  if (!isFunction(app)) return undefined;
  const own = app.valueDefinition;
  if (own === undefined && app.operatorDefinition !== undefined)
    return undefined;
  // A free call head (`isFreeCallHead()`) was boxed outside the call: it
  // never denotes a parameter.
  if (isFreeCallHead(app)) return undefined;
  const def =
    own === undefined
      ? binderBindingOf(ce, app.operator)
      : valueDefinitionInContext(ce, app.operator, own);
  if (def === undefined || !isActivation(def)) return undefined;
  return def.value;
}

/**
 * The binding a BINDER holds for `name`, looked up from `scope` outward, or
 * `undefined` when the innermost binding of the name is not a binder's
 * variable.
 *
 * A caller that substitutes a binder's current index value into an
 * expression uses this to tell the occurrences the value is meant for — the
 * ones bound to the index — from occurrences of the same NAME that denote
 * something else, typically a global a stored value's body refers to. Ruled
 * 2026-09-21: only the former take the value (`substituteBinderValues`,
 * `library/utils.ts`).
 *
 * `scope` is the binder's own scope when the caller holds it — a
 * comprehension substitutes after its scope is no longer on the ambient
 * chain — and the current context otherwise.
 */
export function binderBindingOf(
  ce: ComputeEngine,
  name: string,
  scope: Scope | null = ce.context.lexicalScope
): BoxedValueDefinition | undefined {
  while (scope) {
    const found = scope.bindings.get(name);
    if (found !== undefined) {
      if (!('value' in found)) return undefined;
      if (isActivation(found.value) || isBinderVariable(found.value))
        return found.value;
      return undefined;
    }
    scope = scope.parent;
  }
  return undefined;
}

/** @see markBinderVariable */
type BinderVariable = { _isBinderVariable?: true };

/**
 * Mark the binding `scope` holds for `name` as a BINDER VARIABLE: the
 * variable a binder operator declares at one of its binding sites — a `Sum`
 * or `Product` index, a comprehension or loop index, a `D` or `Integrate`
 * variable. Written by `bindBindingSites` (`box.ts`), which owns the
 * authoritative set of sites.
 *
 * The mark is what lets `bindingInContext` tell such a binding from an
 * ordinary declaration without holding the scope it came from, and so lets a
 * read of a GLOBAL inside a called function body walk past a caller's index
 * of the same name (ruled 2026-09-21).
 *
 * A no-op for a name the scope does not bind, or binds to an operator
 * definition.
 */
export function markBinderVariable(scope: Scope, name: string): void {
  const def = scope.bindings.get(name);
  if (def !== undefined && 'value' in def)
    (def.value as unknown as BinderVariable)._isBinderVariable = true;
}

/** Is `def` a binder's variable (see `markBinderVariable`)? */
export function isBinderVariable(
  def: BoxedBaseDefinition | undefined
): boolean {
  return (def as BinderVariable | undefined)?._isBinderVariable === true;
}

/**
 * What this node binds, as name → the binding itself.
 *
 * `null` marks a name this node binds without owning a definition for it: a
 * `Function` literal's parameter list names the parameters, but their
 * definitions live in the body `Block`'s `localScope`, which is a child node.
 *
 * `same()` needs the definition, not just the name: an occurrence of `x`
 * inside a node that binds `x` is only that binder's variable if it actually
 * RESOLVES to that binding. A symbol carrying an outer binding can sit inside
 * the subtree — `.subs()` transplants one without re-canonicalizing — and
 * treating it as bound would compare it by name, which is precisely the
 * capture this repair exists to prevent.
 */
export function boundVariableBindings(
  expr: Expression
): ReadonlyMap<string, BoxedValueDefinition | null> | undefined {
  const bindings = expr.localScope?.bindings;
  const isLambda = isFunction(expr, 'Function');
  if (!isLambda && !bindings?.size) return undefined;

  const map = new Map<string, BoxedValueDefinition | null>();
  if (bindings)
    for (const [name, def] of bindings)
      // Inline value-def check (importing `isValueDef` from `utils.ts`
      // would restore the cycle this module exists to break).
      map.set(name, def !== undefined && 'value' in def ? def.value : null);
  if (isLambda) {
    const ops = expr.ops;
    for (let i = 1; i < ops.length; i++)
      for (const n of functionLiteralParameterNames(ops[i]))
        // Only as a fallback: the body Block's own binding (set above when this
        // node is the Block) is the definition-precise one.
        if (!map.has(n)) map.set(n, null);
  }
  // A lambda with no extractable parameter names binds nothing after all:
  // return `undefined` rather than an empty map, so `extendBinders` does not
  // copy the entire outer map to merge in nothing (nested binders would
  // otherwise cost O(depth²) in map copies).
  return map.size === 0 ? undefined : map;
}

/** True when `pipeStep()` (`library/core.ts`) lifts the pipe stage `stage`
 * to a literal whose parameter is the piped value: a stage that is not a
 * symbol or a `Function` literal, possibly parenthesized (a `Delimiter`
 * with no delimiter string or with parentheses, which canonicalizes to its
 * body). A symbol stage or a literal stage is applied as it is, so its
 * slots are lexical. */
function isLiftedPipeStage(stage: Expression): boolean {
  while (isFunction(stage, 'Delimiter')) {
    if (stage.nops === 2) {
      const delim = stage.op2;
      if (
        !isString(delim) ||
        !delim.string.startsWith('(') ||
        !delim.string.endsWith(')')
      )
        break;
    } else if (stage.nops !== 1) break;
    stage = stage.op1;
  }
  return !isSymbol(stage) && !isFunction(stage, 'Function');
}

/** Called by `rewriteWithBinders()` with each function node that the walk
 * copied, its copy, and the names shadowed at the node. It is not called for a
 * node that `visitBinder` replaced. */
export type CopiedNode = (
  node: Expression,
  copy: Expression,
  shadowed: ReadonlySet<string> | undefined
) => void;

/**
 * Rewrite the symbols of `expr`, tracking which names are shadowed by binders
 * along the way — the shared skeleton of every "re-point some symbols at a
 * different binding" pass (`rebindEscaping`, `rebindParameters`,
 * `bindingKeyedSubs`).
 *
 * `visit` is called for every symbol with the set of names bound by binders
 * between the ROOT and that occurrence (from `boundVariableNames`, so scoped
 * operators — `Sum`, `Block`, `Comprehension` — count, not just `Function`
 * parameter lists); the visitor decides what, if anything, the shadowing
 * means for its rewrite. Returning the same object means "unchanged", and
 * untouched subtrees are preserved by identity. `visit` is not called for a
 * qualified name (`isQualifiedName()`), such as the base that `Exp` makes,
 * unless `options.qualifiedNames` asks for it: it is the library constant, also
 * where a variable has its name.
 *
 * `skipRootBinds` ignores what the root node itself binds — for a caller
 * whose whole purpose is to rewrite occurrences of the root's own bound
 * variables (`rebindParameters`).
 *
 * A rebuilt node carries its own `localScope` and form: `ce.function` would
 * otherwise mint a fresh empty scope for a scoped operator, leaving untouched
 * operands bound to the old scope while the rebuilt node advertises a
 * different one — a `Sum` whose body no longer resolves its index.
 */
export function rewriteWithBinders(
  expr: Expression,
  visit: (
    sym: Expression & { symbol: string },
    shadowed: ReadonlySet<string> | undefined
  ) => Expression,
  shadowed?: ReadonlySet<string>,
  skipRootBinds = false,
  // Per-call memo: the rewrite of a function node under a given set of
  // shadowed names. A subtree reached through several operands — a user
  // function applied to its own previous result embeds that result once per
  // mention of the parameter — is rewritten once per distinct shadowing, not
  // once per path, which is what keeps this walk linear in the number of
  // distinct nodes rather than exponential in the nesting depth. The root is
  // never memoized under `skipRootBinds`: its entry is keyed like any other
  // node's, and the two treatments differ.
  memo: Map<Expression, Map<string, Expression>> = new Map(),
  // Called for every application, with its operands already rewritten and
  // the names shadowed at the application (the names that the application
  // binds itself do not shadow its own operator name). It returns the
  // replacement of the whole application, or `undefined` to keep the
  // application with the rewritten operands. A caller that replaces a name
  // by a function value uses it for the occurrences of the name as an
  // operator: `f(x)` → `Apply(value, x)`.
  visitApplication?: (
    app: Expression,
    ops: ReadonlyArray<Expression>,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined,
  // Called for every function node that binds a name
  // (`boundVariableNames`), and for every function node that is not
  // canonical, before the walk descends into it, with the names shadowed at
  // the node. A node that is not canonical (a held operand) has no scope, so
  // `boundVariableNames` does not see what it binds: the hook reads that
  // from its syntax. It returns a replacement of the node, or
  // `undefined` to keep it. The walk then rewrites the replacement in place
  // of the node, and the memo records the result under the original node. A
  // capture-avoiding substitution uses it to rename a bound variable of the
  // node that a substituted value mentions (`bindingKeyedSubs`). It is not
  // called for the root under `skipRootBinds`.
  visitBinder?: (
    node: Expression,
    shadowed: ReadonlySet<string> | undefined
  ) => Expression | undefined,
  // Called for each function node with the names that it binds
  // (`boundVariableNames`). It returns the names that shadow the walk into
  // the operands of the node. A name that it removes does not shadow the
  // walk: the scope of a nested `Block` can hold the binding of a parameter
  // of an enclosing literal, which a lookup by name finds there, and an
  // occurrence below it still denotes that parameter. A name that it adds
  // and that the clause ordering of the node lists (the index of a clause
  // of a held `Sum`) shadows the walk into the operands where the name is
  // in scope only (`binderBoundAt()`). Another name that it adds shadows
  // the walk into every operand: a local of a `Block` that a statement
  // makes, which the scope of the block does not always hold
  // (`bindingKeyedSubs`).
  bindsNames?: (
    node: Expression,
    names: readonly string[]
  ) => readonly string[],
  // When true, the variables of a set-builder (`setBuilderVariables()`,
  // `binding-sites.ts`) shadow the walk into both operands of the `Set`,
  // except the domains of its memberships, which read the enclosing scope:
  // in `Set(2k, Element(k, Range(1, k)))`, the `k` of the body is the
  // variable, and the `k` of the upper bound is the enclosing `k`. A `Set`
  // has no scope, so its canonical variable has the binding of the
  // enclosing `k`, and the walks that re-point the occurrences of a binding
  // (`rebindParameters`) must still reach it: those walks leave this false.
  options?: {
    setBuilders?: boolean;
    // Closing a value over a frame substitutes only active reads in
    // quotations. Structural rewrites still reach all syntax.
    capture?: boolean;
    copied?: CopiedNode;
    // True for a function node that the walk returns as it is, where the names
    // `shadowed` are shadowed.
    keep?: (
      node: Expression,
      shadowed: ReadonlySet<string> | undefined
    ) => boolean;
    // When true, `visit` is also called for a qualified name: for a walk that
    // compares the symbols that have one name.
    qualifiedNames?: boolean;
  }
): Expression {
  if (isSymbol(expr))
    return options?.qualifiedNames !== true && isQualifiedName(expr)
      ? expr
      : visit(expr, shadowed);

  if (!isFunction(expr) && !isDictionary(expr)) return expr;
  if (
    options?.keep !== undefined &&
    isFunction(expr) &&
    options.keep(expr, shadowed)
  )
    return expr;

  // Written-out data (`_isLiteralData()`, decided once per node) holds no
  // symbol and binds nothing, so only `visitApplication` could change it.
  // The test keeps the read of a variable that holds a lazy view over a long
  // list from visiting every element (CE-1831).
  if (
    visitApplication === undefined &&
    isFunction(expr) &&
    expr._isLiteralData()
  )
    return expr;

  // A dictionary binds nothing, so the root treatment does not apply to it:
  // it is memoized under the plain shadowing key like any inner node.
  const memoKey =
    skipRootBinds && isFunction(expr) ? undefined : shadowedKey(shadowed);
  if (memoKey !== undefined) {
    const hit = memo.get(expr)?.get(memoKey);
    if (hit !== undefined) return hit;
  }

  const replacement =
    visitBinder !== undefined &&
    !skipRootBinds &&
    isFunction(expr) &&
    (!expr.isCanonical ||
      isFormulaHead(expr.operator) ||
      boundVariableNames(expr).length > 0)
      ? visitBinder(expr, shadowed)
      : undefined;

  let result: Expression;
  if (replacement !== undefined && replacement !== expr) {
    result = rewriteWithBinders(
      replacement,
      visit,
      shadowed,
      false,
      memo,
      visitApplication,
      visitBinder,
      bindsNames,
      options
    );
  } else if (isDictionary(expr)) {
    // A dictionary is not a function node (`nops` 0): descend into its values
    // explicitly, or symbols inside them escape every rewrite pass.
    // The new dictionary is built only when a value changed: this walk runs
    // at each read of a variable whose value holds a dictionary.
    const ce = expr.engine;
    const keys = expr.keys;
    let changed = false;
    const values = keys.map((key) => {
      const value = expr.get(key)!;
      const next = rewriteWithBinders(
        value,
        visit,
        shadowed,
        false,
        memo,
        visitApplication,
        visitBinder,
        bindsNames,
        options
      );
      if (next !== value) changed = true;
      return next;
    });
    result = changed
      ? ce.function(
          'Dictionary',
          keys.map((key, i) =>
            ce.function('KeyValuePair', [ce.string(key), values[i]])
          )
        )
      : expr;
  } else if (isFunction(expr) && expr._numericStore !== undefined) {
    // A store-backed list (`ce.list()`) holds numbers only: nothing in it
    // can be rewritten, and reading its `ops` would box every element.
    result = expr;
  } else {
    // The names this node binds shadow the walk into each operand — the
    // names IN SCOPE in that operand (`boundVariableNamesInOperand`): an
    // iterator clause's index shadows its own clause and the later ones, not
    // an earlier clause's collection or guard, where the same name denotes
    // the enclosing binding and must be rewritten as such.
    const allBinds = skipRootBinds ? NO_BINDERS : boundVariableNames(expr);
    const binds =
      bindsNames === undefined || skipRootBinds
        ? allBinds
        : bindsNames(expr, allBinds);
    // The clause ordering is read once per node, not once per operand. A
    // node that is not canonical and has no scope (held content) is read
    // in the phase that a raw tree can answer for.
    const held = !expr.isCanonical && expr.localScope === undefined;
    const binders =
      binds.length > 0
        ? declaredBinders(expr, held ? 'pre' : 'post')
        : undefined;
    const shadowedIn = (i: number): ReadonlySet<string> | undefined => {
      if (binds.length === 0) return shadowed;
      let here =
        binders === undefined
          ? binds
          : boundVariableNamesInOperand(expr, i, binders);
      // A name that `bindsNames` adds shadows every operand, except a name
      // that the clause ordering of the node lists (the index of a clause
      // of a held `Sum`): it shadows the operands where it is in scope
      // only, as a name of the scope does.
      if (here !== binds && binds !== allBinds)
        here = [
          ...here.filter((name) => binds.includes(name)),
          ...binds.filter(
            (name) =>
              !allBinds.includes(name) &&
              (!binders?.visibleFrom.has(name) ||
                binderBoundAt(binders, name, i))
          ),
        ];
      if (here.length === 0) return shadowed;
      return new Set(shadowed ? [...shadowed, ...here] : here);
    };

    const rewrite = (
      o: Expression,
      s: ReadonlySet<string> | undefined
    ): Expression =>
      rewriteWithBinders(
        o,
        visit,
        s,
        false,
        memo,
        visitApplication,
        visitBinder,
        bindsNames,
        options
      );
    // A call of a user function named `Set` binds nothing.
    const builder =
      options?.setBuilders && !skipRootBinds && isLibraryOperator(expr, 'Set')
        ? setBuilderVariables(expr)
        : undefined;
    const ops = expr.ops;
    const next = ops.map((op, i) => {
      if (isLiteralUnitOperand(expr, i, op)) return op;
      if (options?.capture) {
        const quoted = rewriteQuotedOperand(
          expr,
          i,
          op,
          (request, bound = []) => {
            const next = rewrite(
              pendingFormula(expr) ? canonicalRequest(request, bound) : request,
              bound.length === 0
                ? shadowed
                : new Set([...(shadowed ?? []), ...bound])
            );
            return pendingFormula(expr)
              ? captureFormulaRequest(request, next)
              : next;
          },
          (value, unknowns) =>
            rewrite(
              value,
              unknowns === undefined
                ? shadowed
                : new Set([...(shadowed ?? []), ...unknowns])
            )
        );
        if (quoted !== undefined) return quoted;
        if (i === 1 && isLibraryOperator(expr, 'Rule'))
          return rewrite(
            op,
            new Set([...(shadowed ?? []), ...ruleWildcardNames(expr.op1)])
          );
      }
      if (builder !== undefined) {
        const outer = shadowedIn(i);
        return rewriteOutsidePaths(
          op,
          builder.domains.filter((p) => p[0] === i).map((p) => p.slice(1)),
          new Set([...(outer ?? []), ...builder.names]),
          outer,
          rewrite
        );
      }
      // The bounds of a `Limits` clause and the collection of an `Element`
      // clause are outside the scope of the clause's own index
      // (`ownIndexClause()`, `binding-sites.ts`).
      const own = ownIndexClauseAt(expr, i, binders);
      if (own !== undefined)
        return mapOwnIndexClause(op, own, shadowed, shadowedIn(i), rewrite);
      // A stage of a `Pipe` that `pipeStep()` lifts to a literal takes its
      // slots (`_`, `_1`…`_9`) from the piped value (`freeAnonymousSlots()`):
      // a slot there is never the parameter of an enclosing literal, also
      // when the stage is held and its slots carry no binding.
      if (
        i === 1 &&
        expr.nops === 2 &&
        isLibraryOperator(expr, 'Pipe') &&
        isLiftedPipeStage(op)
      )
        return rewrite(
          op,
          new Set([...(shadowedIn(i) ?? []), ...ANONYMOUS_SLOT_NAMES])
        );
      return rewrite(op, shadowedIn(i));
    });
    const replaced = visitApplication?.(expr, next, shadowed);
    if (replaced !== undefined) result = replaced;
    else if (next.every((op, i) => op === ops[i])) result = expr;
    else {
      const ce = expr.engine;
      // The rebuilt node keeps the offsets of the node it replaces, the same
      // array: a debugger stops at a statement that carries them, and finds
      // its source by the array (`sourceOfOffsets()`). A raw or structural
      // rebuild is a new node and takes them as metadata. A canonical rebuild
      // can answer one of its operands, a substituted value that a variable
      // also holds: the offsets go on its result only when that is not one of
      // the operands (below). A handler that answers a node from deeper
      // inside an operand still gives it the offsets, as `withSourceOffsets()`
      // (`box.ts`) does; offsets are advisory metadata.
      const metadata =
        expr.sourceOffsets === undefined
          ? undefined
          : { sourceOffsets: expr.sourceOffsets };
      // An operand whose only errors are failed cells of a `List` or `Set`
      // literal (`isInvalidNonCollection()` is `false` for it) is a
      // collection value, and canonicalization accepts it: `Map(f, [1, err,
      // 3])` is a `Map` view, as on the direct route. Such an operand does
      // not prevent the rebuild in the node's own form below. A raw rebuild
      // would leave the node unbound, so `[1, err, 3] |> Map(f, _)` stayed an
      // inert `Map` that a loop could not iterate.
      if (!next.every((x) => x.isValid || !isInvalidNonCollection(x))) {
        // An operand that holds an `Error` node must not be canonicalized
        // again (canonicalization short-circuits on an invalid expression),
        // so the node is rebuilt without canonical transforms. A node that
        // OWNS a scope (the body `Block` of a function literal) keeps that
        // scope: it is rebuilt bound-but-not-canonical, with its scope
        // attached, because a raw rebuild carries no scope at all. Without
        // this, a literal whose body holds an error — `x ↦ (x -> x^2)`,
        // lifted from a key-value pair whose key is not a string — lost its
        // body scope here, and `makeLambda` then threw "Function body must
        // be a scoped Block expression" instead of answering the error.
        result =
          expr.localScope !== undefined
            ? ce.function(expr.operator, next, {
                form: 'structural',
                scope: expr.localScope,
                metadata,
              })
            : ce.function(expr.operator, next, { form: 'raw', metadata });
      } else {
        const form = expr.isCanonical
          ? 'canonical'
          : expr.isStructural
            ? 'structural'
            : 'raw';
        result = withCallableBinding(expr, () =>
          ce.function(expr.operator, next, {
            form,
            scope: expr.localScope,
            metadata: form === 'canonical' ? undefined : metadata,
          })
        );
        if (
          form === 'canonical' &&
          metadata !== undefined &&
          isFunction(result) &&
          result.sourceOffsets === undefined &&
          !next.includes(result)
        )
          (result as { sourceOffsets?: [number, number] }).sourceOffsets =
            metadata.sourceOffsets;
      }
    }
  }
  if (expr !== result) {
    preserveConstruction(expr, result);
    if (isFunction(expr, 'Function')) carryImplicitLiteral(expr, result);
    if (replacement === undefined || replacement === expr)
      options?.copied?.(expr, result, shadowed);
  }
  if (memoKey !== undefined) {
    let byShadowing = memo.get(expr);
    if (byShadowing === undefined) {
      byShadowing = new Map();
      memo.set(expr, byShadowing);
    }
    byShadowing.set(memoKey, result);
  }
  return result;
}

/**
 * `rewrite` applied to `x` with the shadowed names `inner`, except at the
 * nodes that `paths` names (relative to `x`), which take `outer`: the
 * domains of the memberships of a set-builder, which read the enclosing
 * scope. A node on a path is rebuilt in its own form, as
 * `mapOwnIndexClause()` rebuilds a clause: a canonical node is not
 * canonicalized again outside the scope of the `Set`.
 */
function rewriteOutsidePaths(
  x: Expression,
  paths: readonly (readonly number[])[],
  inner: ReadonlySet<string>,
  outer: ReadonlySet<string> | undefined,
  rewrite: (o: Expression, s: ReadonlySet<string> | undefined) => Expression
): Expression {
  if (paths.some((p) => p.length === 0)) return rewrite(x, outer);
  if (paths.length === 0 || !isFunction(x)) return rewrite(x, inner);
  const ops = x.ops;
  const next = ops.map((o, j) =>
    rewriteOutsidePaths(
      o,
      paths.filter((p) => p[0] === j).map((p) => p.slice(1)),
      inner,
      outer,
      rewrite
    )
  );
  if (next.every((o, j) => o === ops[j])) return x;
  const ce = x.engine;
  return x.isCanonical
    ? ce._fn(x.operator, next)
    : ce.function(x.operator, next, {
        form: x.isStructural ? 'structural' : 'raw',
      });
}

/**
 * A memo key for a set of shadowed names: the names, sorted and joined. Two
 * set objects with the same names (built on two paths through the same
 * binder structure) must key the same, and a set's key is asked once per
 * node it is carried into, so it is cached on the set.
 */
const SHADOWED_KEYS = new WeakMap<ReadonlySet<string>, string>();
export function shadowedKey(shadowed: ReadonlySet<string> | undefined): string {
  if (shadowed === undefined || shadowed.size === 0) return '';
  let key = SHADOWED_KEYS.get(shadowed);
  if (key === undefined) {
    key = [...shadowed].sort().join('\0');
    SHADOWED_KEYS.set(shadowed, key);
  }
  return key;
}

/**
 * Re-point occurrences of some names at the bindings a binder owns for them —
 * the ONE implementation of *"rebind these names to this scope's bindings"*.
 *
 * Two callers had drifted copies of this walk: step 6 of the binder
 * mechanism's post-phase (`bindBindingSites`, `box.ts`), which rebinds a
 * declared binder's variables inside the node's other operands, and a
 * `Function` literal's parameter repair (`rebindParameters`,
 * `function-utils.ts`), which does the same for the one binder that is not
 * definition-driven. They exist for the same reason — canonicalizing an
 * already-canonical body is a no-op, so a body built BEFORE the binder existed
 * keeps the bindings it was built with, and its occurrences of the bound
 * variable go on denoting the enclosing scope's variable of the same name.
 *
 * `scope` is the AUTHORITY for "is this occurrence already the binder's
 * variable"; `replacements` supplies the symbol to re-point it at otherwise,
 * which the caller must have resolved inside `scope`. The two are separate on
 * purpose: `ce.symbol(name)` does not always come back carrying the scope's
 * binding — a parameter named after a library constant (`Function(Pi + 1, Pi)`)
 * resolves to the CONSTANT — so comparing the occurrence against the resolved
 * symbol rather than against the scope would rewrite a correctly-bound
 * occurrence into the constant. Four rules, and they are the whole contract:
 *
 * - An occurrence shadowed by a binder INSIDE `expr` belongs to that binder. A
 *   scope below that holds the binding of `scope` itself for the name (the body of
 *   a function literal that reads it) is not such a binder.
 * - An occurrence carrying NO binding is left alone — the equality contract's
 *   raw-operand rule: it already denotes the enclosing binder, and it is also
 *   how a BINDING SITE reaches here (a lazy operator holds its operands raw,
 *   and `Declare` deliberately keeps its first operand un-canonicalized so the
 *   about-to-be-declared name is not turned into a reference to an outer
 *   definition — `Declare`'s `sym(ops[0].evaluate())` would then read the
 *   symbol's VALUE and the declaration would silently vanish). A free name
 *   (a canonical symbol with no definition, `isFreeName()`) is not such an
 *   occurrence: it is re-pointed like a bound occurrence.
 * - An occurrence already on `scope`'s binding for the name is returned
 *   unchanged, so an already-correct body is preserved by identity.
 * - A qualified name, the canonical form of `["Module", name]` made where a
 *   local definition shadows the name (`isQualifiedName()`,
 *   `library-shadowing.ts`), is returned unchanged by `rewriteWithBinders()`:
 *   it names the library definition on purpose.
 * - Everything else is re-pointed at `replacements`.
 *
 * `accept` restricts a name to part of the tree — the clause ordering of
 * `BindingSite.clauseLocal`, where an earlier clause's collection legitimately
 * denotes the ENCLOSING binding. `skipRootBinds` ignores what the ROOT itself
 * binds, for a caller whose whole purpose is to rewrite occurrences of the
 * root's own bound variables (the body `Block` of a `Function` literal).
 * With `calls`, a canonical application whose operator is a name of
 * `replacements` is boxed again in the current scope, which must be `scope`,
 * so that its operator is bound to the definition of that name in `scope`.
 * `copied` is the option of `rewriteWithBinders`: `rebindWrittenFormulas()`
 * (`function-utils.ts`), so that a copy of a calculus node keeps its formula.
 */
export function rebindToBindings(
  expr: Expression,
  scope: Scope,
  replacements: ReadonlyMap<string, Expression>,
  options?: {
    skipRootBinds?: boolean;
    accept?: (name: string) => boolean;
    calls?: boolean;
    copied?: CopiedNode;
  }
): Expression {
  if (replacements.size === 0) return expr;
  const isOwnBinding = (node: Expression, name: string): boolean => {
    const entry = node.localScope?.bindings.get(name);
    const own = scope.bindings.get(name);
    return (
      entry !== undefined &&
      own !== undefined &&
      'value' in entry &&
      'value' in own &&
      entry.value === own.value
    );
  };
  return rewriteWithBinders(
    expr,
    (sym, shadowed) => {
      const name = sym.symbol;
      if (shadowed?.has(name)) return sym;
      const target = replacements.get(name);
      if (target === undefined) return sym;
      if (options?.accept?.(name) === false) return sym;
      const def = sym.valueDefinition;
      // A free name (`isFreeName()`, `binding-unit.ts`) has no binding, but
      // it is not a raw occurrence: it is an occurrence of the name in the
      // body, boxed before the binder existed, so it is re-pointed at the
      // binder's variable.
      if (def === undefined && !isFreeName(sym)) return sym;
      // Inline value-def check (`isValueDef` lives in `utils.ts`, which
      // imports this module).
      const own = scope.bindings.get(name);
      if (own !== undefined && 'value' in own && own.value === def) return sym;
      return target;
    },
    undefined,
    options?.skipRootBinds ?? false,
    new Map(),
    options?.calls
      ? (app, ops, shadowed) => {
          const name = app.operator;
          if (
            !app.isCanonical ||
            !replacements.has(name) ||
            shadowed?.has(name) ||
            options.accept?.(name) === false
          )
            return undefined;
          return app.engine.function(name, [...ops], {
            scope: app.localScope,
          });
        }
      : undefined,
    undefined,
    (node, names) =>
      names.some((name) => isOwnBinding(node, name))
        ? names.filter((name) => !isOwnBinding(node, name))
        : names,
    { copied: options?.copied }
  );
}

/**
 * Evaluate `value` in the environment its OWN free symbols denote — the
 * dereference half of the name-vs-binder repair
 * (`docs/SCOPING-MODEL.md`).
 *
 * Two things were wrong with returning the stored value verbatim:
 *
 * - **Staleness** ("one-evaluate-late"): `let d = 3x^2 + 1; let x = 2; d` gave
 *   `3x^2 + 1`, while `N(d)` and `compile()` both said `13`. Plain `evaluate()`
 *   was the outlier.
 * - Simply evaluating it instead — the naive fix, measured in §Appendix B of the
 *   design doc — resolves those free symbols by NAME in whatever context the
 *   dereference happens to occur, so a call frame's parameter or a block-local
 *   `let` captures them: `let a = x + 1; f(y) = do { let x = 99; a + y }; f(5)`
 *   became `105`.
 *
 * Both fall out of asking the right question. A free symbol inside a stored
 * value is not a name to be looked up again: it already carries the binding it
 * was canonicalized against, and that binding is the environment the value must
 * be evaluated in. So such an occurrence is bound to ITS OWN definition for the
 * duration of the evaluation, shadowing whatever the ambient context calls the
 * same name. The value then resolves what it genuinely refers to (`x = 2` → 13,
 * a global `x = 100` → 101) and stays symbolic for what it does not (an unbound
 * `x` stays `x`, whatever a frame names its parameter).
 *
 * One restriction keeps this confined to dereference, measured:
 *
 * - **The occurrence's definition must be reachable** in the current chain —
 *   it refuses to re-point a free symbol at a definition that is not in the
 *   chain AT ALL, i.e. one belonging to an already-popped scope. Generalizing
 *   to "an occurrence always means its own binding" contradicts both
 *   beta-reduction and the cached-expression re-binding contract (CONTRACT 4,
 *   `pipeline-contracts.test.ts`) — measured at 100+ failures.
 *
 *   "Reachable" is `sameBindingDef`, not identity: a call frame holds the
 *   body's own definition of a parameter (`holdBodyLocals()` in
 *   `function-utils.ts`), or a fresh definition that is an ACTIVATION of it,
 *   so the walk finds a body occurrence.
 *
 * (The value-definition checks are inlined rather than using `isValueDef`:
 * `utils.ts` imports this module, so this module cannot import it back.)
 *
 * Recursion is bounded by the caller's cycle guard — see
 * `BoxedSymbol._dereference`, which aborts the whole chain rather than the
 * re-entered step.
 */
/**
 * How many times `evaluateInOwnBindings` has re-pointed a stored value's free
 * symbol to its own binding past an ordinary shadow, since the module loaded.
 *
 * A memo of a stored value's evaluation validates its entry by re-resolving
 * the value's free names through the AMBIENT chain (the element memo's
 * dependency snapshot, `collection-element-memo.ts`), and that chain is
 * exactly what the re-pointing bypasses: an entry computed under a shadow
 * would be validated against the shadow's binding and never see a write to
 * the own binding it actually read. The memo compares this count before and
 * after the evaluation and does not store when it moved.
 */
let _ownBindingRewrites = 0;
export function ownBindingRewriteCount(): number {
  return _ownBindingRewrites;
}

export function evaluateInOwnBindings(
  ce: ComputeEngine,
  value: Expression,
  options?: Partial<EvaluateOptions>
): Expression {
  // A held argument of a running `hold` application is evaluated as an
  // expression of the caller (`readHeldArgument()`). The mark goes on the
  // stack that the applications of the evaluation test: the stack of the
  // options when they carry one.
  const evaluated = (): Expression =>
    readHeldArgument(
      value,
      options?._contextStack ?? ce._evalContextStack,
      () =>
        options?.numericApproximation ? value.N() : value.evaluate(options)
    );

  // Fast path: a number literal cannot contain a symbol, so there is nothing to
  // protect. Keeps the hot path (loop counters, numeric arguments, `x = 2`) off
  // the walk entirely.
  //
  // Deliberately NOT gated on `value.symbols.length === 0`, which looks cheaper
  // and is unsound: `symbols` descends through function nodes only, so a stored
  // DICTIONARY reports no symbols while its values are full of them. That gate
  // sent `a = {k: x + 1}` down the fast path, and evaluating it inside a frame
  // whose parameter is also `x` produced `{k: 6}` — the very capture this helper
  // exists to prevent. `rewriteWithBinders` does descend into dictionary values.
  if (isNumber(value)) return evaluated();

  // Written-out data (a list of numbers, a list of points) holds numbers
  // only, so it has no symbol to protect either. The walk below visited every
  // element of such a list at every use of the symbol that holds it: 13% of
  // `(2 − 2·PointZ(C)).N()` for a `C` of ten thousand points. Whether a node
  // is written-out data is computed once per node (`_isLiteralData`), and a
  // dictionary is never one, so the unsound shortcut described above is not
  // taken here. A node that is its own value (`_isValueData()`: such data
  // with the constants `True` and `False`, a dictionary whose values are
  // such data, or a tagged value of a nominal type over such values) holds
  // no other symbol, and the scope does not change its value: the walk
  // visited every node of a tree at each read (CE-3134).
  if (isFunction(value) && value._isValueData()) return evaluated();

  const env = ownBindingEnvironment(ce, value);
  if (env === undefined) return evaluated();

  // A re-pointing is about to happen: the value reads a binding the ambient
  // chain does not resolve to. The stored-value memo of `BoxedSymbol` reads
  // this count to keep such an evaluation out of its cache (see
  // `ownBindingRewriteCount`).
  _ownBindingRewrites += 1;
  // The entries carry the occurrences' OWN value definitions, so the value
  // resolves the very bindings it references — and an assignment performed
  // during the evaluation reaches the real definition.
  const borrowed = [...env];
  ce.pushScope({ parent: ce.context.lexicalScope, bindings: env });
  try {
    return evaluated();
  } finally {
    // Hand the borrowed definitions back BEFORE popping. Popping a scope
    // disposes every value definition among its bindings (`discardEvalContext`,
    // `engine-scope.ts`) — which is right for definitions the scope owns, and
    // wrong for these: they belong to the caller's scopes, and disposing one
    // bumps its write version and permanently unsubscribes it from
    // configuration changes, leaving a dynamic constant stale after a
    // precision change.
    //
    // Only entries still identical to what was injected are withdrawn, so a
    // definition genuinely created inside this scope — or one that REPLACED a
    // borrowed entry — is left for normal disposal.
    for (const [name, def] of borrowed)
      if (env.get(name) === def) env.delete(name);
    ce.popScope();
  }
}

/**
 * The debug check of dead bindings (`ce._debugBindings`) at a resolution
 * site: throw if a read of `name` through `def`, the definition that the
 * occurrence was bound to at canonicalization, uses a binding of a
 * discarded scope.
 *
 * When `def` carries a tombstone, the read can still be live: the context
 * can hold another definition of the same binding (`sameBindingDef`, found
 * by `bindingInContext`), or a definition in an activation of the scope that
 * holds `def` (`activationBindingOf()`), and that definition is the one
 * checked. A binding found in the context that does not stand for `def` (a
 * definition of the same name in an enclosing scope) is not used, and `def`
 * is checked.
 */
export function assertLiveRead(
  ce: ComputeEngine,
  def: BoxedValueDefinition,
  name: string
): void {
  if (!isTombstoned(def)) return;
  const found = bindingInContext(ce, name, def);
  const live = found !== undefined && 'value' in found ? found.value : def;
  if (live !== def && sameBindingDef(live, def)) {
    assertLiveBinding(live, name);
    return;
  }
  const activated = activationBindingOf(ce, name, def);
  assertLiveBinding(activated ?? def, name);
}

/**
 * The value definition of `name` in the innermost scope of the context that
 * has a binding of `name`, when that scope is an activation of the scope
 * that holds `def` under `name`. A definition that the evaluation
 * installs in the activation (a `Declare` in a `Block` makes a new one)
 * is not a copy of `def`, but the read goes through the activation.
 * `undefined` otherwise.
 */
function activationBindingOf(
  ce: ComputeEngine,
  name: string,
  def: BoxedValueDefinition
): BoxedValueDefinition | undefined {
  let scope: Scope | null | undefined = ce.context?.lexicalScope;
  while (scope) {
    const found = scope.bindings.get(name);
    if (found !== undefined) {
      // Inline value-definition checks: importing `isValueDef` from
      // `utils.ts` would restore the import cycle that this module breaks.
      if (!('value' in found)) return undefined;
      const held = scopeActivationTemplate(scope)?.bindings.get(name);
      return held !== undefined && 'value' in held && held.value === def
        ? found.value
        : undefined;
    }
    scope = scope.parent;
  }
  return undefined;
}

/**
 * The bindings that the evaluation of the stored value `value` borrows
 * (`evaluateInOwnBindings()`), or `undefined` when it needs none.
 */
function ownBindingEnvironment(
  ce: ComputeEngine,
  value: Expression
): Map<string, BoxedDefinition> | undefined {
  let env: Map<string, BoxedDefinition> | undefined;
  rewriteWithBinders(value, (sym, shadowed) => {
    const name = sym.symbol;
    // An occurrence bound by a binder INSIDE the value (a stored lambda's own
    // parameter, a `Sum` index) is not free: it is not ours to re-point.
    if (shadowed?.has(name)) return sym;
    if (env?.has(name)) return sym;
    // A free name (`isFreeName()`): the definition that it reads from its
    // home scope (rule 1 of
    // `docs/plans/2026-11-13-names-and-types-user-model.md`).
    let own = sym.valueDefinition;
    if (isFreeName(sym)) {
      const found = freeNameBindingInContext(
        ce,
        name,
        (sym as { _homeScope?: Scope })._homeScope
      );
      own = found !== undefined && 'value' in found ? found.value : undefined;
    }
    if (own === undefined) return sym;
    // Debug invariant (§3 of the binder-mechanism design). This site also pins
    // the withdrawal below: were a borrowed definition ever left behind for the
    // pop to dispose, the caller's next use of that symbol would report it here
    // instead of silently going stale.
    if (ce._debugBindings) assertLiveRead(ce, own, name);
    let scope: Scope | null = ce.context.lexicalScope;
    let innermost: BoxedDefinition | undefined;
    let reachable = false;
    while (scope) {
      const found = scope.bindings.get(name);
      if (found !== undefined) {
        innermost ??= found;
        if ('value' in found && sameBindingDef(found.value, own)) {
          reachable = true;
          break;
        }
      }
      scope = scope.parent;
    }
    if (!reachable || innermost === undefined) return sym;
    // Already the innermost binding: the ambient lookup answers correctly on
    // its own.
    if ('value' in innermost && sameBindingDef(innermost.value, own))
      return sym;
    // An operator definition is not ours to shadow with a value binding.
    if (!('value' in innermost)) return sym;
    (env ??= new Map()).set(name, {
      value: own,
    } satisfies TaggedValueDefinition);
    return sym;
  });

  return env;
}

/** Await a stored expression while protecting the free bindings it denotes.
 * The borrowed frame belongs to a private context stack and is removed only
 * after the value settles; borrowed definitions are never disposed. */
export async function evaluateInOwnBindingsAsync(
  ce: ComputeEngine,
  value: Expression,
  options?: Partial<EvaluateOptions>
): Promise<Expression> {
  const contextStack = copyContextStack(
    options?._contextStack ?? ce._evalContextStack
  );
  const carried = { ...options, _contextStack: contextStack };
  const inContext = <T>(fn: () => T): T =>
    ce.withEvaluationContext(carried, fn);
  const env = inContext(() =>
    isNumber(value) || (isFunction(value) && value._isValueData())
      ? undefined
      : ownBindingEnvironment(ce, value)
  );
  // A held argument of a running `hold` application is evaluated as an
  // expression of the caller (`readHeldArgumentAsync()`).
  const evaluated = () =>
    readHeldArgumentAsync(value, contextStack, () =>
      value.evaluateAsync(carried)
    );
  if (env === undefined) return evaluated();
  const borrowed = [...env];
  inContext(() => {
    _ownBindingRewrites += 1;
    ce.pushScope({ parent: ce.context.lexicalScope, bindings: env });
  });
  try {
    return await evaluated();
  } finally {
    inContext(() => {
      for (const [name, def] of borrowed)
        if (env.get(name) === def) env.delete(name);
      ce.popScope();
    });
  }
}
