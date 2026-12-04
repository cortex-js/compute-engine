import { BoxedType } from '../../common/type/boxed-type.js';
import { staticCollectionDims } from '../../common/type/utils.js';
import type {
  Expression,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  OperatorDefinition,
  SymbolDefinitions,
  TypeHandlerContext,
} from '../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
} from '../boxed-expression/type-guards.js';
import { isFiniteIndexedCollection } from '../collection-utils.js';
import { MachineNumericValue } from '../numeric-value/machine-numeric-value.js';
import { dft, dft2, type ComplexVector } from '../numerics/fourier.js';

// The discrete Fourier transform of a list, and of a matrix (the 2D
// transform), with Mathematica's names and conventions (`Fourier`,
// `InverseFourier`, the option `FourierParameters`).
//
// The kernel computes in machine precision (`numerics/fourier.ts`), so the
// operators follow the exactness contract of a numeric function
// (`docs/ERROR-MODEL.md`, §2): a list of exact numbers stays unevaluated
// under `evaluate()` and is transformed under `N()`; a list with a float
// element is transformed under `evaluate()` too. The result is a list of
// machine floats at every working precision, as the numeric matrix kernels
// (`Eigenvalues` of a 4×4 matrix) give.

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
function fourierParameters(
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
    if (key !== 'parameters') return fail(`unknown option "${key}"`);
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
        'the "parameters" option must be a pair (a, b) of a real number a and b = 1 or -1'
      );
    result = { a: a.re, b: b.re as 1 | -1 };
  }
  return result;
}

/**
 * The cells of `data` (a list of numbers, or a list of rows of numbers of
 * one length) with its dimensions, or `undefined` when a cell is not a
 * number literal (a symbol, an exact constant under `evaluate()`), or the
 * data is not a list literal: the call then stays unevaluated. A ragged
 * matrix is an error (the signature refuses a ragged literal when it is
 * boxed; this catches a value that only evaluation produced).
 */
function fourierCells(
  ce: ComputeEngine,
  data: Expression,
  numericApproximation: boolean | undefined
):
  | { cells: Expression[]; dims: [number] | [number, number] }
  | Expression
  | undefined {
  // Another finite list (`Range(1, 8)`, a `Map`) is read as the list of its
  // elements, which are approximated under `N()`.
  if (!isFunction(data, 'List')) {
    if (!isFiniteIndexedCollection(data)) return undefined;
    const items = [...data.each()].map((x) =>
      numericApproximation && !isNumber(x) ? x.N() : x
    );
    return items.every((x) => isNumber(x))
      ? { cells: items, dims: [items.length] }
      : undefined;
  }
  const items = data.ops;
  if (items.length > 0 && items.every((x) => isFunction(x, 'List'))) {
    const columns = items[0].nops;
    if (items.some((row) => row.nops !== columns))
      return ce.error('incompatible-dimensions', 'a ragged matrix');
    const cells = items.flatMap((row) => [...row.ops!]);
    return cells.every((x) => isNumber(x))
      ? { cells, dims: [items.length, columns] }
      : undefined;
  }
  return items.every((x) => isNumber(x))
    ? { cells: [...items], dims: [items.length] }
    : undefined;
}

/**
 * The evaluation of `Fourier` (`inverse` false) or `InverseFourier`. With
 * the convention `(a, b)`, a transform of length n is
 *
 *     Fourier:        n^(−(1−a)/2) · Σ_r u_r · e^(+2πi·b·r·s/n)
 *     InverseFourier: n^(−(1+a)/2) · Σ_s v_s · e^(−2πi·b·r·s/n)
 *
 * (indices from 0), and a matrix is transformed along its rows and then
 * along its columns.
 */
