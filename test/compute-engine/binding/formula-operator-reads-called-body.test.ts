import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

// `Solve`, `NSolve`, `Integrate`, `Limit` and `D` evaluate their formula with no
// value for the variable (`docs/SCOPING-MODEL.md`, "Operators that expect a
// function"). A function that the formula calls runs as usual: a name of its body has
// the value that it has where the function was written, and the variable is a name
// that is left in the result.

const ROOTS = [
  'List',
  ['Add', ['Rational', 1, 3], ['Divide', ['Sqrt', 13], 3]],
  ['Add', ['Rational', 1, 3], ['Negate', ['Divide', ['Sqrt', 13], 3]]],
];

/** An engine with `f := x ↦ a·x² + 1` and `g := a ↦ a·x²`. */
function engine() {
  const ce = new ComputeEngine();
  ce.assign('f', ce.parse('x \\mapsto a x^2 + 1'));
  ce.assign('g', ce.parse('a \\mapsto a x^2'));
  return ce;
}

describe('a symbol of the body that has no value and the name of the variable', () => {
  test.each([
    // f(2) = 4a + 1 = 9
    ['Solve(f(2) = 9, a)', ['Solve', ['Equal', ['f', 2], 9], 'a'], ['List', 2]],
    // 4·3 + 1
    ['Limit(f(2), a, 3)', ['Limit', ['f', 2], 'a', 3], 13],
    // ∫ 4a + 1 da = 2a² + a
    [
      'Integrate(f(2), a)',
      ['Integrate', ['f', 2], 'a'],
      ['Add', ['Multiply', 2, ['Power', 'a', 2]], 'a'],
    ],
    // g(2) = 2x² = 8
    [
      'Solve(g(2) = 8, x)',
      ['Solve', ['Equal', ['g', 2], 8], 'x'],
      ['List', 2, -2],
    ],
    [
      'NSolve(g(2) = 8, x)',
      ['NSolve', ['Equal', ['g', 2], 8], 'x'],
      ['List', 2, -2],
    ],
    // ∫ 2x² dx = 2x³/3
    [
      'Integrate(g(2), x)',
      ['Integrate', ['g', 2], 'x'],
      ['Multiply', ['Rational', 2, 3], ['Power', 'x', 3]],
    ],
    [
      'Integrate(g(2), x from 0 to 1)',
      ['Integrate', ['g', 2], ['Limits', 'x', 0, 1]],
      ['Rational', 2, 3],
    ],
    // 2·3²
    ['Limit(g(2), x, 3)', ['Limit', ['g', 2], 'x', 3], 18],
    ['D(g(2), x)', ['D', ['g', 2], 'x'], ['Multiply', 4, 'x']],
  ])('%s', (_, input, expected) => {
    expect(
      engine()
        .box(input as never)
        .evaluate().json
    ).toEqual(expected);
  });

  test('the numeric value of a definite integral', () => {
    const value = engine()
      .box(['Integrate', ['g', 2], ['Limits', 'x', 0, 1]] as never)
      .N();
    expect(value.re).toBeCloseTo(2 / 3, 12);
  });

  // With `h := a ↦ a − k`, `h(k) = 1` is `k − k = 1`.
  test('the argument and the symbol of the body are one unknown', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('a \\mapsto a - k'));
    expect(
      ce.box(['Solve', ['Equal', ['h', 'k'], 1], 'k'] as never).evaluate().json
    ).toEqual(['List']);
  });

  // `g2 := a ↦ a·k·x`: the `k` of the body is 2, and the argument is the variable.
  test('the argument is the variable, and the symbol of the body has a value', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.assign('g2', ce.parse('a \\mapsto a k x'));
    // ∫₀¹ 2kx dk
    const value = ce
      .box(['Integrate', ['g2', 'k'], ['Limits', 'k', 0, 1]] as never)
      .evaluate();
    expect(value.toString()).toBe('x');
    // ∫ 2kx dk = k²x, at k = 2
    const indefinite = ce
      .box(['Integrate', ['g2', 'k'], 'k'] as never)
      .evaluate();
    expect(indefinite.toString()).toBe('4x');
  });
});

describe('a call of a function with no parameter', () => {
  test.each([
    ['Solve', ['Solve', ['f0'], 'x'], ROOTS],
    // 3 − 2 − 4
    ['Limit', ['Limit', ['f0'], 'x', 1], -3],
    [
      'Integrate',
      ['Integrate', ['f0'], 'x'],
      [
        'Add',
        ['Power', 'x', 3],
        ['Negate', ['Power', 'x', 2]],
        ['Multiply', -4, 'x'],
      ],
    ],
    ['D', ['D', ['f0'], 'x'], ['Add', ['Multiply', 6, 'x'], -2]],
  ])('%s', (_, input, expected) => {
    const ce = new ComputeEngine();
    ce.assign(
      'f0',
      ce.box([
        'Function',
        [
          'Subtract',
          [
            'Subtract',
            ['Multiply', 3, ['Power', 'x', 2]],
            ['Multiply', 2, 'x'],
          ],
          4,
        ],
      ])
    );
    expect(ce.box(input as never).evaluate().json).toEqual(expected);
  });

  test.each([
    ['solve(f(), x)', ROOTS],
    ['limit(f(), x, 1)', -3],
    [
      'integrate(f(), x)',
      [
        'Add',
        ['Power', 'x', 3],
        ['Negate', ['Power', 'x', 2]],
        ['Multiply', -4, 'x'],
      ],
    ],
  ])('Epsil: %s', (call, expected) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, `function f() { 3x^2 - 2x - 4 }\n${call}`);
    expect(result.value.json).toEqual(expected);
  });
});

// The body of `h` has two statements, and `h(1)` is `2x − 2`.
describe('a call of a function with several statements', () => {
  const H = 'function h(a) { let b = a + 1; b*x - 2 }\n';
  test.each([
    ['solve(x + h(1), x)', '[2/3]'],
    ['integrate(h(1), x)', 'x^2 - 2x'],
    ['integrate(h(1), x, 0, 1)', '-1'],
    ['limit(h(1), x, 2)', '2'],
  ])('%s is %s', (call, expected) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, H + call).value.toString()).toBe(expected);
  });

  // CE-2758, CE-3600. The polynomial operators read the value of the call. As a
  // constant in `x`, the call would give the degree `1` and the coefficients
  // `[h(1), 0]`. In `y`, the call is a constant.
  test.each([
    ['PolynomialDegree(h(1) * x, x)', '2'],
    ['PolynomialDegree(h(1) * x)', '2'],
    ['CoefficientList(h(1) * x, x)', '[2,-2,0]'],
  ])('%s is %s', (call, expected) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, H + call).value.toString()).toBe(expected);
  });

  // A call with an effect is not evaluated.
  test.each([
    ['PolynomialDegree(r(1) * x, x)', 'PolynomialDegree'],
    ['CoefficientList(r(1) * x, x)', 'CoefficientList'],
  ])('%s with a random value stays unevaluated', (call, operator) => {
    const ce = new ComputeEngine();
    const R = 'function r(a) { let b = random(); b*x - 2 }\n';
    expect(executeEpsil(ce, R + call).value.operator).toBe(operator);
  });

  test('a polynomial operator in another variable', () => {
    const ce = new ComputeEngine();
    expect(
      executeEpsil(ce, H + 'PolynomialDegree(h(1) * y, y)').value.json
    ).toBe(1);
  });

  test('the numeric value of the definite integral', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, H + 'integrate(h(1), x, 0, 1)');
    expect(result.value.N().re).toBeCloseTo(-1, 12);
  });

  // `Simplify` evaluates the call: `2x − 2 = 0`.
  test('a call in the operand of Simplify is read by Simplify', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, H + 'solve(simplify(h(1)), x)').value.json).toEqual(
      ['List', 1]
    );
  });
});

