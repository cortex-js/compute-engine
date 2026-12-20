import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  isNumberExpression,
  operand,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { SymbolicServices } from './program-runtime.js';

const ARITHMETIC = new Set(['Add', 'Subtract', 'Negate', 'Multiply']);

type Operation = Exclude<keyof SymbolicServices, 'owns' | 'requireFree'>;
type Call = {
  operation: Operation;
  range?: [number, number];
  freeName?: string;
};

export type SymbolicTail = {
  start: number;
  numbers: Node[];
  calls: Call[];
  code: string;
};

export class UnsupportedSymbolic extends Error {
  constructor(readonly node: Node) {
    super(
      `Unsupported symbolic operation \`${operator(node) || symbol(node)}\`.`
    );
  }
}

/**
 * Split off a straight-line chain of symbolic bindings and a final result.
 * The numerical block exports pure real operands in one return. No handle
 * ever enters its optimizer, including through a user function or a record.
 */
export function symbolicTail(
  body: Node[],
  free: Map<number, string>,
  scalars: Set<string>,
  checkpoints: boolean
): SymbolicTail | undefined {
  function position(node: Node): number {
    return typeof node === 'object' && 'sourceOffsets' in node
      ? (node.sourceOffsets?.[0] ?? -1)
      : -1;
  }

  // A held block or call may stay unevaluated under Expand. Even a block
  // returning a number could write a local read by another operand.
  function requirePure(node: Node): void {
    const head = operator(node);
    const name = symbol(node);
    if (isNumberExpression(node) || (name && scalars.has(name))) return;
    if (!ARITHMETIC.has(head)) throw new UnsupportedSymbolic(node);
    for (const child of operands(node)) requirePure(child);
  }

  const handles = new Map<string, string>();
  const symbolic = new Set<Node>();
  function mark(node: Node): boolean {
    const name = symbol(node);
    const head = operator(node);
    let found =
      name !== null && (free.get(position(node)) === name || handles.has(name));
    for (const child of operands(node)) if (mark(child)) found = true;
    if (found || head === 'Simplify' || head === 'Expand') {
      symbolic.add(node);
      return true;
    }
    return false;
  }

  const start = body.findIndex(mark);
  if (start < 0) return undefined;
  const calls: Call[] = [];
  const numbers: Node[] = [];
  const lines: string[] = [];

  function emit(node: Node): string {
    if (!symbolic.has(node)) {
      requirePure(node);
      const index = numbers.push(node) - 1;
      return `_numbers[${index}]`;
    }
    const name = symbol(node);
    if (name && handles.has(name)) return handles.get(name)!;
    const args = operands(node);
    function call(operation: Operation, ...values: string[]): string {
      const range =
        typeof node === 'object' && 'sourceOffsets' in node
          ? node.sourceOffsets
          : undefined;
      const index =
        calls.push({ operation, range, freeName: name ?? undefined }) - 1;
      return `_services[${index}](${values.join(', ')})`;
    }
    if (name && free.get(position(node)) === name) {
      free.delete(position(node));
      return call('symbol', JSON.stringify(name));
    }
    const head = operator(node);
    if ((head === 'Simplify' || head === 'Expand') && args.length === 1)
      return call(head === 'Simplify' ? 'simplify' : 'expand', emit(args[0]));
    if ((head === 'Add' || head === 'Multiply') && args.length === 2)
      return call(
        head === 'Add' ? 'add' : 'multiply',
        emit(args[0]),
        emit(args[1])
      );
    throw new UnsupportedSymbolic(node);
  }

  for (let i = start; i < body.length; i++) {
    const step = body[i];
    if (i > start) {
      if (checkpoints) lines.push('_check();');
      if (!mark(step)) throw new UnsupportedSymbolic(step);
    }
    if (i === body.length - 1) {
      lines.push(`return ${emit(step)};`);
      break;
    }
    // Only an unannotated let with a single initializer. An annotation
    // would need a proof of the representation of the service result.
    const [target, options] = operands(step);
    const name = symbol(target);
    const [pair] = operands(options);
    const value = operand(pair, 2);
    if (
      operator(step) !== 'Declare' ||
      !name ||
      handles.has(name) ||
      operator(options) !== 'Dictionary' ||
      operands(options).length !== 1 ||
      symbol(operand(pair, 1)) !== 'value' ||
      !value ||
      !symbolic.has(value)
    )
      throw new UnsupportedSymbolic(step);
    const local = `_handle${i}`;
    lines.push(`const ${local} = ${emit(value)};`);
    handles.set(name, local);
  }
  return { start, numbers, calls, code: lines.join('\n') };
}

/** Resolve every call before entry and retain the operation's source range. */
export function linkSymbolic(
  calls: Call[],
  runtime: Partial<SymbolicServices> | undefined
) {
  const owns = runtime?.owns?.bind(runtime);
  if (!owns) throw new TypeError('Missing symbolic service owns.');
  const names = new Set(calls.flatMap((c) => (c.freeName ? [c.freeName] : [])));
  const requireFree = runtime?.requireFree?.bind(runtime);
  if (names.size && !requireFree)
    throw new TypeError('Missing symbolic service requireFree.');
  const services = calls.map(({ operation, range }) => {
    const fn = runtime?.[operation];
    if (typeof fn !== 'function')
      throw new TypeError(`Missing symbolic service ${operation}.`);
    return (...args: unknown[]) => {
      try {
        const value: unknown = Reflect.apply(fn, runtime, args);
        if (!owns(value)) throw new TypeError('Foreign symbolic handle.');
        return value;
      } catch (cause) {
        throw Object.assign(
          new Error(`Symbolic service ${operation} failed`, { cause }),
          { range }
        );
      }
    };
  });
  function validate() {
    if (requireFree) for (const name of names) requireFree(name);
  }
  validate();
  return { services, validate };
}
