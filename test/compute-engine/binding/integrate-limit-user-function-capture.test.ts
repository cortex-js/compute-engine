import { ComputeEngine } from '../../../src/compute-engine';
import { rewriteWithBinders } from '../../../src/compute-engine/boxed-expression/binders';

// `Integrate`, `Limit` and `Solve` read the body of a called user function by
// name, as `D` does (`docs/SCOPING-MODEL.md`, "The variable of a formula"): a
// free symbol of the body with the name of the variable or of the unknown IS
// the variable or the unknown, whether or not the symbol has a value. With
// `g := a ↦ a·k·x`, the integral `∫₀¹ g(k) dk` is `∫₀¹ k·k·x dk = x/3`, and
// with `h := a ↦ a − k`, `Solve(h(k) = 1, k)` is the equation `k − k = 1`,
// which has no solution. With another variable, `∫₀¹ g(t) dt`, the `k` of
// the body is the global `k`. `Sum` and `Product` keep the lexical reading:
// their index never reads a symbol of a called body.
//
// Two definition shapes hold the function literal: a name assigned with no
// declaration has an operator definition, and a name declared with a
// function type and then assigned has a value definition whose value is the
// literal. Both give the same answers.

function engine(shape: 'assigned' | 'declared', valued: boolean) {
  const ce = new ComputeEngine();
  ce.declare('k', 'real');
  if (valued) ce.assign('k', 2);
  ce.declare('x', 'real');
  if (shape === 'declared') ce.declare('g', '(real) -> real');
  ce.assign('g', ce.parse('a \\mapsto a k x'));
  return ce;
}

function evaluate(ce: ComputeEngine, latex: string): string {
  return ce.parse(latex).evaluate().toString();
}

describe.each([
  ['assigned', 'assigned'],
  ['declared, then assigned', 'declared'],
] as const)('a user function %s', (_, shape) => {
  describe('that reads the global k := 2', () => {
    test.each([
      // ∫₀¹ k·k·x dk = x/3
      ['\\int_0^1 g(k)\\,dk', '1/3 * x'],
      // ∫₀¹ 2·t·x dt = x
      ['\\int_0^1 g(t)\\,dt', 'x'],
      // The `k` of `g` is the global: `∫ g(t) dt = x·t²` at `t = k = 2`
      ['\\int g(k)\\,dk', '4x'],
      ['\\int g(t)\\,dt', 'x * t^2'],
      ['\\lim_{k\\to 1} g(k)', 'x'],
      ['\\lim_{t\\to 1} g(t)', '2x'],
      ['\\sum_{k=1}^{5} g(k)', '30x'],
    ])('%s = %s', (latex, expected) => {
      expect(evaluate(engine(shape, true), latex)).toBe(expected);
    });

    test('the numeric limit', () => {
      const ce = engine(shape, true);
      expect(ce.parse('\\lim_{k\\to 1} g(k)').N().toString()).toBe('x');
    });
  });

  describe('that reads the valueless global k', () => {
    test.each([
      ['\\int_0^1 g(k)\\,dk', '1/3 * x'],
      ['\\int_0^1 g(t)\\,dt', '1/2 * k * x'],
      ['\\lim_{k\\to 1} g(k)', 'x'],
      ['\\lim_{t\\to 1} g(t)', 'k * x'],
      ['\\sum_{k=1}^{5} g(k)', '15k * x'],
    ])('%s = %s', (latex, expected) => {
      expect(evaluate(engine(shape, false), latex)).toBe(expected);
    });

    test('an indefinite integral', () => {
      // The variable is the parameter of a function, and the `k` of the body
      // of `g` is the global: `∫ t·k·x dt = k·x·t²/2` at `t = k`.
      const ce = engine(shape, false);
      expect(evaluate(ce, '\\int g(k)\\,dk')).toBe('1/2 * x * k^3');
      // ∫ k·k·x dk = x·k³/3: the `k` of the body is the written variable.
      expect(
        ce
          .box(['Integrate', ['g', 'k'], 'k'])
          .evaluate()
          .toString()
      ).toBe('1/3 * x * k^3');
    });
  });

  // With `k := 2`, `h(t) = 1` is `t − 2 = 1`. With the unknown `k`, the
  // `k` of the body of `h` is the unknown: `k − k = 1` has no solution.
  test('Solve reads the unknown in the body', () => {
    const ce = engine(shape, true);
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    expect(evaluate(ce, '\\operatorname{Solve}(h(k)=1, k)')).toBe('[]');
    expect(evaluate(ce, '\\operatorname{Solve}(h(t)=1, t)')).toBe('[3]');
  });

  // With `k` valueless, `h(t) = 1` is `t − k = 1`, so `t = k + 1`.
  test('Solve reads the unknown in the body, valueless global k', () => {
    const ce = engine(shape, false);
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    expect(evaluate(ce, '\\operatorname{Solve}(h(k)=1, k)')).toBe('[]');
    expect(evaluate(ce, '\\operatorname{Solve}(h(t)=1, t)')).toBe('[k + 1]');
  });
});

