import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

/** A local function of a block reads its captures at each call (CE-3496;
 *  `docs/COMPILATION-MODEL.md`, "Function values"). */

const A = 'function a(g, x) { g(x) }\n';

function program(body: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(
    ce,
    `${A}function h(t) { 2 * t }\nfunction top(c: real) { ${body} }`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function compileTop(ce: ComputeEngine) {
  const literal = (
    ce.lookupDefinition('top') as unknown as {
      operator: { _lambdaLiteral: Parameters<typeof compile>[0] };
    }
  ).operator._lambdaLiteral;
  return compile(literal, { fallback: false });
}

describe('a local function', () => {
  // `top(3)`
  test.each([
    ['reads a parameter', 'let f = t => t + c; f(1) + f(2)', 9],
    ['reads a local written between two calls', 'let d = c; let f = t => t + d; let p = f(1); d = 10; p * 100 + f(1)', 411],
    ['called on each side of a write', 'let d = c; let f = t => t * d; let p = f(2) + 1; d = 5; let q = f(2) + 1; p * 100 + q', 711],
    ['reads a local written in a branch', 'let d = c; let f = t => t * d; let p = f(2); if c > 1 { d = 5 }; p * 100 + f(2)', 610],
    ['reads a local that a loop writes', 'let d = c; let f = t => t + d; let s = 0; for k in 1..3 { d = d + k; s = s + f(k) }; s', 25],
    ['in the test of a loop', 'let d = c; let f = t => t < d; let k = 0; while f(k) { k = k + 1; d = d - 0.25 }; k', 3],
    ['reads a local declared later', 'let f = t => t + d; let d = c; f(1)', 4],
    ['reads two lists', 'let a = [c, 2]; let b = [2, c]; let s = (i, j) => if a[i] == b[j] { 1 } else { -1 }; s(1, 1) * 10 + s(1, 2)', -9],
    ['reads a tuple', 'let p = (c, 2); let f = t => p[1] * t + p[2]; f(5)', 17],
    ['gives a list', 'let f = t => [t, c]; let r = f(1); r[1] * 10 + r[2]', 13],
    ['has a loop in its body', 'let f = n => do { let s = 0; for k in 1..n { s = s + k * c }; s }; f(3) + f(2)', 27],
    ['with an annotated parameter', 'let f = (t: real) => t + c; f(1) * 2', 8],
    ['passed to a function', 'let d = c; let f = t => t * d; a(f, 2) + f(5)', 21],
    ['passed, with an argument that writes its capture', 'let d = 1; let f = t => t * d; a(f, do { d = 10; c })', 30],
    ['passed in a loop', 'let d = 1; let f = t => t * d; let s = 0; for k in 1..3 { d = k; s = s + a(f, c) }; s', 18],
    ['given to map', 'let f = t => t + c; sum(map(f, [1, 2, 3]))', 15],
    ['calls another one', 'let d = c; let f = t => t + d; let g = t => 2 * f(t); d = 7; a(g, 1)', 16],
    ['called with an argument that writes its capture', 'let d = 1; let f = t => t * d; f(do { d = 10; c })', 30],
    ['mapped over a list that writes its capture', 'let d = 1; let f = t => t * d; sum(map(f, do { d = 10; [c, 2] }))', 50],
    ['calls another one, with such an argument', 'let d = 1; let f = t => t * d; let g = t => f(t) + 1; g(do { d = 10; c })', 31],
    ['gives a user function to a function', 'let f = t => a(h, t) + c; f(1)', 5],
    ['called by a literal', 'let f = t => t + c; a(t => f(t) * 2, 1)', 8],
    ['calls a user function', 'let f = t => h(t) + c; f(1)', 5],
    ['written as a statement', 'let d = 1; function f(t) { t + d }; d = c; a(f, 1) + f(2)', 9],
    ['called where another local has the name of a capture', 'let d = c; let f = t => t + d; sum([do { let d = k; f(d) } for k in 1..2])', 9],
    ['never called', 'let f = t => t + c; c', 3],
  ])('%s', (_, body, expected) => {
    const ce = program(body);
    const run = compileTop(ce).run as (x: number) => unknown;
    expect(run(3)).toBe(expected);
    expect(ce.expr(['top', 3]).evaluate().re).toBe(expected);
  });

  test.each([
    ['calls itself', 'let f = n => if n < 1 { 0 } else { n + f(n - 1) }; f(c)', /holds this function/],
    ['assigns a capture', 'let s = 0; let f = t => do { s = s + t; s }; f(1) + s', /not a local/],
    ['is written again', 'let f = t => t + c; f = t => t * c; f(2)', /a function value/],
    ['reads a list written in place', 'let xs = [c, 2]; let f = i => xs[i]; xs[1] = 10; f(1)', /written in place/],
    ['is read as a value', 'let f = t => t + c; let g = f; g(1)', /read other than/],
    ['has a result annotation', 'function f(t: real) -> real { t + c }; f(1)', /unannotated/],
  ])('declines one that %s', (_, body, message) => {
    expect(() => compileTop(program(body))).toThrow(message);
  });

  test('declines an argument outside the annotation', () => {
    expect(() =>
      compileTop(program('let f = (t: integer) => t + 1; f(c) * 2'))
    ).toThrow(/not `integer`/);
  });
});
