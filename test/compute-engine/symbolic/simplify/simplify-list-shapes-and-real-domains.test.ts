import { basename } from 'node:path';
import { compile, ComputeEngine } from '../../../../src/compute-engine';
import { isEligibleRealRewrite } from '../../../../src/compute-engine/function-properties';
import type { MathJsonExpression } from '../../../../src/math-json';
import * as interruptible from '../../../../src/common/interruptible';

// These tests come from an audit of `simplify()` before compile over a corpus
// of plots: each case is a form that the audit found to change a value, a shape
// or a compile result, or to overrun a time limit.

function engineWithList(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('L', 'list<real>');
  ce.declare('x', 'real');
  return ce;
}

describe('A zero times or over a list with no value yet is a list', () => {
  // Each case is simplified, and then evaluated with `L = [1, 2, 3]`. A scalar
  // result changes the length of a broadcast that holds the term.
  const cases: [string, MathJsonExpression, unknown][] = [
    ['0·L', ['Multiply', 0, 'L'], [0, 0, 0]],
    ['L·0·x keeps the list', ['Multiply', 'L', 0, 'x'], [0, 0, 0]],
    ['0/L', ['Divide', 0, 'L'], [0, 0, 0]],
    ['0/(L + 1)', ['Divide', 0, ['Add', 'L', 1]], [0, 0, 0]],
    ['0·L + 1', ['Add', ['Multiply', 0, 'L'], 1], [1, 1, 1]],
    ['0·L + L', ['Add', ['Multiply', 0, 'L'], 'L'], [1, 2, 3]],
    ['0·(L + 1)', ['Multiply', 0, ['Add', 'L', 1]], [0, 0, 0]],
    ['0·(L + 1) + 1', ['Add', ['Multiply', 0, ['Add', 'L', 1]], 1], [1, 1, 1]],
    ['0·2·L', ['Multiply', 0, 2, 'L'], [0, 0, 0]],
    ['2·(0·L)', ['Multiply', 2, ['Multiply', 0, 'L']], [0, 0, 0]],
    ['(0·L)/L', ['Divide', ['Multiply', 0, 'L'], 'L'], [0, 0, 0]],
    ['L - L', ['Subtract', 'L', 'L'], [0, 0, 0]],
    ['L - L + 1', ['Add', ['Subtract', 'L', 'L'], 1], [1, 1, 1]],
    [
      '2L - 2L',
      ['Subtract', ['Multiply', 2, 'L'], ['Multiply', 2, 'L']],
      [0, 0, 0],
    ],
  ];

  test.each(cases)('%s, simplified', (_, json, expected) => {
    const ce = engineWithList();
    const simplified = ce.box(json).simplify();
    expect(simplified.type.matches('list')).toBe(true);
    ce.assign('L', ce.box(['List', 1, 2, 3]));
    expect(simplified.evaluate().json).toEqual(['List', ...(expected as [])]);
  });

  test.each(cases)('%s, boxed before the list has a value', (_, json, exp) => {
    const ce = engineWithList();
    const expr = ce.box(json);
    ce.assign('L', ce.box(['List', 1, 2, 3]));
    expect(expr.evaluate().json).toEqual(['List', ...(exp as [])]);
  });

  test('the value-level operations keep the list', () => {
    const ce = engineWithList();
    const L = ce.box('L');
    expect(ce.Zero.mul(L).type.matches('list')).toBe(true);
    expect(L.mul(ce.Zero).type.matches('list')).toBe(true);
    expect(L.mul(0).type.matches('list')).toBe(true);
    expect(ce.box(['Add', 'L', 1]).mul(0).type.matches('list')).toBe(true);
    expect(ce.Zero.mul(L).mul(2).type.matches('list')).toBe(true);
    expect(ce.Zero.div(L).type.matches('list')).toBe(true);
  });

  test('like terms with a zero coefficient merge', () => {
    const ce = engineWithList();
    const expr = ce.box(['Add', ['Multiply', 0, 'L'], ['Multiply', 2, 'L']]);
    expect(expr.simplify().json).toEqual(['Multiply', 2, 'L']);
  });

  test('zero over a list with a value is a list', () => {
    const ce = engineWithList();
    const list = ce.box(['List', 1, 2]);
    expect(ce.Zero.div(list).evaluate().json).toEqual(['List', 0, 0]);
    ce.assign('L', list);
    expect(ce.Zero.div(ce.box('L')).evaluate().json).toEqual(['List', 0, 0]);
  });

  test('a scalar operand still folds to zero', () => {
    const ce = engineWithList();
    expect(ce.box(['Multiply', 0, 'x']).simplify().json).toBe(0);
    expect(ce.box(['Divide', 0, 'x']).json).toBe(0);
    expect(ce.box(['Multiply', 0, 'u']).simplify().json).toBe(0);
    expect(ce.box(['Divide', 0, 'u']).json).toBe(0);
  });

  // An undeclared function has a result type with a list member, and is a
  // scalar in almost every program, so a zero still folds beside it.
  describe('a type that only may hold a list folds to zero', () => {
    const cases: [string, string][] = [
      ['sin(f(x)) - sin(f(x))', '\\sin(f(x))-\\sin(f(x))'],
      ['0·sin(f(x))', '0\\sin(f(x))'],
      ['0/(f(x) + 2)', '\\frac{0}{f(x)+2}'],
      ['f(x)g(x) - f(x)g(x)', 'f(x)g(x)-f(x)g(x)'],
    ];
    test.each(cases)('%s', (_, latex) => {
      const ce = new ComputeEngine();
      expect(ce.parse(latex).simplify().json).toBe(0);
      expect(ce.parse(latex).evaluate().json).toBe(0);
    });

    test('2sin(f(x)) - 2sin(f(x)) + 1', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('2\\sin(f(x))-2\\sin(f(x))+1').simplify().json).toBe(1);
    });

    test('a derivative has no term with a zero factor', () => {
      const ce = new ComputeEngine();
      const value = ce.box(['D', ['Multiply', 2, ['Sin', ['h', 'x']]], 'x']);
      expect(JSON.stringify(value.evaluate().json)).not.toContain(
        '["Multiply",0'
      );
    });

    test('0/q after an inference of q', () => {
      const ce = new ComputeEngine();
      ce.box(['Mean', 'q']);
      expect(ce.box(['Divide', 0, 'q']).json).toBe(0);
    });
  });

  // A divisor with the cells `0` gives the cells `~oo` or `NaN`, not zeros, in
  // the simplified form as in the original.
  describe('a division by a zero times a list', () => {
    const cases: [string, MathJsonExpression][] = [
      ['1/(L - L)', ['Divide', 1, ['Subtract', 'L', 'L']]],
      [
        '(L - L)/(L - L)',
        ['Divide', ['Subtract', 'L', 'L'], ['Subtract', 'L', 'L']],
      ],
      ['(L - L)^-1', ['Power', ['Subtract', 'L', 'L'], -1]],
      ['1/(0·L)', ['Divide', 1, ['Multiply', 0, 'L']]],
      ['x/(L - L)', ['Divide', 'x', ['Subtract', 'L', 'L']]],
    ];
    test.each(cases)('%s has no finite cell', (_, json) => {
      const ce = engineWithList();
      const simplified = ce.box(json).simplify();
      ce.assign('L', ce.box(['List', 1, 2, 3]));
      ce.assign('x', 2);
      const value = simplified.evaluate();
      const cells = value.isCollection ? [...value.each()] : [value];
      for (const cell of cells) expect(cell.isFinite).not.toBe(true);
    });
  });
});

