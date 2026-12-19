import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

/** A function literal given to a user function reads the locals and the
 *  parameters of the code around it (CE-3496.2; `docs/COMPILATION-MODEL.md`,
 *  "Function values"). */

const AP = 'function ap(f, x) { f(x) }\n';

function program(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(ce.lookupDefinition('top')).toBeDefined();
  return ce;
}

/** The function `top` of the program, compiled. */
function compileTop(ce: ComputeEngine) {
  const literal = (
    ce.lookupDefinition('top') as unknown as {
      operator: { _lambdaLiteral: Parameters<typeof compile>[0] };
    }
  ).operator._lambdaLiteral;
  return compile(literal, { fallback: false });
}

/** The compiled and the interpreted value of `top(...args)`. */
function values(source: string, args: (number | number[])[]) {
  const ce = program(source);
  const compiled = (compileTop(ce).run as (...xs: unknown[]) => unknown)(
    ...args
  );
  const reference = ce
    .expr(['top', ...args.map((x) => (Array.isArray(x) ? ['List', ...x] : x))])
    .evaluate()
    .N().re;
  return { compiled, reference };
}

describe('a function literal that reads a name of its caller', () => {
  test.each([
    ['a parameter', '(c: real) { ap(t => 2 * t - c, 1) }', [3], -1],
    ['a parameter of no type', '(c) { ap(t => 2 * t - c, 1) }', [3], -1],
    ['a local', '(c: real) { let d = c + 1; ap(t => 2 * t - d, 1) }', [3], -2],
    [
      'a list local',
      '(c: real) { let xs = [c, 2, 5]; ap(t => xs[2] * t + sum(xs), 1) }',
      [3],
      12,
    ],
    [
      'a list parameter of a run-time length',
      '(xs: list<real>) { ap(t => t * xs[2] + sum(xs), 4) }',
      [[1, 2, 3]],
      14,
    ],
    [
      'a string',
      '(c: real) { let s = "ab"; ap(t => if s == "ab" { t } else { -t }, c) }',
      [3],
      3,
    ],
    [
      'a boolean',
      '(c: real) { let q = c > 1; ap(t => if q { t } else { 0 }, 5) }',
      [3],
      5,
    ],
    ['a tuple', '(c: real) { let p = (c, 2); ap(t => p[1] * t + p[2], 5) }', [3], 17],
    [
      'a matrix',
      '(c: real) { let m = [[c, 1], [2, 3]]; ap(t => m[2, 1] * t + m[1, 1], 5) }',
      [3],
      13,
    ],
    [
      'the index of a loop',
      '(c: real) { let s = 0; for k in 1..4 { s = s + ap(t => t * k + c, 2) }; s }',
      [3],
      32,
    ],
    [
      'the index of a comprehension',
      '(c: real) { sum([ap(t => t * k + c, 2) for k in 1..4]) }',
      [3],
      32,
    ],
  ] as const)('%s', (_, body, args, expected) => {
    const { compiled, reference } = values(
      AP + 'function top' + body,
      args as unknown as (number | number[])[]
    );
    expect(reference).toBe(expected);
    expect(compiled).toBe(expected);
  });

  test('a dictionary', () => {
    const { compiled, reference } = values(
      AP +
        'function top(c: real) { let p = {a: c, b: 2}; ap(t => p["a"] * t + p["b"], 5) }',
      [3]
    );
    expect(reference).toBe(17);
    expect(compiled).toBe(17);
  });

  test('a local written between two calls is read at each call', () => {
    const { compiled, reference } = values(
      AP +
        'function top(c: real) { let d = c; let a = ap(t => t + d, 1); d = 10; let b = ap(t => t + d, 1); a * 100 + b }',
      [3]
    );
    expect(reference).toBe(411);
    expect(compiled).toBe(411);
  });

  test('one literal in a loop reads the local of each pass', () => {
    const { compiled, reference } = values(
      AP +
        'function top(c: real) { let d = c; let s = 0; for k in 1..4 { s = s + ap(t => t * d, k); d = d + 1 }; s }',
      [3]
    );
    expect(reference).toBe(50);
    expect(compiled).toBe(50);
  });

  test('a local that another argument writes is read after it', () => {
    const { compiled, reference } = values(
      AP + 'function top(c: real) { let d = 1; ap(t => t + d, do { d = 10; c }) }',
      [3]
    );
    expect(reference).toBe(13);
    expect(compiled).toBe(13);
  });

  test('a method of a protocol reads the capture after its other arguments', () => {
    const { compiled, reference } = values(
      `protocol Applies { function run(self: Self, f: any, x: real) -> real }
type Scale = tuple<k: real> is Applies {
  function run(self: Scale, f: any, x: real) -> real { self.k * f(x) }
}
function top(c: real) { let d = 1; let s = Scale(2.0); s.run(t => t + d, do { d = 10; c }) }`,
      [3]
    );
    expect(reference).toBe(26);
    expect(compiled).toBe(26);
  });

  test('a local of the callee does not hide the local that the literal reads', () => {
    const { compiled, reference } = values(
      'function ap(f, x) { let d = 100; f(x) + d }\nfunction top(c: real) { let d = 1; ap(t => t + d, c) }',
      [3]
    );
    expect(reference).toBe(104);
    expect(compiled).toBe(104);
  });

  test('a parameter of the literal hides a local', () => {
    const { compiled, reference } = values(
      AP +
        'function top(c: real) { ap(n => sum(map(c => c + n, [1, 2, 3])) + c, 4) + ap(c => c + 1, 4) }',
      [30]
    );
    expect(reference).toBe(53);
    expect(compiled).toBe(53);
  });
});

