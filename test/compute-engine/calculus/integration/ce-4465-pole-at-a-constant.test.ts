import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * A definite integral over a point where the function is infinite, when the
 * position of that point is a constant of the program. The closed form keeps
 * the name of the constant, but the check for a pole between the bounds reads
 * its value: the answer is that of the program written with the number.
 */

const run = (source: string) => executeEpsil(new ComputeEngine(), source).value;

const POLES: [value: string, integral: string, expected: string][] = [
  // The witnesses of CE-4465, as written.
  ['7/2', 'Integrate(1/(x - c)^2, Limits(x, 3, 5))', '+oo'],
  ['7/2', 'Integrate(1/(x - c), Limits(x, 3, 5))', 'NaN'],
  ['7/2', 'Integrate(1/(x^2 - c^2), Limits(x, 3, 4))', 'NaN'],
  // A constant that is not rational, reversed bounds, an infinite bound.
  ['Pi/2', 'Integrate(1/(x - c)^2, Limits(x, 1, 2))', '+oo'],
  ['1', 'Integrate(1/(x - c)^2, Limits(x, 2, 0))', '-oo'],
  ['4', 'Integrate(1/(x - c)^2, Limits(x, 3, +oo))', '+oo'],
  // The other families of poles, and a constant exponent.
  ['2', 'Integrate(1/(Exp(x) - c), Limits(x, 0, 1))', 'NaN'],
  ['2', 'Integrate(Tan(c*x), Limits(x, 0, 1))', 'NaN'],
  ['-2', 'Integrate(x^c, Limits(x, -1, 1))', '+oo'],
  // The constant is a factor, and the pole is at a number.
  ['-3', 'Integrate(c/(x - 1)^2, Limits(x, 0, 2))', '-oo'],
  // Several limits.
  ['1', 'Integrate(1/(x - c)^2, Limits(x, 0, 2), Limits(y, 0, 1))', '+oo'],
];

describe('CE-4465: A POLE WHOSE POSITION IS A CONSTANT OF THE PROGRAM', () => {
  test.each(POLES)('const c = %s; %s', (value, integral, expected) => {
    expect(run(`const c = ${value}\n${integral}`).toString()).toBe(expected);
    const written = integral.replace(/\bc\b/g, `(${value})`);
    expect(run(written).toString()).toBe(expected);
  });

  test('an integral that converges keeps the name of the constant', () => {
    const e = run('const c = 2\nIntegrate(1/(x^2 - c^2), Limits(x, 3, 4))');
    expect(e.has('Integrate')).toBe(false);
    expect(e.symbols).toContain('c');
    // `(ln(x − 2) − ln(x + 2))/4` between 3 and 4.
    expect(e.N().re).toBeCloseTo(Math.log(5 / 3) / 4, 12);
  });

  test('a removable site is not a pole', () => {
    expect(
      run('const c = 1\nIntegrate((x^2 - c^2)/(x - c), Limits(x, 0, 2))').N().re
    ).toBeCloseTo(4, 12);
  });

  test('a variable with a value stays a symbol of the formula', () => {
    const e = run('let c = 7/2\nIntegrate(1/(x - c)^2, Limits(x, 3, 5))');
    expect(e.operator).toBe('Integrate');
  });

  test('a constant whose value is a formula with a free symbol', () => {
    // The pole can be inside the interval: it was `-1/c - 1/(2 - c)`.
    const e = run('const c = a\nIntegrate(1/(x - c)^2, Limits(x, 0, 2))');
    expect(e.operator).toBe('Integrate');
  });

  test('a constant whose value reads another constant of the integrand', () => {
    const ce = new ComputeEngine();
    ce.declare('a', { isConstant: true, value: 2 });
    ce.declare('b', { isConstant: true, value: ce.box(['Add', 'a', 1]) });
    const pole = ['Power', ['Subtract', 'x', 'b'], -2];
    const e = ce.box([
      'Integrate',
      ['Multiply', 'a', pole],
      ['Limits', 'x', 0, 5],
    ] as any);
    expect(e.evaluate().toString()).toBe('+oo');
  });

  test('the check does not run the effect of the value of a constant', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('draw', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number(1);
      },
    });
    ce.declare('r', { isConstant: true, value: ce.box(['draw']) });
    ce.declare('b', { isConstant: true, value: ce.symbol('r') });
    const pole = ['Power', ['Subtract', 'x', 'b'], -2];
    ce.box(['Integrate', pole, ['Limits', 'x', 0, 5]] as any).evaluate();
    expect(calls).toBe(0);
  });

  test('the value of a constant reads the scope of its declaration', () => {
    const ce = new ComputeEngine();
    ce.declare('a', { isConstant: true, value: 10 });
    ce.declare('b', { isConstant: true, value: ce.box(['Add', 'a', 1]) });
    ce.pushScope();
    ce.declare('a', { isConstant: true, value: 2 });
    // `b` is 11, not 3: the pole is outside the interval.
    const pole = ['Power', ['Subtract', 'x', 'b'], -2];
    const e = ce.box([
      'Integrate',
      ['Multiply', 'a', pole],
      ['Limits', 'x', 0, 5],
    ] as any);
    expect(e.evaluate().N().re).toBeCloseTo(2 * (1 / 6 - 1 / 11), 12);
    ce.popScope();
  });
});
