// Replace successive sums from 1 to k by an iterate, preserving the order
// of additions, the initial zero, row boundaries and each sum's budget.

import {
  argsOf,
  outsOf,
  regionsOf,
  scalarType,
  type Builder,
  type Instr,
  type Program,
  type Region,
  type V,
} from './ir.js';
import { copyFlat, INLINE_BUDGET, INLINE_SIZE, regionSize } from './passes.js';

export type PrefixCandidate = {
  column: V;
  /** The values of the preceding clause indices, fixed until k resets. */
  fixed?: ReadonlySet<V>;
  zero: V;
};

/** Whether any part of the summand reads the varying column, including
 *  a read through a computed argument or through setup in a helper. */
function readsColumn(
  row: Region,
  source: Region,
  arm: Region,
  loop: Region,
  params: Map<V, V>,
  { column, fixed }: PrefixCandidate
): boolean {
  const varying = new Set([column, row.params[0]]);
  const reads = (r: Region): boolean =>
    r.yields.some((v) => varying.has(v)) || r.body.some(readsInstruction);
  const readsInstruction = (i: Instr): boolean =>
    argsOf(i).some((v) => varying.has(v)) || regionsOf(i).some(reads);
  // All SSA definitions precede their uses. A result of a branch or a
  // nested loop may vary if any of that instruction's inputs do.
  const setup = (r: Region) => {
    for (const i of r.body.slice(0, -1))
      if (readsInstruction(i))
        for (const v of outsOf(i)) if (!fixed?.has(v)) varying.add(v);
  };
  setup(row);
  if (source !== row) {
    for (const [param, arg] of params) if (varying.has(arg)) varying.add(param);
    setup(source);
  }
  if (arm !== source) setup(arm);
  return reads(loop);
}

export function carryPrefixSums(
  p: Program,
  b: Builder,
  candidates: ReadonlyMap<Instr, PrefixCandidate>,
  sumLoops: ReadonlyMap<V, V>
): void {
  if (candidates.size === 0) return;
  const functions = new Map(p.functions.map((f) => [f.name, f.body]));
  let copyBudget: number = INLINE_BUDGET.loop;

  const carry = (
    build: Instr & { k: 'region' },
    candidate: PrefixCandidate
  ) => {
    const row = build.regions[0];
    const last = row.body.at(-1);
    const call =
      last?.k === 'call' &&
      last.outs.length === 1 &&
      last.outs[0] === row.yields[0]
        ? last
        : undefined;
    const helper = call && functions.get(call.fn);
    const source = helper ?? row;
    const result = source.yields[0];
    const sum = sumLoops.get(result);
    if (sum === undefined || source.yields.length !== 1) return;
    const guard = source.body.at(-1);
    // sumLoops associates a guarded Sum with the loop in its successful
    // arm. Keep the check on the original bounds, also for a one-pass loop.
    const arm = sum !== result && guard?.k === 'if' ? guard.then : source;
    const loop = arm.body.at(-1);
    if (loop?.k !== 'loop' || loop.outs[0] !== sum || arm.yields[0] !== sum)
      return;
    const params = new Map<V, V>();
    if (helper && call)
      helper.params.forEach((v, i) => params.set(v, call.args[i]));
    if (
      b.constants.get(loop.lo) !== 1 ||
      (params.get(loop.hi) ?? loop.hi) !== candidate.column
    )
      return;
    if (readsColumn(row, source, arm, loop.body, params, candidate)) return;

    if (helper) {
      // Copy just this call. Other callers still compute the whole sum.
      const n = regionSize(helper);
      if (n > Math.min(INLINE_SIZE, copyBudget)) return;
      copyBudget -= n;
      const copy = copyFlat(p, helper, params);
      row.body.splice(-1, 1, ...copy.body);
      row.yields[0] = copy.y;
    }
    const tail = row.body.at(-1)!;
    const inside = arm !== source && tail.k === 'if' ? tail.then : row;
    const step = inside.body.at(-1)!;
    if (step.k !== 'loop') return;

    const previous = b.newValue(b.typeOf(row.yields[0]));
    build.op = 'iterate';
    build.args.push(candidate.zero);
    row.params.push(previous);
    inside.body.pop();
    b.reopen(inside, () => {
      const lo = b.newValue(scalarType('integer'));
      const init = b.newValue(b.typeOf(step.outs[0]));
      b.emit({
        k: 'if',
        cond: b.op('gt', [candidate.column, step.lo], scalarType('boolean')),
        outs: [lo, init],
        then: b.region([], () => [
          candidate.column,
          // A guarded integer sum has the real lane because the over-budget
          // arm yields NaN. A successful k > 1 follows a successful k − 1.
          b.typeOf(init).lane === 'integer' &&
          b.typeOf(previous).lane === 'real'
            ? b.op('floor', [previous], scalarType('integer'))
            : previous,
        ]),
        else: b.region([], () => [step.lo, step.init[0]]),
      });
      step.lo = lo;
      step.init = [init];
      inside.body.push(step);
    });
  };

  // A lowering trial can discard a region. Visit only builds in the
  // finished program, after the original calls have passed their checks.
  const walk = (r: Region) => {
    for (const i of r.body) {
      regionsOf(i).forEach(walk);
      const candidate = candidates.get(i);
      if (candidate && i.k === 'region') carry(i, candidate);
    }
  };
  p.functions.forEach((f) => walk(f.body));
}