describe('the calls that pass a capture', () => {
  test.each([
    [
      'two literals at one callee',
      AP + 'function top(c: real) { ap(t => t + c, 1) * 100 + ap(t => t * c, 2) }',
      406,
    ],
    [
      'two literals in one call',
      'function two(f, g, x) { f(g(x)) }\nfunction top(c: real) { let d = 7; two(t => t + c, t => t * d, 5) }',
      38,
    ],
    [
      'one literal, its capture of two types',
      AP +
        'function at(d, x) { ap(t => t + d, x) }\nfunction top(c: real) { at(c, 1) * 100 + at([c, 4], 1)[2] }',
      405,
    ],
    [
      'a function passed on',
      AP +
        'function relay(h, y) { ap(h, y + 1) }\nfunction top(c: real) { relay(t => t * c, 2) }',
      9,
    ],
    [
      'a literal with no parameter',
      'function now(f) { f() + 1 }\nfunction top(c: real) { now(() => c) }',
      4,
    ],
    [
      'a literal that calls a function parameter of its caller',
      AP +
        'function shift(h, d, y) { ap(t => h(t) + d, y) }\nfunction top(c: real) { shift(t => t * c, 10, 2) }',
      16,
    ],
    [
      'a recursive callee',
      'function rep(f, n: integer, x: real) -> real { if n == 0 { x } else { rep(f, n - 1, f(x)) } }\nfunction top(c: real) { rep(t => t * 2 + c, 5, 1) }',
      125,
    ],
    [
      'a literal that calls the function around it',
      AP +
        'function q(n: integer) -> real { if n <= 1 { 1 } else { ap(t => t * q(n - 1), n) } }\nfunction top(c: integer) { q(c) }',
      6,
    ],
    [
      'a body that calls a user function',
      AP + 'function h(a, b) { a * b + 1 }\nfunction top(c: real) { ap(t => h(t, c), 4) }',
      13,
    ],
    [
      'a body with a local and a loop',
      AP +
        'function top(c: real) { ap(n => do { let s = 0; for k in 1..n { s = s + k * c }; s }, 4) }',
      30,
    ],
    [
      'a list mapped through the parameter',
      'function mp(f, xs) { map(f, xs) }\nfunction top(c: real) { sum(mp(t => t * c, [1, 2, 3])) }',
      18,
    ],
    [
      'a call that maps over a list',
      'function sq(f, x: broadcastable<real>) { f(x) }\nfunction top(c: real) { sum(sq(t => t * c, [1, 2, 3])) }',
      18,
    ],
  ])('%s', (_, source, expected) => {
    const { compiled, reference } = values(source, [3]);
    expect(reference).toBe(expected);
    expect(compiled).toBe(expected);
  });

  test('bisect gets the capture as a parameter, and no function value', () => {
    const source = `function bisect(f, lo, hi) {
  let a = lo
  let b = hi
  for _ in 1..40 { let m = (a + b) / 2; if f(m) > 0 { b = m } else { a = m } }
  a
}
function top(c: real) { bisect(t => t * t - c, 0, 10) }`;
    const { compiled, reference } = values(source, [9]);
    expect(reference).toBeCloseTo(3, 9);
    expect(compiled).toBeCloseTo(reference, 12);
    const { code } = compileTop(program(source));
    // `top` and one copy of `bisect`: the body of the literal is in it.
    expect(code.match(/const u\d+_/g)).toHaveLength(1);
  });

  test('two calls of one literal share one copy of the callee', () => {
    const { code } = compileTop(
      program(`function ap(f, n: integer) { let s = 0; for k in 1..n { s = s + f(k) }; s }
function h(c) { ap(t => t * c, 10) }
function top(c: real) { h(c) + h(c + 1) + h(c + 2) }`)
    );
    expect(code.match(/const u\d+_ap/g)).toHaveLength(1);
  });

  test('the program depends on a function that the literal calls', () => {
    const ce = program(
      AP + 'function h(a, b) { a * b }\nfunction top(c: real) { ap(t => h(t, c), 4) }'
    );
    ce.declare('inputN', 'real');
    const symbolDeps = new Set<string>();
    compile(ce.expr(['top', 'inputN']), { fallback: false, symbolDeps });
    expect(symbolDeps).toEqual(new Set(['top', 'ap', 'h']));
  });
});

