import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { engine as ce } from '../../../utils';

/**
 * Definite integrals whose closed form is correct only when the integrand
 * has no pole between the bounds, and the proofs that decide it:
 *
 * - a free symbol beside a pole at a number (`a·sin(t)/t`): the free symbol
 *   is sampled, and a removable site gives the closed form;
 * - a divisor whose zero moves with a free symbol and is not a polynomial
 *   root (`eᵗ − a`, `sin t − a`, `(t − a)^(−n)`);
 * - a pole at a number with a free symbol in a bound (`∫ₐ¹ dt/t`);
 * - an undeclared symbol is real in these proofs (`a² + 1 > 0`);
 * - the inner integral of an iterated integral written as nested integrals
 *   knows the range of the outer variable.
 *
 * Also: the flat MathJSON spelling of several indexes, one-bound integrals,
 * `eᵃ ≠ 0`, the antiderivative of `ln(ax + b)`, and `.N()` of an integrand
 * with a constant such as `π`.
 *
 * Every closed form is compared with an independent composite Simpson rule.
 */

/** Composite Simpson rule on `[a, b]` with `n` (even) panels. */
function simpson(
  f: (x: number) => number,
  a: number,
  b: number,
  n = 2000
): number {
  const h = (b - a) / n;
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i++) sum += (i % 2 === 1 ? 4 : 2) * f(a + i * h);
  return (sum * h) / 3;
}

const evaluated = (ce: ComputeEngine, latex: string) =>
  ce.parse(latex).evaluate();

/** The numeric value of `e` with the symbols given the values `values`. */
const at = (e: Expression, values: Record<string, number>) =>
  e.subs(values).N().re;

const sinc = (t: number) => (t === 0 ? 1 : Math.sin(t) / t);

describe('A FREE SYMBOL BESIDE A POLE AT A NUMBER', () => {
  test('a removable site or no site: the closed form', () => {
    const ce = new ComputeEngine();
    // Was unevaluated.
    expect(evaluated(ce, '\\int_0^2 a\\frac{t^2-1}{t-1}\\,dt').toString()).toBe(
      '4a'
    );
    const scaled = evaluated(ce, '\\int_{-1}^1 a\\frac{\\sin t}{t}\\,dt');
    expect(scaled.has('Integrate')).toBe(false);
    expect(at(scaled, { a: 3 })).toBeCloseTo(3 * simpson(sinc, -1, 1), 10);
    const shifted = evaluated(ce, '\\int_{-1}^1 (\\frac{\\sin t}{t} + a)\\,dt');
    expect(shifted.has('Integrate')).toBe(false);
    expect(at(shifted, { a: 0.5 })).toBeCloseTo(simpson(sinc, -1, 1) + 1, 10);
  });

  test('a pole at a number that the free symbol does not remove', () => {
    const ce = new ComputeEngine();
    for (const latex of [
      '\\int_{-1}^1 \\frac{t-a}{t}\\,dt',
      '\\int_{-1}^1 (\\frac{1}{t} + a)\\,dt',
      '\\int_{-1}^1 \\frac{1}{t(t^2+a^2+1)}\\,dt',
    ])
      expect(evaluated(ce, latex).operator).toBe('Integrate');
  });
});

