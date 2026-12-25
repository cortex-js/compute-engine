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

  // A constant that holds a list: each element has an integral of its own,
  // which checks its own poles (CE-4625).
  test.each([
    // The witnesses of CE-4625, as written.
    ['[1, 9]', 'Integrate(1/(x - c)^2, Limits(x, 0, 5))', '[+oo,5/36]'],
    [
      '[1, 9]',
      'Integrate(1/(x - c), Limits(x, 0, 5))',
      '[NaN,-2ln(3) + 2ln(2)]',
    ],
    // Reversed bounds, a list bound, several limits, a constant exponent.
    ['[1, 9]', 'Integrate(1/(x - c)^2, Limits(x, 5, 0))', '[-oo,-5/36]'],
    ['[1, 9]', 'Integrate(1/(x - c)^2, Limits(x, 0, [5, 6]))', '[+oo,2/9]'],
    [
      '[1, 9]',
      'Integrate(1/(x - c)^2, Limits(x, 0, 5), Limits(y, 0, c))',
      '[+oo,5/4]',
    ],
    ['[-2, 2]', 'Integrate(x^c, Limits(x, -1, 1))', '[+oo,2/3]'],
    // A range, and a list with no pole in the interval.
    ['4..6', 'Integrate(1/(x - c)^2, Limits(x, 0, 5))', '[+oo,+oo,5/6]'],
    ['[7, 9]', 'Integrate(1/(x - c)^2, Limits(x, 0, 5))', '[5/14,5/36]'],
    // The formula reads one element: there is one integral.
    ['[1, 9]', 'Integrate(1/(x - c[1])^2, Limits(x, 0, 5))', '+oo'],
  ])('const c = %s; %s', (value, integral, expected) => {
    expect(run(`const c = ${value}\n${integral}`).toString()).toBe(expected);
    const written = integral.replace(/\bc\b/g, `(${value})`);
    expect(run(written).toString()).toBe(expected);
  });

  test('a constant list that another constant or a function reads', () => {
    const integral = 'Integrate(1/(x - d)^2, Limits(x, 0, 5))';
    expect(
      run(`const c = [0, 8]\nconst d = c + 1\n${integral}`).toString()
    ).toBe('[+oo,5/36]');
    expect(
      run(
        `function f(k) {\n  const d = k + 1\n  ${integral}\n}\nf([0, 8])`
      ).toString()
    ).toBe('[+oo,5/36]');
  });

  test('an integrand that is not a list keeps the name of a constant list', () => {
    const source = 'const c = [1, 9]\n';
    expect(
      run(`${source}Integrate(c[k]*x^2, Limits(x, 0, b))`).toString()
    ).toBe('1/3 * At(c, k) * b^3');
    expect(
      run(`${source}Integrate(Sum(c)*x, Limits(x, 0, 5))`).toString()
    ).toBe('25/2 * sum(c)');
    // Also in a list that the integrand writes.
    expect(
      run(`${source}Integrate([c[k]*x, x^2], Limits(x, 0, 2))`).toString()
    ).toBe('[2At(c, k),8/3]');
    expect(
      run(`${source}Integrate(c[k]*[x, x^2], Limits(x, 0, 2))`).toString()
    ).toBe('[2At(c, k),8/3 * At(c, k)]');
  });

  test('a pole at an element that a function of the constant list gives', () => {
    const source = 'const c = [1, 9]\n';
    expect(
      run(
        `${source}Integrate(1/(x - Reverse(c))^2, Limits(x, 0, 5))`
      ).toString()
    ).toBe('[5/36,+oo]');
    expect(
      run(
        `${source}g(x, k) = 1/(x - k)^2\nIntegrate(g(x, c), Limits(x, 0, 5))`
      ).toString()
    ).toBe('[+oo,5/36]');
  });

  test('an enclosing integral does not capture a name of a constant list', () => {
    const e = run(
      'const c = [y, 9]\n' +
        'Integrate(Integrate(c*x, Limits(x, 0, 2)), Limits(y, 0, 1))'
    );
    expect(e.N().toString()).toBe('[2y,18]');
  });

  test('a constant list of an indefinite integral keeps its name', () => {
    const e = run('const c = [1, 9]\nIntegrate(1/(x - c)^2, x)');
    expect(e.symbols).toContain('c');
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

/**
 * The closed form over the name of a constant (`x^(c + 1)/(c + 1)`) is not the
 * integral for the values of the constant where it has no value (`c = -1`):
 * the integral is then that of the program written with the number.
 */
describe('CE-4627: A CLOSED FORM WITH NO VALUE AT A CONSTANT OF THE PROGRAM', () => {
  const written = (value: string, integral: string) =>
    run(integral.replace(/\bc\b/g, `(${value})`)).toString();

  test.each([
    // The witnesses of CE-4627, as written.
    ['1', 'Integrate(Ln(x - c), Limits(x, 1, 2))', '-1'],
    ['-1', 'Integrate(x^c, Limits(x, 1, 2))', 'ln(2)'],
    ['3', 'Integrate(1/(x - c)^2, Limits(x, 3, 5))', '+oo'],
    ['2', 'Integrate(1/x^c, Limits(x, -1, 1))', '+oo'],
    // Reversed bounds, an infinite bound, a list bound, a list integrand.
    ['-1', 'Integrate(x^c, Limits(x, 2, 1))', '-ln(2)'],
    ['1', 'Integrate(x^(-c), Limits(x, 1, +oo))', '+oo'],
    ['-1', 'Integrate(x^c, Limits(x, 1, [2, 3]))', '[ln(2),ln(3)]'],
    ['-1', 'Integrate([x^c, x], Limits(x, 1, 2))', '[ln(2),3/2]'],
    ['Pi - Pi - 1', 'Integrate(x^c, Limits(x, 1, 2))', 'ln(2)'],
    // The zero of the denominator is exact, and not zero in `N()`.
    ['1/3', 'Integrate(x^(-3*c), Limits(x, 1, 2))', 'ln(2)'],
    // The closed form is an error (`arctan(1/c)`), or a frequency is zero.
    ['0', 'Integrate(1/(x^2 + c^2), Limits(x, 1, 2))', '1/2'],
    ['0', 'Integrate(Sin(c*x), Limits(x, 0, 1))', '0'],
    // A coefficient with no value: the closed form was `a/0 - a/0`.
    ['-1', 'Integrate(a*x^c, Limits(x, 1, 2))', 'a * ln(2)'],
    // Several limits.
    ['-1', 'Integrate(x^c*y, Limits(x, 1, 2), Limits(y, 0, 1))', '1/2 * ln(2)'],
    [
      '-1',
      'Integrate(Integrate(x^c*y, Limits(x, 1, 2)), Limits(y, 0, 1))',
      '1/2 * ln(2)',
    ],
    // An integral with no bounds.
    ['-1', 'Integrate(x^c, x)', 'ln(|x|)'],
    ['[1, -1]', 'Integrate(x^c, x)', '[1/2 * x^2,ln(|x|)]'],
    // A term with no closed form: the other term was `x^0/0`.
    ['-1', 'Integrate(x^c + Sin(Sin(x)), x)', 'int(sin(sin(x)) dx) + ln(|x|)'],
    // One element of a constant list.
    ['[-1, 2]', 'Integrate(x^(c[1]), Limits(x, 1, 2))', 'ln(2)'],
  ])('const c = %s; %s', (value, integral, expected) => {
    expect(run(`const c = ${value}\n${integral}`).toString()).toBe(expected);
    expect(written(value, integral)).toBe(expected);
  });

  test('a constant that another constant or a local constant gives', () => {
    const integral = 'Integrate(x^d, Limits(x, 1, 2))';
    expect(run(`const c = 1\nconst d = -c\n${integral}`).toString()).toBe(
      'ln(2)'
    );
    expect(
      run(`function f(k) {\n  const d = k\n  ${integral}\n}\nf(-1)`).toString()
    ).toBe('ln(2)');
  });

  test('a closed form that has a value keeps the name of the constant', () => {
    const e = run('const c = 2\nIntegrate(x^c, Limits(x, 0, 1))');
    expect(e.symbols).toContain('c');
    expect(e.N().re).toBeCloseTo(1 / 3, 12);
  });

  test('an element of a list that has a value keeps the name', () => {
    expect(
      run('const c = 2\nIntegrate([c*x, 1/x^2], Limits(x, 0, 1))').toString()
    ).toBe('[1/2 * c,+oo]');
    expect(
      run('const c = -1\nIntegrate([c*x, x^c], Limits(x, 1, 2))').toString()
    ).toBe('[3/2 * c,ln(2)]');
  });

  test('a value function of the host is not called', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('k', {
      isConstant: true,
      type: 'real',
      value: () => {
        calls += 1;
        return ce.number(2);
      },
    });
    ce.declare('c', { isConstant: true, value: -1 });
    const integral = ['Integrate', ['Multiply', 'k', ['Power', 'x', 'c']], 'x'];
    const e = ce.box(integral as any);
    calls = 0;
    ce.precision = 50;
    expect(e.evaluate().toString()).toBe('k * ln(|x|)');
    expect(calls).toBe(0);
    // Nor for a constant that reads it.
    ce.declare('d', { isConstant: true, value: ce.symbol('k') });
    const alias = ce.box(['Integrate', ['Multiply', 'd', 'x'], 'x'] as any);
    calls = 0;
    ce.precision = 60;
    expect(alias.evaluate().symbols).toContain('d');
    expect(calls).toBe(0);
  });

  test('the value of a variable is not read', () => {
    // The closed form has no value at `b = 1`, but it has one at `c = 2`.
    const e = run(
      'const c = 2\nlet b = 1\nIntegrate(c*Ln(x - b), Limits(x, 1, 2))'
    );
    expect(e.symbols).toEqual(expect.arrayContaining(['b', 'c']));
    // Nor is the value of the integration variable outside the integral.
    for (const kind of ['let', 'const'])
      expect(
        run(`const c = 2\n${kind} x = 0\nIntegrate(x^(-c), x)`).symbols
      ).toContain('c');
  });
});
