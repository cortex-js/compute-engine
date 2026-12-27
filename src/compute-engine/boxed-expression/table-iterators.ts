import type { Expression } from '../global-types.js';
import { parenthesizedTupleOperands } from './binding-sites.js';
import { isFunction, isNumber, isSymbol } from './type-guards.js';

/**
 * The heads a `Table` iterator tuple can wear: the paren spelling
 * `(i, lo, hi)` is a `Tuple` (or one of its arity-named aliases). A set is
 * not an iterator: its elements have no order.
 *
 * An iterator tuple has 2, 3 or 4 operands: `(i, n)` (`i` from 1 to `n`),
 * `(i, lo, hi)` and `(i, lo, hi, step)`. So the 2-tuple alias `Pair` is a
 * head of an iterator, but `Single` is not: a 1-tuple can never be an
 * iterator, and listing it here would only turn a `Single` operand from a
 * clear `Tabulate` type error into a silently inert `Table`.
 *
 * This is a *positional* reinterpretation: it applies only in `Table`'s
 * iterator slot. The operand is held (raw), so its index symbol has not been
 * canonicalized (`i` has not folded to the imaginary unit).
 */
const TABLE_ITERATOR_SPEC_OPERATORS: ReadonlySet<string> = new Set([
  'Tuple',
  'Pair',
  'Triple',
]);

/**
 * Whether `expr` is the `Table` iterator over a collection: `Element(i, xs)`
 * or `Element(i, xs, cond)`, with a symbol index (`i in xs`).
 */
function isElementIterator(expr: Expression): boolean {
  return (
    isFunction(expr, 'Element') &&
    (expr.nops === 2 || expr.nops === 3) &&
    isSymbol(expr.op1) &&
    expr.op1.symbol !== 'Nothing'
  );
}

/**
 * The operands of a `Table` iterator spec, or `undefined` when `expr` does
 * not have the shape of a spec. The operand is held (raw), so the paren
 * spelling `(i, lo, hi)` parsed from LaTeX is still a
 * `Delimiter(Sequence(i, lo, hi), "(,)")`: it has not been canonicalized to a
 * `Tuple` yet, and it is read as one here.
 */
function iteratorSpecOperands(
  expr: Expression
): ReadonlyArray<Expression> | undefined {
  if (isFunction(expr) && TABLE_ITERATOR_SPEC_OPERATORS.has(expr.operator))
    return expr.ops;
  return parenthesizedTupleOperands(expr);
}

/**
 * The raw expression that a `Table` with the operands `ops`, as written, and at
 * least one iterator stands for. Its indexes are bound by the clauses of a
 * `Comprehension` or by the parameters of a function literal, given to
 * `Tabulate` or `Map`. `undefined` when no operand is an iterator: the table is
 * then a `Tabulate` of the same operands. `null` when an iterator is not valid.
 *
 * The canonical form of `Table` is the canonical form of this expression. A walk
 * of a formula that is not canonical reads the names that a table binds from it
 * (`withoutTableIterators()`, `quotation.ts`).
 */
