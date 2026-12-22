/** Standalone structured compilation. Run with the box lock. To measure an
 * older revision run this script by absolute path from that checkout. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { compileEpsil }: typeof import('../src/epsil/compile-program.js') =
  await import(pathToFileURL(resolve('src/epsil/compile-program.ts')).href);

const control = `function total(x: real) {
 let t=0
 for i in 1..1000 { t += x*i+1 }
 t
}
total(2)`;

const cases: [string, number | string][] = [
  ['loop', 1002000],
  ['graph-algorithms', 64],
  ['bioinformatics', 42],
  ['calendar-and-scheduling', 89],
  ['monkey-interpreter', 30],
  ['text-and-data', 47],
  ['orbital-mechanics', 56],
  ['error-correcting-codes', 83],
  ['hashes-and-ciphers', 40],
  ['data-structures', 56],
  ['logic-and-sets', 120],
];

function measure(source: string, expected: number | string, logs: string[]) {
  // Include all generated helper bodies, even when the entry never calls
  // them. Restore Function before linking or running any code.
  const original = globalThis.Function;
  let bodies = 0;
  let bytes = 0;
  globalThis.Function = new Proxy(original, {
    construct(target, args) {
      bodies++;
      bytes += Buffer.byteLength(args.at(-1));
      return Reflect.construct(target, args);
    },
  });
  const start = performance.now();
  let result;
  try {
    result = compileEpsil(source, { structured: true });
  } finally {
    globalThis.Function = original;
  }
  const compileMs = performance.now() - start;
  if (result.kind !== 'compiled') throw Error(result.message);
  const entryBytes = Buffer.byteLength(result.program.code);
  assert(bytes >= entryBytes && bodies >= 1);
  const lines: string[] = [];
  const link = performance.now();
  const entry = result.program.link({
    log: (line) => {
      lines.push(line);
    },
  });
  const first = performance.now();
  const value = entry.run();
  const firstMs = performance.now() - first;
  const linkMs = first - link;
  assert.equal(value, expected);
  const replay = performance.now();
  for (let i = 0; i < 10; i++) assert.equal(entry.run(), expected);
  const runMs = (performance.now() - replay) / 10;
  assert.deepEqual(lines, Array.from({ length: 11 }, () => logs).flat());
  return { compileMs, linkMs, firstMs, runMs, bodies, bytes, entryBytes };
}

const smoke = process.argv.includes('--smoke');
const args = process.argv.slice(2).filter((arg) => arg !== '--smoke');
// A survey is a repeatability check, never a correctness reference.
// Include every stable compiled entry, even one that reports strict failures.
const traces = new Map<string, string[]>();
const survey = args.indexOf('--survey');
if (survey >= 0) {
  const [, path] = args.splice(survey, 2);
  assert(path && !args.includes('--reference'), 'Use --survey <file> alone');
  cases.length = 0;
  for (const line of readFileSync(path, 'utf8').trim().split('\n')) {
    const row = JSON.parse(line);
    if (row.kind !== 'compiled') continue;
    assert(/^[a-z0-9-]+$/.test(row.name) && !traces.has(row.name));
    assert.equal(typeof row.value, 'string');
    assert.equal(row.value, row.replay);
    assert.deepEqual(row.firstLogs, row.logs);
    cases.push([row.name, row.value]);
    traces.set(row.name, row.logs);
  }
  assert(cases.length);
}
const reference = args.indexOf('--reference');
const timings = new Map<string, number>();
if (reference >= 0) {
  const [, path] = args.splice(reference, 2);
  for (const line of readFileSync(path, 'utf8').trim().split('\n')) {
    const row = JSON.parse(line);
    const count = cases.find(([name]) => name === row.name)?.[1];
    if (
      row.pass &&
      count &&
      row.value === JSON.stringify(count + ' passed, 0 failed') &&
      row.interpreterMs > 0
    )
      timings.set(row.name, row.interpreterMs);
  }
}
const selected = args;
for (const arg of selected)
  assert(
    cases.some(([name]) => name === arg),
    'Unknown case ' + arg
  );
for (const [name, count] of cases) {
  if (selected.length && !selected.includes(name)) continue;
  const source =
    name === 'loop'
      ? control
      : readFileSync('test/epsil/applications/' + name + '.epsil', 'utf8');
  const expected =
    name === 'loop' || survey >= 0 ? count : count + ' passed, 0 failed';
  const logs = traces.get(name) ?? [];
  const { bodies, bytes, entryBytes } = measure(source, expected, logs);
  if (smoke) {
    console.log({ name, expected, bodies, bytes, entryBytes });
    break;
  }
  const samples = Array.from({ length: 5 }, () =>
    measure(source, expected, logs)
  );
  const median = (key: 'compileMs' | 'linkMs' | 'firstMs' | 'runMs') =>
    samples.map((s) => s[key]).sort((a, b) => a - b)[2];
  const compileMs = median('compileMs'),
    linkMs = median('linkMs'),
    firstMs = median('firstMs'),
    runMs = median('runMs');
  const interpreterMs = timings.get(name);
  if (reference >= 0 && name !== 'loop')
    assert(interpreterMs, 'No passing reference for ' + name);
  // C + L + F + (n - 1)R <= nI. No finite crossing if replay
  // cannot recover the first invocation's deficit.
  const initial = compileMs + linkMs + firstMs;
  const breakEven = !interpreterMs
    ? undefined
    : initial <= interpreterMs
      ? 1
      : interpreterMs > runMs
        ? Math.ceil((initial - runMs) / (interpreterMs - runMs))
        : null;
  console.log(
    JSON.stringify({
      name,
      ...(survey >= 0 ? { summary: expected, logCount: logs.length } : {}),
      bodies,
      bytes,
      entryBytes,
      compileMs,
      linkMs,
      firstMs,
      runMs,
      interpreterMs,
      speedup: interpreterMs === undefined ? undefined : interpreterMs / runMs,
      breakEven,
    })
  );
}