describe('the routes that build the expression', () => {
  const ce = engine('assigned', true);

  test('Integrate from MathJSON', () => {
    expect(
      ce
        .box(['Integrate', ['g', 'k'], ['Limits', 'k', 0, 1]])
        .evaluate()
        .toString()
    ).toBe('1/3 * x');
  });

  test('Integrate from boxed operands', () => {
    expect(
      ce
        .function('Integrate', [
          ce.box(['g', 'k']),
          ce.function('Limits', [ce.symbol('k'), ce.number(0), ce.number(1)]),
        ])
        .evaluate()
        .toString()
    ).toBe('1/3 * x');
  });

  test('Limit from MathJSON', () => {
    expect(
      ce
        .box(['Limit', ['Function', ['g', 'k'], 'k'], 1])
        .evaluate()
        .toString()
    ).toBe('x');
  });

  test('Limit from boxed operands', () => {
    expect(
      ce
        .function('Limit', [ce.box(['g', 'k']), ce.symbol('k'), ce.number(1)])
        .evaluate()
        .toString()
    ).toBe('x');
  });

  test('Solve inlines a function declared with a function type', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('q', '(real) -> real');
    ce.assign('q', ce.parse('a \\mapsto 2a + x'));
    expect(evaluate(ce, '\\operatorname{Solve}(q(t)=1, t)')).toBe(
      '[-1/2 * x + 1/2]'
    );
  });

  // Each inlined body of a recursive function holds a new call. The call is
  // not inlined, and its evaluation stops at the recursion limit. Inlining
  // it ran for about 11 s and ended with a stack overflow.
  test.each([['assigned'], ['declared']])(
    'a recursive function, %s, is not inlined',
    (shape) => {
      const ce = new ComputeEngine();
      ce.recursionLimit = 64;
      if (shape === 'declared') ce.declare('r', 'function');
      ce.parse('r(x) := r(x-1) + 1').evaluate();
      let thrown: unknown;
      try {
        ce.parse('\\int_0^1 x^2 + r(3)\\,dx').evaluate();
      } catch (e) {
        thrown = e;
      }
      expect((thrown as Error | undefined)?.name).toBe('CancellationError');
    }
  );

  // ∫₀¹ k·k·x + 1 dk = x/3 + 1
  test('a function that calls the function', () => {
    ce.assign('p', ce.parse('b \\mapsto g(b) + 1'));
    expect(evaluate(ce, '\\int_0^1 p(k)\\,dk')).toBe('1/3 * x + 1');
  });
});

