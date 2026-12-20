/**
 * Opt-in check of the private Epsil cell compiler against a Tycho checkout.
 * From the CE root, run
 *   node --import tsx scripts/epsil-prelude-trial.mts ../tycho
 * Only this script imports the host and its installed CE. No CI dependency.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileCell } from '../src/epsil/compile-cell.js';
import { ProgramFrame } from '../src/epsil/program-frame.js';

const root = process.argv[2];
assert(root, 'Pass the path to the Tycho checkout with dependencies installed.');
const requireHost = createRequire(resolve(root, 'package.json'));
const installed = await import(
  pathToFileURL(requireHost.resolve('@cortex-js/compute-engine')).href
);
function plotModule(name: string) {
  return import(pathToFileURL(resolve(root, 'src/plot-core', name + '.ts')).href);
}
const { registerComputeEngineModule } = await plotModule('ce-module-registry');
registerComputeEngineModule(installed);
const { createEngineForProfile } = await plotModule('engine-profiles');
const { runPrelude } = await plotModule('prelude-runner');
const { replayPreludeResult } = await plotModule('prelude-replay');

const tests = readFileSync(
  resolve(root, 'tests/node/plot/prelude-runner.test.ts'),
  'utf8'
);
function reference(
  source: string,
  options?: { iterationBudget?: number; maxElements?: number }
) {
  assert(tests.includes(JSON.stringify(source)), 'Tycho fixture changed: ' + source);
  return runPrelude(createEngineForProfile('document'), source, options);
}

function report(row: object) {
  process.stdout.write(JSON.stringify({ tychoCE: installed.version, ...row }) + '\n');
}

for (const fixture of [
  {
    name: 'capture',
    source: 'let s1 = 0.5\nfunction f(k) { s1 * k }\nlet r1 = f(4)',
    calls: { f: 3.5 },
  },
  {
    name: 'forward',
    source: 'let a1 = g(2)\nfunction g(n) { h(n) + 1 }\nfunction h(n) { n * 2 }',
    calls: { g: 15, h: 14 },
  },
]) {
  const host = await reference(fixture.source);
  assert.equal(host.valid, true);
  assert.deepEqual(host.diagnostics, []);
  // Tycho snapshots a scratch run and binds it on the document engine.
  const document = createEngineForProfile('document');
  const replay = replayPreludeResult(document, host);
  assert.equal(replay.functions.length, host.functions.length);
  assert.equal(replay.values.length, host.values.length);

  const frame = new ProgramFrame();
  const cell = compileCell(fixture.source, frame);
  assert(cell.kind === 'compiled');
  const linked = cell.program.link(frame);
  const result = linked.run();
  assert.deepEqual(result.diagnostics, host.diagnostics);
  assert.deepEqual(linked.run(), result);
  // The frame publishes functions first. Tycho lists names in source order.
  const publishedNames = Array.from(frame.bindings(), (b) => b.name);
  assert.deepEqual(new Set(publishedNames), new Set(host.names));
  const writes = [];
  const published = frame.fork();
  for (const { name, json, constant } of host.values) {
    writes.push({ name, value: json });
    const slot = published.lookup(name);
    assert(slot?.kind === 'real');
    assert.equal(!!slot.constant, constant);
    assert.equal(published.read(slot), json);
    assert.equal(document.box(name).evaluate().re, json);
  }
  assert.deepEqual(result.writes, writes);
  for (const [name, expected] of Object.entries(fixture.calls)) {
    const actual = document.box([name, 7]).evaluate().re;
    assert.equal(actual, expected);
    const consumer = compileCell(name + '(7)', published);
    assert(consumer.kind === 'compiled');
    const call = consumer.program.link(published).run();
    assert.deepEqual(call.diagnostics, []);
    assert.equal(call.value, actual);
  }
  report({
    fixture: fixture.name,
    sourceNames: host.names,
    publishedNames,
    writes: result.writes,
    callsAt7: fixture.calls,
  });
}

// Tycho owns validation and limits. A cell decline leaves the frame untouched.
// Report the different spans explicitly, including the narrower loop write.
for (const [code, source, options] of [
  ['free-name', 'let s1 = d + 1', {}],
  [
    'iteration-budget',
    'let s = 0\nwhile true { s = s + 1 }',
    { iterationBudget: 1000 },
  ],
  ['element-cap', 'let L1 = [1, 2, 3, 4, 5, 6]\nL1 = [1]', { maxElements: 5 }],
] as const) {
  const host = await reference(source, options);
  assert.equal(host.valid, false);
  assert.equal(host.diagnostics.length, 1);
  const diagnostic = host.diagnostics[0];
  assert.equal(diagnostic.severity, 'error');
  assert.equal(diagnostic.code, code);
  const frame = new ProgramFrame();
  const cell = compileCell(source, frame);
  assert(cell.kind === 'declined');
  assert.deepEqual([...frame.bindings()], []);
  const [start, end] = diagnostic.range;
  assert(
    start <= cell.range[0] &&
      cell.range[0] < cell.range[1] &&
      cell.range[1] <= end
  );
  if (code === 'free-name') assert.deepEqual(cell.range, diagnostic.range);
  report({ code, hostRange: diagnostic.range, cell });
}
