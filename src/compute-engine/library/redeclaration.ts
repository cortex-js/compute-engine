import type {
  BoxedDefinition,
  BoxedOperatorDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { noteScopeDeclaration } from '../scope-declaration-count.js';
import { isOperatorDef } from '../boxed-expression/definition-guards.js';
import { isDictionary, isFunction, isSymbol } from '../boxed-expression/type-guards.js';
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
  const readers = userFunctionsOf(scope).filter((def) =>
    names.some((name) => readsNameOf(def._lambdaLiteral, name, scope))
  );
  if (readers.length === 0) return;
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
    rederiveWave(ce, scope, readers);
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

/** The loop of `rederiveReadersOfRedeclared()`: each function of `readers`
 * is derived again, then each function of `scope` that names a function
 * whose signature changed in the pass before (`readsNameOf()`), until no
 * signature changes. A function is derived again each time a function it
 * calls changes, so a caller met before its callee follows the callee. The
 * number of passes is capped by the number of functions of `scope`, plus
 * one: a cycle of calls whose results do not settle stops there. */
function rederiveWave(
  ce: ComputeEngine,
  scope: Scope,
  readers: ReadonlyArray<UserFunctionDefinition>
): void {
  const all = userFunctionsOf(scope);
  let pending: ReadonlyArray<UserFunctionDefinition> = readers;
  for (let pass = 0; pass <= all.length && pending.length > 0; pass++) {
    const changed: string[] = [];
    for (const def of pending)
      if (def._rederiveLambdaResult?.(refreshInferredLocals))
        changed.push(def.name);
    if (changed.length === 0) break;
    // The types cached with the earlier signatures (the type of a call in
    // the body of a caller) are computed again in the next pass.
    ce._noteStateEvent({
      kind: 'type-write',
      callableBefore: true,
      callableAfter: true,
    });
    pending = all.filter((def) =>
      changed.some((name) => readsNameOf(def._lambdaLiteral, name, scope))
    );
  }
}

/** True when the function literal `literal` reads the binding of `name` in
 * `scope`: its body holds a symbol `name` or a call of `name`, `scope` is on
 * the chain of the scope the literal was made in, and no scope before it on
 * that chain declares `name`. A symbol of the body that a local of the body
 * binds counts too: the function is then derived again with no change. A
 * body that read `name` as a constant keeps the value of the constant
 * (`readsOf()`), and does not count. */
function readsNameOf(
  literal: Expression | undefined,
  name: string,
  scope: Scope
): boolean {
  if (!isFunction(literal, 'Function')) return false;
  for (
    let s: Scope | null | undefined = literal.ops[0].localScope?.parent;
    s;
    s = s.parent
  ) {
    if (s === scope || s.bindings === scope.bindings)
      return readsOf(literal, name) === 'reads';
    if (s.bindings.has(name)) return false;
  }
  return false;
}

/** How `expr` reads `name`: `'constant'` when a symbol `name` of `expr` is
 * bound to a constant (the definition it was boxed with), `'reads'` when
 * `expr` holds a symbol `name` or a call whose operator is `name`, else
 * `'none'`. The walk reads the operands of a function and the values of a
 * dictionary, each node once. */
function readsOf(
  expr: Expression,
  name: string
): 'none' | 'reads' | 'constant' {
  let result: 'none' | 'reads' = 'none';
  const visited = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      if (e.symbol !== name) continue;
      // A constant of a program, not a local constant of the body.
      const def = e.valueDefinition;
      if (def?.isConstant === true && def._programVariable === true)
        return 'constant';
      result = 'reads';
    } else if (isFunction(e)) {
      if (visited.has(e)) continue;
      visited.add(e);
      if (e.operator === name) result = 'reads';
      if (e._numericStore === undefined) for (const op of e.ops) pending.push(op);
    } else if (isDictionary(e)) {
      if (visited.has(e)) continue;
      visited.add(e);
      for (const v of e.values) pending.push(v);
    }
  }
  return result;
}
