// Replay Tycho's 3-D formula updates in a private bundle. No timing or UI.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { build } from '../../node_modules/esbuild/lib/main.js';

const tycho = resolve(process.env.TYCHO ?? homedir() + '/dev/tycho');
const audit = resolve(tycho, 'scripts/audit-ce-codegen.mts');
const file = resolve('benchmarks/.lifetime-' + process.pid + '.mjs');
const read = (path) => readFileSync(path, 'utf8');
const checkOnly = process.argv.includes('--check');
const glass = 'glass-sphere';
const members = { [glass]: 1, raindrop: 10 };

function change(source, anchor, sub) {
  assert.equal(source.split(anchor).length, 2, anchor);
  return source.replace(anchor, () => sub);
}

// Extract the value update through the end of formula rematerialization.
// The following uniform updates and rendering never drive this formula.
const element = read(resolve(tycho, 'src/plot-3d/math-plot-3d-element.ts'));
const start = element.indexOf(
  '  updateVariableValues(values: Record<string, number>): void {'
);
const end = element.indexOf('    // Coordinate-color shaders', start);
assert(start > 0 && end > start);
const method = element.slice(start, end);
assert(method.includes('items: materializePrimitivesFn('));
const adapter = `
import {formulaReadNames} from '../src/plot-core/formula-read-names.js';
import {materializePrimitivesFn} from '../src/plot-3d/primitives-fn.js';
import {withSeriesRunGuard} from '../src/plot/series-run-guard.js';
import {materializeScatter3DFn} from '../src/plot/scatter-fn.js';
import {scalarsOnly} from '../src/plot/document-inputs.js';
export {playbackSample,phaseOffsetForValue} from '../src/graph-paper/variables/playback-engine.js';
export {runShowcase,enableCompileTelemetry,materializeFormulaPrimitives};
export class Host {
  constructor(entry,s,series){
    this._ce=s.ce;
    this._stage=entry.stage3d;
    this._documentVariableValues={...s.values};
    this._data=[series];
    this._formulaSeries=new WeakMap([[series,{kind:'primitives',fn:series.fn}]]);
  }
  requestUpdate(){}
  _storeData(next){this._data=next}
  ${method}
  }
}
`;

let host, entry, opening;
const runs = [];
const source = change(
  change(
    read(audit),
    'let r = rawCompile(expr, options);',
    `let r = rawCompile(expr, options);
   if (rec.target==='javascript' && r.success && globalThis.trackLifetime.active)
     r=globalThis.trackLifetime.observe(r);`
  ),
  'const [materialized] = materializeFormulaPrimitives(',
  `if(seriesIndex!==globalThis.trackLifetime.member)continue;
   globalThis.trackLifetime.active=true;
   const [materialized] = materializeFormulaPrimitives(`
);
const hooked =
  change(
    source,
    'summary.series += resolveMember(\n            materialized',
    `globalThis.trackLifetime.retain(entry,s,materialized);
   return;
   summary.series += resolveMember(
            materialized`
  ) + adapter;
