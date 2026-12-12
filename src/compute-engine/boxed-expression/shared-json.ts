import { currentSerializationFrame } from '../library-shadowing.js';

/**
 * The serialized forms that the current call of {@link withSharedJson} made:
 * by the kind of serialization and its context ({@link sharedJsonOf}), then
 * by node. `undefined` outside such a call.
 */
let span: Map<unknown, unknown> | undefined = undefined;

/**
 * Run `serialize`, in which each serialization of a node is computed once
 * for each context: a node that is an operand more than once gives the same
 * object each time. The serializations that take part are the `json` of a
 * function node and of a dictionary, the dictionary value of an entry of a
 * dictionary (`boxedExpressionToDictionaryValue()`), and the MathJSON of a
 * function node or a dictionary that `serializeJson()` writes. The context
 * of each is the frame of the scopes of the serialized nodes
 * (`currentSerializationFrame()`), on which the qualifier of a name
 * depends, and the options and state of the serializer when it is
 * `serializeJson()`.
 *
 * A value that holds the same node at each level (`t = [t, t]`, forty times)
 * has a few distinct nodes but 2^depth paths from the root. Without this, its
 * MathJSON is a tree with a node for each path, and a walk of it runs out of
 * memory. In the span, the MathJSON is a graph with a node for each distinct
 * node and context, so a caller that reads it once for each distinct object
 * (with a set of the objects it read) takes time in proportion to the number
 * of distinct nodes.
 *
 * The objects are shared, so the caller must not change them. The memo is
 * dropped when the outermost call returns, also when it throws. Nothing can
 * change a node during the span: the serialization is synchronous, and it
 * evaluates nothing.
 */
export function withSharedJson<T>(serialize: () => T): T {
  if (span !== undefined) return serialize();
  span = new Map();
  try {
    return serialize();
  } finally {
    span = undefined;
  }
}

/**
 * The serialization of `node` by `compute`: in a call of
 * {@link withSharedJson}, the one already computed for `node` with the same
 * `kind`, the same `context` and the same frame of the scopes of the
 * serialized nodes, when there is one; otherwise the result of `compute`,
 * which is kept for the next request. Outside such a call, the result of
 * `compute`.
 *
 * `context` lists the other values on which the result of `compute`
 * depends, compared by identity.
 */
export function sharedJsonOf<T>(
  kind: string,
  node: object,
  compute: () => T,
  ...context: unknown[]
): T {
  if (span === undefined) return compute();
  let map: Map<unknown, unknown> = span;
  for (const key of [kind, currentSerializationFrame(), ...context]) {
    let next = map.get(key) as Map<unknown, unknown> | undefined;
    if (next === undefined) {
      next = new Map();
      map.set(key, next);
    }
    map = next;
  }
  if (map.has(node)) return map.get(node) as T;
  const result = compute();
  map.set(node, result);
  return result;
}
