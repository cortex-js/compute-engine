import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { quotationOperator } from './operand-evaluation.js';
import {
  isConstructedQuotation,
  isConstructedRule,
  quotationArgument,
  quotationRequests,
} from './quotation.js';
import { isFunction, isSymbol } from './type-guards.js';

interface QuotationReads extends Iterable<Expression> {
  /** A replacement can call these predicates in addition to producing them. */
  readonly predicates?: readonly Expression[];
  /** A computed rule can supply code that the analysis cannot inspect. */
  readonly unknownRules?: boolean;
}

type ReplacementReference = (pattern: Expression, rhs: Expression) => void;

/** The computations demanded by constructing or releasing a quote, or undefined
 * for an ordinary call. A splice reads its argument. Visiting the whole
 * ReleaseHold would charge construction for executing the spliced code. */
export function activeQuotationOperands(
  expr: Expression,
  reference?: ReplacementReference
): QuotationReads | undefined {
  let head = expr.operator;
  if (
    head !== 'Hold' &&
    head !== 'ReleaseHold' &&
    head !== 'IsSame' &&
    head !== 'CanonicalForm' &&
    head !== 'Rule' &&
    head !== 'ReplaceAll' &&
    head !== 'Apply'
  )
    return undefined;
  if (!isFunction(expr)) return undefined;
  let start = 0;
  if (head === 'Apply') {
    const module = expr.op1;
    if (
      !isFunction(module, 'Module') ||
      module.nops !== 1 ||
      !isSymbol(module.op1)
    )
      return undefined;
    head = module.op1.symbol;
    start = 1;
  } else if (!isLibraryOperator(expr)) return undefined;

  if (head === 'Hold')
    return isConstructedQuotation(expr) ? [] : activeReads(expr.ops, start);
  if (head === 'ReleaseHold') {
    // The quotation is constructed in the enclosing scope before its
    // body runs. Even an escape under a Function reads the outer scope.
    const quote = quotationArgument(expr);
    if (!isFunction(quote) || quotationOperator(quote) !== 'Hold')
      return undefined;
    return [quote, quotationArgument(quote)];
  }
  if (head === 'IsSame') return activeReads(expr.ops, start);
  if (head === 'Rule') {
    // The deferred replacement and guard still close over names in the
    // enclosing scope, even though constructing a rule runs neither.
    return ruleReads(expr, start, false, reference);
  }
  if (head === 'ReplaceAll') return replacementReads(expr.ops, start, reference);
  if (head !== 'CanonicalForm') return undefined;
  const input = expr.ops[start];
  if (!input) return undefined;
  if (quotationOperator(input) === 'Hold')
    return activeQuotationOperands(input, reference);
  if (isFunction(input) && quotationOperator(input) === 'Evaluate')
    return [quotationArgument(input)];
  return undefined;
}

function* ruleReads(
  rule: Expression,
  start: number,
  applying: boolean,
  reference?: ReplacementReference
): Iterable<Expression> {
  if (!isFunction(rule)) return;
  const pattern = rule.ops[start];
  if (pattern && !isConstructedRule(rule)) yield* activeReads([pattern], 0);
  if (!applying && !reference) return;
  const rhs = rule.ops[start + 1];
  if (rhs && pattern && reference) reference(pattern, rhs);
  else if (rhs) yield rhs;
  const predicate = rule.ops[start + 2];
  if (predicate) yield predicate;
}

/** A replacement first constructs its target and patterns, then evaluates
 * the result. Without matching or executing rules, any part of the original
 * target can survive, and any replacement or predicate can run. */
function replacementReads(
  ops: readonly Expression[],
  start: number,
  reference?: ReplacementReference
): QuotationReads {
  const target = ops[start];
  if (!target) return [];
  const reads = [...activeReads([target], 0), target];
  const predicates: Expression[] = [];
  let unknownRules = false;
  const seen = new Set<Expression>();
  const provider = (op: Expression): void => {
    if (seen.has(op)) return;
    seen.add(op);
    if (isFunction(op)) {
      if (
        (op.operator === 'List' || op.operator === 'Sequence' ||
          op.operator === 'Set') && isLibraryOperator(op)
      ) {
        for (const member of op.ops) provider(member);
        return;
      }
      const qualified = isFunction(op, 'Apply') && isFunction(op.op1, 'Module') &&
        op.op1.nops === 1 && isSymbol(op.op1.op1, 'Rule');
      if (qualified || isLibraryOperator(op, 'Rule') || isLibraryOperator(op, 'To')) {
        const offset = qualified ? 1 : 0;
        for (const arg of ruleReads(op, offset, true, reference)) reads.push(arg);
        const predicate = op.ops[offset + 2];
        if (predicate) predicates.push(predicate);
        return;
      }
    }
    reads.push(op);
    unknownRules = true;
  };
  for (let i = start + 1; i < ops.length; i++) provider(ops[i]);
  return Object.assign(reads, { predicates, unknownRules });
}

function* activeReads(
  operands: readonly Expression[],
  start: number
): Iterable<Expression> {
  for (let i = start; i < operands.length; i++) {
    for (const request of quotationRequests(operands[i], 'scan'))
      yield quotationArgument(request);
  }
}
