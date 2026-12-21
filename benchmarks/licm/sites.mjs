// Structural screen only. No decision to move an instruction.
import {
  outsOf,
  regionsOf,
} from '../../src/compute-engine/compilation/ir/ir.ts';

const repeated = new Set([
  'build',
  'filter',
  'rows.build',
  'rows.filter',
  'integrate',
  'integrate.trig',
  'derivative',
  'sortby',
]);
const math = new Set([
  'sin',
  'cos',
  'exp',
  'ln',
  'acos',
  'sqrt',
  'tan',
  'asin',
  'atan',
  'atan2',
  'pow',
  'log',
  'log10',
  'sinh',
  'cosh',
  'tanh',
  'gamma',
  'gammaln',
  'loggamma',
  'erfc',
  'erf',
]);
function visit(r, fn) {
  for (const i of r.body) {
    fn(i);
    for (const child of regionsOf(i)) visit(child, fn);
  }
}
export function screen(p) {
  const functions = new Map(p.functions.map((f) => [f.name, f.body]));
  const sites = [];
  let loops = 0,
    calls = 0;
  function walk(r, scope, depth) {
    for (const i of r.body) {
      if (i.k === 'call') {
        calls++;
        if (scope) {
          const fixed = i.args.map((v) => !scope.has(v));
          const body = functions.get(i.fn);
          let size = 0;
          visit(body, () => size++);
          const operations = [];
          // Follow fixed numeric operands through helper chains. Child
          // region parameters are unknown. Stop at recursion and treat
          // call results as unknown. An arm is a lead, never permission.
          function scan(name, mask, path) {
            if (path.includes(name)) return;
            const b = functions.get(name);
            const known = new Set(b.params.filter((_, j) => mask[j]));
            visit(b, (x) => {
              if (x.k === 'const') known.add(x.out);
              if (x.k === 'op') {
                const available = x.args.every((v) => known.has(v));
                if (available) known.add(x.out);
                if (math.has(x.op))
                  operations.push({ op: x.op, available, depth: path.length });
              }
              if (x.k === 'call')
                scan(
                  x.fn,
                  x.args.map((v) => known.has(v)),
                  [...path, name]
                );
            });
          }
          scan(i.fn, fixed, []);
          sites.push({ name: i.fn, size, depth, fixed, operations });
        }
      }
      for (const child of regionsOf(i)) {
        if (
          i.k === 'loop' ||
          (i.k === 'region' && repeated.has(i.op) && child === i.regions[0])
        ) {
          loops++;
          const local = new Set(child.params);
          visit(child, (x) => {
            for (const v of outsOf(x)) local.add(v);
            for (const c of regionsOf(x))
              for (const v of c.params) local.add(v);
          });
          walk(child, local, depth + 1);
        } else walk(child, scope, depth);
      }
    }
  }
  for (const f of p.functions) walk(f.body, undefined, 0);
  return { loops, calls, sites };
}
