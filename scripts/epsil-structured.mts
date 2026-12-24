/** Closed machine programs only. Run the corpus under the shared box lock.
 * Pass --words after --json or --compare to select the private integer pilot.
 * --selection [--words] emits compile-only JSON lines with a parity check.
 * For execution with explicit names require every application to pass. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { ComputeEngine, isString } from '../src/compute-engine.js';
import { executeEpsil } from '../src/epsil/execute-epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';
import { coreMonicSolve, coreNSolve } from '../src/epsil/machine-core-calls.js';

const root = 'test/epsil/applications/';
const args = process.argv.slice(2);
const inspectSelection = args[0] === '--selection';
const json = inspectSelection || args[0] === '--json';
if (json) args.shift();
const compare = !json && args[0] === '--compare';
if (compare) args.shift();
const experimentalWords = args[0] === '--words';
if (experimentalWords) args.shift();
const selected = args.length
  ? args.map((name) =>
      existsSync(root + name + '/main.epsil') ? name : name + '.epsil'
    )
  : readdirSync(root)
      .filter(
        (name) =>
          name.endsWith('.epsil') || existsSync(root + name + '/main.epsil')
      )
      .sort();

let passed = 0;
let differences = 0;
for (const file of selected) {
  const name = file.replace(/\.epsil$/, '');
  if (file === name) {
    const reason = 'Multi-file entry requires module linking.';
    if (json) console.log(JSON.stringify({ name, kind: 'declined', reason }));
    else console.log(file, 'declined', reason);
    continue;
  }
  const source = readFileSync(root + file, 'utf8');
  const expected = [
    ...source.matchAll(/^\/\/ ➔ "(\d+ passed, 0 failed)"$/gm),
  ].at(-1)?.[1];
  const logs: string[] = [];
  let compiled = false;
  try {
    const result = compileEpsil(source, {
      structured: true,
      experimentalWords,
      inspectSelection,
    });
    if (inspectSelection) {
      const baseline = compileEpsil(source, { structured: true, experimentalWords });
      if (result.kind === 'compiled') {
        assert(baseline.kind === 'compiled', 'Selection changed admission.');
        const { selection, code, services } = result.program;
        assert(selection, 'Missing selection.');
        assert.equal(code, baseline.program.code, 'Selection changed emission.');
        assert.deepEqual(services, baseline.program.services);
        console.log(JSON.stringify({ name, kind: result.kind, services, selection }));
        continue;
      }
      assert.deepEqual(result, baseline, 'Selection changed diagnostics.');
    }
    if (result.kind !== 'compiled') {
      const [a, b] = result.range;
      const site = source.slice(a, Math.min(a + 58, b)).replaceAll('\n', ' ');
      if (json)
        console.log(
          JSON.stringify({
            name,
            kind: result.kind,
            reason: result.message,
            site,
          })
        );
      else console.log(file, result.kind, result.message.slice(0, 135), site);
      continue;
    }
    compiled = true;
    const entry = result.program.link({
      log: (line) => logs.push(line),
      nSolve: coreNSolve,
      monicSolve: coreMonicSolve,
    });
    const value = entry.run();
    const firstLogs = logs.splice(0);
    const replay = entry.run();
    const pass =
      expected &&
      value === expected &&
      replay === expected &&
      !firstLogs.length &&
      !logs.length;
    if (pass) passed++;
    if (json)
      console.log(
        JSON.stringify({
          name,
          kind: result.kind,
          expected,
          value,
          replay,
          firstLogs,
          logs,
          pass,
        })
      );
    else console.log(file, pass ? 'PASS' : 'FAIL', value, firstLogs, logs);
    if (compare) {
      // Only after both machine runs. The reference cannot supply a result
      // to the artifact, rescue a decline or contribute to coverage.
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      const lines: string[] = [];
      ce.effects = {
        console: {
          log: (line) => void lines.push(line),
          readLine: () => undefined,
        },
      };
      const ref = executeEpsil(ce, source, { mode: 'interpret' });
      const errors = ref.diagnostics.filter((d) => d.severity === 'error');
      const same =
        isString(ref.value) &&
        ref.value.string === value &&
        replay === value &&
        !firstLogs.length &&
        !logs.length &&
        !lines.length &&
        !errors.length;
      if (!same) differences++;
      console.log(
        file,
        same ? 'MATCH' : 'DIFFERENCE',
        ref.value.toString(),
        lines.slice(0, 6),
        errors.slice(0, 3).map((d) => d.message)
      );
    }
  } catch (e) {
    if (compare || inspectSelection) differences++;
    if (json)
      console.log(
        JSON.stringify({
          name,
          kind: compiled ? 'compiled' : 'error',
          error: String(e),
          logs,
        })
      );
    else console.log(file, String(e), logs.slice(0, 3));
  }
}
if (!json) console.log(passed + '/' + selected.length + ' passed twice');
if (differences || (!inspectSelection && args.length && passed !== selected.length))
  process.exitCode = 1;
