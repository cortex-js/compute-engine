import { ErrorSignal, Signal } from '../common/signals.js';
import type { MathJsonExpression } from '../math-json/types.js';
import { operands, stringValue } from '../math-json/utils.js';

export class EpsilError {
  signal: ErrorSignal;
  constructor(errorSignal: Signal) {
    this.signal = { severity: 'error', ...errorSignal } as ErrorSignal;
  }
  toString(): string {
    let result = '';
    if (this.signal.head) result += this.signal.head + ': ';

    if (typeof this.signal.message === 'string') {
      result += this.signal.message;
    } else {
      result += ' ';
      for (const arg of this.signal.message) result += arg.toString() + ' ';
    }

    return result;
  }
}

/** The signature string that the parser gives as the only parameter operand
 * of a function literal written with an empty parameter list whose body
 * mentions a free placeholder (`functionLiteralNode()`, `parser.ts`). For
 * the engine it states that the literal has no parameter
 * (`desugarSignatureString()`). */
export const NO_PARAMETER_SIGNATURE = '() -> unknown';

/** The parameter operands of the `Function` node `fn`: its operands after
 * the body, except the signature string `NO_PARAMETER_SIGNATURE`, which is
 * not a parameter. */
export function literalParameters(
  fn: MathJsonExpression | null
): MathJsonExpression[] {
  const params = operands(fn).slice(1);
  return params.length === 1 &&
    stringValue(params[0]) === NO_PARAMETER_SIGNATURE
    ? []
    : params;
}
