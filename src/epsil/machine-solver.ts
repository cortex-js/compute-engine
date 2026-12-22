import type { ComputeEngine, Expression } from '../compute-engine.js';
import {
  createSysRuntime,
  twoStageRunner,
} from '../compute-engine/compilation/javascript-runtime.js';
import { solveCompiledModel } from '../compute-engine/nonlinear-fit.js';
import { differentiate } from '../compute-engine/symbolic/derivative.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operator,
  operands,
  symbol,
} from '../math-json/utils.js';
import { finiteLiteral, type KernelFacts } from './machine-kernels.js';
import { closedScalarCode } from './machine-math.js';
import { UnsupportedProgram } from './machine-patterns.js';

const unary = new Set(['Negate', 'Exp', 'Log', 'Sqrt', 'Sin', 'Cos']);
const binary = new Set(['Subtract', 'Divide', 'Power']);

// Resolve only selected calls. Data and captures are evaluated in the
// enclosing scope, outside the model that the solver samples repeatedly.
export function prepareSolverCall(
  ce: ComputeEngine,
  node: Node,
  head: 'FindRoot' | 'FindFit',
  facts: KernelFacts
) {
  const fail = (n: Node): never => {
    throw new UnsupportedProgram(n);
  };
  const id = (n: Node) => symbol(n) || fail(n);
  const args = operands(node);
  const [a, b, c] = args;
  if (facts.op(node) !== head) return fail(node);
  const fit = head === 'FindFit';
  if (args.length !== (fit ? 4 : 2)) return fail(node);
  const model = fit ? b : a;
  const specs = fit ? c : b;
  if (operator(specs) !== 'List' || (fit && operator(args[3]) !== 'List'))
    return fail(node);
  const variables = fit ? operands(args[3]).map(id) : [];
  const starts: number[] = [];
  const parameters = operands(specs).map((spec) => {
    if (symbol(spec)) {
      starts.push(1);
      return id(spec);
    }
    const [name, start] = operands(spec);
    if (operator(spec) !== 'Tuple' || operands(spec).length !== 2)
      return fail(spec);
    const x = finiteLiteral(start) ?? fail(start);
    starts.push(x);
    return id(name);
  });
  if (!parameters.length) return fail(specs);
  const models = !fit && operator(model) === 'List' ? operands(model) : [model];
  if (!models.length) return fail(model);
  // A free scalar is sampled once at the call. The residual and its
  // Jacobian see the same inputs on every solver iteration.
  const captures = new Map<string, Node>();
  function collect(n: Node) {
    const name = symbol(n);
    if (name && !variables.includes(name) && !parameters.includes(name)) {
      if (typeof facts.key(n, name) !== 'number') fail(n);
      if (facts.collection(n))
        throw new UnsupportedProgram(n, 'Expected a scalar solver capture.');
      captures.set(name, n);
    }
    const op = operator(n);
    if (op && facts.op(n) !== op) fail(n);
    operands(n).forEach(collect);
  }
  models.forEach(collect);

  const solver = prepareMachineSolver(ce, models, parameters, variables, head, [
    ...captures.keys(),
  ]);
  return { solver, starts, captures: [...captures.values()] };
}

/** A solver owns its parameter and variable bindings. Compile the residual
 * and each analytic Jacobian column once. Only generated slot names enter
 * the scalar IR, so the runtime needs neither lexical nor engine lookup. */