describe('A DIVISOR WHOSE ZERO MOVES WITH A FREE SYMBOL', () => {
  test('a zero that may be inside: unevaluated', () => {
    const ce = new ComputeEngine();
    // Each was a closed form that is wrong for some values of `a`:
    // `ln|e − a| − ln|1 − a|` for 1 ≤ a ≤ e, a finite value where the
    // integral of `cos t/(sin t − a)²` is `+∞`, …
    for (const latex of [
      '\\int_0^1 \\frac{e^t}{e^t-a}\\,dt',
      '\\int_0^1 \\frac{\\cos t}{\\sin t - a}\\,dt',
      '\\int_0^1 \\frac{\\cos t}{(\\sin t - a)^2}\\,dt',
      '\\int_0^1 (t-a)^{-n}\\,dt',
    ])
      expect(evaluated(ce, latex).operator).toBe('Integrate');
  });

  test('a zero proven outside: the closed form', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('a > 3'));
    const exp = evaluated(ce, '\\int_0^1 \\frac{e^t}{e^t-a}\\,dt');
    expect(exp.has('Integrate')).toBe(false);
    expect(at(exp, { a: 4 })).toBeCloseTo(
      simpson((t) => Math.exp(t) / (Math.exp(t) - 4), 0, 1),
      10
    );
    const sin = evaluated(ce, '\\int_0^1 \\frac{\\cos t}{\\sin t - a}\\,dt');
    expect(sin.has('Integrate')).toBe(false);
    expect(at(sin, { a: 4 })).toBeCloseTo(
      simpson((t) => Math.cos(t) / (Math.sin(t) - 4), 0, 1),
      10
    );

    const ce2 = new ComputeEngine();
    ce2.assume(ce2.parse('a < 0'));
    const square = evaluated(
      ce2,
      '\\int_0^1 \\frac{\\cos t}{(\\sin t - a)^2}\\,dt'
    );
    expect(square.has('Integrate')).toBe(false);
    expect(at(square, { a: -1 })).toBeCloseTo(
      simpson((t) => Math.cos(t) / (Math.sin(t) + 1) ** 2, 0, 1),
      10
    );

    // `eᵗ − (−a² − 1)` is never zero for a real `a`.
    const ce3 = new ComputeEngine();
    const positive = evaluated(ce3, '\\int_0^1 \\frac{e^t}{e^t+a^2+1}\\,dt');
    expect(positive.has('Integrate')).toBe(false);
    expect(at(positive, { a: 2 })).toBeCloseTo(
      simpson((t) => Math.exp(t) / (Math.exp(t) + 5), 0, 1),
      10
    );
  });
});

describe('A POLE AT A NUMBER WITH A FREE SYMBOL IN A BOUND', () => {
  test('no sign known for the bound: unevaluated', () => {
    const ce = new ComputeEngine();
    // Were `−ln|a|`, `ln|b|` and `ln|b + 1|`: wrong when the pole is inside
    // (a < 0, b > 0, b < −1).
    for (const latex of [
      '\\int_a^1 \\frac{1}{t}\\,dt',
      '\\int_{-1}^b \\frac{1}{t}\\,dt',
      '\\int_0^b \\frac{1}{t+1}\\,dt',
    ])
      expect(evaluated(ce, latex).operator).toBe('Integrate');
  });

  test('a bound proven on one side of the pole: the closed form', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('a > 0'));
    const left = evaluated(ce, '\\int_a^1 \\frac{1}{t}\\,dt');
    expect(left.has('Integrate')).toBe(false);
    expect(at(left, { a: 0.5 })).toBeCloseTo(
      simpson((t) => 1 / t, 0.5, 1),
      10
    );
    ce.assume(ce.parse('b > 0'));
    const shifted = evaluated(ce, '\\int_0^b \\frac{1}{t+1}\\,dt');
    expect(shifted.has('Integrate')).toBe(false);
    expect(at(shifted, { b: 2 })).toBeCloseTo(
      simpson((t) => 1 / (t + 1), 0, 2),
      10
    );
    // `b > 0` puts the pole at 0 inside `[−1, b]`.
    expect(evaluated(ce, '\\int_{-1}^b \\frac{1}{t}\\,dt').operator).toBe(
      'Integrate'
    );

    const ce2 = new ComputeEngine();
    ce2.assume(ce2.parse('b < -2'));
    const negative = evaluated(ce2, '\\int_{-1}^b \\frac{1}{t}\\,dt');
    expect(negative.has('Integrate')).toBe(false);
    expect(at(negative, { b: -3 })).toBeCloseTo(
      simpson((t) => 1 / t, -1, -3),
      10
    );
  });

  test('a removable site or an integrable one: the closed form', () => {
    const ce = new ComputeEngine();
    expect(evaluated(ce, '\\int_0^x \\frac{\\sin t}{t}\\,dt').toString()).toBe(
      'SinIntegral(x)'
    );
    expect(evaluated(ce, '\\int_0^b \\frac{1}{\\sqrt t}\\,dt').toString()).toBe(
      '2sqrt(b)'
    );
    expect(evaluated(ce, '\\int_0^x \\frac{1}{1+t^2}\\,dt').toString()).toBe(
      'arctan(x)'
    );
  });
});

