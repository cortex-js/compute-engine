/**
 * CE-5506. A constant pole `1/0` as an arm of a conditional is the value of
 * the run-time pole `1/x` at 0, and in the mode `complex` a user function
 * with no stated result type can return a point with a complex coordinate.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

const compiled = (ce: ComputeEngine, expr: any, mode: string): any =>
  compile(ce.box(expr), { mode, fallback: false } as any);

describe.each(['strict', 'complex'])('a constant pole in %s', (mode) => {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  const POLE = ['Divide', 1, 0];
  const ZERO = ['Equal', 'x', 0];

  test.each([
    ['Which', (p: any) => ['Which', ZERO, p, 'True', 'x']],
    ['If', (p: any) => ['If', ZERO, p, 'x']],
    ['the else arm', (p: any) => ['If', ['NotEqual', 'x', 0], 'x', p]],
    [
      'a nested If',
      (p: any) => ['If', ZERO, ['If', ['Less', 'x', 1], p, 3], 'x'],
    ],
  ])('%s has the value of the arm 1/x', (_, program) => {
    const constant = compiled(ce, program(POLE), mode);
    const computed = compiled(ce, program(['Divide', 1, 'x']), mode);
    for (const x of [0, 2])
      expect(constant.run({ x })).toEqual(computed.run({ x }));
    expect(constant.run({ x: 0 })).toBe(Infinity);
  });

  test('an operand 1/0 declines', () => {
    expect(() => compiled(ce, ['Add', 'x', POLE], mode)).toThrow(
      'infinite part'
    );
  });
});

describe('a point with a complex coordinate', () => {
  const ce = new ComputeEngine();
  ce.declare('q', 'tuple<real, real, real>');
  ce.declare('A', 'function');
  ce.assign(
    'A',
    ce.box([
      'Function',
      [
        'Tuple',
        1,
        ['Arccos', ['Subtract', ['Multiply', 2, ['PointZ', 'p']], 1]],
      ],
      ['Typed', 'p', "'broadcastable<tuple<number, number, number>>'"],
    ] as any)
  );

  // `arccos(2z - 1)` is real at z = 0.5 and complex at z = 2.
  test.each([0.5, 2])('is the interpreter value at z = %p', (z) => {
    const r = compiled(ce, ['PointY', ['A', 'q']], 'complex');
    const value = r.run({ q: [0, 0, z] });
    const { re, im } = typeof value === 'number' ? { re: value, im: 0 } : value;
    const expected = ce.box(['Arccos', 2 * z - 1]).N();
    expect(re).toBeCloseTo(expected.re, 12);
    expect(im).toBeCloseTo(expected.im, 12);
    expect(
      compiled(ce, ['PointX', ['A', 'q']], 'complex').run({ q: [0, 0, z] })
    ).toBe(1);
  });
});
