import type { Expression } from '../global-types.js';
import { isDictionary, isFunction, isNumber, isSymbol } from './type-guards.js';

/**
 * The bounds of an expression that `exactSourceOfComputed()` records: its
 * number of nodes, and an estimate of the number of digits of its exact
 * value (`exactSizeWithin`). Each level of a recursion or each assignment
 * that computes from a recorded entry nests the entry once more, and an
 * exact rational that goes through a step that reads the parameter twice
 * (`4z(1 − z)`, which the substitution folds to one rational) doubles its
 * digits at each level: eighteen levels took 44 s. The bounds keep both
 * the recording and the exact re-read near a jump to a few operations on
 * numbers of at most about 1000 digits (`100!` has 158). A longer chain
 * records nothing, and the jump reads the float, as it did with no entry.
 */
const MAX_COMPUTED_SOURCE_NODES = 32;
const MAX_COMPUTED_SOURCE_DIGITS = 1000;

/** The scoped operators that evaluate their body once for each element, and the
 * scoped nodes that hold such a body. */
const ELEMENTWISE_OPERATORS: ReadonlySet<string> = new Set([
  'Block',
  'Comprehension',
  'Filter',
  'Function',
  'Map',
]);

/**
 * True when `expr` has at most `MAX_COMPUTED_SOURCE_NODES` nodes and the
 * estimated number of digits of its exact value is at most
 * `MAX_COMPUTED_SOURCE_DIGITS`. The estimate of a number literal is the
 * length of its text; of a power `b^n` with a literal `n`, the estimate of
 * `b` times `max(1, |n|)`; of `n!` or `Γ(n)` with a literal `n`,
 * `n·log₁₀ n + 1`; of `Binomial(n, k)` with a literal `n`, `0.31·n + 1`;
 * of a scoped node (a `Sum`), unbounded; of any other node, the sum of
 * the estimates of its operands (an upper
 * bound for a sum and a product). A power whose exponent is not a literal,
 * and one of these functions of an operand that is not a literal, can grow
 * faster than its operands: the source is not recorded. The estimate of a
 * variable is that of its value.
 *
 * With `perElement`, `expr` is a collection whose elements are read one by one:
 * each element of a `List` has its own number of nodes, and the estimate of the
 * `List` is the largest one of its elements.
 *
 * With `elementwise`, a node of `ELEMENTWISE_OPERATORS` is bounded: its
 * estimate is the sum of those of its operands. The caller has tested that no
 * body in `expr` iterates on a value.
 */
export function exactSizeWithin(
  expr: Expression,
  perElement = false,
  elementwise = false
): boolean {
  let nodes = 0;
  // The symbols whose value is being read: a value can read its own symbol.
  const open = new Set<string>();
  const literal = (x: Expression | undefined): number | undefined =>
    x !== undefined && isNumber(x) && Number.isFinite(x.re)
      ? Math.abs(x.re)
      : undefined;
  const digits = (node: Expression): number => {
    nodes += 1;
    if (nodes > MAX_COMPUTED_SOURCE_NODES) return Infinity;
    if (isNumber(node)) return node.toString().length;
    if (isSymbol(node)) {
      const value = node.value;
      if (value !== undefined && isNumber(value) && !node.isConstant)
        return value.toString().length;
      if (value === undefined || !isFunction(value)) return 1;
      if (open.has(node.symbol)) return Infinity;
      open.add(node.symbol);
      const size = digits(value);
      open.delete(node.symbol);
      return size;
    }
    if (isDictionary(node))
      return node.values.reduce((sum, value) => sum + digits(value), 0);
    if (!isFunction(node)) return 1;
    if (perElement && isFunction(node, 'List')) {
      const before = nodes;
      let largest = 0;
      for (const element of node.ops) {
        nodes = before;
        largest = Math.max(largest, digits(element));
        if (largest > MAX_COMPUTED_SOURCE_DIGITS) return Infinity;
      }
      nodes = before;
      return largest;
    }
    // A `Sum` or a `Product` (from a recorded argument) can have many more
    // digits than its operands: `Product(k, k, 1, 500)` is `500!`.
    const op = node.operator;
    if (node.isScoped && !(elementwise && ELEMENTWISE_OPERATORS.has(op)))
      return Infinity;
    if (op === 'Power') {
      const n = literal(node.op2);
      if (node.nops !== 2 || n === undefined) return Infinity;
      nodes += 1;
      return digits(node.op1) * Math.max(1, n);
    }
    if (op === 'Factorial' || op === 'Factorial2' || op === 'Gamma') {
      const n = literal(node.op1);
      return n === undefined ? Infinity : n * Math.log10(Math.max(n, 1)) + 1;
    }
    if (op === 'Binomial') {
      const n = literal(node.op1);
      return n === undefined ? Infinity : 0.31 * n + 1;
    }
    let total = 0;
    for (const op of node.ops) {
      total += digits(op);
      if (total > MAX_COMPUTED_SOURCE_DIGITS) return Infinity;
    }
    return total;
  };
  return digits(expr) <= MAX_COMPUTED_SOURCE_DIGITS;
}
