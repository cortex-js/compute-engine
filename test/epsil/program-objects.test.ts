import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

const inputs = { offset: 'real' } as const;

function extract(file: string, pattern: RegExp) {
  const source = readFileSync(
    join(__dirname, 'applications', file + '.epsil'),
    'utf8'
  );
  const match = source.match(pattern);
  if (!match) throw Error('Missing definition in ' + file);
  return match[0];
}

function program(source: string, checkpoints = false) {
  const result = compileEpsil(source, { inputs, checkpoints });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

const counter = extract('interpolation-quadrature', /^type Counter = .*$/m);
const bump = `${counter}
function bump(c: Counter) { c.calls = c.calls + 1; c.calls }
let c = Counter(calls: 0)
`;

describe('Standalone mutable objects', () => {
  test('an alias follows a write through a helper, then survives rebinding', () => {
    const compiled = program(
      bump +
        `let a = c
let before = c.calls
for k in 1..3 { bump(a) }
let after = c.calls
c = Counter(calls: 0)
bump(c)
100*before + 10*after + a.calls + c.calls`
    );
    expect(compiled.services).toEqual([]);
    expect(compiled.code).not.toMatch(/_SYS\.arrays|_field|Counter/);
    const entry = compiled.link();
    expect(entry.run({ offset: 1 })).toBe(34);
    expect(entry.run({ offset: 1 })).toBe(34);
  });

  test('identical constructor arguments produce distinct objects', () => {
    const entry = program(
      bump +
        `let a = Counter(calls: 0)
bump(a)
c.calls`
    ).link();
    expect(entry.run({ offset: 1 })).toBe(0);
  });

  test('host reentry and a thrown callback do not share mutable state', () => {
    const compiled = program(
      bump +
        `bump(c)
print(c.calls)
bump(c)
c.calls`
    );
    let nested = false;
    const entry = compiled.link({
      print(value) {
        expect(value).toBe(1);
        if (nested) return;
        nested = true;
        expect(entry.run({ offset: 1 })).toBe(2);
        throw Error('stop');
      },
    });
    expect(() => entry.run({ offset: 2 })).toThrow('stop');
    expect(entry.run({ offset: 3 })).toBe(2);
  });

  test('the signal filter updates both delays with arguments in reverse order', () => {
    const file = 'signal-processing';
    const source = [
      extract(file, /^type biquad = .*$/m),
      extract(file, /^type delays = [^]*?^}/m),
      'let s = biquad(1,2,3,4,5)',
      'let d = delays(s2: 5, s1: 1)',
      'stepSection(s,d,offset)',
      'stepSection(s,d,0)',
    ].join('\n');
    const entry = program(source).link();
    for (const offset of [2, -7]) {
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      ce.assign('offset', offset);
      const ref = executeEpsil(ce, source, { mode: 'interpret' });
      expect(ref.diagnostics).toEqual([]);
      expect(ref.value.re).toBe(1 - 2 * offset);
      expect(entry.run({ offset })).toBe(ref.value.re);
    }
  });

  test('the PID controller updates its integral and previous error', () => {
    const source = extract(
      'circuits-and-control',
      /^type pid = [^]*?^function pidStep[^]*?^}/m
    );
    const entry = program(
      source +
        `
let c = pid(kp: 2, ki: 1, kd: 0.1, dt: 0.1, integ: 0, prev: 1)
pidStep(c, offset)
pidStep(c, 1)`
    ).link();
    expect(entry.run({ offset: 2 })).toBeCloseTo(1.3);
    expect(entry.run({ offset: -7 })).toBeCloseTo(9.4);
  });

  test('the optimization generator advances five times in a loop', () => {
    const source = extract(
      'optimization',
      /^type parkMiller = [^]*?^let gen = .*$/m
    );
    const entry = program(
      source + '\nfor k in 1..5 { nextUniform(gen) }\ngen.state',
      true
    ).link({ check: jest.fn() });
    for (let i = 0; i < 2; i++)
      expect(entry.run({ offset: 0 })).toBe(807934826);
  });

  test('field stores preserve machine results at a pole', () => {
    const entry = program(`type accumulator = object{total: real}
let a = accumulator(total: 0)
a.total = 1 / offset
a.total`).link();
    expect(entry.run({ offset: 0 })).toBe(Infinity);
    expect(entry.run({ offset: 4 })).toBe(0.25);
  });

  test('a simulation stream keeps a separate draw count', () => {
    const type = extract('probability-and-simulation', /^type Stream = .*$/m);
    const entry = program(
      type +
        `
function advance(g: Stream) state -> integer {
  g.state = 16807 * g.state % 2147483647
  g.draws = g.draws + 1
  g.state
}
let g = Stream(state: 42, draws: 0)
advance(g)
advance(g)
g.draws * 10000000000 + g.state`
    ).link();
    expect(entry.run({ offset: 0 })).toBe(21126542223);
  });

  test.each([
    bump + 'print(c)\n1',
    bump + 'c.calls = offset\nc.calls',
    bump + 'function inc() { c.calls = c.calls + 1; c.calls }\ninc()',
    counter + '\nlet c = Counter(calls: tan(3))\n1',
    'type buffer = object{items: list<integer>}\n1',
    counter + '\ntype boxOf = object{c: Counter}\n1',
  ])('declines unsupported state before execution in %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });

  test.each(['other: 0', 'calls: 0.5'])(
    'rejects invalid constructor arguments %s',
    (args) => {
      expect(
        compileEpsil(counter + '\nlet c = Counter(' + args + ')\nc.calls').kind
      ).toBe('invalid');
    }
  );

  test('cells cannot publish mutable objects', () => {
    expect(compileCell(bump + 'c.calls', new ProgramFrame()).kind).toBe(
      'declined'
    );
  });
});
