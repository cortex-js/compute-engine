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

/** A stored rule keeps the prepared pattern even if it still contains
 * literal escape syntax from a splice. Its other operands remain live. */
export function markConstructedRule(rule: Expression): Expression {
  constructed.add(rule);
  return rule;
}

export function isConstructedRule(rule: Expression): boolean {
  return rule.operator === 'Rule' && constructed.has(rule);
}

export function preserveConstruction(source: Expression, copy: Expression): void {
  if (source.operator === copy.operator && constructed.has(source))
    constructed.add(copy);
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
  visit?: (i: number) => boolean;
  active: boolean;
  next: number;
  requests: number;
  changed?: Expression[];
};

/** Walk original occurrences in order. Sending no value scans for effects.
 * Only copy the path to an insertion. A yielded subtree is never revisited.
 * An explicit stack also handles very deep held syntax. */
export function* quotationRequests(
  body: Expression,
  mode: 'construct' | 'scan' | 'store' = 'construct',
  rewrite?: (request: Call) => Expression
): Generator<Call, Expression, Expression | undefined> {
  const stack: Frame[] = [];
  // Shared syntax can represent exponentially many paths. During execution
  // skip only subtrees proved inert. Each occurrence of an active escape
  // still runs, even when two occurrences are the same boxed object.
  const seen = new Set<Expression>();
  // MathJSON boxing binds symbol leaves for host inspection. When storing
  // Hold, detach written names, including those inside an inner quotation.
  // Keep the original bindings in active requests and inserted values.
  const storing = mode === 'store';
  const copies = rewrite || storing ? new Map<Expression, Expression>() : undefined;
  const inert = storing ? new Map<Expression, Expression>() : undefined;
  let requests = 0;
  let node = body;
  let active = true;
  for (;;) {
    const copy = (active ? copies : inert)?.get(node);
    if (copy) node = copy;
    else if (storing && isSymbol(node) && node.isCanonical && !stack.at(-1)?.call.isCanonical)
      node = node.engine.expr(node.symbol, { form: 'raw' });
    else if (isFunction(node) && !constructed.has(node) && (!active || !seen.has(node))) {
      if (mode === 'scan') seen.add(node);
      const op = active ? quotationOperator(node) : undefined;
      if (op === 'Evaluate' || op === 'ReleaseHold') {
        requests++;
        if (rewrite) node = rewrite(node);
        else {
          const value = yield node;
          if (value !== undefined)
            node = op === 'ReleaseHold' && isFunction(value, 'Hold') && isLibraryOperator(value)
              ? value.op1 : value;
        }
      } else if (node.nops > 0) {
        const visit = active && op !== 'Hold' ? childPositions(node) : undefined;
        if (visit || (storing && !node.isCanonical))
          stack.push({ call: node, visit, active, next: 0, requests });
      }
    }
    for (;;) {
      const frame = stack.at(-1);
      if (!frame) return node;
      const { call } = frame;
      const previous = frame.next - 1;
      if (previous >= 0 && node !== call.ops[previous])
        (frame.changed ??= [...call.ops])[previous] = node;
      if (!storing || call.isCanonical)
        while (frame.next < call.nops && !frame.visit?.(frame.next)) frame.next++;
      if (frame.next < call.nops) {
        active = frame.visit?.(frame.next) ?? false;
        node = call.ops[frame.next++];
        break;
      }
      stack.pop();
      active = frame.active;
      const reusable = frame.requests === requests || rewrite;
      if (active && reusable) seen.add(call);
      node = frame.changed
        ? call.engine.function(call.operator, frame.changed, { form: 'raw' })
        : call;
      if (reusable) (active ? copies : inert)?.set(call, node);
    }
  }
}

export function hasQuotationRequests(body: Expression): boolean {
  return !quotationRequests(body, 'scan').next().done;
}

export function quotationArgument(request: Call): Expression {
  const offset = request.operator === 'Apply' ? 1 : 0;
  if (request.nops !== offset + 1)
    return request.engine.error(
      request.nops <= offset ? 'missing' : 'unexpected-argument'
    );
  return request.ops[offset];
}

/** A binding rewrite sees the computations that a future constructor will
 * run, never the names it will quote. Already constructed values retain
 * their syntax, even if a splice inserted another escape. */
export function rewriteQuotedOperand(
  expr: Expression,
  index: number,
  operand: Expression,
  rewrite: (request: Expression) => Expression
): Expression | undefined {
  if (!isQuotationPosition(expr, index)) return undefined;
  if (constructed.has(expr)) return operand;
  return quotationRequests(operand, 'construct', rewrite).next().value;
}

export function isQuotationPosition(expr: Expression, index: number): boolean {
  let head = expr.operator;
  if (head === 'Apply' && isFunction(expr)) {
    const module = expr.op1;
    if (index === 0 || !isFunction(module, 'Module') || module.nops !== 1 ||
        !isSymbol(module.op1)) return false;
    head = module.op1.symbol;
    index--;
  } else {
    if (head !== 'Hold' && head !== 'IsSame' && head !== 'Rule' && head !== 'ReplaceAll')
      return false;
    if (!isLibraryOperator(expr)) return false;
  }
  return head === 'Hold' || head === 'IsSame' ||
    (index === 0 && (head === 'Rule' || head === 'ReplaceAll'));
}
