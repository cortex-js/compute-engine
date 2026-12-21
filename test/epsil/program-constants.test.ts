import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

const inputs = { offset: 'real' } as const;

function prepare(source: string, checkpoints = false) {
  const result = compileEpsil(source, { inputs, checkpoints });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test('the statistics helpers capture eps and tiny in both branches of gammaP', () => {
  const file = readFileSync(
    join(__dirname, 'applications/statistics.epsil'),
    'utf8'
  );
  const check = file.match(/^function checkNear\([^]*?^}/m)?.[0];
  const gamma = file.match(
    /^const eps = [^]*?^function gammaQcf\([^]*?^}/m
  )?.[0];
  const series = file.match(/^checkNear\("P\(2.5, 1.5\) series".*$/m)?.[0];
  if (!check || !gamma || !series)
    throw Error('Missing statistics definitions');
  const source = `let passed = 0
let failures = []
${check}
${gamma}
${series}
checkNear("continued fraction", gammaP(2,6), 0.9826487347633355, 1e-13)
passed`;
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value?.re).toBe(2);
  const program = prepare(source);
  expect(program.code).not.toMatch(/\b(?:eps|tiny)\b|evaluate/);
  const log = jest.fn();
  const entry = program.link({ log });
  expect(entry.run({ offset: 0 })).toBe(2);
  expect(log).not.toHaveBeenCalled();
});

test.each([
  ['const gain = 3\nf(x,k=gain)=x*k\nf(offset)', 6],
  ['f(x,k=1)=x*gain\nconst gain: real = -2\nf(offset)', -4],
  ['const gain=3\nf(x,k=1)=x*gain\nfunction g(gain) { f(gain) }\ng(offset)', 6],
  ['const gain=3\nf(x,k=1)=x*gain\nf(offset)+[gain for gain in [4,5]][1]', 10],
  [
    `type meter = object{v: real}
const scale = 2
function measured(x: real) -> real {
  let m = meter(v:x)
  m.v * scale
}
measured(offset)`,
    4,
  ],
] as const)('resolve the original binding: %s', (source, expected) => {
  expect(prepare(source).link().run({ offset: 2 })).toBe(expected);
});

test.each([
  'let y=f(offset)\nconst gain=3\nf(x,k=1)=x*gain\ny',
  'function g(x){f(x)}\nlet y=g(offset)\nconst gain=3\nf(x,k=1)=x*gain\ny',
  `let n=0
function f(x){ x*gain }
function collect(t) scope { n=n+f(t) }
collect(offset)
const gain=3
n`,
  'let gain=3\nf(x,k=1)=x*gain\nf(offset)',
  'const gain=offset+1\nf(x,k=1)=x*gain\nf(offset)',
  'const gains=[2,3]\nf(x,k=1)=x*gains[1]\nf(offset)',
])('decline an early or nonliteral capture: %s', (source) => {
  expect(compileEpsil(source, { inputs }).kind).toBe('declined');
});

test('a constant write remains a static error', () => {
  const source = 'const gain=3\nf(x,k=1)=x*gain\ngain=4\nf(offset)';
  expect(compileEpsil(source, { inputs }).kind).toBe('invalid');
});

test.each([
  ['==', 0, 1],
  ['!=', 1, 0],
  ['<', 1, 0],
  ['<=', 1, 1],
  ['>', 0, 0],
  ['>=', 0, 1],
] as const)(
  'compare a real with a constant in a procedure: %s',
  (op, below, equal) => {
    const source = `let n=0
const limit: real = 2
function mark(x) scope {
  if isTrue(x ${op} limit) { n=n+1 } else { n=n+0 }
}
mark(offset)
n`;
    const seen: string[] = [];
    const entry = prepare(source, true).link({
      check(start, end) {
        seen.push(source.slice(start, end));
      },
    });
    expect(entry.run({ offset: 1 })).toBe(below);
    expect(seen).toContain('const limit: real = 2');
    expect(entry.run({ offset: 2 })).toBe(equal);
  }
);

test('numerical comparisons work in a chain and a branch', () => {
  const entry = prepare(
    'if 0 <= offset <= 3 and offset != 1 { 1 } else { 0 }'
  ).link();
  expect([-1, 0, 1, 2, 3, 4].map((offset) => entry.run({ offset }))).toEqual([
    0, 1, 0, 1, 1, 0,
  ]);
});

test.each(['if 1 != 2 { 1 } else { 0 }', 'if 1 <= 2 { 1 } else { 0 }'])(
  'cell admission is unchanged: %s',
  (source) => {
    expect(compileCell(source, new ProgramFrame()).kind).toBe('declined');
  }
);
