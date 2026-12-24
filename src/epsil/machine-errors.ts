import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { initializer, type MachineFacts } from './machine-facts.js';

/** The library functions whose compiled form returns an error value. Every
 * other function of the runtime throws. */
export const errorSources = new Set(['RuntimeError', 'NumberFrom']);

/** The result is never an error value, and no operand is kept. */
const consumers = new Set([
  ...['Less', 'LessEqual', 'Greater', 'GreaterEqual', 'Equal', 'NotEqual'],
  ...['ApproxEqual', 'NotApproxEqual'],
  ...['Add', 'Subtract', 'Multiply', 'Divide', 'Negate', 'Power'],
  ...['And', 'Or', 'Not', 'IsError', 'Print', 'AddTo'],
]);

/** The result is never an error value, but it can hold an operand that is
 * one. */
const containers = new Set([
  ...['List', 'Tuple', 'Dictionary', 'KeyValuePair', 'Function', 'Range'],
  ...['Comprehension', 'ParallelComprehension', 'ReplaceAt'],
]);

/** Tell which expressions of a structured program can have an error value.
 * A statement with such a value ends the body of its function.
 *
 * The analysis follows the calls and the branches. When the program keeps an
 * error value in a collection or passes one to a function, a parameter, an
 * element and the result of an unknown function can also be an error. */
export function machineErrors(
  statements: readonly Node[],
  facts: MachineFacts,
  bindings: readonly { kind: string; mutable: boolean }[],
  layouts: ReadonlyMap<string, unknown>
): (n: Node) => boolean {
  const { references } = facts;
  const definitions = new Map<number, Node[]>();
  // Variables that only a statement writes. The statement does not store an
  // error value, so a read never gives one.
  const checked = new Set<number>();
  const destructured = new Set<number | undefined>();
  let found = false;
  function collect(n: Node) {
    const args = operands(n);
    const index = references.get(args[0]);
    const head = operator(n);
    if (errorSources.has(head || (symbol(n) ?? ''))) found = true;
    if (index !== undefined && head === 'DefineFunction') {
      const bodies = definitions.get(index) ?? [];
      bodies.push(operands(args[1])[0]);
      definitions.set(index, bodies);
    } else if (index !== undefined && head === 'Declare') checked.add(index);
    else if (head === 'Assign' && operator(args[0]) === 'Tuple')
      for (const target of operands(args[0]))
        destructured.add(references.get(target));
    args.forEach(collect);
  }
  statements.forEach(collect);
  if (!found) return () => false;
  for (const index of destructured) checked.delete(index!);

  function analyze(stored: boolean) {
    const failing = new Set<number>();
    const isUser = (index: number | undefined): index is number =>
      index !== undefined && bindings[index].kind !== 'library';

    function fails(n: Node): boolean {
      const head = operator(n);
      const args = operands(n);
      const index = references.get(n);
      if (!head) {
        if (symbol(n) === '_') return stored;
        return (
          stored &&
          isUser(index) &&
          !checked.has(index) &&
          !definitions.has(index)
        );
      }
      if (layouts.has(head)) return false;
      if (isUser(index)) {
        if (!definitions.has(index)) return stored;
        return failing.has(index) || (stored && bindings[index].mutable);
      }
      if (errorSources.has(head)) return true;
      if (consumers.has(head) || containers.has(head)) return false;
      switch (head) {
        case 'Block':
          return args.some(fails);
        case 'Typed':
        case 'Loop':
        case 'ParallelLoop':
          return fails(args[0]);
        case 'If':
          return args.slice(1).some(fails);
        case 'Match':
          return args.slice(1).some((c) => fails(operands(c).at(-1)!));
        case 'Coalesce':
          return args.some(fails);
        case 'Declare': {
          const value = initializer(n);
          return value !== undefined && fails(value);
        }
        case 'Assign': {
          const value = operands(args[1]);
          if (operator(args[0]) === 'Tuple')
            return stored || fails(args[1]) || value.some(fails);
          // `xs[i] = v` is the assignment of a copy of `xs`.
          if (operator(args[1]) === 'ReplaceAt') return fails(value.at(-1)!);
          return fails(args[1]);
        }
        case 'Break':
        case 'Continue':
        case 'DefineFunction':
        case 'DeclareType':
        case 'DeclareSumType':
        case 'DeclareProtocol':
        case 'DeclareConformance':
          return false;
      }
      return stored;
    }

    for (let size = -1; size !== failing.size;) {
      size = failing.size;
      for (const [index, bodies] of definitions)
        if (bodies.some(fails)) failing.add(index);
    }

    /** Whether an error value can get into a collection, a parameter or a
     * callback. */
    function keeps(n: Node): boolean {
      const head = operator(n);
      const args = operands(n);
      const index = references.get(n);
      if (!head)
        return errorSources.has(symbol(n) ?? '') || failing.has(index!);
      if (isUser(index) || layouts.has(head))
        return args.some((x) => fails(x) || keeps(x));
      switch (head) {
        case 'DefineFunction': {
          const [body, ...parameters] = operands(args[1]);
          return keeps(body) || parameters.some(keeps);
        }
        case 'Declare': {
          const value = initializer(n);
          return value !== undefined && keeps(value);
        }
        case 'Match':
          return fails(args[0]) || args.some(keeps);
        case 'Assign':
        case 'Block':
        case 'Typed':
        case 'Loop':
        case 'ParallelLoop':
        case 'If':
        case 'MatchCase':
        case 'Coalesce':
          return args.some(keeps);
      }
      if (consumers.has(head)) return args.some(keeps);
      return args.some((x) => fails(x) || keeps(x));
    }
    return { fails, keeps };
  }

  const { fails, keeps } = analyze(false);
  return statements.some(keeps) ? analyze(true).fails : fails;
}
