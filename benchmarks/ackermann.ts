// npx tsx benchmarks/ackermann.ts
import { strict as assert } from 'node:assert';
import { performance } from 'node:perf_hooks';
import { ComputeEngine, compile } from '../src/compute-engine.js';
import { toBigint } from '../src/compute-engine/boxed-expression/numerics.js';
import { ackermann } from '../src/compute-engine/numerics/integer-functions.js';

const ce = new ComputeEngine();
ce.jit = 'off';
ce.declare('m', 'integer');
ce.declare('n', 'integer');
const run = compile(ce.expr(['Ackermann', 'm', 'n']), {
  mode: 'bigint',
  fallback: false,
}).run!;

// Reference implementation for the small inputs only.
function recursive(m: bigint, n: bigint): bigint {
  if (m === 0n) return n + 1n;
  return recursive(m - 1n, n === 0n ? 1n : recursive(m, n - 1n));
}

let sink: unknown;
function measure(label: string, count: number, call: (i: number) => unknown) {
  const times: number[] = [];
  for (let round = -2; round < 7; round++) {
    const start = performance.now();
    for (let i = 0; i < count; i++) sink = call(i);
    if (round >= 0) times.push(((performance.now() - start) * 1e6) / count);
  }
  times.sort((a, b) => a - b);
  console.log(label, times[3].toFixed(1), 'ns/call', count, 'calls/round');
}

console.log(process.version, process.arch, 'precision', ce.precision);
console.log('Two warmups, median of seven rounds. No decimal formatting.');
const start = performance.now();
const first = ackermann(4n, 2n);
const elapsed = performance.now() - start;
assert.equal(first, 2n ** 65536n - 3n);
console.log('First A(4, 2) kernel call (single observation)', elapsed * 1e3, 'µs');
for (const [label, inputs, count] of [
  ['small', [[3n, 2n], [3n, 3n], [3n, 4n]], 200_000],
  ['large', [[4n, 2n]], 4_000],
  ['over limit', [[4n, 3n], [5n, 1n], [6n, 0n]], 200_000],
] as const) {
  const args = inputs.map(([m, n]) => ({ m, n }));
  const at = (i: number) => args[i % args.length];
  const kernel = (i: number) => ackermann(at(i).m, at(i).n);
  const compiled = (i: number) => run(at(i));
  const evaluate = (i: number) =>
    ce.expr(['Ackermann', Number(at(i).m), Number(at(i).n)]).evaluate();
  for (const [i, { m, n }] of args.entries()) {
    const expected =
      m === 3n ? recursive(m, n) : n === 2n ? 2n ** 65536n - 3n : undefined;
    assert.equal(kernel(i), expected);
    assert.equal(compiled(i), expected ?? NaN);
    const result = evaluate(i);
    if (expected === undefined)
      assert.deepEqual(result.json, [
        'Add', -3, ['KnuthUpArrow', 2, Number(m - 2n), Number(n + 3n)],
      ]);
    else assert.equal(toBigint(result), expected);
  }
  console.log(label);
  if (label === 'small')
    measure('recursive', 120, (i) => recursive(at(i).m, at(i).n));
  if (label === 'large')
    measure('fresh shift and subtract', count, () => (1n << 65536n) - 3n);
  measure('kernel', count, kernel);
  measure('compiled bigint', Math.min(count, 20_000), compiled);
  measure('ce.expr + evaluate', 500, evaluate);
}
assert.ok(sink);
