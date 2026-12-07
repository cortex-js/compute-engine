/**
 * CE-1954: a host compiles a function value itself.
 *
 * - A local of a block that the function value captures, and that the text
 *   of the block writes only by its declaration, is a constant of the code:
 *   the value that the run of the block gave it.
 * - A name that the host gives in `inputs` is read from an inputs object
 *   that `run()` takes after the arguments: `run(1, { k: 10 })`.
 *
 * Each case compares the compiled value with the value of the interpreter.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import {
  canCompile,
  compile,
} from '../../../src/compute-engine/compilation/compile-expression';
import { createJavaScriptRuntime } from '../../../src/runtime';
import type { StoredJavaScript } from '../../../src/runtime';

type Run = (...args: unknown[]) => unknown;

/** The value of the name `name` after the program `source`. */
function valueOf(source: string, name = 'f'): Expression {
  const ce = new ComputeEngine();
  executeEpsil(ce, source);
  const value = ce.box(name).value;
  if (value === undefined) throw new Error(`${name} has no value`);
  return value;
}

/** The interpreter's value of `f` applied to the numbers `args`. */
function interpreted(f: Expression, ...args: number[]): number {
  const ce = f.engine;
  return ce.function('Apply', [f, ...args.map((a) => ce.number(a))]).evaluate()
    .re;
}

