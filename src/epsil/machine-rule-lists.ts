import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { formulaRecords } from './machine-formula-records.js';
import { initializer } from './machine-facts.js';
import type { KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

export type IndexedRules = {
  access: Node;
  size: number;
  orders: Map<Node, number[]>;
  lists: Node[];
};

// A named list is read by value only where the source requests evaluation.
export function variableList(n: Node, facts: KernelFacts) {
  const { id, op, bindings } = facts;
  let list = n;
  if (symbol(n) && facts.immutable(n) && bindings[id(n)].kind === 'program') {
    const def = facts.definition(id(n));
    if (!def || operator(def) !== 'Declare') return;
    const init = initializer(def);
    if (init === undefined) return;
    list = init;
  }
  if (op(list) !== 'List') return;
  const items = operands(list);
  if (!items.every((x) => symbol(x) && bindings[id(x)]?.kind === 'unresolved'))
    return;
  return items;
}

// Recognize the complete loop before erasing it. A filter, a different
// subscript or an extra expression could change which rules get built.
export function indexedRules(
  replacement: Node,
  target: Node,
  rules: Node,
  facts: KernelFacts,
  records: ReturnType<typeof formulaRecords>
): IndexedRules {
  const { id, op, parents, immutable, bindings } = facts;
  function reject(n: Node): never {
    throw new UnsupportedProgram(
      n,
      'Expected a fixed ordered list of substitution variables.'
    );
  }
  function parts(n: Node, head: string, arity: number) {
    const args = operands(n);
    if (op(n) !== head || args.length !== arity) reject(n);
    return args;
  }
  const [rule, clause] = parts(rules, 'Comprehension', 2);
  const [index, domain] = parts(clause, 'Element', 2);
  const [lo, end, step] = parts(domain, 'Range', 3);
  const [lengthOf] = parts(end, 'Length', 1);
  const [lhs, rhs] = parts(rule, 'Rule', 2);
  const [key] = parts(lhs, 'Evaluate', 1);
  const [names, left] = parts(key, 'At', 2);
  const [point, right] = parts(rhs, 'At', 2);
  if (
    machineValue(lo) !== 1 ||
    machineValue(step) !== 1 ||
    !symbol(index) ||
    bindings[id(index)]?.form !== 'loop' ||
    !symbol(left) ||
    !symbol(right) ||
    id(left) !== id(index) ||
    id(right) !== id(index) ||
    !symbol(lengthOf) ||
    id(lengthOf) !== id(names)
  )
    reject(rules);

  // A direct helper taking (formula, variables, point) in any order.
  // Only the variable list is erased. The point is evaluated at the call.
  const body = parents.get(replacement) ?? reject(replacement);
  const fn =
    op(body) === 'Block' && operands(body).length === 1
      ? (parents.get(body) ?? reject(body))
      : body;
  const [, ...params] = parts(fn, 'Function', 4);
  const def = parents.get(fn) ?? reject(fn);
  const [name] = parts(def, 'DefineFunction', 2);
  const ids = params.map((p) => id(op(p) === 'Typed' ? operands(p)[0] : p));
  const inputs = [target, names, point];
  if (
    new Set(inputs.map(id)).size !== 3 ||
    inputs.some((n) => !symbol(n) || !immutable(n) || !ids.includes(id(n))) ||
    facts.definition(id(name)) !== def ||
    !immutable(name)
  )
    reject(replacement);
  const calls = facts.completeUses(name);
  if (!calls?.length) return reject(name);

  const position = ids.indexOf(id(names));
  const coordinates = ids.indexOf(id(point));
  const orders = new Map<Node, number[]>();
  const lists: Node[] = [];
  let size = 0;
  for (const call of calls) {
    const args = operands(call);
    if (
      operator(call) !== symbol(name) ||
      args.length !== 3 ||
      args.some((a) => operator(a) === 'Spread')
    )
      reject(call);
    const arg = args[position];
    if (op(arg) === 'Field') {
      const formula = args[ids.indexOf(id(target))];
      const models = records.read(call, formula, arg, args[coordinates]);
      const width = models[0].variables.length;
      if (size && width !== size) reject(arg);
      size = width;
      lists.push(arg);
      for (const model of models)
        orders.set(model.call, model.variables.map(id));
      continue;
    }
    const forwarded = records.inputs.order(arg);
    if (forwarded) {
      records.inputs.formula(args[ids.indexOf(id(target))]);
      if (size && size !== forwarded.length) reject(arg);
      size = forwarded.length;
      lists.push(arg);
      orders.set(call, forwarded.map(id));
      records.points.add(args[coordinates]);
      continue;
    }
    if (!facts.realListArgument(call, coordinates))
      throw new UnsupportedProgram(
        args[coordinates],
        'Expected a real list of substitution values.'
      );
    const order = variableList(arg, facts)?.map(id) ?? reject(arg);
    // Match the existing bound for unrolling a formula comprehension.
    if (
      !order.length ||
      order.length > 64 ||
      new Set(order).size !== order.length ||
      (size && order.length !== size)
    )
      reject(arg);
    size = order.length;
    lists.push(arg);
    orders.set(call, order);
  }
  return { access: rhs, size, orders, lists };
}