describe('a literal that is called and given to the host', () => {
  const host = (source: string) => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    ce.declare('hostApply', {
      signature: '(any) -> real',
      keeps: false,
      evaluate: ([f]) => ce.function('Apply', [f, ce.number(1)]).N(),
    });
    expect(
      executeEpsil(ce, source).diagnostics.filter((d) => d.severity === 'error')
    ).toEqual([]);
    return ce;
  };

  test('it reads its capture in both', () => {
    const ce = host(`function both(g) { hostApply(g) * 100 + g(2) }
function top(c: real) { both(u => u + c) }`);
    expect((compileTop(ce).run as (c: number) => number)(3)).toBe(405);
    expect(ce.expr(['top', 3]).evaluate().re).toBe(405);
  });

  // The record of compiled code holds one value of each capture, so the
  // literal of `map` is not given to the host, in any order of the calls.
  test.each([
    'f(x) + 1000 * sum(map(f, xs))',
    '1000 * sum(map(f, xs)) + f(x)',
  ])('a call in a map does not use the value of another call: %s', (body) => {
    const ce = host(`function use(g) { hostApply(g) }
function mc(f, x, xs) { ${body} }
function top(c: real) { mc(t => use(u => u + t), c, [5, 6, c]) }`);
    expect(ce.expr(['top', 3]).evaluate().re).toBe(17004);
    expect(() => compileTop(ce)).toThrow(/evaluated several times/);
  });
});

describe('a literal that a call cannot pass', () => {
  test.each([
    [
      'that assigns a local of its caller',
      AP + 'function top(c: real) scope { let d = 1; ap(t => do { d = d + t; d }, c) + d }',
      /a write to a name that is not a local/,
    ],
    [
      'that reads a variable of the program',
      AP + 'let g = 3\nfunction top(c: real) { ap(t => t + g + c, 1) }',
      /it reads `g`, a name of the program/,
    ],
    [
      'that holds itself, one level more at each call',
      'function w(f, n: integer) -> real { if n == 0 { f(1) } else { w(t => f(t) + n, n - 1) } }\nfunction top(c: integer) { w(t => t, c) }',
      /it reads `f`, a function that holds this function/,
    ],
  ])('%s', (_, source, message) => {
    expect(() => compileTop(program(source))).toThrow(message);
  });
});