export function prepareMachineSolver(
  ce: ComputeEngine,
  models: readonly Node[],
  parameters: string[],
  variables: string[],
  kind: 'FindFit' | 'FindRoot',
  captures: string[] = []
) {
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Expected a closed scalar solver model.');
  };
  const names = [...parameters, ...variables, ...captures];
  if (
    !parameters.length ||
    !models.length ||
    new Set(names).size !== names.length ||
    (kind === 'FindFit' ? models.length !== 1 : variables.length !== 0)
  )
    reject(models[0]);
  const slots = names.map((_, i) => 'epsilFit' + i);
  const paramFresh = slots.slice(0, parameters.length);
  const varFresh = slots.slice(parameters.length);
  const vars = Object.fromEntries(slots.map((name) => [name, name]));
  const sys = createSysRuntime();
  const tolerance = ce.tolerance;

  function read(n: Node): Expression {
    const head = operator(n);
    const args = operands(n);
    if (!head) {
      const literal = finiteLiteral(n);
      if (literal !== undefined) return ce.number(literal);
      const slot = slots[names.indexOf(symbol(n) ?? '')];
      return slot ? ce.symbol(slot) : reject(n);
    }
    if (
      head === 'Rational' &&
      args.length === 2 &&
      args.every((x) => Number.isSafeInteger(machineValue(x)))
    )
      return ce.box(n);
    if (
      !(unary.has(head) && args.length === 1) &&
      !(binary.has(head) && args.length === 2) &&
      !((head === 'Add' || head === 'Multiply') && args.length >= 2)
    )
      return reject(n);
    return ce.function(head, args.map(read));
  }

  function kernel(expr: Expression, n: Node) {
    const printed = closedScalarCode(expr, vars) ?? reject(n);
    return twoStageRunner(
      sys,
      printed.preambleOnce,
      ['row'],
      'const {' + slots.join(',') + '}=row;return ' + printed.code + ';'
    ) as (row: Record<string, number>) => number;
  }

  function prepare(model: Node) {
    try {
      const expr = read(model);
      const fn = kernel(expr, model);
      const deriv = paramFresh.map((name) =>
        kernel(differentiate(expr, name) ?? reject(model), model)
      );
      return { fn, deriv, varFresh };
    } catch {
      return reject(model);
    }
  }

  ce.pushScope();
  try {
    for (const slot of slots) ce.declare(slot, 'real');
    const prepared = models.map(prepare);
    return (
      starts: number[],
      data?: number[][] | number[],
      values: number[] = []
    ) => {
      if (
        starts.length !== parameters.length ||
        !starts.every(Number.isFinite) ||
        values.length !== captures.length ||
        !values.every(Number.isFinite)
      )
        throw new TypeError('Expected finite solver inputs.');
      if (kind === 'FindFit' && (!Array.isArray(data) || !data.length))
        throw new TypeError('Expected a nonempty data table.');
      const rows =
        kind === 'FindRoot'
          ? [{ x: values, y: 0 }]
          : data!.map((row, i) => {
              if (typeof row !== typeof data![0])
                throw new TypeError('Expected consistent solver rows.');
              if (
                typeof row === 'number' &&
                variables.length === 1 &&
                Number.isFinite(row)
              )
                return { x: [i + 1, ...values], y: row };
              if (
                !Array.isArray(row) ||
                row.length !== variables.length + 1 ||
                !row.every(Number.isFinite)
              )
                throw new TypeError('Expected a rectangular real data table.');
              return {
                x: [...row.slice(0, -1), ...values],
                y: row[variables.length],
              };
            });
      const { result, statistics } = solveCompiledModel(
        kind,
        prepared.map((unit) => ({ ...unit, rows })),
        paramFresh,
        starts,
        tolerance
      );
      const fields = (xs: number[]) =>
        Object.assign(
          Object.create(null) as Record<string, number>,
          Object.fromEntries(parameters.map((name, i) => [name, xs[i] + 0]))
        );
      return {
        __proto__: null,
        parameters: fields(result.theta),
        converged: result.converged,
        residualNorm: result.residualNorm,
        iterations: result.iterations,
        ...(statistics
          ? {
              standardErrors: fields(statistics.standardErrors),
              covariance: statistics.covariance,
              rSquared: statistics.rSquared,
            }
          : { stationary: result.stationary }),
      };
    };
  } finally {
    ce.popScope();
  }
}
