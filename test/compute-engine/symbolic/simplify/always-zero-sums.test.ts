import { ComputeEngine } from '../../../../src/compute-engine';
import { together } from '../../../../src/compute-engine/boxed-expression/factor';
import { cancelCommonFactors } from '../../../../src/compute-engine/boxed-expression/polynomials';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { simplifyZeroRationalSum } from '../../../../src/compute-engine/symbolic/simplify-rational-sum';
import { simplifyTrigSum } from '../../../../src/compute-engine/symbolic/simplify-trig-sum';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../../src/math-json/types';

//
// CE-3116: `simplify()` reduces a sum that is always zero when its terms are
// an odd function of two arguments that are each other's negation, a sum of
// quotients over one denominator whose numerator is the zero polynomial, or
// a sum of compound quotients (a quotient in a numerator or a denominator).
//

const ce = new ComputeEngine();
const simplify = (latex: string) => ce.parse(latex).simplify().json;

describe('CE-3116: an odd or even function of an argument written negative', () => {
  test('the witness: the parity of the prices of a call and a put', () => {
    expect(
      simplify(
        String.raw`\operatorname{erf}(\frac{a+c}{d})+\operatorname{erf}(\frac{-a-c}{d})`
      )
    ).toEqual(0);
  });

  test('a sum, a product and a quotient written with a minus sign in front', () => {
    expect(
      simplify(String.raw`\operatorname{erf}(a+c)+\operatorname{erf}(-a-c)`)
    ).toEqual(0);
    expect(simplify(String.raw`\sin(-2x)+\sin(2x)`)).toEqual(0);
    expect(simplify(String.raw`\cos(-2x)-\cos(2x)`)).toEqual(0);
    expect(
      simplify(String.raw`\tanh(\frac{-a}{b})+\tanh(\frac{a}{b})`)
    ).toEqual(0);
    expect(simplify(String.raw`\sin(-\frac{x}{2})`)).toEqual([
      'Negate',
      ['Sin', ['Multiply', ['Rational', 1, 2], 'x']],
    ]);
    expect(simplify(String.raw`\cos(-x-1)`)).toEqual(['Cos', ['Add', 'x', 1]]);
  });

  test('an inverse function reflects an argument written negative', () => {
    expect(simplify(String.raw`\arccos(-2x)`)).toEqual([
      'Add',
      ['Negate', ['Arccos', ['Multiply', 2, 'x']]],
      'Pi',
    ]);
  });

  test('an argument with a term that is not written negative keeps its sign', () => {
    // `1 − x` is not the negation of a sum written with a plus sign: the sign
    // stays in the argument.
    expect(simplify(String.raw`\sin(1-x)`)).toEqual([
      'Sin',
      ['Add', ['Negate', 'x'], 1],
    ]);
  });
});

describe('CE-3116: a sum of quotients whose numerator over one denominator is zero', () => {
  test('the transfer function of a filter, in several unknowns', () => {
    expect(
      simplify(String.raw`-\frac{1}{CLs^2+CRs+1}-\frac{1}{-CLs^2-CRs-1}`)
    ).toEqual(0);
    expect(simplify(String.raw`-\frac{1}{x^2+x+1}-\frac{1}{-x^2-x-1}`)).toEqual(
      0
    );
  });

  test('cancelCommonFactors() reads a zero numerator as 0 for every variable', () => {
    const t = together(
      ce.parse(String.raw`-\frac{1}{CLs^2+CRs+1}-\frac{1}{-CLs^2-CRs-1}`)
    );
    for (const v of ['C', 'L', 'R', 's'])
      expect(cancelCommonFactors(t, v).json).toEqual(0);
  });

  test('a zero numerator over a zero denominator is kept', () => {
    const zero = ce.parse('xy-xy');
    expect(zero.operator).toEqual('Add');
    const q = ce._fn('Divide', [zero, zero]);
    expect(cancelCommonFactors(q, 'x').json).not.toEqual(0);
  });
});

