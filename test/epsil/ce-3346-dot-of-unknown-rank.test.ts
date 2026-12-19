import { ComputeEngine } from '../../src/compute-engine.js';
import { checkEpsil } from '../../src/epsil/check-epsil.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

//
// CE-3346: the product of operands of unknown rank (`Dot`, `LinearSolve`)
// has the type `matrix | number | vector`, not `value`, so a parameter that
// expects a list accepts it and the value is checked when the program runs
// (`isUnknownRankType` in `src/compute-engine/library/linear-algebra.ts`).
//

const ce = new ComputeEngine();

function run(source: string): { value: string; errors: string[] } {
  const result = executeEpsil(ce, source);
  return {
    value: JSON.stringify(result.value.json),
    errors: result.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => d.message.join(' ')),
  };
}

function checkErrors(source: string): string[] {
  return checkEpsil(ce, source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.code);
}

describe('CE-3346 DOT OF OPERANDS OF UNKNOWN RANK', () => {
  test.each([
    // The witnesses of the issue, as written.
    ['energy(S, n) = dot(dot(S, n), n)\nenergy([[2, 0], [0, 3]], [1, 1])', '5'],
    [
      'energy(S: list, n: list) = dot(dot(S, n), n)\nenergy([[2, 0], [0, 3]], [1, 1])',
      '5',
    ],
    [
      'function step(A, b) {\n  let x = [0, 0]\n  for k in 1..3 { x = dot(A, x) + b }\n  x\n}\nstep([[1, 0], [0, 1]], [1, 2])',
      '["List",3,6]',
    ],
    // A product of a product, assigned to a list variable.
    [
      'function step2(A, B) {\n  let x = [1, 1]\n  for k in 1..2 { x = dot(dot(A, B), x) }\n  x\n}\nstep2([[1, 0], [0, 1]], [[2, 0], [0, 2]])',
      '["List",4,4]',
    ],
    // A spread of a product and of a solution.
    [
      'h(A, x) = [...dot(A, x), 1]\nh([[1, 2], [3, 4]], [1, 1])',
      '["List",3,7,1]',
    ],
    [
      'q(A, b) = [1, ...linearSolve(A, b)]\nq([[2, 0], [0, 4]], [2, 4])',
      '["List",1,1,1]',
    ],
    // A solution assigned to a list variable.
    [
      'function s(A, b) {\n  let x = [0, 0]\n  x = linearSolve(A, b)\n  x\n}\ns([[2, 0], [0, 4]], [2, 4])',
      '["List",1,1]',
    ],
    ['g(A, b) = dot(b, linearSolve(A, b))\ng([[2, 0], [0, 4]], [2, 4])', '6'],
    // The elements of a list of sums of untyped values.
    [
      'r(t) = [sum([u for u in t]) for k in 1..2]\nm(A, t) = dot(A, dot(A, r(t)))\nm([[1, 0], [0, 2]], [1, 2])',
      '["List",3,12]',
    ],
    // Two points with untyped parameters.
    ['p(a, b) = dot(a, b)\np((1, 2), (3, 4))', '11'],
  ])('%s', (source, value) => {
    expect(run(source)).toEqual({ value, errors: [] });
  });

  test('A product with an operand of unknown rank is checked when the program runs', () => {
    const { value, errors } = run('k(a, b) = dot(dot(a, b), b) + 1\nk(2, [1])');
    expect(errors).toEqual([]);
    expect(value).toContain('incompatible-type');
  });

  test.each([
    // A tuple whose components are not numbers keeps the wide `value`.
    'w(b) = dot(dot(("a", 2), b), [1])',
    // Two matrices whose inner extents are known and not equal.
    'm() = dot(dot([[1, 2, 3], [4, 5, 6]], [[1, 2, 3], [4, 5, 6]]), [1])',
  ])('%s is refused before the program runs', (source) => {
    expect(checkErrors(source)).toContain('incompatible-type');
  });

  test('A recursive alias operand gives a diagnostic, not an endless walk', () => {
    expect(
      checkEpsil(
        new ComputeEngine(),
        'type alias tree = integer | list<type tree>\nd(t: list<tree>, b) = dot(t, b)'
      ).diagnostics.map((d) => d.code)
    ).toEqual(['incompatible-type']);
  });

  test('A tuple with a list coordinate beside an operand of unknown rank keeps `value`', () => {
    ce.pushScope();
    try {
      ce.declare('L', 'list<number>');
      const e = ce.box(['Dot', 'a', ['Tuple', 1, 'L']]);
      expect(e.type.toString()).toBe('value');
    } finally {
      ce.popScope();
    }
  });

  test('A list of points beside an operand of unknown rank keeps `value`', () => {
    const e = ce.box(['Dot', 'a', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]);
    expect(e.type.toString()).toBe('value');
  });

  test('The type of a product of operands of unknown rank', () => {
    const e = ce.box(['Dot', 'S', 'n']);
    expect(e.type.toString()).toBe('matrix | number | vector');
    expect(ce.box(['LinearSolve', 'S', 'n']).type.toString()).toBe(
      'matrix | vector'
    );
  });
});
