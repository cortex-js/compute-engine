import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';
import { principalBranchPowers } from '../../../../../src/compute-engine/rubi/principal-powers';
import type { Expression } from '../../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../../src/math-json/types';

// The Rubi rules write `z^s` for the principal value. The engine gives the
// real root of a negative `z` when `s` is a rational with an odd denominator
// (`(−8)^(2/3) = 4`). Next to an incomplete gamma function of `z`, or a
// hypergeometric function of `1 − z`, only the principal value gives an
// antiderivative, so the driver writes these powers as `e^(s·ln z)`.
//
// The check compares a central difference of the answer with the integrand.
// The parameter values make the base of such a power negative while every
// base of the integrand is positive.

const ce = new ComputeEngine();
loadIntegrationRules(ce);

function integrate(latex: string): { f: Expression; F: Expression } {
  const f = ce.parse(latex);
  const F = ce.expr(['Integrate', f.json, 'x']).evaluate();
  expect(F.has('Integrate')).toBe(false);
  return { f, F };
}

function expectDerivativeIsIntegrand(
  latex: string,
  values: Record<string, number>,
  xs: number[]
): void {
  const { f, F } = integrate(latex);
  const at = (e: Expression, x: number) => e.subs({ ...values, x }).N();
  const h = 1e-5;
  for (const x of xs) {
    const upper = at(F, x + h);
    const lower = at(F, x - h);
    const expected = at(f, x);
    const error = Math.hypot(
      (upper.re - lower.re) / (2 * h) - expected.re,
      (upper.im - lower.im) / (2 * h) - expected.im
    );
    expect(error).toBeLessThan(
      1e-6 * Math.max(1, Math.hypot(expected.re, expected.im))
    );
  }
}

// m + 1 = 7/2, 1/n = 2/3, (m + 1)/n = 7/3 and p = 4/5: the engine reads
// these machine numbers as rationals, two of them with an odd denominator.
const symbolic = {
  a: 1.7,
  b: 0.6,
  c: 2.3,
  d: 1.1,
  f: 1.3,
  g: 0.9,
  m: 2.5,
  n: 1.5,
  p: 0.8,
};
const points = [0.21, 0.47, 0.83];

describe('CE-2016: a symbolic exponent that gets a rational value with an odd denominator', () => {
  test('a power of x times a power of a logarithm (incomplete gamma)', () =>
    expectDerivativeIsIntegrand(
      '(f x)^m (a+b\\ln(c x^n))^p',
      symbolic,
      points
    ));

  test('sinh of a power of x (incomplete gamma of ±d·xⁿ)', () =>
    expectDerivativeIsIntegrand('\\sinh(c+d x^n)', symbolic, points));

  test('a power of x times sinh² of a power of x', () =>
    expectDerivativeIsIntegrand('(g x)^m \\sinh(a+b x^n)^2', symbolic, points));

  test('a linear factor times two powers of linear factors (hypergeometric)', () =>
    expectDerivativeIsIntegrand('(a+bx)(c+dx)^n(g+fx)^p', symbolic, points));

  test('a squared linear factor times two powers of linear factors', () =>
    expectDerivativeIsIntegrand('(a+bx)^2(c+dx)^n(g+fx)^p', symbolic, points));

  test('a power of a linear factor times an exponential, on both sides of the zero of the base', () =>
    expectDerivativeIsIntegrand(
      '(c+dx)^m e^{g x}',
      { c: 1.3, d: 0.7, g: 0.9, m: 2.2 },
      [-1.3, -0.4, 0.3, 0.7]
    ));
});

