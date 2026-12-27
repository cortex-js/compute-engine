import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import type { EpsilProgramSites } from './program-sites.js';

/** Whether the canonical form of a call of the operator `source` can be a call
 * of `canonical` with the same value: the sum of a subtraction, the product of
 * a quotient such as `xs * 3 / 2`, or the negation of a product such as
 * `-xs * p`. */
export function isRewrittenAs(source: string, canonical: string): boolean {
  return (
    (source === 'Subtract' && canonical === 'Add') ||
    (source === 'Divide' && canonical === 'Multiply') ||
    (source === 'Multiply' && canonical === 'Negate')
  );
}

export function initializer(declaration: Node): Node | undefined {
  const attributes = operands(declaration).at(-1);
  if (attributes === undefined || operator(attributes) !== 'Dictionary') return;
  const pair = operands(attributes).find(
    (p) => operator(p) === 'KeyValuePair' && symbol(operands(p)[0]) === 'value'
  );
  return pair && operands(pair)[1];
}

// Count source sites independently of the nodes matched by verification.
// A write proof needs all writes. A change of storage also needs every
// read, including uses that disappeared from the checked expression.
function inventory(source: EpsilProgramSites) {
  const starts = new Map<number, number[]>();
  const writes = new Map<number, number>();
  for (const { binding, role, start } of source.sites) {
    const positions = starts.get(binding);
    if (positions) positions.push(start);
    else starts.set(binding, [start]);
    if (role === 'write' || role === 'read-write')
      writes.set(binding, (writes.get(binding) ?? 0) + 1);
  }
  return { starts, writes };
}

export type MachineFacts = ReturnType<typeof machineFacts>;

export function machineFacts(
  source: EpsilProgramSites,
  parents: ReadonlyMap<Node, Node>,
  references: ReadonlyMap<Node, number>
) {
  // Most programs require neither a provenance proof nor wide storage.
  let sites: ReturnType<typeof inventory> | undefined;
  let shadowed: Set<string> | undefined;
  let occurrences: Map<number, Node[]> | undefined;
  function library(n: Node) {
    const index = references.get(n);
    if (index !== undefined) return source.bindings[index].kind === 'library';
    shadowed ??= new Set(
      source.bindings.filter((b) => b.kind !== 'library').map((b) => b.name)
    );
    return !shadowed.has(operator(n));
  }
  function writeCount(index: number) {
    return (sites ??= inventory(source)).writes.get(index) ?? 0;
  }
  function matched(index: number): readonly Node[] {
    if (!occurrences) {
      occurrences = new Map();
      for (const [node, binding] of references) {
        const list = occurrences.get(binding);
        if (list) list.push(node);
        else occurrences.set(binding, [node]);
      }
    }
    return occurrences.get(index) ?? [];
  }
  // An overload group has no unique definition. Its dispatch proof must
  // stay with the caller that knows the argument types.
  function definition(index: number) {
    let result: Node | undefined;
    for (const n of matched(index)) {
      const p = parents.get(n);
      if (
        !p ||
        (operator(p) !== 'Declare' && operator(p) !== 'DefineFunction') ||
        operands(p)[0] !== n
      )
        continue;
      if (result !== undefined) return;
      result = p;
    }
    return result;
  }
  function completeUses(definition: Node, valuesOnly = false) {
    const index = references.get(definition);
    if (index === undefined) return;
    const all = matched(index);
    // A factory may share its name with a type. Type references and
    // named argument labels read no value and have no executable node.
    const positions = valuesOnly
      ? source.sites
          .filter((s) => s.binding === index && s.role !== 'reference')
          .map((s) => s.start)
      : (sites ??= inventory(source)).starts.get(index);
    if (all.length !== positions?.length) return;
    // Two nodes at one source location cannot stand in for a missing
    // occurrence elsewhere, even if the counts agree.
    const unmatched = new Set(positions);
    for (const n of all) {
      const range =
        typeof n === 'object' && 'sourceOffsets' in n && n.sourceOffsets;
      if (!range || !unmatched.delete(range[0])) return;
    }
    return all.filter((n) => n !== definition);
  }
  return {
    parents,
    references,
    library,
    writeCount,
    matched,
    definition,
    completeUses,
  };
}
