import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import { engine, expressionError } from '../../utils';

function evaluate(expr: string): string {
  return engine.parse(expr).evaluate().toString();
}

describe('POLYNOMIALS', () => {
  test('Univariate', () => {
    expect(expressionError('6x+2+3x^5')).toMatchInlineSnapshot(`[]`);
    expect(expressionError('6x+2+q+\\sqrt{2}x^3+c+3x^5')).toMatchInlineSnapshot(
      `[]`
    );
  });
  test('Multivariate', () => {
    expect(expressionError('y^4x^2+ 6x+2+3y^7x^5')).toMatchInlineSnapshot(`[]`);
  });
});

describe('POLYNOMIAL DEGREE', () => {
  test('constant', () =>
    expect(
      evaluate('\\operatorname{PolynomialDegree}(5, x)')
    ).toMatchInlineSnapshot(`0`));

  test('linear', () =>
    expect(
      evaluate('\\operatorname{PolynomialDegree}(3x + 1, x)')
    ).toMatchInlineSnapshot(`1`));

  test('quadratic', () =>
    expect(
      evaluate('\\operatorname{PolynomialDegree}(x^2 + 2x + 1, x)')
    ).toMatchInlineSnapshot(`2`));

  test('cubic', () =>
    expect(
      evaluate('\\operatorname{PolynomialDegree}(x^3 + 2x + 1, x)')
    ).toMatchInlineSnapshot(`3`));
});

describe('COEFFICIENT LIST', () => {
  test('linear', () =>
    expect(
      evaluate('\\operatorname{CoefficientList}(3x + 1, x)')
    ).toMatchInlineSnapshot(`[3,1]`));

  test('quadratic', () =>
    expect(
      evaluate('\\operatorname{CoefficientList}(x^2 + 2x + 1, x)')
    ).toMatchInlineSnapshot(`[1,2,1]`));

  test('cubic with missing term', () =>
    expect(
      evaluate('\\operatorname{CoefficientList}(x^3 + 2x + 1, x)')
    ).toMatchInlineSnapshot(`[1,0,2,1]`));
});

describe('POLYNOMIAL DIVISION', () => {
  test('quotient: x³ - 1 by x - 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialQuotient}(x^3 - 1, x - 1, x)')
    ).toMatchInlineSnapshot(`x^2 + x + 1`));

  test('remainder: x³ - 1 by x - 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialRemainder}(x^3 - 1, x - 1, x)')
    ).toMatchInlineSnapshot(`0`));

  test('quotient: x³ + 2x + 1 by x + 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialQuotient}(x^3 + 2x + 1, x + 1, x)')
    ).toMatchInlineSnapshot(`x^2 - x + 3`));

  test('remainder: x³ + 2x + 1 by x + 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialRemainder}(x^3 + 2x + 1, x + 1, x)')
    ).toMatchInlineSnapshot(`-2`));
});