describe('AN UNDECLARED SYMBOL IS REAL IN THE POLE PROOFS', () => {
  test('a² + 1 is positive: the closed form', () => {
    const ce = new ComputeEngine();
    const cases: [string, (a: number) => (t: number) => number][] = [
      ['\\int_0^1 \\frac{1}{t+a^2+1}\\,dt', (a) => (t) => 1 / (t + a * a + 1)],
      [
        '\\int_1^2 \\frac{1}{t(t^2+a^2+1)}\\,dt',
        (a) => (t) => 1 / (t * (t * t + a * a + 1)),
      ],
      [
        '\\int_0^1 \\frac{1}{t^2+a^2+1}\\,dt',
        (a) => (t) => 1 / (t * t + a * a + 1),
      ],
    ];
    for (const [latex, f] of cases) {
      const value = evaluated(ce, latex);
      expect(value.has('Integrate')).toBe(false);
      const [lo, hi] = latex.startsWith('\\int_1') ? [1, 2] : [0, 1];
      expect(at(value, { a: 1.5 })).toBeCloseTo(simpson(f(1.5), lo, hi), 10);
    }
  });

  test('m² may be 0, a complex z² + 1 may be negative: unevaluated', () => {
    const ce = new ComputeEngine();
    expect(evaluated(ce, '\\int_0^1 \\frac{1}{t^2+m^2}\\,dt').operator).toBe(
      'Integrate'
    );
    ce.declare('z', 'complex');
    expect(evaluated(ce, '\\int_0^1 \\frac{1}{t+z^2+1}\\,dt').operator).toBe(
      'Integrate'
    );
  });
});

describe('NESTED INTEGRALS ON THE PARSE ROUTE', () => {
  test('the inner pole is outside for every value of the outer variable', () => {
    const ce = new ComputeEngine();
    // Was unevaluated (the `Limits` form was not).
    const value = evaluated(ce, '\\int_5^{10}\\int_3^4 (y-x)^{-2}\\,dx\\,dy');
    expect(value.has('Integrate')).toBe(false);
    expect(value.N().re).toBeCloseTo(
      simpson((y) => simpson((x) => (y - x) ** -2, 3, 4, 1000), 5, 10, 1000),
      9
    );
  });

  test('the range of y is the one of an integral that is not next to it', () => {
    const ce = new ComputeEngine();
    const value = evaluated(
      ce,
      '\\int_5^{10}\\int_0^1\\int_3^4 z(y-x)^{-2}\\,dx\\,dz\\,dy'
    );
    expect(value.has('Integrate')).toBe(false);
    expect(value.N().re).toBeCloseTo(
      (Math.log(2) + Math.log(6) - Math.log(7)) / 2,
      9
    );
  });

  test('the inner pole is inside for some values: unevaluated', () => {
    const ce = new ComputeEngine();
    expect(
      evaluated(ce, '\\int_0^{10}\\int_3^4 (y-x)^{-2}\\,dx\\,dy').has(
        'Integrate'
      )
    ).toBe(true);
  });
});