// With `k := 2` and `g := a ↦ a·k·x`, `Σ_{k=1}^{3} g(k)` is
// `Σ_{j=1}^{3} 2·j·x = 12x`: the index of the sum does not read the `k` of the
// body. To inline the calls, the index is renamed first: `Σ_{k_1=1}^{3}
// k_1·k·x`. Inlined under the index `k`, the body would be bound to the index
// (`Σ k²·x = 14x`).
describe('a call under a Sum', () => {
  // `k` is assigned before `g` is defined. In the other order, the derivative
  // is `14` (a separate issue).
  function sumEngine() {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.assign('g', ce.parse('a \\mapsto a k x'));
    return ce;
  }

  test('the sum', () => {
    expect(
      sumEngine().parse('\\sum_{k=1}^{3} g(k)').evaluate().toString()
    ).toBe('12x');
  });

  test('the derivative of the sum', () => {
    expect(
      sumEngine()
        .parse('\\frac{d}{dx} \\sum_{k=1}^{3} g(k)')
        .evaluate()
        .toString()
    ).toBe('12');
  });

  test.each([
    ['\\int_0^1 \\sum_{k=1}^{3} g(k)\\,dx', 6],
    ['\\lim_{x\\to 1} \\sum_{k=1}^{3} g(k)', 12],
  ])('%s', (latex, expected) => {
    expect(sumEngine().parse(latex).evaluate().json).toEqual(expected);
  });

  test('the numeric value of the integral', () => {
    const value = sumEngine().parse('\\int_0^1 \\sum_{k=1}^{3} g(k)\\,dx').N();
    expect(value.re).toBeCloseTo(6, 12);
  });

  test('Expand renames the index', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('a \\mapsto a k x'));
    expect(
      ce.box(['Expand', ['Sum', ['g', 'k'], ['Limits', 'k', 1, 3]]]).evaluate()
        .json
    ).toEqual(['Sum', ['Multiply', 'k', 'k_1', 'x'], ['Limits', 'k_1', 1, 3]]);
  });

  // The sum is not a polynomial in `x` that these operators read: they stay
  // unevaluated, and do not take the sum for a constant.
  test.each([
    ['PolynomialDegree', ['PolynomialDegree', 'S', 'x']],
    ['CoefficientList', ['CoefficientList', 'S', 'x']],
    ['Discriminant', ['Discriminant', ['Add', ['Power', 'x', 2], 'S', 1], 'x']],
  ])('%s stays unevaluated', (operator, input) => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('a \\mapsto a k x'));
    const S = ['Sum', ['g', 'k'], ['Limits', 'k', 1, 3]];
    const expr = JSON.parse(
      JSON.stringify(input).replace('"S"', JSON.stringify(S))
    );
    expect(ce.box(expr).evaluate().operator).toBe(operator);
  });
});

// A body that binds a name of the variable reads no symbol of that name: the
// local `x` of `f` is not the variable `x`.
describe('a body that binds the name of the variable', () => {
  const F = 'function f(t) {\n  let x = t + 1\n  x^2\n}\n';
  test.each([
    ['solve(f(2) + x == 40, x)', ['List', 31]],
    // 9·x²/2
    [
      'integrate(f(2) * x, x)',
      ['Multiply', ['Rational', 9, 2], ['Power', 'x', 2]],
    ],
    ['limit(f(2) * x, x, 2)', 18],
  ])('Epsil: %s', (call, expected) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, F + call).value.json).toEqual(expected);
  });

  // `S := n ↦ Σ_{k=1}^{n} k·x`: `∫₀¹ Σ_{k=1}^{3} k·x dk` is `6x`.
  test('an index of the body with the name of the variable', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'S',
      ce.box([
        'Function',
        ['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 'n']],
        'n',
      ])
    );
    expect(
      ce.box(['Integrate', ['S', 3], ['Limits', 'k', 0, 1]]).evaluate().json
    ).toEqual(['Multiply', 6, 'x']);
  });
});

// A variable that the body binds is renamed when the body is inlined: when
// an argument holds its name, and when it has the name of the variable of the
// operator. With `T := n ↦ Σ_{k=1}^{n} k` and `S := n ↦ Σ_{k=1}^{n} k·x`.
describe('a body that binds a name of an argument or of the variable', () => {
  function tsEngine() {
    const ce = new ComputeEngine();
    ce.assign(
      'T',
      ce.box(['Function', ['Sum', 'k', ['Limits', 'k', 1, 'n']], 'n'])
    );
    ce.assign(
      'S',
      ce.box([
        'Function',
        ['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 'n']],
        'n',
      ])
    );
    return ce;
  }
  test.each([
    // lim k(k + 1)/(2k²)
    [
      'Limit(T(k)/k², k, ∞)',
      [
        'Limit',
        ['Divide', ['T', 'k'], ['Square', 'k']],
        'k',
        'PositiveInfinity',
      ],
      ['Rational', 1, 2],
    ],
    // k + 6 = 10
    [
      'Solve(T(3) + k = 10, k)',
      ['Solve', ['Equal', ['Add', ['T', 3], 'k'], 10], 'k'],
      ['List', 4],
    ],
    // k + 6x = 12
    [
      'Solve(S(3) + k = 12, k)',
      ['Solve', ['Equal', ['Add', ['S', 3], 'k'], 12], 'k'],
      ['List', ['Add', ['Multiply', -6, 'x'], 12]],
    ],
  ])('%s', (_, input, expected) => {
    expect(
      tsEngine()
        .box(input as never)
        .evaluate().json
    ).toEqual(expected);
  });

  test('Expand(T(k)·x) renames the index', () => {
    expect(
      tsEngine()
        .box(['Expand', ['Multiply', ['T', 'k'], 'x']] as never)
        .evaluate().json
    ).toEqual(['Multiply', 'x', ['Sum', 'k_1', ['Limits', 'k_1', 1, 'k']]]);
  });
});

// The index of a binder of the equation is a bound name: the solver renames
// it when it has the name of an unknown, and the name does not change the
// roots. With `T := n ↦ Σ_{k=1}^{n} k`.
describe('a binder of the equation with the name of the unknown', () => {
  function tEngine() {
    const ce = new ComputeEngine();
    ce.assign(
      'T',
      ce.box(['Function', ['Sum', 'k', ['Limits', 'k', 1, 'n']], 'n'])
    );
    return ce;
  }
  test.each([
    // k + 6 = 10
    [
      'Solve(k + Σ_{k=1}^{3} k = 10, k)',
      ['Add', 'k', ['Sum', 'k', ['Limits', 'k', 1, 3]]],
      10,
      ['List', 4],
    ],
    // k + m + 6 = 10
    [
      'Solve(k + m + Σ_{k=1}^{3} k = 10, k)',
      ['Add', 'k', 'm', ['Sum', 'k', ['Limits', 'k', 1, 3]]],
      10,
      ['List', ['Add', ['Negate', 'm'], 4]],
    ],
    // k + (1 + 3 + 6) = 12
    [
      'Solve(Σ_{k=1}^{3} T(k) + k = 12, k)',
      ['Add', ['Sum', ['T', 'k'], ['Limits', 'k', 1, 3]], 'k'],
      12,
      ['List', 2],
    ],
    // k + 2 = 5
    [
      'Solve(k + ∫_0^2 k dk = 5, k)',
      ['Add', 'k', ['Integrate', 'k', ['Limits', 'k', 0, 2]]],
      5,
      ['List', 3],
    ],
  ])('%s', (_, lhs, rhs, expected) => {
    expect(
      tEngine()
        .box(['Solve', ['Equal', lhs, rhs], 'k'] as never)
        .evaluate().json
    ).toEqual(expected);
  });

  test('the solve() method', () => {
    const ce = tEngine();
    const roots = ce
      .box([
        'Equal',
        ['Add', 'k', ['Sum', 'k', ['Limits', 'k', 1, 3]]],
        10,
      ] as never)
      .solve('k') as ReadonlyArray<{ json: unknown }> | null;
    expect(roots?.map((r) => r.json)).toEqual([4]);
  });

  // The value of `S` brings in the binder: it is renamed after the value is
  // read. With `S := Σ_{k=1}^{n} sin(k)`, `k + S = 10`.
  test('a binder in the value of a symbol', () => {
    const ce = new ComputeEngine();
    ce.assign('S', ce.box(['Sum', ['Sin', 'k'], ['Limits', 'k', 1, 'n']]));
    const root = [
      'Add',
      ['Negate', ['Sum', ['Sin', 'k_1'], ['Limits', 'k_1', 1, 'n']]],
      10,
    ];
    const eq = ['Equal', ['Add', 'k', 'S'], 10];
    const supplied = ['Equal', ['Add', 'k', ['Evaluate', 'S']], 10];
    expect(ce.box(['Solve', supplied, 'k'] as never).evaluate().json).toEqual([
      'List',
      root,
    ]);
    const roots = ce.box(eq as never).solve('k') as ReadonlyArray<{
      json: unknown;
    }> | null;
    expect(roots?.map((r) => r.json)).toEqual([root]);
  });
});

// The variable of a nested `D`, `Integrate` or `Limit` reads the body by name
// too: it does not keep the call opaque.
describe('a call under a nested formula operator', () => {
  function xyEngine() {
    const ce = engine();
    ce.assign('gxy', ce.parse('a \\mapsto a x y'));
    return ce;
  }
  test.each([
    // ∫₀¹∫₀¹ 2xy dx dy
    ['\\int_0^1\\int_0^1 \\operatorname{gxy}(2)\\,dx\\,dy', ['Rational', 1, 2]],
    // ∫₀¹ 4x dx
    ['\\int_0^1 \\frac{d}{dx} g(2)\\,dx', 2],
  ])('%s', (latex, expected) => {
    expect(xyEngine().parse(latex).evaluate().json).toEqual(expected);
  });

  // lim_{y→3} ∫₀¹ 2xy dx
  test('a limit of an integral', () => {
    expect(
      xyEngine()
        .box([
          'Limit',
          ['Integrate', ['gxy', 2], ['Limits', 'x', 0, 1]],
          'y',
          3,
        ])
        .evaluate().json
    ).toEqual(3);
  });
});

// With no variable named, a call of a function that names nothing has no parameter,
// and the parameter of a literal is not the `x` that a called function reads.
describe('an operator that names no variable', () => {
  test.each([
    ['integrate(g(2), 0, 1)', ['Integrate', ['g', 2], 0, 1]],
    ['limit(g(2), 1)', ['Limit', ['g', 2], 1]],
  ])('%s is an error', (_, input) => {
    const value = engine()
      .box(input as never)
      .evaluate();
    expect(value.toString()).toContain('"incompatible-type", "function"');
  });

  test.each([
    ['integrate(x => g(2), 0, 1)', '2x^2'],
    ['limit(x => g(2), 3)', '2x^2'],
    ['D(x => g(2))(3)', '0'],
    ['integrate(x => hb(1), 0, 1)', '2(x - 1)'],
    // ∫₀¹ hb(1) + t dt
    ['integrate(t => hb(1) + t, 0, 1)', '2x - 3/2'],
  ])('%s is %s', (call, expected) => {
    const src = `function g(a) { a*x^2 }
function hb(a) { let b = a + 1; b*x - 2 }
${call}`;
    expect(executeEpsil(new ComputeEngine(), src).value.toString()).toBe(
      expected
    );
  });
});

// With `k := 2` and `gk := a ↦ a·k·x`, the integrand with the body inlined
// has two `k` of two bindings: the numeric value is the exact one.
describe('a call under a binder of the name of a free symbol of the body', () => {
  function kEngine() {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.assign('gk', ce.parse('a \\mapsto a k x'));
    return ce;
  }
  const INTEGRAL = [
    'Integrate',
    ['gk', ['Evaluate', 'k']],
    ['Limits', 'x', 0, 1],
  ];
  test.each([
    // ∫₀¹ 3·2·x dx
    ['R(3)', ['R', 3], 3],
    // 1 + 2 + 3
    ['Sum', ['Sum', INTEGRAL, ['Limits', 'k', 1, 3]], 6],
    // 1·2·3
    ['Product', ['Product', INTEGRAL, ['Limits', 'k', 1, 3]], 6],
  ])('%s', (_, input, expected) => {
    const ce = kEngine();
    ce.assign('R', ce.box(['Function', INTEGRAL, 'k'] as never));
    expect(ce.box(input as never).evaluate().json).toEqual(expected);
    expect(ce.box(input as never).N().re).toBeCloseTo(expected, 12);
  });
});

// The transformer reads the value of the call: `2x − 2`, or 8 with `x = 5`. When the
// call has an effect, the transformer keeps it, and the algorithm would take it
// for a constant.
describe('a call in the operand of a transformer', () => {
  const H = 'function h(a) { let b = a + 1; b*x - 2 }\n';
  test.each([
    ['integrate(expand(h(1)), x, 0, 1)', '-1', '8'],
    // With `x = 5`: 4x² at 5
    ['integrate(expand(h(1) * x), x)', '2/3 * x^3 - x^2', '100'],
    ['limit(factor(h(1)), x, 3)', '4', '8'],
  ])('%s is %s, and %s with x = 5', (call, open, at5) => {
    const run = (src: string) =>
      executeEpsil(new ComputeEngine(), src).value.toString();
    expect(run(H + call)).toBe(open);
    expect(run('let x = 5\n' + H + call)).toBe(at5);
  });

  const R = 'function r(a) { let b = random(); b*x - 2 }\n';
  test.each([
    ['integrate(expand(r(1)), x, 0, 1)', 'Integrate'],
    ['limit(factor(r(1)), x, 3)', 'Limit'],
  ])('%s stays unevaluated', (call, operator) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, R + call).value.operator).toBe(operator);
  });
});

