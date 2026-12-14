/**
 * Prove a private prefix update on the final IR, after sharing and
 * hoisting. A fold carries the length and the list. Each path ends in
 * Join(prefix, tail). Storage is reversed, so a prefix update leaves
 * the tail in place. A matched Take and Drop may also consume cells
 * from the other end.
 */
import type { Instr, Program, Region, UseIndex, V } from './ir.js';

export type PrefixUpdate = {
  stack: V;
  prefix: V;
  width: number;
  kept: V;
  /** Fixed cells still to remove after building the prefix. */
  drop: number;
};

export function prefixPlan(
  loop: Instr & { k: 'loop' },
  p: Program,
  { def, uses }: UseIndex
) {
  if (
    loop.outs.length !== 2 ||
    loop.passes ||
    loop.parallel ||
    loop.exit !== undefined ||
    loop.window
  )
    return;
  const [, length, stack] = loop.body.params;
  const t = p.types[stack];
  const n = t.shape[0];
  if (
    t.shape.length !== 1 ||
    typeof n === 'number' ||
    n.v !== length ||
    !['integer', 'real', 'held'].includes(t.lane)
  )
    return;

  const constant = (v: V) => {
    const i = def.get(v);
    if (i?.k === 'const' && typeof i.value.value === 'number')
      return i.value.value;
    return undefined;
  };
  const op = (i: Instr | undefined, name: string) =>
    i?.k === 'op' && i.op === name ? i : undefined;
  const steps = new Map<Instr, PrefixUpdate | null>();
  let reads = 0;
  let indexed = false;
  // The element read of a matched Take and its zero-based start.
  const takes = new Map<V, V>();

  // A slice is a local, single-use build reading source[j + offset]
  // or source[offset + j]. Check every instruction before erasing it.
  function slice(v: V, arm: Region) {
    const i = def.get(v);
    if (
      i?.k !== 'region' ||
      i.op !== 'build' ||
      !arm.body.includes(i) ||
      uses.get(v) !== 1
    )
      return;
    const r = i.regions[0];
    const add = op(r.body[0], 'add.int');
    const read = op(r.body[1], 'elem');
    if (
      r.body.length !== 2 ||
      !add ||
      !read ||
      read.out !== r.yields[0] ||
      read.args[1] !== add.out
    )
      return;

    return { i, add, source: read.args[0], j: r.params[0] };
  }

  function signedSlice(v: V, arm: Region, test: 'lt' | 'ge') {
    const part = slice(v, arm);
    if (!part || part.source !== stack || part.add.args[1] !== part.j)
      return;
    const { i, add } = part;
    // start = (d < 0 for Take, d >= 0 for Drop) ? length - size : 0.
    const start = add.args[0];
    const choice = def.get(start);
    if (choice?.k !== 'if' || choice.outs.length !== 1) return;
    const cond = op(def.get(choice.cond), test);
    const offset = op(def.get(choice.then.yields[0]), 'sub.int');
    const size = i.args[0];
    if (
      !cond ||
      constant(cond.args[1]) !== 0 ||
      constant(choice.else.yields[0]) !== 0 ||
      offset?.args[0] !== length ||
      offset.args[1] !== size
    )
      return;
    return { i, start, size, count: cond.args[0] };
  }

  // Keep the Take build and its deadline checks. The Drop build
  // needs only its existing start and length. Require the same count.
  function partition(child: V, rest: V, kept: V, arm: Region) {
    const take = signedSlice(child, arm, 'lt');
    const drop = signedSlice(rest, arm, 'ge');
    if (!take || !drop || drop.size !== kept || take.count !== drop.count)
      return;
    // Take has min(abs(d), length) cells, Drop max(length - abs(d), 0).
    const min = op(def.get(take.size), 'min.int');
    const max = op(def.get(kept), 'max.int');
    if (!min || !max || min.args[1] !== length || constant(max.args[1]) !== 0)
      return;
    const abs = op(def.get(min.args[0]), 'abs.int');
    const sub = op(def.get(max.args[0]), 'sub.int');
    if (
      !abs ||
      abs.args[0] !== take.count ||
      sub?.args[0] !== length ||
      sub.args[1] !== abs.out
    )
      return;
    steps.set(drop.i, null);
    takes.set(take.i.regions[0].yields[0], take.start);
    reads += 2;
    // Take now consumes the prefix as it reads it. A suffix removal
    // needs only the new logical length. Neither leaves a fixed drop.
    return 0;
  }

  // Rest(a) indexes a at j+1. Drop(a,k) indexes it at (n-kept)+j.
  // Both build max(n-k,0) cells. A shared slice cannot be erased.
  function tail(v: V, count: V, arm: Region): number | undefined {
    let drop = 0;
    while (v !== stack) {
      const part = slice(v, arm);
      if (!part || part.i.args[0] !== count) return undefined;
      const { i, add, j, source } = part;
      const max = op(def.get(count), 'max.int');
      if (!max || constant(max.args[1]) !== 0) return undefined;
      const sub = op(def.get(max.args[0]), 'sub.int');
      if (!sub) return undefined;
      const k = constant(sub.args[1]);
      if (k === undefined || !Number.isSafeInteger(k) || k < 0)
        return undefined;
      const offset = op(def.get(add.args[0]), 'sub.int');
      if (
        !(add.args[0] === j && constant(add.args[1]) === k) &&
        !(
          add.args[1] === j &&
          offset?.args[0] === sub.args[0] &&
          offset.args[1] === count
        )
      )
        return undefined;
      drop += k;
      steps.set(i, null);
      count = sub.args[0];
      v = source;
    }
    reads++;
    return count === length ? drop : undefined;
  }

  function path(r: Region): boolean {
    const [size, list] = r.yields;
    const last = r.body.at(-1);
    for (const i of r.body)
      if (
        i.k === 'op' &&
        (i.op === 'at' || i.op === 'atu') &&
        i.args[0] === stack
      ) {
        indexed = true;
        reads++;
      }
    if (last?.k === 'if')
      return (
        last.outs.length === 2 &&
        last.outs[0] === size &&
        last.outs[1] === list &&
        path(last.then) &&
        path(last.else)
      );

    // The exact two-part build of joined(): j < m ? prefix[j] : tail[j-m].
    // Check every instruction in the regions we will omit.
    if (
      last?.k !== 'region' ||
      last.op !== 'build' ||
      last.outs[0] !== list ||
      last.args[0] !== size
    )
      return false;
    const sum = op(def.get(size), 'add.int');
    const build = last.regions[0];
    const j = build.params[0];
    const test = op(build.body[0], 'lt');
    const branch = build.body[1];
    if (
      !sum ||
      build.body.length !== 2 ||
      !test ||
      test.args[0] !== j ||
      test.args[1] !== sum.args[0] ||
      branch?.k !== 'if' ||
      branch.cond !== test.out ||
      branch.outs.length !== 1 ||
      branch.outs[0] !== build.yields[0]
    )
      return false;
    const head = op(branch.then.body[0], 'elem');
    const index = op(branch.else.body[0], 'sub.int');
    const rest = op(branch.else.body[1], 'elem');
    if (
      branch.then.body.length !== 1 ||
      branch.else.body.length !== 2 ||
      !head ||
      head.out !== branch.then.yields[0] ||
      head.args[1] !== j ||
      !index ||
      index.args[0] !== j ||
      index.args[1] !== sum.args[0] ||
      !rest ||
      rest.out !== branch.else.yields[0] ||
      rest.args[1] !== index.out
    )
      return false;
    const prefix = head.args[0];
    const width = constant(sum.args[0]);
    const literal = def.get(prefix);
    const kept = sum.args[1];
    if (
      literal?.k !== 'list' ||
      width !== literal.args.length ||
      width < 1 ||
      // Bound the amount of unrolled code for the push.
      width > 16
    )
      return false;
    let drop: number | undefined;
    if (t.lane === 'held' && width === 1)
      drop = partition(literal.args[0], rest.args[0], kept, r);
    drop ??= tail(rest.args[0], kept, r);
    if (drop === undefined) return false;
    steps.set(last, { stack, prefix, width, kept, drop });
    return true;
  }

  // useIndex counts yields too. Storing the old list as a child, even
  // inside a nested constructor, adds a read that we did not account for.
  if (!path(loop.body) || reads !== uses.get(stack)) return;
  // Negative counts leave unused cells before the live suffix. Only
  // Take reads that suffix by index. A normal At would see stale cells.
  if (takes.size > 0) {
    if (indexed) return;
    for (const step of steps.values())
      if (step && step.drop !== 0) return;
  }
  return { steps, takes };
}