// The bounds of an integral and the point of a limit are outside the scope of
// the variable: a symbol in them keeps its binding. Each value is checked by
// hand: with `k := 2`, `g(k)` is `k·k·x` with the variable `k`, and `g(t)` is
// `2·t·x`.
describe('the bounds and the point keep their symbols', () => {
  test.each([
    // ∫₀^{k_1} k²·x dk = x·k_1³/3
    ['\\int_0^{k_1} g(k)\\,dk', '1/3 * x * "k_1"^3'],
    // ∫₀^{k_1} 2·t·x dt = x·k_1²
    ['\\int_0^{k_1} g(t)\\,dt', 'x * "k_1"^2'],
    // lim_{k→k_1} k²·x = k_1²·x
    ['\\lim_{k\\to k_1} g(k)', 'x * "k_1"^2'],
    // lim_{t→k_1} 2·t·x = 2·k_1·x
    ['\\lim_{t\\to k_1} g(t)', '2 * "k_1" * x'],
    // ∫₀² k²·x dk = 8x/3: the bound is the global `k`
    ['\\int_0^k g(k)\\,dk', '8/3 * x'],
    // ∫₀² 2·t·x dt = 4x
    ['\\int_0^k g(t)\\,dt', '4x'],
    // Σ_{j=1}^{2} ∫₀^j t²·x dt = Σ_{j=1}^{2} j³·x/3 = 3x: the bound is the
    // index of the sum
    ['\\sum_{k=1}^{2} \\int_0^k g(k)\\,dk', '3x'],
    // Σ_{j=1}^{2} ∫₀^j 2·t·x dt = Σ_{j=1}^{2} j²·x = 5x
    ['\\sum_{k=1}^{2} \\int_0^k g(t)\\,dt', '5x'],
  ])('%s = %s', (latex, expected) => {
    const ce = engine('assigned', true);
    ce.declare('k_1', 'real');
    expect(evaluate(ce, latex)).toBe(expected);
  });

  test.each([
    // ∫₀^{k_1} k² dk = k_1³/3
    ['Integrate(g(k), Limits(k, 0, k_1))', 'k', '1/3 * "k_1"^3'],
    // ∫₀^{k_1} 2·t dt = k_1²
    ['Integrate(g(t), Limits(t, 0, k_1))', 't', '"k_1"^2'],
  ])('%s with g := a ↦ a·k', (_, v, expected) => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assign('k', 2);
    ce.declare('k_1', 'real');
    ce.assign('g', ce.parse('a \\mapsto a k'));
    expect(
      ce
        .box(['Integrate', ['g', v], ['Limits', v, 0, 'k_1']])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test.each([
    // Σ_{j=1}^{2} ∫₀^j t²·x dt = Σ_{j=1}^{2} j³·x/3 = 3x
    ['\\sum_{k=1}^{2} \\int_0^k g(k)\\,dk', '3x'],
    // Σ_{j=1}^{2} ∫₀^j t·k·x dt = Σ_{j=1}^{2} j²/2·k·x = 5/2·k·x
    ['\\sum_{k=1}^{2} \\int_0^k g(t)\\,dt', '5/2 * k * x'],
  ])('%s with the valueless global k', (latex, expected) => {
    expect(evaluate(engine('assigned', false), latex)).toBe(expected);
  });

  test.each([
    // ∫₀⁵ t²·x dt = 125x/3
    ['k ↦ ∫₀^k g(k) dk', 'R := k \\mapsto \\int_0^k g(k)\\,dk', '125/3 * x'],
    // ∫₀⁵ 2·t·x dt = 25x
    ['k ↦ ∫₀^k g(t) dt', 'R := k \\mapsto \\int_0^k g(t)\\,dt', '25x'],
  ])('a function parameter as the bound: %s', (_, definition, expected) => {
    const ce = engine('assigned', true);
    ce.parse(definition).evaluate();
    expect(evaluate(ce, 'R(5)')).toBe(expected);
  });

  test.each([
    // ∫₀¹ ∫₀^k k² dy dk = ∫₀¹ k³ dk = 1/4
    ['k', 'y', '1/4'],
    // ∫₀¹ ∫₀^t 2·t dy dt = ∫₀¹ 2·t² dt = 2/3 (a triangle)
    ['t', 'y', '2/3'],
  ])(
    'the bound of a later limit reads the variable %s of an earlier limit',
    (v, y, expected) => {
      const ce = new ComputeEngine();
      ce.declare('k', 'real');
      ce.assign('k', 2);
      ce.declare(y, 'real');
      ce.assign('g', ce.parse('a \\mapsto a k'));
      expect(
        ce
          .box([
            'Integrate',
            ['g', v],
            ['Limits', v, 0, 1],
            ['Limits', y, 0, v],
          ])
          .evaluate()
          .toString()
      ).toBe(expected);
    }
  );
});

describe('the other routes of an integral of a called function', () => {
  test.each([
    // With `w := a ↦ a·k`: ∫₀¹ k² dk = 1/3
    ['k', 1 / 3],
    // With `k := 2`: ∫₀¹ 2·t dt = 1
    ['t', 1],
  ])('the numeric value of ∫₀¹ w(%s)', (v, expected) => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assign('k', 2);
    ce.assign('w', ce.parse('a \\mapsto a k'));
    expect(ce.parse(`\\int_0^1 w(${v})\\,d${v}`).N().re).toBeCloseTo(
      expected,
      12
    );
  });

  // With `w := a ↦ 1/(a² + k²)`, `w(k)` is `1/(2k²)`, whose integral over
  // the real line diverges at 0.
  test('an integral over the real line in k', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assign('k', 2);
    ce.assign('w', ce.parse('a \\mapsto \\frac{1}{a^2+k^2}'));
    const integral = ce.parse('\\int_{-\\infty}^{\\infty} w(k)\\,dk');
    expect(integral.evaluate().toString()).toBe('+oo');
    expect(integral.N().toString()).toBe('+oo');
  });

  // With `k := 2`: ∫_{−∞}^{∞} dt/(t² + 4) = [arctan(t/2)/2]_{−∞}^{∞} = π/2
  test('an integral over the real line in t', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assign('k', 2);
    ce.assign('w', ce.parse('a \\mapsto \\frac{1}{a^2+k^2}'));
    const integral = ce.parse('\\int_{-\\infty}^{\\infty} w(t)\\,dt');
    expect(integral.evaluate().toString()).toBe('1/2 * pi');
    expect(integral.N().re).toBeCloseTo(Math.PI / 2, 12);
  });
});