describe('the solve() method', () => {
  test('a call that is inlined', () => {
    expect(
      engine()
        .box(['Equal', ['g', 2], 8] as never)
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual([2, -2]);
  });

  test('a call that is not inlined and reads the unknown', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function hb(a) { let b = a + 1; b*x - 2 }');
    expect(
      ce.box(['Equal', ['Add', ['hb', 1], 'x'], 4] as never).solve('x')
    ).toBeNull();
  });
});

// With `gk := a ↦ a·k·x` and `k := 2`, in any order of the definitions: the
// numeric value of `R(1)`, `R := k ↦ ∫₀¹ e^{−gk(k)²} dx`, is the value with
// the global `k` (erf(2)·√π/4), or the integral stays unevaluated. The
// numeric route reads the symbols by name, and read the parameter `k`.
describe('the numeric route and the order of the definitions', () => {
  const ORDERS: [string, (ce: ComputeEngine) => void][] = [
    [
      'gk, then declare and assign k',
      (ce) => {
        ce.assign('gk', ce.parse('a \\mapsto a k x'));
        ce.declare('k', 'real');
        ce.assign('k', 2);
      },
    ],
    [
      'declare and assign k, then gk',
      (ce) => {
        ce.declare('k', 'real');
        ce.assign('k', 2);
        ce.assign('gk', ce.parse('a \\mapsto a k x'));
      },
    ],
    [
      'assign k, then gk',
      (ce) => {
        ce.assign('k', 2);
        ce.assign('gk', ce.parse('a \\mapsto a k x'));
      },
    ],
    [
      'gk, then assign k',
      (ce) => {
        ce.assign('gk', ce.parse('a \\mapsto a k x'));
        ce.assign('k', 2);
      },
    ],
  ];
  const INTEGRAL = [
    'Integrate',
    ['Exp', ['Negate', ['Square', ['gk', 'k']]]],
    ['Limits', 'x', 0, 1],
  ];
  test.each(ORDERS)('%s', (_, define) => {
    const ce = new ComputeEngine();
    define(ce);
    ce.assign('R', ce.box(['Function', INTEGRAL, 'k'] as never));
    for (const input of [
      ['R', 1],
      ['Sum', INTEGRAL, ['Limits', 'k', 1, 2]],
    ]) {
      const value = ce.box(input as never).N();
      const expected = input[0] === 'R' ? 0.441040695 : 0.662597423;
      if (Number.isFinite(value.re)) expect(value.re).toBeCloseTo(expected, 8);
      else expect(value.has('Integrate')).toBe(true);
    }
  });
});

test('the limit of a block of several statements', () => {
  const block = [
    'Block',
    ['Declare', 'c', "'real'"],
    ['Assign', 'c', 5],
    ['Multiply', 'c', ['g', 2]],
  ];
  const valueOf = (input: unknown) =>
    engine()
      .box(input as never)
      .evaluate()
      .toString();
  // 10x² at 1
  expect(valueOf(['Limit', block, 'x', 1])).toBe('10');
  expect(valueOf(['Limit', block, 'x', 1, 1])).toBe('10');
  // The parameter is not the `x` that `g` reads.
  expect(valueOf(['Limit', ['Function', block, 'x'], 1])).toBe('10x^2');
});

