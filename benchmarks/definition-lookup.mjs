/** Compare definition reads before and after a program replaces a function.
 * Each checkout runs in its own process so it has its own module state. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

async function worker(root) {
  const source = (file) => pathToFileURL(resolve(root, 'src', file)).href;
  const { ComputeEngine } = await import(source('compute-engine.ts'));
  const { executeEpsil } = await import(source('epsil.ts'));
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  const x = ce.symbol('x');
  const expr = ce.box(['Add', ['Square', 'x'], ['Multiply', 3, 'x'], 2]);

  function replace(target) {
    const run = (text) => {
      const { diagnostics, value } = executeEpsil(target, text);
      assert.deepEqual(diagnostics, []);
      return value.json;
    };
    assert.equal(
      run('function f(x: real) { x + 1 }\nfunction g(u: real) { f(u) }\ng(1)'),
      2
    );
    assert.equal(run('let f = (x: real) => x + 100\ng(1)'), 101);
  }

  function measure() {
    let count = 0;
    const start = performance.now();
    for (let i = 0; i < 2_000_000; i++) {
      if (x.valueDefinition) count++;
      if (expr.operatorDefinition) count++;
    }
    const middle = performance.now();
    let sum = 0;
    for (let i = 0; i < 1000; i++) {
      ce.assign('x', i % 2);
      sum += expr.evaluate().re;
    }
    const end = performance.now();
    assert.equal(count, 4_000_000);
    assert.equal(sum, 4000);
    return [middle - start, end - middle];
  }

  process.on('message', (command) => {
    if (command === 'other') replace(new ComputeEngine());
    if (command === 'same') replace(ce);
    process.send(command === 'run' ? measure() : ce.precision);
  });
  process.send(ce.precision);
}

async function request(child, command) {
  return new Promise((resolve, reject) => {
    const failed = (code) => reject(new Error(`Worker exited with ${code}`));
    child.once('exit', failed);
    child.once('message', (result) => {
      child.off('exit', failed);
      resolve(result);
    });
    if (command) child.send(command);
  });
}

async function compare(roots) {
  const smoke = roots.includes('--smoke');
  const warmup = smoke ? 0 : 9;
  const rounds = smoke ? 1 : 21;
  const children = [];
  console.log({ node: process.version, load: loadavg(), warmup, rounds });
  try {
    for (const root of roots.filter((arg) => arg !== '--smoke')) {
      const child = fork(new URL(import.meta.url), [root]);
      children.push({ root, child });
      console.log({ root, precision: await request(child) });
    }
    for (const mode of ['clean', 'other', 'same']) {
      for (const entry of children) {
        entry.samples = [];
        await request(entry.child, mode);
      }
      for (let i = 0; i < warmup + rounds; i++) {
        for (const { child, samples } of children) {
          const times = await request(child, 'run');
          if (i >= warmup) samples.push(times);
        }
        children.reverse();
      }
      if (smoke) continue;
      for (const { root, samples } of children) {
        const median = (index) =>
          samples.map((pair) => pair[index]).sort((a, b) => a - b)[rounds >> 1];
        console.log({
          root,
          mode,
          readsMs: median(0),
          evaluationMs: median(1),
        });
      }
    }
  } finally {
    for (const { child } of children) if (child.connected) child.disconnect();
  }
}

if (process.send) await worker(process.argv[2]);
else await compare(['.', ...process.argv.slice(2)]);
