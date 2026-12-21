// Exercise the real Tycho resolver and adaptive CPU sampler in a private
// bundle. No application sources are edited. See benchmarks/README.md.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { cpus, homedir, loadavg } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../node_modules/esbuild/lib/main.js';

const tycho = resolve(process.env.TYCHO ?? homedir() + '/dev/tycho');
const check = process.argv.includes('--check');
const frame = process.argv.includes('--frame');
if (frame)
  assert.ok(
    readFileSync(
      'src/compute-engine/compilation/ir/adapter.ts',
      'utf8'
    ).includes('options?.frameInputs'),
    'This checkout does not support frameInputs'
  );
const docs = [
  'heatmap',
  'contour-landscape',
  'voronoi-diagram',
  'kelvin-wake',
  'underwater-caustics',
  'joukowsky-airfoil',
];
const file = resolve('benchmarks/.heatmaps-' + process.pid + '.mjs');
const heat = resolve(tycho, 'src/plot/series/heatmap-series.ts');
const audit = resolve(tycho, 'scripts/audit-ce-codegen.mts');
const bundle = await build({
  entryPoints: [audit],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  outfile: file,
  loader: { '.webp': 'dataurl' },
  logLevel: 'silent',
  banner: {
    js: 'import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);',
  },
  plugins: [
    {
      name: 'heatmaps',
      setup(b) {
        b.onResolve(
          { filter: /^@cortex-js\/compute-engine(\/.*)?$/ },
          ({ path }) => ({
            path: resolve('src', path.split('/').at(-1) + '.ts'),
          })
        );
        b.onLoad({ filter: /heatmap-series\.ts$/ }, ({ path }) =>
          path === heat
            ? {
                loader: 'ts',
                contents:
                  readFileSync(path, 'utf8') +
                  '\nexport {buildHeatmapEvaluator, heatmapBatch, sampleAdaptiveCells, adaptiveAxes};',
              }
            : undefined
        );
        b.onLoad({ filter: /audit-ce-codegen\.mts$/ }, ({ path }) => {
          const hook = 'resolveMember(member, s, undefined, provided)';
          // The analytical control lives in Templates, the other five in Showcase.
          const source =
            readFileSync(path, 'utf8').replace(
              'for (const entry of SHOWCASE)',
              'for (const entry of (only === "heatmap" ? TEMPLATES : SHOWCASE))'
            ) +
            '\nimport {TEMPLATES} from "../src/graph-paper/onboarding/templates.js";';
          assert.equal(
            source.split(hook).length,
            2,
            'Tycho resolver hook changed'
          );
          const compile = 'let r = rawCompile(expr, options);';
          assert.equal(
            source.split(compile).length,
            2,
            'Tycho compile hook changed'
          );
          const instrumented = source.replace(
            compile,
            `
        const hint = hints[rec.doc];
        const extra = hint && rec.cellId === 'series:0' && rec.target === 'javascript';
        const startCall = performance.now();
        let r = rawCompile(expr, extra ? {...options, frameInputs: hint} : options);
        rec.callMs = performance.now() - startCall;
      `
          );
          return {
            loader: 'ts',
            contents:
              instrumented.replace(
                hook,
                'resolveMember(member, s, rows => collect(entry.id, rows, series), provided)'
              ) +
              '\nexport {runShowcase, enableCompileTelemetry, records}; export const hints = {};' +
              '\nexport let collect; export function observe(f) {collect = f;}' +
              '\nexport * from ' +
              JSON.stringify(heat) +
              ';',
          };
        });
      },
    },
  ],
});
const bytes = bundle.outputFiles[0].contents;
const digest = createHash('sha256').update(bytes).digest('hex');
writeFileSync(file, bytes, { flag: 'wx' });
let app;
try {
  app = await import(pathToFileURL(file));
} finally {
  unlinkSync(file);
}
const rows = new Map();
app.observe((id, resolved, series) => {
  for (const row of resolved) {
    if (row.type === 'heatmap') rows.set(id, { row, domain: series.domain });
  }
});
app.enableCompileTelemetry();
process.chdir(tycho);
const clock = () => globalThis.performance.now();
if (frame)
  Object.assign(app.hints, {
    'voronoi-diagram': ['T'],
    'kelvin-wake': [],
    'underwater-caustics': ['T'],
    'joukowsky-airfoil': ['a', 'c_x', 'c_y'],
  });
const transform = {
  xAxisScale: 'linear',
  yAxisScale: 'linear',
  worldToScreenX: (x) => x,
  worldToScreenY: (y) => y,
};

