/** Compare optional host instrumentation with the same closed machine entry.
 * Pass a clean CE checkout as the last argument to check standalone emission. */
import assert from 'node:assert/strict';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  compileEpsil,
  compileHostProgram,
} from '../src/epsil/compile-program.js';
import type { HostOptions } from '../src/epsil/machine-host.js';

const smoke = process.argv.includes('--smoke');
const root = process.argv.slice(2).find((x) => x !== '--smoke');
const baseline: typeof compileEpsil | undefined = root
  ? (
      await import(
        pathToFileURL(resolve(root, 'src/epsil/compile-program.ts')).href
      )
    ).compileEpsil
  : undefined;
const median = (v: number[]) =>
  v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
const controls = {
  iterations: 10000,
  recursion: 256,
  elements: 10000,
  timeMs: 2000,
  cancellation: true,
};
const inputs = { gain: 'real' } as const;
const cases = [
  {
    name: 'cell',
    source: 'let a = 2*gain\na+1',
    expected: (x: number) => 2 * x + 1,
    batch: 1000,
  },
  {
    name: 'loop',
    source: `function total(x: real) {
  let t=0
  for k in 1..10000 { t+=x*k+1 }
  t
}
total(gain)`,
    expected: (x: number) => 50005000 * x + 10000,
    batch: 10,
  },
];
console.log({ node: process.version, load: loadavg(), smoke, baseline: root });
for (const { name, source, expected, batch } of cases) {
  const slot = { type: 'real' as const, value: 2 };
  const env = { inputs: { gain: slot } };
  let events = 0;
  function observe() {
    events++;
  }
  function closed(compile: typeof compileEpsil) {
    const unit = compile(source, { structured: true, inputs });
    assert(unit.kind === 'compiled');
    return {
      code: unit.program.code,
      link() {
        const entry = unit.program.link();
        return () => entry.run({ gain: slot.value });
      },
    };
  }
  function host(options: HostOptions) {
    const unit = compileHostProgram(source, { inputs, ...options });
    assert(unit.kind === 'compiled');
    const services = {
      ...env,
      ...(options.statements ? { statement: observe } : {}),
      ...(options.writes ? { write: observe } : {}),
      ...(options.limits ? { signal: new AbortController().signal } : {}),
    };
    return {
      code: unit.program.code,
      link() {
        const entry = unit.program.link(services);
        assert(entry.kind === 'linked');
        return () => {
          const outcome = entry.run();
          if (outcome.kind !== 'completed') throw Error(outcome.kind);
          return outcome.value;
        };
      },
    };
  }
  const routes = [
    ...(baseline ? [{ route: 'before', build: () => closed(baseline) }] : []),
    { route: 'standalone', build: () => closed(compileEpsil) },
    { route: 'host', build: () => host({}) },
    { route: 'statements', build: () => host({ statements: true }) },
    { route: 'writes', build: () => host({ writes: true, statements: true }) },
    { route: 'limits', build: () => host({ limits: controls }) },
  ];
  if (baseline) assert.equal(closed(baseline).code, closed(compileEpsil).code);
  const results = routes.map(() => ({
    compileMs: [] as number[],
    linkUs: [] as number[],
    firstUs: [] as number[],
    replayUs: [] as number[],
  }));
  for (let round = 0; round < (smoke ? 1 : 6); round++) {
    for (let j = 0; j < routes.length; j++) {
      const index = (round + j) % routes.length;
      const { route, build } = routes[index];
      const result = results[index];
      const start = performance.now();
      const program = build();
      const compiled = performance.now();
      const run = program.link();
      const linked = performance.now();
      events = 0;
      const value = run();
      const first = performance.now();
      assert.equal(value, expected(slot.value));
      if (route === 'writes') assert.equal(events, name === 'loop' ? 10003 : 3);
      if (route === 'statements') assert.equal(events, 2);
      if (smoke) continue;
      if (round) {
        result.compileMs.push(compiled - start);
        result.linkUs.push(1000 * (linked - compiled));
        result.firstUs.push(1000 * (first - linked));
      }
      for (let repeat = 0; repeat < 6; repeat++) {
        let sum = 0;
        const t = performance.now();
        for (let i = 0; i < batch; i++) {
          slot.value = 1 + (i % 2);
          sum += Number(run());
        }
        const elapsed = performance.now() - t;
        assert.equal(sum, ((expected(1) + expected(2)) * batch) / 2);
        if (round && repeat) result.replayUs.push((elapsed * 1000) / batch);
      }
    }
  }
  if (!smoke)
    results.forEach((result, i) =>
      console.log(
        JSON.stringify({
          name,
          route: routes[i].route,
          ...Object.fromEntries(
            Object.entries(result).map(([k, v]) => [k, +median(v).toFixed(3)])
          ),
        })
      )
    );
}
console.log({ passed: true, load: loadavg() });
