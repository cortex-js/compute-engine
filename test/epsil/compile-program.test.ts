import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { createProgramRuntime } from '../../src/epsil/program-runtime.js';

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
      ['tan(distance)', 'declined'],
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
    const source = 'let x = tan(offset)\nx';
    const result = compile(source);
    expect(result.kind).toBe('declined');
    if (result.kind !== 'declined') throw new Error('Expected a decline');
    expect(source.slice(...result.range)).toBe('tan(offset)');
    expect(result.message).toContain('Tan');
  });

  test('a late decline or static error produces no output', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(compile('print(offset)\nsin(x + x)').kind).toBe('declined');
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
    const result = compile('function Print(t) { t + 1 }\nPrint(1)');
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual([]);
    expect(result.program.link().run({ offset: 0 })).toBe(2);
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

describe('Standalone symbolic programs', () => {
  const source = `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(offset)
a = twice(a)
simplify(a*x + x)`;

  test('one artifact links to independent sessions and reuses numerical code', () => {
    const program = programOf(source);
    expect(program.code).not.toMatch(/Distance|DeclareType|evaluate/);
    expect(program.services).toEqual([
      'requireFree', 'owns', 'symbol', 'multiply', 'add', 'simplify',
    ]);
    const ce = new ComputeEngine();
    const symbolic = createProgramRuntime(ce);
    const other = createProgramRuntime(new ComputeEngine());
    const runner = program.link({ symbolic });
    for (const offset of [3, 5]) {
      const result = runner.run({ offset });
      if (!symbolic.owns(result)) throw Error('Expected an owned result');
      const expected = ce.box(['Multiply', 4 * offset + 1, 'x']);
      expect(symbolic.unwrap(result).isEqual(expected)).toBe(true);
      expect(other.owns(result)).toBe(false);
    }
    expect(other.owns(program.link({ symbolic: other }).run({ offset: 3 }))).toBe(true);
  });

  test('multiplication preserves the factored form until expansion', () => {
    const symbolic = createProgramRuntime(new ComputeEngine());
    const product = '(x + 1)*(x + 2)';
    for (const source of [product, `expand(${product})`]) {
      const value = programOf(source).link({ symbolic }).run({ offset: 3 });
      if (!symbolic.owns(value)) throw Error('Expected a handle');
      expect(symbolic.unwrap(value).operator).toBe(
        source === product ? 'Multiply' : 'Add'
      );
    }
  });

  test('a second service consumes the first handle and preserves binary64 input', () => {
    const symbolic = createProgramRuntime(new ComputeEngine());
    const multiply = jest.spyOn(symbolic, 'multiply');
    const simplify = jest.spyOn(symbolic, 'simplify');
    const expand = jest.spyOn(symbolic, 'expand');
    const p = programOf('let b = simplify((0.1 + 0.2)*x)\nexpand(b)');
    const result = p.link({ symbolic }).run({ offset: 3 });
    expect(multiply.mock.calls[0][0]).toBe(0.30000000000000004);
    expect(expand.mock.calls[0][0]).toBe(simplify.mock.results[0].value);
    if (!symbolic.owns(result)) throw Error('Expected a handle');
    expect(symbolic.unwrap(result).json).toEqual(['Multiply', 0.1 + 0.2, 'x']);
  });

  test('several real operands share the prefix and checkpoints stay in order', () => {
    const source = 'let a = offset + 1\nlet b = simplify(a*x + offset)\nexpand(b)';
    const result = compileEpsil(source, { inputs: { offset: 'real' }, checkpoints: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    const symbolic = createProgramRuntime(new ComputeEngine());
    const steps: string[] = [];
    const runner = result.program.link({
      check: (a, b) => steps.push(source.slice(a, b)),
      symbolic: {
        ...symbolic,
        simplify: (v) => {
          steps.push('simplified');
          return symbolic.simplify(v);
        },
      },
    });
    const value = runner.run({ offset: 3 });
    if (!symbolic.owns(value)) throw Error('Expected a handle');
    expect(symbolic.unwrap(value).json).toEqual(['Add', ['Multiply', 4, 'x'], 3]);
    expect(steps).toEqual([
      'let a = offset + 1',
      'let b = simplify(a*x + offset)',
      'simplified',
      'expand(b)',
      '',
    ]);
  });

  test('every service is required before the first print', () => {
    const p = programOf('print(offset)\nexpand(simplify(x*x + x))');
    const print = jest.fn();
    expect(p.services).toContain('expand');
    for (const key of p.services) {
      if (key === 'print') continue;
      const symbolic = { ...createProgramRuntime(new ComputeEngine()), [key]: undefined };
      expect(() => p.link({ print, symbolic })).toThrow(key);
    }
    expect(print).not.toHaveBeenCalled();
  });

  test('a host failure retains the range and stops without replay', () => {
    const source = 'print(offset)\nexpand(simplify(x))';
    const p = programOf(source);
    const print = jest.fn();
    const cause = Error('service failure');
    const symbolic = createProgramRuntime(new ComputeEngine());
    const expand = jest.spyOn(symbolic, 'expand');
    symbolic.simplify = () => {
      throw cause;
    };
    const runner = p.link({ print, symbolic });
    expect(() => runner.run({ offset: 3 })).toThrow(
      expect.objectContaining({
        cause,
        range: [source.indexOf('simplify'), source.length - 1],
      })
    );
    expect(print.mock.calls).toEqual([[3]]);
    expect(expand).not.toHaveBeenCalled();
  });

  test('a conflicting binding prevents entry, even after linking', () => {
    const p = programOf('print(offset)\nsimplify(x)');
    const ce = new ComputeEngine();
    const symbolic = createProgramRuntime(ce);
    const print = jest.fn();
    const runner = p.link({ print, symbolic });
    ce.assign('x', 5);
    expect(() => p.link({ print, symbolic })).toThrow('already defined');
    expect(() => runner.run({ offset: 3 })).toThrow('already defined');
    expect(print).not.toHaveBeenCalled();
  });

  test('rejects a foreign result even at the last call', () => {
    const symbolic = createProgramRuntime(new ComputeEngine());
    const other = createProgramRuntime(new ComputeEngine());
    symbolic.simplify = () => other.symbol('y');
    const runner = programOf('simplify(offset)').link({ symbolic });
    expect(() => runner.run({ offset: 3 })).toThrow('simplify failed');
  });

  test.each([
    'function f(t) { t*x }\nf(offset)',
    'let b = simplify(x)\nb - b',
    'simplify(unknown(offset))',
    'let a = offset\nx * (do { a = 7\na }) + a',
    'expand(x * (do { 2 + 3 }))',
    'function f(t) { t + 1 }\nexpand(f(2)*x)',
    'expand(Pi*x)',
    'simplify({x: 2, y: 1})',
    'print(offset)\nexpand(sin(x))',
  ])('declines unsupported crossings before execution: %s', (source) => {
    expect(compile(source).kind).toBe('declined');
  });
});
