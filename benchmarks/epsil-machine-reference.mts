/** Independent references for the structured program survey. Run under
 * the box lock. No compiled artifact or fallback participates here. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { nodeModuleHost } from '../src/cli/module-host.js';
import { ComputeEngine } from '../src/compute-engine.js';
import { createEpsilModuleSession, executeEpsil } from '../src/epsil.js';

const root = resolve('test/epsil/applications');
function measure(source: string, url: string, modules: boolean) {
  const logs: string[] = [];
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  ce.effects = {
    console: { log: (line) => void logs.push(line), readLine: () => undefined },
  };
  const parseLatex = (latex: string) => ce.parse(latex).json;
  const start = performance.now();
  const prep = modules
    ? createEpsilModuleSession(ce, nodeModuleHost(root), {
        parseLatex,
      }).prepare(source, { url })
    : undefined;
  const result = executeEpsil(ce, source, {
    mode: 'interpret',
    url,
    parseLatex,
    resolveImport: prep?.resolveImport,
  });
  const interpreterMs = performance.now() - start;
  assert(!result.statements.some((s) => s.route === 'compiled'));
  const errors = [...(prep?.diagnostics ?? []), ...result.diagnostics]
    .filter((d) => d.severity === 'error')
    .map((d) => d.message);
  return { interpreterMs, value: result.value.toString(), errors, logs };
}

const control = measure('let x=3\nprint(x)\nx+1', 'control', false);
assert.deepEqual(
  [control.value, control.logs, control.errors],
  ['4', ['3'], []]
);
const selected = process.argv.slice(2);
const names = readdirSync(root).filter(
  (f) => f.endsWith('.epsil') || existsSync(resolve(root, f, 'main.epsil'))
);
for (const name of selected)
  assert(names.includes(name) || names.includes(name + '.epsil'), name);
for (const file of names.sort()) {
  const name = file.replace(/\.epsil$/, '');
  if (selected.length && !selected.includes(name) && !selected.includes(file))
    continue;
  const modules = file === name;
  const url = modules ? resolve(root, file, 'main.epsil') : resolve(root, file);
  const source = readFileSync(url, 'utf8');
  const expected = [
    ...source.matchAll(/^\/\/ ➔ ("\d+ passed, 0 failed")$/gm),
  ].at(-1)?.[1];
  assert(expected, name);
  try {
    const r = measure(source, url, modules);
    console.log(
      JSON.stringify({
        name,
        expected,
        ...r,
        pass: r.value === expected && !r.errors.length && !r.logs.length,
      })
    );
  } catch (e) {
    console.log(
      JSON.stringify({ name, expected, error: String(e), pass: false })
    );
  }
}
