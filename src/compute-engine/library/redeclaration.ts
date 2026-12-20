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
  _rederiveLambdaResult?: (
    refresh: (literal: Expression) => void,
    recursive?: boolean
  ) => boolean;
  _clearRecursiveResult?: () => boolean;
  _restoreClearedResult?: () => boolean;
  _signatureSkeleton?: unknown;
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
        if (value?.isConstant && value._programVariable)
          constants.add(e.symbol);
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

/** Derive again the signatures of the functions that a wave from `initial`
 * can reach, one strongly connected component of the graph of calls at a
 * time, callees first, so that a function reads the new results of the
 * functions it calls. A component is derived when it holds a function of
 * `initial` or a caller of a function whose signature changed.
 *
 * The functions of a component that is a cycle of calls start from the
 * result `unknown`, as a fresh definition does (`_clearRecursiveResult()`):
 * their recursive calls do not read the result that the earlier binding
 * gave, which the derivation would join into the new one. They are then
 * derived again, without a new clear, until none changes, so that each
 * reads the final results of the others. Bound the number of rounds in case
 * recursive signatures never settle. */
function rederiveWave(
  ce: ComputeEngine,
  all: readonly UserFunctionDefinition[],
  initial: readonly number[],
  readers: (changed: readonly string[]) => readonly number[]
): void {
  const typeWrite = (): void =>
    ce._noteStateEvent({
      kind: 'type-write',
      callableBefore: true,
      callableAfter: true,
    });
  const components = componentsCalleesFirst(
    reachedFrom(all, initial, readers),
    (index) => readers([all[index].name])
  );
  const dirty = new Set(initial);
  const cleared: number[] = [];
  try {
    for (const { members, cyclic } of components) {
      if (!members.some((index) => dirty.has(index))) continue;
      if (cyclic) {
        for (const index of members)
          if (all[index]._clearRecursiveResult?.()) cleared.push(index);
        typeWrite();
      }
      const changed = new Set<string>();
      for (let round = 0; round <= (cyclic ? all.length : 0); round++) {
        let changedInRound = false;
        for (const index of members) {
          const def = all[index];
          if (def._rederiveLambdaResult?.(refreshInferredLocals, cyclic)) {
            changed.add(def.name);
            changedInRound = true;
          }
        }
        // Invalidate the cached types of calls in the next bodies.
        if (changedInRound) typeWrite();
        if (round > 0 && !changedInRound) break;
      }
      // A member can put back its cleared result without reporting a
      // change: no type of a call read while it was cleared is kept.
      if (cyclic) typeWrite();
      // A signature with placeholders derives its result when it is read,
      // and its derivation above reports no change: its callers are derived
      // again in any case.
      for (const index of members)
        if (all[index]._signatureSkeleton !== undefined)
          changed.add(all[index].name);
      for (const index of readers([...changed])) dirty.add(index);
    }
  } finally {
    // A cleared result is put back when its derivation did not run, and no
    // type of a call read while it was cleared is kept.
    let restored = false;
    for (const index of cleared)
      if (all[index]._restoreClearedResult?.()) restored = true;
    if (restored) typeWrite();
  }
}

/** The indexes of the functions that a wave from `initial` can derive
 * again: `initial`, the functions that call them, and so on. */
function reachedFrom(
  all: readonly UserFunctionDefinition[],
  initial: readonly number[],
  readers: (changed: readonly string[]) => readonly number[]
): Set<number> {
  const reached = new Set(initial);
  let frontier = initial;
  while (frontier.length > 0) {
    const next = readers(frontier.map((i) => all[i].name)).filter(
      (i) => !reached.has(i)
    );
    for (const i of next) reached.add(i);
    frontier = next;
  }
  return reached;
}

/** The strongly connected components of the graph of calls among `reached`
 * (Tarjan), callees before their callers, each with its members in scope
 * order. A component is `cyclic` when its functions call themselves,
 * directly or through each other. `callers` gives the functions that call
 * a function; they are all in `reached`. */
function componentsCalleesFirst(
  reached: ReadonlySet<number>,
  callers: (index: number) => readonly number[]
): { members: number[]; cyclic: boolean }[] {
  const order = new Map<number, number>();
  const low = new Map<number, number>();
  const stack: number[] = [];
  const onStack = new Set<number>();
  const out: { members: number[]; cyclic: boolean }[] = [];
  const visit = (v: number): void => {
    order.set(v, order.size);
    low.set(v, order.get(v)!);
    stack.push(v);
    onStack.add(v);
    for (const w of callers(v)) {
      if (!reached.has(w)) continue;
      if (!order.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w))
        low.set(v, Math.min(low.get(v)!, order.get(w)!));
    }
    if (low.get(v) !== order.get(v)) return;
    const members: number[] = [];
    let w: number;
    do {
      w = stack.pop()!;
      onStack.delete(w);
      members.push(w);
    } while (w !== v);
    members.sort((a, b) => a - b);
    out.push({
      members,
      cyclic: members.length > 1 || callers(v).includes(v),
    });
  };
  for (const v of [...reached].sort((a, b) => a - b))
    if (!order.has(v)) visit(v);
  // Tarjan's algorithm closes a component after every component that its
  // callers reach: the callers come first, so the list is reversed.
  return out.reverse();
}
