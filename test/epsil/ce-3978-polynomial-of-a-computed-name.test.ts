import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3978: a polynomial operator reads a `Symbol` call that computes its name
// as the symbol, not as a constant.
//

function run(source: string): { lines: string[]; errors: number } {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const { diagnostics } = executeEpsil(ce, source);
  return { lines, errors: diagnostics.length };
}

describe('CE-3978: A POLYNOMIAL IN A COMPUTED NAME', () => {
  test.each([
    ['polynomialDegree(symbol("x{i}")^3, x1)', '3'],
    ['polynomialDegree(symbol("x{i}")^3, symbol("x{i}"))', '3'],
    ['polynomialDegree(symbol("x{i}")^3)', '3'],
    ['polynomialDegree(symbol("x{i + 1}")^3, x1)', '0'],
    ['coefficientList(symbol("x{i}")^2 - 4, x1)', '[1,0,-4]'],
    ['polynomialDegree(x^2 * sin(symbol("a{i}")), x)', '2'],
    ['discriminant(symbol("x{i}")^2 - 4, x1)', '16'],
    ['polynomialGCD(symbol("x{i}")^2 - 1, x1 - 1, x1)', 'x1 - 1'],
    ['cancel((symbol("x{i}")^2 - 1) / (x1 - 1), x1)', 'x1 + 1'],
  ])('%s', (call, expected) => {
    expect(run(`function f(i) { ${call} }\nprint(f(1))`)).toEqual({
      lines: [expected],
      errors: 0,
    });
  });

  test('the variable has a value', () => {
    expect(
      run(
        'let x1 = 5\nlet nm = "x1"\nprint(polynomialDegree(symbol(nm)^3, x1))'
      )
    ).toEqual({ lines: ['3'], errors: 0 });
  });

  test('a name that reads the index of a sum stays unevaluated', () => {
    const { lines } = run(
      'print(polynomialDegree(sum(symbol("x{k}")^3, (k, 1, 2)), x1))'
    );
    expect(lines[0]).toMatch(/^PolynomialDegree\(/);
  });

  test('a symbol that its operator refuses leaves the call unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('nm', 'string');
    const call = ['Symbol', 'nm'];
    for (const operator of ['PolynomialDegree', 'CoefficientList'])
      expect(
        ce.box([operator, ['Power', call, 3], 'x'] as any).evaluate().operator
      ).toBe(operator);
  });

  test('an invalid operand with no computed name keeps its error', () => {
    const ce = new ComputeEngine();
    const sum = ['Add', 'x', ['Sin', { str: 'a' }]];
    expect(
      ce
        .box(['Cancel', sum, 'x'] as any)
        .evaluate()
        .toString()
    ).toMatch(/incompatible-type/);
    expect(ce.box(['Cancel', sum, 'x'] as any).evaluate().operator).not.toBe(
      'Cancel'
    );
  });

  test('a name that cannot be computed is an error', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let s = "1"\npolynomialDegree(symbol("x" + s)^3, x1)'
    );
    expect(value.isValid).toBe(false);
  });
});
