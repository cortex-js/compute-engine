import type {
  BoxedBaseDefinition,
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  Scope,
} from '../global-types.js';
import {
  freeBinding,
  isDictionary,
  isFreeCallHead,
  isFunction,
  isNumber,
  isObject,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  isBlockLocalBinding,
  readsActivation,
} from '../boxed-expression/binders.js';
import { optionalParameterDefault } from '../boxed-expression/function-literal.js';
import {
  activationRecordOf,
  isActivatedDefinition,
} from '../boxed-expression/ambient-chain.js';
import {
  lazyViewActivationOf,
  noteOwnNames,
} from '../boxed-expression/lazy-view-context.js';
import { capturedActivationOf, lookup } from '../function-utils.js';
import { CompileDeclineError } from './diagnostics.js';

/**
 * The scope that a compilation of `expr` reads names from.
 *
 * An expression reads each name from the scope it was boxed in, for its type
 * and its value (`docs/plans/2026-11-11-bound-once-spec.md`, section 2), and
 * the compiler looks a name up by its spelling from the current scope. So a
 * compilation runs with a scope current in which each name of `expr` is
 * looked up as it is from the scope of its occurrence:
 *
 * - `undefined` when the current scope is such a scope: the compilation
 *   runs as it is called;
 * - otherwise the first such scope among the scopes of the occurrences of
 *   `expr` (`BoxedSymbol._resolutionScope()`), the outermost first, other
 *   than the scopes of the binders, blocks and function literals of `expr`
 *   and their descendants. A scope
 *   that was popped qualifies: it keeps its definitions;
 * - a `CompileDeclineError` when there is none: `expr` was built from
 *   operands boxed in scopes that read a name differently
 *   (`ce.function('Add', [a, b])`). The interpreter reads each operand from
 *   its own scope, and the decline falls back to it.
 *
 * A name is looked up as it is from the scope of its occurrence when the
 * lookup from the scope gives the same definition (`lookup()`). An
 * occurrence that reads an activation (a parameter, the variable of a
 * binder, the local of a block) is not looked up. When no binder, block or
 * function literal of `expr` makes that activation (a parameter of the call
 * in progress), the compiler reads the name in the scope of the compilation,
 * so a scope other than the current one must read the name as the current
 * scope does.
 *
 * The head of a function expression that is bound to a definition other
 * than that of the standard library only steers the choice: a scope whose
 * lookup of the head gives that definition is preferred. The compiler
 * compares the binding of a call with the definition that it looks up, and
 * gives two functions of one name two private names or declines
 * (`shadowing-calls.ts`), so a head never makes the compilation decline here.
 *
 * `inputs` is the `vars` option of the compilation: the stored value of a
 * name it maps is hidden, so the walk does not read that value.
 */
