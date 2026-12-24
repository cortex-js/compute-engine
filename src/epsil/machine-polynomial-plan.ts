import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { simpleInitializer, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Follow one free coordinate through lexical bindings and direct calls.
// A call reached through a formal can also have numerical callers. Its
// arithmetic sites therefore keep their ordinary numerical implementation.
export function polynomialPlan(
  statements: Node[],
  facts: KernelFacts,
  prepared: ReadonlySet<Node>
) {
  const { id, op, parents, bindings, immutable, references } = facts;
  const variables = new Set<number>();
  for (const node of references.keys()) {
    if (op(node) !== 'CoefficientList' && op(node) !== 'Polynomial') continue;
    const args = operands(node);
    if (args.length !== 2 || !symbol(args[1])) continue;
    const index = id(args[1]);
    if (bindings[index]?.kind === 'unresolved') variables.add(index);
    // A coordinate written in the operand itself can be local to this
    // binder. Never reclassify a parameter or local from outside the call.
    if (
      op(node) === 'CoefficientList' &&
      bindings[index]?.kind === 'local' &&
      facts.matched(index).every((x) => {
        let p: Node | undefined = x;
        while (p && p !== node) p = parents.get(p);
        return p === node;
      })
    )
      variables.add(index);
  }
  if (variables.size !== 1) return;
  const [variable] = variables;
  if (bindings[variable].name === 'i') return;
  const sites = new Set<Node>();
  const inputs = new Set<Node>();
  const declarations = new Map<Node, Node>();
  for (const stmt of statements) {
    if (operator(stmt) !== 'Declare') continue;
    const value = simpleInitializer(stmt);
    if (value !== undefined) declarations.set(value, operands(stmt)[0]);
  }
  const pending: Node[] = [];
  const visited = new Set<Node>();
  const reject = (x: Node): never => {
    throw new UnsupportedProgram(x, 'Cannot prove a closed polynomial use.');
  };
  function reads(name: Node) {
    if (!symbol(name) || !immutable(name)) reject(name);
    const uses = facts.completeUses(name) ?? reject(name);
    if (!uses.length || uses.some((x) => !symbol(x))) reject(name);
    pending.push(...uses);
  }
  for (const x of facts.matched(variable)) {
    let p: Node | undefined = x;
    while (p && !prepared.has(p)) p = parents.get(p);
    if (p) continue;
    if (!symbol(x)) reject(x);
    inputs.add(x);
    pending.push(x);
  }
  while (pending.length) {
    const x = pending.pop()!;
    if (visited.has(x)) continue;
    visited.add(x);
    const name = declarations.get(x);
    if (name !== undefined) {
      reads(name);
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
      reads(operands(fn)[args.indexOf(x) + 1]);
      continue;
    }
    switch (head) {
      case 'CoefficientList':
        if (args.length !== 2 || id(args[1]) !== variable) reject(p);
        sites.add(p);
        continue;
      case 'Polynomial':
        if (args.length !== 2 || args[1] !== x || id(x) !== variable) reject(p);
        break;
      case 'Expand':
      case 'ExpandAll':
      case 'Negate':
      case 'Sum':
      case 'Product':
        if (args.length !== 1) reject(p);
        break;
      case 'Power':
      case 'Divide': {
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
        const consumer = parents.get(p);
        if (args.length !== 2 || !consumer || op(consumer) !== 'IsTrue')
          reject(p);
        continue;
      }
      case 'Print':
        continue;
      case 'Comprehension':
        if (args[0] !== x) reject(p);
        pending.push(p);
        continue;
      case 'Block':
        if (args.at(-1) !== x) reject(p);
        pending.push(p);
        continue;
      case 'Function': {
        if (args[0] !== x) reject(p);
        const def = parents.get(p) ?? reject(p);
        if (
          op(def) === 'Reduce' &&
          operands(def)[1] === p &&
          operands(def).length === 3 &&
          args.length === 3
        ) {
          reads(args[1]);
          pending.push(def);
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
        pending.push(...uses);
        continue;
      }
      default:
        reject(p);
    }
    if (!facts.library(p)) reject(p);
    sites.add(p);
    pending.push(p);
  }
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
          : head === 'CoefficientList'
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
    if (op(site) === 'CoefficientList') hold(operands(site)[0]);
  return { variable, inputs, sites, held, name: bindings[variable].name };
}
