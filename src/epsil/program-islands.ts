import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  isFunctionObject,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { Island } from './latex-islands.js';

export type BoundIsland = Island & {
  range: [number, number];
  reads: number[];
  writes: number[];
  error?: string;
  unsupported?: string;
};

// Raw LaTeX heads can denote arbitrary calls, including effects. Admit only
// these forms to ordinary machine verification. In particular juxtaposition
// has not yet been resolved to multiplication or a call at this point.
const numerical = new Set([
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Negate',
  'Power',
  'Sqrt',
  'Sin',
  'Cos',
  'Tan',
  'Abs',
  'At',
]);

type Role = 'read' | 'write' | 'read-write';

function childRole(head: string, role: Role, i: number): Role {
  if (head === 'Tuple') return role;
  if (i !== 0) return 'read';
  if (head === 'Assign') return 'write';
  if (head === 'AddTo') return 'read-write';
  if (head === 'Typed') return role;
  if (role !== 'read' && (head === 'At' || head === 'Field'))
    return 'read-write';
  return 'read';
}

/** The range belongs to the entire island. A mathematical symbol need not
 * have a corresponding editable Epsil identifier (e.g. a Greek command).
 * Give repeated primitive symbols separate identities for the machine plan,
 * without adding fictitious offsets to the tree. */
export function bindIslands(
  tree: Node,
  islands: readonly Island[],
  compound: ReadonlySet<number>,
  resolve: (name: string, offset: number, write: boolean) => number
) {
  const references = new Map<Node, number>();
  const roots = new Map<number, { node: Node; role: Role }>();
  // The synthetic ReplaceAt of an indexed store can start at the same
  // offset as its base. Only the base has the exact range of the island.
  const ends = new Map(
    islands.map(({ offset, latex }) => [offset, offset + latex.length + 2])
  );
  function index(node: Node, role: Role = 'read') {
    if (
      typeof node === 'object' &&
      'sourceOffsets' in node &&
      node.sourceOffsets
    ) {
      const [start, end] = node.sourceOffsets;
      if (ends.get(start) === end) roots.set(start, { node, role });
    }
    const head = operator(node);
    operands(node).forEach((child, i) =>
      index(child, childRole(head, role, i))
    );
  }
  index(tree);
  const records = islands.map((island): BoundIsland => {
    const { offset, latex, expr } = island;
    const end = offset + latex.length + 2;
    const record: BoundIsland = {
      ...island,
      range: [offset, end],
      reads: [],
      writes: [],
    };
    function walk(
      node: Node,
      bound: ReadonlySet<string>,
      role: Role = 'read'
    ): Node {
      const name = symbol(node);
      if (name) {
        if (bound.has(name)) return node;
        const id = resolve(name, offset, role !== 'read');
        if (role !== 'write') record.reads.push(id);
        if (role !== 'read') record.writes.push(id);
        const leaf = typeof node === 'string' ? { sym: name } : node;
        references.set(leaf, id);
        return leaf;
      }
      const head = operator(node);
      if (!head) return node;
      const args = operands(node);
      if (head === 'Error') {
        record.error = 'Invalid LaTeX expression.';
        return node;
      }
      if (!numerical.has(head)) record.unsupported ??= head;
      // Mathematical parameters bind only in the body. Endpoints are
      // evaluated outside, including an endpoint of the same spelling.
      if (
        ['Sum', 'Product', 'Integrate', 'Function'].includes(head) &&
        args.length
      ) {
        const inner = new Set(bound);
        for (const spec of args.slice(1)) {
          const parts = operands(spec);
          const param = symbol(parts[0] ?? spec);
          if (param) inner.add(param);
          for (const limit of parts.slice(1)) walk(limit, bound);
        }
        walk(args[0], inner);
        return node;
      }
      const children = args.map((arg, i) =>
        walk(arg, bound, childRole(head, role, i))
      );
      return { fn: [head, ...children] };
    }
    const entry = roots.get(offset);
    const root = entry?.node;
    const role = compound.has(offset) ? 'read-write' : entry?.role;
    if (
      !root ||
      operator(root) !== operator(expr) ||
      symbol(root) !== symbol(expr)
    ) {
      // Epsil can take apart a primary, for example as a binding target.
      record.unsupported = 'rewritten island';
      walk(expr, new Set(), role);
    } else {
      const value = walk(root, new Set(), role);
      if (isFunctionObject(root) && isFunctionObject(value)) root.fn = value.fn;
    }
    return record;
  });
  return { records, references };
}
