// Observe the optimized programs of Tycho's live Showcase readers. Like
// the WASM census, instrument a private bundle and never run the audit CLI.
import { build } from '../../node_modules/esbuild/lib/main.js';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fields } from './fields.mjs';
import { compareBatches } from './broadcast.mjs';
import { serialize } from 'node:v8';

const documents = ['voronoi-diagram', 'kelvin-wake', 'underwater-caustics',
  'joukowsky-airfoil', 'lagrange-points', 'exoplanet-transit'];
const tycho = resolve(process.env.TYCHO ?? homedir() + '/dev/tycho');
const file = resolve('benchmarks/frame/.audit-' + process.pid + '.mjs');
const live = process.argv[2] === '--broadcast';
const destination = resolve(process.argv[2]);
const bundle = await build({
  entryPoints: [resolve(tycho, 'scripts/audit-ce-codegen.mts')],
  platform: 'node', format: 'esm', bundle: true, write: false,
  loader: { '.webp': 'dataurl' }, logLevel: 'silent', outfile: file,
  banner: {js: 'import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);'},
  plugins: [{name: 'frame', setup(b) {
    b.onResolve({filter: /^@cortex-js\/compute-engine(\/.*)?$/}, ({path}) =>
      ({path: resolve('src', path.split('/').at(-1) + '.ts')}));
    b.onLoad({filter: /audit-ce-codegen\.mts$/}, ({path}) => ({
      loader: 'ts', contents: readFileSync(path, 'utf8').replace(
        'let r = rawCompile(expr, options);', `
          globalThis.program = undefined;
          let r = rawCompile(expr, options);
          if (rec.target === 'javascript' && r.success && rec.cellId?.startsWith('series:'))
            globalThis.collect(rec, r, globalThis.program, options.vars, frameInputs => rawCompile(expr, {...options, frameInputs}));
        `) + '\nexport {runShowcase, enableCompileTelemetry};'
    }));
    b.onLoad({filter: /compilation\/ir\/print-js\.ts$/}, ({path}) => ({
      loader: 'ts', contents: readFileSync(path, 'utf8').replace(
        '): JavaScriptResult {', '): JavaScriptResult { globalThis.program = p;')
    }));
  }}]
});
const cases = new Map();
globalThis.collect = ({doc, cellId, memberId}, r, p, vars, specialize) => {
  const key = [doc, cellId, memberId].filter(Boolean).join('/');
  if (!p || cases.has(key)) return;
  if (!live) cases.set(key, {p, vars, code: r.code, pre: r.preamble});
  else {
    const field = fields.find(([name,n]) => doc === name && cellId === 'series:'+n);
    if (field) cases.set(key, {field, base:r, candidate:specialize(field[6])});
  }
};
writeFileSync(file, bundle.outputFiles[0].contents, {flag:'wx'});
try {
  const audit = await import(pathToFileURL(file));
  process.chdir(tycho);
  audit.enableCompileTelemetry();
  for (const doc of documents) {
    await audit.runShowcase(doc);
    if (![...cases.keys()].some(key => key.startsWith(doc + '/'))) throw Error(doc);
  }
  if (live) compareBatches(cases);
  else writeFileSync(destination, serialize(cases), {flag:'wx'});
} finally {
  unlinkSync(file);
}
