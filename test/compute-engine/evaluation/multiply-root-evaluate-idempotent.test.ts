import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

const ce = new ComputeEngine();

const cube = (x: MathJsonExpression): MathJsonExpression => ['Root', x, 3];

// A product of cube roots of positive rationals is one root of the product,
// folded on the first pass.
const cases: [string, MathJsonExpression, string][] = [
  ['∛2·∛5', ['Multiply', cube(2), cube(5)], '["Root",10,3]'],
  ['∛2·∛3·∛5', ['Multiply', cube(2), cube(3), cube(5)], '["Root",30,3]'],
  [
    '∛(1/2)·∛(5/3)',
    ['Multiply', cube(['Rational', 1, 2]), cube(['Rational', 5, 3])],
    '["Root",["Rational",5,6],3]',
  ],
  [
    '3·∛2·∛5',
    ['Multiply', 3, cube(2), cube(5)],
    '["Multiply",3,["Root",10,3]]',
  ],
  [
    '∛(-5/3)·∛(1/2) stays split',
    ['Multiply', cube(['Rational', -5, 3]), cube(['Rational', 1, 2])],
    '["Multiply",["Root",["Rational",-5,3],3],["Root",["Rational",1,2],3]]',
  ],
];

describe('a product of roots has the same form after every evaluation pass', () => {
  for (const [name, input, expected] of cases) {
    test(`${name} = ${expected} (evaluate, once and again)`, () => {
      const once = ce.box(input).evaluate();
      expect(JSON.stringify(once.json)).toBe(expected);
      expect(JSON.stringify(once.evaluate().json)).toBe(expected);
    });

    test(`${name} = ${expected} (simplify)`, () => {
      expect(JSON.stringify(ce.box(input).simplify().json)).toBe(expected);
    });

    test(`${name}: N() agrees with the exact value`, () => {
      const exact = ce.box(input).evaluate().N().re;
      expect(ce.box(input).N().re).toBeCloseTo(exact, 12);
    });
  }

  // With a coefficient, a radicand that is not a literal (`1 + (2/3)√15`)
  // stays apart from the rational one.
  const radicand: MathJsonExpression = [
    'Add',
    1,
    ['Multiply', ['Rational', 2, 3], ['Sqrt', 15]],
  ];
  const roots: MathJsonExpression[] = [
    cube(['Rational', 1, 2]),
    cube(radicand),
  ];
  const coefficients: [string, MathJsonExpression][] = [
    ['3', 3],
    ['√2', ['Sqrt', 2]],
    ['√15/10', ['Divide', ['Sqrt', 15], 10]],
  ];

  for (const [name, coefficient] of coefficients) {
    test(`${name}·∛(1/2)·∛(1+⅔√15) is the same after one pass and two`, () => {
      const once = ce.box(['Multiply', coefficient, ...roots]).evaluate();
      expect(once.evaluate().isSame(once)).toBe(true);
    });

    test(`${name}·∛(1/2)·∛(1+⅔√15) is ${name} times the product of the roots`, () => {
      const bare = ce.box(['Multiply', ...roots]).evaluate();
      const withCoefficient = ce
        .box(['Multiply', coefficient, ...roots])
        .evaluate();
      expect(
        withCoefficient.isSame(
          ce.box(['Multiply', coefficient, bare]).evaluate()
        )
      ).toBe(true);
    });
  }

  // `∛2·∛y` and `∛(2y)` have the same value: a sum and a quotient cancel them.
  for (const y of ['Pi', 'y']) {
    for (const n of [3, 4]) {
      const root = (x: MathJsonExpression): MathJsonExpression => [
        'Root',
        x,
        n,
      ];
      const split: MathJsonExpression = ['Multiply', root(2), root(y)];
      const merged = root(['Multiply', 2, y]);

      test(`the difference of the two forms is 0 (index ${n}, ${y})`, () => {
        expect(ce.box(['Subtract', split, merged]).evaluate().json).toBe(0);
        expect(
          ce
            .box(['Subtract', ['Multiply', 3, split], ['Multiply', 3, merged]])
            .evaluate().json
        ).toBe(0);
      });

      test(`the quotient of the two forms is 1 (index ${n}, ${y})`, () => {
        expect(ce.box(['Divide', split, merged]).evaluate().json).toBe(1);
      });

      test(`a common root cancels (index ${n}, ${y})`, () => {
        expect(ce.box(['Divide', merged, root(2)]).evaluate().json).toEqual(
          root(y)
        );
      });
    }
  }

  // The root of a product of numbers can be a number, or can leave one: it is
  // multiplied with the other numbers.
  for (const [latex, expected] of [
    ['3\\sqrt[3]{2}\\sqrt[3]{\\frac12}', 3],
    ['3\\sqrt[3]{12}\\sqrt[3]{18}', 18],
    ['y\\sqrt[3]{2}\\sqrt[3]{\\frac12}', 'y'],
  ] as [string, MathJsonExpression][])
    test(`${latex} is ${JSON.stringify(expected)} on the first pass`, () => {
      expect(ce.parse(latex).evaluate().json).toEqual(expected);
    });

  // A product that is only one root is written as that root, which the rules
  // of the powers and of the logarithms read.
  for (const [latex, expected] of [
    ['\\sqrt[3]{2}\\sqrt[3]{\\pi}', '\\sqrt[3]{2\\pi}'],
    ['(\\sqrt[3]{2}\\sqrt[3]{\\pi})^{3/2}', '\\sqrt{2\\pi}'],
    ['\\ln(\\sqrt[3]{2}\\sqrt[3]{\\pi})', '\\frac13\\ln(2\\pi)'],
    ['(\\sqrt[3]{2}\\sqrt[3]{\\pi})^{-3}', '\\frac{1}{2\\pi}'],
  ])
    test(`${latex} is ${expected}`, () => {
      const once = ce.parse(latex).evaluate();
      expect(once.isSame(ce.parse(expected).evaluate())).toBe(true);
      expect(once.evaluate().isSame(once)).toBe(true);
    });

  test('the inverse of a root of a product terminates', () => {
    const e = ce.parse('\\frac{1}{\\sqrt[3]{2\\pi}}').evaluate();
    expect(e.evaluate().isSame(e)).toBe(true);
    expect(e.N().re).toBeCloseTo((2 * Math.PI) ** (-1 / 3), 12);
  });

  // The roots of two constants are written as one root, whose inverse is not
  // made from its factors again.
  for (const [n, value] of [
    [3, 0.40273409687572],
    [4, 0.505549633683487],
  ])
    test(`the inverse of a product of roots of two constants (CE-4474, index ${n})`, () => {
      const e = ce
        .parse(`\\frac{1}{\\sqrt[${n}]{\\pi}\\sqrt[${n}]{1+\\sqrt{15}}}`)
        .evaluate();
      expect(e.json).toEqual([
        'Divide',
        1,
        ['Root', ['Multiply', 'Pi', ['Add', 1, ['Sqrt', 15]]], n],
      ]);
      expect(e.evaluate().isSame(e)).toBe(true);
      expect(e.N().re).toBeCloseTo(value, 12);
    });

  // With a factor that is a number or that can be negative, the roots of the
  // constants are one root in the divisor.
  for (const [latex, expected] of [
    ['(\\pi e)^{-1/3}', (Math.PI * Math.E) ** (-1 / 3)],
    ['\\frac{1}{\\sqrt[3]{2\\pi e}}', (2 * Math.PI * Math.E) ** (-1 / 3)],
    ['\\frac{1}{\\sqrt[3]{-\\pi e}}', -((Math.PI * Math.E) ** (-1 / 3))],
  ] as [string, number][])
    test(`${latex} has a value (CE-4474)`, () => {
      const e = ce.parse(latex).evaluate();
      expect(e.evaluate().isSame(e)).toBe(true);
      expect(e.N().re).toBeCloseTo(expected, 12);
    });

  test('the inverse of a root of a product with a variable (CE-4474)', () => {
    const e = ce.parse('\\frac{1}{\\sqrt[3]{\\pi e t}}').evaluate();
    expect(e.subs({ t: -2 }).N().re).toBeCloseTo(
      -((2 * Math.PI * Math.E) ** (-1 / 3)),
      12
    );
  });

  // The number 2 is a factor of the sum: its root stays apart in the divisor.
  test('a number taken out of a sum stays apart in the inverse (CE-4474)', () => {
    const e = ce.parse('(\\pi(2+2\\pi))^{-1/4}');
    expect(e.toString()).toBe('1 / (root(4)(2) * root(4)(pi * (1 + pi)))');
    expect(e.evaluate().isSame(e)).toBe(true);
  });

  test('Factor of a quotient by the root of a product with a square (CE-4617)', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'real');
    ce.declare('s', 'real');
    ce.declare('p', 'real<0..>');
    const e = ce
      .box([
        'Factor',
        ['Divide', 3, ['Root', ['Multiply', ['Power', 'r', 2], 'p', 's'], 3]],
      ])
      .evaluate();
    // r²·p·s is -13.5
    expect(e.subs({ r: -1.5, s: -2, p: 3 }).N().re).toBeCloseTo(
      -3 / Math.cbrt(13.5),
      12
    );
  });

  // Two draws are not one factor, so their roots are always written as one
  // root of a product.
  for (const n of [-3, -6])
    test(`the product of two powers 1/${n} of a draw (CE-4213)`, () => {
      const r = () => ce.box(['Power', ['Random'], ['Rational', 1, n]]);
      const e = r().mul(r());
      expect(e.json).toEqual([
        'Divide',
        1,
        ['Root', ['Multiply', ['Random'], ['Random']], -n],
      ]);
      expect(e.N().re).toBeGreaterThanOrEqual(1);
    });

  test('roots with a complex factor are not merged', () => {
    // At r = -1 the two terms are different roots
    const e = ce.parse('\\sqrt[3]{ir}-\\sqrt[3]{i}\\sqrt[3]{r}').evaluate();
    expect(e.json).not.toBe(0);
  });

  test('a root with an exact factor cancels with its multiple', () => {
    const e = ce.parse('\\sqrt[3]{16y}-2\\sqrt[3]{2y}');
    expect(e.evaluate().json).toBe(0);
  });

  test('a root with no like term in a sum is kept as written', () => {
    const e = ce.parse('\\sqrt[3]{2y}+1').evaluate();
    expect(e.json).toEqual(['Add', ['Root', ['Multiply', 2, 'y'], 3], 1]);
  });

  test('the parse route gives the same form', () => {
    const once = ce.parse('\\sqrt[3]{2}\\cdot\\sqrt[3]{5}').evaluate();
    expect(JSON.stringify(once.json)).toBe('["Root",10,3]');
  });
});