describe('POLYNOMIAL GCD', () => {
  test('x² - 1 and x - 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialGCD}(x^2 - 1, x - 1, x)')
    ).toMatchInlineSnapshot(`x - 1`));

  test('x³ - 1 and x² - 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialGCD}(x^3 - 1, x^2 - 1, x)')
    ).toMatchInlineSnapshot(`x - 1`));

  test('x² + 3x + 2 and x + 1', () =>
    expect(
      evaluate('\\operatorname{PolynomialGCD}(x^2 + 3x + 2, x + 1, x)')
    ).toMatchInlineSnapshot(`x + 1`));

  // CE-2052: the Euclidean pass gives up on symbolic coefficients; the
  // multivariate GCD finds the common factor.
  test('(x + y + 1)³(x - y) and (x + y + 1)²(x + 2y)', () =>
    expect(
      evaluate(
        '\\operatorname{PolynomialGCD}(\\operatorname{Expand}((x+y+1)^3(x-y)), \\operatorname{Expand}((x+y+1)^2(x+2y)), x)'
      )
    ).toMatchInlineSnapshot(`x^2 + y^2 + 2x * y + 2x + 2y + 1`));

  test('(x + y + z)(x - z) and (x + y + z)(y + 2z), in y', () =>
    expect(
      evaluate(
        '\\operatorname{PolynomialGCD}(\\operatorname{Expand}((x+y+z)(x-z)), \\operatorname{Expand}((x+y+z)(y+2z)), y)'
      )
    ).toMatchInlineSnapshot(`x + y + z`));

  test('the result is monic in the variable', () =>
    expect(
      evaluate(
        '\\operatorname{PolynomialGCD}(\\operatorname{Expand}((xy+1)^2(x-y)), \\operatorname{Expand}((xy+1)(x+2y)), x)'
      )
    ).toMatchInlineSnapshot(`x + 1 / y`));

  test('a common factor without the variable is a unit', () =>
    expect(
      evaluate('\\operatorname{PolynomialGCD}(x y, y^2, x)')
    ).toMatchInlineSnapshot(`1`));

  // CE-2445: an operand with a product of sums inside a sum is expanded at
  // every level before its coefficients are read; it is not the zero
  // polynomial. At a = -b the first operand is -b, so a + b does not divide it.
  test('a product of sums inside a sum, coprime', () => {
    expect(
      evaluate('\\operatorname{PolynomialGCD}((a+b)((a+b)a+b)+a, (a+b)^3, a)')
    ).toMatchInlineSnapshot(`1`);
    expect(
      evaluate('\\operatorname{PolynomialGCD}((a+b)^3, (a+b)((a+b)a+b)+a, a)')
    ).toMatchInlineSnapshot(`1`);
  });

  test('a product of sums inside a sum, with a common factor', () =>
    expect(
      evaluate(
        '\\operatorname{PolynomialGCD}((x+1)((x+1)x+x+1)+x+1, (x+1)^3, x)'
      )
    ).toMatchInlineSnapshot(`x + 1`));

  test('the zero polynomial and a product of sums inside a sum', () =>
    expect(
      evaluate('\\operatorname{PolynomialGCD}(0, (x+1)((x+1)x+x+1)+x+1, x)')
    ).toMatchInlineSnapshot(`x^3 + 3x^2 + 4x + 2`));

  describe('an operand that is not a polynomial in the variable (CE-4487)', () => {
    const run = (source: string) => {
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(diagnostics).toEqual([]);
      return value.toString();
    };

    test('the call stays unevaluated, as PolynomialDegree does', () =>
      expect(
        run(
          '[polynomialGCD(x * sin(x), x^2 + x, x), polynomialGCD(f(x) * x, x^2 + x, x), polynomialDegree(x * sin(x), x)]'
        )
      ).toBe(
        '[PolynomialGCD(x * sin(x), x^2 + x, x),PolynomialGCD(f(x) * x, x^2 + x, x),PolynomialDegree(x * sin(x), x)]'
      ));

    test.each([
      'polynomialGCD(x^2 + x, x * sin(x), x)',
      'polynomialGCD(x * sin(x), x^2 + x)',
      'polynomialGCD(sin(x), x^2 + x, x)',
      'polynomialGCD(1 / x, x, x)',
      'polynomialGCD(x * 2^x, x, x)',
      'polynomialGCD(x * sqrt(x), x, x)',
    ])('%s', (source) => expect(run(source)).toMatch(/^PolynomialGCD\(/));

    test('a function of another variable is a coefficient', () => {
      expect(run('polynomialGCD(x * sin(y), x^2 + x, x)')).toBe('x');
      expect(run('polynomialGCD(x * f(y), x + 1, x)')).toBe('1');
    });
  });
});

