import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// CE-3489: `solve` removes a root that the declared range of the unknown
// excludes, as it removes a root that the base type excludes.
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3489 SOLVE FOR AN UNKNOWN OF A TYPE WITH A RANGE', () => {
  test('the witness', () => {
    expect(run('let u: real<0..>\nsolve(u^2 == 4, u)')).toBe('[2]');
    expect(run('let u: integer<0..>\nsolve(u^2 == 4, u)')).toBe('[2]');
  });

  test('open bounds and upper bounds', () => {
    expect(run('let u: real<0<..>\nsolve(u^2 == 0, u)')).toBe('[]');
    expect(run('let u: real<..<2>\nsolve(u^2 == 4, u)')).toBe('[-2]');
    expect(run('let u: real<-1..1>\nsolve(u^2 == 2, u)')).toBe('[]');
    expect(run('let u: real<1..5>\nsolve(u^2 - 5u + 6 == 0, u)')).toBe('[3,2]');
    expect(run('let u: integer<3..>\nsolve(u^2 - 5u + 6 == 0, u)')).toBe('[3]');
    expect(run('let u: real<0..>\nsolve(u == -1, u)')).toBe('[]');
  });

  test('a comparison with a bound that is not decided gives no answer', () => {
    // The sign of the roots `±√a` depends on `a`: a root is not kept, and
    // the list without it is not an answer.
    expect(run('let u: real<0..>\nsolve(u^2 == a, u)')).toBe(
      'Solve(u^2 == a, u)'
    );
  });

  test('a declaration with the engine API', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real<0..>');
    expect(
      ce
        .parse('y^2=4')
        .solve('y')
        ?.map((r) => r.toString())
    ).toEqual(['2']);
  });

  test('a periodic equation: the bounds apply as an assumption does', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real<0<..>');
    // The family `2πk` of the root `0` has positive members: no answer.
    expect(ce.parse('\\cos(x)=1').solve('x')).toBeNull();
    // `-π/2` is removed, and `3π/2` of the same family is kept.
    expect(
      ce
        .parse('\\sin(x)=-1')
        .solve('x')
        ?.map((r) => r.toString())
    ).toEqual(['3/2 * pi']);
    expect(run('let u: real<0<..>\nsolve(cos(u) == 1, u)')).toBe(
      'Solve(cos(u) == 1, u)'
    );
  });

  test('the base type of a range applies', () => {
    expect(run('let u: integer<0..>\nsolve(2u == 3, u)')).toBe('[]');
    expect(run('let u: integer<0..>\nsolve(u^3 == 8, u)')).toBe('[2]');
    // A system: `u = 5/2` is not an integer, and no answer is given.
    expect(
      run('let u: integer<0..>\nsolve([u + v == 1, u - v == 4], [u, v])')
    ).toBe('Solve([u + v == 1,u - v == 4], u, v)');
  });

  test('a range from an assumption: its base type applies', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.assume(ce.parse('n > 0'));
    expect(ce.parse('2n=3').solve('n')).toEqual([]);
    expect(
      ce
        .parse('n^2=4')
        .solve('n')
        ?.map((r) => r.toString())
    ).toEqual(['2']);
  });

  test('a transparent alias of a range', () => {
    expect(
      run(
        'type alias Positive = real<0..>\nlet u: Positive\nsolve(u^2 == 4, u)'
      )
    ).toBe('[2]');
  });
});
