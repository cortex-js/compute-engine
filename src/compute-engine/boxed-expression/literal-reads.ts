import type {
  BoxedDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { noteScopeDeclaration } from '../scope-declaration-count.js';
import { _BoxedValueDefinition } from './boxed-value-definition.js';
import { markCallableHome, programBindings } from './binders.js';
import { holdsFunction, isValueDef } from './definition-guards.js';
import {
  isConstantInDeclaration,
  withFreshHeldConstants,
} from './held-constants.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';

/** The definition that each symbol and each call head of the raw operands
 * of a function literal resolved to when the literal was made, by name, or
 * `undefined` for a name that had no definition. */
export type ValueReads = ReadonlyMap<string, BoxedDefinition | undefined>;

/** The definitions that the symbols and the call heads of `ops`, the raw
 * operands of a function literal, resolve to in the current scope.
 *
 * They are read from the raw operands, not from the canonical body, because
 * canonicalization can remove a symbol (`c - c`) that another definition of
 * the name would keep, or refuse. The name of a parameter or of a local of
 * the body is recorded with its outer definition, which `withValueReads()`
 * can bind without harm: the body declares the name in a scope of its own.
 * The names of `parameters` are left out: the literal does not read their
 * outer definitions, so `hasReplacedReads()` must not examine them. It does
 * examine the outer definition of a name declared inside the body (a `Block`
 * local, a parameter of a nested literal), which can only make the static type
 * of a fold wider (`annotateCallbacksFromContextualSolve()`, `box.ts`). */
export function valueReadsOf(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>,
  parameters?: ReadonlySet<string>
): ValueReads | undefined {
  let reads: Map<string, BoxedDefinition | undefined> | undefined;
  const note = (name: string): void => {
    if (reads?.has(name) || parameters?.has(name)) return;
    (reads ??= new Map()).set(name, ce.lookupDefinition(name));
  };
  const visited = new Set<Expression>();
  const pending: Expression[] = [...ops];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isSymbol(e)) note(e.symbol);
    else if (isFunction(e)) {
      note(e.operator);
      if (e._numericStore === undefined)
        for (const op of e.ops) pending.push(op);
    } else if (isDictionary(e)) for (const v of e.values) pending.push(v);
  }
  return reads;
}

/** The definition that `name` must have while a literal is canonicalized
 * again, when it is not `current`, the one that the scope holds now.
 * `recorded` is the one that the literal read when it was made.
 *
 * - A program declaration keeps its original binding.
 * - A constant of the host keeps its definition.
 * - A name that was a host variable or function, or had no definition,
 *   and that a program has declared as a constant since, is read as a variable
 *   with the value of that constant. A symbol or a call bound to the constant
 *   itself would keep it, and would not follow a later declaration of the name.
 *
 * `becameFunction` tells that the literal is canonicalized again because
 * `name` is a function now. An earlier constant that is not a function is then
 * not kept: the literal reads the new function. */
function definitionToRead(
  ce: ComputeEngine,
  name: string,
  recorded: BoxedDefinition | undefined,
  current: BoxedDefinition,
  becameFunction: boolean
): BoxedDefinition | undefined {
  if (recorded === current) return undefined;
  if (recorded && programBindings.has(recorded)) return recorded;
  if (isValueDef(recorded)) {
    const earlier = recorded.value;
    if (earlier.isConstant) {
      if (earlier.value === undefined) return undefined;
      return becameFunction && !holdsFunction(recorded) ? undefined : recorded;
    }
  }

  if (!isValueDef(current)) return undefined;
  if (
    !(current.value.isConstant && current.value._programVariable) &&
    !isConstantInDeclaration(name)
  )
    return undefined;
  const { type, value } = current.value;
  const variable = new _BoxedValueDefinition(ce, name, {
    type,
    inferred: type.isUnknown,
    value,
  });
  variable._programVariable = true;
  variable._blockLocal = true;
  return { value: variable };
}

/** A name that must be bound to `def` while a literal is canonicalized again.
 * `home` is the scope that holds `current`, its definition now. */
type ReplacedRead = {
  readonly home: Scope;
  readonly name: string;
  readonly current: BoxedDefinition;
  readonly def: BoxedDefinition;
};

/** The names of `reads`, recorded for a literal made in `scope`, that a new
 * lookup does not bind as the literal must read them
 * (`definitionToRead()`). */
function replacedReads(
  ce: ComputeEngine,
  scope: Scope,
  reads: ValueReads,
  becameFunction: (name: string) => boolean
): ReplacedRead[] {
  const replaced: ReplacedRead[] = [];
  ce._inScope(scope, () => {
    for (const [name, recorded] of reads) {
      const current = ce.lookupDefinition(name);
      if (current === undefined || current === recorded) continue;
      let home: Scope | null = scope;
      while (home && home.bindings.get(name) !== current) home = home.parent;
      if (!home) continue;
      const def = definitionToRead(
        ce,
        name,
        recorded,
        current,
        becameFunction(name)
      );
      if (def !== undefined) replaced.push({ home, name, current, def });
    }
  });
  return replaced;
}

/** Whether a literal made in `scope` must be canonicalized again in
 * `withValueReads()`, because a name of `reads` no longer has the definition
 * that the literal must read. */
export function hasReplacedReads(
  ce: ComputeEngine,
  scope: Scope,
  reads: ValueReads | undefined
): boolean {
  return (
    reads !== undefined &&
    replacedReads(ce, scope, reads, () => false).length > 0
  );
}

/** Run `f`, which canonicalizes and installs again a literal made in `scope`,
 * with the names of `reads` bound as they were when the literal was made
 * (`definitionToRead()`). `becameFunction` accepts the names whose new
 * definition is the reason of the rebuild.
 *
 * The bindings are put in the scopes that hold the current ones, and taken
 * out when `f` returns. The type of a symbol is resolved by name, so the
 * signature of the rebuilt literal must be derived in `f` too. */
export function withValueReads<T>(
  ce: ComputeEngine,
  scope: Scope | undefined,
  reads: ValueReads | undefined,
  becameFunction: (name: string) => boolean,
  f: () => T
): T {
  if (reads === undefined || scope === undefined)
    return withFreshHeldConstants(f);

  const replaced = replacedReads(ce, scope, reads, becameFunction);
  const bound: ReplacedRead[] = [];
  const bind = (s: Scope, name: string, def: BoxedDefinition): void => {
    const callable = holdsFunction(def);
    const shadowsCallable = holdsFunction(s.bindings.get(name));
    s.bindings.set(name, def);
    // The types cached with the other binding must not be read.
    noteScopeDeclaration(s);
    ce._noteStateEvent({
      kind: 'declare',
      callable,
      shadowsCallable,
    });
  };

  try {
    for (const read of replaced) {
      const { home, name, def } = read;
      // A call or a callback bound to a variable reads the binding that this
      // scope holds when it is evaluated (`callableBindingInContext()`).
      if (def !== reads.get(name)) markCallableHome(def, home);
      bound.push(read);
      bind(home, name, def);
    }
    return withFreshHeldConstants(f);
  } finally {
    for (const { home, name, current } of bound) bind(home, name, current);
  }
}
