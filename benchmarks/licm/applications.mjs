import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from '../../node_modules/esbuild/lib/main.js';
import { plugin } from './plugin.mjs';
import { collect } from './application-run.mjs';
import { check } from './measure.mjs';
const read = (f) => readFileSync(f, 'utf8');
check(process.argv[2] === 'run', 'expected run');
const root = process.cwd();
const path = resolve('benchmarks/frame/.compare-' + process.pid + '.mjs');
const script = path + '.js';
let beam;
globalThis.captureBeam = (r, make) => {
  beam = collect(() => make(undefined), ['stock', 'target', 'beam']);
  check(
    beam.variants.stock.code === r.code &&
      beam.variants.stock.preamble === r.preamble,
    'baseline'
  );
};
globalThis.privatePlugin = plugin;
const capture = read('benchmarks/frame/capture.mjs')
  .replace('plugins: [', 'plugins: [globalThis.privatePlugin,')
  .replace(
    'if (!live) cases.set(key, {p, vars, code: r.code, pre: r.preamble});',
    "if (!live) { cases.set(key,true); if(key.includes('/series:1/'))globalThis.captureBeam(r,specialize); }"
  )
  .replace(
    'for (const doc of documents)',
    "for (const doc of ['glass-sphere'])"
  )
  .replace(
    "else writeFileSync(destination, serialize(cases), {flag:'wx'});",
    ''
  );
check(
  capture.includes('globalThis.captureBeam(r') &&
    !capture.includes('serialize(cases)') &&
    capture.includes("of ['glass-sphere']"),
  'capture changed'
);
writeFileSync(path, capture, { flag: 'wx' });
try {
  await import(path);
} finally {
  process.chdir(root);
  unlinkSync(path);
}
check(beam, 'missing Glass Sphere');
const source = read('test/epsil/applications/statistics.epsil');
const bundle = (
  await build({
    entryPoints: ['benchmarks/licm/application-run.mjs'],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    globalName: 'experiment',
    plugins: [plugin],
  })
).outputFiles[0].text;
const jsc =
  '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc';
for (const engine of [process.execPath, jsc]) {
  if (!existsSync(engine)) {
    console.warn('Unavailable', engine);
    continue;
  }
  const shim =
    engine === jsc
      ? "globalThis.console={log:print,warn:print,error:print,assert:b=>{if(!b)throw Error('assert')}};globalThis.navigator={userAgent:''};"
      : '';
  for (let trial = 0; trial <= 3; trial++) {
    console.log(JSON.stringify({ engine, trial }));
    writeFileSync(
      script,
      shim +
        bundle +
        '\nexperiment.run(...' +
        JSON.stringify([beam, source, trial > 0]) +
        ');',
      { flag: 'wx' }
    );
    try {
      const child = spawnSync(engine, [script], { stdio: 'inherit' });
      if (child.status !== 0) throw child.error ?? Error('app trial');
    } finally {
      unlinkSync(script);
    }
  }
}
