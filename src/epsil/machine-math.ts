import { hasBinaryIR } from '../compute-engine/library/machine-alternatives.js';
import { Complex } from 'complex.js';
import { isTuple, list, thread, tuple } from './machine-lists.js';
import type { ComputeEngine, Expression } from '../compute-engine.js';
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
type Scalar = number | Complex;
type VectorOrMatrix = Scalar[] | Scalar[][];
type MatrixProduct = (a: VectorOrMatrix, b: VectorOrMatrix) => unknown;
type MatrixPower = (a: Scalar[][], exponent: number) => unknown;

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
  'Arsinh',
  'Arctan',
  'Sinh',
  'Cosh',
  'Tanh',
  'Exp',
  'Ln',
  'Log2',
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

function number(x: unknown): x is number {
  return typeof x === 'number';
}

function numeric(x: unknown): x is Scalar {
  return number(x) || x instanceof Complex;
}

function matrix(x: unknown[]): x is Scalar[][] {
  const first = x[0];
  return (
    list(first) &&
    x.every(
      (row) => list(row) && row.length === first.length && row.every(numeric)
    )
  );
}

/** A point is one element. A list of points threads over its elements. */
function broadcast(
  head: string,
  scalar: Operation,
  product?: MatrixProduct,
  power?: MatrixPower | 'cell'
) {
  function apply(a: unknown, b?: unknown): unknown {
    if (number(a) && (b === undefined || number(b))) return scalar(a, b);
    // A floating exponent 2.0 and an integer 2 give different matrix
    // operations. The machine number alone cannot distinguish them.
    if (
      head === 'Power' &&
      power !== 'cell' &&
      list(a) &&
      number(b) &&
      Number.isInteger(b) &&
      matrix(a)
    ) {
      if (!power)
        throw new TypeError('Cannot determine the matrix power operation.');
      return power(a, b);
    }
    if (list(a) && list(b)) {
      if (head === 'Multiply' && (matrix(a) || matrix(b))) {
        if (
          !product ||
          !(matrix(a) || a.every(numeric)) ||
          !(matrix(b) || b.every(numeric))
        )
          throw new TypeError('Expected a matrix product.');
        return product(a, b);
      }
    }
    if (list(a) || list(b)) return thread(apply, a, b);
    if (
      (a instanceof Complex || number(a)) &&
      (b instanceof Complex || number(b) || b === undefined)
    ) {
      const z = new Complex(a);
      let value: Complex;
      switch (head) {
        case 'Abs':
          return z.abs();
        case 'Negate':
          value = z.neg();
          break;
        case 'Exp':
          value = z.exp();
          break;
        case 'Add':
          value = z.add(b!);
          break;
        case 'Subtract':
          value = z.sub(b!);
          break;
        case 'Multiply':
          value = z.mul(b!);
          break;
        case 'Divide':
          value = z.div(b!);
          break;
        default:
          throw new TypeError('Unsupported complex operation ' + head);
      }
      return value.im === 0 ? value.re : value;
    }
    if (isTuple(a) && a.every(number)) {
      if (head === 'Abs') return Math.hypot(...a);
      if (
        head === 'Negate' ||
        ((head === 'Multiply' || head === 'Divide') && number(b))
      )
        return tuple(...a.map((x) => scalar(x, b)));
      if (
        (head === 'Add' || head === 'Subtract') &&
        isTuple(b) &&
        b.every(number) &&
        a.length === b.length
      )
        return tuple(...a.map((x, i) => scalar(x, b[i])));
    }
    if (head === 'Multiply' && number(a) && isTuple(b)) return apply(b, a);
    throw new TypeError(`Unsupported operands for ${head}.`);
  }
  return apply;
}

export function scalarArities(head: string): readonly number[] {
  if (head === 'Log') return [1, 2];
  return UNARY.includes(head) ? [1] : [2];
}

export const mathHeads = new Set([...UNARY, ...BINARY]);

// These unary calls accept every real point. Closed formulas can
// also use Ln and Sqrt after the planner proves their domains.
export const symbolicUnary = new Set(['Sin', 'Cos', 'Exp', 'Erf']);
export const symbolicArithmetic = new Set([
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Power',
  'Negate',
]);

// Generated symbolic models may refer only to their declared scalar
// arguments. A formula can have a smaller parameter set than its module.
// Raw numerical blocks instead check lexical locals as they are lowered.
export function closedScalarCode(
  expr: Expression,
  vars: Record<string, string>,
  parameters: readonly string[] = Object.keys(vars)
) {
  if (!expr.isValid || expr.freeVariables.some((v) => !parameters.includes(v)))
    return;
  return scalarCode(expr, vars);
}

/** Both structured slices and broadcast kernels must be closed over
 * their scalar inputs. No callbacks or hidden host dependencies. */
export function scalarCode(expr: Expression, vars: Record<string, string>) {
  const options: SliceOptions = {
    target: 'javascript',
    constantFold: false,
    vars,
  };
  const ir = sliceProgram(expr, options);
  const entry = entryOf(ir);
  const [output] = entry.results;
  if (
    entry.results.length !== 1 ||
    output.shape.length ||
    !['real', 'integer'].includes(output.lane) ||
    ir.hosts?.length
  )
    return undefined;
  const { rows, syntax } = tables(options, ir);
  return printJavaScript(
    ir,
    rows,
    undefined,
    syntax,
    undefined,
    undefined,
    true
  );
}

/** Prepare scalar kernels on a fresh machine engine before user declarations.
 * Matrix kernels are prepared on demand once the rank is known. */
export function machineMath(
  ce: ComputeEngine,
  matrixProduct?: MatrixProduct,
  required?: ReadonlySet<string>,
  matrixPower?: MatrixPower
): Record<string, Operation> {
  const sys = createSysRuntime();
  const result: Record<string, Operation> = Object.create(null);
  const binary = [...BINARY];
  for (const head of required ?? []) {
    if (mathHeads.has(head) || head.includes('/')) continue;
    const binding = ce.lookupDefinition(head);
    if (binding && 'operator' in binding && hasBinaryIR(binding.operator))
      binary.push(head);
  }
  const names = ['epsilLeft', 'epsilRight'];
  ce.pushScope();
  try {
    for (const name of names) ce.declare(name, 'real');
    for (const [arity, heads] of [
      [1, UNARY],
      [2, binary],
    ] as const) {
      const params = names.slice(0, arity);
      const vars = Object.fromEntries(params.map((name) => [name, name]));
      for (const head of heads) {
        if (
          required &&
          !required.has(head) &&
          !required.has(head + '/' + arity)
        )
          continue;
        const printed = scalarCode(ce.box([head, ...params]), vars);
        if (!printed)
          throw new TypeError(`Expected a scalar kernel for ${head}.`);
        const { code, preambleOnce } = printed;
        const scalar = twoStageRunner(
          sys,
          preambleOnce,
          params,
          `return ${code};`
        );
        const apply = broadcast(head, scalar, matrixProduct);
        if (head === 'Power') {
          result.IntegerPower = broadcast(head, scalar, undefined, matrixPower);
          result.CellPower = broadcast(head, scalar, undefined, 'cell');
        }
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