let warn: jest.SpyInstance;
beforeAll(() => {
  // A decline prints a fallback warning.
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => warn.mockRestore());

describe('CE-1954: A LOCAL OF A BLOCK THAT A FUNCTION VALUE CAPTURES', () => {
  test('a local computed before the function is a constant of the code', () => {
    const f = valueOf(`let t = 3
let f = do { let k = 2 * t; (x) => x + k }`);
    const deps = new Set<string>();
    const result = compile(f, { to: 'javascript', symbolDeps: deps });
    expect(result.success).toBe(true);
    expect(result.calling).toBe('lambda');
    expect(result.freeSymbols).toEqual([]);
    expect((result.run as Run)(1)).toBe(7);
    expect(interpreted(f, 1)).toBe(7);
    // The local is not a name of the engine that a host can watch.
    expect(deps.has('k')).toBe(false);
  });

  test.each([
    ['a const', `let f = do { const k = 4; (x) => x * k }`, 3, 12],
    [
      'a list',
      `let f = do { let ks = [1, 2, 3]; (x) => x + sum(ks) }`,
      1,
      7,
    ],
    [
      'a destructured tuple',
      `let f = do { let (q, r) = (7, 2); (x) => x + q * r }`,
      1,
      15,
    ],
    [
      'a local of each of two blocks',
      `let f = do { let a = 2; do { let b = 3; (x) => x + a * b } }`,
      1,
      7,
    ],
    [
      'a local of the body of the function that made the value',
      `function mk(a) { let k = 2 * a; (x) => x + k }
let f = mk(3)`,
      1,
      7,
    ],
    [
      'a local read by a function literal of the body',
      `let f = do { let k = 2; (x) => sum(map(y => y * k, [1, 2, x])) }`,
      3,
      12,
    ],
  ])('%s', (_label, source, x, expected) => {
    const f = valueOf(source);
    const result = compile(f, { to: 'javascript' });
    expect(result.success).toBe(true);
    expect((result.run as Run)(x)).toBe(expected);
    expect(interpreted(f, x)).toBe(expected);
  });

  test('two function values of one function hold the values of their calls', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `function mk(a) { let k = 2 * a; (x) => x + k }
let f = mk(3)
let g = mk(10)`
    );
    const run = (name: string) =>
      compile(ce.box(name).value!, { to: 'javascript' }).run as Run;
    expect(run('f')(1)).toBe(7);
    expect(run('g')(1)).toBe(21);
  });

  test('a colour local is a constant of the code', () => {
    const f = valueOf(
      `let f = do { let tint = rgb(0, 0, 1); (c: color) => colorMix(c, tint) }`
    );
    const result = compile(f, { to: 'javascript' });
    expect(result.success).toBe(true);
    const red = { space: 'rgb', c0: 1, c1: 0, c2: 0, alpha: 1 };
    const mixed = (result.run as Run)(red) as { space: string; c0: number };
    const direct = compile(
      valueOf(`let f = (c: color) => colorMix(c, rgb(0, 0, 1))`),
      { to: 'javascript' }
    );
    expect(mixed).toEqual((direct.run as Run)(red));
  });

  test('the local is a constant in the bigint mode and on interval-js', () => {
    const f = valueOf(`let f = do { let k = 2; (n: integer) => n * k }`);
    const big = compile(f, { to: 'javascript', mode: 'bigint' });
    expect(big.success).toBe(true);
    expect((big.run as Run)(5)).toBe(10n);
    const interval = compile(f, { to: 'interval-js' });
    expect(interval.success).toBe(true);
    expect((interval.run as Run)(5)).toEqual({
      kind: 'interval',
      value: { lo: 10, hi: 10 },
    });
  });

  // The value that the code would hold can change after the compilation:
  // the function value reads the last value of the local.
  test.each([
    [
      'the block assigns the local after the function is made',
      `let f = do { let k = 2; let g = (x) => x + k; k = 5; g }`,
      6,
    ],
    [
      'the block adds to the local',
      `let f = do { let k = 2; let g = (x) => x + k; k += 5; g }`,
      8,
    ],
    [
      'another function value of the block assigns the local',
      `let f = do { let k = 2; let inc = () => do { k = k + 1 }; (x) => x + k }`,
      3,
    ],
  ])('declines when %s', (_label, source, expected) => {
    const f = valueOf(source);
    const result = compile(f, { to: 'javascript' });
    expect(result.success).toBe(false);
    expect(result.diagnostic?.binding).toBe('k');
    // The fallback is the interpreter.
    expect((result.run as Run)(1)).toBe(expected);
  });

  test('the variable of a loop declines', () => {
    const f = valueOf(`let f = (x) => x
for d in [3, 6] { if d == 3 { f = (x) => x + d } }`);
    const result = compile(f, { to: 'javascript' });
    expect(result.success).toBe(false);
    expect((result.run as Run)(1)).toBe(4);
  });

  // A variable of the engine with the name of the captured variable is
  // another variable: the code never holds its value in place of the
  // captured one.
  describe('a variable of the engine has the name of the captured variable', () => {
    test('the code holds the value of the local', () => {
      const f = valueOf(`let k = 6
let f = do { let k = 2; (x) => x + k }`);
      const result = compile(f, { to: 'javascript' });
      expect(result.success).toBe(true);
      expect((result.run as Run)(1)).toBe(3);
      expect(interpreted(f, 1)).toBe(3);
    });

    test('a user function of the body reads the variable of the engine', () => {
      const f = valueOf(`let k = 6
function g(x: real) -> real { x + k }
let f = do { let k = 2; (x) => g(x) + k }`);
      const result = compile(f, { to: 'javascript' });
      expect(result.success).toBe(true);
      expect((result.run as Run)(1)).toBe(9);
      expect(interpreted(f, 1)).toBe(9);
    });

    test.each([
      [
        'a local that the block assigns again',
        `let k = 6
let f = do { let k = 2; let g = (x) => x + k; k = 5; g }`,
        6,
      ],
      [
        'the variable of a loop',
        `let d = 100
let f = (x) => x
for d in [3, 6] { if d == 3 { f = (x) => x + d } }`,
        4,
      ],
    ])('%s declines', (_label, source, expected) => {
      const f = valueOf(source);
      const result = compile(f, { to: 'javascript' });
      expect(result.success).toBe(false);
      expect((result.run as Run)(1)).toBe(expected);
      expect(interpreted(f, 1)).toBe(expected);
    });
  });
});

