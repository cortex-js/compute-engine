/**
 * Prove that a list that a loop makes longer can keep one array, on the
 * final IR, after sharing and hoisting. `out = [...out, v]` is a build of
 * `length(out) + 1` elements whose first ones are those of `out`: a copy of
 * the list at each pass. When nothing reads the old list after the build, the
 * build is a push on the array of the old list.
 *
 * In the IR a list never changes, and another name of a list is the same
 * value. The owners are the values that have the array in turn: the carried
 * parameter, then the result of each append, `if` and inner loop on the way to
 * the value of the next pass. `owner` below is the one that has the array at a
 * point of the printed code.
 */
import type { Effects } from './effects.js';
import {
  argsOf,
  outsOf,
  regionsOf,
  type Instr,
  type Lane,
  type Program,
  type Region,
  type UseIndex,
  type V,
} from './ir.js';

type Loop = Instr & { k: 'loop' };

export type AppendStep = {
  /** The list before the append, and its length. */
  list: V;
  length: V;
  /** The region of the element at `index`, from 0 in the new list. */
  index: V;
  tail: Region;
  /** A list literal whose `width` elements are the elements added. */
  literal?: { list: V; width: number };
};

export type AppendPlan = {
  steps: ReadonlyMap<Instr, AppendStep>;
  /** The carried positions of the inner loops that use the same array. */
  inner: ReadonlyMap<Loop, number>;
  /** The reads whose value a later append would change: the printer names
   *  each one where it stands, before the append. */
  reads: ReadonlySet<V>;
};

/** A read of one element: its value can be a row, which no append changes. */
const ELEMENT_READS = new Set([
  'elem',
  'text.elem',
  'at',
  'atu',
  'atp',
  'atrow',
]);
/** The lanes of a scalar that cannot hold the list it was computed from. */
const VALUES = new Set<Lane>([
  'integer',
  'real',
  'boolean',
  'complex',
  'string',
]);
/** The most elements of a literal that are the operands of one push. */
const MAX_PUSH = 16;

