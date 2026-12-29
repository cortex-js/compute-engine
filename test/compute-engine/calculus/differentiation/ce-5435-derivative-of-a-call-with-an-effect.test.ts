import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * The formula of a derivative is evaluated, so a function that it calls runs as
 * usual, once, with its effects (`docs/SCOPING-MODEL.md`, "Operators that expect a
 * function"). An `x` in its result is the variable.
 */

const PRINTS = 'function f(z) { print("run"); z * x * y }\n';
const DRAWS = 'function f(z) { let r = random(); r + x * y }\n';

let output: ReturnType<typeof jest.spyOn>;
beforeEach(() => {
  output = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => output.mockRestore());

const run = (source: string) =>
  executeEpsil(new ComputeEngine(), source).value.toString();

describe('CE-5435: THE DERIVATIVE OF A CALL WITH AN EFFECT', () => {
  test.each([PRINTS, DRAWS])('%s', (f) => {
    expect(run(`${f}D(f(1), x)`)).toBe('y');
    expect(run(`${f}D(f(1), y)`)).toBe('x');
    expect(run(`${f}D(f(1), x, x)`)).toBe('0');
  });

  // The function runs once, and `x` is the variable in the argument and in the
  // result.
  test.each([
    ['D(f(1), x)', 'y'],
    ['D(f(x), x)', '2x * y'],
    ['D(f(x^2), x)', '3y * x^2'],
    ['D(D(f(x), x), x)', '2y'],
    ['D(x + f(1), x)', 'y + 1'],
    ['D(x * f(1), x)', '2x * y'],
    ['D(sin(f(1)), x)', 'y * cos(x * y)'],
    ['function g(u) { u + f(u) }\nD(g(1), x)', 'y'],
    ['jacobianMatrix(f(1), [x, y])', '[y,x]'],
  ])('one run: %s', (formula, value) => {
    expect(run(PRINTS + formula)).toBe(value);
    expect(output).toHaveBeenCalledTimes(1);
  });

  test('the derivative draws the random number of the call', () => {
    const next = (derivative: string) =>
      run(`${DRAWS}withRandomSeed(7, do { ${derivative} random() })`);
    expect(next('D(f(1), x);')).toBe(next('f(1);'));
    expect(next('f(1);')).not.toBe(next(''));
  });
});

describe('CE-5435: controls', () => {
  test.each([
    // The body does not read the variable, or has a parameter or a local with
    // its name.
    ['function f(z) { print("run"); z * y }', 'D(f(1), x)', '0'],
    ['function f(x) { print("run"); x * y }', 'D(f(1), x)', '0'],
    ['function f(z) { print("run"); let x = 2; z * x }', 'D(f(1), x)', '0'],
    ['function f(z) { random() + x * y }', 'D(f(1), x)', 'y'],
    ['function f(z) { print("run"); z * y }', 'D(f(x^2), x)', '2x * y'],
    // Only a function in the argument reads the variable.
    [
      'function f(z) { print("run"); z * y }\ng(u) = u * x',
      'D(f(g(3)), x)',
      '3y',
    ],
  ])('%s; %s', (f, formula, value) => {
    expect(run(`${f}\n${formula}`)).toBe(value);
  });

  test('the function gets another body', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, PRINTS);
    const derivative = ce.box(['D', ['f', 1], 'x']);
    expect(derivative.evaluate().toString()).toBe('y');
    ce.assign('f', ce.box(['Function', ['Multiply', 3, 'z', 'x'], 'z']));
    expect(
      ce
        .box(['D', ['f', 1], 'x'])
        .evaluate()
        .toString()
    ).toBe('3');
    expect(derivative.evaluate().toString()).toBe('3');
  });
});
