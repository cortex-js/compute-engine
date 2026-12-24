import { initializer } from './machine-facts.js';
import {
  ComputeEngine,
  isFunction,
  isNumber,
  type Expression,
} from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { finiteLiteral, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A closed first-order system has no runtime inputs. Rebuild only the
// verified arithmetic and dependent calls, under private Core names.
export function prepareSystem(call: Node, facts: KernelFacts) {
  const { id, op, bindings, immutable } = facts;
  function reject(n: Node): never {
    throw new UnsupportedProgram(n, 'Expected a closed first-order system.');
  }
  const args = operands(call);
  const [equations, dependents, interval, initial, count] = args;
  if (
    args.length !== 5 ||
    op(equations) !== 'List' ||
    op(dependents) !== 'List' ||
    op(interval) !== 'Tuple' ||
    operands(interval).length !== 3 ||
    op(initial) !== 'List'
  )
    return reject(call);
  const steps = finiteLiteral(count) ?? reject(count);
  const names = operands(dependents);
  if (
    !Number.isSafeInteger(steps) ||
    steps < 1 ||
    steps > 256 ||
    !names.length ||
    names.length > 8 ||
    names.length !== operands(equations).length ||
    names.length !== operands(initial).length
  )
    return reject(call);
  const [time, start, end] = operands(interval);
  if (!symbol(time) || bindings[id(time)]?.kind !== 'local') reject(time);
  const t = 'epsilTime';
  const states = new Map<number, string>();
  for (const [i, name] of names.entries()) {
    if (
      !symbol(name) ||
      bindings[id(name)]?.kind !== 'unresolved' ||
      states.has(id(name))
    )
      reject(name);
    states.set(id(name), 'epsilState' + i);
  }
  function literal(n: Node): number {
    if (symbol(n) && immutable(n) && bindings[id(n)]?.kind === 'program') {
      const def = facts.definition(id(n));
      if (def && operator(def) === 'Declare') n = initializer(def) ?? reject(n);
    }
    return finiteLiteral(n) ?? reject(n);
  }
  function rhs(n: Node): Node {
    if (symbol(n) && id(n) === id(time)) return t;
    const head = op(n);
    const xs = operands(n);
    if (states.has(id(n)) && operator(n)) {
      const state = states.get(id(n));
      if (state && xs.length === 1 && symbol(xs[0]) && id(xs[0]) === id(time))
        return [state, t];
      return reject(n);
    }
    if (!operator(n)) return literal(n);
    if (
      typeof head !== 'string' ||
      !facts.library(n) ||
      !(
        (head === 'Negate' && xs.length === 1) ||
        (['Add', 'Subtract', 'Multiply', 'Divide'].includes(head) &&
          xs.length === 2)
      )
    )
      reject(n);
    return [head, ...xs.map(rhs)];
  }
  const system = operands(equations).map((eq, i): Node => {
    const [lhs, right] = operands(eq);
    if (
      op(eq) !== 'Equal' ||
      operands(eq).length !== 2 ||
      op(lhs) !== 'D' ||
      operands(lhs).length !== 2
    )
      reject(eq);
    const [fn, index] = operands(lhs);
    const xs = operands(fn);
    if (
      id(fn) !== id(names[i]) ||
      !operator(fn) ||
      xs.length !== 1 ||
      !symbol(xs[0]) ||
      id(xs[0]) !== id(index) ||
      symbol(index) !== symbol(time) ||
      bindings[id(index)]?.kind !== 'local'
    )
      reject(lhs);
    return ['Equal', ['D', [states.get(id(names[i]))!, t], t], rhs(right)];
  });
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const answer = ce
    .box([
      'NDSolve',
      ['List', ...system],
      ['List', ...states.values()],
      ['Tuple', t, literal(start), literal(end)],
      ['List', ...operands(initial).map(literal)],
      steps,
    ])
    .evaluate();
  function real(x: Expression) {
    return isNumber(x) && x.im === 0 && Number.isFinite(x.re)
      ? x.re
      : reject(call);
  }
  if (!isFunction(answer, 'List') || answer.nops !== steps + 1)
    return reject(call);
  return answer.ops.map((row) => {
    if (
      !isFunction(row, 'List') ||
      row.nops !== 2 ||
      !isFunction(row.op2, 'List') ||
      row.op2.nops !== names.length
    )
      return reject(call);
    return [real(row.op1), row.op2.ops.map(real)];
  });
}