// `(c·x)^e` is `c^e·x^e` for a complex `c` only when `x` is not negative. Each
// form is read at `r = -1` after it is computed.
describe('a complex factor stays under the root (CE-4472)', () => {
  const engine = () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'real');
    ce.declare('p', 'real<0..>');
    ce.declare('z', 'complex');
    ce.declare('h', 'real');
    return ce;
  };
  const ir: MathJsonExpression = ['Multiply', 'ImaginaryUnit', 'r'];
  const third: MathJsonExpression = ['Rational', 1, 3];
  const S = Math.SQRT1_2;

  // The values are the principal ones at `r = -1`, `z = -1 - i`
  const cases: [string, MathJsonExpression, number, number][] = [
    ['3∛(i·r)', ['Multiply', 3, ['Root', ir, 3]], 1.5 * Math.sqrt(3), -1.5],
    [
      '√r·√i - √(r·i)',
      [
        'Subtract',
        ['Multiply', ['Sqrt', 'r'], ['Sqrt', 'ImaginaryUnit']],
        ['Sqrt', ['Multiply', 'r', 'ImaginaryUnit']],
      ],
      -Math.SQRT2,
      Math.SQRT2,
    ],
    ['√(i·r)', ['Sqrt', ir], S, -S],
    ['3/√(i·r)', ['Divide', 3, ['Sqrt', ir]], 3 * S, 3 * S],
    ['√(i·r)/√r', ['Divide', ['Sqrt', ir], ['Sqrt', 'r']], -S, -S],
    [
      '3·√((3+4i)·r)',
      ['Multiply', 3, ['Sqrt', ['Multiply', ['Complex', 3, 4], 'r']]],
      3,
      -6,
    ],
    [
      '3·√(i·r - i)',
      ['Multiply', 3, ['Sqrt', ['Subtract', ir, 'ImaginaryUnit']]],
      3,
      -3,
    ],
    [
      '3·∛(r·z)',
      ['Multiply', 3, ['Root', ['Multiply', 'r', 'z'], 3]],
      3 * 2 ** (1 / 6) * Math.cos(Math.PI / 12),
      3 * 2 ** (1 / 6) * Math.sin(Math.PI / 12),
    ],
    // `simplify()` reads the factors of a root one by one
    [
      '∛((8+i)·r)',
      ['Root', ['Multiply', ['Complex', 8, 1], 'r'], 3],
      65 ** (1 / 6) * Math.cos((Math.atan2(1, 8) - Math.PI) / 3),
      65 ** (1 / 6) * Math.sin((Math.atan2(1, 8) - Math.PI) / 3),
    ],
    [
      '∛(i·r³)',
      ['Power', ['Multiply', 'ImaginaryUnit', ['Power', 'r', 3]], third],
      Math.sqrt(3) / 2,
      -0.5,
    ],
    // `ln(r)` and `r^(3/2)` are not real for a negative `r`
    [
      '3·∛(r·ln(r))',
      ['Multiply', 3, ['Root', ['Multiply', 'r', ['Ln', 'r']], 3]],
      1.5 * Math.sqrt(3) * Math.cbrt(Math.PI),
      -1.5 * Math.cbrt(Math.PI),
    ],
    [
      '∛(r³·ln(r))',
      ['Root', ['Multiply', ['Power', 'r', 3], ['Ln', 'r']], 3],
      (Math.sqrt(3) / 2) * Math.cbrt(Math.PI),
      -0.5 * Math.cbrt(Math.PI),
    ],
    [
      '3·∛(-8·ln(r))',
      ['Multiply', 3, ['Root', ['Multiply', -8, ['Ln', 'r']], 3]],
      3 * Math.sqrt(3) * Math.cbrt(Math.PI),
      -3 * Math.cbrt(Math.PI),
    ],
    [
      '∛(-2·r^(3/2))',
      ['Root', ['Multiply', -2, ['Power', 'r', ['Rational', 3, 2]]], 3],
      (Math.cbrt(2) * Math.sqrt(3)) / 2,
      Math.cbrt(2) / 2,
    ],
    // The exponent `h` is 1/2, assigned after the form is computed
    [
      '3·∛(-2.5·r^h)',
      ['Multiply', 3, ['Root', ['Multiply', -2.5, ['Power', 'r', 'h']], 3]],
      (3 * Math.cbrt(2.5) * Math.sqrt(3)) / 2,
      -1.5 * Math.cbrt(2.5),
    ],
    // `log_r(2)` is `ln(2)/(iπ)`
    [
      '3·∛(r·log_r(2))',
      ['Multiply', 3, ['Root', ['Multiply', 'r', ['Log', 2, 'r']], 3]],
      (3 * Math.cbrt(Math.LN2 / Math.PI) * Math.sqrt(3)) / 2,
      1.5 * Math.cbrt(Math.LN2 / Math.PI),
    ],
    // A negative float has a real cube root
    [
      '3·∛(-2.5r)',
      ['Multiply', 3, ['Root', ['Multiply', -2.5, 'r'], 3]],
      3 * Math.cbrt(2.5),
      0,
    ],
    [
      '3·(-2.5r)^(2/3)',
      ['Multiply', 3, ['Power', ['Multiply', -2.5, 'r'], ['Rational', 2, 3]]],
      3 * Math.cbrt(6.25),
      0,
    ],
    // `N()` takes the numeric factor out of a square root
    ['√(-2r)', ['Sqrt', ['Multiply', -2, 'r']], Math.SQRT2, 0],
    ['√(-r)', ['Sqrt', ['Negate', 'r']], 1, 0],
  ];

  for (const [name, input, re, im] of cases)
    for (const route of ['evaluate', 'N', 'simplify', 'Expand', 'Factor'])
      test(`${name} has the same value after ${route}`, () => {
        const ce = engine();
        const e = ce.box(input);
        const result =
          route === 'evaluate'
            ? e.evaluate()
            : route === 'N'
              ? e.N()
              : route === 'simplify'
                ? e.simplify()
                : ce.box([route, input]).evaluate();
        ce.assign('r', -1);
        ce.assign('z', ce.box(['Complex', -1, -1]));
        ce.assign('h', ce.box(['Rational', 1, 2]));
        const value = result.N();
        expect(value.re).toBeCloseTo(re, 10);
        expect(value.im).toBeCloseTo(im, 10);
      });

  test('a complex factor is taken out when the other factor is not negative', () => {
    const ce = engine();
    const e = (x: MathJsonExpression) => ce.box(x).evaluate();
    expect(
      e(['Multiply', 3, ['Sqrt', ['Multiply', 'ImaginaryUnit', 'p']]]).isSame(
        e(['Multiply', 3, ['Sqrt', 'ImaginaryUnit'], ['Sqrt', 'p']])
      )
    ).toBe(true);
    expect(
      e([
        'Subtract',
        ['Multiply', ['Sqrt', 'p'], ['Sqrt', 'ImaginaryUnit']],
        ['Sqrt', ['Multiply', 'p', 'ImaginaryUnit']],
      ]).json
    ).toBe(0);
  });

  test('the sign of a negative float is exact for a large odd exponent', () => {
    // As doubles, the numerator is even
    const ce = engine();
    const e = ce.box([
      'Multiply',
      3,
      [
        'Power',
        ['Multiply', -2.5, 'r'],
        ['Rational', { num: '9007199254740993' }, { num: '9007199254740991' }],
      ],
    ]);
    ce.assign('r', 1);
    expect(e.evaluate().N().re).toBeCloseTo(-7.5, 10);
  });

  test('the value held by a variable does not decide the split', () => {
    const ce = engine();
    ce.assign('r', 4);
    // The canonical quotient takes the coefficient out of its divisor
    const e = ce.box(['Divide', 3, ['Sqrt', ir]]);
    ce.assign('r', -1);
    const value = e.N();
    expect(value.re).toBeCloseTo(3 * S, 10);
    expect(value.im).toBeCloseTo(3 * S, 10);
  });
});