export function expandedTable(
  ops: ReadonlyArray<Expression>
): Expression | null | undefined {
  const specs = ops.slice(1);

  // A bare integer (or pair of integers) is NOT an iterator.
  if (
    !specs.some(
      (op) => iteratorSpecOperands(op) !== undefined || isElementIterator(op)
    )
  )
    return undefined;

  const ce = ops[0].engine;
  const raw = (head: string, args: ReadonlyArray<Expression>): Expression =>
    ce._fn(head, args, { canonical: false });

  // An index over a collection, `Element(i, xs)` or, with a condition,
  // `Element(i, xs, cond)` (`i in xs`): the table is the nested list
  // comprehension, the first iterator outermost. A comprehension gives a
  // list over any collection, a set too (a `Map` over a set is a set,
  // which would merge equal values), and takes the condition. An
  // iterator tuple in the same table is the `Element` clause over its
  // `Range`.
  if (specs.some(isElementIterator)) {
    const clauses: Expression[] = [];
    for (const op of specs) {
      if (isElementIterator(op)) {
        clauses.push(op);
        continue;
      }
      const tuple = iteratorSpecOperands(op);
      if (
        tuple === undefined ||
        !isSymbol(tuple[0]) ||
        tuple.length < 2 ||
        tuple.length > 4
      )
        return null;
      const [lo, hi] = tuple.length === 2 ? [ce.One, tuple[1]] : tuple.slice(1);
      clauses.push(
        raw('Element', [tuple[0], raw('Range', [lo, hi, tuple[3] ?? ce.One])])
      );
    }
    let acc: Expression = ops[0];
    for (let k = clauses.length - 1; k >= 0; k--)
      acc = raw('Comprehension', [acc, clauses[k]]);
    return acc;
  }

  // Iterator tuples: EVERY operand after the body must be a valid
  // iterator: `(sym, n)` (`sym` from 1 to `n`), `(sym, lo, hi)` or
  // `(sym, lo, hi, step)`. A malformed iterator (non-symbol first
  // element, wrong arity, or a mix of iterator and non-iterator operands)
  // is not valid, rather than a guess of a bound.
  type Spec = {
    index: Expression;
    lo: Expression;
    hi: Expression;
    step?: Expression;
  };
  const parsed: Spec[] = [];
  for (const op of specs) {
    const setOps = iteratorSpecOperands(op);
    if (setOps === undefined) return null;
    const idx = setOps[0];
    if (!idx || !isSymbol(idx) || setOps.length < 2 || setOps.length > 4)
      return null;
    // `(i, n)` is `(i, 1, n)`.
    if (setOps.length === 2) {
      parsed.push({ index: idx, lo: ce.One, hi: setOps[1] });
      continue;
    }
    parsed.push({
      index: idx,
      lo: setOps[1],
      hi: setOps[2],
      step: setOps.length === 4 ? setOps[3] : undefined,
    });
  }

  // All-ones fast path: every spec is exactly `(v, 1, n)` (lower bound the
  // literal integer 1, no step). The table is
  // `Tabulate(Function(expr, v₁, …), n₁, …)`; `Tabulate` applies the
  // function to 1-based indices, matching the iterator semantics.
  // An upper bound that is a number literal below 1 is an empty range.
  // Such a spec takes the general route below, whose `Range` with step 1
  // is empty: `Table(k², {k, 1, 0})` is `[]`, as in Mathematica. (A
  // `Tabulate` with a dimension that is not positive is `[]` too, which
  // is what `Table(k², {k, 1, n})` gives once `n` has such a value, but
  // its compilation declines it, and a bound that is not an integer,
  // `Table(k², {k, 1, 0.5})`, is not a dimension.)
  if (
    parsed.every(
      (s) =>
        s.step === undefined &&
        s.lo.isSame(1) &&
        !(isNumber(s.hi) && s.hi.re < 1)
    )
  )
    return raw('Tabulate', [
      raw('Function', [ops[0], ...parsed.map((s) => s.index)]),
      ...parsed.map((s) => s.hi),
    ]);

  // General `lo`/`step` case: nested `Map` over `Range`. Fold from the LAST
  // spec inward so the FIRST spec is the outermost dimension (Mathematica
  // row order: `Table[i·j, {i,1,2}, {j,1,3}]` → `[[1,2,3],[2,4,6]]`).
  // The default step is `1`, and it is written in the `Range`: a `Range`
  // with no step counts DOWN when its upper bound is below its lower
  // bound (`Range(2, 0)` is `[2, 1, 0]`), but an iterator spec with no
  // step is empty then (`Table(k², {k, 2, 0})` is `[]`, as in
  // Mathematica). A count-down needs an explicit negative step.
  let acc: Expression = ops[0];
  for (let k = parsed.length - 1; k >= 0; k--) {
    const { index, lo, hi, step } = parsed[k];
    acc = raw('Map', [
      raw('Function', [acc, index]),
      raw('Range', [lo, hi, step ?? ce.One]),
    ]);
  }
  return acc;
}
