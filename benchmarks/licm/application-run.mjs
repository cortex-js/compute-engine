import { ComputeEngine, compile } from '../../src/compute-engine.ts';
import { executeEpsil } from '../../src/epsil.ts';
import { runtimeOf } from '../../src/compute-engine/compilation/ir/print-js.ts';
import { slots, quantile } from './quantile.mjs';
import { check, sample, sources } from './measure.mjs';

export function collect(make, keys) {
  const variants = {};
  function build(k) {
    globalThis.policy = k;
    const r = make();
    check(r.success, k);
    const code = k === 'slots' ? slots(r.code) : r.code;
    return { code, preamble: k === 'slots' ? '' : (r.preamble ?? '') };
  }
  try {
    globalThis.studyChecks = true;
    for (const k of keys) variants[k] = build(k);
    globalThis.studyChecks = false;
    const compileMs = sample(keys, build, 6, 12);
    return { variants, compileMs };
  } finally {
    globalThis.policy = 'stock';
    globalThis.studyChecks = false;
  }
}

const distributions = [
  [{ _tag: 'gauss', mu: 0, sigma: 1 }, 0.975, 1.959963984540054],
  [{ _tag: 'tdist', nu: 10 }, 0.975, 2.228138851986274],
  [{ _tag: 'fdist', d1: 3, d2: 12 }, 0.95, 3.490294819497605],
  [{ _tag: 'chi2', k: 3 }, 0.95, 7.8147279032511765],
];

function compileJS(v, beam, sys) {
  return beam
    ? Function('_SYS', v.preamble + '\nreturn _=>(' + v.code + ')')(sys)
    : Function('_SYS', 'return ' + v.code)(sys);
}
function coordinates(value, k) {
  check(value.length === 1 + 20 * k, 'segment count');
  for (const segment of value)
    check(
      segment.__tag === 'Segment' &&
        segment.dim === 3 &&
        segment.geom.length === 6,
      'shape'
    );
  const xyz = value.flatMap((s) => s.geom);
  check(xyz.every(Number.isFinite), 'nonfinite ray');
  return xyz;
}
function compare(methods, args, beam) {
  const values = Object.values(methods).map((fn) =>
    beam ? coordinates(fn(args), args.k) : [fn(...args)]
  );
  for (const v of values)
    check(
      v.every((x, j) => Object.is(x, values[0][j])),
      'difference ' + JSON.stringify(args)
    );
  return values[0][0];
}
function time(methods, args, beam, reps) {
  let total = 0;
  const times = sample(
    Object.keys(methods),
    (k) => {
      const fn = methods[k];
      for (let i = 0; i < reps; i++) {
        const arg = args[i % args.length];
        total += beam ? fn(arg)[0].geom[0] : fn(...arg);
      }
    },
    8,
    20
  );
  check(Number.isFinite(total), 'checksum');
  return { reps, times };
}
function runCase(data, beam, timed) {
  const { variants, compileMs } = data;
  // Quantile is a self-contained function expression. Its preamble
  // also occurs in the source returned by compile, so count it once.
  if (!beam) for (const v of Object.values(variants)) v.preamble = '';
  const { shape, unique } = sources(variants);
  const sys = runtimeOf();
  const methods = Object.fromEntries(
    Object.entries(unique).map(([k, v]) => [k, compileJS(v, beam, sys)])
  );
  const times = {},
    counts = {};
  if (beam) {
    for (const k of [0, 1]) {
      const inputs = [];
      for (const n of [1.33, 1.5, 1.91, 2.42])
        for (const a of [0, 1, 30, 47, 90, 172, 270, 360]) {
          const args = { n, a, k };
          const first = compare(methods, args, true);
          // First ray starts at longitudinal coordinate 1.68 and
          // lateral offset -0.72, rotated by the studio angle.
          const t = (a * Math.PI) / 180;
          const x = -0.8 * Math.cos(t) - 0.6 * Math.sin(t);
          const y = 0.6 * Math.cos(t) - 0.8 * Math.sin(t);
          check(
            Math.abs(first - ((x * 1.68) / Math.sqrt(2) + 0.72 * y)) < 1e-12,
            'first ray'
          );
          inputs.push(args);
        }
      if (timed) times[k] = time(methods, inputs, true, k ? 512 : 4096);
    }
  } else {
    for (const [d, q, expected] of distributions) {
      check(
        Math.abs(compare(methods, [d, q], false) - expected) < 1e-10,
        d._tag
      );
      const inputs = [0.01, 0.1, 0.5, 0.8, 0.95, 0.975, 0.99].map((x) => [
        d,
        x,
      ]);
      for (const args of inputs) compare(methods, args, false);
      if (timed) times[d._tag] = time(methods, inputs, false, 112);
    }
  }
  if (!timed)
    for (const [k, v] of Object.entries(unique)) {
      let count = 0;
      const ir = {
        ...sys.ir,
        gammaln: (x) => {
          count++;
          return sys.ir.gammaln(x);
        },
      };
      const fn = compileJS(v, beam, beam ? sys : { ...sys, ir });
      const sin = Math.sin,
        cos = Math.cos;
      try {
        if (beam)
          Math.sin = (x) => {
            count++;
            return sin(x);
          };
        if (beam)
          Math.cos = (x) => {
            count++;
            return cos(x);
          };
        counts[k] = (beam ? [0, 1] : distributions).map((point) => {
          count = 0;
          if (beam) fn({ n: 1.5, a: 60, k: point });
          else fn(point[0], point[1]);
          return count;
        });
      } finally {
        Math.sin = sin;
        Math.cos = cos;
      }
    }
  if (!timed) {
    const expected = beam ? ['12,252', '2,2'] : ['0,237,240,80', '0,3,3,1'];
    check(
      String(counts.stock) === expected[0] &&
        String(counts[beam ? 'beam' : 'slots']) === expected[1],
      'unexpected counts ' + JSON.stringify(counts)
    );
  }
  console.log(JSON.stringify({ beam, shape, compileMs, times, counts }));
}
export function run(beam, source, timed) {
  const make = quantile(ComputeEngine, executeEpsil, compile, source);
  const stats = collect(make, ['stock', 'target', 'slots']);
  runCase(stats, false, timed);
  runCase(beam, true, timed);
}
