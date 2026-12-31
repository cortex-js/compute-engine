/**
 * The option `sampled` of `compile()`: the host calls the code many times
 * with new values of the sampled inputs only (`Program.sampled`), and a part
 * that depends on none of them is computed once per set of values of the
 * other inputs (README, "Sampled inputs").
 *
 * `fixedInstructions()` finds those parts, which the passes read so that
 * they merge none of them into a loop that depends on a sampled input.
 * `keptGroups()` chooses the ones that the printer keeps: each is computed
 * at its place the first time that the program reaches it, so a part under
 * a condition runs only where the condition needs it, and a failure stays
 * where it was.
 */

import {
  entryOf,
  literalKey,
  motionInputs,
  outsOf,
  recursiveFunctions,
  regionsOf,
  type Instr,
  type Program,
  type Region,
  type V,
} from './ir.js';
import type { Effects } from './effects.js';

/**
 * The instructions of `p` whose value is the same at every call that
 * changes only the sampled inputs: no effect (a draw, a call of the host),
 * and no read of a sampled input, of a parameter of an enclosing loop or
 * of a value that depends on one. A parameter of a function is such a value
 * when every call gives it one same value; not in a recursive function.
 */
export function fixedInstructions(p: Program, fx: Effects): ReadonlySet<Instr> {
  const found = new Set<Instr>();
  const sampled = p.sampled;
  if (sampled === undefined) return found;
  const entry = entryOf(p);
  // What each fixed value is: itself, the argument that a parameter always
  // has, or a constant. Two calls give one value when these are equal.
  const origin = new Map<V, V | string>();
  entry.body.params.forEach((v, k) => {
    if (!sampled.has(entry.paramNames[k])) origin.set(v, v);
  });
  const cyclic = recursiveFunctions(p.functions);
  const functions = new Map(p.functions.map((f) => [f.name, f]));
  // The arguments of each function, `undefined` for one that varies.
  const given = new Map<string, (V | string | undefined)[]>();
  /** Whether each value that `i` reads from outside is fixed. */
  const readsFixed = (i: Instr, own = new Set<V>()): boolean => {
    outsOf(i).forEach((v) => own.add(v));
    for (const r of regionsOf(i)) {
      r.params.forEach((v) => own.add(v));
      if (!r.body.every((x) => readsFixed(x, own))) return false;
    }
    return motionInputs(p, i).every((v) => own.has(v) || origin.has(v));
  };
  const walk = (r: Region): void => {
    for (const i of r.body) {
      if (fx.of(i) !== 'effectful' && readsFixed(i)) {
        found.add(i);
        for (const v of outsOf(i))
          origin.set(v, i.k === 'const' ? literalKey(i.value) : v);
      }
      if (i.k === 'call') {
        const args = i.args.map((v) => origin.get(v));
        const before = given.get(i.fn);
        given.set(
          i.fn,
          before === undefined
            ? args
            : args.map((a, k) => (a === before[k] ? a : undefined))
        );
      }
      regionsOf(i).forEach(walk);
    }
  };
  // Each function after the functions that call it.
  const order: string[] = [];
  const visit = (name: string, seen: Set<string>): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const calls = (r: Region): void =>
      r.body.forEach((i) => {
        if (i.k === 'call') visit(i.fn, seen);
        regionsOf(i).forEach(calls);
      });
    calls(functions.get(name)!.body);
    order.unshift(name);
  };
  visit(p.entry, new Set());
  for (const name of order) {
    const f = functions.get(name)!;
    if (name !== p.entry && !cyclic.has(name))
      given.get(name)?.forEach((a, k) => {
        if (a !== undefined) origin.set(f.body.params[k], a);
      });
    walk(f.body);
  }
  return found;
}

/** Instructions that the printer computes together, once for each set of
 *  values of the inputs that are not sampled. */
export type KeptGroup = {
  readonly id: number;
  readonly body: readonly Instr[];
};

/**
 * `p` with the groups of its fixed instructions that are worth keeping,
 * each by its first instruction. In each region, the fixed instructions
 * between two instructions with an effect go before the others, so that
 * they are one group. A group that holds no instruction that `costly`
 * accepts is not kept: to test that it is computed would cost as much as to
 * compute it. `p` does not change.
 *
 * `ordered` (the bigint mode, where the first failure decides the value):
 * no fixed instruction goes before another one that can fail.
 */
export function keptGroups(
  p: Program,
  fx: Effects,
  costly: (i: Instr) => boolean,
  ordered: boolean
): { program: Program; groups: ReadonlyMap<Instr, KeptGroup> } {
  const fixed = fixedInstructions(p, fx);
  const groups = new Map<Instr, KeptGroup>();
  const costs = (i: Instr): boolean =>
    costly(i) || regionsOf(i).some((r) => r.body.some(costs));
  const copy = (i: Instr): Instr => {
    if (i.k === 'if') return { ...i, then: walk(i.then), else: walk(i.else) };
    if (i.k === 'loop') return { ...i, body: walk(i.body) };
    if (i.k === 'region') return { ...i, regions: i.regions.map(walk) };
    return i;
  };
  const walk = (r: Region): Region => {
    const body: Instr[] = [];
    let own: Instr[] = [];
    let others: Instr[] = [];
    const close = () => {
      if (own.some(costs)) groups.set(own[0], { id: groups.size, body: own });
      body.push(...own, ...others);
      own = [];
      others = [];
    };
    for (const i of r.body) {
      if (fixed.has(i)) {
        own.push(i);
        continue;
      }
      others.push(copy(i));
      const effect = fx.of(i);
      if (effect === 'effectful' || (ordered && effect !== 'pure')) close();
    }
    close();
    return { ...r, body };
  };
  const functions = p.functions.map((f) => ({ ...f, body: walk(f.body) }));
  return { program: { ...p, functions }, groups };
}
