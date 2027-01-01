/**
 * CE-5506. A constant pole `1/0` as an arm of a conditional is the value of
 * the run-time pole `1/x` at 0, and in the mode `complex` a user function
 * with no stated result type can return a point with a complex coordinate.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil';
import type { MathJsonExpression } from '../../../../src/math-json/types';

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

describe('an inferred point result in complex mode (CE-5540)', () => {
  const ce = new ComputeEngine();
  const point = 'tuple<real, real, real>';
  ce.declare('q', point);
  ce.declare('qs', `list<${point}>`);
  ce.assign(
    'A',
    ce.expr([
      'Function',
      ['Tuple', 1, ['Arccos', ['PointZ', 'p']]],
      ['Typed', 'p', "'broadcastable<tuple<number, number, number>>'"],
    ])
  );

  test('keeps the real and complex coordinates of a single point', () => {
    const q = [0, 0, 3];
    expect(compiled(ce, ['PointX', ['A', 'q']], 'complex').run({ q })).toBe(1);
    const { re, im } = compiled(ce, ['PointY', ['A', 'q']], 'complex').run({ q });
    expect(re).toBeCloseTo(0, 12);
    expect(im).toBeCloseTo(Math.acosh(3), 12);
  });

  test('a coordinate proved real can be passed to a real parameter', () => {
    ce.assign(
      'double',
      ce.expr(['Function', ['Multiply', 2, 't'], ['Typed', 't', "'real'"]])
    );
    ce.assign(
      'mixedPoint',
      ce.expr([
        'Function',
        ['Tuple', ['PointZ', 'p'], ['Arccos', ['PointZ', 'p']]],
        ['Typed', 'p', "'tuple<number, number, number>'"],
      ])
    );
    const q = [0, 0, 3.5];
    const point = ['mixedPoint', 'q'];
    const coordinates = [['PointX', point], ['At', point, 1], ['At', point, -2]];
    for (const coordinate of coordinates)
      expect(compiled(ce, ['double', coordinate], 'complex').run({ q })).toBe(7);
    expect(() => compiled(ce, ['double', ['PointY', point]], 'complex')).toThrow(
      'an argument of `double` that is not `real`'
    );
  });

  test('keeps the same coordinates when the call broadcasts over points', () => {
    const qs = [
      [0, 0, 0],
      [0, 0, 3],
    ];
    expect(compiled(ce, ['PointX', ['A', 'qs']], 'complex').run({ qs })).toEqual([
      1, 1,
    ]);
    const [real, complex] = compiled(ce, ['PointY', ['A', 'qs']], 'complex').run({
      qs,
    });
    expect(real).toBeCloseTo(Math.PI / 2, 12);
    expect(complex.re).toBeCloseTo(0, 12);
    expect(complex.im).toBeCloseTo(Math.acosh(3), 12);
  });

  test('keeps the coordinates of a list returned by the body', () => {
    ce.assign(
      'points',
      ce.expr([
        'Function',
        [
          'List',
          ['Tuple', 1, ['Arccos', ['PointZ', 'p']]],
          ['Tuple', 1, ['Arccos', ['PointZ', 'p']]],
        ],
        ['Typed', 'p', "'tuple<number, number, number>'"],
      ])
    );
    const result = compiled(ce, ['PointY', ['points', 'q']], 'complex');
    const coordinates = result.run({ q: [0, 0, 3] });
    expect(coordinates).toHaveLength(2);
    for (const { re, im } of coordinates) {
      expect(re).toBeCloseTo(0, 12);
      expect(im).toBeCloseTo(Math.acosh(3), 12);
    }
  });

  test('strict mode still returns NaN for the out-of-domain coordinate', () => {
    const q = [0, 0, 3];
    expect(compiled(ce, ['PointX', ['A', 'q']], 'strict').run({ q })).toBe(1);
    expect(compiled(ce, ['PointY', ['A', 'q']], 'strict').run({ q })).toBeNaN();
  });

  test('a declared real coordinate still rejects a complex body', () => {
    ce.declare('realPoint', { signature: '(real) -> tuple<integer, real>' });
    ce.assign(
      'realPoint',
      ce.expr(['Function', ['Tuple', 1, ['Arccos', 't']], 't'])
    );
    ce.declare('u', 'real');
    expect(() => compiled(ce, ['realPoint', 'u'], 'complex')).toThrow(
      'a body of `realPoint` that is not `tuple<integer, real>`'
    );
  });
});

describe('a declared point result in complex mode', () => {
  const inputType = 'tuple<number, number, number>';
  const angle: MathJsonExpression = ['Arccos', ['PointZ', 'p']];
  const q = [0, 0, 3];

  const declaredPoint = (result: string, coordinates: MathJsonExpression[]) => {
    const ce = new ComputeEngine();
    ce.declare('q', 'tuple<real, real, real>');
    ce.declare('A', { signature: `(${inputType}) -> ${result}` });
    ce.assign(
      'A',
      ce.expr([
        'Function',
        ['Tuple', ...coordinates],
        ['Typed', 'p', `'${inputType}'`],
      ])
    );
    return ce;
  };

  test.each(['tuple<integer, number>', 'tuple<number, number>'])(
    '%s accepts a point with a complex coordinate in a number slot',
    (result) => {
      const ce = declaredPoint(result, [1, angle]);
      const [x, y] = compiled(ce, ['A', 'q'], 'complex').run({ q });
      expect(x).toBe(1);
      expect(y.re).toBeCloseTo(0, 12);
      expect(y.im).toBeCloseTo(Math.acosh(3), 12);
    }
  );

  test.each([
    { label: 'a complex coordinate', coordinate: angle },
    { label: 'a real fraction', coordinate: 0.5 },
  ])('an integer slot rejects $label', ({ coordinate }) => {
    const ce = declaredPoint('tuple<integer, number>', [coordinate, angle]);
    expect(() => compiled(ce, ['A', 'q'], 'complex')).toThrow(
      'a body of `A` that is not `tuple<integer, number>`'
    );
  });

  test('an Epsil result annotation keeps its integer coordinate', () => {
    const ce = new ComputeEngine();
    ce.declare('q', 'tuple<real, real, real>');
    const setup = executeEpsil(
      ce,
      `function A(p: ${inputType}) -> tuple<integer, number> { (1, arccos(p[3])) }
       function next(n: integer) { n + 1 }`
    );
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const code = compiled(ce, ['next', ['PointX', ['A', 'q']]], 'complex');
    expect(code.run({ q })).toBe(2);
  });
});