// With `dd := a ↦ D(a·x³, x)` and `fp := x ↦ D(x³, x)`.
describe('a body with a derivative', () => {
  function ddEngine() {
    const ce = new ComputeEngine();
    ce.assign('dd', ce.parse('a \\mapsto \\frac{d}{dx} a x^3'));
    ce.assign('fp', ce.box(['Function', ['D', ['Power', 'x', 3], 'x'], 'x']));
    return ce;
  }
  test.each([
    // ∫₀¹ 6x² dx
    ['∫₀¹ dd(2) dx', ['Integrate', ['dd', 2], ['Limits', 'x', 0, 1]], 2],
    // 6·2²
    ['lim_{x→2} dd(2)', ['Limit', ['dd', 2], 'x', 2], 24],
    // 3·2²
    ['lim_{x→2} fp(x)', ['Limit', ['fp', 'x'], 'x', 2], 12],
  ])('%s', (_, input, expected) => {
    expect(
      ddEngine()
        .box(input as never)
        .evaluate().json
    ).toEqual(expected);
  });

  test('a derivative of a call whose body is a derivative', () => {
    const ce = ddEngine();
    const d = (e: unknown, x = 'x') =>
      ce
        .box(['D', e, x] as never)
        .evaluate()
        .toString();
    // dd(x) is D(x·x³, x) = 4x³
    expect(d(['dd', 'x'])).toBe('12x^2');
    expect(d(['dd', 2])).toBe('12x');
    expect(d(['fp', 'x'])).toBe('6x');
    expect(d(['fp', 2])).toBe('0');
    expect(d(['Add', ['fp', 'x'], ['dd', 2]])).toBe('18x');
    expect(d(['fp', 'y'], 'y')).toBe('6y');
  });

  test('an indefinite integral through another call', () => {
    const ce = ddEngine();
    ce.assign(
      'ii',
      ce.box(['Function', ['Integrate', ['Multiply', 'a', 'x'], 'x'], 'a'])
    );
    ce.assign('h', ce.box(['Function', ['ii', 'a'], 'a']));
    for (const name of ['ii', 'h']) {
      // ii(x) is ∫ x·x dx
      expect(
        ce
          .box(['D', [name, 'x'], 'x'])
          .evaluate()
          .toString()
      ).toBe('x^2');
      expect(
        ce
          .box(['D', [name, 2], 'x'])
          .evaluate()
          .toString()
      ).toBe('2x');
    }
  });

  test('an argument with the name of the variable of the derivative', () => {
    // ∫₀¹ 4x³ dx
    expect(
      ddEngine()
        .box(['Integrate', ['dd', 'x'], ['Limits', 'x', 0, 1]] as never)
        .evaluate().json
    ).toBe(1);
  });
});

// A function reached other than by a call of its name.
describe('a function reached by an alias, a value or an argument', () => {
  const G = 'function g(a) { a * x^2 }\nfunction ap(f, t) { f(t) }\n';
  test.each([
    ['let f = g\nintegrate(f(2), x, 0, 1)', ['Rational', 2, 3]],
    ['let f = g\nlimit(f(2), x, 3)', 18],
    ['integrate(apply(g, 2), x, 0, 1)', ['Rational', 2, 3]],
    ['integrate(2 |> g, x, 0, 1)', ['Rational', 2, 3]],
    ['integrate(ap(g, 2), x, 0, 1)', ['Rational', 2, 3]],
    ['limit(do { let f = g; f(2) }, x, 3)', 18],
  ])('Epsil: %s', (call, expected) => {
    expect(executeEpsil(new ComputeEngine(), G + call).value.json).toEqual(
      expected
    );
  });

  test('a symbol whose value calls the function', () => {
    const ce = engine();
    ce.assign('G', ce.parse('\\operatorname{g}(2)'));
    expect(
      ce.box(['Integrate', ['Evaluate', 'G'], ['Limits', 'x', 0, 1]]).evaluate()
        .json
    ).toEqual(['Rational', 2, 3]);
    expect(
      ce.box(['Limit', ['Evaluate', 'G'], 'x', 3] as never).evaluate().json
    ).toEqual(18);
  });

  // The value of `G` is the call `g(2)`, not its value `2x²`. Taken for a
  // constant, `G` gave `Solve(G + x = 3, x)` = `[3 − 2x²]`.
  test.each([
    [
      ['Solve', ['Equal', ['Evaluate', 'G'], 8], 'x'],
      ['List', 2, -2],
    ],
    [
      ['Solve', ['Equal', ['Add', ['Evaluate', 'G'], 'x'], 3], 'x'],
      ['List', 1, ['Rational', -3, 2]],
    ],
    [
      ['NSolve', ['Equal', ['Add', ['Evaluate', 'G'], 'x'], 3], 'x'],
      ['List', 1, -1.5],
    ],
    // `K := G + 1`
    [
      ['Solve', ['Equal', ['Evaluate', 'K'], 9], 'x'],
      ['List', 2, -2],
    ],
    [
      [
        'Solve',
        ['Equal', ['Evaluate', 'G'], 8],
        ['Element', 'x', ['Range', -3, 3]],
      ],
      ['List', 2, -2],
    ],
  ])('a symbol whose value calls the function: %j', (input, expected) => {
    const ce = engine();
    ce.assign('G', ce.parse('\\operatorname{g}(2)'));
    ce.assign('K', ce.box(['Add', 'G', 1]));
    expect(ce.box(input as never).evaluate().json).toEqual(expected);
  });

  test('the solve() method with a symbol whose value calls the function', () => {
    const ce = engine();
    ce.assign('G', ce.parse('\\operatorname{g}(2)'));
    expect(
      ce
        .box(['Equal', ['Add', 'G', 'x'], 3] as never)
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual([1, ['Rational', -3, 2]]);
    expect(
      ce
        .box(['Equal', 'G', 8] as never)
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual([2, -2]);
  });

  // The inlined body reads `P`, whose value reads `x`: `G + x = 3` is
  // `x² + 3x = 3`. Taken for a constant, `P` gave `[1 − x²/3]`.
  test('a symbol whose value calls a function whose body reads a value', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.parse('x^2'));
    ce.assign('g', ce.parse('a \\mapsto a x + P'));
    ce.assign('G', ce.parse('\\operatorname{g}(2)'));
    const roots = [
      ['Add', ['Rational', -3, 2], ['Divide', ['Sqrt', 21], 2]],
      ['Add', ['Rational', -3, 2], ['Negate', ['Divide', ['Sqrt', 21], 2]]],
    ];
    const equation = ['Equal', ['Add', ['Evaluate', 'G'], 'x'], 3];
    expect(ce.box(['Solve', equation, 'x'] as never).evaluate().json).toEqual([
      'List',
      ...roots,
    ]);
    expect(
      ce
        .box(['Equal', ['Add', 'G', 'x'], 3])
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual(roots);
  });

  // The body of `g` reads `x` only through the value of `P`: `G + x = 3` is
  // `2x² + x = 3`.
  test('a symbol whose value calls a function that reads x through a value', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.parse('x^2'));
    ce.assign('g', ce.parse('a \\mapsto a P'));
    ce.assign('G', ce.parse('\\operatorname{g}(2)'));
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Add', ['Evaluate', 'G'], 'x'], 3],
          'x',
        ] as never)
        .evaluate().json
    ).toEqual(['List', 1, ['Rational', -3, 2]]);
  });

  // The formula calls `g`, which runs with `x = 5`: 50 + x = 3.
  test('a quotation that calls the function, with a value for x', () => {
    const ce = engine();
    ce.assign('G', ce.box(['Hold', ['g', 2]]));
    ce.assign('x', 5);
    expect(
      ce
        .box([
          'Solve',
          ['Equal', ['Add', ['ReleaseHold', 'G'], 'x'], 3],
          'x',
        ] as never)
        .evaluate().json
    ).toEqual(['List', -47]);
  });

  // `hb(1) + x = 4` is `3x − 2 = 4`.
  test('a quotation that calls a function of several statements', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function hb(a) { let b = a + 1; b*x - 2 }');
    for (const operator of ['Solve', 'NSolve'])
      expect(
        ce
          .box([
            operator,
            ['Equal', ['Add', ['ReleaseHold', ['Hold', ['hb', 1]]], 'x'], 4],
            'x',
          ] as never)
          .evaluate().json
      ).toEqual(['List', 2]);
  });

  // A symbol whose value holds the unknown is read by the solve() method as
  // by the operator. Taken for a constant, `P` gave the root `4 − x²`.
  test('the solve() method with a symbol whose value holds the unknown', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.parse('x^2 - 4'));
    ce.assign('c', 3);
    expect(
      ce
        .box(['Equal', 'P', 0] as never)
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual([2, -2]);
    expect(
      ce
        .box(['Equal', ['Multiply', 'c', 'x'], 6] as never)
        .solve('x')
        ?.map((root: any) => root.json)
    ).toEqual([2]);
  });

  // The body of `g` does not read `y`: the integrand is a constant in `y`.
  test('a function argument whose body does not read the variable', () => {
    const ce = engine();
    const value = ce
      .box([
        'Integrate',
        ['Sum', ['Map', 'g', ['List', 1, 2]]],
        ['Limits', 'y', 0, 1],
      ] as never)
      .evaluate();
    // g(1) + g(2) = 3x²
    expect(value.json).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
  });
});

describe('protocol members', () => {
  const P = `protocol Area { function area(self: Self) -> number
  function cost(self: Self) -> number }
type Circle = tuple<radius: number> is Area {
  function area(self: Circle) -> number { k * self.radius^2 }
  function cost(self: Circle) -> number { 2 * area(self) }
}
let c = Circle(2)
`;
  test.each([
    // area(c) is 4k, and cost(c) is 8k
    ['solve(area(c) + k == 10, k)', ['List', 2]],
    ['integrate(area(c), k, 0, 1)', 2],
    ['limit(area(c), k, 3)', 12],
    ['D(area(c), k)', 4],
    ['solve(cost(c) + k == 18, k)', ['List', 2]],
    ['D(cost(c), k)', 8],
    ['D(area(Circle(2)), k)', 4],
  ])('%s', (call, expected) => {
    expect(executeEpsil(new ComputeEngine(), P + call).value.json).toEqual(
      expected
    );
  });
});

