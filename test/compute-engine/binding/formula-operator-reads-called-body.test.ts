import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

// `Solve`, `NSolve`, `Integrate` and `Limit` read the body of a called user
// function by name, as `D` does (`docs/SCOPING-MODEL.md`, "The variable of a
// formula"): a free symbol of the body with the name of the unknown or of
// the variable is the unknown or the variable. They read a body by inlining
// it. A call that is not inlined (a body of several statements, a recursive
// function) is opaque, and when its body can read the unknown or the
// variable, the operator stays unevaluated. A `Sum` keeps the lexical
// reading: its index never reads a symbol of a called body.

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

describe('a symbol of the body with the name of the variable', () => {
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

  // With `k := 2` and `g2 := a ↦ a·k·x`: ∫₀¹ k·k·x dk = x/3.
  test('the argument and the symbol of the body are one variable', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    ce.assign('g2', ce.parse('a \\mapsto a k x'));
    const value = ce
      .box(['Integrate', ['g2', 'k'], ['Limits', 'k', 0, 1]] as never)
      .evaluate();
    expect(value.toString()).toBe('1/3 * x');
    // ∫ k·k·x dk = x·k³/3
    const indefinite = ce
      .box(['Integrate', ['g2', 'k'], 'k'] as never)
      .evaluate();
    expect(indefinite.toString()).toBe('1/3 * x * k^3');
    expect(indefinite.has('k_1')).toBe(false);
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

// The body of `h` has two statements: the call is not inlined. Its body
// reads `x`, so the operators stay unevaluated: as a constant in `x`, the
// call would give `solve(x + h(1), x)` = `[2 − 2x]` and
// `integrate(h(1), x)` = `x·h(1)`.
describe('a call that is not inlined and reads the variable', () => {
  const H = 'function h(a) { let b = a + 1; b*x - 2 }\n';
  test.each([
    ['solve(x + h(1), x)', 'Solve'],
    ['integrate(h(1), x)', 'Integrate'],
    ['integrate(h(1), x, 0, 1)', 'Integrate'],
    ['limit(h(1), x, 2)', 'Limit'],
  ])('%s stays unevaluated', (call, operator) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, H + call).value.operator).toBe(operator);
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
    expect(result.value.N().operator).toBe('Integrate');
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
    const ce = sumEngine();
    const sum = ce.parse('\\sum_{k=1}^{3} g(k)').json;
    expect(ce.box(['D', sum, 'x']).evaluate().toString()).toBe('12');
    // The variable of a LaTeX derivative is the parameter of a function, and
    // the `x` of the body of `g` is the global.
    expect(
      ce.parse('\\frac{d}{dx} \\sum_{k=1}^{3} g(k)').evaluate().toString()
    ).toBe('0');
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

// The variable of a limit that names no variable is a parameter of the
// integrand, and the body is read with it.
describe('a variable that the operator does not name', () => {
  test.each([
    // ∫₀¹ 2x² dx
    [
      'Integrate(x ↦ g(2), 0..1)',
      ['Integrate', ['Function', ['g', 2], 'x'], ['Limits', 'Nothing', 0, 1]],
    ],
    // `Integrate(g(2), 0..1)` with no variable: the canonical form chooses it
    // from the inlined body.
    [
      'Integrate(g(2), 0..1)',
      ['Integrate', ['g', 2], ['Limits', 'Nothing', 0, 1]],
    ],
  ])('%s', (_, input) => {
    const ce = engine();
    expect(ce.box(input as never).evaluate().json).toEqual(['Rational', 2, 3]);
    expect(ce.box(input as never).N().re).toBeCloseTo(2 / 3, 12);
  });

  // 2·1²
  test('Limit(g(2), 1)', () => {
    expect(
      engine()
        .box(['Limit', ['g', 2], 1] as never)
        .evaluate().json
    ).toEqual(2);
  });

  // `hb` has a body of two statements that reads `x`: true value `−1/2`.
  test('a call that is not inlined', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function hb(a) { let b = a + 1; b*x - 2 }');
    for (const input of [
      ['Integrate', ['Add', ['hb', 1], 'x'], ['Limits', 'Nothing', 0, 1]],
      ['Integrate', ['Function', ['hb', 1], 'x'], ['Limits', 'Nothing', 0, 1]],
      ['Limit', ['hb', 1], 1],
    ]) {
      const value = ce.box(input as never).evaluate();
      expect(value.operator).toBe(input[0]);
    }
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

// A call in the held operand of a transformer that reads the variable and is
// not inlined: the transformer reads the value of the call, `2x − 2`. When the
// call has an effect, the transformer keeps it, and the algorithm would take it
// for a constant.
describe('a call in the operand of a transformer', () => {
  const H = 'function h(a) { let b = a + 1; b*x - 2 }\n';
  test.each([
    ['integrate(expand(h(1)), x, 0, 1)', '-1'],
    ['integrate(expand(h(1) * x), x)', '2/3 * x^3 - x^2'],
    ['limit(factor(h(1)), x, 3)', '4'],
  ])('%s is %s', (call, expected) => {
    for (const before of ['', 'let x = 5\n']) {
      const ce = new ComputeEngine();
      expect(executeEpsil(ce, before + H + call).value.toString()).toBe(
        expected
      );
    }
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

// A call of a protocol member can run any implementation of the member, and
// these read `k`: the operators stay unevaluated.
describe('a call of a protocol member', () => {
  const P = `protocol Area { function area(self: Self) -> number }
type Circle = tuple<radius: number> is Area {
  function area(self: Circle) -> number { k * self.radius^2 }
}
let c = Circle(2)
`;
  test.each([
    ['solve(area(c) + k == 10, k)', 'Solve'],
    ['integrate(area(c), k, 0, 1)', 'Integrate'],
    ['limit(area(c), k, 3)', 'Limit'],
    ['D(area(c), k)', 'D'], // CE-2782
  ])('%s stays unevaluated', (call, operator) => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, P + call).value.operator).toBe(operator);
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

// A body of several statements is not inlined: a limit stays unevaluated,
// and does not give a function literal.
test('the limit of a block of several statements', () => {
  const ce = engine();
  const block = [
    'Block',
    ['Declare', 'c', "'real'"],
    ['Assign', 'c', 5],
    ['Multiply', 'c', ['g', 2]],
  ];
  for (const input of [
    ['Limit', block, 'x', 1],
    ['Limit', block, 'x', 1, 1],
    ['Limit', ['Function', block, 'x'], 1],
  ])
    expect(ce.box(input as never).evaluate().operator).toBe('Limit');
});

// The variable of a `D` in the body is the variable of the operator, and is
// not renamed. With `dd := a ↦ D(a·x³, x)`.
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

  // CE-2790: a substitution into dd(x) used to introduce x_1 into
  // the result. With a constant argument the substitution is safe.
  test('a derivative of a call whose body is a derivative', () => {
    const ce = ddEngine();
    expect(ce.box(['D', ['dd', 'x'], 'x']).evaluate().operator).toBe('D');
    expect(ce.box(['D', ['dd', 2], 'x']).evaluate().json).toEqual([
      'Multiply',
      12,
      'x',
    ]);
    expect(ce.box(['D', ['fp', 'x'], 'x']).evaluate().operator).toBe('D');
    expect(ce.box(['D', ['fp', 2], 'x']).evaluate().json).toBe(0);
    expect(
      ce.box(['D', ['Add', ['fp', 'x'], ['dd', 2]], 'x']).evaluate().operator
    ).toBe('D');
    expect(ce.box(['D', ['fp', 'y'], 'y']).evaluate().json).toEqual([
      'Multiply',
      6,
      'y',
    ]);
  });

  test('a point variable in an indefinite integral through another call', () => {
    const ce = ddEngine();
    ce.assign(
      'ii',
      ce.box(['Function', ['Integrate', ['Multiply', 'a', 'x'], 'x'], 'a'])
    );
    ce.assign('h', ce.box(['Function', ['ii', 'a'], 'a']));
    for (const name of ['ii', 'h']) {
      expect(ce.box(['D', [name, 'x'], 'x']).evaluate().operator).toBe('D');
      expect(ce.box(['D', [name, 2], 'x']).evaluate().json).toEqual([
        'Multiply',
        2,
        'x',
      ]);
    }
  });

  // The argument has the name of the variable of the derivative: `dd(x)`
  // written in place is `D(x·x³, x)`, the substitution the derivative at
  // `a = x`. The call is not inlined.
  test('an argument with the name of the variable of the derivative', () => {
    expect(
      ddEngine()
        .box(['Integrate', ['dd', 'x'], ['Limits', 'x', 0, 1]] as never)
        .evaluate().operator
    ).toBe('Integrate');
  });
});

// A function reached other than by a call of its name.
describe('a function reached by an alias, a value or an argument', () => {
  const G = 'function g(a) { a * x^2 }\nfunction ap(f, t) { f(t) }\n';
  test.each([
    ['let f = g\nintegrate(f(2), x, 0, 1)', ['Rational', 2, 3]],
    ['let f = g\nlimit(f(2), x, 3)', 18],
    ['integrate(apply(g, 2), x, 0, 1)', ['Rational', 2, 3]],
  ])('Epsil: %s', (call, expected) => {
    expect(executeEpsil(new ComputeEngine(), G + call).value.json).toEqual(
      expected
    );
  });

  test.each([
    ['integrate(2 |> g, x, 0, 1)', 'Integrate'],
    ['integrate(ap(g, 2), x, 0, 1)', 'Integrate'],
    ['limit(ap(g, 2), x, 3)', 'Limit'],
    // CE-2792: the local alias is initialized by a Declare.
    ['limit(do { let f = g; f(2) }, x, 3)', 'Limit'],
  ])('Epsil: %s stays unevaluated', (call, operator) => {
    expect(executeEpsil(new ComputeEngine(), G + call).value.operator).toBe(
      operator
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

  // The value of `x` is not read: `x` is the unknown.
  test('a symbol whose value calls the function, with a value for x', () => {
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
    ).toEqual(['List', 1, ['Rational', -3, 2]]);
  });

  // The body of `hb` has two statements: the call is not inlined, and taken
  // for a constant it gave `Solve(H2 + x = 4, x)` = `[6 − 2x]`.
  test('a symbol whose value calls a function that is not inlined', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function hb(a) { let b = a + 1; b*x - 2 }');
    ce.assign('H2', ce.box(['hb', 1]));
    for (const operator of ['Solve', 'NSolve'])
      expect(
        ce
          .box([
            operator,
            ['Equal', ['Add', ['ReleaseHold', ['Hold', ['hb', 1]]], 'x'], 4],
            'x',
          ] as never)
          .evaluate().operator
      ).toBe(operator);
    expect(
      ce.box(['Equal', ['Add', 'H2', 'x'], 4] as never).solve('x')
    ).toBeNull();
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

// A member that calls another member, and a member call with no symbol in its
// operands, which is read as its value.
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
    ['solve(cost(c) + k == 18, k)', 'Solve'],
    ['integrate(cost(c), k, 0, 1)', 'Integrate'],
    ['limit(cost(c), k, 3)', 'Limit'],
    ['D(cost(c), k)', 'D'],
  ])('%s stays unevaluated', (call, operator) => {
    expect(executeEpsil(new ComputeEngine(), P + call).value.operator).toBe(
      operator
    );
  });

  test.each([
    // ∫₀¹ 4k dk
    ['integrate(area(Circle(2)), k, 0, 1)', 2],
    ['limit(area(Circle(2)), k, 3)', 12],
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

  test('a function that is only stored stays a call that reads the variable', () => {
    const ce = aliasEngine();
    const lengthOf = (list: unknown) =>
      ce.box(I(['Multiply', 'x', ['Length', list]]) as never).evaluate();
    expect(lengthOf(['List', 'g', 'sq']).operator).toBe('Integrate');
    expect(lengthOf(['List', 1, 2]).json).toEqual(1);
  });
});

// A function literal of the operand that reads the variable both as its own
// symbol and through a call: `Integrate` and `Limit` decline it, `Solve`
// solves it, and no result holds a fresh name that the input did not have.
describe('a function literal that reads the variable twice', () => {
  const I = (body: unknown) => ['Integrate', body, ['Limits', 'x', 0, 1]];
  const SM = (body: unknown) => [
    'Sum',
    ['Map', ['Function', body, 'q'], ['List', 1, 2]],
  ];
  const qxg = ['Multiply', 'q', 'x', ['g', 1]];
  const xgq = ['Add', 'x', ['g', 'q']];
  const declined: [string, unknown, string][] = [
    ['∫₀¹ Σ Map(q ↦ q·x·g(1))', I(SM(qxg)), 'Integrate'],
    ['∫ Σ Map(q ↦ q·x·g(1)) dx', ['Integrate', SM(qxg), 'x'], 'Integrate'],
    ['lim Σ Map(q ↦ q·x·g(1))', ['Limit', SM(qxg), 'x', 2], 'Limit'],
    ['∫₀¹ Σ Map(q ↦ x + g(q))', I(SM(xgq)), 'Integrate'],
    ['lim Σ Map(q ↦ x + g(q))', ['Limit', SM(xgq), 'x', 2], 'Limit'],
    [
      'lim Apply(q ↦ q·x·g(1), 3)',
      ['Limit', ['Apply', ['Function', qxg, 'q'], 3], 'x', 2],
      'Limit',
    ],
  ];
  test.each(declined)('%s stays unevaluated', (_, input, operator) => {
    expect(
      engine()
        .box(input as never)
        .evaluate().operator
    ).toBe(operator);
  });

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
    // ∫₀¹ 2x + 3x² dx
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
      ...declined.map(([, input]) => input),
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
    expect(engine.parse('\\lim_{x\\to 3} g(2)').evaluate().json).toBe(36);
    expect(engine.box(['D', ['g', 2], 'x']).evaluate().json).toEqual([
      'Multiply',
      8,
      'x',
    ]);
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

  test('a cycle through a call stays unevaluated', () => {
    const engine = new ComputeEngine();
    engine.declare('P', 'real');
    engine.assign('g', engine.parse('a \\mapsto a P'));
    engine.assign('P', engine.parse('g(2)+x'));
    for (const expr of [
      engine.box(['D', ['g', 2], 'x']),
      engine.parse('\\int_0^1 g(2)\\,dx'),
      engine.parse('\\lim_{x\\to 3} g(2)'),
    ])
      expect(expr.evaluate().isSame(expr)).toBe(true);
  });
});

// A function keeps the activation of the function that made it. Outside that
// activation, the name of a local means nothing, or is the variable of the
// operator, so the body is read with the value of the local.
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

  // The branch holds the literal of `f` in place of its name, and the name `x`
  // that the literal keeps is the variable of the operator.
  test.each([
    ['D(f(1), x)', '1'],
    ['solve(f(1) == 3, x)', '[2]'],
    ['limit(f(1), x, 2)', '3'],
    ['D(expand(f(1) * x), x)', '15'],
  ])('%s in an undecided if keeps its variable', (expr, value) => {
    expect(
      run(
        `function g(x) { let f = z => z + x; if q > 0 { ${expr} } else { 0 } }
g(7)`,
        (ce) => ce.assign('q', 1)
      )
    ).toBe(value);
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

  test('a function of another call in an undecided if reads its local', () => {
    expect(
      run(
        `function mk(a) { let x = a; z => z * x }
function g(h) { if q > 0 { solve(h(x) == 8, x) } else { 0 } }
g(mk(2))`,
        (ce) => ce.assign('q', 1)
      )
    ).toBe('[4]');
  });
});

describe('CE-4673: an integral in an if that is decided after the call', () => {
  // `q` gets its value before or after the call.
  const values = (functions: string, call: string): string[] => {
    const before = executeEpsil(
      new ComputeEngine(),
      `let q = 1\n${functions}\n${call}`
    );
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, `${functions}\n${call}`);
    expect(after.value!.operator).toBe('If');
    ce.assign('q', 1);
    return [before.value!.toString(), after.value!.evaluate().toString()];
  };
  const both = (value: string) => [value, value];

  test('the witness', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(x) { let f = z => z + x; if q > 0 { integrate(f(x), (x, 0, 1)) } else { 0 } }
g(7)`
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('1');
    expect(value!.N().re).toBeCloseTo(1, 10);
  });

  // The `x` that `f` reads is the variable of the integral.
  test.each([
    ['integrate(f(x), (x, 0, 1))', '1'],
    ['integrate(f(1), (x, 0, 1))', '3/2'],
    ['integrate(x => f(1), (x, 0, 1))', '3/2'],
    ['integrate(f(1), x)', '63/2'],
    ['integrate(f(1), (x, 0, f(1)))', '40'],
    ['integrate(f(y), (x, 0, 1), (y, 0, 1))', '1'],
    ['integrate(integrate(f(1), (x, 0, 1)), (y, 0, 1))', '3/2'],
    ['integrate(sum(f(k), (k, 1, 3)), (x, 0, 1))', '15/2'],
    ['integrate(y * limit(f(1), x, 2), (y, 0, 1))', '3/2'],
    ['integrate(D(f(1) * x, x), (x, 0, 1))', '2'],
    ['integrate(f(1), (y, 0, 1))', '8'],
  ])('%s', (integral, value) => {
    expect(
      values(
        `function g(x) { let f = z => z + x; if q > 0 { ${integral} } else { 0 } }`,
        'g(7)'
      )
    ).toEqual(both(value));
  });

  test.each([
    ['let k = z => z * x; let f = z => k(z) + x', 'f(1)', '1'],
    ['let f = z => w => z + w * x', 'f(1)(2)', '2'],
    ['let f = () => x^2', 'f()', '1/3'],
  ])('%s', (functions, formula, value) => {
    expect(
      values(
        `function g(x) { ${functions}; if q > 0 { integrate(${formula}, (x, 0, 1)) } else { 0 } }`,
        'g(7)'
      )
    ).toEqual(both(value));
  });

  // The body has several statements, so the integral stays as it is written.
  test('a function that cannot be written in the formula', () => {
    const [before, after] = values(
      `function g(x) { let f = z => if z > 5 { x } else { f(z + 1) }; if q > 0 { integrate(f(1), (x, 0, 1)) } else { 0 } }`,
      'g(7)'
    );
    expect(after).toBe(before);
    expect(after).toMatch(/^int_/);
  });

  // The `x` of a function that is an argument is a name of the caller.
  test.each([
    ['integrate(h(1) * x, (x, 0, 1))', '4', '1/2 * y + 1/2'],
    ['integrate(h(x), (x, 0, 1))', '15/2', 'y + 1/2'],
    ['limit(h(1) * x, x, 2)', '16', '2(y + 1)'],
    ['D(h(1) * x^2, x)', '16x', '2x * (y + 1)'],
    ['solve(h(x) == 3, x)', '[-4]', '[3 - y]'],
  ])('%s with a function of the caller', (expr, at7, atY) => {
    for (const body of [
      `if q > 0 { ${expr} } else { 0 }`,
      `let r = if q > 0 { ${expr} } else { 0 }; r`,
    ]) {
      const functions = `function u(h) { ${body} }
function k(x) { u(z => z + x) }`;
      expect(values(functions, 'k(7)')).toEqual(both(at7));
      expect(values(functions, 'k(y)')).toEqual(both(atY));
    }
  });

  test.each([
    ['integrate(f(1) * x, (x, 0, 1))', '4'],
    ['D(f(1) * x^2, x)', '16x'],
    ['solve(f(x) == 3, x)', '[-4]'],
  ])('%s with another name for a function of the caller', (expr, value) => {
    expect(
      values(
        `function u(h) { let f = h; if q > 0 { ${expr} } else { 0 } }
function k(x) { u(z => z + x) }`,
        'k(7)'
      )
    ).toEqual(both(value));
  });

  test('a local function that calls a function of the caller', () => {
    expect(
      values(
        `function u(h) { let f = z => h(z); if q > 0 { integrate(f(1) * x, (x, 0, 1)) } else { 0 } }
function k(x) { u(z => z + x) }`,
        'k(7)'
      )
    ).toEqual(both('4'));
  });

  const later = (program: string): string => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, program);
    expect(value!.operator).toBe('If');
    ce.assign('q', 1);
    return value!.evaluate().toString();
  };

  // `u` makes the argument `z => z + x` and calls the function that receives it,
  // so the scope of `x` is around the integral. The parameter that receives it can
  // have the name of a variable of the integral.
  test.each([
    ['h', 'let f = h', '(x, 0, 1)', '4'],
    ['h', 'let f = z => h(z)', '(x, 0, 1)', '4'],
    ['h', 'let f = h', 'x', '196'],
    ['x', 'let f = x', '(x, 0, 1)', '4'],
    ['x', 'let f = z => x(z)', '(x, 0, 1)', '4'],
    ['y', 'let f = y', '(x, 0, 1), (y, 0, 1)', '4'],
  ])(
    'an argument %s of a local function: %s, %s',
    (parameter, local, limits, value) => {
      expect(
        later(`function u(x) { let v = ${parameter} => { ${local}; if q > 0 { integrate(f(1) * x, ${limits}) } else { 0 } }; v(z => z + x) }
u(7)`)
      ).toBe(value);
    }
  );

  test.each([
    ['() => if q > 0 { integrate(f(1), (x, 0, 1)) } else { 0 }', 'v()', '3/2'],
    ['a => if q > 0 { integrate(f(1), (x, 0, 1)) } else { 0 }', 'v(2)', '3/2'],
    ['a => if q > 0 { integrate(f(a), (x, 0, 1)) } else { 0 }', 'v(2)', '5/2'],
  ])('a local function around the integral: %s', (literal, call, value) => {
    expect(
      values(
        `function g(x) { let f = z => z + x; let v = ${literal}; ${call} }`,
        'g(7)'
      )
    ).toEqual(both(value));
  });

  // The `x` of a function that another call made is the one of that call.
  test.each([
    ['let make = () => { let x = 5; z => z + x }; let f = make()', '6'],
    ['let make = a => { let x = a; z => z + x }; let f = make(5)', '6'],
  ])('a function that a local function made: %s', (locals, value) => {
    expect(
      values(
        `function g(x) { ${locals}; if q > 0 { integrate(f(1), (x, 0, 1)) } else { 0 } }`,
        'g(7)'
      )
    ).toEqual(both(value));
  });

  // The same function is a local function in `f(1)` and an argument in `k(1)`.
  test('a local function that is also an argument', () => {
    expect(
      later(`function g(x) { let f = z => z + x; let v = h => { let k = h; if q > 0 { integrate(f(1) * x, (x, 0, 1)) + integrate(k(1) * x, (x, 0, 1)) } else { 0 } }; v(f) }
g(7)`)
    ).toBe('29/6');
  });

  // The operand has the value of another parameter.
  test.each([
    ['integrate(f(y), (x, 0, 1))', '3/2'],
    ['integrate(y * f(1), (x, 0, 1))', '3/2'],
    ['limit(f(y), x, 3)', '4'],
    ['D(f(y) * x, x)', '15'],
    ['solve(f(y) == 5, x)', '[4]'],
  ])('%s with another parameter', (expr, value) => {
    expect(
      values(
        `function g(x, y) { let f = z => z + x; if q > 0 { ${expr} } else { 0 } }`,
        'g(7, 1)'
      )
    ).toEqual(both(value));
  });

  test('a function of the caller in a tuple', () => {
    expect(
      later(`function u(h) { let r = if q > 0 { limit(h[1](1) * x, x, 2) } else { 0 }; r }
function k(x) { u((z => z + x, 3)) }
k(7)`)
    ).toBe('16');
  });

  // A derivative below another one is evaluated first. The names of the local
  // function in it are the variables of both.
  describe('CE-4797: a derivative of a derivative', () => {
    test('the witness', () => {
      expect(
        values(
          'function g(x, y) { let f = z => z * x * y; if q > 0 { D(D(f(1), x), y) } else { 0 } }',
          'g(7, 8)'
        )
      ).toEqual(both('1'));
    });

    test.each([
      // f(1) = x^2 y^2 at (7, 8)
      ['D(D(f(1), x), y)', '224'],
      ['D(D(f(1), y), x)', '224'],
      ['D(D(f(1), x), x)', '128'],
      ['D(D(D(f(1), x), x), y)', '32'],
      ['D(D(f(x), x), y)', '2352'],
      ['D(D(f(y), x), y)', '2688'],
      ['D(D(f(1), x) + f(2), y)', '1792'],
      ['D(f(D(f(1), x)), y)', '1404928'],
      ['D(integrate(f(1), (x, 0, 1)), y)', '16/3'],
      ['D(limit(f(1), x, 3), y)', '144'],
      ['D(sum(D(f(k), x), (k, 1, 2)), y)', '672'],
    ])('%s', (expr, value) => {
      expect(
        values(
          `function g(x, y) { let f = z => z * x^2 * y^2; if q > 0 { ${expr} } else { 0 } }`,
          'g(7, 8)'
        )
      ).toEqual(both(value));
    });

    test('three variables', () => {
      expect(
        values(
          'function g(x, y, w) { let f = z => z * x^2 * y^2 * w^2; if q > 0 { D(D(D(f(1), x), w), y) } else { 0 } }',
          'g(7, 8, 2)'
        )
      ).toEqual(both('896'));
    });

    test('an argument that names the variables', () => {
      expect(
        values(
          'function g(x, y) { let f = z => z * x^2 * y^2; if q > 0 { D(D(f(1), x), y) } else { 0 } }',
          'g(x^2, x*y)'
        )
      ).toEqual(both('4y * x^3'));
    });

    // The body of the function cannot be written in the formula.
    test('a function of several statements', () => {
      const f = 'let f = z => { let k = z * x^2; k * y^2 }';
      expect(
        values(
          `function g(x, y) { ${f}; if q > 0 { D(f(1), x) } else { 0 } }`,
          'g(7, 8)'
        )
      ).toEqual(both('896'));
      expect(
        later(
          `function g(x, y) { ${f}; if q > 0 { D(D(f(1), x), y) } else { 0 } }\ng(7, 8)`
        )
      ).toContain('D(');
    });

    test('a function of several statements in an EvaluateAt', () => {
      const f = 'let f = z => { let k = z * x^2; k * y^2 }';
      expect(
        later(
          `function g(x, y) { ${f}; if q > 0 { D(evaluateAt(t => f(t), 3), x) } else { 0 } }\ng(7, 8)`
        )
      ).toContain('D(');
      expect(
        values(
          'function g(x, y) { let f = z => z * x^2 * y^2; if q > 0 { D(evaluateAt(t => f(t), 3), x) } else { 0 } }',
          'g(7, 8)'
        )
      ).toEqual(both('2688'));
    });

    // A body written in place at each level doubles the formula each time.
    test('a function applied many times beside a derivative', () => {
      const [before, after] = values(
        'function g(x) { let f = z => z*z + x; if q > 0 { D(f(f(f(f(f(f(f(f(1)))))))) + D(x^2, x), x) } else { 0 } }',
        'g(0.5)'
      );
      expect(before).toMatch(/^1\.0444/);
      expect(after).toBe(before);
    });

    // The variables of the call are names of the second function too.
    test.each([
      ['D(D(m(1), x) * y, x)', '1024'],
      ['D([D(m(1), x), D(m(1), y)], x)', '[128,224]'],
      ['D(D(m(1), x), y)', '224'],
      ['D(jacobianMatrix(m(1), [x, y]), x)', '[128,224]'],
      [
        'jacobianMatrix(jacobianMatrix(m(1), [x, y]), [x, y])',
        '[[128,224],[224,98]]',
      ],
    ])('the second of two local functions: %s', (expr, value) => {
      expect(
        values(
          `function g(x, y) { let f = z => z * x; let m = z => z * x^2 * y^2; if q > 0 { ${expr} } else { 0 } }`,
          'g(7, 8)'
        )
      ).toEqual(both(value));
    });

    // The operator beside the function does not read the function.
    test.each([
      ['D(f(1) + integrate(t^2, (t, 0, x)), x)', '945'],
      ['D(f(1) * limit(sin(t)/t, t, 0), x)', '896'],
      ['D(f(1) + D(x^3, x), x)', '938'],
      ['D(f(1) + D(y^2, y), x)', '896'],
      ['D(D(h(1), x) + f(1), y)', '1008'],
    ])(
      'a function of several statements beside an operator: %s',
      (expr, value) => {
        expect(
          values(
            `function g(x, y) { let h = z => z * x^2 * y^2; let f = z => { let k = z * x^2; k * y^2 }; if q > 0 { ${expr} } else { 0 } }`,
            'g(7, 8)'
          )
        ).toEqual(both(value));
      }
    );
  });

  describe('CE-5289: a derivative of a call of a recursive function', () => {
    const p = 'function p(n) { if n <= 0 { 1 } else { x * p(n - 1) } }\n';
    const program = (source: string, x?: number): string => {
      const ce = new ComputeEngine();
      if (x !== undefined) ce.assign('x', x);
      return executeEpsil(ce, source).value!.toString();
    };

    test('the witness', () => {
      expect(program(`${p}(p(3), D(p(3), x))`)).toBe('(x^3, 3x^2)');
    });

    test('a derivative that is evaluated again after an assignment', () => {
      const ce = new ComputeEngine();
      const { value } = executeEpsil(ce, `${p}D(p(3), x)`);
      ce.assign('x', 5);
      expect(value!.evaluate().toString()).toBe('75');
      expect(program(`${p}(p(3), D(p(3), x))`, 5)).toBe('(125, 3x^2)');
    });

    test.each([
      ['D(p(3), x, x)', '6x'],
      ['D(D(p(3), x), x)', '6x'],
      ['D([p(1), p(2)], x)', '[1,2x]'],
      ['D(if x > 0 { p(3) } else { 0 }, x)', 'If(0 < x, 3x^2, 0)'],
      // The recursion does not end.
      ['D(p(k), x)', 'D(p(k), x)'],
      ['D(p(x), x)', 'D(p(x), x)'],
    ])('%s', (expr, value) => {
      expect(program(p + expr)).toBe(value);
    });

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
      expect(
        program(
          'function r(n) { if n <= 0 { 1 } else { 2 * r(n - 1) } }\n(D(r(3), x), D(r(x), x))'
        )
      ).toBe('(0, Apply(Derivative(r, 1), x))');
      expect(
        program(
          'function r(x) { if x <= 0 { 1 } else { x * r(x - 1) } }\n(D(r(3), x), D(r(x), x))'
        )
      ).toBe('(0, Apply(Derivative(r, 1), x))');
    });

    test('a function with no base case', () => {
      expect(program('function r(n) { x * r(n + 1) }\nD(r(1), x)')).toBe(
        'D(r(1), x)'
      );
    });

    // f(1, n) is x^n at x = 7.
    test.each([
      ['D(f(1, 3), x)', '147'],
      ['jacobianMatrix([f(1, 3)], [x])', '[[147]]'],
      ['D(f(1, 3), x, x)', '42'],
      ['D(D(f(1, 3), x), x)', '42'],
      ['D(jacobianMatrix([f(1, 3)], [x]), x)', '[[42]]'],
      ['D(x * f(1, 2), x)', '147'],
      ['D(f(1, 2) + f(1, 1), x)', '15'],
      ['D(f(x^2, 0), x)', '14'],
    ])('a local function: %s', (expr, value) => {
      expect(
        values(
          `function g(x) { let f = (z, m) => if m <= 0 { z } else { x * f(z, m - 1) }; if q > 0 { ${expr} } else { 0 } }`,
          'g(7)'
        )
      ).toEqual(both(value));
    });

    // f(1, 2) is x^2 y^2 at (7, 8).
    test.each([
      ['D(f(1, 2), x)', '896'],
      ['D(f(1, 2), x, y)', '224'],
      ['D(D(f(1, 2), x), y)', '224'],
      ['D(D(f(1, 2), x) * y, y)', '2688'],
      // The `y` of the derivative beside `f` is not a variable of the outer one.
      ['D(f(1, 1) + D(y^2, y), x)', '8'],
      ['jacobianMatrix([f(1, 2), f(1, 1)], [x, y])', '[[896,784],[8,7]]'],
    ])('a local function that reads two variables: %s', (expr, value) => {
      expect(
        values(
          `function g(x, y) { let f = (z, m) => if m <= 0 { z } else { x * y * f(z, m - 1) }; if q > 0 { ${expr} } else { 0 } }`,
          'g(7, 8)'
        )
      ).toEqual(both(value));
    });

    test('a local function that reads the variable through another one', () => {
      expect(
        values(
          'function g(x) { let h = z => z * x; let f = (z, m) => if m <= 0 { z } else { h(f(z, m - 1)) }; if q > 0 { D(f(1, 3), x) } else { 0 } }',
          'g(7)'
        )
      ).toEqual(both('147'));
    });

    // The variable of the integral is read by the function too.
    test('an integral beside a derivative is not taken at the argument', () => {
      expect(
        later(
          'function g(x, y) { let f = (z, m) => if m <= 0 { z } else { x * f(z, m - 1) }; if q > 0 { D(integrate(f(1, 2), (x, 0, 1)) * y, y) } else { 0 } }\ng(7, 8)'
        )
      ).toContain('D(');
    });

    // The `x` of the argument is not the variable: the value is not 3x^2.
    test('a recursive function that calls an argument', () => {
      expect(
        program(
          'function g(a, x) { let f = (z, m) => if m <= 0 { z } else { a(f(z, m - 1)) }; D(f(1, 3), x) }\ng(t => t * x, 7)'
        )
      ).toContain('D(');
    });

    // The derivative in `y` is a partial derivative of `r`, which reads `x`.
    test.each(['D(D(r(2, y), y), x)', 'D(r(2, y), y, x)', 'D(r(2, y), x, y)'])(
      'a derivative in an argument, then in a name of the body: %s',
      (expr) => {
        expect(
          program(
            `function r(n, z) { if n <= 0 { z } else { x * r(n - 1, z) } }\n${expr}`
          )
        ).toBe(expr);
      }
    );

    test.each([
      ['() => D(f(1, 2), x)', 'g(7)()', '14'],
      ['let r = z => D(f(z, 2), x); r', 'g(7)(2)', '28'],
      ['() => jacobianMatrix([f(1, 2)], [x])', 'g(7)()', '[[14]]'],
      ['() => D(D(f(1, 2), x), x)', 'g(7)()', '2'],
      [
        '() => D(f(1, 2), x)',
        'let a = g(7); let b = g(8); (a(), b())',
        '(14, 16)',
      ],
    ])('in a function that the call returned: %s', (body, call, value) => {
      expect(
        program(
          `function g(x) { let f = (z, m) => if m <= 0 { z } else { x * f(z, m - 1) }; ${body} }\n${call}`
        )
      ).toBe(value);
    });

    test.each(['D(f(k), x)', 'D(sum(f(k), (k, 1, 3)), x)', 'D(D(f(t), t), x)'])(
      '%s does not grow when it is evaluated again',
      (expr) => {
        const { value } = executeEpsil(
          new ComputeEngine(),
          `function g(x) { let f = n => if n <= 1 { x } else { f(n - 1) + x * f(n - 2) }; ${expr} }\ng(7)`
        );
        const second = value!.evaluate();
        expect(second.toString()).toContain('D(');
        expect(second.evaluate().evaluate().toString()).toBe(second.toString());
      }
    );

    // e(3) is x^3 and e(4) is x^2.
    test.each([
      ['D(e(3), x)', '147'],
      ['D(D(e(3), x), x)', '42'],
      ['D(D(e(4), x), x)', '2'],
      ['D(e(3), x, x)', '42'],
    ])('two local functions that call each other: %s', (expr, value) => {
      expect(
        values(
          `function g(x) { let e = n => if n <= 0 { 1 } else { x * o(n - 1) }; let o = n => if n <= 0 { x } else { e(n - 1) }; if q > 0 { ${expr} } else { 0 } }`,
          'g(7)'
        )
      ).toEqual(both(value));
    });

    test('a kept derivative of two such functions does not grow', () => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        'function g(x) { let e = n => if n <= 0 { 1 } else { x * o(n - 1) }; let o = n => if n <= 0 { x } else { e(n - 1) }; D(e(k), x) }\ng(7)'
      );
      const second = value!.evaluate();
      expect(second.toString()).toContain('D(');
      expect(second.evaluate().toString()).toBe(second.toString());
    });

    // The `x` of `h` is the global variable, which has a value too. Both
    // are the variable of the derivative: a value that takes 5 for one is wrong.
    test.each([
      ['(x - h(1)) * f(n - 1)', 'D(f(1), x)'],
      ['h(1) * f(n - 1)', 'D(f(2), x)'],
    ])('a function that reads the global variable: %s', (step, expr) => {
      const source = (body: string) =>
        `function h(t) { t * x }\nfunction g(x) { let f = n => if n <= 0 { 1 } else { ${step} }; ${body} }\ng(7)`;
      expect(program(source(expr), 5)).toContain('D(');
      const ce = new ComputeEngine();
      ce.assign('x', 5);
      const { value } = executeEpsil(
        ce,
        source(`if q > 0 { ${expr} } else { 0 }`)
      );
      ce.assign('q', 1);
      expect(value!.evaluate().toString()).toContain('D(');
    });
  });

  describe('CE-5301: a name that the body of a local function writes', () => {
    test.each([
      ['D(m(1), x)', '8'],
      ['limit(m(1), x, 2)', '16'],
      ['integrate(m(1), (x, 0, 1))', '4'],
    ])('the witness: %s', (expr, value) => {
      expect(
        values(
          `function g(y) { let m = z => z*x*y; if q > 0 { ${expr} } else { 0 } }`,
          'g(8)'
        )
      ).toEqual(both(value));
    });

    test('the witness: a formula beside an earlier local function', () => {
      expect(
        values(
          'function g(x) { let f = z => z^2*x; let m = z => z*x; if q > 0 { D(m(1)^2, x) } else { 0 } }',
          'g(x + 1)'
        )
      ).toEqual(both('2(x + 1)'));
    });

    test.each([
      ['D(D(m(1)^2, x), x)', '128'],
      ['integrate(m(1), x)', '4x^2'],
      ['solve(m(x) == 32, x)', '[2,-2]'],
      ['D(sum(m(k), (k, 1, 2)), x)', '24'],
      ['D(limit(m(t)*t, t, 2), x)', '32'],
      ['limit(D(m(1)*x, x), x, 2)', '32'],
      ['jacobianMatrix([m(1), x], [x])', '[[8],[1]]'],
      ['D(n(1)^2, x)', '128x'],
      ['D(do { let u = 3; m(1)*u }, x)', '24'],
      // The operator is below a binder of its variable.
      ['map(x => D(m(1), x), [1, 2])', '[8,8]'],
      ['map(x => x + D(m(1), x), [1, 2])', '[9,10]'],
      ['[D(m(1), x) for x in [1, 2]]', '[8,8]'],
      ['sum(D(m(1), x), (x, 1, 2))', '16'],
      ['sum(limit(m(1), x, x), (x, 1, 2))', '24'],
      // The index is not the variable of a formula.
      ['sum(m(1), (x, 1, 3))', '24x'],
      ['map(x => m(1) + x, [1, 2])', '[8x + 1,8x + 2]'],
    ])('%s', (expr, value) => {
      expect(
        values(
          `function g(y) { let m = z => z*x*y; let n = z => m(z); if q > 0 { ${expr} } else { 0 } }`,
          'g(8)'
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
          `function g(y) { let m = z => z*x*y*t; if q > 0 { ${expr} } else { 0 } }`,
          'g(8)'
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

    // The `x` of the argument `t => t + x` is a name of the caller, also when a
    // local function calls the argument.
    test.each([
      ['let m = z => f(z)*y', '16(x + 1)'],
      ['let h = f; let m = z => h(z)*y', '16(x + 1)'],
      ['let n = z => f(z); let m = z => n(z)*y', '16(x + 1)'],
    ])('a function of the caller: %s', (locals, value) => {
      const ce = new ComputeEngine();
      const { value: result } = executeEpsil(
        ce,
        `function g(f, y) { ${locals}; if q > 0 { limit(m(1)*x, x, 2) } else { 0 } }\ng(t => t + x, 8)`
      );
      ce.assign('q', 1);
      expect(result!.evaluate().toString()).toBe(value);
    });

    test('a formula of the caller in an ordinary function', () => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        'function g(p) { x => p + x }\ng(x^2)(3)'
      );
      expect(value!.toString()).toBe('x^2 + 3');
    });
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

  test('a parameter holds the function', () => {
    expect(value('function g(f) { D(f, x) }\ng(z => 5*z)')).toBe('5');
  });

  test('the derivative is in an undecided if', () => {
    const source =
      'function g(a) { let f = z => a*z; if q > 0 { D(f, x) } else { 0 } }\ng(5)';
    expect(decidedLater(source)).toBe('5');
    expect(value(`let q = 1\n${source}`)).toBe('5');
  });

  // The literal is the formula, and it does not name `x`.
  test('a function literal is not called', () => {
    expect(value('D(z => 5*z, x)')).toBe('0');
    expect(value('integrate(z => 5*z, (x, 0, 1))')).toBe('5z');
  });

  test.each([
    ['D(f, v)', 'z => 5*z^2, t', '10t'],
    ['D(f, evaluate(v))', 'z => 5*z^2, t', '10t'],
    ['D(f, x, x)', 'z => z^3, 0', '6x'],
    ['D(f, [x, v])', 'z => z^3, 2', '6x'],
    ['D(f, x, y)', '(a, b) => a^2*b, 0', '2x'],
    ['D(D(f, x), x)', 'z => z^3, 0', '6x'],
    ['[D(f, k) for k in 1..2]', 'z => z^2, 0', '[2,4]'],
    ['D(f, x)', 'Sin, 0', 'cos(x)'],
    ['D(f, x)', 'x^2, 0', '2x'],
    // The `x` of the function is the one of the caller, as in `D(f(x), x)`.
    ['D(f, x)', 'z => x*z, 0', 'x'],
    ['integrate(f, (x, 0, 1))', 'z => 5*z, 0', '5/2'],
    ['integrate(f, x)', 'z => 5*z, 0', '5/2 * x^2'],
    ['Series(f, x)', 'z => z^2 + 1, 0', '1 + x^2 + BigO(x^6)'],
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
    ['Series(f, x)', '5x^2 + BigO(x^6)'],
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
    ['Series(f, x)', '5x^2 + BigO(x^6)'],
  ])('at the top level: %s', (body, expected) => {
    expect(value(`let f = z => 5*z^2\n${body}`)).toBe(expected);
  });

  // The `x` of the function is the one of the caller, also in the operators
  // around the name and after the condition is decided.
  test.each([
    ['D(D(f, x), x)', 'D(D(f(x), x), x)', '2x'],
    ['D(D(f, y), x)', 'D(D(f(y), y), x)', '0'],
    ['integrate(D(f, x), (x, 0, 1))', 'integrate(D(f(x), x), (x, 0, 1))', 'x'],
    [
      'D(integrate(f, (t, 0, x)), x)',
      'D(integrate(f(t), (t, 0, x)), x)',
      'x^3',
    ],
    ['integrate(f, x)', 'integrate(f(x), x)', '1/3 * x^4'],
    ['Series(f, x)', 'Series(f(x), x)', 'x * x^2 + BigO(x^6)'],
    [
      'Series(f, x, 1)',
      'Series(f(x), x, 1)',
      'x + 2x * (x - 1) + x * (x - 1)^2 + BigO((x - 1)^6)',
    ],
  ])('a function that names the variable: %s', (named, called, expected) => {
    const direct = (body: string) =>
      value(`function g(f) { ${body} }\ng(z => x*z^2)`);
    const delayed = (body: string) =>
      decidedLater(
        `function g(f) { if q > 0 { ${body} } else { 0 } }\ng(z => x*z^2)`
      );
    expect(direct(named)).toBe(direct(called));
    expect(delayed(named)).toBe(expected);
    expect(delayed(called)).toBe(expected);
  });

  test('an order of 0 for the only variable', () => {
    const g = 'function g(f, n) { D(D(f, [x, n]), x) }\n';
    expect(value(`${g}g(Sin, 0)`)).toBe('cos(x)');
    expect(value(`${g}g(z => z^3, 0)`)).toBe('3x^2');
    const h = 'function h(f, n) { D(D(f, [y, n], x), x) }\n';
    expect(value(`${h}h(z => z^3, 0)`)).toBe('6x');
    // The order is the index of the sum, not the parameter.
    const sum = (f: string) =>
      value(
        `function g(f, n) { D(sum(D(${f}, [y, n], x), (n, 1, 2)), x) }\ng((a, b) => a^2*b^2, 0)`
      );
    expect(sum('f')).toBe(sum('f(y, x)'));
    expect(
      value('function g(f) { integrate(D(f, [x, 0]), (x, 0, 1)) }\ng(z => z^4)')
    ).toBe('1/5');
  });

  // One argument for each variable, and none for an order of 0.
  test.each([
    ['D(f, x, evaluate(v))', '30x'],
    ['D(f, evaluate(v), x)', '30x'],
    ['D(f, x, [y, 0])', '15x^2'],
  ])('the arguments of the call: %s', (body, expected) => {
    const run = `if q > 0 { ${body} } else { 0 } }`;
    expect(
      decidedLater(`function g(a, v) { let f = z => a*z^3; ${run}\ng(5, x)`)
    ).toBe(expected);
    expect(decidedLater(`function g(f, v) { ${run}\ng(z => 5*z^3, x)`)).toBe(
      expected
    );
    expect(value(`function g(f, v) { ${body} }\ng(z => 5*z^3, x)`)).toBe(
      expected
    );
  });

  test('a closure that the function returns', () => {
    expect(
      value(
        'function g(a) { let f = z => a*z; x => integrate(f, (t, 0, x)) }\ng(5)(2)'
      )
    ).toBe('10');
  });
});
