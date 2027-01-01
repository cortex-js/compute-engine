import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const lines = readFileSync(
  join(__dirname, 'applications/combinatorics-and-sequences.epsil'),
  'utf8'
).split('\n');

function declarations(first: string, last: string) {
  const start = lines.findIndex((x) => x.startsWith('let ' + first + ' ='));
  const end = lines.findIndex((x) => x.startsWith('let ' + last + ' ='));
  if (start < 0 || end < start) throw Error(first);
  return lines.slice(start, end + 1).join('\n');
}
const binet = declarations('binet', 'binetRhs');
const jac = declarations('jacEq', 'jac');
const mersenne = declarations('mersenne', 'mersenneRhs');

test.each([
  [binet, '[simplify(binetRhs |> n -> k) for k in 0..15]', 1, 1, 15],
  [jac, '[jac |> n -> k for k in 0..20]', 1, 2, 20],
  [mersenne, '[mersenneRhs |> n -> k for k in 0..12]', 3, -2, 12],
  [binet, '[simplify(replaceAll(evaluate(binetRhs), Rule(n, k))) for k in 0..15]', 1, 1, 15],
  [jac, '[replaceAll(evaluate(jac), Rule(n, k)) for k in 0..20]', 1, 2, 20],
  [jac, '[replaceAll(jac, Rule(n, k)) for k in 0..20]', 1, 2, 20],
  [mersenne, '[replaceAll(evaluate(mersenneRhs), Rule(n, k)) for k in 0..12]', 3, -2, 12],
] as const)('prepares a projected solution of %s', (decl, use, a, b, end) => {
  const source = decl + '\n' + use;
  const expected = [0, 1];
  for (let i = 2; i <= end; i++)
    expected.push(a * expected[i - 1] + b * expected[i - 2]);
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  expect(ref.value.ops!.map((v) => v.N().re)).toEqual(expected);
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link();
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
});

test('independent points share one solution', () => {
  const result = compileEpsil(
    binet + '\n[replaceAll(evaluate(binetRhs), Rule(n, 0)), round(N(replaceAll(evaluate(binetRhs), Rule(n, 50))))]',
    { structured: true }
  );
  if (result.kind !== 'compiled') throw Error(result.message);
  expect(result.program.link().run()).toEqual([0, 12586269025]);
});

test.each([
  'binetEq',
  'binetRhs',
  'replaceAll(evaluate(binetRhs), Rule(m, 1))',
  'replaceAll(evaluate(binetRhs), Rule(n, 1.5))',
  'replaceAll(evaluate(binetRhs), Rule(n, 65))',
  'evaluateAt(binetRhs, 3)',
  'evaluateAt(binetRhs, 1, 3)',
  '[replaceAll(evaluate(binetRhs), Rule(n, k)) for k in 0..200]',
  'binetRhs = 7\nreplaceAll(evaluate(binetRhs), Rule(n, 3))',
])('declines an unverified use %s', (use) => {
  expect(compileEpsil(binet + '\n' + use, { structured: true }).kind).toBe('declined');
});

test.each([
  'a(n + 2 * 64)',
  'a(n + 3)',
  'a(n + offset)',
  'other(n + 2)',
])('rejects an unproven shift or sequence %s', (lhs) => {
  const source = binet.replace('a(n + 2)', lhs) + '\nreplaceAll(evaluate(binetRhs), Rule(n, 2))';
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('the solution index can regain its value after solving', () => {
  const source = binet + '\nreplaceAll(evaluate(binetRhs), Rule(n, 3))';
  const shadowed = 'let n = 5\n' + source;
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  expect(executeEpsil(ce, shadowed, { mode: 'interpret' }).value.N().re)
    .toBeCloseTo(5);
  expect(compileEpsil(shadowed, { structured: true }).kind).toBe('declined');
  expect(compileEpsil(source, { structured: true, inputs: { n: 'real' } }).kind)
    .toBe('declined');
});

test('never sends a recurrence kernel to a syntax consumer',()=>{
  const print=binet+'\nprint([replaceAll(evaluate(binetRhs),Rule(n,k)) for k in 0..10])\n1';
  expect(compileEpsil(print,{structured:true}).kind).toBe('declined');
});
