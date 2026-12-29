import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3164: `solve` of a linear system with symbolic coefficients, and of a
// system held by a variable or a parameter.
//
// The pivot search of the elimination (`pivotRow()`,
// `src/compute-engine/boxed-expression/solve-linear-system.ts`) kept the
// first row when it could not compare two symbolic entries, also when the
// entry of that row was zero. The square system then gave no answer, and
// the under-determined one made the column a free variable and lost its
// terms in the other rows: a wrong value.
//
// A name that holds a list of equations was an `incompatible-type` error
// (`heldCollection()`, `solveReducedOperands()` in `solve-domain.ts`).
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

function solve(json: unknown): string {
  return new ComputeEngine()
    .box(json as any)
    .evaluate()
    .toString();
}

describe('CE-3164 A LINEAR SYSTEM WITH SYMBOLIC COEFFICIENTS', () => {
  test('the witness: the constants of a beam', () => {
    expect(
      run(
        'solve([c4 == 0, q * L^4 + c1 * L^3 + c3 == 0, c2 == 0, q * L^2 + L * c1 + c2 == 0], [c1, c2, c3, c4])'
      )
    ).toBe('[(-(L * q), 0, 0, 0)]');
  });

  test('a square system whose first row has a zero in the first column', () => {
    expect(
      solve([
        'Solve',
        [
          'List',
          ['Equal', 'y', 1],
          ['Equal', ['Add', ['Multiply', 'a', 'x'], 'y'], 2],
          ['Equal', 'z', 3],
        ],
        ['List', 'x', 'y', 'z'],
      ])
    ).toBe('[(1 / a, 1, 3)]');
  });

  // The under-determined system gave `(x, 1, -1)`: `x` was free and the
  // term `a·x` of `z` was lost.
  test('an under-determined system keeps the terms of each column', () => {
    expect(
      solve([
        'Solve',
        [
          'List',
          ['Equal', 'y', 1],
          ['Equal', ['Add', ['Multiply', 'a', 'x'], 'y', 'z'], 0],
        ],
        ['List', 'x', 'y', 'z'],
      ])
    ).toBe('[((-z - 1) / a, 1, z)]');
  });

  // Unchanged: numeric coefficients.
  test('numeric coefficients', () => {
    expect(
      solve([
        'Solve',
        [
          'List',
          ['Equal', 'y', 1],
          ['Equal', ['Add', ['Multiply', 2, 'x'], 'y', 'z'], 0],
        ],
        ['List', 'x', 'y', 'z'],
      ])
    ).toBe('[(-1/2 * z - 1/2, 1, z)]');
  });
});

describe('CE-3164 A SYSTEM HELD BY A NAME', () => {
  test('the witness: a variable', () => {
    expect(run('let eqs = [a + b == 3, a - b == 1]\nsolve(eqs, [a, b])')).toBe(
      '[(2, 1)]'
    );
  });

  test('the witness: a parameter', () => {
    expect(
      run(
        'function sv(eqs, ws) { solve(eqs, evaluate(ws)) }\nsv([x + y - 3, x - y - 1], [x, y])'
      )
    ).toBe('[(2, 1)]');
  });

  test('a list of one equation', () => {
    expect(run('let e = [x^2 - 4]\nsolve(e, x)')).toBe('[2,-2]');
  });

  // A name alone is the name of a function.
  test('no unknown written: a type error', () => {
    expect(run('let e = [x^2 == 4]\nsolve(e)')).toContain('incompatible-type');
    const ce = new ComputeEngine();
    ce.assign('E', ce.box(['List', ['Equal', ['Power', 'x', 2], 4]]));
    expect(ce.box(['Solve', 'E']).evaluate().operator).toBe('Error');
  });

  // The equations of the system are reduced as when the list is written in
  // the call: the derivative is computed.
  test('a derivative in a held equation', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'eqs',
      ce.box(['List', ['Equal', ['D', ['Power', 'x', 2], 'x'], 2]])
    );
    expect(ce.box(['Solve', 'eqs', 'x']).evaluate().toString()).toBe('[1]');
  });

  test('a side condition', () => {
    expect(run('let e = [x^2 == 4, x > 0]\nsolve(e, x)')).toBe('[2]');
  });

  test('a system with no solution', () => {
    expect(run('let e = [x == 1, x == 2]\nsolve(e, x)')).toBe('[]');
  });

  test('a list assigned in the engine', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'eqs',
      ce.box([
        'List',
        ['Equal', ['Add', 'a', 'b'], 3],
        ['Equal', ['Subtract', 'a', 'b'], 1],
      ])
    );
    expect(
      ce
        .box(['Solve', 'eqs', ['List', 'a', 'b']])
        .evaluate()
        .toString()
    ).toBe('[(2, 1)]');
  });

  // Unchanged: a name that holds another collection is not a system.
  test('a variable that holds a range', () => {
    expect(run('let r = 1..3\nsolve(r, x)')).toBe(
      'Error(ErrorCode("incompatible-type", "boolean | number", "range"), 1..3)'
    );
  });
});
