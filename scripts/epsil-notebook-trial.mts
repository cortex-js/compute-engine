/**
 * Opt-in comparison with Tycho's notebook graph and its installed CE.
 *   node --import tsx scripts/epsil-notebook-trial.mts ../tycho
 * Run only these trusted, straight-line fixtures. The graph owns its limits.
 * The private compiler runs separately and never replaces the host evaluator.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileHostProgram } from '../src/epsil/compile-program.js';
import { compileCell } from '../src/epsil/compile-cell.js';
import { ProgramFrame } from '../src/epsil/program-frame.js';

const root = process.argv[2];
assert(root, 'Pass the path to the Tycho checkout with dependencies installed.');
const requireHost = createRequire(resolve(root, 'package.json'));
const installed = await import(
  pathToFileURL(requireHost.resolve('@cortex-js/compute-engine')).href
);
function notebookModule(name: string) {
  const path = resolve(root, 'src/graph-paper/notebook', name + '.ts');
  return import(pathToFileURL(path).href);
}
const { createCeNotebookEvaluator } = await notebookModule('ce-notebook-evaluator');
const { createNotebookComputeDocument } = await notebookModule('notebook-compute-graph');
const { DEFAULT_NOTEBOOK_CALCULATION } = await notebookModule('notebook-calculation');

const sources = {
  local: `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(3)
a = twice(a)
print(a)
a`,
  isolated: 'a*2',
  continued: 'print(2)\nRuntimeError("bad")\nprint(7)\n3',
  final: 'RuntimeError("bad")',
  invalid: 'let a: real = "text"\na',
  decimal: '0.1 + 0.2',
  third: '1/3',
};
const items = Object.entries(sources).map(([id, source]) => ({
  kind: 'cortex',
  id,
  source,
  execute: true,
  limits: { timeLimitMs: 20_000, iterationLimit: 1_000_000, recursionLimit: 256 },
}));

// A code cell in Tycho defines no names in the surrounding section.
function prepare(source: string) {
  const frame = new ProgramFrame();
  const cell = compileCell(source, frame, { expose: [] });
  if (cell.kind !== 'compiled') return cell;
  const prints: string[] = [];
  const linked = cell.program.link(frame, {
    print: (n) => prints.push(String(n)),
  });
  return {
    kind: cell.kind,
    run() {
      prints.length = 0;
      const result = linked.run();
      assert.deepEqual(result.writes, []);
      assert.deepEqual([...frame.bindings()], []);
      return { ...result, prints: [...prints] };
    },
  };
}

const evaluator = createCeNotebookEvaluator(() => new installed.ComputeEngine());
const document = createNotebookComputeDocument(evaluator);
const programs = new Map<string, ReturnType<typeof compileHostProgram>>();
const cells = new Map<string, ReturnType<typeof prepare>>();
try {
  for (const numericPrecision of ['machine', 50, 'machine'] as const) {
    evaluator.setCalculation({ ...DEFAULT_NOTEBOOK_CALCULATION, numericPrecision });
    const { epsilRuns } = document.recompute([{ head: 's', items }]);
    const decimal = epsilRuns.get('decimal').value;
    // The current notebook keeps a rational even at machine precision.
    assert.deepEqual(epsilRuns.get('third').output.json, ['Rational', 1, 3]);
    assert.deepEqual(decimal, {
      k: 'num',
      n: numericPrecision === 'machine' ? '0.30000000000000004' : '0.3',
    });
    const compiled: string[] = [];
    let structured = 0;
    const refused: string[] = [];
    if (numericPrecision === 'machine') {
      for (const { id, source } of items) {
        const host = epsilRuns.get(id);
        const unit =
          programs.get(id) ??
          compileHostProgram(source, {
            limits: { iterations: 1_000_000, recursion: 256 },
          });
        programs.set(id, unit);
        if (id === 'invalid') assert.equal(unit.kind, 'invalid');
        else if (id === 'isolated') assert.equal(unit.kind, 'declined');
        else {
          assert(unit.kind === 'compiled', id);
          structured++;
          const lines: string[] = [];
          const linked = unit.program.link({
            log: (_, line) => void lines.push(line),
          });
          assert(linked.kind === 'linked');
          const outcome = linked.run();
          assert(outcome.kind === 'completed');
          assert.deepEqual(lines, host.prints ?? []);
          assert.equal(outcome.snapshot, undefined);
          if (id === 'final') assert.deepEqual(outcome.value, Error('bad'));
          else if (id === 'third') assert.equal(outcome.value, 1 / 3);
          else assert.equal(outcome.value, host.output.json);
          assert.deepEqual(
            outcome.diagnostics.map((d) => d.site.range),
            id === 'continued' ? [host.sourceDiagnostics[0].range] : []
          );
        }
        const cell = cells.get(id) ?? prepare(source);
        cells.set(id, cell);
        if (id === 'third') {
          assert.equal(cell.kind, 'declined');
          refused.push(id);
          continue;
        }
        if (id === 'isolated') {
          assert.deepEqual(host.unresolvedSymbols, ['a']);
          assert.equal(cell.kind, 'declined');
          refused.push(id);
          continue;
        }
        if (id === 'invalid') {
          assert.equal(host.status, 'invalid');
          assert(cell.kind === 'invalid');
          assert.deepEqual(cell.range, host.sourceDiagnostics[0].range);
          refused.push(id);
          continue;
        }
        assert.equal(host.status, 'ok');
        assert(cell.kind === 'compiled', id);
        const result = cell.run();
        compiled.push(id);
        assert.deepEqual(result.prints, host.prints ?? []);
        if (id === 'final') {
          assert.deepEqual(result.value, { error: 'bad' });
          assert.equal(host.finalError, 'Bad');
          assert.deepEqual(result.diagnostics, []);
        } else {
          assert.equal(result.value, host.output.json);
          assert.deepEqual(
            result.diagnostics,
            id === 'continued'
              ? [{ error: 'bad', range: host.sourceDiagnostics[0].range }]
              : []
          );
        }
        assert.deepEqual(host.diagnostics, ['continued', 'final'].includes(id) ? ['Bad'] : []);
      }
    }
    process.stdout.write(
      JSON.stringify({
        tychoCE: installed.version,
        numericPrecision,
        decimal,
        compiled,
        refused,
        structured,
      }) + '\n'
    );
  }
} finally {
  document.dispose();
}
