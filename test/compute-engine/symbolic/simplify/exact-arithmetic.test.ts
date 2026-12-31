import { ComputeEngine } from '../../../../src/compute-engine.js';

const ce = new ComputeEngine();
const simplify = (latex: string) => ce.parse(latex).simplify().toString();

describe('logarithms of positive rationals and surds', () => {
  test.each([
    // Coefficients on the logarithms: the sum is 0.
    ['-2\\ln(2)-2\\ln(3/2)+2\\ln(3)', '0'],
    ['\\frac32-2\\ln(3/2)+2\\ln(3)-\\ln(2)+\\ln(1/2)', '3/2'],
    // Fractional coefficients and a common base found by gcd (19684 = 4·4921).
    [
      '-\\frac29\\ln(2)-\\frac19\\ln(4921)+\\frac19\\ln(19684/19683)+\\ln(3)',
      '0',
    ],
    ['\\ln(2)+\\frac12\\ln(3)', '1/2 * ln(12)'],
    // A surd argument: ln(r√c) = ln(r) + (1/2)·ln(c).
    ['\\frac{16}{3}+3\\ln(\\sqrt3)-\\frac32\\ln(3)', '16/3'],
    [
      '-3\\ln(\\frac{\\sqrt2}{2})+3\\ln(\\frac{\\sqrt3}{2})-\\frac32\\ln(\\frac14)+\\frac32\\ln(\\frac12)',
      '3/2 * ln(3)',
    ],
  ])('%s', (input, expected) => expect(simplify(input)).toBe(expected));

  test('a logarithm of a symbol is not combined', () =>
    expect(simplify('\\ln(x)+\\ln(2)')).toBe('ln(x) + ln(2)'));
});

describe('quotients with a denominator in a quadratic field', () => {
  test.each([
    // A power of a + b√c in the denominator.
    ['\\frac{12-7\\sqrt3}{(3-2\\sqrt3)^2}', '-sqrt(3)/3'],
    ['\\frac{1}{(3-2\\sqrt3)^2}', '7/3 + 4sqrt(3)/3'],
    // A rational factor times a + b√c in the denominator.
    ['\\frac{12-7\\sqrt3}{21-12\\sqrt3}', '-sqrt(3)/3'],
    // Factors outside the field are kept: ∫₀^π dx/(2 + cos x) = π/√3.
    ['\\frac{-\\pi(12-7\\sqrt3)}{(3-2\\sqrt3)^2}', 'sqrt(3)/3 * pi'],
    ['\\frac{\\pi(24-17\\sqrt2)}{2(4-3\\sqrt2)^2}', '-sqrt(2)/4 * pi'],
    // Two different surds are not in one quadratic field: the conjugate
    // rule for a two-term denominator handles them.
    ['\\frac{\\sqrt3+\\sqrt2}{\\sqrt3-\\sqrt2}', '5 + 2sqrt(6)'],
  ])('%s', (input, expected) => expect(simplify(input)).toBe(expected));
});

describe('odd functions of a negative constant that is not one literal', () => {
  test.each([
    ['\\arctan(-3+2\\sqrt2)', '-arctan(3 - 2sqrt(2))'],
    ['\\arctan(-3+2\\sqrt2)+\\arctan(3-2\\sqrt2)', '0'],
    [
      '-\\frac{\\sqrt2}{2}\\arctan(\\frac{-1}{3+2\\sqrt2})',
      'sqrt(2)/2 * arctan(3 - 2sqrt(2))',
    ],
  ])('%s', (input, expected) => expect(simplify(input)).toBe(expected));
});

describe('limits of the two rules', () => {
  test('a large coefficient does not build a huge integer', () => {
    expect(simplify('10000000\\ln(2)+\\ln(3)')).toBe('10000000ln(2) + ln(3)');
    expect(simplify('100000000000000000000\\ln(2)+\\ln(3)')).toBe(
      '1e+20 * ln(2) + ln(3)'
    );
  });

  test('another logarithm in the sum is left to the general combination', () => {
    const engine = new ComputeEngine();
    engine.assume(engine.parse('x>0'));
    engine.assume(engine.parse('y>0'));
    expect(
      engine.parse('1000\\ln(2)+\\ln(3)+\\ln(x)+\\ln(y)').simplify().toString()
    ).toBe('ln(3x * y) + 1000ln(2)');
  });

  test('a float factor stays a float', () => {
    const value = ce
      .box([
        'Divide',
        ['Multiply', { num: '2.0' }, 'x'],
        ['Power', ['Add', 1, ['Sqrt', 2]], 2],
      ])
      .simplify();
    expect(value.toString()).toBe('2x * (3 - 2sqrt(2))');
    expect(
      value.ops!.some((f) => f.isNumberLiteral && f.isExact === false)
    ).toBe(true);
  });

  test('a high power of a + b√c is not expanded', () =>
    expect(simplify('\\frac{\\pi}{(1+\\sqrt2)^{10}}')).toBe(
      'pi / (1 + sqrt(2))^(10)'
    ));
});

