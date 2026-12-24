import type { Expression } from '../compute-engine.js';
import { symbolicService, type SymbolicService } from '../compute-engine/library/machine-alternatives.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { simpleInitializer, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Follow free coordinates through lexical bindings and direct calls.
// A call reached through a formal can also have numerical callers. Its
// arithmetic sites therefore keep their ordinary numerical implementation.
export function polynomialPlan(
  statements: Node[],
  facts: KernelFacts,
  engine: Expression['engine'],
  prepared: ReadonlySet<Node>,
  replacements: ReadonlyMap<Node, Node[]>,
  signatures: ReadonlyMap<Node, number[]>
) {
  const { id, op, parents, bindings, immutable, references } = facts;
  function service(node: Node) {
    if (!facts.library(node)) return;
    const binding = engine.lookupDefinition(operator(node));
    if (binding && 'operator' in binding && binding.operator)
      return symbolicService(binding.operator);
  }
  const coordinates = new Map<number, string>();
  for (const node of references.keys()) {
    const args = operands(node);
    if (args.length !== 2 || !symbol(args[1])) continue;
    const mode = service(node);
    if (mode !== 'coefficients' && mode !== 'construct') continue;
    const index = id(args[1]);
    if (bindings[index]?.kind === 'unresolved')
      coordinates.set(index, bindings[index].name);
    // A coordinate written in the operand itself can be local to this
    // binder. Never reclassify a parameter or local from outside the call.
    if (
      mode === 'coefficients' &&
      bindings[index]?.kind === 'local' &&
      facts.matched(index).every((x) => {
        let p: Node | undefined = x;
        while (p && p !== node) p = parents.get(p);
        return p === node;
      })
    )
      coordinates.set(index, bindings[index].name);
  }
  if (!coordinates.size) return;
  const services = new Map<string, SymbolicService>();
  const substitutions = new Map<Node, [Node, Node]>();
  type Shape = 'scalar' | 'vector' | 'exit';
  const flows = new Map<Node, { owner: number; shape: Shape }>();
  // Each lexical site has one implementation. A second path can widen
  // a scalar use to a possible vector. Revisit its consumers once then.
  function claim(node: Node, owner: number, shape: Shape = 'exit') {
    const prior = flows.get(node);
    if (prior && prior.owner !== owner)
      throw new UnsupportedProgram(
        node,
        'This operation combines different polynomial coordinates.'
      );
    if (prior && (shape !== 'vector' || prior.shape === 'vector')) return false;
    flows.set(node, { owner, shape });
    return true;
  }
  const sites = new Set<Node>();
  const inputs = new Set<Node>();
  const lists = new Set<Node>();
  const declarations = new Map<Node, Node>();
  for (const stmt of statements) {
    if (operator(stmt) !== 'Declare') continue;
    const value = simpleInitializer(stmt);
    if (value !== undefined) declarations.set(value, operands(stmt)[0]);
  }
  const pending: [Node, number, 'scalar' | 'vector'][] = [];
  const reject = (x: Node): never => {
    throw new UnsupportedProgram(x, 'Cannot prove a closed polynomial use.');
  };
  function reads(name: Node, variable: number, shape: 'scalar' | 'vector') {
    if (!symbol(name) || !immutable(name)) reject(name);
    const uses = facts.completeUses(name) ?? reject(name);
    if (!uses.length || uses.some((x) => !symbol(x))) reject(name);
    for (const use of uses) pending.push([use, variable, shape]);
  }
  for (const variable of coordinates.keys()) {
    for (const x of facts.matched(variable)) {
      const parent = parents.get(x);
      if (parent && op(parent) === 'Rule' && operands(parent)[0] === x)
        continue;
      let p: Node | undefined = x;
      while (p && !prepared.has(p)) p = parents.get(p);
      if (p) continue;
      if (!symbol(x) || bindings[variable].name === 'i') reject(x);
      inputs.add(x);
      pending.push([x, variable, 'scalar']);
    }
  }
  while (pending.length) {
    const [x, variable, shape] = pending.pop()!;
    if (!claim(x, variable, shape)) continue;
    const vector = shape === 'vector';
    const name = declarations.get(x);
    if (name !== undefined) {
      reads(name, variable, shape);
      continue;
    }
    const p = parents.get(x) ?? reject(x);
    const head = op(p);
    const args = operands(p);
    if (typeof head === 'number') {
      const def = facts.definition(head) ?? reject(p);
      const fn = operands(def)[1];
      if (
        operator(def) !== 'DefineFunction' ||
        !immutable(p) ||
        operator(fn) !== 'Function' ||
        operands(fn).length !== args.length + 1 ||
        args.some((v) => ['Spread', 'NamedArgument'].includes(operator(v)))
      )
        reject(p);
      reads(operands(fn)[args.indexOf(x) + 1], variable, shape);
      continue;
    }
    const mode = service(p);
    if (mode) {
      services.set(head, mode);
      if (mode === 'coefficients') {
        if (vector)
          throw new UnsupportedProgram(p, 'Expected a scalar polynomial.');
        if (args.length !== 2 || id(args[1]) !== variable)
          throw new UnsupportedProgram(p, 'Expected the same polynomial coordinate.');
        claim(p, variable);
        sites.add(p);
        continue;
      }
      if (mode === 'construct') {
        if (args.length !== 2 || args[1] !== x || id(x) !== variable) reject(p);
      } else if (args.length !== 1) reject(p);
      sites.add(p);
      pending.push([p, variable, shape]);
      continue;
    }
    switch (head) {
      case 'Evaluate': {
        const call = parents.get(p) ?? reject(p);
        const pair = replacements.get(call) ?? reject(p);
        const order = signatures.get(call);
        const point = pair[1];
        if (pair[0] !== x || order?.length !== 1 || order[0] !== variable)
          throw new UnsupportedProgram(
            call,
            'Expected a rule for the polynomial coordinate.'
          );
        if (
          !facts.passiveRule(point) ||
          (machineValue(point) === null && facts.shape(point) !== 'real')
        ) reject(point);
        claim(call, variable);
        substitutions.set(call, [x, point]);
        continue;
      }
      case 'Negate':
      case 'Sum':
      case 'Product':
        if (args.length !== 1) reject(p);
        break;
      case 'Power':
      case 'Divide': {
        if (head === 'Divide' && args[1] === x)
          throw new UnsupportedProgram(
            p,
            'Expected a nonzero numerical denominator for a polynomial.'
          );
        if (args[0] !== x || args.length !== 2) reject(p);
        const n = machineValue(args[1]);
        if (head === 'Power' && n === null) {
          // A vector of nonnegative powers can have a dynamic length.
          // Check its actual upper bound in the provider before expansion.
          if (op(args[1]) !== 'Range') reject(p);
          const range = operands(args[1]);
          if (
            range.length !== 3 ||
            machineValue(range[0]) !== 0 ||
            machineValue(range[2]) !== 1
          )
            reject(p);
        }
        if (
          n !== null &&
          (head === 'Divide'
            ? n === 0
            : !Number.isSafeInteger(n) || n < 0 || n > 64)
        )
          reject(p);
        break;
      }
      case 'Add':
      case 'Subtract':
      case 'Multiply':
        if (args.length !== 2) reject(p);
        break;
      case 'Equal': {
        claim(p, variable);
        const consumer = parents.get(p);
        if (args.length !== 2 || !consumer || op(consumer) !== 'IsTrue')
          reject(p);
        continue;
      }
      case 'Print':
        continue;
      case 'List':
        if (vector) reject(p);
        lists.add(p);
        pending.push([p, variable, 'vector']);
        continue;
      case 'Map': {
        // The source feeds the lexical parameter. Only a symbolic result
        // of the callback makes the mapped list symbolic.
        const fn = args[0];
        if (
          !vector ||
          args.length !== 2 ||
          args[1] !== x ||
          operator(fn) !== 'Function' ||
          operands(fn).length !== 2
        )
          reject(p);
        reads(operands(fn)[1], variable, 'scalar');
        continue;
      }
      case 'Comprehension':
        if (args[0] !== x || vector) reject(p);
        pending.push([p, variable, 'vector']);
        continue;
      case 'Block':
        if (args.at(-1) !== x) reject(p);
        pending.push([p, variable, shape]);
        continue;
      case 'Function': {
        if (args[0] !== x) reject(p);
        const def = parents.get(p) ?? reject(p);
        if (
          op(def) === 'Map' &&
          operands(def)[0] === p &&
          operands(def).length === 2 &&
          args.length === 2
        ) {
          if (vector) reject(def);
          pending.push([def, variable, 'vector']);
          continue;
        }
        if (
          op(def) === 'Reduce' &&
          operands(def)[1] === p &&
          operands(def).length === 3 &&
          args.length === 3
        ) {
          reads(args[1], variable, shape);
          pending.push([def, variable, shape]);
          continue;
        }
        if (operator(def) !== 'DefineFunction') reject(p);
        const target = operands(def)[0];
        const uses = facts.completeUses(target) ?? reject(p);
        if (
          !immutable(target) ||
          facts.definition(id(target)) !== def ||
          uses.some((v) => op(v) !== id(target))
        )
          reject(p);
        for (const use of uses) pending.push([use, variable, shape]);
        continue;
      }
      default:
        reject(p);
    }
    if (!facts.library(p)) reject(p);
    sites.add(p);
    const reduced = head === 'Sum' || head === 'Product';
    const broadcast = args.some(
      (arg) => facts.collection(arg) || op(arg) === 'Range' || op(arg) === 'List'
    );
    const result = !reduced && (vector || broadcast) ? 'vector' : 'scalar';
    pending.push([p, variable, result]);
  }

  // Check siblings after every path has reached the list. A string or
  // an unrelated formula cannot travel as a polynomial coefficient.
  for (const list of lists)
    for (const item of operands(list))
      if (machineValue(item) === null && flows.get(item)?.shape !== 'scalar')
        reject(item);

  // Reject oversized literal products and powers before program entry.
  // A reduction over runtime data also checks the accumulated degree.
  const bounds = new Map<Node, number>();
  function degree(x: Node): number {
    if (inputs.has(x)) return 1;
    if (!sites.has(x)) return 0;
    if (bounds.has(x)) return bounds.get(x)!;
    const [a, b] = operands(x);
    const left = degree(a);
    const right = b === undefined ? 0 : degree(b);
    const head = op(x);
    const bound =
      head === 'Power'
        ? left * (machineValue(b) ?? 0)
        : head === 'Multiply'
          ? left + right
          : typeof head === 'string' && services.get(head) === 'coefficients'
            ? 0
            : Math.max(left, right);
    if (bound > 128) reject(x);
    bounds.set(x, bound);
    return bound;
  }
  sites.forEach(degree);
  // CoefficientList inspects its operand before evaluation. In particular
  // x - x has two zero coefficients here, but one after assignment.
  const held = new Set<Node>();
  function hold(x: Node) {
    if (
      !sites.has(x) ||
      !['Add', 'Subtract', 'Multiply', 'Power', 'Negate', 'Divide'].includes(
        op(x) as string
      )
    )
      return;
    held.add(x);
    operands(x).forEach(hold);
  }
  for (const site of sites)
    if (services.get(operator(site)) === 'coefficients') hold(operands(site)[0]);
  return {
    coordinates, services, substitutions,
    firstInput: inputs.values().next().value!,
    // Only these sites emit a call. Lists, aliases and functions keep
    // their ordinary lexical representation.
    operation(node: Node) {
      const owner = flows.get(node)?.owner;
      if (owner === undefined) return;
      if (inputs.has(node)) return { owner, kind: 'variable' } as const;
      const args = substitutions.get(node);
      if (args) return { owner, kind: 'substitute', args } as const;
      if (sites.has(node))
        return {
          owner,
          kind: 'apply',
          held: held.has(node),
          numeric: !services.has(operator(node)),
        } as const;
      return;
    },
  };
}
