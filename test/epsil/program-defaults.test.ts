import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

const inputs = { offset: 'real' } as const;
const statistics = readFileSync(
  join(__dirname, 'applications/statistics.epsil'),
  'utf8'
);

function prepare(source: string) {
  const result = compileEpsil(source, { inputs });
  if (result.kind !== 'compiled') throw Error(result.message);
  expect(result.program.code).not.toMatch(/Optional|DefineFunction|evaluate/);
  return result.program;
}

test('the statistics variance uses the integer default or an explicit zero', () => {
  const mean = statistics.match(/^avg\(.*$/m)?.[0];
  const variance = statistics.match(/^function var\([^]*?^}/m)?.[0];
  if (!mean || !variance) throw Error('Expected the statistics definitions');
  for (const call of ['var(xs)', 'var(xs, 0)']) {
    const source = [mean, variance, 'let xs = [offset,2,3]', call].join('\n');
    const entry = prepare(source).link();
    for (const offset of [2, -5]) {
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      const reference = executeEpsil(
        ce,
        'let offset = ' + offset + '\n' + source,
        {
          mode: 'interpret',
        }
      );
      expect(reference.diagnostics).toEqual([]);
      if (!reference.value) throw Error('Expected a variance');
      expect(entry.run({ offset })).toBeCloseTo(reference.value.re, 13);
    }
  }
});

test('a procedure calls a numerical function at several arities', () => {
  const entry = prepare(`let total = 0
affine(x, k: real = -2, b = 3) = x*k+b
function collect(x) scope {
  total = total + affine(x)
  total = total + affine(x, 4)
  total = total + affine(x, 4, 5)
}
collect(offset)
collect(1)
total`).link();
  expect(entry.run({ offset: 2 })).toBe(40);
  expect(entry.run({ offset: -5 })).toBe(-2);
});

test('checkNear completes the tolerance before specializing the procedure', () => {
  const check = statistics.match(/^function checkNear\([^]*?^}/m)?.[0];
  if (!check) throw Error('Expected checkNear');
  const source = `let passed = 0
let failures = []
${check}
checkNear("within", 0.0000000009, 0)
checkNear("explicit", 2, 1, 1)
checkNear("outside", 2, 1)
passed`;
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => lines.push(line), readLine: () => undefined },
  };
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value?.re).toBe(2);
  expect(lines).toEqual(['FAIL outside: 2 expected 1']);
  const log = jest.fn();
  const entry = prepare(source).link({ log });
  for (let i = 0; i < 2; i++) {
    log.mockClear();
    expect(entry.run({ offset: 0 })).toBe(2);
    expect(log.mock.calls).toEqual(lines.map((s) => [s]));
  }
});

test('the default stays inside a numerical call from a procedure', () => {
  const entry = prepare(`let total = 0
function accumulate(t: real = 1) scope { total = total + t }
scale(x, k: integer = 3) = x*k
accumulate(scale(offset))
accumulate()
total`).link();
  expect(entry.run({ offset: 2 })).toBe(7);
});

test.each([
  'let v = offset\nf(x,k=v) = x*k\nf(2)',
  'f(x,k:real="bad") = x*k\nf(offset,1)',
  'let n = 0\nfunction inc(k:real="bad") scope { n = n+k }\ninc(1)\nn',
])('invalid defaults are diagnosed before erasure: %s', (source) => {
  expect(compileEpsil(source, { inputs }).kind).toBe('invalid');
});

test.each([
  'f(x,k=2) = x*k\nf()',
  'f(x,k=2) = x*k\nf(offset,k:3)',
  'let bias = offset\nf(x,k=2) = x*k+bias\nf(1)',
  'let n = 0\nfunction inc(x,k=2) scope { n = n+x }\ninc()\nn',
])('unsupported calls and captures decline: %s', (source) => {
  expect(compileEpsil(source, { inputs }).kind).toBe('declined');
});

test('cell admission remains unchanged', () => {
  expect(
    compileCell('function f(x,k=2) { x*k }\nf(3)', new ProgramFrame()).kind
  ).toBe('declined');
});

test('a default does not hide an effect mismatch on a forward call', () => {
  const source = `function f(x: real, k = 2) pure -> real { sample(x)*k }
function sample(x: real) state -> real { x }
f(offset)`;
  expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  const allowed = source.replace('pure ->', 'state ->');
  expect(prepare(allowed).link().run({ offset: 3 })).toBe(6);
});
