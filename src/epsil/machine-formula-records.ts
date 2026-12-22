import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol, stringValue } from '../math-json/utils.js';
import { formulaInputs } from './machine-formula-inputs.js';
import { initializer } from './machine-facts.js';
import type { KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

export type FormulaRecord = {
  call: Node;
  fn: Node;
  input: Node;
  variables: readonly Node[];
  inputId: number;
  variablesId: number;
  fields: Map<string, Node>;
  names: string;
};

function fail(n: Node): never {
  throw new UnsupportedProgram(n, 'Expected a closed formula record.');
}

export function formulaRecords(facts: KernelFacts) {
  const { id, parents, op, immutable, bindings } = facts;
  const inputs = formulaInputs(facts);
  const roots = new Map<number, FormulaRecord>();
  const factoryCalls = new Set<Node>();
  const forwarded = new Set<Node>();
  const parameters = new Map<number, Node>();
  const projections = new Set<Node>();
  const points = new Set<Node>();
  const wrappers = new Map<number, { models: FormulaRecord[]; key: string }>();

  // Bind the two inputs of a record factory. The shared formula planner
  // must lower every field, including fields that no caller reads.
  function factory(call: Node, names: string): FormulaRecord {
    const def = facts.definition(id(call)) ?? fail(call);
    const [name, fn, ...attrs] = operands(def);
    if (
      operator(def) !== 'DefineFunction' ||
      attrs.length ||
      !immutable(name) ||
      operator(call) !== symbol(name)
    )
      fail(call);
    const [body, ...params] = operands(fn);
    const args = operands(call);
    if (
      params.length !== 2 ||
      args.length !== 2 ||
      args.some((a) => operator(a) === 'Spread')
    )
      fail(call);
    const ids = params.map((p) => id(op(p) === 'Typed' ? operands(p)[0] : p));
    const dict =
      op(body) === 'Block' && operands(body).length === 1
        ? operands(body)[0]
        : body;
    if (op(dict) !== 'Dictionary' || operands(dict).length < 2) fail(dict);
    const fields = new Map<string, Node>();
    for (const pair of operands(dict)) {
      const [k, v] = operands(pair);
      const key = stringValue(k);
      if (op(pair) !== 'KeyValuePair' || !key || fields.has(key))
        return fail(pair);
      fields.set(key, v);
    }
    const order = fields.get(names) ?? fail(dict);
    const k = ids.indexOf(id(order));
    if (!symbol(order) || k < 0 || ids.some((i) => i < 0) || ids[0] === ids[1])
      fail(order);
    const list = args[k];
    const variables = inputs.order(list) ?? operands(list);
    if (
      (!symbol(list) && op(list) !== 'List') ||
      !variables.length ||
      variables.length > 64 ||
      variables.some(
        (x) => !symbol(x) || bindings[id(x)]?.kind !== 'unresolved'
      ) ||
      new Set(variables.map(id)).size !== variables.length
    )
      fail(list);
    fields.delete(names);
    factoryCalls.add(call);
    return {
      call,
      fn,
      input: args[1 - k],
      variables,
      inputId: ids[1 - k],
      variablesId: ids[k],
      fields,
      names,
    };
  }

  const cache = new Map<number, FormulaRecord[]>();
  function sources(
    n: Node,
    names: string,
    path = new Set<number>()
  ): FormulaRecord[] {
    const index = id(n);
    if (!symbol(n) || !immutable(n) || path.has(index)) fail(n);
    if (bindings[index].form !== 'parameter') {
      const def = facts.definition(index) ?? fail(n);
      if (operator(def) !== 'Declare') fail(def);
      const root =
        roots.get(index) ?? factory(initializer(def) ?? fail(n), names);
      if (root.names !== names) fail(n);
      roots.set(index, root);
      return [root];
    }
    const cached = cache.get(index);
    if (cached) {
      if (cached.some((x) => x.names !== names)) fail(n);
      return cached;
    }
    const param = facts.parameterSources(index) ?? fail(n);
    parameters.set(index, param.name);
    const result = new Set<FormulaRecord>();
    path.add(index);
    for (const arg of param.args) {
      forwarded.add(arg);
      for (const item of sources(arg, names, path)) result.add(item);
    }
    path.delete(index);
    const models = [...result];
    cache.set(index, models);
    return models;
  }

  function read(call: Node, formula: Node, list: Node, point: Node) {
    const [base, key] = operands(list);
    const [subject, field] = operands(formula);
    if (
      op(list) !== 'Field' ||
      op(formula) !== 'Field' ||
      !symbol(subject) ||
      id(subject) !== id(base)
    )
      fail(call);
    const names = stringValue(key) ?? fail(list);
    const models = sources(base, names);
    const keyName = stringValue(field) ?? fail(formula);
    if (
      models.some(
        (m) =>
          !m.fields.has(keyName) ||
          m.variables.length !== models[0].variables.length
      )
    )
      fail(formula);
    projections.add(base);
    projections.add(subject);
    // Only a wrapper that returns this exact substitution can supply
    // numerical facts for subsequent iterations.
    const parent = parents.get(call);
    const body =
      parent && op(parent) === 'Block' && operands(parent).length === 1
        ? parent
        : call;
    const fn = parents.get(body);
    const def = fn && parents.get(fn);
    if (
      fn &&
      op(fn) === 'Function' &&
      operands(fn)[0] === body &&
      def &&
      operator(def) === 'DefineFunction'
    ) {
      const name = operands(def)[0];
      if (immutable(name) && facts.definition(id(name)) === def)
        wrappers.set(id(name), { models, key: keyName });
    }
    points.add(point);
    return models;
  }

  // Check all reads after collecting every route, so the same instance
  // may flow to multiple helpers. A static field can also be consumed by
  // the formula planner's closed comparison proof.
  const fields = new Map<Node, FormulaRecord>();
  function verify() {
    const checked = new Set<Node>();
    for (const [index, model] of roots) {
      const def = facts.definition(index)!;
      for (const n of facts.completeUses(operands(def)[0]) ?? fail(def)) {
        if (forwarded.has(n) || projections.has(n)) continue;
        if (bindings[index].kind !== 'program') fail(n);
        const field = parents.get(n) ?? fail(n);
        if (op(field) !== 'Field' || operands(field)[0] !== n) fail(n);
        fields.set(field, model);
      }
      if (checked.has(model.fn)) continue;
      checked.add(model.fn);
      const name = operands(parents.get(model.fn)!)[0];
      for (const use of facts.completeUses(name, true) ?? fail(name)) {
        if (factoryCalls.has(use)) continue;
        const parent = parents.get(use);
        if (
          !parent ||
          operator(parent) !== 'DeclareType' ||
          operands(parent)[0] !== use
        )
          fail(use);
      }
    }
    for (const name of parameters.values()) {
      for (const use of facts.completeUses(name) ?? fail(name))
        if (!forwarded.has(use) && !projections.has(use)) fail(use);
    }
  }
  return { inputs, roots, fields, read, verify, wrappers, points, projections };
}