describe('THE FLAT SPELLING OF SEVERAL INDEXES', () => {
  test('a name that would be an index twice is an upper bound', () => {
    const ce = new ComputeEngine();
    // Was `Limits(x, Nothing, 0), Limits(y, Nothing, Nothing), Limits(y, 0, 1)`.
    expect(
      ce.box(['Integrate', ['Multiply', 'x', 'y'], 'x', 0, 'y', 'y', 0, 1]).json
    ).toMatchObject([
      'Integrate',
      expect.anything(),
      ['Limits', 'x', 0, 'y'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(ce.box(['Sum', 'k', 'k', 1, 'n', 'n', 1, 10]).json).toEqual([
      'Sum',
      'k',
      ['Limits', 'k', 1, 'n'],
      ['Limits', 'n', 1, 10],
    ]);
    expect(ce.box(['Integrate', 'x', 'x', 'y', 'y', 0, 1]).json).toEqual([
      'Integrate',
      'x',
      ['Limits', 'x', 'Nothing', 'y'],
      ['Limits', 'y', 0, 1],
    ]);
    // The flat form and the `Limits` form have the same value.
    const flat = ce.box([
      'Integrate',
      ['Multiply', 'x', 'y'],
      'x',
      0,
      'y',
      'y',
      0,
      1,
    ]);
    const limits = ce.box([
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 'x', 0, 'y'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(flat.evaluate().isSame(limits.evaluate())).toBe(true);
  });

  test('a name that is an index once is still the next index', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Integrate', ['Multiply', 'x', 'y'], 'x', 1, 'y', 0, 2]).json
    ).toMatchObject([
      'Integrate',
      expect.anything(),
      ['Limits', 'x', 'Nothing', 1],
      ['Limits', 'y', 0, 2],
    ]);
    expect(
      ce.box(['Integrate', ['Multiply', 'x', 'y'], 'x', 'y', 0, 1]).json
    ).toMatchObject([
      'Integrate',
      expect.anything(),
      ['Limits', 'x', 'Nothing', 'Nothing'],
      ['Limits', 'y', 0, 1],
    ]);
  });
});

describe('ONE BOUND: UNEVALUATED, NEVER Nothing IN A RESULT', () => {
  test.each([
    [['Integrate', ['Sin', 'x'], 'x', 'Pi']],
    [['Integrate', ['Multiply', 'x', 'y'], 'x', 1, 'y', 0, 2]],
    [['Integrate', ['Sin', 'x'], 'x', 10]],
  ])('%j', (json) => {
    const ce = new ComputeEngine();
    const e = ce.box(json as any);
    for (const value of [e.evaluate(), e.N()]) {
      expect(value.operator).toBe('Integrate');
      // `Nothing` is the missing bound of a `Limits`, never a value
      // substituted into the integrand (was `cos("Nothing") + 1`).
      expect(value.op1.has('Nothing')).toBe(false);
    }
  });
});

describe('eᵃ IS NEVER ZERO', () => {
  test('a sign change across the pole: no value', () => {
    const ce = new ComputeEngine();
    // Was unevaluated.
    expect(evaluated(ce, '\\int_{-1}^1 \\frac{1}{e^a t}\\,dt').toString()).toBe(
      'NaN'
    );
    expect(
      evaluated(ce, '\\int_{-1}^1 \\frac{e^{-a}}{t}\\,dt').toString()
    ).toBe('NaN');
  });
});

describe('THE ANTIDERIVATIVE OF ln(ax + b)', () => {
  // Was `(x + 1)ln(x) − x + 1` for `ln(x + 1)`: the shift was lost.
  test.each([
    ['\\ln(x+1)', (x: number) => Math.log(x + 1), [0.3, 1.7]],
    ['\\ln(2x+3)', (x: number) => Math.log(2 * x + 3), [-1, 0.5]],
    ['\\ln(1-x)', (x: number) => Math.log(1 - x), [-2, 0.5]],
    ['x\\ln(x+1)', (x: number) => x * Math.log(x + 1), [0.4, 2]],
  ] as const)('d/dx ∫ %s dx', (latex, f, points) => {
    const ce = new ComputeEngine();
    const F = evaluated(ce, `\\int ${latex}\\,dx`);
    expect(F.has('Integrate')).toBe(false);
    const h = 1e-5;
    for (const x of points)
      expect((at(F, { x: x + h }) - at(F, { x: x - h })) / (2 * h)).toBeCloseTo(
        f(x),
        6
      );
  });

  test('a definite integral', () => {
    const ce = new ComputeEngine();
    // Was `+∞`.
    const value = evaluated(ce, '\\int_0^1 \\ln(x+1)\\,dx');
    expect(value.toString()).toBe('-1 + 2ln(2)');
    expect(value.N().re).toBeCloseTo(
      simpson((x) => Math.log(x + 1), 0, 1),
      12
    );
  });
});

describe('evaluate() AND N() AGREE ON A POLE WITH A CONSTANT FACTOR', () => {
  test.each([
    ['\\frac{\\pi}{t}', 'NaN', 'NaN'],
    ['\\frac{e}{t}', 'NaN', 'NaN'],
    ['\\frac{\\pi}{t^2}', '+oo', '+oo'],
    ['\\frac{-e}{t^2}', '-oo', '-oo'],
  ])('∫₋₁¹ %s dt', (body, exact, numeric) => {
    const ce = new ComputeEngine();
    const e = ce.parse(`\\int_{-1}^1 ${body}\\,dt`);
    expect(e.evaluate().toString()).toBe(exact);
    // Was a Monte Carlo estimate (`-1.9 ± 6.8`, `2.1e154 ± 6.7e150`).
    expect(e.N().toString()).toBe(numeric);
  });
});

describe('Locating exponential divisor poles', () => {
  // A divisor `k·bᵘ + c` with `u` linear in the integration variable is zero at
  // one point (`eᵗ − 1` at `t = 0`). The interior-pole detection of definite
  // integration (`symbolic/interior-pole.ts`) did not know this family, so the
  // antiderivative `ln(eᵗ − 1)` was differenced across the pole and
  // `∫₋₁¹ eᵗ/(eᵗ − 1) dt` evaluated to `1` where the integral diverges.

  const evaluate = (latex: string) => ce.parse(latex).evaluate();

  describe('INTEGRATE: zero of an exponential divisor strictly inside the bounds', () => {
    test('∫₋₁¹ eˣ/(eˣ − 1) dx has no value: the integrand changes sign at the pole', () => {
      const v = evaluate('\\int_{-1}^{1} \\frac{e^{x}}{e^{x}-1} dx');
      expect(v.isNaN).toBe(true);
      expect(v.toString()).toBe('NaN');
    });

    test('∫₀² eˣ/(eˣ − 1) dx: the pole AT the lower bound is an endpoint singularity, +∞', () => {
      expect(
        evaluate('\\int_{0}^{2} \\frac{e^{x}}{e^{x}-1} dx').toString()
      ).toBe('+oo');
    });

    test('∫₁² eˣ/(eˣ − 1) dx: the pole is outside the bounds, the closed form stands', () => {
      const v = evaluate('\\int_{1}^{2} \\frac{e^{x}}{e^{x}-1} dx');
      expect(v.isNaN).not.toBe(true);
      expect(v.N().re).toBeCloseTo(
        Math.log(Math.E ** 2 - 1) - Math.log(Math.E - 1),
        12
      );
    });

    test('∫₋₁¹ eᵗ/(eᵗ + 1) dt: a divisor with no real zero keeps its value', () => {
      const v = evaluate('\\int_{-1}^{1} \\frac{e^t}{e^t+1} dt');
      expect(v.isNaN).not.toBe(true);
      expect(v.N().re).toBeCloseTo(1, 12);
    });

    test('a scaled exponential and a base other than e: the pole site is where k·bᵘ = −c', () => {
      // 2·eᵗ − 3 is zero at t = ln(3/2) ≈ 0.405, inside (−1, 1); the integrand
      // is the derivative of ln(2eᵗ − 3) scaled, so the closed form exists.
      const scaled = evaluate('\\int_{-1}^{1} \\frac{2e^{t}}{2e^{t}-3} dt');
      expect(scaled.isNaN).toBe(true);
      // 2ᵗ − 8 is zero at t = 3, inside (0, 4).
      const base2 = evaluate('\\int_{0}^{4} \\frac{2^{t}}{2^{t}-8} dt');
      expect(base2.isNaN).toBe(true);
      // The same divisor over (0, 2): the zero at 3 is outside, the value stands.
      const outside = evaluate('\\int_{0}^{2} \\frac{2^{t}}{2^{t}-8} dt');
      expect(outside.isNaN).not.toBe(true);
      expect(outside.N().re).toBeCloseTo(
        (Math.log(4) - Math.log(7)) / Math.log(2),
        10
      );
    });

    test('a negated exponential: 1 − eˣ and 3 − 2eˣ have their zero inside the bounds', () => {
      // 1 − eˣ canonicalizes to Add(Negate(eˣ), 1); its zero is at x = 0.
      expect(evaluate('\\int_{-1}^{1} \\frac{e^{x}}{1-e^{x}} dx').isNaN).toBe(
        true
      );
      // 3 − 2eˣ is zero at x = ln(3/2) ≈ 0.405, inside (−1, 1).
      expect(evaluate('\\int_{-1}^{1} \\frac{e^{x}}{3-2e^{x}} dx').isNaN).toBe(
        true
      );
    });

    test('∫₁² eˣ/(1 − eˣ) dx: the zero of 1 − eˣ is outside the bounds, the closed form stands', () => {
      const v = evaluate('\\int_{1}^{2} \\frac{e^{x}}{1-e^{x}} dx');
      expect(v.isNaN).not.toBe(true);
      expect(v.N().re).toBeCloseTo(
        -(Math.log(Math.E ** 2 - 1) - Math.log(Math.E - 1)),
        12
      );
    });
  });
});

const boxedIntegral = (ce: ComputeEngine, body: unknown, limits: unknown[][]) =>
  ce.box(['Integrate', body, ...limits.map((l) => ['Limits', ...l])] as any);

describe('A POLE WHOSE POSITION IS A FREE SYMBOL', () => {
  const inverseSquare = (s: string) => ['Power', ['Subtract', 'y', s], -2];

  test('a free symbol: the integral stays unevaluated', () => {
    const ce = new ComputeEngine();
    const e = boxedIntegral(ce, inverseSquare('a'), [['y', 0, 4]]);
    // Was `-1/a - 1/(4 - a)`, wrong for 0 ≤ a ≤ 4.
    expect(e.evaluate().operator).toBe('Integrate');
    expect(e.N().operator).toBe('Integrate');
  });

  test('a declared type that puts the pole outside: the closed form', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real<..<0>');
    const value = boxedIntegral(ce, inverseSquare('c'), [
      ['y', 0, 4],
    ]).evaluate();
    expect(value.has('Integrate')).toBe(false);
    // ∫₀⁴ (y + 1)⁻² dy = 0.8
    expect(value.subs({ c: -1 }).N().re).toBeCloseTo(0.8, 12);
  });

  test('an assumption that puts the pole outside: the closed form', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('b > 4'));
    const value = boxedIntegral(ce, inverseSquare('b'), [
      ['y', 0, 4],
    ]).evaluate();
    expect(value.has('Integrate')).toBe(false);
    // ∫₀⁴ (y − 5)⁻² dy = 0.8
    expect(value.subs({ b: 5 }).N().re).toBeCloseTo(0.8, 12);

    ce.assume(ce.parse('k > 0'));
    // The pole of 1/(t + k) is at −k < 0.
    const shifted = boxedIntegral(
      ce,
      ['Divide', 1, ['Add', 't', 'k']],
      [['t', 0, 1]]
    ).evaluate();
    expect(shifted.has('Integrate')).toBe(false);
    expect(shifted.subs({ k: 2 }).N().re).toBeCloseTo(Math.log(1.5), 12);
    // t² + k has no real root: its discriminant −4k is negative.
    const quadratic = boxedIntegral(
      ce,
      ['Divide', 1, ['Add', ['Power', 't', 2], 'k']],
      [['t', 0, 1]]
    ).evaluate();
    expect(quadratic.has('Integrate')).toBe(false);
    expect(quadratic.subs({ k: 1 }).N().re).toBeCloseTo(Math.PI / 4, 12);
  });

  test('other pole sites with a free position', () => {
    const ce = new ComputeEngine();
    // The roots ±√(−m) are in [−1, 1] for −1 ≤ m ≤ 0.
    expect(
      boxedIntegral(
        ce,
        ['Divide', 1, ['Add', ['Power', 't', 2], 'm']],
        [['t', -1, 1]]
      ).evaluate().operator
    ).toBe('Integrate');
    // The poles of tan(t − a) are at a + π/2 + kπ.
    expect(
      boxedIntegral(
        ce,
        ['Tan', ['Subtract', 't', 'a']],
        [['t', 0, 1]]
      ).evaluate().operator
    ).toBe('Integrate');
    // 1/ln(t − a) has a pole at t = a + 1.
    expect(
      boxedIntegral(
        ce,
        ['Divide', 1, ['Ln', ['Subtract', 't', 'a']]],
        [['t', 0, 1]]
      ).evaluate().operator
    ).toBe('Integrate');
  });

  test('an indefinite integral and an integrand with no pole are unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Integrate', inverseSquare('a'), 'y'])
        .evaluate()
        .has('Integrate')
    ).toBe(false);
    expect(
      boxedIntegral(ce, ['Multiply', 'a', 't'], [['t', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('1/2 * a');
  });
});