describe('CE-3116: a sum of compound quotients', () => {
  test('the witness: a rational function in two unknowns', () => {
    expect(
      simplify(
        String.raw`\frac{bp}{b(\frac{p-1}{b}+p)+1}+\frac{p-1}{\frac{1-p}{b}-p+1}`
      )
    ).toEqual(0);
    expect(
      simplify(String.raw`\frac{x}{\frac{x}{y}+1}-\frac{y}{\frac{y}{x}+1}`)
    ).toEqual(0);
  });

  test('together() puts a compound quotient over one denominator', () => {
    const t = together(ce.parse(String.raw`\frac{x}{\frac{x}{y}+1}`));
    expect(t.operator).toEqual('Divide');
    expect(t.op1.has('Divide') || t.op2.has('Divide')).toBe(false);
    for (const [x, y] of [
      [0.3, 1.7],
      [2.5, -0.4],
    ])
      expect(t.subs({ x, y }).N().re).toBeCloseTo(x / (x / y + 1), 12);
  });

  test('the operator Together puts a compound quotient over one denominator', () => {
    expect(
      ce
        .box([
          'Together',
          ['Divide', 1, ['Add', ['Divide', 1, 'x'], ['Divide', 1, 'y']]],
        ])
        .evaluate().json
    ).toEqual(['Divide', ['Multiply', 'x', 'y'], ['Add', 'x', 'y']]);
  });

  test('a compound quotient of matrices is kept', () => {
    const me = new ComputeEngine();
    me.declare('A', 'matrix<2x2>');
    me.declare('B', 'matrix<2x2>');
    const q = me.box(['Divide', 'A', ['Add', ['Divide', 1, 'B'], 1]]);
    expect(together(q).isSame(q)).toBe(true);
  });

  test('an inner quotient by zero is kept', () => {
    // `2/(x/0)` holds `0/0` at `x = 0`: it is not `(2·0)/x`.
    const q = ce._fn('Divide', [
      ce.number(2),
      ce._fn('Divide', [ce.symbol('x'), ce.Zero]),
    ]);
    expect(together(q).json).toEqual(['Divide', 2, ['Divide', 'x', 0]]);
  });

  test('a sum of compound quotients that is not zero keeps its value', () => {
    const e = ce.parse(
      String.raw`\frac{bp}{b(\frac{p-1}{b}+p)+1}+\frac{p}{\frac{1-p}{b}-p+1}`
    );
    const s = e.simplify();
    for (const pt of [
      { b: 2.1, p: 0.25 },
      { b: 0.7, p: 1.75 },
    ])
      expect(s.subs(pt).N().re).toBeCloseTo(e.subs(pt).N().re, 10);
  });
});

describe('CE-3820: a sum of quotients that is the zero rational function', () => {
  // (v + 2)/(v − 1) − (v + 2)(v + 1)/(v² − 1)
  const zeroSum = (v: MathJsonExpression): MathJsonExpression => [
    'Subtract',
    ['Divide', ['Add', v, 2], ['Subtract', v, 1]],
    [
      'Divide',
      ['Multiply', ['Add', v, 2], ['Add', v, 1]],
      ['Subtract', ['Power', v, 2], 1],
    ],
  ];

  test('the Epsil program of the issue', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `let F = D(s / (s^2 + 1), s, s)
let G = 2s * (s^2 - 3) / (s^2 + 1)^3
[simplify(F - G), together(F - G)]`
    );
    expect(value.toString()).toBe('[0,0]');
  });

  test.each([
    // One quotient has unknowns in its denominator
    String.raw`\frac{\frac{2m}{r}-1}{1-\frac{2m}{r}}+1`,
    // More than 40 nodes, in several unknowns
    String.raw`\frac{a^3}{(a-b)(a-c)(a-d)}+\frac{b^3}{(b-a)(b-c)(b-d)}+\frac{c^3}{(c-a)(c-b)(c-d)}+\frac{d^3}{(d-a)(d-b)(d-c)}-1`,
    // A function is an unknown
    String.raw`\frac{\cos(u)p^2}{\cos(u)p^4+cp^3}-\frac{\cos(u)}{p(c+p\cos(u))}`,
    String.raw`\frac{1}{\sqrt{x}-1}-\frac{\sqrt{x}+1}{(\sqrt{x}-1)(\sqrt{x}+1)}`,
  ])('%s is 0', (input) => {
    expect(simplify(input)).toEqual(0);
  });

  test('a large sum that is almost 0 is kept', () => {
    const e = ce.parse(
      String.raw`\frac{2(2s^5-s(s^2+1)^2-2s)}{(s^2+1)^4}-\frac{2s(s^2-4)}{(s^2+1)^3}`
    );
    const s = e.simplify();
    // The sum is 2s/(s² + 1)³
    expect(s.subs({ s: 2 }).N().re).toBeCloseTo(4 / 125, 12);
  });

  test('an operand that does not cancel as a number is kept', () => {
    const me = new ComputeEngine();
    me.declare('A', 'matrix<2x2>');
    me.declare('L', 'list<real>');
    me.declare('draw', { signature: '() -> number', effects: ['random'] });
    me.declare('z', 'number');
    expect(me.box(zeroSum('z')).simplify().json).toEqual(0);
    for (const v of ['A', 'L', ['draw'], ['Quantity', 3, 'm']])
      expect(me.box(zeroSum(v)).simplify().json).not.toEqual(0);
  });

  test('a denominator with a constant factor of value 0 is kept', () => {
    const me = new ComputeEngine();
    me.declare('z', { value: 0, isConstant: true });
    const zeros: MathJsonExpression[] = [
      'z',
      ['Subtract', ['Subtract', ['Ln', 6], ['Ln', 2]], ['Ln', 3]],
    ];
    for (const z of zeros) {
      // x/(z(x − 1)) − x(x + 1)/(z(x² − 1))
      const e = me.box([
        'Subtract',
        ['Divide', 'x', ['Multiply', z, ['Subtract', 'x', 1]]],
        [
          'Divide',
          ['Multiply', 'x', ['Add', 'x', 1]],
          ['Multiply', z, ['Subtract', ['Power', 'x', 2], 1]],
        ],
      ]);
      expect(e.simplify().json).not.toEqual(0);
    }
  });
});

