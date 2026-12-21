// Use only trusted local inputs. The replay executes captured source.
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir, loadavg } from 'node:os';
import { resolve } from 'node:path';
import { build } from '../../node_modules/esbuild/lib/main.js';
import { plugin } from './plugin.mjs';
import { compileAll, check } from './measure.mjs';
import { fields } from '../frame/fields.mjs';
import { compile as split } from '../frame/javascript.mjs';

const [mode, path] = process.argv.slice(2);
const read = (file) => readFileSync(file, 'utf8');
check(
  ['check', 'capture', 'run', 'isolate'].includes(mode),
  'expected check, capture, run or isolate'
);
if (mode === 'capture') {
  const file = resolve('benchmarks/frame/.licm-' + process.pid + '.mjs');
  const destination = resolve(path);
  const cases = [];
  globalThis.policyPlugin = plugin;
  globalThis.compareReader = (key, r, vars, make) => {
    const field = fields.find(([doc, n]) =>
      key.startsWith(doc + '/series:' + n + '/')
    );
    const { variants, stats, compileMs } = compileAll(() => {
      globalThis.program = undefined;
      const result = make(undefined);
      return {
        success: result.success,
        error: result.error,
        code: result.code,
        preamble: result.preamble ?? '',
        p: globalThis.program,
      };
    }, !!field);
    check(
      variants.stock.code === r.code &&
        variants.stock.preamble === (r.preamble ?? ''),
      key
    );
    const prepared = {};
    for (const [k, v] of Object.entries(variants)) {
      if (field) {
        const { code, pre, setup, frame } = split({ p: v.p, vars }, field[6]);
        prepared[k] = { code, preamble: pre, setup, size: frame.length };
      }
      delete v.p;
    }
    cases.push({ key, field, stats, compileMs, variants, prepared });
  };
  const capture = read('benchmarks/frame/capture.mjs')
    .replace('plugins: [', 'plugins: [globalThis.policyPlugin,')
    .replace(
      'if (!live) cases.set(key, {p, vars, code: r.code, pre: r.preamble});',
      'if (!live) { cases.set(key,true); globalThis.compareReader(key,r,vars,specialize); }'
    )
    .replace(
      "else writeFileSync(destination, serialize(cases), {flag:'wx'});",
      ''
    );
  check(
    capture.includes('globalThis.compareReader(key') &&
      !capture.includes('serialize(cases)') &&
      capture.includes('[globalThis.policyPlugin,'),
    'frame capture changed'
  );
  writeFileSync(file, capture, { flag: 'wx' });
  try {
    await import(file);
  } finally {
    unlinkSync(file);
  }
  check(
    cases.filter((c) => c.field).length === fields.length,
    'reader selection'
  );
  writeFileSync(destination, JSON.stringify(cases), { flag: 'wx' });
} else {
  const source = read('test/epsil/applications/pde-and-structures.epsil');
  const pde = [
    'interior',
    'lefts',
    'rights',
    'withBoundary',
    'thomas',
    'thetaMethod',
  ]
    .map(
      (name) =>
        source.match(
          new RegExp('^function ' + name + '\\((?:.*}|[^]*?^})', 'm')
        )[0]
    )
    .join('\n')
    .replaceAll(': list)', ': list<real>)')
    .replaceAll(': list,', ': list<real>,');
  const cases = mode === 'check' ? [] : JSON.parse(read(path));
  const exoplanet = cases.filter((c) => c.field?.[0] === 'exoplanet-transit');
  if (mode !== 'check') check(exoplanet.length === 1, 'Exoplanet reader');
  const bundle = (
    await build({
      entryPoints: ['benchmarks/licm/run.mjs'],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      globalName: 'study',
      plugins: [plugin],
    })
  ).outputFiles[0].text;
  const jsc =
    '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc';
  const dir = mkdtempSync(tmpdir() + '/licm-'),
    file = dir + '/study.js';
  try {
    for (const engine of [process.execPath, jsc]) {
      if (!existsSync(engine)) {
        console.warn('Unavailable', engine);
        continue;
      }
      const id = engine === jsc ? 'JSC' : 'V8';
      const shim =
        id === 'JSC'
          ? "globalThis.console={log:print,warn:print,error:print,assert:b=>{if(!b)throw Error('assert')}};globalThis.navigator={userAgent:''};"
          : '';
      function processTrial(trial, readers, only) {
        writeFileSync(
          file,
          shim +
            bundle +
            '\nstudy.run(...' +
            JSON.stringify([id, pde, readers, mode !== 'check', only]) +
            ');'
        );
        console.log(
          JSON.stringify({
            id,
            trial,
            only,
            load: loadavg(),
            node: process.version,
            v8: process.versions.v8,
          })
        );
        const child = spawnSync(engine, [file], { stdio: 'inherit' });
        if (child.status !== 0) throw child.error ?? Error(id + ' failed');
      }
      if (mode === 'isolate') {
        // Each generated expression gets a monomorphic call site in a new VM.
        const order = [
          'stock',
          'off',
          'frame_stock',
          'frame_off',
          'frame_costly',
        ];
        for (let trial = 0; trial < 5; trial++) {
          for (const key of order) processTrial(trial, exoplanet, key);
          order.push(order.shift());
        }
      } else {
        processTrial(0, cases);
        if (mode === 'run')
          for (let trial = 1; trial <= 2; trial++)
            processTrial(trial, exoplanet);
      }
    }
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  }
}
