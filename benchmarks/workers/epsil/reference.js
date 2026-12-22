// esbuild resolves the notebook modules and CE dependency from Tycho.
// oxlint-disable-next-line no-restricted-imports -- Resolve Tycho's installed CE in this trial.
import { ComputeEngine, version } from '@cortex-js/compute-engine';
import { createCeNotebookEvaluator } from './ce-notebook-evaluator.ts';
import { createNotebookComputeDocument } from './notebook-compute-graph.ts';
import { DEFAULT_NOTEBOOK_CALCULATION } from './notebook-calculation.ts';
// oxlint-disable-next-line no-restricted-imports -- Private alias supplied by the benchmark.
import { install } from 'trial-worker';

const evaluator = createCeNotebookEvaluator(() => new ComputeEngine());
const graph = createNotebookComputeDocument(evaluator);
install(({ source, precision, gain, cell, iterations, id }) => {
  evaluator.setCalculation({
    ...DEFAULT_NOTEBOOK_CALCULATION, numericPrecision: precision,
  });
  const items = gain === undefined ? [] : [
    { kind: 'slider', id: 'control', name: 'gain', value: gain },
  ];
  items.push({
    kind: 'cortex', id: cell, source, execute: true, runId: id,
    limits: { timeLimitMs: 2000, iterationLimit: iterations, recursionLimit: 32 },
  });
  const run = graph.recompute([{ head: 'group', items }]).epsilRuns.get(cell);
  return {
    version, status: run.status, prints: run.prints ?? [], value: run.output?.json,
    ranges: run.sourceDiagnostics?.map((d) => d.range) ?? [],
  };
});
