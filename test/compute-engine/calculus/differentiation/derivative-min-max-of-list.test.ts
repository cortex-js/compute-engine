/**
 * The derivative of `Min` or `Max` of numbers is the derivative of the number
 * that is the smallest or the largest. The formula is evaluated first, so a list
 * that is written, computed from points or mapped is the same as its elements.
 *
 * Corpus: the Desmos document `neyret/lwuwgb9ic5` (Tycho) differentiates the
 * smallest and the second smallest of the squared distances to N points, in
 * JavaScript and in a shader.
 */

import { ComputeEngine, compile } from '../../../../src/compute-engine';

const x2 = ['Power', 'x', 2];
const shifted = ['Power', ['Add', 'x', -1], 2];
const wave = ['Sin', ['Multiply', 3, 'x']];
const list = ['List', x2, shifted, wave];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  return ce;
}

/** A central difference of `f` at `x`, from the interpreter. */
function slope(ce: ComputeEngine, f: unknown, x: number): number {
  const h = 1e-6;
  const at = (v: number) =>
    ce
      .expr(f as never)
      .subs({ x: v })
      .N().re;
  return (at(x + h) - at(x - h)) / (2 * h);
}

// Away from the points where two elements of `list` cross.
const samples = [-1.7, -0.9, -0.3, 0.2, 0.8, 1.3, 1.9];

describe('The derivative of Min or Max of a list', () => {
  const mapped = [
    'Apply',
    ['Function', ['Multiply', 2, 'k'], 'k'],
    ['List', x2, shifted],
  ];

  test.each([
    ['Min of a list', ['Min', list]],
    ['Max of a list', ['Max', list]],
    ['Min of numbers', ['Min', x2, shifted, wave]],
    ['Min of a number and a list', ['Min', x2, ['List', shifted, wave]]],
    ['Min of a list written with a function', ['Min', mapped]],
  ])('%s is the derivative of the selected element', (_, body) => {
    const ce = engine();
    const result = ce.expr(['D', body, 'x'] as never).evaluate();
    expect(result.type.matches('number')).toBe(true);
    for (const x of samples)
      expect(result.subs({ x }).N().re).toBeCloseTo(slope(ce, body, x), 6);
  });

  test('a second derivative selects in the second derivative of the list', () => {
    const ce = engine();
    const result = ce
      .expr(['D', ['D', ['Min', ['List', x2, shifted]], 'x'], 'x'] as never)
      .evaluate();
    for (const x of samples) expect(result.subs({ x }).N().re).toBe(2);
  });

  test('the position of the smallest element has the derivative 0', () => {
    const ce = engine();
    expect(ce.expr(['D', ['ArgMin', list], 'x'] as never).evaluate().json).toBe(
      0
    );
    expect(ce.expr(['D', ['ArgMax', list], 'x'] as never).evaluate().json).toBe(
      0
    );
  });

  test('a list that does not depend on the variable gives 0', () => {
    const ce = engine();
    expect(
      ce.expr(['D', ['Min', ['List', 'y', 2]], 'x'] as never).evaluate().json
    ).toBe(0);
  });

  test('a list computed from a list of points', () => {
    const ce = engine();
    const points = [
      'List',
      ['Tuple', 0.1, 0.4],
      ['Tuple', 0.3, 0.5],
      ['Tuple', 0.7, 0.2],
    ];
    const distances = [
      'Add',
      ['Power', ['Add', 'x', ['Negate', ['PointX', points]]], 2],
      ['Power', ['Add', 'y', ['Negate', ['PointY', points]]], 2],
    ];
    const result = ce.expr(['D', ['Min', distances], 'x'] as never).evaluate();
    // At (0.6, 0.3) the nearest point is (0.7, 0.2): 2·(0.6 - 0.7).
    expect(result.subs({ x: 0.6, y: 0.3 }).N().re).toBeCloseTo(-0.2, 10);
    // At (0.1, 0.5) the nearest point is (0.1, 0.4): 2·(0.1 - 0.1).
    expect(result.subs({ x: 0.1, y: 0.5 }).N().re).toBeCloseTo(0, 10);
  });

  test('the derivative of the smallest of 100 elements', () => {
    const ce = engine();
    const elements = Array.from({ length: 100 }, (_, k) => [
      'Power',
      ['Add', 'x', -k],
      2,
    ]);
    const body = ['Min', ['List', ...elements]];
    const result = ce.expr(['D', body, 'x'] as never).evaluate();
    // The nearest integer to 3.25 is 3: 2·(3.25 - 3).
    expect(result.subs({ x: 3.25 }).N().re).toBeCloseTo(0.5, 5);
  });

  test('1,200 elements, compiled to JavaScript', () => {
    const ce = engine();
    const elements = Array.from({ length: 1200 }, (_, k) => [
      'Power',
      ['Add', 'x', -k],
      2,
    ]);
    const compiled = compile(
      ce.expr(['D', ['Min', ['List', ...elements]], 'x'] as never),
      { to: 'javascript', inputs: { x: 'real' } } as never
    );
    expect(compiled.success).toBe(true);
    expect(compiled.run!({ x: 3.25 } as never)).toBeCloseTo(0.5, 5);
  });

  test('a user definition of the selector does not enter the form', () => {
    // The library code calls the library `ArgMin` (CE-3663), not the user
    // function `xs ↦ 1`. The derivative of `Min([x, -x])` is -1 for x > 0 and
    // 1 for x < 0.
    const ce = engine();
    ce.assign('ArgMin', ce.expr(['Function', 1, 'xs']));
    const result = ce
      .expr(['D', ['Min', ['List', 'x', ['Negate', 'x']]], 'x'] as never)
      .evaluate();
    expect(result.subs({ x: 2 }).N().re).toBe(-1);
    expect(result.subs({ x: -2 }).N().re).toBe(1);
  });

  test('compiled to JavaScript, the derivative is exact', () => {
    const ce = engine();
    const result = compile(ce.expr(['D', ['Min', list], 'x'] as never), {
      to: 'javascript',
      inputs: { x: 'real' },
    } as never);
    expect(result.success).toBe(true);
    // The numeric derivative of the runtime is not used.
    expect(String(result.code)).not.toContain('_SYS.nd');
    for (const x of samples)
      expect(result.run!({ x } as never)).toBeCloseTo(
        slope(ce, ['Min', list], x),
        6
      );
  });

  test('compiled to GLSL, the derivative has a closed form', () => {
    const ce = engine();
    const result = compile(ce.expr(['D', ['Max', list], 'x'] as never), {
      to: 'glsl',
      inputs: { x: 'real' },
    } as never);
    expect(result.success).toBe(true);
  });
});