describe('An identity that removes a list operand (CE-5073)', () => {
  const squared = (f: string, x: MathJsonExpression): MathJsonExpression => [
    'Square',
    [f, x],
  ];
  const cells = (ce: ComputeEngine, x: unknown): number[] =>
    [...(x as ReturnType<ComputeEngine['box']>).each()].map((c) => c.re);

  test('sin(v)² + cos(v)² with the value of v assigned first', () => {
    const ce = new ComputeEngine();
    ce.assign('v', ce.box(['List', 1, 2, 3]));
    const e = ce.box([
      'Add',
      ['Square', ['Sin', 'v']],
      ['Square', ['Cos', 'v']],
    ]);
    expect(e.N().toString()).toBe('[1,1,1]');
    expect(e.simplify().N().toString()).toBe('[1,1,1]');
  });

  // Each case is simplified with no value for `L`, and then has the value of
  // the original at `L = [2, 3, 4]`.
  const cases: [string, MathJsonExpression][] = [
    ['sin² + cos²', ['Add', squared('Sin', 'L'), squared('Cos', 'L')]],
    [
      'sin² + cos² of L + 1, in a longer sum',
      [
        'Add',
        squared('Sin', ['Add', 'L', 1]),
        squared('Cos', ['Add', 'L', 1]),
        5,
      ],
    ],
    [
      '5sin² + 5cos²',
      [
        'Add',
        ['Multiply', 5, squared('Sin', 'L')],
        ['Multiply', 5, squared('Cos', 'L')],
      ],
    ],
    [
      '-sin² - cos²',
      ['Subtract', ['Negate', squared('Sin', 'L')], squared('Cos', 'L')],
    ],
    ['cosh² - sinh²', ['Subtract', squared('Cosh', 'L'), squared('Sinh', 'L')]],
    ['tan·cot', ['Multiply', ['Tan', 'L'], ['Cot', 'L']]],
    ['cot·tan', ['Multiply', ['Cot', 'L'], ['Tan', 'L']]],
    ['sec² - tan²', ['Subtract', squared('Sec', 'L'), squared('Tan', 'L')]],
    ['csc² - cot²', ['Subtract', squared('Csc', 'L'), squared('Cot', 'L')]],
    ['C(L, 0)', ['Binomial', 'L', 0]],
    ['C(L, L)', ['Binomial', 'L', 'L']],
    ['log_L(L)', ['Log', 'L', 'L']],
    ['ln(2L) - ln(L)', ['Subtract', ['Ln', ['Multiply', 2, 'L']], ['Ln', 'L']]],
    [
      'the square root of sin² + cos²',
      ['Sqrt', ['Add', squared('Sin', 'L'), squared('Cos', 'L')]],
    ],
  ];
  describe.each(['default', 'fu'] as const)('strategy %s', (strategy) => {
    test.each(cases)('%s', (_, json) => {
      const ce = engineWithList();
      const expr = ce.box(json);
      const simplified = expr.simplify({ strategy });
      ce.assign('L', ce.box(['List', 2, 3, 4]));
      const expected = cells(ce, expr.N());
      const actual = cells(ce, simplified.N());
      expect(expected).toHaveLength(3);
      expect(actual).toHaveLength(3);
      actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 10));
    });
  });

  test('a list of another length does not replace the removed list', () => {
    const ce = engineWithList();
    ce.declare('K', 'list<real>');
    for (const json of [
      ['Add', squared('Sin', 'L'), squared('Cos', 'L'), 'K'],
      ['Add', ['Ln', ['Multiply', 2, 'L']], ['Negate', ['Ln', 'L']], 'K'],
      ['Divide', ['Log', 'L', 'K'], ['Ln', 'L']],
      ['Add', squared('Sin', 'L'), squared('Cos', 'L'), ['Rest', 'L']],
      ['Divide', ['Ln', ['Rest', 'L']], ['Log', ['Rest', 'L'], 'L']],
      [
        'Add',
        ['Ln', ['Multiply', 2, 'L']],
        ['Negate', ['Ln', 'L']],
        ['Multiply', 'K', ['Length', 'L']],
      ],
    ] as MathJsonExpression[]) {
      const expr = ce.box(json);
      expect(expr.simplify().isSame(expr)).toBe(true);
    }
  });

  test('an operator that gives a list for each element is not removed', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'list<integer>');
    const factors: MathJsonExpression = ['PrimeFactors', 'n'];
    const expr = ce.box(['Divide', ['Ln', factors], ['Log', factors, 'n']]);
    expect(expr.simplify().has('PrimeFactors')).toBe(true);
  });

  test('a scalar read from a list is a scalar operand', () => {
    const ce = engineWithList();
    const first: MathJsonExpression = ['At', 'L', 1];
    expect(
      ce
        .box([
          'Add',
          ['Ln', ['Multiply', 2, first]],
          ['Negate', ['Ln', first]],
          'L',
        ])
        .simplify()
        .isSame(ce.box(['Add', 'L', ['Ln', 2]]))
    ).toBe(true);
    expect(
      ce.box(['Add', squared('Sin', first), squared('Cos', first)]).simplify()
        .json
    ).toBe(1);
  });

  test('an identity whose result keeps the list still applies', () => {
    const ce = engineWithList();
    expect(
      ce
        .box([
          'Add',
          ['Power', ['Cos', 'L'], 3],
          ['Multiply', ['Cos', 'L'], squared('Sin', 'L')],
        ])
        .simplify().json
    ).toEqual(['Cos', 'L']);
    expect(
      ce.box(['Subtract', 1, squared('Sin', 'L')]).simplify().json
    ).toEqual(['Power', ['Cos', 'L'], 2]);
    expect(
      ce.box(['Add', squared('Sin', 'L'), squared('Cos', 'L'), 'L']).simplify()
        .json
    ).toEqual(['Add', 'L', 1]);
  });

  test('a type that only may hold a list still gives 1', () => {
    const ce = new ComputeEngine();
    ce.declare('S', 'number | list<number>');
    for (const x of ['S', ['f', 'y'], 'y'] as MathJsonExpression[])
      expect(
        ce.box(['Add', squared('Sin', x), squared('Cos', x)]).simplify().json
      ).toBe(1);
  });
});