export function compilationScope(
  expr: Expression,
  inputs?: Readonly<Record<string, unknown>>
): Scope | undefined | CompileDeclineError {
  const ce = expr.engine;
  const current = ce.context.lexicalScope;
  const library = ce.contextStack[0]?.lexicalScope;
  const kept = misreadKeptName(expr, current, inputs);
  if (kept !== undefined)
    return new CompileDeclineError({
      code: 'compile-error',
      kind: 'correctness',
      binding: kept,
      message:
        `Could not compile: a lazy collection or a function value in the ` +
        `expression reads \`${kept}\`, a variable of the call or the block ` +
        `that made it, which the compiled code cannot read by its name.`,
    });
  // Each occurrence, with the scope that it is read from: the scope of its
  // definition (`bound`), the home scope of a free name (`free`), or, for a
  // held (not canonical) name, which an evaluation binds where it runs, the
  // scope that `compile()` is called in (`held`).
  const found: {
    kind: 'bound' | 'free' | 'held';
    symbol: Expression & { symbol: string };
    scope: Scope;
  }[] = [];
  const heads = new Map<string, Set<BoxedBaseDefinition>>();
  // The free call heads, each with the definition its home chain gives, and
  // their home scopes.
  const freeHeads = new Map<string, BoxedBaseDefinition | undefined>();
  const freeHomes = new Set<Scope>();
  // The names that two free call heads read from two definitions: no scope
  // gives both to a lookup by name.
  const conflictingHeads = new Set<string>();
  // A definition is followed once (a recursive function).
  const seen = new Set<object>();
  // A node shared by several operands is visited once, with the names that
  // the first path to it binds. A path that binds other names visits it one
  // more time, with no name bound: a held name of a shared node, and a name
  // of the node that reads an activation (`activationsRead`), is then
  // recorded, which can only decline.
  const visited = new Map<Expression, ReadonlySet<string> | undefined>();
  // The scopes of the binders, blocks and function literals of `expr` and
  // of the bodies that it reaches.
  const local = new Set<Scope>();
  /** The names that a `Program` of `expr` declares (hoisted). */
  const declaredByPrograms = new Set<string>();
  // Each node to visit, with the names that the binders, blocks and
  // function literals on its path bind.
  const stack: [Expression, ReadonlySet<string> | undefined][] = [
    [expr, undefined],
  ];
  // The body of a function that `expr` calls, and the value of a name that
  // it reads, are read as `expr` is (`buildInterpreterFallback()`).
  const follow = (def: object | undefined, body: () => unknown): void => {
    if (def === undefined || seen.has(def)) return;
    seen.add(def);
    const e = body();
    if (e !== undefined && e !== null) stack.push([e as Expression, undefined]);
  };
  // A name that `inputs` (the `vars` option) maps is an input of the code
  // wherever it is read by its name, in `expr` and in the bodies that `expr`
  // calls: the host supplies its value. Its occurrences take no part in the
  // choice of the scope, and a scope other than the current one is chosen
  // only when it reads each such name as the current scope does.
  const isInput = (name: string): boolean =>
    inputs !== undefined && Object.prototype.hasOwnProperty.call(inputs, name);
  // The names of `inputs` that an occurrence reads. A name that the
  // compilation does not read plays no part in the choice.
  const inputsRead = new Set<string>();
  // The names of the occurrences that read an activation that no binder,
  // block or function literal of `expr` makes: a parameter of the call in
  // progress (`k` in the body of `R := k ↦ ∫₀¹ g(k)·y dy`). The occurrence
  // has no scope to read it from, and the compiler reads it by its name in
  // the scope of the compilation: a scope other than the current one is
  // chosen only when it reads each such name as the current scope does.
  const activationsRead = new Set<string>();
  // The value of a name: not followed for a name that `inputs` (the `vars`
  // option) makes an input, whose stored value the compilation hides
  // (`withVarsValuesHidden()`), unless the value is a function literal.
  const followValue = (
    name: string,
    value: BoxedValueDefinition | undefined
  ): void => {
    if (value === undefined || value.isConstant) return;
    if (
      isInput(name) &&
      !value.inferredType &&
      value.storedValue?.operator !== 'Function'
    )
      return;
    follow(value, () => value.value);
  };
  while (stack.length > 0) {
    const [e, path] = stack.pop()!;
    let bound = path;
    if (visited.has(e)) {
      const first = visited.get(e);
      if (first === undefined || first === bound) continue;
      bound = undefined;
    }
    visited.set(e, bound);
    if (isSymbol(e)) {
      // A held name that a binder on its path binds reads the binder's
      // variable when it is evaluated.
      if (!e.isCanonical) {
        if (isInput(e.symbol)) inputsRead.add(e.symbol);
        else if (!bound?.has(e.symbol))
          found.push({ kind: 'held', symbol: e, scope: current });
        continue;
      }
      const scope = (
        e as unknown as { _resolutionScope?(): Scope | undefined }
      )._resolutionScope?.();
      if (scope === undefined) {
        // A generated integrand's Block can also carry the enclosing
        // call's parameter (CE-2778). A read of that very definition
        // still needs the current activation, even inside the Block.
        if (
          !bound?.has(e.symbol) ||
          (e.valueDefinition !== undefined &&
            e.valueDefinition === halfOf(lookup(e.symbol, current)))
        )
          activationsRead.add(e.symbol);
        continue;
      }
      const def = e.valueDefinition ?? e.operatorDefinition;
      // A symbol bound to the definition of the standard library reads it
      // wherever it is compiled (`["Module", "Pi"]`, `hidesLibraryBinding()`).
      if (def !== undefined && halfOf(library?.bindings.get(e.symbol)) === def)
        continue;
      const free = (e as unknown as { _isFreeName?: boolean })._isFreeName;
      if (isInput(e.symbol)) inputsRead.add(e.symbol);
      else found.push({ kind: free ? 'free' : 'bound', symbol: e, scope });
      // The definition that the occurrence reads: a name that had none when
      // it was boxed reads a declaration made later (`_readDefinition()`).
      const read = (
        e as unknown as { _readDefinition?(): BoxedDefinition | undefined }
      )._readDefinition?.();
      // Its own definition is followed too (a constant keeps reading it).
      if (read !== undefined && 'value' in read)
        followValue(e.symbol, read.value);
      followValue(e.symbol, e.valueDefinition);
      continue;
    }
    if (isDictionary(e)) {
      for (const v of e.values) stack.push([v, bound]);
      continue;
    }
    if (isObject(e)) {
      for (const v of e._slots.values()) stack.push([v, bound]);
      continue;
    }
    if (!isFunction(e)) continue;
    // A qualified name (`["Module", "Pi"]`) reads the standard library
    // wherever it is compiled.
    if (e.operator === 'Module') continue;
    // A `Program` makes no scope and hoists its declarations into the
    // enclosing one, which can be a scope of `expr` (a `Sum`, a function
    // literal, a block): those names are declared by `expr`.
    if (e.operator === 'Program')
      for (const d of e.ops)
        if (isFunction(d, 'Declare') && isSymbol(d.ops[0]))
          declaredByPrograms.add(d.ops[0].symbol);
    let inner = bound;
    // The scope of a node whose operator makes no scope is the scope that
    // the node was boxed in (`ce.expr(x, { scope })` gives it to the nodes
    // that canonicalization keeps, CE-1500): it binds no name of `expr`.
    if (e.localScope !== undefined && e.operatorDefinition?.scoped !== false) {
      local.add(e.localScope);
      inner = new Set([...(bound ?? []), ...e.localScope.bindings.keys()]);
    }
    const name = e.operator;
    // A free call head reads the definition that the chain of its home
    // scope gives (`freeBinding()`), as its evaluation does: the scope is a
    // candidate, and a scope that reads another definition is refused
    // (`readsFreeHeads()`).
    if (isFreeCallHead(e)) {
      const free = freeBinding(e);
      const home = (e as { _freeHeadScope?: Scope })._freeHeadScope;
      if (home !== undefined) freeHomes.add(home);
      if (free !== undefined) {
        const half = halfOf(free);
        if (freeHeads.has(name) && freeHeads.get(name) !== half)
          conflictingHeads.add(name);
        freeHeads.set(name, half);
        const op = 'operator' in free ? free.operator : undefined;
        follow(op, () => op?._lambdaLiteral);
        followValue(name, 'value' in free ? free.value : undefined);
      }
      for (const x of e.ops) if (!isNumber(x)) stack.push([x, inner]);
      continue;
    }
    const def = e.operatorDefinition ?? e.valueDefinition;
    if (
      def !== undefined &&
      !readsActivation(
        (e.operatorDefinition !== undefined
          ? { operator: def }
          : { value: def }) as BoxedDefinition
      ) &&
      halfOf(library?.bindings.get(name)) !== def
    ) {
      let defs = heads.get(name);
      if (defs === undefined) heads.set(name, (defs = new Set()));
      defs.add(def);
    }
    const op = e.operatorDefinition;
    // A canonical function's body Block binds its parameters. The other
    // operands declare those names, so visiting them as reads would pin a
    // same-named caller input to the current scope (CE-2880). Visit
    // default expressions separately from their parameter names.
    if (
      name === 'Function' &&
      e.isCanonical &&
      op !== undefined &&
      op === halfOf(library?.bindings.get(name))
    ) {
      if (e.ops[0]) stack.push([e.ops[0], inner]);
      for (let i = 1; i < e.ops.length; i++) {
        const value = optionalParameterDefault(e.ops[i]);
        if (value) stack.push([value, inner]);
      }
      continue;
    }
    follow(op, () => op?._lambdaLiteral);
    followValue(name, e.valueDefinition);
    // A number reads no name: it is not visited (CE-1946: the cost of a
    // long list of numbers).
    for (const x of e.ops) if (!isNumber(x)) stack.push([x, inner]);
  }

  // A scope that holds the definition an occurrence reads, other than a
  // local of a block, is not a scope of `expr`, even when a node holds it:
  // `ce.expr(x, { scope })` gives the scope it boxes in to the binders and
  // the nodes that canonicalization keeps (`Sum(a·k)`, `PointX(P)`,
  // CE-1500), and the names that the caller declared there are read by
  // name, not bound by the compiler.
  for (const { kind, symbol, scope } of found) {
    if (kind !== 'bound' || !local.has(scope)) continue;
    if (declaredByPrograms.has(symbol.symbol)) continue;
    const binding = scope.bindings.get(symbol.symbol);
    if (
      binding !== undefined &&
      halfOf(binding) ===
        (symbol.valueDefinition ?? symbol.operatorDefinition) &&
      !isBlockLocalBinding(binding)
    )
      local.delete(scope);
  }

  // A function that a scope of `expr` defines (a `Declare` in a block) is
  // not read by name from outside.
  const localDefs = new Set<BoxedBaseDefinition | undefined>();
  for (const s of local)
    for (const b of s.bindings.values()) localDefs.add(halfOf(b));
  for (const defs of heads.values())
    for (const d of defs) if (localDefs.has(d)) defs.delete(d);
  for (const [name, defs] of heads) if (defs.size === 0) heads.delete(name);

  // An occurrence boxed inside a scope of `expr` that reads a name of an
  // enclosing scope (the bound of a later clause) reads it as the scope
  // around `expr` gives it. The names by the scope they are read from: a
  // free name with one of its occurrences.
  const named = new Map<Scope, Set<string>>();
  const free = new Map<Scope, Map<string, Expression & { symbol: string }>>();
  for (const { kind, symbol, scope } of found) {
    const home = outside(scope, local);
    if (kind === 'free') {
      let names = free.get(home);
      if (names === undefined) free.set(home, (names = new Map()));
      if (!names.has(symbol.symbol)) names.set(symbol.symbol, symbol);
    } else {
      let names = named.get(home);
      if (names === undefined) named.set(home, (names = new Set()));
      names.add(symbol.symbol);
    }
  }

  // The names boxed in a scope are looked up from it as they are from
  // their scope: the common case, where every occurrence was boxed in the
  // current scope, needs no lookup. A free name is resolved from the scope
  // as its own resolution is, and compared with what it reads.
  const misread = (scope: Scope): string | undefined => {
    for (const [home, names] of named) {
      if (home === scope) continue;
      for (const name of names)
        if (lookup(name, scope) !== lookup(name, home)) return name;
    }
    for (const [home, names] of free) {
      if (home === scope) continue;
      for (const [name, symbol] of names) {
        const s = symbol as unknown as {
          _freeNameBindingFrom(scope: Scope): BoxedDefinition | undefined;
          _resolvedDefinition(): BoxedDefinition | undefined;
        };
        if (s._freeNameBindingFrom(scope) !== s._resolvedDefinition())
          return name;
      }
    }
    return undefined;
  };
  const readsHeads = (scope: Scope): boolean => {
    for (const [name, defs] of heads) {
      const found = halfOf(lookup(name, scope));
      if (found === undefined || !defs.has(found)) return false;
    }
    return true;
  };

  const readsInputs = (scope: Scope): boolean => {
    for (const name of [...inputsRead, ...activationsRead])
      if (lookup(name, scope) !== lookup(name, current)) return false;
    return true;
  };

  // The compiler looks a call head up by its name in the scope of the
  // compilation: a free call head must read there what its home chain gives.
  const misreadHead = (scope: Scope): string | undefined => {
    for (const name of conflictingHeads) return name;
    for (const [name, def] of freeHeads)
      if (halfOf(lookup(name, scope)) !== def) return name;
    return undefined;
  };

  const first = misread(current) ?? misreadHead(current);
  if (first === undefined && readsHeads(current)) return undefined;
  // A scope of `expr` itself (the body of a function literal, a `Sum`)
  // binds the names of `expr`, and the compiler binds them by itself.
  const others = [...new Set([...named.keys(), ...free.keys(), ...freeHomes])]
    .filter((s) => s !== current && !insideAny(s, local))
    .sort((a, b) => depthOf(a) - depthOf(b));
  const reads = (scope: Scope): boolean =>
    misread(scope) === undefined &&
    misreadHead(scope) === undefined &&
    readsInputs(scope);
  for (const scope of others)
    if (reads(scope) && readsHeads(scope)) return scope;
  if (first === undefined) return undefined;
  for (const scope of others) if (reads(scope)) return scope;
  return new CompileDeclineError({
    code: 'compile-error',
    kind: 'correctness',
    binding: first,
    message:
      `Could not compile: the name \`${first}\` is read from scopes that ` +
      `give it different definitions (the expression was built from ` +
      `operands boxed in different scopes). Box the expression in one ` +
      `scope, or bind it again in the current scope with \`ce.rebind()\`.`,
  });
}

