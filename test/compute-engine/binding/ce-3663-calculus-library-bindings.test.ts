import { ComputeEngine } from '../../../src/compute-engine.js';

//
// An integral, a limit or a series evaluated after a program defines its own
// function with the name of a library operator (`Add`, `Divide`) builds its
// result with the library operators (CE-3663, `withLibraryBindings()` in
// `library-shadowing.ts`). A call of the user function that the program
// wrote in the operand stays a call of the user function.
//

describe('CE-3663: the symbolic calculus code reads the library operators', () => {
  test('the witness: the integral of sin(x)^2 made before a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\int \\sin(x)^2 dx');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Before the fix: x/2 − sin(2·Add(x, 0))/4, 0.35 at x = 0.7
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.1036376, 6);
  });

  test('the integral of x e^x made before a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\int x e^x dx');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Before the fix: 0
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(-0.6041258, 6);
  });

  test('the integral of sin(x)^2 made before a user Divide', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\int \\sin(x)^2 dx');
    ce.assign('Divide', ce.parse('(a) \\mapsto 2a'));
    // Before the fix: 1.1536, then NaN
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.1036376, 6);
  });

  test('a definite integral made before a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\int_0^1 \\sin(x)^2 dx');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Before the fix: 1/2
    expect(f.evaluate().N().re).toBeCloseTo(0.2726756, 6);
  });

  test('an integral parsed after a user Add, with no Add in its integrand', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    const f = ce.parse('\\int \\sin(x)^2 dx');
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.1036376, 6);
  });

  test('a call of the user Add in the integrand stays a call of the user function', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Add(x, 1) is x·1 = x, so the antiderivative is x²/2
    const f = ce.box(['Integrate', ['Function', ['Add', 'x', 1], 'x'], 'x']);
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.245, 10);
  });

  test('a limit made before a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Limit',
      ['Function', ['Divide', ['Subtract', ['Exp', 'x'], 1], 'x'], 'x'],
      0,
    ]);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Before the fix: the limit stayed unevaluated
    expect(f.evaluate().json).toBe(1);
  });

  test('a series made before a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Series', ['Power', ['Sin', 'x'], 2], 'x', 0, 6]);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // Before the fix: Add(x^2, Add(-1/6, -1/6) * x^4, …), with calls of the
    // user Add
    const s = f.evaluate();
    expect(s.toString()).toBe('x^2 - 1/3 * x^4 + 2/45 * x^6 + BigO(x^8)');
  });

  test('an integral in a function body reads the argument of the call', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign(
      'F',
      ce.box([
        'Function',
        [
          'Integrate',
          ['Function', ['Power', ['Sin', 'x'], 2], 'x'],
          ['Limits', 'x', 0, 't'],
        ],
        't',
      ])
    );
    // ∫₀¹ sin² x dx = 1/2 − sin(2)/4
    expect(ce.box(['F', 1]).evaluate().N().re).toBeCloseTo(
      0.5 - Math.sin(2) / 4,
      8
    );
  });

  test('a user function with another name in the integrand keeps its value', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('(t) \\mapsto t^2 + 1'));
    const f = ce.parse('\\int g(x) dx');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // x³/3 + x at x = 0.7
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.8143333, 6);
  });

  test('a user function defined after a user Add, with a body of library operators', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign('k', ce.parse('(t) \\mapsto \\sin(t)^2'));
    const f = ce.box(['Integrate', ['Function', ['k', 'x'], 'x'], 'x']);
    // Before the fix: 0.35
    expect(f.evaluate().subs({ x: 0.7 }).N().re).toBeCloseTo(0.1036376, 6);
  });

  test('a handler of a library given to the constructor reads the user Add', () => {
    // The handler of `Shift` is code that is not read: it builds `Add` by
    // name, so no name is bound again while the limit of a call of it is
    // taken. With the user `Add`, Shift(2) is 2·1 = 2.
    const ce = new ComputeEngine({
      libraries: [
        ...ComputeEngine.getStandardLibrary(),
        {
          name: 'my-lib',
          definitions: {
            Shift: {
              signature: '(number) -> number',
              evaluate: ([x], { engine }) =>
                engine.function('Add', [x, engine.One]).evaluate(),
            },
          },
        },
      ],
    } as any);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(ce.box(['Shift', 2]).evaluate().json).toBe(2);
    const limit = ce.box(['Limit', ['Function', ['Shift', 'x'], 'x'], 2]);
    expect(limit.evaluate().json).toBe(2);
    // The function as a bare symbol, on the numeric route
    expect(ce.box(['Limit', 'Shift', 2]).N().re).toBeCloseTo(2, 8);
  });

  test('a value provider of a constant in a bound reads the user Add', () => {
    // The provider is code that is not read: no name is bound again. With
    // the user Add, k = Add(2, 3) = 6, and ∫₀⁶ x dx = 18.
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.declare('k', {
      isConstant: true,
      type: 'number',
      value: (engine) =>
        engine.function('Add', [engine.number(2), engine.number(3)]).evaluate(),
    });
    const f = ce.box([
      'Integrate',
      ['Function', 'x', 'x'],
      ['Limits', 'x', 0, 'k'],
    ]);
    ce.precision += 1;
    expect(f.evaluate().N().re).toBeCloseTo(18, 8);
    expect(f.N().re).toBeCloseTo(18, 8);
  });

  // The formula is evaluated, with the value of the constant.
  test.each([
    ['Series', 'x * sin(5)'],
    ['D', 'sin(5)'],
    ['Integrate', '1/2 * sin(5) * x^2'],
    ['Limit', 'sin(5)'],
  ])(
    '%s reads the value of a constant with a value provider',
    (op, expected) => {
      const ce = new ComputeEngine();
      ce.declare('k', {
        isConstant: true,
        type: 'number',
        value: (engine) => engine.number(5),
      });
      ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
      const formula = ce.box([
        op,
        ['Multiply', ['Sin', 'k'], 'x'],
        'x',
        ...(op === 'Limit' ? [1] : []),
      ]);
      ce.precision += 1;
      expect(formula.evaluate().toString()).toBe(expected);
    }
  );

  test('a user function whose body calls the user Add keeps that call', () => {
    // g(t) = Add(t², t) = t³, through a second function h too. The body of
    // g reaches a call of the user `Add`, so the name is not bound again to
    // the library while the rules expand the body.
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign('g', ce.box(['Function', ['Add', ['Power', 't', 2], 't'], 't']));
    ce.assign('h', ce.box(['Function', ['g', 't'], 't']));
    for (const f of ['g', 'h']) {
      // 3x² at x = 2
      expect(
        ce
          .box(['D', [f, 'x'], 'x'])
          .evaluate()
          .subs({ x: 2 })
          .N().re
      ).toBeCloseTo(12, 10);
    }
    const limit = ce.box([
      'Limit',
      ['Function', ['Divide', ['g', 'x'], ['Power', 'x', 3]], 'x'],
      0,
    ]);
    expect(limit.evaluate().N().re).toBeCloseTo(1, 10);
  });

  test('a D inside an integral reads the user Add that its operand calls', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign('g', ce.box(['Function', ['Add', ['Power', 't', 2], 't'], 't']));
    // ∫₀¹ D(sin(x)², x) dx with the library operators, then with g:
    // sin(1)², and ∫₀¹ 3x² dx = 1
    const a = ce.box([
      'Integrate',
      ['Function', ['D', ['Power', ['Sin', 'x'], 2], 'x'], 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    expect(a.evaluate().N().re).toBeCloseTo(Math.sin(1) ** 2, 8);
    const b = ce.box([
      'Integrate',
      ['Function', ['D', ['g', 'x'], 'x'], 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    expect(b.evaluate().N().re).toBeCloseTo(1, 8);
  });
});

//
// The integrand calls a user function whose body calls a user function with
// the name of a library operator. The integral is the integral of the body
// (CE-3879, `callsShadowingBody()` in `library/calculus-formulas.ts`).
//

describe('CE-3879: an integrand that reaches a user Add through a user function', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign('g', ce.box(['Function', ['Add', ['Power', 't', 2], 't'], 't']));
    // g(t) = t² · t = t³. Before the fix: 0.1143 and 0.3333
    expect(
      ce
        .box(['Integrate', ['Function', ['g', 'x'], 'x'], 'x'])
        .evaluate()
        .subs({ x: 0.7 })
        .N().re
    ).toBeCloseTo(0.7 ** 4 / 4, 10);
    expect(
      ce
        .box([
          'Integrate',
          ['Function', ['g', 'x'], 'x'],
          ['Limits', 'x', 0, 1],
        ])
        .evaluate()
        .N().re
    ).toBeCloseTo(0.25, 10);
  });

  test('the user function is reached through another user function', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign('g', ce.box(['Function', ['Add', ['Power', 't', 2], 't'], 't']));
    ce.assign('h', ce.box(['Function', ['Multiply', 2, ['g', 't']], 't']));
    // h(x) = 2x³: the antiderivative is x⁴/2
    expect(
      ce
        .box(['Integrate', ['Function', ['h', 'x'], 'x'], 'x'])
        .evaluate()
        .subs({ x: 0.7 })
        .N().re
    ).toBeCloseTo(0.7 ** 4 / 2, 10);
  });

  test('a user function with no shadowed call is integrated as before', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Add', ['Power', 't', 2], 't'], 't']));
    // x³/3 + x²/2
    expect(
      ce
        .box(['Integrate', ['Function', ['g', 'x'], 'x'], 'x'])
        .evaluate()
        .subs({ x: 0.7 })
        .N().re
    ).toBeCloseTo(0.7 ** 3 / 3 + 0.7 ** 2 / 2, 10);
  });

  test('a recursive user function stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    ce.assign(
      'r',
      ce.parse('n \\mapsto \\mathrm{If}(n < 1, 1, \\mathrm{Add}(n, r(n-1)))')
    );
    const f = ce
      .box(['Integrate', ['Function', ['r', 'x'], 'x'], 'x'])
      .evaluate();
    expect(f.operator).toBe('Integrate');
  });

  test('a recursive function declared with an evaluate handler', () => {
    const ce = new ComputeEngine();
    ce.declare('r', {
      signature: '(number) -> number',
      evaluate: [
        'Function',
        [
          'If',
          ['Less', 'n', 1],
          1,
          ['Multiply', 2, ['r', ['Subtract', 'n', 1]]],
        ],
        'n',
      ],
    });
    // `r(x)` is `If(x < 1, 1, 2r(x − 1))`: 1 over [0, 1]. The walk of the raw literal
    // must stop at the recursive call (it was a stack overflow).
    // Limitation: the call of a recursive function has no closed form.
    const integral = (bounds: any) =>
      ce.box(['Integrate', ['Function', ['r', 'x'], 'x'], bounds]).evaluate();
    expect(integral('x').operator).toBe('Integrate');
    expect(integral(['Limits', 'x', 0, 1]).N().re).toBeCloseTo(1, 9);
  });
});

