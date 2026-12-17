// Experimental pass on optimized, ordinary number-mode Programs only.
import { argsOf, regionsOf, recursiveFunctions } from '../../src/compute-engine/compilation/ir/ir.ts';
import { effects, effectTrace, sameTrace } from '../../src/compute-engine/compilation/ir/effects.ts';
import { OPERATORS } from '../../src/compute-engine/compilation/ir/operators.ts';
import { verify } from '../../src/compute-engine/compilation/ir/verify.ts';

// Purity alone says nothing about representation, cost or target rounding.
const supported = new Set([
  'add', 'sub', 'mul', 'div', 'div.q', 'neg', 'add.int', 'sub.int',
  'mul.int', 'neg.int', 'sin', 'cos', 'sqrt', 'abs', 'exp', 'ln', 'acos',
  'emin', 'emax',
]);
const sample = 1n;
const fixed = 2n;
function scalar(t) {
  return ['real', 'integer'].includes(t.lane) && !t.shape.length &&
    !t.mayMiss && !t.opaque && !t.engine;
}

// A value number identifies an ordered recipe, and its mask identifies the
// axes it reads. Unknown means a barrier even if the operands look constant.
export function analyze(p, names, rows = OPERATORS) {
  const functions = new Map(p.functions.map(f => [f.name, f]));
  const entry = functions.get(p.entry);
  if (p.arrays || p.assigns?.length || p.hosts?.length || p.record || entry.literal ||
      entry.partOf || recursiveFunctions(p.functions).size) return;
  const fx = effects(p, rows);
  const nodes = new Map(), values = new Map(), axes = new Map();
  function intern(key, deps, data) {
    if (!nodes.has(key)) nodes.set(key, {id: nodes.size, deps, ...data});
    return nodes.get(key);
  }
  const seen = new Set(), order = [];
  function visit(f) {
    if (seen.has(f)) return;
    seen.add(f);
    function walk(r) {
      for (const i of r.body) {
        if (i.k === 'call') visit(functions.get(i.fn));
        regionsOf(i).forEach(walk);
      }
    }
    walk(f.body);
    order.push(f);
  }
  visit(entry);
  const incoming = new Map([[entry, entry.body.params.map((v, j) => {
    if (!scalar(p.types[v]) || entry.lengthOf[j]) return;
    const name = entry.paramNames[j];
    return intern('input' + v, names.has(name) ? fixed : sample, {name});
  })]]);
  const get = v => values.get(v);
  function scan(r) {
    for (const i of r.body) {
      if (i.k === 'call') {
        const callee = functions.get(i.fn);
        const prior = incoming.get(callee);
        incoming.set(callee, i.args.map((v, k) => {
          const a = get(v);
          // An index cannot be named inside a distinct function.
          if (a && !(a.deps & ~fixed) && (!prior || prior[k] === a)) return a;
        }));
      } else if (i.k === 'loop') {
        const bit = 4n << BigInt(axes.size);
        const index = i.body.params[0];
        const lo = get(i.lo)?.literal?.value, hi = get(i.hi)?.literal?.value;
        const bounded = !i.parallel && !i.window && !i.passes && i.exit === undefined &&
          Number.isSafeInteger(lo) && Number.isSafeInteger(hi) &&
          !Object.is(lo, -0) && Math.abs(lo) < 1e6 && hi >= lo && hi - lo < 1024;
        axes.set(bit, {index, lo, hi, bounded, loop: i});
        values.set(index, intern('index' + index, bit, {index}));
        // Carried values and all region results stay unknown.
      } else if (i.k === 'const' && scalar(p.types[i.out]) && Number.isFinite(i.value.value)) {
        const x = i.value.value;
        values.set(i.out, intern(i.value.lane + (Object.is(x, -0) ? '-0' : x),
          0n, {literal: i.value}));
      } else if (i.k === 'op' && supported.has(i.op) && scalar(p.types[i.out]) &&
          fx.speculatable(i)) {
        const args = i.args.map(get);
        if (args.every(Boolean)) {
          const deps = args.reduce((mask, a) => mask | a.deps, 0n);
          values.set(i.out, intern([i.op, p.types[i.out].lane, ...args.map(a => a.id)].join(':'),
            deps, {op: i.op, args}));
        }
      }
      regionsOf(i).forEach(scan);
    }
  }
  for (const f of order.reverse()) {
    f.body.params.forEach((v, j) => {
      if (scalar(p.types[v])) values.set(v, incoming.get(f)[j]);
    });
    scan(f.body);
  }
  return {values, axes, nodes: [...nodes.values()]};
}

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

export function split(original, names, rows = OPERATORS, tables = true) {
  if (original.hosts?.length || original.arrays || original.record ||
      original.types.some(t => t.shape.some(d => typeof d !== 'number'))) return;
  const p = structuredClone(original);
  const analysis = analyze(p, new Set(names), rows);
  if (!analysis) return;
  const {values, axes, nodes} = analysis;
  const ids = new Map(), before = effectTrace(p, rows, ids);
  const slots = new Map(), live = new Set(), extended = [...rows];
  let size = 0;
  function rewrite(r) {
    r.yields.forEach(v => live.add(v));
    const kept = [];
    for (const i of r.body.slice().reverse()) {
      const n = values.get(i.out);
      if (n && !live.has(i.out)) continue;
      const axis = n && axes.get(n.deps & ~fixed);
      if (i.k === 'op' && n && !(n.deps & sample) &&
          (n.deps === fixed || (tables && axis?.bounded))) {
        if (!slots.has(n)) {
          const op = 'prepared' + slots.size;
          slots.set(n, {op, offset: size, axis});
          size += axis ? axis.hi - axis.lo + 1 : 1;
          extended.push({arity: axis ? 1 : 0, threads: false, effect: 'pure',
            signatures: [[axis ? ['integer'] : [], p.types[i.out].lane, op]]});
        }
        i.op = slots.get(n).op;
        i.args = axis ? [axis.index] : [];
      }
      kept.push(i);
      argsOf(i).forEach(v => live.add(v));
      regionsOf(i).forEach(rewrite);
    }
    r.body = kept.reverse();
  }
  for (const f of p.functions) rewrite(f.body);
  if (!size || size > 16384) return;
  verify(p, extended);
  if (!sameTrace(before, effectTrace(p, extended, ids))) throw Error('effect trace');
  const needed = new Set(slots.keys());
  for (const n of nodes.slice().reverse())
    if (needed.has(n)) for (const a of n.args ?? []) needed.add(a);
  return {p, rows: extended, slots, size, nodes: nodes.filter(n => needed.has(n))};
}
