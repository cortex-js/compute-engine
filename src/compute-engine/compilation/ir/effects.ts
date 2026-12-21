/**
 * The effect classes of the slice IR, and the one set of eligibility
 * queries that the lowering, the passes and the printers ask.
 *
 * - `pure`: no effect and no failure; may be merged, removed, moved,
 *   folded, and evaluated in a region where it was not written.
 * - `may-fail`: can throw or not terminate (a loop over too many
 *   iterations); may be removed when its value is not read, but is not
 *   merged, folded, moved or evaluated where it was not written. One
 *   exception, in `cse`: a call of a function that is not `effectful`
 *   (also one on a cycle of calls) is merged with an earlier visible call
 *   of the same arguments, which failed if this one would; and so is an
 *   instruction with regions that is not `effectful`, with an earlier
 *   visible equal one.
 * - `effectful`: changes or reads state; is evaluated exactly once per
 *   evaluation that the program asks for, in program order.
 *
 * The effect of an operation is its row's (in the bigint mode, the rows of
 * `bigintRows()`, where an operation that can throw is `may-fail`, and one
 * that fails only at a zero divisor is `pure` where the divisor is a
 * constant other than 0); of a region, the largest of its
 * row and its body; of a call, its callee's. The effects of the functions
 * are the least fixed point over the call graph from `pure`, and from
 * `may-fail` for a function on a cycle of calls (each round only raises an
 * effect, so it ends). A recursive function may not terminate, so it is at
 * least `may-fail`, and so is its caller: a guarded recursive call is not
 * evaluated before its guard.
 */

import {
  outsOf,
  recursiveFunctions,
  regionsOf,
  type Constant,
  type IRFunction,
  type Instr,
  type Program,
  type Region,
  type V,
} from './ir.js';
import {
  regionRow,
  rowOfOp,
  type Effect,
  type OperatorRow,
} from './operators.js';

export type { Effect };

const RANK: Record<Effect, number> = {
  'pure': 0,
  'may-fail': 1,
  'effectful': 2,
};

function maxEffect(a: Effect, b: Effect): Effect {
  return RANK[a] >= RANK[b] ? a : b;
}

/** The constant value of a value, where it is one. */
type Constants = (v: V) => Constant | undefined;

/**
 * The instruction's own effect. During lowering the builder has already
 * counted every instruction in its child regions. A host call has no row
 * until after lowering and must be treated as effectful. An operation of a
 * row's `failsAtZero` whose operand there is a constant other than 0 is
 * `pure`.
 */
export function ownEffect(
  rows: readonly OperatorRow[],
  i: Instr,
  fn: (name: string) => Effect,
  constant?: Constants
): Effect {
  switch (i.k) {
    case 'op': {
      const row = rowOfOp(rows, i.op)?.row;
      const k = row?.failsAtZero?.[i.op];
      if (k !== undefined && constant !== undefined) {
        const c = constant(i.args[k]);
        if (
          (typeof c === 'number' && c !== 0 && Number.isInteger(c)) ||
          (typeof c === 'bigint' && c !== 0n)
        )
          return 'pure';
      }
      return row?.effect ?? 'effectful';
    }
    case 'call':
      return fn(i.fn);
    case 'loop':
      // A loop of too many iterations fails (the trip count).
      return 'may-fail';
    case 'region':
      return regionRow(i.op)?.effect ?? 'effectful';
    default:
      return 'pure';
  }
}

/** The effect of `i`, given the effect of each function. */
function instrEffect(
  rows: readonly OperatorRow[],
  i: Instr,
  fn: (name: string) => Effect,
  memo?: RegionMemo,
  constant?: Constants
): Effect {
  return regionsOf(i).reduce<Effect>(
    (e, r) => maxEffect(e, regionEffect(rows, r, fn, memo, constant)),
    ownEffect(rows, i, fn, constant)
  );
}

/** The effect of each region of one `effects()` query, with the body it
 *  was computed from: a region whose body changed is computed again. */
type RegionMemo = Map<
  Region,
  { body: Instr[]; length: number; effect: Effect }
>;

function regionEffect(
  rows: readonly OperatorRow[],
  r: Region,
  fn: (name: string) => Effect,
  memo?: RegionMemo,
  constant?: Constants
): Effect {
  const known = memo?.get(r);
  if (known?.body === r.body && known.length === r.body.length)
    return known.effect;
  const effect = r.body.reduce<Effect>(
    (e, i) => maxEffect(e, instrEffect(rows, i, fn, memo, constant)),
    'pure'
  );
  memo?.set(r, { body: r.body, length: r.body.length, effect });
  return effect;
}

