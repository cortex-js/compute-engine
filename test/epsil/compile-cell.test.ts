import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

function cell(
  source: string,
  frame: ProgramFrame,
  options?: Parameters<typeof compileCell>[2]
) {
  const result = compileCell(source, frame, options);
  if (result.kind !== 'compiled') throw new Error(result.message);
  return result.program;
}

function read(frame: ProgramFrame, name: string) {
  const binding = frame.lookup(name);
  if (!binding) throw new Error(`Missing binding ${name}`);
  return frame.read(binding);
}

const upstream = `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(offset)
a = twice(a)
a`;

const downstream = `let b: Distance = twice(a)
b`;

function producer(frame: ProgramFrame) {
  return cell(upstream, frame, {
    inputs: { offset: 'real' },
    expose: ['Distance', 'twice', 'a'],
  });
}

describe('Compiled Epsil cells', () => {
  test('replay refreshes values while preserving the imported declarations', () => {
    const frame = new ProgramFrame();
    const first = producer(frame).link(frame);
    for (const name of ['Distance', 'twice', 'a'])
      expect(frame.lookup(name)).toBeUndefined();

    expect(first.run({ offset: 3 }).writes).toEqual([
      { name: 'a', value: 6 },
      { name: 'a', value: 12 },
    ]);
    const second = cell(downstream, frame).link(frame);
    expect(frame.lookup('b')).toBeUndefined();
    expect(second.run().value).toBe(24);
    expect(first.run({ offset: 5 }).value).toBe(20);
    expect(second.run().value).toBe(40);
    expect(read(frame, 'b')).toBe(40);
  });

  test('two links share a definition and read independent mutable slots', () => {
    const frame = new ProgramFrame();
    producer(frame).link(frame).run({ offset: 3 });
    const second = cell(downstream, frame);
    const other = frame.fork();
    const left = second.link(frame);
    const right = second.link(other);
    const update = cell('a = a + 1\na', other).link(other);
    expect(update.run().writes).toEqual([{ name: 'a', value: 13 }]);
    expect(left.run().value).toBe(24);
    expect(right.run().value).toBe(26);
    expect(read(frame, 'a')).toBe(12);
    expect(read(other, 'a')).toBe(13);
  });

  test('replacing only a function body invalidates both link and entry before output', () => {
    const frame = new ProgramFrame();
    const original = 'function scale(n: real) -> real { 2*n }\n0';
    cell(original, frame).link(frame).run();
    const consumer = cell('print(7)\nscale(4)', frame);
    const print = jest.fn();
    const linked = consumer.link(frame, { print });
    cell(original.replace('2*n', '3*n'), frame).link(frame).run();
    expect(() => consumer.link(frame, { print })).toThrow(/stale/i);
    expect(() => linked.run()).toThrow(/stale/i);
    expect(print).not.toHaveBeenCalled();
    expect(cell('scale(4)', frame).link(frame).run().value).toBe(12);
  });

  test('a closure follows mutations of its original slot across shadowing', () => {
    const ce = new ComputeEngine({ precision: 'machine' });
    const frame = new ProgramFrame();
    const sources = [
      `let bias = 5
function adjust(n: real) -> real { n + bias }
bias = bias + 4
adjust(1)`,
      'bias = bias + 1\nadjust(2)',
      'let bias = 99\nadjust(2) + bias',
    ];
    const values: number[] = [];
    for (const source of sources) {
      ce.pushScope();
      const reference = executeEpsil(ce, source, { mode: 'interpret' });
      expect(reference.diagnostics).toEqual([]);
      const result = cell(source, frame).link(frame).run();
      expect(result.value).toBe(reference.value.re);
      values.push(reference.value.re);
    }
    expect(values).toEqual([10, 12, 111]);
  });

  test('a nonfinal error reports the original range and preserves both writes', () => {
    const source = 'let a = 4\na = a + 5\nRuntimeError("bad")\na = a * 2\na';
    const ce = new ComputeEngine({ precision: 'machine' });
    const reference = executeEpsil(ce, source, { mode: 'interpret' });
    const frame = new ProgramFrame();
    const result = cell(source, frame).link(frame).run();
    expect(reference.diagnostics).toHaveLength(1);
    const [diagnostic] = reference.diagnostics;
    expect(result.diagnostics).toEqual([
      { range: diagnostic.range, error: diagnostic.message[1] },
    ]);
    expect(result.writes).toEqual([
      { name: 'a', value: 4 },
      { name: 'a', value: 9 },
      { name: 'a', value: 18 },
    ]);
    expect(result.value).toBe(reference.value.re);
    expect(read(frame, 'a')).toBe(ce.symbol('a').evaluate().re);
  });

  test('a final error returns its payload and leaves completed declarations usable', () => {
    const frame = new ProgramFrame();
    const source = upstream.replace(/\na$/, '\nRuntimeError("bad")');
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.assign('offset', 3);
    const reference = executeEpsil(ce, source, { mode: 'interpret' });
    expect(reference.value.json).toEqual(['Error', "'bad'"]);
    const result = cell(source, frame, { inputs: { offset: 'real' } })
      .link(frame)
      .run({ offset: 3 });
    expect(result.value).toEqual({ error: 'bad' });
    expect(result.diagnostics).toEqual(reference.diagnostics);
    expect(read(frame, 'a')).toBe(ce.symbol('a').evaluate().re);
    expect(cell(downstream, frame).link(frame).run().value).toBe(24);
  });

  test('the host sees only completed writes if a service terminates a run', () => {
    const frame = new ProgramFrame();
    const source = upstream.replace('a = twice(a)', 'print(a)\na = twice(a)');
    const print = jest.fn(() => {
      expect(read(frame, 'a')).toBe(6);
      throw new Error('stop');
    });
    const runner = cell(source, frame, { inputs: { offset: 'real' } })
      .link(frame, { print });
    expect(() => runner.run({ offset: 3 })).toThrow('stop');
    expect(print.mock.calls).toHaveLength(1);
    expect(cell(downstream, frame).link(frame).run().value).toBe(12);
  });
});

