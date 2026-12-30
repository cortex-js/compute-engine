import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

// An engine where `a` is declared `real<1..>`: `|a| ≥ 1`, so a root `u` that
// is not positive gives a root `u^{1/a}`
const ceAtLeastOne = new ComputeEngine();
ceAtLeastOne.declare('a', 'real<1..>');

// The roots of the equation `s` in `x`, as strings, or `null` when the
// equation is not solved.
function roots(s: string, engine = ce): string[] | null {
  return (
    engine
      .parse(s)
      .solve('x')
      ?.map((r) => r.toString()) ?? null
  );
}

// `Solve` as an expression, evaluated or numerically evaluated.
function solveExpr(s: string, engine = ce): Expression {
  return engine.function('Solve', [engine.parse(s), engine.symbol('x')]);
}

// The equation `u = x^s` for a symbolic exponent `s` gives the principal
// value of `u^{1/s}` (#684).
describe('Solve a polynomial in u = x^a, a symbolic exponent (#684)', () => {
  // `engine` is `ce` when every root `u` is positive, `ceAtLeastOne`
  // otherwise
  const cases: [string, string[], ComputeEngine][] = [
    ['x^{2a} + 2x^a + 1 = 0', ['(-1)^(1 / a)'], ceAtLeastOne],
    ['x^{2a} - 3x^a + 2 = 0', ['2^(1 / a)', '1'], ce],
    ['x^{2a} - x^a - 6 = 0', ['3^(1 / a)', '(-2)^(1 / a)'], ceAtLeastOne],
    // The exponents have a common factor: `u = x^{2a}`
    ['x^{4a} + 2x^{2a} + 1 = 0', ['(-1)^(1 / (2a))'], ceAtLeastOne],
    [
      '2x^{4a} - 3x^{2a} - 2 = 0',
      ['2^(1 / (2a))', '(-1/2)^(1 / (2a))'],
      ceAtLeastOne,
    ],
    // A negative exponent: `x^{-a} - 3 + 2x^a = 0` is `2u² - 3u + 1 = 0`
    ['x^{-a} - 3 + 2x^a = 0', ['1', '(1/2)^(1 / a)'], ce],
    // An exact constant exponent that is not rational
    ['x^{2\\pi} - x^\\pi - 1 = 0', ['(1/2 + sqrt(5)/2)^(1 / pi)'], ce],
  ];
  for (const [eq, expected, engine] of cases) {
    test(`${eq} gives ${expected.join(', ')}`, () => {
      expect(roots(eq, engine)).toEqual(expected);
    });

    test(`${eq}: evaluate() and .N() give the same roots`, () => {
      const evaluated = solveExpr(eq, engine).evaluate();
      expect(evaluated.toString()).toBe(`[${expected.join(',')}]`);
      expect(solveExpr(eq, engine).N().toString()).toBe(
        evaluated.N().toString()
      );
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
        const eq = ceAtLeastOne.parse(`${source} = 0`);
        for (const root of eq.solve('x')!) {
          const x = root.subs({ a }).N();
          const residual = ce.parse(source).subs({ a, x }).N();
          expect(Math.hypot(residual.re, residual.im)).toBeLessThan(1e-9);
        }
      });
    }
  }

  test('a symbolic coefficient: x^{2a} + b·x^a + 1 = 0', () => {
    const r = roots('x^{2a} + bx^a + 1 = 0', ceAtLeastOne)!;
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

// `(u^{1/a})^a = u` for a root `u` that is not positive only when `|a| ≥ 1`
describe('Solve a polynomial in u = x^a: |a| ≥ 1 for a root u not positive (#684)', () => {
  test('x^{2a} + 2x^a + 1 = 0 with no type for a stays unevaluated', () => {
    // At a = 1/2, the principal value `(-1)^(1/a)` is x = 1, and the
    // residual is 1 + 2 + 1 = 4
    expect(roots('x^{2a} + 2x^a + 1 = 0')).toBeNull();
    expect(solveExpr('x^{2a} + 2x^a + 1 = 0').evaluate().operator).toBe(
      'Solve'
    );
  });

  test('the root of x^{2a} + 2x^a + 1 = 0 is not x = 1 at a = 1/2', () => {
    const half = new ComputeEngine();
    half.declare('a', 'real<0..1>');
    expect(roots('x^{2a} + 2x^a + 1 = 0', half)).toBeNull();
    const positive = new ComputeEngine();
    positive.assume(positive.parse('a > 0'));
    expect(roots('x^{2a} + 2x^a + 1 = 0', positive)).toBeNull();
  });

  test('an assumption a ≥ 1 gives the root', () => {
    const assumed = new ComputeEngine();
    assumed.assume(assumed.parse('a \\ge 1'));
    expect(roots('x^{2a} + 2x^a + 1 = 0', assumed)).toEqual(['(-1)^(1 / a)']);
  });

  test('a ≥ 1/2 gives |2a| ≥ 1', () => {
    const half = new ComputeEngine();
    half.declare('a', 'real<0.5..>');
    expect(roots('x^{4a} + 2x^{2a} + 1 = 0', half)).toEqual([
      '(-1)^(1 / (2a))',
    ]);
  });

  test('an exponent declared complex declines', () => {
    const complex = new ComputeEngine();
    complex.declare('a', 'complex');
    expect(roots('x^{2a} - 3x^a + 2 = 0', complex)).toBeNull();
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
    real.declare('a', 'real<1..>');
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

// One power `x^n = k` with an exponent that is not a number: the principal
// value `k^{1/n}` is kept when `k` is positive or `|n| ≥ 1` is proved, the
// rule of the substitution above (CE-2678).
describe('Solve of one power x^n = k with a symbolic exponent (CE-2678)', () => {
  const ceBC = new ComputeEngine();
  ceBC.declare('b', 'real');
  ceBC.declare('c', 'real');
  ceBC.assume(ceBC.parse('b \\ge 1'));
  ceBC.assume(ceBC.parse('c \\le -1'));

  test('|b + c| ≥ 1 is not known: x^{b+c} + 1 = 0 stays unevaluated', () => {
    // At b = 2, c = -3/2 the root (-1)^{1/(b+c)} would be 1, and
    // 1^{1/2} + 1 = 2.
    expect(roots('x^{b+c} + 1 = 0', ceBC)).toBeNull();
  });

  test('a positive k gives the root for every real exponent', () => {
    expect(roots('x^{b+c} - 2 = 0', ceBC)).toEqual(['2^(1 / (b + c))']);
    expect(roots('x^a - 2 = 0')).toEqual(['2^(1 / a)']);
  });

  test('|2b| ≥ 1 is known: x^{2b} + 1 = 0 is solved', () => {
    expect(roots('x^{2b} + 1 = 0', ceBC)).toEqual(['(-1)^(1 / (2b))']);
  });

  test('a constant exponent: x^π + 1 = 0 is solved, x^{1/π} + 1 = 0 is not', () => {
    expect(roots('x^{\\pi} + 1 = 0')).toEqual(['(-1)^(1 / pi)']);
    expect(roots('x^{1/\\pi} + 1 = 0')).toBeNull();
  });
});

// A fraction of integers as the exponent is a number: its root is kept, or
// dropped, by the substitution check of the roots (CE-2678 regression, since
// 0.216.0).
describe('Solve of one power x^n = k with a rational exponent written as a fraction', () => {
  test('x^{-1/3} = 2 gives 1/8', () => {
    expect(roots('x^{-1/3} = 2')).toEqual(['1/8']);
  });

  test('1/x^{1/5} = 2 gives 1/32', () => {
    expect(roots('\\frac{1}{x^{1/5}} = 2')).toEqual(['1/32']);
  });

  test('x^{1/3} = -2 gives -8', () => {
    expect(roots('x^{1/3} = -2')).toEqual(['-8']);
  });

  test('x^{-1/2} = -1 has no real root', () => {
    expect(roots('x^{-1/2} = -1')).toEqual([]);
  });

  test('x^{2/3} = -1 has no real root', () => {
    expect(roots('x^{2/3} = -1')).toEqual([]);
  });

  test('x^{i} = 2 gives 2^{-i}', () => {
    expect(roots('x^{i} = 2')).toEqual(['2^(-i)']);
  });

  test('x^{1/π} = 2 gives 2^π, and x^{1/π} = -2 stays unevaluated', () => {
    expect(roots('x^{1/\\pi} = 2')).toEqual(['2^(pi)']);
    expect(roots('x^{1/\\pi} = -2')).toBeNull();
  });
});
