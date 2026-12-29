import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import { latexForm } from '../../../latex-function-form';

const ce = new ComputeEngine();

const derivative = (latex: string) => ce.parse(latex).evaluate().toString();

// The derivative of a definite integral is the derivative of its closed form
// when it has one. Otherwise it is the Leibniz rule:
//   d/dv ∫_a^b f(x, v) dx = ∫_a^b ∂f/∂v dx + f(b, v)·b′ − f(a, v)·a′
describe('THE DERIVATIVE OF A DEFINITE INTEGRAL', () => {
  test('with respect to a variable of the integrand', () => {
    expect(derivative('\\frac{d}{dy}\\int_0^1 xy\\,dx')).toBe('1/2');
    expect(derivative('\\frac{d}{dy}\\int_0^1 \\sin(xy)\\,dx')).toBe(
      '(y * sin(y) + cos(y)) / y^2 - y^(-2)'
    );
  });

  test('the same integral built by each route', () => {
    const integral = [
      'Integrate',
      ['Multiply', 'x', 'y'],
      ['Limits', 'x', 0, 1],
    ];
    expect(ce.box(['D', integral, 'y']).evaluate().toString()).toBe('1/2');
    expect(
      ce
        .function('D', [ce.box(integral), ce.symbol('y')])
        .evaluate()
        .toString()
    ).toBe('1/2');
  });

  test('with respect to the integration variable', () => {
    // The `x` of the integrand is the integration variable, not the `x` of
    // the derivative: the integral is constant in `x`.
    expect(derivative('\\frac{d}{dx}\\int_0^1 xy\\,dx')).toBe('0');
    expect(derivative('\\frac{d}{dz}\\int_0^1 xy\\,dx')).toBe('0');
  });

  test('a closed form that holds on a set only keeps its condition', () => {
    expect(derivative('\\frac{d}{dy}\\int_0^1 x^y\\,dx')).toBe(
      'If(0 < y + 1, -1 / (y + 1)^2)'
    );
    expect(derivative('\\frac{d}{dy}\\int_0^\\infty e^{-xy}\\,dx')).toBe(
      'If(0 < y, -1 / y^2)'
    );
  });

  test('an integral with no closed form is differentiated under the integral sign', () => {
    const result = ce.parse('\\frac{d}{dy}\\int_0^1 e^{x^3 y}\\,dx').evaluate();
    expect(result.toString()).toBe('int_(0)^(1)(x^3 * e^(y * x^3) dx)');
    // The central difference of the integral at y = 0.5.
    const at = (y: number) =>
      ce.parse(`\\int_0^1 e^{x^3 \\cdot ${y}}\\,dx`).N().re;
    const h = 1e-4;
    expect(result.subs({ y: 0.5 }).N().re).toBeCloseTo(
      (at(0.5 + h) - at(0.5 - h)) / (2 * h),
      7
    );
  });

  test('a bound that depends on the variable', () => {
    // The fundamental theorem of calculus.
    expect(derivative('\\frac{d}{dx}\\int_0^x e^{t^3}\\,dt')).toBe('e^(x^3)');
    expect(derivative('\\frac{d}{dy}\\int_y^{y^2} e^{x^3}\\,dx')).toBe(
      '2y * e^(y^6) - e^(y^3)'
    );
    // Both the integrand and a bound depend on the variable.
    expect(derivative('\\frac{d}{dy}\\int_0^y e^{x^3 y}\\,dx')).toBe(
      'e^(y^4) + int_(0)^(y)(x^3 * e^(y * x^3) dx)'
    );
  });

  test('an integrand that is an unknown function', () =>
    expect(derivative('\\frac{d}{dy}\\int_0^1 f(x,y)\\,dx')).toBe(
      'int_(0)^(1)(Apply(Derivative(f, 0, 1), x, y) dx)'
    ));

  test('an integral over two variables', () =>
    expect(derivative('\\frac{d}{dz}\\int_0^1\\int_0^2 xyz\\,dx\\,dy')).toBe(
      '1'
    ));

  test('an integral over two variables with no closed form', () =>
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            ['Exp', ['Multiply', ['Power', 'x', 3], ['Power', 'z', 3], 'y']],
            ['Limits', 'x', 0, 1],
            ['Limits', 'z', 0, 1],
          ],
          'y',
        ])
        .evaluate()
        .toString()
    ).toBe('int_(0)^(1)(int_(0)^(1)(x^3 * z^3 * e^(y * x^3 * z^3) dz) dx)'));

  test('a singularity that does not move with the variable', () =>
    expect(derivative('\\frac{d}{dy}\\int_0^2 e^{x^3}\\ln(y)\\,dx')).toBe(
      'int_(0)^(2)(e^(x^3) / y dx)'
    ));

  test('the integral of a list is a list', () =>
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            ['List', 'x', ['Power', 'x', 2]],
            ['Limits', 'x', 0, 1],
          ],
          'y',
        ])
        .evaluate()
        .toString()
    ).toBe('[0,0]'));

  // The body of `g` reads a symbol with the name of the integration
  // variable, which is that variable: `∫_0^1 g(x) dx` is `∫_0^1 x² dx = 1/3`,
  // and `∫_0^1 g(x)·y dx` is `y/3`.
  test('a called function that reads a symbol with the name of the integration variable', () => {
    const engine = new ComputeEngine();
    engine.parse('g(a) := a x').evaluate();
    const value = (json: Parameters<typeof engine.box>[0]) =>
      engine.box(json).evaluate().toString();
    expect(
      value(['D', ['Integrate', ['g', 'x'], ['Limits', 'x', 0, 1]], 'x'])
    ).toBe('0');
    expect(
      value([
        'D',
        ['Integrate', ['Multiply', ['g', 'x'], 'y'], ['Limits', 'x', 0, 1]],
        'y',
      ])
    ).toBe('1/3');
    // The derivative rules do not differentiate under the integral sign
    // when a called body reads the name of an integration variable: the
    // derivative stays unevaluated.
    expect(
      engine
        .box([
          'D',
          [
            'Integrate',
            ['Exp', ['Power', ['g', 'x'], 3]],
            ['Limits', 'x', 0, 'x'],
          ],
          'x',
        ])
        .evaluate().operator
    ).toBe('D');
  });

  // The derivative of a function literal is cached. The closed form read the
  // value of `a`, so a new value of `a` gives a new derivative.
  test('a closed form that reads an assigned value', () => {
    const engine = new ComputeEngine();
    engine.assign('a', 2);
    const f = engine.box([
      'Function',
      ['Integrate', ['Multiply', 'a', 'x', 'y'], ['Limits', 'x', 0, 1]],
      'y',
    ]);
    const derivativeAt3 = () =>
      engine
        .box(['Apply', ['Derivative', f], 3])
        .evaluate()
        .toString();
    expect(derivativeAt3()).toBe('1');
    engine.assign('a', 4);
    expect(derivativeAt3()).toBe('2');
  });

  test('the steps of the Leibniz rule are explained', () => {
    const explanation = ce
      .parse('\\frac{d}{dx}\\int_0^x e^{t^3}\\,dt')
      .explain('D');
    expect(explanation.steps[0].id).toBe('derivative.leibniz-rule');
    expect(explanation.result.toString()).toBe('e^(x^3)');
  });

  test('the steps of the derivative of the integrand are explained', () => {
    const explanation = ce
      .parse('\\frac{d}{dy}\\int_0^1 \\sin(x^3 y)\\,dx')
      .explain('D');
    expect(explanation.steps.map((s) => s.id)).toEqual([
      'derivative.leibniz-rule',
      'derivative.rewrite',
      'derivative.chain-rule',
      'derivative.product-rule',
      'derivative.simplify',
    ]);
    expect(explanation.result.toString()).toBe(
      'int_(0)^(1)(cos(y * x^3) * x^3 dx)'
    );
  });
});