// The fresh name of a renamed index avoids the names that the bodies read:
// with `k_1 := 7`, `k := 2` and `gq := a ↦ a·k·k_1·x`.
test('a fresh index name avoids the names of the bodies', () => {
  const ce = new ComputeEngine();
  ce.assign('k_1', 7);
  ce.assign('k', 2);
  ce.assign('gq', ce.parse('a \\mapsto a k k_1 x'));
  const sum = ['Sum', ['gq', 'k'], ['Limits', 'k', 1, 3]];
  expect(
    ce.box(['Integrate', sum, ['Limits', 'x', 0, 1]] as never).evaluate().json
  ).toEqual(42);
  expect(ce.box(['Limit', sum, 'x', 1] as never).evaluate().json).toEqual(84);
});

// A symbol operand is read as a function through its own binding: an index,
// a parameter or a local named like a user function that reads the variable
// is not that function.
describe('a binder named like a user function', () => {
  const I = (body: unknown) => ['Integrate', body, ['Limits', 'x', 0, 1]];
  const gx = ['Multiply', 'g', 'x'];
  test.each([
    // ∫₀¹ 6x dx
    ['Σ_g g·x', I(['Sum', gx, ['Limits', 'g', 1, 3]]), 3],
    // ∫₀¹ 2x² dx
    ['Π_g g·x', I(['Product', gx, ['Limits', 'g', 1, 2]]), ['Rational', 2, 3]],
    // ∫₀¹ 3x dx
    [
      'Σ Map(g ↦ g·x)',
      I(['Sum', ['Map', ['Function', gx, 'g'], ['List', 1, 2]]]),
      ['Rational', 3, 2],
    ],
    [
      'lim Σ Map(g ↦ g·x)',
      [
        'Limit',
        ['Sum', ['Map', ['Function', gx, 'g'], ['List', 1, 2]]],
        'x',
        2,
      ],
      6,
    ],
    [
      'lim Apply(g ↦ g·x, 3)',
      ['Limit', ['Apply', ['Function', gx, 'g'], 3], 'x', 2],
      6,
    ],
  ])('%s', (_, input, expected) => {
    expect(
      engine()
        .box(input as never)
        .evaluate().json
    ).toEqual(expected);
  });

  test('a local of a block, on the numeric route', () => {
    const value = engine()
      .box(
        I([
          'Block',
          ['Declare', 'g', "'integer'"],
          ['Assign', 'g', 3],
          gx,
        ]) as never
      )
      .N();
    expect(value.re).toBeCloseTo(1.5, 10);
  });

  test('LaTeX: the index of a sum', () => {
    const ce = new ComputeEngine();
    ce.parse('k(a) := a x^2').evaluate();
    expect(
      ce.parse('\\lim_{x \\to 2} \\sum_{k=1}^{3} k x').evaluate().json
    ).toEqual(12);
  });

  test('Epsil: the index of a sum', () => {
    const src =
      'function n(a) { a * x^2 }\nintegrate(sum(n * x, n, 1, 3), x, 0, 1)';
    expect(executeEpsil(new ComputeEngine(), src).value.json).toEqual(3);
  });
});

// An alias is followed through the binding of its value: the `g` of
// `f := g` is the global `g`, also where a parameter or a local is named `g`.
describe('an alias whose target name is bound where the operator runs', () => {
  function aliasEngine() {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('a \\mapsto a x^2'));
    ce.assign('h3', ce.parse('a \\mapsto a x'));
    ce.assign('sq', ce.parse('a \\mapsto a^2 + 1'));
    ce.assign('f', ce.symbol('g'));
    return ce;
  }
  const I = (body: unknown) => ['Integrate', body, ['Limits', 'x', 0, 1]];
  const W = (body: unknown) => (ce: ComputeEngine) => {
    ce.assign('W', ce.box(['Function', body, 'g'] as never));
    return ce.box(['W', 'h3']);
  };
  test.each([
    // ∫₀¹ 2x² dx
    ['W(h3): ∫₀¹ f(2) dx', W(I(['f', 2])), ['Rational', 2, 3]],
    ['W(h3): lim f(2)', W(['Limit', ['f', 2], 'x', 3]), 18],
    [
      'W(h3): Expand(f(2)·(x + 1))',
      W(['Expand', ['Multiply', ['f', 2], ['Add', 'x', 1]]]),
      [
        'Add',
        ['Multiply', 2, ['Power', 'x', 3]],
        ['Multiply', 2, ['Power', 'x', 2]],
      ],
    ],
    [
      'W(h3): Solve(f(2) = 8, x)',
      W(['Solve', ['Equal', ['f', 2], 8], 'x']),
      ['List', 2, -2],
    ],
    // Σ_{g=1}^{2} 2g/3
    [
      'Σ_g ∫₀¹ f(2)·g dx',
      (ce: ComputeEngine) =>
        ce.box([
          'Sum',
          I(['Multiply', ['f', 2], 'g']),
          ['Limits', 'g', 1, 2],
        ] as never),
      2,
    ],
    [
      'Block(g := h3; ∫₀¹ f(2) dx)',
      (ce: ComputeEngine) =>
        ce.box([
          'Block',
          ['Declare', 'g', "'function'"],
          ['Assign', 'g', 'h3'],
          I(['f', 2]),
        ] as never),
      ['Rational', 2, 3],
    ],
    [
      'Block(g := 7; ∫₀¹ f(2) dx)',
      (ce: ComputeEngine) =>
        ce.box([
          'Block',
          ['Declare', 'g', "'integer'"],
          ['Assign', 'g', 7],
          I(['f', 2]),
        ] as never),
      ['Rational', 2, 3],
    ],
  ])('%s', (_, make, expected) => {
    expect(make(aliasEngine()).evaluate().json).toEqual(expected);
  });

  test('Epsil: a parameter with the name of the target', () => {
    const src =
      'function g(a) { a * x^2 }\nfunction h3(a) { a * x }\nlet f = g\n' +
      'function w(g) { integrate(f(2), x, 0, 1) }\nw(h3)';
    expect(executeEpsil(new ComputeEngine(), src).value.json).toEqual([
      'Rational',
      2,
      3,
    ]);
  });

  // `D` follows the alias too.
  test.each([
    ['D(f(2), x)', ['D', ['f', 2], 'x'], ['Multiply', 4, 'x']],
    ['D(f2(x), x), f2 := sq', ['D', ['f2', 'x'], 'x'], ['Multiply', 2, 'x']],
  ])('%s', (_, input, expected) => {
    const ce = aliasEngine();
    ce.assign('f2', ce.symbol('sq'));
    expect(ce.box(input as never).evaluate().json).toEqual(expected);
  });

  test('a function that is only stored does not run', () => {
    const ce = aliasEngine();
    const lengthOf = (list: unknown) =>
      ce.box(I(['Multiply', 'x', ['Length', list]]) as never).evaluate();
    // ∫₀¹ 2x dx
    expect(lengthOf(['List', 'g', 'sq']).json).toEqual(1);
    expect(lengthOf(['List', 1, 2]).json).toEqual(1);
  });
});

