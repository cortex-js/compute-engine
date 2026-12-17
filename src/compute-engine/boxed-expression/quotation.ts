import type { Expression, FunctionInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { isFunction, isSymbol } from './type-guards.js';
import { quotationOperator } from './operand-evaluation.js';

// A host-supplied quotation is data, even when its contents resemble source.
const constructed = new WeakSet<Expression>();

export function markConstructedQuotation(value: Expression): Expression {
  constructed.add(value);
  return value;
}

export function isConstructedQuotation(value: Expression): boolean {
  return value.operator === 'Hold' && constructed.has(value);
}

/** Positions owned by an inner quotation. Control flow alone (If, Loop)
 * does not introduce a quotation. Indices exclude a qualified callee. */
export function isQuotedOperand(head: string, index: number): boolean {
  switch (head) {
    case 'Hold':
    case 'IsSame':
    case 'D':
    case 'JacobianMatrix':
    case 'Solve':
    case 'NSolve':
      return true;
    case 'Series':
      return index < 2;
    case 'CanonicalForm':
    case 'ReplaceAll':
    case 'Rule':
    case 'Integrate':
    case 'Limit':
      return index === 0;
    default:
      return false;
  }
}

type Call = Expression & FunctionInterface;

/** An unresolved callee might own its arguments. Never execute it to find out. */
function childPositions(call: Call): ((i: number) => boolean) | undefined {
  if (call.operator === 'Apply') {
    const callee = call.op1;
    if (
      isFunction(callee, 'Module') &&
      callee.nops === 1 &&
      isSymbol(callee.op1)
    ) {
      const head = callee.op1.symbol;
      return (i) => i !== 0 && !isQuotedOperand(head, i - 1);
    }
    if (isFunction(callee, 'Function')) return (i) => i !== 0;
    if (!isSymbol(callee)) return undefined;
    const name = callee.symbol;
    if (!call.engine.lookupDefinition(name)) return undefined;
    return (i) => i !== 0 && !isQuotedOperand(name, i - 1);
  }
  const head = call.operator;
  if (isLibraryOperator(call)) return (i) => !isQuotedOperand(head, i);
  const def = call.engine.lookupDefinition(head);
  if (def && ('operator' in def || def.value.type.matches('function')))
    return () => true;
  return undefined;
}

type Frame = {
  call: Call;
  visit: (i: number) => boolean;
  next: number;
  requests: number;
  changed?: Expression[];
};

/** Walk original occurrences in order. Sending no value scans for effects.
 * Only copy the path to an insertion. A yielded subtree is never revisited.
 * An explicit stack also handles very deep held syntax. */
export function* quotationRequests(
  body: Expression,
  unique = false
): Generator<Call, Expression, Expression | undefined> {
  const stack: Frame[] = [];
  // Shared syntax can represent exponentially many paths. During execution
  // skip only subtrees proved inert. Each occurrence of an active escape
  // still runs, even when two occurrences are the same boxed object.
  const seen = new Set<Expression>();
  let requests = 0;
  let node = body;
  for (;;) {
    if (isFunction(node) && !isConstructedQuotation(node) && !seen.has(node)) {
      if (unique) seen.add(node);
      const op = quotationOperator(node);
      if (op === 'Evaluate' || op === 'ReleaseHold') {
        requests++;
        const value = yield node;
        if (value !== undefined) {
          node =
            op === 'ReleaseHold' &&
            isFunction(value, 'Hold') &&
            isLibraryOperator(value)
              ? value.op1
              : value;
        }
      } else if (op !== 'Hold' && node.nops > 0) {
        const visit = childPositions(node);
        if (visit) stack.push({ call: node, visit, next: 0, requests });
      }
    }
    for (;;) {
      const frame = stack.at(-1);
      if (!frame) return node;
      const { call } = frame;
      const previous = frame.next - 1;
      if (previous >= 0 && node !== call.ops[previous])
        (frame.changed ??= [...call.ops])[previous] = node;
      while (frame.next < call.nops && !frame.visit(frame.next)) frame.next++;
      if (frame.next < call.nops) {
        node = call.ops[frame.next++];
        break;
      }
      stack.pop();
      if (frame.requests === requests) seen.add(call);
      node = frame.changed
        ? call.engine.function(call.operator, frame.changed, { form: 'raw' })
        : call;
    }
  }
}

export function hasQuotationRequests(body: Expression): boolean {
  return !quotationRequests(body, true).next().done;
}

export function quotationArgument(request: Call): Expression {
  const offset = request.operator === 'Apply' ? 1 : 0;
  if (request.nops !== offset + 1)
    return request.engine.error(
      request.nops <= offset ? 'missing' : 'unexpected-argument'
    );
  return request.ops[offset];
}
