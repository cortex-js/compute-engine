import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

/**
 * A definite integral over a point where the function is infinite, when the
 * position of that point is a constant of the program. The closed form keeps
 * the name of the constant, but the check for a pole between the bounds reads
 * its value: the answer is that of the program written with the number.
 */

const run = (source: string) => executeEpsil(new ComputeEngine(), source).value;

describe('A pole inside a definite integral', () => {
  test.each([
    ['1/(x - 1)^2', 0, 5, '+oo'],
    ['1/x', 1, -1, 'NaN'],
  ] as const)(
    'CE-5315: an unknown bound passed to %s',
    (body, lo, hi, answer) => {
      const f = `f(b) = Integrate(${body}, Limits(x, ${lo}, b))\n`;
      const result = run(f + 'f(c)');
      expect(result.operator).toBe('Integrate');
      expect(result.subs({ c: hi }).evaluate().toString()).toBe(answer);
      expect(run(f + `f(${hi})`).toString()).toBe(answer);
    }
  );

  test.each([
    [2, 4, '+oo'],
    [2, 6, '+oo'],
    [3, 3, 'NaN'],
    [-2, 4, '-oo'],
  ] as const)(
    'CE-5317: denominator %s times a power of order %s',
    (c, n, answer) => {
      const value = run(`Integrate(1/(${c}*(y-1)^${n}), Limits(y,0,2))`);
      expect(value.toString()).toBe(answer);
    }
  );

  test('CE-5317: the repeated root lies outside the interval', () => {
    expect(run('Integrate(1/(2*(y-1)^4), Limits(y,2,3))').toString()).toBe(
      '7/48'
    );
  });
});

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

  // A list of more than 10,000 elements is not written out: the integral is a
  // lazy list, and each element checks its own poles (CE-4825).
  describe('a list of more than 10,000 elements', () => {
    test.each([
      // The witnesses of CE-4825, as written.
      ['At(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5)), 1)', '+oo'],
      [
        'const c = 1..10001\nAt(Integrate(1/(x - c)^2, Limits(x, 0, 5)), 1)',
        '+oo',
      ],
      // No pole between the bounds.
      ['At(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5)), 9)', '5/36'],
      // The variable has a value in the program.
      [
        'let x = 7\nAt(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5)), 1)',
        '+oo',
      ],
      // A list that a function gives, and two lists.
      [
        'At(Integrate(1/(x - Reverse(1..10001))^2, Limits(x, 0, 5)), 10001)',
        '+oo',
      ],
      [
        'At(Integrate(1/(x - (1..10001))^2 + (0..10000)*x, Limits(x, 0, 5)), 6)',
        '190/3',
      ],
      // The list is a factor, and the pole is at a number.
      ['At(Integrate((1..10001)/(x - 1)^2, Limits(x, 0, 5)), 1)', '+oo'],
      // The closed form `-cos(k*x)/k` has no value at the first element.
      ['At(Integrate(Sin((0..10001)*x), Limits(x, 0, Pi)), 1)', '0'],
      // An infinite bound, a bound that is a list, several limits.
      ['At(Integrate((1..10001)*x, Limits(x, 0, +oo)), 1)', '+oo'],
      ['At(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5..10005)), 9)', '+oo'],
      [
        'At(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5), Limits(y, 0, 2)), 9)',
        '5/18',
      ],
      // An element of a tuple, and a numeric value.
      [
        'At(At(Integrate((1/(x - (1..10001))^2, x), Limits(x, 0, 5)), 1), 1)',
        '+oo',
      ],
      ['At(N(Integrate(1/(x - (1..10001))^2, Limits(x, 0, 5))), 1)', '+oo'],
    ])('%s', (source, expected) => {
      expect(run(source).toString()).toBe(expected);
    });

    test('an integral in the integrand', () => {
      const inner = (a: string) =>
        `Integrate(x*Integrate(1/(y - ${a})^2, Limits(y, 0, 5)), Limits(x, 0, 1))`;
      expect(
        run(`let m = ${inner('(1..10001)')}\n[m[1], m[9]]`).toString()
      ).toBe('[+oo,5/72]');
      expect(
        run(
          `f(p) = ${inner('p')}\nlet m = f(1..10001)\n[m[1], m[9]]`
        ).toString()
      ).toBe('[+oo,5/72]');
      // The inner integral reads the outer variable. No element holds the name
      // of the parameter of the lazy list.
      const e = run(
        'At(Integrate(Integrate(1/(x + y + (1..10001))^2, Limits(y, 0, 1)), Limits(x, 0, 1)), 1)'
      );
      expect(e.freeVariables).toEqual([]);
      expect(e.N().re).toBeCloseTo(2 * Math.log(2) - Math.log(3), 10);
    });

    test('an integration variable that has the name of the parameter', () => {
      expect(
        run('At(Integrate(1/(1..10001)^2, Limits(k, 1, 2)), 1)').toString()
      ).toBe('1');
    });

    test('a list in an arm of a conditional', () => {
      expect(
        run('Integrate(If(False, 1..10001, x), Limits(x, 0, 1))').toString()
      ).toBe('1/2');
      // The value is one arm when the condition is known: a number, or a list.
      for (const integrand of [
        'If(b > 3, 1..10001, x)',
        'Which(b > 3, x, (1..10001) > 3, x, True, 0)',
      ])
        expect(run(`Integrate(${integrand}, Limits(x, 0, 1))`).operator).toBe(
          'Integrate'
        );
      const e =
        'Integrate(If(x > 1, 1/(x - (1..10001))^2, 0), Limits(x, 0, 5))';
      expect(run(`At(${e}, 3)`).toString()).toBe('+oo');
      expect(run(`At(${e}, 9)`).toString()).toBe('1/8');
    });

    test.each([
      // A clause that is known to be false is not read.
      [
        'Integrate(Which(False, 1..10001, x > 0, x, True, 0), Limits(x, 0, 1))',
        '1/2',
      ],
      // The condition is a list.
      ['At(Integrate(If((1..10001) > 3, x, 0), Limits(x, 0, 1)), 5)', '1/2'],
      ['At(Integrate(If((1..10001) > 3, x, 0), Limits(x, 0, 1)), 2)', '0'],
      [
        'f(p) = Integrate(If(p > 3, x, 0), Limits(x, 0, 1))\nAt(f(1..10001), 5)',
        '1/2',
      ],
      // The arms of a condition that is not known hold no list.
      [
        'At(Integrate(If(b > 3, 1, 2)/(x + (1..10001))^2, Limits(x, 0, 1)), 1)',
        '1/2 * If(3 < b, 1, 2)',
      ],
    ])('%s', (source, expected) => {
      expect(run(source).toString()).toBe(expected);
    });

    test('a factor of an integrand with a finite integral has one closed form', () => {
      const e = run(
        'const c = 1..10001\nIntegrate(c/(x + 1)^2, Limits(x, 0, 1))'
      );
      expect(e.toString()).toBe('1/2 * c');
      expect(
        run('At(N(Integrate((1..10001)/(x + 1)^2, Limits(x, 0, 1))), 3)').re
      ).toBeCloseTo(1.5, 12);
    });

    test('a list argument of a function', () => {
      const f = 'f(p) = Integrate(1/(x - p)^2, Limits(x, 0, 5))\n';
      expect(run(`${f}At(f(1..10001), 1)`).toString()).toBe('+oo');
      expect(run(`${f}At(f(1..10001), 9)`).toString()).toBe('5/36');
      // The list is also at a bound: `∫₀ᵖ (x - p - 1)⁻² dx`.
      const g = 'g(p) = Integrate(1/(x - p - 1)^2, Limits(x, 0, p))\n';
      expect(run(`${g}At(g(1..10001), 3)`).toString()).toBe('3/4');
    });

    test('the elements do not follow a later assignment of a bound', () => {
      const source =
        'let b = 5\nlet r = Integrate(1/(x - (1..10001))^2, Limits(x, 0, b))\n';
      expect(run(`${source}b = 1/2\nr[1]`).toString()).toBe('+oo');
    });

    test('a factor of a finite integrand has one closed form', () => {
      const e = run('const c = 1..10001\nIntegrate(c*x, Limits(x, 0, 5))');
      expect(e.toString()).toBe('25/2 * c');
      expect(
        run(
          'At(Integrate((1..10001)*x + (1..10001), Limits(x, 0, 2)), 3)'
        ).toString()
      ).toBe('12');
    });

    test('lists of different lengths', () => {
      expect(
        run(
          'Integrate(1/(x - (1..10001))^2 + [1, 2], Limits(x, 0, 5))'
        ).toString()
      ).toMatch(/incompatible-dimensions/);
    });

    test('a list that cannot be split leaves the integral unevaluated', () => {
      for (const source of [
        // The called function receives the whole list.
        'g(t, k) = 1/(t - k)^2\nIntegrate(g(x, 1..10001), Limits(x, 0, 5))',
        // The argument is a formula in the variable of the integral.
        'f(p) = Integrate(p, Limits(x, 0, 5))\nf(1/(x - (1..10001))^2)',
        // The integral of the tuple for each element of the bound.
        'Integrate((1/(x - (1..10001))^2, x), Limits(x, 0, [1, 2]))',
      ])
        expect(run(source).operator).toBe('Integrate');
    });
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
 * A bound that is a list: each element has an integral of its own, which checks
 * its own poles.
 */
describe('CE-4975: A LIST OF BOUNDS WITH A POLE BEFORE SOME OF THEM', () => {
  const integral = (bounds: string) => `Integrate(1/(x - 1)^2, ${bounds})`;

  test.each([
    // The witnesses, as written.
    ['Integrate(1/(x - 1)^2, Limits(x, 0, [1/2, 5]))', '[1,+oo]'],
    ['Integrate(1/(x - 1)^2, Limits(x, 0, 1..10001))[5]', '+oo'],
    // Lists on each side of the lengths where the list becomes a lazy one.
    [integral('Limits(x, 0, 1..4)'), '[+oo,+oo,+oo,+oo]'],
    [`${integral('Limits(x, 0, 1..101)')}[5]`, '+oo'],
    [`${integral('Limits(x, 0, (1..200)/400)')}[100]`, '1/3'],
    // A pole at a bound, reversed bounds, two lists, an infinite bound.
    [integral('Limits(x, 0, [1, 1/2])'), '[+oo,1]'],
    [integral('Limits(x, [1/2, 5], 0)'), '[-1,-oo]'],
    [integral('Limits(x, [0, 2], [1/2, 5])'), '[1,3/4]'],
    [integral('Limits(x, 0, [1/2, +oo])'), '[1,+oo]'],
    [integral('Limits(x, 0, [])'), '[]'],
    // A pole where the function changes sign, and a removable singularity.
    ['Integrate(1/(x - 1), Limits(x, 0, [1/2, 5]))', '[ln(1/2),NaN]'],
    ['Integrate(Ln(x), Limits(x, 0, [1, 2]))', '[-1,-2 + 2ln(2)]'],
    // The witnesses of CE-4921.
    ['Integrate(Ln(2*x), Limits(x, 0, [1, 2]))', '[-1 + ln(2),-2 + 4ln(2)]'],
    ['Integrate(1/x^2, Limits(x, -1, [1, 2]))', '[+oo,+oo]'],
    ['Integrate(1/x, Limits(x, [-1, 1], 2))', '[NaN,ln(2)]'],
    // A matrix, and several limits.
    [integral('Limits(x, 0, [[1/2, 5], [3, 1/4]])'), '[[1,+oo],[+oo,1/3]]'],
    [integral('Limits(x, 0, [1/2, 5]), Limits(y, 0, [1, 2])'), '[1,+oo]'],
    [integral('Limits(y, 0, 1), Limits(x, 0, [1/2, 5])'), '[1,+oo]'],
    [`${integral('Limits(y, 0, 1), Limits(x, 0, 1..10001)')}[5]`, '+oo'],
    // The pole is in a bound of the inner integral.
    [
      'Integrate(1, Limits(x, 0, [1/2, 5]), Limits(y, 0, 1/(x - 1)^2))',
      '[1,+oo]',
    ],
    // A lower bound that is infinite.
    ['Integrate(x*Exp(x), Limits(x, -oo, [0, 1]))', '[-1,0]'],
    [
      'Integrate(x^n, Limits(x, 1, [2, 3]))',
      '[If(n != -1, -1 / (n + 1) + 2^(n + 1) / (n + 1)),If(n != -1, -1 / (n + 1) + 3^(n + 1) / (n + 1))]',
    ],
    // The bound is a name, and the variable has a value in the program.
    [`let b = [1/2, 5]\n${integral('Limits(x, 0, b)')}`, '[1,+oo]'],
    [`let x = 7\n${integral('Limits(x, 0, 1..10001)')}[5]`, '+oo'],
    // The list is an argument of a function.
    [`f(b) = ${integral('Limits(x, 0, b)')}\nf([1/2, 5])`, '[1,+oo]'],
    [`f(b) = ${integral('Limits(x, 0, b)')}\nf(1..10001)[5]`, '+oo'],
    [
      'f(b, p) = Integrate(p/(x - 1)^2, Limits(x, 0, b))\nf([1/2, 5], [1, -2])',
      '[1,-oo]',
    ],
    // The type of the bound does not say that it is a list.
    [`f(b) = ${integral('Limits(x, 0, 2b)')}\nf([1/4, 5])`, '[1,+oo]'],
    [`f(b) = ${integral('Limits(x, 0, b + 1)')}\nf([-1/2, 5])`, '[1,+oo]'],
    [`f(b) = ${integral('Limits(x, 0, 2b)')}\nf(1..101)[5]`, '+oo'],
    [`f(b) = ${integral('Limits(x, 0, 2b)')}\nf(1..10001)[5]`, '+oo'],
    [`(b => ${integral('Limits(x, 0, 2b)')})([1/4, 5])`, '[1,+oo]'],
    [
      `g(b) = 2b\nf(b) = ${integral('Limits(x, 0, g(b))')}\nf([1/4, 5])`,
      '[1,+oo]',
    ],
    [
      `function f(b) {\n  const d = 2b\n  ${integral('Limits(x, 0, d + 0)')}\n}\nf([1/4, 5])`,
      '[1,+oo]',
    ],
    // One bound that is not known, also as an argument.
    [
      `f(b) = ${integral('Limits(x, 0, b)')}\nf([c, 5])`,
      '[int_(0)^(c)((x - 1)^(-2) dx),+oo]',
    ],
    [integral('Limits(x, 0, [b, 5])'), '[int_(0)^(b)((x - 1)^(-2) dx),+oo]'],
    [
      integral('Limits(x, 0, [1, 2]), Limits(y, 0, [1, 2, 3])'),
      'Error("incompatible-dimensions", "3 vs 2")',
    ],
    [
      integral('Limits(x, 1..10001, 2..10003)'),
      'Error("incompatible-dimensions", "10001 vs 10002")',
    ],
  ])('%s', (source, expected) => {
    expect(run(source).toString()).toBe(expected);
  });

  test('the numeric value of the integral at a long range', () => {
    expect(run(`N(${integral('Limits(x, 0, 1..10001)')})[5]`).toString()).toBe(
      '+oo'
    );
    expect(run('N(Integrate(x^2, Limits(x, 0, 1..10001)))[5]').re).toBeCloseTo(
      125 / 3,
      10
    );
  });

  test('an integrand with no pole keeps one closed form for the list', () => {
    expect(run('Integrate(x^2, Limits(x, 0, [1, 2]))').toString()).toBe(
      '[1/3,8/3]'
    );
    // Not an integral for each element of the range.
    const e = run('Integrate(x^2, Limits(x, 0, 1..10001))');
    expect(e.has('Integrate')).toBe(false);
    expect(run('Integrate(x^2, Limits(x, 0, 1..10001))[5]').toString()).toBe(
      '125/3'
    );
  });

  test('an integral with no closed form is a list of integrals', () => {
    const open = 'Integrate(Sqrt(x^2 + 1)/x, Limits(x, 1, ';
    for (const bounds of ['[2, 3]', '2..200']) {
      const value = run(`${open}${bounds}))`);
      expect(value.isIndexedCollection).toBe(true);
      expect(value.at(2)!.evaluate().toString()).toBe(
        run(`${open}3))`).toString()
      );
    }
    // An interval that has a value without a closed form, first or last.
    const e = 'Integrate(Cos(x)/(x^2 + 1), Limits(x, 0, [1, +oo]))';
    expect(run(`${e}[2]`).toString()).toBe('pi / (2e)');
    expect(run(`${e.replace('1, +oo', '+oo, 1')}[1]`).toString()).toBe(
      'pi / (2e)'
    );
    expect(
      run('Integrate(Sqrt(x^2 + 1)/x, Limits(x, 1, [2, 1]))[2]').toString()
    ).toBe('0');
  });

  test('a symmetric interval has a value at each position of the list', () => {
    for (const [bounds, k] of [
      ['[0, 1]', 2],
      ['[1, 0]', 1],
    ])
      expect(
        run(
          `Integrate(Sin(x)/(1 + x^2), Limits(x, -1, ${bounds}))[${k}]`
        ).toString()
      ).toBe('0');
  });

  test('the effect of a bound runs once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('draw', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.box(['Rational', 1, 2]);
      },
    });
    for (const body of [
      ['Power', 'x', 2],
      ['Power', ['Subtract', 'x', 1], -2],
    ])
      for (const bound of [
        ['List', ['draw'], 5],
        ['Multiply', ['draw'], ['Range', 1, 200]],
      ]) {
        calls = 0;
        const e = ['Integrate', body, ['Limits', 'x', 0, bound]] as any;
        expect(ce.box(e).evaluate().operator).not.toBe('Integrate');
        expect(calls).toBe(1);
      }
    // An integral that stays in the list holds the value of the bound.
    const open = [
      'Divide',
      ['Sqrt', ['Add', ['Square', 'x'], 1]],
      ['Add', 'x', 1],
    ];
    for (const bound of [
      ['List', ['draw'], 5],
      ['Multiply', ['draw'], ['Range', 1, 200]],
    ]) {
      calls = 0;
      const e = ['Integrate', open, ['Limits', 'x', 0, bound]] as any;
      const value = ce.box(e).evaluate();
      expect(value.isIndexedCollection).toBe(true);
      expect(value.has('Integrate')).toBe(true);
      expect(value.has('draw')).toBe(false);
      expect(calls).toBe(1);
    }
    // Lists of different lengths.
    calls = 0;
    const pole = ['Power', ['Subtract', 'x', 1], -2];
    const lower = ['Multiply', ['draw'], ['Range', 1, 101]];
    const limits = ['Limits', 'x', lower, ['Range', 1, 102]];
    expect(ce.box(['Integrate', pole, limits] as any).evaluate().operator).toBe(
      'Error'
    );
    expect(calls).toBe(1);
  });

  test('one element of the value does not compute the other bounds', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('bound', {
      signature: '(number) -> number',
      evaluate: ([k]) => {
        calls += 1;
        return k;
      },
    });
    const list = ['Map', ['Function', ['bound', 'k'], 'k'], ['Range', 1, 5000]];
    const pole = ['Power', ['Subtract', 'x', 1], -2];
    const e = ce.box(['Integrate', pole, ['Limits', 'x', 0, list]] as any);
    expect(
      ce
        .box(['At', e, 5] as any)
        .evaluate()
        .toString()
    ).toBe('+oo');
    expect(calls).toBeLessThan(100);
    // Nor does the error for lists of different lengths.
    calls = 0;
    const limits = ['Limits', 'x', list, ['Range', 1, 5001]];
    const error = ce.box(['Integrate', pole, limits] as any).evaluate();
    expect(error.operator).toBe('Error');
    expect(calls).toBeLessThan(100);
  });
});