// A function literal of the formula that reads the variable both by its name and
// through a call. No result holds a fresh name that the input did not have.
describe('a function literal that reads the variable twice', () => {
  const I = (body: unknown) => ['Integrate', body, ['Limits', 'x', 0, 1]];
  const SM = (body: unknown) => [
    'Sum',
    ['Map', ['Function', body, 'q'], ['List', 1, 2]],
  ];
  const qxg = ['Multiply', 'q', 'x', ['g', 1]];
  const xgq = ['Add', 'x', ['g', 'q']];
  test.each([
    // 3x³ = 24
    [
      'Solve(Σ Map(q ↦ q·x·g(1)) = 24, x)',
      ['Solve', ['Equal', SM(qxg), 24], 'x'],
      2,
    ],
    // ∫₀¹ 3x³ dx
    [
      '∫₀¹ Apply(q ↦ q·x·g(1), 3)',
      I(['Apply', ['Function', qxg, 'q'], 3]),
      ['Rational', 3, 4],
    ],
    // ∫₀¹ 3x³ dx
    ['∫₀¹ Σ Map(q ↦ q·x·g(1))', I(SM(qxg)), ['Rational', 3, 4]],
    // 3x³ at 2
    ['lim Σ Map(q ↦ q·x·g(1))', ['Limit', SM(qxg), 'x', 2], 24],
    // 2x + 3x² at 2
    ['lim Σ Map(q ↦ x + g(q))', ['Limit', SM(xgq), 'x', 2], 16],
    // ∫₀¹ 2x + 3x² dx
    ['∫₀¹ Σ Map(q ↦ x + g(q))', I(SM(xgq)), 2],
    ['∫₀¹ Σ_q (x + g(q))', I(['Sum', xgq, ['Limits', 'q', 1, 2]]), 2],
    // ∫₀¹ 3x² dx
    ['∫₀¹ Σ Map(q ↦ g(q))', I(SM(['g', 'q'])), 1],
    // No reading call: ∫₀¹ 3x dx
    ['∫₀¹ Σ Map(q ↦ q·x)', I(SM(['Multiply', 'q', 'x'])), ['Rational', 3, 2]],
  ])('%s', (_, input, expected) => {
    const value = engine()
      .box(input as never)
      .evaluate();
    if (value.operator === 'List') expect(value.ops![0].json).toEqual(expected);
    else expect(value.json).toEqual(expected);
  });

  test.each([
    [
      'integrate(sum([q * x * g(1) for q in 1..2]), x, 0, 1)',
      ['Rational', 3, 4],
    ],
    ['integrate(sum(1..2 |> map((q) => x + g(q))), x, 0, 1)', 2],
  ])('Epsil: %s', (call, expected) => {
    const src = 'function g(a) { a * x^2 }\n' + call;
    expect(executeEpsil(new ComputeEngine(), src).value.json).toEqual(expected);
  });

  test('no result holds a fresh name', () => {
    const inputs = [
      ['Integrate', SM(qxg), 'x'],
      I(SM(xgq)),
      ['Limit', SM(qxg), 'x', 2],
      ['Solve', ['Equal', SM(xgq), 24], 'x'],
      I([
        'Sum',
        ['Map', ['Function', ['Multiply', 'g', 'x'], 'g'], ['List', 1, 2]],
      ]),
      [
        'Limit',
        [
          'Sum',
          ['Map', ['Function', ['Multiply', 'g', 'x'], 'g'], ['List', 1, 2]],
        ],
        'x',
        2,
      ],
    ];
    for (const input of inputs) {
      const value = engine()
        .box(input as never)
        .evaluate();
      expect(value.symbols.filter((s) => /_\d+$/.test(s))).toEqual([]);
    }
  });
});

describe('CE-2794: a called function reads the variable through a formula', () => {
  const ce = new ComputeEngine();
  ce.assign('P', ce.parse('x^2'));
  ce.assign('g', ce.parse('a \\mapsto a P'));
  ce.assign('G', ce.parse('g(2)'));

  test.each(['g(2)', 'G'])('%s', (call) => {
    expect(
      ce
        .box(['D', call === 'G' ? ['Evaluate', 'G'] : ce.parse(call), 'x'])
        .evaluate().json
    ).toEqual(['Multiply', 4, 'x']);
    const operand = call === 'G' ? '\\operatorname{Evaluate}(G)' : call;
    expect(ce.parse(`\\int_0^1 ${operand}\\,dx`).evaluate().json).toEqual([
      'Rational',
      2,
      3,
    ]);
    const formula = call === 'G' ? '\\operatorname{Evaluate}(G)' : call;
    expect(ce.parse(`\\lim_{x\\to 3} ${formula}`).evaluate().json).toBe(18);
    const roots = ce.parse(`${call} + x = 3`).solve('x');
    expect(Array.isArray(roots) && roots.map((root) => root.json)).toEqual([
      1,
      ['Rational', -3, 2],
    ]);
  });

  test('a stored formula calls a second function, with x assigned', () => {
    const engine = new ComputeEngine();
    engine.assign('x', 5);
    engine.assign('P', engine.parse('x^2'));
    engine.assign('h', engine.parse('t \\mapsto t P'));
    engine.assign('Q', engine.parse('h(2)'));
    engine.assign('g', engine.parse('a \\mapsto a Q'));
    // g(2) is 2·(2·25)
    expect(engine.parse('\\lim_{x\\to 3} g(2)').evaluate().json).toBe(100);
    expect(engine.box(['D', ['g', 2], 'x']).evaluate().json).toBe(0);
  });

  test('a local P at the call site does not replace the P of the body', () => {
    ce.pushScope();
    try {
      ce.declare('P', 'real');
      ce.assign('P', 3);
      expect(ce.parse('\\lim_{x\\to 3} g(2)').evaluate().json).toBe(18);
    } finally {
      ce.popScope();
    }
  });

  test('a parameter P hides the stored formula', () => {
    const engine = new ComputeEngine();
    engine.assign('P', engine.parse('x^2'));
    engine.assign('g', engine.parse('P \\mapsto P^2'));
    expect(engine.box(['D', ['g', 2], 'x']).evaluate().json).toBe(0);
    expect(engine.parse('\\int_0^1 g(2)\\,dx').evaluate().json).toBe(4);
  });

  test('a cycle through a call supplies the stored formula once', () => {
    const engine = new ComputeEngine();
    engine.declare('P', 'real');
    engine.assign('g', engine.parse('a \\mapsto a P'));
    engine.assign('P', engine.parse('g(2)+x'));
    expect(engine.box(['D', ['g', 2], 'x']).evaluate().json).toBe(2);
  });
});

// A function keeps the activation of the function that made it, so it runs with the
// value of the local, also when the local has the name of the variable.
describe('CE-4559: a called function reads a local of the function that made it', () => {
  const run = (src: string, after?: (ce: ComputeEngine) => void): string => {
    const ce = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(ce, src);
    expect(diagnostics ?? []).toEqual([]);
    if (after === undefined) return value!.toString();
    after(ce);
    return value!.evaluate().toString();
  };

  test('the derivative and the expansion read the value of the local', () => {
    expect(
      run(`function mk(a) { let v = a; z => z * v + 5 }
let f = mk(2)
(D(f(x), x), expand(f(x)), f(x))`)
    ).toBe('(2, 2x + 5, 2x + 5)');
  });

  test('a local is not the variable of the operator with its name', () => {
    expect(
      run(`function mk(a) { let x = a; z => z * x }
let f = mk(2)
(solve(f(x) == 8, x), integrate(f(x), (x, 0, 1)), expand(f(x)), f(x))`)
    ).toBe('([4], 1, 2x, 2x)');
  });

  test.each([
    ['solve(f(x) == 9, x)', '[2]'],
    ['nSolve(f(x) == 9, x)', '[2]'],
    ['integrate(f(x), (x, 0, 1))', '6'],
    ['limit(f(x), x, 3)', '11'],
    ['factor(f(x))', '2x + 5'],
    ['together(f(x))', '2x + 5'],
    ['coefficientList(f(x), x)', '[2,5]'],
    ['polynomialDegree(f(x), x)', '1'],
    ['D(f, x)', '2'],
    ['D(f(f(x)), x)', '4'],
    ['D(f(y), x)', '0'],
    ['D(f(x * y), x, y)', '2'],
  ])('%s, with a local of another name and of the same name', (expr, value) => {
    for (const local of ['v', 'x', 'y'])
      expect(
        run(`function mk(a) { let ${local} = a; z => z * ${local} + 5 }
let f = mk(2)
${expr}`)
      ).toBe(value);
  });

  test('a local that another function writes has its current value', () => {
    expect(
      run(`function mk() { let c = 1; (() => { c = c + 1; c }, z => z * c) }
let (inc, f) = mk()
let before = D(f(x), x)
inc()
(before, D(f(x), x), expand(f(x)), integrate(f(x), (x, 0, 2)))`)
    ).toBe('(1, 2, 2x, 4)');
  });

  test('a local that holds a formula in the variable is differentiated', () => {
    expect(
      run(`function mk(a) { let v = a; z => z * v }
let f = mk(x)
(D(f(3), x), integrate(f(1), (x, 0, 1)), solve(f(x) == 4, x))`)
    ).toBe('(3, 1/2, [2,-2])');
  });

  test('a local function is read with the locals that it reads', () => {
    expect(
      run(`function mk(a) { let x = a; let h = t => t * x; z => h(z) + x }
let f = mk(3)
(D(f(x), x), expand(f(x)), solve(f(x) == 9, x), integrate(f(x), (x, 0, 1)))`)
    ).toBe('(3, 3x + 3, [2], 9/2)');
  });

  test('a local function that calls itself is evaluated', () => {
    expect(
      run(`function mk(a) { let v = a; let r = n => if n <= 0 { v } else { n * r(n - 1) }; r }
let f = mk(2)
(D(f(3) * x, x), expand(f(3) * x), solve(f(3) * x == 24, x))`)
    ).toBe('(12, 12x, [2])');
  });

  test('the variable of a loop that has ended has its value', () => {
    expect(
      run(`let f = z => z
for d in [3, 6] { if d == 3 { f = (z => z * d) } }
(D(f(x), x), expand(f(x)), solve(f(x) == 9, x))`)
    ).toBe('(3, 3x, [3])');
  });

  // The function that made the argument is running, but its variables are not
  // in the scope of `use`.
  test.each([
    ['a local', 'function mk(a) { let x = a; use(z => z * x) }'],
    ['a parameter', 'function mk(x) { use(z => z * x) }'],
  ])('a function given as an argument reads %s of the caller', (_, mk) => {
    expect(
      run(`function use(h) { (D(h(x), x), solve(h(x) == 8, x), limit(h(x), x, 3), expand(h(x))) }
${mk}
mk(2)`)
    ).toBe('(2, [4], 6, 2x)');
  });

  test('a function reads the local of its own call, not of a later one', () => {
    expect(
      run(`function mk(a, h) { let v = a; if a == 0 { (D(h(x), x), expand(h(x)), h(x)) } else { mk(0, z => z * v) } }
mk(3, z => z)`)
    ).toBe('(3, 3x, 3x)');
  });

  // Each call of `f` in its own body reads the local again.
  test('a function that calls itself by a global name', () => {
    const f = `let f = z => z
function mk(a) { let v = a; n => if n <= 0 { v } else { n * f(n - 1) } }
f = mk(2)
`;
    expect(run(`${f}D(f(3) * x, x)`)).toBe('12');
    expect(run(`${f}D(f(3), x)`)).toBe('0');
    expect(run(`${f}solve(f(3) * x == 24, x)`)).toBe('[2]');
    expect(
      run(`let od = z => z
function mkE(a) { let v = a; n => if n <= 0 { v } else { od(n - 1) } }
function mkO(a) { let v = a; n => if n <= 0 { v } else { ev(n - 1) } }
let ev = mkE(1)
od = mkO(0)
(ev(4), D(ev(4) * x, x))`)
    ).toBe('(1, 1)');
  });

  test('the operator Derivative reads the current value of a local', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `function mk() { let x = 1; (() => { x = x + 1; x }, z => z^2 * x + 5) }
let (inc, f) = mk()
function mk2(a) { let v = a; (z, w) => z * w * v }
let h = mk2(3)
function mk3(a) { let x = a; z => z^2 * x }
let k = mk3(x^2)`
    );
    const value = (fn: string, orders: number[], ...args: string[]) =>
      ce
        .box(['Apply', ['Derivative', fn, ...orders], ...args])
        .evaluate()
        .toString();
    expect(value('f', [1], 'x')).toBe('2x');
    executeEpsil(ce, 'inc()');
    expect(value('f', [1], 'x')).toBe('4x');
    expect(value('f', [2], 'x')).toBe('4');
    expect(value('h', [1, 0], 'x', 'y')).toBe('3y');
    // The `x` in the value of the local is the one of the caller.
    expect(value('k', [1], 'y')).toBe('2y * x^2');
  });
});

