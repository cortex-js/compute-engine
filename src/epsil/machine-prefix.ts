import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import {
  integerLiteral,
  simpleInitializer,
  type KernelFacts,
} from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Keep infinite sources private. A named comprehension needs a fresh
// iterator for every read, and every read must consume a finite prefix.
export function prefixPlans(statements: Node[], facts: KernelFacts) {
  const { op, id, immutable, bindings, parents } = facts;
  const named = new Set<number>();
  const sources = new Set<Node>();
  const range = (x: Node) => {
    const [lo, hi, step] = operands(x);
    return (
      op(x) === 'Range' &&
      operands(x).length === 3 &&
      integerLiteral(lo) &&
      machineValue(hi) === Infinity &&
      integerLiteral(step) &&
      machineValue(step)! > 0
    );
  };
  function comprehension(x: Node) {
    const [, clause] = operands(x);
    return (
      op(x) === 'Comprehension' &&
      operands(x).length === 2 &&
      op(clause) === 'Element' &&
      symbol(operands(clause)[0]) &&
      range(operands(clause)[1])
    );
  }
  for (const stmt of statements) {
    if (operator(stmt) !== 'Declare') continue;
    const source = simpleInitializer(stmt);
    if (source === undefined || !comprehension(source)) continue;
    const name = operands(stmt)[0];
    const uses = facts.completeUses(name);
    if (!immutable(name) || !uses?.length) throw new UnsupportedProgram(source);
    for (const use of uses) {
      const p = parents.get(use);
      if (
        !p ||
        !symbol(use) ||
        operands(p)[0] !== use ||
        !['Take', 'TakeWhile', 'First'].includes(String(op(p))) ||
        operands(p).length !== (op(p) === 'First' ? 1 : 2)
      )
        throw new UnsupportedProgram(use);
    }
    named.add(id(name));
    sources.add(source);
  }
  // A suspended expression must be independent of mutable outer state.
  function closed(x: Node) {
    const b = bindings[id(x)];
    if (b && (b.mutable || b.kind === 'program' || b.kind === 'external'))
      throw new UnsupportedProgram(x);
    if (
      operator(x) &&
      ![
        'Function',
        'Comprehension',
        'Element',
        'Range',
        'Add',
        'Subtract',
        'Multiply',
        'Divide',
        'Power',
        'Mod',
        'Negate',
        'And',
        'Or',
        'Not',
        'Equal',
        'NotEqual',
        'ApproxEqual',
        'NotApproxEqual',
        'Less',
        'LessEqual',
        'Greater',
        'GreaterEqual',
        'IsPrime',
        'Fibonacci',
        'DivisorSigma',
      ].includes(operator(x))
    )
      throw new UnsupportedProgram(x);
    operands(x).forEach(closed);
  }
  return { named, sources, range, comprehension, closed };
}

type Stream = () => Iterable<unknown>;
type Callback = (x: unknown) => unknown;
export const prefixes = {
  *integers(start: number, step: number) {
    for (let x = start; Number.isSafeInteger(x); x += step) yield x;
    throw new RangeError('Sequence exceeds machine integer range.');
  },
  successive(fn: Callback, initial: unknown): Stream {
    const indexed = fn as (index: number, item: unknown) => unknown;
    return function* () {
      let x = initial;
      for (let i = 1; ; i++) {
        x = fn.length === 1 ? fn(x) : indexed(i, x);
        yield x;
      }
    };
  },
  *transform(source: Stream, kind: string, fn: Callback) {
    let dropping = kind === 'DropWhile';
    for (const x of source()) {
      if (dropping && fn(x) === true) continue;
      dropping = false;
      if (kind !== 'Filter' || fn(x) === true) yield kind === 'Map' ? fn(x) : x;
    }
  },
  prefix(source: Stream, limit: number | Callback) {
    if (
      typeof limit !== 'function' &&
      (!Number.isSafeInteger(limit) || limit < 0)
    )
      throw new RangeError('Expected a finite prefix.');
    const out: unknown[] = [];
    if (limit === 0) return out;
    for (const x of source()) {
      if (typeof limit === 'function') {
        const answer = limit(x);
        // An error that the predicate gives is the last element.
        if (answer instanceof Error) out.push(answer);
        if (answer !== true) break;
      }
      out.push(x);
      if (out.length === limit) break;
    }
    return out;
  },
};

// A numeric binder is lexical. Do not read a held coefficient or an
// effectful call as if it were an eager loop body.
export function boundedReduction(node: Node, facts: KernelFacts) {
  const [body, range] = operands(node);
  if (!range || operator(range) !== 'Tuple' || operands(range).length !== 3)
    return;
  const [k, start, end] = operands(range);
  const index = facts.id(k);
  if (
    !symbol(k) ||
    facts.bindings[index]?.kind !== 'local' ||
    !integerLiteral(start) ||
    !integerLiteral(end)
  )
    return;
  const lo = machineValue(start)!;
  const hi = machineValue(end)!;
  if (lo > hi || hi - lo > 1024) return;
  function scalar(x: Node): boolean {
    if (symbol(x)) return facts.id(x) === index;
    if (!operator(x)) return Number.isFinite(machineValue(x));
    return (
      facts.library(x) &&
      [
        'Add',
        'Subtract',
        'Negate',
        'Multiply',
        'Divide',
        'Power',
        'Binomial',
        'Factorial',
      ].includes(operator(x)) &&
      operands(x).every(scalar)
    );
  }
  return scalar(body) ? { k, lo, hi } : undefined;
}
