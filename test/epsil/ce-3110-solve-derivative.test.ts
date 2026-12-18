import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3110: a derivative in the equation of `solve` is reduced to its closed
// form before the equation is solved (`reduceSolveEquation()`,
// `src/compute-engine/boxed-expression/utils.ts`).
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3110 SOLVE OF A DERIVATIVE', () => {
  test('the witness', () => {
    expect(run('solve(D(x^4 - 3x^3 + 2, x) == 0, x)')).toBe('[0,9/4]');
    expect(run('let d = D(x^4 - 3x^3 + 2, x)\nsolve(evaluate(d) == 0, x)')).toBe(
      '[0,9/4]'
    );
  });

  test('a bare derivative is read as `= 0`', () => {
    expect(run('solve(D(x^2 - 4x, x), x)')).toBe('[2]');
  });

  test('a derivative with respect to another variable', () => {
    expect(run('solve(D(x^2 * y, y) == 4, x)')).toBe('[2,-2]');
  });

  test('a derivative of a variable and of a parameter', () => {
    expect(run('let g = x^3 - 3x\nsolve(D(evaluate(g), x) == 0, x)')).toBe('[1,-1]');
    expect(
      run('function crit(f) { solve(D(evaluate(f), x) == 0, x) }\ncrit(x^4 - 3x^3 + 2)')
    ).toBe('[0,9/4]');
  });

  test('an unknown with a value is shielded', () => {
    expect(run('let x = 5\nsolve(D(x^2 - 4x, x) == 0, x)')).toBe('[2]');
  });

  // Unchanged: a derivative with no closed form stays.
  test('a derivative of an unknown function', () => {
    expect(run('solve(D(h(x), x) == 0, x)')).toMatch(/^Solve\(/);
  });
});