/**
 * A constant list that holds a symbol with the name of the variable of the
 * integral. That symbol is the one of the program, not the variable.
 */
describe('CE-4823: A CONSTANT LIST THAT HOLDS THE NAME OF THE VARIABLE', () => {
  /** The value of the integral of the first element is not known while `x` has
   * no value: it is an integral that reads the free symbol `x`. */
  const expectOpen = (value: any, second: string) => {
    expect(value.operator).toBe('List');
    expect(value.ops[0].operator).toBe('Integrate');
    expect(value.ops[0].freeVariables).toEqual(['x']);
    expect(value.ops[1].toString()).toBe(second);
  };
  const WITNESS = 'const c = [x, 1]\nIntegrate(1/(x - c)^2, Limits(x, 0, 5))';

  test('the witness', () => {
    expectOpen(run(WITNESS), '+oo');
    expectOpen(run(WITNESS).N(), '+oo');
    expectOpen(
      run('const c = [x, 1]\nN(Integrate(1/(x - c)^2, Limits(x, 0, 5)))'),
      '+oo'
    );
  });

  test('the witness, when the symbol of the list gets a value later', () => {
    const at = (x: number) => {
      const ce = new ComputeEngine();
      const e = executeEpsil(ce, WITNESS).value;
      ce.assign('x', x);
      // The formula keeps its symbols, and `N()` reads their values.
      const value = e.evaluate() as any;
      expect(value.ops[0].operator).toBe('Integrate');
      expect(value.ops[1].toString()).toBe('+oo');
      return e.N() as any;
    };
    expect(at(3).toString()).toBe('[+oo,+oo]');
    // `1/(7 − 5) − 1/7`
    expect(at(7).ops[0].re).toBeCloseTo(5 / 14, 12);
    expect(at(7).ops[1].toString()).toBe('+oo');
  });

  test('the symbol of the list has a value before the integral', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 7);
    ce.declare('c', { isConstant: true, value: ce.box(['List', 'x', 1]) });
    const e = ce.box([
      'Integrate',
      ['Power', ['Subtract', 'x', 'c'], -2],
      ['Limits', 'x', 0, 5],
    ] as any);
    expect(e.evaluate().toString()).toBe('[5/14,+oo]');
    expect((e.N() as any).ops[0].re).toBeCloseTo(5 / 14, 12);
    ce.assign('x', 3);
    expect(e.evaluate().toString()).toBe('[+oo,+oo]');
    expect(e.N().toString()).toBe('[+oo,+oo]');
  });

  test('the witness of N()', () => {
    const source = 'const c = [x + 1, 2]\n';
    const integral = 'Integrate(c*x, Limits(x, 1, 3))';
    expect(run(source + integral).toString()).toBe('[4x + 4,8]');
    const value = run(`${source}N(${integral})`) as any;
    expect(value.ops[0].operator).toBe('Integrate');
    expect(value.ops[0].freeVariables).toEqual(['x']);
    expect(value.ops[1].re).toBeCloseTo(8, 12);
    // A variable that holds the list.
    const variable = run(`let c = [x + 1, 2]\nN(${integral})`) as any;
    expect(variable.ops[0].operator).toBe('Integrate');
    expect(variable.ops[0].freeVariables).toEqual(['x']);
  });

  test.each([
    // Reversed bounds, a list bound, a function of the list.
    ['Integrate(1/(x - c)^2, Limits(x, 5, 0))', '-oo'],
    ['Integrate(1/(x - c)^2, Limits(x, 0, [5, 6]))', '+oo'],
    ['Integrate(1/(x - c), Limits(x, 0, 5))', 'NaN'],
    // A limit that names no variable.
    ['Integrate(x => 1/(x - c)^2, Limits(Nothing, 0, 5))', '+oo'],
    // An integral around the one whose variable has the name.
    [
      'Integrate(Integrate(1/(x - c)^2, Limits(x, 0, 5)), Limits(y, 0, 1))',
      '+oo',
    ],
  ])('const c = [x, 1]; %s', (integral, second) => {
    expectOpen(run(`const c = [x, 1]\n${integral}`), second);
  });

  test('one element of the list', () => {
    expect(
      run(
        'const c = [x, 1]\nIntegrate(1/(x - c[2])^2, Limits(x, 0, 5))'
      ).toString()
    ).toBe('+oo');
  });

  test('the name of the variable of an enclosing integral', () => {
    const e = run(
      'const c = [y, 1]\n' +
        'Integrate(Integrate(1/(x - c)^2, Limits(x, 0, 5)), Limits(y, 0, 1))'
    ) as any;
    expect(e.ops[0].freeVariables).toEqual(['y']);
    expect(e.ops[1].toString()).toBe('+oo');
  });

  test('the new name of the variable is not a name of the program', () => {
    expect(
      run('const c = [x_1, x]\nIntegrate(c*x, Limits(x, 0, 1))').toString()
    ).toBe('[1/2 * "x_1",1/2 * x]');
  });

  test.each([
    // A name that is the whole formula gives its value, in the variable.
    ['[x + 1, 2]', 'Integrate(c, Limits(x, 1, 3))', '[6,4]'],
    ['[x + 1, 2]', 'Integrate(Evaluate(c)*x, Limits(x, 1, 3))', '[38/3,8]'],
    ['[x^2, 2]', 'Integrate(D(c, x)*x, Limits(x, 0, 1))', '[2/3,0]'],
    // The body of a called function reads the variable by name.
    [
      '[x, 1]',
      'g(t) = t*x\nIntegrate(g(x)*c, Limits(x, 0, 1))',
      '[1/3 * x,1/3]',
    ],
    // The argument of a parameter is a part of the formula.
    ['0', 'f(p) = Integrate(p*x, Limits(x, 1, 3))\nf([x + 1, 2])', '[38/3,8]'],
  ])(
    'a symbol that is the variable: const c = %s; %s',
    (value, source, expected) => {
      expect(run(`const c = ${value}\n${source}`).toString()).toBe(expected);
    }
  );

  test.each([
    // The body of `g` reads the variable of the inner integral by name.
    [
      '[x, 1]',
      'g(t) = t*x\nIntegrate(Integrate(g(x)*c, Limits(x, 0, 1)), Limits(y, 0, 1))',
      '[1/3 * x,1/3]',
    ],
    // The body of `f` reads the value of the list, and the written `c` does not.
    [
      '[x, 1]',
      'f(z) = z + c\nIntegrate(f(x) + c, Limits(x, 0, 1))',
      '[x + 1,5/2]',
    ],
  ])(
    'a called function and the list: const c = %s; %s',
    (value, source, expected) => {
      expect(run(`const c = ${value}\n${source}`).toString()).toBe(expected);
    }
  );

  test('an index around an operator whose formula is the list', () => {
    // `Σ k·(k·x)'` is `3k`, where the second `k` is the one of the program.
    const e = run(
      'const c = [k*x, 1]\n' +
        'Integrate(Sum(k*D(c, x), Limits(k, 1, 2))*c, Limits(x, 0, 1))'
    );
    const at = e.subs({ k: 5, x: 7 }).N() as any;
    // `3·5` times `5·7`
    expect(at.ops[0].re).toBeCloseTo(525, 9);
    expect(at.ops[1].re).toBe(0);
  });

  test('the parameter of an inner function literal is kept', () => {
    // The variable of the inner integral is `t`, not the `x` of the list.
    expect(
      run(
        'const c = [x, 1]\nconst d = [y, 1]\n' +
          'Integrate(Integrate(t => c, Limits(Nothing, 0, 1)) + d, Limits(y, 0, 1))'
      ).toString()
    ).toBe('[x + y,2]');
  });

  test.each([
    // The `x` of the list is not the parameter of `x => c`.
    ['[x, 1]', 'Integrate(D(x => c, x)*x*c, Limits(x, 0, 1))', '[0,0]'],
    [
      '[x, 1]',
      'Integrate(Integrate(x => c, Limits(Nothing, 0, 1))*c, Limits(x, 0, 2))',
      '[2x^2,2]',
    ],
    // The index of the sum is also the variable of the derivative.
    [
      '[k^2*x, 1]',
      'Integrate(Sum(D(c, k), Limits(k, 1, 2))*c, Limits(x, 0, 1))',
      '[3x * k^2,0]',
    ],
  ])(
    'an operator over the list, and the list: const c = %s; %s',
    (value, source, expected) => {
      expect(run(`const c = ${value}\n${source}`).toString()).toBe(expected);
    }
  );

  test('N() of a function literal whose body is the list', () => {
    const value = run(
      'const c = [x, 1]\nN(Integrate(x => c, Limits(Nothing, 0, 1)))'
    ) as any;
    expect(value.ops[0].freeVariables).toEqual(['x']);
    expect(value.ops[1].re).toBeCloseTo(1, 12);
  });

  test('N() of an inner integral whose variable cannot be renamed', () => {
    const e = run(
      'const c = [x, 1]\nlet k = 2\ng(t) = t*k*x\n' +
        'q(k) = N(Integrate(Integrate(k*g(x)*c, Limits(x, 0, 1)), Limits(y, 0, 1)))\n' +
        'q(3)'
    );
    // The first element is `2x`, which has no number while `x` has none.
    expect(e.has('Integrate')).toBe(true);
  });

  test('a list that is the formula of an operator and also a coefficient', () => {
    const e = run(
      'const c = [x, 1]\nIntegrate((1 + D(c, x))/(x - c)^2, Limits(x, 0, 5))'
    );
    expectOpen(e, '+oo');
  });

  test.each([
    'const c = [x + 1, 2]\nN(Integrate(Integrate(c*x, Limits(x, 1, 3)), Limits(y, 0, 1)))',
    'let c = [x + 1, 2]\nN(Integrate(Integrate(c*x, Limits(x, 1, 3)), Limits(y, 0, 1)))',
    'const c = (x + 1, 2)\nN(Integrate(c*x, Limits(x, 1, 3)))',
  ])('N() of an inner integral, and of a tuple: %s', (source) => {
    const value = run(source) as any;
    expect(value.ops[0].operator).toBe('Integrate');
    expect(value.ops[0].freeVariables).toEqual(['x']);
    expect(value.ops[1].re).toBeCloseTo(8, 12);
  });

  test('an inner integral of the list alone reads the outer variable', () => {
    // `x` and `y` are the variables: no element is computed with another `y`.
    const e = run(
      'const c = [x + y, 2]\n' +
        'Integrate(Integrate(c, Limits(x, 1, 3)), Limits(y, 0, 1))'
    );
    expect(e.operator).toBe('Integrate');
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

  test.each([
    // The witnesses of CE-4881, as written.
    ['const c = 2\nN(Integrate(1/(x - 1)^c, Limits(x, 1, 2)))', '+oo'],
    ['const c = -1\nN(Integrate(x^c, Limits(x, 0, 1)))', '+oo'],
    ['const c = -1\nIntegrate(x^c, Limits(x, 0, 1))', '+oo'],
    // A constant that reads another constant.
    [
      'const d = -2\nconst c = d + 1\nN(Integrate(x^c, Limits(x, 0, 1)))',
      '+oo',
    ],
    // The integrand is a call.
    ['const c = -1\nf(x) = x^c\nN(Integrate(f(x), Limits(x, 0, 1)))', '+oo'],
    // A variable is not a constant: the integral keeps its name and condition.
    ['let c = -1\nN(Integrate(x^c, Limits(x, 0, 1)))', '+oo'],
    [
      'let c = -1\nIntegrate(x^c, Limits(x, 0, 1))',
      'If(0 < c + 1, 1 / (c + 1))',
    ],
  ])('CE-4881: %s', (source, expected) => {
    expect(run(source).toString()).toBe(expected);
  });

  test.each([
    ['-1', 'Integrate(x^c, Limits(x, 1, 0))', '-oo'],
    ['-1', 'Integrate(x^c, Limits(x, -1, 1))', 'NaN'],
    ['-1', 'Integrate(x^c, Limits(x, 0, +oo))', '+oo'],
    ['-1', 'Integrate(x^c, Limits(x, 0, [1, 2]))', '[+oo,+oo]'],
    ['[-1, -2]', 'Integrate(x^c, Limits(x, 0, 1))', '[+oo,+oo]'],
    ['-1', 'Integrate(x^c, Limits(x, 0, 1), Limits(y, 0, 1))', '+oo'],
  ])(
    'CE-4881: with and without N, const c = %s; %s',
    (value, integral, expected) => {
      for (const e of [integral, `N(${integral})`]) {
        expect(run(`const c = ${value}\n${e}`).toString()).toBe(expected);
        expect(written(value, e)).toBe(expected);
      }
    }
  );

  test('CE-4881: an integral with a closed form only for the value of the constant', () => {
    for (const [value, integral, expected] of [
      ['1', 'Integrate(Sin(x)/x^c, Limits(x, 0, +oo))', '1/2 * pi'],
      ['1', 'Integrate(x^c*Exp(x), x)', 'x * e^x - e^x'],
      // The integral with no closed form is a part of the result.
      ['1', 'Integrate(2*x^c*Exp(x), x)', '2x * e^x - 2e^x'],
      ['1', 'Integrate(x + x^c*Exp(x), x)', '1/2 * x^2 + x * e^x - e^x'],
    ]) {
      expect(run(`const c = ${value}\n${integral}`).toString()).toBe(expected);
      expect(written(value, integral)).toBe(expected);
    }
    // An element with a closed form keeps the name.
    for (const [open, separator, close] of ['[,]', ['(', ', ', ')']])
      expect(
        run(
          `const c = 1\nIntegrate(${open}2*x^c*Exp(x), c*x${close}, x)`
        ).toString()
      ).toBe(`${open}2x * e^x - 2e^x${separator}1/2 * c * x^2${close}`);
    // With no closed form for the value either, the name stays.
    const open = run(
      'const c = -1\nIntegrate(x^c*Exp(Sin(x)), Limits(x, 1, 2))'
    );
    expect(open.operator).toBe('Integrate');
    expect(open.symbols).toContain('c');
  });

  test('CE-4881: an integral inside the search keeps the name of the constant', () => {
    // The search computes other integrals with no closed form of their own. The
    // value of the constant in one of them gave `cos(r)^(1 + k) - k·…`.
    expect(run('const k = 3\nIntegrate(Cos(r)^k*Sin(r), r)').toString()).toBe(
      '-(cos(r)^(1 + k)) / (1 + k)'
    );
    expect(
      run('const k = 3\nIntegrate(Sin(r)^k*Cos(r), Limits(r, 0, 1))').toString()
    ).toBe('sin(1)^(1 + k) / (1 + k)');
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

/**
 * A constant or a variable that holds a formula in a symbol with the name of
 * the variable of the integral. That symbol is the one of the program, so the
 * check for a pole gives the answer that it gives with another name.
 */
describe('CE-4829: A FORMULA THAT HOLDS THE NAME OF THE VARIABLE', () => {
  const inverseSquare = (c: string, a: string, b: string) =>
    `Integrate(1/${c}^2, Limits(x, ${a}, ${b}))`;

  test('the witnesses', () => {
    const e = run(
      'const c = x + 1\nIntegrate(1/(x - c)^2, Limits(x, 0, 3))'
    ) as any;
    expect(e.operator).toBe('Integrate');
    expect(e.symbols).toContain('c');
    expect(
      run('const c = x + 1\nIntegrate(1/c^2, Limits(x, -3, 3))').toString()
    ).toBe('6 / c^2');
  });

  test('the witness of N(), for a variable and for a constant', () => {
    const at = (integral: string, x: number, isConstant: boolean) => {
      const ce = new ComputeEngine();
      if (isConstant)
        ce.declare('c', { isConstant: true, value: ce.parse('x+1') });
      else ce.assign('c', ce.parse('x+1'));
      ce.assign('x', x);
      return executeEpsil(ce, integral).value;
    };
    for (const isConstant of [false, true]) {
      const inside = inverseSquare('c', '-3', '3');
      expect(at(inside, 1, isConstant).toString()).toBe('6 / c^2');
      expect(at(inside, 1, isConstant).N().re).toBeCloseTo(3 / 2, 12);
      const ce = new ComputeEngine();
      if (isConstant)
        ce.declare('c', { isConstant: true, value: ce.parse('x+1') });
      else ce.assign('c', ce.parse('x+1'));
      ce.assign('x', 1);
      const N = (body: any, lower: number) =>
        ce.box(['Integrate', body, ['Limits', 'x', lower, 3]]).N();
      expect(N(['Divide', 1, ['Power', 'c', 2]], -3).re).toBeCloseTo(1.5, 12);
      // The pole is at `x = 2`, the value of `c`.
      const pole = ['Power', ['Subtract', 'x', 'c'], -2];
      expect(N(pole, 0).toString()).toBe('+oo');
      // With `c = 10`, the pole is outside the interval.
      ce.assign('x', 9);
      expect(N(pole, 0).re).toBeCloseTo(1 / 7 - 1 / 10, 12);
    }
  });

  test.each([
    // The sign of the constant is not known.
    ['const c = x + 1', 'Integrate(c/x^2, Limits(x, -1, 3))'],
    ['const c = x + 1', 'Integrate(Tan(x - c), Limits(x, 0, 3))'],
    ['const b = x + 1\nconst c = b + 1', inverseSquare('(x - c)', '0', '3')],
    // The variable of an enclosing integral, nested or in several limits.
    [
      'const c = y + 1',
      `Integrate(${inverseSquare('(x - c)', '0', '3')}, Limits(y, 5, 6))`,
    ],
    [
      'const c = y + 1',
      'Integrate(1/(x - c)^2, Limits(y, 5, 6), Limits(x, 0, 3))',
    ],
  ])('%s; %s stays unevaluated', (declaration, integral) => {
    expect(run(`${declaration}\n${integral}`).operator).toBe('Integrate');
  });

  test('two constants that read the same symbol', () => {
    // `c - d` is the number -1.
    expect(
      run(
        'const c = x + 1\nconst d = x + 2\nIntegrate(1/(c - d)^2, Limits(x, 0, 3))'
      ).toString()
    ).toBe('3 / (c - d)^2');
  });

  test('the declared type and the facts of the symbol prove the pole outside', () => {
    const closed = '-1 / c - 1 / (3 - c)';
    const integral = `const c = x + 1\n${inverseSquare('(x - c)', '0', '3')}`;
    expect(run(`let x: real<5..>\n${integral}`).toString()).toBe(closed);
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assume(ce.parse('x > 5'));
    expect(executeEpsil(ce, integral).value.toString()).toBe(closed);
  });

  test('N() of several limits, and of a name read through another one', () => {
    const N = (names: Record<string, string>, integral: any) => {
      const ce = new ComputeEngine();
      for (const [name, value] of Object.entries(names))
        ce.assign(name, ce.parse(value));
      return ce.box(integral).N();
    };
    const several = (body: any) => [
      'Integrate',
      body,
      ['Limits', 'y', -3, 3],
      ['Limits', 'x', 0, 1],
    ];
    expect(N({ c: 'y+1', y: '1' }, several(['Power', 'c', -2])).re).toBeCloseTo(
      1.5,
      10
    );
    expect(N({ c: 'x+1', x: '1' }, several(['Add', 'c', 'x'])).re).toBeCloseTo(
      15,
      10
    );
    // A variable with no value: there is no number.
    expect(N({ c: 'y+1' }, several(['Power', 'c', -2])).operator).toBe(
      'Integrate'
    );
    const pole = [
      'Integrate',
      ['Power', ['Subtract', 'x', 'c'], -2],
      ['Limits', 'x', 0, 3],
    ];
    expect(N({ d: 'x+1', c: 'd+1', x: '0' }, pole).toString()).toBe('+oo');
    expect(N({ c: 'd+1', d: 'x+1', x: '9' }, pole).re).toBeCloseTo(
      1 / 8 - 1 / 11,
      10
    );
  });

  test('constants that read each other have no known value', () => {
    for (const [c, d] of [
      ['d+x+1', 'c+1'],
      ['d^2+d+x', 'c+x'],
      ['c+x+1', '1'],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('c', { isConstant: true, value: ce.parse(c) });
      ce.declare('d', { isConstant: true, value: ce.parse(d) });
      const integral = 'Integrate(1/(x - c)^2, Limits(x, 0, 3))';
      expect(executeEpsil(ce, integral).value.operator).toBe('Integrate');
    }
  });

  test('a long chain of constants that ends at the symbol', () => {
    const ce = new ComputeEngine();
    ce.declare('a_0', { isConstant: true, value: ce.parse('x+1') });
    for (let i = 1; i < 150; i++)
      ce.declare(`a_${i}`, {
        isConstant: true,
        value: ce.box(['Add', `a_${i - 1}`, 0]),
      });
    const pole = ['Power', ['Subtract', 'x', 'a_149'], -2];
    const e = ce.box(['Integrate', pole, ['Limits', 'x', 0, 3]] as any);
    expect(e.evaluate().operator).toBe('Integrate');
  });

  test('a name that HoldValues holds has no value in the check', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { isConstant: true, value: ce.parse('x+1') });
    ce.assign('x', 1);
    const integral = [
      'Integrate',
      ['Power', ['Subtract', 'x', 'c'], -2],
      ['Limits', 'x', 0, 3],
    ];
    expect(
      ce
        .box(integral as any)
        .evaluate()
        .toString()
    ).toBe('+oo');
    const held = ce.box(['HoldValues', integral, ['List', 'x']] as any);
    expect(held.evaluate().operator).toBe('Integrate');
  });

  test('the check does not read a variable of the program by a name of its own', () => {
    const ce = new ComputeEngine();
    ce.assign('ProgramVariable_x', 1);
    ce.declare('c', { isConstant: true, value: ce.parse('x+1') });
    const integral = 'Integrate(1/(x - c)^2, Limits(x, 0, 3))';
    expect(executeEpsil(ce, integral).value.operator).toBe('Integrate');
  });

  test('a formula that is the integrand, or an argument, reads the variable', () => {
    expect(
      run('const c = 1/x^2\nIntegrate(c, Limits(x, -1, 1))').toString()
    ).toBe('+oo');
    expect(
      run(`f(p) = ${inverseSquare('p', '-3', '3')}\nf(x + 1)`).toString()
    ).toBe('+oo');
  });
});

/** The same rule for a loop index and for a local: their names do not leave
 * their scope, so the closed form is read at their values. */
describe('CE-4619: A CLOSED FORM WITH NO VALUE AT A LOOP INDEX OR A LOCAL', () => {
  test.each([
    // The witnesses of CE-4619, as written.
    ['[integrate(cos(k*r), r) for k in 0..1]', '[r,sin(r)]'],
    ['[integrate(exp(k*r), r) for k in 0..1]', '[r,e^r]'],
    ['function f() { let k = 0; integrate(cos(k*r), r) }\nf()', 'r'],
    ['function a(k) { integrate(cos(k*r), r) }\na(0)', 'r'],
    [
      '[integrate(sin(r)^k, r) for k in 1..2]',
      '[-cos(r),1/2 * r - 1/4 * sin(2r)]',
    ],
    [
      '[integrate(tan(r)^k, r) for k in 1..3]',
      '[ln(|sec(r)|),-r + tan(r),1/2 * tan(r)^2 - ln(|sec(r)|)]',
    ],
    // The integral is a part of the element, or has bounds.
    ['[2*integrate(cos(k*r), r) + 1 for k in 0..1]', '[2r + 1,2sin(r) + 1]'],
    ['[integrate(cos(k*r), (r, 0, 1)) for k in 0..1]', '[1,sin(1)]'],
    ['[integrate(r^k, r) for k in -1..1]', '[ln(|r|),r,1/2 * r^2]'],
    ['[integrate(r^k, (r, 1, 2)) for k in -1..1]', '[ln(2),1,3/2]'],
    ['[integrate(1/(r^2 + k), r) for k in 0..1]', '[-1 / r,arctan(r)]'],
    [
      '[integrate([cos(k*r), r^k], r) for k in 0..1]',
      '[[r,r],[sin(r),1/2 * r^2]]',
    ],
    // Each element has its own value, in every order.
    ['[integrate(cos(k*r), r) for k in [0, 1, 0]]', '[r,sin(r),r]'],
    // The integration variable or the index is also a variable of the program.
    ['let r = 3\n[integrate(cos(k*r), r) for k in 0..1]', '[r,sin(r)]'],
    ['let k = 5\n[integrate(cos(k*r), r) for k in 0..1]', '[r,sin(r)]'],
    // A local that holds a list, that is computed, or that changes later.
    [
      'function f() { let v = [0, 1]; integrate(cos(v*r), r) }\nf()',
      '[r,sin(r)]',
    ],
    ['function f(n) { let k = n - 1; integrate(cos(k*r), r) }\nf(1)', 'r'],
    [
      'function f() { let k = 0; let s = integrate(cos(k*r), r); k = 2; s }\nf()',
      'r',
    ],
    ['function f() { let k = 0; z => integrate(cos(k*r), r) }\nf()(1)', 'r'],
    // The value of the index makes a product by zero in the integrand.
    ['[integrate(r*sin(k*r), r) for k in 0..1]', '[0,-r * cos(r) + sin(r)]'],
    ['[integrate((k*r + 1)^2, r) for k in 0..1]', '[r,1/3 * (r + 1)^3]'],
  ])('%s', (source, expected) => {
    expect(run(source).toString()).toBe(expected);
  });

  test.each([
    ['integrate(r*sin(0*r), r)', '0'],
    ['integrate((0*r + 1)^2, r)', 'r'],
    ['const c = 0\nintegrate(r*sin(c*r), r)', '0'],
  ])('a product by zero in the integrand: %s', (source, expected) => {
    expect(run(source).toString()).toBe(expected);
  });

  test('a product by an inexact zero stays inexact', () => {
    const integral = (zero: number | object) => {
      const ce = new ComputeEngine();
      const product = ['Multiply', zero, 'r'];
      return ce
        .box(['Integrate', ['Add', product, 'a'], ['Limits', 'r', 0, 1]] as any)
        .subs({ a: 1 })
        .evaluate();
    };
    expect(integral(0).isExact).toBe(true);
    expect(integral({ num: '0.0' }).isExact).toBe(false);
  });

  test('a variable of the program keeps its name', () => {
    expect(run('let k = 0\nintegrate(cos(k*r), r)').toString()).toBe(
      'sin(k * r) / k'
    );
  });

  test('the variable of an operator around the integral is not replaced', () => {
    // With 0 in place of `k`, the derivative of `r` would be 0. The value is
    // `r^2 / 2`, which the closed form does not give.
    const e = run(
      'function f() { let k = 0; D(integrate(exp(k*r), r), k) }\nf()'
    );
    expect(e.toString()).not.toBe('0');
    expect(
      run(
        'function f() { let k = 0; limit(integrate(exp(k*r), (r, 0, 1)), k, 1) }\nf()'
      ).N().re
    ).toBeCloseTo(Math.E - 1, 12);
  });

  test('an index with no finite value is not put in the integrand', () => {
    expect(run('[integrate(k*r, r) for k in [NaN, 1]]').toString()).toBe(
      '[NaN,1/2 * r^2]'
    );
  });
});
