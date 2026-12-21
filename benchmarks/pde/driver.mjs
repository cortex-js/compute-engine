import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line no-restricted-imports -- This benchmark bundles CE for the standalone JSC shell.
import { build } from 'esbuild';
import { omitProbe } from './probes.mjs';

const file = readFileSync('test/epsil/applications/pde-and-structures.epsil', 'utf8');
const source = ['interior', 'lefts', 'rights', 'withBoundary', 'thomas', 'thetaMethod']
  .map(name => file.match(new RegExp('^function ' + name + '\\((?:.*}|[^]*?^})', 'm'))[0])
  .join('\n').replaceAll(': list)', ': list<real>)').replaceAll(': list,', ': list<real>,');
const mode = process.argv[2] ?? '';
const omit = mode.startsWith('--omit-');
const runMode = omit ? '--baseline' : mode;
const bundle = (await build({
  entryPoints: ['benchmarks/pde/run.mjs'], bundle: true, write: false,
  format: 'iife', globalName: 'pde', target: 'es2022',
  plugins: mode === '--baseline' ? [] : [{
    name: 'pde-experiment',
    setup(builder) {
      builder.onLoad({ filter: /\/ir\/print-js\.ts$/ }, ({ path }) => {
        const text = readFileSync(path, 'utf8');
        if (omit)
          return { loader: 'ts', contents: omitProbe(mode, text) };
        const marker = 'twoStageRunner(sys, preambleOnce, [],';
        if (text.split(marker).length !== 2) throw Error('JS runner changed');
        return { loader: 'ts', contents: text.replace(marker,
          'twoStageRunner(...globalThis.pdeVariant(p, ce, sys, preambleOnce), [],') };
      });
    },
  }],
})).outputFiles[0].text;
const jsc = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc';
for (const engine of [process.execPath, jsc]) {
  if (mode === '--dump' && engine === jsc) continue;
  const shim = engine === jsc ? `
    globalThis.console = {
      assert(x) { if (!x) throw Error('assert'); },
      log: print, warn: print, error: print
    };
    globalThis.navigator = { userAgent: '' };
  ` : '';
  const script = shim + bundle +
    `\npde.run(${JSON.stringify(source)}, ${JSON.stringify(runMode)}, console.log);`;
  if (!existsSync(engine)) {
    console.warn('Unavailable', engine);
    continue;
  }
  console.log(engine, engine === jsc ? 'JSC' : [process.version, process.versions.v8]);
  const dir = mkdtempSync(tmpdir() + '/ce-pde-');
  try {
    const path = dir + '/run.js';
    writeFileSync(path, script);
    const child = spawnSync(engine, [path], { stdio: 'inherit' });
    if (child.status !== 0) throw child.error ?? Error(engine + ' failed');
  } finally {
    rmSync(dir, { recursive: true });
  }
}