describe('THE DERIVATIVE OF A DEFINITE INTEGRAL THAT STAYS UNEVALUATED', () => {
  // For 0 < y < 1 the integral is ∫_y^{2+y} ⌊t⌋ dt, whose derivative is
  // ⌊2 + y⌋ − ⌊y⌋ = 2. Under the integral sign, the derivative of the step
  // is 0 between its jumps, and would give 0.
  test('an integrand with a step in the variable', () => {
    expect(
      derivative('\\frac{d}{dy}\\int_0^2 \\lfloor x+y \\rfloor\\,dx')
    ).toBe('Apply(D((y) => int_(0)^(2)(floor(x + y) dx)), y)');
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            ['If', ['Less', 'x', 'y'], 1, 0],
            ['Limits', 'x', 0, 1],
          ],
          'y',
        ])
        .evaluate().operator
    ).toBe('D');
  });

  // The derivative of ∫_0^2 ln|x − y| dx is ln|y| − ln|2 − y|, but the
  // integral of the derivative of the integrand, −sign(x − y)/|x − y|,
  // diverges for 0 < y < 2.
  test('an integrand with a singularity that moves with the variable', () =>
    expect(derivative('\\frac{d}{dy}\\int_0^2 e^{x^3}\\ln|x-y|\\,dx')).toBe(
      'Apply(D((y) => int_(0)^(2)(ln(|x - y|) * e^(x^3) dx)), y)'
    ));

  test('a bound that depends on the variable, over two variables', () =>
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            ['Exp', ['Multiply', ['Power', 'x', 3], ['Power', 'z', 3]]],
            ['Limits', 'x', 0, 'y'],
            ['Limits', 'z', 0, 1],
          ],
          'y',
        ])
        .evaluate().operator
    ).toBe('D'));

  // The value of the body at the bound `k·y` replaces `x` by `k·y`, and the
  // index `k` of the sum would capture the `k` of the bound.
  test('a binder in the body with a name that the bound reads', () =>
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            [
              'Exp',
              [
                'Power',
                ['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 3]],
                3,
              ],
            ],
            ['Limits', 'x', 0, ['Multiply', 'k', 'y']],
          ],
          'y',
        ])
        .evaluate().operator
    ).toBe('D'));

  // The integral is y·e^(−y²), whose derivative at y = 0 is 1. Under the
  // integral sign, the pole of x^(−2) at x = 0 gives 0 at y = 0.
  test('an integrand with a pole in the integration variable', () =>
    expect(
      ce
        .box([
          'D',
          [
            'Integrate',
            [
              'Multiply',
              ['Power', 'y', 3],
              ['Power', 'x', -2],
              [
                'Exp',
                ['Negate', ['Multiply', ['Power', 'y', 2], ['Power', 'x', -1]]],
              ],
            ],
            ['Limits', 'x', 0, 1],
          ],
          'y',
        ])
        .evaluate().operator
    ).toBe('D'));

  // One derivative for each element of the bound.
  test('a bound that is a list', () =>
    expect(
      ce
        .box(['D', ['Integrate', 'x', ['Limits', 'x', 0, ['List', 1, 2]]], 'y'])
        .evaluate()
        .toString()
    ).toBe('[D(int_(0)^(1)(x), y),D(int_(0)^(2)(x), y)]'));

  // A function literal with a parameter named `x` can call a user function
  // that reads the global `x`.
  test('an integrand with a nested function literal', () => {
    const engine = new ComputeEngine();
    engine.parse('g(a) := a x').evaluate();
    expect(
      engine
        .box([
          'D',
          [
            'Integrate',
            ['Apply', ['Function', ['g', 'x'], 'x'], 2],
            ['Limits', 'x', 0, 1],
          ],
          'x',
        ])
        .evaluate().operator
    ).toBe('D');
  });

  // A user definition with the name of a library function can have a step.
  test('a user definition that shadows a library function', () => {
    const engine = new ComputeEngine();
    engine.declare('Sinh', {
      signature: '(real) -> real',
      evaluate: ([t]) => engine.box(['Floor', t]),
    });
    expect(
      engine
        .box([
          'D',
          [
            'Integrate',
            ['Sinh', ['Add', ['Power', 'x', 3], 'y']],
            ['Limits', 'x', 0, 1],
          ],
          'y',
        ])
        .evaluate().operator
    ).toBe('D');
  });

  // ∫_0^∞ cos(xy) dx has no value: the derivative under the integral sign of
  // an integral over an infinite range is not used.
  test('an integral over an infinite range with no closed form', () =>
    expect(derivative('\\frac{d}{dy}\\int_0^\\infty \\cos(xy)\\,dx')).toBe(
      'Apply(D((y) => int_(0)^(+oo)(cos(x * y) dx)), y)'
    ));
});

