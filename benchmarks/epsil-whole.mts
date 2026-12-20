/** Run from the repository root under the box lock. See benchmarks/README.md. */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../src/compute-engine.js';
import { withRandomSeedFrame } from '../src/compute-engine/boxed-expression/utils.js';
import { executeEpsil } from '../src/epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';
import { compileCell } from '../src/epsil/compile-cell.js';
import { ProgramFrame } from '../src/epsil/program-frame.js';

const dir = 'test/epsil/applications';
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const [mode, ...selected] = process.argv.slice(2);
assert(['whole', 'machine', 'default', 'statements'].includes(mode));

function reference(source: string, file: string) {
  const ce = new ComputeEngine(mode === 'default' ? {} : { precision: 'machine' });
  ce.jit = 'off';
  const logs: string[] = [];
  ce.effects = {
    console: { log: (line) => void logs.push(line), readLine: () => undefined },
  };
  const result = withRandomSeedFrame(ce, 2024, () =>
    executeEpsil(ce, source, {
      url: file,
      mode: mode === 'statements' ? 'compile' : 'interpret',
      parseLatex: (latex) => ce.parse(latex).json,
    })
  );
  const routes = { compiled: 0, interpreted: 0, declaration: 0 };
  const declines: Record<string, number> = Object.create(null);
  let isTrue = 0;
  for (const statement of result.statements) {
    routes[statement.route]++;
    if (!statement.declined) continue;
    const { code, message } = statement.declined;
    declines[code] = (declines[code] ?? 0) + 1;
    if (/\bIsTrue\b/.test(message)) isTrue++;
  }
  return {
    ...(mode === 'statements' ? { routes, declines, isTrue } : {}),
    precision: ce.precision,
    value: result.value.toString(),
    logs,
    errors: result.diagnostics.filter((d) => d.severity === 'error'),
  };
}

// Controls exercise actual effects and a late decline. The two entry points
// have different result conventions and separate destinations.
const control = 'let a = 3\na = a + 4\nprint(a)\na * 2';
if (mode === 'whole') {
  const logs: number[] = [];
  const print = (value: number) => void logs.push(value);
  const first = compileEpsil(control);
  assert(first.kind === 'compiled');
  const run = first.program.link({ print });
  assert.equal(run.run(), 14);
  assert.equal(run.run(), 14);
  const frame = new ProgramFrame();
  const second = compileCell(control, frame);
  assert(second.kind === 'compiled');
  const linked = second.program.link(frame, { print });
  for (let i = 0; i < 2; i++)
    assert.deepEqual(linked.run(), {
      value: 14,
      writes: [{ name: 'a', value: 3 }, { name: 'a', value: 7 }],
      diagnostics: [],
    });
  assert.equal(compileEpsil('print(7)\nsin(3)').kind, 'declined');
  assert.deepEqual(logs, [7, 7, 7, 7]);
} else {
  const result = reference(control, 'control');
  assert.equal(result.value, '14');
  assert.deepEqual(result.logs, ['7']);
  assert.deepEqual(result.errors, []);
}

const names = readdirSync(dir).filter((f) => f.endsWith('.epsil')).sort();
const files = selected.length ? selected.map((s) => s + '.epsil') : names;
for (const file of files) {
  assert(names.includes(file), file);
  const source = readFileSync(dir + '/' + file, 'utf8');
  const expected = [...source.matchAll(/^\/\/ ➔ (.+)$/gm)].at(-1)?.[1];
  assert(expected && /^"\d+ passed, 0 failed"$/.test(expected));
  const record = { revision, node: process.version, file, expected };
  if (mode !== 'whole') {
    console.log(JSON.stringify({ ...record, mode, ...reference(source, file) }));
    continue;
  }
  for (const route of ['standalone', 'cell']) {
    const frame = new ProgramFrame();
    const start = performance.now();
    const result = route === 'standalone'
      ? compileEpsil(source)
      : compileCell(source, frame);
    const compileMs = performance.now() - start;
    // Both private entries currently lack the string result representation.
    // Require a value, effect and repeatability comparison before counting
    // any new success. Do not silently accept an unexpected result.
    assert(result.kind !== 'compiled', file + ': needs execution comparison');
    console.log(JSON.stringify({ ...record, route, compileMs, ...result }));
  }
}
