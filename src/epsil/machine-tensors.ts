import { Complex } from 'complex.js';
import { tuple } from './machine-lists.js';
import {
  realSpectrum,
  reduceResidues,
  modularNullSpaceBasis,
} from '../compute-engine/library/linear-algebra.js';
import { isPrimeBigint } from '../compute-engine/numerics/primes.js';
import { JS } from '../compute-engine/compilation/ir/print-js.js';
import {
  SYS_HELPERS,
  createSysRuntime,
  twoStageRunner,
} from '../compute-engine/compilation/javascript-runtime.js';
import { compile, type ComputeEngine } from '../compute-engine.js';

export const tensors = new Set([
  'MatrixMultiply',
  'MatrixPower',
  'Transpose',
  'ConjugateTranspose',
  'Trace',
  'Dot',
  'Cross',
  'Norm',
  'PopulationVariance',
  'ArgMax',
  'LinearSolve',
]);

type RealTensor = number[] | number[][];
type Scalar = number | Complex;
type Tensor = Scalar[] | Scalar[][];
function hasComplex(x: unknown): boolean {
  return x instanceof Complex || (Array.isArray(x) && x.some(hasComplex));
}
function plane(x: Tensor, imaginary: boolean): RealTensor {
  function part(v: unknown): number {
    if (v instanceof Complex) return imaginary ? v.im : v.re;
    if (typeof v !== 'number') throw new TypeError('Expected a number.');
    return imaginary ? 0 : v;
  }
  return x.map((row) =>
    Array.isArray(row) ? row.map(part) : part(row)
  ) as RealTensor;
}
function complex(re: number, im: number) {
  return im === 0 ? re : new Complex(re, im);
}
function combine(
  a: unknown,
  b: unknown,
  f: (x: number, y: number) => unknown
): unknown {
  if (Array.isArray(a) && Array.isArray(b))
    return a.map((x, i) => combine(x, b[i], f));
  if (typeof a === 'number' && typeof b === 'number') return f(a, b);
  throw new TypeError('Incompatible tensor components.');
}

function rank(value: unknown): number {
  if (!Array.isArray(value) || !value.length)
    throw new TypeError('Expected a nonempty vector or matrix.');
  if (value.every((x) => typeof x === 'number')) return 1;
  const n = value[0]?.length;
  if (
    !n ||
    !value.every(
      (row) =>
        Array.isArray(row) &&
        row.length === n &&
        row.every((x) => typeof x === 'number')
    )
  )
    throw new TypeError('Expected a rectangular real matrix.');
  return 2;
}

/** The shared IR checks inner dimensions. Dynamic ranks require separate
 * entries because the result may be a scalar, vector or matrix. */
export function machineTensors(
  engine: () => ComputeEngine,
  required: ReadonlySet<string>
) {
  const vector = 'vector<real>';
  const matrix = 'matrix<real>';
  function kernel(op: string, left: string, right?: string) {
    const ce = engine();
    ce.pushScope();
    try {
      ce.declare('xx', left);
      if (right) ce.declare('yy', right);
      const expr = ce.box(right ? [op, 'xx', 'yy'] : [op, 'xx']);
      const { run } = compile(expr, { fallback: false, constantFold: false });
      return (xx: RealTensor, yy?: RealTensor | number) =>
        run(yy === undefined ? { xx } : { xx, yy });
    } finally {
      ce.popScope();
    }
  }
  const services: Record<string, (...args: Tensor[]) => unknown> = {};
  if (required.has('Sort.numeric')) {
    // Integer and real vectors use the same self-contained JS helper.
    // Link it once without building a scratch engine for a fixed call.
    services['Sort.numeric'] = twoStageRunner(
      createSysRuntime(),
      JS.helpers._sort,
      ['xs'],
      'return _sort(xs);'
    );
  }
  if (required.has('MatrixMultiply') || required.has('Dot')) {
    const products = [
      kernel('Dot', vector, vector),
      kernel('MatrixMultiply', vector, matrix),
      kernel('MatrixMultiply', matrix, vector),
      kernel('MatrixMultiply', matrix, matrix),
    ];
    const multiply = (a: RealTensor, b: RealTensor) =>
      products[2 * (rank(a) - 1) + rank(b) - 1](a, b);
    services.MatrixMultiply = services.Dot = (a, b, ...rest) => {
      if (rest.length) throw new TypeError('Expected two factors.');
      if (!hasComplex(a) && !hasComplex(b))
        return multiply(a as RealTensor, b as RealTensor);
      const ar = plane(a, false),
        ai = plane(a, true);
      const br = plane(b, false),
        bi = plane(b, true);
      return combine(
        combine(multiply(ar, br), multiply(ai, bi), (x, y) => x - y),
        combine(multiply(ar, bi), multiply(ai, br), (x, y) => x + y),
        complex
      );
    };
  }
  let transpose: ReturnType<typeof kernel> | undefined;
  for (const op of [
    'Transpose',
    'ConjugateTranspose',
    'Trace',
    'Norm',
    'PopulationVariance',
    'ArgMax',
    'Cross',
    'LinearSolve',
  ]) {
    if (!required.has(op)) continue;
    const left =
      op === 'Cross'
        ? 'vector<real^3>'
        : ['Transpose', 'ConjugateTranspose', 'Trace', 'LinearSolve'].includes(
              op
            )
          ? matrix
          : vector;
    const right =
      op === 'Cross' ? left : op === 'LinearSolve' ? vector : undefined;
    const run =
      op === 'ConjugateTranspose' || op === 'Transpose'
        ? (transpose ??= kernel('Transpose', matrix))
        : kernel(op, left, right);
    services[op] = (x, y, ...rest) => {
      if (!right && left === matrix && hasComplex(x)) {
        const re = plane(x, false),
          im = plane(x, true);
        if (rank(re) !== 2) throw new TypeError('Expected a matrix.');
        return combine(run(re), run(im), (a, b) =>
          complex(a, op === 'ConjugateTranspose' ? -b : b)
        );
      }
      if (
        rank(x) !== (left === matrix ? 2 : 1) ||
        (right ? rank(y) !== 1 : y !== undefined) ||
        rest.length ||
        (op === 'Cross' && (x.length !== 3 || y.length !== 3))
      )
        throw new TypeError('Unsupported operands for ' + op + '.');
      return run(x as RealTensor, y as RealTensor);
    };
  }
  if (!required.has('MatrixPower')) return services;
  const power = kernel('MatrixPower', matrix, 'integer');
  return Object.assign(services, {
    MatrixPower(a: Tensor, exponent: number) {
      if (!Number.isInteger(exponent))
        throw new TypeError('Expected an integer matrix exponent.');
      if (!hasComplex(a)) return power(square(a as number[][]), exponent);
      // Represent A+iB by its action on stacked real and imaginary parts.
      // The first block column of the result recovers both components.
      const re = square(plane(a, false) as number[][]);
      const im = plane(a, true) as number[][];
      const block = [
        ...re.map((row, i) => row.concat(im[i].map((x) => -x))),
        ...im.map((row, i) => row.concat(re[i])),
      ];
      const rows = power(block, exponent) as number[][];
      const n = re.length;
      return re.map((row, i) =>
        row.map((_, j) => complex(rows[i][j], rows[i + n][j]))
      );
    },
  });
}