describe('Indefinite integrals', () => {
  const ce = new ComputeEngine();

  const derivative = (latex: string) => ce.parse(latex).evaluate().toString();

  // The derivative of an indefinite integral with respect to its own variable
  // is the integrand (the fundamental theorem of calculus). With respect to
  // another variable, it is the derivative of the closed form when there is
  // one, and otherwise the integral of the derivative of the integrand. The
  // two are equal up to a constant of integration, which an antiderivative
  // leaves open. The derivative stayed unevaluated.
  describe('THE DERIVATIVE OF AN INDEFINITE INTEGRAL', () => {
    test('with respect to the integration variable', () => {
      expect(derivative('\\frac{d}{dx}\\int x^2\\,dx')).toBe('x^2');
      expect(derivative('\\frac{d}{dx}\\int \\sin(x)e^x\\,dx')).toBe(
        'sin(x) * e^x'
      );
      // An integrand with no antiderivative in closed form.
      expect(derivative('\\frac{d}{dx}\\int e^{x^3}\\,dx')).toBe('e^(x^3)');
      expect(derivative('\\frac{d^2}{dx^2}\\int x^3\\,dx')).toBe('3x^2');
      expect(
        ce
          .box(['D', ['Integrate', ['List', 'x', ['Power', 'x', 2]], 'x'], 'x'])
          .evaluate()
          .toString()
      ).toBe('[x,x^2]');
    });

    test('the result is an expression in the variable of the derivative', () => {
      const result = ce.parse('\\frac{d}{dx}\\int x^2\\,dx').evaluate();
      expect(result.isSame(ce.parse('x^2'))).toBe(true);
      expect(result.subs({ x: 3 }).evaluate().toString()).toBe('9');
    });

    test('in the body of a function', () => {
      const integral = ['Integrate', ['Multiply', 'y', ['Power', 'x', 2]], 'x'];
      expect(
        ce
          .box(['Apply', ['Function', ['D', integral, 'x'], 'y'], 3])
          .evaluate()
          .toString()
      ).toBe('3x^2');
      expect(
        ce
          .box([
            'Apply',
            [
              'Function',
              ['D', ['Integrate', ['Power', 'x', 2], 'x'], 'x'],
              'x',
            ],
            3,
          ])
          .evaluate()
          .toString()
      ).toBe('9');
    });

    test('with respect to another variable', () => {
      expect(derivative('\\frac{d}{dy}\\int x^2 y^3\\,dx')).toBe('x^3 * y^2');
      expect(derivative('\\frac{d}{dy}\\int x^2\\,dx')).toBe('0');
      // An integrand with no antiderivative in closed form is differentiated
      // under the integral sign.
      expect(derivative('\\frac{d}{dy}\\int e^{x^2 y}\\,dx')).toBe(
        'int(x^2 * e^(y * x^2) dx)'
      );
    });

    test('an iterated integral, with respect to another variable', () =>
      expect(
        ce
          .box([
            'D',
            [
              'Integrate',
              ['Multiply', 'x', 'y', 'z'],
              ['Limits', 'x', 'Nothing', 'Nothing'],
              ['Limits', 'y', 'Nothing', 'Nothing'],
            ],
            'z',
          ])
          .evaluate()
          .toString()
      ).toBe('1/4 * x^2 * y^2'));

    test('the steps are explained', () => {
      const theorem = ce.parse('\\frac{d}{dx}\\int x^2\\,dx').explain('D');
      expect(theorem.steps.map((s) => s.id)).toEqual(
        latexForm(['derivative.fundamental-theorem'])
      );
      expect(theorem.result.toString()).toBe('x^2');

      const underSign = ce
        .parse('\\frac{d}{dy}\\int e^{x^2 y}\\,dx')
        .explain('D');
      expect(underSign.steps[0].id).toBe('derivative.under-integral-sign');
      expect(underSign.result.toString()).toBe('int(x^2 * e^(y * x^2) dx)');
    });
  });

  describe('THE DERIVATIVE OF AN INDEFINITE INTEGRAL THAT STAYS UNEVALUATED', () => {
    // The `x` of `g` is the outer `x`, which the derivative varies too: the
    // integrand is not the derivative of the antiderivative in `x`.
    test('a user function in the integrand that reads the variable', () => {
      const engine = new ComputeEngine();
      engine.parse('g(a) := a \\cdot x').evaluate();
      const integral = ['Integrate', ['g', 'x'], 'x'] as any;
      expect(engine.box(['D', integral, 'x']).evaluate().operator).toBe('D');
      // In LaTeX, the variables are parameters, and the `x` of `g` is the
      // global: the derivative of `t ↦ x·t²/2` at `t = x`.
      expect(
        engine.parse('\\frac{d}{dx}\\int g(x)\\,dx').evaluate().toString()
      ).toBe('x^2');
      // In another variable, the antiderivative is written with the
      // integration variable renamed to a fresh name (`x·x_1`), and so would
      // be its derivative.
      expect(
        engine.parse('\\frac{d}{dy}\\int g(y)\\,dx').evaluate().op1!.operator
      ).toBe('D');
    });

    test('an iterated integral, with respect to one of its variables', () =>
      expect(
        ce
          .box([
            'D',
            [
              'Integrate',
              ['Multiply', 'x', 'y'],
              ['Limits', 'x', 'Nothing', 'Nothing'],
              ['Limits', 'y', 'Nothing', 'Nothing'],
            ],
            'x',
          ])
          .evaluate().operator
      ).toBe('D'));

    test('an integral that is indefinite in one variable and definite in another', () =>
      expect(
        ce
          .box([
            'D',
            [
              'Integrate',
              ['Multiply', 'x', 'y'],
              ['Limits', 'x', 'Nothing', 'Nothing'],
              ['Limits', 'y', 0, 1],
            ],
            'x',
          ])
          .evaluate().operator
      ).toBe('D'));
  });
});