describe('AN ITERATED INTEGRAL WITH A POLE THAT MOVES WITH THE OUTER VARIABLE', () => {
  // `Integrate(f, Limits(y, …), Limits(x, 3, 4))`: the integral in `x` is
  // evaluated first, and its pole is at `x = y`.
  const iterated = (ce: ComputeEngine, y: [unknown, unknown]) =>
    boxedIntegral(
      ce,
      ['Power', ['Subtract', 'y', 'x'], -2],
      [
        ['y', ...y],
        ['x', 3, 4],
      ]
    );

  test('a moving pole prevents a closed form and gives +∞ numerically', () => {
    const ce = new ComputeEngine();
    const value = iterated(ce, [0, 10]).evaluate();
    // Was `∫₀¹⁰ (−1/(y − 3) + 1/(y − 4)) dy`, a wrong inner value for
    // 3 < y < 4, where the inner integral is +∞.
    expect(value.operator).toBe('Integrate');
    expect(value.toString()).not.toContain('y - 3');
    expect(iterated(ce, [0, 10]).N().toString()).toBe('+oo');
  });

  test('a pole outside for every value of the outer variable', () => {
    const ce = new ComputeEngine();
    // ∫₅¹⁰ ∫₃⁴ (y − x)⁻² dx dy = ln(12/7)
    const value = iterated(ce, [5, 10]).evaluate();
    expect(value.has('Integrate')).toBe(false);
    expect(value.N().re).toBeCloseTo(Math.log(12 / 7), 12);
    // ∫₅^∞ ∫₃⁴ (y − x)⁻² dx dy = ln 2
    const improper = iterated(ce, [5, 'PositiveInfinity']).evaluate();
    expect(improper.has('Integrate')).toBe(false);
    expect(improper.N().re).toBeCloseTo(Math.LN2, 12);
  });
});