describe('The absolute value of an inverse function that is not always real', () => {
  // Each value is outside the real domain of the function, where `f(|x|)` is
  // complex and `|f(x)|` is real.
  test.each([
    ['Arcsin', 2],
    ['Arccsc', 0.5],
    ['Artanh', 2],
    ['Arcoth', 0.5],
  ] as const)('|%s(x)| keeps its real value at x = %d', (f, x) => {
    const ce = engineWithList();
    const simplified = ce.box(['Abs', [f, 'x']]).simplify();
    expect(simplified.operator).toBe('Abs');
    const value = simplified.subs({ x }).N();
    expect(value.im).toBe(0);
    expect(value.re).toBeGreaterThan(0);
  });

  test.each(['Arctan', 'Arsinh'])('|%s(x)| is still rewritten', (f) => {
    const ce = engineWithList();
    expect(ce.box(['Abs', [f, 'x']]).simplify().json).toEqual([
      f,
      ['Abs', 'x'],
    ]);
  });

  // The rewrite holds on the real axis only, and `isEligibleRealRewrite()`
  // declines a symbol declared complex.
  test.each(['Sinh', 'Arctan'])('|%s(z)| stays for a complex z', (f) => {
    const ce = new ComputeEngine();
    ce.declare('z', 'complex');
    expect(ce.box(['Abs', [f, 'z']]).simplify().operator).toBe('Abs');
  });

  test('a comparison of the simplified form compiles', () => {
    const ce = new ComputeEngine();
    ce.declare('theta', 'real');
    const expr = ce
      .box([
        'LessEqual',
        0,
        ['Abs', ['Arcsin', ['Sin', 'theta']]],
        ['Multiply', 2, 'Pi'],
      ])
      .simplify();
    const compiled = compile(expr, { to: 'javascript' });
    expect(compiled.success).toBe(true);
    expect(compiled.run!({ theta: 1 })).toBe(true);
  });
});

