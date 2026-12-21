import { ComputeEngine } from '../../src/compute-engine.js';
import type { Expression } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// CE-3571: `solve` of a system removes a solution that the declared range of
// an unknown excludes, or that an assumption excludes, as it does for an
// equation in one unknown (CE-3489).
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

type Solution =
  | null
  | ReadonlyArray<Expression>
  | Record<string, Expression>
  | Array<Record<string, Expression>>;

function show(solution: Solution): unknown {
  if (solution === null) return null;
  const record = (r: Record<string, Expression>) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toString()]));
  if (!Array.isArray(solution))
    return record(solution as Record<string, Expression>);
  return (solution as Array<Record<string, Expression>>).map(record);
}

describe('CE-3571 SOLVE A SYSTEM WITH A RANGE OR AN ASSUMPTION', () => {
  test('the witness', () => {
    expect(
      run('let u: real<..<0>\nsolve([u + v == 1, u - v == 3], [u, v])')
    ).toBe('[]');
    expect(run('assume(u < 0)\nsolve([u + v == 1, u - v == 3], [u, v])')).toBe(
      '[]'
    );
  });

  test('a solution in the range is kept', () => {
    expect(
      run('let u: real<0..>\nsolve([u + v == 1, u - v == 3], [u, v])')
    ).toBe('[(2, -1)]');
  });

  test('a parametric solution', () => {
    // Each solution has `u = 2`.
    expect(
      run(
        'let u: real<..<0>\nsolve([u + v + w == 1, u - v - w == 3], [u, v, w])'
      )
    ).toBe('[]');
    expect(
      run(
        'let u: real<0..>\nsolve([u + v + w == 1, u - v - w == 3], [u, v, w])'
      )
    ).toBe('[(2, -w - 1, w)]');
  });

  test('a test that is not decided gives no answer', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real<..<0>');
    // The sign of `x = (a + 3)/2` depends on `a`.
    expect(
      ce.parse('\\begin{cases}x+y=a\\\\x-y=3\\end{cases}').solve(['x', 'y'])
    ).toBeNull();
  });

  test('a polynomial system', () => {
    // The strategies other than the Gröbner basis can give a list that is
    // not complete: when the tests remove each solution, there is no answer.
    expect(
      run('let u: real<..<0>\nsolve([u * v == 6, u + v == 5], [u, v])')
    ).toBe('Solve([u * v == 6,u + v == 5], u, v)');
    expect(
      run('let u: real<..<3>\nsolve([u * v == 6, u + v == 5], [u, v])')
    ).toBe('[(2, 3)]');
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 1'));
    expect(
      show(
        ce
          .parse('\\begin{cases}x^2+y^2=5\\\\x+y=3\\end{cases}')
          .solve(['x', 'y'])
      )
    ).toEqual([{ x: '2', y: '1' }]);
  });

  test('a periodic system: the list holds one root of each family', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 4'));
    // `x = y = 2π` is a solution: `[]` would be wrong.
    expect(
      ce
        .parse('\\begin{cases}x-y=0\\\\\\sin(y)=0\\end{cases}')
        .solve(['x', 'y'])
    ).toBeNull();
    // `x > 2` removes `(0, 0)` and keeps `(π, π)`, but the family of `0`
    // holds `x = y = 2π`: no answer.
    const ce2 = new ComputeEngine();
    ce2.assume(ce2.parse('x > 2'));
    expect(
      ce2
        .parse('\\begin{cases}x-y=0\\\\\\sin(y)=0\\end{cases}')
        .solve(['x', 'y'])
    ).toBeNull();
  });

  test('a periodic system with an inequality', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 2'));
    // The family of `(0, 0)` holds `x = y = 2π`: no answer.
    expect(
      ce
        .parse('\\begin{cases}x-y=0\\\\\\sin(y)=0\\\\y>-1\\end{cases}')
        .solve(['x', 'y'])
    ).toBeNull();
  });

  test('explain of a system with no answer', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real<..<0>');
    expect(() =>
      ce
        .parse('\\begin{cases}xy=6\\\\x+y=5\\end{cases}')
        .explain('solve', { variables: ['x', 'y'] })
    ).toThrow('could not solve this system of equations');
  });

  test('explain shows the solution that a bound removes', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real<..<0>');
    const ex = ce
      .parse('\\begin{cases}x+y=1\\\\x-y=3\\end{cases}')
      .explain('solve', { variables: ['x', 'y'], verbosity: 'all' });
    expect(ex.result.toString()).toBe('[]');
    expect(
      ex.steps
        .filter((s) => s.id === 'solve.system.reject')
        .map((s) => s.value.toString())
    ).toEqual(['[x == 2,y == -1]']);
  });

  test('a system of equations and inequalities', () => {
    expect(
      run('let u: real<..<0>\nsolve([u + v == 1, u - v == 3, u > -5], [u, v])')
    ).toBe('[]');
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 1'));
    expect(
      show(
        ce
          .parse('\\begin{cases}x^2+y^2=5\\\\x+y=3\\\\y>0\\end{cases}')
          .solve(['x', 'y'])
      )
    ).toEqual([{ x: '2', y: '1' }]);
  });

  test('a system of inequalities', () => {
    const ineq = '\\begin{cases}x+y\\leq 4\\\\x\\geq 0\\\\y\\geq 0\\end{cases}';
    const vertices = [
      { x: '0', y: '0' },
      { x: '4', y: '0' },
      { x: '0', y: '4' },
    ];
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('x', 'real<..5>');
    // The region is inside the range: its vertices are the answer.
    expect(show(ce.parse(ineq).solve(['x', 'y']))).toEqual(vertices);
    ce.popScope();

    ce.pushScope();
    ce.declare('x', 'real<..2>');
    // The range cuts the region: its vertices are not the answer.
    expect(ce.parse(ineq).solve(['x', 'y'])).toBeNull();
    ce.popScope();

    ce.pushScope();
    ce.assume(ce.parse('x \\ne 1'));
    // The assumption removes a line of the region.
    expect(ce.parse(ineq).solve(['x', 'y'])).toBeNull();
    ce.popScope();

    ce.pushScope();
    ce.assume(ce.parse('x \\in \\R'));
    // Each point of the region is real.
    expect(show(ce.parse(ineq).solve(['x', 'y']))).toEqual(vertices);
    ce.popScope();
  });

  test('a system of congruences: a family', () => {
    const system = ce3571Box([
      'List',
      ['Congruent', 'x', 2, 3],
      ['Congruent', 'x', 3, 5],
    ]);
    expect(show(system(() => {}))).toEqual({ x: '8 + 15ArbitraryInteger(1)' });
    // The family `8 + 15k` has members that are not positive: no answer.
    expect(system((ce) => ce.declare('x', 'integer<0..>'))).toBeNull();
    expect(system((ce) => ce.assume(ce.parse('x > 0')))).toBeNull();
  });
});

function ce3571Box(
  json: unknown
): (setup: (ce: ComputeEngine) => void) => Solution {
  return (setup) => {
    const ce = new ComputeEngine();
    setup(ce);
    return ce.box(json as any).solve(['x']) as Solution;
  };
}
