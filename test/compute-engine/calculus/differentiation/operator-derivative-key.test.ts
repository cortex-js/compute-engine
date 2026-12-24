/**
 * The `derivative` key of an operator definition (GitHub issue #393, item 4).
 *
 * An operator whose `evaluate` handler answers only for numbers has no
 * formula that `D` can differentiate. Without the key, `D(Sq(x), x)` stays
 * `Apply(Derivative(Sq, 1), x)`. With the key, the definition gives its
 * partial derivatives and `D` applies the chain rule.
 *
 * Each derivative is checked against a central difference of the operator's
 * own numeric evaluation, not only against an expected string.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import type {
  Expression,
  LibraryDefinition,
} from '../../../../src/compute-engine/global-types';
import { isNumber } from '../../../../src/compute-engine/boxed-expression/type-guards';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { derivative } from '../../../../src/compute-engine/symbolic/derivative';

/** `Sq(x) = x²`, with an `evaluate` handler that answers only for numbers. */
function declareSq(ce: ComputeEngine, withKey = true): void {
  ce.declare('Sq', {
    signature: '(number) -> number',
    evaluate: ([x]) => (isNumber(x) ? x.mul(x) : undefined),
    ...(withKey
      ? { derivative: [['Function', ['Multiply', 2, 'x'], 'x']] }
      : {}),
  });
}

/** `F(x, y) = x²·y`, numbers only, with its two partial derivatives. */
function declareF(ce: ComputeEngine): void {
  ce.declare('F', {
    signature: '(number, number) -> number',
    evaluate: ([x, y]) =>
      isNumber(x) && isNumber(y) ? x.mul(x).mul(y) : undefined,
    derivative: [
      ['Function', ['Multiply', 2, 'x', 'y'], 'x', 'y'],
      ['Function', ['Power', 'x', 2], 'x', 'y'],
    ],
  });
}

function value(ce: ComputeEngine, expr: Expression, v: string, at: number) {
  return expr.subs({ [v]: ce.number(at) }).N().re;
}

/** The central difference of `body` (a function of `v`) at `at`. */
function centralDifference(
  ce: ComputeEngine,
  body: Expression,
  v: string,
  at: number
): number {
  const h = 1e-5;
  return (value(ce, body, v, at + h) - value(ce, body, v, at - h)) / (2 * h);
}

function expectDerivativeMatchesNumerically(
  ce: ComputeEngine,
  body: Expression,
  v: string,
  points: number[]
): Expression {
  const d = ce.box(['D', body, v]).evaluate();
  expect(d.has('Derivative')).toBe(false);
  expect(d.has('D')).toBe(false);
  for (const at of points) {
    const exact = value(ce, d, v, at);
    const numeric = centralDifference(ce, body, v, at);
    expect(Math.abs(exact - numeric)).toBeLessThan(
      1e-5 * (1 + Math.abs(exact))
    );
  }
  return d;
}