describe('CE-4148: a sum of quotients that is 0 because the square of √u is u', () => {
  const engine = new ComputeEngine();
  /** The expression as written: `ce.box()` would replace `√(x²)` by `|x|`. */
  const asWritten = (json: MathJsonExpression): Expression => {
    if (Array.isArray(json)) {
      const [operator, ...ops] = json as [string, ...MathJsonExpression[]];
      return engine._fn(operator, ops.map(asWritten));
    }
    return typeof json === 'number'
      ? engine.number(json)
      : engine.symbol(json as string);
  };

  test('the Epsil program of the issue', () => {
    const printed: string[] = [];
    const log = jest
      .spyOn(console, 'log')
      .mockImplementation((...args) => void printed.push(args.join(' ')));
    try {
      executeEpsil(
        new ComputeEngine(),
        `print(simplify(-(s^2) / (s^2 + 1)^(3/2) + 1 / sqrt(s^2 + 1) - sqrt(s^2 + 1) / (s^4 + 2s^2 + 1)))`
      );
    } finally {
      log.mockRestore();
    }
    expect(printed).toEqual(['0']);
  });

  test('the same sum over one denominator', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `simplify(together(-(s^2) / (s^2 + 1)^(3/2) + 1 / sqrt(s^2 + 1) - sqrt(s^2 + 1) / (s^4 + 2s^2 + 1)))`
    );
    expect(value?.json).toEqual(0);
  });

  test.each([
    String.raw`\frac{x}{\sqrt{x}}-\sqrt{x}`,
    // A square root in a sum of a denominator
    String.raw`\frac{1}{\sqrt{x+1}-1}-\frac{\sqrt{x+1}+1}{x}`,
    String.raw`\frac{1}{\sqrt{x}+\sqrt{y}}-\frac{\sqrt{x}-\sqrt{y}}{x-y}`,
    // A square root in a radicand
    String.raw`\frac{1}{\sqrt{1+\sqrt{x}}}-\frac{\sqrt{1+\sqrt{x}}(1-\sqrt{x})}{1-x}`,
    // A quotient in a radicand
    String.raw`\frac{x+1}{x\sqrt{\frac{1}{x}+1}}-\sqrt{\frac{1}{x}+1}`,
    // A negative exponent
    String.raw`(x+1)^{-3/2}-\frac{\sqrt{x+1}}{x^2+2x+1}`,
    // A function in a radicand
    String.raw`\frac{\cos(u)+1}{\sqrt{\cos(u)+1}}-\sqrt{\cos(u)+1}`,
    // A radicand with an irrational coefficient: the root is an unknown
    String.raw`\frac{1}{\sqrt{\sqrt{2}x+1}-1}-\frac{\sqrt{\sqrt{2}x+1}+1}{(\sqrt{\sqrt{2}x+1}-1)(\sqrt{\sqrt{2}x+1}+1)}`,
  ])('%s is 0', (input) => {
    expect(simplify(input)).toEqual(0);
  });

  test.each([
    String.raw`\frac{x}{\sqrt{x}}+\sqrt{x}`,
    String.raw`\frac{1}{\sqrt{x+1}-1}-\frac{\sqrt{x+1}+1}{x+1}`,
    String.raw`\frac{x}{\sqrt{x}}-\sqrt{y}`,
  ])('%s is not 0', (input) => {
    expect(simplify(input)).not.toEqual(0);
  });

  test('a denominator that is 0 for one sign of a square root is kept', () => {
    // `x²/(√(x²) − x) − (√(x²))²/(√(x²) − x)` is `0/0` for each positive x.
    const root: MathJsonExpression = ['Sqrt', ['Power', 'x', 2]];
    const sum = (sign: MathJsonExpression) =>
      asWritten([
        'Add',
        ['Divide', ['Power', 'x', 2], ['Add', root, sign]],
        ['Negate', ['Divide', ['Power', root, 2], ['Add', root, sign]]],
      ]);
    expect(simplifyZeroRationalSum(sum(['Negate', 'x']))).toBeUndefined();
    expect(simplifyZeroRationalSum(sum(1))?.value.json).toEqual(0);
  });

  test('a denominator with a square root that cannot be read is kept', () => {
    // `(x − (√x)²)/(√(y^66) − y^33)` is `0/0` for each positive y. The
    // exponent 66 is larger than the rule reads.
    const numerator: MathJsonExpression = [
      'Add',
      'x',
      ['Negate', ['Power', ['Sqrt', 'x'], 2]],
    ];
    const quotient = (den: MathJsonExpression) =>
      simplifyZeroRationalSum(asWritten(['Divide', numerator, den]));
    expect(
      quotient([
        'Add',
        ['Sqrt', ['Power', 'y', 66]],
        ['Negate', ['Power', 'y', 33]],
      ])
    ).toBeUndefined();
    // The fifth square root of the sum
    const roots = ['a', 'b', 'c'].map((v): MathJsonExpression => ['Sqrt', v]);
    expect(
      quotient([
        'Multiply',
        ...roots,
        ['Add', ['Sqrt', ['Power', 'y', 2]], ['Negate', 'y']],
      ])
    ).toBeUndefined();
    expect(quotient(['Add', ['Sqrt', 'y'], 1])?.value.json).toEqual(0);
  });

  test('nested powers of a square root are bounded', () => {
    // The numerator has the degree 64^5 in √x.
    const nested = (base: MathJsonExpression, first: number) =>
      [first, 64, 64, 64, 64].reduce<MathJsonExpression>(
        (b, n) => ['Power', b, n],
        base
      );
    const e = asWritten([
      'Add',
      ['Divide', nested(['Sqrt', 'x'], 64), 'y'],
      ['Negate', ['Divide', nested('x', 32), 'y']],
    ]);
    expect(simplifyZeroRationalSum(e)).toBeUndefined();
  });

  test('a sum with many square roots is 0 when no square is replaced', () => {
    // A/y − A·z/(y·z), with A the sum of √(xᵢ + 1) for 410 unknowns
    const A: MathJsonExpression = [
      'Add',
      ...Array.from(
        { length: 410 },
        (_, i): MathJsonExpression => ['Sqrt', ['Add', `x_${i}`, 1]]
      ),
    ];
    const e = asWritten([
      'Add',
      ['Divide', A, 'y'],
      [
        'Negate',
        ['Divide', ['Multiply', A, 'z'], ['Multiply', 'y', 'z']],
      ],
    ]);
    expect(simplifyZeroRationalSum(e)?.value.json).toEqual(0);
  });

  test('an operator that the user defines again has no identity', () => {
    const me = new ComputeEngine();
    me.declare('Power', {
      signature: '(number, number) -> number',
      evaluate: ([a, b]) => a.add(b),
    });
    // (x² + 2x + 1)/(x + 1) − (x + 1), with `Power(x, 2)` equal to `x + 2`
    const e = me.box([
      'Subtract',
      [
        'Divide',
        ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x'], 1],
        ['Add', 'x', 1],
      ],
      ['Add', 'x', 1],
    ]);
    expect(simplifyZeroRationalSum(e)).toBeUndefined();
  });
});