function rows(matrix: number[][], options: { modulus: number }) {
  const p = options?.modulus;
  if (
    rank(matrix) !== 2 ||
    !Number.isSafeInteger(p) ||
    p < 2 ||
    Object.keys(options).length !== 1 ||
    !isPrimeBigint(BigInt(p)) ||
    matrix.some((row) => !row.every(Number.isSafeInteger))
  )
    throw new TypeError('Expected an integer matrix and a prime modulus.');
  const modulus = BigInt(p);
  const reduced = reduceResidues(
    matrix.map((row) =>
      row.map((x) => ((BigInt(x) % modulus) + modulus) % modulus)
    ),
    modulus
  );
  if (!reduced) throw new RangeError('Cannot reduce this matrix.');
  return { ...reduced, modulus };
}

function square(m: number[][]) {
  if (rank(m) !== 2 || m.length !== m[0].length)
    throw new TypeError('Expected a square matrix.');
  return m;
}
function determinant(m: number[][]) {
  return SYS_HELPERS.matrixDeterminant(square(m).flat(), m.length);
}
export const rowOperations = {
  Shape(m: Tensor) {
    return rank(plane(m, false)) === 1
      ? tuple(m.length)
      : tuple(m.length, (m as number[][])[0].length);
  },
  Inverse: (m: number[][]) => SYS_HELPERS.matrixInverse(square(m)),
  Det: determinant,
  Determinant: determinant,
  IdentityMatrix(n: number) {
    if (!Number.isSafeInteger(n) || n < 1)
      throw new RangeError('Invalid order.');
    return Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => Number(i === j))
    );
  },
  Eigenvalues(matrix: number[][]) {
    // A Hermitian pair is unitarily similar to the real symmetric
    // matrix obtained by removing the phase of its off-diagonal entry.
    if (hasComplex(matrix)) {
      const r = square(plane(matrix, false) as number[][]);
      const i = plane(matrix, true) as number[][];
      if (
        r.length !== 2 ||
        i[0][0] !== 0 ||
        i[1][1] !== 0 ||
        r[0][1] !== r[1][0] ||
        i[0][1] !== -i[1][0]
      )
        throw new TypeError('Expected a two by two Hermitian matrix.');
      const b = Math.hypot(r[0][1], i[0][1]);
      matrix = [
        [r[0][0], b],
        [b, r[1][1]],
      ];
    }
    if (
      rank(matrix) !== 2 ||
      matrix.length !== matrix[0].length ||
      matrix.some((row) => !row.every(Number.isFinite))
    )
      throw new TypeError('Expected a finite square matrix.');
    const values = realSpectrum(matrix.map((row) => row.slice()));
    if (!values || values.some(Array.isArray))
      throw new RangeError('Expected real eigenvalues.');
    return values;
  },
  MatrixRank: (matrix: number[][], options?: { modulus: number }) =>
    options === undefined
      ? SYS_HELPERS.matrixRank(matrix)
      : rows(matrix, options).pivotCols.length,
  RowReduce: (matrix: number[][], options: { modulus: number }) =>
    rows(matrix, options).matrix.map((row) => row.map(Number)),
  Kernel(matrix: number[][], options: { modulus: number }) {
    const { matrix: reduced, pivotCols, modulus } = rows(matrix, options);
    return modularNullSpaceBasis(reduced, pivotCols, modulus).map((row) =>
      row.map(Number)
    );
  },
};
