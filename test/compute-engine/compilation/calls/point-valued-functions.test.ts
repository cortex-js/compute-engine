import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';

function engine(): ComputeEngine {
  return new ComputeEngine();
}

describe('compiled code', () => {
  const ce = engine();
  ce.parse('f(t) := (t, t^2)').evaluate();
  ce.declare('L', 'list<real>');
  ce.declare('a', 'real');

  test('a scalar argument gives the interpreter value', () => {
    const r = compile(ce.parse('f(a)'), { fallback: false });
    expect(r?.success).toBe(true);
    expect(r!.run!({ a: 3 } as any)).toEqual([3, 9]);
  });

  test('a list argument gives the interpreter value', () => {
    // The interpreter gives `[(1, 1), (2, 4)]` for `L = [1, 2]`: the
    // parameter binds the list whole, and the body is the list of points.
    const r = compile(ce.parse('f(L)'), { fallback: false });
    expect(r?.success).toBe(true);
    expect(r!.run!({ L: [1, 2] } as any)).toEqual([
      [1, 1],
      [2, 4],
    ]);
  });

  test('a list argument settles the union parameter and the point-list result', () => {
    const ce2 = engine();
    ce2.parse('h := (t\\colon real | list<real>) \\mapsto (t, t^2)').evaluate();
    const expr = ce2.parse('h([1, 2])');
    expect(expr.evaluate().json).toEqual([
      'List',
      ['Tuple', 1, 1],
      ['Tuple', 2, 4],
    ]);
    expect(compile(expr, { fallback: false }).run!({})).toEqual([
      [1, 1],
      [2, 4],
    ]);
  });

  test('a point list with a component that may be a list declines', () => {
    const ce2 = engine();
    ce2.declare('z', 'real | list<real>');
    // The interpreter gives the `incompatible-type` error.
    expect(() =>
      compile(ce2.box(['PointList', 'z', ['Tuple', 5, 6]]), {
        fallback: false,
      })
    ).toThrow(/Could not compile/);
    // The interpreter gives `([(1, 2), (3, 4)], 7)`.
    const points = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]] as const;
    expect(() =>
      compile(ce2.box(['PointList', points, 7]), { fallback: false })
    ).toThrow(/Could not compile/);
  });
});
