import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

// A function together with a named variable is an error. A literal whose
// parameter is the variable is the canonical form of a formula.
describe('a function and a domain (CE-4751)', () => {
  test.each([
    ['solve(x => 2*x == 4, x in 1..5)', '[2]'],
    ['nSolve(x => 2*x == 4, x in 1..5)', '[2]'],
    ['solve(x => 2*x - 4, x in 1..5)', '[2]'],
    ['solve((x, y) => x + y == 4, x in 1..2, y in 1..5)', '[(1, 3),(2, 2)]'],
    [
      'f(x) = 2*x == 4\nsolve(f, x in 1..5)',
      'Error("unexpected-argument", "the operand is a function: write its value, as in `f(x)`, and name `x`")',
    ],
    [
      'solve(Sin, x in 1..5)',
      'Error("unexpected-argument", "the operand is a function: write its value, as in `f(x)`, and name `x`")',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  // `[]` states that there is no solution.
  test.each([
    [
      'solve([x => 2*x == 4], x in 1..5)',
      'Solve([(x) => 2x == 4], Element(x, 1..5))',
    ],
    [
      'solve([x => 2*x == 4, x > 0], x in 1..5)',
      'Solve([(x) => 2x == 4,0 < x], Element(x, 1..5))',
    ],
    [
      'solve([x => 2*x == 4, x in 1..5], x)',
      'Solve([(x) => 2x == 4,Element(x, 1..5)], x)',
    ],
    ['solve("ab", x in 1..5)', 'Solve("ab", Element(x, 1..5))'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a function in a nested list', () => {
    expect(run('solve([[x => 2*x == 4]], x in 1..5)')).toBe(
      'Solve([[(x) => 2x == 4]], Element(x, 1..5))'
    );
  });

  // The solver does not read the value of the unknown, nor its type.
  test.each(['"ab"', 't => t'])('an unknown with the value %s', (value) => {
    expect(run(`let x = ${value}\nsolve(x, x in 0..5)`)).toBe('[0]');
    expect(run(`let x = ${value}\nnSolve([x], x in 0..5)`)).toBe('[0]');
    expect(run(`let x = ${value}\nsolve([x, x in 0..5])`)).toBe('[0]');
  });

  test('an equation that calls a function is solved', () => {
    expect(run('f(x) = 2*x\nsolve(f(x) == 4, x in 1..5)')).toBe('[2]');
    expect(run('solve((t => 2*t)(x) == 4, x in 1..5)')).toBe('[2]');
    expect(run('solve([2*x == 4, x > 0], x in 1..5)')).toBe('[2]');
    expect(run('solve(2*x == 7, x in 1..5)')).toBe('[]');
  });
});