describe('AN INTEGRAL WITH NO VALUE: NaN', () => {
  const ce = new ComputeEngine();
  const reciprocal = (numerator: number, a: number, b: number) =>
    boxedIntegral(ce, ['Divide', numerator, 't'], [['t', a, b]]);

  test('an exact integrand that changes sign across a pole', () => {
    const value = reciprocal(1, -1, 1).evaluate();
    expect(value.isNaN).toBe(true);
    expect(reciprocal(1, -1, 1).N().isNaN).toBe(true);
  });

  test('a float operand gives NaN', () => {
    const coefficient = reciprocal(1.5, -1, 1).evaluate();
    expect(coefficient.isNaN).toBe(true);
    const bound = reciprocal(1, -0.5, 1).evaluate();
    expect(bound.isNaN).toBe(true);
  });

  test('poles at both bounds with different signs', () => {
    const body = (c: number) => [
      'Subtract',
      ['Divide', 1, 't'],
      ['Divide', c, ['Subtract', 1, 't']],
    ];
    expect(boxedIntegral(ce, body(1), [['t', 0, 1]]).evaluate().isNaN).toBe(
      true
    );
    const float = boxedIntegral(ce, body(1.5), [['t', 0, 1]]).evaluate();
    expect(float.isNaN).toBe(true);
  });

  test('a one-sign pole is unchanged', () => {
    expect(
      boxedIntegral(ce, ['Power', 't', -2], [['t', -1, 1]])
        .evaluate()
        .toString()
    ).toBe('+oo');
  });

  test('NIntegrate gives NaN', () => {
    const value = ce
      .box(['NIntegrate', ['Function', ['Divide', 1, 't'], 't'], -1, 1])
      .evaluate();
    expect(value.isNaN).toBe(true);
  });
});