function evaluateFourier(
  inverse: boolean,
  ops: ReadonlyArray<Expression>,
  ce: ComputeEngine,
  numericApproximation: boolean | undefined
): Expression | undefined {
  const operator = inverse ? 'InverseFourier' : 'Fourier';
  const params = fourierParameters(ce, operator, ops[1]);
  if (!('a' in params)) return params;
  const read = fourierCells(ce, ops[0], numericApproximation);
  if (read === undefined || !('cells' in read)) return read;
  const { cells, dims } = read;
  if (cells.length === 0)
    return ce.error('unexpected-argument', `${operator}: an empty list`);
  // The exactness contract: exact data stays unevaluated under `evaluate()`.
  if (!numericApproximation && cells.every((x) => isNumber(x) && x.isExact))
    return undefined;

  const x: ComplexVector = {
    re: Float64Array.from(cells, (c) => c.re),
    im: Float64Array.from(cells, (c) => c.im),
  };
  const { a, b } = params;
  const sign = (inverse ? -b : b) as 1 | -1;
  const exponent = inverse ? -(1 + a) / 2 : -(1 - a) / 2;
  const scale = (n: number) => (exponent === 0 ? 1 : n ** exponent);
  const y =
    dims.length === 1
      ? dft(x, sign, scale(dims[0]))
      : dft2(x, dims[0], dims[1], sign, scale(dims[0] * dims[1]));

  // A float, also when its value is an integer; `+ 0` turns a −0 into 0.
  const cell = (k: number) =>
    ce.number(new MachineNumericValue({ re: y.re[k] + 0, im: y.im[k] + 0 }));
  if (dims.length === 1)
    return ce.function(
      'List',
      Array.from({ length: dims[0] }, (_, k) => cell(k))
    );
  const [rows, columns] = dims;
  return ce.function(
    'List',
    Array.from({ length: rows }, (_, i) =>
      ce.function(
        'List',
        Array.from({ length: columns }, (_, j) => cell(i * columns + j))
      )
    )
  );
}

/**
 * The result type: a list of the shape of the data, of `number` cells (a
 * cell is complex in general, and an infinite or `NaN` input, or an
 * overflow, gives a non-finite cell). Declines (the signature's `list`) when
 * the type of the data gives no rank of 1 or 2.
 */
function fourierType(
  [data]: ReadonlyArray<OperandDescriptor>,
  context: TypeHandlerContext
): BoxedType | undefined {
  if (data === undefined) return undefined;
  const dims = staticCollectionDims(data.type);
  if (dims === null || (dims.length !== 1 && dims.length !== 2))
    return undefined;
  return BoxedType.forResult(
    { kind: 'list', elements: 'number', dimensions: dims },
    context.engine._typeResolver
  );
}

const PARAMETERS_DOC = {
  description:
    'Optional: a dictionary `{parameters -> (a, b)}`, the convention of Mathematica\'s `FourierParameters`. The default `(0, 1)` scales by `1/√n` with the kernel `e^(+2πi…)`; `(1, -1)` is the signal-processing convention of NumPy (no scale on the forward transform, `e^(−2πi…)`); `(-1, 1)` is the data-analysis convention. `a` is a real number and `b` is 1 or -1.',
  sample: '{parameters -> (1, -1)}',
};

function fourierDefinition(inverse: boolean): Partial<OperatorDefinition> {
  return {
    description: inverse
      ? 'The inverse discrete Fourier transform of a list of numbers, or the 2D inverse transform of a matrix. With the default convention, `v_r = (1/√n) Σ_s u_s e^(−2πi (r−1)(s−1)/n)`, and `InverseFourier(Fourier(v))` is `v`. Computed in machine precision by an FFT; a list of exact numbers stays unevaluated unless approximated with `N`.'
      : 'The discrete Fourier transform of a list of numbers, or the 2D transform (of the rows, then of the columns) of a matrix. With the default convention, `v_s = (1/√n) Σ_r u_r e^(2πi (r−1)(s−1)/n)`, as in Mathematica. Computed in machine precision by an FFT, in O(n log n) for every length; a list of exact numbers stays unevaluated unless approximated with `N`.',
    examples: inverse
      ? ['InverseFourier([5.0, -1 - i, -1, -1 + i])']
      : ['Fourier([1.0, 2, 3, 4])', 'Fourier([1.0, 2, 3, 4], {parameters -> (1, -1)})'],
    complexity: 8500,
    signature: '(data: vector | matrix, options: dictionary?) -> list',
    parameters: [
      {
        description:
          'The data: a list of real or complex numbers, or a matrix of them (a list of rows of one length).',
        sample: inverse ? '[5.0, -1 - i, -1, -1 + i]' : '[1.0, 2, 3, 4]',
      },
      PARAMETERS_DOC,
    ],
    type: fourierType,
    evaluate: (ops, { engine, numericApproximation }) =>
      evaluateFourier(inverse, ops, engine, numericApproximation),
  };
}

export const FOURIER_LIBRARY: SymbolDefinitions = {
  Fourier: fourierDefinition(false),
  InverseFourier: fourierDefinition(true),
};