// Match Tycho's worker-grid transfer, including fresh storage, the first
// four scalar probes and zero-copy row views. Refuse any silent fallback.
function sample(batch, evaluate, box, size) {
  const { x, y } = app.adaptiveAxes(box, size);
  const xs = new Float64Array(x.centers);
  const ys = new Float64Array(y.centers);
  const values = new Float64Array(xs.length * ys.length);
  const probe = [];
  for (let i = 0; i < 4; i++) probe.push(evaluate(xs[i], ys[0]));
  if (!batch(xs, ys, values)) throw Error('batch refused');
  for (let i = 0; i < 4; i++)
    if (!Object.is(probe[i], values[i])) throw Error('probe disagreed');
  const z = [];
  for (let i = 0; i < values.length; i += xs.length)
    z.push(values.subarray(i, i + xs.length));
  return {
    x: x.centers,
    y: y.centers,
    xBoundaries: x.boundaries,
    yBoundaries: y.boundaries,
    z,
  };
}

function verify(doc, a, b) {
  for (const key of ['x', 'y', 'xBoundaries', 'yBoundaries'])
    assert.deepEqual(a[key], b[key]);
  assert.equal(a.z.length, b.z.length);
  const unique = new Set();
  for (const [j, row] of a.z.entries()) {
    assert.deepEqual(row, Array.from(b.z[j]), doc + ' row ' + j);
    for (const [i, value] of row.entries()) {
      if (Number.isFinite(value)) unique.add(value);
      if (doc === 'heatmap')
        assert.equal(value, Math.sin(a.x[i]) * Math.cos(a.y[j]));
      if (doc === 'contour-landscape') {
        const x = a.x[i],
          y = a.y[j];
        const expected =
          Math.exp(-((x - 1) ** 2) - y * y) +
          1.5 * Math.exp(-((x + 1) ** 2) - (y - 1) ** 2);
        assert.ok(Math.abs(value - expected) < 1e-14, doc);
      }
    }
  }
  assert.ok(unique.size > 8, doc + ' degenerate field');
}

const results = [];
let checksum = 0;
function measure(fn, reps) {
  const start = clock();
  let grid;
  for (let i = 0; i < reps; i++) {
    grid = fn();
    checksum += grid.z[i % grid.z.length][i % grid.x.length] || 0;
  }
  return { grid, ms: (clock() - start) / reps };
}
for (const doc of docs) {
  const start = clock();
  await app.runShowcase(doc);
  const auditMs = clock() - start;
  const item = rows.get(doc);
  assert.ok(item, doc);
  const { row, domain } = item;
  const js = app.records.filter(
    (r) => r.doc === doc && r.target === 'javascript' && r.cellId === 'series:0'
  );
  const run = app.buildHeatmapEvaluator(row);
  const batch = app.heatmapBatch(row);
  const record = {
    doc,
    kind: row.fn.kind,
    scalar: !!run,
    batch: !!batch,
    hint: app.hints[doc],
    compileCalls: js.length,
    ...(!check && { auditMs, compileMs: js.map((r) => r.callMs) }),
    grids: [],
  };
  results.push(record);
  if (!run || !batch) continue;
  assert.ok(
    js.some((r) => r.success && Number.isFinite(r.callMs)),
    doc
  );
  const [xMin, xMax] = domain.x,
    [yMin, yMax] = domain.y;
  const box = { xMin, xMax, yMin, yMax, transform };
  for (const size of [
    { cols: 32, rows: 24 },
    { cols: 128, rows: 128 },
  ]) {
    const fns = [
      () => app.sampleAdaptiveCells(run, box, size),
      () => sample(batch, run, box, size),
    ];
    const first = fns.map((f) => measure(f, 1));
    verify(doc, first[0].grid, first[1].grid);
    const grid = {
      ...size,
      bufferBytes: 8 * (size.cols * size.rows + size.cols + size.rows),
    };
    record.grids.push(grid);
    if (check) continue;
    // Calibrate after the first call so lazy compilation cannot shrink the sample.
    const warm = fns.map((f) => measure(f, 3).ms);
    const reps = Math.min(200, Math.max(1, Math.ceil(2 / Math.min(...warm))));
    const times = [[], []];
    for (let i = -3; i < 10; i++) {
      for (const k of i % 2 ? [1, 0] : [0, 1]) {
        const { ms } = measure(fns[k], reps);
        if (i >= 0) times[k].push(ms);
      }
    }
    const [scalarMs, batchMs] = times.map((t) => {
      const sorted = [...t].sort((a, b) => a - b);
      return (sorted[4] + sorted[5]) / 2;
    });
    Object.assign(grid, {
      reps,
      firstMs: first.map((s) => s.ms),
      scalarMs,
      batchMs,
      speedup: scalarMs / batchMs,
      times,
    });
  }
}
assert.ok(
  results.slice(0, 2).every((r) => r.grids.length === 2),
  'missing analytical control'
);
console.log(
  JSON.stringify({
    node: process.version,
    cpu: cpus()[0].model,
    digest,
    load: loadavg(),
    frame,
    check,
    results,
    checksum,
  })
);