describe.each([
  ['assigned', 'assigned'],
  ['declared, then assigned', 'declared'],
] as const)('Solve with a bundled domain, %s', (_, shape) => {
  // With `k := 2` and `h := a ↦ a − k`: `h(t) = 1` is `t − 2 = 1`, so `t = 3`,
  // which is in 1..3. With the unknown `k`, the `k` of the body of `h` is the
  // unknown, and `k − k = 1` has no solution.
  test.each([
    ['k', '[]'],
    ['t', '[3]'],
  ])('Solve({h(%s) = 1, %s ∈ 1..3})', (v, expected) => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assign('k', 2);
    if (shape === 'declared') ce.declare('h', '(real) -> real');
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    const result = ce
      .box([
        'Solve',
        ['List', ['Equal', ['h', v], 1], ['Element', v, ['Range', 1, 3]]],
      ])
      .evaluate();
    if (expected === undefined) expect(result.operator).toBe('Solve');
    else expect(result.toString()).toBe(expected);
  });
});

// The unknown is read in the body in each shape of the operands of `Solve`: a
// spec with a domain, and a system with a list of unknowns. With
// `h := a ↦ a − k`, whether or not `k` has a value: `h(k) = 0` over 1..3 is
// `k − k = 0`, which every candidate satisfies, and the system
// `h(k) + y = 1, k − y = 0` is `y = 1, k = y`.
describe('Solve reads the unknown in the body in its spec shapes', () => {
  function solveEngine(valued: boolean) {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    if (valued) ce.assign('k', 2);
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    return ce;
  }
  const domain = [
    'Solve',
    ['Equal', ['h', 'k'], 0],
    ['Element', 'k', ['Range', 1, 3]],
  ];
  const system = [
    'Solve',
    [
      'List',
      ['Equal', ['Add', ['h', 'k'], 'y'], 1],
      ['Equal', ['Subtract', 'k', 'y'], 0],
    ],
    ['List', 'k', 'y'],
  ];

  test('a domain spec, k := 2', () => {
    const ce = solveEngine(true);
    expect(
      ce
        .box(domain as never)
        .evaluate()
        .toString()
    ).toBe('[1,2,3]');
  });

  test('a system, k := 2', () => {
    const ce = solveEngine(true);
    expect(
      ce
        .box(system as never)
        .evaluate()
        .toString()
    ).toBe('[(1, 1)]');
  });

  test('a domain spec, valueless k', () => {
    const ce = solveEngine(false);
    expect(
      ce
        .box(domain as never)
        .evaluate()
        .toString()
    ).toBe('[1,2,3]');
  });

  test('a system, valueless k', () => {
    const ce = solveEngine(false);
    expect(
      ce
        .box(system as never)
        .evaluate()
        .toString()
    ).toBe('[(1, 1)]');
  });

  // `k − k = 1` has no solution.
  test('NSolve', () => {
    const ce = solveEngine(true);
    expect(
      ce
        .box(['NSolve', ['Equal', ['h', 'k'], 1], 'k'] as never)
        .evaluate()
        .toString()
    ).toBe('[]');
  });

  test('the global k keeps its value and no other name is declared', () => {
    const ce = solveEngine(true);
    ce.box(['Solve', ['Equal', ['h', 'k'], 1], 'k'] as never).evaluate();
    expect(ce.box('k').evaluate().toString()).toBe('2');
    expect(ce.lookupDefinition('k_1')).toBeUndefined();
  });
});