// The simplification rule that combines powers with the same base factors an
// integer or rational coefficient into primes with `primeFactors()`. That
// function accepts only integers smaller than `Number.MAX_SAFE_INTEGER`, and it
// fires a `console.assert` for a larger value such as `1e30`. The rule must
// skip such coefficients instead of passing them.
describe('SIMPLIFY WITH A COEFFICIENT OUTSIDE THE SAFE-INTEGER RANGE', () => {
  const ce = new ComputeEngine();
  let failed: unknown[][] = [];
  let spy: jest.SpyInstance;

  beforeEach(() => {
    failed = [];
    spy = jest
      .spyOn(console, 'assert')
      .mockImplementation((condition?: unknown, ...args: unknown[]) => {
        if (!condition) failed.push(args);
      });
  });
  afterEach(() => spy.mockRestore());

  test.each([
    ['\\sin(10^{30}\\pi)', '0'],
    ['\\sin(10^{40}\\pi)', '0'],
    ['\\sin(10^{25}\\pi)', '0'],
    ['\\cos(10^{30}\\pi)', '1'],
    // Integer coefficient (`n`), rational coefficient with a large numerator
    // or denominator, and a radical coefficient with a large rational part.
    ['10^{30}\\cdot 2^x 5^y', '1e+30 * 2^x * 5^y'],
    ['\\frac{10^{30}}{3}2^x 3^y', '1e+30/3 * 2^x * 3^y'],
    ['\\frac{3}{10^{30}}2^x 5^y', '3/1e+30 * 2^x * 5^y'],
    ['\\frac{2^x}{10^{30}}', '1/1e+30 * 2^x'],
    ['10^{30}\\sqrt{2}\\cdot 2^x', '1e+30sqrt(2) * 2^x'],
    ['\\frac{\\sqrt{2}}{10^{30}}\\pi', 'sqrt(2)/1e+30 * pi'],
  ])('%s', (input, expected) => {
    expect(ce.parse(input).simplify().toString()).toBe(expected);
    expect(failed).toEqual([]);
  });

  test('a rational coefficient whose double is an integer is not factored', () => {
    // The double of `(2·10³⁰ + 1)/10³⁰` is 2, but the coefficient is not
    // the integer 2: it must not be merged into `2^(x + 1)`.
    const c = ce.number(
      ce._numericValue({ rational: [2n * 10n ** 30n + 1n, 10n ** 30n] })
    );
    const e = ce.function('Multiply', [c, ce.parse('2^x')]);
    expect(e.simplify().toString()).toBe(
      '2000000000000000000000000000001/1e+30 * 2^x'
    );
    expect(failed).toEqual([]);
  });

  test('a small coefficient is still combined with the powers', () => {
    expect(ce.parse('12\\cdot 2^x 3^y').simplify().toString()).toBe(
      '2^(x + 2) * 3^(y + 1)'
    );
    expect(ce.parse('6\\sqrt{2}\\cdot 2^x 3^y').simplify().toString()).toBe(
      '2^(x + 3/2) * 3^(y + 1)'
    );
    expect(failed).toEqual([]);
  });
});

// Regression tests for SYMBOLIC_FINDINGS.md P0-3 (WP-1.5):
//
// The Multiply-side power-combining rules in simplify-power.ts and
// simplify-rules.ts used the `.add()` METHOD to sum exponents. That method
// folds two exact number literals (e.g. `1 + sqrt(2)`) to a machine float,
// destroying exactness. The Divide-side siblings already used the correct
// pattern (`ce.function('Add', [...])`, a canonical Add) to keep the sum
// symbolic/exact. This file locks in that the Multiply side now matches.