// `NIntegrate` and `NLimit` of a function that reads a name with no value are
// `NaN`. A derivative that holds one is a formula, so it keeps the call.
describe('CE-5297: the derivative of a formula with a numeric integral or limit', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value!.toString();
  const F = 'NIntegrate((t) => t * x^2, 0, 1)';

  test.each([
    // The witness.
    ['D(nIntegrate(t => t*x^2, 0, 1)*x, x)', `x * D(${F}, x) + ${F}`],
    ['D(nIntegrate(t => t*x^2, 0, 1)^2, x)', `2${F} * D(${F}, x)`],
    [
      'D([nIntegrate(t => t*x^2, 0, 1)*x, x^3], x)',
      `[x * D(${F}, x) + ${F},3x^2]`,
    ],
    [
      'D(if x > 0 { nIntegrate(t => t*x^2, 0, 1)*x } else { x^2 }, x)',
      `If(0 < x, x * D(${F}, x) + ${F}, 2x)`,
    ],
    [
      'D(nLimit(t => t*x^2, 1)*x, x)',
      'x * D(NLimit((t) => t * x^2, 1), x) + NLimit((t) => t * x^2, 1)',
    ],
  ])('%s', (source, expected) => expect(run(source)).toBe(expected));

  test('a coefficient, with a value or not, stays in the formula', () => {
    const G = 'NIntegrate((t) => t * y, 0, 1)';
    const source = 'D(nIntegrate(t => t*y, 0, 1)*x, x)';
    expect(run(source)).toBe(`x * D(${G}, x) + ${G}`);
    expect(run(`let y = 3\n${source}`)).toBe(`x * D(${G}, x) + ${G}`);
  });

  test('the variable is read by a function that the integrand calls', () => {
    const h = 'function h(t) { t*x^2 }\n';
    expect(run(`${h}D(nIntegrate(h, 0, 1)*x, x)`)).toBe(
      'x * D(NIntegrate(h, 0, 1), x) + NIntegrate(h, 0, 1)'
    );
    expect(run(`${h}D(nIntegrate(t => h(t), 0, 1)*x, x)`)).toBe(
      'x * D(NIntegrate((t) => h(t), 0, 1), x) + NIntegrate((t) => h(t), 0, 1)'
    );
  });

  test('in a function, the integral is computed when the variable has a value', () => {
    const f = 'function f(x) { D(nIntegrate(t => t*x^2, 0, 1)*x, x) }\n';
    expect(run(`${f}f(2)`)).toBe(`2((x) => D(${F}, x))|_(2) + 2`);
    expect(run(`${f}f(y)`)).toBe(
      `y * ((x) => D(${F}, x))|_(y) + NIntegrate((t) => t * y^2, 0, 1)`
    );
  });

  test('the other elements of a list and terms of a sum are computed', () => {
    const G = 'x * D(NIntegrate((t) => t, 0, 1), x)';
    expect(
      run(
        'D([nIntegrate(t => t*x^2, 0, 1)*x, nIntegrate(t => t, 0, 1)*x, sin(π/6)*x, nIntegrate(t => NaN*t, 0, 1)*x], x)'
      )
    ).toBe(`[x * D(${F}, x) + ${F},${G} + 0.5,1/2,NaN]`);
    expect(
      run(
        'D(nIntegrate(t => t*x^2, 0, 1)*x + nIntegrate(t => t, 0, 1)*x + abs(-3)*x, x)'
      )
    ).toMatch(/ \+ 3\.5$/);
  });

  test('the index of a sum has a value, also in a bound', () => {
    expect(run('D(sum(nIntegrate(t => t*x^2, 0, k)*x, (k, 1, 3)), x)')).toBe(
      'sum_(k=1)^(3)(x * D(NIntegrate((t) => t * x^2, 0, k), x) + NIntegrate((t) => t * x^2, 0, k))'
    );
    // The `k` outside the sum is another name.
    expect(run('D(k*x*sum(nIntegrate(t => t*k, 0, 1), (k, 1, 3)), x)')).toBe(
      '3k'
    );
  });

  test.each([
    ['if t in RealNumbers { t } else { 2t }'],
    ['if t > 2 { Missing } else { t }'],
    ['if t > 2 { Nothing } else { t }'],
    ['let b = false; if b { 2t } else { t }'],
  ])('a constant has a value: %s', (body) =>
    expect(run(`function h(t) { ${body} }\nD(nIntegrate(h, 0, 1)*x, x)`)).toBe(
      'x * D(NIntegrate(h, 0, 1), x) + 0.5'
    )
  );

  test('a piecewise integrand with a default arm is computed', () => {
    const ce = new ComputeEngine();
    const fn = ['Which', ['Greater', 't', 0.5], 't', 'True', 1];
    const d = ce.box([
      'D',
      ['Multiply', 'x', ['NIntegrate', ['Function', fn, 't'], 0, 1]],
      'x',
    ] as never);
    expect(d.evaluate().toString()).toMatch(/ \+ 0\.875$/);
  });

  test('an integral that has a value, or a bound with none, is as before', () => {
    expect(run('D(nIntegrate(t => t, 0, 1)*x, x)')).toBe(
      'x * D(NIntegrate((t) => t, 0, 1), x) + 0.5'
    );
    // The index of the sum has a value in each term.
    expect(run('D(sum(nIntegrate(t => t*k, 0, 1)*x, (k, 1, 3)), x)')).toMatch(
      / \+ 3$/
    );
    expect(
      run('function f(x) { D(nIntegrate(t => t^2, 0, x)*x, x) }\nf(2)')
    ).toMatch(/\|_\(2\) \+ 2\.6666666666666665$/);
    expect(run('D(nIntegrate(t => NaN*t, 0, 1)*x, x)')).toBe('NaN');
    expect(run('D(integrate(t*x^2, (t, 0, 1))*x, x)')).toBe('3/2 * x^2');
  });
});
