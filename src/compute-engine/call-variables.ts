/** The variables that the call of a function with `bind` parameters binds. */

import type {
  BoxedDefinition,
  BoxedValueDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  Scope,
} from './global-types.js';
import {
  callVariablesSource,
  isCallVariablesScope,
} from './boxed-expression/ambient-chain.js';
import {
  parameterActivationValue,
  readsActivation,
} from './boxed-expression/binders.js';
import { isSymbol } from './boxed-expression/type-guards.js';
import { isValueDef, symbolAround } from './boxed-expression/utils.js';
import { withVariableValues } from './function-utils.js';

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
 */
export function assignedToCallVariable(
  ce: ComputeEngine,
  value: Expression,
  targets: ReadonlyArray<string | undefined>
): Expression {
  let writesVariable = false;
  for (const name of targets) {
    if (name === undefined) continue;
    let s: Scope | null = ce.context.lexicalScope;
    while (s && !s.bindings.has(name)) s = s.parent;
    if (s && isCallVariablesScope(s)) writesVariable = true;
  }
  if (!writesVariable) return value;
  const variables: { name: string; definition: BoxedValueDefinition }[] = [];
  const values: Expression[] = [];
  for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent) {
    const activation = callVariablesSource(s);
    if (activation === undefined) continue;
    for (const v of callVariables(ce, activation, s.bindings)) {
      if (variables.some((x) => x.definition === v.definition)) continue;
      variables.push({ name: v.name, definition: v.definition });
      values.push(v.assigned ?? v.outer);
    }
  }
  const result = withVariableValues(
    value,
    variables.map((v, i) => ({ ...v, value: values[i] }))
  );
  // `x + 1` with the value 3 of a parameter is 4. A value that names a symbol
  // is not evaluated: that would read the value of the caller's variable.
  return result !== value && result.symbols.length === 0
    ? result.evaluate()
    : result;
}