describe('simplify-power exactness (Multiply-side exponent combination)', () => {
  const ce = new ComputeEngine();

  it('x * x^sqrt(2) keeps the exponent exact (1 + sqrt(2))', () => {
    const result = ce.parse('x \\cdot x^{\\sqrt{2}}').simplify();
    expect(result.json).toEqual(['Power', 'x', ['Add', 1, ['Sqrt', 2]]]);
  });

  it('x^sqrt(2) * x keeps the exponent exact (sqrt(2) + 1)', () => {
    // Symmetric to the case above (x^n * x, not x * x^n)
    const result = ce.parse('x^{\\sqrt{2}} \\cdot x').simplify();
    expect(result.operator).toBe('Power');
    expect(result.op1.json).toEqual('x');
    // The exponent must be an exact Add of 1 and Sqrt(2), not a float
    expect(result.op2.operator).toBe('Add');
    expect(result.op2.isSame(ce.box(['Add', 1, ['Sqrt', 2]]))).toBe(true);
  });

  it('x^sqrt(2) * x^sqrt(3) keeps the exponent exact (sqrt(2) + sqrt(3))', () => {
    const result = ce.parse('x^{\\sqrt{2}} \\cdot x^{\\sqrt{3}}').simplify();
    expect(result.json).toEqual([
      'Power',
      'x',
      ['Add', ['Sqrt', 2], ['Sqrt', 3]],
    ]);
  });

  it('2^sqrt(2) * 2^sqrt(3) keeps the exponent exact (sqrt(2) + sqrt(3))', () => {
    const result = ce.parse('2^{\\sqrt{2}} \\cdot 2^{\\sqrt{3}}').simplify();
    expect(result.json).toEqual([
      'Power',
      2,
      ['Add', ['Sqrt', 2], ['Sqrt', 3]],
    ]);
  });

  it('same-base combination with multiple exact exponents stays exact (simplify-rules.ts groups)', () => {
    // Exercises the N-ary same-base combination path (baseGroups) in
    // simplify-rules.ts, which also summed exponents via .reduce(add).
    const result = ce
      .parse('x^{\\sqrt{2}} \\cdot x^{\\sqrt{3}} \\cdot x^{\\sqrt{5}}')
      .simplify();
    expect(result.operator).toBe('Power');
    expect(result.op1.json).toEqual('x');
    expect(
      result.op2.isSame(ce.box(['Add', ['Sqrt', 2], ['Sqrt', 3], ['Sqrt', 5]]))
    ).toBe(true);
  });

  // Controls: make sure the numeric-folding behavior for plain integer/rational
  // exponents (where becoming an exact number, not a float, is correct) is
  // unaffected by routing through canonical Add instead of .add().
  it('control: x * x^2 still folds to x^3', () => {
    const result = ce.parse('x \\cdot x^2').simplify();
    expect(result.json).toEqual(['Power', 'x', 3]);
  });

  it('control: x^2 * x^3 still folds to x^5', () => {
    const result = ce.parse('x^2 \\cdot x^3').simplify();
    expect(result.json).toEqual(['Power', 'x', 5]);
  });

  it('control: Divide-side same-base exponent combination remains exact', () => {
    const result = ce.parse('x^{\\sqrt{2}} / x^3').simplify();
    expect(result.json).toEqual(['Power', 'x', ['Add', -3, ['Sqrt', 2]]]);
  });
});

/**
 * CE-1060: a rule of the `Log` simplifier (`simplify-log.ts`) writes its
 * result without a base when the base is 10, as the parser does for
 * `\log_{10}` and as `ln()` does for a base of 10. Before, the power rule
 * built `Log(|x|, 10)`: `\log(x^2)` simplified to `2 log_10(|x|)`, and
 * `2\log(|x|)` to `2 log(|x|)`, two forms of one value that are not the same
 * expression. The rules for `log(10^x y)`, `log(10^x / y)`, `log(y / 10^x)`
 * and the base `1/10` built the base 10 in the same way. The quotient rule for
 * two positive operands uses the same helper, but no test here reaches it:
 * the cost function of `simplify()` keeps `log(p/q)`. A float base `10.0`
 * stays, because it asks for a numeric value.
 */

function simplified(latex: string): unknown {
  return ce.parse(latex).simplify().json;
}

describe('CE-1060: the Log rules leave out a base of 10', () => {
  test.each([
    ['\\log(x^2)', ['Multiply', 2, ['Log', ['Abs', 'x']]]],
    ['\\log_{10}(x^2)', ['Multiply', 2, ['Log', ['Abs', 'x']]]],
    ['\\log(x^3)', ['Multiply', 3, ['Log', 'x']]],
    ['\\log(x^{2/3})', ['Multiply', ['Rational', 2, 3], ['Log', ['Abs', 'x']]]],
    ['\\log(10^x y)', ['Add', 'x', ['Log', 'y']]],
    ['\\log(\\frac{10^x}{|y|})', ['Add', 'x', ['Negate', ['Log', ['Abs', 'y']]]]],
    ['\\log(\\frac{y}{10^x})', ['Add', ['Negate', 'x'], ['Log', 'y']]],
  ])('%s simplifies to a Log with no base', (latex, expected) => {
    expect(simplified(latex)).toEqual(expected);
  });

  test('the simplified forms of `\\log(x^2)` and `2\\log(|x|)` are the same', () => {
    expect(
      ce
        .parse('\\log(x^2)')
        .simplify()
        .isSame(ce.parse('2\\log(|x|)').simplify())
    ).toBe(true);
  });

  test('the base 1/10 gives -log(a) with no base', () => {
    expect(ce.box(['Log', 'x', ['Rational', 1, 10]]).simplify().json).toEqual([
      'Negate',
      ['Log', 'x'],
    ]);
  });

  test('a base other than 10 stays', () => {
    expect(simplified('\\log_2(x^2)')).toEqual([
      'Multiply',
      2,
      ['Log', ['Abs', 'x'], 2],
    ]);
    expect(ce.box(['Log', 'x', ['Rational', 1, 2]]).simplify().json).toEqual([
      'Negate',
      ['Log', 'x', 2],
    ]);
  });

  test('a float base 10.0 stays, and the value stays numeric', () => {
    const expr = ce.box(['Log', ['Power', 'x', 2], { num: '10.0' }]);
    const result = expr.simplify();
    expect(result.json).toEqual([
      'Multiply',
      2,
      ['Log', ['Abs', 'x'], { num: '10.0' }],
    ]);
    expect(result.subs({ x: 2 }).evaluate().re).toBeCloseTo(Math.log10(4), 12);
  });
});