describe('RESULTANT', () => {
  test('common factor → 0 (x² - 1, x - 1)', () =>
    expect(
      evaluate('\\operatorname{Resultant}(x^2 - 1, x - 1, x)')
    ).toMatchInlineSnapshot(`0`));

  test('coprime linear factors (x - 2, x - 3)', () =>
    expect(
      evaluate('\\operatorname{Resultant}(x - 2, x - 3, x)')
    ).toMatchInlineSnapshot(`-1`));

  test('x² + 1 and x² - 1 → 4', () =>
    expect(
      evaluate('\\operatorname{Resultant}(x^2 + 1, x^2 - 1, x)')
    ).toMatchInlineSnapshot(`4`));

  test('against a constant: Res(x² + 1, 7) → 7² = 49', () =>
    expect(
      evaluate('\\operatorname{Resultant}(x^2 + 1, 7, x)')
    ).toMatchInlineSnapshot(`49`));

  test('two constants → 1', () =>
    expect(
      evaluate('\\operatorname{Resultant}(5, 3, x)')
    ).toMatchInlineSnapshot(`1`));

  test('Wester: shared (x + 1) factor → 0', () =>
    expect(
      evaluate(
        '\\operatorname{Resultant}(3x^4 + 3x^3 + x^2 - x - 2, x^3 - 3x^2 + x + 5, x)'
      )
    ).toMatchInlineSnapshot(`0`));

  test('symbolic coefficients: Res(x² + a, x + b) → a + b²', () =>
    expect(
      evaluate('\\operatorname{Resultant}(x^2 + a, x + b, x)')
    ).toMatchInlineSnapshot(`b^2 + a`));

  test('swap carries the (-1)^(mn) sign for odd m·n', () => {
    // Res(x³ - 2, x - 1) = (x³-2 at x=1) = -1 ... times (-1)^3 = 1
    expect(
      evaluate('\\operatorname{Resultant}(x^3 - 2, x - 1, x)')
    ).toMatchInlineSnapshot(`1`);
    // Reversing the arguments flips the sign (m·n = 3 is odd).
    expect(
      evaluate('\\operatorname{Resultant}(x - 1, x^3 - 2, x)')
    ).toMatchInlineSnapshot(`-1`);
  });

  test('multiplicativity: Res(A·B, C) = Res(A,C)·Res(B,C)', () => {
    const A = 'x^2 + 1';
    const B = 'x - 3';
    const C = '2x^2 - x + 4';
    const lhs = engine
      .expr([
        'Resultant',
        engine.parse(`(${A})(${B})`).evaluate(),
        engine.parse(C),
        'x',
      ])
      .evaluate();
    const rhs = engine
      .expr(['Resultant', engine.parse(A), engine.parse(C), 'x'])
      .evaluate()
      .mul(
        engine
          .expr(['Resultant', engine.parse(B), engine.parse(C), 'x'])
          .evaluate()
      );
    expect(lhs.isSame(rhs)).toBe(true);
  });

  test('non-polynomial argument stays unevaluated', () => {
    const result = engine
      .parse('\\operatorname{Resultant}(\\sin x, x - 1, x)')
      .evaluate();
    expect(result.toString()).toContain('Resultant');
  });
});

describe('CANCEL COMMON FACTORS', () => {
  test('(x² - 1)/(x - 1)', () =>
    expect(
      evaluate('\\operatorname{Cancel}(\\frac{x^2 - 1}{x - 1}, x)')
    ).toMatchInlineSnapshot(`x + 1`));

  test('(x + 1)/(x² + 3x + 2)', () =>
    expect(
      evaluate('\\operatorname{Cancel}(\\frac{x + 1}{x^2 + 3x + 2}, x)')
    ).toMatchInlineSnapshot(`1 / (x + 2)`));

  test('(x³ - x)/(x² - 1)', () =>
    expect(
      evaluate('\\operatorname{Cancel}(\\frac{x^3 - x}{x^2 - 1}, x)')
    ).toMatchInlineSnapshot(`x`));
});

