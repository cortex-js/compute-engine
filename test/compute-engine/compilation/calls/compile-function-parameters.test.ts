import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

/** A parameter of a function type, an annotated function literal, and a
 *  function given by its name inside a user function (CE-3496.1 and
 *  CE-3496.3; `docs/COMPILATION-MODEL.md`, "Function values"). */

const A = 'function a(g: (real) -> real, x) { g(x) }\n';
const U = 'function a(g, x) { g(x) }\n';

function program(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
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

function check(source: string, arg: number, expected: number) {
  const ce = program(source);
  const run = compileTop(ce).run as (x: number) => unknown;
  expect(run(arg)).toBeCloseTo(expected, 12);
  expect(ce.expr(['top', arg]).evaluate().N().re).toBeCloseTo(expected, 12);
}

describe('a parameter of a function type', () => {
  test.each([
    ['a literal', A + 'function top(c: real) { a(t => 2 * t, c) }', 3, 6],
    ['a capture', A + 'function top(c: real) { a(t => 2 * t - c, 1) }', 3, -1],
    [
      'the type `function`',
      'function a(g: function, x) { g(x) }\nfunction top(c: real) { a(t => 2 * t, c) }',
      3,
      6,
    ],
    [
      'a typed callee that calls it twice',
      'function a(g: (real) -> real, x: real) -> real { g(g(x)) }\nfunction top(c: real) { a(t => 2 * t, c) }',
      3,
      12,
    ],
    [
      'two parameters',
      'function fold(f: (real, real) -> real, x: list<real>) -> real { let s = 0.0; for v in x { s = f(s, v) }; s }\nfunction top(c: real) { fold((p, q) => p * c + q, [1, 2, 3]) }',
      3,
      18,
    ],
    [
      'a list parameter and a list result',
      'function st(f: (real, list<real>) -> list<real>, y: list<real>) { f(0, y) }\nfunction top(c: real) { sum(st((t, u) => [u[2], -c * u[1]], [1, 2])) }',
      3,
      -1,
    ],
    [
      'a recursive callee',
      'function rep(f: (real) -> real, n: integer, x: real) -> real { if n == 0 { x } else { rep(f, n - 1, f(x)) } }\nfunction top(c: real) { rep(t => t * 2 + c, 5, 1) }',
      3,
      125,
    ],
    [
      'map',
      'function a(g: (real) -> real, x: list<real>) { map(g, x) }\nfunction top(c: real) { sum(a(t => t * c, [1, 2, 3])) }',
      3,
      18,
    ],
    // The interpreter does not check the result of a number type.
    [
      'a result that is not the stated integer',
      'function a(g: (real) -> integer, x) { g(x) }\nfunction top(c: real) { a(t => t / 2, c) }',
      3,
      1.5,
    ],
    [
      'two parameter types for one literal',
      'function a(g: (real) -> real, x) { g(x) }\nfunction b(g: (integer) -> real, n: integer) { g(n) }\nfunction r(h, x: integer) { a(h, x) + b(h, x) }\nfunction top(c: integer) { r(t => t * 2, c) }',
      3,
      12,
    ],
  ])('%s', (_, source, arg, expected) => check(source, arg, expected));

  // In the interpreter each of these calls is an error or stays symbolic.
  test.each([
    [
      'a real at `(integer) -> real`',
      'function a(g: (integer) -> real, x) { g(x) }\nfunction top(c: real) { a(t => 2 * t, c) }',
      /not `integer`/,
    ],
    [
      'the same, through a parameter of no type',
      'function a(g: (integer) -> real, x) { g(x) }\nfunction r(h, x) { a(h, x) }\nfunction top(c: real) { r(t => 2 * t, c) }',
      /not `integer`/,
    ],
    [
      'a real at `(integer) -> real`, with a named function',
      'function a(g: (integer) -> real, x) { g(x) }\nfunction h(t) { t / 2 }\nfunction r(k, x) { a(k, x) }\nfunction top(c: real) { r(h, c) }',
      /not `integer`/,
    ],
    [
      'a list at `(real) -> real`',
      A + 'function top(c: real) { sum(a(t => t + 1, [c, 2])) }',
      /a list argument of `g`/,
    ],
    [
      'a list result at `(real) -> real`',
      A +
        'function r(h, x) { a(h, x) }\nfunction top(c: real) { sum(r(t => [t, 1], c)) }',
      /result type/,
    ],
  ])('declines %s', (_, source, message) => {
    expect(() => compileTop(program(source))).toThrow(message);
  });
});

describe('an annotated function literal', () => {
  test.each([
    ['real', U + 'function top(c: real) { a((t: real) => 2 * t, c) }', 3, 6],
    ['integer', U + 'function top(c: integer) { a((t: integer) => 2 * t, c) }', 3, 6],
    [
      'a list',
      U + 'function top(c: real) { a((v: list<real>) => sum(v) + c, [c, 2]) }',
      3,
      8,
    ],
    [
      'a string',
      U + 'function top(c: real) { a((s: string) => length(s) + c, "abc") }',
      3,
      6,
    ],
  ])('%s', (_, source, arg, expected) => check(source, arg, expected));

  test('declines an argument that can be outside the annotation', () => {
    expect(() =>
      compileTop(
        program(U + 'function top(c: real) { a((t: integer) => 2 * t, c) }')
      )
    ).toThrow(/not `integer`/);
  });
});

describe('a function given by its name inside a user function', () => {
  test.each([
    ['no type', U + 'function h(t) { 2 * t }\nfunction top(c: real) { a(h, c) }', 3, 6],
    [
      'a declared signature',
      U + 'function h(t: real) -> real { 2 * t }\nfunction top(c: real) { a(h, c) }',
      3,
      6,
    ],
    [
      'a declared signature at a typed parameter',
      A + 'function h(t: real) -> real { 2 * t }\nfunction top(c: real) { a(h, c) }',
      3,
      6,
    ],
    ['a library function', U + 'function top(c: real) { a(sin, c) }', 3, Math.sin(3)],
    [
      'a library function at a typed parameter',
      A + 'function top(c: real) { a(cos, c) }',
      3,
      Math.cos(3),
    ],
    [
      'a library function of two arguments',
      'function a(g, x, y) { g(x, y) }\nfunction top(c: real) { a(max, c, 2) }',
      3,
      3,
    ],
    [
      'names bound by a pattern',
      U + 'function h(p) { let (r, c) = p; r * 10 + c }\nfunction top(c: real) { a(h, (c, 2)) }',
      3,
      32,
    ],
    [
      'a default value',
      U + 'function h(t, k = 5) { t * k }\nfunction top(c: real) { a(h, c) }',
      3,
      15,
    ],
    [
      'a recursive function',
      U + 'function h(n: integer) -> integer { if n <= 1 { 1 } else { n * h(n - 1) } }\nfunction top(c: integer) { a(h, c) }',
      5,
      120,
    ],
    [
      'a list result',
      U + 'function h(v) { [v[1] * 2, v[2]] }\nfunction top(c: real) { let r = a(h, [c, 2]); r[1] * 10 + r[2] }',
      3,
      62,
    ],
    [
      'a call in a loop',
      'function a(g, x, n: integer) { let y = x; for _ in 1..n { y = g(y) }; y }\nfunction h(t) { t / 2 + 1 }\nfunction top(c: real) { a(h, c, 5) }',
      3,
      2.03125,
    ],
    [
      'a parameter with the name of a function',
      'function k(t) { t * 3 }\nfunction a(k, x) { k(x) + 1 }\nfunction top(c: real) { a(k, c) + a(t => t, c) }',
      3,
      14,
    ],
    [
      'a function that reads a variable of the program',
      'let g: real = 4\nfunction rd(t) { t + g }\nfunction a(f, x) { f(x) }\nfunction top(c: real) { a(rd, c) }',
      3,
      7,
    ],
  ])('%s', (_, source, arg, expected) => check(source, arg, expected));

  // The function that has the parameter does not see the variable: the write
  // would be lost, and two equal calls would share one value.
  test.each([
    ['a write', 'function top(c: real) scope { g = c; a(wr, 1); g }'],
    ['a write, two levels', 'function top(c: real) scope { g = c; b(wr, 1); g }'],
    ['two writes', 'function top(c: real) scope { g = c; two(wr, 1) }'],
    [
      'a read on each side of a write',
      'function s(f, x) scope { g = 1; let p = f(x); g = 2; f(x) - p }\nfunction top(c: real) scope { s(rd, c) }',
    ],
  ])('declines %s of a variable that the program assigns', (_, top) => {
    const ce = program(`let g: real = 0
function wr(t) scope { g = g + t; g }
function rd(t) { t * g }
function a(f, x) scope { f(x) }
function b(f, x) scope { a(f, x) }
function two(f, x) scope { [f(x), f(x)] }
${top}`);
    expect(() => compileTop(ce)).toThrow(/reads or writes `g`/);
  });
});
