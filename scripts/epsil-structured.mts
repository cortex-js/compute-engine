/** Closed machine programs only. Run the corpus under the shared box lock.
 * With explicit application names require every one to pass. */
import { readdirSync, readFileSync } from 'node:fs';
import { compileEpsil } from '../src/epsil/compile-program.js';

const root = 'test/epsil/applications/';
const args = process.argv.slice(2);
const selected = args.length
  ? args.map((name) => name + '.epsil')
  : readdirSync(root).filter((name) => name.endsWith('.epsil')).sort();

let passed = 0;
for (const file of selected) {
  const source = readFileSync(root + file, 'utf8');
  const expected = [...source.matchAll(/^\/\/ ➔ "(\d+ passed, 0 failed)"$/gm)].at(-1)?.[1];
  const logs: string[] = [];
  try {
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') {
      const [a, b] = result.range;
      const site = source.slice(a, Math.min(a + 58, b)).replaceAll('\n', ' ');
      console.log(file, result.kind, result.message.slice(0, 135), site);
      continue;
    }
    const entry = result.program.link({ log: (line) => logs.push(line) });
    const value = entry.run();
    const pass = expected && value === expected && !logs.length &&
      entry.run() === expected && !logs.length;
    if (pass) passed++;
    console.log(file, pass ? 'PASS' : 'FAIL', value, logs.slice(0, 6));
  } catch (e) {
    console.log(file, String(e), logs.slice(0, 3));
  }
}
console.log(passed + '/' + selected.length + ' passed twice');
if (args.length && passed !== selected.length) process.exitCode = 1;