// The bounds of a limit are outside the scope of its variable: in
// `∫₀ᵏ k dk`, the upper bound is the global `k`. The canonical form bound it
// to the integration variable, and the integral was `k²/2` with `k := 2`
// where `∫₀ᵏ t dt` is `2`. `Sum` and `Product` have the same `Limits`
// clause: `∏_{k=1}^{k} k` was `k!`.
describe('a bound with the name of the variable reads the enclosing k', () => {
  const ce = new ComputeEngine();
  ce.assign('k', 2);

  test.each([
    ['\\int_0^k k\\,dk', '2'],
    ['\\int_0^k t\\,dt', '2'],
    ['\\int_k^4 k\\,dk', '6'],
    ['\\int_0^{k} \\int_0^k x\\,dk\\,dx', '4'],
    ['\\sum_{k=1}^{k} k', '3'],
    ['\\sum_{k=k}^{5} k', '14'],
    ['\\prod_{k=1}^{k} k', '2'],
    ['\\sum_{j=1}^{3}\\sum_{k=1}^{j} k', '10'],
    ['\\int_0^1\\int_0^x y\\,dy\\,dx', '1/6'],
  ])('%s = %s', (latex, expected) => {
    expect(ce.parse(latex).evaluate().toString()).toBe(expected);
  });

  test('the numeric value', () => {
    expect(ce.parse('\\int_0^k k\\,dk').N().re).toBeCloseTo(2, 12);
  });

  test('the indefinite integral is a function of the variable', () => {
    expect(ce.box(['Integrate', 'k', 'k']).evaluate().toString()).toBe(
      '1/2 * k^2'
    );
    // In LaTeX, this function is applied to `k`, which is 2.
    expect(ce.parse('\\int k\\,dk').evaluate().toString()).toBe('2');
  });

  test('the bound is the global k in the canonical form', () => {
    const limits = ce.parse('\\int_0^k k\\,dk').ops![1];
    expect(limits.op3.valueDefinition).toBe(ce.box('k').valueDefinition);
    expect(limits.op1.valueDefinition).not.toBe(ce.box('k').valueDefinition);
  });
});

