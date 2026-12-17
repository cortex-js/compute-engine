import type { Expression } from '../global-types.js';
import type { EvaluateHandlerOptions } from '../types-definitions.js';
import { EventLoopPacer } from '../../common/cooperative-steps.js';
import { CancellationError } from '../../common/interruptible.js';
import { isFunction } from './type-guards.js';
import { awaitedOperandOptions } from './utils.js';
import { quotationArgument, quotationRequests } from './quotation.js';

type Prepared = { value: Expression } | { error: Expression };

export function prepareQuotation(
  body: Expression,
  options: EvaluateHandlerOptions,
  mode: 'construct' | 'store' = 'construct'
): Prepared {
  const walk = quotationRequests(body, mode);
  let step = walk.next();
  while (!step.done) {
    const value = quotationArgument(step.value).canonical.evaluate(options);
    if (isFunction(value, 'Error')) return { error: value };
    step = walk.next(value);
  }
  return { value: step.value };
}

export async function prepareQuotationAsync(
  body: Expression,
  options: EvaluateHandlerOptions,
  mode: 'construct' | 'store' = 'construct'
): Promise<Prepared> {
  const context = <T>(f: () => T) =>
    options.engine.withEvaluationContext(options, f);
  const walk = quotationRequests(body, mode);
  let step = context(() => walk.next());
  const pacer = new EventLoopPacer();
  while (!step.done) {
    const request = step.value;
    const expr = context(() => quotationArgument(request).canonical);
    const value = await expr.evaluateAsync(awaitedOperandOptions(options));
    if (isFunction(value, 'Error')) return { error: value };
    if (pacer.due) await pacer.pace();
    if (options.signal?.aborted)
      throw new CancellationError({ cause: options.signal.reason });
    step = context(() => walk.next(value));
  }
  return { value: step.value };
}
