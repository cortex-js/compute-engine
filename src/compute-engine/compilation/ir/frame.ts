/** Variation across a host batch and the explicit loops inside it.
 * A mask answers where a value varies. Its ordered recipe also answers
 * whether two callers supply the *same* invariant value. Missing facts
 * are barriers, including every loop carry and every branch join. */
import {
  entryOf,
  motionInputs,
  recursiveFunctions,
  regionsOf,
  type Instr,
  type IRFunction,
  type IRType,
  type Literal,
  type Program,
  type Region,
  type V,
} from './ir.js';
import { effects, effectTrace, sameTrace } from './effects.js';
import { OPERATORS, type OperatorRow } from './operators.js';
import { verify, SliceInternalError } from './verify.js';

const SAMPLE = 1;
const FIXED = 2;
// Keep masks in one word and bound both the code and the scratch space.
const MAX_AXES = 28;
const MAX_VALUES = 16384;
const MAX_SLOTS = 256;
const MAX_ELEMENTS = 16384;
const MAX_TRIPS = 1024;

type Axis = {
  index: V;
  lo: number;
  hi: number;
  bounded: boolean;
  loop: Extract<Instr, { k: 'loop' }>;
};
type Recipe =
  | { name: string }
  | { index: V }
  | { literal: Literal }
  | { op: string; args: FrameNode[] };
export type FrameNode = Recipe & { id: number; deps: number };
type Slot = { op: string; offset: number; axis?: Axis };
export type FramePlan = {
  p: Program;
  rows: OperatorRow[];
  nodes: FrameNode[];
  slots: Map<FrameNode, Slot>;
  size: number;
};

// Speculation requires a total scalar operation with the target's ordinary
// rounding. No host reads, discharges of missing values or checked kernels.
const supported = new Set([
  'add',
  'sub',
  'mul',
  'div',
  'div.q',
  'neg',
  'add.int',
  'sub.int',
  'mul.int',
  'neg.int',
  'sin',
  'cos',
  'sqrt',
  'abs',
  'exp',
  'ln',
  'acos',
  'emin',
  'emax',
]);
function scalar(t: IRType): boolean {
  return (
    (t.lane === 'real' || t.lane === 'integer') &&
    !t.shape.length &&
    !t.mayMiss &&
    !t.opaque &&
    !t.engine
  );
}

export function analyzeVariation(
  p: Program,
  names: ReadonlySet<string>,
  rows: readonly OperatorRow[] = OPERATORS
) {
  const entry = entryOf(p);
  if (
    p.arrays ||
    p.assigns?.length ||
    p.hosts?.length ||
    p.record ||
    entry.literal ||
    entry.partOf ||
    recursiveFunctions(p.functions).size
  )
    return undefined;
  const functions = new Map(p.functions.map((f) => [f.name, f]));
  const fx = effects(p, rows);
  const nodes = new Map<string, FrameNode>();
  const values = new Map<V, FrameNode>();
  const axes = new Map<number, Axis>();
  function intern(key: string, deps: number, recipe: Recipe): FrameNode {
    const prior = nodes.get(key);
    if (prior) return prior;
    const node = { id: nodes.size, deps, ...recipe };
    nodes.set(key, node);
    return node;
  }

  // Reverse postorder makes every incoming edge known before a parameter
  // is classified, even when a call is nested in a conditional.
  const seen = new Set<IRFunction>();
  const order: IRFunction[] = [];
  function visit(f: IRFunction) {
    if (seen.has(f)) return;
    seen.add(f);
    function walk(r: Region) {
      for (const i of r.body) {
        if (i.k === 'call') visit(functions.get(i.fn)!);
        regionsOf(i).forEach(walk);
      }
    }
    walk(f.body);
    order.push(f);
  }
  visit(entry);
  const incoming = new Map<IRFunction, (FrameNode | undefined)[]>();
  incoming.set(
    entry,
    entry.body.params.map((v, j) => {
      if (!scalar(p.types[v]) || entry.lengthOf[j]) return undefined;
      const name = entry.paramNames[j];
      return intern('input' + v, names.has(name) ? FIXED : SAMPLE, { name });
    })
  );
  function bound(v: V): number {
    const n = values.get(v);
    return n && 'literal' in n && typeof n.literal.value === 'number'
      ? n.literal.value
      : NaN;
  }
  function scan(r: Region) {
    for (const i of r.body) {
      if (i.k === 'call') {
        const callee = functions.get(i.fn)!;
        const prior = incoming.get(callee);
        incoming.set(
          callee,
          i.args.map((v, k) => {
            const a = values.get(v);
            // The caller's induction variable has no name in the callee.
            return a && !(a.deps & ~FIXED) && (!prior || prior[k] === a)
              ? a
              : undefined;
          })
        );
      } else if (i.k === 'loop' && axes.size < MAX_AXES) {
        const bit = 4 << axes.size;
        const index = i.body.params[0];
        const lo = bound(i.lo),
          hi = bound(i.hi);
        const bounded =
          !i.parallel &&
          !i.window &&
          !i.passes &&
          i.exit === undefined &&
          Number.isSafeInteger(lo) &&
          Number.isSafeInteger(hi) &&
          !Object.is(lo, -0) &&
          hi < Number.MAX_SAFE_INTEGER &&
          hi >= lo &&
          hi - lo < MAX_TRIPS;
        axes.set(bit, { index, lo, hi, bounded, loop: i });
        values.set(index, intern('index' + index, bit, { index }));
      } else if (
        i.k === 'const' &&
        scalar(p.types[i.out]) &&
        typeof i.value.value === 'number' &&
        Number.isFinite(i.value.value)
      ) {
        const x = i.value.value;
        const key = i.value.lane + (Object.is(x, -0) ? '-0' : x);
        values.set(i.out, intern(key, 0, { literal: i.value }));
      } else if (
        i.k === 'op' &&
        supported.has(i.op) &&
        scalar(p.types[i.out]) &&
        fx.speculatable(i)
      ) {
        const args = i.args.map((v) => values.get(v));
        if (args.every((a): a is FrameNode => a !== undefined)) {
          const deps = args.reduce((mask, a) => mask | a.deps, 0);
          const key = [
            i.op,
            p.types[i.out].lane,
            ...args.map((a) => a.id),
          ].join(':');
          values.set(i.out, intern(key, deps, { op: i.op, args }));
        }
      }
      regionsOf(i).forEach(scan);
    }
  }
  for (const f of order.reverse()) {
    f.body.params.forEach((v, j) => {
      const arg = incoming.get(f)![j];
      if (arg && scalar(p.types[v])) values.set(v, arg);
    });
    scan(f.body);
  }
  return { values, axes, nodes: [...nodes.values()] };
}