describe('CE-3816: a sum of trigonometric functions that does not depend on the angles', () => {
  test('the witness', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      `[simplify(cos(2x) - (1 - 2 * sin(x)^2)),
simplify(tan(x) * cos(x) - sin(x)),
simplify(sin(x)^4 - cos(x)^4 - (sin(x)^2 - cos(x)^2)),
simplify(sin(3x) - (3 * sin(x) - 4 * sin(x)^3))]`
    );
    expect(diagnostics).toEqual([]);
    expect(value?.toString()).toEqual('[0,0,0,0]');
  });

  test.each([
    // Several angles, a half angle and a common divisor of the angles
    [String.raw`\sin(x+y)-\sin(x)\cos(y)-\cos(x)\sin(y)`, 0],
    [String.raw`\cos(2x-y)-\cos(2x)\cos(y)-\sin(2x)\sin(y)`, 0],
    [String.raw`\cos(x)-1+2\sin(\frac{x}{2})^2`, 0],
    [
      String.raw`\cos(\frac{x}{2})-\cos(\frac{x}{6})(4\cos(\frac{x}{6})^2-3)`,
      0,
    ],
    // Quotients
    [String.raw`\tan(2x)-\frac{2\tan(x)}{1-\tan(x)^2}`, 0],
    [String.raw`\frac{\sin(2t)}{2\sin(t)^2}-\cot(t)`, 0],
    [String.raw`-\cos(2t)-\sin(t)^2+\frac{\sin(2t)^2}{4\sin(t)^2}`, 0],
    [String.raw`\tan(x)+\cot(x)-2\csc(2x)`, 0],
    // A symbolic or an irrational coefficient
    [String.raw`a\cos(2x)+2a\sin(x)^2-a`, 0],
    [String.raw`\sqrt{3}\cos(2x)+2\sqrt{3}\sin(x)^2-\sqrt{3}`, 0],
    // An irrational coefficient of an angle, and a power of a sum in an angle
    [String.raw`\cos(2\sqrt{2}x)-1+2\sin(\sqrt{2}x)^2`, 0],
    [String.raw`\cos(2(x+y)^2)-1+2\sin((x+y)^2)^2`, 0],
    // Hyperbolic functions
    [String.raw`\sinh(2x)-2\sinh(x)\cosh(x)`, 0],
    [String.raw`\cosh(2x)-1-2\sinh(x)^2`, 0],
    [String.raw`\frac{\cos(x)}{a+\cos(x)}+\frac{a}{a+\cos(x)}-1`, 0],
    // A value that is not 0
    [String.raw`r^2\sinh(x)^2-r^2\cosh(x)^2`, ['Negate', ['Power', 'r', 2]]],
    [String.raw`a\sec(x)^2-a\tan(x)^2`, 'a'],
    [String.raw`\frac{\cos(2x)}{r}+\frac{2\sin(x)^2}{r}`, ['Divide', 1, 'r']],
    [String.raw`\sec(x)^2-\tan(x)^2`, 1],
    [String.raw`z+\cos(2x)+2\sin(x)^2`, ['Add', 'z', 1]],
  ])('%s', (latex, expected) => {
    expect(simplify(latex)).toEqual(expected);
  });

  test('a sum that is not constant keeps its form', () => {
    for (const latex of [
      String.raw`\cos(2x)-(1-3\sin(x)^2)`,
      String.raw`\sin(3x)-(3\sin(x)+4\sin(x)^3)`,
      String.raw`\cosh(2x)-1+2\sinh(x)^2`,
      String.raw`\cos(2x)+2\sin(y)^2`,
      String.raw`\cos(2x)+2\sinh(x)^2`,
      String.raw`\cos(x)+\sin(x)`,
    ]) {
      const { operator } = ce.parse(latex).simplify();
      expect([latex, operator]).toEqual([latex, 'Add']);
    }
  });

  test('two random draws are independent values', () => {
    const e = ce.box([
      'Add',
      ['Cos', ['Multiply', 2, ['Random']]],
      ['Multiply', 2, ['Power', ['Sin', ['Random']], 2]],
    ]);
    expect(e.simplify().operator).toEqual('Add');
  });

  test('a list angle keeps the list', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<real>');
    const e = engine.parse(String.raw`\cos(2L)+2\sin(L)^2`).simplify();
    expect(e.isSame(1)).toBe(false);
  });

  test('a sum with a decimal coefficient or exponent does not become exact', () => {
    expect(simplify(String.raw`0.5\cos(2x)+\sin(x)^2-0.5`)).not.toEqual(0);
    expect(simplify(String.raw`\sin(3x)-3\sin(x)+4\sin(x)^{3.0}`)).not.toEqual(
      0
    );
  });

  test('the reductions of a product of many sines are bounded', () => {
    // The denominators have the sines of 40 angles in common, so the product
    // of the two has 2^40 monomials when it is reduced.
    const sines = Array.from({ length: 40 }, (_, i) => ['Sin', `q_${i}`]);
    const e = ce.box([
      'Add',
      ['Divide', 1, ['Multiply', ...sines]],
      ['Divide', 1, ['Multiply', ...sines, ['Cos', 'y']]],
    ] as any);
    expect(simplifyTrigSum(e)).toBeUndefined();
  });

  test('a function that a user definition shadows has no identity', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `function cos(x) { x + 1 }
simplify(hold(cos(2x) + 2sin(x)^2))`
    );
    expect(value?.isSame(1)).not.toBe(true);
  });
});