describe('Cell boundaries', () => {
  test('a private capture survives a fork without publishing its name', () => {
    const frame = new ProgramFrame();
    const source = 'let a = 4\nfunction f(epsilCapture0: real) -> real { epsilCapture0 + a }';
    const result = cell(source, frame, { expose: ['f'] }).link(frame).run();
    expect(result.value).toBeUndefined();
    expect(result.writes).toEqual([]);
    expect(frame.lookup('a')).toBeUndefined();
    expect(cell('f(3)', frame).link(frame.fork()).run().value).toBe(7);
  });

  test('a new declaration cannot replace a slot in a linked reader', () => {
    const frame = new ProgramFrame();
    cell('let a = 2', frame).link(frame).run();
    const read = cell('a', frame).link(frame);
    cell('let a = 7', frame).link(frame).run();
    expect(() => read.run()).toThrow(/stale/i);
  });

  test('an interrupted replay cannot leak the previous initialization', () => {
    const frame = new ProgramFrame();
    const source = 'function f(t) { t + a }\nprint(1)\nlet a = 2\na';
    const producer = cell(source, frame);
    producer.link(frame, { print: jest.fn() }).run();
    const read = cell('f(3)', frame).link(frame);
    expect(read.run().value).toBe(5);
    const print = () => { throw Error('stop'); };
    expect(() => producer.link(frame, { print }).run()).toThrow('stop');
    expect(() => read.run()).toThrow('uninitialized');
    expect(frame.lookup('a')).toBeUndefined();
  });

  test.each([
    'let pi = 2\npi',
    'function RuntimeError(t) { 1 }\nRuntimeError("bad")',
    'print(3)\nRuntimeError(42)',
    'let a = 1\ndo { a = 2\na }',
    'function f(x) { x + offset }\n0',
  ])('declines unsupported session effects and bindings: %s', (source) => {
    const frame = new ProgramFrame();
    const result = compileCell(source, frame, { inputs: { offset: 'real' } });
    expect(result.kind).toBe('declined');
    expect([...frame.bindings()]).toEqual([]);
  });
});