describe('A POLE AT A NUMBER, WITH A FREE SYMBOL IN A CONSTANT FACTOR', () => {
  // The pole of `1/(a·t)` at `t = 0` is located, but sampling cannot confirm
  // it while `a` is free. The integrand is split into `(1/a)·(1/t)` and the
  // pole of `1/t` is confirmed. These integrals gave the antiderivative
  // difference: `∫₋₁¹ dt/(a·t)` was `0`, `∫₋₁¹ dt/(a·t²)` was `−2/a`.
  const ce = new ComputeEngine();
  ce.declare('p', 'real');
  ce.assume(ce.parse('p > 0'));
  ce.declare('q', 'real');
  ce.assume(ce.parse('q < 0'));
  const at = (factor: unknown, power: number, a: number, b: number) =>
    boxedIntegral(
      ce,
      ['Divide', 1, ['Multiply', factor, ['Power', 't', power]]],
      [['t', a, b]]
    );

  test('a sign change across the pole: no value', () => {
    // For a ≠ 0 the integrand changes sign across 0; for a = 0 it is
    // undefined everywhere. In both cases the integral has no value.
    expect(at('a', 1, -1, 1).evaluate().isNaN).toBe(true);
    expect(at('a', 3, -1, 1).evaluate().isNaN).toBe(true);
    expect(at(['Add', 'a', 1], 1, -1, 1).evaluate().isNaN).toBe(true);
    const float = boxedIntegral(
      ce,
      ['Divide', 1.5, ['Multiply', 'a', 't']],
      [['t', -1, 1]]
    ).evaluate();
    expect(float.isNaN).toBe(true);
  });

  test('a factor that may be zero: unevaluated', () => {
    // `∫₋₁¹ a/t dt` is 0 for a = 0, and has no value otherwise.
    const e = boxedIntegral(ce, ['Divide', 'a', 't'], [['t', -1, 1]]);
    expect(e.evaluate().operator).toBe('Integrate');
  });

  test('a pole of one sign: the sign of the factor decides', () => {
    expect(at('a', 2, -1, 1).evaluate().operator).toBe('Integrate');
    expect(at('p', 2, -1, 1).evaluate().toString()).toBe('+oo');
    expect(at('q', 2, -1, 1).evaluate().toString()).toBe('-oo');
    expect(at('p', 2, 1, -1).evaluate().toString()).toBe('-oo');
  });

  test('no pole between the bounds: the closed form', () => {
    expect(at('a', 1, 1, 2).evaluate().toString()).toBe('ln(2) / a');
  });

  test('a free symbol that is not a factor: unevaluated', () => {
    // `1/(t·(t² + a² + 1))` has its pole at `t = 0` for every `a`.
    const e = boxedIntegral(
      ce,
      [
        'Divide',
        1,
        ['Multiply', 't', ['Add', ['Square', 't'], ['Square', 'a'], 1]],
      ],
      [['t', -1, 1]]
    );
    expect(e.evaluate().operator).toBe('Integrate');
  });
});

