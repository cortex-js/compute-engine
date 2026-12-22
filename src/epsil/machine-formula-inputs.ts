import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import type { KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A shared function body can use a fixed formula or slot order only if
// all direct callers agree. Prove every use before erasing any arguments.
export function formulaInputs(facts: KernelFacts) {
  const { id, bindings, op } = facts;
  const formals = new Set<Node>();
  const reads = new Set<Node>();
  const formulas = new Map<Node, number>();
  const erased = new Set<Node>();
  function reject(n: Node): never {
    throw new UnsupportedProgram(
      n,
      'Expected fixed formula inputs at every call.'
    );
  }
  function accept(name: Node, args: Node[], n: Node) {
    formals.add(name);
    reads.add(n);
    for (const arg of args) erased.add(arg);
  }
  function order(n: Node) {
    if (!symbol(n) || bindings[id(n)]?.form !== 'parameter') return;
    const { name, args } = facts.parameterSources(id(n)) ?? reject(n);
    const vars = operands(args[0]);
    if (
      !vars.length ||
      vars.length > 64 ||
      new Set(vars.map(id)).size !== vars.length ||
      args.some(
        (a) =>
          op(a) !== 'List' ||
          operands(a).length !== vars.length ||
          operands(a).some(
            (x, k) =>
              !symbol(x) ||
              bindings[id(x)]?.kind !== 'unresolved' ||
              id(x) !== id(vars[k])
          )
      )
    )
      reject(n);
    accept(name, args, n);
    return vars;
  }
  function source(n: Node) {
    if (!symbol(n)) return;
    const param = facts.parameterSources(id(n));
    if (!param) return;
    const index = id(param.args[0]);
    if (
      bindings[index]?.kind !== 'program' ||
      param.args.some(
        (a) => !symbol(a) || id(a) !== index || !facts.immutable(a)
      )
    )
      return;
    return { ...param, index };
  }
  function formula(n: Node) {
    const p = source(n);
    if (!p) return;
    accept(p.name, p.args, n);
    formulas.set(n, p.index);
    return p.index;
  }
  // A local constructor may mix closed formulas with numerical reads.
  // Accept arithmetic only. No call or write can intervene between reads.
  function local(input: Node) {
    const coefficients = new Map<number, Node>();
    const aliases = new Map<number, number>();
    function visit(n: Node) {
      if (!symbol(n)) {
        if (
          operator(n) &&
          ![
            'Add',
            'Subtract',
            'Multiply',
            'Negate',
            'Divide',
            'Power',
          ].includes(String(op(n)))
        )
          reject(n);
        operands(n).forEach(visit);
        return;
      }
      const i = id(n);
      if (bindings[i]?.kind !== 'local') return;
      const source = formula(n);
      if (source !== undefined) aliases.set(i, source);
      else coefficients.set(i, n);
    }
    visit(input);
    return { coefficients, aliases };
  }
  function verify() {
    for (const name of formals)
      for (const use of facts.completeUses(name) ?? reject(name))
        if (!reads.has(use)) reject(use);
  }
  return { order, formula, formulas, local, verify, erased };
}
