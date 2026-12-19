import { useIndex } from '../../src/compute-engine/compilation/ir/ir.ts';

// Count every use, including returns, loop carries and arguments to calls.
// A maker may occur more than once after inlining. Every occurrence must pass.
export function privateFills(program) {
  const { uses, def } = useIndex(program);
  const direct = new Map();
  const candidates = new Set(), excluded = new Set();
  for (const i of def.values()) {
    if (i.k !== 'op' || !['arr.len', 'arr.get', 'arr.set'].includes(i.op)) continue;
    const a = i.args[0];
    direct.set(a, (direct.get(a) ?? 0) + 1);
  }
  for (const i of def.values()) {
    if (i.k !== 'op' || i.op !== 'arr.from.fill') continue;
    const [fill, , site] = i.args;
    const key = def.get(site)?.value?.value;
    if (!Number.isInteger(key)) return new Set();
    if (program.types[i.out].array?.cell === 'real' &&
        Object.is(def.get(fill)?.value?.value, 0) &&
        direct.get(i.out) === uses.get(i.out))
      candidates.add(key);
    else excluded.add(key);
  }
  for (const k of excluded) candidates.delete(k);
  return candidates;
}

// Private benchmark runner only. Keep the JS printer's cell representation.
// The usual maker still handles hooks installed after compilation and budgets.
export function localMaker(ce, original) {
  return (x, n) => {
    if (ce.arrayAllocation !== undefined || ce.arrayCreated !== undefined ||
        ce._allocationFrame !== undefined || !Object.is(x, 0) ||
        !Number.isInteger(n) || n < 1 || n > 2**28)
      return original(x, n);
    return { _cells: new Float64Array(n), _count: n, _version: 0 };
  };
}
