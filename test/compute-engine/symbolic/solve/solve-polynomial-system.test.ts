import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { solvePolynomialSystemByGroebnerBasis } from '../../../../src/compute-engine/boxed-expression/solve-polynomial-system';

const ce = new ComputeEngine();

/** The system written as the rows of a `cases` environment. */
function system(rows: string): Expression {
  return ce.parse(`\\begin{cases}${rows}\\end{cases}`);
}

/** The solutions as records of strings, or `null`. */
function show(
  result: ReturnType<Expression['solve']>
): Record<string, string>[] | Record<string, string> | null {
  if (result === null) return null;
  const record = (r: Record<string, Expression>) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toString()]));
  if (Array.isArray(result))
    return (result as Record<string, Expression>[]).map(record);
  return record(result as Record<string, Expression>);
}

/** The solutions of the Gröbner basis strategy alone. */
function byGroebner(rows: string, vars: string[]) {
  const result = solvePolynomialSystemByGroebnerBasis(
    ce,
    system(rows).ops!,
    vars
  );
  return result === null ? null : show(result);
}

/** Each solution, substituted into each equation, gives `0` numerically. */
function expectSolutions(rows: string, vars: string[]): void {
  const eqs = system(rows).ops!;
  const solutions = solvePolynomialSystemByGroebnerBasis(ce, eqs, vars)!;
  expect(solutions).not.toBeNull();
  for (const s of solutions)
    for (const eq of eqs) {
      const value = eq.op1.sub(eq.op2).subs(s).N();
      expect(Math.hypot(value.re, value.im)).toBeLessThan(1e-12);
    }
}

