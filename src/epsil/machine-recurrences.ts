import {
  ComputeEngine,
  isFunction,
  isNumber,
  isSymbol,
} from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import {
  integerLiteral,
  simpleInitializer,
  type KernelFacts,
} from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A solution whose only observable component is its RHS can travel as
// one scalar kernel through both projections. Keep the lexical reads so
// the lifetime and initialization order of the original bindings survive.
export function recurrencePlans(statements: Node[], facts: KernelFacts) {
  const { id, op, bindings, parents, immutable } = facts;
  const kernels = new Map<Node, string>();
  const projections = new Map<Node, Node>();
  const points = new Map<Node, Node[]>();
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Cannot close this recurrence solution.');
  };

  function reads(init: Node) {
    const decl = declarations.get(init) ?? reject(init);
    const name = operands(decl)[0];
    if (
      !symbol(name) ||
      !immutable(name) ||
      facts.definition(id(name)) !== decl
    )
      reject(name);
    const uses = facts.completeUses(name) ?? reject(name);
    if (!uses.length || uses.some((x) => !symbol(x))) reject(name);
    return uses;
  }

  function parent(x: Node, head: string, length: number) {
    const p = parents.get(x) ?? reject(x);
    const args = operands(p);
    if (op(p) !== head || args.length !== length || args[0] !== x) reject(p);
    return p;
  }

  function at(x: Node, k: number) {
    const p = parent(x, 'At', 2);
    const index = operands(p)[1];
    if (!integerLiteral(index) || machineValue(index) !== k) reject(p);
    return p;
  }

  // Bound preparation independently of the numerical magnitude of a
  // recurrence. A membership test cannot introduce a loop variable.
  function indices(x: Node) {
    if (integerLiteral(x)) return [machineValue(x)!];
    if (!symbol(x) || !immutable(x) || bindings[id(x)]?.form !== 'loop')
      return reject(x);
    for (const use of facts.matched(id(x))) {
      const clause = parents.get(use);
      if (!clause || op(clause) !== 'Element' || operands(clause)[0] !== use)
        continue;
      const loop = parents.get(clause);
      if (
        !loop ||
        op(loop) !== 'Comprehension' ||
        !operands(loop).slice(1).includes(clause)
      )
        continue;
      const range = operands(clause)[1];
      if (
        op(range) !== 'Range' ||
        operands(range).length !== 3 ||
        machineValue(operands(range)[2]) !== 1 ||
        !operands(range).every(integerLiteral)
      )
        reject(range);
      const [lo, hi] = operands(range).map((v) => machineValue(v)!);
      if (lo < 0 || hi < lo || hi > 64) reject(range);
      return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    }
    return reject(x);
  }

  if (![...facts.references.keys()].some((x) => op(x) === 'RSolve'))
    return { kernels, projections, points };

  const declarations = new Map<Node, Node>();
  for (const stmt of statements) {
    if (operator(stmt) !== 'Declare') continue;
    const init = simpleInitializer(stmt);
    if (init !== undefined) declarations.set(init, stmt);
  }
  for (const init of declarations.keys()) {
    const root = op(init) === 'At' ? operands(init)[0] : init;
    if (op(root) !== 'RSolve' || !facts.library(root)) continue;
    const [system, seq, index] = operands(root);
    if (
      operands(root).length !== 3 ||
      !symbol(seq) ||
      !symbol(index) ||
      bindings[id(seq)]?.kind !== 'unresolved' ||
      bindings[id(index)]?.kind !== 'local' ||
      op(system) !== 'List'
    )
      reject(root);

    const needed = new Set<number>();
    for (const list of root === init ? reads(root) : [root]) {
      const equation = at(list, 1);
      projections.set(equation, list);
      for (const eq of reads(equation)) {
        const rhs = at(parent(parent(eq, 'Tail', 1), 'List', 1), 2);
        projections.set(rhs, eq);
        for (const use of reads(rhs)) {
          let call = parents.get(use) ?? reject(use);
          let point: Node;
          if (op(call) === 'EvaluateAt') {
            // RSolve shields its index only while solving. A subsequent
            // EvaluateAt can see the value of a same-named binding.
            if (
              bindings.some(
                (b) =>
                  b.name === symbol(index) &&
                  (b.kind === 'program' || b.kind === 'external')
              )
            )
              reject(call);
            for (let p = parents.get(call); p; p = parents.get(p)) {
              if (op(p) === 'Comprehension') {
                if (
                  operands(p)
                    .slice(1)
                    .some(
                      (clause) => symbol(operands(clause)[0]) === symbol(index)
                    )
                )
                  reject(call);
              } else if (['Block', 'Function', 'Loop'].includes(operator(p)))
                reject(call);
            }
            point = operands(parent(use, 'EvaluateAt', 2))[1];
          } else {
            call = parent(parent(use, 'Evaluate', 1), 'ReplaceAll', 2);
            const rule = operands(call)[1];
            const [name, value] = operands(rule);
            if (
              op(rule) !== 'Rule' ||
              operands(rule).length !== 2 ||
              symbol(name) !== symbol(index) ||
              bindings[id(name)]?.kind !== 'unresolved'
            )
              reject(rule);
            point = value;
          }
          for (const k of indices(point)) {
            if (k < 0 || k > 64) reject(point);
            needed.add(k);
          }
          points.set(call, [use, point]);
        }
      }
    }

    // Only pass closed arithmetic and calls of the bound sequence to
    // Core. Fresh names prevent accidental library lookup in the solver.
    let budget = 80;
    function held(x: Node): Node {
      if (--budget < 0) return reject(x);
      if (integerLiteral(x) && Math.abs(machineValue(x)!) <= 64)
        return machineValue(x)!;
      if (symbol(x) && id(x) === id(index)) return 'epsilIndex';
      const args = operands(x);
      if (id(x) === id(seq) && args.length === 1) {
        // A short input can otherwise request an enormous characteristic
        // polynomial, e.g. a(n + 64 * 64 * 64).
        const t = args[0];
        if (integerLiteral(t) && [0, 1].includes(machineValue(t)!))
          return ['epsilSequence', machineValue(t)!];
        if (symbol(t) && id(t) === id(index))
          return ['epsilSequence', 'epsilIndex'];
        const [base, shift] = operands(t);
        if (
          op(t) !== 'Add' ||
          operands(t).length !== 2 ||
          !symbol(base) ||
          id(base) !== id(index) ||
          !integerLiteral(shift) ||
          ![1, 2].includes(machineValue(shift)!)
        )
          return reject(t);
        return ['epsilSequence', held(t)];
      }
      const head = operator(x);
      if (
        !facts.library(x) ||
        !['List', 'Equal', 'Add', 'Subtract', 'Multiply', 'Negate'].includes(
          head
        )
      )
        return reject(x);
      return [head, ...args.map(held)];
    }
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const answer = ce
      .box(['RSolve', held(system), 'epsilSequence', 'epsilIndex'])
      .evaluate();
    if (
      !isFunction(answer, 'List') ||
      answer.nops !== 1 ||
      !isFunction(answer.op1, 'Equal') ||
      answer.op1.nops !== 2 ||
      !isFunction(answer.op1.op1, 'epsilSequence') ||
      !isSymbol(answer.op1.op1.op1, 'epsilIndex')
    )
      return reject(root);
    const formula = answer.op1.op2;
    if (formula.unknowns.length !== 1 || formula.unknowns[0] !== 'epsilIndex')
      reject(root);
    const table: number[] = [];
    for (const k of needed) {
      const value = formula
        .subs({ epsilIndex: ce.number(k) })
        .evaluate()
        .simplify()
        .N();
      if (!isNumber(value) || value.im !== 0 || !Number.isFinite(value.re))
        reject(root);
      table[k] = value.re;
    }
    kernels.set(root, '((t)=>k=>t[k])(' + JSON.stringify(table) + ')');
  }
  return { kernels, projections, points };
}
