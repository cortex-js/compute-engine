import type { ComputeEngine } from '../compute-engine.js';
import {
  sliceProgram,
  tables,
  type SliceOptions,
} from '../compute-engine/compilation/ir/index.js';
import { entryOf } from '../compute-engine/compilation/ir/ir.js';
import { printJavaScript } from '../compute-engine/compilation/ir/print-js.js';
import {
  createSysRuntime,
  twoStageRunner,
} from '../compute-engine/compilation/javascript-runtime.js';

type Operation = (...args: unknown[]) => unknown;
type VectorOrMatrix = number[] | number[][];
type MatrixProduct = (a: VectorOrMatrix, b: VectorOrMatrix) => unknown;
type Point = number[] & { _tuple: true };

const UNARY = [
  'Negate',
  'Sqrt',
  'Abs',
  'Sign',
  'Floor',
  'Ceil',
  'Round',
  'Truncate',
  'Sin',
  'Cos',
  'Tan',
  'Arccos',
  'Arcsin',
  'Arctan',
  'Sinh',
  'Cosh',
  'Tanh',
  'Exp',
  'Ln',
  'Log',
  'GammaLn',
  'Erfc',
  'Factorial',
  'Erf',
  'Gamma',
];
const BINARY = [
  'Add',
  'Multiply',
  'Subtract',
  'Divide',
  'Power',
  'Log',
  'Mod',
  'Binomial',
  'Arctan2',
];

function point(x: unknown): x is Point {
  return Array.isArray(x) && '_tuple' in x && x._tuple === true;
}

function list(x: unknown): x is unknown[] {
  return Array.isArray(x) && !point(x);
}

function number(x: unknown): x is number {
  return typeof x === 'number';
}

function matrix(x: unknown[]): x is number[][] {
  return list(x[0]) && x.every((row) => list(row) && row.every(number));
}

/** A point is one element. A list of points threads over its elements. */
function broadcast(head: string, scalar: Operation, product?: MatrixProduct) {
  function apply(a: unknown, b?: unknown): unknown {
    if (number(a) && (b === undefined || number(b))) return scalar(a, b);
    // A floating exponent 2.0 and an integer 2 give different matrix
    // operations. The machine number alone cannot distinguish them.
    if (head === 'Power' && list(a) && Number.isInteger(b) && matrix(a))
      throw new TypeError('Cannot determine the matrix power operation.');
    if (list(a) && list(b)) {
      if (head === 'Multiply' && (matrix(a) || matrix(b))) {
        if (
          !product ||
          !(matrix(a) || a.every(number)) ||
          !(matrix(b) || b.every(number))
        )
          throw new TypeError('Expected a matrix product.');
        return product(a, b);
      }
      if (a.length !== b.length)
        throw new RangeError('Incompatible dimensions.');
      return a.map((x, i) => apply(x, b[i]));
    }
    if (list(a)) return a.map((x) => apply(x, b));
    if (list(b)) return b.map((x) => apply(a, x));
    if (point(a) && a.every(number)) {
      if (head === 'Abs') return Math.hypot(...a);
      if (
        head === 'Negate' ||
        ((head === 'Multiply' || head === 'Divide') && number(b))
      )
        return tuple(a.map((x) => scalar(x, b)));
      if (
        (head === 'Add' || head === 'Subtract') &&
        point(b) &&
        b.every(number) &&
        a.length === b.length
      )
        return tuple(a.map((x, i) => scalar(x, b[i])));
    }
    if (head === 'Multiply' && number(a) && point(b)) return apply(b, a);
    throw new TypeError(`Unsupported operands for ${head}.`);
  }
  return apply;
}

function tuple(values: unknown[]) {
  return Object.defineProperty(values, '_tuple', { value: true });
}

/** Prepare scalar kernels on a fresh machine engine before user declarations.
 * Only the generated functions and numerical runtime survive preparation. */
export function machineMath(
  ce: ComputeEngine,
  matrixProduct?: MatrixProduct
): Record<string, Operation> {
  const sys = createSysRuntime();
  const result: Record<string, Operation> = Object.create(null);
  const names = ['epsilLeft', 'epsilRight'];
  ce.pushScope();
  try {
    for (const name of names) ce.declare(name, 'real');
    for (const [arity, heads] of [
      [1, UNARY],
      [2, BINARY],
    ] as const) {
      const params = names.slice(0, arity);
      const options: SliceOptions = {
        target: 'javascript',
        constantFold: false,
        vars: Object.fromEntries(params.map((name) => [name, name])),
      };
      for (const head of heads) {
        const ir = sliceProgram(ce.box([head, ...params]), options);
        const entry = entryOf(ir);
        const [output] = entry.results;
        if (
          entry.results.length !== 1 ||
          output.shape.length ||
          !['real', 'integer'].includes(output.lane) ||
          ir.hosts?.length
        )
          throw new TypeError(`Expected a scalar kernel for ${head}.`);
        const { rows, syntax } = tables(options, ir);
        const { code, preambleOnce } = printJavaScript(
          ir,
          rows,
          undefined,
          syntax,
          undefined,
          undefined,
          true
        );
        const scalar = twoStageRunner(
          sys,
          preambleOnce,
          params,
          `return ${code};`
        );
        const apply = broadcast(head, scalar, matrixProduct);
        const unary = result[head];
        result[head] = (...args) => {
          if (args.length === arity) return apply(args[0], args[1]);
          if (unary && args.length === 1) return unary(args[0]);
          if ((head === 'Add' || head === 'Multiply') && args.length > 2)
            return args.reduce(apply);
          throw new TypeError(`Unexpected number of arguments to ${head}.`);
        };
      }
    }
    return result;
  } finally {
    ce.popScope();
  }
}
