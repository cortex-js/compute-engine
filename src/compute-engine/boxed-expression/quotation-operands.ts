import type { Expression } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { quotationOperator } from './operand-evaluation.js';
import {
  isConstructedQuotation,
  quotationArgument,
  quotationRequests,
} from './quotation.js';
import { isFunction, isSymbol } from './type-guards.js';

/** The computations demanded by constructing or releasing a quote, or undefined
 * for an ordinary call. A splice reads its argument. Visiting the whole
 * ReleaseHold would charge construction for executing the spliced code. */
export function activeQuotationOperands(
  expr: Expression
): Iterable<Expression> | undefined {
  let head = expr.operator;
  if (
    head !== 'Hold' &&
    head !== 'ReleaseHold' &&
    head !== 'IsSame' &&
    head !== 'CanonicalForm' &&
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
  if (head !== 'CanonicalForm') return undefined;
  const input = expr.ops[start];
  if (!input) return undefined;
  if (quotationOperator(input) === 'Hold')
    return activeQuotationOperands(input);
  if (isFunction(input) && quotationOperator(input) === 'Evaluate')
    return [quotationArgument(input)];
  return undefined;
}

function* activeReads(
  operands: readonly Expression[],
  start: number
): Iterable<Expression> {
  for (let i = start; i < operands.length; i++) {
    for (const request of quotationRequests(operands[i], true))
      yield quotationArgument(request);
  }
}
