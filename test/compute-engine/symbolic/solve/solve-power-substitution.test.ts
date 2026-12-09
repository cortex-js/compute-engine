import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

// The roots of the equation `s` in `x`, as strings, or `null` when the
// equation is not solved.
function roots(s: string): string[] | null {
  return (
    ce
      .parse(s)
      .solve('x')
      ?.map((r) => r.toString()) ?? null
  );
}

// `Solve` as an expression, evaluated or numerically evaluated.
function solveExpr(s: string): Expression {
  return ce.function('Solve', [ce.parse(s), ce.symbol('x')]);
}

// The equation `u = x^s` for a symbolic exponent `s` gives the principal
// value of `u^{1/s}` (#684).
describe('Solve a polynomial in u = x^a, a symbolic exponent (#684)', () => {
  const cases: [string, string[]][] = [
    ['x^{2a} + 2x^a + 1 = 0', ['(-1)^(1 / a)']],
    ['x^{2a} - 3x^a + 2 = 0', ['2^(1 / a)', '1']],
    ['x^{2a} - x^a - 6 = 0', ['3^(1 / a)', '(-2)^(1 / a)']],
    // The exponents have a common factor: `u = x^{2a}`
    ['x^{4a} + 2x^{2a} + 1 = 0', ['(-1)^(1 / (2a))']],
    ['2x^{4a} - 3x^{2a} - 2 = 0', ['2^(1 / (2a))', '(-1/2)^(1 / (2a))']],
    // A negative exponent: `x^{-a} - 3 + 2x^a = 0` is `2u² - 3u + 1 = 0`
    ['x^{-a} - 3 + 2x^a = 0', ['1', '(1/2)^(1 / a)']],
    // An exact constant exponent that is not rational
    ['x^{2\\pi} - x^\\pi - 1 = 0', ['(1/2 + sqrt(5)/2)^(1 / pi)']],
  ];
  for (const [eq, expected] of cases) {
    test(`${eq} gives ${expected.join(', ')}`, () => {
      expect(roots(eq)).toEqual(expected);
    });

    test(`${eq}: evaluate() and .N() give the same roots`, () => {
      const evaluated = solveExpr(eq).evaluate();
      expect(evaluated.toString()).toBe(`[${expected.join(',')}]`);
      expect(solveExpr(eq).N().toString()).toBe(evaluated.toString());
    });
  }

  // Every root satisfies the equation, for values of `a` where the
  // principal value is a root (|a| ≥ 1)
  const sources = [
    'x^{2a} + 2x^a + 1',
    'x^{2a} - 3x^a + 2',
    'x^{2a} - x^a - 6',
  ];
  for (const source of sources) {
    for (const a of [2, 3, 5]) {
      test(`the roots of ${source} = 0 are roots at a = ${a}`, () => {
        const eq = ce.parse(`${source} = 0`);
        for (const root of eq.solve('x')!) {
          const x = root.subs({ a }).N();
          const residual = ce.parse(source).subs({ a, x }).N();
          expect(Math.hypot(residual.re, residual.im)).toBeLessThan(1e-9);
        }
      });
    }
  }

  test('a symbolic coefficient: x^{2a} + b·x^a + 1 = 0', () => {
    const r = roots('x^{2a} + bx^a + 1 = 0')!;
    expect(r).toEqual([
      '(1/2 * (-b + sqrt(b^2 - 4)))^(1 / a)',
      '(1/2 * (-b - sqrt(b^2 - 4)))^(1 / a)',
    ]);
  });

  test('a float coefficient gives float roots', () => {
    const r = ce.parse('x^{2a} - 3.5x^a + 2.5 = 0').solve('x')!;
    expect(r.length).toBe(2);
    expect(r.every((root) => root.toString().includes('1 / a'))).toBe(true);
    expect(r.some((root) => root.toString().includes('.'))).toBe(true);
  });
});

describe('Solve declines when the exponents are not one power of u (#684)', () => {
  const declined = [
    // `x^a + x^{a+1}` is `x^a (1 + x)`
    'x^a + x^{a + 1} + 1 = 0',
    // the exponents `a` and `1` are not rational multiples of each other
    'x^a + x = 0',
    // no constant term and every exponent positive: `x = 0` can be a root
    'x^{2a} - x^a = 0',
    // `x` occurs outside a power
    'x^{2a} + \\sin(x) + 1 = 0',
  ];
  for (const eq of declined) {
    test(`${eq} stays unevaluated`, () => {
      expect(roots(eq)).toBeNull();
      expect(solveExpr(eq).evaluate().operator).toBe('Solve');
    });
  }

  test('an unknown declared real is not given a root that is not decided real', () => {
    const real = new ComputeEngine();
    real.declare('x', 'real');
    const eq = real.parse('x^{2a} + 2x^a + 1 = 0');
    expect(eq.solve('x')).toBeNull();
  });
});

describe('the rational and exponential substitutions are unchanged (#684)', () => {
  test('x^{2/3} + x^{1/3} - 2 = 0', () => {
    expect(roots('x^{2/3} + x^{1/3} - 2 = 0')).toEqual(['1', '-8']);
  });

  test('x^{2a} = 4, a single power', () => {
    expect(roots('x^{2a} = 4')).toEqual(['4^(1 / (2a))']);
  });

  test('e^{2x} + 3e^x + 2 = 0 is solved with u = e^x', () => {
    const r = solveExpr('e^{2x} + 3e^x + 2 = 0').evaluate();
    expect(r.operator).toBe('List');
    expect(r.nops).toBe(2);
  });
});