describe('derivative key: array of function literals', () => {
  test('without the key the derivative stays symbolic', () => {
    const ce = new ComputeEngine();
    declareSq(ce, false);
    expect(
      ce
        .box(['D', ['Sq', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('Apply(Derivative("Sq", 1), x)');
  });

  test('D(Sq(x), x) is 2x', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    const d = expectDerivativeMatchesNumerically(
      ce,
      ce.box(['Sq', 'x']),
      'x',
      [-1.5, 0.3, 2]
    );
    expect(d.toString()).toBe('2x');
  });

  test('D(Sq(x^2), x) is 4x^3 (chain rule)', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    const d = expectDerivativeMatchesNumerically(
      ce,
      ce.box(['Sq', ['Power', 'x', 2]]),
      'x',
      [-1.2, 0.7, 1.9]
    );
    expect(d.toString()).toBe('4x^3');
  });

  test('chain rule through a library function', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expectDerivativeMatchesNumerically(
      ce,
      ce.box(['Sq', ['Sin', 'x']]),
      'x',
      [-1, 0.4, 2.5]
    );
    expectDerivativeMatchesNumerically(
      ce,
      ce.box(['Sin', ['Sq', 'x']]),
      'x',
      [-1, 0.4, 1.5]
    );
  });

  test('second derivative', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    const d2 = ce
      .box(['D', ['D', ['Sq', ['Power', 'x', 2]], 'x'], 'x'])
      .evaluate();
    expect(d2.toString()).toBe('12x^2');
  });

  test('the application itself is not unfolded', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expect(ce.box(['Sq', 'y']).evaluate().toString()).toBe('Sq(y)');
    expect(ce.box(['Sq', 3]).evaluate().toString()).toBe('9');
  });

  test('a constant argument has a zero derivative', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expect(
      ce
        .box(['D', ['Sq', 'y'], 'x'])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  test('Derivative and the prime notation use the key', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expect(ce.box(['Derivative', 'Sq']).evaluate().toString()).toBe(
      '(x) => 2x'
    );
    expect(
      ce
        .box(['Apply', ['Derivative', 'Sq', 1], 'x'])
        .evaluate()
        .toString()
    ).toBe('2x');
    expect(
      ce
        .box(['Apply', ['Derivative', 'Sq', 2], 'x'])
        .evaluate()
        .toString()
    ).toBe('2');
    expect(ce.parse("\\operatorname{Sq}'(3)").evaluate().toString()).toBe('6');
  });

  test('multi-argument: D(F(t, t^2), t) by the chain rule', () => {
    const ce = new ComputeEngine();
    declareF(ce);
    // F(t, t²) = t⁴
    const d = expectDerivativeMatchesNumerically(
      ce,
      ce.box(['F', 't', ['Power', 't', 2]]),
      't',
      [-1.3, 0.5, 2.2]
    );
    expect(d.toString()).toBe('4t^3');
    expectDerivativeMatchesNumerically(
      ce,
      ce.box(['F', ['Sin', 't'], ['Exp', 't']]),
      't',
      [-0.8, 0.5, 1.7]
    );
  });

  test('multi-argument: only the arguments that depend on the variable', () => {
    const ce = new ComputeEngine();
    declareF(ce);
    expect(
      ce
        .box(['D', ['F', 'a', 't'], 't'])
        .evaluate()
        .toString()
    ).toBe('a^2');
  });

  test('multi-index Derivative uses the key', () => {
    const ce = new ComputeEngine();
    declareF(ce);
    // ∂F/∂x = 2xy at (2, 3) is 12; ∂²F/∂x∂y = 2x at (2, 3) is 4
    expect(
      ce
        .box(['Apply', ['Derivative', 'F', 1, 0], 2, 3])
        .evaluate()
        .toString()
    ).toBe('12');
    expect(
      ce
        .box(['Apply', ['Derivative', 'F', 1, 1], 2, 3])
        .evaluate()
        .toString()
    ).toBe('4');
    expect(
      ce
        .box(['Apply', ['Derivative', 'F', 0, 1], 2, 3])
        .evaluate()
        .toString()
    ).toBe('4');
  });

  test('a single order on a two-argument operator is the partial in the first argument', () => {
    // A bare `Derivative(F)` and `Derivative(F, 1)` are padded with order 0
    // to `Derivative(F, 1, 0)`, as for a user function of two parameters
    // (`g'(x, y)` parses to `Apply(Derivative(g, 1), x, y)`).
    // ∂F/∂x = 2xy at (2, 3) is 12.
    const ce = new ComputeEngine();
    declareF(ce);
    for (const d of [
      ['Derivative', 'F'],
      ['Derivative', 'F', 1],
    ])
      expect(ce.box(['Apply', d, 2, 3]).evaluate().toString()).toBe('12');
  });

  test('derivative() of a two-argument operator with one hole stays symbolic', () => {
    // There is no univariate derivative of `F(x, y)`. The application
    // `F(_)` is invalid (`F(_, Error("missing"))`), and the chain rule over
    // it used to throw "Not canonical".
    const ce = new ComputeEngine();
    declareF(ce);
    expect(derivative(ce.symbol('F'), 1)).toBeUndefined();
  });

  test('an array with the wrong number of entries is not used', () => {
    const ce = new ComputeEngine();
    ce.declare('W', {
      signature: '(number, number) -> number',
      derivative: [['Function', 1, 'x']],
    });
    expect(
      ce
        .box(['D', ['W', 't', 't'], 't'])
        .evaluate()
        .has('Derivative')
    ).toBe(true);
  });
});

