// Loaded only by the benchmark's private esbuild plugin.
import {
  motionInputs,
  outsOf,
  regionsOf,
} from '../../src/compute-engine/compilation/ir/ir.ts';
import { effects } from '../../src/compute-engine/compilation/ir/effects.ts';

export const policies = [
  'stock',
  'off',
  'costly',
  'guaranteed',
  'arms',
  'summary',
  'inline128',
];
const math = new Set(['sin', 'cos', 'exp', 'ln', 'acos', 'sqrt']);
const arithmetic = new Set([...math, 'mul', 'add', 'sub', 'neg', 'abs', 'div']);
const scalar = (t) =>
  !t.shape.length &&
  !t.mayMiss &&
  !t.engine &&
  !t.opaque &&
  (t.lane === 'real' || t.lane === 'integer');

// Only restrict the existing legality decision. Keep every operand needed
// by a costly root, including captures made in a child region.
export function demanded(p, body) {
  const needed = new Set(),
    selected = new Set();
  function mark(x) {
    for (const v of motionInputs(p, x)) needed.add(v);
    for (const r of regionsOf(x)) r.body.forEach(mark);
  }
  for (let j = body.body.length - 1; j >= 0; j--) {
    const i = body.body[j];
    if (
      i.k === 'call' ||
      i.k === 'loop' ||
      i.k === 'region' ||
      (i.k === 'op' && math.has(i.op)) ||
      outsOf(i).some((v) => needed.has(v))
    ) {
      selected.add(i);
      mark(i);
    }
  }
  return selected;
}

function selectedLoops(p, visit, builds = false) {
  function walk(r, loop) {
    for (const i of r.body) {
      visit(i, r, loop);
      for (const child of regionsOf(i)) {
        const eligible =
          i.k === 'loop' &&
          !i.window &&
          !i.parallel &&
          !i.passes &&
          i.exit === undefined;
        const build = builds && i.k === 'region' && i.op === 'build';
        walk(child, eligible || build ? i : undefined);
      }
    }
  }
  for (const f of p.functions) walk(f.body);
}

function local(body) {
  return new Set([...body.params, ...body.body.flatMap(outsOf)]);
}

// One-level arm speculation. Only a total expensive scalar with all
// operands visible at loop entry can move. Stock LICM does the hoisting.
function arms(p, fx) {
  const moves = [];
  selectedLoops(p, (i, r, loop) => {
    if (!loop || i.k !== 'if') return;
    const unavailable = local(r);
    for (const branch of [i.then, i.else]) {
      const inside = local(branch);
      for (const x of branch.body) {
        if (
          x.k === 'op' &&
          math.has(x.op) &&
          scalar(p.types[x.out]) &&
          fx.speculatable(x) &&
          x.args.every(
            (v) => scalar(p.types[v]) && !unavailable.has(v) && !inside.has(v)
          )
        )
          moves.push({ branch, x, r, i });
      }
    }
  });
  for (const { branch, x, r, i } of moves) {
    branch.body.splice(branch.body.indexOf(x), 1);
    r.body.splice(r.body.indexOf(i), 0, x);
  }
  return moves.length;
}

// A result's formal dependencies are independent of the actuals at
// each call. Require all calls to agree on availability, not identity.
// The caller reconstructs its own ordered recipe. A new formal replaces
// the expensive root in the existing helper. DCE drops unused operands.
function summarize(p, fx) {
  const beam = globalThis.policy === 'beam';
  const sites = new Map();
  selectedLoops(
    p,
    (i, r, loop) => {
      if (i.k !== 'call') return;
      if (!sites.has(i.fn)) sites.set(i.fn, []);
      sites.get(i.fn).push({ i, r, loop });
    },
    beam
  );
  let count = 0;
  for (const f of p.functions) {
    const calls = sites.get(f.name);
    const { body, params } = f.body;
    if (
      (beam && !f.name.endsWith('_beam')) ||
      !calls ||
      calls.length > 8 ||
      f.name === p.entry ||
      f.literal ||
      f.partOf ||
      f.lengthOf.some(Boolean) ||
      !params.every((v) => scalar(p.types[v])) ||
      calls.some((s) => !s.loop || s.i.args.some((v) => !scalar(p.types[v]))) ||
      !body.every(
        (x) =>
          (beam && x.k === 'if' && fx.speculatable(x)) ||
          ((x.k === 'op' || x.k === 'const') &&
            (scalar(p.types[x.out]) ||
              (beam && p.types[x.out].lane === 'boolean')) &&
            fx.speculatable(x))
      )
    )
      continue;
    const dependencies = new Map(params.map((v, k) => [v, new Set([k])]));
    const roots = [];
    for (const x of body) {
      if (x.k === 'const') dependencies.set(x.out, new Set());
      else if (
        (arithmetic.has(x.op) || (beam && x.op === 'div.q')) &&
        x.args.every((v) => dependencies.has(v))
      ) {
        const deps = new Set(x.args.flatMap((v) => [...dependencies.get(v)]));
        dependencies.set(x.out, deps);
        if (
          math.has(x.op) &&
          deps.size &&
          calls.every((s) => {
            const pinned = local(s.r);
            return [...deps].every((k) => !pinned.has(s.i.args[k]));
          })
        )
          roots.push(x);
      }
    }
    if (!roots.length || roots.length > 4) continue;
    const needed = new Set(roots.map((x) => x.out));
    for (let k = body.length - 1; k >= 0; k--)
      if (needed.has(body[k].out))
        for (const v of body[k].args ?? []) needed.add(v);
    const recipe = body.filter((x) => needed.has(x.out));
    if (recipe.length * calls.length > (beam ? 48 : 32)) continue;
    for (const { i, r } of calls) {
      const names = new Map(params.map((v, k) => [v, i.args[k]]));
      const code = recipe.map((x) => {
        const out = p.types.push(p.types[x.out]) - 1;
        names.set(x.out, out);
        return x.k === 'const'
          ? { ...x, out }
          : { ...x, out, args: x.args.map((v) => names.get(v)) };
      });
      r.body.splice(r.body.indexOf(i), 0, ...code);
      i.args.push(...roots.map((x) => names.get(x.out)));
    }
    for (const root of roots) {
      body.splice(body.indexOf(root), 1);
      params.push(root.out);
      f.paramNames.push('motion' + root.out);
      f.lengthOf.push(false);
    }
    count += roots.length;
  }
  return count;
}

export function experiment(p, rows) {
  const enabled = !(
    p.arrays ||
    p.hosts?.length ||
    p.assigns?.length ||
    p.record
  );
  const n = enabled
    ? (globalThis.policy === 'arms' ? arms : summarize)(p, effects(p, rows))
    : 0;
  if (globalThis.motionStats) globalThis.motionStats.roots += n;
  return { changed: n > 0, resolve: (v) => v };
}