// The unknown that the body of a called function reads keeps its
// assumptions and its type. A type inferred from the uses of a symbol with no
// value restricts the solutions.
describe('Solve with an unknown read in the body keeps its constraints', () => {
  // `k + h(0) = h(0) − 1` is `k + k = k − 1`, so `k = −1`.
  test('an assumption removes a root', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a + k'));
    const eq = ['Equal', ['Add', 'k', ['h', 0]], ['Subtract', ['h', 0], 1]];
    expect(
      ce
        .box(['Solve', eq, 'k'] as never)
        .evaluate()
        .toString()
    ).toBe('[-1]');
    ce.assume(ce.parse('k \\ne -1'));
    expect(
      ce
        .box(['Solve', eq, 'k'] as never)
        .evaluate()
        .toString()
    ).toBe('[]');
  });

  // `k² + h(0) = 4 + h(0)` is `k² + k = 4 + k`, so `k = ±2`.
  test('an assumption of a sign keeps one root', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a + k'));
    ce.assume(ce.parse('k > 0'));
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Add', ['Power', 'k', 2], ['h', 0]], ['Add', 4, ['h', 0]]],
          'k',
        ] as never)
        .evaluate()
        .toString()
    ).toBe('[2]');
  });

  test('an assumption of a negative sign keeps the other root', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a + k'));
    ce.assume(ce.parse('k < 0'));
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Add', ['Power', 'k', 2], ['h', 0]], ['Add', 4, ['h', 0]]],
          'k',
        ] as never)
        .evaluate()
        .toString()
    ).toBe('[-2]');
  });

  // `k + h(0) = h(0) + c` is `k + k = k + c`, so `k = c`, and `k` holds
  // integers only.
  test('a type inferred from the uses of a valueless unknown', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a + k'));
    ce.declare('k', { type: 'integer', inferred: true });
    const solve = (c: unknown) =>
      ce
        .box([
          'Solve',
          ['Equal', ['Add', 'k', ['h', 0]], ['Add', ['h', 0], c]],
          'k',
        ] as never)
        .evaluate()
        .toString();
    expect(solve(['Rational', 1, 2])).toBe('[]');
    expect(solve(3)).toBe('[3]');
  });

  // `sin(h(k)) = 0` is `sin(k − k) = 0`, which stays unsolved, as
  // `Solve(sin(k − k) = 0, k)` does. No parameter of a family of roots is
  // declared.
  test('an equation that every value satisfies', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    const r = ce
      .box(['Solve', ['Equal', ['Sin', ['h', 'k']], 0], 'k'] as never)
      .evaluate();
    expect(r.operator).toBe('Solve');
    expect(ce.lookupDefinition('t')).toBeUndefined();
  });
});

// The scope of an index excludes the bounds of its `Limits` clause and the
// collection of its `Element` clause, in the canonical form and in every
// walk that reads which names a binder shadows: the free variables, the
// rebinding of an enclosing binder.
describe('the bound of a clause is outside the scope of its index', () => {
  test('a nested sum reads the outer index in its bound', () => {
    const ce = new ComputeEngine();
    // Σ_{k=1}^{3} Σ_{j=1}^{k} j = 1 + 3 + 6
    expect(
      ce.parse('\\sum_{k=1}^{3}\\sum_{k=1}^{k} k').evaluate().toString()
    ).toBe('10');
    const inner = ce.parse('\\sum_{k=1}^{k} k');
    const outer = ce.function('Sum', [
      inner,
      ce.function('Limits', [ce.symbol('k'), ce.number(1), ce.number(3)]),
    ]);
    expect(outer.evaluate().toString()).toBe('10');
    ce.assign('k', 5);
    expect(
      ce.parse('\\sum_{k=1}^{3}\\sum_{k=1}^{k} k').evaluate().toString()
    ).toBe('10');
  });

  test('the free variables of a bound', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\int_0^k k\\,dk').unknowns).toEqual(['k']);
    expect(ce.parse('\\sum_{k=1}^{k} k').unknowns).toEqual(['k']);
    expect(ce.parse('\\int_0^1 x\\,dx').unknowns).toEqual([]);
    expect(ce.parse('\\sum_{k=1}^{3}\\sum_{k=1}^{k} k').unknowns).toEqual([]);
  });

  // With `k := 2`: Σ over {1, 2}, Σ over {2, 3} with the condition `k > 1`
  // reading the index, and Π over {2, 3}.
  test.each([
    [['Sum', 'k', ['Element', 'k', ['List', 1, 'k']]], '3'],
    [
      ['Sum', 'k', ['Element', 'k', ['List', 1, 'k', 3], ['Greater', 'k', 1]]],
      '5',
    ],
    [['Product', 'k', ['Element', 'k', ['List', 'k', 3]]], '6'],
  ])('the collection of an Element clause: %j = %s', (json, expected) => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    expect(
      ce
        .box(json as never)
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  // `y' = y` on `[0, x]` with `x := 1`: the solution at 0.5 is `e^0.5`.
  test('the interval of NDSolveFunction', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 1);
    const f = ce
      .expr([
        'NDSolveFunction',
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        'y',
        ['Limits', 'x', 0, 'x'],
        1,
      ] as never)
      .evaluate();
    expect(f.operator).toBe('Function');
    expect(
      ce
        .function('Apply', [f, ce.number(0.5)])
        .evaluate()
        .N().re
    ).toBeCloseTo(Math.exp(0.5), 9);
  });

  // The rewrite walk that rebinds an enclosing binder's variable visits the bound `k` of `Σ_{k=1}^{k} k` as a
  // free occurrence, and the index and the summand as shadowed ones.
  test('the rewrite walk sees the bound as free', () => {
    const ce = new ComputeEngine();
    const free: string[] = [];
    rewriteWithBinders(ce.parse('\\sum_{k=1}^{k} k'), (s, shadowed) => {
      if (!shadowed?.has(s.symbol)) free.push(s.symbol);
      return s;
    });
    expect(free).toEqual(['k']);
  });
});