describe('SOLVE A POLYNOMIAL SYSTEM BY A GRÖBNER BASIS', () => {
  // CE-2046: the solutions are the line x = 0. Substitution divided by `y`
  // (`xy = 0` gave `x = 0/y`) and returned the single point (0, 0).
  test('infinitely many solutions decline', () => {
    expect(show(system('xy=0\\\\x(y-1)=0').solve(['x', 'y']))).toBeNull();
    expect(show(system('xy=0\\\\xy-x=0').solve(['x', 'y']))).toBeNull();
    expect(show(system('x+y=1\\\\2x+2y=2').solve(['x', 'y']))).toBeNull();
    expect(
      ce
        .box(['Solve', system('xy=0\\\\x(y-1)=0'), ['List', 'x', 'y']])
        .evaluate().operator
    ).toBe('Solve');
    // A coefficient with the other unknown is not divided by; the solutions
    // still come from another strategy.
    expect(show(system('xy=2\\\\x^2+y=3').solve(['x', 'y']))).toEqual([
      { x: '-2', y: '-1' },
      { x: '1', y: '2' },
    ]);
  });

  test('circle and line', () => {
    expect(byGroebner('x^2+y^2=25\\\\x-y=1', ['x', 'y'])).toEqual([
      { x: '-3', y: '-4' },
      { x: '4', y: '3' },
    ]);
  });

  test('two conics', () => {
    expect(byGroebner('x^2+y^2=5\\\\x^2-y^2=3', ['x', 'y'])).toEqual([
      { x: '-2', y: '-1' },
      { x: '-2', y: '1' },
      { x: '2', y: '-1' },
      { x: '2', y: '1' },
    ]);
    expect(byGroebner('x^2+y^2=1\\\\4x^2+y^2=2', ['x', 'y'])).toEqual([
      { x: '-sqrt(3)/3', y: '-sqrt(6)/3' },
      { x: '-sqrt(3)/3', y: 'sqrt(6)/3' },
      { x: 'sqrt(3)/3', y: '-sqrt(6)/3' },
      { x: 'sqrt(3)/3', y: 'sqrt(6)/3' },
    ]);
    expectSolutions('x^2+y^2=1\\\\4x^2+y^2=2', ['x', 'y']);
  });

  test('x² + y² = 5, xy = 2', () => {
    expect(byGroebner('x^2+y^2=5\\\\xy=2', ['x', 'y'])).toEqual([
      { x: '-2', y: '-1' },
      { x: '-1', y: '-2' },
      { x: '1', y: '2' },
      { x: '2', y: '1' },
    ]);
  });

  test('three unknowns with rational solutions', () => {
    // The elementary symmetric functions of 1, 2, 3.
    expect(
      byGroebner('x+y+z=6\\\\xy+yz+zx=11\\\\xyz=6', ['x', 'y', 'z'])
    ).toEqual([
      { x: '1', y: '2', z: '3' },
      { x: '1', y: '3', z: '2' },
      { x: '2', y: '1', z: '3' },
      { x: '2', y: '3', z: '1' },
      { x: '3', y: '1', z: '2' },
      { x: '3', y: '2', z: '1' },
    ]);
    expect(
      byGroebner('x^2+y^2=5\\\\x^2+z^2=10\\\\y^2+z^2=13', ['x', 'y', 'z'])
    ).toHaveLength(8);
    // A double solution: x = y = z = 1 is a solution of multiplicity 2.
    expect(
      byGroebner('x^2+y^2+z^2=3\\\\x+y+z=3\\\\xy=1', ['x', 'y', 'z'])
    ).toEqual([{ x: '1', y: '1', z: '1' }]);
  });

  test('a basis that is not in shape position', () => {
    // Two values of y for one value of x.
    expect(
      byGroebner('x^2=1\\\\y^2=1\\\\z^2=1\\\\xyz=1', ['x', 'y', 'z'])
    ).toEqual([
      { x: '-1', y: '-1', z: '1' },
      { x: '-1', y: '1', z: '-1' },
      { x: '1', y: '-1', z: '-1' },
      { x: '1', y: '1', z: '1' },
    ]);
  });

  test('irrational solutions in radicals', () => {
    expect(byGroebner('x^2+y^2=3\\\\x^2-y^2=1', ['x', 'y'])).toEqual([
      { x: '-sqrt(2)', y: '-1' },
      { x: '-sqrt(2)', y: '1' },
      { x: 'sqrt(2)', y: '-1' },
      { x: 'sqrt(2)', y: '1' },
    ]);
    // Only the real solutions: y² = 2^{1/3} has two real roots, and the
    // complex values of x are dropped.
    expect(byGroebner('x^3=2\\\\y^2=x', ['x', 'y'])).toEqual([
      { x: 'root(3)(2)', y: '-root(6)(2)' },
      { x: 'root(3)(2)', y: 'root(6)(2)' },
    ]);
  });

  test('an inconsistent system has no solution', () => {
    expect(byGroebner('x^2+y^2=1\\\\x^2+y^2=4', ['x', 'y'])).toEqual([]);
    expect(show(system('x^2+y^2=1\\\\x^2+y^2=4').solve(['x', 'y']))).toEqual(
      []
    );
    // A linear system with no solution
    expect(show(system('x+y=1\\\\x+y=2').solve(['x', 'y']))).toEqual([]);
    expect(
      ce.box(['Solve', system('x+y=1\\\\x+y=2'), ['List', 'x', 'y']]).evaluate()
        .json
    ).toEqual(['List']);
  });

  test('a system with only complex solutions has no real solution', () => {
    expect(byGroebner('x^2+y^2=-1\\\\x=y', ['x', 'y'])).toEqual([]);
    expect(show(system('x^2+y^2=-1\\\\x^2-y^2=0').solve(['x', 'y']))).toEqual(
      []
    );
  });

  test('coefficients of very different sizes', () => {
    // Each coefficient is rounded to a double with its own precision: a
    // common shift by the size of 2⁷⁰ made 1 into 0 and −1 into −1, and lost
    // the solution x = 1.
    expect(
      byGroebner('x^2-x+1180591620717411303424y=0\\\\y^2=0\\\\z=0', [
        'x',
        'y',
        'z',
      ])
    ).toEqual([
      { x: '0', y: '0', z: '0' },
      { x: '1', y: '0', z: '0' },
    ]);
    // The constant term is about 2.4·10²⁵, the leading coefficient 1.
    expect(
      byGroebner('(y-1000001)(y-2000003)(y-3000007)(y-4000009)=0\\\\x=y+1', [
        'x',
        'y',
      ])
    ).toEqual([
      { x: '1000002', y: '1000001' },
      { x: '2000004', y: '2000003' },
      { x: '3000008', y: '3000007' },
      { x: '4000010', y: '4000009' },
    ]);
  });

  test('a round coefficient of 10^18 or more', () => {
    // A round big integer prints as `1e+20`: its coefficient is read from
    // its numeric value, not from its string.
    const expected = [
      { x: '0', y: '0', z: '0' },
      { x: '1', y: '0', z: '0' },
    ];
    for (const term of ['+100000000000000000000y', '+10^{20}y', '-10^{18}y'])
      expect(
        show(system(`x^2-x${term}=0\\\\y^2=0\\\\z=0`).solve(['x', 'y', 'z']))
      ).toEqual(expected);
    // A coefficient past the precision of a double keeps every digit.
    expect(
      byGroebner('x=100000000000000000000000000000001\\\\y=x', ['x', 'y'])
    ).toEqual([
      {
        x: '100000000000000000000000000000001',
        y: '100000000000000000000000000000001',
      },
    ]);
  });

  test('an unknown declared complex keeps its complex values', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'complex');
    engine.declare('y', 'complex');
    const result = engine
      .parse('\\begin{cases}x^2+y^2=-2\\\\x=y\\end{cases}')
      .solve(['x', 'y']);
    expect(show(result)).toEqual([
      { x: '-i', y: '-i' },
      { x: 'i', y: 'i' },
    ]);
  });

  test('an unknown declared imaginary declines', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'imaginary');
    const result = engine
      .parse('\\begin{cases}x^2+y^2=5\\\\x^2-y^2=3\\end{cases}')
      .solve(['x', 'y']);
    // x = ±2 is not imaginary: no solution may be returned
    expect(show(result)).toBeNull();
  });

  test('an unknown named __proto__', () => {
    const result = solvePolynomialSystemByGroebnerBasis(
      ce,
      [
        ce.box(['Equal', ['Power', '__proto__', 2], 1]),
        ce.box(['Equal', 'y', '__proto__']),
      ],
      ['__proto__', 'y']
    )!;
    expect(result.map((r) => Object.keys(r))).toEqual([
      ['__proto__', 'y'],
      ['__proto__', 'y'],
    ]);
    expect(result.map((r) => r['__proto__'].toString())).toEqual(['-1', '1']);
  });

  test('declines', () => {
    // Infinitely many solutions: the line x = 0.
    expect(byGroebner('xy=0\\\\x(y-1)=0', ['x', 'y'])).toBeNull();
    // One equation in two unknowns.
    expect(byGroebner('x^2+y^2=1\\\\x^2+y^2=1', ['x', 'y'])).toBeNull();
    // A parameter: not a polynomial in the unknowns with rational
    // coefficients.
    expect(byGroebner('x^2+y^2=a\\\\x=y', ['x', 'y'])).toBeNull();
    // A float coefficient
    expect(byGroebner('x^2+y^2=2.5\\\\x=y', ['x', 'y'])).toBeNull();
    // The univariate solver gives the roots of x³ − 3x + 1 only as floats.
    expect(byGroebner('x^3-3x+1=0\\\\y=x', ['x', 'y'])).toBeNull();
    // katsura-3: the minimal polynomials have irreducible factors of degree
    // 6 and more.
    expect(
      byGroebner(
        'a+2b+2c+2d=1\\\\a^2+2b^2+2c^2+2d^2=a\\\\2ab+2bc+2cd=b\\\\b^2+2ac+2bd=c',
        ['a', 'b', 'c', 'd']
      )
    ).toBeNull();
  });

  test('a system of three unknowns through solve()', () => {
    expect(
      show(system('x+y+z=6\\\\xy+yz+zx=11\\\\xyz=6').solve(['x', 'y', 'z']))
    ).toHaveLength(6);
    expect(
      ce
        .box([
          'Solve',
          system('x^2+y^2+z^2=3\\\\x+y+z=3\\\\xy=1'),
          ['List', 'x', 'y', 'z'],
        ])
        .evaluate()
        .toString()
    ).toBe('[(1, 1, 1)]');
  });

  test('the existing strategies keep their results', () => {
    // Product and sum
    expect(show(system('xy=6\\\\x+y=5').solve(['x', 'y']))).toEqual([
      { x: '3', y: '2' },
      { x: '2', y: '3' },
    ]);
    // Substitution
    expect(show(system('x+y=5\\\\x^2+y=7').solve(['x', 'y']))).toEqual([
      { x: '-1', y: '6' },
      { x: '2', y: '3' },
    ]);
  });

  test('the declared type of an unknown filters the solutions', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'integer');
    const result = engine
      .parse('\\begin{cases}x^2+y^2=3\\\\x^2-y^2=1\\\\x^2y=2\\end{cases}')
      .solve(['x', 'y']);
    // x = ±√2 is not an integer.
    expect(result).toBeNull();
    const ok = engine
      .parse('\\begin{cases}x^2+y^2=5\\\\x^2-y^2=3\\\\xy=2\\end{cases}')
      .solve(['x', 'y']);
    expect(show(ok)).toEqual([
      { x: '-2', y: '-1' },
      { x: '2', y: '1' },
    ]);
  });

  // CE-2760. The type that an assignment infers (`x := 5` gives `integer`)
  // is not a type of the unknown: it dropped the root `5/3`.
  test('the type inferred from an assigned value does not filter the solutions', () => {
    const engine = new ComputeEngine();
    engine.assign('x', 5);
    const solve = (eqs: any[]) =>
      engine
        .box(['Solve', ['List', ...eqs], ['List', 'x', 'y']])
        .evaluate()
        .toString();
    // The substitution strategy.
    expect(
      solve([
        [
          'Equal',
          [
            'Subtract',
            [
              'Subtract',
              ['Multiply', 3, ['Power', 'x', 2]],
              ['Multiply', 2, 'x'],
            ],
            4,
          ],
          'y',
        ],
        ['Equal', 'y', 1],
      ])
    ).toBe('[(5/3, 1),(-1, 1)]');
    // The linear strategy.
    expect(
      solve([
        ['Equal', ['Add', 'x', 'y'], 3],
        ['Equal', ['Subtract', 'x', 'y'], 0],
      ])
    ).toBe('[(3/2, 3/2)]');
    // A declared type still filters: no integer solution, and the solver
    // does not state that there is none.
    const declared = new ComputeEngine();
    declared.declare('x', 'integer');
    expect(
      declared
        .box([
          'Solve',
          [
            'List',
            ['Equal', ['Add', 'x', 'y'], 3],
            ['Equal', ['Subtract', 'x', 'y'], 0],
          ],
          ['List', 'x', 'y'],
        ])
        .evaluate()
        .toString()
    ).toBe('Solve([x + y == 3,x - y == 0], x, y)');
  });

  test('explain', () => {
    const steps = system('x+y+z=6\\\\xy+yz+zx=11\\\\xyz=6')
      .explain('solve', { variable: ['x', 'y', 'z'] })
      .steps.map((s: any) => s.id);
    expect(steps).toContain('solve.system.groebner');
  });
});
