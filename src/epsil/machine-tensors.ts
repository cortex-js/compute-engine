import {
  realSpectrum,
  reduceResidues,
  modularNullSpaceBasis,
} from '../compute-engine/library/linear-algebra.js';
import { isPrimeBigint } from '../compute-engine/numerics/primes.js';
import { SYS_HELPERS } from '../compute-engine/compilation/javascript-runtime.js';
import { compile, type ComputeEngine } from '../compute-engine.js';

export const tensors = new Set([
  'MatrixMultiply',
  'Transpose',
  'Dot',
  'Cross',
  'Norm',
  'PopulationVariance',
  'ArgMax',
  'LinearSolve',
]);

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
  ce: ComputeEngine,
  required: ReadonlySet<string>
) {
  const vector = 'vector<real>';
  const matrix = 'matrix<real>';
  function kernel(op: string, left: string, right?: string) {
    ce.pushScope();
    try {
      ce.declare('xx', left);
      if (right) ce.declare('yy', right);
      const expr = ce.box(right ? [op, 'xx', 'yy'] : [op, 'xx']);
      const { run } = compile(expr, { fallback: false, constantFold: false });
      return (xx: number[] | number[][], yy?: number[] | number[][]) =>
        run(yy === undefined ? { xx } : { xx, yy });
    } finally {
      ce.popScope();
    }
  }
  const services: Record<
    string,
    (...args: (number[] | number[][])[]) => unknown
  > = {};
  if (required.has('MatrixMultiply') || required.has('Dot')) {
    const products = [
      kernel('Dot', vector, vector),
      kernel('MatrixMultiply', vector, matrix),
      kernel('MatrixMultiply', matrix, vector),
      kernel('MatrixMultiply', matrix, matrix),
    ];
    services.MatrixMultiply = services.Dot = (a, b, ...rest) => {
      if (rest.length) throw new TypeError('Expected two factors.');
      return products[2 * (rank(a) - 1) + rank(b) - 1](a, b);
    };
  }
  for (const op of [
    'Transpose',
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
        : op === 'Transpose' || op === 'LinearSolve'
          ? matrix
          : vector;
    const right =
      op === 'Cross' ? left : op === 'LinearSolve' ? vector : undefined;
    const run = kernel(op, left, right);
    services[op] = (x, y, ...rest) => {
      if (
        rank(x) !== (left === matrix ? 2 : 1) ||
        (right ? rank(y) !== 1 : y !== undefined) ||
        rest.length ||
        (op === 'Cross' && (x.length !== 3 || y.length !== 3))
      )
        throw new TypeError('Unsupported operands for ' + op + '.');
      return run(x, y);
    };
  }
  return services;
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

export const rowOperations = {
  IdentityMatrix(n: number) {
    if (!Number.isSafeInteger(n) || n < 1)
      throw new RangeError('Invalid order.');
    return Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => Number(i === j))
    );
  },
  Eigenvalues(matrix: number[][]) {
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