// CE-3942: the common factor `k r^2 - 1` does not hold the other symbols, and
// it cancels whatever their names are.
describe('CANCEL A COMMON FACTOR WHATEVER THE NAMES OF THE SYMBOLS', () => {
  test('the witness of CE-3942 as written, in Epsil', () => {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = executeEpsil(
      engine,
      `print(simplify((q * w - q * w * k * r^2) / (1 - k * r^2)^2))
print(simplify((b * w - b * w * k * r^2) / (1 - k * r^2)^2))
print(simplify((q - q * k * r^2) / (1 - k * r^2)^2))
print(simplify((b - b * k * r^2) / (1 - k * r^2)^2))`
    );
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual([
      '-(q * w) / (k * r^2 - 1)',
      '-(b * w) / (k * r^2 - 1)',
      '-q / (k * r^2 - 1)',
      '-b / (k * r^2 - 1)',
    ]);
  });

  test.each([
    ['\\frac{Vx-Vy}{x^2-y^2}', '\\frac{V}{x+y}'],
    // The rational coefficients of the two operands are kept.
    ['\\frac{\\frac12Vx-\\frac13Vy}{(3x-2y)^2}', '\\frac{V}{6(3x-2y)}'],
    // The leading coefficient of the common factor holds a symbol.
    ['\\frac{Vkx-x-Vky+y}{(Vk-1)^2}', '\\frac{x-y}{Vk-1}'],
  ])('%s', (latex, expected) => {
    const engine = new ComputeEngine();
    for (const name of ['a', 'q', 'z']) {
      const result = engine.parse(latex.replaceAll('V', name)).simplify();
      const target = engine.parse(expected.replaceAll('V', name));
      expect(result.toString()).toBe(target.toString());
    }
  });

  // Matrices do not commute, and a list has a length.
  test.each(['Cancel', 'Together'])(
    '%s with matrices or a list',
    (operator) => {
      const engine = new ComputeEngine();
      engine.declare('A', 'matrix<real^(2x2)>');
      engine.declare('B', 'matrix<real^(2x2)>');
      engine.declare('L', 'list<real>');
      const quotients = [
        '\\frac{BAx-BAy}{x^2-y^2}',
        '\\frac{ABx-BAy}{x^2-y^2}',
        '\\frac{Lx-Ly}{Lx+Ly}',
      ].map((latex) => engine.parse(latex));
      const results = quotients.map((quotient) =>
        engine
          .function(operator, [
            quotient,
            ...(operator === 'Cancel' ? [engine.symbol('x')] : []),
          ])
          .evaluate()
      );

      engine.assign(
        'A',
        engine.parse('\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}')
      );
      engine.assign(
        'B',
        engine.parse('\\begin{pmatrix}0&1\\\\1&0\\end{pmatrix}')
      );
      engine.assign('L', engine.box(['List', 1, 2, 3]));
      engine.assign({ x: 5, y: 2 });
      expect(results.map((e) => e.evaluate().toString())).toEqual([
        '[[3/7,4/7],[1/7,2/7]]',
        '[[4/21,-1/7],[6/7,11/21]]',
        '[3/7,3/7,3/7]',
      ]);
    }
  );

  // One symbol that may be a matrix commutes with the scalars.
  test('one symbol of type any', () => {
    const engine = new ComputeEngine();
    engine.declare('v', 'any');
    const quotient = engine.parse('\\frac{v-vkr^2}{(1-kr^2)^2}');
    expect(quotient.simplify().toString()).toBe('-v / (k * r^2 - 1)');
    expect(
      engine
        .function('PolynomialGCD', [
          engine.parse('vx-v'),
          engine.parse('x^2-1'),
          engine.symbol('x'),
        ])
        .evaluate()
        .toString()
    ).toBe('x - 1');
  });

  // No term multiplies the two symbols, so no order can be lost.
  test('two symbols of type any', () => {
    const engine = new ComputeEngine();
    engine.declare('v', 'any');
    engine.declare('w', 'any');
    const x = engine.symbol('x');
    const [a, b] = [engine.parse('vx-v'), engine.parse('wx-w')];
    expect(
      engine.function('PolynomialGCD', [a, b, x]).evaluate().toString()
    ).toBe('x - 1');
    expect(
      engine
        .function('Cancel', [a.div(b), x])
        .evaluate()
        .toString()
    ).toBe('v / w');
  });

  test('the result keeps the bindings of the symbols of the quotient', () => {
    const engine = new ComputeEngine();
    const names = ['b', 'w', 'k', 'r'];
    for (const name of names) engine.declare(name, 'real');
    const quotient = engine.parse('\\frac{bw-bwkr^2}{(1-kr^2)^2}');

    engine.pushScope();
    for (const name of names) engine.declare(name, 'real');
    const result = quotient.simplify();
    for (const name of names) engine.assign(name, 100);
    engine.popScope();

    engine.assign({ b: 3, w: 2, k: 5, r: 7 });
    expect(result.evaluate().toString()).toBe('-3/122');
  });
});

