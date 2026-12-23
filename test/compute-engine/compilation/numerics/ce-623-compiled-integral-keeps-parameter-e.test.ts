/**
 * A compiled closed-form integral reads a parameter named `e`, `i` or `Pi`
 * as that parameter, not as the constant of the same name (ROADMAP CE-623).
 *
 * To compile an `Integrate`, the compiler first searches for a closed form
 * with `evaluate()` (`BaseCompiler.closedFormIntegral`). It boxes the
 * operands again from their MathJSON in a scope of its own, and the boxing
 * resolves each symbol by name. A parameter of the function body being
 * compiled is not visible in that scope, so a parameter `e` became Euler's
 * number: with `q(y, e) := ∫₀¹ e·x dx`, the compiled `q(y, 2)` gave e/2
 * (1.35914) where the interpreter gives 1.
 *
 * The same round trip in the compilation of a call that maps a function over
 * a list of points made a local named `e`, `i` or `Pi` read as the constant,
 * and the compilation declined.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import type { MathJsonExpression } from '../../../../src/math-json/types';

function compiledValue(
  ce: ComputeEngine,
  expr: ReturnType<ComputeEngine['parse']>,
  vars: Record<string, unknown> = {}
) {
  const r = compile(expr);
  expect(r.success).toBe(true);
  return r.run!(vars as never);
}

describe('CE-623: a compiled closed-form integral keeps a parameter named like a constant', () => {
  test('a parameter named e', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.parse(String.raw`q(y, e) := \int_0^1 e x\,dx`).evaluate();
    const call = ce.parse('q(y, 2)');
    expect(call.N().re).toBeCloseTo(1, 12);
    expect(compiledValue(ce, call, { y: 1 })).toBeCloseTo(1, 12);
  });

  test('a parameter named i', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.parse(String.raw`r(y, i) := \int_0^1 i x\,dx`).evaluate();
    const call = ce.parse('r(y, 2)');
    expect(call.N().re).toBeCloseTo(1, 12);
    expect(compiledValue(ce, call, { y: 1 })).toBeCloseTo(1, 12);
  });

  test('a parameter named pi', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.parse(String.raw`p(y, \pi) := \int_0^1 \pi x\,dx`).evaluate();
    const call = ce.parse('p(y, 2)');
    expect(call.N().re).toBeCloseTo(1, 12);
    expect(compiledValue(ce, call, { y: 1 })).toBeCloseTo(1, 12);
  });

  test('a parameter that hides a global with a value', () => {
    const ce = new ComputeEngine();
    ce.parse('a := 5').evaluate();
    ce.parse(String.raw`g(a) := \int_0^1 a x\,dx`).evaluate();
    const call = ce.parse('g(2)');
    expect(call.N().re).toBeCloseTo(1, 12);
    expect(compiledValue(ce, call)).toBeCloseTo(1, 12);
  });

  test('a parameter e in the integrand and in the limits', () => {
    // ∫_{-D}^{D} e/(x² + y² + e²) dx = (2e/a)·atan(D/a), a = √(y² + e²).
    const ce = new ComputeEngine();
    ce.parse(
      String.raw`c(y, D, e) := \int_{-D}^{D} \frac{e}{x^2+y^2+e^2}\,dx`
    ).evaluate();
    const [y, D, e] = [1, 2, 0.001];
    const a = Math.sqrt(y * y + e * e);
    const expected = ((2 * e) / a) * Math.atan(D / a);
    const call = ce.parse(`c(${y}, ${D}, ${e})`);
    expect(call.N().re).toBeCloseTo(expected, 12);
    expect(compiledValue(ce, call)).toBeCloseTo(expected, 12);
  });

  test("control: a free e is Euler's number on both routes", () => {
    const ce = new ComputeEngine();
    const expr = ce.parse(String.raw`\int_0^1 e x\,dx`);
    expect(expr.N().re).toBeCloseTo(Math.E / 2, 12);
    expect(compiledValue(ce, expr)).toBeCloseTo(Math.E / 2, 12);
  });
});

/**
 * An integrand that is a name alone has no definition of its own when the
 * name had a definition before the function was boxed. The parameter still
 * hides the outer value, in the closed form of the integral too.
 */
describe('CE-4046: a parameter that is the whole integrand hides an outer value', () => {
  const inner: MathJsonExpression = ['Integrate', 'F', ['Limits', 't', 0, 1]];
  const over = (
    body: MathJsonExpression,
    param: MathJsonExpression = 'F'
  ): MathJsonExpression => ['NIntegrate', ['Function', body, param], 0, 1];

  const cases: [string, MathJsonExpression, number][] = [
    // The program of the issue, as written.
    [
      'NIntegrate',
      [
        'NIntegrate',
        ['Function', ['Integrate', 'F', ['Limits', 't', 0, 1]], 'F'],
        0,
        1,
      ],
      0.5,
    ],
    ['NLimit', ['NLimit', ['Function', inner, 'F'], 2], 2],
    ['ND', ['ND', ['Function', inner, 'F'], 2], 1],
    ['a typed parameter', over(inner, ['Typed', 'F', { str: 'real' }]), 0.5],
    ['F before the integral', over(['Add', 'F', inner]), 1],
    ['F after the integral', over(['Add', inner, 'F']), 1],
    [
      'two integrals',
      over(['Add', inner, ['Integrate', 'F', ['Limits', 'u', 0, 2]]]),
      1.5,
    ],
    [
      'two nested integrals',
      over(['Integrate', inner, ['Limits', 'u', 0, 1]]),
      0.5,
    ],
    [
      'the name of the inner variable',
      over(['Integrate', 'F', ['Limits', 'F', 0, 1]]),
      0.5,
    ],
  ];

  test.each(cases)('%s, assigned before boxing', (_name, json, expected) => {
    const ce = new ComputeEngine();
    ce.assign('F', 3);
    expect(ce.box(json).evaluate().re).toBeCloseTo(expected, 7);
  });

  test.each(cases)('%s, assigned after boxing', (_name, json, expected) => {
    const ce = new ComputeEngine();
    const expr = ce.box(json);
    ce.assign('F', 3);
    expect(expr.evaluate().re).toBeCloseTo(expected, 7);
  });

  test('compiled code', () => {
    const ce = new ComputeEngine();
    ce.assign('F', 3);
    expect(compiledValue(ce, ce.box(over(inner)))).toBeCloseTo(0.5, 12);
  });

  test('control: a name that is not a parameter keeps the outer value', () => {
    const ce = new ComputeEngine();
    ce.assign('F', 3);
    expect(ce.box(over(inner, 'x')).evaluate().re).toBeCloseTo(3, 12);
  });
});

test('a nested integral threads over a fixed-length numeric input', () => {
  const ce = new ComputeEngine();
  ce.declare('A', 'list<real^3>');
  ce.declare('b', 'real');
  ce.declare('g', '(real, broadcastable<real>) -> real');
  ce.parse(String.raw`g(y,q) := \int_0^y q x\,dx`).evaluate();
  const e = ce.parse(String.raw`\int_0^b y g(y,A)\,dy`);
  expect(compiledValue(ce, e, { A: [1, 2, 3], b: 2 })).toEqual([2, 4, 6]);
  expect(compiledValue(ce, e, { A: [3, 2, 1], b: 2 })).toEqual([6, 4, 2]);
});