describe('A power of a function that is not real for a negative variable (CE-4615)', () => {
  const cubeRoot = (x: MathJsonExpression): MathJsonExpression => [
    'Root',
    ['Power', x, 3],
    3,
  ];

  test('the cube root of the cube of a logarithm keeps its value', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'real');
    const simplified = ce
      .box(['Root', ['Power', ['Ln', 'r'], 3], 3])
      .simplify();
    ce.assign('r', -1);
    const value = simplified.N();
    expect(value.re).toBeCloseTo(2.7207, 4);
    expect(value.im).toBeCloseTo(-1.5708, 4);
  });

  const forms: [string, (x: MathJsonExpression) => MathJsonExpression][] = [
    ['∛(x³)', cubeRoot],
    ['√(x²)', (x) => ['Sqrt', ['Power', x, 2]]],
    ['∛(x⁶)', (x) => ['Root', ['Power', x, 6], 3]],
    ['|x²|', (x) => ['Abs', ['Power', x, 2]]],
    ['|x|²', (x) => ['Power', ['Abs', x], 2]],
    ['ln(x³)', (x) => ['Ln', ['Power', x, 3]]],
    ['ln(x²)', (x) => ['Ln', ['Power', x, 2]]],
  ];
  const bases: [string, MathJsonExpression][] = [
    ['ln(r)', ['Ln', 'r']],
    ['log₂(r)', ['Log', 'r', 2]],
    ['artanh(r)', ['Artanh', 'r']],
    ['ln(r) + 1', ['Add', ['Ln', 'r'], 1]],
    ['ln(ln(r))', ['Ln', ['Ln', 'r']]],
    // `x` is not declared, and `ln(r)` is not real for any `x`
    ['ln(r) + |x|', ['Add', ['Ln', 'r'], ['Abs', 'x']]],
    ['ln(r) + x', ['Add', ['Ln', 'r'], 'x']],
    ['√r + x', ['Add', ['Sqrt', 'r'], 'x']],
  ];
  describe.each(forms)('%s', (_name, form) => {
    test.each(bases)('with x = %s', (_base, base) => {
      const ce = new ComputeEngine();
      ce.declare('r', 'real');
      const expr = ce.box(form(base));
      const simplified = expr.simplify();
      for (const r of [-3, -0.5, 0.5, 3]) {
        const expected = expr.subs({ r, x: 0.4 }).N();
        const value = simplified.subs({ r, x: 0.4 }).N();
        expect(value.re).toBeCloseTo(expected.re, 10);
        expect(value.im).toBeCloseTo(expected.im, 10);
      }
    });
  });

  test('the logarithm of a variable that is not negative is real', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'real<0..>');
    expect(ce.box(cubeRoot(['Ln', 'p'])).simplify().json).toEqual(['Ln', 'p']);
    expect(ce.box(['Sqrt', ['Power', ['Ln', 'p'], 2]]).simplify().json).toEqual(
      ['Abs', ['Ln', 'p']]
    );
  });

  // `|x|` gives `x` the type `complex | infinity`, and `x` stands for a real
  // number all the same.
  test('a variable that is not declared is a real number', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Power', ['Abs', 'x'], 2]).simplify().json).toEqual([
      'Power',
      'x',
      2,
    ]);
    expect(ce.box(cubeRoot(['Ln', 'x'])).simplify().json).toEqual(['Ln', 'x']);
  });

  describe('a special function of a real variable that has complex values (CE-4895)', () => {
    test.each<[MathJsonExpression, number, number, number]>([
      [['Hypergeometric2F1', 0.5, 1.3, 0.7, 'r'], 1.5, 0.899437, 1.081031],
      [['ExpIntegralEi', ['Ln', 'r']], -3, 3.51346, -1.971677],
    ])('the cube root of the cube of %j stays', (x, r, re, im) => {
      const ce = new ComputeEngine();
      ce.declare('r', 'real');
      const root = ce.box(['Root', ['Power', ce.box(x), 3], 3]);
      const simplified = root.simplify();
      expect(simplified.json).toEqual(cubeRoot(x));
      ce.assign('r', r);
      for (const value of [root.N(), simplified.N()]) {
        expect(value.re).toBeCloseTo(re, 5);
        expect(value.im).toBeCloseTo(im, 5);
      }
    });
  });

  describe('a declared type that admits an infinity or NaN (CE-4815)', () => {
    const engineWith = (name: string, type: string) => {
      const ce = new ComputeEngine();
      ce.declare(name, type);
      return ce;
    };

    test.each<[MathJsonExpression, number, number]>([
      [['Root', ['Power', ['Ln', 't'], 3], 3], 2.1714, -2.5222],
      [['Sqrt', ['Power', ['Ln', 't'], 2]], 1.0986, 3.1416],
      [['Root', ['Power', ['Sqrt', 't'], 3], 3], 1.5, -0.866],
      [['Power', ['Abs', ['Sqrt', 't']], 2], 3, 0],
    ])('%j keeps its value at t = -3', (json, re, im) => {
      const ce = engineWith('t', 'real | signed_infinity | nan');
      const simplified = ce.box(json).simplify();
      expect(simplified.json).toEqual(json);
      ce.assign('t', -3);
      const value = simplified.N();
      expect(value.re).toBeCloseTo(re, 3);
      expect(value.im).toBeCloseTo(im, 3);
    });

    const complexForSomeReals: MathJsonExpression[] = [
      ['Ln', 't'],
      ['Log', 2, 't'],
      ['Add', ['Ln', 't'], 'x'],
      ['Arcsin', 't'],
      ['Arccos', 't'],
      ['Artanh', 't'],
      ['Arcosh', 't'],
      ['Arcsec', 't'],
      ['Arsech', 't'],
      ['Arcoth', 't'],
      ['LogGamma', 't'],
      ['LambertW', 't'],
      ['LambertW', 't', 2],
      ['LambertW', 't', -1],
      ['BesselK', 2, 't'],
      ['Gamma', 0.5, 't'],
      ['EllipticK', 't'],
      ['PolyLog', 2, 't'],
      ['Hypergeometric2F1', 0.5, 1.3, 0.7, 't'],
      ['ExpIntegralEi', ['Ln', 't']],
      ['Power', 't', 0.5],
    ];
    test.each(
      complexForSomeReals.flatMap((x) =>
        ['real', 'real | nan', 'real | signed_infinity', 'number'].map(
          (type): [MathJsonExpression, string] => [x, type]
        )
      )
    )('the cube root of the cube of %j, with t: %s', (x, type) => {
      const ce = engineWith('t', type);
      const expr = ce.box(cubeRoot(x));
      const simplified = expr.simplify();
      for (const t of [-3.3, -0.7, 0.7, 3.3]) {
        const expected = expr.subs({ t, x: 0.4 }).N();
        const value = simplified.subs({ t, x: 0.4 }).N();
        expect(value.re).toBeCloseTo(expected.re, 8);
        expect(value.im).toBeCloseTo(expected.im, 8);
      }
    });

    test.each<[MathJsonExpression, string]>([
      [['Ln', 't'], 'real<0..> | nan'],
      [['Sqrt', 't'], 'real<0..> | signed_infinity'],
      [['Ln', 't'], 'list<real<0..>>'],
      [['Ln', ['Abs', 't']], 'real | nan'],
      [['Arcsin', 't'], 'real<-1..1> | nan'],
      [['Arcosh', 't'], 'real<1..> | nan'],
      [['Arcsec', 't'], 'real<1..> | nan'],
      [['EllipticK', 't'], 'real<..1> | nan'],
      [['LambertW', 't'], 'real<0..> | nan'],
      [['Sqrt', ['Divide', 2, 't']], 'real<0..>'],
      [['Ln', ['Divide', 1, 't']], 'real<0..> | nan'],
      [['Ln', ['Add', 't', ['Sqrt', 't']]], 'real<0..> | nan'],
      [['LambertW', 't', -1], 'real<-0.3..-0.1> | nan'],
      [['LambertW', 't'], 'real<-0.3678794411714423..> | nan'],
      // Real for every real number, because of the integer order
      [['BesselJ', 2, 't'], 'real | nan'],
      [['Gamma', 2, 't'], 'real | nan'],
      [['GammaRegularized', 2, 't'], 'real'],
      [['HurwitzZeta', 2, 't'], 'real'],
      [['PolyLog', -1, 't'], 'real | nan'],
      [['Hypergeometric2F1', -2, 1.3, 0.7, 't'], 'real'],
      [['Hypergeometric2F1', 0.5, 1.3, 0.7, 't'], 'real<..1>'],
      [['ExpIntegralEi', 't'], 'real'],
      [['ExpIntegralEi', ['Ln', 't']], 'real<0..>'],
      // Real for every real number
      [['Gamma', 't'], 'real | nan'],
      [['Arctan', 't'], 'real | nan'],
      // `f` is not declared, so `f(t)` stands for a real number, as `x` does
      [['Ln', ['f', 't']], 'real'],
    ])('the cube root of the cube of %j is removed, with t: %s', (x, type) => {
      const ce = engineWith('t', type);
      expect(ce.box(cubeRoot(x)).simplify().json).toEqual(x);
    });

    // The first two have no numeric value for a negative `t`
    test.each<[MathJsonExpression]>([
      [['LogIntegral', 't']],
      [['BesselJ', 0.5, 't']],
      [['Hypergeometric2F1', 1, 1, 2, 't']],
      [['Add', ['Hypergeometric2F1', 1, 1, 2, 't'], 1]],
    ])('the cube root of the cube of %j stays', (x) => {
      const ce = engineWith('t', 'real | nan');
      expect(ce.box(cubeRoot(x)).simplify().json).toEqual(cubeRoot(x));
    });

    // `-1/Math.E` is below the branch point `-1/e`
    test('Lambert W is not real at the double below its branch point', () => {
      const ce = engineWith('t', 'real<-0.36787944117144233..-0.1> | nan');
      for (const x of [
        ['LambertW', 't'],
        ['LambertW', 't', -1],
      ] as MathJsonExpression[])
        expect(ce.box(cubeRoot(x)).simplify().json).toEqual(cubeRoot(x));
    });

    test.each(['BesselJ', 'BesselI'])(
      '%s of an order that is an integer or NaN is real',
      (name) => {
        const ce = engineWith('t', 'real | nan');
        ce.declare('n', 'integer | nan');
        const x: MathJsonExpression = [name, 'n', 't'];
        expect(ce.box(cubeRoot(x)).simplify().json).toEqual(x);
      }
    );

    test('a constant whose value reads a variable keeps the simplifications', () => {
      const ce = engineWith('t', 'real | nan');
      ce.declare('r', 'real');
      ce.declare('p', 'real<0..> | nan');
      ce.declare('d', {
        isConstant: true,
        type: 'real',
        value: ce.box(['Add', 'r', 1]),
      });
      const simplify = (x: MathJsonExpression) =>
        ce.box(cubeRoot(x)).simplify().operator;
      expect(simplify(['Add', 't', 'd'])).toBe('Add');
      expect(simplify(['Add', 'd', ['Ln', 'p']])).toBe('Add');
      expect(simplify(['Add', 'd', ['Ln', 't']])).toBe('Root');
    });

    test('a logarithm in an absolute value counts where it is used again', () => {
      const ce = engineWith('t', 'real | nan');
      const x: MathJsonExpression = ['Add', ['Abs', ['Ln', 't']], ['Ln', 't']];
      expect(ce.box(cubeRoot(x)).simplify().operator).toBe('Root');
      for (const name of ['Abs', 'Real', 'Imaginary', 'Argument'])
        expect(isEligibleRealRewrite(ce.box([name, ['Ln', 't']]))).toBe(true);
    });

    test('a deep expression of a variable with a value', () => {
      const ce = engineWith('p', 'real<0..> | nan');
      ce.assign('p', 3);
      let x = ce.box('p');
      for (let i = 0; i < 400; i++)
        x = ce.function('Sqrt', [ce.function('Add', [x, ce.One])]);
      expect(isEligibleRealRewrite(x)).toBe(true);
    });

    test('an exponent that is not real stays in the logarithm', () => {
      const ce = engineWith('t', 'real | nan');
      const expr = ce.box(['Ln', ['Power', 2, ['Multiply', 5, ['Ln', 't']]]]);
      const expected = expr.subs({ t: -3 }).N();
      const value = expr.simplify().subs({ t: -3 }).N();
      expect(value.re).toBeCloseTo(expected.re, 10);
      expect(value.im).toBeCloseTo(expected.im, 10);
    });

    // The stored value 3 is in the domain of `ln`, and a later value may not be
    test('a value of the variable does not make the logarithm real', () => {
      const ce = engineWith('t', 'real | nan');
      ce.assign('t', 3);
      const simplified = ce.box(cubeRoot(['Ln', 't'])).simplify();
      ce.assign('t', -3);
      expect(simplified.N().im).toBeCloseTo(-2.5222, 3);
    });
  });
});