// An explicit request in the formula reads the parameter at each call.
describe('D and Integrate over a function parameter', () => {
  test('D over the parameter of an assigned function', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\frac{d}{dx} \\operatorname{Evaluate}(f)').evaluate();
    expect(ce.parse('g(x^2)').evaluate().toString()).toBe('2x');
  });

  test('Integrate over the parameter of an assigned function', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\int \\operatorname{Evaluate}(f)\\,dx').evaluate();
    expect(ce.parse('g(x^2)').evaluate().toString()).toBe('1/3 * x^3');
  });

  // The substitution of a parameter by its value happens once per integral.
  test('Integrate over a parameter, with the function nested in its argument', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\int \\operatorname{Evaluate}(f)\\,dx').evaluate();
    expect(ce.parse('g(g(x))').evaluate().toString()).toBe('1/6 * x^3');
    expect(ce.parse('g(g(g(x)))').evaluate().toString()).toBe('1/24 * x^4');
  });

  test('Integrate over a parameter, with an argument that names the parameter', () => {
    // The argument `f + x` mentions a symbol with the name of the parameter.
    // The evaluation must end (it read the value again without bound if the
    // substituted integrand were substituted a second time).
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\int \\operatorname{Evaluate}(f)\\,dx').evaluate();
    expect(() => ce.parse('g(f + x)').evaluate().toString()).not.toThrow();
  });

  test('a function literal applied on the box route', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Apply', ['Function', ['D', ['Evaluate', 'f'], 'x'], 'f'], ['Power', 'x', 2]])
        .evaluate()
        .toString()
    ).toBe('2x');
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Integrate', ['Evaluate', 'f'], 'x'], 'f'],
          ['Power', 'x', 2],
        ])
        .evaluate()
        .toString()
    ).toBe('1/3 * x^3');
  });

  test('a parameter that does not depend on the variable stays constant', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\frac{d}{dx} (\\operatorname{Evaluate}(f) x)').evaluate();
    expect(ce.parse('g(3)').evaluate().toString()).toBe('3');
    ce.parse('h(f) := \\frac{d}{dx} \\operatorname{Evaluate}(f)').evaluate();
    expect(ce.parse('h(5)').evaluate().toString()).toBe('0');
  });
});

