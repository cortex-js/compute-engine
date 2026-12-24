import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { isString } from '../../src/compute-engine/boxed-expression/type-guards.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { createProgramRuntime } from '../../src/epsil/program-runtime.js';

const calls = `check("first", 1, 1)
check("wrong", 2, 3)
check("unknown", x, 4)
check("last", 5, 5)`;

function fixture(file: string) {
  const text = readFileSync(
    join(__dirname, 'applications', file + '.epsil'),
    'utf8'
  );
  // Stop at check's closing brace, regardless of which helper follows it.
  const prefix = text.match(/^let passed = 0.*?^function check\(.*?^}\r?\n/ms)?.[0];
  const summary = text.match(
    /^"\{passed\} passed, \{length\(failures\)\} failed"$/m
  )?.[0];
  if (!prefix || !summary) throw Error('Expected check helpers');
  return { prefix, summary };
}

function prepare(source: string, options?: Parameters<typeof compileEpsil>[1]) {
  const result = compileEpsil(source, options);
  if (result.kind !== 'compiled') throw new Error(result.message);
  return result.program;
}

describe.each(['statistics', 'quantitative-finance'])(
  '%s procedures',
  (file) => {
    const { prefix, summary } = fixture(file);
    const source = [prefix, calls, summary].join('\n');

    test('the same captures survive skipped and repeated effects, then reset', () => {
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      const logs: string[] = [];
      ce.effects = {
        console: { log: (s) => logs.push(s), readLine: () => undefined },
      };
      const reference = executeEpsil(ce, source, { mode: 'interpret' });
      expect(reference.diagnostics).toEqual([]);
      if (!isString(reference.value))
        throw Error('Expected an interpreted summary');
      expect(reference.value.string).toBe('2 passed, 2 failed');
      expect(logs).toEqual([
        'FAIL wrong: 2 expected 3',
        'FAIL unknown: x expected 4',
      ]);

      const log = jest.fn();
      const symbolic = createProgramRuntime(new ComputeEngine());
      const program = prepare(source);
      expect(program.services).toEqual(['log', 'requireFree']);
      expect(program.code).not.toMatch(/evaluate|console|Declare|check\(/);
      const linked = program.link({ log, symbolic });
      for (let i = 0; i < 2; i++) {
        log.mockClear();
        expect(linked.run()).toBe(reference.value.string);
        expect(log.mock.calls).toEqual(logs.map((s) => [s]));
      }
      for (const name of ['passed', 'failures']) {
        const actual = prepare([prefix, calls, name].join('\n'))
          .link({ log, symbolic })
          .run();
        expect(ce.box(name).evaluate().json).toEqual(
          Array.isArray(actual)
            ? ['List', ...actual.map((s) => "'" + s + "'")]
            : actual
        );
      }
    });

    test('validate before entry and never retry after a host failure', () => {
      const program = prepare(source);
      const ce = new ComputeEngine();
      const symbolic = createProgramRuntime(ce);
      const log = jest.fn(() => {
        throw Error('disconnected');
      });
      expect(() => program.link({ symbolic })).toThrow(/log/);
      expect(() => program.link({ log })).toThrow(/requireFree/);
      const linked = program.link({ log, symbolic });
      expect(() => linked.run()).toThrow('disconnected');
      expect(log).toHaveBeenCalledTimes(1);
      ce.assign('x', 4);
      expect(() => linked.run()).toThrow(/already defined/);
      expect(log).toHaveBeenCalledTimes(1);
    });

    test('numeric calls share one body per procedure and one invocation owns its locals', () => {
      const src =
        prefix + 'check("outer", offset, 1)\ncheck("inner", 2, 2)\n' + summary;
      const program = prepare(src, {
        inputs: { offset: 'real' },
        checkpoints: true,
      });
      expect(program.code.match(/function epsilLocal/g)).toHaveLength(
        file === 'statistics' ? 1 : 2
      );
      const lines: string[] = [];
      const checks: string[] = [];
      const linked = program.link({
        check: (start, end) => checks.push(src.slice(start, end)),
        log(line) {
          lines.push(line);
          expect(linked.run({ offset: 1 })).toBe('2 passed, 0 failed');
        },
      });
      expect(linked.run({ offset: 3 })).toBe('1 passed, 1 failed');
      expect(lines).toEqual(['FAIL outer: 3 expected 1']);
      expect(checks.filter((s) => s === summary)).toHaveLength(2);
      expect(checks.filter((s) => s === '')).toHaveLength(2);
    });

    test.each([
      'check("bad", 1, [1])',
      'check("bad", x, y)',
      'check("bad", 1, sin(3))',
      'check("bad", 1, 2)\nfailures = [3]',
    ])('unsupported crossing declines before execution: %s', (call) => {
      expect(compileEpsil([prefix, call, summary].join('\n')).kind).not.toBe(
        'compiled'
      );
    });
  }
);

test('procedure behavior is independent of application names and literal contents', () => {
  const source = `let count = 1
function emit(label: string) scope console {
  count = count + 2
  print(label, count)
}
emit("x); throw 1; //")
emit("y")
count`;
  const log = jest.fn();
  expect(prepare(source).link({ log }).run()).toBe(5);
  expect(log.mock.calls).toEqual([['x); throw 1; // 3'], ['y 5']]);
});

test('a scope-only procedure needs no service and cannot acquire console access', () => {
  const source = `let count = 0
function increment() scope { count = count + 1 }
increment()
increment()
count`;
  const program = prepare(source);
  expect(program.services).toEqual([]);
  expect(program.link().run()).toBe(2);
  const prints = source.replace('1 }', '1\nprint(count) }');
  expect(compileEpsil(prints).kind).not.toBe('compiled');
  const delegated = source
    .replace(
      'function increment',
      'function show() scope console { print(count) }\nfunction increment'
    )
    .replace('1 }', '1\nshow() }');
  expect(compileEpsil(delegated).kind).not.toBe('compiled');
});

test('an erased alias, a numerical loop and captured writes share one artifact', () => {
  const { prefix, summary } = fixture('statistics');
  const file = readFileSync(
    join(__dirname, 'applications/orbital-mechanics.epsil'),
    'utf8'
  );
  const definition = file.match(/^function keplerE\([^]*?^}/m)?.[0];
  if (!definition) throw Error('Expected the keplerE definition');
  const source = [
    'type alias Angle = real',
    prefix,
    definition.replace('-> real', '-> Angle'),
    'check("first", keplerE(angle, 0), angle)',
    'check("second", keplerE(angle, ecc), 1)',
    summary,
  ].join('\n');
  const program = prepare(source, { inputs: { angle: 'real', ecc: 'real' } });
  expect(program.code).not.toMatch(/Angle|evaluate/);
  expect(program.code.match(/Math.cos\(/g)).toHaveLength(1);
  const log = jest.fn();
  const linked = program.link({ log });
  expect(linked.run({ angle: 1, ecc: 0 })).toBe('2 passed, 0 failed');
  expect(linked.run({ angle: 1, ecc: 0.5 })).toBe('1 passed, 1 failed');
  expect(log.mock.calls).toEqual([
    ['FAIL second: 1.4987011335178484 expected 1'],
  ]);
});

test('a numerical helper cannot silently lose a captured value', () => {
  const { prefix, summary } = fixture('statistics');
  const source = [
    prefix,
    'function plusCount(t: real) -> real { t + passed }',
    'check("start", 1, 1)',
    'check("after", plusCount(1), 2)',
    summary,
  ].join('\n');
  const result = compileEpsil(source);
  if (result.kind === 'compiled') throw Error('Expected a decline');
  expect(result.kind).toBe('declined');
  expect(result.message).toMatch(/explicit arguments/);
});

test('an undecided test still polls a numerical operand before either arm', () => {
  const source = `let count = 0
function accumulate(n: real) -> real {
  let a = n
  for i in 1..4096 { a = a + i }
  a
}
function bump() scope console {
  count = count + 1
  print(count)
}
if isTrue(x == accumulate(1)) { bump() } else { bump() }
count`;
  const program = prepare(source, { checkpoints: true });
  const log = jest.fn();
  let visits = 0;
  const entry = program.link({
    log,
    symbolic: createProgramRuntime(new ComputeEngine()),
    check(start, end) {
      if (source.slice(start, end).startsWith('if ') && ++visits === 2)
        throw Error('stop during comparison');
    },
  });
  expect(() => entry.run()).toThrow('stop during comparison');
  expect(log).not.toHaveBeenCalled();
});

test('console and interpolation both format the machine result', () => {
  const source = `let count = 0
function inverse(n: real) -> real { 1 / n }
function show(v) scope console {
  count = count + 1
  print("value", v)
}
show(inverse(offset))
"result {inverse(offset)}"`;
  const log = jest.fn();
  const linked = prepare(source, { inputs: { offset: 'real' } }).link({ log });
  expect(linked.run({ offset: 3 })).toBe('result 0.3333333333333333');
  expect(linked.run({ offset: 0 })).toBe('result +oo');
  expect(log.mock.calls).toEqual([['value 0.3333333333333333'], ['value +oo']]);
});

describe('Numerical helpers with private mutable state', () => {
  const inputs = { offset: 'real' } as const;
  const file = 'signal-processing';
  const { prefix, summary } = fixture(file);
  const filter = readFileSync(
    join(__dirname, 'applications', file + '.epsil'),
    'utf8'
  );
  const section = filter.match(/^type biquad = .*$/m)?.[0];
  const step = filter.match(/^type delays = [^]*?^}/m)?.[0];
  if (!section || !step) throw Error('Expected the filter section and step');

  const response = `function response(x: real) -> real {
  let s = biquad(1,2,3,4,5)
  let d = delays(s1: 0, s2: 0)
  stepSection(s,d,x)
  stepSection(s,d,0)
}`;

  test('a check receives the scalar result and each call gets fresh delays', () => {
    const source = [
      prefix,
      section,
      step,
      response,
      'check("first", response(offset), -4)',
      'check("wrong", response(3), 0)',
      'check("last", response(1), -2)',
      summary,
    ].join('\n');
    const program = prepare(source, { inputs });
    expect(program.services).toEqual(['log']);
    expect(program.code.match(/const _objects =/g)).toHaveLength(1);
    const log = jest.fn();
    const entry = program.link({ log });
    for (const offset of [2, 4, 2]) {
      log.mockClear();
      const ce = new ComputeEngine({ precision: 'machine' });
      ce.jit = 'off';
      ce.assign('offset', offset);
      const lines: string[] = [];
      ce.effects = {
        console: { log: (s) => lines.push(s), readLine: () => undefined },
      };
      const reference = executeEpsil(ce, source, { mode: 'interpret' });
      expect(reference.diagnostics).toEqual([]);
      if (!isString(reference.value)) throw Error('Expected the check summary');
      expect(entry.run({ offset })).toBe(reference.value.string);
      expect(log.mock.calls).toEqual(lines.map((s) => [s]));
      expect(lines.at(-1)).toBe('FAIL wrong: -6 expected 0');
    }
  });

  test('a scope procedure can call a controller with a state effect', () => {
    const { prefix, summary } = fixture('circuits-and-control');
    const file = readFileSync(
      join(__dirname, 'applications/circuits-and-control.epsil'),
      'utf8'
    );
    const controller = file.match(
      /^type pid = [^]*?^function pidStep[^]*?^}/m
    )?.[0];
    if (!controller) throw Error('Expected the PID controller');
    const source = `${prefix}
${controller}
function control(x: real) state -> real {
  let c = pid(kp: 2, ki: 2, kd: 1, dt: 1, integ: 0, prev: 1)
  pidStep(c,x)
  pidStep(c,1)
}
function verify(x: real) scope console state {
  check("pid", control(x), x + 5)
}
verify(offset)
verify(2)
${summary}`;
    const log = jest.fn();
    const entry = prepare(source, { inputs }).link({ log });
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    ce.assign('offset', 5);
    const reference = executeEpsil(ce, source, { mode: 'interpret' });
    expect(reference.diagnostics).toEqual([]);
    if (!isString(reference.value)) throw Error('Expected the check summary');
    expect(reference.value.string).toBe('2 passed, 0 failed');
    expect(entry.run({ offset: 5 })).toBe(reference.value.string);
    // `verify` calls `control`, which has the `state` effect: the definition
    // of `verify` is an error, which the static check reports (CE-3782).
    const missingState = source.replace('scope console state', 'scope console');
    expect(compileEpsil(missingState, { inputs })).toMatchObject({
      kind: 'invalid',
      message:
        'Expected `console scope effects`, got `console scope state effects`',
    });
    expect(log).not.toHaveBeenCalled();
  });

  test('a forward call cannot hide a missing state effect', () => {
    const source = `${prefix}
function verify(x: real) scope console {
  check("reading", sample(x), x)
}
function sample(x: real) state -> real { x }
verify(offset)
${summary}`;
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
    const allowed = source.replace(
      'verify(x: real) scope',
      'verify(x: real) state scope'
    );
    const entry = prepare(allowed, { inputs }).link({ log: jest.fn() });
    expect(entry.run({ offset: 2 })).toBe('1 passed, 0 failed');
  });

  test('two scalar entry points can use the same object helper', () => {
    const source = `${prefix}
type meter = object{n: real}
function advance(m: meter, delta: real) { m.n = m.n + delta; m.n }
function up(x: real) { let m = meter(n: x); advance(m,1) }
function down(x: real) { let m = meter(n: x); advance(m,-1) }
check("up", up(offset), 3)
check("down", down(offset), 1)
${summary}`;
    const log = jest.fn();
    const entry = prepare(source, { inputs }).link({ log });
    expect(entry.run({ offset: 2 })).toBe('2 passed, 0 failed');
    expect(log).not.toHaveBeenCalled();
  });

  test('refuses a call back into a procedure before running the first check', () => {
    // `check` changes the counters of the program: a function with no `scope`
    // effect that calls it is an error, which the static check reports
    // (CE-3782).
    const source = [
      prefix,
      section,
      step,
      response.replace('stepSection(s,d,0)', 'check("inner", 1, 1)\n  x'),
      'check("early", 0, 1)',
      'check("result", response(offset), 1)',
      summary,
    ].join('\n');
    expect(compileEpsil(source, { inputs })).toMatchObject({
      kind: 'invalid',
      message: expect.stringContaining('declare the `scope` effect'),
    });
  });

  test.each([
    ['a captured counter', response.replace('stepSection(s,d,0)', 'passed')],
    ['an implicit input', response.replace('stepSection(s,d,0)', 'offset')],
    [
      'an escaping reference',
      response.replace(' -> real', '').replace('stepSection(s,d,0)', 'd'),
    ],
    ['a recursive call', response.replace('stepSection(s,d,0)', 'response(x)')],
  ])('declines %s before running the first check', (_, helper) => {
    const source = [
      prefix,
      section,
      step,
      helper,
      'check("early", 0, 1)',
      'check("result", response(offset), 1)',
      summary,
    ].join('\n');
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });
});

test('standalone code erases docs on numerical helpers and scope procedures', () => {
  const helper = '/// Double the sample.\ntwice(x) = 2 * x';
  for (const source of [
    '/// Double the sample.\nfunction twice(x) { 2 * x }\ntwice(3)',
    `let total = 0
/** Accumulate a sample. */
function collect(x) scope { total = total + x }
${helper}
collect(twice(3))
total`,
  ]) {
    const plain = source.replace(/^\/\/\/.*\n|^\/\*\*.*\n/gm, '');
    const program = prepare(source);
    expect(program.code).toEqual(prepare(plain).code);
    expect(program.link({}).run()).toBe(6);
  }
});

test('a doc comment does not erase hold semantics', () => {
  expect(
    compileEpsil('/// Deferred.\nhold delay(x) = x\ndelay(3)')
  ).toMatchObject({
    kind: 'declined',
    message: 'Expected a simple function definition.',
  });
});
