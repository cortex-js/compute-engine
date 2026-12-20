import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string) {
  return compileEpsil(source, { inputs: { offset: 'real' } });
}

function programOf(source: string) {
  const result = compile(source);
  if (result.kind !== 'compiled') throw new Error(result.message);
  return result.program;
}

describe('Standalone Epsil programs', () => {
  test('an alias resolves the signature and disappears from the executable', () => {
    const program = programOf(`type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(offset)
a = twice(a)
a`);
    expect(program.code).not.toMatch(/Distance|DeclareType/);
    const executable = program.link();
    expect(executable.run({ offset: 3 })).toBe(12);
    expect(executable.run({ offset: 5 })).toBe(20);
  });

  test('preparation and code generation happen once, before linking', () => {
    const parser = jest.requireActual<
      typeof import('../../src/epsil/parse-epsil.js')
    >('../../src/epsil/parse-epsil.js');
    const compiler = jest.requireActual<
      typeof import('../../src/compute-engine/compilation/ir/index.js')
    >('../../src/compute-engine/compilation/ir/index.js');
    const runtime = jest.requireActual<
      typeof import('../../src/compute-engine/compilation/javascript-runtime.js')
    >('../../src/compute-engine/compilation/javascript-runtime.js');
    const parse = jest.spyOn(parser, 'parseEpsil');
    const lower = jest.spyOn(compiler, 'sliceProgram');
    const generate = jest.spyOn(runtime, 'twoStageRunner');
    try {
      const p = programOf('let x = offset + 2\nprint(x)\nx * 3');
      expect(generate).toHaveBeenCalledTimes(1);
      const print = jest.fn();
      const a = p.link({ print });
      const b = p.link({ print });
      expect(a.run({ offset: 1 })).toBe(9);
      expect(b.run({ offset: 2 })).toBe(12);
      expect(a.run({ offset: 3 })).toBe(15);
      expect(print.mock.calls).toEqual([[3], [4], [5]]);
      expect(parse).toHaveBeenCalledTimes(1);
      expect(lower).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
      lower.mockRestore();
      generate.mockRestore();
    }
  });

  test('the host never receives the definitions of preparation', () => {
    const host = new ComputeEngine();
    const source = `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let distance = twice(offset)
`;
    for (const [end, kind] of [
      ['distance', 'compiled'],
      ['simplify(distance)', 'declined'],
      ['let bad: real = "text"', 'invalid'],
    ]) {
      expect(compile(source + end).kind).toBe(kind);
      expect(host._typeResolver.resolve('Distance')).toBeUndefined();
      expect(host.lookupDefinition('distance')).toBeUndefined();
      expect(host.lookupDefinition('twice')).toBeUndefined();
    }
  });

  test('a later statement reads both fields of a named record', () => {
    const program = programOf(`type alias Pair = record{x: real, y: real}
let point: Pair = {x: offset, y: offset + 1}
point.x + 2*point.y`);
    expect(program.link().run({ offset: 3 })).toBe(11);
  });

  test('two statements share the body of a large function', () => {
    // The recurrence is long enough to stay above the inlining threshold.
    const steps = Array.from({ length: 37 }, (_, i) =>
      `let v${i + 1} = 2*${i === 0 ? 'n' : `v${i}`} + ${i + 1}`
    );
    const program = programOf(`function transform(n: real) -> real {
${steps.join('\n')}
v37
}
let first = transform(offset)
first + transform(offset + 1)`);
    expect(program.code.match(/\b37\b/g)).toHaveLength(1);
    // v37(n) = (n + 2) * 2^37 - 39.
    expect(program.link().run({ offset: 3 })).toBe(11 * 2 ** 37 - 78);
  });

  test('a call reads the current binding and the next run starts fresh', () => {
    const program = programOf(`let bias = offset
function adjust(n: real) -> real { n + bias }
print(adjust(1))
bias = bias + 4
adjust(1)`);
    const printed: number[] = [];
    const executable = program.link({ print: (n) => printed.push(n) });
    expect(printed).toEqual([]);
    expect(executable.run({ offset: 3 })).toBe(8);
    expect(printed).toEqual([4]);
    expect(executable.run({ offset: 5 })).toBe(10);
    expect(printed).toEqual([4, 6]);
  });

  test('each link supplies its own print service and inputs precede effects', () => {
    const program = programOf('print(offset)\noffset + 1');
    expect(() => program.link()).toThrow();
    const first = jest.fn();
    const second = jest.fn();
    const a = program.link({ print: first });
    const b = program.link({ print: second });
    expect(() => a.run({})).toThrow();
    expect(first).not.toHaveBeenCalled();
    expect(a.run({ offset: 3 })).toBe(4);
    expect(b.run({ offset: 5 })).toBe(6);
    expect(first.mock.calls).toEqual([[3]]);
    expect(second.mock.calls).toEqual([[5]]);
  });

  test('a decline identifies the unsupported operation within a binding', () => {
    const source = 'let x = simplify(offset)\nx';
    const result = compile(source);
    expect(result.kind).toBe('declined');
    if (result.kind !== 'declined') throw new Error('Expected a decline');
    expect(source.slice(...result.range)).toBe('simplify(offset)');
    expect(result.message).toContain('Simplify');
  });

  test('a late decline or static error produces no output', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(compile('print(offset)\nsimplify(x + x)').kind).toBe('declined');
      expect(compile('print(offset)\nlet a: real = "text"\na').kind).toBe(
        'invalid'
      );
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe('Standalone compilation boundaries', () => {
  test.each(['f({x: 1, y: 2}).x', 'f("text")\n3'])(
    'a declared real result must be proved even when discarded: %s',
    (use) => {
      const source = `function f(t) -> real { t }\n${use}`;
      const result = compile(source);
      if (result.kind !== 'declined') throw new Error('Expected a decline');
      expect(source.slice(...result.range)).toBe('t');
      expect(result.message).not.toContain('epsilResult');
    }
  );

  test('the result local cannot shadow a name in the source', () => {
    const p = programOf(`function f(epsilResult: real) -> real {
  let epsilResult1 = epsilResult + 2
  epsilResult1 + epsilResult
}
f(offset)`);
    expect(p.link().run({ offset: 3 })).toBe(8);
  });

  test('a callback cannot replace an input in the current frame', () => {
    const p = programOf('let x = offset\nprint(42)\nx');
    const values = { offset: 3 };
    const runner = p.link({
      print() {
        values.offset = 10;
      },
    });
    expect(runner.run(values)).toBe(3);
    expect(runner.run(values)).toBe(10);
  });

  test('a user definition of Print is never a service call', () => {
    expect(compile('function Print(t) { t + 1 }\nPrint(1)\n4').kind).toBe(
      'declined'
    );
  });

  test('a service failure stops execution without replay', () => {
    const p = programOf('print(offset)\nprint(offset + 1)\n3');
    const print = jest.fn(() => {
      throw new Error('host failure');
    });
    expect(() => p.link({ print }).run({ offset: 3 })).toThrow('host failure');
    expect(print).toHaveBeenCalledTimes(1);
  });

  test.each([
    'x - x',
    'offset = 3\noffset',
    'print(offset)',
    'type Distance = real\n1',
    'function f(n: real) -> real { f(n) }\nf(3)',
    'while True { print(1) }\n1',
  ])('declines outside the standalone subset: %s', (source) => {
    expect(compile(source).kind).toBe('declined');
  });
});

describe('Standalone invocation', () => {
  test('a forward call can read a host input through a function', () => {
    const program = programOf(`let answer = shift(2)
function shift(x: real) -> real { x + offset }
answer`);
    const runner = program.link();
    expect(runner.run({ offset: 5 })).toBe(7);
    expect(runner.run({ offset: 9 })).toBe(11);
  });

  test('checkpoints survive folding and can stop a run before its next effect', () => {
    const source = 'let x = 2\nprint(x)\nprint(x + 1)\nx';
    const result = compileEpsil(source, { checkpoints: true });
    if (result.kind !== 'compiled') throw new Error(result.message);
    const print = jest.fn();
    expect(() => result.program.link({ print })).toThrow();
    const seen: string[] = [];
    const runner = result.program.link({
      print,
      check(start, end) {
        seen.push(source.slice(start, end));
        if (seen.length === 3) throw new Error('cancel');
      },
    });
    expect(() => runner.run()).toThrow('cancel');
    expect(print.mock.calls).toEqual([[2]]);
    expect(seen).toEqual(['let x = 2', 'print(x)', 'print(x + 1)']);
    seen.length = 0;
    const next = result.program.link({
      print,
      check: (start, end) => seen.push(source.slice(start, end)),
    });
    expect(next.run()).toBe(2);
    expect(seen).toEqual(['let x = 2', 'print(x)', 'print(x + 1)', 'x', '']);
  });
});