describe('CE-2016: literal exponents with an odd denominator', () => {
  // With b·c − a·d < 0 the argument of the hypergeometric function is above
  // 1, on its branch cut.
  test('a cube root over a power 2/3 of linear factors, b·c − a·d < 0', () =>
    expectDerivativeIsIntegrand(
      '\\frac{\\sqrt[3]{a+bx}}{(c+dx)^{2/3}}',
      { a: 2.3103, b: 1.2853, c: 1.259, d: 0.7321 },
      [0.31, 0.52]
    ));

  test('the same integral with b·c − a·d > 0', () =>
    expectDerivativeIsIntegrand(
      '\\frac{\\sqrt[3]{a+bx}}{(c+dx)^{2/3}}',
      { a: 1.259, b: 1.2853, c: 2.3103, d: 0.7321 },
      [0.31, 0.52]
    ));

  test('two powers −4/3 of linear factors, b·c − a·d < 0', () =>
    expectDerivativeIsIntegrand(
      '\\frac{1}{(a+bx)^{4/3}(c+dx)^{4/3}}',
      { a: 1.465, b: 2.5631, c: 1.208, d: 2.7091 },
      [0.31, 0.52]
    ));

  test('a square of a linear factor over two cube roots, b·c − a·d < 0', () =>
    expectDerivativeIsIntegrand(
      '\\frac{1}{(a+bx)^2\\sqrt[3]{c+dx}\\sqrt[3]{bc+ad+2bdx}}',
      { a: 0.8992, b: 0.9917, c: 1.2733, d: 2.8976 },
      [0.31, 0.52]
    ));

  test('a power 2/3 of x times an exponential, for x > 0 and x < 0', () =>
    expectDerivativeIsIntegrand('x^{2/3} e^{x}', {}, [-1.3, -0.4, 0.3, 0.7]));
});

