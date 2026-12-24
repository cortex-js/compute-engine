import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { coreMonicSolve } from '../../src/epsil/machine-core-calls.js';

function compile(source: string, experimentalWords = false) {
  const r = compileEpsil(source, { structured: true, experimentalWords });
  if (r.kind !== 'compiled') throw Error(r.message);
  return r.program;
}

test.each([
  ['quantityMagnitude(1/(2 s) |> Hz)', 0.5],
  ['quantityMagnitude(3 kJ/mol |> J/mol)', 3000],
  ['quantityMagnitude(2 s * standardGravity |> m/s)', 19.6133],
  ['quantityMagnitude(avogadroConstant * elementaryCharge)', 96485.33212331001],
  ['quantityMagnitude(gasConstant)', 8.314462618],
  ['let gasConstant=7\ngasConstant', 7],
  ['f(x,y=3)=x+y\nf(2,y:4)', 6],
] as const)('machine value of %s', (source, expected) => {
  expect(compile(source).link().run()).toBeCloseTo(expected, 9);
});

const system =
  'ndSolve([D(a(t),t)==-k*a(t),D(b(t),t)==k*a(t)],[a,b],(t,0,1),[1,0],4)';
test('a closed first-order system preserves the grid, order and mass', () => {
  const entry = compile('const k=0.5\n' + system).link();
  const samples = entry.run() as [number, number[]][];
  expect(samples).toHaveLength(5);
  for (const [i, [t, [a, b]]] of samples.entries()) {
    expect(t).toBe(i / 4);
    expect(a).toBeCloseTo(Math.exp(-0.5 * t), 10);
    expect(a + b).toBeCloseTo(1, 12);
  }
  samples[0][1].pop();
  expect((entry.run() as unknown[])[0]).toEqual([0, [1, 0]]);
});

test.each([
  'let k=1\nk=2\n' + system,
  'const k=1\n' + system.replace('[a,b]', '[b,a]'),
  'const k=1\n' + system.replace('],4)', '],257)'),
  'const k=1\n' + system.replace('k*a(t)', 'k*a(t+1)'),
  'const k=1\n' + system.replace('D(a(t),t)', 'D(a(t),u)'),
  'f(x,y=3,z=4)=x+y+z\nf(1,z:2)',
])('declines before entry for %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([false, true])(
  'chemistry balances and kinetics replay with words=%s',
  (words) => {
    const source = readFileSync(
      join(__dirname, 'applications', 'chemistry.epsil'),
      'utf8'
    );
    const logs: string[] = [];
    const services = {
      monicSolve: coreMonicSolve,
      log: (line: string) => void logs.push(line),
    };
    const application = compile(source, words).link(services);
    expect(application.run()).toBe('57 passed, 0 failed');
    expect(application.run()).toBe('57 passed, 0 failed');
    expect(logs).toEqual([]);

    // Keep the two sub-1e-13 mass residuals visible in a strict control.
    const strict = source.replace('actual ≈ expected', 'actual == expected');
    const entry = compile(strict, words).link(services);
    expect(entry.run()).toBe('55 passed, 2 failed');
    const first = logs.splice(0);
    expect(first.map((line) => line.split(':')[0])).toEqual([
      'FAIL M CuSO4·5H2O',
      'FAIL M Ca3(PO4)2',
    ]);
    for (const line of first) {
      const [value, reference] = line
        .split(': ')[1]
        .split(' expected ')
        .map(Number);
      expect(Math.abs(value - reference)).toBeLessThan(1e-13);
    }
    expect(entry.run()).toBe('55 passed, 2 failed');
    expect(logs).toEqual(first);
  }
);

test('named and positional arguments carry the same print preview', () => {
  const source = `
function show(xs) { print(xs) }
show(xs: 1..11)
show(1..11)
show(xs: [1,2,3,4,5,6,7,8,9,10,11])`;
  const logs: string[] = [];
  compile(source).link({ log: (line) => void logs.push(line) }).run();
  expect(logs).toEqual([
    '[1,2,3,4,5,...,7,8,9,10,11]',
    '[1,2,3,4,5,...,7,8,9,10,11]',
    '[1,2,3,4,5,6,7,8,9,10,11]',
  ]);
});
