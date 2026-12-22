import type {
  BoxedDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { noteScopeDeclaration } from '../scope-declaration-count.js';
import { _BoxedValueDefinition } from './boxed-value-definition.js';
import { isValueDef } from './definition-guards.js';
import { isDictionary, isFunction, isSymbol } from './type-guards.js';

/** The value definition that each symbol of the raw operands of a function
 * literal resolved to when the literal was made, by name, or `undefined` for
 * a name that had no definition. */
export type ValueReads = ReadonlyMap<string, BoxedDefinition | undefined>;

/** The value definitions that the symbols of `ops`, the raw operands of a
 * function literal, resolve to in the current scope. A symbol that resolves
 * to an operator is left out.
 *
 * They are read from the raw operands, not from the canonical body, because
 * canonicalization can remove a symbol (`c - c`) that another definition of
 * the name would keep, or refuse. The name of a parameter or of a local of
 * the body is recorded with its outer definition, which is harmless: the
 * body declares the name in a scope of its own. */
export function valueReadsOf(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): ValueReads | undefined {
  let reads: Map<string, BoxedDefinition | undefined> | undefined;
  const visited = new Set<Expression>();
  const pending: Expression[] = [...ops];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isSymbol(e)) {
      if (reads?.has(e.symbol)) continue;
      const def = ce.lookupDefinition(e.symbol);
      if (def === undefined || isValueDef(def))
        (reads ??= new Map()).set(e.symbol, def);
    } else if (isFunction(e)) {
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
 * - A constant keeps its definition: a function keeps the value of a constant
 *   that it read when it was made.
 * - A name that was a variable, or had no definition, and that a program has
 *   declared as a constant since, is read as a variable with the value of that
 *   constant. A symbol bound to the constant itself would keep it, and would
 *   not follow a later declaration of the name.
 *
 * A name that holds a function is left as it is: a call reads its callee by
 * name when it is evaluated. */
function definitionToRead(
  ce: ComputeEngine,
  name: string,
  recorded: BoxedDefinition | undefined,
  current: BoxedDefinition
): BoxedDefinition | undefined {
  if (recorded !== undefined) {
    // The record of a removed or replaced declaration can hold an operator.
    if (recorded === current || !isValueDef(recorded)) return undefined;
    const earlier = recorded.value;
    if (earlier.isConstant)
      return earlier.value === undefined || earlier.type.matches('function')
        ? undefined
        : recorded;
  }

  if (!isValueDef(current)) return undefined;
  if (!current.value.isConstant || !current.value._programVariable)
    return undefined;
  const { type, value } = current.value;
  if (type.matches('function')) return undefined;
  const variable = new _BoxedValueDefinition(ce, name, {
    type,
    inferred: type.isUnknown,
    value,
  });
  variable._programVariable = true;
  variable._blockLocal = true;
  return { value: variable };
}

/** Run `f`, which canonicalizes and installs again a literal made in `scope`,
 * with the names of `reads` bound as they were when the literal was made
 * (`definitionToRead()`). The names that `skip` accepts keep their current
 * definition.
 *
 * The bindings are put in the scopes that hold the current ones, and taken
 * out when `f` returns. The type of a symbol is resolved by name, so the
 * signature of the rebuilt literal must be derived in `f` too. */
export function withValueReads<T>(
  ce: ComputeEngine,
  scope: Scope | undefined,
  reads: ValueReads | undefined,
  skip: (name: string) => boolean,
  f: () => T
): T {
  if (reads === undefined || scope === undefined) return f();

  const replaced: { scope: Scope; name: string; current: BoxedDefinition }[] =
    [];
  const bind = (s: Scope, name: string, def: BoxedDefinition): void => {
    s.bindings.set(name, def);
    // The types cached with the other binding must not be read.
    noteScopeDeclaration(s);
    ce._noteStateEvent({
      kind: 'declare',
      callable: false,
      shadowsCallable: false,
    });
  };

  try {
    for (const [name, recorded] of reads) {
      const current = ce._inScope(scope, () => ce.lookupDefinition(name));
      if (current === undefined || current === recorded || skip(name)) continue;
      let home: Scope | null = scope;
      while (home && home.bindings.get(name) !== current) home = home.parent;
      if (!home) continue;
      const def = definitionToRead(ce, name, recorded, current);
      if (def === undefined) continue;
      replaced.push({ scope: home, name, current });
      bind(home, name, def);
    }
    return f();
  } finally {
    for (const { scope: s, name, current } of replaced) bind(s, name, current);
  }
}