describe('CE-1954: THE INPUTS OF A ROOT FUNCTION LITERAL', () => {
  test('a name of the top level is its value, or an input when the host gives it', () => {
    const f = valueOf(`let k = 6
let f = (x) => x + k`);
    const held = compile(f, { to: 'javascript' });
    expect(held.success).toBe(true);
    expect(held.freeSymbols).toEqual([]);
    expect((held.run as Run)(1)).toBe(7);

    const given = compile(f, { to: 'javascript', inputs: { k: 'real' } });
    expect(given.success).toBe(true);
    expect(given.calling).toBe('lambda');
    expect(given.freeSymbols).toEqual(['k']);
    expect((given.run as Run)(1, { k: 10 })).toBe(11);
    expect((given.run as Run)(1, { k: -1 })).toBe(0);
  });

  test('a user function that the literal calls reads the input', () => {
    const f = valueOf(`let k = 6
function g(x: real) -> real { x + k }
let f = (y) => g(y) * 2`);
    expect((compile(f, { to: 'javascript' }).run as Run)(1)).toBe(14);
    const given = compile(f, { to: 'javascript', inputs: { k: 'real' } });
    expect(given.success).toBe(true);
    expect((given.run as Run)(1, { k: 10 })).toBe(22);
  });

  test('a captured local that the host gives is an input', () => {
    const f = valueOf(`let f = do { let k = 2; (x) => x + k }`);
    const given = compile(f, { to: 'javascript', inputs: { k: 'real' } });
    expect(given.success).toBe(true);
    expect(given.freeSymbols).toEqual(['k']);
    expect((given.run as Run)(1, { k: 10 })).toBe(11);
  });

  test('a name of the option symbolic is an input too', () => {
    const f = valueOf(`let k: real = 6
let f = (x) => x + k`);
    const given = compile(f, { to: 'javascript', symbolic: ['k'] });
    expect(given.success).toBe(true);
    expect((given.run as Run)(1, { k: 10 })).toBe(11);
  });

  test('a captured local of the option symbolic is an input', () => {
    const f = valueOf(`let f = do { let k: real = 2; (x) => x + k }`);
    const given = compile(f, { to: 'javascript', symbolic: ['k'] });
    expect(given.success).toBe(true);
    expect(given.freeSymbols).toEqual(['k']);
    expect((given.run as Run)(1, { k: 10 })).toBe(11);
  });

  test('a free name that the host does not give declines', () => {
    const f = valueOf(`let f = (x) => x + k + q`);
    const result = compile(f, { to: 'javascript', inputs: { k: 'real' } });
    expect(result.success).toBe(false);
    expect(result.diagnostic?.binding).toBe('q');
    expect(result.error).toMatch(/the option `inputs`/);
    expect(
      canCompile(f, { to: 'javascript', inputs: { k: 'real', q: 'real' } }).ok
    ).toBe(true);
  });

  test('the inputs object is checked as that of an expression', () => {
    const f = valueOf(`let f = (x) => x + k * z + sum(L)`);
    const result = compile(f, {
      to: 'javascript',
      inputs: { k: 'real', z: 'complex', L: 'list<real>' },
    });
    expect(result.success).toBe(true);
    const run = result.run as Run;
    // A number for a complex input is converted; a result with no
    // imaginary part is a number.
    expect(run(1, { k: 10, z: 2, L: [1, 2] })).toBe(24);
    expect(run(1, { k: 10, z: { re: 0, im: 1 }, L: [] })).toEqual({
      re: 1,
      im: 10,
    });
    expect(() => run(1, { k: { re: 1, im: 1 }, z: 2, L: [] })).toThrow(
      /`k` was compiled as a real number/
    );
    expect(() => run({ re: 1, im: 1 }, { k: 1, z: 2, L: [] })).toThrow(
      /argument 1 was compiled as a real number/
    );
    expect(() => run(1, { k: 1, z: 2, L: 'ab' })).toThrow(TypeError);
  });

  test('stored code takes the inputs object, with its checks', () => {
    const f = valueOf(`let f = (x) => x + k`);
    const result = compile(f, { to: 'javascript', inputs: { k: 'real' } });
    const stored = JSON.parse(JSON.stringify(result)) as StoredJavaScript;
    expect(stored.entryPlan).toMatchObject({
      kind: 'args',
      inputs: { at: 1, plan: { kind: 'vars', real: ['k'] } },
    });
    const run = createJavaScriptRuntime().load(stored);
    expect(run(1, { k: 10 })).toBe(11);
    expect(() => run(1, { k: { re: 1, im: 1 } })).toThrow(
      /`k` was compiled as a real number/
    );
  });

  test('a literal that assigns a variable takes the inputs object after the arguments', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `let s: real = 0
let f = (x) => do { s = s + x * k; s }`
    );
    const result = compile(ce.box('f').value!, {
      to: 'javascript',
      inputs: { k: 'real' },
    });
    expect(result.success).toBe(true);
    expect(result.assigns).toEqual(['s']);
    expect((result.run as Run)(2, { k: 10 })).toBe(20);
    expect(ce.box('s').evaluate().re).toBe(20);
    expect((result.run as Run)(2, { k: 1 })).toBe(22);
    expect(ce.box('s').evaluate().re).toBe(22);
  });

  // A parameter with a default value declines: `run()` is the interpreter.
  test.each([
    [
      'a name of the top level',
      `let k = 6
let f = (x, y = 2) => x + y + k`,
      10,
    ],
    [
      'a captured local',
      `let f = do { let k = 2; (x, y = 2) => x + y + k }`,
      6,
    ],
  ])(
    'the fallback of a declined literal takes the inputs object: %s',
    (_label, source, held) => {
      const result = compile(valueOf(source), {
        to: 'javascript',
        inputs: { k: 'real' },
      });
      expect(result.success).toBe(false);
      expect(result.calling).toBe('lambda');
      expect((result.run as Run)(1, 3, { k: 10 })).toBe(14);
      // With no inputs object, the name has the value it holds.
      expect((result.run as Run)(1, 3)).toBe(held);
    }
  );

  // The fallback gives the input to every reader of the name, and the
  // captured local has its own value again after the run.
  test.each([
    [
      'a function of the block reads the captured local',
      `let f = do { let k = 2; function g(y) { y + k }; (x, z = 0) => x + k + g(x) }`,
      [1, 0],
      22,
      6,
    ],
    [
      'a constant local',
      `let f = do { const k = 2; (x, y = 2) => x + y + k }`,
      [1, 3],
      14,
      6,
    ],
    [
      'a function of the block reads the captured constant local',
      `let f = do { const k = 2; function g(y) { y + k }; (x, z = 0) => x + k + g(x) }`,
      [1, 0],
      22,
      6,
    ],
    [
      'a user function reads the variable of the engine of that name',
      `let k = 6
function g(x: real) -> real { x + k }
let f = do { let k = 2; (x, y = 2) => g(x) + k + y }`,
      [1, 3],
      24,
      12,
    ],
  ])(
    'the fallback of a declined literal: %s',
    (_label, source, args, given, held) => {
      const result = compile(valueOf(source), {
        to: 'javascript',
        inputs: { k: 'real' },
      });
      expect(result.success).toBe(false);
      const run = result.run as Run;
      expect(run(...args, { k: 10 })).toBe(given);
      expect(run(...args)).toBe(held);
    }
  );

  test('the fallback of a literal with a rest parameter takes the inputs object last', () => {
    const result = compile(
      valueOf(`let k = 6
let f = (a, ...xs) => a + length(xs) + k`),
      { to: 'javascript', inputs: { k: 'real' } }
    );
    expect(result.success).toBe(false);
    const run = result.run as Run;
    expect(run(1, 2, 3, { k: 10 })).toBe(13);
    expect(run(1, { k: 10 })).toBe(11);
    expect(run(1, 2, 3)).toBe(9);
  });

  // A parameter with a default value can be left out: the inputs object is
  // then the last argument, and the parameter has its default.
  test('the fallback of a literal with a default parameter that is left out', () => {
    const result = compile(
      valueOf(`let k = 6
let f = (x, y = 2) => x + y + k`),
      { to: 'javascript', inputs: { k: 'real' } }
    );
    expect(result.success).toBe(false);
    const run = result.run as Run;
    expect(run(1, { k: 10 })).toBe(13);
    expect(run(1, 3, { k: 10 })).toBe(14);
    expect(run(1)).toBe(9);
  });

  // A `const k` of an inner block shadows the `k` of the outer block. The
  // input is the `k` that the literal reads; the function `g` reads the
  // outer `k`, another variable, which keeps its value (as a variable of the
  // engine with the name of a local does).
  test('the fallback gives the input to the local that the literal reads', () => {
    const result = compile(
      valueOf(
        `let f = do { const k = 2; function g(y) { y + k }; do { const k = 3; (x, z = 0) => x + k + g(x) } }`
      ),
      { to: 'javascript', inputs: { k: 'real' } }
    );
    expect(result.success).toBe(false);
    const run = result.run as Run;
    expect(run(1, 0, { k: 10 })).toBe(14);
    expect(run(1, 0)).toBe(7);
  });

  test('on interval-js a literal with an input declines', () => {
    const f = valueOf(`let k = 6
let f = (x) => x + k`);
    const result = compile(f, { to: 'interval-js', inputs: { k: 'real' } });
    expect(result.success).toBe(false);
    expect(result.diagnostic?.binding).toBe('k');
  });
});