describe('CE-2016: powers that keep their form', () => {
  test('an answer without a gamma or hypergeometric function has no logarithm', () => {
    expect(integrate('x^m').F.has('Ln')).toBe(false);
    expect(integrate('\\sqrt[3]{a+bx}').F.has('Ln')).toBe(false);
  });

  test('a power that comes from the integrand stays a power next to a gamma function', () => {
    const { F } = integrate('(f x)^m (a+b\\ln(c x^n))^p');
    const json = JSON.stringify(F.json);
    expect(json).toContain('["Power",["Multiply","f","x"],["Add","m",1]]');
    // The power of the argument of the gamma function is written with a
    // logarithm: it is `-p·ln(…)` in the exponent of the exponential factor.
    expect(json).toMatch(
      /\["Power","ExponentialE",\["Add",.*\["Negate",\["Multiply","p",\["Ln",/
    );
  });

  // The cut of ₂F₁(a, b; c; x) is x > 1. For x < 0 the real root of
  // x^(4/3) is the value that agrees with the integrand.
  test('a power of the argument of a hypergeometric function, for x < 0', () => {
    expect(integrate('\\sqrt[3]{x}\\sqrt{1-x}').F.has('Ln')).toBe(false);
    expectDerivativeIsIntegrand(
      '\\sqrt[3]{x}\\sqrt{1-x}',
      {},
      [-1.3, -0.4, 0.3, 0.7]
    );
  });

  // The cube root of −x is a term of the integrand. Its antiderivative keeps
  // the real root, although −x is also the argument of the gamma function of
  // the other term.
  test('another term of the sum with the base of the gamma argument', () =>
    expectDerivativeIsIntegrand(
      '\\sqrt[3]{-x}+x^{2/3}e^{x}',
      {},
      [-1.3, -0.5, 0.5, 0.9]
    ));

  test('an integrand that holds an incomplete gamma function is not rewritten', () => {
    const F = ce
      .expr([
        'Integrate',
        ['Multiply', ['Gamma', 's', 'z'], ['Root', 'z', 3]],
        'x',
      ])
      .evaluate();
    expect(F.has('Integrate')).toBe(false);
    expect(F.has('Ln')).toBe(false);
  });

  // CE-2038: only the gamma call of the integrand is left out of the
  // rewrite. The power that rule 1.1.1.2 #39 writes for the other term is
  // still the principal value.
  test('a gamma function in the integrand does not keep the real root of another term', () =>
    expectDerivativeIsIntegrand(
      '\\frac{\\sqrt[3]{a+bx}}{(c+dx)^{2/3}}+\\Gamma(s,z)',
      { a: 2.3103, b: 1.2853, c: 1.259, d: 0.7321, s: 1.3, z: 0.7 },
      [0.31, 0.52]
    ));
});

describe('CE-2016: the explanation of the integral', () => {
  // Rule 1.1.1.2 #39 writes a power in front of an integral that a later
  // rule gives as a hypergeometric function. The rule that writes the power
  // has no such function, so the driver rewrites the power in its result.
  // (A rule that writes its own principal power, such as 2.1 #6 for
  // `x^m e^x`, gives no such step: see CE-2032.)
  test('the principal-value power is a step of its own, before the result', () => {
    const explanation = ce
      .parse('\\int \\frac{\\sqrt[3]{a+bx}}{(c+dx)^{2/3}}\\,dx')
      .explain('Integrate');
    const ids = explanation.steps.map((s) => s.id);
    expect(ids).toContain('integrate.principal-powers');
    expect(explanation.steps.at(-1)!.value.isSame(explanation.result)).toBe(
      true
    );
    expect(explanation.result.has('Ln')).toBe(true);
  });

  test('an answer without such a power has no such step', () => {
    const explanation = ce.parse('\\int x^m\\,dx').explain('Integrate');
    expect(explanation.steps.map((s) => s.id)).not.toContain(
      'integrate.principal-powers'
    );
  });
});

describe('CE-2016: principalBranchPowers', () => {
  const rewritten = (json: MathJsonExpression): Expression =>
    principalBranchPowers(ce, ce.expr(json));
  const expectSame = (actual: Expression, expected: MathJsonExpression) =>
    expect(actual.json).toEqual(ce.expr(expected).json);
  const expectUnchanged = (json: MathJsonExpression) => {
    const e = ce.expr(json);
    expect(principalBranchPowers(ce, e)).toBe(e);
  };

  test('a power of the argument of an incomplete gamma function', () =>
    expectSame(
      rewritten(['Divide', ['Gamma', 's', 'z'], ['Power', 'z', 's']]),
      ['Divide', ['Gamma', 's', 'z'], ['Exp', ['Multiply', 's', ['Ln', 'z']]]]
    ));

  test('a power of 1 − z next to ₂F₁(…; z), with the base written another way', () =>
    expectSame(
      rewritten([
        'Multiply',
        ['Hypergeometric2F1', 'a', 'b', 'c', ['Divide', ['Negate', 'x'], 'k']],
        ['Power', ['Divide', ['Add', 'k', 'x'], 'k'], ['Rational', 2, 3]],
      ]),
      [
        'Multiply',
        ['Hypergeometric2F1', 'a', 'b', 'c', ['Divide', ['Negate', 'x'], 'k']],
        [
          'Exp',
          [
            'Multiply',
            ['Rational', 2, 3],
            ['Ln', ['Divide', ['Add', 'k', 'x'], 'k']],
          ],
        ],
      ]
    ));

  test('an odd root of 1 − z', () =>
    expectSame(
      rewritten([
        'Multiply',
        ['Hypergeometric2F1', 'a', 'b', 'c', 'z'],
        ['Root', ['Subtract', 1, 'z'], 3],
      ]),
      [
        'Multiply',
        ['Hypergeometric2F1', 'a', 'b', 'c', 'z'],
        ['Exp', ['Multiply', ['Rational', 1, 3], ['Ln', ['Subtract', 1, 'z']]]],
      ]
    ));

  test('a power of 1 − x and of 1 − y next to AppellF1(…; x, y)', () =>
    expectSame(
      rewritten([
        'Multiply',
        ['AppellF1', 'a', 'b', 'c', 'd', 'x', 'y'],
        ['Power', ['Subtract', 1, 'x'], 'p'],
        ['Power', ['Subtract', 1, 'y'], 'q'],
      ]),
      [
        'Multiply',
        ['AppellF1', 'a', 'b', 'c', 'd', 'x', 'y'],
        ['Exp', ['Multiply', 'p', ['Ln', ['Subtract', 1, 'x']]]],
        ['Exp', ['Multiply', 'q', ['Ln', ['Subtract', 1, 'y']]]],
      ]
    ));

  test('a power of z itself next to ₂F₁(…; z) is unchanged', () =>
    expectUnchanged([
      'Multiply',
      ['Hypergeometric2F1', 'a', 'b', 'c', 'z'],
      ['Power', 'z', ['Rational', 4, 3]],
    ]));

  test('a power of another base is unchanged', () =>
    expectUnchanged([
      'Multiply',
      ['Gamma', 's', 'z'],
      ['Power', ['Add', 'z', 1], 's'],
    ]));

  test('an integer power, a square root and a power 3/4 are unchanged', () => {
    expectUnchanged(['Multiply', ['Gamma', 's', 'z'], ['Power', 'z', 3]]);
    expectUnchanged(['Multiply', ['Gamma', 's', 'z'], ['Sqrt', 'z']]);
    expectUnchanged([
      'Multiply',
      ['Gamma', 's', 'z'],
      ['Power', 'z', ['Rational', 3, 4]],
    ]);
  });

  test('a power in another term of a sum is unchanged', () =>
    expectSame(
      rewritten([
        'Add',
        ['Divide', ['Gamma', 's', 'z'], ['Power', 'z', 's']],
        ['Power', 'z', ['Rational', 4, 3]],
      ]),
      [
        'Add',
        [
          'Divide',
          ['Gamma', 's', 'z'],
          ['Exp', ['Multiply', 's', ['Ln', 'z']]],
        ],
        ['Power', 'z', ['Rational', 4, 3]],
      ]
    ));

  test('a power that multiplies a sum with the gamma function', () =>
    expectSame(
      rewritten([
        'Divide',
        ['Add', ['Gamma', 's', 'z'], 'c'],
        ['Power', 'z', 's'],
      ]),
      [
        'Divide',
        ['Add', ['Gamma', 's', 'z'], 'c'],
        ['Exp', ['Multiply', 's', ['Ln', 'z']]],
      ]
    ));

  // With sample values in an arithmetic progression, a + c and 2b have the
  // same value at every sample point.
  test('a base with a linear relation to the gamma argument is unchanged', () =>
    expectUnchanged([
      'Multiply',
      ['Gamma', 's', ['Add', 'a', 'c']],
      ['Root', ['Multiply', 2, 'b'], 3],
    ]));

  test('a small base of the opposite sign is unchanged', () =>
    expectUnchanged([
      'Multiply',
      ['Gamma', 's', ['Multiply', 1e-12, 'x']],
      ['Power', ['Multiply', -1e-12, 'x'], 's'],
    ]));

  test('a small base that is the gamma argument is rewritten', () =>
    expectSame(
      rewritten([
        'Multiply',
        ['Gamma', 's', ['Multiply', 1e-12, 'x']],
        ['Power', ['Multiply', 1e-12, 'x'], 's'],
      ]),
      [
        'Multiply',
        ['Gamma', 's', ['Multiply', 1e-12, 'x']],
        ['Exp', ['Multiply', 's', ['Ln', ['Multiply', 1e-12, 'x']]]],
      ]
    ));

  test('the complete gamma function has no branch cut to cancel', () =>
    expectUnchanged(['Multiply', ['Gamma', 'z'], ['Power', 'z', 's']]));

  test('an expression without a special function is unchanged', () =>
    expectUnchanged(['Multiply', 'x', ['Power', 'z', 's']]));

  test('a cut of the integrand is left alone, another cut is not', () => {
    const integrand = ce.expr([
      'Multiply',
      ['Gamma', 's', 'z'],
      ['Root', 'z', 3],
    ]);
    const e = ce.expr([
      'Add',
      ['Multiply', ['Gamma', 's', 'z'], ['Root', 'z', 3]],
      ['Multiply', ['Gamma', 't', 'w'], ['Root', 'w', 3]],
    ]);
    expectSame(principalBranchPowers(ce, e, integrand), [
      'Add',
      ['Multiply', ['Gamma', 's', 'z'], ['Root', 'z', 3]],
      [
        'Multiply',
        ['Gamma', 't', 'w'],
        ['Exp', ['Multiply', ['Rational', 1, 3], ['Ln', 'w']]],
      ],
    ]);
  });
});
