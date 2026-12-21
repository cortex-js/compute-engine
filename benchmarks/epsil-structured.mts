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

const cases = [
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
] as const;

function measure(source: string, expected: number | string) {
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
  const entry = result.program.link({ log: (line) => assert.fail(line) });
  assert.equal(entry.run(), expected);
  const replay = performance.now();
  for (let i = 0; i < 10; i++) assert.equal(entry.run(), expected);
  const runMs = (performance.now() - replay) / 10;
  return { compileMs, runMs, bodies, bytes, entryBytes };
}

const smoke = process.argv.includes('--smoke');
const selected = process.argv.slice(2).filter((arg) => arg !== '--smoke');
for (const arg of selected)
  assert(cases.some(([name]) => name === arg), 'Unknown case ' + arg);
for (const [name, count] of cases) {
  if (selected.length && !selected.includes(name)) continue;
  const source = name === 'loop' ? control :
    readFileSync('test/epsil/applications/' + name + '.epsil', 'utf8');
  const expected = name === 'loop' ? count : count + ' passed, 0 failed';
  const { bodies, bytes, entryBytes } = measure(source, expected);
  if (smoke) {
    console.log({ name, expected, bodies, bytes, entryBytes });
    break;
  }
  const samples = Array.from({ length: 5 }, () => measure(source, expected));
  const median = (key: 'compileMs' | 'runMs') =>
    samples.map((s) => s[key]).sort((a, b) => a - b)[2];
  console.log(JSON.stringify({
    name, bodies, bytes, entryBytes, compileMs: median('compileMs'), runMs: median('runMs'),
  }));
}
