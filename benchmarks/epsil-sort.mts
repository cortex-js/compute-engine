/** Compare the same complete programs before and after numeric Sort or Length selection. */
import assert from 'node:assert/strict';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { compileEpsil } from '../src/epsil/compile-program.js';

const smoke = process.argv.includes('--smoke');
const length = process.argv.includes('--length');
const name = length ? 'Length' : 'Sort';
const root = process.argv.slice(2).find((x) => !x.startsWith('--'));
assert(root, 'Pass the baseline checkout directory.');
const before: typeof compileEpsil = (
  await import(pathToFileURL(resolve(root, 'src/epsil/compile-program.ts')).href)
).compileEpsil;
assert.notEqual(before, compileEpsil);

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function report(row: object) {
  process.stdout.write(JSON.stringify(row) + '\n');
}

report({ node: process.version, load: loadavg(), smoke, baseline: root, name });
for (const size of [0, 8, 256]) {
  // An odd multiplier permutes all residues modulo a power of two.
  const expected = Array.from({ length: size }, (_, i) => i);
  const values = expected.map((x) => (x * 73 + 5) % size);
  const source = length
    ? size ? 'length([' + values.join(',') + '])' : 'length("e\u0301👨‍👩‍👧‍👦")'
    : size ? 'sort([' + values.join(',') + '])' : 'sort("dcba")';
  const answer = length ? size || 2 : size ? expected : 'abcd';
  const routes = [
    { label: 'before', compile: before, numeric: false },
    { label: 'after', compile: compileEpsil, numeric: size > 0 },
  ];
  for (const { compile, numeric } of routes) {
    const control = compile(source, { structured: true, inspectSelection: true });
    assert(control.kind === 'compiled');
    const call = control.program.selection?.entries.find((e) => e.name === name);
    assert(call);
    const specialized = length ? 'Length.dense' : 'Sort.numeric';
    assert.equal(call.implementation, numeric ? specialized : name);
    report({ size: size || 'text', implementation: call.implementation ?? call.name,
      bodyBytes: Buffer.byteLength(control.program.code) });
  }
  const batch = smoke ? 2 : size === 256 ? 300 : 3000;
  const rows = routes.map(() => ({
    compileMs: [] as number[], linkUs: [] as number[], replayUs: [] as number[],
  }));
  for (let round = smoke ? 0 : -3; round < (smoke ? 1 : 11); round++) {
    for (const index of round % 2 ? [1, 0] : [0, 1]) {
      const { compile } = routes[index];
      const start = performance.now();
      const unit = compile(source, { structured: true });
      const built = performance.now();
      assert(unit.kind === 'compiled');
      const linkStart = performance.now();
      const link = unit.program.link();
      const linked = performance.now();
      assert.deepEqual(link.run(), answer);
      let last: unknown;
      const replay = performance.now();
      for (let i = 0; i < batch; i++) last = link.run();
      const end = performance.now();
      assert.deepEqual(last, answer);
      if (round >= 0) {
        rows[index].compileMs.push(built - start);
        rows[index].linkUs.push(1000 * (linked - linkStart));
        rows[index].replayUs.push(1000 * (end - replay) / batch);
      }
    }
  }
  if (!smoke) {
    for (const [index, row] of rows.entries())
      report({
        size: size || 'text', route: routes[index].label, batch,
        compileMs: median(row.compileMs), linkUs: median(row.linkUs),
        replayUs: median(row.replayUs),
      });
  }
}
report({ controls: 'passed', load: loadavg() });