/**
 * The name of a variable that a lazy collection or a function value of `expr`
 * reads in the activation that it keeps, and that a lookup by name from the
 * scope `current` does not read there, or `undefined`. With `w = 7`, the `w` of
 * a collection made in a call with a local `w = 5` is 5.
 *
 * When `expr` itself is a function value, the compiler reads its variables in
 * the activation (`readsKeptActivation()`, `ir/lower.ts`).
 */
function misreadKeptName(
  expr: Expression,
  current: Scope,
  inputs?: Readonly<Record<string, unknown>>
): string | undefined {
  // For each node and each activation that it is read in, the definitions that
  // the binders and the blocks around it bind. A node can be shared: it is
  // visited again only when a path to it binds fewer of them.
  type Bound = ReadonlySet<object>;
  type Visited = Map<Expression, Map<Scope | undefined, Bound>>;
  const NONE: Bound = new Set();
  const direct: Visited = new Map();
  const named: Visited = new Map();
  // An explicit stack: a deep expression would exhaust the one of JavaScript.
  // `from` is the activation that the node is read in.
  const stack: {
    e: Expression;
    from?: Scope;
    bound: Bound;
    visited: Visited;
  }[] = [{ e: expr, bound: NONE, visited: direct }];
  // The value of a name. The lowering compares the definition of each name in
  // it with the one that the name has in the code, so only another activation of
  // the same definition is not seen there. The same call can run again in
  // itself: the `w` of a collection that it gives to a parameter is then the one
  // of the outer call.
  const pushValue = (def: BoxedValueDefinition): void => {
    const value = def.storedValue;
    if (value?.isLazyCollection || isFunction(value, 'Function'))
      stack.push({ e: value!, bound: NONE, visited: named });
  };
  while (stack.length > 0) {
    const { e, from, visited, ...entry } = stack.pop()!;
    if (isNumber(e)) continue;
    let bound = entry.bound;
    let seen = visited.get(e);
    if (seen === undefined) visited.set(e, (seen = new Map()));
    const before = seen.get(from);
    if (before !== undefined) {
      const common = [...before].filter((def) => bound.has(def));
      if (common.length === before.size) continue;
      bound = new Set(common);
    }
    seen.set(from, bound);
    // A variable, or the head of a call of a function that a variable holds.
    const name = isSymbol(e) ? e.symbol : e.operator;
    const def = e.valueDefinition;
    if (def !== undefined && !bound.has(def)) {
      if (from === undefined) {
        // An input has the name of a variable of the caller. A variable of
        // the call that made a collection is another one.
        if (inputs === undefined || !Object.hasOwn(inputs, name))
          pushValue(def);
      } else if (isActivatedDefinition(def)) {
        if (halfOf(lookup(name, current)) !== def) {
          if (visited === direct) return name;
        } else {
          const values = activationRecordOf(def, from);
          if (
            values !== undefined &&
            activationRecordOf(def, current) !== values
          )
            return name;
        }
      }
    }
    if (isDictionary(e)) {
      for (const value of e.values)
        stack.push({ e: value, from, bound, visited });
      continue;
    }
    if (!isFunction(e) || e._numericStore !== undefined || e._isLiteralData())
      continue;
    const kept =
      lazyViewActivationOf(e) ??
      (e === expr ? undefined : capturedActivationOf(e));
    // The variables of the binders around a value that keeps an activation are
    // read in it, not in the code. The value binds its own names.
    const own = new Set(kept === undefined ? bound : NONE);
    noteOwnNames(e, own);
    if (kept !== undefined || own.size !== bound.size) bound = own;
    for (const op of e.ops)
      stack.push({ e: op, from: kept ?? from, bound, visited });
  }
  return undefined;
}

// The scope of the call of `compile()`, which the interpreter fallback is
// built for, is recorded with the fallback.
export { inCallerScope, callerScopeOf } from './interpreter-fallback.js';

/** The half of `def` that a function expression keeps (its operator or its
 * value definition). */
function halfOf(
  def: BoxedDefinition | undefined
): BoxedBaseDefinition | undefined {
  if (def === undefined) return undefined;
  return 'operator' in def ? def.operator : def.value;
}

/** The parent of the outermost of `scopes` that is `scope` or an ancestor
 * of it, or `scope` when there is none. */
function outside(scope: Scope, scopes: Set<Scope>): Scope {
  let result = scope;
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    if (scopes.has(s)) result = s.parent ?? s;
  return result;
}

/** Whether `scope` is one of `scopes` or a descendant of one of them. */
function insideAny(scope: Scope, scopes: Set<Scope>): boolean {
  for (let s: Scope | null | undefined = scope; s; s = s.parent)
    if (scopes.has(s)) return true;
  return false;
}

/** The number of ancestors of `scope`. */
function depthOf(scope: Scope): number {
  let n = 0;
  for (let s = scope.parent; s; s = s.parent) n += 1;
  return n;
}
