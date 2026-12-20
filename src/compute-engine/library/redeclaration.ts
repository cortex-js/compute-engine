import type {
  BoxedDefinition,
  BoxedOperatorDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { noteScopeDeclaration } from '../scope-declaration-count.js';
import { isOperatorDef } from '../boxed-expression/definition-guards.js';
import {
  isDictionary,
  isFunction,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { refreshInferredLocals } from './local-contract.js';

/**
 * A later program declared `name` again in `scope` (a `let` or a `const`
 * that replaces a variable of an earlier run): derive again the result of
 * the signature of each user function bound in `scope` whose body reads
 * `name` there, and then of each user function of `scope` that calls a
 * function whose signature changed.
 *
 * A call runs the body with the new binding, so a result type derived from
 * the earlier binding no longer describes it: after `let x = 3` and
 * `function g(n: integer) { if n == 1 { x } else { 0 } }`, a later program
 * with `let x = [1, 2]` and `let z = [1]` refused `z = g(1)`, whose value
 * `[1, 2]` fits `z`, because the result of `g` stayed `number` (CE-3449).
 *
 * A function whose literal was made in a scope under `scope` that declares
 * `name` reads that binding, and is left as it is.
 *
 * The static check of a program declares the name in a scope that stands
 * for `scope` (`isStandInScope()`), and leaves the binding of `scope` in
 * place: `replacement` is then the binding of the stand-in scope, and it is
 * the binding of `name` in `scope` while the results are derived. The
 * restore point of the check puts the signatures back when it ends. When no
 * function of `scope` reads `name`, nothing is installed.
 */
export function rederiveReadersOfRedeclared(
  ce: ComputeEngine,
  names: ReadonlyArray<string>,
  scope: Scope,
  replacements?: ReadonlyMap<string, BoxedDefinition>
): void {
  const all = userFunctionsOf(scope);
  if (all.length === 0 || names.length === 0) return;
  const readers = indexReaders(all, scope, names);
  const initial = readers(names);
  if (initial.length === 0) return;
  // A change of a binding of `scope` is reported as a declaration: the
  // reads of a symbol by name and the types cached on them are kept under
  // the version that a declaration moves (`homeChainBinding()`,
  // `binders.ts`).
  const install = (name: string, binding: BoxedDefinition): void => {
    scope.bindings.set(name, binding);
    noteScopeDeclaration(scope);
    ce._noteStateEvent({
      kind: 'declare',
      callable: isOperatorDef(binding),
      shadowsCallable: false,
    });
  };
  // Every replacement is in place together: a function that reads two
  // variables declared again reads both new bindings.
  const previous: [string, BoxedDefinition][] = [];
  // Without replacements, the caller changed the bindings of `scope` (a
  // refused declaration puts the earlier one back): that change is
  // reported, so that the types cached with the other binding are not read.
  if (replacements === undefined) {
    noteScopeDeclaration(scope);
    ce._noteStateEvent({
      kind: 'declare',
      callable: false,
      shadowsCallable: false,
    });
  }
  try {
    for (const [name, binding] of replacements ?? []) {
      const earlier = scope.bindings.get(name);
      if (earlier === undefined) continue;
      previous.push([name, earlier]);
      install(name, binding);
    }
    rederiveWave(ce, all, initial, readers);
  } finally {
    for (const [name, binding] of previous) install(name, binding);
  }
}

type UserFunctionDefinition = BoxedOperatorDefinition & {
  name: string;
  _lambdaLiteral?: Expression;
  _rederiveLambdaResult?: (refresh: (literal: Expression) => void) => boolean;
};

/** The operator definitions of `scope` that hold a function literal. */
function userFunctionsOf(scope: Scope): UserFunctionDefinition[] {
  const out: UserFunctionDefinition[] = [];
  for (const binding of scope.bindings.values()) {
    if (!isOperatorDef(binding)) continue;
    const def = binding.operator as UserFunctionDefinition;
    if (isFunction(def._lambdaLiteral, 'Function')) out.push(def);
  }
  return out;
}

/** A wave can change many signatures at once. Index each literal once
 * instead of searching every body for each changed name on every pass.
 * Only the replaced variables and the names of functions in this scope
 * can trigger a pass. The index dies with the wave, before a later program
 * can replace a literal or change the scope chain. */
function indexReaders(
  all: readonly UserFunctionDefinition[],
  scope: Scope,
  names: readonly string[]
): (changed: readonly string[]) => readonly number[] {
  const byName = new Map<string, number[]>();
  for (const name of names) byName.set(name, []);
  for (const def of all) byName.set(def.name, []);

  all.forEach((def, index) => {
    const literal = def._lambdaLiteral;
    if (!isFunction(literal, 'Function')) return;
    const reads = new Set<string>();
    const constants = new Set<string>();
    const visited = new Set<Expression>();
    const pending: Expression[] = [literal];
    while (pending.length > 0) {
      const e = pending.pop()!;
      if (isSymbol(e)) {
        if (!byName.has(e.symbol)) continue;
        // The occurrence keeps the constant it was boxed with. A local
        // constant of the same name does not mask a program variable.
        const value = e.valueDefinition;
        if (value?.isConstant && value._programVariable) constants.add(e.symbol);
        else reads.add(e.symbol);
      } else if (isFunction(e)) {
        if (visited.has(e)) continue;
        visited.add(e);
        if (byName.has(e.operator)) reads.add(e.operator);
        if (e._numericStore === undefined)
          for (const op of e.ops) pending.push(op);
      } else if (isDictionary(e)) {
        if (visited.has(e)) continue;
        visited.add(e);
        for (const v of e.values) pending.push(v);
      }
    }
    for (const name of reads) {
      if (constants.has(name)) continue;
      // A nearer binding outside the body hides the one in scope.
      for (let s = literal.op1.localScope?.parent; s; s = s.parent) {
        if (s === scope || s.bindings === scope.bindings) {
          byName.get(name)!.push(index);
          break;
        }
        if (s.bindings.has(name)) break;
      }
    }
  });

  // Keep scope order even when several changed callees share a caller.
  return (changed) => {
    if (changed.length === 1) return byName.get(changed[0]) ?? [];
    const found = new Set<number>();
    for (const name of changed)
      for (const index of byName.get(name) ?? []) found.add(index);
    return [...found].sort((a, b) => a - b);
  };
}

/** A caller visited before its callee can run again on a later pass.
 * Bound the number of passes in case recursive signatures never settle. */
function rederiveWave(
  ce: ComputeEngine,
  all: readonly UserFunctionDefinition[],
  initial: readonly number[],
  readers: (changed: readonly string[]) => readonly number[]
): void {
  let pending = initial;
  for (let pass = 0; pass <= all.length && pending.length > 0; pass++) {
    const changed: string[] = [];
    for (const index of pending) {
      const def = all[index];
      if (def._rederiveLambdaResult?.(refreshInferredLocals))
        changed.push(def.name);
    }
    if (changed.length === 0) break;
    // Invalidate the cached types of calls in the next set of bodies.
    ce._noteStateEvent({
      kind: 'type-write',
      callableBefore: true,
      callableAfter: true,
    });
    pending = readers(changed);
  }
}