// The value of a branch does not depend on when the condition is decided
// (`docs/SCOPING-MODEL.md`, "The arguments of a call").
describe('an operator in an if that is decided after the call', () => {
  // `q` gets its value before or after the call.
  const values = (source: string): string[] => {
    const before = executeEpsil(new ComputeEngine(), `let q = 1\n${source}`);
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, source);
    expect(after.value!.operator).toBe('If');
    ce.assign('q', 1);
    return [before.value!.toString(), after.value!.evaluate().toString()];
  };
  const both = (value: string) => [value, value];

  // `f` reads the parameter `x`, which is 7: `f(z)` is `z + 7`.
  test.each([
    ['integrate(f(x), (x, 0, 1))', '15/2'],
    ['integrate(f(1), (x, 0, 1))', '8'],
    ['integrate(x => f(1), 0, 1)', '8'],
    // 8x at the value of x
    ['integrate(f(1), x)', '56'],
    ['integrate(f(1), (x, 0, f(1)))', '64'],
    ['integrate(f(1), (y, 0, 1))', '8'],
    ['integrate(sum(f(k), (k, 1, 3)), (x, 0, 1))', '27'],
    ['nIntegrate(f(1), (x, 0, 1))', '8'],
    ['D(f(1), x)', '0'],
    ['D(f(1) * x, x)', '8'],
    ['D(D(f(1) * x^2, x), x)', '16'],
    ['D(expand(f(1) * x), x)', '8'],
    ['jacobianMatrix([f(1) * x], [x])', '[[8]]'],
    ['limit(f(1), x, 2)', '8'],
    ['solve(f(x) == 3, x)', '[-4]'],
    ['solve(f(1) == 3, x)', '[]'],
  ])('a local function reads the parameter x: %s', (expr, value) => {
    expect(
      values(
        `function g(x) { let f = z => z + x; if q > 0 { ${expr} } else { 0 } }\ng(7)`
      )
    ).toEqual(both(value));
  });

  test.each([
    ['several statements', 'z => { let k = z + x; k * 2 }', 'f(1) * x', '16'],
    [
      'a call of itself',
      '(z, m) => if m <= 0 { z } else { x * f(z, m - 1) }',
      'f(1, 2) * x',
      '49',
    ],
  ])('a local function with %s', (_, literal, formula, value) => {
    expect(
      values(
        `function g(x) { let f = ${literal}; if q > 0 { D(${formula}, x) } else { 0 } }\ng(7)`
      )
    ).toEqual(both(value));
  });

  // The `x` of a function that is an argument is a name of the caller.
  test.each([
    ['integrate(h(1) * x, (x, 0, 1))', '4', '1/2 * y + 1/2'],
    ['integrate(h(x), (x, 0, 1))', '15/2', 'y + 1/2'],
    ['limit(h(1) * x, x, 2)', '16', '2(y + 1)'],
    ['D(h(1) * x^2, x)', '16x', '2x * y + 2x'],
    ['solve(h(x) == 3, x)', '[-4]', '[3 - y]'],
  ])('%s with a function of the caller', (expr, at7, atY) => {
    for (const body of [
      `if q > 0 { ${expr} } else { 0 }`,
      `let r = if q > 0 { ${expr} } else { 0 }; r`,
    ]) {
      const source = `function u(h) { ${body} }
function k(x) { u(z => z + x) }\n`;
      expect(values(source + 'k(7)')).toEqual(both(at7));
      expect(values(source + 'k(y)')).toEqual(both(atY));
    }
  });

  test.each(['h', 'z => h(z)'])(
    'a local function `%s` for a function of the caller',
    (local) => {
      expect(
        values(
          `function u(h) { let f = ${local}; if q > 0 { integrate(f(1) * x, (x, 0, 1)) } else { 0 } }
function k(x) { u(z => z + x) }
k(7)`
        )
      ).toEqual(both('4'));
    }
  );

  test('a function that another call made', () => {
    expect(
      values(`function mk(a) { let x = a; z => z * x }
function g(h) { if q > 0 { solve(h(x) == 8, x) } else { 0 } }
g(mk(2))`)
    ).toEqual(both('[4]'));
  });

  test('a function of the caller in a tuple', () => {
    expect(
      values(`function u(h) { let r = if q > 0 { limit(h[1](1) * x, x, 2) } else { 0 }; r }
function k(x) { u((z => z + x, 3)) }
k(7)`)
    ).toEqual(both('16'));
  });

  // The `x` of the body of `m` is a name with no value: it is the variable.
  test.each([
    ['D(m(1), x)', '8'],
    ['limit(m(1), x, 2)', '16'],
    ['integrate(m(1), (x, 0, 1))', '4'],
    ['D(D(m(1)^2, x), x)', '128'],
    ['integrate(m(1), x)', '4x^2'],
    ['solve(m(x) == 32, x)', '[2,-2]'],
    ['D(sum(m(k), (k, 1, 2)), x)', '24'],
    ['D(limit(m(t)*t, t, 2), x)', '32'],
    ['jacobianMatrix([m(1), x], [x])', '[[8],[1]]'],
    ['D(n(1)^2, x)', '128x'],
    ['D(do { let u = 3; m(1)*u }, x)', '24'],
    // The operator is below a binder of its variable.
    ['map(x => D(m(1), x), [1, 2])', '[8,8]'],
    ['map(x => x + D(m(1), x), [1, 2])', '[9,10]'],
    ['[D(m(1), x) for x in [1, 2]]', '[8,8]'],
    ['sum(limit(m(1), x, x), (x, 1, 2))', '24'],
    // The index is not the variable of a formula.
    ['sum(m(1), (x, 1, 3))', '24x'],
    ['map(x => m(1) + x, [1, 2])', '[8x + 1,8x + 2]'],
  ])('a local function that writes a name: %s', (expr, value) => {
    expect(
      values(
        `function g(y) { let m = z => z*x*y; let n = z => m(z); if q > 0 { ${expr} } else { 0 } }\ng(8)`
      )
    ).toEqual(both(value));
  });

  // The index `t` is not the `t` of the function.
  test.each([
    ['sum(D(m(1), x), (t, 1, 2))', '16t'],
    ['D(sum(m(1), (t, 1, 2)), x)', '16t'],
  ])('a name that an index would capture: %s', (expr, value) => {
    expect(
      values(
        `function g(y) { let m = z => z*x*y*t; if q > 0 { ${expr} } else { 0 } }\ng(8)`
      )
    ).toEqual(both(value));
  });

  test('a derivative that a local variable holds', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'function g(y) { let m = z => z*x*y; let r = if q > 0 { D(m(1), x) } else { 0 }; r + 1 }\ng(8)'
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('9');
  });

  test('a formula of the caller in an ordinary function', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function g(p) { x => p + x }\ng(x^2)(3)'
    );
    expect(value!.toString()).toBe('x^2 + 3');
  });
});

