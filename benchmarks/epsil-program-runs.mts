/** Run in fresh processes under the box lock, once per argument. */
import { strict as assert } from 'node:assert';
import { performance } from 'node:perf_hooks';
import { ComputeEngine } from '../src/compute-engine.js';
import { compile } from '../src/compute-engine/compilation/compile-expression.js';
import { compileCell } from '../src/epsil/compile-cell.js';
import { ProgramFrame } from '../src/epsil/program-frame.js';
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

// Verbatim Tycho tests. The notebook cell keeps locals private. Each
// prelude publishes all its definitions and the final variable.
const fixtures = {
  slider: 'let m = 2\nn + m',
  capture: 'let s1 = 0.5\nfunction f(k) { s1 * k }\nlet r1 = f(4)',
  forward: 'let a1 = g(2)\nfunction g(n) { h(n) + 1 }\nfunction h(n) { n * 2 }',
};
type Fixture = keyof typeof fixtures;

function host(fixture: Fixture, route: string) {
  const source = fixtures[fixture];
  const output = fixture === 'capture' ? 'r1' : fixture === 'forward' ? 'a1' : undefined;
  if (route === 'cell') {
    const frame = new ProgramFrame();
    const result = compileCell(source, frame,
      output ? {} : { inputs: { n: 'real' }, expose: [] }
    );
    if (result.kind !== 'compiled') throw Error(result.message);
    const linked = result.program.link(frame);
    return (n: number) => {
      const r = output ? linked.run() : linked.run({ n });
      if (r.diagnostics.length) throw Error(JSON.stringify(r.diagnostics));
      return output ? frame.read(frame.lookup(output)!) : r.value;
    };
  }

  const ce = new ComputeEngine({ precision: 'machine' });
  if (route === 'function') {
    // A prepared function omits publication on replay. For the slider
    // give the same block a real parameter. For the preludes prepare
    // once, then time the already defined helper on its original input.
    if (output) {
      const result = executeEpsil(ce, source, { mode: 'compile' });
      assert.deepEqual(result.diagnostics, []);
      assert.equal(ce.symbol(output).evaluate().re, expected(3));
    }
    const literal = ce.box([
      'Function',
      output
        ? [fixture === 'capture' ? 'f' : 'g', 'arg']
        : ['Block', ['Declare', 'm', { str: 'real' }, 2], ['Add', 'm', 'arg']],
      ['Typed', 'arg', { str: 'real' }],
    ]);
    const compiled = compile(literal, { to: 'javascript', fallback: false });
    assert.equal(compiled.calling, 'lambda');
    return (n: number) => compiled.run(output ? (fixture === 'capture' ? 4 : 2) : n);
  }

  assert.equal(route, 'statements');
  if (!output) ce.declare('n', 'real');
  return (n: number) => {
    if (!output) ce.assign('n', n);
    ce.pushScope();
    try {
      const result = executeEpsil(ce, source, { mode: 'compile' });
      if (result.diagnostics.length || result.statements.some((s) => s.route === 'interpreted'))
        throw Error(JSON.stringify([result.diagnostics, result.statements]));
      return output ? ce.symbol(output).evaluate().re : result.value.re;
    } finally {
      ce.popScope();
    }
  };
}

const fixture = process.argv[3] as Fixture | undefined;
if (fixture) assert(Object.hasOwn(fixtures, fixture));
function expected(n: number) {
  switch (fixture) {
    case 'slider': return n + 2;
    case 'capture': return 2;
    case 'forward': return 5;
    default: return 4 * n;
  }
}

const route = process.argv[2];
const start = performance.now();
const run = fixture ? host(fixture, route) : prepare(route);
const prepared = performance.now();
const first = run(3);
const end = performance.now();
assert.equal(first, expected(3));

// Amortize timer overhead over batches. Alternate inputs and verify every
// answer. Report costs per invocation, including input and output conversion.
function batch(n: number): number {
  const before = performance.now();
  for (let i = 0; i < n; i++) {
    const offset = i % 2 === 0 ? 3 : 5;
    if (run(offset) !== expected(offset)) throw Error('Incorrect result');
  }
  return ((performance.now() - before) * 1000) / n;
}
const n = route === 'statements' ? 10 : 10000;
batch(n);
const samples = Array.from({ length: 11 }, () => batch(n));
console.log(
  JSON.stringify({
    route,
    fixture,
    node: process.version,
    setupMs: prepared - start,
    firstRunMs: end - prepared,
    n,
    microsecondsPerRun: samples,
    medianUs: [...samples].sort((a, b) => a - b)[5],
  })
);
