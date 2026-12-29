import { ComputeEngine } from '../../../src/compute-engine';

// An indefinite limit that names no variable
// (`Limits(Nothing, Nothing, Nothing)`) integrates in a parameter of the
// function literal of the integrand: the limits that name no variable take,
// in order, the parameters that no named limit uses. The value of the
// integral is a function of that variable, so `subs()` replaces it at a
// point, as for `Integrate(y·z, y)`: it does not replace it in the body of
// the literal only, which gave the integral of another integrand.

const ce = new ComputeEngine();

const NONE: any = ['Limits', 'Nothing', 'Nothing', 'Nothing'];

/** The value of `e`, evaluated, at the point `at`, as a machine number. The
 * value is evaluated before the point is put in it: a second `subs()` of a
 * point form is CE-2475. */
const valueAt = (e: any, at: Record<string, number>) =>
  e.evaluate().subs(at).evaluate().N().re;

describe('SUBS OF THE VARIABLE OF AN INDEFINITE LIMIT THAT NAMES NO VARIABLE', () => {
  test('canonical: the antiderivative at the point', () => {
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'y', 'z'], 'y'],
      NONE,
    ]);
    expect(e.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 'y', 'z']], 'y'],
      ['Limits', 'y', 'Nothing', 'Nothing'],
    ]);
    expect(e.freeVariables).toEqual(['y', 'z']);
    const s = e.subs({ y: 'b' });
    expect(s.operator).toBe('EvaluateAt');
    // `z·b²/2`, not `b·y·z`.
    expect(s.evaluate().toString()).toBe(
      ce
        .box(['Integrate', ['Multiply', 'y', 'z'], 'y'])
        .subs({ y: 'b' })
        .evaluate()
        .toString()
    );
    expect(valueAt(s, { z: 3, b: 2 })).toBeCloseTo(6, 9);
  });

  test('the value of the integral is unchanged', () => {
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'y', 'z'], 'y'],
      NONE,
    ]);
    expect(valueAt(e, { y: 2, z: 3 })).toBeCloseTo(6, 9);
  });

  test('a limit that names a variable keeps the other parameter for the unnamed limit', () => {
    // `∫∫ x·y dx dy` = `x²·y²/4`; with `y` replaced by `b`: `x²·b²/4`.
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
      ['Limits', 'x', 'Nothing', 'Nothing'],
      NONE,
    ]);
    expect(valueAt(e.subs({ y: 'b' }), { x: 2, b: 3 })).toBeCloseTo(9, 9);
  });

  test('a definite limit that names a variable', () => {
    // `∫ (∫_0^1 x·y dx) dy` = `y²/4`; at `b = 2`: 1.
    for (const limits of [
      [['Limits', 'x', 0, 1], NONE],
      [NONE, ['Limits', 'x', 0, 1]],
    ]) {
      const e = ce.box([
        'Integrate',
        ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
        ...limits,
      ]);
      expect(e.freeVariables).toEqual(['y']);
      expect(valueAt(e.subs({ y: 'b' }), { b: 2 })).toBeCloseTo(1, 9);
    }
  });

  test('a definite limit that names no variable takes the first parameter', () => {
    // The definite limit takes `y`, the indefinite one `x`: `x²/4`.
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'y', 'x'],
      ['Limits', 'Nothing', 0, 1],
      NONE,
    ]);
    expect(e.freeVariables).toEqual(['x']);
    expect(valueAt(e.subs({ x: 'b' }), { b: 2 })).toBeCloseTo(1, 9);
    // `y` is bound: the substitution changes nothing.
    expect(e.subs({ y: 'b' }).isSame(e)).toBe(true);
  });

  test.each(['structural', 'raw'] as const)(
    '%s: a literal integrand has the same free variables and the same value',
    (form) => {
      const e = ce.box(
        ['Integrate', ['Function', ['Multiply', 'y', 'z'], 'y'], NONE],
        { form }
      );
      expect(e.freeVariables).toEqual(['y', 'z']);
      expect(valueAt(e.subs({ y: 'b' }), { z: 3, b: 2 })).toBeCloseTo(6, 9);
    }
  );

  test('raw: a flat definite limit keeps its variable bound', () => {
    // `x, 0, 1` names `x`: the unnamed indefinite limit does not take `x`,
    // and a replacement that holds `x` is not captured.
    const e = ce.box(
      [
        'Integrate',
        ['Function', ['Multiply', 'x', 'y', 'z'], 'x', 'y'],
        'x',
        0,
        1,
        NONE,
      ],
      { form: 'raw' }
    );
    expect(e.freeVariables).not.toContain('x');
    const s = e.subs({ z: 'x' }).json as any[];
    expect(s[1]).not.toEqual([
      'Function',
      ['Multiply', 'x', 'y', 'x'],
      'x',
      'y',
    ]);
  });

  test('a destructuring parameter gives no variable', () => {
    const e = ce.box([
      'Integrate',
      ['Function', ['Add', 'a', 'y'], ['Tuple', 'a', 'c'], 'y'],
      NONE,
    ]);
    expect(e.subs({ y: 'b' }).operator).toBe('Integrate');
  });

  test('a user definition of Integrate binds nothing', () => {
    const engine = new ComputeEngine();
    engine
      .expr(['Assign', 'Integrate', ['Function', 'f', 'f', 'l']])
      .evaluate();
    const e = engine.expr(
      ['Integrate', ['Function', ['Multiply', 'x', 'y'], 'x'], NONE],
      { form: 'raw' }
    );
    // The `x` of the replacement is not captured by the parameter `x`.
    const s = e.subs({ y: 'x' }).json as any[];
    expect(s[1]).not.toEqual(['Function', ['Multiply', 'x', 'x'], 'x']);
  });
});