/** The effect of each function of `functions`: the least fixed point, at
 *  least `may-fail` for a recursive function. A function that is not in
 *  the list is effectful. */
export function functionEffects(
  rows: readonly OperatorRow[],
  functions: readonly IRFunction[],
  constant?: Constants
): Map<string, Effect> {
  const effects = new Map<string, Effect>();
  const cyclic = recursiveFunctions(functions);
  const floor = (name: string): Effect =>
    cyclic.has(name) ? 'may-fail' : 'pure';
  for (const f of functions) effects.set(f.name, floor(f.name));
  const fn = (name: string) => effects.get(name) ?? 'effectful';
  for (let changed = true; changed;) {
    changed = false;
    for (const f of functions) {
      const e = maxEffect(
        floor(f.name),
        regionEffect(rows, f.body, fn, undefined, constant)
      );
      if (e !== effects.get(f.name)) {
        effects.set(f.name, e);
        changed = true;
      }
    }
  }
  return effects;
}

export type Effects = {
  of(i: Instr): Effect;
  /** Two such instructions with the same operands give one value. */
  mergeable(i: Instr): boolean;
  /** The instruction can be removed when its values are not read. */
  removable(i: Instr): boolean;
  /** A pure value can be evaluated after `i` instead of before it. */
  crossable(i: Instr): boolean;
  /** The instruction can be evaluated where the program did not ask for
   *  it (out of an arm, before a condition). */
  speculatable(i: Instr): boolean;
};

export function effects(p: Program, rows: readonly OperatorRow[]): Effects {
  const constant = rows.some((r) => r.failsAtZero !== undefined)
    ? constantsOf(p)
    : undefined;
  const fns = functionEffects(rows, p.functions, constant);
  const memo: RegionMemo = new Map();
  const callee = (name: string) => fns.get(name) ?? 'effectful';
  const of = (i: Instr) => instrEffect(rows, i, callee, memo, constant);
  return {
    of,
    mergeable: (i) => of(i) === 'pure',
    removable: (i) => of(i) !== 'effectful',
    crossable: (i) => of(i) !== 'effectful',
    speculatable: (i) => of(i) === 'pure',
  };
}

/** The constant value of each value of `p` that a `const` defines. */
function constantsOf(p: Program): Constants {
  const values = new Map<V, Constant>();
  const walk = (r: Region): void =>
    r.body.forEach((i) => {
      if (i.k === 'const') values.set(i.out, i.value.value);
      regionsOf(i).forEach(walk);
    });
  p.functions.forEach((f) => walk(f.body));
  return (v) => values.get(v);
}

export type TraceEntry = {
  region: number;
  name: string;
  args: V[];
  outs: V[];
};

/** The effectful instructions of `p` in order, each with its operands, its
 *  results (two draws in one region differ by their results) and the
 *  region that holds it (an id per region object, from `ids`). */
export function effectTrace(
  p: Program,
  rows: readonly OperatorRow[],
  ids: Map<Region, number>
): TraceEntry[] {
  const fx = effects(p, rows);
  const id = (r: Region) => {
    if (!ids.has(r)) ids.set(r, ids.size);
    return ids.get(r)!;
  };
  const out: TraceEntry[] = [];
  const walk = (r: Region) => {
    for (const i of r.body) {
      if (
        fx.of(i) === 'effectful' &&
        (i.k === 'op' || i.k === 'call' || i.k === 'region')
      ) {
        const name = i.k === 'call' ? `call ${i.fn}` : i.op;
        out.push({ region: id(r), name, args: i.args, outs: outsOf(i) });
      }
      regionsOf(i).forEach(walk);
    }
  };
  p.functions.forEach((f) => walk(f.body));
  return out;
}

/** Whether the trace `after` is `before` with its operands renamed by
 *  `resolve` (and in the same regions, when `before` names them). */
export function sameTrace(
  before: readonly (Omit<TraceEntry, 'region'> & { region?: number })[],
  after: readonly TraceEntry[],
  resolve: (v: V) => V = (v) => v
): boolean {
  return (
    before.length === after.length &&
    before.every(
      (x, k) =>
        (x.region === undefined || x.region === after[k].region) &&
        x.name === after[k].name &&
        x.args.length === after[k].args.length &&
        x.args.every((a, j) => resolve(a) === after[k].args[j]) &&
        x.outs.length === after[k].outs.length &&
        x.outs.every((a, j) => resolve(a) === after[k].outs[j])
    )
  );
}
