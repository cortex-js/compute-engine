// Compare warm public JavaScript runners from two checkouts. Run alongside
// numeric-selection.mjs for the Life kernel. See benchmarks/README.md.
import assert from 'node:assert/strict';
import { loadavg } from 'node:os';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const check = process.argv.includes('--check');
const roots = process.argv.slice(2).filter((s) => s !== '--check');
assert.equal(roots.length, 2, 'Expected baseline and candidate source roots');
const modules = await Promise.all(
  roots.map((d) => import(pathToFileURL(resolve(d, 'src/compute-engine.ts'))))
);
let checksum = 0;
const results = [];
function compare(name, types, expr, makeRun, expected, reps) {
  const runners = modules.map(({ ComputeEngine, compile }) => {
    const ce = new ComputeEngine();
    for (const [key, type] of Object.entries(types)) ce.declare(key, type);
    const r = compile(ce.box(expr), { fallback: false, constantFold: false });
    assert.equal(r.success, true);
    const run = makeRun(r);
    assert.deepEqual(run(), expected, name);
    return { run, chars: r.code.length + (r.preambleOnce?.length ?? 0) };
  });
  const result = { name, chars: runners.map((r) => r.chars) };
  results.push(result);
  if (check) return;
  function sample(run) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) {
      const out = run();
      checksum += typeof out === 'number' ? out : Array.isArray(out[0])
        ? out[i % out.length][i % out[0].length] : out[i % out.length];
    }
    return ((performance.now() - t) * 1000) / reps;
  }
  const times = [[], []];
  for (let round = -3; round < 9; round++) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const time = sample(runners[i].run);
      if (round >= 0) times[i].push(time);
    }
  }
  const [before, after] = times.map((a) => a.sort((a, b) => a - b)[4]);
  Object.assign(result, { reps, before, after, speedup: before / after });
}

const axis = (n) => Float64Array.from({ length: n }, (_, i) => i * 6 / n - 3);
for (const [name, expr, f] of [
  ['surface', ['Multiply', ['Sin', 'x'], ['Cos', 'y']], (x, y) => Math.sin(x) * Math.cos(y)],
  ['implicit', ['Subtract', ['Exp', 'x'], 'y'], (x, y) => Math.exp(x) - y],
]) {
  for (const [layout, height] of [['grid', 128], ['grid', 97], ['cells', 128]]) {
    const x = axis(128), y = axis(height);
    const length = layout === 'grid' ? x.length * y.length : x.length;
    const expected = Float64Array.from({ length }, (_, i) =>
      f(x[i % x.length], y[layout === 'grid' ? Math.floor(i / x.length) : i])
    );
    compare(name + ' ' + layout + ' ' + height, { x: 'real', y: 'real' }, expr, (r) => {
      const options = { layout, out: new Float64Array(length) };
      return () => r.broadcast({ x, y }, options);
    }, expected, layout === 'grid' ? 40 : 2000);
  }
}

const matrix = (m, n) => Array.from({ length: m }, (_, i) =>
  Array.from({ length: n }, (_, j) => ((i * 17 + j * 7) % 23 - 11) / 7)
);
for (const [m, k, n] of [[3, 3, 3], [8, 8, 8], [17, 33, 19], [64, 64, 64], [9, 129, 15]]) {
  const A = matrix(m, k), B = matrix(k, n);
  const expected = A.map((row) => Array.from({ length: n }, (_, j) =>
    row.reduce((s, x, i) => s + x * B[i][j], 0)
  ));
  compare('product ' + [m, k, n].join('x'),
    { A: `matrix<real^${m}x${k}>`, B: `matrix<real^${k}x${n}>` },
    ['MatrixMultiply', 'A', 'B'], (r) => () => r.run({ A, B }),
    expected, Math.ceil(8e6 / Math.max(m * k * n, 512)));
}

const L = Array.from(axis(16384));
for (const [name, expr, expected] of [
  ['sum', ['Sum', ['Add', ['Sin', 'L'], 2]], L.reduce((s, x) => s + (Math.sin(x) + 2), 0)],
  ['selection', ['If', ['Less', ['Sin', 'L'], 0], 1, 0], L.map((x) => Math.sin(x) < 0 ? 1 : 0)],
  ['neighbors', ['Add', 'L', ['RotateLeft', 'L', 1]], L.map((x, i) => x + L[(i + 1) % L.length])],
]) compare(name, { L: 'list<real>' }, expr, (r) => () => r.run({ L }), expected, 50);

console.log(JSON.stringify({ node: process.version, load: loadavg(), check, results, checksum }, null, 2));