describe('a derivative of a call of a recursive function', () => {
  const p = 'function p(n) { if n <= 0 { 1 } else { x * p(n - 1) } }\n';
  const program = (source: string, x?: number): string => {
    const ce = new ComputeEngine();
    if (x !== undefined) ce.assign('x', x);
    return executeEpsil(ce, source).value!.toString();
  };

  test.each([
    ['(p(3), D(p(3), x))', '(x^3, 3x^2)'],
    ['D(p(3), x, x)', '6x'],
    ['D(D(p(3), x), x)', '6x'],
    ['D([p(1), p(2)], x)', '[1,2x]'],
    ['D(if x > 0 { p(3) } else { 0 }, x)', 'If(0 < x, 3x^2, 0)'],
  ])('%s', (expr, value) => {
    expect(program(p + expr)).toBe(value);
  });

  // The body of `p` reads the `x` of the program.
  test('with a value for x', () => {
    expect(program(`${p}(p(3), D(p(3), x), D(p(3) * x, x))`, 5)).toBe(
      '(125, 0, 125)'
    );
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, `${p}D(p(3), x)`);
    ce.assign('x', 5);
    expect(value!.evaluate().toString()).toBe('75');
  });

  // The value of `p(k)` is an `If` with a call of `p` in a branch.
  test.each(['D(p(k), x)', 'D(p(x), x)'])(
    '%s of a call that is not decided is not an error',
    (expr) => {
      const value = program(p + expr);
      expect(value).not.toContain('Error');
      expect(value).toContain('p(');
    }
  );

  test('a coefficient that is assigned again', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 2);
    executeEpsil(
      ce,
      'function r(n) { if n <= 0 { 1 } else { x * y * r(n - 1) } }'
    );
    const derivative = ce.box(['D', ['r', 3], 'x']);
    expect(derivative.evaluate().toString()).toBe('24x^2');
    ce.assign('y', 3);
    expect(derivative.evaluate().toString()).toBe('81x^2');
  });

  test('a function that does not read the variable', () => {
    // r(x) is If(x <= 0, 1, 2r(x - 1))
    expect(
      program(
        'function r(n) { if n <= 0 { 1 } else { 2 * r(n - 1) } }\n(D(r(3), x), D(r(x), x))'
      )
    ).toBe('(0, Apply(Derivative(r, 1), x))');
  });

  test('a function with no base case is an error, as its call alone', () => {
    const r = 'function r(n) { x * r(n + 1) }\n';
    expect(program(r + 'D(r(1), x)')).toBe(program(r + 'r(1)'));
  });

  test('a function that calls a function of the caller', () => {
    // f(1, 3) is x^3 in the `x` of the caller; 3x^2 at 7
    expect(
      program(
        'function g(a, x) { let f = (z, m) => if m <= 0 { z } else { a(f(z, m - 1)) }; D(f(1, 3), x) }\ng(t => t * x, 7)'
      )
    ).toBe('147');
  });

  // `f(1, 2)` is 49 in g(7).
  test.each([
    ['() => D(f(1, 2) * x, x)', 'g(7)()', '49'],
    ['let r = z => D(f(z, 2) * x, x); r', 'g(7)(2)', '98'],
    [
      '() => D(f(1, 2) * x, x)',
      'let a = g(7); let b = g(8); (a(), b())',
      '(49, 64)',
    ],
  ])('in a function that the call returned: %s', (body, call, value) => {
    expect(
      program(
        `function g(x) { let f = (z, m) => if m <= 0 { z } else { x * f(z, m - 1) }; ${body} }\n${call}`
      )
    ).toBe(value);
  });
});

describe('the name of a function as the formula (CE-5185)', () => {
  const value = (source: string, ce = new ComputeEngine()) =>
    executeEpsil(ce, source).value.toString();

  /** The value of `source` with no value for `q`, evaluated again at `q = 1`. */
  const decidedLater = (source: string) => {
    const ce = new ComputeEngine();
    const stored = executeEpsil(ce, source).value;
    // The call itself is kept when its result cannot be written without it.
    expect(['If', 'g']).toContain(stored.operator);
    ce.assign('q', 1);
    return stored.evaluate().toString();
  };

  test('the derivative is in an undecided if', () => {
    const source =
      'function g(a) { let f = z => a*z; if q > 0 { D(f, x) } else { 0 } }\ng(5)';
    expect(decidedLater(source)).toBe('5');
    expect(value(`let q = 1\n${source}`)).toBe('5');
  });

  // A literal has its own variable: naming another one is an error.
  test.each(['D(z => 5*z, x)', 'integrate(z => 5*z, (x, 0, 1))'])(
    'a function and a variable: %s',
    (source) => {
      expect(value(source)).toBe(
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(x)`, and name `x`")'
      );
    }
  );

  test.each([
    ['D(f, x)', '5'],
    ['integrate(f, (x, 0, 1))', '5/2'],
    ['series(f, x)', '5x'],
  ])('a parameter that holds a function: %s', (body, expected) => {
    expect(value(`function g(f) { ${body} }\ng(z => 5*z)`)).toBe(expected);
  });

  test.each([
    ['D(f(x), x)', 'z => 5*z^2, 0', '10x'],
    ['D(f(v), v)', 'z => 5*z^2, t', '10t'],
    ['D(f(x), [x, v])', 'z => z^3, 2', '6x'],
    ['D(f(x, y), x, y)', '(a, b) => a^2*b, 0', '2x'],
    ['D(D(f(x), x), x)', 'z => z^3, 0', '6x'],
    ['[D(f(k), k) for k in 1..2]', 'z => z^2, 0', '[2,4]'],
    ['D(f(x), x)', 'Sin, 0', 'cos(x)'],
    ['D(f, x)', 'x^2, 0', '2x'],
    // The `x` of the caller has no value: it is the variable.
    ['D(f(x), x)', 'z => x*z, 0', '2x'],
    ['integrate(f(x), (x, 0, 1))', 'z => 5*z, 0', '5/2'],
    ['integrate(f(x), x)', 'z => 5*z, 0', '5/2 * x^2'],
    ['series(f(x), x)', 'z => z^2 + 1, 0', 'x^2 + 1'],
  ])('function g(f, v) { %s } at g(%s)', (body, args, expected) => {
    expect(value(`function g(f, v) { ${body} }\ng(${args})`)).toBe(expected);
    expect(
      value(
        `let q = 1\nfunction g(f, v) { if q > 0 { ${body} } else { 0 } }\ng(${args})`
      )
    ).toBe(expected);
  });

  test.each([
    ['D(f, x)', '10x'],
    ['D(f, v)', '10t'],
    ['D(f, evaluate(v))', '10t'],
    ['D(f, [x, 2])', '10'],
    ['D(f)', '(z) => 10z'],
    ['integrate(f, (x, 0, 1))', '5/3'],
    ['Series(f, x)', '5x^2'],
    ['[D(f, k) for k in 1..2]', '[10,20]'],
  ])('a local function in an undecided if: %s', (body, expected) => {
    expect(
      decidedLater(
        `function g(a, v) { let f = z => a*z^2; if q > 0 { ${body} } else { 0 } }\ng(5, t)`
      )
    ).toBe(expected);
  });

  test.each([
    ['D(f, x)', '10x'],
    ['D(f, [x, 2])', '10'],
    ['integrate(f, (x, 0, 1))', '5/3'],
    ['Series(f, x)', '5x^2'],
  ])('at the top level: %s', (body, expected) => {
    expect(value(`let f = z => 5*z^2\n${body}`)).toBe(expected);
  });

  test('a closure that the function returns', () => {
    expect(
      value(
        'function g(a) { let f = z => a*z; x => integrate(f, (t, 0, x)) }\ng(5)(2)'
      )
    ).toBe('10');
  });
});