describe('A lazy operator over an operand that evaluates to itself', () => {
  // `Map` holds its operands and evaluates one that can be absent. An operand
  // that holds a read (`At`) qualifies, and with a length that is not known it
  // evaluates to itself. Replacing it with that value and evaluating the `Map`
  // again repeated this step until the stack overflowed.
  const index = (list: MathJsonExpression): MathJsonExpression => [
    'Add',
    ['Mod', ['Range', 0, ['Add', ['Length', list], -1]], 3],
    1,
  ];
  const scaled: MathJsonExpression = [
    'Multiply',
    'L',
    ['At', ['List', 2, 2, 0], index('L')],
  ];
  const conditional: MathJsonExpression = [
    'Which',
    ['Equal', ['Mod', ['Range', 1, 'N'], 3], 0],
    1,
    'True',
    0,
  ];
  const read: MathJsonExpression = ['At', ['List', 0, 1, 2], index(scaled)];
  const witness: MathJsonExpression = ['Add', conditional, read];

  function engine(): ComputeEngine {
    const ce = engineWithList();
    ce.declare('N', 'real');
    return ce;
  }

  test('evaluate() does not overflow the stack', () => {
    expect(() => engine().box(witness).evaluate()).not.toThrow();
  });

  test('simplify() reports no overflow and leaves no error', () => {
    const ce = engine();
    const messages: string[] = [];
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation((...args) => void messages.push(args.join(' ')));
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation((...args) => void messages.push(args.join(' ')));
    try {
      const result = ce.box(witness).simplify();
      expect(JSON.stringify(result.json)).not.toContain('"Error"');
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(messages.join('\n')).not.toContain('Maximum call stack');
  });
});

describe('simplify() under a time limit', () => {
  // The loop over the pairs of terms of a sum of squared trigonometric terms
  // (`simplifyTrig`, `symbolic/simplify-trig.ts`) checks the deadline: it does
  // not return to the per-node check of `simplifyExpression()`. Here one pass
  // of that loop visits the 2,145 terms of the expansion; without the check,
  // a limit of 300 ms ends after the pass, at about 1,200 ms on the
  // development machine. The test does not compare times, which depend on the
  // load: the check of the deadline is spied on, and the first one that the
  // loop makes stops the call.
  test('a large expansion ends close to the limit', () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Divide',
      [
        'Power',
        [
          'Add',
          ['Sin', ['Multiply', 3, 'x']],
          ['Cos', ['Multiply', 'x', ['Power', 'Pi', 2]]],
          2,
        ],
        64,
      ],
      ['Power', 'M', 64],
    ]);
    expect(() => ce.withTimeLimit({ ms: 300 }, () => expr.simplify())).toThrow(
      'Timeout exceeded'
    );

    // The caller of each check is the first frame of the stack outside this
    // file and outside jest's mock. The error is a cancellation, which the
    // rule that runs the loop lets through.
    const check = interruptible.checkDeadline;
    const testFile = basename(__filename);
    const spy = jest
      .spyOn(interruptible, 'checkDeadline')
      .mockImplementation((...args) => {
        const caller = (new Error().stack ?? '')
          .split('\n')
          .slice(1)
          .find(
            (line) => !line.includes(testFile) && !line.includes('jest-mock')
          );
        if (caller?.includes('simplify-trig'))
          throw new interruptible.CancellationError({ message: 'pair loop' });
        return check(...args);
      });
    try {
      expect(() =>
        ce.withTimeLimit({ ms: 600_000 }, () => expr.simplify())
      ).toThrow('pair loop');
    } finally {
      spy.mockRestore();
    }
  });

  test('the identity of a common factor still applies', () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Add',
      ['Multiply', 'g', ['Power', ['Sin', 'x'], 2]],
      ['Multiply', 'g', ['Power', ['Cos', 'x'], 2]],
    ]);
    expect(expr.simplify().json).toBe('g');
  });
});

