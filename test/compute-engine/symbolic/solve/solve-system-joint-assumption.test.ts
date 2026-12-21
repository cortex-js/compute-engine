import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine.js';

// CE-3623: `solve` of a system tests an assumption that relates two of its
// unknowns (`x > y`), as it tests an assumption on one unknown (CE-3571).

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

function solveWith(assumption: string, system: string): unknown {
  const ce = new ComputeEngine();
  ce.assume(ce.parse(assumption));
  return show(ce.parse(system).solve(['x', 'y']) as Solution);
}

describe('CE-3623 SOLVE A SYSTEM WITH AN ASSUMPTION ON TWO UNKNOWNS', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > y'));
    const result = ce
      .parse('\\begin{cases}x+y=1\\\\x-y=-3\\end{cases}')
      .solve(['x', 'y']);
    expect(show(result as Solution)).toEqual([]);
  });

  test('a solution that satisfies the assumption is kept', () => {
    expect(
      solveWith('x > y', '\\begin{cases}x+y=1\\\\x-y=3\\end{cases}')
    ).toEqual({ x: '2', y: '-1' });
  });

  test('a disequality', () => {
    expect(
      solveWith('x \\ne y', '\\begin{cases}x+y=2\\\\x-y=0\\end{cases}')
    ).toEqual([]);
  });

  test('a polynomial system keeps the solutions that satisfy it', () => {
    expect(
      solveWith('x > y', '\\begin{cases}xy=2\\\\x+y=3\\end{cases}')
    ).toEqual([{ x: '2', y: '1' }]);
  });

  test('a parametric solution', () => {
    // `x = y + 1` is greater than `y` for each `y`.
    expect(solveWith('x > y', '\\begin{cases}x-y=1\\end{cases}')).toEqual({
      x: 'y + 1',
    });
    // `x = y - 1` is less than `y` for each `y`.
    expect(solveWith('x > y', '\\begin{cases}x-y=-1\\end{cases}')).toEqual([]);
    // `x = 1 - y` is greater than `y` only for `y < 1/2`: no answer.
    expect(solveWith('x > y', '\\begin{cases}x+y=1\\end{cases}')).toBeNull();
    // An assumption on the free unknowns only is the range of those unknowns.
    const ce = new ComputeEngine();
    ce.assume(ce.parse('y > z'));
    expect(
      show(
        ce
          .parse('\\begin{cases}x=1\\end{cases}')
          .solve(['x', 'y', 'z']) as Solution
      )
    ).toEqual({ x: '1' });
  });

  test('a region of a system of inequalities', () => {
    // The vertex (0, 1) is outside `x > y`: no answer.
    expect(
      solveWith(
        'x > y',
        '\\begin{cases}x\\ge0\\\\y\\ge0\\\\x+y\\le1\\end{cases}'
      )
    ).toBeNull();
    // Each vertex is inside `x > y`, a half-plane: the region is inside it.
    expect(
      solveWith(
        'x > y',
        '\\begin{cases}x\\ge2\\\\x\\le3\\\\y\\ge0\\\\y\\le1\\end{cases}'
      )
    ).toEqual([
      { x: '2', y: '0' },
      { x: '3', y: '0' },
      { x: '3', y: '1' },
      { x: '2', y: '1' },
    ]);
    // `xy > 0` is not a half-plane: no answer.
    expect(
      solveWith(
        'xy > 0',
        '\\begin{cases}x\\ge2\\\\x\\le3\\\\y\\ge1\\\\y\\le2\\end{cases}'
      )
    ).toBeNull();
  });
});
