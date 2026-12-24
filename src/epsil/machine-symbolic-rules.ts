import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import type { KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Follow immutable rule values backwards from their consumers. The numerical
// planner keeps direct point substitutions. A stored rule may travel through
// lists and parameters, provided every read ends at a substitution.
export function symbolicRules(facts: KernelFacts) {
  const { id, bindings, op, immutable } = facts;
  const calls = new Map<Node, Node[]>();
  const consumers = new Map<Node, Set<Node>>();
  const alternatives = new Set<Node>();
  const quoted = new Set<Node>();
  const reads = new Set<Node>();
  const names = new Set<Node>();
  const reject = (x: Node): never => {
    throw new UnsupportedProgram(x);
  };
  const free = (x: Node): boolean =>
    symbol(x) ? bindings[id(x)]?.kind === 'unresolved' : operands(x).some(free);
  const math = [
    'Add',
    'Subtract',
    'Multiply',
    'Divide',
    'Negate',
    'Sin',
    'Cos',
    'Exp',
    'Power',
  ];
  function passive(x: Node, pattern: boolean): boolean {
    if (machineValue(x) !== null) return true;
    if (symbol(x))
      return pattern
        ? /^_[a-zA-Z]\w*$/.test(symbol(x)!)
        : free(x) || facts.passiveRule(x);
    return (
      math.includes(op(x) as string) &&
      operands(x).every((v) => passive(v, pattern))
    );
  }
  function register(call: Node, pairs: readonly Node[]) {
    if (
      pairs.every(
        (p) =>
          op(p) === 'Rule' &&
          operands(p).length === 2 &&
          symbol(operands(p)[0]) &&
          (!free(operands(p)[1]) || !passive(operands(p)[1], false))
      )
    )
      return false;
    const rules: Node[] = [];
    const seen = new Set<Node>();
    function visit(x: Node) {
      if (seen.has(x)) reject(x);
      seen.add(x);
      const args = operands(x);
      if (symbol(x)) {
        if (!immutable(x)) reject(x);
        reads.add(x);
        const sources = facts.parameterSources(id(x));
        if (sources) {
          if (sources.args.length > 1) alternatives.add(call);
          names.add(sources.name);
          sources.args.forEach(visit);
        } else {
          const decl = facts.definition(id(x)) ?? reject(x);
          names.add(operands(decl)[0]);
          visit(initializer(decl) ?? reject(x));
        }
      } else if (op(x) === 'List' && args.length) args.forEach(visit);
      else {
        if (op(x) !== 'Rule' || args.length !== 2) reject(x);
        const [key, value] = args;
        if (operator(key) && op(key) !== 'Evaluate') {
          if (!passive(key, true) || !passive(value, true)) reject(x);
          quoted.add(x);
        } else {
          if (
            !(symbol(key) && free(key)) &&
            !(
              op(key) === 'Evaluate' &&
              operands(key).length === 1 &&
              symbol(operands(key)[0])
            )
          )
            reject(x);
          if (!passive(value, false)) reject(value);
        }
        rules.push(x);
        if (!consumers.has(x)) consumers.set(x, new Set());
        consumers.get(x)!.add(call);
      }
    }
    pairs.forEach(visit);
    calls.set(call, rules);
    return true;
  }
  function verify() {
    for (const name of names)
      for (const use of facts.completeUses(name) ?? reject(name))
        if (!reads.has(use)) reject(use);
  }
  function key(rule: Node, call?: Node) {
    let node = operands(rule)[0];
    if (op(node) === 'Evaluate') node = operands(node)[0];
    const visited = new Set<number>();
    while (symbol(node) && !free(node)) {
      const i = id(node);
      if (visited.has(i) || !immutable(node)) return;
      visited.add(i);
      const sources = facts.parameterSources(i);
      if (sources && call && sources.calls.includes(call))
        node = operands(call)[sources.position];
      else {
        const decl = facts.definition(i);
        const value = decl && initializer(decl);
        if (!value) return;
        node = value;
      }
    }
    return symbol(node) ? id(node) : undefined;
  }
  return { alternatives, register, verify, key, calls, consumers, quoted };
}
