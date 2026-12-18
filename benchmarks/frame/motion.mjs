import { regionsOf } from '../../src/compute-engine/compilation/ir/ir.ts';

// Keep the experimental local LICM control on the same analysis as broadcast.
export { analyzeVariation as analyze, splitFrame as split } from '../../src/compute-engine/compilation/ir/frame.ts';

// Exercise the same query for local LICM. Only move direct scalar operations
// whose operands dominate the insertion point. CE already does this and more.
export function localMotion(p, analysis) {
  for (const [bit, {loop}] of [...analysis.axes].reverse()) {
    const local = new Set(loop.body.params);
    const moved = [];
    loop.body.body = loop.body.body.filter(i => {
      const node = analysis.values.get(i.out);
      if (i.k === 'op' && node && !(node.deps & bit) && !i.args.some(v => local.has(v))) {
        moved.push(i);
        return false;
      }
      for (const v of i.outs ?? [i.out]) local.add(v);
      return true;
    });
    function insert(r) {
      const k = r.body.indexOf(loop);
      if (k >= 0) r.body.splice(k, 0, ...moved);
      else for (const i of r.body) regionsOf(i).forEach(insert);
    }
    if (moved.length) for (const f of p.functions) insert(f.body);
  }
}
