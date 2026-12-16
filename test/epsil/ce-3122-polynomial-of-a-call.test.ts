import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

//
// CE-3122: a call of `CharacteristicPolynomial`, `Reduce` (a `Product` over
// a collection), `Polynomial` or `Normal` in the held operand of `Expand`,
// `D`, `Solve`, `Integrate` and the polynomial operators is reduced to its
// closed form (`CLOSED_FORM_HEADS`, `src/compute-engine/boxed-expression/utils.ts`),
// and `Polynomial` reads a coefficient list held by a variable or given by a
// call (`coefficientsOperand()`, `src/compute-engine/library/polynomials.ts`).
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

const LAGRANGE =
  'function lagrange(xs, ys, t) { sum([ys[i] * product([(t - xs[j]) / (xs[i] - xs[j]) for j in 1..3 if j != i]) for i in 1..3]) }\n';

describe('CE-3122 THE WITNESS', () => {
  test('expand of a characteristic polynomial', () => {
    expect(run('expand(characteristicPolynomial([[1, 2], [3, 4]]))')).toBe(
      'x^2 - 5x - 2'
    );
  });

  test('expand of a product over a comprehension', () => {
    expect(run('expand(product([(x - m) for m in 1..2]))')).toBe(
      'x^2 - 3x + 2'
    );
  });

  test('expand of a call of a function of the program', () => {
    expect(run(`${LAGRANGE}expand(lagrange([0, 1, 2], [1, 3, 2], x))`)).toBe(
      '-3/2 * x^2 + 7/2 * x + 1'
    );
  });

  test('polynomial of a variable', () => {
    expect(run('let c = [1, 2, 3]\npolynomial(c, x)')).toBe('x^2 + 2x + 3');
  });

  test('coefficientList of a normal of a series', () => {
    expect(run('coefficientList(normal(series(ln(1 + x), x, 0, 4)), x)')).toBe(
      '[-1/4,1/3,-1/2,1,0]'
    );
  });
});

describe('CE-3122 THE OTHER OPERATORS THAT HOLD THEIR OPERAND', () => {
  test.each([
    ['solve(product([(x - m) for m in 1..2]) == 0, x)', '[2,1]'],
    ['D(characteristicPolynomial([[1, 2], [3, 4]]), x)', '2x - 5'],
    ['D(normal(series(ln(1 + x), x, 0, 4)), x)', '-x^3 + x^2 - x + 1'],
    [
      'integrate(product([(x - m) for m in 1..2]), x)',
      '1/3 * x^3 - 3/2 * x^2 + 2x',
    ],
    ['polynomialDegree(product([(x - m) for m in 1..2]), x)', '2'],
    [
      'coefficientList(characteristicPolynomial([[1, 2], [3, 4]]), x)',
      '[1,-5,-2]',
    ],
    ['solve(polynomial([1, -3, 2], x) == 0, x)', '[2,1]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});

describe('CE-3122 THE COEFFICIENTS OF POLYNOMIAL', () => {
  test.each([
    ['let p = x^3 + 2x\npolynomial(coefficientList(p, x), t)', 't^3 + 2t'],
    ['polynomial(reverse([1, 2, 3]), x)', '3x^2 + 2x + 1'],
    ['polynomial([k for k in 1..3], x)', 'x^2 + 2x + 3'],
    [
      'let c = [1, 2, 3]\nfunction f(v) { polynomial(c, v) }\nf(y)',
      'y^2 + 2y + 3',
    ],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a filter whose test is not decided for an element is not read', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    const filter = [
      'Filter',
      ['List', 1, 'a', 2],
      ['Function', ['Greater', 'n', 0], 'n'],
    ];
    expect(
      ce.expr(['Polynomial', filter, 'x'] as never).evaluate().operator
    ).toBe('Polynomial');
  });

  test('the variable keeps no value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(
      ce
        .expr(['Polynomial', ['List', 1, 2, 3], 'x'])
        .evaluate()
        .toString()
    ).toBe('x^2 + 2x + 3');
  });
});

describe('CE-3122 A VALUE THAT IS NOT A SCALAR', () => {
  // `A + B` of two lists is a list: it is not a closed form for `Expand`.
  test('a sum of symbols declared as lists stays', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'list<number>');
    ce.declare('B', 'list<number>');
    expect(
      ce
        .expr(['Expand', ['Reduce', ['List', 'A', 'B'], 'Add', 0]] as never)
        .evaluate().operator
    ).toBe('Reduce');
  });
});

describe('CE-3122 A CALL THAT READS A VARIABLE OF AN ENCLOSING BINDER', () => {
  // The inner product reads `i`: evaluated alone, its test `j != i` is not
  // decided and the product would be `1`.
  test('the inner product is evaluated with the sum', () => {
    expect(
      run(
        'expand(sum([product([(x - j) for j in 1..3 if j != i]) for i in 1..3]))'
      )
    ).toBe('3x^2 - 12x + 11');
  });
});
