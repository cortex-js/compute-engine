/** Closed machine programs only. Run the corpus under the shared box lock.
 * With explicit application names require every one to pass. */
import { readdirSync, readFileSync } from 'node:fs';
import { ComputeEngine, isString } from '../src/compute-engine.js';
import { executeEpsil } from '../src/epsil/execute-epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';

const root = 'test/epsil/applications/';
const args = process.argv.slice(2);
const compare = args[0] === '--compare';
if (compare) args.shift();
const selected = args.length
  ? args.map((name) => name + '.epsil')
  : readdirSync(root).filter((name) => name.endsWith('.epsil')).sort();

let passed = 0;
let differences = 0;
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
    const replay = entry.run();
    const pass = expected && value === expected && replay === expected && !logs.length;
    if (pass) passed++;
    console.log(file, pass ? 'PASS' : 'FAIL', value, logs.slice(0, 6));
    if (compare) {
      // Only after both machine runs. The reference cannot supply a result
      // to the artifact, rescue a decline or contribute to coverage.
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      const lines: string[] = [];
      ce.effects = {
        console: { log: (line) => void lines.push(line), readLine: () => undefined },
      };
      const ref = executeEpsil(ce, source, { mode: 'interpret' });
      const errors = ref.diagnostics.filter((d) => d.severity === 'error');
      const same = isString(ref.value) && ref.value.string === value &&
        replay === value && !logs.length && !lines.length && !errors.length;
      if (!same) differences++;
      console.log(file, same ? 'MATCH' : 'DIFFERENCE', ref.value.toString(),
        lines.slice(0, 6), errors.slice(0, 3).map((d) => d.message));
    }
  } catch (e) {
    if (compare) differences++;
    console.log(file, String(e), logs.slice(0, 3));
  }
}
console.log(passed + '/' + selected.length + ' passed twice');
if (differences || (args.length && passed !== selected.length)) process.exitCode = 1;
