import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * The body of a called function reads the variable of a derivative by name
 * (`docs/SCOPING-MODEL.md`, "The variable of a formula"). A function that prints
 * or draws a random number in a statement has no body that can be written in
 * place of the call, and the derivative does not run it. The derivative then
 * stays unevaluated when the body reads the variable: it is not 0.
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
    expect(run(`${f}D(f(1), x)`)).toBe('D(f(1), x)');
    expect(run(`${f}D(f(1), y)`)).toBe('D(f(1), y)');
    expect(run(`${f}D(f(1), x, x)`)).toBe('D(f(1), x, x)');
    // The chain rule in the argument leaves out the `x` of the body.
    expect(run(`${f}D(f(x), x)`)).toBe('D(f(x), x)');
    // The derivative does not run the function.
    expect(output).not.toHaveBeenCalled();
  });

  test('the derivative draws no random number', () => {
    const next = (derivative: string) =>
      run(`${DRAWS}withRandomSeed(7, do { ${derivative} random() })`);
    expect(next('D(f(1), x);')).toBe(next(''));
    expect(next('f(1);')).not.toBe(next(''));
  });

  test.each([
    ['D(x + f(1), x)', 'D(f(1), x) + 1'],
    ['D(x * f(1), x)', 'x * D(f(1), x) + f(1)'],
  ])('a part of a formula: %s', (formula, value) => {
    expect(run(PRINTS + formula)).toBe(value);
  });

  test('a function of the call', () => {
    expect(run(`${PRINTS}D(sin(f(1)), x)`)).toContain('D(f(1), x)');
  });

  test('a function that calls the function', () => {
    const g = 'function g(u) { u + f(u) }\n';
    expect(run(`${PRINTS}${g}D(g(1), x)`)).toBe('D(f(1), x)');
  });

  test('a Jacobian matrix', () => {
    expect(run(`${PRINTS}jacobianMatrix(f(1), [x, y])`)).toBe(
      '[D(f(1), x),D(f(1), y)]'
    );
  });
});

describe('CE-5435: controls', () => {
  test.each([
    // The body does not read the variable, or has a parameter or a local with
    // its name.
    ['function f(z) { print("run"); z * y }', 'D(f(1), x)', '0'],
    ['function f(x) { print("run"); x * y }', 'D(f(1), x)', '0'],
    ['function f(z) { print("run"); let x = 2; z * x }', 'D(f(1), x)', '0'],
    // An effect in an expression: the body can be written in place.
    ['function f(z) { random() + x * y }', 'D(f(1), x)', 'y'],
    // The workaround.
    [PRINTS, 'D(evaluate(f(1)), x)', 'y'],
    // The chain rule is complete when the body does not read the variable.
    [
      'function f(z) { print("run"); z * y }',
      'D(f(x^2), x)',
      '2x * Apply(Derivative(f, 1), x^2)',
    ],
    // Only a function in the argument reads the variable.
    [
      'function f(z) { print("run"); z * y }\ng(u) = u * x',
      'D(f(g(3)), x)',
      '3Apply(Derivative(f, 1), g(3))',
    ],
  ])('%s; %s', (f, formula, value) => {
    expect(run(`${f}\n${formula}`)).toBe(value);
  });

  test('the function gets a body with no effect', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, PRINTS);
    const derivative = ce.box(['D', ['f', 1], 'x']);
    expect(derivative.evaluate().toString()).toBe('D(f(1), x)');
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