describe('A SYMBOL WITH NO DECLARED TYPE IS REAL, WHATEVER THE ENGINE DID BEFORE', () => {
  // A use of a symbol infers its type: after the antiderivative of
  // `1/(x² + a²)`, the inferred type of `a` is `complex | infinity`. The
  // decision "not declared by the user" reads the provenance of the type,
  // not the type, so the second integral evaluates as in a new engine. It
  // stayed unevaluated in the engine that had computed the first integral.
  test('two integrals in sequence on one engine', () => {
    const ce = new ComputeEngine();
    expect(
      ce.parse('\\int \\frac{1}{x^2+a^2} dx').evaluate().operator
    ).not.toBe('Integrate');
    const second = '\\int_0^1 \\frac{1}{x^2+a^2+1} dx';
    const expected = new ComputeEngine().parse(second).evaluate().toString();
    expect(expected).toBe('arctan(1 / sqrt(a^2 + 1)) / sqrt(a^2 + 1)');
    expect(ce.parse(second).evaluate().toString()).toBe(expected);
  });

  test('a symbol declared by the user is not taken to be real', () => {
    // `∫₀¹ dt/(t + a² + 1)` has a pole at `t = −a² − 1`, which is outside
    // `[0, 1]` only for a real `a`.
    const ce = new ComputeEngine();
    ce.declare('a', 'number');
    const e = ce.parse('\\int_0^1 \\frac{1}{t+a^2+1} dt');
    expect(e.evaluate().operator).toBe('Integrate');
  });
});

describe('A MOVING POLE WITH AN INFINITE BOUND', () => {
  // `∫₃⁴ ∫₀^∞ (y − x)⁻² dy dx`: for each x the inner integral has a pole at
  // `y = x`, inside `[0, +∞)`. The scan for such poles placed its grid on
  // finite ranges only, and `.N()` gave `5140000000000000 ± 440000000000000`.
  const ce = new ComputeEngine();
  const body = ['Power', ['Subtract', 'y', 'x'], -2];

  test.each([
    [
      'inner infinite bound',
      [
        ['y', 0, 'PositiveInfinity'],
        ['x', 3, 4],
      ],
      '+oo',
    ],
    [
      'outer infinite bound',
      [
        ['x', 3, 4],
        ['y', 0, 'PositiveInfinity'],
      ],
      '+oo',
    ],
    [
      'reversed infinite range',
      [
        ['y', 'PositiveInfinity', 0],
        ['x', 3, 4],
      ],
      '-oo',
    ],
    [
      'two infinite bounds',
      [
        ['y', 'NegativeInfinity', 'PositiveInfinity'],
        ['x', 3, 4],
      ],
      '+oo',
    ],
  ])('%s', (_name, limits, expected) => {
    expect(
      boxedIntegral(ce, body, limits as unknown[][])
        .N()
        .toString()
    ).toBe(expected);
  });

  test('a sign change across the moving pole: NaN', () => {
    const e = boxedIntegral(
      ce,
      ['Divide', 1, ['Subtract', 'y', 'x']],
      [
        ['y', 0, 'PositiveInfinity'],
        ['x', 3, 4],
      ]
    );
    expect(e.N().isNaN).toBe(true);
  });

  test('a smooth integrand over infinite ranges is unchanged', () => {
    const e = boxedIntegral(
      ce,
      ['Exp', ['Negate', ['Add', 'x', 'y']]],
      [
        ['y', 0, 'PositiveInfinity'],
        ['x', 0, 'PositiveInfinity'],
      ]
    ).N();
    expect(Math.abs(e.re - 1)).toBeLessThanOrEqual(1e-9);
  });
});