//
// A `Derivative` of a library operator in the value of `D`, `Integrate`,
// `Limit` or `Series` reads its operator by name when it is evaluated,
// after the library bindings are gone: with a user function of that name,
// the node stays unevaluated (CE-3881).
//

describe('CE-3881: a Derivative of a shadowed library operator', () => {
  test('the witness: the derivative of a library Zeta made before a user Zeta', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Zeta', 'x']);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', l, 'x']).evaluate();
    // Before the fix: Apply(Derivative(Zeta, 1), x), 4 at x = 2, the
    // derivative 2t of the user function
    // The D stays as written, on the library call
    expect(d.json).toEqual(['D', ['Apply', ['Module', 'Zeta'], 'x'], 'x']);
  });

  test('a product rule that holds the partial of a library Zeta', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Multiply', 'x', ['Zeta', 'x']]);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    // Before the fix: x·Derivative(Zeta, 1)(x) + Zeta(x), 9.64 at x = 2
    expect(ce.box(['D', l, 'x']).evaluate().operator).toBe('D');
  });

  test('a partial of a library operator with two arguments', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['HurwitzZeta', 'x', 2]);
    ce.assign('HurwitzZeta', ce.parse('(t, u) \\mapsto t^2'));
    // The library gives ζ(x, 2) = ζ(x) − 1: never the 2x of the user function
    expect(ce.box(['D', l, 'x']).evaluate().json).toEqual([
      'Apply',
      ['Derivative', 'Zeta', 1],
      'x',
    ]);
  });

  test('a limit whose value is the partial of a library Zeta', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Limit',
      [
        'Function',
        [
          'Divide',
          ['Subtract', ['Zeta', 'x'], ['Zeta', 2]],
          ['Subtract', 'x', 2],
        ],
        'x',
      ],
      2,
    ]);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    // Before the fix: Apply(Derivative(Zeta, 1), 2), 4
    const value = f.evaluate();
    expect(value.operator).toBe('Limit');
    // No value, or ζ'(2): never the 4 of the user function
    const n = value.N().re;
    expect(Number.isNaN(n) || Math.abs(n + 0.9375482543) < 1e-8).toBe(true);
  });

  test('a rule that builds a call of the library operator', () => {
    const ce = new ComputeEngine();
    const gamma = ce.box(['Gamma', 'x']);
    const bessel = ce.box(['BesselJ', 1, 'x']);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    ce.assign('Gamma', ce.parse('(t) \\mapsto t^2'));
    ce.assign('BesselJ', ce.parse('(n, t) \\mapsto t^2'));
    // Γ'(2) = Γ(2)·ψ(2) = 1 − γ
    const dGamma = ce.box(['D', gamma, 'x']).evaluate();
    expect(dGamma.operator).not.toBe('D');
    expect(dGamma.subs({ x: 2 }).N().re).toBeCloseTo(0.4227843351, 8);
    // J₁'(2) = (J₀(2) − J₂(2))/2
    const dBessel = ce.box(['D', bessel, 'x']).evaluate();
    expect(dBessel.operator).not.toBe('D');
    expect(dBessel.subs({ x: 2 }).N().re).toBeCloseTo(-0.0644716247, 8);
  });

  test('the derivative of a call of the user Zeta', () => {
    const ce = new ComputeEngine();
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', ['Zeta', 'x'], 'x']).evaluate();
    expect(d.subs({ x: 2 }).N().re).toBeCloseTo(4, 10);
  });

  test('a parameter named Zeta of a function literal', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Zeta', 'x']);
    // The body is boxed in the scope of the literal: its Zeta is the
    // parameter, and the derivative is that of the argument t ↦ t²
    const f = ce.box(['Function', ['D', l, 'x'], 'Zeta']);
    const d = ce
      .box(['Apply', f, ['Function', ['Power', 't', 2], 't']])
      .evaluate();
    expect(d.json).toEqual(['Multiply', 2, 'x']);
  });

  test('the partial of Zeta with no user Zeta', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Zeta', 'x'], 'x']).evaluate();
    expect(d.json).toEqual(['Apply', ['Derivative', 'Zeta', 1], 'x']);
  });
});