describe('derivative key: handler', () => {
  test('a handler gives each partial derivative at the arguments', () => {
    const ce = new ComputeEngine();
    const requested: number[] = [];
    // G(u₁, …, uₙ) = Σ (i/2)·uᵢ², so ∂ᵢG = i·uᵢ (1-based i)
    ce.declare('G', {
      signature: '(number+) -> number',
      derivative: (ops, { engine, argument }) => {
        requested.push(argument);
        return engine.function('Multiply', [
          engine.number(argument + 1),
          ops[argument],
        ]);
      },
    });
    const d = ce.box(['D', ['G', 'x', ['Power', 'x', 3], 'a'], 'x']).evaluate();
    // x·1 + 2x³·3x²
    expect(d.toString()).toBe('6x^5 + x');
    // No partial is requested for `a`, which does not depend on `x`
    expect(requested).toEqual([0, 1]);
  });

  test('a handler that declines leaves that partial symbolic', () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      signature: '(number) -> number',
      derivative: () => undefined,
    });
    expect(
      ce
        .box(['D', ['H', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe('2x * Apply(Derivative(H, 1), x^2)');
  });
});

describe('derivative key: precedence', () => {
  test('the key has precedence over a function-literal evaluate', () => {
    const ce = new ComputeEngine();
    // The key is deliberately different from the derivative of the body, to
    // show which one is used.
    ce.declare('K', {
      signature: '(number) -> number',
      evaluate: ce.expr(['Function', ['Power', 'x', 3], 'x']),
      derivative: [['Function', 42, 'x']],
    });
    expect(
      ce
        .box(['D', ['K', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('42');
    expect(ce.box(['K', 'y']).evaluate().toString()).toBe('y^3');
  });

  test('Derivative and the prime notation use the key, not the literal', () => {
    const ce = new ComputeEngine();
    // The body x³ has the derivative 3x²; the key says 7x, deliberately
    // different, to show which one is used.
    ce.declare('K', {
      signature: '(number) -> number',
      evaluate: ce.expr(['Function', ['Power', 'x', 3], 'x']),
      derivative: [['Function', ['Multiply', 7, 'x'], 'x']],
    });
    expect(
      ce
        .box(['D', ['K', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('7x');
    expect(ce.box(['Derivative', 'K']).evaluate().toString()).toBe('(x) => 7x');
    expect(
      ce
        .box(['Apply', ['Derivative', 'K'], 2])
        .evaluate()
        .N().re
    ).toBe(14);
    expect(ce.parse("K'(2)").evaluate().N().re).toBe(14);
    // Second derivative: the derivative of 7x
    expect(
      ce
        .box(['Apply', ['Derivative', 'K', 2], 2])
        .evaluate()
        .N().re
    ).toBe(7);
    // The function itself still evaluates through its literal
    expect(ce.box(['K', 2]).evaluate().N().re).toBe(8);
  });

  test('multi-index Derivative uses the key, not the literal', () => {
    const ce = new ComputeEngine();
    // The body x·y has the partials y and x; the key says 7 and 8.
    ce.declare('L', {
      signature: '(number, number) -> number',
      evaluate: ce.expr(['Function', ['Multiply', 'x', 'y'], 'x', 'y']),
      derivative: [
        ['Function', 7, 'x', 'y'],
        ['Function', 8, 'x', 'y'],
      ],
    });
    expect(
      ce
        .box(['Apply', ['Derivative', 'L', 1, 0], 2, 3])
        .evaluate()
        .N().re
    ).toBe(7);
    expect(
      ce
        .box(['Apply', ['Derivative', 'L', 0, 1], 2, 3])
        .evaluate()
        .N().re
    ).toBe(8);
    expect(
      ce
        .box(['D', ['L', 't', 't'], 't'])
        .evaluate()
        .toString()
    ).toBe('15');
  });

  test('an argument symbol is not captured by a binder of the literal', () => {
    const ce = new ComputeEngine();
    // ∂H(x) = Σ_{k=1}^{3} k^x. With the argument 2k, the index of the sum
    // must not capture the `k` of the argument:
    // d/dk H(2k) = 2·Σ_{j=1}^{3} j^{2k}.
    ce.declare('H', {
      signature: '(number) -> number',
      derivative: [
        ['Function', ['Sum', ['Power', 'k', 'x'], ['Limits', 'k', 1, 3]], 'x'],
      ],
    });
    const d = ce.box(['D', ['H', ['Multiply', 2, 'k']], 'k']).evaluate();
    const expected = (k: number) =>
      2 * (1 + Math.pow(2, 2 * k) + Math.pow(3, 2 * k));
    for (const k of [0.5, 1, 1.5]) {
      const actual = d.subs({ k: ce.number(k) }).N().re;
      expect(Math.abs(actual - expected(k))).toBeLessThan(1e-9 * expected(k));
    }
  });

  test('a malformed derivative key is refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('M1', {
        signature: '(number) -> number',
        derivative: ['Function', ['Multiply', 2, 'x'], 'x'],
      } as never)
    ).toThrow(
      'Operator Definition `M1`: the `derivative` key is a single function literal: wrap it in an array: one literal per argument'
    );
    expect(() =>
      ce.declare('M2', {
        signature: '(number, number) -> number',
        derivative: [['Function', 1, 'x', 'y'], 2],
      } as never)
    ).toThrow(
      'Operator Definition `M2`: entry 1 of the `derivative` key is not a function literal'
    );
    expect(() =>
      ce.declare('M3', {
        signature: '(number) -> number',
        derivative: 'x',
      } as never)
    ).toThrow(
      'Operator Definition `M3`: the `derivative` key must be a function, or an array with one function literal per argument'
    );
    expect(() =>
      ce.declare('M4', {
        signature: '(number) -> number',
        derivative: ce.expr(['Function', 1, 'x']),
      } as never)
    ).toThrow('wrap it in an array');
    // A boxed function literal is a valid entry
    ce.declare('M5', {
      signature: '(number) -> number',
      derivative: [ce.expr(['Function', ['Multiply', 3, 'x'], 'x'])],
    });
    expect(
      ce
        .box(['D', ['M5', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toBe('3x');
  });

  test('an array with the wrong number of entries is not replaced by the literal', () => {
    const ce = new ComputeEngine();
    // The body x·y has the partials y and x. The key has one entry for an
    // operator of two arguments, so it cannot be used: the partials stay
    // symbolic, and the body of the literal is not differentiated instead.
    ce.declare('P', {
      signature: '(number, number) -> number',
      evaluate: ce.expr(['Function', ['Multiply', 'x', 'y'], 'x', 'y']),
      derivative: [['Function', 42, 'x']],
    });
    expect(
      ce
        .box(['D', ['P', 't', 'a'], 't'])
        .evaluate()
        .toString()
    ).toBe('Apply(Derivative(P, 1, 0), t, a)');
    expect(ce.box(['Derivative', 'P', 1, 0]).evaluate().toString()).toBe(
      'Derivative(P, 1, 0)'
    );
    // The body x³ has the derivative 3x². The key has two entries for an
    // operator of one argument.
    ce.declare('Q', {
      signature: '(number) -> number',
      evaluate: ce.expr(['Function', ['Power', 'x', 3], 'x']),
      derivative: [
        ['Function', 1, 'x'],
        ['Function', 2, 'x'],
      ],
    });
    expect(
      ce
        .box(['D', ['Q', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe('2x * Apply(Derivative(Q, 1), x^2)');
    expect(ce.box(['Derivative', 'Q']).evaluate().toString()).toBe(
      'Derivative(Q, 1)'
    );
    // The function itself still evaluates through its literal
    expect(ce.box(['Q', 2]).evaluate().toString()).toBe('8');
  });

  test('a library operator keeps its own derivative rule', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expect(
      ce
        .box(['D', ['Sin', 't'], 't'])
        .evaluate()
        .toString()
    ).toBe('cos(t)');
  });

  test('a caller library can carry the key', () => {
    const lib: LibraryDefinition = {
      name: 'squares',
      definitions: {
        Sq: {
          signature: '(number) -> number',
          evaluate: ([x]) => (isNumber(x) ? x.mul(x) : undefined),
          derivative: [['Function', ['Multiply', 2, 'x'], 'x']],
        },
      },
    };
    const ce = new ComputeEngine({
      libraries: [...ComputeEngine.getStandardLibrary(), lib],
    });
    expect(
      ce
        .box(['D', ['Sq', ['Power', 'x', 2]], 'x'])
        .evaluate()
        .toString()
    ).toBe('4x^3');
  });

  test('an unexpected key is still refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('Bad', {
        signature: '(number) -> number',
        derivatives: [],
      } as never)
    ).toThrow(/unexpected key `derivatives`/);
  });
});

describe('derivative key: other consumers', () => {
  test('compile of D uses the key', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    const r = compile(
      ce.parse('\\frac{d}{dx} \\operatorname{Sq}(x^2)') as never
    );
    expect(r.success).toBe(true);
    expect(r.run!({ x: 2 })).toBeCloseTo(32, 10);
  });

  test('ND is unaffected', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    expect(ce.box(['ND', 'Sq', 3]).N().re).toBeCloseTo(6, 8);
  });

  test('explain(D) records the chain rule', () => {
    const ce = new ComputeEngine();
    declareSq(ce);
    const ex = ce.box(['Sq', ['Power', 'x', 2]]).explain('D');
    expect(ex.result.toString()).toBe('4x^3');
    expect(ex.steps.some((s) => s.id === 'derivative.chain-rule')).toBe(true);
  });
});

/** The function literals of a definition are bound in the scope where the
 * operator is declared, not in the scope of the expression that `D` or
 * another operator reads. */
describe('the names of a MathJSON function literal (CE-4497)', () => {
  test('the witness of CE-4497, as written', () => {
    const ce = new ComputeEngine();
    ce.declare('q', {
      signature: '(number) -> number',
      derivative: [['Function', ['Multiply', 'i', 't'], 't']],
    });
    const f = ['Function', ['D', ['q', ['Power', 'i', 2]], 'i'], 'i'];
    expect(
      ce
        .box(['Apply', f, 2] as any)
        .evaluate()
        .toString()
    ).toBe('16i');
    expect(
      ce
        .box(['Apply', ['Derivative', f], 2] as any)
        .evaluate()
        .toString()
    ).toBe('24i');
  });

  const literal = (name: string) => ['Function', ['Multiply', name, 't'], 't'];
  type Declare = (ce: ComputeEngine, name: string) => void;
  const key: Declare = (ce, name) =>
    ce.declare('q', {
      signature: '(number) -> number',
      derivative: [literal(name) as any],
    });
  const rawKey: Declare = (ce, name) =>
    ce.declare('q', {
      signature: '(number) -> number',
      derivative: [ce.box(literal(name) as any, { form: 'raw' })],
    });
  const handler: Declare = (ce, name) =>
    ce.declare('q', {
      signature: '(number) -> number',
      evaluate: literal(name) as any,
    });

  const derivativeAt2 = (v: string) => [
    'Apply',
    ['Function', ['D', ['q', ['Power', v, 2]], v], v],
    2,
  ];

  test.each<[string, Declare, number]>([
    ['a `derivative` key', key, 16],
    ['a `derivative` key that is not canonical', rawKey, 16],
    ['an `evaluate` handler', handler, 4],
  ])('%s: a constant with the name of the variable', (_, declare, k) => {
    for (const v of ['i', 'e']) {
      const ce = new ComputeEngine();
      declare(ce, v);
      const d = ce.box(derivativeAt2(v) as any);
      expect(d.evaluate().toString()).toBe(`${k}${v}`);
      expect(d.N().isEqual(ce.box(['Multiply', k, v]).N())).toBe(true);
    }
  });

  test.each<[string, Declare, string]>([
    ['a `derivative` key', key, '48'],
    ['a `derivative` key that is not canonical', rawKey, '48'],
    ['an `evaluate` handler', handler, '12'],
  ])('%s: a local with the name of a global', (_, declare, expected) => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    declare(ce, 'a');
    const block = ['Block', ['Declare', 'a'], ['Assign', 'a', 7]];
    expect(
      ce
        .box([...block, derivativeAt2('x')] as any)
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test.each<[string, unknown, string]>([
    ['Integrate', ['Integrate', ['q', 'x'], ['Limits', 'x', 0, 2]], '6'],
    ['Limit', ['Limit', ['Function', ['q', 'x'], 'x'], 2], '6'],
    ['Solve', ['Solve', ['Equal', ['q', 'x'], 6], 'x'], '[2]'],
    ['Expand', ['Expand', ['q', ['Add', 'x', 1]]], '3x + 3'],
  ])('%s reads the global of an `evaluate` handler', (_, json, expected) => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    handler(ce, 'a');
    expect(
      ce
        .box(['Block', ['Declare', 'a'], ['Assign', 'a', 7], json] as any)
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('a literal can call a function that is declared later', () => {
    const calls = ['Function', ['g', 't'], 't'];
    for (const keys of [{ derivative: [calls] }, { evaluate: calls }]) {
      const ce = new ComputeEngine();
      ce.declare('q', { signature: '(number) -> number', ...keys } as any);
      ce.declare('g', {
        signature: '(number) -> number',
        evaluate: ['Function', ['Multiply', 5, 't'], 't'],
      });
      expect(
        ce
          .box(['D', ['q', 'x'], 'x'])
          .evaluate()
          .toString()
      ).toBe('derivative' in keys ? '5x' : '5');
    }
  });

  test.each<[string, object, string, string]>([
    ['a `derivative` key', { derivative: [literal('a')] }, '3x', 'q(2)'],
    ['an `evaluate` handler', { evaluate: literal('a') }, '3', '6'],
  ])('%s: the scope of the declaration', (_, keys, derivative, call) => {
    const def = { signature: '(number) -> number', ...keys } as any;
    for (const [declareOuter, options] of [
      // Declared in the outer scope, from an inner scope.
      [false, 'scope'],
      // Extended from an inner scope, in the outer or in the inner scope.
      [true, 'extend-outer'],
      [true, 'extend'],
    ] as const) {
      const ce = new ComputeEngine();
      ce.assign('a', 3);
      const outer = ce.context.lexicalScope;
      if (declareOuter) ce.declare('q', def);
      ce.pushScope();
      ce.declare('a', 'number');
      ce.assign('a', 7);
      if (options === 'scope') ce.declare('q', def, outer);
      else
        ce.declare(
          'q',
          { description: 'extended' },
          options === 'extend'
            ? { extend: true }
            : { extend: true, scope: outer }
        );
      const values = () =>
        [
          ['D', ['q', 'x'], 'x'],
          ['q', 2],
        ].map((e) =>
          ce
            .box(e as any)
            .evaluate()
            .toString()
        );
      expect(values()).toEqual([derivative, call]);
      ce.popScope();
      expect(values()).toEqual([derivative, call]);
    }
  });

  // A parameter whose declared type has a value kind (`quantity`) is typed in
  // the literal, which is then bound again. A boxed literal keeps the names of
  // the scope where it was boxed, and one given as MathJSON reads the names of
  // the scope of the declaration.
  test.each(['(number) -> number', '(number | quantity) -> number'])(
    'a boxed handler declared in another scope with the signature %s',
    (signature) => {
      for (const [boxed, value] of [
        [true, '14'],
        [false, '6'],
      ] as const) {
        const ce = new ComputeEngine();
        ce.assign('a', 3);
        const outer = ce.context.lexicalScope;
        ce.pushScope();
        ce.declare('a', 'number');
        ce.assign('a', 7);
        const evaluate = boxed ? ce.box(literal('a') as any) : literal('a');
        ce.declare('q', { signature, evaluate } as any, outer);
        const call = () => ce.box(['q', 2]).evaluate().toString();
        expect(call()).toBe(value);
        ce.popScope();
        expect(call()).toBe(value);
      }
    }
  );

  test('an extension that gives a new key reads it in its own scope', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    key(ce, 'a');
    ce.pushScope();
    ce.declare('a', 'number');
    ce.assign('a', 7);
    ce.declare('q', { derivative: [literal('a') as any] }, { extend: true });
    const d = () =>
      ce
        .box(['D', ['q', 'x'], 'x'])
        .evaluate()
        .toString();
    expect(d()).toBe('7x');
    ce.popScope();
    expect(d()).toBe('3x');
  });

  test('a name of a handler with no signature is assigned a list later', () => {
    const triple = ['Function', ['Multiply', 3, 't'], 't'] as any;
    const later = ['Function', ['Multiply', 'a', ['g', 't']], 't'] as any;
    for (const [evaluate, extended, value] of [
      [literal('a') as any, false, '[3,6]'],
      [literal('a') as any, true, '[3,6]'],
      // The body is bound again when `g` is declared.
      [later, false, '[9,18]'],
    ] as const) {
      const ce = new ComputeEngine();
      ce.declare('q', { evaluate });
      if (extended) ce.declare('q', { description: 'x' }, { extend: true });
      ce.declare('g', { signature: '(number) -> number', evaluate: triple });
      ce.assign('a', ce.box(['List', 1, 2]));
      expect(ce.box(['q', 3]).evaluate().toString()).toBe(value);
    }
  });

  test('the effects of a handler are those of the scope of the declaration', () => {
    const random = ['Function', ['Add', 't', ['Random']], 't'] as any;
    const pure = ['Function', ['Add', 't', 1], 't'] as any;
    for (const [outer, inner, isPure] of [
      [random, pure, false],
      [pure, random, true],
    ] as const) {
      const ce = new ComputeEngine();
      const scope = ce.context.lexicalScope;
      ce.declare('g', { evaluate: outer });
      ce.pushScope();
      ce.declare('g', { evaluate: inner });
      const evaluate = ['Function', ['g', 't'], 't'] as any;
      ce.declare('q', { evaluate }, scope);
      ce.popScope();
      expect(ce.box(['q', 2]).isPure).toBe(isPure);
    }
  });

  test('a handler with an invalid body gives the error at its call', () => {
    const ce = new ComputeEngine();
    ce.declare('q', {
      signature: '(number) -> number',
      evaluate: ['Function', ['Sin', { str: 'a' }], 't'],
    });
    expect(ce.box(['q', 4]).evaluate().operator).toBe('Error');
  });

  test('a function that makes the body of a handler invalid is accepted', () => {
    const string = ['Function', { str: 'z' }, 't'] as any;
    const triple = ['Function', ['Multiply', 3, 't'], 't'] as any;
    for (const extended of [false, true]) {
      const ce = new ComputeEngine();
      ce.declare('q', {
        evaluate: ['Function', ['Multiply', 2, ['g', 't']], 't'],
      });
      if (extended) ce.declare('q', { description: 'x' }, { extend: true });
      const value = () => ce.box(['q', 3]).evaluate();
      ce.assign('g', ce.box(triple));
      expect(value().toString()).toBe('18');
      ce.assign('g', ce.box(string));
      expect(value().operator).toBe('Error');
      ce.assign('g', ce.box(triple));
      expect(value().toString()).toBe('18');
    }
  });

  test('a recursive handler compiles', () => {
    const ce = new ComputeEngine();
    ce.declare('q', {
      signature: '(integer) -> integer',
      evaluate: [
        'Function',
        [
          'If',
          ['Less', 'n', 2],
          1,
          ['Multiply', 'n', ['q', ['Subtract', 'n', 1]]],
        ],
        'n',
      ],
    });
    const r = compile(ce.box(['q', 6]), { fallback: false });
    expect(r.success).toBe(true);
    expect(r.run!({})).toBe(720);
  });
});
