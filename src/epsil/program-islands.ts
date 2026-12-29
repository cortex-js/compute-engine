import { isFunction } from '../compute-engine/boxed-expression/type-guards.js';
import type { ComputeEngine } from '../compute-engine.js';
import type { EpsilSiteBinding } from './program-sites.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  isFunctionObject,
  operands,
  stringValue,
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

// Both compilation and the compile-only survey use this admission test.
// A successful island can still fail later machine verification.
export function islandBarrier(
  island: BoundIsland,
  bindings: readonly EpsilSiteBinding[]
): string | undefined {
  if (island.error) return island.error;
  if (island.unsupported) return island.unsupported;
  if (island.writes.length) return 'write';
  for (const id of island.reads) {
    const binding = bindings[id];
    if (!binding || binding.kind === 'unresolved') return 'unresolved';
    if (binding.kind === 'library' && binding.name !== 'Pi') return 'library';
    if (binding.form === 'function') return 'function';
  }
  return undefined;
}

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
  {
    ce,
    bindings,
    resolve,
    isFactor,
  }: {
    ce: ComputeEngine;
    bindings: EpsilSiteBinding[];
    resolve: (name: string, offset: number, write: boolean) => number;
    isFactor: (name: string, offset: number) => boolean;
  }
) {
  const references = new Map<Node, number>();
  const definitions = new Map<number, Node>();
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
    // Core distinguishes an implicit product from a call or a mixed
    // fraction. Only hide library names for proven factors. The temporary
    // declarations carry no values and never enter machine verification.
    function product(node: Node, children: Node[]): Node | undefined {
      const factors = new Set<string>();
      function known(n: Node): boolean {
        const name = symbol(n);
        if (!name) return operands(n).every(known);
        const id = references.get(n);
        if (id === undefined) return false;
        const binding = bindings[id];
        if (binding.kind === 'library') return name === 'Pi';
        if (
          binding.kind !== 'external' &&
          !definitions.has(id) &&
          !isFactor(name, offset)
        )
          return false;
        factors.add(name);
        return true;
      }
      if (children.length < 2 || !children.every(known)) return;
      const scope = ce.createScope(
        Object.fromEntries([...factors].map((name) => [name, 'any']))
      );
      const reading = ce.box(node, { form: ['InvisibleOperator'], scope });
      if (!isFunction(reading, 'Multiply') || reading.nops !== children.length)
        return;
      // Match the binary tree of Epsil a*b*c and retain source identities.
      return children.reduce((lhs, rhs): Node => ({
        fn: ['Multiply', lhs, rhs],
      }));
    }
    function walk(
      node: Node,
      bound: ReadonlyMap<string, number | undefined>,
      role: Role = 'read'
    ): Node {
      const name = symbol(node);
      if (name) {
        const local = bound.has(name);
        const id = local
          ? bound.get(name)
          : resolve(name, offset, role !== 'read');
        if (id === undefined) return node;
        if (!local && role !== 'write') record.reads.push(id);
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
      // Matrix evaluates its rows. Only literal delimiters and column
      // formats can be discarded, and only a rectangular grid is a matrix.
      if (
        head === 'Matrix' &&
        args.length &&
        args.length <= 3 &&
        args.slice(1).every((x) => stringValue(x) !== null) &&
        operator(args[0]) === 'List'
      ) {
        const rows = operands(args[0]);
        const width = rows.length && operands(rows[0]).length;
        if (
          width &&
          rows.every(
            (row) => operator(row) === 'List' && operands(row).length === width
          )
        )
          return {
            fn: [
              'List',
              ...rows.map((row): Node => ({
                fn: ['List', ...operands(row).map((x) => walk(x, bound))],
              })),
            ],
          };
      }
      // Give a literal range the same tree as an Epsil reduction. The
      // shared verifier checks the bounds, work limit and body.
      if (
        (head === 'Sum' || head === 'Product') &&
        args.length === 2 &&
        operator(args[1]) === 'Tuple'
      ) {
        const [index, lo, hi, ...rest] = operands(args[1]);
        const name = symbol(index);
        if (
          name &&
          !rest.length &&
          typeof lo === 'number' &&
          typeof hi === 'number'
        ) {
          const id =
            bindings.push({ kind: 'local', form: 'parameter', name }) - 1;
          const binder = { sym: name };
          definitions.set(id, binder);
          references.set(binder, id);
          const body = walk(args[0], new Map(bound).set(name, id));
          return { fn: [head, body, { fn: ['Tuple', binder, lo, hi] }] };
        }
      }
      // Mathematical parameters bind only in the body. Endpoints are
      // evaluated outside, including an endpoint of the same spelling.
      if (
        args.length &&
        (['Sum', 'Product', 'Integrate', 'Function'].includes(head) ||
          (head === 'Limit' && args.length > 2))
      ) {
        record.unsupported ??= head;
        const inner = new Map(bound);
        // `Limit(e, x, a, direction)` writes its variable before the point.
        const isLimit = head === 'Limit';
        if (isLimit) args.slice(2).forEach((x) => walk(x, bound));
        for (const spec of isLimit ? [args[1]] : args.slice(1)) {
          const parts = operands(spec);
          const param = symbol(parts[0] ?? spec);
          if (param) inner.set(param, undefined);
          for (const limit of parts.slice(1)) walk(limit, bound);
        }
        walk(args[0], inner);
        return node;
      }
      const significant =
        head === 'InvisibleOperator'
          ? args.filter(
              (x) =>
                operator(x) !== 'HorizontalSpacing' ||
                typeof operands(x)[0] !== 'number' ||
                operands(x).length !== 1
            )
          : args;
      const children = significant.map((arg, i) =>
        walk(arg, bound, childRole(head, role, i))
      );
      if (
        head === 'Delimiter' &&
        args.length === 1 &&
        role === 'read' &&
        (node !== roots.get(offset)?.node || isFunctionObject(children[0]))
      )
        return children[0];
      if (
        head === 'InvisibleOperator' &&
        !record.unsupported &&
        !record.error &&
        !record.writes.length
      ) {
        const result = product(node, children);
        if (result) return result;
      }
      if (!numerical.has(head)) record.unsupported ??= head;
      return { fn: [head, ...children] };
    }
    const entry = roots.get(offset);
    const root = entry?.node;
    const role = compound.has(offset) ? 'read-write' : entry?.role;
    if (role && role !== 'read') record.unsupported = 'assignment target';
    if (
      !root ||
      operator(root) !== operator(expr) ||
      symbol(root) !== symbol(expr)
    ) {
      // Epsil can take apart a primary, for example as a binding target.
      record.unsupported = 'rewritten island';
      walk(expr, new Map(), role);
    } else {
      const value = walk(root, new Map(), role);
      if (isFunctionObject(root) && isFunctionObject(value)) root.fn = value.fn;
    }
    return record;
  });
  return { records, references, definitions };
}