/** Split an optimized number-mode program without changing the scalar
 * artifact. Keep only the roots observable from the residual program.
 * A single static index permits tabulation even though ordinary LICM
 * cannot move the expression to the loop preheader. */
export function splitFrame(
  original: Program,
  names: readonly string[],
  rows: readonly OperatorRow[] = OPERATORS,
  tables = true
): FramePlan | undefined {
  if (
    original.types.length > MAX_VALUES ||
    original.hosts?.length ||
    original.arrays ||
    original.record ||
    original.assigns?.length ||
    original.types.some((t) => t.shape.some((d) => typeof d !== 'number'))
  )
    return undefined;
  const p = { ...original, functions: structuredClone(original.functions) };
  const analysis = analyzeVariation(p, new Set(names), rows);
  if (!analysis) return undefined;
  const { values, axes, nodes } = analysis;
  const ids = new Map<Region, number>();
  const before = effectTrace(p, rows, ids);
  const slots = new Map<FrameNode, Slot>();
  const live = new Set<V>();
  const extended = [...rows];
  let size = 0;
  function rewrite(r: Region): boolean {
    const kept: Instr[] = [];
    for (const i of r.body.slice().reverse()) {
      const n = (i.k === 'const' || i.k === 'op') && values.get(i.out);
      if (n && 'out' in i && !live.has(i.out)) continue;
      if (i.k === 'op' && n && !(n.deps & SAMPLE)) {
        const axis = axes.get(n.deps & ~FIXED);
        if (n.deps === FIXED || (tables && axis?.bounded)) {
          let slot = slots.get(n);
          if (!slot) {
            const op = 'prepared' + slots.size;
            slot = { op, offset: size, axis };
            slots.set(n, slot);
            size += axis ? axis.hi - axis.lo + 1 : 1;
            if (size > MAX_ELEMENTS || slots.size > MAX_SLOTS) return false;
            extended.push({
              arity: axis ? 1 : 0,
              threads: false,
              effect: 'pure',
              signatures: [[axis ? ['integer'] : [], p.types[i.out].lane, op]],
            });
          }
          i.op = slot.op;
          i.args = axis ? [axis.index] : [];
        }
      }
      kept.push(i);
      // A prepared read now depends on its index alone. Mark child
      // yields before visiting their definitions in reverse order.
      motionInputs(p, i).forEach((v) => live.add(v));
      if (!regionsOf(i).every(rewrite)) return false;
    }
    r.body = kept.reverse();
    return true;
  }
  for (const f of p.functions) {
    f.body.yields.forEach((v) => live.add(v));
    if (!rewrite(f.body)) return undefined;
  }
  if (!size) return undefined;
  verify(p, extended);
  if (!sameTrace(before, effectTrace(p, extended, ids)))
    throw new SliceInternalError('Frame preparation changed the effect trace');
  const needed = new Set(slots.keys());
  for (const n of nodes.slice().reverse())
    if (needed.has(n) && 'args' in n) for (const a of n.args) needed.add(a);
  return {
    p,
    rows: extended,
    slots,
    size,
    nodes: nodes.filter((n) => needed.has(n)),
  };
}
