import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import { finiteLiteral, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Propagate real tensor rank through a numerical iteration. Seed a local
// from its initializer, then require every back edge to preserve that rank.
export function verifyPoints(
  points: Iterable<Node>,
  results: ReadonlyMap<number, number>,
  facts: KernelFacts
) {
  const { id, op, checked } = facts;
  const ranks = new Map<number, number>();
  const pending = new Set<number>();
  const updates: [Node, number][] = [];
  function reject(n: Node): never {
    throw new UnsupportedProgram(
      n,
      'Expected a real list of substitution values.'
    );
  }
  function rank(n: Node): number {
    if (finiteLiteral(n) !== undefined) return 0;
    const index = id(n);
    if (symbol(n)) {
      const known = ranks.get(index);
      if (known !== undefined) return known;
      if (pending.has(index)) return reject(n);
      pending.add(index);
      let result: number;
      const param = facts.parameterSources(index);
      if (param) {
        result = rank(param.args[0]);
        if (!param.args.every((x) => rank(x) === result)) reject(n);
      } else {
        const def = facts.definition(index) ?? reject(n);
        if (operator(def) !== 'Declare') reject(n);
        result = rank(initializer(def) ?? reject(def));
        let writes = 0;
        for (const use of facts.matched(index)) {
          const parent = facts.parents.get(use);
          if (
            !parent ||
            operator(parent) !== 'Assign' ||
            operands(parent)[0] !== use
          )
            continue;
          writes++;
          updates.push([operands(parent)[1], result]);
        }
        if (writes !== facts.writeCount(index)) reject(n);
      }
      pending.delete(index);
      ranks.set(index, result);
      return result;
    }
    const result = results.get(index);
    if (result !== undefined) return result;
    const args = operands(n);
    const h = op(n);
    if (h === 'Negate' || h === 'Transpose') {
      if (args.length !== 1) return reject(n);
      const r = rank(args[0]);
      // The shared transpose kernel takes matrices only.
      if (h === 'Transpose' && r !== 2) return reject(n);
      return r;
    }
    if (
      h === 'Add' ||
      h === 'Subtract' ||
      h === 'Multiply' ||
      h === 'Divide' ||
      h === 'Dot'
    ) {
      if (args.length !== 2) return reject(n);
      const a = rank(args[0]),
        b = rank(args[1]);
      if (h === 'Dot' || (h === 'Multiply' && a && b && (a === 2 || b === 2))) {
        if (!a || !b) return reject(n);
        return a + b - 2;
      }
      if (a && b && a !== b) return reject(n);
      return Math.max(a, b);
    }
    const type = checked.get(n)?.type;
    if (type?.matches('list<real>')) return 1;
    if (type?.matches('list<list<real>>')) return 2;
    if (type?.matches('real')) return 0;
    return reject(n);
  }
  for (const p of points) if (rank(p) !== 1) reject(p);
  for (const [update, expected] of updates)
    if (rank(update) !== expected) reject(update);
}
