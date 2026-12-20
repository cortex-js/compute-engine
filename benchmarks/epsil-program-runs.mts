/** Run in fresh processes under the box lock, once per argument. */
import { strict as assert } from 'node:assert';
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../src/compute-engine.js';
import { executeEpsil } from '../src/epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';

const source = `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(offset)
a = twice(a)
a`;

function prepare(route: string) {
  if (route === 'artifact') {
    const result = compileEpsil(source, { inputs: { offset: 'real' } });
    if (result.kind !== 'compiled') throw Error(result.message);
    const executable = result.program.link();
    return (offset: number) => executable.run({ offset });
  }
  assert.equal(route, 'statements');
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.declare('offset', 'real');
  return (offset: number) => {
    ce.assign('offset', offset);
    // A type cannot be declared twice in the same scope.
    ce.pushScope();
    try {
      const result = executeEpsil(ce, source, { mode: 'compile' });
      if (
        result.diagnostics.length ||
        result.statements.some((x) => x.route === 'interpreted')
      )
        throw Error(JSON.stringify([result.diagnostics, result.statements]));
      return result.value.re;
    } finally {
      ce.popScope();
    }
  };
}

const route = process.argv[2];
const start = performance.now();
const run = prepare(route);
const prepared = performance.now();
const first = run(3);
const end = performance.now();
assert.equal(first, 12);

// Amortize timer overhead over batches. Alternate inputs and verify every
// answer. Report costs per invocation, including input and output conversion.
function batch(n: number): number {
  const before = performance.now();
  for (let i = 0; i < n; i++) {
    const offset = i % 2 === 0 ? 3 : 5;
    if (run(offset) !== 4 * offset) throw Error('Incorrect result');
  }
  return ((performance.now() - before) * 1000) / n;
}
const n = route === 'artifact' ? 10000 : 10;
batch(n);
const samples = Array.from({ length: 11 }, () => batch(n));
console.log(
  JSON.stringify({
    route,
    node: process.version,
    setupMs: prepared - start,
    firstRunMs: end - prepared,
    n,
    microsecondsPerRun: samples,
    medianUs: [...samples].sort((a, b) => a - b)[5],
  })
);