describe('Published declarations', () => {
  test('a constant remains immutable in later cells', () => {
    const frame = new ProgramFrame();
    cell('const bias = 4', frame).link(frame).run();
    expect(compileCell('bias = 8\nbias', frame).kind).toBe('declined');
    expect(cell('bias', frame).link(frame).run().value).toBe(4);
  });

  test('hoisted declarations leave the last value or error in place', () => {
    const frame = new ProgramFrame();
    const value = cell('2\ntype alias Foo = real', frame).link(frame).run();
    expect(value.value).toBe(2);
    const error = cell('RuntimeError("bad")\nfunction f(n) { n + 1 }', frame)
      .link(frame)
      .run();
    expect(error.value).toEqual({ error: 'bad' });
    expect(error.diagnostics).toEqual([]);
  });
});

describe('Cell invocation isolation', () => {
  test('a host cannot modify the diagnostics of a subsequent run', () => {
    const frame = new ProgramFrame();
    const run = cell('RuntimeError("bad")\n3', frame).link(frame);
    const [first] = run.run().diagnostics;
    first.error = 'changed';
    first.range[0] = 7;
    expect(run.run().diagnostics).toEqual([{ error: 'bad', range: [0, 19] }]);
  });

  test('a nested write stops the outer run before it can overwrite the slot', () => {
    const frame = new ProgramFrame();
    cell('let a = 1', frame).link(frame).run();
    const nested = cell('a = 5', frame).link(frame);
    const outer = cell('print(1)\na = a + 1\na', frame)
      .link(frame, { print: () => nested.run() });
    expect(() => outer.run()).toThrow('changed the program frame');
    expect(read(frame, 'a')).toBe(5);
  });

  test('a specialized decline refers to the consuming cell', () => {
    const frame = new ProgramFrame();
    cell('function f(t) -> real { t }\n0', frame).link(frame).run();
    const source = 'f("text")\n3';
    const result = compileCell(source, frame);
    if (result.kind !== 'declined') throw Error('Expected a decline');
    expect(result.range).toEqual([0, source.length]);
  });

  test('a parameter in a published function cannot alias a compiler temporary', () => {
    const frame = new ProgramFrame();
    cell('function f(epsilResult: real) -> real { epsilResult + 2 }', frame)
      .link(frame).run();
    expect(cell('f(3)', frame).link(frame).run().value).toBe(5);
  });
});

describe('Linked function dependencies', () => {
  // Tycho tests/node/plot/prelude-runner.test.ts, forward declarations.
  const prelude = 'let a1 = g(2)\nfunction g(n) { h(n) + 1 }\nfunction h(n) { n * 2 }';

  test('a prelude can use a function before its helper is defined', () => {
    const frame = new ProgramFrame();
    const result = cell(prelude, frame).link(frame).run();
    expect(result.writes).toEqual([{ name: 'a1', value: 5 }]);
    const consumer = cell('print(7)\ng(a1)', frame);
    const print = jest.fn();
    const linked = consumer.link(frame, { print });
    expect(linked.run().value).toBe(11);
    cell('function h(n) { n * 3 }', frame).link(frame).run();
    expect(() => linked.run()).toThrow(/stale/i);
    expect(() => consumer.link(frame, { print })).toThrow(/stale/i);
    expect(print.mock.calls).toEqual([[7]]);
    expect(compileCell('g(2)', frame).kind).toBe('declined');
  });

  test('a shared helper keeps its original capture across cells', () => {
    const frame = new ProgramFrame();
    cell('let a = 2\nfunction double(n) { a * n }', frame).link(frame).run();
    cell('function f(t) { double(t) + 1 }\nfunction g(t) { double(t) + 2 }', frame)
      .link(frame).run();
    const program = cell('let a = 100\nf(3) + g(4) + a', frame);
    expect(program.link(frame.fork()).run().value).toBe(117);
    expect(compileCell('let double = 99\nf(1)', frame).kind).toBe('declined');
  });

  test('the decline of a nonlocal write points to its target', () => {
    const source = 'let passed = 0\nfunction check(n) { passed = n }\ncheck(1)';
    const result = compileCell(source, new ProgramFrame());
    if (result.kind !== 'declined') throw Error('Expected a decline');
    expect(source.slice(...result.range)).toBe('passed');
  });
});
