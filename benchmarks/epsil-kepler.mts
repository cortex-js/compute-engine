/**
 * Phase B of the program compiler. Run each timed route in a fresh process
 * under the box lock. --smoke checks both without collecting timings.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../src/compute-engine.js';
import { compile } from '../src/compute-engine/compilation/compile-expression.js';
import { executeEpsil } from '../src/epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';

const file = new URL(
  '../test/epsil/applications/orbital-mechanics.epsil',
  import.meta.url
);
const source = readFileSync(file, 'utf8').match(/^function keplerE\([^]*?^}/m)?.[0];
assert(source, 'Expected the keplerE definition from orbital mechanics');

// Three independent SciPy references from the application and the circular
// orbit control. The second and third rows vary only the eccentricity.
const inputs = [
  { angle: Math.PI / 6, ecc: 0.1 },
  { angle: 1, ecc: 0 },
  { angle: 1, ecc: 0.5 },
  { angle: 3, ecc: 0.9 },
];
const expected = [0.5782551344400951, 1, 1.4987011335178484, 3.0670374966306886];

function prepare(route: 'direct' | 'artifact', definition: string) {
  if (route === 'artifact') {
    const result = compileEpsil(definition + '\nkeplerE(angle,ecc)', {
      inputs: { angle: 'real', ecc: 'real' },
    });
    if (result.kind !== 'compiled') throw Error(result.message);
    assert.deepEqual(result.program.services, []);
    return { code: result.program.code, run: result.program.link().run };
  }

  // The same baseline as scripts/epsil-capabilities.mts. Install just the
  // function, then compile its call once with two unassigned real inputs.
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  assert.deepEqual(executeEpsil(ce, definition).diagnostics, []);
  ce.declare('angle', 'real');
  ce.declare('ecc', 'real');
  const call = ce.function('keplerE', [ce.symbol('angle'), ce.symbol('ecc')]);
  const result = compile(call, { fallback: false, constantFold: false });
  assert(result.run);
  return {
    code: (result.preamble ?? '') + '\n' + result.code,
    run: result.run,
  };
}

function trial(route: 'direct' | 'artifact', definition: string, timed: boolean) {
  const environment = {
    route,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: availableParallelism(),
    load: loadavg(),
    precision: 'machine',
  };
  const start = timed ? performance.now() : 0;
  const { code, run } = prepare(route, definition);
  const ready = timed ? performance.now() : 0;
  const first = run(inputs[0]);
  const end = timed ? performance.now() : 0;
  const answers = [first, ...inputs.slice(1).map((input) => run(input))];
  for (const [i, answer] of answers.entries()) {
    assert(typeof answer === 'number' && Math.abs(answer - expected[i]) < 1e-13);
    const { angle, ecc } = inputs[i];
    assert(Math.abs(answer - ecc * Math.sin(answer) - angle) < 1e-13);
  }
  const result = { ...environment, answers, codeBytes: Buffer.byteLength(code) };
  if (!timed) return { ...result, code };

  // Include the entry's own input handling. Use the same data and check
  // every replay against the corresponding verified answer.
  const calls = 40000;
  function batch() {
    for (let i = 0; i < calls; i++) {
      const k = i % inputs.length;
      if (run(inputs[k]) !== answers[k]) throw Error('Inconsistent replay');
    }
  }
  batch();
  const samples = Array.from({ length: 11 }, () => {
    const before = performance.now();
    batch();
    return ((performance.now() - before) * 1000) / calls;
  });
  return {
    ...result,
    setupMs: ready - start,
    firstRunMs: end - ready,
    warmupCalls: calls,
    callsPerBatch: calls,
    microsecondsPerRun: samples,
    medianUs: [...samples].sort((a, b) => a - b)[5],
  };
}

const mode = process.argv[2];
assert(mode === '--smoke' || mode === 'direct' || mode === 'artifact');
if (mode === '--smoke') {
  for (const route of ['direct', 'artifact'] as const)
    process.stdout.write(JSON.stringify(trial(route, source, false)) + '\n');
} else process.stdout.write(JSON.stringify(trial(mode, source, true)) + '\n');