describe('a power or a product reaches its final form in one evaluation (CE-4476)', () => {
  const ce = new ComputeEngine();
  ce.declare('A', 'matrix<2x2>');
  ce.declare('B', 'matrix<2x2>');

  // The three programs of the issue, then the other shapes of the base
  for (const [latex, expected] of [
    ['(2r)^{-3}', '1 / (8r^3)'],
    ['3\\sqrt[3]{6}\\sqrt[3]{36}', '18'],
    ['(\\sqrt[4]{\\pi}\\sqrt[4]{2x})^2', 'sqrt(2) * sqrt(pi) * sqrt(x)'],
    ['(-2r)^{-3}', '-1 / (8r^3)'],
    ['(-rs)^{-3}', '-1 / (r^3 * s^3)'],
    ['(\\frac{2r}{3})^{-3}', '27 / (8r^3)'],
    ['(2(x+1))^{-3}', '1 / (8(x + 1)^3)'],
    ['(2(x+1))^3', '8(x + 1)^3'],
    ['(\\sqrt{2x})^{-4}', '1 / (4x^2)'],
    ['(\\sqrt{-13}x)^{-2}', '-1 / (13x^2)'],
    ['(2.5x)^{-3}', '0.064 / x^3'],
    ['(2\\pi)^{-2}', '1 / (4pi^2)'],
    ['5\\sqrt[3]{6}\\sqrt[3]{36}\\sqrt[3]{7}\\sqrt[3]{49}', '210'],
    ['\\frac{3}{\\sqrt[3]{6}\\sqrt[3]{36}}', '1/2'],
    ['i\\sqrt[3]{6}\\sqrt[3]{36}', '6i'],
    ['3\\sqrt[3]{-6}\\sqrt[3]{-6}\\sqrt[3]{-6}', '-18'],
    ['3\\sqrt[3]{2+i}\\sqrt[3]{2+i}\\sqrt[3]{2+i}', '(6 + 3i)'],
    // Two roots whose product has no exact value stay apart
    [
      '6\\sqrt{1009}\\sqrt{1013}\\sqrt[3]{6}\\sqrt[3]{36}',
      '36sqrt(1009) * sqrt(1013)',
    ],
    [
      '(\\sqrt{1009}\\sqrt{1013}x)^{-3}',
      '(sqrt(1009) * sqrt(1013)) / (1044723161689x^3)',
    ],
  ])
    test(`${latex} is ${expected}`, () => {
      const once = ce.parse(latex).evaluate();
      expect(once.toString()).toBe(expected);
      expect(once.evaluate().isSame(once)).toBe(true);
    });

  test('the exact product of roots is one number', () => {
    expect(
      ce.parse('\\sqrt2\\sqrt[3]{6}\\sqrt[3]{36}').evaluate().operator
    ).not.toBe('Multiply');
  });

  for (const latex of [
    '(\\sqrt[4]{\\pi}\\sqrt[4]{2x})^2',
    '(-\\sqrt[4]{\\pi}\\sqrt[4]{2x})^3',
    '(2\\sqrt{x})^{-3}',
    '(\\sqrt[3]{x}y)^{-3}',
    '(-rs)^{-3}',
  ])
    test(`${latex}.N() is the same after one pass and two`, () => {
      const once = ce.parse(latex).N();
      expect(once.N().isSame(once)).toBe(true);
      const at = { x: 0.37, y: 1.9, r: 1.3, s: 0.7 };
      expect(once.subs(at).N().re).toBeCloseTo(
        ce.parse(latex).subs(at).N().re,
        12
      );
    });

  test('N() of a power does not read a variable in the value of its base', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 5);
    // The derivative is a formula in its own variable: its value is `2x`
    const e = ce.box(['Power', ['D', ['Power', 'x', 2], 'x'], 2]).N();
    expect(e.toString()).toBe('4x^2');
  });

  test('the power of a product of two matrices is kept', () => {
    for (const n of [-2, -1, 2]) {
      const once = ce.box(['Power', ['Multiply', 2, 'A', 'B'], n]).evaluate();
      expect(once.evaluate().isSame(once)).toBe(true);
      expect(once.has('Divide')).toBe(false);
    }
  });
});