describe('A field that is zero wherever it is defined', () => {
  // `simplify()` does not fully simplify the operands of a sum, and it keeps a
  // relation whose two sides are the same, so the public test of an identity
  // is `isIdenticallyEqual()` on the two sides (`docs/SIMPLIFY.md`).
  const quotient: MathJsonExpression = [
    'Divide',
    ['Multiply', 'x', 'x', 'y', 'y'],
    ['Multiply', 'x', 'y'],
  ];
  const product: MathJsonExpression = ['Multiply', 'x', 'y'];

  // The test samples random points, so one call does not show that the answer
  // is stable.
  test('isIdenticallyEqual() of the two sides is true at each call', () => {
    const ce = new ComputeEngine();
    const a = ce.box(quotient);
    const b = ce.box(product);
    for (let i = 0; i < 50; i++) expect(a.isIdenticallyEqual(b)).toBe(true);
  });

  test('two sides that differ are not reported as identical', () => {
    const ce = new ComputeEngine();
    const a = ce.box(quotient);
    const b = ce.box(['Add', product, 0.001]);
    for (let i = 0; i < 50; i++) expect(a.isIdenticallyEqual(b)).not.toBe(true);
  });
});

describe('A factor that reads a shadowed index in a nested scope', () => {
  // The index `i` shadows the imaginary unit, so simplify() replaces it with an
  // opaque name. An inner bound `i` is the same binding as the outer index, so
  // it gets the same name, and the factor stays in the sum.
  function check(latex: string, declare: string[] = []): void {
    const ce = new ComputeEngine();
    for (const name of declare) ce.declare(name, 'real');
    const original = ce.parse(latex);
    const simplified = original.simplify();
    expect(simplified.unknowns).toEqual(original.unknowns);
    ce.assign(original.unknowns[0], 3);
    expect(simplified.N().re).toBeCloseTo(original.N().re, 10);
  }
  const summand = '\\sin(\\sum_{k=1}^{i}\\sin(0.3k))\\exp(-i)';

  test('an inner upper bound', () => {
    const ce = new ComputeEngine();
    const expr = ce.parse(`\\sum_{i=0}^{n}${summand}`);
    expect(expr.simplify().operator).toBe('Sum');
    expect(expr.simplify().unknowns).toEqual(['n']);
    check(`\\sum_{i=0}^{n}${summand}`);
  });

  test('an outer bound that holds a declared symbol', () => {
    check(`\\sum_{i=0}^{\\lfloor t\\rfloor}${summand}`, ['t']);
  });

  test('an inner lower bound', () => {
    check('\\sum_{i=0}^{n}\\sin(\\sum_{k=i}^{3}\\sin(0.3k))\\exp(-i)');
  });

  test('an inner Product', () => {
    check('\\sum_{i=0}^{n}\\sin(\\prod_{k=1}^{i}\\sin(0.3k))\\exp(-i)');
  });

  test('an outer Product', () => {
    check('\\prod_{i=1}^{n}\\sin(\\sum_{k=1}^{i}\\sin(0.3k))\\exp(-i)');
  });

  test('two inner sums', () => {
    check(
      '\\sum_{i=0}^{n}(\\sum_{k=1}^{i}\\sin(0.3k))(\\sum_{j=1}^{i}\\sin(0.2j))\\exp(-i)'
    );
  });

  test('a factor with no index still moves out', () => {
    const ce = new ComputeEngine();
    const expr = ce.parse(
      '\\sum_{i=0}^{n}\\sin(\\sum_{k=1}^{4}\\sin(0.3k))\\exp(-i)'
    );
    expect(expr.simplify().operator).toBe('Multiply');
    check('\\sum_{i=0}^{n}\\sin(\\sum_{k=1}^{4}\\sin(0.3k))\\exp(-i)');
  });

  test('an inner sum that binds the same name is a separate index', () => {
    const ce = new ComputeEngine();
    const expr = ce.parse(
      '\\sum_{i=0}^{n}\\sin(\\sum_{i=1}^{2}\\sin(0.3i))\\exp(-i)'
    );
    expect(expr.simplify().operator).toBe('Multiply');
    check('\\sum_{i=0}^{n}\\sin(\\sum_{i=1}^{2}\\sin(0.3i))\\exp(-i)');
  });
});
