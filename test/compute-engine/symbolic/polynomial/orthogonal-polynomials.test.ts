/**
 * `ChebyshevT`, `ChebyshevU`, `LegendreP`, `HermiteH` and `LaguerreL` of an
 * integer degree: the expanded polynomial of a symbolic x, the exact value
 * of a rational x, the recurrence value of a float x or under `N()`. The
 * compiled values are in `ir-special-functions.test.ts` (JavaScript) and
 * `ir-glsl-special.test.ts` (GLSL).
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { isNumber } from '../../../../src/compute-engine/boxed-expression/type-guards';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

const evaluate = (json: unknown) =>
  ce
    .box(json as never)
    .evaluate()
    .toString();
const N = (json: unknown) => ce.box(json as never).N().re;

describe('the polynomial of a symbolic x', () => {
  test.each([
    [['ChebyshevT', 0, 'x'], '1'],
    [['ChebyshevT', 1, 'x'], 'x'],
    [['ChebyshevT', 3, 'x'], '4x^3 - 3x'],
    [['ChebyshevT', 4, 'x'], '8x^4 - 8x^2 + 1'],
    [['ChebyshevU', 2, 'x'], '4x^2 - 1'],
    [['ChebyshevU', 3, 'x'], '8x^3 - 4x'],
    [['LegendreP', 2, 'x'], '3/2 * x^2 - 1/2'],
    [['LegendreP', 3, 'x'], '5/2 * x^3 - 3/2 * x'],
    [['HermiteH', 3, 'x'], '8x^3 - 12x'],
    [['HermiteH', 4, 'x'], '16x^4 - 48x^2 + 12'],
    [['LaguerreL', 2, 'x'], '1/2 * x^2 - 2x + 1'],
    [['LaguerreL', 3, 'x'], '-1/6 * x^3 + 3/2 * x^2 - 3x + 1'],
  ])('%j is %s', (json, expected) => {
    expect(evaluate(json)).toBe(expected);
  });

  test('a negative degree of the Chebyshev and Legendre polynomials', () => {
    // T₋ₙ = Tₙ, U₋₁ = 0, U₋ₙ = −Uₙ₋₂, P₋ₙ = Pₙ₋₁
    expect(evaluate(['ChebyshevT', -3, 'x'])).toBe('4x^3 - 3x');
    expect(evaluate(['ChebyshevU', -1, 'x'])).toBe('0');
    expect(evaluate(['ChebyshevU', -4, 'x'])).toBe('-4x^2 + 1');
    expect(evaluate(['LegendreP', -3, 'x'])).toBe('3/2 * x^2 - 1/2');
  });

  test('a degree with no value, or that is not a literal, stays unevaluated', () => {
    expect(evaluate(['HermiteH', -1, 'x'])).toBe('HermiteH(-1, x)');
    expect(evaluate(['LaguerreL', -2, 0.5])).toBe('LaguerreL(-2, 0.5)');
    expect(evaluate(['ChebyshevT', 'n', 'x'])).toBe('ChebyshevT(n, x)');
  });

  test('a degree that is not an integer stays unevaluated', () => {
    expect(ce.box(['ChebyshevT', 1.5, 'x']).isValid).toBe(true);
    expect(evaluate(['ChebyshevT', 1.5, 'x'])).toBe('ChebyshevT(1.5, x)');
  });

  test('N() of a symbolic x is the polynomial with numeric coefficients', () => {
    expect(ce.box(['LegendreP', 2, 'x']).N().toString()).toBe(
      '1.5 * x^2 - 0.5'
    );
  });
});

describe('the value at a number', () => {
  test('an exact rational x gives an exact value', () => {
    expect(evaluate(['ChebyshevT', 3, ['Rational', 1, 2]])).toBe('-1');
    expect(evaluate(['LegendreP', 3, ['Rational', 1, 3]])).toBe('-11/27');
    expect(evaluate(['LaguerreL', 3, 2])).toBe('-1/3');
    expect(evaluate(['HermiteH', 5, -2])).toBe('16');
    // T₅₀(3/10): a large numerator and denominator, reduced
    const t50 = ce.box(['ChebyshevT', 50, ['Rational', 3, 10]]).evaluate();
    expect(isNumber(t50) && t50.isExact).toBe(true);
  });

  test('another exact number folds', () => {
    expect(evaluate(['ChebyshevT', 2, ['Sqrt', 2]])).toBe('3');
    expect(evaluate(['ChebyshevT', 2, ['Complex', 1, 1]])).toBe('(-1 + 4i)');
    expect(evaluate(['HermiteH', 2, 'Pi'])).toBe('-2 + 4pi^2');
  });

  test('a float x gives the value of the recurrence', () => {
    expect(N(['ChebyshevT', 3, 0.5])).toBe(-1);
    expect(N(['ChebyshevT', 50, 0.3])).toBeCloseTo(
      Math.cos(50 * Math.acos(0.3)),
      13
    );
    // The closed forms at x = 1: Tₙ(1) = 1, Uₙ(1) = n + 1, Pₙ(1) = 1
    expect(N(['ChebyshevT', 101, 1])).toBe(1);
    expect(N(['ChebyshevU', 101, 1])).toBe(102);
    expect(N(['LegendreP', 101, 1])).toBeCloseTo(1, 14);
  });

  test('N() agrees with the exact value', () => {
    for (const op of [
      'ChebyshevT',
      'ChebyshevU',
      'LegendreP',
      'HermiteH',
      'LaguerreL',
    ]) {
      const json = [op, 9, ['Rational', -3, 7]];
      const exact = ce.box(json as never).evaluate();
      expect(N(json)).toBeCloseTo(exact.re, 14);
    }
  });

  test('N() at a higher precision', () => {
    const engine = new ComputeEngine();
    engine.precision = 40;
    const exact = engine.box(['LegendreP', 30, ['Rational', 7, 10]]).evaluate();
    const approx = engine.box(['LegendreP', 30, 0.7]).N();
    expect(approx.toString().slice(0, 35)).toBe(
      exact.N().toString().slice(0, 35)
    );
  });

  test('a complex x', () => {
    const v = ce.box(['LegendreP', 2, ['Complex', 0.5, 0.25]]).N();
    // (3z² − 1)/2 with z = 0.5 + 0.25i: z² = 0.1875 + 0.25i
    expect(v.re).toBeCloseTo((3 * 0.1875 - 1) / 2, 15);
    expect(v.im).toBeCloseTo((3 * 0.25) / 2, 15);
  });

  test('NaN propagates', () => {
    expect(evaluate(['ChebyshevT', 2, 'NaN'])).toBe('NaN');
  });

  test('a list of x applies to each element', () => {
    expect(evaluate(['ChebyshevT', 3, ['List', 0.5, 1]])).toBe('[-1,1]');
  });
});

describe('a call in the held operand of another operator (CE-3770)', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test('expand of a product written in the call, as of one in a variable', () => {
    expect(
      run(`let p = hermiteH(2, x) * x
[expand(hermiteH(2, x) * x), expand(p), expand(legendreP(2, x) * x)]`)
    ).toBe('[4x^3 - 2x,4x^3 - 2x,3/2 * x^3 - 1/2 * x]');
  });

  test.each([
    ['expandAll(sin(hermiteH(2, x) * x))', 'sin(4x^3 - 2x)'],
    ['expand(chebyshevT(-3, x) * x)', '4x^4 - 3x^2'],
    ['expand(laguerreL(1, a, x) * x)', '-x^2 + a * x + x'],
    ['expand(hermiteH(2, hermiteH(2, x)))', '64x^4 - 64x^2 + 14'],
    ['let n = 2\nexpand(hermiteH(n, x) * x)', '4x^3 - 2x'],
    ['factor(hermiteH(2, x) * x)', '2x * (2x^2 - 1)'],
    ['polynomialDegree(hermiteH(3, x) * x, x)', '4'],
    ['coefficientList(chebyshevT(3, x) * x, x)', '[4,0,-3,0,0]'],
    ['cancel(hermiteH(2, x) / (2x^2 - 1), x)', '2'],
    ['solve(hermiteH(2, x) == 0, x)', '[sqrt(2)/2,-sqrt(2)/2]'],
    ['limit(hermiteH(2, x) / x^2, x, oo)', '4'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('an assigned value of the variable is not substituted', () => {
    expect(run('let x = 5\npolynomialDegree(hermiteH(3, x) * x, x)')).toBe('4');
    expect(run('let x = 5\nsolve(hermiteH(2, x) == 0, x)')).toBe(
      '[sqrt(2)/2,-sqrt(2)/2]'
    );
    expect(run('let x = 5\nlimit(hermiteH(2, x) / x^2, x, oo)')).toBe('4');
  });

  // The polynomial written out loses its digits to cancellation at a float.
  test('a limit at a finite point keeps the digits of the call', () => {
    const at = (source: string) => Number(run(source));
    expect(at('N(limit(legendreP(60, x), x, 0.95))')).toBeCloseTo(
      at('N(legendreP(60, 0.95))'),
      10
    );
    expect(at('N(limit(chebyshevT(64, cos(x)), x, 0.3))')).toBeCloseTo(
      Math.cos(19.2),
      10
    );
  });

  test('solve reads a call up to the degree 20', () => {
    const roots = (n: number) =>
      new ComputeEngine()
        .box(['Solve', ['ChebyshevT', n, 'x'], 'x'])
        .evaluate();
    const r = [...roots(20).each()].map((e) => e.re).sort((a, b) => b - a);
    expect(r).toHaveLength(20);
    r.forEach((v, k) =>
      expect(v).toBeCloseTo(Math.cos(((2 * k + 1) * Math.PI) / 40), 10)
    );
    expect(roots(21).operator).toBe('Solve');
  });

  // The index of the sum has no value where the operand is prepared: the
  // assigned `k` must not replace it.
  test('a call that reads the index of a sum stays as it is', () => {
    expect(run('let k = 7\nexpand(sum(hermiteH(2, k) * x, (k, 1, n)))')).toBe(
      'sum_(k=1)^(n)(x * HermiteH(2, k))'
    );
  });

  test.each([
    ['expand(hermiteH(n, x) * x)', 'x * HermiteH(n, x)'],
    ['expand(hermiteH(-1, x) * x)', 'x * HermiteH(-1, x)'],
    ['expand(hermiteH(2, random()) * x)', 'x * HermiteH(2, Random())'],
  ])('%s has no polynomial and is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a function of the host with the name of the library operator', () => {
    const ce = new ComputeEngine();
    ce.declare('HermiteH', { signature: '(number, number) -> number' });
    expect(
      ce
        .box(['Expand', ['Multiply', ['HermiteH', 2, 'x'], 'x']])
        .evaluate()
        .toString()
    ).toBe('x * HermiteH(2, x)');
  });
});

describe('LaTeX', () => {
  test('a name in \\operatorname parses and round trips', () => {
    expect(ce.parse('\\operatorname{ChebyshevT}(3, x)').json).toEqual([
      'ChebyshevT',
      3,
      'x',
    ]);
    const latex = ce.box(['LaguerreL', 2, 'x']).latex;
    expect(ce.parse(latex).json).toEqual(['LaguerreL', 2, 'x']);
  });
});
