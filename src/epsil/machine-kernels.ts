import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { EpsilSiteBinding } from './program-sites.js';
import { initializer, type MachineFacts } from './machine-facts.js';

export function finiteLiteral(n: Node) {
  const x = machineValue(n);
  return x !== null && Number.isFinite(x) ? x : undefined;
}

// A local lifted out of its lexical block must have no other attributes
// whose semantics the kernel would discard.
export function simpleInitializer(n: Node) {
  const args = operands(n);
  if (args.length !== 2 || operands(args[1]).length !== 1) return;
  return initializer(n);
}

export type KernelShape = 'real' | 'list' | 'collection';
export type KernelFacts = ReturnType<typeof kernelFacts>;

export function kernelFacts(
  facts: MachineFacts,
  bindings: readonly (EpsilSiteBinding & {
    mutable: boolean;
    storage: string;
  })[],
  key: (n: Node, name: string) => number | string,
  declarations: ReadonlyMap<number, KernelShape>
) {
  const id = (n: Node) => facts.references.get(n) ?? -1;
  const op = (n: Node) => key(n, operator(n));
  const immutable = (n: Node) => bindings[id(n)]?.mutable === false;

  // Storage is guaranteed by the input/parameter contract. Inferred
  // declaration shapes only license the symbolic rules that checked them.
  function scalarInput(index: number) {
    const binding = bindings[index];
    return binding?.storage === 'real' && !binding.mutable;
  }
  function shape(n: Node) {
    const index = id(n);
    if (bindings[index]?.storage === 'real') return 'real';
    const known = declarations.get(index);
    if (known) return known;
    // Follow immutable aliases only to rule out scalar captures. They
    // cannot establish scalar storage or license a list specialization.
    const seen = new Set<number>();
    let current = index;
    while (bindings[current]?.mutable === false && !seen.has(current)) {
      seen.add(current);
      const d = facts.definition(current);
      if (!d || operator(d) !== 'Declare') break;
      const value = initializer(d);
      if (value === undefined) break;
      const head = operator(value);
      if (head === 'List' || head === 'Tuple') return 'collection';
      if (!symbol(value)) break;
      current = id(value);
      const alias = declarations.get(current);
      if (alias === 'list' || alias === 'collection') return 'collection';
    }
    return 'unknown';
  }

  function collection(n: Node) {
    const known = shape(n);
    return known === 'list' || known === 'collection';
  }

  // A lazy substitution can sample only a passive read. An untyped
  // parameter projection still needs the formula boundary's scalar check.
  function passiveRule(n: Node) {
    if (machineValue(n) !== null) return true;
    const args = operands(n);
    const value =
      op(n) === 'At' &&
      args.length === 2 &&
      Number.isSafeInteger(machineValue(args[1]))
        ? args[0]
        : n;
    if (!symbol(value) || !immutable(value)) return false;
    const kind = bindings[id(value)].kind;
    if (value === n && collection(value)) return false;
    return kind === 'program'
      ? shape(value) === 'real'
      : kind === 'local' || kind === 'external';
  }
  return {
    ...facts,
    bindings,
    id,
    op,
    key,
    immutable,
    scalarInput,
    collection,
    shape,
    passiveRule,
  };
}
