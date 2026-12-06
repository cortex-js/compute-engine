import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
} from '../boxed-expression/type-guards.js';

/** The convention `(a, b)` of Mathematica's `FourierParameters`. */
type FourierParameters = { a: number; b: 1 | -1 };

/** Mathematica's default convention: `1/√n`, `e^(+2πi…)`. */
const DEFAULT_PARAMETERS: FourierParameters = { a: 0, b: 1 };

/**
 * The convention of the options operand (`{parameters -> (a, b)}`), or an
 * `unexpected-argument` error. `a` is a finite real number and `b` is 1 or
 * −1: another `b` is a transform that the kernel does not compute, and is
 * refused rather than answered with another convention. The options are
 * strict: an unknown key is an error, so that a typo cannot silently select
 * the default convention.
 */
export function fourierParameters(
  ce: ComputeEngine,
  operator: string,
  options: Expression | undefined
): FourierParameters | Expression {
  if (options === undefined) return DEFAULT_PARAMETERS;
  const fail = (msg: string) =>
    ce.error('unexpected-argument', `${operator}: ${msg}`);
  if (!isDictionary(options))
    return fail('the options argument must be a dictionary');
  let result = DEFAULT_PARAMETERS;
  for (const [key, value] of options.entries) {
    if (key !== 'parameters') return fail(`unknown option \`${key}\``);
    const parts =
      isFunction(value, 'List') ||
      isFunction(value, 'Tuple') ||
      isFunction(value, 'Pair')
        ? value.ops
        : undefined;
    const [a, b] = parts ?? [];
    if (
      parts?.length !== 2 ||
      !isNumber(a) ||
      !isNumber(b) ||
      a.im !== 0 ||
      !Number.isFinite(a.re) ||
      b.im !== 0 ||
      (b.re !== 1 && b.re !== -1)
    )
      return fail(
        'the `parameters` option must be a pair (a, b) of a real number a and b = 1 or -1'
      );
    result = { a: a.re, b: b.re as 1 | -1 };
  }
  return result;
}

/** The FFT kernel uses the given sign and scales its result by n^exponent. */
export function fourierConvention(
  { a, b }: FourierParameters,
  inverse: boolean
) {
  const sign = (inverse ? -b : b) as 1 | -1;
  return { sign, exponent: inverse ? -(1 + a) / 2 : -(1 - a) / 2 };
}
