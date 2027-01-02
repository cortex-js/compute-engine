import type { ComputeEngine, Expression } from '../compute-engine.js';
import { Decline } from '../compute-engine/compilation/ir/index.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { HostPlan } from './machine-host.js';
import type { machineSelection } from './machine-selection.js';
import type { verifyMachinePlan } from './machine-plan.js';
import { finiteLiteral, simpleInitializer } from './machine-kernels.js';
import { scalarCode, symbolicUnary } from './machine-math.js';

type Plan = ReturnType<typeof verifyMachinePlan>;
const unary = new Set(['Negate', 'Abs', 'Sin', 'Cos', 'Floor', 'Ceil', 'N']);
const binary = new Set(['Add', 'Multiply', 'Subtract', 'Divide']);

/** Try the enclosing computation first. Only scalar reads cross its
 * boundary. Every write must target a local declared inside this slice.
 * A refusal leaves the structured walk free to try smaller children. */
export function numericalSlice(
  engine: () => ComputeEngine,
  plan: Plan,
  root: Node,
  env: ReadonlyMap<string | number, string>,
  host?: HostPlan,
  selection?: ReturnType<typeof machineSelection>,
  helper?: Node
): string | undefined {
  const rewrite = plan.formulas.rewrite;
  const head = operator(root);
  const point =
    rewrite?.points.get(root) ??
    plan.formulas.materialized?.substitutions.get(root);
  if (helper && point) return;
  if (!point && head !== 'Block' && !unary.has(head) && !binary.has(head))
    return;
  // An observed write must stay at the assignment. A pure slice with
  // fixed trip counts can charge each loop once, in statement order.
  if (head === 'Block' && host?.writes) return;
  // A refused outer slice can still contain a smaller successful one.
  // Publish only the operations that reach a successful IR emission.
  const pending: Node[] | undefined = selection ? [] : undefined;
  let charges = '';
  let passes = 0;
  const inputs = new Map<string, string>();
  const guards: string[] = [];
  const locals = new Set<number>();
  let operations = 0;
  const skip = Symbol();
  const refuse = (): never => {
    throw skip;
  };
  const binding = (n: Node) => plan.references.get(n) ?? refuse();
  const name = (index: number) => 'epsilSlot' + index;
  const local = (n: Node) => {
    const index = binding(n);
    if (!symbol(n) || !locals.has(index)) refuse();
    return name(index);
  };

  // Numerical blocks need raw arithmetic. A point substitutes into an
  // evaluated formula, so Core canonicalizes that formula first.
  function value(n: Node, approximate = false): Node {
    const op = operator(n);
    if (!op) {
      const literal = finiteLiteral(n);
      if (literal !== undefined) return literal;
      const i = binding(n);
      if (point) return inputs.has(name(i)) ? name(i) : refuse();
      if (locals.has(i)) return local(n);
      const b = plan.bindings[i];
      if (inputs.has(name(i))) return name(i);
      const input = env.get(plan.key(n, b.name)) ?? refuse();
      if (!plan.kernels.scalarInput(i) || (rewrite && !plan.formulas.native(n))) {
        // Only direct calls with a numerical argument and a numerical
        // exit may use the guarded body. Never round an observed result.
        if (!helper || b.owner !== helper || rewrite?.syntax.has(i)) refuse();
        const source = plan.kernels.parameterSources(i) ?? refuse();
        if (
          !source.args.every((x) => plan.kernels.op(x) === 'N') ||
          !source.calls.every((x) => plan.formulas.outputs.has(x))
        )
          refuse();
        guards.push('typeof ' + input + '==="number"');
      }
      inputs.set(name(i), input);
      return name(i);
    }
    const args = operands(n);
    if ((point || helper) && !plan.kernels.library(n)) refuse();
    const power = point && op === 'Power';
    if (
      env.has(plan.key(n, op)) ||
      !(
        ((unary.has(op) || (approximate && symbolicUnary.has(op))) &&
          args.length === 1) ||
        ((binary.has(op) || power) && args.length === 2)
      )
    )
      refuse();
    if (power) {
      const exponent = finiteLiteral(args[1]) ?? refuse();
      if (!Number.isSafeInteger(exponent) || exponent < 1 || exponent > 64)
        refuse();
    }
    pending?.push(n);
    if (rewrite || point || helper) {
      if (op === 'N' || (!approximate && symbolicUnary.has(op))) refuse();
      // A variable denominator may cancel before substitution.
      if (op === 'Divide' && !(approximate && finiteLiteral(args[1]))) refuse();
      // Rounding can make even the last bit observable.
      if (op === 'Floor' || op === 'Ceil') approximate = false;
    }
    if (op === 'N') return value(args[0]);
    operations++;
    return [op, ...args.map((x) => value(x, approximate))];
  }

  // Read only passive machine points. Keep the original formula available
  // to every other consumer, even a structural use of the same binding.
  function sample({ args, order }: NonNullable<typeof point>): Node {
    const facts = plan.kernels;
    for (const [slot, i] of order.entries()) {
      const rhs = args[slot + 1];
      const literal = finiteLiteral(rhs);
      if (literal !== undefined) inputs.set(name(i), String(literal));
      else {
        const index = binding(rhs);
        if (!symbol(rhs) || !plan.formulas.native(rhs)) refuse();
        inputs.set(name(i), env.get(index) ?? refuse());
      }
    }
    let target = args[0];
    if (symbol(target) && facts.immutable(target)) {
      const def = facts.definition(binding(target));
      if (def && operator(def) === 'Declare')
        target = simpleInitializer(def) ?? refuse();
    }
    pending?.push(root);
    return value(target, plan.formulas.outputs.has(root));
  }

  function condition(n: Node): Node {
    pending?.push(n);
    const op = operator(n);
    const args = operands(n);
    if (env.has(plan.key(n, op))) refuse();
    if (op === 'And' && args.length === 2) return [op, ...args.map(condition)];
    if (
      args.length !== 2 ||
      !['Less', 'Greater', 'LessEqual', 'GreaterEqual'].includes(op)
    )
      refuse();
    return [op, ...args.map((x) => value(x))];
  }

  function update(n: Node): Node {
    const op = operator(n);
    const args = operands(n);
    if (op === 'Block') return ['Block', ...args.map(update)];
    if ((op !== 'Assign' && op !== 'AddTo') || args.length !== 2) refuse();
    pending?.push(n);
    operations++;
    return [op, local(args[0]), value(args[1])];
  }

  function step(n: Node): Node {
    const [a, b, ...rest] = operands(n);
    if (operator(n) === 'Declare') {
      if (!symbol(a)) refuse();
      const rhs = value(simpleInitializer(n) ?? refuse());
      const index = binding(a);
      if (locals.has(index)) refuse();
      locals.add(index);
      return ['Declare', name(index), { str: 'real' }, rhs];
    }
    if (operator(n) !== 'Loop') return update(n);
    pending?.push(n);
    if (!b) {
      if (host?.loops) refuse();
      // The parser spells while as an initial guarded break.
      const [guard, body, ...tail] = operands(a);
      if (
        operator(a) !== 'Block' ||
        tail.length ||
        !guard ||
        !body ||
        operator(guard) !== 'If' ||
        operands(guard).length !== 2
      )
        refuse();
      const [test, stop] = operands(guard);
      if (
        operator(test) !== 'Not' ||
        operands(test).length !== 1 ||
        operator(stop) !== 'Break' ||
        operands(stop).length
      )
        refuse();
      const check = condition(operands(test)[0]);
      return [
        'Loop',
        ['Block', ['If', ['Not', check], ['Break']], update(body)],
      ];
    }
    if (rest.length || operator(b) !== 'Element') refuse();
    const [variable, domain, ...guards] = operands(b);
    if (guards.length || operator(domain) !== 'Range' || !symbol(variable))
      refuse();
    const bounds = operands(domain).map((x) => machineValue(x) ?? refuse());
    if (
      bounds.length !== 3 ||
      !bounds.every(Number.isSafeInteger) ||
      bounds[2] !== 1 ||
      bounds[0] > bounds[1] ||
      bounds[1] - bounds[0] >= 2 ** 32 - 1
    )
      refuse();
    if (host?.loops) {
      const count = bounds[1] - bounds[0] + 1;
      passes += count;
      // Bound the work between cooperative polls. Larger or dynamic
      // loops keep their per-pass checks in the structured emitter.
      if (passes > 16384 || bounds[1] === Number.MAX_SAFE_INTEGER) refuse();
      charges += 'H.charge(' + host.id(n, 'loop') + ',' + count + '),';
    }
    const index = binding(variable);
    if (locals.has(index) || !plan.kernels.immutable(variable)) refuse();
    locals.add(index);
    const body = update(a);
    locals.delete(index);
    operations++;
    return ['Loop', body, ['Element', name(index), ['Range', ...bounds]]];
  }

  try {
    const nodes = operands(root);
    const tree: Node =
      head === 'Block'
        ? [
            'Block',
            ...nodes.slice(0, -1).map(step),
            value(nodes.at(-1) ?? refuse()),
          ]
        : point
          ? sample(point)
          : value(root);
    // The ordinary emission already selects a fully native slice.
    if (helper && !guards.length) return;
    if (passes * operations > 65536) return;
    if (operations < (point ? 1 : 2) || (!inputs.size && !locals.size)) return;
    const ce = engine();
    function box(n: Node): Expression {
      const op = operator(n);
      if (!op) return ce.box(n);
      return ce.function(
        op,
        operands(n).map(box),
        point ? {} : { form: 'raw' }
      );
    }
    ce.pushScope();
    try {
      for (const key of inputs.keys()) ce.declare(key, 'real');
      const printed = scalarCode(box(tree), Object.fromEntries(inputs));
      if (printed && !printed.preambleOnce) {
        if (pending)
          for (const node of pending) selection?.record(node, 'slice');
        // N also accepts lists, complex values and open expressions.
        // Test each argument once, then fall through to the original body.
        if (guards.length)
          return 'if(' + guards.join('&&') + ')return ' + printed.code + ';';
        return '(' + charges + printed.code + ')';
      }
    } finally {
      ce.popScope();
    }
  } catch (error) {
    if (error !== skip && !(error instanceof Decline)) throw error;
  }
  return undefined;
}
