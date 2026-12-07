import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';
import {
  CUT_POWER,
  cutPower,
  markCutPowers,
  principalBranchPowers,
} from '../../../../../src/compute-engine/rubi/principal-powers';
import type { Expression } from '../../../../../src/compute-engine/global-types';
import type { Json } from '../../../../../src/compute-engine/rubi/types';

// Rule 2.1 #6 writes `(c+dx)^FracPart[m] / (−k·(c+dx))^FracPart[m] ·
// Γ(m+1, −k·(c+dx))`. With `m = 1/3` the canonical form of the quotient of
// the two real roots is `−1`, so the power that cancels the branch cut of
// `Γ` was gone before the driver could write it as a principal value
// (CE-2016). The rule now writes that power as `e^(s·ln z)` when it fires.

const ce = new ComputeEngine();
loadIntegrationRules(ce);

function integrate(f: Expression): Expression {
  const F = ce.expr(['Integrate', f.json, 'x']).evaluate();
  expect(F.has('Integrate')).toBe(false);
  return F;
}

function expectDerivativeIsIntegrand(
  f: Expression,
  xs: number[],
  values: Record<string, number> = {}
): void {
  const F = integrate(f);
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

const both = (a: number, b: number) => [-b, -a, a, b];

describe('CE-2032: a literal exponent with an odd denominator times an exponential', () => {
  test.each([
    ['\\sqrt[3]{x} e^{x}'],
    ['x^{-1/3} e^{x}'],
    ['x^{4/3} e^{x}'],
    ['x^{4/3} \\sinh(x)'],
    ['\\sqrt[3]{x} e^{-x}'],
    ['e^{x^3}'],
    ['x^{2/3} e^{x}'],
  ])('%s, for x > 0 and x < 0', (latex) =>
    expectDerivativeIsIntegrand(ce.parse(latex), both(0.3, 0.7))
  );

  // A power whose base is the argument of the gamma function (`x`, for
  // `e^(−x)`) and that comes from the integrand keeps its real root.
  test('the power of the integrand keeps its form next to Γ(s, x)', () => {
    const F = integrate(ce.parse('\\sqrt[3]{x} e^{-x}'));
    const json = JSON.stringify(F.json);
    expect(json).toContain('["Root","x",3]');
    expect(json).toContain('["Ln","x"]');
  });

  // The power is written by the rule, so the driver does not skip it for an
  // integrand that holds an incomplete gamma function (CE-2038).
  test('an integrand that also holds an incomplete gamma function', () =>
    expectDerivativeIsIntegrand(
      ce.expr([
        'Add',
        ['Gamma', 's', 'z'],
        ['Multiply', ['Power', 'x', 'm'], ['Exp', 'x']],
      ]),
      [0.3, 0.6],
      { s: 1.3, z: 0.7, m: 1 / 3 }
    ));
});

describe('CE-2032: markCutPowers', () => {
  const marked = (json: Json): Json[][] => {
    const out: Json[][] = [];
    const visit = (j: Json) => {
      if (!Array.isArray(j)) return;
      if (j[0] === CUT_POWER) out.push(j);
      j.forEach(visit);
    };
    visit(markCutPowers(json));
    return out;
  };

  // The right side of rule 2.1 #6.
  const rule6: Json = [
    'Negate',
    [
      'Multiply',
      [
        'Divide',
        [
          'Multiply',
          [
            'Power',
            'F',
            [
              'Multiply',
              'g',
              ['Subtract', 'e_var', ['Divide', ['Multiply', 'c', 'f'], 'd']],
            ],
          ],
          ['Power', ['Add', 'c', ['Multiply', 'd', 'x']], ['FracPart', 'm']],
        ],
        [
          'Multiply',
          'd',
          [
            'Power',
            ['Negate', ['Divide', ['Multiply', 'f', 'g', ['Ln', 'F']], 'd']],
            ['Add', ['IntPart', 'm'], 1],
          ],
          [
            'Power',
            [
              'Negate',
              [
                'Divide',
                [
                  'Multiply',
                  'f',
                  'g',
                  ['Ln', 'F'],
                  ['Add', 'c', ['Multiply', 'd', 'x']],
                ],
                'd',
              ],
            ],
            ['FracPart', 'm'],
          ],
        ],
      ],
      [
        'Gamma',
        ['Add', 'm', 1],
        [
          'Multiply',
          ['Negate', ['Divide', ['Multiply', 'f', 'g', ['Ln', 'F']], 'd']],
          ['Add', 'c', ['Multiply', 'd', 'x']],
        ],
      ],
    ],
  ];

  test('rule 2.1 #6: only the power of the argument of Γ is marked', () => {
    const powers = marked(rule6);
    expect(powers).toHaveLength(1);
    expect(powers[0][2]).toEqual(['FracPart', 'm']);
  });

  test('a right side without a special function is returned as is', () => {
    const rhs: Json = ['Multiply', ['Power', ['Negate', 'x'], 'm'], 'x'];
    expect(markCutPowers(rhs)).toBe(rhs);
  });

  test('a power in another term of a sum is not marked', () => {
    const rhs: Json = [
      'Add',
      ['Power', ['Negate', 'x'], 'm'],
      [
        'Multiply',
        ['Power', ['Negate', 'x'], 'm'],
        ['Gamma', 'm', ['Negate', 'x']],
      ],
    ];
    expect(marked(rhs)).toHaveLength(1);
  });

  test('a power of the complement of the argument of ₂F₁ is marked', () => {
    const rhs: Json = [
      'Multiply',
      ['Power', ['Subtract', 1, 'x'], 'p'],
      ['Hypergeometric2F1', 'a', 'b', 'c', 'x'],
    ];
    expect(marked(rhs)).toHaveLength(1);
  });

  test('the integrand of a nested Int is not visited', () => {
    const rhs: Json = [
      'Multiply',
      ['Int', ['Power', ['Negate', 'x'], 'm'], 'x'],
      ['Gamma', 'm', ['Negate', 'x']],
    ];
    expect(marked(rhs)).toHaveLength(0);
  });
});

describe('CE-2032: cutPower', () => {
  const x = ce.symbol('x');
  test('a real root of a base that can be negative is a principal value', () => {
    const p = cutPower(ce, x.neg(), ce.number([1, 3]));
    expect(p.has('Ln')).toBe(true);
  });

  test('an integer exponent or a nonnegative base keeps the power', () => {
    expect(cutPower(ce, x.neg(), ce.number(2)).has('Ln')).toBe(false);
    expect(cutPower(ce, x.neg(), ce.number([1, 2])).has('Ln')).toBe(false);
    expect(
      cutPower(ce, ce.function('Abs', [x]), ce.number([1, 3])).has('Ln')
    ).toBe(false);
  });
});

describe('CE-2032: a cut settled by a principal power in the product', () => {
  test('principalBranchPowers leaves the real root of the integrand', () => {
    // ∛x / e^(ln(x)/3) · Γ(7/3, x): the rule settled the cut of Γ, and ∛x
    // comes from the integrand.
    const e = ce.expr([
      'Multiply',
      ['Root', 'x', 3],
      ['Exp', ['Multiply', ['Rational', -1, 3], ['Ln', 'x']]],
      ['Gamma', ['Rational', 7, 3], 'x'],
    ]);
    expect(principalBranchPowers(ce, e)).toBe(e);
  });

  test('without the principal power, the real root is rewritten', () => {
    const e = ce.expr([
      'Divide',
      ['Gamma', ['Rational', 7, 3], 'x'],
      ['Root', 'x', 3],
    ]);
    expect(principalBranchPowers(ce, e).has('Ln')).toBe(true);
  });
});