describe('POLYNOMIAL CONSTRUCTOR', () => {
  test('cubic from coefficients', () =>
    expect(
      evaluate('\\operatorname{Polynomial}([1, 0, 2, 1], x)')
    ).toMatchInlineSnapshot(`x^3 + 2x + 1`));

  test('quadratic from coefficients', () =>
    expect(
      evaluate('\\operatorname{Polynomial}([3, -1, 5], x)')
    ).toMatchInlineSnapshot(`3x^2 - x + 5`));

  test('constant polynomial', () =>
    expect(
      evaluate('\\operatorname{Polynomial}([7], x)')
    ).toMatchInlineSnapshot(`7`));

  test('linear polynomial', () =>
    expect(
      evaluate('\\operatorname{Polynomial}([2, 3], x)')
    ).toMatchInlineSnapshot(`2x + 3`));

  test('round-trip with CoefficientList', () => {
    const expr = engine.parse('x^3 + 2x + 1');
    const coeffs = expr.polynomialCoefficients('x');
    const reconstructed = engine
      .expr(['Polynomial', ['List', ...coeffs!.map((c) => c.json)], 'x'])
      .evaluate();
    expect(reconstructed.isSame(expr)).toBe(true);
  });
});

describe('DISCRIMINANT', () => {
  test('quadratic x² + 2x + 1 (perfect square)', () =>
    expect(
      evaluate('\\operatorname{Discriminant}(x^2 + 2x + 1, x)')
    ).toMatchInlineSnapshot(`0`));

  test('quadratic x² - 5x + 6 (two roots)', () =>
    expect(
      evaluate('\\operatorname{Discriminant}(x^2 - 5x + 6, x)')
    ).toMatchInlineSnapshot(`1`));

  test('quadratic x² + 1 (no real roots)', () =>
    expect(
      evaluate('\\operatorname{Discriminant}(x^2 + 1, x)')
    ).toMatchInlineSnapshot(`-4`));

  test('quadratic 2x² + 3x - 2', () =>
    expect(
      evaluate('\\operatorname{Discriminant}(2x^2 + 3x - 2, x)')
    ).toMatchInlineSnapshot(`25`));

  test('cubic x³ - 6x² + 11x - 6 (three distinct roots)', () => {
    // (x-1)(x-2)(x-3), discriminant = 4
    const result = engine
      .parse('\\operatorname{Discriminant}(x^3 - 6x^2 + 11x - 6, x)')
      .evaluate();
    expect(result.re).toBe(4);
  });

  test('cubic x³ - 3x + 2 (repeated root)', () =>
    expect(
      evaluate('\\operatorname{Discriminant}(x^3 - 3x + 2, x)')
    ).toMatchInlineSnapshot(`0`));

  test('linear returns undefined', () => {
    const result = engine
      .parse('\\operatorname{Discriminant}(2x + 1, x)')
      .evaluate();
    expect(result.toString()).toContain('Discriminant');
  });
});
