import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import { finiteLiteral, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

export type PointLayouts = ReadonlyMap<
  string,
  { kind: string; fields: string[] }
>;

// A failed solve can return NaN. Only discard that path from a rank
// proof if the very next statement consumes the result as a required
// list. The call and its original failure remain in the emitted code.
function requiresList(
  update: Node,
  facts: KernelFacts,
  points: ReadonlySet<Node>
) {
  const { parents, id, op } = facts;
  const assignment = parents.get(update);
  const block = assignment && parents.get(assignment);
  if (!assignment || !block || op(block) !== 'Block') return false;
  const body = operands(block);
  const next = body[body.indexOf(assignment) + 1];
  if (!next || operator(next) !== 'Declare') return false;
  const call = initializer(next);
  if (!call) return false;
  const target = id(operands(assignment)[0]);
  const actual = operands(call);
  if (!actual.every((a) => symbol(a))) return false;
  const position = actual.findIndex((a) => points.has(a) && id(a) === target);
  const def = facts.definition(id(call));
  if (position < 0 || !def || operator(def) !== 'DefineFunction') return false;
  const param = operands(operands(def)[1])[position + 1];
  return (
    !!param &&
    operator(param) === 'Typed' &&
    stringValue(operands(param)[1]) === 'list'
  );
}

// A match can extract an untyped payload from a solver result. Follow
// this particular producer's exits. Other calls of the same projection
// can return a different shape.
function projectedRank(
  n: Node,
  expected: 0 | 1,
  facts: KernelFacts,
  layouts: PointLayouts,
  points: ReadonlySet<Node>,
  rank: (x: Node) => number
) {
  const { id, op, bindings } = facts;
  function direct(call: Node) {
    const def = facts.definition(id(call));
    if (
      !def ||
      operator(def) !== 'DefineFunction' ||
      !facts.immutable(call) ||
      !operator(call) ||
      operator(call) !== symbol(operands(def)[0])
    )
      return;
    return operands(def)[1];
  }
  if (operands(n).length !== 1) return false;
  const fn = direct(n);
  if (!fn || operands(fn).length !== 2) return false;
  const [match, param] = operands(fn);
  if (op(match) !== 'Match') return false;
  const [subject, ...cases] = operands(match);
  const formal = op(param) === 'Typed' ? operands(param)[0] : param;
  if (!symbol(subject) || id(subject) < 0 || id(subject) !== id(formal))
    return false;
  const slots = new Map<string, number>();
  for (const c of cases) {
    if (op(c) !== 'MatchCase' || operands(c).length !== 2) return false;
    const [pattern, value] = operands(c);
    const tag = operator(pattern);
    const layout = layouts.get(tag);
    const args = operands(pattern);
    if (
      !layout ||
      layout.kind !== 'variant' ||
      layout.fields.length !== args.length ||
      slots.has(tag) ||
      args.some((x) => !symbol(x) || bindings[id(x)]?.form !== 'pattern')
    )
      return false;
    const slot = args.findIndex((x) => id(x) === id(value));
    if (slot < 0) {
      if (
        !Number.isNaN(machineValue(value)) ||
        (expected === 1 && !requiresList(n, facts, points))
      )
        return false;
    } else if (!symbol(value)) return false;
    slots.set(tag, slot);
  }
  let input = operands(n)[0];
  if (expected === 0 && symbol(input) && facts.immutable(input)) {
    const def = facts.definition(id(input));
    if (!def || operator(def) !== 'Declare') return false;
    const value = initializer(def);
    if (value === undefined) return false;
    input = value;
  }
  const producer = direct(input);
  if (!producer) return false;
  let success = false;
  function exit(x: Node): boolean {
    const h = op(x),
      args = operands(x);
    if (h === 'Typed' && args.length) return exit(args[0]);
    if (h === 'Block' && args.length) return exit(args.at(-1)!);
    if (h === 'If' && args.length === 3) return exit(args[1]) && exit(args[2]);
    const slot = slots.get(operator(x));
    if (
      slot === undefined ||
      bindings[id(x)]?.kind !== 'unresolved' ||
      layouts.get(operator(x))?.fields.length !== args.length ||
      args.some((a) => operator(a) === 'Spread')
    )
      return false;
    if (slot < 0) return expected === 1;
    success = true;
    return rank(args[slot]) === expected;
  }
  return exit(operands(producer)[0]) && success;
}

// Propagate real tensor rank through a numerical iteration. Seed a local
// from its initializer, then require every back edge to preserve that rank.
export function verifyRanks(
  facts: KernelFacts,
  layouts: PointLayouts,
  demands: {
    scalars: Iterable<Node>;
    message?: string;
    calls: ReadonlyMap<Node, number>;
    results?: ReadonlyMap<number, number>;
    points?: ReadonlySet<Node>;
  }
) {
  const { scalars, calls, results, points = new Set<Node>() } = demands;
  const { id, op, checked } = facts;
  const ranks = new Map<number, number>();
  const pending = new Set<number>();
  const updates: [Node, number][] = [];
  function reject(n: Node): never {
    throw new UnsupportedProgram(
      n,
      demands.message ??
        (demands.points
          ? 'Expected a real list of substitution values.'
          : 'Expected real scalar derivative inputs.')
    );
  }
  const active = new Set<Node>();
  function rank(n: Node): number {
    if (active.has(n)) return reject(n);
    active.add(n);
    const r = infer(n);
    active.delete(n);
    return r;
  }
  function infer(n: Node): number {
    if (finiteLiteral(n) !== undefined) return 0;
    const index = id(n);
    if (symbol(n)) {
      const known = ranks.get(index);
      if (known !== undefined) return known;
      if (pending.has(index)) return reject(n);
      pending.add(index);
      let result: number;
      const param = facts.parameterSources(index);
      if (param) {
        result = rank(param.args[0]);
        if (!param.args.every((x) => rank(x) === result)) reject(n);
      } else {
        const def = facts.definition(index) ?? reject(n);
        if (operator(def) !== 'Declare') reject(n);
        result = rank(initializer(def) ?? reject(def));
        let writes = 0;
        for (const use of facts.matched(index)) {
          const parent = facts.parents.get(use);
          if (
            !parent ||
            operator(parent) !== 'Assign' ||
            operands(parent)[0] !== use
          )
            continue;
          writes++;
          updates.push([operands(parent)[1], result]);
        }
        if (writes !== facts.writeCount(index)) reject(n);
      }
      pending.delete(index);
      ranks.set(index, result);
      return result;
    }
    const result = calls.get(n) ?? results?.get(index);
    if (result !== undefined) return result;
    const args = operands(n);
    const h = op(n);
    if (
      h === 'LinearSolve' &&
      args.length === 2 &&
      rank(args[0]) === 2 &&
      rank(args[1]) === 1
    )
      return 1;
    if (h === 'Negate' || h === 'Transpose') {
      if (args.length !== 1) return reject(n);
      const r = rank(args[0]);
      // The shared transpose kernel takes matrices only.
      if (h === 'Transpose' && r !== 2) return reject(n);
      return r;
    }
    if (
      h === 'Add' ||
      h === 'Subtract' ||
      h === 'Multiply' ||
      h === 'Divide' ||
      h === 'Dot'
    ) {
      if (args.length !== 2) return reject(n);
      const a = rank(args[0]),
        b = rank(args[1]);
      if (h === 'Dot' || (h === 'Multiply' && a && b && (a === 2 || b === 2))) {
        if (!a || !b) return reject(n);
        return a + b - 2;
      }
      if (a && b && a !== b) return reject(n);
      return Math.max(a, b);
    }
    if (!demands.points && h === 'N' && args.length === 1) return rank(args[0]);
    if (!demands.points && projectedRank(n, 0, facts, layouts, points, rank))
      return 0;
    const type = checked.get(n)?.type;
    if (type?.matches('list<real>')) return 1;
    if (type?.matches('list<list<real>>')) return 2;
    if (type?.matches('real')) return 0;
    return reject(n);
  }
  for (const p of points) if (rank(p) !== 1) reject(p);
  for (const n of scalars) if (rank(n) !== 0) reject(n);
  for (const [update, expected] of updates)
    if (
      !(
        expected === 1 && projectedRank(update, 1, facts, layouts, points, rank)
      ) &&
      rank(update) !== expected
    )
      reject(update);
}