/** The plan of the list at the carried position `at` of `loop`. */
export function appendPlan(
  loop: Loop,
  at: number,
  p: Program,
  { def, uses }: UseIndex,
  fx: Effects
): AppendPlan | undefined {
  const lengthOf = (v: V): V | undefined => {
    const n = p.types[v].shape[0];
    return typeof n === 'object' ? n.v : undefined;
  };
  const serial = (i: Loop) => !i.parallel && i.window === undefined;
  if (!serial(loop) || lengthOf(loop.outs[at]) === undefined) return undefined;

  const op = (i: Instr | undefined, name: string) =>
    i?.k === 'op' && i.op === name ? i : undefined;

  /** Whether the sum `i` is `n + m`, or `n + m + … + k`. */
  const startsWith = (i: Instr & { k: 'op' }, n: V): boolean => {
    for (let sum: typeof i | undefined = i; sum;) {
      if (sum.args[0] === n) return true;
      sum = op(def.get(sum.args[0]), 'add.int');
    }
    return false;
  };

  /** The build of `joined()` (`lower-lists.ts`) whose first part is a list:
   *  `j < n ? list[j] : tail(j)`, of `n + count` elements, or `n` and the
   *  length of each part after the list. */
  const append = (i: Instr): AppendStep | undefined => {
    if (i.k !== 'region' || i.op !== 'build') return undefined;
    const r = i.regions[0];
    const index = r.params[0];
    const [first, branch] = r.body;
    const test = op(first, 'lt');
    if (
      r.body.length !== 2 ||
      test === undefined ||
      test.args[0] !== index ||
      // The printer writes no test: the tail must not read it.
      uses.get(test.out) !== 1 ||
      branch.k !== 'if' ||
      branch.cond !== test.out ||
      branch.outs.length !== 1 ||
      branch.outs[0] !== r.yields[0] ||
      branch.then.body.length !== 1
    )
      return undefined;
    const head = op(branch.then.body[0], 'elem');
    const length = test.args[1];
    const size = op(def.get(i.args[0]), 'add.int');
    if (
      head === undefined ||
      head.out !== branch.then.yields[0] ||
      head.args[1] !== index ||
      lengthOf(head.args[0]) !== length ||
      size === undefined ||
      !startsWith(size, length)
    )
      return undefined;
    const tail = branch.else;
    const step = { list: head.args[0], length, index, tail };
    // `[...list, a, b]`: the tail reads a literal at `index - n`.
    const offset = op(tail.body[0], 'sub.int');
    const read = op(tail.body[1], 'elem');
    const literal = read && def.get(read.args[0]);
    const width = def.get(size.args[1]);
    return tail.body.length === 2 &&
      offset?.args[0] === index &&
      offset.args[1] === length &&
      read?.args[1] === offset.out &&
      read.out === tail.yields[0] &&
      literal?.k === 'list' &&
      literal.args.length <= MAX_PUSH &&
      size.args[0] === length &&
      width?.k === 'const' &&
      width.value.value === literal.args.length
      ? { ...step, literal: { list: literal.out, width: literal.args.length } }
      : step;
  };

  // The owners, from the value of the next pass back. A value that is made in
  // another way stops here, and the walk below then refuses it.
  const steps = new Map<Instr, AppendStep>();
  const links = new Map<Instr, number>();
  const owners = new Set<V>();
  const collect = (v: V): void => {
    if (owners.has(v)) return;
    owners.add(v);
    const i = def.get(v);
    if (i === undefined) return;
    const k = outsOf(i).indexOf(v);
    if (i.k === 'if') {
      links.set(i, k);
      collect(i.then.yields[k]);
      collect(i.else.yields[k]);
    } else if (i.k === 'loop') {
      links.set(i, k);
      collect(i.init[k]);
      collect(i.body.params[k + 1]);
      collect(i.body.yields[k]);
    } else {
      const step = append(i);
      if (step === undefined) return;
      steps.set(i, step);
      collect(step.list);
    }
  };
  const start = loop.body.params[at + 1];
  collect(start);
  collect(loop.body.yields[at]);
  if (steps.size === 0) return undefined;

  const reads = new Set<V>();
  const none = (vs: readonly V[], except = -1) =>
    vs.every((v, k) => k === except || !owners.has(v));

  /** Whether `i`, not an append, only reads the array of `owner`, and keeps
   *  no reference to it. `growing`: it runs while the array gets longer, so
   *  only a read at an index of the old list is admitted. */
  const readsOnly = (i: Instr, owner: V, growing: boolean): boolean => {
    if (!none(argsOf(i))) {
      if (argsOf(i).some((v) => owners.has(v) && v !== owner)) return false;
      if (i.k !== 'op' && i.k !== 'call') return false;
      if (fx.of(i) === 'effectful') return false;
      const elem = i.k === 'op' && (i.op === 'elem' || i.op === 'text.elem');
      if (growing && !elem) return false;
      if (
        !(i.k === 'op' && ELEMENT_READS.has(i.op)) &&
        !outsOf(i).every(
          (v) => p.types[v].shape.length === 0 && VALUES.has(p.types[v].lane)
        )
      )
        return false;
      if (!elem) outsOf(i).forEach((v) => reads.add(v));
    }
    return regionsOf(i).every((r) => quiet(r, owner, growing));
  };
  const quiet = (r: Region, owner: V, growing: boolean): boolean =>
    none(r.yields) && r.body.every((i) => readsOnly(i, owner, growing));

  /** The owner after `r`, which starts with `owner`; `undefined` when a read
   *  could see an append that comes after the list it names. */
  const walk = (r: Region, start: V, k: number): V | undefined => {
    let owner = start;
    for (const i of r.body) {
      const step = steps.get(i);
      const link = links.get(i);
      if (step !== undefined) {
        if (step.list !== owner || !none(argsOf(i))) return undefined;
        if (!quiet(step.tail, owner, true)) return undefined;
        owner = outsOf(i)[0];
      } else if (i.k === 'if' && link !== undefined) {
        if (owners.has(i.cond)) return undefined;
        for (const arm of [i.then, i.else])
          if (walk(arm, owner, link) === undefined) return undefined;
        owner = i.outs[link];
      } else if (i.k === 'loop' && link !== undefined) {
        if (!serial(i) || i.init[link] !== owner) return undefined;
        if (!none(i.init, link)) return undefined;
        if (walk(i.body, i.body.params[link + 1], link) === undefined)
          return undefined;
        owner = i.outs[link];
      } else if (!readsOnly(i, owner, false)) return undefined;
    }
    return r.yields[k] === owner && none(r.yields, k) ? owner : undefined;
  };
  if (walk(loop.body, start, at) === undefined) return undefined;

  const inner = new Map<Loop, number>();
  for (const [i, k] of links) if (i.k === 'loop') inner.set(i, k);
  return { steps, inner, reads };
}