const bundle = await build({
  entryPoints: [audit],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
  loader: { '.webp': 'dataurl' },
  logLevel: 'silent',
  outfile: file,
  banner: {
    js: 'import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);',
  },
  plugins: [
    {
      name: 'lifetimes',
      setup(b) {
        b.onResolve(
          { filter: /^@cortex-js\/compute-engine(\/.*)?$/ },
          ({ path }) => ({
            path: resolve('src', path.split('/').at(-1) + '.ts'),
          })
        );
        b.onLoad({ filter: /audit-ce-codegen\.mts$/ }, () => ({
          loader: 'ts',
          contents: hooked,
        }));
      },
    },
  ],
});
const bytes = bundle.outputFiles[0].contents;
console.log(
  JSON.stringify({
    node: process.version,
    bundle: createHash('sha256').update(bytes).digest('hex'),
  })
);
writeFileSync(file, bytes, { flag: 'wx' });
let app;
try {
  app = await import(file);
} finally {
  unlinkSync(file);
}
process.chdir(tycho);
app.enableCompileTelemetry();
const engines = new WeakSet();
const track = (globalThis.trackLifetime = {
  observe(r) {
    const kernel = {
      opening,
      calls: 0,
      on: 0,
      bytes: Buffer.byteLength((r.preamble ?? '') + r.code),
    };
    assert.equal(typeof r.run, 'function');
    runs.push(kernel);
    return {
      ...r,
      run: new Proxy(r.run, {
        apply(fn, self, args) {
          const value = Reflect.apply(fn, self, args);
          kernel.calls++;
          if (args[0].k === 1) kernel.on++;
          return value;
        },
      }),
    };
  },
  retain(doc, s, series) {
    assert(!engines.has(s.ce), 'expected fresh engine');
    engines.add(s.ce);
    host = new app.Host(doc, s, series);
    entry = doc;
  },
});
const total = () => runs.reduce((n, r) => n + r.calls, 0);
function verify(limit = 20) {
  const { a, k } = host._documentVariableValues;
  const items = host._data[0].items;
  assert.equal(items.length, 1 + (entry.id === glass ? limit : 39) * k);
  for (const item of items) {
    assert.equal(item.shape, 'line');
    assert([...item.from, ...item.to].every(Number.isFinite));
  }
  const t = (a * Math.PI) / 180;
  if (entry.id === glass) {
    const x = -0.8 * Math.cos(t) - 0.6 * Math.sin(t);
    const y = 0.6 * Math.cos(t) - 0.8 * Math.sin(t);
    assert(
      Math.abs(items[0].from[0] - ((x * 1.68) / Math.sqrt(2) + 0.72 * y)) <
        1e-12,
      'rotation'
    );
  } else {
    // In bundle mode the first row overrides the incidence offset.
    const offset = k === 0 ? Math.sin(t) : 0.73;
    assert(Math.abs(items[0].from[2] - offset) < 1e-12, 'incidence');
  }
}
async function open(id, label) {
  host = undefined;
  opening = label;
  track.active = false;
  track.member = members[id];
  const before = runs.length;
  await app.runShowcase(id);
  assert(host, label);
  verify();
  assert.equal(runs.length - before, 1, label + ' cold compile');
  assert.equal(runs.at(-1).calls, 1, label + ' cold run');
}
function replay(label, updates) {
  const before = runs.length,
    initial = total();
  let replacements = 0,
    changes = 0;
  for (const values of updates) {
    const prior = host._data[0];
    host.updateVariableValues(values);
    if (prior !== host._data[0]) {
      replacements++;
      if (!isDeepStrictEqual(prior.items, host._data[0].items)) changes++;
    }
    verify();
  }
  const calls = total() - initial;
  assert.equal(calls, replacements, label + ' fallback or extra runs');
  console.log(
    JSON.stringify({
      opening,
      label,
      updates: updates.length,
      replacements,
      changes,
      compiles: runs.length - before,
      calls,
    })
  );
  return calls;
}
function play(count, hz = 60) {
  const angle = entry.variables.find((v) => v.name === 'a');
  const { min, max, step } = angle.domain;
  const config = {
    ...angle.playback,
    domain: { type: 'range', min: +min, max: +max, step: +step },
  };
  const phase = app.phaseOffsetForValue(
    config,
    host._documentVariableValues.a,
    false
  );
  return Array.from(
    { length: Math.round((count * config.duration * hz) / 1000) },
    (_, i) => ({
      a: app.playbackSample(config, phase + ((i + 1) * 1000) / hz).value,
    })
  );
}

await open(glass, 'slider');
assert.equal(replay('unchanged', [{ a: 0 }, { k: 0 }]), 0);
replay('unrelated', [{ unrelated: 1 }]);
assert.equal(replay('toggle', [{ k: 1 }]), 1);
assert.equal(
  replay(
    'index',
    Array.from({ length: 110 }, (_, j) => ({ n: (133 + j) / 100 }))
  ),
  110
);
assert.equal(
  replay(
    'dial',
    Array.from({ length: 360 }, (_, j) => ({ a: j + 1 }))
  ),
  360
);
if (!checkOnly) {
  // A new body must not return the old length. Restore the original
  // formula on the same engine and observe whether its artifact survives.
  await open(glass, 'edit');
  replay('toggle', [{ k: 1 }]);
  const original = entry.series[track.member];
  const originalItems = host._data[0].items;
  for (const limit of [17, 20]) {
    const before = runs.length,
      counts = runs.map((r) => r.calls);
    const series = { ...original, fn: change(original.fn, '20k', limit + 'k') };
    host._data = app.materializeFormulaPrimitives(
      [series],
      host._ce,
      host._documentVariableValues
    );
    verify(limit);
    if (limit === 20) assert.deepEqual(host._data[0].items, originalItems);
    const ids = runs.flatMap((r, i) => (r.calls > (counts[i] ?? 0) ? [i] : []));
    assert.equal(ids.length, 1);
    console.log(
      JSON.stringify({
        opening,
        limit,
        compiles: runs.length - before,
        used: ids[0],
      })
    );
  }
  await open(glass, 'default');
  replay('one cycle', play(1));
  await open(glass, 'active');
  replay('toggle', [{ k: 1 }]);
  for (let j = 1; j <= 5; j++) replay('cycle ' + j, play(1));
  await open(glass, 'slow');
  replay('toggle', [{ k: 1 }]);
  replay('one cycle at 10 Hz', play(1, 10));
  await open('raindrop', 'bounce');
  replay('out and back', play(2));
  replay('toggle', [{ k: 1 }]);
  replay('out and back with bundle', play(2));
}
console.log(JSON.stringify({ kernels: runs }));