// A call must not change the result of a later call on the same engine. The
// operand `f` of the body reaches `Integrate` and `D` with no binding of its
// own. Once a global `f` existed (any parse of the name `f` creates one, the
// argument `f + x` of the first call included), the lookup of the parameter
// skipped the call frame's `f` and returned the global one, so no later call
// substituted its argument: `g(x^2)` gave `x·x^2`. In an argument, a symbol
// named like the parameter is the caller's global symbol, not the parameter.
describe('a parameter and a global symbol with the same name', () => {
  test('integration: the self-named call comes first', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\int \\operatorname{Evaluate}(f)\\,dx').evaluate();
    // d/dx (x^2/2 + f x) = x + f
    expect(ce.parse('g(f+x)').evaluate().toString()).toBe('1/2 * x^2 + f * x');
    expect(ce.parse('g(a+x)').evaluate().toString()).toBe('1/2 * x^2 + a * x');
    expect(ce.parse('g(x^2)').evaluate().toString()).toBe('1/3 * x^3');
    expect(ce.parse('g(f)').evaluate().toString()).toBe('f * x');
    expect(ce.parse('g(f+x)').evaluate().toString()).toBe('1/2 * x^2 + f * x');
  });

  test('integration: a global f created before the first call', () => {
    const ce = new ComputeEngine();
    ce.parse('g(f) := \\int \\operatorname{Evaluate}(f)\\,dx').evaluate();
    ce.parse('f');
    expect(ce.parse('g(x^2)').evaluate().toString()).toBe('1/3 * x^3');
  });

  test('differentiation: the self-named call comes first', () => {
    const ce = new ComputeEngine();
    ce.parse('h(f) := \\frac{d}{dx} \\operatorname{Evaluate}(f)').evaluate();
    expect(ce.parse('h(f+x^2)').evaluate().toString()).toBe('2x');
    expect(ce.parse('h(x^2)').evaluate().toString()).toBe('2x');
    expect(ce.parse('h(a+x^3)').evaluate().toString()).toBe('3x^2');
    expect(ce.parse('h(f)').evaluate().toString()).toBe('0');
  });

  test('differentiation: a global f created before the first call', () => {
    const ce = new ComputeEngine();
    ce.parse('h(f) := \\frac{d}{dx} \\operatorname{Evaluate}(f)').evaluate();
    ce.parse('f');
    expect(ce.parse('h(x^2)').evaluate().toString()).toBe('2x');
  });
});

// A parameter `k` of the call in progress and a global `k := 2` that a
// called function reads are two variables. The compiled integrand of the
// numeric route is compiled in a scope that reads `k` as the call does: with
// `R := k ↦ ∫₀¹ gk(k)·y dy` and `gk := a ↦ a·k`, `R(3)` is `3·2/2 = 3`, and
// its numeric value was `2` (the parameter read as the global).
describe('the numeric integral in a call whose parameter has the name of a global that a called function reads', () => {
  function engine(integrand: unknown) {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'k', 2]).evaluate();
    ce.box([
      'Assign',
      'gk',
      ['Function', ['Multiply', 'a', 'k'], 'a'],
    ]).evaluate();
    ce.box([
      'Assign',
      'R',
      ['Function', ['Integrate', integrand, ['Limits', 'y', 0, 1]], 'k'],
    ] as never).evaluate();
    return ce;
  }

  test.each([
    // 3·2·∫₀¹ y dy = 3
    [['Multiply', ['gk', 'k'], 'y'], '3', 3],
    // 3·∫₀¹ 2y dy = 3
    [['Multiply', 'k', ['gk', 'y']], '3', 3],
    // 3·2·∫₀¹ sin y dy = 6 − 6 cos 1
    [
      ['Multiply', ['gk', 'k'], ['Sin', 'y']],
      '6 - 6cos(1)',
      6 - 6 * Math.cos(1),
    ],
  ])('%j', (integrand, exact, numeric) => {
    const ce = engine(integrand);
    expect(ce.box(['R', 3]).evaluate().toString()).toBe(exact);
    expect(ce.box(['R', 3]).N().re).toBeCloseTo(numeric, 12);
  });
});
