import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const application = readFileSync(
  join(__dirname, 'applications/combinatorics-and-sequences.epsil'),
  'utf8'
);
function section(start: string, end: string) {
  const i = application.indexOf(start);
  const j = application.indexOf(end, i);
  if (i < 0 || j < 0) throw Error(start);
  return application.slice(i, j);
}
const helper = section('let passed =', '// 1. Permutations');
const series = section('check(\n  "library series', '// 7. Necklaces');
const geometric = section('check("geometric rSolve"', '// Pochhammer');
const sums = section('let squaresClosed', '// Numeric sums');

test.each([
  [series, 1],
  [geometric, 1],
  [sums, 7],
] as const)('compares a closed identity in %s', (body, count) => {
  const source = helper + body + '\npassed';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(ref.value.re).toBe(count);
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link({ log: jest.fn() });
  expect(entry.run()).toBe(count);
  expect(entry.run()).toBe(count);
});

test.each([
  series.replace('x^9', 'x^10'),
  geometric.replace('3 * 2^n', '4 * 2^n'),
  sums.replace('n * 2^(n - 1)', '2^(n - 1)'),
  series.replace('fibonacci(n + 1)', 'random()'),
])('declines an unproven comparison in %s', (body) => {
  const source = helper + body + '\npassed';
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});
