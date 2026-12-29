import type { Expression } from '../global-types.js';
import { calculusVariablesOf, freeNamesOf } from '../function-utils.js';
import { isFunction } from '../boxed-expression/type-guards.js';
import { parameterName } from './ir/lower-lists.js';

// The names that the value of each parameter in scope reads
type Reads = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The first calculus operator that `root` reaches and whose variable an argument
 * of the called function names, or `undefined`: with `g(a) = D(a·x^2, x)`, `g(x)`
 * is `3x^2` (`docs/SCOPING-MODEL.md`, "The arguments of a call"). Compiled code
 * passes the number `x`, and has `2x^2`.
 *
 * `literalOf` gives the function literal of a call of a user function.
 */
export function calculusOfFormulaArgument(
  root: Expression,
  literalOf: (call: Expression) => Expression | undefined
): Expression | undefined {
  const seen = new Map<Expression, Set<string>>();

  // A part with no calculus operator is not read: a graph with shared nodes can
  // have many sets of names. A recursive call counts as one.
  const calculus = new Map<Expression, boolean>();
  const holdsCalculus = (e: Expression | undefined): boolean => {
    if (!isFunction(e)) return false;
    if (!calculus.has(e)) {
      calculus.set(e, true);
      const parts = [...e.ops, literalOf(e)];
      calculus.set(e, !!calculusVariablesOf(e) || parts.some(holdsCalculus));
    }
    return calculus.get(e)!;
  };

  const namesOf = (x: Expression, reads: Reads): Set<string> => {
    const names = new Set<string>();
    freeNamesOf(x, false, false, (s) => {
      const value = s.valueDefinition?.value;
      const read =
        reads.get(s.symbol) ?? (value ? freeNamesOf(value, false) : [s.symbol]);
      for (const name of read) names.add(name);
    });
    return names;
  };

  const visit = (e: Expression, reads: Reads): Expression | undefined => {
    if (!isFunction(e) || !holdsCalculus(e)) return undefined;
    // A shared node is visited once for each set of names that it can read
    const key = [...reads].map(([n, s]) => `${n}:${[...s].sort()}`).join(';');
    if (seen.get(e)?.has(key)) return undefined;
    seen.set(e, (seen.get(e) ?? new Set()).add(key));

    const variables = calculusVariablesOf(e) ?? [];
    const own = variables.flatMap((v) => [v, ...(reads.get(v) ?? [])]);
    for (const [n, names] of variables.length > 0 ? reads : [])
      if (
        !variables.includes(n) &&
        e.op1.has(n) &&
        own.some((v) => names.has(v))
      )
        return e;

    // The body of `f` with its parameters bound to `args`
    const visitBody = (
      f: Expression,
      args: readonly Expression[],
      outer: Reads
    ) => {
      if (!isFunction(f, 'Function')) return undefined;
      const inner = new Map(outer);
      f.ops.slice(1).forEach((p, i) => {
        const names = args[i] ? namesOf(args[i], reads) : new Set<string>();
        inner.set(parameterName(p) ?? '', names);
      });
      return visit(f.op1, inner);
    };
    if (e.operator === 'Function') return visitBody(e, [], reads);
    const literal = literalOf(e);
    const found = literal
      ? visitBody(literal, e.ops, new Map())
      : e.operator === 'Apply'
        ? visitBody(e.op1, e.ops.slice(1), reads)
        : undefined;
    return e.ops.reduce((inner, op) => inner ?? visit(op, reads), found);
  };
  return visit(root, new Map());
}
